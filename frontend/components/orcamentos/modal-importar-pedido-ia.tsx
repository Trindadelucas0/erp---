'use client'

/**
 * Importar pedido com IA: o vendedor cola o texto do cliente e/ou anexa prints,
 * fotos ou PDF. A IA concilia os itens com o catálogo; o vendedor revisa e só
 * os itens confirmados entram no orçamento.
 */
import { Fragment, useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react'
import { Search, Sparkles, Upload } from 'lucide-react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { BadgeStatus } from '@/components/ui/badge-status'
import { classesCampo } from '@/components/ui/classes-campo'
import { BuscaProdutoLinhaIa, reais, type ProdutoDaLinhaIa } from '@/components/orcamentos/busca-produto-linha-ia'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { cn } from '@/lib/utils'
import { numeroRecebido } from '@/lib/numero-brasileiro'

const TIPOS_ACEITOS = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf']
const LIMITE_ARQUIVO_MB = 5
const LIMITE_ANEXOS = 10
/** A requisição à IA tem teto de 32 MB; base64 aumenta ~33%. */
const LIMITE_TOTAL_MB = 20

type Anexo = { id: string; nome: string; tipo: string; base64: string; previa: string | null }

type ProdutoResumo = ProdutoDaLinhaIa

type ItemIa = {
  textoCliente: string
  quantidade: number
  unidadeCliente: string | null
  produtoId: string | null
  confianca: 'alta' | 'media' | 'baixa'
  motivo: string
  produto: ProdutoResumo | null
  alternativas: ProdutoResumo[]
}

type RespostaIa = {
  itens: ItemIa[]
  cliente: { nome: string | null; documento: string | null }
  observacoes: string | null
}

/** `escolhido`: o produto que vai para o orçamento (o da IA ou o que o vendedor buscou). */
type LinhaRevisao = ItemIa & { incluir: boolean; escolhido: ProdutoResumo | null; qtd: string }

type Situacao = 'pronto' | 'conferir' | 'sem'
type Filtro = 'todos' | Situacao

/** Pronto = certeza alta da IA ou produto escolhido pelo vendedor; conferir = a IA ficou em dúvida. */
function situacaoDaLinha(l: LinhaRevisao): Situacao {
  if (!l.escolhido) return 'sem'
  if (l.escolhido.id !== l.produtoId) return 'pronto'
  return l.confianca === 'alta' ? 'pronto' : 'conferir'
}

const FILTROS: { id: Filtro; rotulo: string }[] = [
  { id: 'todos', rotulo: 'Todos' },
  { id: 'pronto', rotulo: 'Prontos' },
  { id: 'conferir', rotulo: 'Conferir' },
  { id: 'sem', rotulo: 'Sem produto' },
]

/** Colunas da conferência: incluir, situação, pedido do cliente, produto, quantidade e subtotal. */
const COLUNAS = 'md:grid md:grid-cols-[1.25rem_6.5rem_minmax(0,1fr)_minmax(0,1.6fr)_5rem_7rem] md:items-center md:gap-3'

/** Como a IA devolveu o item. O grupo da lista usa isto, para a linha não pular de lugar enquanto o vendedor confere. */
function situacaoInicial(l: ItemIa): Situacao {
  if (!l.produto) return 'sem'
  return l.confianca === 'alta' ? 'pronto' : 'conferir'
}

/** Primeiro o que pede atenção. */
const GRUPOS: { id: Situacao; titulo: string }[] = [
  { id: 'conferir', titulo: 'Para conferir' },
  { id: 'sem', titulo: 'Sem produto no cadastro' },
  { id: 'pronto', titulo: 'Prontos' },
]

/** Explicação da IA maior que isto ganha o botão "ver mais". */
const MOTIVO_CURTO = 110

const numero = numeroRecebido

export type ItemImportado = { produtoId: string; quantidade: number }

const ROTULO_CONFIANCA = { alta: 'Certeza alta', media: 'Conferir', baixa: 'Dúvida' } as const
const VARIANTE_CONFIANCA = { alta: 'sucesso', media: 'pendente', baixa: 'reprovado' } as const

function lerArquivo(arquivo: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader()
    leitor.onload = () => resolve(String(leitor.result))
    leitor.onerror = () => reject(leitor.error)
    leitor.readAsDataURL(arquivo)
  })
}

