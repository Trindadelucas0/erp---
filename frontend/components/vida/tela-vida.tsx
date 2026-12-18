'use client'

/**
 * Tela única da Vida do cliente (Vendas) e da Vida do fornecedor (Compras):
 * busca a pessoa e mostra tudo dela agrupado — totais, pedidos, itens, financeiro etc.
 * O servidor entrega as seções prontas (lib/servidor/vida); aqui é só consulta.
 */
import { Fragment, useCallback, useEffect, useState } from 'react'
import { Abas } from '@/components/ui/abas'
import { CardPadrao } from '@/components/ui/card-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { Aviso, mensagemDeErroApi } from '@/components/pessoas/comum'
import { BotaoCsv, Indicador, moeda } from '@/components/relatorios/comum'
import { clienteHttp } from '@/services/api'
import type { ColunaDaVida, PessoaNaBusca, SecaoDaVida, TabelaDaVida, VidaDaPessoa } from '@/lib/vida'

type Props = {
  /** Recurso da API e da URL: 'vida-cliente' ou 'vida-fornecedor'. */
  recurso: 'vida-cliente' | 'vida-fornecedor'
  /** "cliente" ou "fornecedor", para os textos. */
  quem: string
  caminho: string
  titulo: string
  /** Rótulos da lista de busca. */
  rotuloTotal: string
  rotuloMovimentos: string
}

const LIMITE_NA_BUSCA = 30

const dataBr = (iso: string) => iso.split('-').reverse().join('/')
const numeroBr = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 3 })
const ehNumero = (c: ColunaDaVida) => c.tipo === 'numero' || c.tipo === 'moeda'

function formatar(valor: string | number | null | undefined, tipo: ColunaDaVida['tipo']): string {
  if (valor === null || valor === undefined || valor === '') return '—'
  if (tipo === 'moeda') return moeda(Number(valor))
  if (tipo === 'numero') return numeroBr(Number(valor))
  if (tipo === 'data') return dataBr(String(valor))
  return String(valor)
}

/** Linhas para o CSV: números e datas crus, para o Excel somar e ordenar. */
function linhasCsv(tabela: TabelaDaVida): (string | number)[][] {
  return [tabela.colunas.map((c) => c.rotulo), ...tabela.linhas.map((l) => tabela.colunas.map((c) => l.valores[c.chave] ?? ''))]
}

