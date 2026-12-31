/**
 * Impressão de etiquetas com código de barras (Code 128) numa janela do navegador.
 * Usado em Estoque e endereços (endereços e produtos) e na Entrada de Notas.
 */
import { barrasCode128, cabeNoCode128 } from '@/lib/codigo-barras'

export type Etiqueta = { codigo: string; titulo: string; detalhe: string }

const escapar = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)

/** Tamanho de uma etiqueta do rolo, em milímetros. */
export type MedidaEtiqueta = { largura: number; altura: number }
/** 'folha' = folha comum, com 2 colunas; medida = impressora de etiquetas, uma por página. */
export type TamanhoEtiqueta = 'folha' | MedidaEtiqueta

export const TAMANHO_PADRAO: MedidaEtiqueta = { largura: 100, altura: 50 }
/** A impressora de etiquetas (Zebra GC420t) imprime até 104 mm de largura. */
export const LIMITES_ETIQUETA = { largura: { min: 40, max: 104 }, altura: { min: 25, max: 200 } } as const

const CHAVE_TAMANHO = 'erp_tamanho_etiqueta'
/** Um ponto da impressora de 203 dpi, em mm (8 pontos por mm). */
const PONTO_MM = 0.125
/** Barra mais fina que 2 pontos sai falhada e o leitor não lê. */
const PONTOS_MINIMOS = 2
const PONTOS_MAXIMOS = 3
/** Borda da etiqueta sem impressão, em mm. */
const BORDA_MM = 2
/** Espaço branco de cada lado do código, em módulos (o leitor precisa dele). */
const MARGEM_MODULOS = 10

const dentro = (n: unknown, { min, max }: { min: number; max: number }) => typeof n === 'number' && n >= min && n <= max

export function medidaValida(m: { largura?: unknown; altura?: unknown } | null | undefined): m is MedidaEtiqueta {
  return m != null && dentro(m.largura, LIMITES_ETIQUETA.largura) && dentro(m.altura, LIMITES_ETIQUETA.altura)
}

/** Tamanho escolhido neste computador (cada um tem a sua impressora); sem escolha, o padrão. */
export function lerTamanhoEtiqueta(): TamanhoEtiqueta {
  try {
    const lido = JSON.parse(window.localStorage.getItem(CHAVE_TAMANHO) ?? 'null')
    if (lido === 'folha') return 'folha'
    if (medidaValida(lido)) return { largura: lido.largura, altura: lido.altura }
  } catch {
    // Navegador sem armazenamento ou valor estragado: vale o padrão.
  }
  return TAMANHO_PADRAO
}

export function guardarTamanhoEtiqueta(tamanho: TamanhoEtiqueta): void {
  try {
    window.localStorage.setItem(CHAVE_TAMANHO, JSON.stringify(tamanho))
  } catch {
    // Sem armazenamento, a escolha vale só para esta impressão.
  }
}

export const nomeDoTamanho = (t: TamanhoEtiqueta) =>
  t === 'folha' ? 'folha comum' : `etiqueta de ${String(t.largura).replace('.', ',')} x ${String(t.altura).replace('.', ',')} mm`

const modulosDoCodigo = (codigo: string) => barrasCode128(codigo).modulos + MARGEM_MODULOS * 2

/** Pontos da impressora por módulo do código: sempre inteiro, para todas as barras saírem na medida. */
const pontosPorModulo = (codigo: string, largura: number) =>
  Math.min(PONTOS_MAXIMOS, Math.floor((largura - BORDA_MM * 2) / (modulosDoCodigo(codigo) * PONTO_MM) + 1e-9))

/** O código sai legível neste tamanho? */
export function codigoCabe(codigo: string, tamanho: TamanhoEtiqueta): boolean {
  return cabeNoCode128(codigo) && (tamanho === 'folha' || pontosPorModulo(codigo, tamanho.largura) >= PONTOS_MINIMOS)
}

/** Menor largura de etiqueta (mm inteiros) em que o código sai legível. */
export const larguraMinima = (codigo: string) => Math.ceil(modulosDoCodigo(codigo) * PONTOS_MINIMOS * PONTO_MM + BORDA_MM * 2)

/** SVG do código de barras (texto), para a janela de impressão. */
function svgCodigo(codigo: string, larguraMm?: number): string {
  const { barras } = barrasCode128(codigo)
  const retangulos = barras.map((b) => `<rect x="${b.x + MARGEM_MODULOS}" y="0" width="${b.largura}" height="60"/>`).join('')
  const estilo = larguraMm ? ` style="width:${larguraMm}mm"` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${modulosDoCodigo(codigo)} 60" preserveAspectRatio="none" shape-rendering="crispEdges" class="barras"${estilo}>${retangulos}</svg>`
}

const ESTILO_FOLHA = `
    body{font-family:Arial,sans-serif;margin:8mm}
    .folha{display:grid;grid-template-columns:repeat(2,1fr);gap:4mm}
    .etiqueta{border:1px solid #000;padding:3mm;break-inside:avoid;text-align:center}
    .titulo{font-size:11pt;font-weight:bold;margin:0 0 2mm;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
    .barras{width:100%;height:18mm}
    .codigo{font-family:monospace;font-size:13pt;font-weight:bold;margin:1mm 0 0;letter-spacing:1px}
    .detalhe{font-size:9pt;margin:1mm 0 0}
    @media print{body{margin:5mm}}`

