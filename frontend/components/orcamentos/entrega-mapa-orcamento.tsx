'use client'

/**
 * Orçamento › Endereço de entrega: o vendedor marca no mapa o local exato da entrega
 * (fica salvo para o motorista) e calcula o frete pela rota a partir do ponto de saída,
 * com o veículo da entrega (equipe padrão: 1 motorista + 1 ajudante por veículo).
 *
 * O peso do pedido (peso do produto × quantidade) indica o veículo: o mais leve que leva
 * tudo. O vendedor pode trocar e usar mais de um veículo igual (ex.: 2 × Caminhão 3/4
 * quando o cliente não recebe caminhão baú); o frete multiplica pela quantidade.
 */
import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { LocateFixed, MapPinned, Route } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { InputPadrao } from '@/components/ui/input-padrao'
import { SeletorLocalMapa } from '@/components/mapa/seletor-local-mapa'
import { Aviso, SelectNativo } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { formatarMoeda } from '@/lib/rh/folha'
import {
  CONFIG_FRETE_PADRAO,
  AJUDANTES_PADRAO,
  calcularFrete,
  descricaoVeiculos,
  faltaCapacidade,
  ordenarVeiculosPorPeso,
  pendenciaVeiculo,
  pontoValido,
  quantidadeMinimaVeiculos,
  sugerirVeiculo,
  validarConfigFrete,
  type CalculoFreteSalvo,
  type ConfigFrete,
  type PontoMapa,
  type VeiculoFrete,
} from '@/lib/frete'
import type { EnderecoOrcamento } from '@/lib/orcamento-api'

type Veiculo = VeiculoFrete & { id: string; ativo?: boolean }
type Rota = { distanciaKm: number; tempoMin: number; fonte: 'rota' | 'linha_reta'; tracado: [number, number][] }

type ItemPeso = { produtoId: string | null; quantidade: number; descricao?: string }
type PesoPedido = { pesoTotalKg: number; itensSemPeso: string[] }

function enderecoEmTexto(e: EnderecoOrcamento) {
  return [e.logradouro && `${e.logradouro}${e.numero ? `, ${e.numero}` : ''}`, e.bairro, e.cidade, e.uf].filter(Boolean).join(', ')
}

