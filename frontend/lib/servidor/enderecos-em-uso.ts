/**
 * Quem usa o código de um endereço fora do cadastro dele: picking de produto, saldo por endereço, requisições
 * e diferenças de inventário. Excluir é recusado enquanto houver uso; renomear (ou mover na
 * árvore) leva todos para o código novo.
 */
import { arredQtd } from '@/lib/missoes-separacao'
import { normalizarCodigo } from '@/lib/logistica'
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'

const ENCERRADAS = ['concluida', 'cancelada']

/** Por que o endereço não pode ser excluído (texto para a tela), ou ''. */
export function usoDoEndereco(banco: Banco, ap: Registro): string {
  const codigo = normalizarCodigo(ap.codigoCompleto)
  const mesmo = (outro: unknown) => !!outro && normalizarCodigo(outro) === codigo
  const produtos = colecao(banco, 'produtos')
  const nomeDo = (id: unknown) => String(produtos.find((p) => p.id === id)?.nomeVenda ?? 'produto')

  const noCadastro = produtos.find((p) =>
    ((p.enderecosEstoque as Record<string, unknown>[] | undefined) ?? []).some((e) => mesmo(e.endereco))
  )
  if (noCadastro) return `${ap.codigoCompleto} é o picking de ${nomeDo(noCadastro.id)}`
  const saldo = colecao(banco, 'saldosEndereco').find((s) => (Number(s.quantidade) || 0) > 0 && mesmo(s.endereco))
  if (saldo) return `${ap.codigoCompleto} tem ${(Number(saldo.quantidade) || 0).toLocaleString('pt-BR')} de ${nomeDo(saldo.produtoId)}`
  const ordem = colecao(banco, 'requisicoes').find(
    (r) =>
      !ENCERRADAS.includes(String(r.status)) &&
      (mesmo(r.origemCodigo) || mesmo(r.destinoCodigo) || r.origemEnderecoId === ap.id || r.destinoEnderecoId === ap.id)
  )
  if (ordem) return `${ap.codigoCompleto} está na requisição nº ${ordem.numero}, ainda aberta`
  return ''
}

/** Endereços excluídos (sem uso): o saldo zerado que sobrou deles sai junto. */
export function limparSaldosZerados(banco: Banco, excluidos: Registro[]) {
  const codigos = new Set(excluidos.map((a) => normalizarCodigo(a.codigoCompleto)))
  banco.saldosEndereco = colecao(banco, 'saldosEndereco').filter((s) => (Number(s.quantidade) || 0) > 0 || !codigos.has(normalizarCodigo(s.endereco)))
}

/** Endereços renomeados (código antigo → novo): picking dos produtos, saldos, requisições, diferenças e saídas da avaria acompanham. */
export function acompanharEnderecosRenomeados(banco: Banco, renomeados: Map<string, string>) {
  if (!renomeados.size) return
  // Cada registro passa pelo mapa uma vez só: numa troca (A vira B e B vira A) nada é renomeado duas vezes.
  const mapa = new Map([...renomeados].map(([de, para]) => [normalizarCodigo(de), para]))
  const trocar = (registro: Registro, campo: string): boolean => {
    const novo = registro[campo] ? mapa.get(normalizarCodigo(registro[campo])) : undefined
    if (novo) registro[campo] = novo
    return !!novo
  }

  for (const p of colecao(banco, 'produtos')) {
    if (Array.isArray(p.enderecosEstoque)) for (const e of p.enderecosEstoque as Registro[]) if (e) trocar(e, 'endereco')
  }

  const saldos = colecao(banco, 'saldosEndereco')
  const mudaram = saldos.filter((s) => trocar(s, 'endereco'))
  // Já havia saldo do mesmo produto no código novo: vira um registro só.
  const sobrando = new Set<Registro>()
  for (const s of mudaram) {
    if (sobrando.has(s)) continue
    const outro = saldos.find(
      (x) => x !== s && !sobrando.has(x) && x.produtoId === s.produtoId && normalizarCodigo(x.endereco) === normalizarCodigo(s.endereco)
    )
    if (!outro) continue
    s.quantidade = arredQtd((Number(s.quantidade) || 0) + (Number(outro.quantidade) || 0))
    s.bloqueadoAteContagem = !!s.bloqueadoAteContagem || !!outro.bloqueadoAteContagem
    sobrando.add(outro)
  }
  if (sobrando.size) banco.saldosEndereco = saldos.filter((s) => !sobrando.has(s))

  for (const r of colecao(banco, 'requisicoes')) {
    // Separação concluída também acompanha: se a venda for devolvida antes de sair, a mercadoria volta para lá.
    if (r.status === 'cancelada' || (r.status === 'concluida' && r.tipoOperacao !== 'separacao')) continue
    trocar(r, 'origemCodigo')
    trocar(r, 'destinoCodigo')
    // Onde o separado espera a saída: sem isso, a baixa procuraria a mercadoria no código antigo.
    trocar(r, 'expedicaoCodigo')
  }
  for (const a of colecao(banco, 'ajustesInventario')) if (a.status === 'pendente') trocar(a, 'endereco')
  for (const s of colecao(banco, 'saidasAvaria')) if (s.status === 'pendente') trocar(s, 'endereco')
}