/** Uma etiqueta por página, no tamanho do rolo; as barras ficam com a altura que sobrar do texto. */
const estiloRolo = ({ largura, altura }: MedidaEtiqueta) => `
    @page{size:${largura}mm ${altura}mm;margin:0}
    body{font-family:Arial,sans-serif;margin:0}
    .etiqueta{box-sizing:border-box;width:${largura}mm;height:${altura}mm;padding:${BORDA_MM}mm;display:flex;flex-direction:column;align-items:center;justify-content:center;overflow:hidden;break-after:page;break-inside:avoid;text-align:center}
    .etiqueta:last-child{break-after:auto}
    .etiqueta p{margin:0;max-width:100%;flex:none}
    .titulo{font-size:${altura >= 40 ? 11 : 8}pt;line-height:1.15;font-weight:bold;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${altura >= 40 ? 2 : 1};overflow-wrap:anywhere}
    .barras{flex:0 1 25mm;min-height:0;margin:1mm 0}
    .codigo{font-weight:bold;line-height:1.1;white-space:nowrap}
    .detalhe{font-size:${altura >= 40 ? 9 : 7}pt;line-height:1.2;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}`

/** Letra do código escrito: a maior que cabe em uma linha (cada letra ocupa até 0,75 da altura). */
function letraDoCodigo(codigo: string, { largura, altura }: MedidaEtiqueta): number {
  const cabe = (largura - BORDA_MM * 2) / (codigo.length * 0.75 * 0.3528)
  return Math.floor(Math.min(altura >= 40 ? 20 : 12, cabe) * 10) / 10
}

/** Página inteira da janela de impressão. */
export function paginaDeEtiquetas(etiquetas: Etiqueta[], tamanho: TamanhoEtiqueta): string {
  const corpo = etiquetas
    .map((e) => {
      const rolo = tamanho !== 'folha'
      const barras = svgCodigo(e.codigo, rolo ? modulosDoCodigo(e.codigo) * pontosPorModulo(e.codigo, tamanho.largura) * PONTO_MM : undefined)
      const letra = rolo ? ` style="font-size:${letraDoCodigo(e.codigo, tamanho)}pt"` : ''
      return `<div class="etiqueta"><p class="titulo">${escapar(e.titulo)}</p>${barras}<p class="codigo"${letra}>${escapar(e.codigo)}</p>${e.detalhe ? `<p class="detalhe">${escapar(e.detalhe)}</p>` : ''}</div>`
    })
    .join('')
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Etiquetas</title><style>${tamanho === 'folha' ? ESTILO_FOLHA : estiloRolo(tamanho)}
  </style></head><body><div class="folha">${corpo}</div><script>window.onload=function(){window.print()}<\/script></body></html>`
}

/** Máximo por impressão, para a janela do navegador não travar. */
export const LIMITE_DE_ETIQUETAS = 500

export const etiquetasDeEndereco = (codigos: string[]): Etiqueta[] => codigos.map((codigo) => ({ codigo, titulo: 'ENDEREÇO', detalhe: '' }))

/**
 * Confere os códigos, abre a impressão no tamanho escolhido neste computador e devolve o que dizer à pessoa.
 */
export function tentarImprimir(etiquetas: Etiqueta[], tamanho: TamanhoEtiqueta = lerTamanhoEtiqueta()): { tipo: 'ok' | 'erro'; texto: string } {
  const ruim = etiquetas.find((e) => !cabeNoCode128(e.codigo))
  if (ruim) return { tipo: 'erro', texto: `Código com acento ou caractere que o leitor não lê: ${ruim.codigo}. Corrija o cadastro.` }
  const largo = etiquetas.find((e) => !codigoCabe(e.codigo, tamanho))
  if (largo) {
    const precisa = larguraMinima(largo.codigo)
    return {
      tipo: 'erro',
      texto:
        `O código ${largo.codigo} não cabe em ${nomeDoTamanho(tamanho)}. ` +
        (precisa <= LIMITES_ETIQUETA.largura.max ? `Use etiqueta de ${precisa} mm de largura ou mais.` : 'Ele é longo demais para a impressora de etiquetas: use a folha comum.') +
        ' O tamanho se escolhe em Estoque e endereços, na janela Imprimir etiquetas.',
    }
  }
  const janela = window.open('', '_blank', 'width=900,height=700')
  if (!janela) return { tipo: 'erro', texto: 'O navegador bloqueou a janela de impressão. Libere pop-ups para este endereço e tente de novo.' }
  janela.document.write(paginaDeEtiquetas(etiquetas, tamanho))
  janela.document.close()
  return { tipo: 'ok', texto: `${etiquetas.length} ${etiquetas.length === 1 ? 'etiqueta enviada' : 'etiquetas enviadas'} para a janela de impressão, em ${nomeDoTamanho(tamanho)}.` }
}
