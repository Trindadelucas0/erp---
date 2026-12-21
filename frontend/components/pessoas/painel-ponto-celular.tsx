'use client'

/**
 * Controle de ponto › Ponto pelo celular: o RH gera o link de ativação de cada colaborador,
 * vê os aparelhos ativos (e remove quando o celular é trocado ou perdido) e confere onde
 * cada marcação pelo celular foi feita. O lugar é só um aviso: a marcação nunca é recusada.
 */
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, dataBr, mensagemDeErroApi } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import type { Funcionario } from '@/lib/funcionarios'
import type { LocalMarcacao, SituacaoLocal } from '@/lib/rh/rep-p'
import type { LiberacoesPonto } from '@/hooks/use-liberacoes-ponto'
import { SoConsulta } from '@/components/pessoas/painel-portaria-671'

type Aparelho = { id: string; funcionarioId: string; nome: string; ativadoEm: string; ultimoUsoEm: string | null }
type Pendente = { id: string; funcionarioId: string; validoAte: string; criadoPor: string }
type Lista = { permitido: boolean; aparelhos: Aparelho[]; ativacoes: Pendente[] }
type LinkGerado = { funcionarioId: string; link: string; validoAte: string }
type MarcacaoCelular = { nsr: number; funcionarioId: string; data: string; hora: string; metodo: string; local?: LocalMarcacao | null; situacaoLocal?: SituacaoLocal }

const dataHora = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—')

function ultimoDiaDoMes(competencia: string): string {
  const [ano, mes] = competencia.split('-').map(Number)
  return `${competencia}-${String(new Date(ano, mes, 0).getDate()).padStart(2, '0')}`
}

