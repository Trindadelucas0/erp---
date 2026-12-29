'use client'

/** Um produto por dentro: os três números, cada lugar onde ele está e o que dá para fazer em cada um. */
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { Button } from '@/components/ui/button'
import { AvisoDaTela, Situacao, type AvisoTela } from '@/components/estoque/pecas-estoque'
import { FormCorrigirSaldo } from '@/components/estoque/onde-esta/form-corrigir-saldo'
import { FormTransferir, type Galpao } from '@/components/estoque/onde-esta/form-transferir'
import { MovimentosDeEndereco } from '@/components/estoque/onde-esta/movimentos-de-endereco'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { formatarQtd } from '@/lib/missoes-separacao'
import { pickingAbaixoDoMinimo } from '@/lib/saldo-endereco'
import type { LinhaSaldoProduto } from '@/lib/servidor/estoque-enderecos'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'

type Lugar = LinhaSaldoProduto['enderecos'][number]
type Venda = { qtdFisica: number; qtdReservada: number; qtdBloqueada: number; qtdDisponivel: number }
type Dados = { linha: LinhaSaldoProduto; galpoes: Galpao[]; venda: Venda }
type Ordem = { numero: number; quantidade: number | null; origemCodigo: string | null; destinoCodigo: string | null }
type Formulario = { tipo: 'corrigir'; endereco: string | null } | { tipo: 'transferir'; origem: string } | null

const EXPLICACAO: Record<string, string> = {
  picking: 'Picking: a separação pega aqui primeiro',
  pulmao: 'Pulmão: reserva do picking',
  recebimento: 'Recebimento: chegou e ainda não foi guardado',
  expedicao: 'Expedição: separado, esperando sair',
  avaria: 'Avaria: não pode ser vendido',
  transito: 'Em trânsito entre galpões: conclua a transferência na chegada',
}

type Props = { produtoId: string; versao: number; podeGravar: boolean; aoMudar: () => void; aoVoltar: () => void; aoImprimir: () => void }

