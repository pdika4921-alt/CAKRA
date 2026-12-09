# ============================================================
#  Cakra Guard - Setup Komputer Baru
# ============================================================
#  Cara pakai (klik kanan file ini > "Run with PowerShell"),
#  atau dari terminal di folder project:
#
#      powershell -ExecutionPolicy Bypass -File .\setup-komputer-baru.ps1
#
#  Skrip ini TIDAK mengubah kode. Tugasnya hanya:
#   1. Memeriksa Node.js, JDK 21, dan Android SDK.
#   2. Mengembalikan berkas rahasia dari _PENTING-JANGAN-HILANG\.
#   3. Menulis ulang android\local.properties sesuai path SDK
#      di komputer BARU (inilah penyebab utama "harus revisi").
#   4. Memasang dependency npm.
# ============================================================

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
Set-Location $root

function Tulis-Judul($t) { Write-Host ""; Write-Host "=== $t ===" -ForegroundColor Cyan }
function Tulis-Ok($t)    { Write-Host "  [OK]   $t" -ForegroundColor Green }
function Tulis-Warn($t)  { Write-Host "  [!]    $t" -ForegroundColor Yellow }
function Tulis-Gagal($t) { Write-Host "  [GAGAL] $t" -ForegroundColor Red }

$masalah = @()

# ------------------------------------------------------------
Tulis-Judul "1. Memeriksa Node.js"
# ------------------------------------------------------------
# Project ini dikembangkan memakai Node v26 dan npm 11.
try {
    $nodeV = (& node -v) 2>$null
    Tulis-Ok "Node.js $nodeV terpasang."
    $major = [int](($nodeV -replace '^v','') -split '\.')[0]
    if ($major -lt 20) {
        Tulis-Warn "Node terlalu lama. Pasang Node 22 LTS atau lebih baru: https://nodejs.org"
        $masalah += "Node.js versi $nodeV terlalu lama (butuh >= 20)."
    }
} catch {
    Tulis-Gagal "Node.js belum terpasang. Unduh di https://nodejs.org (ambil LTS)."
    $masalah += "Node.js belum terpasang."
}

# ------------------------------------------------------------
Tulis-Judul "2. Mengembalikan berkas rahasia (.env & keystore)"
# ------------------------------------------------------------
# Berkas ini sengaja tidak masuk git, jadi harus disalin manual.
$cadangan = Join-Path $root '_PENTING-JANGAN-HILANG'
if (Test-Path $cadangan) {
    # tujuan => nama berkas di folder cadangan
    $petaBerkas = @{
        '.env'                            = '.env'
        '.env.android'                    = '.env.android'
        'android\keystore.properties'     = 'keystore.properties'
        'android\cakra-guard-release.jks' = 'cakra-guard-release.jks'
    }
    foreach ($tujuan in $petaBerkas.Keys) {
        $sumber = Join-Path $cadangan $petaBerkas[$tujuan]
        $tujuanPenuh = Join-Path $root $tujuan
        if (-not (Test-Path $sumber)) { Tulis-Warn "Cadangan tidak ada: $($petaBerkas[$tujuan])"; continue }
        if (Test-Path $tujuanPenuh) {
            Tulis-Ok "$tujuan sudah ada (dibiarkan apa adanya)."
        } else {
            New-Item -ItemType Directory -Force -Path (Split-Path $tujuanPenuh) | Out-Null
            Copy-Item $sumber $tujuanPenuh
            Tulis-Ok "$tujuan dipulihkan dari cadangan."
        }
    }
} else {
    Tulis-Gagal "Folder _PENTING-JANGAN-HILANG tidak terbawah. Tanpa keystore, APK rilis TIDAK bisa diperbarui."
    $masalah += "Folder _PENTING-JANGAN-HILANG hilang (berisi keystore rilis)."
}