export function PainelPontoCelular({ funcionarios, competencia, permitido, pode }: { funcionarios: Funcionario[]; competencia: string; permitido: boolean; pode: LiberacoesPonto }) {
  const [lista, setLista] = useState<Lista | null>(null)
  const [marcacoes, setMarcacoes] = useState<MarcacaoCelular[]>([])
  const [funcionarioId, setFuncionarioId] = useState('')
  const [gerado, setGerado] = useState<LinkGerado | null>(null)
  const [mensagem, setMensagem] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [semHttps, setSemHttps] = useState(false)

  useEffect(() => {
    setSemHttps(window.location.protocol !== 'https:' && window.location.hostname !== 'localhost')
  }, [])

  const carregar = useCallback(async () => {
    try {
      const [aparelhos, doMes] = await Promise.all([
        clienteHttp.get<Lista>('/ponto/celulares'),
        clienteHttp.get<{ marcacoes: MarcacaoCelular[]; localOculto?: boolean }>(`/ponto/marcacoes?inicio=${competencia}-01&fim=${ultimoDiaDoMes(competencia)}`),
      ])
      setLista(aparelhos.data)
      setMarcacoes((doMes.data.marcacoes ?? []).filter((m) => m.metodo === 'celular').sort((a, b) => b.nsr - a.nsr))
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível carregar os celulares do ponto.') })
    }
  }, [competencia])

  useEffect(() => {
    void carregar()
  }, [carregar])

  const nomeDe = (id: string) => funcionarios.find((f) => f.id === id)?.nome ?? 'Colaborador removido'

  async function gerarLink() {
    setMensagem(null)
    setGerado(null)
    if (!funcionarioId) return setMensagem({ tipo: 'erro', texto: 'Escolha o colaborador.' })
    setOcupado(true)
    try {
      const { data } = await clienteHttp.post<{ tokenAtivacao: string; enderecoDoSistema: string; validoAte: string }>('/ponto/celulares/ativacoes', { funcionarioId })
      setGerado({ funcionarioId, link: `${data.enderecoDoSistema}/ponto-celular?ativar=${data.tokenAtivacao}`, validoAte: data.validoAte })
      await carregar()
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível gerar o link.') })
    } finally {
      setOcupado(false)
    }
  }

  async function copiarLink() {
    if (!gerado) return
    try {
      await navigator.clipboard.writeText(gerado.link)
      setMensagem({ tipo: 'sucesso', texto: 'Link copiado. Envie só para o próprio colaborador.' })
    } catch {
      setMensagem({ tipo: 'erro', texto: 'Não foi possível copiar sozinho. Selecione o link no campo e copie.' })
    }
  }

  async function remover(caminho: string, pergunta: string) {
    if (!window.confirm(pergunta)) return
    setMensagem(null)
    try {
      await clienteHttp.delete(caminho)
      await carregar()
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível remover.') })
    }
  }

  const textoWhatsApp = gerado
    ? `Olá! Este é o seu link para ativar o ponto pelo celular. Abra no seu aparelho e confirme o seu CPF. Vale até ${dataHora(gerado.validoAte)} e só para você: ${gerado.link}`
    : ''

  return (
    <section aria-labelledby="titulo-ponto-celular" className="space-y-6">
      <div className="space-y-1">
        <h2 id="titulo-ponto-celular" className="text-base font-semibold">
          Ponto pelo celular
        </h2>
        <p className="text-sm">
          Situação: <strong>{permitido ? 'ligado' : 'desligado'}</strong>
          {!permitido && ' — marque “Celular do próprio colaborador” na aba Configuração e salve.'}
        </p>
        <p className="text-xs text-muted-foreground">
          O colaborador marca pelo próprio aparelho, confirmando com a digital, o rosto ou o bloqueio de tela. A biometria não sai do celular: o sistema guarda só uma chave do
          aparelho. A localização é registrada no instante da marcação, se o colaborador permitir. Página de marcação: /ponto-celular.
        </p>
      </div>

      {semHttps && (
        <Aviso tipo="alerta">
          Este endereço não é seguro (https). O celular só aceita a confirmação por digital, rosto ou bloqueio de tela em endereço https: gere os links com o sistema aberto pelo
          endereço da internet.
        </Aviso>
      )}
      {mensagem && <Aviso tipo={mensagem.tipo === 'erro' ? 'erro' : 'sucesso'}>{mensagem.texto}</Aviso>}

      <section aria-labelledby="titulo-link-celular" className="space-y-3 rounded-md border border-border p-4">
      <h3 id="titulo-link-celular" className="text-sm font-semibold">
        Ativar o celular de um colaborador
      </h3>
      {!pode.celularLink && <SoConsulta>gerar link de ativação</SoConsulta>}
      {pode.celularLink && (
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[min(16rem,100%)] flex-1 space-y-1">
          <label htmlFor="celular-colaborador" className="text-sm font-medium">
            Colaborador que vai ativar o celular
          </label>
          <select id="celular-colaborador" name="celular-colaborador" className={classesCampo} value={funcionarioId} onChange={(e) => setFuncionarioId(e.target.value)}>
            <option value="">Escolha o colaborador</option>
            {funcionarios.map((f) => (
              <option key={f.id} value={f.id}>
                {f.nome}
              </option>
            ))}
          </select>
        </div>
        <BotaoPrimario type="button" name="gerar-link-celular" onClick={() => void gerarLink()} disabled={ocupado || !permitido}>
          {ocupado ? 'Gerando...' : 'Gerar link de ativação'}
        </BotaoPrimario>
      </div>
      )}

      {gerado && (
        <div className="space-y-2 rounded-md border border-border p-3">
          <label htmlFor="celular-link" className="text-sm font-medium">
            Link de ativação de {nomeDe(gerado.funcionarioId)} (vale até {dataHora(gerado.validoAte)})
          </label>
          <input id="celular-link" name="celular-link" readOnly className={classesCampo} value={gerado.link} onFocus={(e) => e.target.select()} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" name="copiar-link-celular" onClick={() => void copiarLink()}>
              Copiar link
            </Button>
            <Button asChild variant="outline">
              <a href={`https://wa.me/?text=${encodeURIComponent(textoWhatsApp)}`} target="_blank" rel="noreferrer">
                Enviar pelo WhatsApp
              </a>
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            O link aparece só agora e vale para um aparelho. Ao abrir, o colaborador confirma o CPF e aceita o termo de uso. Gerar outro link para a mesma pessoa cancela este.
          </p>
        </div>
      )}
      </section>

      {!pode.celularRemover && (lista?.aparelhos.length ?? 0) > 0 && <SoConsulta>remover aparelho</SoConsulta>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="pb-1 text-left text-sm font-medium">Aparelhos ativos e links aguardando ativação</caption>
          <thead>
            <tr className="border-b border-border text-left">
              <th className="px-2 py-2 font-medium">Colaborador</th>
              <th className="px-2 py-2 font-medium">Aparelho</th>
              <th className="px-2 py-2 font-medium">Situação</th>
              <th className="px-2 py-2 font-medium">Último uso</th>
              <th className="px-2 py-2 font-medium">Ações</th>
            </tr>
          </thead>
          <tbody>
            {lista && lista.aparelhos.length === 0 && lista.ativacoes.length === 0 && (
              <tr>
                <td colSpan={5} className="px-2 py-4 text-center text-muted-foreground">
                  Nenhum celular ativado.
                </td>
              </tr>
            )}
            {lista?.aparelhos.map((a) => (
              <tr key={a.id} className="border-b border-border">
                <td className="px-2 py-2">{nomeDe(a.funcionarioId)}</td>
                <td className="px-2 py-2">{a.nome}</td>
                <td className="px-2 py-2">Ativo desde {dataHora(a.ativadoEm)}</td>
                <td className="px-2 py-2">{a.ultimoUsoEm ? dataHora(a.ultimoUsoEm) : 'Ainda não usou'}</td>
                <td className="px-2 py-2">
                  {!pode.celularRemover && '—'}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className={pode.celularRemover ? undefined : 'hidden'}
                    name={`remover-celular-${a.id}`}
                    onClick={() => void remover(`/ponto/celulares/${a.id}`, `Remover o aparelho "${a.nome}" de ${nomeDe(a.funcionarioId)}? Ele(a) precisará de um novo link para marcar pelo celular.`)}
                  >
                    Remover aparelho
                  </Button>
                </td>
              </tr>
            ))}
            {lista?.ativacoes.map((p) => (
              <tr key={p.id} className="border-b border-border">
                <td className="px-2 py-2">{nomeDe(p.funcionarioId)}</td>
                <td className="px-2 py-2">—</td>
                <td className="px-2 py-2">Link enviado, aguardando ativação (vale até {dataHora(p.validoAte)})</td>
                <td className="px-2 py-2">—</td>
                <td className="px-2 py-2">
                  {!pode.celularLink && '—'}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className={pode.celularLink ? undefined : 'hidden'}
                    name={`cancelar-link-celular-${p.id}`}
                    onClick={() => void remover(`/ponto/celulares/ativacoes/${p.id}`, `Cancelar o link de ativação de ${nomeDe(p.funcionarioId)}?`)}
                  >
                    Cancelar link
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!pode.celularLocal && <SoConsulta>ver onde a marcação foi feita</SoConsulta>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="pb-1 text-left text-sm font-medium">Marcações pelo celular no mês ({marcacoes.length})</caption>
          <thead>
            <tr className="border-b border-border text-left">
              <th className="px-2 py-2 font-medium">Data e hora</th>
              <th className="px-2 py-2 font-medium">Colaborador</th>
              {pode.celularLocal && <th className="px-2 py-2 font-medium">Lugar</th>}
              {pode.celularLocal && <th className="px-2 py-2 font-medium">Mapa</th>}
            </tr>
          </thead>
          <tbody>
            {marcacoes.length === 0 && (
              <tr>
                <td colSpan={pode.celularLocal ? 4 : 2} className="px-2 py-4 text-center text-muted-foreground">
                  Nenhuma marcação pelo celular neste mês.
                </td>
              </tr>
            )}
            {marcacoes.slice(0, 300).map((m) => (
              <tr key={m.nsr} className="border-b border-border">
                <td className="px-2 py-2 whitespace-nowrap">
                  {dataBr(m.data)} às {m.hora}
                </td>
                <td className="px-2 py-2">{nomeDe(m.funcionarioId)}</td>
                {pode.celularLocal && (
                <>
                <td className="px-2 py-2">
                  {m.situacaoLocal?.atencao ? <strong className="text-amber-700 dark:text-amber-400">Atenção: {m.situacaoLocal.texto}</strong> : (m.situacaoLocal?.texto ?? '—')}
                  {m.local ? <span className="block text-xs text-muted-foreground">Precisão do aparelho: {m.local.precisaoMetros} m</span> : null}
                </td>
                <td className="px-2 py-2">
                  {m.local ? (
                    <a
                      className="underline"
                      href={`https://www.openstreetmap.org/?mlat=${m.local.latitude}&mlon=${m.local.longitude}#map=17/${m.local.latitude}/${m.local.longitude}`}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Ver no mapa a marcação de ${nomeDe(m.funcionarioId)} em ${dataBr(m.data)} às ${m.hora}`}
                    >
                      Ver no mapa
                    </a>
                  ) : (
                    '—'
                  )}
                </td>
                </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {marcacoes.length > 300 && <p className="pt-1 text-xs text-muted-foreground">Mostrando as 300 mais recentes do mês.</p>}
      </div>
    </section>
  )
}
