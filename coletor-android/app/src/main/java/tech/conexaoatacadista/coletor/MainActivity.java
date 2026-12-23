package tech.conexaoatacadista.coletor;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.media.AudioManager;
import android.media.ToneGenerator;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.MediaStore;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONObject;

/**
 * Tela única do coletor: mostra as telas de logística do sistema em tela cheia e entrega a
 * leitura do leitor embutido direto à página (evento "leitura-coletor"), sem teclado.
 * As regras continuam todas no servidor; o app não guarda nada do negócio.
 */
public class MainActivity extends Activity {
    /** Voltar apertado este número de vezes seguidas abre a configuração. */
    private static final int TOQUES_PARA_CONFIGURAR = 5;
    private static final long JANELA_DOS_TOQUES_MS = 3000;

    private static final int PEDIDO_DE_FOTO = 2;

    private Preferencias prefs;
    private WebView web;
    private LinearLayout telaDeErro;
    private TextView textoDoErro;
    private BroadcastReceiver receptor;
    private ToneGenerator tom;
    private boolean falhouAoCarregar;
    private String enderecoCarregado = "";
    private int toquesEmVoltar;
    private long primeiroToqueEm;
    /** A página pediu para seguir acordado (operador disponível ou com missão). */
    private boolean manterAtivo;
    /** O app está na frente, com a tela ligada. */
    private boolean naFrente;
    /** A página está esperando uma foto (ou arquivo): sem resposta, o botão dela não funciona de novo. */
    private ValueCallback<Uri[]> esperandoFoto;
    private Uri fotoDaCamera;
    /** Com o app aberto o dia todo, procura versão nova de tempos em tempos, sem ninguém pedir. */
    private final Handler relogio = new Handler(Looper.getMainLooper());
    private final Runnable procurarAtualizacao = new Runnable() {
        @Override
        public void run() {
            Atualizador.verificar(MainActivity.this, prefs.endereco(), false);
            relogio.postDelayed(this, Atualizador.INTERVALO_MS + 1000);
        }
    };