function lerTexto(arquivo: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader()
    leitor.onload = () => resolve(String(leitor.result))
    leitor.onerror = () => reject(leitor.error)
    leitor.readAsText(arquivo)
  })
}

export function ModalImportarPedidoIa({
  aberto,
  aoFechar,
  aoAdicionar,
}: {
  aberto: boolean
  aoFechar: () => void
  aoAdicionar: (itens: ItemImportado[]) => Promise<void>
}) {
  const [texto, setTexto] = useState('')
  const [anexos, setAnexos] = useState<Anexo[]>([])
  const [erro, setErro] = useState('')
  const [lendo, setLendo] = useState(false)
  const [adicionando, setAdicionando] = useState(false)
  const [resultado, setResultado] = useState<RespostaIa | null>(null)
  const [linhas, setLinhas] = useState<LinhaRevisao[]>([])
  const [filtro, setFiltro] = useState<Filtro>('todos')
  /** Linha com a busca de produto aberta. */
  const [buscaAberta, setBuscaAberta] = useState<number | null>(null)
  /** Linhas mexidas com o filtro atual: continuam à vista mesmo que mudem de situação. */
  const [fixadas, setFixadas] = useState<number[]>([])
  /** Linhas com a explicação da IA aberta por inteiro. */
  const [motivosAbertos, setMotivosAbertos] = useState<number[]>([])
  const inputArquivo = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!aberto) return
    setTexto('')
    setAnexos([])
    setErro('')
    setResultado(null)
    setLinhas([])
    setFiltro('todos')
    setBuscaAberta(null)
    setFixadas([])
    setMotivosAbertos([])
  }, [aberto])

  async function incluirArquivos(lista: FileList | File[]) {
    setErro('')
    const novos: Anexo[] = []
    for (const arquivo of Array.from(lista)) {
      if (anexos.length + novos.length >= LIMITE_ANEXOS) {
        setErro(`No máximo ${LIMITE_ANEXOS} arquivos por vez.`)
        break
      }
      if (arquivo.type === 'text/plain' || /\.(txt|csv)$/i.test(arquivo.name)) {
        const conteudo = await lerTexto(arquivo)
        setTexto((t) => (t.trim() ? `${t}\n\n${conteudo}` : conteudo))
        continue
      }
      if (!TIPOS_ACEITOS.includes(arquivo.type)) {
        setErro(`${arquivo.name}: use imagem (PNG, JPG, WEBP), PDF ou texto.`)
        continue
      }
      if (arquivo.size > LIMITE_ARQUIVO_MB * 1024 * 1024) {
        setErro(`${arquivo.name} tem mais de ${LIMITE_ARQUIVO_MB} MB. Reduza o print ou divida o PDF.`)
        continue
      }
      const totalAtual = [...anexos, ...novos].reduce((s, a) => s + (a.base64.length * 3) / 4, 0)
      if (totalAtual + arquivo.size > LIMITE_TOTAL_MB * 1024 * 1024) {
        setErro(`Os anexos passariam de ${LIMITE_TOTAL_MB} MB no total. Envie em partes.`)
        break
      }
      const dataUrl = await lerArquivo(arquivo)
      novos.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        nome: arquivo.name || 'print colado',
        tipo: arquivo.type,
        base64: dataUrl.split(',')[1] ?? '',
        previa: arquivo.type.startsWith('image/') ? dataUrl : null,
      })
    }
    if (novos.length) setAnexos((a) => [...a, ...novos])
  }

  function aoColar(e: ClipboardEvent) {
    const arquivos = Array.from(e.clipboardData.files)
    if (arquivos.length) {
      e.preventDefault()
      void incluirArquivos(arquivos)
    }
  }

  function aoSoltar(e: DragEvent) {
    e.preventDefault()
    if (e.dataTransfer.files.length) void incluirArquivos(e.dataTransfer.files)
  }

  async function interpretar() {
    if (!texto.trim() && !anexos.length) return setErro('Cole o texto do pedido ou anexe um print/arquivo.')
    setLendo(true)
    setErro('')
    try {
      const { data } = await clienteHttp.post<RespostaIa>('/ia/orcamento', {
        texto,
        anexos: anexos.map(({ nome, tipo, base64 }) => ({ nome, tipo, base64 })),
      })
      setResultado(data)
      setFiltro('todos')
      setBuscaAberta(null)
      setFixadas([])
      setMotivosAbertos([])
      setLinhas(
        data.itens.map((i) => ({
          ...i,
          incluir: !!i.produto,
          escolhido: i.produto,
          qtd: String(i.quantidade).replace('.', ','),
        }))
      )
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível ler o pedido.'))
    } finally {
      setLendo(false)
    }
  }

  function alterar(i: number, mudanca: Partial<LinhaRevisao>) {
    setLinhas((l) => l.map((x, idx) => (idx === i ? { ...x, ...mudanca } : x)))
    setFixadas((f) => (f.includes(i) ? f : [...f, i]))
  }

  function trocarFiltro(novo: Filtro) {
    setFiltro(novo)
    setFixadas([])
    setBuscaAberta(null)
  }

  function voltarAoPedido() {
    setResultado(null)
    setLinhas([])
    setBuscaAberta(null)
  }

  /** Esc e o X fecham primeiro a busca de produto aberta; só depois a janela. */
  function fecharJanela() {
    if (lendo || adicionando) return
    if (buscaAberta !== null) return setBuscaAberta(null)
    aoFechar()
  }

  const selecionados = linhas.filter((l) => l.incluir && l.escolhido)
  const qtdInvalida = selecionados.find((l) => !(numero(l.qtd) > 0))
  const contagem: Record<Filtro, number> = { todos: linhas.length, pronto: 0, conferir: 0, sem: 0 }
  for (const l of linhas) contagem[situacaoDaLinha(l)] += 1
  const visiveis = linhas
    .map((l, i) => ({ l, i }))
    .filter(({ l, i }) => filtro === 'todos' || situacaoDaLinha(l) === filtro || fixadas.includes(i) || buscaAberta === i)
  // Em "Todos" a lista vem agrupada pela situação; num filtro, na ordem do pedido.
  const grupos =
    filtro === 'todos'
      ? GRUPOS.map((g) => ({ ...g, linhas: visiveis.filter(({ l }) => situacaoInicial(l) === g.id) })).filter((g) => g.linhas.length)
      : [{ id: 'filtro', titulo: '', linhas: visiveis }]
  const comPreco = selecionados.filter((l) => l.escolhido!.precoVenda > 0 && numero(l.qtd) > 0)
  const totalEstimado = comPreco.reduce((s, l) => s + l.escolhido!.precoVenda * numero(l.qtd), 0)
  const semPreco = selecionados.length - comPreco.length
  const deFora = linhas.length - selecionados.length

  async function confirmar() {
    if (!selecionados.length) return setErro('Marque pelo menos um item com produto escolhido.')
    if (qtdInvalida) return setErro(`Quantidade inválida em “${qtdInvalida.textoCliente}”.`)
    setAdicionando(true)
    setErro('')
    try {
      await aoAdicionar(selecionados.map((l) => ({ produtoId: l.escolhido!.id, quantidade: numero(l.qtd) })))
      aoFechar()
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível adicionar os itens.'))
    } finally {
      setAdicionando(false)
    }
  }

  /** Uma linha da conferência: tudo em colunas fixas, para as linhas ficarem alinhadas entre si. */
  const linhaDaLista = ({ l, i }: { l: LinhaRevisao; i: number }) => {
    const situacao = situacaoDaLinha(l)
    const escolhidoPeloVendedor = !!l.escolhido && l.escolhido.id !== l.produtoId
    const sugeridos = [l.produto, ...l.alternativas].filter((p): p is ProdutoResumo => !!p)
    const qtd = numero(l.qtd)
    const subtotal = l.escolhido && l.escolhido.precoVenda > 0 && qtd > 0 ? l.escolhido.precoVenda * qtd : null
    // O motivo fala do produto que a IA sugeriu: some quando o vendedor escolhe outro.
    const motivo = escolhidoPeloVendedor ? '' : l.motivo
    const motivoLongo = motivo.length > MOTIVO_CURTO
    const motivoAberto = motivosAbertos.includes(i)
    return (
      <li
        key={i}
        data-linha-ia={i}
        data-situacao={situacao}
        className={cn('space-y-2 border-b border-border px-3 py-2.5 last:border-0 md:space-y-0', COLUNAS)}
      >
        <div>
          <label className="sr-only" htmlFor={`ia-incluir-${i}`}>Incluir “{l.textoCliente}”</label>
          <input
            id={`ia-incluir-${i}`}
            name={`ia-incluir-${i}`}
            type="checkbox"
            className="block size-4"
            checked={l.incluir && !!l.escolhido}
            disabled={!l.escolhido}
            title={l.escolhido ? undefined : 'Escolha um produto para incluir este item'}
            onChange={() => alterar(i, { incluir: !l.incluir })}
          />
        </div>

        <div>
          {situacao === 'sem' ? (
            <BadgeStatus variante="reprovado">Sem produto</BadgeStatus>
          ) : escolhidoPeloVendedor ? (
            <BadgeStatus variante="sucesso">Escolhido</BadgeStatus>
          ) : (
            <BadgeStatus variante={VARIANTE_CONFIANCA[l.confianca]}>{ROTULO_CONFIANCA[l.confianca]}</BadgeStatus>
          )}
        </div>

        <div className="min-w-0">
          <p className="break-words font-medium">{l.textoCliente}</p>
          {l.unidadeCliente && <p className="text-xs text-muted-foreground">unidade do cliente: {l.unidadeCliente}</p>}
          {motivo ? (
            <div className="text-xs text-muted-foreground">
              <p id={`ia-motivo-${i}`} className={cn('break-words', motivoLongo && !motivoAberto && 'line-clamp-2')}>
                {motivo}
              </p>
              {motivoLongo ? (
                <button
                  type="button"
                  name={`ia-motivo-ver-${i}`}
                  aria-expanded={motivoAberto}
                  aria-controls={`ia-motivo-${i}`}
                  className="inline-flex min-h-6 items-center font-medium text-foreground underline"
                  onClick={() => setMotivosAbertos((m) => (m.includes(i) ? m.filter((x) => x !== i) : [...m, i]))}
                >
                  {motivoAberto ? 'ver menos' : 'ver mais'}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="min-w-0">
          {buscaAberta === i ? (
            <BuscaProdutoLinhaIa
              idBase={`ia-busca-${i}`}
              textoCliente={l.textoCliente}
              sugeridos={sugeridos}
              aoEscolher={(p) => {
                alterar(i, { escolhido: p, incluir: true })
                setBuscaAberta(null)
              }}
              aoFechar={() => setBuscaAberta(null)}
            />
          ) : l.escolhido ? (
            <div className={cn('flex items-center justify-between gap-2', !l.incluir && 'opacity-60')}>
              <div className="min-w-0">
                <p className="break-words">
                  {l.escolhido.nome}
                  {l.escolhido.marca ? <span className="text-muted-foreground"> ({l.escolhido.marca})</span> : null}
                </p>
                <p className="text-xs text-muted-foreground">
                  <span className="font-mono tabular-nums">{l.escolhido.sku || '—'}</span> · {l.escolhido.unidade} ·{' '}
                  {l.escolhido.precoVenda > 0 ? reais(l.escolhido.precoVenda) : 'Sem preço no cadastro'}
                </p>
                {!l.incluir ? <p className="text-xs font-medium text-foreground">Não vai para o orçamento.</p> : null}
              </div>
              <Button type="button" variant="outline" size="sm" name={`ia-trocar-${i}`} className="shrink-0" aria-label={`Trocar o produto de “${l.textoCliente}”`} onClick={() => setBuscaAberta(i)}>
                Trocar
              </Button>
            </div>
          ) : (
            <Button type="button" variant="outline" name={`ia-buscar-${i}`} className="w-full justify-start" aria-label={`Buscar produto no cadastro para “${l.textoCliente}”`} onClick={() => setBuscaAberta(i)}>
              <Search className="size-4" />
              Buscar produto no cadastro
            </Button>
          )}
        </div>

        <div>
          <label className="text-xs text-muted-foreground md:sr-only" htmlFor={`ia-qtd-${i}`}>Quantidade de “{l.textoCliente}”</label>
          <input id={`ia-qtd-${i}`} name={`ia-qtd-${i}`} inputMode="decimal" value={l.qtd} onChange={(e) => alterar(i, { qtd: e.target.value })} className={cn(classesCampo, 'w-20')} />
        </div>

        <p className="font-medium tabular-nums md:text-right">
          <span className="text-xs font-normal text-muted-foreground md:hidden">Subtotal: </span>
          {subtotal != null ? reais(subtotal) : <span className="font-normal text-muted-foreground">—</span>}
        </p>
      </li>
    )
  }

  return (
    <Modal
      aberto={aberto}
      aoFechar={fecharJanela}
      titulo="Importar pedido do cliente com IA"
      descricao="Cole a mensagem do cliente ou anexe prints, fotos e PDFs. A IA sugere os produtos; você confere antes de adicionar."
      largura="6xl"
      alturaMinimaConteudo="md"
      rodape={
        // Botões na mesma linha de base, com espaço entre eles e a ação principal à direita.
        <div className="flex flex-wrap items-center justify-end gap-2">
        {resultado ? (
          <>
            <Button type="button" variant="outline" name="ia-voltar-ao-pedido" className="mr-auto" onClick={voltarAoPedido} disabled={adicionando}>
              ← Voltar e editar o pedido
            </Button>
            {linhas.length > 0 && (
              <p id="ia-resumo-selecao" className="text-right text-sm" aria-live="polite">
                <span className="block font-medium">
                  {selecionados.length} {selecionados.length === 1 ? 'item' : 'itens'} · total estimado {reais(totalEstimado)}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {deFora === 0 ? 'Nenhum item fica de fora' : `${deFora} ${deFora === 1 ? 'item fica' : 'itens ficam'} de fora`}
                  {semPreco > 0 ? ` · ${semPreco} sem preço no total` : ''}
                </span>
              </p>
            )}
            <Button type="button" variant="outline" name="ia-cancelar" onClick={aoFechar} disabled={adicionando}>Cancelar</Button>
            <BotaoPrimario type="button" name="ia-adicionar-itens" onClick={confirmar} disabled={adicionando || !selecionados.length}>
              {adicionando ? 'Adicionando...' : `Adicionar ${selecionados.length} ${selecionados.length === 1 ? 'item' : 'itens'}`}
            </BotaoPrimario>
          </>
        ) : (
          <>
            <Button type="button" variant="outline" onClick={aoFechar} disabled={lendo}>Cancelar</Button>
            <BotaoPrimario type="button" name="ler-pedido-ia" onClick={interpretar} disabled={lendo || (!texto.trim() && !anexos.length)}>
              <Sparkles className="size-4" />
              {lendo ? 'Lendo o pedido...' : 'Ler pedido com IA'}
            </BotaoPrimario>
          </>
        )}
        </div>
      }
    >
      <div className="space-y-4">
        {erro && (
          <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {erro}
          </p>
        )}

        {!resultado && (
          <>
            <div className="space-y-1.5">
              <label htmlFor="pedido-ia-texto" className="text-sm font-medium">Texto do pedido</label>
              <textarea
                id="pedido-ia-texto"
                name="pedidoTexto"
                rows={8}
                value={texto}
                disabled={lendo}
                onChange={(e) => setTexto(e.target.value)}
                onPaste={aoColar}
                placeholder={'Cole aqui a mensagem do cliente. Ex.:\n2 furadeiras bosch 650w\n1 cx de parafuso 4x40\n10 lixas grão 120'}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 dark:bg-input/30"
              />
              <p className="text-xs text-muted-foreground">Dica: dá para colar um print direto aqui com Ctrl+V.</p>
            </div>

            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={aoSoltar}
              className="space-y-2 rounded-md border-2 border-dashed border-border p-3"
            >
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" variant="outline" onClick={() => inputArquivo.current?.click()} disabled={lendo}>
                  <Upload className="size-4" />
                  Anexar prints, fotos ou PDF
                </Button>
                <span className="text-xs text-muted-foreground">ou arraste os arquivos para cá · até {LIMITE_ANEXOS} arquivos de {LIMITE_ARQUIVO_MB} MB</span>
                <label htmlFor="pedido-ia-arquivos" className="sr-only">Arquivos do pedido</label>
                <input
                  ref={inputArquivo}
                  id="pedido-ia-arquivos"
                  name="pedidoArquivos"
                  type="file"
                  multiple
                  accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,text/plain,.txt,.csv"
                  className="sr-only"
                  onChange={(e) => {
                    if (e.target.files) void incluirArquivos(e.target.files)
                    e.target.value = ''
                  }}
                />
              </div>
              {anexos.length > 0 && (
                <ul className="flex flex-wrap gap-2">
                  {anexos.map((a) => (
                    <li key={a.id} className="flex items-center gap-2 rounded-md border border-border bg-muted/40 p-1.5 pr-2 text-xs">
                      {a.previa ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={a.previa} alt={a.nome} className="size-10 rounded object-cover" />
                      ) : (
                        <span className="flex size-10 items-center justify-center rounded bg-background font-semibold">PDF</span>
                      )}
                      <span className="max-w-40 truncate" title={a.nome}>{a.nome}</span>
                      <Button type="button" variant="ghost" size="sm" aria-label={`Remover ${a.nome}`} onClick={() => setAnexos((l) => l.filter((x) => x.id !== a.id))} disabled={lendo}>
                        Remover
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {lendo && (
              <p role="status" className="text-sm text-muted-foreground">
                A IA está lendo o pedido e procurando cada item no catálogo. Pode levar alguns segundos…
              </p>
            )}
          </>
        )}

        {resultado && (
          <>
            {(resultado.cliente.nome || resultado.cliente.documento) && (
              <p className="rounded-md border border-border bg-muted/50 px-3 py-2 text-sm">
                Cliente citado no pedido: <strong>{[resultado.cliente.nome, resultado.cliente.documento].filter(Boolean).join(' · ')}</strong> — selecione o cliente no campo Cliente do orçamento.
              </p>
            )}
            {resultado.observacoes && (
              <p className="rounded-md border border-border bg-muted/50 px-3 py-2 text-sm">
                Observações do cliente: {resultado.observacoes}
              </p>
            )}
            {linhas.length === 0 ? (
              <p className="text-sm text-muted-foreground">A IA não encontrou itens no pedido.</p>
            ) : (
              <div>
                {/* Filtros e títulos das colunas ficam presos no topo enquanto a lista rola. */}
                <div className="sticky -top-3 z-10 bg-card pt-3 sm:-top-4 sm:pt-4">
                  <div className="flex flex-wrap items-center gap-2 pb-3" role="group" aria-label="Filtrar os itens lidos">
                    {FILTROS.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        name={`ia-filtro-${f.id}`}
                        aria-pressed={filtro === f.id}
                        onClick={() => trocarFiltro(f.id)}
                        className={cn(
                          'inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-sm',
                          filtro === f.id ? 'border-primary bg-primary font-medium text-primary-foreground' : 'border-border hover:bg-accent'
                        )}
                      >
                        {f.rotulo} <span className="tabular-nums">{contagem[f.id]}</span>
                      </button>
                    ))}
                    <span className="text-xs text-muted-foreground">
                      {filtro === 'todos' ? 'Clique num filtro para ver só o que falta conferir.' : `Mostrando ${visiveis.length} de ${linhas.length}.`}
                    </span>
                  </div>
                  <div className={cn('hidden rounded-t-md border border-border bg-muted px-3 py-2 text-xs font-medium text-muted-foreground', COLUNAS)} aria-hidden="true">
                    <span />
                    <span>Situação</span>
                    <span>Pedido do cliente</span>
                    <span>Produto do sistema</span>
                    <span>Qtd.</span>
                    <span className="text-right">Subtotal</span>
                  </div>
                </div>

                {visiveis.length === 0 ? (
                  <p className="rounded-b-md border border-border px-3 py-4 text-sm text-muted-foreground md:border-t-0">
                    Nenhum item nesta situação.
                  </p>
                ) : (
                  <ul className="rounded-md border border-border text-sm md:rounded-t-none md:border-t-0" aria-label="Itens lidos do pedido">
                    {grupos.map((g) => (
                      <Fragment key={g.id}>
                        {g.titulo ? (
                          <li data-grupo-ia={g.id} className="border-b border-border bg-muted/40 px-3 py-1.5 text-xs font-medium text-muted-foreground">
                            {g.titulo} ({g.linhas.length})
                          </li>
                        ) : null}
                        {g.linhas.map(linhaDaLista)}
                      </Fragment>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
