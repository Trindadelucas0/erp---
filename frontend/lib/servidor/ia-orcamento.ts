/**
 * IA do orçamento: lê o pedido do cliente (texto, prints, fotos, PDF) e concilia
 * cada item com os produtos do catálogo. Roda só no servidor (rota /api/ia/orcamento).
 *
 * Credencial: ANTHROPIC_API_KEY em frontend/.env.local (ou um login `ant auth login`).
 */
import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'
import { colecao, lerBanco, type Registro } from '@/lib/servidor/banco-json'
import { melhorPromocao, type Promocao } from '@/lib/vendas/promocoes'

// Haiku: preenchimento rápido de orçamento pelo menor custo; o vendedor confere os itens antes de
// entrarem. Se errar demais em nomes parecidos, o passo acima é 'claude-sonnet-5-5'.
const MODELO = 'claude-haiku-5-5'
const LIMITE_PRODUTOS = 20000

export const TIPOS_IMAGEM = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const
type TipoImagem = (typeof TIPOS_IMAGEM)[number]

export type AnexoPedido = { tipo: string; nome: string; base64: string }

const EsquemaResposta = z.object({
  itens: z.array(
    z.object({
      textoCliente: z.string().describe('Como o cliente escreveu o item, sem alterar.'),
      quantidade: z.number().describe('Quantidade pedida, na unidade do produto escolhido. Use 1 se o cliente não disse.'),
      unidadeCliente: z.string().nullable().describe('Unidade que o cliente usou (cx, un, pç, m...), se houver.'),
      produtoId: z.string().nullable().describe('id do produto do catálogo que corresponde ao item, ou null se nenhum serve.'),
      confianca: z.enum(['alta', 'media', 'baixa']),
      motivo: z.string().describe('Frase curta explicando a escolha ou a dúvida, em português.'),
      alternativas: z.array(z.string()).describe('Até 3 ids de outros produtos do catálogo que também podem ser o item.'),
    })
  ),
  cliente: z.object({
    nome: z.string().nullable(),
    documento: z.string().nullable().describe('CPF ou CNPJ se aparecer no pedido.'),
  }),
  observacoes: z.string().nullable().describe('Prazo, entrega, forma de pagamento ou outro pedido do cliente que não é item.'),
})

export type RespostaIaOrcamento = z.infer<typeof EsquemaResposta>

export class ErroIa extends Error {
  constructor(
    mensagem: string,
    public status = 400
  ) {
    super(mensagem)
  }
}

const INSTRUCOES = `Você ajuda vendedores de uma loja a montar orçamentos. O cliente mandou um pedido (texto de WhatsApp/e-mail, print, foto de lista escrita à mão ou PDF). Sua tarefa:

1. Leia todos os itens que o cliente pediu, na ordem em que aparecem. Ignore saudações e conversa.
2. Para cada item, escolha no CATÁLOGO abaixo o produto que corresponde. Use nome, marca, medidas, voltagem, quantidade por embalagem, código/SKU e código de barras. Abreviações e erros de digitação são comuns.
3. O cliente quase nunca usa o nome do cadastro. No balcão, o mesmo produto tem vários nomes: "cotovelo soldável" é o "joelho soldável", "cano" é "tubo", "fita teflon" é "veda rosca". Reconheça esses sinônimos e apelidos do ramo e escolha o produto do catálogo mesmo quando o nome é outro; diga no motivo qual nome o catálogo usa. Atenção ao contrário: nomes parecidos podem ser produtos diferentes (joelho 90° e joelho 45°, soldável e roscável, 20 mm e 25 mm, cabo e fio). Quando a medida, o ângulo ou o tipo não está no pedido, escolha o mais provável, marque confianca "media" e ponha os outros em alternativas.
4. Só preencha produtoId com um id que existe no catálogo. Se nenhum produto serve de verdade, use null e explique no motivo — não force uma correspondência.
5. confianca: "alta" quando é claramente o produto; "media" quando é provável mas algum detalhe (marca, medida, embalagem) não está explícito; "baixa" quando é um chute entre opções parecidas. Coloque as outras opções em alternativas.
6. quantidade: na unidade de venda do produto escolhido. Se o cliente pediu em outra unidade (ex.: "2 caixas" e o produto é vendido por unidade com 12 por caixa), converta e diga isso no motivo. Se não der para converter com segurança, mantenha o número pedido e marque confianca "media".
7. Se o pedido traz nome ou CPF/CNPJ do cliente, preencha cliente. Pedidos que não são itens (prazo, entrega, pagamento) vão em observacoes.
8. Escreva motivo em português, curto.`

