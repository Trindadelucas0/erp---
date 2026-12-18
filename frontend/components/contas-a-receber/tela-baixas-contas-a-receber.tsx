'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { usePermissao } from '@/hooks/use-permissao'
import { Button } from '@/components/ui/button'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Checkbox } from '@/components/ui/checkbox'
import { LinhasSkeletonTabela } from '@/components/ui/linhas-skeleton-tabela'
import { Modal } from '@/components/ui/modal'
import { FormularioContaReceber } from '@/components/contas-a-receber/formulario-conta-receber'
import {
  BadgeStatusContaReceber,
  BadgeTipoContaReceber,
  CelulaVencimentoContaReceber,
} from '@/components/contas-a-receber/badges-conta-receber'
import {
  ContaReceberLista,
  FormContaReceber,
  classeLinhaStatusContaReceber,
  contaParaForm,
  diasAteVencimento,
  formatarCodigoContaReceber,
  formatarDataBr,
  formatarMoedaBr,
  tituloVencido,
  FILTROS_BAIXA_VAZIOS,
  OPCOES_FORMA_RECEBIMENTO,
  repartirDesconto,
  rotuloFormaRecebimento,
  tituloPassaNoFiltroDeBaixa,
  type FiltrosBaixaContaReceber,
} from '@/lib/contas-a-receber'
import { SelectPadrao } from '@/components/ui/select-padrao'
import {
  type ContaEmpresaLista,
  rotuloOpcaoContaEmpresa,
} from '@/lib/contas-empresa'
import Link from 'next/link'
import { cn } from '@/lib/utils'
import { hojeLocal } from '@/lib/logistica'

const TH = 'px-2 py-1.5 font-medium whitespace-nowrap'
const TD = 'px-2 py-1 whitespace-nowrap'
const STICKY_LEFT = 'sticky left-0 z-10 bg-inherit shadow-[1px_0_0_0_hsl(var(--border))]'
// Colunas de valor presas à direita só em tela larga (em tela estreita cobririam a lista).
// Cada uma mede 6.25rem (campo de 5.25rem + respiro) e a do botão Ver, 3.5rem.
const COLUNA_VALOR = 'w-[6.25rem] min-w-[6.25rem]'
const STICKY_RIGHT_VER = 'xl:sticky xl:right-0 xl:z-10 bg-inherit'
const STICKY_RIGHT_DESCONTO = `${COLUNA_VALOR} xl:sticky xl:right-[3.5rem] xl:z-10 bg-inherit`
const STICKY_RIGHT_MULTA = `${COLUNA_VALOR} xl:sticky xl:right-[9.75rem] xl:z-10 bg-inherit`
const STICKY_RIGHT_JUROS = `${COLUNA_VALOR} xl:sticky xl:right-[16rem] xl:z-10 bg-inherit`
const STICKY_RIGHT_PRINCIPAL = `${COLUNA_VALOR} xl:sticky xl:right-[22.25rem] xl:z-10 bg-inherit xl:shadow-[-1px_0_0_0_hsl(var(--border))]`
const INPUT_VALOR =
  'h-7 w-[5.25rem] rounded-md border border-input bg-background px-1.5 text-right text-sm tabular-nums'

type Opcao = { id: string; nome: string; codigo?: string }

type LinhaBaixa = {
  contaId: string
  parcelaId: string
  selecionado: boolean
  valorPrincipal: string
  valorJuros: string
  valorMulta: string
  valorDesconto: string
  conta: ContaReceberLista
}

const numeroParaCampo = (v: number) => v.toFixed(2).replace('.', ',')

type Props = {
  clientes: Opcao[]
  planos: Opcao[]
  /** Chamado após baixa bem-sucedida (para a aba Títulos atualizar). */
  aoBaixar?: () => void
}

function parseNum(texto: string): number {
  const t = texto.trim().replace(/\./g, '').replace(',', '.')
  const n = Number(t)
  return Number.isFinite(n) ? n : 0
}

