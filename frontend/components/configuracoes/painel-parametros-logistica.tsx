'use client'

/**
 * Parâmetros da logística por assunto (Configurações › Logística). Cada seção grava só os campos
 * dela; as regras e os limites são conferidos no servidor (lib/parametros-logistica.ts).
 */
import { FormEvent, useCallback, useEffect, useState } from 'react'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { LIMITES_PARAMETROS_LOGISTICA, type ParametrosLogistica } from '@/lib/parametros-logistica'
import { clienteHttp } from '@/services/api'

type Chave = keyof ParametrosLogistica
type Campo = {
  chave: Chave
  rotulo: string
  ajuda?: string
  unidade?: string
  opcoes?: [string, string][]
  hora?: true
  /** Só aparece quando outro campo tem este valor. */
  quando?: [Chave, string]
}
export type SecaoDeParametros = 'pedidos' | 'recebimento' | 'chamada' | 'livres' | 'contagens'

const SIM_NAO: [string, string][] = [
  ['true', 'Sim'],
  ['false', 'Não'],
]

const SECOES: Record<SecaoDeParametros, { titulo: string; descricao: string; campos: Campo[] }> = {
  pedidos: {
    titulo: 'Quando cada pedido começa a ser separado',
    descricao: 'A venda no ato começa sempre ao receber o pagamento.',
    campos: [
      { chave: 'inicioRetirada', rotulo: 'Retirada', opcoes: [['cliente_chegar', 'Quando o cliente chegar'], ['pagamento', 'Logo após o pagamento']] },
      { chave: 'inicioEntrega', rotulo: 'Entrega', opcoes: [['no_dia', 'No dia da entrega'], ['dia_antes', 'Um dia antes']] },
      { chave: 'horaEntrega', rotulo: 'Horário em que as entregas entram na separação', hora: true, ajuda: 'O sistema também monta as cargas neste horário.' },
      { chave: 'inicioEncomenda', rotulo: 'Encomenda para retirar', opcoes: [['cliente_chegar', 'Quando o cliente chegar'], ['mercadoria_chegar', 'Assim que a mercadoria chegar']], ajuda: 'A encomenda com frete vira entrega: o vendedor combina a data quando a mercadoria chega.' },
      { chave: 'conferirCarregamento', rotulo: 'Conferir os volumes ao carregar o veículo', opcoes: SIM_NAO },
      { chave: 'comprovanteEntrega', rotulo: 'Comprovante da entrega', opcoes: [['nome_foto', 'Nome de quem recebeu e foto'], ['nome', 'Só o nome de quem recebeu']] },
    ],
  },
  recebimento: {
    titulo: 'Recebimento e guarda',
    descricao: 'Para onde vai o que chega e quando o painel avisa que algo parou.',
    campos: [
      { chave: 'destinoEncomenda', rotulo: 'Mercadoria de encomenda que chega', opcoes: [['expedicao', 'Vai direto para a expedição'], ['endereco', 'Vai para o endereço normal']], ajuda: 'Direto para a expedição usa a área de expedição do local, que já vem pronta em Endereços.' },
      { chave: 'alertaContagemHoras', rotulo: 'Avisar quando uma nota ficar sem contar por mais de', unidade: 'horas' },
      { chave: 'alertaGuardaHoras', rotulo: 'Avisar quando uma guarda ficar parada por mais de', unidade: 'horas' },
    ],
  },
  chamada: {
    titulo: 'Como o sistema chama',
    descricao: 'Vale para o depósito, o balcão, o escritório e os motoristas.',
    campos: [
      { chave: 'entradaNaChamada', rotulo: 'A pessoa entra na chamada', opcoes: [['ponto', 'Ao bater o ponto'], ['botao', 'Ao apertar “Ficar disponível”']] },
      { chave: 'prazoAceitarSeg', rotulo: 'Tempo para aceitar antes de chamar outra pessoa', unidade: 'segundos' },
      { chave: 'avisarSupervisorMin', rotulo: 'Avisar o supervisor se ninguém aceitar em', unidade: 'minutos' },
      { chave: 'repetirEscritorioMin', rotulo: 'Chamar o escritório de novo depois de', unidade: 'minutos' },
      { chave: 'quemEntregaNoBalcao', rotulo: 'Quem entrega ao cliente no balcão', opcoes: [['atendente', 'O atendente do cargo'], ['separador', 'Quem separou o pedido']] },
    ],
  },
  livres: {
    titulo: 'Tarefas livres',
    descricao: 'Trabalhos como “Limpar o piso do galpão”. A prioridade é sempre baixa. O cadastro fica em Painel › Tarefas livres.',
    campos: [
      { chave: 'envioTarefaLivre', rotulo: 'Quando enviar', opcoes: [['todos_livres', 'Quando a equipe toda estiver livre'], ['pessoa_livre', 'Quando uma pessoa estiver livre e a fila vazia']] },
      { chave: 'esperaTarefaLivreMin', rotulo: 'Esperar sem trabalho antes de enviar', unidade: 'minutos' },
      { chave: 'trabalhoDuranteTarefaLivre', rotulo: 'Se chegar trabalho durante a tarefa', opcoes: [['pausar', 'Pausar e voltar depois'], ['terminar', 'Deixar terminar']] },
    ],
  },
  contagens: {
    titulo: 'Contagens vencidas',
    descricao: 'Quando o prazo de contar um endereço vence.',
    campos: [{ chave: 'geracaoDeContagens', rotulo: 'Criar as contagens', opcoes: [['automatica', 'Sozinho, todo dia'], ['botao', 'Só pelo botão em Inventário']] }],
  },
}