function linhaCatalogo(p: Registro): string {
  const campos = [
    `id=${p.id}`,
    `sku=${p.sku ?? ''}`,
    `nome=${p.nomeVenda ?? p.nomeCompra ?? ''}`,
    p.marca ? `marca=${p.marca}` : '',
    `unidade=${p.unidade ?? 'UN'}`,
    p.multiploVenda && Number(p.multiploVenda) > 1 ? `multiplo=${p.multiploVenda}` : '',
    p.codigoBarras ? `ean=${p.codigoBarras}` : '',
    p.caracteristicas ? `detalhes=${String(p.caracteristicas).replace(/\s+/g, ' ').slice(0, 200)}` : '',
  ]
  return campos.filter(Boolean).join(' | ')
}

function produtosVendaveis(produtos: Registro[]) {
  return produtos.filter((p) => p.ativo !== false && p.bloqueadoVenda !== true)
}

function blocoAnexo(a: AnexoPedido): Anthropic.Beta.BetaContentBlockParam {
  const base64 = a.base64.replace(/^data:[^,]+,/, '').replace(/\s/g, '')
  if ((TIPOS_IMAGEM as readonly string[]).includes(a.tipo)) {
    return { type: 'image', source: { type: 'base64', media_type: a.tipo as TipoImagem, data: base64 } }
  }
  if (a.tipo === 'application/pdf') {
    return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: base64 }, title: a.nome }
  }
  throw new ErroIa(`Arquivo ${a.nome}: tipo não suportado (${a.tipo || 'desconhecido'}). Use imagem, PDF ou texto.`)
}

