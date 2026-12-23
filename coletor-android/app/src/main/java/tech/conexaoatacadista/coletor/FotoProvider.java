package tech.conexaoatacadista.coletor;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

/**
 * Empresta à câmera do aparelho o arquivo em que ela grava a foto, e à página o mesmo arquivo para enviar.
 * As fotos ficam só na pasta temporária do app: não vão para a galeria. Ninguém de fora acessa sem a
 * permissão dada na hora (exported=false + grantUriPermissions).
 */
public final class FotoProvider extends ContentProvider {
    private static final String PASTA = "fotos";
    private static final long VALIDADE_MS = 60L * 60 * 1000;

    /** Endereço de um arquivo novo para a câmera gravar. Aproveita e apaga as fotos antigas. */
    static Uri nova(Context contexto) {
        File pasta = pasta(contexto);
        File[] antigas = pasta.listFiles();
        if (antigas != null) {
            for (File f : antigas) if (System.currentTimeMillis() - f.lastModified() > VALIDADE_MS) f.delete();
        }
        return new Uri.Builder().scheme("content").authority(contexto.getPackageName() + ".fotos")
                .appendPath("foto-" + System.currentTimeMillis() + ".jpg").build();
    }

    /** A câmera gravou mesmo alguma coisa? */
    static boolean temConteudo(Context contexto, Uri uri) {
        try {
            return arquivo(contexto, uri).length() > 0;
        } catch (FileNotFoundException semArquivo) {
            return false;
        }
    }

    private static File pasta(Context contexto) {
        File pasta = new File(contexto.getCacheDir(), PASTA);
        pasta.mkdirs();
        return pasta;
    }

    private static File arquivo(Context contexto, Uri uri) throws FileNotFoundException {
        String nome = uri.getLastPathSegment();
        if (nome == null || !nome.matches("foto-\\d+\\.jpg")) throw new FileNotFoundException(String.valueOf(uri));
        return new File(pasta(contexto), nome);
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String modo) throws FileNotFoundException {
        return ParcelFileDescriptor.open(arquivo(getContext(), uri), ParcelFileDescriptor.parseMode(modo));
    }

    @Override
    public Cursor query(Uri uri, String[] colunas, String filtro, String[] valores, String ordem) {
        String[] pedidas = colunas != null ? colunas : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        Object[] linha = new Object[pedidas.length];
        try {
            File f = arquivo(getContext(), uri);
            for (int i = 0; i < pedidas.length; i++) {
                if (OpenableColumns.DISPLAY_NAME.equals(pedidas[i])) linha[i] = f.getName();
                else if (OpenableColumns.SIZE.equals(pedidas[i])) linha[i] = f.length();
            }
        } catch (FileNotFoundException semArquivo) {
            return null;
        }
        MatrixCursor resposta = new MatrixCursor(pedidas, 1);
        resposta.addRow(linha);
        return resposta;
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public String getType(Uri uri) {
        return "image/jpeg";
    }

    @Override
    public Uri insert(Uri uri, ContentValues valores) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int delete(Uri uri, String filtro, String[] valores) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int update(Uri uri, ContentValues valores, String filtro, String[] argumentos) {
        throw new UnsupportedOperationException();
    }
}
