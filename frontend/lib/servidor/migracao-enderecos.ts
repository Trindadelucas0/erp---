/**
 * Conversão dos endereços do estoque para o modelo atual (feita uma vez, na subida do servidor).
 *
 * Versão 1, o modelo de locais, áreas e picking único:
 *  - código LOCAL-RUA-PRÉDIO-NÍVEL-POSIÇÃO com rua e prédio em 2 dígitos e posição em 2 (ou 3,
 *    quando o número passa de 99). Quem guardava o código antigo acompanha;
 *  - situação só "em uso" ou "bloqueado" (o antigo "inativo" vira bloqueado);
 *  - tipo e zona do endereço deixam de existir. O que era endereço de recebimento, expedição,
 *    avaria ou quarentena passa para a área pronta do local (quarentena vai para a avaria), com
 *    o saldo junto. As áreas de expedição que eram texto nas metas da separação viram vagas;
 *  - o limite de peso sai da posição e vai para o nível (o menor limite das posições dele);
 *  - o que já estava separado e ainda não saiu passa a constar na expedição;
 *  - no produto fica só o picking, com mínimo e máximo (a antiga capacidade). O pulmão não tem
 *    mais cadastro: é a posição onde o produto está guardado.
 *
 * Versão 2: o nível passa a ter 2 dígitos (A-07-12-2-03 vira A-07-12-02-03).
 */