# ------------------------------------------------------------
Tulis-Judul "3. Mencari JDK 21 (wajib untuk build APK)"
# ------------------------------------------------------------
$jdk = $null
if ($env:JAVA_HOME -and (Test-Path (Join-Path $env:JAVA_HOME 'bin\java.exe'))) {
    $jdk = $env:JAVA_HOME
    Tulis-Ok "JAVA_HOME sudah diset: $jdk"
} else {
    $kandidatJdk = @(
        'D:\android-tools\jdk\jdk-21.0.13.1+2',
        'C:\android-tools\jdk\jdk-21.0.13.1+2',
        'C:\Program Files\Eclipse Adoptium',
        'C:\Program Files\Java',
        'C:\Program Files\Android\Android Studio\jbr'
    )
    foreach ($k in $kandidatJdk) {
        if (-not (Test-Path $k)) { continue }
        if (Test-Path (Join-Path $k 'bin\java.exe')) { $jdk = $k; break }
        $anak = Get-ChildItem $k -Directory -ErrorAction SilentlyContinue |
                Where-Object { Test-Path (Join-Path $_.FullName 'bin\java.exe') } |
                Select-Object -First 1
        if ($anak) { $jdk = $anak.FullName; break }
    }
    if ($jdk) {
        Tulis-Ok "JDK ditemukan: $jdk"
        Tulis-Warn "JAVA_HOME belum diset permanen. Jalankan sekali (lalu tutup-buka terminal):"
        Write-Host "         setx JAVA_HOME `"$jdk`"" -ForegroundColor White
    } else {
        Tulis-Gagal "JDK 21 tidak ditemukan. Build APK akan gagal."
        Write-Host "         Unduh Temurin JDK 21: https://adoptium.net/temurin/releases/?version=21" -ForegroundColor White
        $masalah += "JDK 21 belum terpasang (hanya perlu jika ingin build APK)."
    }
}

# ------------------------------------------------------------
Tulis-Judul "4. Mencari Android SDK & menulis local.properties"
# ------------------------------------------------------------
# PENYEBAB UTAMA "harus revisi saat pindah komputer":
# android\local.properties menyimpan path SDK mesin lama (D:\Android\Sdk).
$sdk = $null
$kandidatSdk = @(
    $env:ANDROID_HOME,
    $env:ANDROID_SDK_ROOT,
    'D:\Android\Sdk',
    'C:\Android\Sdk',
    "$env:LOCALAPPDATA\Android\Sdk"
) | Where-Object { $_ }

foreach ($k in $kandidatSdk) {
    if (Test-Path (Join-Path $k 'platform-tools')) { $sdk = $k; break }
}

if ($sdk) {
    Tulis-Ok "Android SDK ditemukan: $sdk"
    # Format local.properties: backslash dan titik dua harus di-escape.
    $sdkEsc = $sdk -replace '\\','\\' -replace ':','\:'
    $isi = @"
## Dibuat otomatis oleh setup-komputer-baru.ps1
## Berkas ini khusus mesin ini dan TIDAK ikut git.
sdk.dir=$sdkEsc
"@
    Set-Content -Path (Join-Path $root 'android\local.properties') -Value $isi -Encoding ASCII
    Tulis-Ok "android\local.properties ditulis ulang ke SDK komputer ini."
} else {
    Tulis-Gagal "Android SDK tidak ditemukan. Build APK akan gagal."
    Write-Host "         Pasang 'Android Studio' ATAU cmdline-tools, lalu tambahkan:" -ForegroundColor White
    Write-Host "           platform-tools, platforms;android-36, build-tools;36.0.0" -ForegroundColor White
    $masalah += "Android SDK belum terpasang (hanya perlu jika ingin build APK)."
}

# ------------------------------------------------------------
Tulis-Judul "5. Memasang dependency npm"
# ------------------------------------------------------------
if (Test-Path (Join-Path $root 'node_modules')) {
    Tulis-Ok "node_modules sudah ada, instalasi dilewati."
    Write-Host "         (Kalau ada error modul, hapus node_modules lalu jalankan: npm install)" -ForegroundColor DarkGray
} else {
    Write-Host "  Menjalankan 'npm install' (butuh beberapa menit)..." -ForegroundColor DarkGray
    # .npmrc sudah berisi legacy-peer-deps=true, jadi tidak perlu flag tambahan.
    & npm install
    if ($LASTEXITCODE -eq 0) { Tulis-Ok "Dependency terpasang." }
    else { Tulis-Gagal "npm install gagal."; $masalah += "npm install gagal." }
}

# ------------------------------------------------------------
Tulis-Judul "RINGKASAN"
# ------------------------------------------------------------
if ($masalah.Count -eq 0) {
    Write-Host "  Semua siap. Jalankan aplikasi dengan:" -ForegroundColor Green
    Write-Host ""
    Write-Host "      npm run dev" -ForegroundColor White
    Write-Host "      lalu buka http://localhost:3001" -ForegroundColor White
} else {
    Write-Host "  Masih ada yang perlu dibereskan:" -ForegroundColor Yellow
    foreach ($m in $masalah) { Write-Host "    - $m" -ForegroundColor Yellow }
    Write-Host ""
    Write-Host "  Catatan: aplikasi web tetap bisa jalan tanpa JDK/Android SDK." -ForegroundColor DarkGray
    Write-Host "  Keduanya hanya dipakai saat membuat APK." -ForegroundColor DarkGray
}
Write-Host ""
