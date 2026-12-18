package tech.conexaoatacadista.coletor;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Insets;
import android.os.Build;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;

/**
 * Do Android 15 em diante o app desenha a tela inteira, por baixo da barra de horas e da barra de
 * navegação. Aqui o conteúdo é afastado dessas barras (e do teclado), para nada ficar coberto.
 * Nos Androids anteriores o próprio sistema já faz esse afastamento.
 */
final class Barras {
    private Barras() {}

    static void respeitar(Activity tela, View raiz) {
        if (Build.VERSION.SDK_INT < 35) return;
        raiz.setBackgroundColor(Color.WHITE);
        final int esquerda = raiz.getPaddingLeft(), cima = raiz.getPaddingTop();
        final int direita = raiz.getPaddingRight(), baixo = raiz.getPaddingBottom();
        raiz.setOnApplyWindowInsetsListener((v, areas) -> {
            Insets i = areas.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            v.setPadding(esquerda + i.left, cima + i.top, direita + i.right, baixo + i.bottom);
            return WindowInsets.CONSUMED;
        });
        // Fundo branco atrás das barras: os ícones do sistema (hora, bateria) ficam escuros para aparecer.
        WindowInsetsController controle = tela.getWindow().getInsetsController();
        if (controle != null) {
            int claro = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            controle.setSystemBarsAppearance(claro, claro);
        }
        raiz.requestApplyInsets();
    }
}