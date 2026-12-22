'use client'

/**
 * Aprovações pendentes — só o Administrador. Lista os contratados cuja contratação o RH
 * já aprovou. Ao aprovar, o contratado passa a entrar com o CPF e a senha que criou e o
 * contrato de trabalho é gerado na ZapSign para assinatura (colaborador e empresa).
 * Ao recusar, continua funcionário, sem acesso.
 */
import { useCallback, useEffect, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { AreaTexto, Aviso, dataBr, mensagemDeErroApi } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import { mascaraCpf } from '@/lib/documentos'
import { formatarMoeda } from '@/lib/rh/folha'
import { EVENTO_APROVACOES } from '@/components/layout/botao-aprovacoes-pendentes'

type Aprovacao = {
  funcionarioId: string
  nome: string
  cpf: string
  cargo: string
  cargoAdministrador: boolean
  jornada: string
  jornadaResumo: string
  salario: number | null
  salarioOrigem: string
  /** Vale-transporte aprovado pelo RH na contratação. */
  valeTransporte?: { usa: boolean; custoDia?: number | null; trajeto?: string; motivoAjuste?: string }
  dataAdmissao: string
  empresas: string[]
  observacao: string
  observacoesAdmissao: string
  solicitadoPor: string
  solicitadoEm: string
}

type Signatario = { nome: string; email: string; status: string; linkAssinatura: string; assinadoEm: string | null }

type Contrato = {
  status: 'enviado' | 'assinado' | 'recusado' | 'expirado' | 'excluido' | 'erro'
  zapsignToken?: string
  sandbox?: boolean
  signatarios?: Signatario[]
  erro?: string
  geradoEm: string
  geradoPor: string
  atualizadoEm?: string
}

type ItemContrato = { funcionarioId: string; nome: string; cargo: string; contrato: Contrato }

const ROTULO_SIGNATARIO: Record<string, string> = { new: 'ainda não abriu', 'link-opened': 'abriu o link', signed: 'assinou', refused: 'recusou' }

/** O que foi enviado não vale mais: dá para gerar outro. */
const SEM_VALIDADE: Partial<Record<Contrato['status'], string>> = {
  recusado: 'Assinatura recusada',
  expirado: 'Prazo de assinatura vencido',
  excluido: 'Documento não existe mais na ZapSign (excluído)',
}

function situacaoContrato(c: Contrato): string {
  if (c.status === 'erro') return `Não foi gerado: ${c.erro ?? 'erro desconhecido'}`
  if (c.status === 'assinado') return 'Assinado por todos'
  return SEM_VALIDADE[c.status] ?? 'Aguardando assinatura'
}

function Conteudo() {
  const [lista, setLista] = useState<Aprovacao[] | null>(null)
  const [contratos, setContratos] = useState<ItemContrato[]>([])
  const [mensagem, setMensagem] = useState<{ tipo: 'sucesso' | 'erro' | 'alerta'; texto: string } | null>(null)
  const [recusando, setRecusando] = useState<string | null>(null)
  const [motivo, setMotivo] = useState('')
  const [ocupado, setOcupado] = useState(false)

  const carregar = useCallback(async () => {
    try {
      const [{ data }, rc] = await Promise.all([
        clienteHttp.get<{ aprovacoes: Aprovacao[] }>('/aprovacoes-pendentes'),
        clienteHttp.get<{ contratos: ItemContrato[] }>('/aprovacoes-pendentes/contratos'),
      ])
      setLista(data.aprovacoes)
      setContratos(rc.data.contratos ?? [])
    } catch (e) {
      setLista([])
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível carregar as aprovações.') })
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  async function decidir(a: Aprovacao, acao: 'aprovar' | 'recusar') {
    if (acao === 'recusar' && !motivo.trim()) return setMensagem({ tipo: 'erro', texto: 'Informe o motivo da recusa.' })
    setOcupado(true)
    setMensagem(null)
    try {
      const { data } = await clienteHttp.post<{ contrato: Contrato | null }>(
        `/aprovacoes-pendentes/${a.funcionarioId}/${acao}`,
        acao === 'recusar' ? { motivo: motivo.trim() } : {}
      )
      if (acao === 'recusar') {
        setMensagem({ tipo: 'sucesso', texto: `Acesso de ${a.nome} recusado. Continua funcionário, sem acesso ao sistema.` })
      } else if (data.contrato?.status === 'erro') {
        setMensagem({
          tipo: 'alerta',
          texto: `Acesso de ${a.nome} aprovado, mas o contrato de trabalho não foi gerado: ${data.contrato.erro} Corrija e use “Gerar de novo” em Contratos de trabalho, abaixo.`,
        })
      } else {
        setMensagem({
          tipo: 'sucesso',
          texto: `Acesso de ${a.nome} aprovado. O contrato de trabalho foi enviado para assinatura na ZapSign (veja os links em Contratos de trabalho, abaixo).`,
        })
      }
      setRecusando(null)
      setMotivo('')
      window.dispatchEvent(new Event(EVENTO_APROVACOES))
      await carregar()
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível registrar a decisão.') })
    } finally {
      setOcupado(false)
    }
  }

  async function acaoContrato(item: ItemContrato, acao: 'gerar' | 'atualizar') {
    setOcupado(true)
    setMensagem(null)
    try {
      const { data } = await clienteHttp.post<{ contrato: Contrato }>(
        `/aprovacoes-pendentes/${item.funcionarioId}/contrato${acao === 'atualizar' ? '/atualizar' : ''}`
      )
      setMensagem(
        data.contrato.status === 'erro'
          ? { tipo: 'erro', texto: `Contrato de ${item.nome} não foi gerado: ${data.contrato.erro}` }
          : { tipo: SEM_VALIDADE[data.contrato.status] ? 'alerta' : 'sucesso', texto: `Contrato de ${item.nome}: ${situacaoContrato(data.contrato).toLowerCase()}.` }
      )
      await carregar()
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível falar com a ZapSign.') })
    } finally {
      setOcupado(false)
    }
  }

  return (
    <div className="space-y-4">
      <CardPadrao titulo="Aprovações pendentes" descricao="Contratações aprovadas pelo RH. Ao aprovar, o acesso é liberado e o contrato de trabalho vai para assinatura na ZapSign.">
        <div className="space-y-4">
          {mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}
          {lista === null && <p className="text-sm text-muted-foreground">Carregando...</p>}
          {lista?.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma aprovação pendente.</p>}
          {lista?.map((a) => (
            <section key={a.funcionarioId} aria-labelledby={`aprovacao-${a.funcionarioId}`} className="space-y-3 rounded-md border border-border p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id={`aprovacao-${a.funcionarioId}`} className="text-base font-semibold">
                  Contratação de {a.nome}
                </h2>
                <p className="text-xs text-muted-foreground">
                  Aprovada pelo RH por {a.solicitadoPor} em {new Date(a.solicitadoEm).toLocaleString('pt-BR')}
                </p>
              </div>
              <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
                <dt className="text-muted-foreground">Colaborador</dt>
                <dd className="font-medium">
                  {a.nome} · CPF {mascaraCpf(a.cpf)}
                </dd>
                <dt className="text-muted-foreground">Cargo</dt>
                <dd className="font-medium">{a.cargo || '—'}</dd>
                <dt className="text-muted-foreground">Salário</dt>
                <dd>
                  {a.salario ? <span className="font-medium">{formatarMoeda(a.salario)}</span> : <span className="text-destructive">Sem salário definido</span>}
                  <span className="block text-xs text-muted-foreground">{a.salarioOrigem}</span>
                </dd>
                <dt className="text-muted-foreground">Jornada</dt>
                <dd>
                  {a.jornada || 'Não definida'}
                  {a.jornadaResumo && <span className="block text-xs text-muted-foreground">{a.jornadaResumo}</span>}
                </dd>
                <dt className="text-muted-foreground">Vale-transporte</dt>
                <dd>
                  {!a.valeTransporte?.usa ? (
                    'Não usa'
                  ) : a.valeTransporte.custoDia != null ? (
                    <>
                      <span className="font-medium">{formatarMoeda(a.valeTransporte.custoDia)} por dia</span>
                      <span className="block text-xs text-muted-foreground">Trajeto aprovado pelo RH: {a.valeTransporte.trajeto}</span>
                      {a.valeTransporte.motivoAjuste && (
                        <span className="block text-xs text-muted-foreground">Ajustado pelo RH: {a.valeTransporte.motivoAjuste}</span>
                      )}
                    </>
                  ) : (
                    <span className="text-destructive">Usa, mas sem trajeto aprovado</span>
                  )}
                </dd>
                <dt className="text-muted-foreground">Data de admissão</dt>
                <dd>{dataBr(a.dataAdmissao)}</dd>
                <dt className="text-muted-foreground">Empresa</dt>
                <dd>{a.empresas.join(', ') || '—'}</dd>
                <dt className="text-muted-foreground">Observação do RH</dt>
                <dd>{a.observacao || 'Nenhuma'}</dd>
                {a.observacoesAdmissao && (
                  <>
                    <dt className="text-muted-foreground">Observações da admissão</dt>
                    <dd>{a.observacoesAdmissao}</dd>
                  </>
                )}
              </dl>
              {a.cargoAdministrador && (
                <Aviso tipo="alerta">Atenção: o cargo {a.cargo} é de Administrador. Ao aprovar, esta pessoa terá acesso total ao sistema.</Aviso>
              )}
              {!a.salario && (
                <Aviso tipo="alerta">
                  Sem salário, o contrato não é gerado. Cadastre a regra de salário do cargo (Pessoas › Salários) antes de aprovar.
                </Aviso>
              )}
              {recusando === a.funcionarioId ? (
                <div className="space-y-2">
                  <AreaTexto rotulo="Motivo da recusa (obrigatório)" name={`motivo-recusa-${a.funcionarioId}`} valor={motivo} aoMudar={setMotivo} />
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" className="text-destructive" name={`confirmar-recusa-${a.funcionarioId}`} onClick={() => void decidir(a, 'recusar')} disabled={ocupado}>
                      Confirmar recusa
                    </Button>
                    <Button type="button" variant="outline" name={`cancelar-recusa-${a.funcionarioId}`} onClick={() => setRecusando(null)} disabled={ocupado}>
                      Voltar
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <BotaoPrimario type="button" name={`aprovar-acesso-${a.funcionarioId}`} onClick={() => void decidir(a, 'aprovar')} disabled={ocupado}>
                    {ocupado ? 'Enviando...' : 'Aprovar e enviar contrato para assinatura'}
                  </BotaoPrimario>
                  <Button
                    type="button"
                    variant="outline"
                    name={`recusar-acesso-${a.funcionarioId}`}
                    onClick={() => {
                      setRecusando(a.funcionarioId)
                      setMotivo('')
                    }}
                    disabled={ocupado}
                  >
                    Recusar acesso
                  </Button>
                </div>
              )}
            </section>
          ))}
        </div>
      </CardPadrao>

      <CardPadrao titulo="Contratos de trabalho" descricao="Contratos gerados na ZapSign ao aprovar. Cada pessoa assina pelo seu link (a ZapSign também envia por e-mail).">
        {contratos.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum contrato gerado ainda.</p>
        ) : (
          <ul className="space-y-3">
            {contratos.map((item) => (
              <li key={item.funcionarioId} className="space-y-2 rounded-md border border-border p-3 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-medium">
                    {item.nome} <span className="text-muted-foreground">· {item.cargo}</span>
                  </p>
                  <p
                    className={
                      item.contrato.status === 'erro' || SEM_VALIDADE[item.contrato.status]
                        ? 'text-destructive'
                        : item.contrato.status === 'assinado'
                          ? 'font-medium text-emerald-700 dark:text-emerald-400'
                          : 'font-medium text-amber-700 dark:text-amber-400'
                    }
                  >
                    {situacaoContrato(item.contrato)}
                  </p>
                </div>
                <p className="text-xs text-muted-foreground">
                  Gerado em {new Date(item.contrato.geradoEm).toLocaleString('pt-BR')} por {item.contrato.geradoPor}
                  {item.contrato.atualizadoEm ? ` · situação atualizada em ${new Date(item.contrato.atualizadoEm).toLocaleString('pt-BR')}` : ''}
                  {item.contrato.sandbox ? ' · ZapSign em modo de teste (sem validade jurídica)' : ''}
                </p>
                {item.contrato.signatarios?.length ? (
                  <ul className="space-y-1">
                    {item.contrato.signatarios.map((s) => (
                      <li key={`${item.funcionarioId}-${s.nome}`} className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          {s.nome}: <strong>{ROTULO_SIGNATARIO[s.status] ?? s.status}</strong>
                          {s.email ? <span className="text-muted-foreground"> · {s.email}</span> : ''}
                        </span>
                        {s.linkAssinatura && s.status !== 'signed' && !SEM_VALIDADE[item.contrato.status] && (
                          <a href={s.linkAssinatura} target="_blank" rel="noopener noreferrer" className="text-primary underline">
                            Link de assinatura de {s.nome}
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  {(item.contrato.status === 'erro' || SEM_VALIDADE[item.contrato.status]) && (
                    <Button type="button" size="sm" variant="outline" name={`gerar-contrato-${item.funcionarioId}`} onClick={() => void acaoContrato(item, 'gerar')} disabled={ocupado}>
                      {item.contrato.status === 'erro' ? 'Gerar de novo' : 'Gerar outro contrato'}
                    </Button>
                  )}
                  {item.contrato.status !== 'erro' && item.contrato.status !== 'assinado' && (
                    <Button type="button" size="sm" variant="outline" name={`atualizar-contrato-${item.funcionarioId}`} onClick={() => void acaoContrato(item, 'atualizar')} disabled={ocupado}>
                      Atualizar situação
                    </Button>
                  )}
                </div>
                {item.contrato.status === 'enviado' && (
                  <p className="text-xs text-muted-foreground">
                    Enviou com dado ou e-mail errado? Exclua o documento na ZapSign, corrija o cadastro e clique em “Atualizar situação”: aparece o botão para gerar outro.
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardPadrao>
    </div>
  )
}

export default function PaginaAprovacoesPendentes() {
  return (
    <ProtegerRota somenteAdmin>
      <Conteudo />
    </ProtegerRota>
  )
}
