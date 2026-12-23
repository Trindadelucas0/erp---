/**
 * Cálculo do frete por distância e tempo (custo real da viagem + margem).
 *
 * Consumo (km/L) e desgaste por km são do veículo (Configurações › Logística ›
 * Tipos de Veículos); o resto vem de Configurações › Logística › Veículos e frete.
 *
 *   km da viagem   = distância × 2 (ida e volta) ou × 1
 *   horas          = tempo de viagem (rota ou km ÷ velocidade média) + carga/descarga
 *   combustível    = km ÷ consumo do veículo × preço do diesel
 *   desgaste       = km × desgaste por km do veículo
 *   equipe         = horas × (custo/hora do motorista + ajudantes × custo/hora do ajudante)
 *   custo          = combustível + desgaste + equipe + pedágio
 *   preço do frete = máximo(frete mínimo, custo × (1 + margem%))
 *
 * Com mais de um veículo (ex.: 2 × Caminhão 3/4 no lugar de 1 Baú), cada um faz a
 * viagem com a sua equipe: o preço de um veículo × quantidade.
 */

export type PontoMapa = { latitude: number; longitude: number }

export type ConfigFrete = {
  precoDieselLitro: number
  custoMotoristaMensal: number
  custoAjudanteMensal: number
  horasTrabalhoMes: number
  velocidadeMediaKmH: number
  tempoCargaDescargaMin: number
  idaEVolta: boolean
  margemPercentual: number
  freteMinimo: number
  /** De onde os veículos saem (loja/depósito). */
  origem: (PontoMapa & { descricao: string }) | null
}

export const CONFIG_FRETE_PADRAO: ConfigFrete = {
  precoDieselLitro: 0,
  custoMotoristaMensal: 0,
  custoAjudanteMensal: 0,
  horasTrabalhoMes: 220,
  velocidadeMediaKmH: 40,
  tempoCargaDescargaMin: 30,
  idaEVolta: true,
  margemPercentual: 0,
  freteMinimo: 0,
  origem: null,
}

export type VeiculoFrete = {
  id?: string
  nome: string
  pesoMaximoKg?: number | null
  consumoKmPorLitro?: number | null
  desgastePorKm?: number | null
}

export type EntradaFrete = {
  /** Distância só de ida, em km. */
  distanciaKm: number
  /** Tempo de viagem só de ida, em minutos. Vazio = estimado pela velocidade média. */
  tempoViagemMin?: number | null
  ajudantes: number
  pedagio?: number
  /** Quantos veículos iguais fazem a entrega (padrão 1). */
  quantidadeVeiculos?: number
}

export type LinhaFrete = { chave: string; descricao: string; detalhe: string; valor: number }

export type ResultadoFrete = {
  kmTotal: number
  horasTotal: number
  tempoEstimado: boolean
  linhas: LinhaFrete[]
  custo: number
  margem: number
  precoCalculado: number
  aplicouMinimo: boolean
  preco: number
  custoPorKm: number
  quantidadeVeiculos: number
  /** Preço de um veículo (preco ÷ quantidade). */
  precoPorVeiculo: number
}

/** Equipe padrão de toda viagem de frete: 1 motorista + 1 ajudante. */
export const AJUDANTES_PADRAO = 1

/** Registro do cálculo salvo no orçamento (e levado ao pedido). */
export type CalculoFreteSalvo = {
  tipoVeiculoId: string
  tipoVeiculoNome: string
  /** Quantos veículos desse tipo (ausente = 1). */
  quantidadeVeiculos?: number
  /** Peso do pedido quando o frete foi calculado. */
  pesoTotalKg?: number
  ajudantes: number
  distanciaKm: number
  tempoViagemMin: number
  fonteRota: 'rota' | 'linha_reta'
  valorCalculado: number
  calculadoEm: string
}

const arred = (v: number) => Math.round(v * 100) / 100

export function custoHora(mensal: number, horasMes: number): number {
  return horasMes > 0 ? mensal / horasMes : 0
}

