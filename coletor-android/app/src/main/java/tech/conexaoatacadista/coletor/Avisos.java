package tech.conexaoatacadista.coletor;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

/** Avisos do Android: a convocação (toca, vibra e aparece na tela bloqueada) e o "coletor ativo". */
final class Avisos {
    static final String CANAL_CONVOCACAO = "convocacoes";
    static final String CANAL_ATIVO = "ativo";
    static final int ID_CONVOCACAO = 1;
    static final int ID_ATIVO = 2;
    private static final long[] VIBRACAO = {0, 400, 200, 400, 200, 400};

    private Avisos() {}

    private static NotificationManager gerente(Context c) {
        return (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
    }

    static void criarCanais(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationChannel convocacao = new NotificationChannel(CANAL_CONVOCACAO, c.getString(R.string.canal_convocacao), NotificationManager.IMPORTANCE_HIGH);
        convocacao.enableVibration(true);
        convocacao.setVibrationPattern(VIBRACAO);
        convocacao.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        gerente(c).createNotificationChannel(convocacao);
        NotificationChannel ativo = new NotificationChannel(CANAL_ATIVO, c.getString(R.string.canal_ativo), NotificationManager.IMPORTANCE_LOW);
        gerente(c).createNotificationChannel(ativo);
    }

    @SuppressWarnings("deprecation")
    static Notification.Builder construtor(Context c, String canal) {
        return Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, canal) : new Notification.Builder(c);
    }

    static PendingIntent abrirApp(Context c) {
        Intent abrir = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(c, 0, abrir, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Convocação com o app fora da frente: aviso de prioridade alta, que acende a tela bloqueada. */
    @SuppressWarnings("deprecation")
    @SuppressLint("MissingPermission")
    static void convocar(Context c, String titulo, String texto) {
        criarCanais(c);
        PendingIntent abrir = abrirApp(c);
        Notification.Builder aviso = construtor(c, CANAL_CONVOCACAO)
                .setSmallIcon(R.drawable.ic_coletor)
                .setContentTitle(titulo)
                .setContentText(texto)
                .setCategory(Notification.CATEGORY_ALARM)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setAutoCancel(true)
                .setContentIntent(abrir);
        // Acender a tela bloqueada só onde o aparelho deu a permissão (a versão da loja não a tem).
        if (c.checkSelfPermission("android.permission.USE_FULL_SCREEN_INTENT") == PackageManager.PERMISSION_GRANTED) aviso.setFullScreenIntent(abrir, true);
        if (Build.VERSION.SDK_INT < 26) aviso.setPriority(Notification.PRIORITY_MAX).setDefaults(Notification.DEFAULT_SOUND).setVibrate(VIBRACAO);
        try {
            gerente(c).notify(ID_CONVOCACAO, aviso.build());
        } catch (RuntimeException semPermissao) {
            // O aparelho não deixou mostrar o aviso: fica o som do próprio app.
        }
    }

    static void limparConvocacao(Context c) {
        gerente(c).cancel(ID_CONVOCACAO);
    }
}