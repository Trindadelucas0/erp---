/**
 * Servidor: exceções de acesso por pessoa e histórico das mudanças de acesso.
 *
 *   POST   /funcionarios/:id/excecoes         → cria uma exceção (só o Administrador)
 *   DELETE /funcionarios/:id/excecoes/:excId  → encerra (continua registrada)
 *   GET    /historico-acessos?cargoId=&pessoaId=  → { historico }
 *
 * O histórico fica no banco (coleção historicoAcessos), escrito em português, uma linha por
 * mudança: o que o cargo ou a pessoa passou a poder e deixou de poder, quem mudou e quando.
 */
import { acessoComExtras, type ExtrasPessoa } from '@/lib/liberacoes'
import { acessoDetalhadoDoCargo, diferencaPermitidas, permitidasDoCargo, permitidasDoDetalhado, type AcessoGravado } from '@/lib/permissoes'
import {
  ROTULO_TIPO_EXCECAO,
  descreverExcecao,
  hojeIso,
  validarExcecaoNova,
  type ExcecaoAcesso,
} from '@/lib/excecoes-acesso'
import { textoDoLimite, limiteDoCargo } from '@/lib/descontos'
import { LIMITES_VALOR, ROTULO_ESCOPO, TELAS_COM_ESCOPO, escopoCompletoDoCargo, normalizarEscopo, normalizarLimites, textoLimiteValor } from '@/lib/regras-cargo'
import { colecao, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { normalizarTelaInicial, rotuloTelaInicial } from '@/lib/tela-inicial'

export type EntradaHistorico = {
  id: string
  quando: string
  quemId: string
  quemNome: string
  alvo: 'cargo' | 'pessoa'
  cargoId: string | null
  pessoaId: string | null
  alvoNome: string
  linhas: string[]
}

const LIMITE_HISTORICO = 5000

export function registrarHistorico(banco: Banco, entrada: Omit<EntradaHistorico, 'id' | 'quando'>) {
  if (!entrada.linhas.length) return
  const lista = colecao(banco, 'historicoAcessos')
  lista.push({ id: novoId(), quando: new Date().toISOString(), ...entrada })
  // O histórico de acessos é pequeno; acima do limite, saem os mais antigos.
  if (lista.length > LIMITE_HISTORICO) lista.splice(0, lista.length - LIMITE_HISTORICO)
}

/** Linhas do histórico para uma mudança no cargo (acesso, limites, escopo e primeira tela). */
export function linhasDaMudancaDoCargo(antes: Registro | undefined, depois: Record<string, unknown>): string[] {
  const linhas: string[] = []
  if (!antes) linhas.push('Cargo criado.')
  const acessoAntes = (antes?.acesso as AcessoGravado | undefined) ?? undefined
  const acessoDepois = (depois.acesso as AcessoGravado | undefined) ?? (antes ? acessoAntes : undefined)
  const adminAntes = !!acessoAntes?.administrador
  const adminDepois = !!acessoDepois?.administrador
  if (adminAntes !== adminDepois) linhas.push(adminDepois ? 'Passou a ser Administrador (acesso total).' : 'Deixou de ser Administrador.')
  if (!adminDepois && acessoDepois) {
    const d = diferencaPermitidas(adminAntes ? [] : permitidasDoCargo(acessoAntes), permitidasDoCargo(acessoDepois))
    if (d.ganha.length) linhas.push(`Passou a poder: ${d.ganha.join('; ')}.`)
    if (d.perde.length && !adminAntes) linhas.push(`Deixou de poder: ${d.perde.join('; ')}.`)
  }
  if ('descontoMaximo' in depois && (antes?.descontoMaximo ?? null) !== (depois.descontoMaximo ?? null) && !adminDepois) {
    const texto = (v: unknown) => textoDoLimite(limiteDoCargo(v as number | null | undefined))
    linhas.push(`Desconto máximo: de ${texto(antes?.descontoMaximo)} para ${texto(depois.descontoMaximo)}.`)
  }
  if ('limites' in depois && !adminDepois) {
    const a = normalizarLimites(antes?.limites)
    const d = normalizarLimites(depois.limites)
    for (const { campo, rotulo } of LIMITES_VALOR) {
      if ((a[campo] ?? null) !== (d[campo] ?? null)) {
        linhas.push(`${rotulo.replace(' (R$)', '')}: de ${textoLimiteValor(a[campo])} para ${textoLimiteValor(d[campo])}.`)
      }
    }
  }
  if ('escopo' in depois && !adminDepois) {
    const a = escopoCompletoDoCargo(antes as Parameters<typeof escopoCompletoDoCargo>[0])
    const d = normalizarEscopo(depois.escopo)
    for (const { chave, rotulo } of TELAS_COM_ESCOPO) {
      const de = a[chave] ?? 'todos'
      const para = d[chave] ?? 'todos'
      if (de !== para) linhas.push(`Escopo em ${rotulo}: de "${ROTULO_ESCOPO[de]}" para "${ROTULO_ESCOPO[para]}".`)
    }
  }
  if ('telaInicial' in depois) {
    const de = normalizarTelaInicial(antes?.telaInicial)
    const para = normalizarTelaInicial(depois.telaInicial)
    if (de !== para) linhas.push(`Primeira tela ao entrar: de "${rotuloTelaInicial(de)}" para "${rotuloTelaInicial(para)}".`)
  }
  return linhas
}

type Resposta = { corpo: unknown; status: number }

function excecoesDe(pessoa: Registro): ExcecaoAcesso[] {
  const acesso = (pessoa.acesso as { excecoes?: ExcecaoAcesso[] } | undefined) ?? {}
  return Array.isArray(acesso.excecoes) ? acesso.excecoes : []
}

/** Cria ou encerra uma exceção. Quem chama já conferiu que é o Administrador. */
export function tratarExcecoes(banco: Banco, metodo: string, segmentos: string[], corpo: Record<string, unknown>, autor: Registro): Resposta {
  const pessoa = colecao(banco, 'funcionarios').find((f) => f.id === segmentos[1])
  if (!pessoa) return { corpo: { mensagem: 'Pessoa não encontrada.' }, status: 404 }
  const hoje = hojeIso()
  const quem = { quemId: String(autor.id), quemNome: String(autor.nome ?? '') }
  const alvo = { alvo: 'pessoa' as const, cargoId: (pessoa.cargoId as string | null) ?? null, pessoaId: String(pessoa.id), alvoNome: String(pessoa.nome ?? '') }

  if (metodo === 'POST' && segmentos.length === 3) {
    const r = validarExcecaoNova(corpo, hoje)
    if ('erro' in r) return { corpo: { mensagem: r.erro }, status: 400 }
    const nova: ExcecaoAcesso = { id: novoId(), ...r.excecao, criadaEm: new Date().toISOString(), criadaPor: quem.quemNome, encerradaEm: null, encerradaPor: null }
    pessoa.acesso = { ...((pessoa.acesso as Record<string, unknown> | undefined) ?? {}), excecoes: [...excecoesDe(pessoa), nova] }
    pessoa.updatedAt = nova.criadaEm
    const fim = nova.validaAte ? ` até ${nova.validaAte.split('-').reverse().join('/')}` : ' sem data de fim'
    registrarHistorico(banco, {
      ...quem,
      ...alvo,
      linhas: [`Exceção (${ROTULO_TIPO_EXCECAO[nova.tipo].toLowerCase()})${fim}: ${descreverExcecao(nova)}. Motivo: ${nova.motivo}`],
    })
    return { corpo: { excecao: nova, excecoes: excecoesDe(pessoa) }, status: 201 }
  }

  if (metodo === 'DELETE' && segmentos.length === 4) {
    const lista = excecoesDe(pessoa)
    const excecao = lista.find((e) => e.id === segmentos[3])
    if (!excecao) return { corpo: { mensagem: 'Exceção não encontrada.' }, status: 404 }
    if (excecao.encerradaEm) return { corpo: { mensagem: 'Esta exceção já foi encerrada.' }, status: 400 }
    excecao.encerradaEm = new Date().toISOString()
    excecao.encerradaPor = quem.quemNome
    pessoa.acesso = { ...((pessoa.acesso as Record<string, unknown> | undefined) ?? {}), excecoes: lista }
    pessoa.updatedAt = excecao.encerradaEm
    registrarHistorico(banco, { ...quem, ...alvo, linhas: [`Exceção encerrada (${ROTULO_TIPO_EXCECAO[excecao.tipo].toLowerCase()}): ${descreverExcecao(excecao)}.`] })
    return { corpo: { excecao, excecoes: lista }, status: 200 }
  }

  return { corpo: { mensagem: 'Rota de exceções não encontrada.' }, status: 404 }
}

/** Histórico filtrado por cargo ou pessoa, do mais novo para o mais antigo. */
export function consultarHistoricoAcessos(banco: Banco, params: URLSearchParams) {
  const cargoId = params.get('cargoId') ?? ''
  const pessoaId = params.get('pessoaId') ?? ''
  const lista = (colecao(banco, 'historicoAcessos') as unknown as EntradaHistorico[])
    .filter((h) => (!cargoId || h.cargoId === cargoId) && (!pessoaId || h.pessoaId === pessoaId))
    .slice(-200)
    .reverse()
  return { historico: lista }
}

// ─── Conversão única: "acessos extras" antigos viram exceções ────────────────

export const VERSAO_EXCECOES = 1

/**
 * Uma vez: os acessos extras de cada pessoa (telas e liberações a mais que o cargo) viram uma
 * exceção "dar a mais" por tela, sem data de fim, sem ganhar nem perder acesso. O que havia
 * fica guardado em `acesso.extrasAntesDaConversao`.
 */
export function converterExtrasEmExcecoes(banco: Banco): boolean {
  if (Number(banco.versaoExcecoes) >= VERSAO_EXCECOES) return false
  const cargos = colecao(banco, 'cargos')
  const agora = new Date().toISOString()
  for (const pessoa of colecao(banco, 'funcionarios')) {
    const acesso = pessoa.acesso as (ExtrasPessoa & { detalhado?: boolean; excecoes?: ExcecaoAcesso[] }) | undefined
    if (!acesso || (!acesso.paginasExtras?.length && !acesso.permissoesExtras?.length)) continue
    const cargo = cargos.find((c) => c.id === pessoa.cargoId)
    const cargoAcesso = cargo?.acesso as AcessoGravado | undefined
    if (cargoAcesso?.administrador) continue
    const base = new Set(cargo ? permitidasDoCargo(cargoAcesso) : [])
    const extras = { paginasExtras: acesso.paginasExtras ?? [], permissoesExtras: acesso.permissoesExtras ?? [] }
    const comExtras = permitidasDoDetalhado(acessoComExtras(acessoDetalhadoDoCargo(cargoAcesso), extras, !!acesso.detalhado))
    const porTela = new Map<string, string[]>()
    for (const chave of comExtras) {
      if (base.has(chave)) continue
      const [tela, item] = chave.split('/')
      porTela.set(tela, [...(porTela.get(tela) ?? []), item])
    }
    const novas: ExcecaoAcesso[] = [...porTela].map(([tela, itens]) => ({
      id: novoId(),
      tipo: 'conceder',
      tela,
      itens,
      motivo: 'Acesso extra dado antes das exceções (convertido automaticamente).',
      validaAte: null,
      criadaEm: agora,
      criadaPor: 'Sistema',
      encerradaEm: null,
      encerradaPor: null,
    }))
    pessoa.acesso = {
      ...acesso,
      extrasAntesDaConversao: { ...extras, detalhado: !!acesso.detalhado },
      paginasExtras: [],
      permissoesExtras: [],
      excecoes: [...(acesso.excecoes ?? []), ...novas],
    }
  }
  banco.versaoExcecoes = VERSAO_EXCECOES
  return true
}
