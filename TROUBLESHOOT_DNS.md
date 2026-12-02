# Cakra Guard - panduan DNS dan alamat akses aaPanel

Kesalahan:

```text
DNS_PROBE_FINISHED_NXDOMAIN
```

artinya **nama domain/host yang diketik tidak ditemukan di DNS**. Ini bukan masalah file aplikasi, PHP, atau database.

## Alamat yang bisa dipakai sekarang

Server Anda:

```text
38.9.47.125
```

Karena belum ada domain yang resolvenya benar, buka sementara dengan IP:

```text
http://38.9.47.125
```

Jangan menambahkan `www`, `https`, atau `/cakra` secara tebakan.

## Kenapa bisa NXDOMAIN

Contoh kata kunci yang bisa menyebabkan NXDOMAIN:

```text
http://38.9.47.125.com
http://www.38.9.47.125
http://cakra.38.9.47.125
https://fibercakrawalaintegrasi.jagoankode.my.id
```

Jika domain belum dibuat di DNS atau salah ketik, browser akan menampilkan:

```text
DNS_PROBE_FINISHED_NXDOMAIN
```

## Cek DNS di Windows

Buka PowerShell lalu jalankan:

```powershell
nslookup fibercakrawalaintegrasi.jagoankode.my.id
```

Jika hasilnya tidak mengandung:

```text
38.9.47.125
```

maka DNS domain belum benar.

## Solusi 1 — Pakai IP dulu

Buka:

```text
http://38.9.47.125
```

Kemudian ikuti panduan deploy di:

```text
DEPLOY_AAPANEL.md
```

Endpoint API:

```text
http://38.9.47.125/api/public/sites
```

Setelah aplikasi berjalan, Anda bisa menambahkan domain later.

## Solusi 2 — Buat DNS A Record

Jika punya domain, misalnya:

```text
cakra.example.com
```

tambahkan DNS record:

```text
Type: A
Name: cakra
Value: 38.9.47.125
TTL: 600
```

Jika ingin memakai root domain:

```text
Type: A
Name: @
Value: 38.9.47.125
TTL: 600
```

Jika memakai Cloudflare:

- Pastikan proxy tidak aktif saat Testing, atau gunakan **DNS only**.
- Hapus record `AAAA` yang salah.
- Tunggu propagasi 5–30 menit.

Cek ulang:

```powershell
nslookup cakra.example.com
```

## Solusi 3 — Domain di aaPanel

Jika DNS sudah benar tetapi aaPanel masih menampilkan halaman stopped/default:

1. Buka aaPanel.
2. Klik **Website**.
3. Tambahkan site dengan domain yang sama persis.
4. Pilih root directory hasil deploy.
5. Klik **Start**.
6. Pasang SSL jika memakai HTTPS.

## Tes akhir

Setelah DNS benar dan website aktif:

```powershell
nslookup domain-anda
Test-NetConnection domain-anda -Port 80
Test-NetConnection domain-anda -Port 443
```

Lalu buka:

```text
http://domain-anda/api/public/sites
```

Hasil harus JSON, bukan halaman error DNS.
