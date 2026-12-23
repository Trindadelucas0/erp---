'use client'

/**
 * Operações do WMS, usadas por partes em Onde está, Endereços, Inventário, Indicadores e nos parâmetros:
 *  - indicadores (acurácia do inventário, ocupação, sem endereço, guarda, entregas no prazo);
 *  - reposição preventiva (cria as reposições que faltam);
 *  - inventário cíclico por curva ABC (prazos por classe e geração das contagens às cegas);
 *  - etiquetas com código de barras de endereços e de produtos.
 */
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { cabeNoCode128 } from '@/lib/codigo-barras'
import { imprimirEtiquetas, type Etiqueta } from '@/lib/imprimir-etiquetas'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { formatarQtd } from '@/lib/missoes-separacao'
import type { IndicadoresWms, LinhaCiclico, ParametrosCiclico } from '@/lib/servidor/wms-operacoes'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'

type Aviso = { tipo: 'ok' | 'erro'; texto: string } | null
type OrdemCriada = { id: string; numero: number; produtoNome: string | null; origemCodigo: string | null; destinoCodigo: string | null }
type ProdutoEtiqueta = { id: string; nome: string; sku: string | null; codigoBarras: string | null; unidade: string }
type Caminho = { parametros: { serpentina: boolean }; total: number; amostra: string[] }

const CAMPOS_CICLICO: { campo: keyof ParametrosCiclico; rotulo: string; ajuda: string }[] = [
  { campo: 'diasA', rotulo: 'Classe A: contar a cada (dias)', ajuda: 'Produtos que mais saem' },
  { campo: 'diasB', rotulo: 'Classe B: contar a cada (dias)', ajuda: 'Giro médio' },
  { campo: 'diasC', rotulo: 'Classe C: contar a cada (dias)', ajuda: 'Pouco giro ou sem venda' },
  { campo: 'porVez', rotulo: 'Contagens geradas por vez', ajuda: 'Quantos endereços entram na fila' },
]

const pct = (v: number | null) => (v == null ? 'sem dados' : `${v.toLocaleString('pt-BR')}%`)
export type ParteWms = 'indicadores' | 'reposicao' | 'etiquetas' | 'caminho' | 'prazos' | 'plano'

