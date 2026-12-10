package com.aplikasipatroli.patroli;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

/**
 * Modul 1.6 — widget SOS di layar utama.
 *
 * Satu ketukan pada widget langsung membuka aplikasi dengan aksi SOS, jadi
 * petugas tidak perlu membuka aplikasi lalu mencari tombolnya. Aturan SOS
 * sendiri (tahan beberapa detik, penerima per PT, eskalasi) dijalankan di
 * lapisan aplikasi — widget hanya pintu masuk tercepat.
 *
 * Catatan: widget TIDAK boleh mengirim SOS sendiri tanpa membuka aplikasi,
 * karena pengiriman butuh sesi login, lokasi GPS terkini, dan konfirmasi.
 * Mengirim dari widget akan membuat SOS palsu sangat mudah terjadi di dalam
 * kantong.
 */
public class WidgetSos extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] idWidget) {
        for (int id : idWidget) {
            RemoteViews tampilan = new RemoteViews(context.getPackageName(), R.layout.widget_sos);
            tampilan.setOnClickPendingIntent(R.id.widget_sos_akar, intentSos(context));
            manager.updateAppWidget(id, tampilan);
        }
    }

    private static PendingIntent intentSos(Context context) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setAction(LayananTugas.AKSI_SOS);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        // FLAG_IMMUTABLE wajib sejak Android 12 (API 31) untuk PendingIntent
        // yang tidak perlu diubah penerimanya.
        return PendingIntent.getActivity(
                context,
                2,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
