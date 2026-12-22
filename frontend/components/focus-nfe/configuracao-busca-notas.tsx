'use client'

import { useEffect, useState } from 'react'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { CardPadrao } from '@/components/ui/card-padrao'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Label } from '@/components/ui/label'
import { classesCampoLista } from '@/components/ui/classes-campo'

type ConfigBusca = {
  configurada: boolean
  tokenMascarado: string | null
  ligada: boolean
  cienciaAutomatica: boolean
  desde: string
  impedimento: string
  ultimaEm: string | null
  ultimoResumo: string
  erro: string
  intervaloMinutos: number
}

/** Token de produção (só para consultar notas de compra), data de início e ciência automática. */
export function ConfiguracaoBuscaNotas() {
  const [config, setConfig] = useState<ConfigBusca | null>(null)
  const [token, setToken] = useState('')
  const [ligada, setLigada] = useState(true)
  const [ciencia, setCiencia] = useState(true)
  const [desde, setDesde] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [mensagem, setMensagem] = useState('')
  const [erro, setErro] = useState('')

  function aplicar(c: ConfigBusca) {
    setConfig(c)
    // Antes da primeira configuração a caixa já vem marcada: quem informa o token quer a busca ligada.
    setLigada(c.configurada ? c.ligada : true)
    setCiencia(c.cienciaAutomatica)
    setDesde(c.desde)
  }

  useEffect(() => {
    clienteHttp
      .get<{ config: ConfigBusca }>('/focus-nfe/recebidas')
      .then(({ data }) => aplicar(data.config))
      .catch((e) => setErro(extrairMensagemApi(e, 'Não foi possível carregar a busca automática de notas.')))
  }, [])

  async function salvar() {
    setErro('')
    setMensagem('')
    if (ligada && !token.trim() && !config?.configurada) {
      setErro('Informe o token de produção da Focus para ligar a busca.')
      return
    }
    setSalvando(true)
    try {
      const { data } = await clienteHttp.post<{ config: ConfigBusca; mensagem: string }>('/focus-nfe/recebidas', {
        tokenProducao: token.trim() || undefined,
        ligada,
        cienciaAutomatica: ciencia,
        desde,
      })
      aplicar(data.config)
      setToken('')
      setMensagem(data.mensagem)
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível salvar a busca automática de notas.'))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <CardPadrao
      titulo="Busca automática de notas de compra"
      descricao="O sistema consulta sozinho, na Focus, as notas que os fornecedores emitiram para o CNPJ da empresa e coloca em Entrada de Notas."
    >
      <div className="space-y-4">
        <p className="rounded-md bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
          Aqui vai o token de <strong>produção</strong>, porque as notas dos fornecedores só existem lá. Ele é usado apenas para
          consultar notas de compra e registrar ciência: a emissão das suas notas continua em homologação. No painel da Focus,
          o recebimento de NF-e precisa estar ligado para o CNPJ. A Focus pode cobrar por nota recebida, conforme o seu plano.
        </p>

        {config && (
          <p className="text-sm" id="busca-notas-config-situacao" role="status">
            {!config.configurada
              ? 'Situação: ainda não configurada.'
              : config.impedimento
                ? `Situação: parada. ${config.impedimento}`
                : `Situação: ligada, a cada ${config.intervaloMinutos} minutos. ${config.ultimaEm ? `Última consulta em ${new Date(config.ultimaEm).toLocaleString('pt-BR')}: ${config.erro || config.ultimoResumo}` : 'A primeira consulta começa em até um minuto.'}`}
          </p>
        )}

        <div className="space-y-2">
          <Label htmlFor="focus-recebidas-token">
            Token de produção da Focus{config?.tokenMascarado ? ` (salvo: ${config.tokenMascarado}; preencha só para trocar)` : ''}
          </Label>
          <input
            id="focus-recebidas-token"
            name="focus-recebidas-token"
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={config?.configurada ? 'Manter o token salvo' : 'Cole o token de produção do painel da Focus'}
            className={classesCampoLista}
            autoComplete="off"
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="focus-recebidas-desde">Buscar notas emitidas a partir de</Label>
          <input
            id="focus-recebidas-desde"
            name="focus-recebidas-desde"
            type="date"
            value={desde}
            onChange={(e) => setDesde(e.target.value)}
            className={classesCampoLista}
          />
          <p className="text-xs text-muted-foreground">Notas mais antigas ficam de fora, para não trazer compras que já foram recebidas.</p>
        </div>

        <label htmlFor="focus-recebidas-ligada" className="flex min-h-10 items-center gap-2 text-sm">
          <input id="focus-recebidas-ligada" name="focus-recebidas-ligada" type="checkbox" className="size-5" checked={ligada} onChange={(e) => setLigada(e.target.checked)} />
          Buscar notas automaticamente
        </label>

        <div className="space-y-1">
          <label htmlFor="focus-recebidas-ciencia" className="flex min-h-10 items-center gap-2 text-sm">
            <input id="focus-recebidas-ciencia" name="focus-recebidas-ciencia" type="checkbox" className="size-5" checked={ciencia} onChange={(e) => setCiencia(e.target.checked)} />
            Registrar a ciência da operação automaticamente
          </label>
          <p className="text-xs text-muted-foreground">
            A ciência é um registro oficial na SEFAZ dizendo que a empresa sabe da nota. Não confirma a compra, e a nota ainda pode
            ser recusada. Sem ela, a SEFAZ costuma não liberar o arquivo completo: desmarcada, alguém precisa clicar nota por nota.
          </p>
        </div>

        <BotaoPrimario type="button" name="salvar-busca-notas" onClick={() => void salvar()} disabled={salvando}>
          {salvando ? 'Conferindo na Focus…' : 'Salvar busca automática'}
        </BotaoPrimario>

        {mensagem && (
          <p role="status" id="busca-notas-resultado" className="rounded-md bg-primary/10 px-3 py-2 text-sm text-primary">
            {mensagem}
          </p>
        )}
        {erro && (
          <p role="alert" id="busca-notas-erro" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {erro}
          </p>
        )}
      </div>
    </CardPadrao>
  )
}