export function TelaBaixasContasAReceber({ clientes, planos, aoBaixar }: Props) {
  const podeEditar = usePermissao('financeiro:edit')
  const [linhas, setLinhas] = useState<LinhaBaixa[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [baixando, setBaixando] = useState(false)
  const [pagoEm, setPagoEm] = useState(() => hojeLocal())
  const [contaEmpresaId, setContaEmpresaId] = useState('')
  const [contasEmpresa, setContasEmpresa] = useState<ContaEmpresaLista[]>([])
  const [detalhe, setDetalhe] = useState<{ conta: ContaReceberLista; form: FormContaReceber } | null>(
    null
  )
  const [filtros, setFiltros] = useState<FiltrosBaixaContaReceber>(FILTROS_BAIXA_VAZIOS)
  const [valorCreditado, setValorCreditado] = useState('')
  const [avisoRepasse, setAvisoRepasse] = useState<string | null>(null)

  const carregarContasEmpresa = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<{ contas: ContaEmpresaLista[] }>('/contas', {
        params: { somenteAtivos: true },
      })
      const lista = data.contas ?? []
      setContasEmpresa(lista)
      setContaEmpresaId((atual) => {
        if (atual && lista.some((c) => c.id === atual)) return atual
        return lista.length === 1 ? lista[0].id : atual
      })
    } catch {
      setContasEmpresa([])
    }
  }, [])

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro(null)
    try {
      const { data } = await clienteHttp.get<{ contas: ContaReceberLista[] }>(
        '/contas-a-receber/para-baixar'
      )
      setLinhas(
        (data.contas ?? [])
          .filter((c) => c.parcelaId)
          .map((c) => ({
            contaId: c.id,
            parcelaId: c.parcelaId!,
            selecionado: false,
            valorPrincipal: String(c.saldoDevedor ?? c.valorTotal).replace('.', ','),
            valorJuros: '0',
            valorMulta: '0',
            valorDesconto: '0',
            conta: c,
          }))
      )
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Falha ao listar títulos para baixa.'))
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    void carregar()
    void carregarContasEmpresa()
  }, [carregar, carregarContasEmpresa])

  // Só o que está na lista filtrada pode ser recebido: o que o filtro esconde não entra na baixa.
  const visiveis = useMemo(
    () => linhas.filter((l) => tituloPassaNoFiltroDeBaixa(l.conta, filtros)),
    [linhas, filtros]
  )
  const selecionadas = useMemo(() => visiveis.filter((l) => l.selecionado), [visiveis])
  const foraDoFiltro = useMemo(
    () => linhas.filter((l) => l.selecionado).length - selecionadas.length,
    [linhas, selecionadas]
  )

  const opcoesCartao = useMemo(() => {
    const mapa = new Map<string, string>()
    for (const l of linhas) {
      const c = l.conta.cartao
      if (c?.cartaoId) mapa.set(c.cartaoId, c.nome || 'Cartão')
    }
    return [...mapa.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'))
  }, [linhas])

  const totais = useMemo(() => {
    let principal = 0
    let juros = 0
    let multa = 0
    let desconto = 0
    for (const l of selecionadas) {
      principal += Math.round(parseNum(l.valorPrincipal) * 100)
      juros += Math.round(parseNum(l.valorJuros) * 100)
      multa += Math.round(parseNum(l.valorMulta) * 100)
      desconto += Math.round(parseNum(l.valorDesconto) * 100)
    }
    return {
      qtd: selecionadas.length,
      principal: principal / 100,
      juros: juros / 100,
      multa: multa / 100,
      desconto: desconto / 100,
      total: (principal + juros + multa - desconto) / 100,
    }
  }, [selecionadas])

  function mudarFiltro(parcial: Partial<FiltrosBaixaContaReceber>) {
    setFiltros((atual) => ({ ...atual, ...parcial }))
    setAvisoRepasse(null)
  }

  /** Marca ou desmarca os títulos da lista filtrada; o que está fora do filtro fica desmarcado. */
  function alternarTodas(marcar: boolean) {
    const ids = new Set(visiveis.map((l) => l.parcelaId))
    setLinhas((prev) => prev.map((l) => ({ ...l, selecionado: marcar && ids.has(l.parcelaId) })))
  }

  /** Repasse do cartão: o banco creditou menos que a soma dos títulos; a diferença vira desconto. */
  function ajustarPeloValorCreditado() {
    setErro(null)
    if (selecionadas.length === 0) {
      setAvisoRepasse('Marque os títulos do repasse antes de informar o valor creditado.')
      return
    }
    const creditado = parseNum(valorCreditado)
    if (!valorCreditado.trim() || creditado <= 0) {
      setAvisoRepasse('Informe o valor que o banco creditou.')
      return
    }
    const bruto = totais.principal + totais.juros + totais.multa
    const diferenca = Math.round((bruto - creditado) * 100) / 100
    if (diferenca < 0) {
      setAvisoRepasse(
        `O valor creditado passa do selecionado em ${formatarMoedaBr(-diferenca)}. Lance a diferença em Juros no título correspondente.`
      )
      return
    }
    const partes = repartirDesconto(selecionadas.map((l) => parseNum(l.valorPrincipal)), diferenca)
    const porParcela = new Map(selecionadas.map((l, i) => [l.parcelaId, partes[i]]))
    setLinhas((prev) =>
      prev.map((l) =>
        porParcela.has(l.parcelaId) ? { ...l, valorDesconto: numeroParaCampo(porParcela.get(l.parcelaId) ?? 0) } : l
      )
    )
    setAvisoRepasse(
      diferenca === 0
        ? 'O valor creditado bate com o selecionado: nenhum desconto lançado.'
        : `Diferença de ${formatarMoedaBr(diferenca)} lançada como desconto nos ${selecionadas.length} títulos marcados. Confira e clique em Receber.`
    )
  }

  function patchLinha(parcelaId: string, parcial: Partial<LinhaBaixa>) {
    setLinhas((prev) =>
      prev.map((l) => (l.parcelaId === parcelaId ? { ...l, ...parcial } : l))
    )
  }

  async function baixarSelecionados() {
    if (!podeEditar) return
    if (selecionadas.length === 0) {
      setErro('Selecione ao menos um título.')
      return
    }
    if (!contaEmpresaId) {
      setErro('Selecione a conta de recebimento.')
      return
    }
    for (const l of selecionadas) {
      const principal = parseNum(l.valorPrincipal)
      const saldo = l.conta.saldoDevedor ?? 0
      if (principal <= 0) {
        setErro(`Informe o valor principal do título ${formatarCodigoContaReceber(l.conta.codigo)}.`)
        return
      }
      if (principal > saldo + 0.009) {
        setErro(
          `Principal do título ${formatarCodigoContaReceber(l.conta.codigo)} passa do saldo (${formatarMoedaBr(saldo)}).`
        )
        return
      }
      const desconto = parseNum(l.valorDesconto)
      if (desconto < 0 || desconto > principal + parseNum(l.valorJuros) + parseNum(l.valorMulta) + 0.004) {
        setErro(`Desconto do título ${formatarCodigoContaReceber(l.conta.codigo)} passa do valor da baixa.`)
        return
      }
    }

    setBaixando(true)
    setErro(null)
    try {
      await clienteHttp.post('/contas-a-receber/baixas', {
        contaId: contaEmpresaId,
        pagoEm: pagoEm || null,
        itens: selecionadas.map((l) => ({
          parcelaId: l.parcelaId,
          valorPrincipal: parseNum(l.valorPrincipal),
          valorJuros: parseNum(l.valorJuros),
          valorMulta: parseNum(l.valorMulta),
          valorDesconto: parseNum(l.valorDesconto),
        })),
      })
      setValorCreditado('')
      setAvisoRepasse(null)
      await carregar()
      aoBaixar?.()
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível baixar os títulos.'))
    } finally {
      setBaixando(false)
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="rounded-md border border-border bg-muted/20 px-3 py-2 text-sm text-muted-foreground">
        Marque os títulos e ajuste o <strong className="text-foreground">Principal</strong> (pode
        ser parcial). <strong className="text-foreground">Juros</strong> e{' '}
        <strong className="text-foreground">Multa</strong> entram no recebimento sem reduzir o saldo.{' '}
        <strong className="text-foreground">Desconto</strong> é o que você deixou de receber (ex.:
        diferença de taxa da adquirente): o título é quitado pelo principal e entra na conta o
        principal menos o desconto.
      </div>

      <fieldset className="min-w-0 rounded-md border border-border p-3">
        <legend className="px-1 text-sm font-semibold">Filtrar títulos para baixa</legend>
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <InputPadrao
            id="baixa-filtro-busca"
            name="baixa-filtro-busca"
            rotulo="Busca (código, doc, pagador, cliente)"
            value={filtros.busca}
            onChange={(e) => mudarFiltro({ busca: e.target.value })}
          />
          <SelectPadrao
            id="baixa-filtro-forma"
            rotulo="Forma de recebimento"
            valor={filtros.forma}
            aoMudar={(forma) => mudarFiltro(forma.startsWith('cartao_') || !forma ? { forma } : { forma, cartaoId: '' })}
            opcoes={OPCOES_FORMA_RECEBIMENTO.filter((o) => o.value)}
            placeholder="Todas"
          />
          <SelectPadrao
            id="baixa-filtro-cartao"
            rotulo="Cartão"
            valor={filtros.cartaoId}
            aoMudar={(cartaoId) => mudarFiltro({ cartaoId })}
            opcoes={opcoesCartao}
            placeholder={opcoesCartao.length === 0 ? 'Nenhum título de cartão em aberto' : 'Todos'}
            disabled={opcoesCartao.length === 0}
          />
          <InputPadrao
            id="baixa-filtro-vencimento-de"
            name="baixa-filtro-vencimento-de"
            rotulo="Vencimento de"
            type="date"
            value={filtros.vencimentoDe}
            onChange={(e) => mudarFiltro({ vencimentoDe: e.target.value })}
          />
          <InputPadrao
            id="baixa-filtro-vencimento-ate"
            name="baixa-filtro-vencimento-ate"
            rotulo="Vencimento até"
            type="date"
            value={filtros.vencimentoAte}
            onChange={(e) => mudarFiltro({ vencimentoAte: e.target.value })}
          />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <Button
            type="button"
            name="baixa-limpar-filtros"
            variant="outline"
            size="sm"
            onClick={() => mudarFiltro(FILTROS_BAIXA_VAZIOS)}
          >
            Limpar filtros
          </Button>
          <span aria-live="polite">
            Mostrando {visiveis.length} de {linhas.length} títulos em aberto.
            {foraDoFiltro > 0
              ? ` ${foraDoFiltro} marcado(s) fora do filtro não entram na baixa.`
              : ''}
          </span>
        </div>
      </fieldset>

      <fieldset className="min-w-0 rounded-md border border-border p-3">
        <legend className="px-1 text-sm font-semibold">Repasse do cartão (baixa em lote)</legend>
        <p className="mb-2 text-sm text-muted-foreground">
          Filtre pelo cartão e pelo vencimento, clique em <strong className="text-foreground">Marcar todos</strong>{' '}
          e informe o valor que o banco creditou. Se veio menos que a soma dos títulos, a diferença é
          repartida como desconto.
        </p>
        <div className="flex min-w-0 flex-wrap items-end gap-3">
          <div className="w-44 shrink-0">
            <InputPadrao
              id="baixa-valor-creditado"
              name="baixa-valor-creditado"
              rotulo="Valor creditado (R$)"
              inputMode="decimal"
              placeholder="1.234,56"
              value={valorCreditado}
              onChange={(e) => setValorCreditado(e.target.value)}
            />
          </div>
          <Button
            type="button"
            name="baixa-ajustar-diferenca"
            variant="outline"
            disabled={!podeEditar}
            onClick={ajustarPeloValorCreditado}
          >
            Lançar diferença como desconto
          </Button>
        </div>
        {avisoRepasse && (
          <p className="mt-2 text-sm" role="status">
            {avisoRepasse}
          </p>
        )}
      </fieldset>

      <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-end gap-3">
          <div className="min-w-[10rem] shrink-0">
            <InputPadrao
              rotulo="Data recebimento"
              type="date"
              value={pagoEm}
              onChange={(e) => setPagoEm(e.target.value)}
            />
          </div>
          <div className="min-w-[14rem] max-w-md flex-1 shrink-0">
            <SelectPadrao
              rotulo="Conta"
              obrigatorio
              valor={contaEmpresaId}
              aoMudar={setContaEmpresaId}
              placeholder="Selecione a conta"
              opcoes={contasEmpresa.map((c) => ({
                value: c.id,
                label: rotuloOpcaoContaEmpresa(c),
              }))}
              disabled={contasEmpresa.length === 0}
            />
          </div>
        </div>
        {contasEmpresa.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Nenhuma conta ativa.{' '}
            <Link href="/contas" className="text-primary underline-offset-2 hover:underline">
              Cadastre em Contas
            </Link>
            .
          </p>
        )}
        <div className="flex min-w-0 flex-wrap items-end justify-end gap-2 sm:gap-3">
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void carregar()}
              disabled={carregando}
            >
              Atualizar
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => alternarTodas(true)}
              disabled={carregando || visiveis.length === 0}
            >
              Marcar todos ({visiveis.length})
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => alternarTodas(false)}
              disabled={carregando || linhas.length === 0}
            >
              Desmarcar
            </Button>
          </div>
          {totais.qtd > 0 && (
            <div
              className="flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded-md border border-border bg-muted/30 px-3 py-1.5 text-xs sm:text-sm"
              aria-live="polite"
            >
              <span>
                Selecionados: <strong className="text-foreground">{totais.qtd}</strong>
              </span>
              <span>
                Principal: <strong className="text-foreground">{formatarMoedaBr(totais.principal)}</strong>
              </span>
              <span>
                Juros: <strong className="text-foreground">{formatarMoedaBr(totais.juros)}</strong>
              </span>
              <span>
                Multa: <strong className="text-foreground">{formatarMoedaBr(totais.multa)}</strong>
              </span>
              <span>
                Desconto: <strong className="text-foreground">{formatarMoedaBr(totais.desconto)}</strong>
              </span>
              <span className="text-foreground">
                Entra na conta:{' '}
                <strong className="text-sm sm:text-base">{formatarMoedaBr(totais.total)}</strong>
              </span>
            </div>
          )}
          {podeEditar && (
            <Button
              type="button"
              size="sm"
              disabled={baixando || selecionadas.length === 0 || !contaEmpresaId}
              onClick={() => void baixarSelecionados()}
            >
              {baixando ? 'Recebendo…' : `Receber selecionados (${selecionadas.length})`}
            </Button>
          )}
        </div>
      </div>

      {erro && (
        <p className="text-sm text-destructive" role="alert">
          {erro}
        </p>
      )}

      <div className="min-w-0 overflow-x-auto rounded-md border">
        <table className="w-full min-w-[1120px] text-left text-sm">
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              <th className={cn(TH, STICKY_LEFT, 'w-10 bg-muted/50')}>
                <Checkbox
                  checked={visiveis.length > 0 && visiveis.every((l) => l.selecionado)}
                  onCheckedChange={(v) => alternarTodas(v === true)}
                  aria-label="Selecionar todos"
                />
              </th>
              <th className={TH}>Código</th>
              <th className={TH}>Vencimento</th>
              <th className={cn(TH, 'max-w-[12rem]')}>Pagador / cliente</th>
              <th className={TH}>Documento</th>
              <th className={TH}>Forma</th>
              <th className={cn(TH, 'text-right')}>Valor</th>
              <th className={cn(TH, 'text-right')}>Saldo</th>
              <th className={TH}>Tipo / Status</th>
              <th className={cn(TH, STICKY_RIGHT_PRINCIPAL, 'bg-muted/50 text-right')}>
                Principal
              </th>
              <th className={cn(TH, STICKY_RIGHT_JUROS, 'bg-muted/50 text-right')}>Juros</th>
              <th className={cn(TH, STICKY_RIGHT_MULTA, 'bg-muted/50 text-right')}>Multa</th>
              <th className={cn(TH, STICKY_RIGHT_DESCONTO, 'bg-muted/50 text-right')}>Desconto</th>
              <th className={cn(TH, STICKY_RIGHT_VER, 'bg-muted/50 w-[3.5rem] min-w-[3.5rem]')}> </th>
            </tr>
          </thead>
          <tbody>
            {carregando ? (
              <LinhasSkeletonTabela colunas={14} linhas={6} />
            ) : visiveis.length === 0 ? (
              <tr>
                <td colSpan={14} className="px-3 py-8 text-center text-muted-foreground">
                  {linhas.length === 0
                    ? 'Nenhum título aberto para baixa.'
                    : 'Nenhum título em aberto com estes filtros.'}
                </td>
              </tr>
            ) : (
              visiveis.map((linha) => {
                const dias = diasAteVencimento(linha.conta.vencimento)
                const vencido = tituloVencido(linha.conta.status, linha.conta.vencimento)
                const baseClass = classeLinhaStatusContaReceber(linha.conta.status, vencido)
                const nomeCliente = linha.conta.pessoa?.nome ?? '—'
                return (
                  <tr
                    key={linha.parcelaId}
                    className={cn(
                      'border-t',
                      linha.selecionado
                        ? 'bg-primary/10 ring-1 ring-inset ring-primary/20'
                        : baseClass
                    )}
                  >
                    <td className={cn(TD, STICKY_LEFT, 'w-10')}>
                      <Checkbox
                        checked={linha.selecionado}
                        aria-label={`Selecionar título ${linha.conta.codigoExibicao ?? formatarCodigoContaReceber(linha.conta.codigo)}`}
                        onCheckedChange={(v) =>
                          patchLinha(linha.parcelaId, { selecionado: v === true })
                        }
                      />
                    </td>
                    <td className={cn(TD, 'font-medium')}>
                      {linha.conta.codigoExibicao ??
                        formatarCodigoContaReceber(linha.conta.codigo)}
                    </td>
                    <td className={TD}>
                      <CelulaVencimentoContaReceber
                        status={linha.conta.status}
                        vencimento={linha.conta.vencimento}
                        dataFormatada={formatarDataBr(linha.conta.vencimento)}
                        dias={dias}
                      />
                    </td>
                    <td className={cn(TD, 'max-w-[12rem]')}>
                      <span className="block truncate" title={nomeCliente}>
                        {nomeCliente}
                      </span>
                      {linha.conta.cartao?.clienteNome ? (
                        <span className="block truncate text-xs text-muted-foreground" title={linha.conta.cartao.clienteNome}>
                          Cliente: {linha.conta.cartao.clienteNome}
                        </span>
                      ) : null}
                    </td>
                    <td className={TD}>{linha.conta.numeroDocumento || '—'}</td>
                    <td className={TD}>
                      {rotuloFormaRecebimento(linha.conta.formaRecebimento)}
                      {linha.conta.cartao?.nome ? (
                        <span className="block text-xs text-muted-foreground">{linha.conta.cartao.nome}</span>
                      ) : null}
                    </td>
                    <td className={cn(TD, 'text-right tabular-nums')}>
                      {formatarMoedaBr(linha.conta.valorTotal)}
                    </td>
                    <td className={cn(TD, 'text-right tabular-nums font-medium')}>
                      {formatarMoedaBr(linha.conta.saldoDevedor ?? 0)}
                    </td>
                    <td className={TD}>
                      <div className="flex flex-col items-start gap-0.5">
                        <BadgeTipoContaReceber tipo={linha.conta.tipo} className="text-xs" />
                        <BadgeStatusContaReceber status={linha.conta.status} className="text-xs" />
                      </div>
                    </td>
                    <td className={cn(TD, STICKY_RIGHT_PRINCIPAL)}>
                      <input
                        className={INPUT_VALOR}
                        value={linha.valorPrincipal}
                        disabled={!podeEditar}
                        aria-label={`Principal do título ${formatarCodigoContaReceber(linha.conta.codigo)}`}
                        onChange={(e) =>
                          patchLinha(linha.parcelaId, { valorPrincipal: e.target.value })
                        }
                      />
                    </td>
                    <td className={cn(TD, STICKY_RIGHT_JUROS)}>
                      <input
                        className={INPUT_VALOR}
                        value={linha.valorJuros}
                        disabled={!podeEditar}
                        aria-label={`Juros do título ${formatarCodigoContaReceber(linha.conta.codigo)}`}
                        onChange={(e) =>
                          patchLinha(linha.parcelaId, { valorJuros: e.target.value })
                        }
                      />
                    </td>
                    <td className={cn(TD, STICKY_RIGHT_MULTA)}>
                      <input
                        className={INPUT_VALOR}
                        value={linha.valorMulta}
                        disabled={!podeEditar}
                        aria-label={`Multa do título ${formatarCodigoContaReceber(linha.conta.codigo)}`}
                        onChange={(e) =>
                          patchLinha(linha.parcelaId, { valorMulta: e.target.value })
                        }
                      />
                    </td>
                    <td className={cn(TD, STICKY_RIGHT_DESCONTO)}>
                      <input
                        className={INPUT_VALOR}
                        name="baixa-desconto"
                        inputMode="decimal"
                        value={linha.valorDesconto}
                        disabled={!podeEditar}
                        aria-label={`Desconto do título ${formatarCodigoContaReceber(linha.conta.codigo)}`}
                        onChange={(e) =>
                          patchLinha(linha.parcelaId, { valorDesconto: e.target.value })
                        }
                      />
                    </td>
                    <td className={cn(TD, STICKY_RIGHT_VER, 'w-[3.5rem] min-w-[3.5rem]')}>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2"
                        onClick={() =>
                          setDetalhe({
                            conta: linha.conta,
                            form: contaParaForm(linha.conta),
                          })
                        }
                      >
                        Ver
                      </Button>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      <Modal
        aberto={Boolean(detalhe)}
        aoFechar={() => setDetalhe(null)}
        titulo={
          detalhe
            ? `Título ${formatarCodigoContaReceber(detalhe.conta.codigo)}`
            : 'Título'
        }
        descricao="Visualização do título (somente leitura na baixa)."
        cabecalhoExtra={
          detalhe ? (
            <div className="mt-2 flex flex-wrap gap-2">
              <BadgeStatusContaReceber status={detalhe.conta.status} />
              <BadgeTipoContaReceber tipo={detalhe.conta.tipo} />
            </div>
          ) : undefined
        }
        largura="3xl"
        rodape={
          <Button type="button" variant="outline" onClick={() => setDetalhe(null)}>
            Fechar
          </Button>
        }
      >
        {detalhe && (
          <FormularioContaReceber
            form={detalhe.form}
            aoMudar={() => undefined}
            clientes={clientes}
            planos={planos}
            codigoExibicao={
              detalhe.conta.codigoExibicao ?? formatarCodigoContaReceber(detalhe.conta.codigo)
            }
            somenteLeitura
            contaId={detalhe.conta.id}
          />
        )}
      </Modal>
    </div>
  )
}
