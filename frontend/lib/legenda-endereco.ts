/**
 * Legenda do endereço do depósito enquanto a pessoa digita: "G1-01-" vira "Local G1 · Rua 01".
 * Funções puras; a tela usa por components/compartilhado/legenda-endereco.tsx.
 */
import { AREAS_DO_LOCAL, PARTES_ENDERECO_WMS, REGRAS_ENDERECO_WMS, ROTULO_AREA, SIGLA_AREA } from './endereco-wms'

export type ParteDaLegenda = { rotulo: string; valor: string }
export type LegendaDoEndereco = {
  partes: ParteDaLegenda[]
  /** O local digitado não existe no cadastro. */
  problema: string
  /** O mesmo texto com o local que existe (G01-01- vira G1-01-), quando dá para saber qual é. */
  troca: string
}

type Opcoes = {
  /** Locais cadastrados; null = ainda não se sabe (nada é dado como errado). */
  locais: readonly string[] | null
  /** O campo também busca produto: só vale com hífen e com um local que existe (ou quase). */
  misto?: boolean
}

/** G01 e G1 são o mesmo local para quem digita: compara sem os zeros à esquerda do número. */
const chaveDoLocal = (local: string) => local.replace(/(^|[A-Z])0+(?=\d)/g, '$1')

/** Lê o que já foi digitado. null = não parece endereço do depósito. */
export function lerEnderecoDigitado(texto: string, { locais, misto = false }: Opcoes): LegendaDoEndereco | null {
  const limpo = texto.trim().toUpperCase()
  // Um caractere a mais que o permitido, para reconhecer G01 e avisar.
  if (!/^[A-Z0-9]{1,3}(-|$)/.test(limpo)) return null
  const [local, ...resto] = limpo.split('-')
  const temHifen = resto.length > 0

  const partes: ParteDaLegenda[] = [{ rotulo: REGRAS_ENDERECO_WMS.departamento.rotulo, valor: local }]
  const area = AREAS_DO_LOCAL.find((a) => SIGLA_AREA[a] === resto[0])
  if (area) {
    const [, vaga = '', ...sobra] = resto
    if (sobra.length || !/^\d{0,2}$/.test(vaga) || (area !== 'expedicao' && resto.length > 1)) return null
    partes.push({ rotulo: ROTULO_AREA[area], valor: '' })
    if (vaga) partes.push({ rotulo: 'Vaga', valor: vaga })
  } else if (resto.length === 1 && resto[0] && AREAS_DO_LOCAL.some((a) => SIGLA_AREA[a].startsWith(resto[0]))) {
    // Sigla da área pela metade (G1-RE): por enquanto só o local.
  } else {
    if (resto.length >= PARTES_ENDERECO_WMS.length) return null
    for (const [i, valor] of resto.entries()) {
      const regra = REGRAS_ENDERECO_WMS[PARTES_ENDERECO_WMS[i + 1]]
      // Parte vazia só no fim: é a que ainda vai ser digitada.
      if (!valor && i === resto.length - 1) break
      if (!/^\d+$/.test(valor) || valor.length > regra.max) return null
      partes.push({ rotulo: regra.rotulo, valor })
    }
  }

  if (!locais) return misto ? null : { partes, problema: '', troca: '' }
  const existe = locais.includes(local)
  if (existe) return misto && !temHifen ? null : { partes, problema: '', troca: '' }

  const parecidos = locais.filter((l) => chaveDoLocal(l) === chaveDoLocal(local))
  const certo = parecidos.length === 1 ? parecidos[0] : ''
  if (misto && (!temHifen || !certo)) return null
  if (certo) return { partes, problema: `O local ${local} não existe. O local cadastrado é ${certo}.`, troca: [certo, ...resto].join('-') }
  // Sem hífen a pessoa ainda pode estar no meio do código do local (ou escrevendo outra coisa).
  if (!temHifen) return locais.some((l) => l.startsWith(local)) ? { partes, problema: '', troca: '' } : null
  const lista = locais.length > 6 ? `${locais.slice(0, 6).join(', ')}…` : locais.join(', ')
  return { partes, problema: `O local ${local} não existe. ${locais.length ? `Locais cadastrados: ${lista}.` : 'Nenhum local cadastrado ainda.'}`, troca: '' }
}
