package tech.conexaoatacadista.coletor;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/**
 * Atualização do próprio aplicativo. O servidor do sistema publica, em /coletor-app/versao.json,
 * o número da versão mais nova, o nome do arquivo e a impressão (SHA-256) dele. O app compara com
 * a versão instalada, baixa o arquivo, confere a impressão e pede a instalação ao Android.
 * O Android só aceita o arquivo se a assinatura for a mesma do app instalado.
 */
final class Atualizador {
    static final String ACAO_RESULTADO = "tech.conexaoatacadista.coletor.INSTALACAO";
    private static final String PASTA_NO_SERVIDOR = "/coletor-app/";
    static final long INTERVALO_MS = 30 * 60 * 1000;
    private static final int TEMPO_DE_REDE_MS = 15000;
    private static final long TAMANHO_MAXIMO = 100L * 1024 * 1024;

    private static boolean ocupado;
    private static long ultimaVerificacao;
    /** Versão que o operador deixou para depois: não pergunta de novo até o app ser reaberto. */
    private static long adiada;
    /** Já há uma pergunta de atualização na tela. */
    private static boolean perguntando;

    private Atualizador() {}

    /** aPedido = veio do botão da configuração: procura na hora e diz o resultado mesmo sem novidade. */
    static void verificar(Activity tela, String enderecoDoSistema, boolean aPedido) {
        long agora = System.currentTimeMillis();
        if (ocupado) return;
        if (!aPedido && agora - ultimaVerificacao < INTERVALO_MS) return;
        Uri base = Uri.parse(enderecoDoSistema);
        if (!"https".equalsIgnoreCase(base.getScheme()) || base.getAuthority() == null) return;
        ocupado = true;
        ultimaVerificacao = agora;
        String raiz = "https://" + base.getAuthority() + PASTA_NO_SERVIDOR;
        Context app = tela.getApplicationContext();
        new Thread(() -> {
            try {
                procurar(tela, app, raiz, aPedido);
            } catch (Exception falha) {
                if (aPedido) dizer(tela, app.getString(R.string.atualizacao_falhou, String.valueOf(falha.getMessage())));
            } finally {
                ocupado = false;
            }
        }, "atualizador").start();
    }

    static long versaoInstalada(Context app) {
        try {
            PackageInfo info = app.getPackageManager().getPackageInfo(app.getPackageName(), 0);
            return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
        } catch (Exception semVersao) {
            return Long.MAX_VALUE; // sem saber a versão, não atualiza
        }
    }

    private static void procurar(Activity tela, Context app, String raiz, boolean aPedido) throws Exception {
        JSONObject publicada = new JSONObject(new String(baixarTexto(raiz + "versao.json"), StandardCharsets.UTF_8));
        long codigo = publicada.getLong("versionCode");
        String nome = publicada.optString("versionName", String.valueOf(codigo));
        String arquivo = publicada.getString("arquivo");
        String impressao = publicada.getString("sha256");
        if (!arquivo.matches("[A-Za-z0-9._-]+\\.apk")) throw new IllegalStateException("nome de arquivo inválido");

        if (codigo <= versaoInstalada(app)) {
            if (aPedido) dizer(tela, app.getString(R.string.atualizacao_em_dia));
            return;
        }
        // Versão mínima exigida pelo sistema: abaixo dela a atualização não pode ser adiada.
        boolean obrigatoria = versaoInstalada(app) < publicada.optLong("minimo", 0);
        if (!aPedido && !obrigatoria && codigo == adiada) return;

        File destino = new File(app.getCacheDir(), "atualizacao.apk");
        String baixada = baixarArquivo(raiz + arquivo, destino);
        if (!baixada.equalsIgnoreCase(impressao)) {
            //noinspection ResultOfMethodCallIgnored
            destino.delete();
            throw new IllegalStateException("o arquivo baixado não confere com o publicado");
        }
        tela.runOnUiThread(() -> perguntar(tela, app, destino, codigo, nome, obrigatoria));
    }

