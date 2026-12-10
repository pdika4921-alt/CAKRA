package com.aplikasipatroli.patroli;

import android.annotation.TargetApi;
import android.content.Intent;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

/**
 * Modul 1.6 (opsional) — Quick Settings Tile "SOS".
 *
 * Petugas dapat menambahkan tile ini ke panel geser-dari-atas, sehingga SOS
 * dapat ditekan tanpa membuka layar utama HP sama sekali. Tile tidak terpasang
 * otomatis: pengguna perlu menambahkannya sendiri dari daftar tile (dibuka
 * lewat tombol di aplikasi pada Android 13+).
 *
 * Tile tersedia sejak Android 7.0 (API 24) — sama dengan minSdk aplikasi.
 */
@TargetApi(Build.VERSION_CODES.N)
public class TileSos extends TileService {

    @Override
    public void onStartListening() {
        super.onStartListening();
        Tile tile = getQsTile();
        if (tile == null) {
            return;
        }
        // Tile selalu "aktif": ia tombol tindakan, bukan sakelar menyala/mati.
        tile.setState(Tile.STATE_ACTIVE);
        tile.updateTile();
    }

    @Override
    public void onClick() {
        super.onClick();

        Intent intent = new Intent(this, MainActivity.class);
        intent.setAction(LayananTugas.AKSI_SOS);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);

        // Sejak Android 14 Activity dari tile HARUS dibuka lewat
        // startActivityAndCollapse(PendingIntent); versi lamanya menerima
        // Intent. Memakai jalur yang salah membuat tile tidak melakukan apa
        // pun di salah satu versi.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startActivityAndCollapse(
                    android.app.PendingIntent.getActivity(
                            this,
                            3,
                            intent,
                            android.app.PendingIntent.FLAG_UPDATE_CURRENT
                                    | android.app.PendingIntent.FLAG_IMMUTABLE));
        } else {
            mulaiCaraLama(intent);
        }
    }

    @SuppressWarnings("deprecation")
    private void mulaiCaraLama(Intent intent) {
        startActivityAndCollapse(intent);
    }
}
