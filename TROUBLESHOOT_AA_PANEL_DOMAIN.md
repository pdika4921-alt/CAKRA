# Error aaPanel: Website not found / domain belum terikat

Pesan:

```text
Website not found
Sorry, Please confirm that this domain name has been bound to your website.
```

artinya request sudah sampai ke aaPanel, tetapi **Host/domain yang diketik belum terdaftar** sebagai website di aaPanel.

Ini berbeda dengan `DNS_PROBE_FINISHED_NXDOMAIN`.

## Solusi paling cepat: buka dengan IP

Coba:

```text
http://38.9.47.125
```

Jika tetap muncul pesan tersebut, berarti aaPanel tidak mengizinkan akses lewat IP. Anda harus membuka dengan domain yang benar-benar terikat.

## Cek domain yang sedang dibuka

Perhatikan alamat di browser. Misalnya Anda membuka:

```text
http://domain-anda.com
```

Maka domain `domain-anda.com` harus terdaftar persis di aaPanel.

`domain-anda.com` dan `www.domain-anda.com` dianggap berbeda.

## Tambahkan domain di aaPanel

Masuk ke aaPanel:

```text
Website → Add Site
```

Isi domain sesuai alamat browser Anda, misalnya:

```text
domain-anda.com
```

Centang juga `www` jika perlu.

Pilih PHP:

```text
PHP 8.2 atau PHP 8.3
```

Setelah dibuat, klik **Start**.

## Jika domain sudah ada

Buka:

```text
Website → pilih domain → Settings / Basic
```

Pastikan domain yang diketik ada dalam daftar:

```text
domain.com
www.domain.com
```

Klik **Save**.

Lalu restart:

```text
Website → Website service → Restart
```

atau:

```bash
nginx -t && systemctl reload nginx
```

## Jika ingin akses pakai IP

Tambahkan IP sebagai domain di aaPanel:

```text
Website → Add Site → Domain: 38.9.47.125
```

Lalu set website tersebut sebagai **Default Site**:

```text
Website → 38.9.47.125 → Set as Default Site
```

Atau lewat SSH:

```bash
grep -R "default_server" /www/server/panel/vhost/nginx/
```

Pastikan hanya satu website yang menjadi `default_server`.

## Verifikasi

Dari Windows PowerShell:

```powershell
curl.exe -I -H "Host: domain-anda.com" http://38.9.47.125
curl.exe -I http://38.9.47.125
```

Di server:

```bash
curl -I -H "Host: domain-anda.com" http://127.0.0.1
nginx -T | grep -i "server_name"
```

## Kesimpulan

Pesan ini berarti DNS sudah benar, tetapi aaPanel belum mengenali domain/IP tersebut.

Tambahkan host yang dipakai ke website aaPanel, lalu jadikan default jika ingin mengakses lewat IP.