    @Override
    protected void onCreate(Bundle estado) {
        super.onCreate(estado);
        prefs = new Preferencias(this);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        FrameLayout raiz = new FrameLayout(this);
        web = new WebView(this);
        raiz.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        telaDeErro = montarTelaDeErro();
        raiz.addView(telaDeErro, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(raiz);
        Barras.respeitar(this, raiz);

        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::aoVoltar);
        }
        Avisos.criarCanais(this);
        // Android 13 em diante: o aviso de convocação precisa da permissão de notificações.
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
        }
        prepararNavegador();
        if (estado != null) web.restoreState(estado);
        else carregar();
    }

    private void prepararNavegador() {
        WebSettings ajustes = web.getSettings();
        ajustes.setJavaScriptEnabled(true);
        ajustes.setDomStorageEnabled(true);
        // O bipe da convocação toca sem a pessoa ter tocado na tela.
        ajustes.setMediaPlaybackRequiresUserGesture(false);
        ajustes.setSupportZoom(false);
        ajustes.setUserAgentString(ajustes.getUserAgentString() + " ColetorApp/" + versaoDoApp());
        web.addJavascriptInterface(new Ponte(), "ColetorApp");
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> resposta, FileChooserParams pedido) {
                responderFoto(null);
                esperandoFoto = resposta;
                Intent abrir = pedido.isCaptureEnabled() ? camera() : pedido.createIntent();
                try {
                    startActivityForResult(abrir, PEDIDO_DE_FOTO);
                } catch (ActivityNotFoundException | SecurityException naoAbriu) {
                    responderFoto(null);
                    Toast.makeText(MainActivity.this, R.string.sem_camera, Toast.LENGTH_LONG).show();
                }
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest pedido) {
                // Só o sistema abre aqui dentro. Para fora, só o telefone e o mapa das entregas.
                if (mesmoServidor(pedido.getUrl())) return false;
                abrirPorFora(pedido.getUrl());
                return true;
            }

            @Override
            public void onPageStarted(WebView v, String url, Bitmap icone) {
                falhouAoCarregar = false;
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest pedido, WebResourceError erro) {
                if (!pedido.isForMainFrame()) return;
                falhouAoCarregar = true;
                mostrarErro(String.valueOf(erro.getDescription()));
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                if (!falhouAoCarregar) telaDeErro.setVisibility(View.GONE);
            }
        });
    }

    private boolean mesmoServidor(Uri destino) {
        Uri base = Uri.parse(prefs.endereco());
        return destino.getHost() != null && destino.getHost().equalsIgnoreCase(base.getHost());
    }

    private Intent camera() {
        fotoDaCamera = FotoProvider.nova(this);
        Intent camera = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        camera.putExtra(MediaStore.EXTRA_OUTPUT, fotoDaCamera);
        camera.setClipData(ClipData.newRawUri("", fotoDaCamera));
        camera.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        return camera;
    }

    private void responderFoto(Uri[] fotos) {
        ValueCallback<Uri[]> resposta = esperandoFoto;
        esperandoFoto = null;
        fotoDaCamera = null;
        if (resposta != null) resposta.onReceiveValue(fotos);
    }

    @Override
    protected void onActivityResult(int pedido, int resultado, Intent dados) {
        super.onActivityResult(pedido, resultado, dados);
        if (pedido != PEDIDO_DE_FOTO) return;
        Uri daCamera = fotoDaCamera;
        if (resultado != RESULT_OK) responderFoto(null);
        else if (daCamera != null) responderFoto(FotoProvider.temConteudo(this, daCamera) ? new Uri[]{daCamera} : null);
        else responderFoto(WebChromeClient.FileChooserParams.parseResult(resultado, dados));
    }

    private void abrirPorFora(Uri destino) {
        boolean telefone = "tel".equalsIgnoreCase(destino.getScheme());
        boolean mapa = "https".equalsIgnoreCase(destino.getScheme()) && "www.google.com".equalsIgnoreCase(destino.getHost())
                && destino.getPath() != null && destino.getPath().startsWith("/maps/");
        if (!telefone && !mapa) return;
        try {
            // Telefone: abre o discador com o número; quem liga é a pessoa.
            startActivity(new Intent(telefone ? Intent.ACTION_DIAL : Intent.ACTION_VIEW, destino));
        } catch (ActivityNotFoundException | SecurityException naoAbriu) {
            Toast.makeText(this, telefone ? R.string.sem_telefone : R.string.sem_mapa, Toast.LENGTH_LONG).show();
        }
    }

    private void carregar() {
        enderecoCarregado = prefs.endereco();
        telaDeErro.setVisibility(View.GONE);
        web.loadUrl(enderecoCarregado);
    }

    private LinearLayout montarTelaDeErro() {
        int margem = (int) (24 * getResources().getDisplayMetrics().density);
        LinearLayout tela = new LinearLayout(this);
        tela.setOrientation(LinearLayout.VERTICAL);
        tela.setGravity(Gravity.CENTER);
        tela.setPadding(margem, margem, margem, margem);
        tela.setBackgroundColor(0xFFFFFFFF);
        tela.setVisibility(View.GONE);

        textoDoErro = new TextView(this);
        textoDoErro.setTextSize(18);
        textoDoErro.setTextColor(0xFF111111);
        textoDoErro.setGravity(Gravity.CENTER);
        tela.addView(textoDoErro);

        Button tentar = new Button(this);
        tentar.setText(R.string.tentar_de_novo);
        tentar.setOnClickListener(v -> carregar());
        tela.addView(tentar, botaoLargo(margem));

        Button configurar = new Button(this);
        configurar.setText(R.string.abrir_configuracao);
        configurar.setOnClickListener(v -> abrirConfiguracao());
        tela.addView(configurar, botaoLargo(margem / 2));
        return tela;
    }

    private LinearLayout.LayoutParams botaoLargo(int margemDeCima) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        p.topMargin = margemDeCima;
        return p;
    }

    private void mostrarErro(String detalhe) {
        textoDoErro.setText(getString(R.string.sem_conexao, prefs.endereco(), detalhe));
        telaDeErro.setVisibility(View.VISIBLE);
    }

    private void abrirConfiguracao() {
        startActivity(new Intent(this, ConfigActivity.class));
    }

    @Override
    protected void onResume() {
        super.onResume();
        naFrente = true;
        Avisos.limparConvocacao(this);
        web.onResume();
        // Voltou da configuração com outro endereço: abre o novo.
        if (!enderecoCarregado.equals(prefs.endereco())) carregar();
        relogio.removeCallbacks(procurarAtualizacao);
        relogio.post(procurarAtualizacao);
        if (prefs.leitorDireto()) receptor = Leitores.ligar(this, prefs, this::entregarLeitura);
        if (prefs.travarNaTela()) {
            try {
                startLockTask();
            } catch (RuntimeException naoDeixou) {
                // O aparelho não permitiu prender o app: segue sem travar.
            }
        }
    }

    @Override
    protected void onPause() {
        relogio.removeCallbacks(procurarAtualizacao);
        Leitores.desligar(this, receptor);
        receptor = null;
        naFrente = false;
        // Disponível ou com missão: a página segue rodando para a convocação chegar com a tela apagada.
        if (!manterAtivo) web.onPause();
        super.onPause();
    }

    @Override
    protected void onSaveInstanceState(Bundle estado) {
        super.onSaveInstanceState(estado);
        web.saveState(estado);
    }

    @Override
    protected void onDestroy() {
        responderFoto(null);
        if (tom != null) tom.release();
        ligarServico(false);
        web.destroy();
        super.onDestroy();
    }

    /** Entrega a leitura à página. A tela que souber tratar marca o evento; senão vai para o campo com o foco. */
    private void entregarLeitura(String valor) {
        String js = "window.dispatchEvent(new CustomEvent('leitura-coletor',{detail:{valor:" + JSONObject.quote(valor) + "},cancelable:true}))";
        web.post(() -> web.evaluateJavascript(js, null));
    }

    /** Android antigo (até o 12): o Voltar chega como tecla. Do 13 em diante, pelo registro feito em onCreate. */
    @SuppressLint("GestureBackNavigation")
    @Override
    public boolean onKeyDown(int tecla, KeyEvent evento) {
        if (tecla != KeyEvent.KEYCODE_BACK || Build.VERSION.SDK_INT >= 33) return super.onKeyDown(tecla, evento);
        aoVoltar();
        return true;
    }

    private void aoVoltar() {
        long agora = System.currentTimeMillis();
        if (agora - primeiroToqueEm > JANELA_DOS_TOQUES_MS) {
            primeiroToqueEm = agora;
            toquesEmVoltar = 0;
        }
        if (++toquesEmVoltar >= TOQUES_PARA_CONFIGURAR) {
            toquesEmVoltar = 0;
            abrirConfiguracao();
            return;
        }
        // Voltar anda dentro do sistema; na primeira tela não fecha o app.
        if (web.canGoBack()) web.goBack();
    }

    private void ligarServico(boolean ligar) {
        Intent servico = new Intent(this, ServicoAtivo.class);
        try {
            if (!ligar) stopService(servico);
            else if (Build.VERSION.SDK_INT >= 26) startForegroundService(servico);
            else startService(servico);
        } catch (RuntimeException naoDeixou) {
            // O Android não deixou (app fora da frente, economia de bateria): segue sem o serviço.
        }
    }

    private String versaoDoApp() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (Exception semVersao) {
            return "?";
        }
    }

    /** O que a página pode pedir ao aparelho (objeto ColetorApp na janela). */
    private final class Ponte {
        /** Retorno da leitura sem olhar a tela: curto = certa; longo e grave = errada. */
        @JavascriptInterface
        public void avisar(boolean certa) {
            try {
                if (tom == null) tom = new ToneGenerator(AudioManager.STREAM_MUSIC, 100);
                tom.startTone(certa ? ToneGenerator.TONE_PROP_BEEP : ToneGenerator.TONE_CDMA_ABBR_ALERT, certa ? 80 : 450);
            } catch (RuntimeException semSom) {
                // Aparelho sem saída de som disponível: fica só a vibração.
            }
            Vibrator vibrador = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrador == null || !vibrador.hasVibrator()) return;
            long ms = certa ? 60 : 500;
            if (Build.VERSION.SDK_INT >= 26) vibrador.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
            else vibrador.vibrate(ms);
        }

        @JavascriptInterface
        public String versao() {
            return versaoDoApp();
        }

        /** Identificação do aparelho para a lista de coletores do gestor. */
        @JavascriptInterface
        public String aparelho() {
            try {
                return new JSONObject()
                        .put("id", prefs.idDoAparelho())
                        .put("modelo", (Build.MANUFACTURER + " " + Build.MODEL).trim())
                        .put("android", Build.VERSION.RELEASE)
                        .put("versao", versaoDoApp())
                        .put("codigo", Atualizador.versaoInstalada(getApplicationContext()))
                        .toString();
            } catch (Exception semDados) {
                return "{}";
            }
        }

        /** Convocação: com o app fora da frente (ou a tela apagada), o aviso é do próprio Android. */
        @JavascriptInterface
        public void convocar(String titulo, String texto) {
            runOnUiThread(() -> {
                if (!naFrente) Avisos.convocar(getApplicationContext(), String.valueOf(titulo), String.valueOf(texto));
            });
        }

        /** A página liga quando o operador fica disponível ou tem missão; desliga quando não tem mais. */
        @JavascriptInterface
        public void manterAtivo(boolean ativo) {
            runOnUiThread(() -> {
                if (manterAtivo == ativo) return;
                manterAtivo = ativo;
                ligarServico(ativo);
                if (!ativo && !naFrente) web.onPause();
            });
        }
    }
}