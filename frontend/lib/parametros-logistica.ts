/**
 * Parâmetros da logística (Configurações › Logística): quando o trabalho começa e quem o sistema chama.
 *
 * Aqui fica só o que não tinha lugar. Continuam onde estavam: metas e conferência (missões de separação),
 * interrupção e espera por tarefa (regras da convocação) e os dias da contagem cíclica (inventário cíclico).
 * O que não foi gravado vale o padrão.
 */
export type InicioRetirada = 'cliente_chegar' | 'pagamento'
export type InicioEntrega = 'no_dia' | 'dia_antes'
export type InicioEncomenda = 'cliente_chegar' | 'mercadoria_chegar'
export type ComprovanteEntrega = 'nome_foto' | 'nome'
export type DestinoEncomenda = 'expedicao' | 'endereco'
export type EntradaNaChamada = 'ponto' | 'botao'
export type QuemEntregaNoBalcao = 'atendente' | 'separador'
export type EnvioTarefaLivre = 'todos_livres' | 'pessoa_livre'
export type TrabalhoDuranteTarefaLivre = 'pausar' | 'terminar'
export type GeracaoDeContagens = 'automatica' | 'botao'

export type ParametrosLogistica = {
  inicioRetirada: InicioRetirada
  inicioEntrega: InicioEntrega
  /** Hora local (HH:MM) em que as entregas entram na separação. */
  horaEntrega: string
  inicioEncomenda: InicioEncomenda
  conferirCarregamento: boolean
  comprovanteEntrega: ComprovanteEntrega
  destinoEncomenda: DestinoEncomenda
  alertaContagemHoras: number
  alertaGuardaHoras: number
  entradaNaChamada: EntradaNaChamada
  prazoAceitarSeg: number
  avisarSupervisorMin: number
  repetirEscritorioMin: number
  quemEntregaNoBalcao: QuemEntregaNoBalcao
  envioTarefaLivre: EnvioTarefaLivre
  esperaTarefaLivreMin: number
  trabalhoDuranteTarefaLivre: TrabalhoDuranteTarefaLivre
  geracaoDeContagens: GeracaoDeContagens
}

export const PARAMETROS_LOGISTICA_PADRAO: ParametrosLogistica = {
  inicioRetirada: 'cliente_chegar',
  inicioEntrega: 'no_dia',
  horaEntrega: '06:00',
  inicioEncomenda: 'cliente_chegar',
  conferirCarregamento: true,
  comprovanteEntrega: 'nome_foto',
  destinoEncomenda: 'expedicao',
  alertaContagemHoras: 4,
  alertaGuardaHoras: 4,
  entradaNaChamada: 'ponto',
  prazoAceitarSeg: 60,
  avisarSupervisorMin: 5,
  repetirEscritorioMin: 30,
  quemEntregaNoBalcao: 'atendente',
  envioTarefaLivre: 'todos_livres',
  esperaTarefaLivreMin: 5,
  trabalhoDuranteTarefaLivre: 'pausar',
  geracaoDeContagens: 'automatica',
}

type Chave = keyof ParametrosLogistica

const OPCOES: Partial<Record<Chave, { nome: string; valores: readonly string[] }>> = {
  inicioRetirada: { nome: 'Início da separação da retirada', valores: ['cliente_chegar', 'pagamento'] },
  inicioEntrega: { nome: 'Início da separação da entrega', valores: ['no_dia', 'dia_antes'] },
  inicioEncomenda: { nome: 'Início da separação da encomenda', valores: ['cliente_chegar', 'mercadoria_chegar'] },
  comprovanteEntrega: { nome: 'Comprovante da entrega', valores: ['nome_foto', 'nome'] },
  destinoEncomenda: { nome: 'Destino da mercadoria de encomenda', valores: ['expedicao', 'endereco'] },
  entradaNaChamada: { nome: 'Quando a pessoa entra na chamada', valores: ['ponto', 'botao'] },
  quemEntregaNoBalcao: { nome: 'Quem entrega no balcão', valores: ['atendente', 'separador'] },
  envioTarefaLivre: { nome: 'Quando enviar a tarefa livre', valores: ['todos_livres', 'pessoa_livre'] },
  trabalhoDuranteTarefaLivre: { nome: 'Trabalho que chega durante a tarefa livre', valores: ['pausar', 'terminar'] },
  geracaoDeContagens: { nome: 'Geração das contagens vencidas', valores: ['automatica', 'botao'] },
}