/** `hoje` (AAAA-MM-DD) decide as promoções vigentes no preço mostrado na revisão. */
export async function interpretarPedido(texto: string, anexos: AnexoPedido[], hoje: string) {
  if (!texto.trim() && !anexos.length) throw new ErroIa('Cole o texto do pedido ou anexe um print/arquivo.')
  if (anexos.length > 10) throw new ErroIa('No máximo 10 arquivos por vez.')
  const bytesAnexos = anexos.reduce((s, a) => s + (String(a.base64 ?? '').length * 3) / 4, 0)
  if (bytesAnexos > 20 * 1024 * 1024) throw new ErroIa('Os anexos passam de 20 MB no total. Envie em partes.', 413)

  const banco = await lerBanco()
  const produtos = produtosVendaveis(colecao(banco, 'produtos'))
  if (!produtos.length) throw new ErroIa('Não há produtos ativos cadastrados para conciliar.')
  if (produtos.length > LIMITE_PRODUTOS) {
    throw new ErroIa(`O catálogo tem ${produtos.length} produtos; o limite desta função é ${LIMITE_PRODUTOS}.`)
  }

  // Catálogo ordenado e estável: o prefixo do prompt fica igual entre pedidos e entra no cache.
  const catalogo = [...produtos]
    .sort((a, b) => String(a.id).localeCompare(String(b.id)))
    .map(linhaCatalogo)
    .join('\n')

  const conteudo: Anthropic.Beta.BetaContentBlockParam[] = anexos.map(blocoAnexo)
  conteudo.push({
    type: 'text',
    text: texto.trim()
      ? `Pedido do cliente:\n"""\n${texto.trim()}\n"""`
      : 'O pedido do cliente está nos arquivos acima.',
  })

  const client = new Anthropic()
  let resposta
  try {
    resposta = await client.beta.messages.parse({
      model: MODELO,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: betaZodOutputFormat(EsquemaResposta) },
      system: [
        { type: 'text', text: INSTRUCOES },
        { type: 'text', text: `CATÁLOGO (${produtos.length} produtos):\n${catalogo}`, // Cache de 1 hora (renova a cada uso): pedidos espaçados ao longo do dia ainda leem o catálogo do cache.
        cache_control: { type: 'ephemeral', ttl: '1h' } },
      ],
      messages: [{ role: 'user', content: conteudo }],
    })
  } catch (erro) {
    if (erro instanceof Anthropic.AuthenticationError || erro instanceof Anthropic.PermissionDeniedError) {
      throw new ErroIa('A chave da IA não foi aceita. Confira ANTHROPIC_API_KEY em frontend/.env.local.', 503)
    }
    if (erro instanceof Anthropic.RateLimitError) throw new ErroIa('A IA está com muitas requisições agora. Tente de novo em instantes.', 429)
    if (erro instanceof Anthropic.BadRequestError) throw new ErroIa(`A IA recusou o pedido: ${erro.message}`, 400)
    if (erro instanceof Anthropic.APIConnectionError) throw new ErroIa('Sem conexão com o serviço de IA. Verifique a internet.', 502)
    if (erro instanceof Anthropic.APIError) throw new ErroIa(`Erro no serviço de IA (${erro.status}).`, 502)
    if (erro instanceof Error && /api key|apiKey|authentication/i.test(erro.message)) {
      throw new ErroIa('IA não configurada: crie frontend/.env.local com ANTHROPIC_API_KEY=... e reinicie o sistema.', 503)
    }
    throw erro
  }

  if (resposta.stop_reason === 'refusal') throw new ErroIa('A IA não conseguiu processar este pedido.', 422)
  if (resposta.stop_reason === 'max_tokens') throw new ErroIa('O pedido é grande demais para uma vez. Divida em partes.', 422)
  const lido = resposta.parsed_output
  if (!lido) throw new ErroIa('A IA respondeu num formato inesperado. Tente de novo.', 502)

  // Só aceita ids que existem; descreve os produtos para a tela de revisão.
  const porId = new Map(produtos.map((p) => [String(p.id), p]))
  // Mesmo preço da busca do orçamento: o de venda, ou o promocional quando há promoção vigente.
  const promocoes = colecao(banco, 'promocoes') as unknown as Promocao[]
  const resumo = (id: string) => {
    const p = porId.get(id)!
    const precoVenda = Number(p.precoVenda ?? 0) || 0
    const promocao = precoVenda > 0 ? melhorPromocao(promocoes, id, precoVenda, hoje) : null
    return {
      id,
      sku: String(p.sku ?? ''),
      nome: String(p.nomeVenda ?? p.nomeCompra ?? ''),
      marca: String(p.marca ?? ''),
      unidade: String(p.unidade ?? 'UN'),
      precoVenda: promocao ? promocao.preco : precoVenda,
    }
  }
  const itens = lido.itens.map((item) => {
    const valido = item.produtoId && porId.has(item.produtoId) ? item.produtoId : null
    const alternativas = [...new Set(item.alternativas)].filter((id) => porId.has(id) && id !== valido).slice(0, 3)
    return {
      ...item,
      quantidade: Number.isFinite(item.quantidade) && item.quantidade > 0 ? item.quantidade : 1,
      produtoId: valido,
      confianca: valido ? item.confianca : ('baixa' as const),
      produto: valido ? resumo(valido) : null,
      alternativas: alternativas.map(resumo),
    }
  })
  return { itens, cliente: lido.cliente, observacoes: lido.observacoes }
}
