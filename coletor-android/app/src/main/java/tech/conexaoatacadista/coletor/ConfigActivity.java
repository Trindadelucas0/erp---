package tech.conexaoatacadista.coletor;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.os.Bundle;
import android.text.InputType;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebStorage;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

/**
 * Configuração do aparelho: endereço do sistema e ajustes do leitor. Abre pelo atalho do
 * ícone (toque longo), pela tela de erro, ou apertando Voltar 5 vezes seguidas.
 */
public class ConfigActivity extends Activity {
    private Preferencias prefs;
    private EditText endereco;
    private Switch leitorDireto;
    private EditText acaoPropria;
    private EditText extraProprio;
    private Switch travar;
    private TextView ultimaLeitura;
    private EditText novaSenha;
    private BroadcastReceiver receptor;

    @Override
    protected void onCreate(Bundle estado) {
        super.onCreate(estado);
        prefs = new Preferencias(this);
        setTitle(R.string.configuracao);

        if (prefs.temSenha()) pedirSenha();
        else mostrarConfiguracao();
    }

    /** Com senha definida, nada da configuração aparece antes de ela ser digitada. */
    private void pedirSenha() {
        int margem = (int) (16 * getResources().getDisplayMetrics().density);
        LinearLayout lista = new LinearLayout(this);
        lista.setOrientation(LinearLayout.VERTICAL);
        lista.setPadding(margem, margem, margem, margem);
        EditText senha = campo(lista, R.string.senha_pedir, "", InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        Button entrar = botao(lista, R.string.senha_entrar);
        entrar.setOnClickListener(v -> {
            if (prefs.senhaConfere(senha.getText().toString())) {
                mostrarConfiguracao();
            } else {
                senha.setText("");
                senha.setError(getString(R.string.senha_errada));
                senha.requestFocus();
            }
        });
        texto(lista, R.string.senha_esqueci, 14);
        ScrollView rolagem = new ScrollView(this);
        rolagem.addView(lista);
        setContentView(rolagem);
        Barras.respeitar(this, rolagem);
        senha.requestFocus();
    }

    private void mostrarConfiguracao() {
        int margem = (int) (16 * getResources().getDisplayMetrics().density);
        LinearLayout lista = new LinearLayout(this);
        lista.setOrientation(LinearLayout.VERTICAL);
        lista.setPadding(margem, margem, margem, margem);

        texto(lista, prefs.temSenha() ? R.string.senha_com : R.string.senha_sem, 16);
        novaSenha = campo(lista, R.string.senha_nova, "", InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        if (prefs.temSenha()) {
            Button tirar = botao(lista, R.string.senha_tirar);
            tirar.setOnClickListener(v -> {
                prefs.definirSenha("");
                Toast.makeText(this, R.string.senha_tirada, Toast.LENGTH_LONG).show();
                tirar.setEnabled(false);
            });
        }

        endereco = campo(lista, R.string.rotulo_endereco, prefs.endereco(), InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);

        leitorDireto = chave(lista, R.string.rotulo_leitor_direto, prefs.leitorDireto());
        texto(lista, R.string.ajuda_leitor_direto, 14);

        ultimaLeitura = texto(lista, R.string.ultima_leitura_nenhuma, 16);

        Button zebra = botao(lista, R.string.configurar_zebra);
        zebra.setOnClickListener(v -> {
            Leitores.configurarZebra(this);
            Toast.makeText(this, R.string.zebra_pedido_enviado, Toast.LENGTH_LONG).show();
        });

        acaoPropria = campo(lista, R.string.rotulo_acao_propria, prefs.acaoPropria(), InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        extraProprio = campo(lista, R.string.rotulo_extra_proprio, prefs.extraProprio(), InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);

        travar = chave(lista, R.string.rotulo_travar, prefs.travarNaTela());
        texto(lista, R.string.ajuda_travar, 14);

        Button salvar = botao(lista, R.string.salvar);
        salvar.setOnClickListener(v -> salvar());

        Button sair = botao(lista, R.string.sair_da_conta);
        sair.setOnClickListener(v -> {
            CookieManager.getInstance().removeAllCookies(null);
            WebStorage.getInstance().deleteAllData();
            Toast.makeText(this, R.string.conta_removida, Toast.LENGTH_LONG).show();
        });

        TextView versao = texto(lista, R.string.versao_instalada, 14);
        versao.setText(getString(R.string.versao_instalada, versaoDoApp()));
        Button atualizar = botao(lista, R.string.procurar_atualizacao);
        atualizar.setOnClickListener(v -> Atualizador.verificar(this, prefs.endereco(), true));

        ScrollView rolagem = new ScrollView(this);
        rolagem.addView(lista);
        setContentView(rolagem);
        Barras.respeitar(this, rolagem);
    }

    private void salvar() {
        String novo = endereco.getText().toString().trim();
        if (!novo.startsWith("https://")) {
            endereco.setError(getString(R.string.erro_endereco));
            endereco.requestFocus();
            return;
        }
        String senha = novaSenha.getText().toString();
        if (!senha.isEmpty() && !senha.matches("\\d{4,12}")) {
            novaSenha.setError(getString(R.string.senha_invalida));
            novaSenha.requestFocus();
            return;
        }
        if (!senha.isEmpty()) prefs.definirSenha(senha);
        boolean travava = prefs.travarNaTela();
        prefs.gravar(novo, leitorDireto.isChecked(), acaoPropria.getText().toString(), extraProprio.getText().toString(), travar.isChecked());
        if (travava && !travar.isChecked()) {
            try {
                stopLockTask();
            } catch (RuntimeException naoEstavaPreso) {
                // nada a fazer
            }
        }
        Toast.makeText(this, R.string.configuracao_salva, Toast.LENGTH_SHORT).show();
        finish();
    }

    @Override
    protected void onResume() {
        super.onResume();
        // Teste do leitor: o que chegar aparece em "Última leitura", com os ajustes já gravados.
        receptor = Leitores.ligar(this, prefs, valor -> {
            if (ultimaLeitura != null) ultimaLeitura.setText(getString(R.string.ultima_leitura, valor));
        });
    }

    @Override
    protected void onPause() {
        Leitores.desligar(this, receptor);
        receptor = null;
        super.onPause();
    }

    private String versaoDoApp() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (Exception semVersao) {
            return "?";
        }
    }

    private TextView texto(LinearLayout lista, int recurso, int tamanho) {
        TextView t = new TextView(this);
        t.setText(recurso);
        t.setTextSize(tamanho);
        lista.addView(t, linha());
        return t;
    }

    private EditText campo(LinearLayout lista, int rotulo, String valor, int tipo) {
        TextView r = texto(lista, rotulo, 16);
        EditText c = new EditText(this);
        c.setId(android.view.View.generateViewId());
        c.setInputType(tipo);
        c.setSingleLine(true);
        c.setText(valor);
        r.setLabelFor(c.getId());
        lista.addView(c, linha());
        return c;
    }

    private Switch chave(LinearLayout lista, int rotulo, boolean ligada) {
        Switch s = new Switch(this);
        s.setText(rotulo);
        s.setTextSize(16);
        s.setChecked(ligada);
        s.setMinHeight((int) (48 * getResources().getDisplayMetrics().density));
        lista.addView(s, linha());
        return s;
    }

    private Button botao(LinearLayout lista, int rotulo) {
        Button b = new Button(this);
        b.setText(rotulo);
        lista.addView(b, linha());
        return b;
    }

    private LinearLayout.LayoutParams linha() {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        p.topMargin = (int) (12 * getResources().getDisplayMetrics().density);
        return p;
    }
}