export function PainelParametrosLogistica({ secao, podeAlterar }: { secao: SecaoDeParametros; podeAlterar: boolean }) {
  const { titulo, descricao, campos } = SECOES[secao]
  const [valores, setValores] = useState<Record<string, string> | null>(null)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [salvando, setSalvando] = useState(false)

  const receber = (p: ParametrosLogistica) => setValores(Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)])))

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<{ parametros: ParametrosLogistica }>('/parametros-logistica')
      receber(data.parametros)
      setErro('')
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível carregar os parâmetros.'))
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  async function salvar(e: FormEvent) {
    e.preventDefault()
    if (!valores) return
    setSalvando(true)
    setErro('')
    setMensagem('')
    try {
      const corpo = Object.fromEntries(campos.map((c) => [c.chave, c.opcoes === SIM_NAO ? valores[c.chave] === 'true' : c.unidade ? valores[c.chave].trim() : valores[c.chave]]))
      const { data } = await clienteHttp.put<{ parametros: ParametrosLogistica }>('/parametros-logistica', corpo)
      receber(data.parametros)
      setMensagem('Salvo. O sistema já está usando.')
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível salvar.'))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <CardPadrao titulo={titulo} descricao={descricao}>
      <form onSubmit={(e) => void salvar(e)} className="space-y-4">
        {!valores && !erro ? <p className="text-sm text-muted-foreground">Carregando…</p> : null}
        {valores ? (
          <fieldset disabled={!podeAlterar || salvando} className="grid gap-4 sm:grid-cols-2">
            <legend className="sr-only">{titulo}</legend>
            {campos.map((c) => {
              const id = `parametro-${c.chave}`
              const limite = c.unidade ? LIMITES_PARAMETROS_LOGISTICA[c.chave as keyof typeof LIMITES_PARAMETROS_LOGISTICA] : null
              const mudar = (v: string) => {
                setValores({ ...valores, [c.chave]: v })
                setMensagem('')
              }
              return (
                <div key={c.chave} className="space-y-1">
                  <label htmlFor={id} className="block text-sm font-medium">
                    {c.rotulo}
                    {c.unidade ? ` (${c.unidade})` : ''}
                  </label>
                  {c.opcoes ? (
                    <select id={id} name={id} className={classesCampo} value={valores[c.chave]} onChange={(e) => mudar(e.target.value)}>
                      {c.opcoes.map(([valor, rotulo]) => (
                        <option key={valor} value={valor}>
                          {rotulo}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input id={id} name={id} type={c.hora ? 'time' : 'text'} inputMode={c.hora ? undefined : 'numeric'} className={classesCampo} value={valores[c.chave]} onChange={(e) => mudar(e.target.value)} />
                  )}
                  {limite ? (
                    <p className="text-xs text-muted-foreground">
                      De {limite.min} a {limite.max}.
                    </p>
                  ) : null}
                  {c.ajuda ? <p className="text-xs text-muted-foreground">{c.ajuda}</p> : null}
                </div>
              )
            })}
          </fieldset>
        ) : null}
        {erro ? (
          <p role="alert" className="text-sm text-destructive">
            {erro}
          </p>
        ) : null}
        {mensagem ? (
          <p role="status" className="text-sm text-emerald-700">
            {mensagem}
          </p>
        ) : null}
        {podeAlterar && valores ? (
          <BotaoPrimario type="submit" disabled={salvando}>
            {salvando ? 'Salvando...' : `Salvar ${titulo.toLowerCase()}`}
          </BotaoPrimario>
        ) : null}
      </form>
    </CardPadrao>
  )
}
