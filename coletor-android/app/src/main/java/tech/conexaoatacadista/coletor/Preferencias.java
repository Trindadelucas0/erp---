package tech.conexaoatacadista.coletor;

import android.content.Context;
import android.content.SharedPreferences;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.UUID;

/** O que fica guardado no aparelho: endereço do sistema e ajustes do leitor. */
final class Preferencias {
    private final SharedPreferences dados;
    private final String enderecoPadrao;

    Preferencias(Context contexto) {
        dados = contexto.getSharedPreferences("coletor", Context.MODE_PRIVATE);
        enderecoPadrao = contexto.getString(R.string.endereco_padrao);
    }

    String endereco() {
        String e = dados.getString("endereco", "").trim();
        return e.isEmpty() ? enderecoPadrao : e;
    }

    /** Leitura direta (o leitor avisa o app) ligada; desligada, só vale o leitor em modo teclado. */
    boolean leitorDireto() {
        return dados.getBoolean("leitorDireto", true);
    }

    /** Aviso próprio do aparelho, para modelos fora da lista. Vazio = não usa. */
    String acaoPropria() {
        return dados.getString("acaoPropria", "").trim();
    }

    String extraProprio() {
        return dados.getString("extraProprio", "").trim();
    }

    /** Prende o app na tela (o Android pede confirmação na primeira vez). */
    boolean travarNaTela() {
        return dados.getBoolean("travarNaTela", false);
    }

    /** Identificação deste aparelho no sistema: sorteada na primeira vez e mantida. */
    String idDoAparelho() {
        String id = dados.getString("idDoAparelho", "");
        if (id.isEmpty()) {
            id = UUID.randomUUID().toString();
            dados.edit().putString("idDoAparelho", id).apply();
        }
        return id;
    }

    /** A configuração tem senha? */
    boolean temSenha() {
        return !dados.getString("senhaDaConfiguracao", "").isEmpty();
    }

    boolean senhaConfere(String digitada) {
        return impressao(digitada).equals(dados.getString("senhaDaConfiguracao", ""));
    }

    /** Vazia = tira a senha. Fica guardada só a impressão dela, misturada com o id do aparelho. */
    void definirSenha(String nova) {
        dados.edit().putString("senhaDaConfiguracao", nova.isEmpty() ? "" : impressao(nova)).apply();
    }

    private String impressao(String senha) {
        try {
            byte[] bytes = MessageDigest.getInstance("SHA-256").digest((idDoAparelho() + "|" + senha).getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (byte b : bytes) hex.append(String.format("%02x", b));
            return hex.toString();
        } catch (Exception semAlgoritmo) {
            throw new IllegalStateException(semAlgoritmo);
        }
    }

    void gravar(String endereco, boolean leitorDireto, String acaoPropria, String extraProprio, boolean travarNaTela) {
        dados.edit()
                .putString("endereco", endereco.trim())
                .putBoolean("leitorDireto", leitorDireto)
                .putString("acaoPropria", acaoPropria.trim())
                .putString("extraProprio", extraProprio.trim())
                .putBoolean("travarNaTela", travarNaTela)
                .apply();
    }
}