export function PainelOperacoesWms({ partes, podeGravar, aoMudar }: { partes: readonly ParteWms[]; podeGravar: boolean; aoMudar?: () => void }) {
  const lista = partes.join(',')
  const mostra = (p: ParteWms) => partes.includes(p)
  const [indicadores, setIndicadores] = useState<IndicadoresWms | null>(null)
  const [parametros, setParametros] = useState<Record<keyof ParametrosCiclico, string>>({ diasA: '', diasB: '', diasC: '', porVez: '' })
  const [plano, setPlano] = useState<LinhaCiclico[]>([])
  const [resumo, setResumo] = useState<{ enderecos: number; vencidos: number; emContagem: number } | null>(null)
  const [enderecos, setEnderecos] = useState<string[]>([])
  const [produtos, setProdutos] = useState<ProdutoEtiqueta[]>([])
  const [caminho, setCaminho] = useState<Caminho | null>(null)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState<Aviso>(null)
  const [avisoEtiqueta, setAvisoEtiqueta] = useState<Aviso>(null)
  const [ocupado, setOcupado] = useState(false)
  const [filtroEndereco, setFiltroEndereco] = useState('')
  const [produtoEtiqueta, setProdutoEtiqueta] = useState('')
  const [copias, setCopias] = useState('1')

  const carregar = useCallback(async () => {
    const usa = (...ps: ParteWms[]) => ps.some((p) => lista.split(',').includes(p))
    try {
      const [i, c, e, rota] = await Promise.all([
        usa('indicadores') ? clienteHttp.get<{ indicadores: IndicadoresWms }>('/estoque-enderecos/indicadores') : null,
        usa('prazos', 'plano') ? clienteHttp.get<{ parametros: ParametrosCiclico; plano: LinhaCiclico[]; resumo: { enderecos: number; vencidos: number; emContagem: number } }>(
          '/estoque-enderecos/inventario-ciclico'
        ) : null,
        usa('etiquetas') ? clienteHttp.get<{ enderecos: string[]; produtos: ProdutoEtiqueta[] }>('/estoque-enderecos/etiquetas') : null,
        usa('caminho') ? clienteHttp.get<Caminho>('/estoque-enderecos/caminho') : null,
      ])
      if (rota) setCaminho(rota.data)
      if (i) setIndicadores(i.data.indicadores)
      if (c) {
        const p = c.data.parametros
        setParametros({ diasA: String(p.diasA), diasB: String(p.diasB), diasC: String(p.diasC), porVez: String(p.porVez) })
        setPlano(c.data.plano)
        setResumo(c.data.resumo)
      }
      if (e) {
        setEnderecos(e.data.enderecos)
        setProdutos(e.data.produtos)
      }
      setErro('')
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível carregar o painel do WMS.'))
    }
  }, [lista])

  useEffect(() => {
    void carregar()
  }, [carregar])

  async function executar(acao: () => Promise<string>) {
    setOcupado(true)
    setAviso(null)
    try {
      const texto = await acao()
      setAviso({ tipo: 'ok', texto })
      await carregar()
      aoMudar?.()
    } catch (falha) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(falha, 'Não foi possível concluir a ação.') })
    } finally {
      setOcupado(false)
    }
  }

  const listar = (ordens: OrdemCriada[]) => ordens.map((o) => `nº ${o.numero}`).join(', ')

  function repor() {
    void executar(async () => {
      const { data } = await clienteHttp.post<{ requisicoes: OrdemCriada[] }>('/estoque-enderecos/repor')
      return data.requisicoes.length
        ? `${data.requisicoes.length} reposição(ões) criada(s): ${listar(data.requisicoes)}. Estão em Painel › Todas as tarefas.`
        : 'Nenhuma reposição necessária: os pickings cobrem o mínimo e os pedidos da fila.'
    })
  }

  function mudarSerpentina(serpentina: boolean) {
    void executar(async () => {
      await clienteHttp.put('/estoque-enderecos/caminho', { serpentina })
      return serpentina ? 'Caminho em serpentina ligado. Vale para as próximas missões e tarefas.' : 'Caminho em serpentina desligado.'
    })
  }

  function salvarParametros(e: FormEvent) {
    e.preventDefault()
    void executar(async () => {
      await clienteHttp.put('/estoque-enderecos/inventario-ciclico', parametros)
      return 'Prazos do inventário cíclico salvos.'
    })
  }

  function gerarContagens() {
    void executar(async () => {
      const { data } = await clienteHttp.post<{ requisicoes: OrdemCriada[] }>('/estoque-enderecos/inventario-ciclico', {})
      return data.requisicoes.length
        ? `${data.requisicoes.length} contagem(ns) às cegas criada(s): ${listar(data.requisicoes)}. Estão em Painel › Todas as tarefas.`
        : 'Nenhum endereço com contagem vencida sem ordem aberta.'
    })
  }

  const enderecosFiltrados = useMemo(() => {
    const termo = filtroEndereco.trim().toUpperCase()
    return termo ? enderecos.filter((c) => c.toUpperCase().startsWith(termo)) : enderecos
  }, [enderecos, filtroEndereco])

  function abrirImpressao(etiquetas: Etiqueta[], vazio: string) {
    if (!etiquetas.length) return setAvisoEtiqueta({ tipo: 'erro', texto: vazio })
    const ruins = etiquetas.filter((e) => !cabeNoCode128(e.codigo))
    if (ruins.length) {
      return setAvisoEtiqueta({ tipo: 'erro', texto: `Código com acento ou caractere que o leitor não lê: ${ruins[0].codigo}. Corrija o cadastro.` })
    }
    setAvisoEtiqueta(
      imprimirEtiquetas(etiquetas)
        ? { tipo: 'ok', texto: `${etiquetas.length} etiqueta(s) enviada(s) para a janela de impressão.` }
        : { tipo: 'erro', texto: 'O navegador bloqueou a janela de impressão. Libere pop-ups para este endereço e tente de novo.' }
    )
  }

  function imprimirEnderecos() {
    abrirImpressao(
      enderecosFiltrados.slice(0, 500).map((codigo) => ({ codigo, titulo: 'ENDEREÇO', detalhe: '' })),
      'Nenhum endereço com esse início. Cadastre em Estoque e endereços › Endereços.'
    )
  }

  function imprimirProduto() {
    const p = produtos.find((x) => x.id === produtoEtiqueta)
    if (!p) return setAvisoEtiqueta({ tipo: 'erro', texto: 'Escolha o produto.' })
    const codigo = (p.codigoBarras || p.sku || '').trim()
    if (!codigo) return setAvisoEtiqueta({ tipo: 'erro', texto: `${p.nome} não tem código de barras nem SKU no cadastro.` })
    const n = Math.round(Number(copias))
    if (!Number.isFinite(n) || n < 1 || n > 200) return setAvisoEtiqueta({ tipo: 'erro', texto: 'Informe de 1 a 200 cópias.' })
    abrirImpressao(
      Array.from({ length: n }, () => ({ codigo, titulo: p.nome, detalhe: `SKU ${p.sku ?? '—'} · ${p.unidade}` })),
      ''
    )
  }

  const cartoes = indicadores
    ? [
        {
          id: 'acuracia',
          rotulo: 'Acurácia do inventário',
          valor: pct(indicadores.acuraciaInventario.percentual),
          detalhe: `${indicadores.acuraciaInventario.certas} de ${indicadores.acuraciaInventario.contagens} contagens bateram (90 dias)`,
        },
        {
          id: 'ocupacao',
          rotulo: 'Ocupação dos endereços',
          valor: pct(indicadores.ocupacao.percentual),
          detalhe: `${indicadores.ocupacao.ocupados} de ${indicadores.ocupacao.enderecosAtivos} endereços ativos com saldo`,
        },
        {
          id: 'sem-endereco',
          rotulo: 'Mercadoria sem endereço',
          valor: `${indicadores.semEndereco.produtos} produto(s)`,
          detalhe: `${formatarQtd(indicadores.semEndereco.unidades)} unidade(s) esperando guarda`,
          alerta: indicadores.semEndereco.produtos > 0,
        },
        {
          id: 'guarda',
          rotulo: 'Guarda',
          valor: `${indicadores.guarda.abertas} aberta(s)`,
          detalhe:
            indicadores.guarda.tempoMedioHoras == null
              ? 'Sem guarda concluída em 30 dias'
              : `Tempo médio ${indicadores.guarda.tempoMedioHoras.toLocaleString('pt-BR')} h (${indicadores.guarda.concluidas30Dias} em 30 dias)`,
        },
        {
          id: 'picking',
          rotulo: 'Pickings abaixo do mínimo',
          valor: String(indicadores.pickingsAbaixoDoMinimo),
          detalhe: `${indicadores.reposicoesAbertas} reposição(ões) aberta(s)`,
          alerta: indicadores.pickingsAbaixoDoMinimo > 0,
        },
        {
          id: 'contagens',
          rotulo: 'Contagens vencidas',
          valor: String(indicadores.contagensVencidas),
          detalhe: `${indicadores.contagensAbertas} em aberto · ${indicadores.enderecosBloqueados} endereço(s) bloqueado(s)`,
          alerta: indicadores.contagensVencidas > 0,
        },
        {
          id: 'entregas',
          rotulo: 'Entregas no prazo',
          valor: pct(indicadores.entregasNoPrazo.percentual),
          detalhe: `${indicadores.entregasNoPrazo.noPrazo} de ${indicadores.entregasNoPrazo.entregas} entregas agendadas (30 dias)`,
        },
        {
          id: 'curva',
          rotulo: 'Endereços por curva ABC',
          valor: `A ${indicadores.enderecosPorClasse.A} · B ${indicadores.enderecosPorClasse.B} · C ${indicadores.enderecosPorClasse.C}`,
          detalhe: 'Pelo valor que saiu nos últimos 90 dias',
        },
      ]
    : []

  return (
    <div className="space-y-4">
      {erro ? (
        <p role="alert" className="text-sm text-destructive">
          {erro}
        </p>
      ) : null}

      {mostra('indicadores') ? (
<section aria-labelledby="titulo-indicadores-wms" className="space-y-2">
        <h2 id="titulo-indicadores-wms" className="font-semibold">
          Indicadores do depósito
        </h2>
        {!indicadores && !erro ? <p className="text-sm text-muted-foreground">Carregando…</p> : null}
        <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {cartoes.map((c) => (
            <div key={c.id} id={`indicador-wms-${c.id}`} className="rounded-lg border-2 border-border bg-card p-3">
              <dt className="text-sm text-muted-foreground">{c.rotulo}</dt>
              <dd className={cn('text-lg font-bold', c.alerta && 'text-amber-700')}>
                {c.valor}
                {c.alerta ? <span className="ml-1 text-xs font-semibold">(atenção)</span> : null}
              </dd>
              <dd className="text-xs text-muted-foreground">{c.detalhe}</dd>
            </div>
          ))}
        </dl>
      </section>
) : null}

      {aviso ? (
        <p role={aviso.tipo === 'erro' ? 'alert' : 'status'} className={cn('text-sm', aviso.tipo === 'erro' ? 'text-destructive' : 'text-emerald-700')}>
          {aviso.texto}
        </p>
      ) : null}

      <div className={cn('grid items-start gap-4 lg:grid-cols-2', !mostra('reposicao') && !mostra('etiquetas') && 'hidden')}>
        {mostra('reposicao') ? (
<section aria-labelledby="titulo-reposicao" className="space-y-2 rounded-lg border-2 border-border bg-card p-4">
          <h2 id="titulo-reposicao" className="font-semibold">
            Reposição do picking
          </h2>
          <p className="text-sm text-muted-foreground">
            O sistema já cria a reposição quando um pedido entra na fila e vai deixar o picking abaixo do mínimo. Este botão confere
            todos os pickings de uma vez.
          </p>
          <Button type="button" variant="outline" disabled={ocupado || !podeGravar} onClick={repor}>
            Criar reposições que faltam
          </Button>
        </section>
) : null}

        {mostra('etiquetas') ? (
<section aria-labelledby="titulo-etiquetas" className="space-y-3 rounded-lg border-2 border-border bg-card p-4">
          <h2 id="titulo-etiquetas" className="font-semibold">
            Etiquetas com código de barras
          </h2>
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <label htmlFor="etiqueta-filtro-endereco" className="text-sm font-medium">
                Endereços que começam com
              </label>
              <input
                id="etiqueta-filtro-endereco"
                name="etiqueta-filtro-endereco"
                className={classesCampo}
                placeholder="Ex.: A-01 (vazio = todos)"
                value={filtroEndereco}
                onChange={(e) => setFiltroEndereco(e.target.value)}
              />
            </div>
            <Button type="button" variant="outline" onClick={imprimirEnderecos}>
              Imprimir {Math.min(enderecosFiltrados.length, 500)} etiqueta(s) de endereço
            </Button>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1 space-y-1">
              <label htmlFor="etiqueta-produto" className="text-sm font-medium">
                Produto
              </label>
              <select id="etiqueta-produto" name="etiqueta-produto" className={classesCampo} value={produtoEtiqueta} onChange={(e) => setProdutoEtiqueta(e.target.value)}>
                <option value="">Escolha…</option>
                {produtos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nome}
                    {p.sku ? ` (${p.sku})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="w-24 space-y-1">
              <label htmlFor="etiqueta-copias" className="text-sm font-medium">
                Cópias
              </label>
              <input id="etiqueta-copias" name="etiqueta-copias" inputMode="numeric" className={classesCampo} value={copias} onChange={(e) => setCopias(e.target.value)} />
            </div>
            <Button type="button" variant="outline" onClick={imprimirProduto}>
              Imprimir etiqueta do produto
            </Button>
          </div>
          {avisoEtiqueta ? (
            <p
              role={avisoEtiqueta.tipo === 'erro' ? 'alert' : 'status'}
              className={cn('text-sm', avisoEtiqueta.tipo === 'erro' ? 'text-destructive' : 'text-emerald-700')}
            >
              {avisoEtiqueta.texto}
            </p>
          ) : null}
        </section>
) : null}
      </div>

      {mostra('caminho') ? (
<section aria-labelledby="titulo-caminho" className="space-y-2 rounded-lg border-2 border-border bg-card p-4">
        <h2 id="titulo-caminho" className="font-semibold">
          Caminho da separação
        </h2>
        <p className="text-sm text-muted-foreground">
          A missão de separação segue a ordem dos endereços em Estoque e endereços › Endereços (arraste as ruas e os prédios para a ordem em
          que a pessoa anda). Em serpentina, as ruas alternam o sentido: sobe uma, desce a outra, sem voltar vazio.
        </p>
        <div className="flex items-center gap-2">
          <input
            id="caminho-serpentina"
            name="caminho-serpentina"
            type="checkbox"
            className="size-5"
            checked={caminho?.parametros.serpentina ?? false}
            disabled={ocupado || !podeGravar || !caminho}
            onChange={(e) => mudarSerpentina(e.target.checked)}
          />
          <label htmlFor="caminho-serpentina" className="text-sm font-medium">
            Caminho em serpentina: {caminho?.parametros.serpentina ? 'ligado' : 'desligado'}
          </label>
        </div>
        {caminho?.amostra.length ? (
          <p id="caminho-amostra" className="text-sm">
            Ordem atual ({caminho.total} endereços): <span className="font-mono">{caminho.amostra.slice(0, 24).join(' → ')}</span>
            {caminho.total > 24 ? ' → …' : ''}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">Nenhum endereço cadastrado ainda.</p>
        )}
      </section>
) : null}

      {mostra('prazos') ? (
        <section aria-labelledby="titulo-prazos-contagem" className="space-y-3 rounded-lg border-2 border-border bg-card p-4">
          <div>
            <h2 id="titulo-prazos-contagem" className="font-semibold">
              De quanto em quanto tempo contar cada endereço
            </h2>
            <p className="text-sm text-muted-foreground">O prazo segue o giro do produto (curva ABC, pelo valor que saiu em 90 dias).</p>
          </div>
        <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end" onSubmit={salvarParametros}>
          {CAMPOS_CICLICO.map(({ campo, rotulo, ajuda }) => (
            <div key={campo} className="space-y-1">
              <label htmlFor={`ciclico-${campo}`} className="text-sm font-medium">
                {rotulo}
              </label>
              <input
                id={`ciclico-${campo}`}
                name={`ciclico-${campo}`}
                inputMode="numeric"
                className={classesCampo}
                value={parametros[campo]}
                disabled={!podeGravar}
                aria-describedby={`ciclico-${campo}-ajuda`}
                onChange={(e) => setParametros((p) => ({ ...p, [campo]: e.target.value }))}
              />
              <p id={`ciclico-${campo}-ajuda`} className="text-xs text-muted-foreground">
                {ajuda}
              </p>
            </div>
          ))}
          <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-4">
            <Button type="submit" variant="outline" disabled={ocupado || !podeGravar}>
              Salvar prazos
            </Button>
          </div>
        </form>
        </section>
      ) : null}

      {mostra('plano') ? (
        <section aria-labelledby="titulo-ciclico" className="space-y-3 rounded-lg border-2 border-border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="titulo-ciclico" className="font-semibold">
                Contagens por giro
              </h2>
              {resumo ? (
                <p className="text-sm text-muted-foreground">
                  {resumo.enderecos} endereço(s) com saldo, {resumo.vencidos} vencido(s), {resumo.emContagem} em contagem.
                </p>
              ) : null}
            </div>
            <Button type="button" disabled={ocupado || !podeGravar} onClick={gerarContagens}>
              Gerar agora as contagens vencidas
            </Button>
          </div>
        {plano.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] text-sm">
              <caption className="sr-only">Endereços na ordem de contagem</caption>
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="px-2 py-1">Endereço</th>
                  <th className="px-2 py-1">Produto</th>
                  <th className="px-2 py-1">Classe</th>
                  <th className="px-2 py-1">Última contagem</th>
                  <th className="px-2 py-1">Situação</th>
                </tr>
              </thead>
              <tbody>
                {plano.slice(0, 15).map((l) => (
                  <tr key={`${l.produtoId}-${l.endereco}`} className="border-b border-border last:border-0">
                    <td className="px-2 py-1 font-mono">{l.endereco}</td>
                    <td className="px-2 py-1">{l.produtoNome}</td>
                    <td className="px-2 py-1">
                      {l.classe} (a cada {l.intervaloDias} dias)
                    </td>
                    <td className="px-2 py-1">{l.diasSemContar == null ? 'Nunca contado' : `Há ${l.diasSemContar} dia(s)`}</td>
                    <td className="px-2 py-1">
                      {l.contagemAberta ? (
                        'Contagem aberta'
                      ) : l.bloqueado ? (
                        <span className="font-semibold text-destructive">Bloqueado até contagem</span>
                      ) : l.vencido ? (
                        <span className="font-semibold text-amber-700">Vencida</span>
                      ) : (
                        'Em dia'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {plano.length > 15 ? <p className="mt-1 text-xs text-muted-foreground">Mostrando os 15 mais atrasados de {plano.length}.</p> : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Nenhum endereço com saldo lançado ainda.</p>
        )}
        </section>
      ) : null}
    </div>
  )
}
