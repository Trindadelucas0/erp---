package tech.conexaoatacadista.coletor;

import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.os.Build;
import android.widget.Toast;

/**
 * Versão da loja (Google Play): quem atualiza o aplicativo é a Play Store. O Google não deixa
 * um app da loja se atualizar por conta própria, então aqui não há download nem instalação.
 */
final class Atualizador {
    static final long INTERVALO_MS = 30 * 60 * 1000;

    private Atualizador() {}

    static void verificar(Activity tela, String enderecoDoSistema, boolean aPedido) {
        if (aPedido) Toast.makeText(tela, R.string.atualizacao_pela_loja, Toast.LENGTH_LONG).show();
    }

    static long versaoInstalada(Context app) {
        try {
            PackageInfo info = app.getPackageManager().getPackageInfo(app.getPackageName(), 0);
            //noinspection deprecation
            return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
        } catch (Exception semVersao) {
            return 0;
        }
    }
}