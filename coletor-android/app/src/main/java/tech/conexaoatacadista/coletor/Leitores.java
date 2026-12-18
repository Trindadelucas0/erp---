package tech.conexaoatacadista.coletor;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;
import android.os.Bundle;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;

/**
 * Leitura direta do leitor embutido, sem passar pelo teclado.
 *
 * Cada fabricante avisa a leitura por um "aviso" (broadcast) com nome próprio. O app escuta
 * os avisos conhecidos de uma vez, mais o aviso próprio digitado na configuração: assim o
 * mesmo aplicativo serve para marcas diferentes. Os nomes abaixo são os padrões de fábrica;
 * num aparelho em que o padrão foi mudado, use o "aviso próprio" da tela de configuração.
 */
final class Leitores {
    /** Aviso que o app pede ao DataWedge (Zebra) — ver {@link #configurarZebra}. */
    static final String ACAO_DO_APP = "tech.conexaoatacadista.coletor.LEITURA";

    private static final String[] ACOES = {
            ACAO_DO_APP,
            "android.intent.ACTION_DECODE_DATA",               // Urovo
            "com.honeywell.decode.intent.action.EDIT_DATA",    // Honeywell (Data Intent)
            "com.sunmi.scanner.ACTION_DATA_CODE_RECEIVED",     // Sunmi
            "nlscan.action.SCANNER_RESULT",                    // Newland
            "android.intent.action.SCANRESULT",                // iData
            "com.scanner.broadcast",                           // Chainway (emulador de teclado em modo aviso)
            "scan.rcv.message",                                // Seuic / genéricos
    };

    private static final String[] EXTRAS = {
            "com.symbol.datawedge.data_string", // Zebra
            "barcode_string",                   // Urovo
            "data",                             // Honeywell, Sunmi, Chainway
            "SCAN_BARCODE1",                    // Newland
            "value",                            // iData
            "barcodeData",                      // Seuic / genéricos
            "scannerdata",
            "barcode",
    };

    interface AoLer {
        void leitura(String valor);
    }

    private Leitores() {
    }

    static BroadcastReceiver ligar(Context contexto, Preferencias prefs, AoLer aoLer) {
        IntentFilter filtro = new IntentFilter();
        for (String acao : ACOES) filtro.addAction(acao);
        if (!prefs.acaoPropria().isEmpty()) filtro.addAction(prefs.acaoPropria());
        final String extraProprio = prefs.extraProprio();
        BroadcastReceiver receptor = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent aviso) {
                String valor = valorDoAviso(aviso, extraProprio);
                if (valor != null && !valor.isEmpty()) aoLer.leitura(valor);
            }
        };
        // O aviso vem do serviço do leitor (outro aplicativo): o receptor precisa aceitar avisos de fora.
        if (Build.VERSION.SDK_INT >= 33) contexto.registerReceiver(receptor, filtro, Context.RECEIVER_EXPORTED);
        else contexto.registerReceiver(receptor, filtro);
        return receptor;
    }

    static void desligar(Context contexto, BroadcastReceiver receptor) {
        if (receptor == null) return;
        try {
            contexto.unregisterReceiver(receptor);
        } catch (IllegalArgumentException jaDesligado) {
            // nada a fazer
        }
    }

    /** Código lido, sem os caracteres de controle que alguns leitores mandam no fim (Enter, Tab). */
    static String valorDoAviso(Intent aviso, String extraProprio) {
        Bundle extras = aviso.getExtras();
        if (extras == null) return null;
        ArrayList<String> nomes = new ArrayList<>();
        if (extraProprio != null && !extraProprio.isEmpty()) nomes.add(extraProprio);
        for (String e : EXTRAS) nomes.add(e);
        for (String nome : nomes) {
            Object bruto = extras.get(nome);
            String texto = null;
            if (bruto instanceof String) texto = (String) bruto;
            else if (bruto instanceof byte[]) texto = new String((byte[]) bruto, StandardCharsets.UTF_8);
            else if (bruto instanceof char[]) texto = new String((char[]) bruto);
            if (texto == null) continue;
            texto = texto.replaceAll("[\\p{Cntrl}]", "").trim();
            if (!texto.isEmpty()) return texto;
        }
        return null;
    }

    /**
     * Zebra: cria (ou atualiza) no DataWedge um perfil para este app que entrega a leitura por
     * aviso e desliga a digitação, para a leitura não chegar duas vezes. Em outras marcas o
     * pedido não tem quem o receba e nada acontece.
     */
    static void configurarZebra(Context contexto) {
        String perfil = "ColetorERP";
        Bundle app = new Bundle();
        app.putString("PACKAGE_NAME", contexto.getPackageName());
        app.putStringArray("ACTIVITY_LIST", new String[]{"*"});

        Bundle parametrosAviso = new Bundle();
        parametrosAviso.putString("intent_output_enabled", "true");
        parametrosAviso.putString("intent_action", ACAO_DO_APP);
        parametrosAviso.putString("intent_delivery", "2"); // 2 = aviso (broadcast)
        Bundle aviso = new Bundle();
        aviso.putString("PLUGIN_NAME", "INTENT");
        aviso.putString("RESET_CONFIG", "true");
        aviso.putBundle("PARAM_LIST", parametrosAviso);
        enviarAoDataWedge(contexto, perfil, app, aviso);

        Bundle parametrosTeclado = new Bundle();
        parametrosTeclado.putString("keystroke_output_enabled", "false");
        Bundle teclado = new Bundle();
        teclado.putString("PLUGIN_NAME", "KEYSTROKE");
        teclado.putString("RESET_CONFIG", "true");
        teclado.putBundle("PARAM_LIST", parametrosTeclado);
        enviarAoDataWedge(contexto, perfil, app, teclado);
    }

    private static void enviarAoDataWedge(Context contexto, String perfil, Bundle app, Bundle plugin) {
        Bundle config = new Bundle();
        config.putString("PROFILE_NAME", perfil);
        config.putString("PROFILE_ENABLED", "true");
        config.putString("CONFIG_MODE", "CREATE_IF_NOT_EXIST");
        config.putParcelableArray("APP_LIST", new Bundle[]{app});
        config.putBundle("PLUGIN_CONFIG", plugin);
        Intent pedido = new Intent("com.symbol.datawedge.api.ACTION");
        pedido.putExtra("com.symbol.datawedge.api.SET_CONFIG", config);
        contexto.sendBroadcast(pedido);
        // Perfil que já existia: o mesmo pedido em modo de atualização.
        config.putString("CONFIG_MODE", "UPDATE");
        Intent atualizar = new Intent("com.symbol.datawedge.api.ACTION");
        atualizar.putExtra("com.symbol.datawedge.api.SET_CONFIG", config);
        contexto.sendBroadcast(atualizar);
    }
}