const formatarKg = (n: number) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} kg`

export function EntregaMapaOrcamento({
  itens,
  endereco,
  aoMudarEndereco,
  calculo,
  aoMudarCalculo,
  valorFreteAtual,
  aoUsarValorFrete,
  clienteDocumento,
  aoPrecisarDeAtencao,
  aoMudarFreteACaminho,
  bloqueado,
}: {
  /** Avisa a tela enquanto o frete automático ainda está sendo calculado. */
  aoMudarFreteACaminho?: (aCaminho: boolean) => void
  /** Endereço não localizado ou rota com erro: a tela abre este bloco, que pode estar recolhido. */
  aoPrecisarDeAtencao?: () => void
  /** CPF/CNPJ do cliente do orçamento: acha o ponto já guardado no cadastro para o endereço. */
  clienteDocumento?: string
  itens: ItemPeso[]
  endereco: EnderecoOrcamento
  aoMudarEndereco: Dispatch<SetStateAction<EnderecoOrcamento>>
  calculo: CalculoFreteSalvo | null | undefined
  aoMudarCalculo: (c: CalculoFreteSalvo | null) => void
  valorFreteAtual: number
  aoUsarValorFrete: (valor: number) => void
  bloqueado: boolean
}) {
  const [config, setConfig] = useState<ConfigFrete>(CONFIG_FRETE_PADRAO)
  const [veiculos, setVeiculos] = useState<Veiculo[]>([])
  const [veiculoId, setVeiculoId] = useState(calculo?.tipoVeiculoId ?? '')
  const [quantidade, setQuantidade] = useState(Math.max(1, calculo?.quantidadeVeiculos ?? 1))
  const [peso, setPeso] = useState<PesoPedido | null>(null)
  const [pesando, setPesando] = useState(false)
  const [configLida, setConfigLida] = useState(false)
  // Com frete já salvo ou troca feita pelo vendedor, a sugestão por peso não mexe na escolha.
  const escolhaManual = useRef(!!calculo)
  const [rota, setRota] = useState<Rota | null>(
    calculo ? { distanciaKm: calculo.distanciaKm, tempoMin: calculo.tempoViagemMin, fonte: calculo.fonteRota, tracado: [] } : null
  )
  const [calculando, setCalculando] = useState(false)
  const [erro, setErro] = useState('')
  const [localizando, setLocalizando] = useState(false)
  const [avisoLocal, setAvisoLocal] = useState<{ tipo: 'sucesso' | 'alerta' | 'erro'; texto: string } | null>(null)
  const ultimaTentativa = useRef('')
  /**
   * O frete do orçamento segue o cálculo sozinho. Só espera o vendedor mexer aqui quando o
   * orçamento já chegou com frete (calculado antes ou digitado à mão): abrir a tela não troca o valor.
   */
  const seguirCalculo = useRef(!calculo && !(valorFreteAtual > 0))
  const itensDaAbertura = useRef<string | null>(null)
  /** Número do pedido de rota em andamento: resposta de um ponto antigo é descartada. */
  const pedidoRota = useRef(0)
  /** O mesmo para a localização do endereço: resposta de um endereço antigo não marca o atual. */
  const pedidoLocal = useRef(0)
  /** Endereço para o qual o ponto atual foi localizado sozinho (null: ponto marcado à mão ou já salvo). */
  const pontoAutomaticoDe = useRef<string | null>(null)

  useEffect(() => {
    Promise.all([
      clienteHttp.get<{ config: ConfigFrete }>('/configuracoes/frete'),
      clienteHttp.get<{ tiposVeiculo?: Veiculo[] }>('/tipos-veiculo'),
    ])
      .then(([c, v]) => {
        setConfig(c.data.config)
        const ativos = ordenarVeiculosPorPeso((v.data.tiposVeiculo ?? []).filter((x) => x.ativo !== false))
        setVeiculos(ativos)
        setVeiculoId((atual) => atual || ativos[0]?.id || '')
        setConfigLida(true)
      })
      .catch(() => undefined)
  }, [])

  const destino: PontoMapa | null =
    endereco.latitude != null && endereco.longitude != null ? { latitude: endereco.latitude, longitude: endereco.longitude } : null
  // Peso do pedido: recalcula quando os itens mudam (com uma pequena espera enquanto digita).
  const chaveItens = itens
    .filter((i) => i.produtoId && i.quantidade > 0)
    .map((i) => `${i.produtoId}:${i.quantidade}`)
    .join('|')
  useEffect(() => {
    // Itens mudaram depois de abrir: o peso muda e o frete acompanha.
    if (itensDaAbertura.current === null) itensDaAbertura.current = chaveItens
    else if (itensDaAbertura.current !== chaveItens) seguirCalculo.current = true
    if (!chaveItens) {
      setPeso({ pesoTotalKg: 0, itensSemPeso: [] })
      setPesando(false)
      return
    }
    let atual = true
    setPesando(true)
    const timer = setTimeout(() => {
      clienteHttp
        .post<PesoPedido>('/frete/peso', {
          itens: itens.map((i) => ({ produtoId: i.produtoId, quantidade: i.quantidade, descricao: i.descricao })),
        })
        .then((r) => atual && setPeso(r.data))
        .catch(() => atual && setPeso(null))
        .finally(() => atual && setPesando(false))
    }, 400)
    return () => {
      atual = false
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chaveItens])

  const pesoKg = peso?.pesoTotalKg ?? 0
  const sugestao = useMemo(() => (pesoKg > 0 ? sugerirVeiculo(veiculos, pesoKg) : null), [veiculos, pesoKg])

  // Sem escolha do vendedor, segue o veículo indicado pelo peso.
  useEffect(() => {
    if (escolhaManual.current || !sugestao) return
    setVeiculoId(sugestao.veiculo.id)
    setQuantidade(sugestao.quantidade)
  }, [sugestao])

  function escolherVeiculo(id: string) {
    escolhaManual.current = true
    seguirCalculo.current = true
    setVeiculoId(id)
    const v = veiculos.find((x) => x.id === id)
    setQuantidade(v ? quantidadeMinimaVeiculos(v, pesoKg) : 1)
  }

  function usarSugestao() {
    if (!sugestao) return
    escolhaManual.current = false
    seguirCalculo.current = true
    setVeiculoId(sugestao.veiculo.id)
    setQuantidade(sugestao.quantidade)
  }

  const veiculo = veiculos.find((v) => v.id === veiculoId)
  const semCapacidade = veiculo ? faltaCapacidade(veiculo, quantidade, pesoKg) : ''
  const ehSugestao = !!sugestao && sugestao.veiculo.id === veiculoId && sugestao.quantidade === quantidade
  const faltaConfig = Object.keys(validarConfigFrete(config)).length
    ? 'Preencha os custos em Configurações › Logística › Veículos e frete.'
    : !config.origem
      ? 'Marque o ponto de saída dos veículos em Configurações › Logística › Veículos e frete.'
      : ''
  const faltaVeiculo = pendenciaVeiculo(veiculo)

  const resultado = useMemo(() => {
    if (!rota || !veiculo || faltaVeiculo || faltaConfig) return null
    return calcularFrete(config, veiculo, {
      distanciaKm: rota.distanciaKm,
      tempoViagemMin: rota.tempoMin,
      ajudantes: AJUDANTES_PADRAO,
      quantidadeVeiculos: quantidade,
    })
  }, [rota, veiculo, faltaVeiculo, faltaConfig, config, quantidade])

  function marcar(p: (PontoMapa & { descricao?: string }) | null) {
    seguirCalculo.current = true
    pontoAutomaticoDe.current = null
    pedidoLocal.current += 1
    setLocalizando(false)
    pedidoRota.current += 1
    setCalculando(false)
    setErro('')
    aoMudarEndereco((atual) => ({ ...atual, latitude: p?.latitude ?? null, longitude: p?.longitude ?? null }))
    setRota(null)
    aoMudarCalculo(null)
    setAvisoLocal(null)
  }

  const enderecoPreenchido = !!(endereco.cidade.trim() && (endereco.logradouro.trim() || endereco.bairro.trim()))
  const chaveEndereco = [endereco.cep, endereco.logradouro, endereco.numero, endereco.bairro, endereco.cidade, endereco.uf]
    .map((x) => x.trim().toLowerCase())
    .join('|')
  // Endereço trocado depois de abrir (outro endereço do cliente ou digitado): o frete acompanha.
  // A rota e o cálculo do endereço anterior saem; o ponto também, quando foi localizado sozinho
  // para o endereço anterior (ponto marcado à mão no mapa fica).
  const enderecoDaAbertura = useRef(chaveEndereco)
  useEffect(() => {
    if (enderecoDaAbertura.current === chaveEndereco) return
    enderecoDaAbertura.current = chaveEndereco
    seguirCalculo.current = true
    pedidoLocal.current += 1
    setLocalizando(false)
    setAvisoLocal(null)
    if (destino && pontoAutomaticoDe.current === null) return
    pontoAutomaticoDe.current = null
    pedidoRota.current += 1
    setCalculando(false)
    setErro('')
    if (destino) aoMudarEndereco((atual) => ({ ...atual, latitude: null, longitude: null }))
    setRota(null)
    if (calculo) aoMudarCalculo(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chaveEndereco])

  /** Marca no mapa o endereço digitado nos campos de cima (sem precisar digitar de novo). */
  async function localizarEnderecoDigitado(pedidoDoVendedor = false) {
    if (pedidoDoVendedor) seguirCalculo.current = true
    if (!enderecoPreenchido) {
      setAvisoLocal({ tipo: 'alerta', texto: 'Preencha logradouro (ou bairro) e cidade acima para localizar no mapa.' })
      return
    }
    ultimaTentativa.current = chaveEndereco
    const pedido = ++pedidoLocal.current
    setLocalizando(true)
    setAvisoLocal(null)
    try {
      const { data } = await clienteHttp.post<{
        resultado: (PontoMapa & { descricao: string; precisao: 'salvo' | 'endereco' | 'rua' | 'bairro' | 'cidade'; referencia?: string }) | null
      }>('/frete/localizar-endereco', {
        endereco: { cep: endereco.cep, logradouro: endereco.logradouro, numero: endereco.numero, bairro: endereco.bairro, cidade: endereco.cidade, uf: endereco.uf },
        clienteDocumento,
      })
      if (pedido !== pedidoLocal.current) return
      const r = data.resultado
      if (!r) {
        setAvisoLocal({ tipo: 'alerta', texto: 'Não encontrei este endereço no mapa. Clique no mapa no local da entrega.' })
        aoPrecisarDeAtencao?.()
        return
      }
      pontoAutomaticoDe.current = chaveEndereco
      pedidoRota.current += 1
      setCalculando(false)
      setErro('')
      aoMudarEndereco((atual) => ({
        ...atual,
        latitude: r.latitude,
        longitude: r.longitude,
        // O ponto guardado traz a referência do motorista, se o vendedor ainda não escreveu outra.
        ...(r.precisao === 'salvo' && r.referencia && !(atual.referencia ?? '').trim() ? { referencia: r.referencia } : {}),
      }))
      setRota(null)
      aoMudarCalculo(null)
      const textos = {
        salvo: { tipo: 'sucesso' as const, texto: 'Ponto guardado no cadastro deste cliente (de um pedido já pago neste endereço). Confira o marcador.' },
        endereco: { tipo: 'sucesso' as const, texto: 'Endereço localizado no mapa. Confira o marcador e arraste se precisar.' },
        rua: { tipo: 'alerta' as const, texto: 'Localizei a rua, mas não o número. Arraste o marcador até a casa/portão.' },
        bairro: { tipo: 'alerta' as const, texto: 'Localizei só o bairro (ponto aproximado). Arraste o marcador até o local exato da entrega.' },
        cidade: { tipo: 'alerta' as const, texto: 'Localizei só a cidade. Aproxime o mapa e clique no local exato da entrega.' },
      }
      setAvisoLocal(textos[r.precisao])
    } catch (e) {
      if (pedido !== pedidoLocal.current) return
      setAvisoLocal({ tipo: 'erro', texto: extrairMensagemApi(e, 'Não foi possível localizar o endereço.') })
      aoPrecisarDeAtencao?.()
    } finally {
      if (pedido === pedidoLocal.current) setLocalizando(false)
    }
  }

  // Sem ponto marcado: assim que o endereço de cima estiver preenchido, localiza sozinho (uma vez por endereço).
  useEffect(() => {
    if (bloqueado || destino || !enderecoPreenchido || localizando) return
    if (ultimaTentativa.current === chaveEndereco) return
    const timer = setTimeout(() => void localizarEnderecoDigitado(), 1500)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chaveEndereco, enderecoPreenchido, bloqueado, destino === null])

  async function calcular() {
    if (!destino || !pontoValido(destino)) return setErro('Marque no mapa o local da entrega.')
    if (faltaConfig) return setErro(faltaConfig)
    const pedido = ++pedidoRota.current
    setErro('')
    setCalculando(true)
    try {
      const { data } = await clienteHttp.post<Rota>('/frete/rota', { destino })
      if (pedido === pedidoRota.current) setRota(data)
    } catch (e) {
      if (pedido === pedidoRota.current) {
        setErro(extrairMensagemApi(e, 'Não foi possível calcular a rota.'))
        aoPrecisarDeAtencao?.()
      }
    } finally {
      if (pedido === pedidoRota.current) setCalculando(false)
    }
  }

  // Ponto marcado (clique, arraste, busca ou endereço localizado): a rota sai sozinha.
  // A pequena espera evita uma consulta a cada movimento do marcador.
  const chaveDestino = destino && pontoValido(destino) ? `${destino.latitude.toFixed(6)},${destino.longitude.toFixed(6)}` : ''
  useEffect(() => {
    if (bloqueado || !chaveDestino || rota || faltaConfig) return
    const timer = setTimeout(() => void calcular(), 600)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chaveDestino, rota === null, faltaConfig, bloqueado])

  function usarValor() {
    if (!resultado || !rota || !veiculo || semCapacidade) return
    // Só avisa o orçamento quando o valor muda de fato (o resumo do cálculo é sempre atualizado).
    if (Math.abs(valorFreteAtual - resultado.preco) >= 0.005) aoUsarValorFrete(resultado.preco)
    aoMudarCalculo({
      tipoVeiculoId: veiculo.id,
      tipoVeiculoNome: veiculo.nome,
      quantidadeVeiculos: quantidade,
      pesoTotalKg: pesoKg,
      ajudantes: AJUDANTES_PADRAO,
      distanciaKm: rota.distanciaKm,
      tempoViagemMin: rota.tempoMin,
      fonteRota: rota.fonte,
      valorCalculado: resultado.preco,
      calculadoEm: new Date().toISOString(),
    })
  }

  // Rota, veículo, quantidade ou peso mudaram: o valor calculado entra no orçamento sozinho.
  const chaveResultado =
    resultado && rota && veiculo && !semCapacidade ? [veiculo.id, quantidade, rota.distanciaKm, rota.tempoMin, pesoKg, resultado.preco].join('|') : ''
  useEffect(() => {
    if (bloqueado || !chaveResultado || !seguirCalculo.current) return
    // Frete digitado à mão (diferente do último calculado, inclusive zero): não é trocado sozinho.
    // O vendedor volta ao calculado com "Usar R$ X no orçamento". Endereço novo desfaz o cálculo e recalcula.
    if (calculo ? Math.abs(valorFreteAtual - calculo.valorCalculado) >= 0.005 : valorFreteAtual > 0.005) return
    usarValor()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chaveResultado, bloqueado])

  // Problema que impede o frete automático (veículo sem capacidade, configuração faltando, rota
  // estimada em linha reta): o bloco pode estar recolhido, então a tela abre para o aviso aparecer.
  const pedeAtencao = !bloqueado && !!destino && (!!semCapacidade || (configLida && !!faltaConfig) || rota?.fonte === 'linha_reta')
  useEffect(() => {
    if (pedeAtencao) aoPrecisarDeAtencao?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedeAtencao])

  // Frete automático ainda a caminho (localizando o endereço, traçando a rota ou pesando os itens):
  // a tela do orçamento espera antes de salvar ou fechar, para não gravar frete zero ou antigo.
  const freteACaminho =
    !bloqueado &&
    ((!destino && enderecoPreenchido && (localizando || ultimaTentativa.current !== chaveEndereco)) ||
      (!!chaveDestino && !rota && !faltaConfig && !erro) ||
      (pesando && !!rota && seguirCalculo.current))
  useEffect(() => {
    aoMudarFreteACaminho?.(freteACaminho)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [freteACaminho])
  useEffect(() => () => aoMudarFreteACaminho?.(false), [])  // eslint-disable-line react-hooks/exhaustive-deps

  const freteNoOrcamento = !!resultado && Math.abs(valorFreteAtual - resultado.preco) < 0.005
  const enderecoTexto = enderecoEmTexto(endereco)

  return (
    <div className="space-y-4 rounded-lg border border-border p-3">
      <div className="flex items-center gap-2">
        <MapPinned className="size-4 text-primary" aria-hidden />
        <p className="text-sm font-semibold">Local da entrega no mapa</p>
      </div>
      <p className="text-xs text-muted-foreground">
        O endereço digitado acima é localizado no mapa sozinho, a rota é calculada e o frete entra no orçamento — sem apertar nada.
        Ajuste o marcador até o ponto exato (portão, doca): ele vai para o pedido, aparece para o motorista com rota no Google Maps e
        Waze e, depois que o pedido é pago, fica guardado no cadastro do cliente para este endereço.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        {localizando ? (
          <p role="status" className="text-sm text-muted-foreground">Localizando o endereço… pode levar alguns segundos.</p>
        ) : enderecoPreenchido ? (
          <Button type="button" variant="outline" size="sm" name="entrega-localizar-endereco" onClick={() => void localizarEnderecoDigitado(true)} disabled={bloqueado}>
            <LocateFixed className="size-4" />
            {destino ? 'Voltar o marcador para o endereço digitado' : 'Localizar o endereço digitado'}
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">Preencha logradouro e cidade acima, ou clique no mapa.</span>
        )}
      </div>
      {avisoLocal && <Aviso tipo={avisoLocal.tipo}>{avisoLocal.texto}</Aviso>}
      <SeletorLocalMapa
        nome="entrega"
        rotulo="Local da entrega"
        ponto={destino}
        origem={config.origem}
        tracado={rota?.tracado}
        enderecoSugerido={enderecoTexto}
        aoMudar={marcar}
        desabilitado={bloqueado}
      />
      <InputPadrao
        rotulo="Ponto de referência para o motorista"
        name="entrega-referencia"
        placeholder="Ex.: portão azul, ao lado da padaria; entrar pela rua de trás"
        value={endereco.referencia ?? ''}
        disabled={bloqueado}
        onChange={(e) => {
          const referencia = e.target.value
          aoMudarEndereco((atual) => ({ ...atual, referencia }))
        }}
      />

      <div className="space-y-3 border-t border-border pt-3">
        <div className="flex items-center gap-2">
          <Route className="size-4 text-primary" aria-hidden />
          <p className="text-sm font-semibold">Frete pela rota</p>
        </div>
        {faltaConfig && <Aviso tipo="alerta">{faltaConfig}</Aviso>}
        <div className="space-y-1 text-sm">
          <p>
            Peso do pedido: <strong>{peso ? formatarKg(pesoKg) : '—'}</strong>
            {sugestao && (
              <>
                {' '}· Veículo indicado: <strong>{descricaoVeiculos(sugestao.veiculo.nome, sugestao.quantidade)}</strong>
              </>
            )}
          </p>
          {peso && peso.itensSemPeso.length > 0 && (
            <p className="text-xs text-amber-700">
              Sem peso cadastrado (não entram na soma): {peso.itensSemPeso.join(', ')}. Cadastre o peso em Produtos.
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <SelectNativo
            className="min-w-[min(16rem,100%)] sm:w-1/3"
            rotulo="Veículo"
            name="entrega-veiculo"
            valor={veiculoId}
            disabled={bloqueado}
            aoMudar={escolherVeiculo}
            opcoes={veiculos.map((v) => ({
              valor: v.id,
              rotulo: Number(v.pesoMaximoKg) > 0 ? `${v.nome} (até ${formatarKg(Number(v.pesoMaximoKg))})` : v.nome,
            }))}
            placeholder={veiculos.length ? 'Selecione...' : 'Cadastre em Tipos de Veículos'}
          />
          <div className="w-40 space-y-1">
            <label htmlFor="entrega-quantidade-veiculos" className="text-sm font-medium">
              Quantidade de veículos
            </label>
            <input
              id="entrega-quantidade-veiculos"
              name="entrega-quantidade-veiculos"
              type="number"
              min={1}
              max={20}
              step={1}
              inputMode="numeric"
              disabled={bloqueado}
              value={quantidade}
              onChange={(e) => {
                escolhaManual.current = true
                seguirCalculo.current = true
                setQuantidade(Math.min(20, Math.max(1, Math.floor(Number(e.target.value) || 1))))
              }}
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            />
          </div>
          {sugestao && !ehSugestao && (
            <Button type="button" variant="outline" onClick={usarSugestao} disabled={bloqueado}>
              Voltar ao indicado ({descricaoVeiculos(sugestao.veiculo.nome, sugestao.quantidade)})
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          Cada veículo leva 1 motorista e 1 ajudante. Se o cliente não recebe o veículo indicado (ex.: falta de espaço para baú),
          escolha um menor e aumente a quantidade.
        </p>
        {semCapacidade && <Aviso tipo="erro">{semCapacidade}</Aviso>}
        {veiculo && faltaVeiculo && <Aviso tipo="alerta">{faltaVeiculo}</Aviso>}
        {erro && (
          <div className="flex flex-wrap items-center gap-3">
            <Aviso tipo="erro">{erro}</Aviso>
            {destino && !faltaConfig && (
              <Button type="button" variant="outline" size="sm" name="entrega-calcular-rota" onClick={() => void calcular()} disabled={bloqueado || calculando}>
                <Route className="size-4" />
                Tentar calcular de novo
              </Button>
            )}
          </div>
        )}
        {calculando && <p role="status" className="text-sm text-muted-foreground">Calculando a rota…</p>}
        {!destino && <p className="text-xs text-muted-foreground">Assim que o local da entrega estiver marcado no mapa, o frete é calculado sozinho.</p>}

        {rota && (
          <p className="text-sm">
            Rota até o cliente: <strong>{rota.distanciaKm.toLocaleString('pt-BR')} km</strong> · cerca de <strong>{rota.tempoMin} min</strong>
            {rota.fonte === 'linha_reta' && (
              <span className="block text-xs text-amber-700">
                O serviço de rotas não respondeu — distância estimada em linha reta + 30%. Confira antes de fechar.
              </span>
            )}
          </p>
        )}
        {resultado && (
          <div className="space-y-3">
            <p className="text-sm">
              Frete calculado: <strong className="text-base">{formatarMoeda(resultado.preco)}</strong>
              {resultado.quantidadeVeiculos > 1 && (
                <span className="text-muted-foreground">
                  {' '}({resultado.quantidadeVeiculos} × {formatarMoeda(resultado.precoPorVeiculo)} por veículo)
                </span>
              )}
            </p>
            {semCapacidade ? (
              <p className="text-sm text-destructive">Ajuste veículo ou quantidade para o peso do pedido: o frete só entra no orçamento depois disso.</p>
            ) : freteNoOrcamento ? (
              <p id="entrega-frete-aplicado" role="status" className="text-sm text-emerald-700">
                ✓ Frete de {formatarMoeda(resultado.preco)} já está no orçamento
                {veiculo ? ` (${descricaoVeiculos(veiculo.nome, quantidade)})` : ''}.
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-sm text-amber-700">
                  O frete do orçamento está em {formatarMoeda(valorFreteAtual)}, diferente do calculado.
                </p>
                <BotaoPrimario
                  type="button"
                  name="entrega-usar-frete-calculado"
                  disabled={bloqueado}
                  onClick={() => {
                    seguirCalculo.current = true
                    usarValor()
                  }}
                >
                  Usar {formatarMoeda(resultado.preco)} no orçamento
                </BotaoPrimario>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