export function formatarHoras(horas: number): string {
  const total = Math.round(horas * 60)
  const h = Math.floor(total / 60)
  const m = total % 60
  return `${h}h${m ? String(m).padStart(2, '0') : ''}`
}

function moeda(v: number) {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export function validarConfigFrete(c: ConfigFrete): Record<string, string> {
  const e: Record<string, string> = {}
  const positivo = (v: number) => Number.isFinite(v) && v > 0
  const naoNegativo = (v: number) => Number.isFinite(v) && v >= 0
  if (!positivo(c.precoDieselLitro)) e.precoDieselLitro = 'Informe o preço do diesel por litro.'
  if (!naoNegativo(c.custoMotoristaMensal)) e.custoMotoristaMensal = 'Valor inválido.'
  if (!naoNegativo(c.custoAjudanteMensal)) e.custoAjudanteMensal = 'Valor inválido.'
  if (!positivo(c.horasTrabalhoMes)) e.horasTrabalhoMes = 'Informe as horas de trabalho no mês.'
  if (!positivo(c.velocidadeMediaKmH)) e.velocidadeMediaKmH = 'Informe a velocidade média.'
  if (!naoNegativo(c.tempoCargaDescargaMin)) e.tempoCargaDescargaMin = 'Valor inválido.'
  if (!Number.isFinite(c.margemPercentual) || c.margemPercentual < 0 || c.margemPercentual > 500) {
    e.margemPercentual = 'Margem entre 0% e 500%.'
  }
  if (!naoNegativo(c.freteMinimo)) e.freteMinimo = 'Valor inválido.'
  if (c.origem && !pontoValido(c.origem)) e.origem = 'Ponto de saída inválido.'
  return e
}

/** Veículos do mais leve ao mais pesado (peso máximo); empate pelo nome. */
export function ordenarVeiculosPorPeso<T extends { nome: string; pesoMaximoKg?: number | null }>(lista: T[]): T[] {
  const peso = (v: T) => (Number.isFinite(Number(v.pesoMaximoKg)) ? Number(v.pesoMaximoKg) : Infinity)
  return [...lista].sort((a, b) => peso(a) - peso(b) || a.nome.localeCompare(b.nome, 'pt-BR'))
}

const capacidade = (v: { pesoMaximoKg?: number | null }) => (Number(v.pesoMaximoKg) > 0 ? Number(v.pesoMaximoKg) : 0)

/** Quantos veículos deste tipo são precisos para o peso (mínimo 1; sem peso cadastrado = 1). */
export function quantidadeMinimaVeiculos(v: { pesoMaximoKg?: number | null }, pesoKg: number): number {
  const cap = capacidade(v)
  if (!cap || !(pesoKg > 0)) return 1
  return Math.max(1, Math.ceil(pesoKg / cap))
}

/**
 * Melhor veículo para o peso: o mais leve que leva tudo numa viagem só.
 * Se nenhum leva sozinho, o de maior capacidade, na quantidade necessária.
 */
export function sugerirVeiculo<T extends { nome: string; pesoMaximoKg?: number | null }>(
  veiculos: T[],
  pesoKg: number
): { veiculo: T; quantidade: number } | null {
  const comPeso = ordenarVeiculosPorPeso(veiculos.filter((v) => capacidade(v) > 0))
  if (!comPeso.length) return veiculos[0] ? { veiculo: veiculos[0], quantidade: 1 } : null
  const cabe = comPeso.find((v) => capacidade(v) >= pesoKg)
  if (cabe) return { veiculo: cabe, quantidade: 1 }
  const maior = comPeso[comPeso.length - 1]
  return { veiculo: maior, quantidade: quantidadeMinimaVeiculos(maior, pesoKg) }
}

/** Texto do erro quando os veículos escolhidos não levam o peso do pedido; '' se levam. */
export function faltaCapacidade(v: { nome: string; pesoMaximoKg?: number | null }, quantidade: number, pesoKg: number): string {
  const cap = capacidade(v)
  if (!cap || !(pesoKg > 0)) return ''
  const total = cap * Math.max(1, quantidade)
  if (total >= pesoKg) return ''
  const kg = (n: number) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} kg`
  const minimo = quantidadeMinimaVeiculos(v, pesoKg)
  return `${quantidade} × ${v.nome} leva(m) até ${kg(total)}, mas o pedido pesa ${kg(pesoKg)}. Use pelo menos ${minimo} veículo(s) deste tipo ou escolha um maior.`
}

/** "2 × Caminhão 3/4" ou só o nome quando é um veículo. */
export function descricaoVeiculos(nome: string, quantidade?: number | null): string {
  const n = Math.max(1, Math.floor(Number(quantidade) || 1))
  return n > 1 ? `${n} × ${nome}` : nome
}

/** O que falta no veículo para calcular o frete. */
export function pendenciaVeiculo(v: VeiculoFrete | null | undefined): string {
  if (!v) return 'Escolha o veículo da entrega.'
  if (!(Number(v.consumoKmPorLitro) > 0)) return `Cadastre o consumo (km/L) do veículo ${v.nome} em Configurações › Logística › Veículos e frete.`
  if (v.desgastePorKm == null || !(Number(v.desgastePorKm) >= 0)) {
    return `Cadastre o desgaste por km do veículo ${v.nome} em Configurações › Logística › Veículos e frete.`
  }
  return ''
}

export function calcularFrete(c: ConfigFrete, veiculo: VeiculoFrete, entrada: EntradaFrete): ResultadoFrete {
  const consumo = Number(veiculo.consumoKmPorLitro) || 0
  const desgastePorKm = Number(veiculo.desgastePorKm) || 0
  const vezes = c.idaEVolta ? 2 : 1
  const kmTotal = Math.max(0, entrada.distanciaKm) * vezes
  const tempoInformado = entrada.tempoViagemMin != null && entrada.tempoViagemMin > 0
  const horasViagem = tempoInformado
    ? ((entrada.tempoViagemMin as number) / 60) * vezes
    : c.velocidadeMediaKmH > 0
      ? kmTotal / c.velocidadeMediaKmH
      : 0
  const horasTotal = horasViagem + Math.max(0, c.tempoCargaDescargaMin) / 60
  const ajudantes = Math.max(0, Math.floor(entrada.ajudantes))

  const litros = consumo > 0 ? kmTotal / consumo : 0
  const horaMotorista = custoHora(c.custoMotoristaMensal, c.horasTrabalhoMes)
  const horaAjudante = custoHora(c.custoAjudanteMensal, c.horasTrabalhoMes)
  const km = kmTotal.toLocaleString('pt-BR', { maximumFractionDigits: 1 })

  const linhas: LinhaFrete[] = [
    {
      chave: 'combustivel',
      descricao: 'Combustível',
      detalhe: `${km} km ÷ ${consumo.toLocaleString('pt-BR')} km/L = ${litros.toFixed(1).replace('.', ',')} L × ${moeda(c.precoDieselLitro)}`,
      valor: arred(litros * c.precoDieselLitro),
    },
    {
      chave: 'desgaste',
      descricao: `Desgaste do veículo (${veiculo.nome})`,
      detalhe: `${km} km × ${moeda(desgastePorKm)}`,
      valor: arred(kmTotal * desgastePorKm),
    },
    {
      chave: 'motorista',
      descricao: 'Motorista',
      detalhe: `${formatarHoras(horasTotal)} × ${moeda(horaMotorista)}/h`,
      valor: arred(horasTotal * horaMotorista),
    },
  ]
  if (ajudantes > 0) {
    linhas.push({
      chave: 'ajudantes',
      descricao: ajudantes > 1 ? `Ajudantes (${ajudantes})` : 'Ajudante',
      detalhe: `${formatarHoras(horasTotal)} × ${moeda(horaAjudante)}/h${ajudantes > 1 ? ` × ${ajudantes}` : ''}`,
      valor: arred(horasTotal * horaAjudante * ajudantes),
    })
  }
  if (entrada.pedagio && entrada.pedagio > 0) {
    linhas.push({ chave: 'pedagio', descricao: 'Pedágio', detalhe: 'informado', valor: arred(entrada.pedagio) })
  }

  // Um veículo; depois multiplica pela quantidade (cada um faz a viagem com a sua equipe).
  const quantidade = Math.max(1, Math.floor(Number(entrada.quantidadeVeiculos) || 1))
  const custoUm = arred(linhas.reduce((s, l) => s + l.valor, 0))
  const margemUm = arred(custoUm * (c.margemPercentual / 100))
  const precoCalculadoUm = arred(custoUm + margemUm)
  const aplicouMinimo = c.freteMinimo > 0 && precoCalculadoUm < c.freteMinimo
  const precoUm = aplicouMinimo ? c.freteMinimo : precoCalculadoUm
  const vezesQtd = (l: LinhaFrete): LinhaFrete =>
    quantidade > 1 ? { ...l, detalhe: `${l.detalhe} · × ${quantidade} veículos`, valor: arred(l.valor * quantidade) } : l
  return {
    kmTotal,
    horasTotal,
    tempoEstimado: !tempoInformado,
    linhas: linhas.map(vezesQtd),
    custo: arred(custoUm * quantidade),
    margem: arred(margemUm * quantidade),
    precoCalculado: arred(precoCalculadoUm * quantidade),
    aplicouMinimo,
    preco: arred(precoUm * quantidade),
    custoPorKm: kmTotal > 0 ? arred(custoUm / kmTotal) : 0,
    quantidadeVeiculos: quantidade,
    precoPorVeiculo: precoUm,
  }
}

// ─── Geografia ───────────────────────────────────────────────────────────────

export function pontoValido(p: Partial<PontoMapa> | null | undefined): p is PontoMapa {
  return (
    !!p &&
    Number.isFinite(p.latitude) &&
    Number.isFinite(p.longitude) &&
    Math.abs(p.latitude as number) <= 90 &&
    Math.abs(p.longitude as number) <= 180
  )
}

/** Distância em linha reta (km) entre dois pontos. */
export function distanciaLinhaRetaKm(a: PontoMapa, b: PontoMapa): number {
  const raio = 6371
  const rad = (g: number) => (g * Math.PI) / 180
  const dLat = rad(b.latitude - a.latitude)
  const dLng = rad(b.longitude - a.longitude)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2
  return 2 * raio * Math.asin(Math.sqrt(h))
}

/**
 * Lê coordenadas coladas do Google Maps ("-15.8254984, -48.0308011") e variações:
 * "lat lng", "lat; lng", vírgula decimal com ponto-e-vírgula ("-15,82; -48,03").
 */
export function interpretarCoordenadas(texto: string): PontoMapa | null {
  const t = String(texto ?? '')
    .replace(/[()°]/g, ' ')
    .trim()
  if (!t) return null
  let partes: string[]
  if (t.includes(';')) {
    partes = t.split(';').map((p) => p.trim().replace(',', '.'))
  } else if (t.includes('.')) {
    partes = t.split(/[\s,]+/).filter(Boolean)
  } else {
    // Sem ponto decimal: "-15,82, -48,03" (vírgula decimal separada por ", ") ou inteiros.
    partes = t.split(/,\s+|\s+/).map((p) => p.trim().replace(',', '.')).filter(Boolean)
  }
  if (partes.length !== 2) return null
  const ponto = { latitude: Number(partes[0]), longitude: Number(partes[1]) }
  return pontoValido(ponto) ? ponto : null
}

/** Estrada costuma ser ~30% mais longa que a linha reta (usado quando a rota não responde). */
export const FATOR_ESTRADA = 1.3

export function linkGoogleMaps(p: PontoMapa): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${p.latitude},${p.longitude}`
}

export function linkWaze(p: PontoMapa): string {
  return `https://waze.com/ul?ll=${p.latitude},${p.longitude}&navigate=yes`
}