import { codigoDaArea, completarCodigoEnderecoWms, normalizarParteEnderecoWms, SIGLA_AREA, type AreaDoLocal, type ParteEnderecoWms } from '@/lib/endereco-wms'
import { normalizarCodigo } from '@/lib/logistica'
import { alterarBanco, colecao, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { areaDoRegistro, locaisWms } from '@/lib/servidor/caminho-wms'
import { acompanharEnderecosRenomeados } from '@/lib/servidor/enderecos-em-uso'
import { moverSaldo } from '@/lib/servidor/estoque-enderecos'
import { acharPedidoDaLogistica } from '@/lib/servidor/partes-pedido'
import { garantirAreasDoLocal, recalcularApartamentos } from '@/lib/servidor/wms'

export const VERSAO_ENDERECOS = 2

/** Para onde vai cada tipo de endereço do modelo antigo. */
const AREA_DO_TIPO_ANTIGO: Record<string, AreaDoLocal> = { recebimento: 'recebimento', expedicao: 'expedicao', avaria: 'avaria', quarentena: 'avaria' }

const situacao = (r: Registro) => (r.status === 'bloqueado' || r.status === 'inativo' || r.ativo === false ? 'bloqueado' : 'ativo')

function arrumarArvore(banco: Banco) {
  for (const no of colecao(banco, 'estruturaWms')) {
    no.status = situacao(no)
    delete no.ativo
    // O local fica como está (já pode ter letra); rua, prédio e nível ganham os zeros do formato novo.
    if (no.nivel !== 'departamento') no.codigo = normalizarParteEnderecoWms(no.nivel as ParteEnderecoWms, String(no.codigo ?? '')) || no.codigo
  }
  const menorLimite = new Map<string, number>()
  for (const ap of colecao(banco, 'enderecosWms')) {
    ap.status = situacao(ap)
    delete ap.ativo
    delete ap.zona
    if (areaDoRegistro(ap)) continue
    ap.codigo = normalizarParteEnderecoWms('apartamento', String(ap.codigo ?? '')) || ap.codigo
    const limite = Number(ap.capacidadePesoKg) || 0
    if (limite > 0 && ap.nivelId) menorLimite.set(String(ap.nivelId), Math.min(limite, menorLimite.get(String(ap.nivelId)) ?? Infinity))
    delete ap.capacidadePesoKg
  }
  for (const no of colecao(banco, 'estruturaWms')) {
    const limite = menorLimite.get(String(no.id))
    if (no.nivel === 'nivel' && limite && !no.capacidadePesoKg) no.capacidadePesoKg = limite
  }
}

/** O primeiro local fica com as áreas; os demais passam a usar as dele (a empresa operava como um galpão só). */
function criarAreas(banco: Banco): Registro | undefined {
  const [principal, ...outros] = locaisWms(banco)
  if (!principal) return undefined
  principal.usaAreasDe = null
  garantirAreasDoLocal(banco, principal)
  for (const local of outros) if (local.usaAreasDe === undefined) local.usaAreasDe = principal.id
  return principal
}

function novaVaga(banco: Banco, local: Registro, nome: string | null): Registro | null {
  const usadas = colecao(banco, 'enderecosWms').filter((a) => a.localId === local.id && a.area === 'expedicao' && a.vaga).map((a) => Number(a.vaga))
  const numero = Math.max(0, ...usadas) + 1
  if (numero > 99) return null
  const vaga = String(numero).padStart(2, '0')
  const registro: Registro = {
    id: novoId(),
    localId: local.id,
    area: 'expedicao',
    vaga,
    nome,
    codigo: `${SIGLA_AREA.expedicao}-${vaga}`,
    status: 'ativo',
    codigoCompleto: codigoDaArea(String(local.codigo), 'expedicao', vaga),
  }
  colecao(banco, 'enderecosWms').push(registro)
  return registro
}

/** Endereços que tinham tipo especial saem da prateleira e viram a área do local; o saldo vai junto. */
function levarEspeciaisParaAreas(banco: Banco, principal: Registro | undefined) {
  const renomeados = new Map<string, string>()
  const saem = new Set<Registro>()
  const especiais = colecao(banco, 'enderecosWms').filter((a) => !areaDoRegistro(a) && AREA_DO_TIPO_ANTIGO[String(a.tipoEndereco)])
  const variasExpedicoes = especiais.filter((a) => a.tipoEndereco === 'expedicao').length > 1
  for (const ap of especiais) {
    if (!principal) break
    const area = AREA_DO_TIPO_ANTIGO[String(ap.tipoEndereco)]
    const antigo = String(ap.codigoCompleto ?? '')
    // Mais de um endereço de expedição: cada um vira uma vaga, com o código antigo no nome.
    const vaga = area === 'expedicao' && variasExpedicoes ? novaVaga(banco, principal, antigo || null) : null
    const destino = vaga ? String(vaga.codigoCompleto) : codigoDaArea(String(principal.codigo), area)
    if (antigo) renomeados.set(antigo, destino)
    if (situacao(ap) === 'bloqueado') {
      const registro = vaga ?? colecao(banco, 'enderecosWms').find((a) => a.localId === principal.id && a.area === area && !a.vaga)
      if (registro) registro.status = 'bloqueado'
    }
    saem.add(ap)
  }
  if (saem.size) banco.enderecosWms = colecao(banco, 'enderecosWms').filter((a) => !saem.has(a))
  for (const ap of colecao(banco, 'enderecosWms')) delete ap.tipoEndereco
  // Área não é picking: o produto que apontava para um desses endereços fica sem ele.
  const viraramArea = new Set([...renomeados.keys()].map((c) => normalizarCodigo(c)))
  for (const produto of colecao(banco, 'produtos')) {
    if (!Array.isArray(produto.enderecosEstoque)) continue
    produto.enderecosEstoque = (produto.enderecosEstoque as Record<string, unknown>[]).filter((e) => !viraramArea.has(normalizarCodigo(e?.endereco)))
  }
  acompanharEnderecosRenomeados(banco, renomeados)
}

/** As áreas de expedição que eram texto nas metas da separação viram vagas da expedição. */
function levarAreasDasMetasParaVagas(banco: Banco, principal: Registro | undefined) {
  const metas = banco.metasSeparacao as Record<string, unknown> | undefined
  if (!metas || !('areasExpedicao' in metas)) return
  const nomes = Array.isArray(metas.areasExpedicao) ? metas.areasExpedicao.map((n) => String(n).trim()).filter(Boolean) : []
  if (principal) for (const nome of nomes) novaVaga(banco, principal, nome.slice(0, 40))
  delete metas.areasExpedicao
}

/** No produto fica só o picking (o primeiro endereço, ou os marcados como picking), com mínimo e máximo. */
function deixarSoOPickingNosProdutos(banco: Banco) {
  for (const produto of colecao(banco, 'produtos')) {
    if (!Array.isArray(produto.enderecosEstoque)) continue
    produto.enderecosEstoque = (produto.enderecosEstoque as Record<string, unknown>[])
      .filter((e, i) => String(e?.endereco ?? '').trim() && (e.tipo === 'picking' || (e.tipo !== 'pulmao' && i === 0)))
      .map((e, i) => ({
        endereco: String(e.endereco).trim(),
        ordem: i + 1,
        minimo: Number(e.minimo) > 0 ? Number(e.minimo) : null,
        maximo: Number(e.maximo ?? e.capacidade) > 0 ? Number(e.maximo ?? e.capacidade) : null,
      }))
  }
}

/**
 * O que já tinha sido separado e ainda não saiu passa a constar na expedição (antes era só uma
 * conta à parte). Pedido que já saiu, foi cancelado ou não existe mais fica de fora.
 */
function levarSeparadoParaExpedicao(banco: Banco, principal: Registro | undefined) {
  if (!principal) return
  const expedicao = codigoDaArea(String(principal.codigo), 'expedicao')
  for (const r of colecao(banco, 'requisicoes')) {
    const quantidade = Number(r.baixaEndereco) || 0
    if (r.tipoOperacao !== 'separacao' || r.status === 'cancelada' || quantidade <= 0 || r.expedicaoCodigo || !r.produtoId) continue
    const pedido = acharPedidoDaLogistica(banco, r.pedidoVendaId)
    if (!pedido || pedido.saidaEstoque || pedido.estoqueBaixado || ['cancelado', 'devolvido'].includes(String(pedido.status))) continue
    moverSaldo(banco, String(r.produtoId), expedicao, quantidade, `Já estava separado para o pedido nº ${r.pedidoVendaNumero ?? '—'} (conversão dos endereços)`, null, String(r.id))
    r.expedicaoCodigo = expedicao
  }
}

/** Nível com 2 dígitos. Vale para qualquer código de local, e todos que guardam o código acompanham. */
function levarNivelParaDoisDigitos(banco: Banco) {
  for (const no of colecao(banco, 'estruturaWms')) {
    if (no.nivel === 'departamento') continue
    no.codigo = normalizarParteEnderecoWms(no.nivel as ParteEnderecoWms, String(no.codigo ?? '')) || no.codigo
    // Sem nome próprio, o nome é o código: "1" e "01" lado a lado pareceriam duas coisas.
    if (/^\d+$/.test(String(no.nome ?? '')) && Number(no.nome) === Number(no.codigo)) no.nome = no.codigo
  }
  recalcularApartamentos(banco)
  // Código guardado que não está mais no cadastro também muda, para não sobrar o formato antigo.
  const soltos = new Map<string, string>()
  const conferir = (codigo: unknown) => {
    const antigo = normalizarCodigo(codigo)
    const novo = completarCodigoEnderecoWms(antigo)
    if (novo !== antigo) soltos.set(antigo, novo)
  }
  for (const p of colecao(banco, 'produtos')) if (Array.isArray(p.enderecosEstoque)) for (const e of p.enderecosEstoque as Registro[]) conferir(e?.endereco)
  for (const s of colecao(banco, 'saldosEndereco')) conferir(s.endereco)
  for (const r of colecao(banco, 'requisicoes')) {
    conferir(r.origemCodigo)
    conferir(r.destinoCodigo)
  }
  for (const a of colecao(banco, 'ajustesInventario')) conferir(a.endereco)
  acompanharEnderecosRenomeados(banco, soltos)
}

/** Converte os endereços para o modelo atual. Idempotente. */
export function migrarEnderecos(banco: Banco): boolean {
  if (Number(banco.versaoEnderecos) >= VERSAO_ENDERECOS) return false
  if (!(Number(banco.versaoEnderecos) >= 1)) {
    arrumarArvore(banco)
    const principal = criarAreas(banco)
    deixarSoOPickingNosProdutos(banco)
    levarEspeciaisParaAreas(banco, principal)
    levarAreasDasMetasParaVagas(banco, principal)
    // Códigos no formato novo: produtos, saldos e requisições acompanham a troca.
    recalcularApartamentos(banco)
    levarSeparadoParaExpedicao(banco, principal)
  }
  levarNivelParaDoisDigitos(banco)
  banco.versaoEnderecos = VERSAO_ENDERECOS
  return true
}

/**
 * Cópia antiga do banco (a do início da homologação) que vai devolver saldos e requisições ao banco
 * atual: converte a cópia e troca os códigos dela pelos que cada endereço tem hoje.
 */
export function alinharEnderecosDaCopia(copia: Banco, atual: Banco) {
  migrarEnderecos(copia)
  // As áreas nascem na conversão, com id próprio em cada banco: o que as identifica é o local e a vaga.
  const chave = (a: Registro) => (areaDoRegistro(a) ? `${a.localId}|${a.area}|${a.vaga ?? ''}` : String(a.id))
  const hoje = new Map(colecao(atual, 'enderecosWms').map((a) => [chave(a), String(a.codigoCompleto ?? '')]))
  const renomeados = new Map<string, string>()
  for (const a of colecao(copia, 'enderecosWms')) {
    const antes = String(a.codigoCompleto ?? '')
    const agora = hoje.get(chave(a))
    if (antes && agora && agora !== antes) renomeados.set(antes, agora)
  }
  acompanharEnderecosRenomeados(copia, renomeados)
}

export async function garantirMigracaoEnderecos() {
  const banco = await lerBanco()
  if (Number(banco.versaoEnderecos) >= VERSAO_ENDERECOS) return
  await alterarBanco((b) => {
    migrarEnderecos(b)
  })
}