export function PainelProduto({ produtoId, versao, podeGravar, aoMudar, aoVoltar, aoImprimir }: Props) {
  const { perfil } = useSessaoDoUsuario()
  const temTela = (chave: string) => !!perfil && (perfil.ehAdmin || perfil.paginasPermitidas.some((p) => p.chave === chave))
  const [dados, setDados] = useState<Dados | null>(null)
  const [aviso, setAviso] = useState<AvisoTela>(null)
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [formulario, setFormulario] = useState<Formulario>(null)
  const [movimentosAbertos, setMovimentosAbertos] = useState(false)
  const titulo = useRef<HTMLHeadingElement>(null)

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<{ linhas: LinhaSaldoProduto[]; galpoes: Galpao[]; venda: Venda }>('/estoque-enderecos', { params: { produtoId } })
      if (!data.linhas[0]) return setErro('Este produto não foi encontrado, está inativo ou não controla estoque.')
      setDados({ linha: data.linhas[0], galpoes: data.galpoes, venda: data.venda })
      setErro('')
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível carregar o produto.'))
    }
  }, [produtoId])
  useEffect(() => {
    void carregar()
  }, [carregar, versao])

  /** Terminou uma ação: fecha o formulário, diz o resultado e atualiza a lista e a faixa (que atualizam este painel). */
  function concluir(texto: string) {
    setFormulario(null)
    setAviso({ tipo: 'ok', texto })
    aoMudar()
    titulo.current?.focus()
  }
  function abrir(f: Formulario) {
    setAviso(null)
    setFormulario(f)
  }
  async function enviar<T>(rota: string, corpo: object, dizer: (dados: T) => string, falhou: string) {
    setOcupado(true)
    setAviso(null)
    try {
      const { data } = await clienteHttp.post<T>(rota, corpo)
      concluir(dizer(data))
    } catch (falha) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(falha, falhou) })
    } finally {
      setOcupado(false)
    }
  }

  const voltar = (
    <Button type="button" variant="outline" className="h-11 lg:hidden" onClick={aoVoltar}>
      Voltar à lista
    </Button>
  )
  if (erro || !dados) {
    return (
      <div className="space-y-3">
        {voltar}
        {erro ? <p role="alert" className="text-sm text-destructive">{erro}</p> : <p className="text-sm text-muted-foreground">Carregando o produto…</p>}
      </div>
    )
  }

  const { linha: l, galpoes, venda } = dados
  const un = l.unidade
  const ordens = (lista: Ordem[]) => lista.map((r) => `tarefa nº ${r.numero}, ${formatarQtd(Number(r.quantidade ?? 0))} ${un} para ${r.destinoCodigo ?? 'endereço a definir'}`).join('; ')
  const guardar = () =>
    void enviar<{ requisicoes: Ordem[] }>('/estoque-enderecos/guardar', { produtoId }, (d) => `Guarda criada: ${ordens(d.requisicoes)}. O sistema chama quem vai guardar.`, 'Não foi possível criar a guarda.')
  const pedirBaixa = () =>
    void enviar('/estoque-enderecos/encerrar-a-enderecar', { produtoId }, () => `Pedido enviado ao supervisor: baixar ${formatarQtd(l.aEnderecar)} ${un} que não foram achados. O estoque só muda quando ele aprovar, em Inventário.`, 'Não foi possível pedir a baixa.')
  const repor = () =>
    void enviar<{ requisicoes: Ordem[] }>(
      '/estoque-enderecos/repor',
      { produtoId },
      (d) => (d.requisicoes.length ? `Reposição criada: ${ordens(d.requisicoes)}. O sistema chama quem vai repor.` : 'Nenhuma reposição criada: não há saldo livre no pulmão, ou a mercadoria já está vindo de outro galpão.'),
      'Não foi possível criar a reposição.'
    )
  const contar = (endereco: string) =>
    void enviar<{ requisicao: { numero: number } }>('/estoque-enderecos/contar', { produtoId, endereco }, (d) => `Contagem de ${endereco} pedida (tarefa nº ${d.requisicao.numero}). O sistema chama quem vai contar.`, 'Não foi possível pedir a contagem.')

  const numeros = [
    { valor: l.estoque, rotulo: 'no estoque' },
    { valor: venda.qtdReservada, rotulo: 'prometidos a pedidos' },
    ...(venda.qtdBloqueada > 0 ? [{ valor: venda.qtdBloqueada, rotulo: 'bloqueados para venda' }] : []),
    { valor: venda.qtdDisponivel, rotulo: 'livres para vender' },
  ]

  function reposicaoDo(e: Lugar) {
    if (!pickingAbaixoDoMinimo(e)) return null
    if (e.reposicaoAberta != null) return <p className="text-sm">Reposição a caminho: tarefa nº {e.reposicaoAberta}.</p>
    const noPulmao = l.enderecos
      .filter((x) => x.tipo === 'pulmao' && x.galpaoId === e.galpaoId && !x.foraDeUso && !x.bloqueadoAteContagem)
      .reduce((soma, x) => soma + Math.max(0, x.quantidade - x.reservado), 0)
    const emOutro = l.enderecos.some((x) => x.tipo === 'pulmao' && x.galpaoId !== e.galpaoId && !x.foraDeUso && x.quantidade > x.reservado)
    return (
      <div className="space-y-2 rounded-md bg-amber-500/20 p-3">
        <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
          {e.maximo ? `Faltam ${formatarQtd(e.maximo - e.quantidade)} para encher o picking. ` : 'O picking está abaixo do mínimo. '}
          {noPulmao > 0 ? `O pulmão tem ${formatarQtd(noPulmao)}.` : emOutro ? 'Só há pulmão em outro galpão.' : 'O pulmão não tem saldo livre.'}
        </p>
        {podeGravar && (noPulmao > 0 || emOutro) ? (
          <Button type="button" name="criar-reposicao" className="h-11 w-full" disabled={ocupado} onClick={repor}>
            {noPulmao > 0 ? 'Criar reposição' : 'Trazer do outro galpão'}
          </Button>
        ) : null}
      </div>
    )
  }

  function lugar(e: Lugar) {
    const criaTarefa = temTela('requisicoes') && e.quantidade > 0
    const movel = e.area === null || e.area === 'recebimento'
    return (
      <li key={e.endereco} className="space-y-3 border-t border-border py-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-mono font-semibold">{e.endereco}</h3>
            <p className="text-sm text-muted-foreground">
              {EXPLICACAO[e.area ?? e.tipo ?? ''] ?? ''}
            </p>
            {galpoes.length > 1 && e.galpaoId ? <p className="text-sm text-muted-foreground">{galpoes.find((g) => g.id === e.galpaoId)?.nome}</p> : null}
          </div>
          <p className="shrink-0 text-right">
            <span className="text-lg font-semibold tabular-nums">
              {formatarQtd(e.quantidade)} <span className="lowercase">{un}</span>
            </span>
            {e.reservado > 0 ? <span className="block text-sm text-muted-foreground">{formatarQtd(e.reservado)} em separação</span> : null}
          </p>
        </div>
        {e.foraDeUso ? <Situacao tom="problema">Endereço bloqueado (não vende)</Situacao> : null}
        {e.contagemAberta != null ? <Situacao tom="andamento">Em contagem (tarefa nº {e.contagemAberta})</Situacao> : e.bloqueadoAteContagem ? <Situacao tom="problema">Bloqueado até contagem</Situacao> : null}
        {e.tipo === 'picking' && e.minimo > 0 ? <BarraDoPicking lugar={e} /> : null}
        {reposicaoDo(e)}
        {e.area === 'transito' ? null : (
          <div className="flex flex-wrap gap-2">
            {podeGravar ? (
              <>
                <Button type="button" variant="outline" className="h-11" aria-label={`Corrigir saldo de ${e.endereco}`} onClick={() => abrir({ tipo: 'corrigir', endereco: e.endereco })}>
                  Corrigir saldo
                </Button>
                {e.contagemAberta == null ? (
                  <Button type="button" variant="outline" className="h-11" disabled={ocupado} aria-label={`Pedir contagem de ${e.endereco}`} onClick={() => contar(e.endereco)}>
                    Pedir contagem
                  </Button>
                ) : null}
              </>
            ) : null}
            {criaTarefa && movel ? (
              <Button asChild variant="outline" className="h-11">
                <Link href={`/requisicoes/nova?tipo=movimentacao&produtoId=${encodeURIComponent(produtoId)}&origem=${encodeURIComponent(e.endereco)}`} aria-label={`Mover de ${e.endereco}`}>
                  Mover
                </Link>
              </Button>
            ) : null}
            {criaTarefa && movel && podeGravar && galpoes.length > 1 && !e.foraDeUso ? (
              <Button type="button" variant="outline" className="h-11" aria-label={`Transferir de ${e.endereco} para outro galpão`} onClick={() => abrir({ tipo: 'transferir', origem: e.endereco })}>
                Transferir
              </Button>
            ) : null}
          </div>
        )}
      </li>
    )
  }

  return (
    <div className="space-y-4">
      {voltar}
      <div>
        <h2 ref={titulo} tabIndex={-1} className="text-xl font-semibold outline-none">
          {l.produtoNome}
        </h2>
        <p className="text-sm text-muted-foreground">{l.sku ?? 'Sem SKU'}</p>
      </div>
      <AvisoDaTela aviso={aviso} />

      {formulario?.tipo === 'corrigir' ? (
        <FormCorrigirSaldo key={formulario.endereco ?? 'novo'} linha={l} endereco={formulario.endereco} aoGravar={concluir} aoCancelar={() => setFormulario(null)} />
      ) : formulario?.tipo === 'transferir' ? (
        <FormTransferir key={formulario.origem} linha={l} origem={formulario.origem} galpoes={galpoes} aoGravar={concluir} aoCancelar={() => setFormulario(null)} />
      ) : (
        <>
          <dl className={cn('grid gap-x-3 gap-y-3', numeros.length > 3 ? 'grid-cols-2' : 'grid-cols-3')}>
            {numeros.map((n) => (
              <div key={n.rotulo} className="flex flex-col-reverse justify-end">
                <dt className="text-sm text-muted-foreground">{n.rotulo}</dt>
                <dd className="text-2xl font-semibold tabular-nums">{formatarQtd(n.valor)}</dd>
              </div>
            ))}
          </dl>
          {l.porGalpao.length ? (
            <p className="text-sm text-muted-foreground">Nas prateleiras de cada galpão: {l.porGalpao.map((g) => `${g.nome} ${formatarQtd(g.quantidade)}`).join(', ')}.</p>
          ) : null}
          {!l.controlaEndereco ? (
            <p className="text-sm text-muted-foreground">
              Ainda sem controle por endereço: a separação usa o primeiro endereço do cadastro. Grave o saldo de um endereço para começar a controlar.
            </p>
          ) : null}
          {l.aEnderecar > 1e-9 ? (
            <div className="space-y-2 rounded-md bg-amber-500/20 p-3">
              <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                {formatarQtd(l.aEnderecar)} {un} sem lugar
              </p>
              <p className="text-sm">Estão no estoque, mas ninguém disse em qual endereço. Mande guardar ou, se a mercadoria não existe, peça a baixa.</p>
              {podeGravar ? (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" name="mandar-guardar" className="h-11" disabled={ocupado} onClick={guardar}>
                    Mandar guardar
                  </Button>
                  {l.controlaEndereco ? (
                    <Button type="button" name="pedir-baixa" variant="outline" className="h-11" disabled={ocupado} onClick={pedirBaixa}>
                      Não achei: pedir baixa
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
          {l.controlaEndereco && l.aEnderecar < -1e-9 ? (
            <p className="rounded-md bg-destructive/10 p-3 text-sm">
              Os lugares somam {formatarQtd(-l.aEnderecar)} {un} a mais que o estoque do produto. Peça a contagem dos endereços para acertar.
            </p>
          ) : null}
          {l.enderecos.length ? <ul aria-label={`Lugares de ${l.produtoNome}`}>{l.enderecos.map(lugar)}</ul> : <p className="border-t border-border pt-4 text-sm text-muted-foreground">Este produto ainda não tem endereço.</p>}

          <div className="flex flex-wrap gap-2 border-t border-border pt-4">
            {podeGravar && l.aEnderecar > 1e-9 ? (
              <Button type="button" variant="outline" className="h-11" onClick={() => abrir({ tipo: 'corrigir', endereco: null })}>
                Lançar em outro endereço
              </Button>
            ) : null}
            <Button type="button" variant="outline" className="h-11" onClick={aoImprimir}>
              Imprimir etiqueta
            </Button>
            {temTela('estoque') ? (
              <Button asChild variant="outline" className="h-11">
                <Link href={`/estoque?produtoId=${encodeURIComponent(produtoId)}`}>Ver histórico</Link>
              </Button>
            ) : null}
          </div>
          <details className="border-t border-border pt-2" open={movimentosAbertos} onToggle={(e) => setMovimentosAbertos(e.currentTarget.open)}>
            <summary className="cursor-pointer py-3 text-sm font-semibold">Movimentos entre endereços</summary>
            {movimentosAbertos ? <MovimentosDeEndereco produtoId={produtoId} versao={versao} /> : null}
          </details>
        </>
      )}
    </div>
  )
}

/** Quanto do picking está cheio, com o mínimo marcado. Os números ficam escritos embaixo. */
function BarraDoPicking({ lugar }: { lugar: { quantidade: number; minimo: number; maximo: number; tipo: 'picking' | 'pulmao' | null; lancado: boolean } }) {
  const cheio = lugar.maximo || Math.max(lugar.minimo * 2, lugar.quantidade)
  const pct = (v: number) => `${Math.min(100, Math.max(0, (v / cheio) * 100))}%`
  return (
    <div className="space-y-1">
      <div className="relative h-2.5 rounded-full bg-muted" aria-hidden="true">
        <div className={cn('h-full rounded-full', pickingAbaixoDoMinimo(lugar) ? 'bg-primary' : 'bg-emerald-600')} style={{ width: pct(lugar.quantidade) }} />
        <div className="absolute -inset-y-1 w-0.5 bg-foreground" style={{ left: pct(lugar.minimo) }} />
      </div>
      <p className="flex justify-between text-sm text-muted-foreground">
        <span>Mínimo {formatarQtd(lugar.minimo)}</span>
        <span>{lugar.maximo ? `Máximo ${formatarQtd(lugar.maximo)}` : 'Sem máximo'}</span>
      </p>
    </div>
  )
}
