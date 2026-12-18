package tech.conexaoatacadista.coletor;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.widget.Toast;

/** Recebe do Android o andamento da instalação pedida pelo Atualizador. Não é aberto a outros apps. */
public class InstalacaoReceiver extends BroadcastReceiver {
    @Override
    @SuppressWarnings("deprecation")
    public void onReceive(Context contexto, Intent aviso) {
        if (!Atualizador.ACAO_RESULTADO.equals(aviso.getAction())) return;
        int situacao = aviso.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (situacao == PackageInstaller.STATUS_SUCCESS) return;
        if (situacao == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            // O Android quer que a pessoa confirme: abre a tela de confirmação dele.
            Intent confirmar = aviso.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirmar == null) return;
            try {
                contexto.startActivity(confirmar.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } catch (RuntimeException naoAbriu) {
                Toast.makeText(contexto, contexto.getString(R.string.atualizacao_falhou, String.valueOf(naoAbriu.getMessage())), Toast.LENGTH_LONG).show();
            }
            return;
        }
        String detalhe = aviso.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
        Toast.makeText(contexto, contexto.getString(R.string.atualizacao_falhou, detalhe == null ? String.valueOf(situacao) : detalhe), Toast.LENGTH_LONG).show();
    }
}