export const LIMITES_PARAMETROS_LOGISTICA = {
  alertaContagemHoras: { nome: 'Alerta de nota sem contar (horas)', min: 1, max: 240 },
  alertaGuardaHoras: { nome: 'Alerta de guarda parada (horas)', min: 1, max: 240 },
  prazoAceitarSeg: { nome: 'Prazo para aceitar (segundos)', min: 15, max: 600 },
  avisarSupervisorMin: { nome: 'Avisar o supervisor após (minutos)', min: 1, max: 240 },
  repetirEscritorioMin: { nome: 'Chamar o escritório de novo após (minutos)', min: 5, max: 480 },
  esperaTarefaLivreMin: { nome: 'Espera para enviar a tarefa livre (minutos)', min: 0, max: 240 },
} as const satisfies Partial<Record<Chave, { nome: string; min: number; max: number }>>

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/

/** Confere só os campos enviados; os outros ficam como estão em `base`. */
export function validarParametrosLogistica(
  entrada: Record<string, unknown>,
  base: ParametrosLogistica = PARAMETROS_LOGISTICA_PADRAO
): { parametros: ParametrosLogistica } | { erro: string } {
  const novo: Record<string, unknown> = { ...base }
  for (const [chave, { nome, valores }] of Object.entries(OPCOES)) {
    if (!(chave in entrada)) continue
    if (!valores.includes(String(entrada[chave]))) return { erro: `${nome}: escolha uma das opções.` }
    novo[chave] = entrada[chave]
  }
  for (const [chave, { nome, min, max }] of Object.entries(LIMITES_PARAMETROS_LOGISTICA)) {
    if (!(chave in entrada)) continue
    const bruto = entrada[chave]
    const valor = bruto === '' || bruto == null ? NaN : Number(bruto)
    if (!Number.isInteger(valor) || valor < min || valor > max) return { erro: `${nome}: informe um número inteiro de ${min} a ${max}.` }
    novo[chave] = valor
  }
  if ('horaEntrega' in entrada) {
    if (!HORA.test(String(entrada.horaEntrega))) return { erro: 'Horário da separação das entregas: informe no formato 06:00.' }
    novo.horaEntrega = entrada.horaEntrega
  }
  if ('conferirCarregamento' in entrada) {
    if (typeof entrada.conferirCarregamento !== 'boolean') return { erro: 'Conferir volumes ao carregar: escolha sim ou não.' }
    novo.conferirCarregamento = entrada.conferirCarregamento
  }
  return { parametros: novo as ParametrosLogistica }
}

/** O que está gravado, campo a campo: um valor estragado volta ao padrão sem derrubar os outros. */
export function normalizarParametrosLogistica(bruto: unknown): ParametrosLogistica {
  let atual = PARAMETROS_LOGISTICA_PADRAO
  if (!bruto || typeof bruto !== 'object') return atual
  for (const [chave, valor] of Object.entries(bruto)) {
    const r = validarParametrosLogistica({ [chave]: valor }, atual)
    if ('parametros' in r) atual = r.parametros
  }
  return atual
}

const diaLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/**
 * Último dia de entrega que já pode ser separado agora (AAAA-MM-DD), pelo horário e pela
 * antecedência escolhidos. Entrega marcada até este dia entra na separação; a de depois espera.
 */
export function entregasLiberadasAte(p: ParametrosLogistica, agora: Date): string {
  const hora = `${String(agora.getHours()).padStart(2, '0')}:${String(agora.getMinutes()).padStart(2, '0')}`
  const dias = (p.inicioEntrega === 'dia_antes' ? 1 : 0) - (hora < p.horaEntrega ? 1 : 0)
  return diaLocal(new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() + dias, 12))
}