function Tabela({ tabela, titulo, idBase, interna = false }: { tabela: TabelaDaVida; titulo: string; idBase: string; interna?: boolean }) {
  const [abertas, setAbertas] = useState<string[]>([])
  const temItens = tabela.linhas.some((l) => l.itens)
  const alternar = (id: string) => setAbertas((atual) => (atual.includes(id) ? atual.filter((x) => x !== id) : [...atual, id]))

  return (
    <div className="overflow-x-auto">
      <table className={`w-full text-sm ${interna ? '' : 'min-w-[720px]'}`}>
        <caption className="sr-only">{titulo}</caption>
        <thead>
          <tr className="border-b border-border text-left text-muted-foreground">
            {tabela.colunas.map((c) => (
              <th key={c.chave} scope="col" className={`px-2 py-2 font-medium ${ehNumero(c) ? 'text-right' : ''}`}>
                {c.rotulo}
              </th>
            ))}
            {temItens && (
              <th scope="col" className="px-2 py-2 text-right font-medium">
                Detalhe
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {tabela.linhas.map((l) => {
            const aberta = abertas.includes(l.id)
            const idItens = `${idBase}-itens-${l.id}`
            return (
              <Fragment key={l.id}>
                <tr className="border-b border-border/60 last:border-0">
                  {tabela.colunas.map((c, i) => (
                    <td key={c.chave} className={`px-2 py-2 ${ehNumero(c) ? 'text-right tabular-nums' : ''} ${i === 0 ? 'font-medium' : ''}`}>
                      {formatar(l.valores[c.chave], c.tipo)}
                    </td>
                  ))}
                  {temItens && (
                    <td className="px-2 py-1.5 text-right">
                      {l.itens && l.itens.linhas.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => alternar(l.id)}
                          aria-expanded={aberta}
                          aria-controls={idItens}
                          className="rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted"
                        >
                          {aberta ? 'Ocultar itens' : 'Ver itens'}
                          <span className="sr-only"> de {String(l.valores[tabela.colunas[0].chave] ?? '')}</span>
                        </button>
                      ) : (
                        <span className="text-xs text-muted-foreground">Sem itens</span>
                      )}
                    </td>
                  )}
                </tr>
                {aberta && l.itens && (
                  <tr id={idItens} className="border-b border-border/60 bg-muted/30">
                    <td colSpan={tabela.colunas.length + 1} className="px-4 py-3">
                      <Tabela tabela={l.itens} titulo={`Itens de ${String(l.valores[tabela.colunas[0].chave] ?? '')}`} idBase={idItens} interna />
                    </td>
                  </tr>
                )}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export function TelaVida({ recurso, quem, caminho, titulo, rotuloTotal, rotuloMovimentos }: Props) {
  const [busca, setBusca] = useState('')
  const [pessoas, setPessoas] = useState<PessoaNaBusca[] | null>(null)
  const [vida, setVida] = useState<VidaDaPessoa | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState('')
  const [aba, setAba] = useState('')
  const plural = quem.endsWith('r') ? `${quem}es` : `${quem}s`

  // Lista da busca (com um pequeno atraso para não consultar a cada tecla).
  useEffect(() => {
    if (vida) return
    let ativo = true
    const espera = setTimeout(async () => {
      try {
        const { data } = await clienteHttp.get<{ pessoas: PessoaNaBusca[] }>(`/${recurso}`, { params: { busca } })
        if (!ativo) return
        setPessoas(data.pessoas ?? [])
        setErro('')
      } catch (e) {
        if (ativo) setErro(mensagemDeErroApi(e, `Não foi possível buscar os ${plural}.`))
      }
    }, 250)
    return () => {
      ativo = false
      clearTimeout(espera)
    }
  }, [busca, recurso, plural, vida])

  const abrir = useCallback(
    async (id: string) => {
      setErro('')
      setCarregando(true)
      try {
        const { data } = await clienteHttp.get<VidaDaPessoa>(`/${recurso}/${id}`)
        setVida(data)
        setAba(data.secoes[0]?.id ?? '')
        window.history.replaceState(null, '', `?id=${encodeURIComponent(id)}`)
      } catch (e) {
        setErro(mensagemDeErroApi(e, `Não foi possível abrir a vida do ${quem}.`))
      } finally {
        setCarregando(false)
      }
    },
    [recurso, quem]
  )

  // Link direto: /vida-cliente?id=... já abre a pessoa.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('id')
    if (id) void abrir(id)
  }, [abrir])

  function voltar() {
    setVida(null)
    setErro('')
    window.history.replaceState(null, '', window.location.pathname)
  }

  const secao: SecaoDaVida | undefined = vida?.secoes.find((s) => s.id === aba) ?? vida?.secoes[0]
  const visiveis = (pessoas ?? []).slice(0, LIMITE_NA_BUSCA)

  return (
    <div className="min-w-0 space-y-6">
      <TituloPagina caminho={caminho}>{titulo}</TituloPagina>
      {erro && <Aviso tipo="erro">{erro}</Aviso>}
      {carregando && <p className="text-sm text-muted-foreground">Carregando…</p>}

      {!vida && (
        <CardPadrao titulo={`Escolha o ${quem}`} descricao={`Busque pelo nome ou pelo CNPJ/CPF e clique no ${quem} para ver tudo dele em um lugar só.`}>
          <div className="space-y-4">
            <div className="max-w-xl space-y-1.5">
              <label htmlFor="vida-busca" className="text-sm font-medium">
                Buscar {quem}
              </label>
              <input
                id="vida-busca"
                name="busca"
                type="search"
                autoComplete="off"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Nome, nome fantasia ou CNPJ/CPF"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              />
            </div>

            {pessoas === null && !erro && <p className="text-sm text-muted-foreground">Carregando…</p>}
            {pessoas !== null && pessoas.length === 0 && <p className="text-sm text-muted-foreground">Nenhum {quem} encontrado com essa busca.</p>}
            {visiveis.length > 0 && (
              <>
                <p className="text-xs text-muted-foreground" aria-live="polite">
                  {pessoas!.length > LIMITE_NA_BUSCA
                    ? `Mostrando os ${LIMITE_NA_BUSCA} primeiros de ${pessoas!.length}. Refine a busca para ver os demais.`
                    : `${pessoas!.length} ${pessoas!.length === 1 ? quem : plural}, do maior total para o menor.`}
                </p>
                <ul className="divide-y divide-border rounded-md border border-border">
                  {visiveis.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        name="abrir-vida"
                        onClick={() => void abrir(p.id)}
                        className="flex w-full flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-3 text-left hover:bg-muted focus-visible:bg-muted"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium">{p.nome}</span>
                          <span className="block text-xs text-muted-foreground">{[p.documento, p.cidade].filter(Boolean).join(' · ') || 'Sem documento'}</span>
                        </span>
                        <span className="text-right text-xs text-muted-foreground">
                          <span className="block text-sm font-semibold tabular-nums text-foreground">
                            {rotuloTotal}: {moeda(p.total)}
                          </span>
                          <span className="block">
                            {p.movimentos} {rotuloMovimentos}
                            {p.ultimaData ? ` · último em ${dataBr(p.ultimaData)}` : ''}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </CardPadrao>
      )}

      {vida && secao && (
        <>
          <CardPadrao
            titulo={vida.pessoa.nome}
            descricao={vida.pessoa.documento ? `CNPJ/CPF: ${vida.pessoa.documento}` : 'Sem CNPJ/CPF no cadastro'}
            acoes={
              <button type="button" name="trocar-pessoa" onClick={voltar} className="rounded-md border border-border px-3 py-2 text-sm font-medium hover:bg-muted">
                Trocar de {quem}
              </button>
            }
          >
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-muted-foreground">
              <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${vida.pessoa.ativo ? 'border-emerald-500/40 text-emerald-700 dark:text-emerald-400' : 'border-border'}`}>
                {vida.pessoa.ativo ? 'Cadastro ativo' : 'Cadastro inativo'}
              </span>
              {vida.pessoa.dados.map((d) => (
                <span key={d}>{d}</span>
              ))}
            </div>
          </CardPadrao>

          <section aria-label={`Resumo do ${quem}`} className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {vida.indicadores.map((i) => (
              <Indicador key={i.rotulo} rotulo={i.rotulo} valor={formatar(i.valor, i.tipo)} detalhe={i.detalhe} tom={i.tom} />
            ))}
          </section>

          <CardPadrao
            titulo={secao.rotulo}
            acoes={secao.linhas.length > 0 ? <BotaoCsv nome={`${recurso}_${secao.id}_${vida.pessoa.nome.replace(/[^\p{L}\p{N}]+/gu, '_')}.csv`} linhas={linhasCsv(secao)} /> : undefined}
          >
            <div className="space-y-4">
              <Abas abaAtiva={secao.id} aoMudar={setAba} abas={vida.secoes.map((s) => ({ id: s.id, rotulo: s.rotulo, contador: s.linhas.length }))} />
              {secao.linhas.length === 0 ? (
                <p className="text-sm text-muted-foreground">{secao.vazio}</p>
              ) : (
                <Tabela key={secao.id} tabela={secao} titulo={secao.rotulo} idBase={`vida-${secao.id}`} />
              )}
            </div>
          </CardPadrao>
        </>
      )}
    </div>
  )
}
