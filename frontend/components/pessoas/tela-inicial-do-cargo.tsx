'use client'

/** Escolha da primeira tela que quem ocupa o cargo vê ao entrar. Só mostra as telas que o cargo acessa. */
import { classesCampo } from '@/components/ui/classes-campo'
import { GRUPOS_DO_MENU } from '@/lib/menu-grupos'
import { paginasParaInicio, rotuloDaPagina, rotuloTelaInicial, telaPadrao } from '@/lib/tela-inicial'
import type { PaginaDoSistema } from '@/types/sessao'

type Props = {
  /** Telas que o cargo acessa, com as permissões marcadas agora. */
  paginas: readonly PaginaDoSistema[]
  valor: string | null
  aoMudar: (valor: string | null) => void
}

export function TelaInicialDoCargo({ paginas, valor, aoMudar }: Props) {
  const opcoes = paginasParaInicio(paginas)
  const grupos = GRUPOS_DO_MENU.map((g) => ({ rotulo: g.rotulo, itens: opcoes.filter((p) => g.chaves.includes(p.chave)) }))
  const outras = opcoes.filter((p) => !GRUPOS_DO_MENU.some((g) => g.chaves.includes(p.chave)))
  const semAcesso = !!valor && !opcoes.some((p) => p.chave === valor)

  return (
    <div className="max-w-md space-y-1.5">
      <label htmlFor="tela-inicial" className="block text-sm font-medium">
        Primeira tela ao entrar no sistema
      </label>
      <select
        id="tela-inicial"
        name="tela-inicial"
        className={classesCampo}
        value={valor ?? ''}
        onChange={(e) => aoMudar(e.target.value || null)}
        aria-invalid={semAcesso}
        aria-describedby={semAcesso ? 'tela-inicial-aviso tela-inicial-ajuda' : 'tela-inicial-ajuda'}
      >
        <option value="">Padrão do sistema ({telaPadrao(paginas)})</option>
        {semAcesso && <option value={valor}>{rotuloTelaInicial(valor)} (sem acesso)</option>}
        {[...grupos, { rotulo: 'Outras telas', itens: outras }]
          .filter((g) => g.itens.length > 0)
          .map((g) => (
            <optgroup key={g.rotulo} label={g.rotulo}>
              {g.itens.map((p) => (
                <option key={p.chave} value={p.chave}>
                  {rotuloDaPagina(p)}
                </option>
              ))}
            </optgroup>
          ))}
      </select>
      {semAcesso && (
        <p id="tela-inicial-aviso" role="alert" className="text-sm text-destructive">
          O cargo não tem mais acesso a “{rotuloTelaInicial(valor)}”. Escolha outra tela ou marque o acesso na aba “Permissões”. Se salvar assim, volta para o padrão.
        </p>
      )}
      <p id="tela-inicial-ajuda" className="text-xs text-muted-foreground">
        Aparecem só as telas marcadas na aba “Permissões”. Vale no próximo login. No coletor, a pessoa continua entrando na tela do coletor.
      </p>
    </div>
  )
}