    private static void perguntar(Activity tela, Context app, File arquivo, long codigo, String nome, boolean obrigatoria) {
        if (tela.isFinishing() || tela.isDestroyed()) return;
        if (perguntando) return;
        perguntando = true;
        AlertDialog.Builder pergunta = new AlertDialog.Builder(tela)
                .setTitle(R.string.atualizacao_titulo)
                .setMessage(app.getString(obrigatoria ? R.string.atualizacao_obrigatoria : R.string.atualizacao_pergunta, nome))
                .setOnDismissListener(d -> perguntando = false)
                .setCancelable(false)
                .setPositiveButton(R.string.atualizacao_instalar, (d, qual) -> {
                    try {
                        instalar(app, arquivo);
                    } catch (Exception falha) {
                        Toast.makeText(app, app.getString(R.string.atualizacao_falhou, String.valueOf(falha.getMessage())), Toast.LENGTH_LONG).show();
                    }
                });
        if (!obrigatoria) pergunta.setNegativeButton(R.string.atualizacao_depois, (d, qual) -> adiada = codigo);
        pergunta.show();
    }

    private static void instalar(Context app, File arquivo) throws Exception {
        PackageInstaller instalador = app.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams ajustes = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        ajustes.setAppPackageName(app.getPackageName());
        // Do Android 12 em diante o app pode atualizar a si mesmo sem a tela de confirmação do sistema.
        if (Build.VERSION.SDK_INT >= 31) ajustes.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        int id = instalador.createSession(ajustes);
        try (PackageInstaller.Session sessao = instalador.openSession(id)) {
            try (InputStream entrada = new FileInputStream(arquivo);
                 OutputStream saida = sessao.openWrite("coletor", 0, arquivo.length())) {
                copiar(entrada, saida, null);
                sessao.fsync(saida);
            }
            Intent resultado = new Intent(app, InstalacaoReceiver.class).setAction(ACAO_RESULTADO);
            int marcas = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            sessao.commit(PendingIntent.getBroadcast(app, id, resultado, marcas).getIntentSender());
        }
    }

    private static HttpURLConnection abrir(String endereco) throws Exception {
        HttpURLConnection conexao = (HttpURLConnection) new URL(endereco).openConnection();
        conexao.setConnectTimeout(TEMPO_DE_REDE_MS);
        conexao.setReadTimeout(TEMPO_DE_REDE_MS);
        conexao.setUseCaches(false);
        conexao.setInstanceFollowRedirects(false);
        int resposta = conexao.getResponseCode();
        if (resposta != 200) {
            conexao.disconnect();
            throw new IllegalStateException("o servidor respondeu " + resposta);
        }
        return conexao;
    }

    private static byte[] baixarTexto(String endereco) throws Exception {
        HttpURLConnection conexao = abrir(endereco);
        try (InputStream entrada = conexao.getInputStream()) {
            ByteArrayOutputStream texto = new ByteArrayOutputStream();
            byte[] pedaco = new byte[4096];
            int lido;
            while ((lido = entrada.read(pedaco)) > 0) {
                texto.write(pedaco, 0, lido);
                if (texto.size() > 64 * 1024) throw new IllegalStateException("resposta grande demais");
            }
            return texto.toByteArray();
        } finally {
            conexao.disconnect();
        }
    }

    /** Baixa para o arquivo e devolve a impressão SHA-256 do que chegou. */
    private static String baixarArquivo(String endereco, File destino) throws Exception {
        HttpURLConnection conexao = abrir(endereco);
        MessageDigest impressao = MessageDigest.getInstance("SHA-256");
        try (InputStream entrada = conexao.getInputStream(); OutputStream saida = new FileOutputStream(destino)) {
            copiar(entrada, saida, impressao);
        } finally {
            conexao.disconnect();
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : impressao.digest()) hex.append(String.format("%02x", b));
        return hex.toString();
    }

    private static void copiar(InputStream entrada, OutputStream saida, MessageDigest impressao) throws Exception {
        byte[] pedaco = new byte[64 * 1024];
        long total = 0;
        int lido;
        while ((lido = entrada.read(pedaco)) > 0) {
            total += lido;
            if (total > TAMANHO_MAXIMO) throw new IllegalStateException("arquivo grande demais");
            saida.write(pedaco, 0, lido);
            if (impressao != null) impressao.update(pedaco, 0, lido);
        }
    }

    private static void dizer(Activity tela, String texto) {
        tela.runOnUiThread(() -> Toast.makeText(tela.getApplicationContext(), texto, Toast.LENGTH_LONG).show());
    }
}