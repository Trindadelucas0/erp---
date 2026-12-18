package tech.conexaoatacadista.coletor;

import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/**
 * Enquanto o operador está disponível ou com missão, mantém o aparelho acordado (processador e
 * Wi-Fi) mesmo com a tela apagada ou outro app na frente, para a convocação não se perder.
 * A página liga e desliga pelo objeto ColetorApp (manterAtivo).
 */
public class ServicoAtivo extends Service {
    /** Um turno inteiro; depois disso o Android solta sozinho, por segurança da bateria. */
    private static final long TEMPO_MAXIMO_MS = 12L * 60 * 60 * 1000;
    private PowerManager.WakeLock acordado;
    private WifiManager.WifiLock wifi;

    @Override
    public void onCreate() {
        super.onCreate();
        Avisos.criarCanais(this);
        Notification aviso = Avisos.construtor(this, Avisos.CANAL_ATIVO)
                .setSmallIcon(R.drawable.ic_coletor)
                .setContentTitle(getString(R.string.ativo_titulo))
                .setContentText(getString(R.string.ativo_texto))
                .setOngoing(true)
                .setContentIntent(Avisos.abrirApp(this))
                .build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(Avisos.ID_ATIVO, aviso, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(Avisos.ID_ATIVO, aviso);

        PowerManager energia = (PowerManager) getSystemService(Context.POWER_SERVICE);
        acordado = energia.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "coletor:ativo");
        acordado.acquire(TEMPO_MAXIMO_MS);
        WifiManager rede = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (rede != null) {
            wifi = rede.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "coletor:wifi");
            wifi.acquire();
        }
    }

    @Override
    public int onStartCommand(Intent pedido, int marcas, int id) {
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        if (acordado != null && acordado.isHeld()) acordado.release();
        if (wifi != null && wifi.isHeld()) wifi.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent pedido) {
        return null;
    }
}