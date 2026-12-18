'use client'

/**
 * Importar pedido com IA: o vendedor cola o texto do cliente e/ou anexa prints,
 * fotos ou PDF. A IA concilia os itens com o catálogo; o vendedor revisa e só
 * os itens confirmados entram no orçamento.
 */
import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react'
import { Sparkles, Upload } from 'lucide-react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { BadgeStatus } from '@/components/ui/badge-status'
import { classesCampo } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { cn } from '@/lib/utils'

const TIPOS_ACEITOS = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf']
const LIMITE_ARQUIVO_MB = 5
const LIMITE_ANEXOS = 10
/** A requisição à IA tem teto de 32 MB; base64 aumenta ~33%. */
const LIMITE_TOTAL_MB = 20

type Anexo = { id: string; nome: string; tipo: string; base64: string; previa: string | null }

type ProdutoResumo = { id: string; sku: string; nome: string; marca: string; unidade: string; precoVenda: number }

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

type LinhaRevisao = ItemIa & { incluir: boolean; escolhido: string; qtd: string }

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

type ProdutoLista = { id: string; sku?: string; nomeVenda?: string; marca?: string; unidade?: string; ativo?: boolean }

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
  const [catalogo, setCatalogo] = useState<ProdutoLista[]>([])
  const inputArquivo = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!aberto) return
    setTexto('')
    setAnexos([])
    setErro('')
    setResultado(null)
    setLinhas([])
    clienteHttp
      .get<{ produtos?: ProdutoLista[] }>('/produtos')
      .then(({ data }) => setCatalogo((data.produtos ?? []).filter((p) => p.ativo !== false)))
      .catch(() => setCatalogo([]))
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
      setLinhas(
        data.itens.map((i) => ({
          ...i,
          incluir: !!i.produtoId,
          escolhido: i.produtoId ?? '',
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
  }

  const selecionados = linhas.filter((l) => l.incluir && l.escolhido)
  const qtdInvalida = selecionados.find((l) => !(Number(l.qtd.replace(',', '.')) > 0))

  async function confirmar() {
    if (!selecionados.length) return setErro('Marque pelo menos um item com produto escolhido.')
    if (qtdInvalida) return setErro(`Quantidade inválida em “${qtdInvalida.textoCliente}”.`)
    setAdicionando(true)
    setErro('')
    try {
      await aoAdicionar(selecionados.map((l) => ({ produtoId: l.escolhido, quantidade: Number(l.qtd.replace(',', '.')) })))
      aoFechar()
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível adicionar os itens.'))
    } finally {
      setAdicionando(false)
    }
  }

  const nomeProduto = (p: ProdutoLista) => `${p.sku ? `${p.sku} · ` : ''}${p.nomeVenda ?? ''}${p.marca ? ` (${p.marca})` : ''} — ${p.unidade ?? 'UN'}`
  const catalogoOrdenado = [...catalogo].sort((a, b) => String(a.nomeVenda).localeCompare(String(b.nomeVenda), 'pt-BR'))

  return (
    <Modal
      aberto={aberto}
      aoFechar={() => !lendo && !adicionando && aoFechar()}
      titulo="Importar pedido do cliente com IA"
      descricao="Cole a mensagem do cliente ou anexe prints, fotos e PDFs. A IA sugere os produtos; você confere antes de adicionar."
      largura="5xl"
      alturaMinimaConteudo="md"
      rodape={
        resultado ? (
          <>
            <Button type="button" variant="outline" className="mr-auto" onClick={() => { setResultado(null); setLinhas([]) }} disabled={adicionando}>
              ← Voltar e editar o pedido
            </Button>
            <Button type="button" variant="outline" onClick={aoFechar} disabled={adicionando}>Cancelar</Button>
            <BotaoPrimario type="button" onClick={confirmar} disabled={adicionando || !selecionados.length}>
              {adicionando ? 'Adicionando...' : `Adicionar ${selecionados.length} ${selecionados.length === 1 ? 'item' : 'itens'} ao orçamento`}
            </BotaoPrimario>
          </>
        ) : (
          <>
            <Button type="button" variant="outline" onClick={aoFechar} disabled={lendo}>Cancelar</Button>
            <BotaoPrimario type="button" onClick={interpretar} disabled={lendo || (!texto.trim() && !anexos.length)}>
              <Sparkles className="size-4" />
              {lendo ? 'Lendo o pedido...' : 'Ler pedido com IA'}
            </BotaoPrimario>
          </>
        )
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
            <div className="flex flex-wrap gap-2 text-sm">
              <BadgeStatus variante="sucesso">{linhas.filter((l) => l.confianca === 'alta' && l.produtoId).length} com certeza alta</BadgeStatus>
              <BadgeStatus variante="pendente">{linhas.filter((l) => l.confianca === 'media' && l.produtoId).length} para conferir</BadgeStatus>
              <BadgeStatus variante="reprovado">{linhas.filter((l) => !l.produtoId || l.confianca === 'baixa').length} com dúvida ou sem produto</BadgeStatus>
            </div>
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
              <div className="overflow-x-auto rounded-md border border-border">
                <table className="w-full min-w-[760px] text-sm">
                  <thead>
                    <tr className="border-b border-border bg-muted/50 text-left">
                      <th className="px-2 py-2 font-medium">Incluir</th>
                      <th className="px-2 py-2 font-medium">Pedido do cliente</th>
                      <th className="px-2 py-2 font-medium">Produto do sistema</th>
                      <th className="px-2 py-2 font-medium">Qtd.</th>
                      <th className="px-2 py-2 font-medium">Conciliação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {linhas.map((l, i) => {
                      const sugeridos = [l.produto, ...l.alternativas].filter((p): p is ProdutoResumo => !!p)
                      const idsSugeridos = new Set(sugeridos.map((p) => p.id))
                      return (
                        <tr key={i} className={cn('border-b border-border align-top last:border-0', !l.incluir && 'opacity-60')}>
                          <td className="px-2 py-2">
                            <label className="sr-only" htmlFor={`ia-incluir-${i}`}>Incluir “{l.textoCliente}”</label>
                            <input id={`ia-incluir-${i}`} name={`ia-incluir-${i}`} type="checkbox" className="size-4" checked={l.incluir} onChange={() => alterar(i, { incluir: !l.incluir })} />
                          </td>
                          <td className="px-2 py-2">
                            <p className="font-medium">{l.textoCliente}</p>
                            {l.unidadeCliente && <p className="text-xs text-muted-foreground">unidade do cliente: {l.unidadeCliente}</p>}
                          </td>
                          <td className="px-2 py-2">
                            <label className="sr-only" htmlFor={`ia-produto-${i}`}>Produto para “{l.textoCliente}”</label>
                            <select
                              id={`ia-produto-${i}`}
                              name={`ia-produto-${i}`}
                              value={l.escolhido}
                              onChange={(e) => alterar(i, { escolhido: e.target.value, incluir: !!e.target.value })}
                              className={cn(classesCampo, 'min-w-56')}
                            >
                              <option value="">— Nenhum (não incluir) —</option>
                              {sugeridos.length > 0 && (
                                <optgroup label="Sugeridos pela IA">
                                  {sugeridos.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.sku} · {p.nome}{p.marca ? ` (${p.marca})` : ''} — {p.unidade}
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                              <optgroup label="Todos os produtos">
                                {catalogoOrdenado.filter((p) => !idsSugeridos.has(p.id)).map((p) => (
                                  <option key={p.id} value={p.id}>{nomeProduto(p)}</option>
                                ))}
                              </optgroup>
                            </select>
                          </td>
                          <td className="px-2 py-2">
                            <label className="sr-only" htmlFor={`ia-qtd-${i}`}>Quantidade de “{l.textoCliente}”</label>
                            <input id={`ia-qtd-${i}`} name={`ia-qtd-${i}`} inputMode="decimal" value={l.qtd} onChange={(e) => alterar(i, { qtd: e.target.value })} className={cn(classesCampo, 'w-20')} />
                          </td>
                          <td className="px-2 py-2">
                            <BadgeStatus variante={l.produtoId ? VARIANTE_CONFIANCA[l.confianca] : 'reprovado'}>
                              {l.produtoId ? ROTULO_CONFIANCA[l.confianca] : 'Sem produto'}
                            </BadgeStatus>
                            <p className="mt-1 max-w-52 text-xs text-muted-foreground">{l.motivo}</p>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
