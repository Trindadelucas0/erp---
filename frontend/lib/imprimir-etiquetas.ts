/**
 * Impressão de etiquetas com código de barras (Code 128) numa janela do navegador.
 * Usado em Saldo por endereço (endereços e produtos) e na Entrada de Notas.
 */
import { barrasCode128 } from '@/lib/codigo-barras'

export type Etiqueta = { codigo: string; titulo: string; detalhe: string }

const escapar = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)

/** SVG do código de barras (texto), para a janela de impressão. */
function svgCodigo(codigo: string): string {
  const { barras, modulos } = barrasCode128(codigo)
  const margem = 10
  const retangulos = barras.map((b) => `<rect x="${b.x + margem}" y="0" width="${b.largura}" height="60"/>`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${modulos + margem * 2} 60" preserveAspectRatio="none" class="barras">${retangulos}</svg>`
}

/** Abre a janela de impressão. Devolve false se o navegador bloqueou o pop-up. */
export function imprimirEtiquetas(etiquetas: Etiqueta[]): boolean {
  const janela = window.open('', '_blank', 'width=900,height=700')
  if (!janela) return false
  const corpo = etiquetas
    .map(
      (e) =>
        `<div class="etiqueta"><p class="titulo">${escapar(e.titulo)}</p>${svgCodigo(e.codigo)}<p class="codigo">${escapar(e.codigo)}</p>${e.detalhe ? `<p class="detalhe">${escapar(e.detalhe)}</p>` : ''}</div>`
    )
    .join('')
  janela.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Etiquetas</title><style>
    body{font-family:Arial,sans-serif;margin:8mm}
    .folha{display:grid;grid-template-columns:repeat(2,1fr);gap:4mm}
    .etiqueta{border:1px solid #000;padding:3mm;break-inside:avoid;text-align:center}
    .titulo{font-size:11pt;font-weight:bold;margin:0 0 2mm;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
    .barras{width:100%;height:18mm}
    .codigo{font-family:monospace;font-size:13pt;font-weight:bold;margin:1mm 0 0;letter-spacing:1px}
    .detalhe{font-size:9pt;margin:1mm 0 0}
    @media print{body{margin:5mm}}
  </style></head><body><div class="folha">${corpo}</div><script>window.onload=function(){window.print()}<\/script></body></html>`)
  janela.document.close()
  return true
}
