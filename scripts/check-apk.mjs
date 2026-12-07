#!/usr/bin/env node
/**
 * Periksa apakah sebuah APK layak dibagikan ke HP pengguna.
 *
 * Pemakaian:
 *   node scripts/check-apk.mjs apk/cakra-guard.apk
 *
 * Memeriksa tiga hal yang membuat pemasangan ditolak Samsung/Xiaomi/Oppo:
 *   1. kunci debug (CN=Android Debug)
 *   2. flag debuggable=true di manifest
 *   3. tidak adanya tanda tangan v1 (gagal di Android 7-8)
 *
 * Tidak memerlukan Android SDK — APK dibaca langsung sebagai zip.
 */
import { readFileSync, openSync, readSync, closeSync, statSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { X509Certificate } from "node:crypto";

const file = process.argv[2];
if (!file) {
  console.error("Pemakaian: node scripts/check-apk.mjs <berkas.apk>");
  process.exit(2);
}

const buf = readFileSync(file);
const problems = [];
const notes = [];

// ---------- 1. Tanda tangan ----------
const MAGIC = Buffer.from("APK Sig Block 42", "ascii");
const magicAt = buf.lastIndexOf(MAGIC);

/** Ambil pasangan ID-value dari APK Signing Block. */
function signingBlockIds() {
  if (magicAt < 0) return new Map();
  const size = Number(buf.readBigUInt64LE(magicAt - 8));
  const start = magicAt + 16 - 8 - size;
  if (start < 0 || Number(buf.readBigUInt64LE(start)) !== size) return new Map();
  const out = new Map();
  let p = start + 8;
  const end = magicAt - 8;
  while (p + 12 <= end) {
    const len = Number(buf.readBigUInt64LE(p));
    if (len < 4 || p + 8 + len > end) break;
    out.set(buf.readUInt32LE(p + 8), buf.subarray(p + 12, p + 8 + len));
    p += 8 + len;
  }
  return out;
}

const ids = signingBlockIds();
const V2 = 0x7109871a;
const V3 = 0xf05368c0;
const hasV2 = ids.has(V2);
const hasV3 = ids.has(V3);

// v1 = berkas tanda tangan JAR di dalam zip (dibaca dari central directory).
const names = zipEntryNames(buf);
const hasV1 =
  names.some((n) => /^META-INF\/.*\.(RSA|DSA|EC)$/i.test(n)) &&
  names.some((n) => /^META-INF\/.*\.SF$/i.test(n));

if (!hasV1 && !hasV2 && !hasV3) {
  problems.push("APK TIDAK BERTANDA TANGAN sama sekali — pasti gagal dipasang.");
} else {
  // Android 7+ (API 24+) sudah cukup dengan v2, jadi v1 bukan keharusan di
  // sana. v1 hanya WAJIB bila APK juga menyasar Android 6 ke bawah (API < 24).
  // Catatan: `apksigner verify` melaporkan "v1 scheme: false" pada minSdk 24+
  // walau berkas v1 ada, karena v1 tidak dipakai pada rentang itu — bukan
  // berarti tanda tangannya hilang. Cek dengan --min-sdk-version 21.
  notes.push(
    `skema tanda tangan: v1=${hasV1} v2=${hasV2} v3=${hasV3}` +
      (hasV1 ? "" : "  (v1 tidak ada; hanya perlu bila menyasar Android 6 ke bawah)"),
  );
  if (!hasV2 && !hasV3) {
    problems.push(
      "Hanya ada tanda tangan v1 — Android 11+ menolak APK tanpa v2/v3.",
    );
  }
}

// Sertifikat dari blok v2: deteksi kunci debug.
if (hasV2) {
  try {
    const v2 = ids.get(V2);
    const signers = v2.subarray(4, 4 + v2.readUInt32LE(0));
    const signer = signers.subarray(4, 4 + signers.readUInt32LE(0));
    const signed = signer.subarray(4, 4 + signer.readUInt32LE(0));
    let q = 4 + signed.readUInt32LE(0); // lewati digests
    const certs = signed.subarray(q + 4, q + 4 + signed.readUInt32LE(q));
    const cert = new X509Certificate(certs.subarray(4, 4 + certs.readUInt32LE(0)));
    notes.push(`penanda tangan: ${cert.subject.replace(/\n/g, " | ")}`);
    if (/CN=Android Debug/i.test(cert.subject)) {
      problems.push(
        "Ditandatangani KUNCI DEBUG (CN=Android Debug) — ditolak Samsung Knox/Xiaomi/Oppo. " +
          "Pakai `npm run apk:release`.",
      );
    }
    if (new Date(cert.validTo) < new Date()) {
      problems.push(`Sertifikat kedaluwarsa (${cert.validTo}).`);
    }
  } catch (error) {
    notes.push(`sertifikat tidak terbaca: ${error.message}`);
  }
}

// ---------- 2. Manifest: debuggable & SDK ----------
const manifest = readEntry(buf, "AndroidManifest.xml");
if (manifest) {
  const axml = parseAxml(manifest);
  if (axml.debuggable === true) {
    problems.push(
      "Manifest ber-flag android:debuggable=true — ditolak/diperingatkan banyak HP " +
        "dan tidak boleh dibagikan.",
    );
  }
  const bits = [];
  if (axml.minSdkVersion) bits.push(`minSdk=${axml.minSdkVersion}`);
  if (axml.targetSdkVersion) bits.push(`targetSdk=${axml.targetSdkVersion}`);
  if (axml.versionName) bits.push(`versionName=${axml.versionName}`);
  if (axml.versionCode) bits.push(`versionCode=${axml.versionCode}`);
  if (bits.length) notes.push(bits.join("  "));
  if (axml.testOnly === true) {
    problems.push("Manifest ber-flag testOnly=true — hanya bisa dipasang lewat `adb -t`.");
  }
  // v1 baru jadi keharusan bila APK menyasar Android 6 ke bawah.
  const minSdk = Number(axml.minSdkVersion);
  if (Number.isFinite(minSdk) && minSdk < 24 && !hasV1) {
    problems.push(
      `minSdk=${minSdk} (Android 6 ke bawah) tetapi tanda tangan v1 tidak ada — ` +
        "gagal dipasang di perangkat tersebut.",
    );
  }
} else {
  notes.push("AndroidManifest.xml tidak terbaca");
}

// ---------- Laporan ----------
const mb = (statSync(file).size / 1048576).toFixed(2);
console.log(`\nAPK : ${file}  (${mb} MB)`);
for (const n of notes) console.log(`      ${n}`);
if (problems.length === 0) {
  console.log("\nLOLOS — APK ini layak dibagikan ke HP pengguna.\n");
  process.exit(0);
}
console.log("\nMASALAH:");
for (const p of problems) console.log(`  - ${p}`);
console.log("");
process.exit(1);

// ===================== utilitas zip & AXML =====================

/** Nama semua entri dari End of Central Directory + Central Directory. */
function zipEntryNames(b) {
  const eocd = findEocd(b);
  if (!eocd) return [];
  let p = eocd.cdOffset;
  const out = [];
  for (let i = 0; i < eocd.count && p + 46 <= b.length; i++) {
    if (b.readUInt32LE(p) !== 0x02014b50) break;
    const nameLen = b.readUInt16LE(p + 28);
    const extraLen = b.readUInt16LE(p + 30);
    const commentLen = b.readUInt16LE(p + 32);
    out.push(b.toString("utf8", p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function findEocd(b) {
  for (let i = b.length - 22; i >= 0 && i > b.length - 70000; i--) {
    if (b.readUInt32LE(i) === 0x06054b50) {
      return { count: b.readUInt16LE(i + 10), cdOffset: b.readUInt32LE(i + 16) };
    }
  }
  return null;
}

/** Baca satu entri zip dan kembalikan isinya (stored atau deflate). */
function readEntry(b, wanted) {
  const eocd = findEocd(b);
  if (!eocd) return null;
  let p = eocd.cdOffset;
  for (let i = 0; i < eocd.count && p + 46 <= b.length; i++) {
    if (b.readUInt32LE(p) !== 0x02014b50) break;
    const nameLen = b.readUInt16LE(p + 28);
    const extraLen = b.readUInt16LE(p + 30);
    const commentLen = b.readUInt16LE(p + 32);
    const name = b.toString("utf8", p + 46, p + 46 + nameLen);
    if (name === wanted) {
      const method = b.readUInt16LE(p + 10);
      const compSize = b.readUInt32LE(p + 20);
      const lho = b.readUInt32LE(p + 42);
      const lhNameLen = b.readUInt16LE(lho + 26);
      const lhExtraLen = b.readUInt16LE(lho + 28);
      const data = b.subarray(
        lho + 30 + lhNameLen + lhExtraLen,
        lho + 30 + lhNameLen + lhExtraLen + compSize,
      );
      try {
        return method === 0 ? data : inflateRawSync(data);
      } catch {
        return null;
      }
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

/** Parser AXML minimal: ambil atribut penting dari manifest & uses-sdk. */
function parseAxml(b) {
  const result = {};
  const strings = [];
  let off = 8;
  while (off + 8 <= b.length) {
    const type = b.readUInt16LE(off);
    const size = b.readUInt32LE(off + 4);
    if (size <= 0) break;
    if (type === 0x0001) {
      const count = b.readUInt32LE(off + 8);
      const flags = b.readUInt32LE(off + 16);
      const stringsStart = b.readUInt32LE(off + 20);
      const utf8 = (flags & 0x100) !== 0;
      for (let i = 0; i < count; i++) {
        const so = off + stringsStart + b.readUInt32LE(off + 28 + i * 4);
        if (utf8) {
          const n = b[so + 1];
          strings.push(b.toString("utf8", so + 2, so + 2 + n));
        } else {
          const n = b.readUInt16LE(so);
          strings.push(b.toString("utf16le", so + 2, so + 2 + n * 2));
        }
      }
    } else if (type === 0x0102) {
      const tag = strings[b.readUInt32LE(off + 20)];
      const attrCount = b.readUInt16LE(off + 28);
      let ao = off + 36;
      for (let i = 0; i < attrCount; i++) {
        const name = strings[b.readUInt32LE(ao + 4)];
        const rawIdx = b.readUInt32LE(ao + 8);
        const dataType = b[ao + 15];
        const data = b.readUInt32LE(ao + 16);
        let value;
        if (dataType === 0x03) value = strings[rawIdx];
        else if (dataType === 0x12) value = data !== 0;
        else value = data;
        if (
          (tag === "application" && name === "debuggable") ||
          (tag === "manifest" && (name === "versionName" || name === "versionCode" || name === "testOnly")) ||
          (tag === "uses-sdk" && (name === "minSdkVersion" || name === "targetSdkVersion"))
        ) {
          result[name] = value;
        }
        ao += 20;
      }
    }
    off += size;
  }
  return result;
}
