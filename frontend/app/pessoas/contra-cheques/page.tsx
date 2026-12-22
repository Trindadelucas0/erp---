'use client'

/**
 * Pessoas › Contra cheques — gera os contracheques do mês com base no ponto
 * (faltas, atrasos, extras, dias trabalhados) e na regra de salário de cada cargo.
 */
import { useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { LinhaTabelaClicavel } from '@/components/compartilhado/linha-tabela-clicavel'
import { BadgeStatus } from '@/components/ui/badge-status'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { Modal } from '@/components/ui/modal'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'
import {
  Aviso,
  LinhaVazia,
  LinhasCarregando,
  SeletorCompetencia,
  Th,
  competenciaAtual,
  mensagemDeErroApi,
  nomeCompetencia,
  useColecao,
} from '@/components/pessoas/comum'
import { formatarMoeda, type Contracheque } from '@/lib/rh/folha'
import { textosDaSobra } from '@/lib/vendas/sobra-comissao'

function mesAnterior(c: string) {
  const [a, m] = c.split('-').map(Number)
  const d = new Date(Date.UTC(a, m - 2, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

function ConteudoContracheques() {
  const [competencia, setCompetencia] = useState(mesAnterior(competenciaAtual()))
  const contracheques = useColecao<Contracheque>(`/contracheques?competencia=${competencia}`, 'contracheques')
  const [gerando, setGerando] = useState(false)
  const [mensagem, setMensagem] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null)
  const [semAdmissao, setSemAdmissao] = useState<string[]>([])
  const [abertoId, setAbertoId] = useState<string | null>(null)
  const [alterando, setAlterando] = useState(false)
  // Reabrir pede o motivo, que fica registrado no contracheque.
  const [reabrindo, setReabrindo] = useState(false)
  const [motivoReabrir, setMotivoReabrir] = useState('')
  const [erroModal, setErroModal] = useState('')

  function abrirContracheque(id: string | null) {
    setAbertoId(id)
    setReabrindo(false)
    setMotivoReabrir('')
    setErroModal('')
  }

  const totais = contracheques.itens.reduce(
    (t, c) => ({ proventos: t.proventos + c.totalProventos, descontos: t.descontos + c.totalDescontos, liquido: t.liquido + c.liquido }),
    { proventos: 0, descontos: 0, liquido: 0 }
  )
  const fechados = contracheques.itens.filter((c) => c.status === 'fechado').length

  async function gerar() {
    setGerando(true)
    try {
      const { data } = await clienteHttp.post<{ total: number; semAdmissao?: string[] }>('/contracheques/gerar', { competencia })
      setSemAdmissao(data.semAdmissao ?? [])
      setMensagem({
        tipo: 'sucesso',
        texto: `${data.total} contracheque(s) de ${nomeCompetencia(competencia)} gerado(s).${fechados ? ` ${fechados} fechado(s) foram mantidos sem alteração.` : ''}`,
      })
      await contracheques.recarregar()
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível gerar os contracheques.') })
    } finally {
      setGerando(false)
    }
  }

  async function alterarStatus(c: Contracheque, acao: 'fechar' | 'reabrir') {
    if (acao === 'reabrir' && !motivoReabrir.trim()) return setErroModal('Informe o motivo da reabertura.')
    setAlterando(true)
    setErroModal('')
    try {
      await clienteHttp.post(`/contracheques/${c.id}/${acao}`, acao === 'reabrir' ? { motivo: motivoReabrir.trim() } : {})
      setReabrindo(false)
      setMotivoReabrir('')
      await contracheques.recarregar()
    } catch (e) {
      // O erro aparece dentro da janela (o aviso da página fica atrás dela).
      setErroModal(mensagemDeErroApi(e, 'Não foi possível alterar o contracheque.'))
    } finally {
      setAlterando(false)
    }
  }

  const aberto = contracheques.itens.find((c) => c.id === abertoId)
  const ordenados = [...contracheques.itens].sort((a, b) => a.funcionarioNome.localeCompare(b.funcionarioNome, 'pt-BR'))

  return (
    <div className="space-y-4">
      {mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}
      {semAdmissao.length > 0 && (
        <Aviso tipo="alerta">
          Ficaram fora da folha por não terem data de admissão no cadastro: {semAdmissao.join(', ')}. Preencha a data em Pessoas › Funcionários e gere de novo.
        </Aviso>
      )}

      <CardPadrao
        titulo={`Contra cheques — ${nomeCompetencia(competencia)}`}
        descricao="Calculados pelo ponto do mês e pela regra de salário do cargo. Gere de novo quando o ponto mudar; contracheques fechados não são recalculados."
        acoes={<SeletorCompetencia valor={competencia} aoMudar={setCompetencia} rotulo="Competência" />}
      >
        <div className="mb-4 space-y-3 rounded-md border border-border p-3">
          <p className="text-sm text-muted-foreground">
            A comissão sai sozinha das vendas do mês de cada vendedor, pela regra de comissão escolhida na regra de salário do cargo (Pessoas › Salários) — o
            mesmo cálculo de Relatórios › Comissão. Se as devoluções passarem das vendas, o desconto que sobra vai para o mês seguinte.
          </p>
          <BotaoPrimario type="button" onClick={gerar} disabled={gerando}>
            {gerando ? 'Calculando...' : contracheques.itens.length ? `Recalcular contracheques de ${nomeCompetencia(competencia)}` : `Gerar contracheques de ${nomeCompetencia(competencia)}`}
          </BotaoPrimario>
        </div>

        {contracheques.erro && <Aviso tipo="erro" className="mb-3">{contracheques.erro}</Aviso>}
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <Th>Funcionário</Th>
                <Th>Cargo</Th>
                <Th className="text-right">Proventos</Th>
                <Th className="text-right">Descontos</Th>
                <Th className="text-right">Líquido</Th>
                <Th>Situação</Th>
              </tr>
            </thead>
            <tbody>
              {contracheques.carregando && <LinhasCarregando colunas={6} />}
              {!contracheques.carregando && !ordenados.length && (
                <LinhaVazia colunas={6}>Nenhum contracheque de {nomeCompetencia(competencia)}. Clique em “Gerar contracheques”.</LinhaVazia>
              )}
              {ordenados.map((c) => (
                <LinhaTabelaClicavel key={c.id} aoClicar={() => abrirContracheque(c.id)} ariaLabel={`Abrir contracheque de ${c.funcionarioNome}`}>
                  <td className="px-2 py-2 font-medium">
                    {c.funcionarioNome}
                    {c.avisos.length > 0 && <span className="ml-2 text-xs text-amber-700">⚠ {c.avisos.length} aviso(s)</span>}
                  </td>
                  <td className="px-2 py-2 text-muted-foreground">{c.cargo || '—'}</td>
                  <td className="px-2 py-2 text-right">{formatarMoeda(c.totalProventos)}</td>
                  <td className="px-2 py-2 text-right text-destructive">{formatarMoeda(c.totalDescontos)}</td>
                  <td className="px-2 py-2 text-right font-semibold">{formatarMoeda(c.liquido)}</td>
                  <td className="px-2 py-2">
                    <BadgeStatus variante={c.status === 'fechado' ? 'sucesso' : 'pendente'}>{c.status === 'fechado' ? 'Fechado' : 'Rascunho'}</BadgeStatus>
                  </td>
                </LinhaTabelaClicavel>
              ))}
            </tbody>
            {ordenados.length > 0 && (
              <tfoot>
                <tr className="border-t border-border bg-muted/30 font-semibold">
                  <td className="px-2 py-2" colSpan={2}>Total da folha ({ordenados.length})</td>
                  <td className="px-2 py-2 text-right">{formatarMoeda(totais.proventos)}</td>
                  <td className="px-2 py-2 text-right text-destructive">{formatarMoeda(totais.descontos)}</td>
                  <td className="px-2 py-2 text-right">{formatarMoeda(totais.liquido)}</td>
                  <td className="px-2 py-2 text-xs font-normal text-muted-foreground">{fechados} fechado(s)</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </CardPadrao>

      <Modal
        aberto={!!aberto}
        aoFechar={() => abrirContracheque(null)}
        titulo={aberto ? `Contracheque — ${aberto.funcionarioNome} — ${nomeCompetencia(aberto.competencia)}` : ''}
        largura="3xl"
        rodape={
          aberto && (
            <>
              <Button type="button" variant="outline" className="mr-auto" onClick={() => window.print()}>Imprimir</Button>
              <Button type="button" variant="outline" onClick={() => abrirContracheque(null)}>Fechar janela</Button>
              {aberto.status === 'fechado' ? (
                reabrindo ? (
                  <BotaoPrimario type="button" onClick={() => alterarStatus(aberto, 'reabrir')} disabled={alterando}>Confirmar reabertura</BotaoPrimario>
                ) : (
                  <Button type="button" variant="outline" onClick={() => setReabrindo(true)} disabled={alterando}>Reabrir para recalcular</Button>
                )
              ) : (
                <BotaoPrimario type="button" onClick={() => alterarStatus(aberto, 'fechar')} disabled={alterando}>Fechar contracheque</BotaoPrimario>
              )}
            </>
          )
        }
      >
        {aberto && (
          <div className="space-y-4">
            {erroModal && <Aviso tipo="erro">{erroModal}</Aviso>}
            {aberto.status === 'fechado' && (
              <p className="text-sm">
                Situação: fechado{aberto.fechadoPor ? ` por ${aberto.fechadoPor}` : ''}
                {aberto.fechadoEm ? ` em ${new Date(aberto.fechadoEm).toLocaleString('pt-BR')}` : ''}. Fechado não pode ser alterado nem excluído.
              </p>
            )}
            {reabrindo && aberto.status === 'fechado' && (
              <div className="space-y-1 rounded-md border-2 border-border p-3">
                <label htmlFor="motivo-reabrir-contracheque" className="block text-sm font-medium">
                  Motivo da reabertura (obrigatório; fica registrado com o seu nome e a data)
                </label>
                <textarea
                  id="motivo-reabrir-contracheque"
                  name="motivoReabrirContracheque"
                  rows={2}
                  maxLength={300}
                  value={motivoReabrir}
                  onChange={(e) => setMotivoReabrir(e.target.value)}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                />
                <Button type="button" variant="outline" onClick={() => setReabrindo(false)}>Desistir de reabrir</Button>
              </div>
            )}
            {(aberto.reaberturas?.length ?? 0) > 0 && (
              <div className="text-sm">
                <p className="font-medium">Reaberturas deste contracheque</p>
                <ul className="list-disc pl-5 text-muted-foreground">
                  {aberto.reaberturas!.map((r) => (
                    <li key={r.em}>
                      {new Date(r.em).toLocaleString('pt-BR')} — {r.por}: {r.motivo}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {aberto.avisos.map((a) => (
              <Aviso key={a} tipo="alerta">{a}</Aviso>
            ))}
            <p className="text-sm text-muted-foreground">
              Cargo: {aberto.cargo || '—'} · Base INSS: {formatarMoeda(aberto.baseInss)}
              {aberto.baseIrrf != null ? ` · Base IRRF: ${formatarMoeda(aberto.baseIrrf)}` : ''}
              {aberto.fgts != null ? ` · FGTS do mês (${formatarMoeda(aberto.baseFgts)}): ${formatarMoeda(aberto.fgts)}` : ''}
              {aberto.baseComissao ? ` · Vendas: ${formatarMoeda(aberto.baseComissao)}` : ''}
            </p>
            {textosDaSobra(aberto.sobraComissao).length > 0 && (
              <div className="rounded-md border border-border p-3 text-sm">
                <p className="font-medium">Comissão: desconto entre meses</p>
                {textosDaSobra(aberto.sobraComissao).map((t) => (
                  <p key={t}>{t}</p>
                ))}
              </div>
            )}
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <Th>Cód.</Th>
                  <Th>Descrição</Th>
                  <Th>Referência</Th>
                  <Th className="text-right">Proventos</Th>
                  <Th className="text-right">Descontos</Th>
                </tr>
              </thead>
              <tbody>
                {aberto.proventos.map((l) => (
                  <tr key={`p-${l.codigo}-${l.descricao}`} className="border-b border-border">
                    <td className="px-2 py-1.5 font-mono text-xs">{l.codigo}</td>
                    <td className="px-2 py-1.5">{l.descricao}</td>
                    <td className="px-2 py-1.5 text-muted-foreground">{l.referencia}</td>
                    <td className="px-2 py-1.5 text-right">{formatarMoeda(l.valor)}</td>
                    <td className="px-2 py-1.5" />
                  </tr>
                ))}
                {aberto.descontos.map((l) => (
                  <tr key={`d-${l.codigo}-${l.descricao}`} className="border-b border-border">
                    <td className="px-2 py-1.5 font-mono text-xs">{l.codigo}</td>
                    <td className="px-2 py-1.5">{l.descricao}</td>
                    <td className="px-2 py-1.5 text-muted-foreground">{l.referencia}</td>
                    <td className="px-2 py-1.5" />
                    <td className="px-2 py-1.5 text-right text-destructive">{formatarMoeda(l.valor)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-semibold">
                  <td className="px-2 py-2" colSpan={3}>Totais</td>
                  <td className="px-2 py-2 text-right">{formatarMoeda(aberto.totalProventos)}</td>
                  <td className="px-2 py-2 text-right text-destructive">{formatarMoeda(aberto.totalDescontos)}</td>
                </tr>
                <tr className="text-base font-bold">
                  <td className="px-2 py-2" colSpan={3}>Valor líquido a receber</td>
                  <td className={cn('px-2 py-2 text-right')} colSpan={2}>{formatarMoeda(aberto.liquido)}</td>
                </tr>
              </tfoot>
            </table>
            <p className="text-xs text-muted-foreground">
              Calculado pela CLT: extras 50%/100%, adicional noturno, DSR sobre variáveis, perda do DSR por falta, insalubridade ou
              periculosidade, INSS, IRRF (com redutor da Lei 15.270/2025) e vale-transporte. O FGTS é depositado pela empresa e não sai
              do salário. Feriados, pensão alimentícia, 13º e rescisão não entram — confira antes de pagar (pagamento até o 5º dia útil, art. 459).
            </p>
          </div>
        )}
      </Modal>
    </div>
  )
}

export default function PaginaContracheques() {
  return (
    <ProtegerRota chaveDaPagina="contra-cheques">
      <ConteudoContracheques />
    </ProtegerRota>
  )
}
