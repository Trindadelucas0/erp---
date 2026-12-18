'use client'

/**
 * Pessoas › Cargos — cargos da empresa: acesso ao sistema (o antigo "papel"),
 * métricas de desempenho (alimentam a tela Desempenho) e regra de salário.
 */
import { FormEvent, useEffect, useMemo, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { LinhaTabelaClicavel } from '@/components/compartilhado/linha-tabela-clicavel'
import { BadgeStatus } from '@/components/ui/badge-status'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Modal } from '@/components/ui/modal'
import { classesCampo } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'
import { AreaTexto, Aviso, LinhaVazia, LinhasCarregando, Th, mensagemDeErroApi, useColecao } from '@/components/pessoas/comum'
import { FONTES_METRICA, validarCargo, type Cargo, type FonteMetrica, type MetricaCargo } from '@/lib/rh/desempenho'
import type { Funcionario } from '@/lib/funcionarios'
import { regraDoCargo, type RegraSalario } from '@/lib/rh/folha'
import { ACESSO_CARGO_VAZIO, type AcessoCargo } from '@/lib/acessos'
import { SeletorAcessos } from '@/components/pessoas/seletor-acessos'
import { normalizarBloqueios } from '@/lib/liberacoes'
import { Abas } from '@/components/ui/abas'
import { lerLimiteDesconto, limiteDoCargo, textoDoLimite } from '@/lib/descontos'
import { rotuloAtividade, type FuncaoLogisticaCadastro } from '@/lib/funcoes-logistica'

type FormCargo = Omit<Cargo, 'id' | 'acesso' | 'fixo'> & { acesso: AcessoCargo }
type AbaCargo = 'dados' | 'acesso'
const ID_FORM = 'form-cargo'
const CARGO_VAZIO: FormCargo = { nome: '', descricao: '', metricas: [], acesso: { ...ACESSO_CARGO_VAZIO }, funcoes: [], cbo: '' }

function resumoAcesso(a: AcessoCargo | undefined): string {
  if (!a) return 'Sem acesso'
  if (a.administrador) return 'Administrador (tudo)'
  if (!a.paginas.length && !a.permissoes.length) return 'Sem acesso'
  const restricoes = normalizarBloqueios({ paginas: a.paginas, permissoes: a.permissoes, bloqueios: a.bloqueios ?? [] }).length
  return `${a.paginas.length} tela(s)${restricoes ? ` · ${restricoes} restrição(ões)` : ''}`
}

function novaMetrica(fonte: FonteMetrica = 'manual'): MetricaCargo {
  const f = FONTES_METRICA.find((x) => x.valor === fonte)!
  return {
    id: `m-${Math.random().toString(36).slice(2, 10)}`,
    nome: fonte === 'manual' ? '' : f.rotulo.replace(' (ponto)', ''),
    fonte,
    unidade: f.unidade,
    meta: fonte === 'assiduidade' || fonte === 'pontualidade' ? 95 : 0,
    maiorMelhor: true,
  }
}

function ConteudoCargos() {
  const cargos = useColecao<Cargo>('/cargos', 'cargos')
  const funcionarios = useColecao<Funcionario>('/funcionarios', 'funcionarios')
  const regras = useColecao<RegraSalario>('/regras-salario', 'regras')
  const [modalAberto, setModalAberto] = useState(false)
  const [idEdicao, setIdEdicao] = useState<string | null>(null)
  const [fixo, setFixo] = useState<Cargo['fixo']>(undefined)
  const [form, setForm] = useState<FormCargo>(CARGO_VAZIO)
  const [descontoTexto, setDescontoTexto] = useState('')
  const [aba, setAba] = useState<AbaCargo>('dados')
  const [tentou, setTentou] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erroSalvar, setErroSalvar] = useState('')
  const [mensagem, setMensagem] = useState('')

  const [funcoesLogistica, setFuncoesLogistica] = useState<FuncaoLogisticaCadastro[]>([])
  const [situacaoFuncoes, setSituacaoFuncoes] = useState<'carregando' | 'pronto' | 'erro'>('carregando')
  useEffect(() => {
    let vivo = true
    clienteHttp
      .get<{ funcoes: FuncaoLogisticaCadastro[] }>('/funcoes-logistica')
      .then(({ data }) => {
        if (!vivo) return
        setFuncoesLogistica(data.funcoes ?? [])
        setSituacaoFuncoes('pronto')
      })
      .catch(() => {
        // Sem a lista, o cargo mantém as funções que já tinha.
        if (vivo) setSituacaoFuncoes('erro')
      })
    return () => {
      vivo = false
    }
  }, [])

  const erros = useMemo(() => validarCargo(form), [form])
  const qtdFuncionarios = (id: string) => funcionarios.itens.filter((f) => f.cargoId === id && !f.dataDesligamento).length

  function abrir(c?: Cargo) {
    setIdEdicao(c?.id ?? null)
    setFixo(c?.fixo)
    setForm(
      c
        ? {
            nome: c.nome,
            descricao: c.descricao ?? '',
            metricas: (c.metricas ?? []).map((m) => ({ ...m })),
            acesso: { ...ACESSO_CARGO_VAZIO, ...(c.acesso ?? {}) },
            funcoes: [...(c.funcoes ?? [])],
            cbo: c.cbo ?? '',
          }
        : { ...CARGO_VAZIO, acesso: { ...ACESSO_CARGO_VAZIO }, metricas: [novaMetrica('assiduidade')] }
    )
    setDescontoTexto(c?.descontoMaximo != null ? String(c.descontoMaximo).replace('.', ',') : '')
    setAba('dados')
    setTentou(false)
    setErroSalvar('')
    setModalAberto(true)
  }

  function alterarMetrica(i: number, mudanca: Partial<MetricaCargo>) {
    setForm((f) => ({ ...f, metricas: f.metricas.map((m, idx) => (idx === i ? { ...m, ...mudanca } : m)) }))
  }

  async function salvar(e: FormEvent) {
    e.preventDefault()
    setTentou(true)
    if (Object.keys(erros).length) {
      setErroSalvar('Corrija os itens destacados antes de salvar.')
      return
    }
    const limite = lerLimiteDesconto(descontoTexto)
    if (limite.erro && !form.acesso.administrador) {
      setAba('acesso')
      setErroSalvar(`Desconto máximo: ${limite.erro}`)
      return
    }
    setSalvando(true)
    setErroSalvar('')
    try {
      const acesso = {
        ...form.acesso,
        bloqueios: normalizarBloqueios({ paginas: form.acesso.paginas, permissoes: form.acesso.permissoes, bloqueios: form.acesso.bloqueios ?? [] }),
      }
      const corpo = { ...form, acesso, nome: form.nome.trim(), descontoMaximo: form.acesso.administrador ? null : limite.valor }
      if (idEdicao) await clienteHttp.put(`/cargos/${idEdicao}`, corpo)
      else await clienteHttp.post('/cargos', corpo)
      setModalAberto(false)
      setMensagem(`Cargo ${corpo.nome} ${idEdicao ? 'atualizado' : 'cadastrado'}.`)
      await cargos.recarregar()
    } catch (err) {
      setErroSalvar(mensagemDeErroApi(err, 'Não foi possível salvar o cargo.'))
    } finally {
      setSalvando(false)
    }
  }

  async function excluir() {
    if (!idEdicao) return
    if (funcionarios.itens.some((f) => f.cargoId === idEdicao)) {
      setErroSalvar('Há funcionários neste cargo. Troque o cargo deles antes de excluir.')
      return
    }
    setSalvando(true)
    try {
      await clienteHttp.delete(`/cargos/${idEdicao}`)
      setModalAberto(false)
      setMensagem(`Cargo ${form.nome} excluído.`)
      await cargos.recarregar()
    } catch (err) {
      setErroSalvar(mensagemDeErroApi(err, 'Não foi possível excluir.'))
    } finally {
      setSalvando(false)
    }
  }

  const ordenados = [...cargos.itens].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))

  return (
    <div className="space-y-4">
      {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}

      <Modal
        aberto={modalAberto}
        aoFechar={() => !salvando && setModalAberto(false)}
        titulo={idEdicao ? `Editar cargo — ${form.nome}` : 'Novo cargo'}
        descricao="As métricas definem como o desempenho de quem ocupa o cargo é medido."
        largura="4xl"
        rodape={
          <>
            {idEdicao && !fixo && (
              <Button type="button" variant="outline" className="mr-auto text-destructive" onClick={excluir} disabled={salvando}>
                Excluir cargo
              </Button>
            )}
            {idEdicao && fixo && (
              <p className="mr-auto text-sm text-muted-foreground">Cargo fixo do sistema: não pode ser excluído.</p>
            )}
            <Button type="button" variant="outline" onClick={() => setModalAberto(false)} disabled={salvando}>
              Cancelar
            </Button>
            <BotaoPrimario type="submit" form={ID_FORM} disabled={salvando}>
              {salvando ? 'Salvando...' : idEdicao ? 'Salvar alterações' : 'Cadastrar cargo'}
            </BotaoPrimario>
          </>
        }
      >
        <form id={ID_FORM} onSubmit={salvar} noValidate className="space-y-5">
          {erroSalvar && <Aviso tipo="erro">{erroSalvar}</Aviso>}
          <Abas
            abaAtiva={aba}
            aoMudar={(id) => setAba(id as AbaCargo)}
            abas={[
              { id: 'dados', rotulo: 'Dados e desempenho' },
              { id: 'acesso', rotulo: `Acesso ao sistema (${resumoAcesso(form.acesso)})` },
            ]}
          />
          {aba === 'acesso' && (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Quem ocupa este cargo entra no sistema com estas telas e permissões. Exceções de uma pessoa
                se marcam no cadastro dela, em Funcionários › Acesso ao sistema.
              </p>
              <label htmlFor="cargo-administrador" className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-3 text-sm">
                <input
                  id="cargo-administrador"
                  name="administrador"
                  type="checkbox"
                  className="mt-0.5 size-4"
                  checked={form.acesso.administrador}
                  disabled={fixo === 'administrador'}
                  onChange={(e) => setForm((f) => ({ ...f, acesso: { ...f.acesso, administrador: e.target.checked } }))}
                />
                <span>
                  <strong>Administrador</strong> — acesso total a todas as telas e permissões, inclusive cadastrar
                  funcionários, cargos e acessos.
                  {fixo === 'administrador' && ' Sempre marcado neste cargo.'}
                </span>
              </label>
              <div className="max-w-md space-y-1">
                <InputPadrao
                  rotulo="Desconto máximo nas vendas (%)"
                  name="desconto-maximo"
                  inputMode="decimal"
                  placeholder={form.acesso.administrador ? 'Sem limite (Administrador)' : 'Em branco = não permite desconto'}
                  value={form.acesso.administrador ? '' : descontoTexto}
                  disabled={form.acesso.administrador}
                  onChange={(e) => setDescontoTexto(e.target.value)}
                  mensagemDeErro={tentou && !form.acesso.administrador ? lerLimiteDesconto(descontoTexto).erro || undefined : undefined}
                />
                <p className="text-xs text-muted-foreground">
                  {form.acesso.administrador
                    ? 'O Administrador não tem limite de desconto.'
                    : 'Em branco, quem ocupa o cargo não pode dar desconto. Acima do percentual informado, o orçamento só fecha com a liberação (CPF e senha) de alguém com limite maior.'}
                </p>
              </div>
              <fieldset className="space-y-2 rounded-md border border-border p-3">
                <legend className="px-1 text-sm font-medium">Funções na logística</legend>
                <p className="text-xs text-muted-foreground">
                  O sistema manda o trabalho sozinho para quem tem a função, está no turno (ponto batido) e está livre, na ordem de
                  prioridade da função. As funções e a ordem são cadastradas em Configurações › Logística › Distribuição do trabalho.
                  Para separar, o cargo também precisa da tela “Separação de pedidos”; para contar entradas, da tela “Contagens de entrada”.
                </p>
                {situacaoFuncoes === 'carregando' ? (
                  <p className="text-sm text-muted-foreground" role="status">
                    Carregando as funções da logística…
                  </p>
                ) : null}
                {situacaoFuncoes === 'erro' ? (
                  <p className="text-sm text-destructive" role="alert">
                    Não foi possível carregar as funções da logística. As funções que o cargo já tem continuam valendo; recarregue a página para alterar.
                  </p>
                ) : null}
                {funcoesLogistica.map((funcao) => (
                  <label key={funcao.id} htmlFor={`cargo-funcao-${funcao.id}`} className="flex cursor-pointer items-start gap-2 text-sm">
                    <input
                      id={`cargo-funcao-${funcao.id}`}
                      name={`funcao-${funcao.id}`}
                      type="checkbox"
                      className="mt-0.5 size-4"
                      checked={(form.funcoes ?? []).includes(funcao.id)}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          funcoes: e.target.checked
                            ? [...new Set([...(f.funcoes ?? []), funcao.id])]
                            : (f.funcoes ?? []).filter((x) => x !== funcao.id),
                        }))
                      }
                    />
                    <span>
                      {funcao.nome}
                      {funcao.ativo ? '' : ' (inativa: não convoca ninguém)'}
                      <span className="block text-xs text-muted-foreground">
                        Prioridade: {funcao.atividades.map((a, i) => `${i + 1}ª ${rotuloAtividade(a)}`).join(' · ')}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
              {form.acesso.administrador ? (
                <Aviso>Com “Administrador” marcado, não é preciso escolher telas: o cargo acessa tudo.</Aviso>
              ) : (
                <SeletorAcessos
                  nome="cargo"
                  acesso={{ paginas: form.acesso.paginas, permissoes: form.acesso.permissoes, bloqueios: form.acesso.bloqueios ?? [] }}
                  aoMudar={(novo) => setForm((f) => ({ ...f, acesso: { ...f.acesso, ...novo } }))}
                />
              )}
            </div>
          )}
          {aba === 'dados' && (
          <>
          <div className="max-w-md space-y-1">
            <InputPadrao
              rotulo="Nome do cargo"
              name="nome"
              obrigatorio
              placeholder="Ex.: Vendedor"
              value={form.nome}
              disabled={!!fixo}
              onChange={(e) => setForm((f) => ({ ...f, nome: e.target.value }))}
              mensagemDeErro={tentou ? erros.nome : undefined}
            />
            {fixo && <p className="text-xs text-muted-foreground">Cargo fixo do sistema: o nome não muda.</p>}
          </div>
          <AreaTexto
            rotulo="Descrição das atividades"
            name="descricao"
            valor={form.descricao}
            aoMudar={(v) => setForm((f) => ({ ...f, descricao: v }))}
            placeholder="O que a pessoa faz neste cargo"
          />

          <fieldset className="space-y-3 rounded-md border border-border p-3">
            <legend className="px-1 text-sm font-medium">Dados trabalhistas</legend>
            <div className="sm:w-60">
              <InputPadrao
                rotulo="CBO"
                name="cbo"
                inputMode="numeric"
                placeholder="Ex.: 5211-10"
                value={form.cbo ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, cbo: e.target.value }))}
                mensagemDeErro={tentou ? erros.cbo : undefined}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              O CBO (Classificação Brasileira de Ocupações) é obrigatório no eSocial. Salário e adicionais (insalubridade, periculosidade e outros) ficam na
              regra de salário do cargo, em Pessoas › Salários.
            </p>
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Métricas de desempenho</legend>
            <p className="text-xs text-muted-foreground">
              Métricas do ponto são calculadas sozinhas. As de lançamento manual (ex.: valor vendido) são preenchidas na tela Desempenho.
            </p>
            {form.metricas.length > 0 && (
              <div className="overflow-x-auto rounded-md border border-border">
                <table className="w-full min-w-[760px] text-sm">
                  <thead>
                    <tr className="border-b border-border bg-muted/50">
                      <Th>Métrica</Th>
                      <Th>Origem do resultado</Th>
                      <Th>Unidade</Th>
                      <Th>Meta mensal</Th>
                      <Th>Melhor quando</Th>
                      <Th className="sr-only">Ações</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {form.metricas.map((m, i) => (
                      <tr key={m.id} className="border-b border-border last:border-0">
                        <td className="px-2 py-1.5">
                          <label className="sr-only" htmlFor={`metrica-${i}-nome`}>Nome da métrica {i + 1}</label>
                          <input id={`metrica-${i}-nome`} name={`metrica-${i}-nome`} value={m.nome} placeholder="Ex.: Valor vendido" onChange={(e) => alterarMetrica(i, { nome: e.target.value })} className={classesCampo} />
                        </td>
                        <td className="px-2 py-1.5">
                          <label className="sr-only" htmlFor={`metrica-${i}-fonte`}>Origem da métrica {i + 1}</label>
                          <select
                            id={`metrica-${i}-fonte`}
                            name={`metrica-${i}-fonte`}
                            value={m.fonte}
                            onChange={(e) => {
                              const fonte = e.target.value as FonteMetrica
                              const info = FONTES_METRICA.find((f) => f.valor === fonte)!
                              alterarMetrica(i, { fonte, unidade: info.unidade || m.unidade })
                            }}
                            className={classesCampo}
                          >
                            {FONTES_METRICA.map((f) => (
                              <option key={f.valor} value={f.valor}>{f.rotulo}</option>
                            ))}
                          </select>
                        </td>
                        <td className="px-2 py-1.5">
                          <label className="sr-only" htmlFor={`metrica-${i}-unidade`}>Unidade da métrica {i + 1}</label>
                          <input id={`metrica-${i}-unidade`} name={`metrica-${i}-unidade`} value={m.unidade} placeholder="R$, un, %" disabled={m.fonte !== 'manual'} onChange={(e) => alterarMetrica(i, { unidade: e.target.value })} className={cn(classesCampo, 'w-24')} />
                        </td>
                        <td className="px-2 py-1.5">
                          <label className="sr-only" htmlFor={`metrica-${i}-meta`}>Meta da métrica {i + 1}</label>
                          <input id={`metrica-${i}-meta`} name={`metrica-${i}-meta`} type="number" min={0} step="any" value={m.meta || ''} onChange={(e) => alterarMetrica(i, { meta: Number(e.target.value) })} className={cn(classesCampo, 'w-32')} />
                        </td>
                        <td className="px-2 py-1.5">
                          <label className="sr-only" htmlFor={`metrica-${i}-direcao`}>Direção da métrica {i + 1}</label>
                          <select id={`metrica-${i}-direcao`} name={`metrica-${i}-direcao`} value={m.maiorMelhor ? 'maior' : 'menor'} onChange={(e) => alterarMetrica(i, { maiorMelhor: e.target.value === 'maior' })} className={cn(classesCampo, 'w-36')}>
                            <option value="maior">Maior que a meta</option>
                            <option value="menor">Menor que a meta</option>
                          </select>
                        </td>
                        <td className="px-2 py-1.5">
                          <Button type="button" variant="ghost" size="sm" aria-label={`Remover métrica ${i + 1}`} onClick={() => setForm((f) => ({ ...f, metricas: f.metricas.filter((_, idx) => idx !== i) }))}>
                            Remover
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setForm((f) => ({ ...f, metricas: [...f.metricas, novaMetrica('manual')] }))}>
                + Métrica manual (ex.: vendas)
              </Button>
              {(['assiduidade', 'pontualidade', 'horas_trabalhadas'] as const)
                .filter((fonte) => !form.metricas.some((m) => m.fonte === fonte))
                .map((fonte) => (
                  <Button key={fonte} type="button" variant="outline" size="sm" onClick={() => setForm((f) => ({ ...f, metricas: [...f.metricas, novaMetrica(fonte)] }))}>
                    + {FONTES_METRICA.find((f) => f.valor === fonte)!.rotulo}
                  </Button>
                ))}
            </div>
            {tentou && erros.metricas && <p className="text-sm text-destructive">{erros.metricas}</p>}
          </fieldset>
          </>
          )}
        </form>
      </Modal>

      <CardPadrao
        titulo="Cargos"
        descricao="Cada cargo define o que a pessoa acessa no sistema, a regra de salário e as metas de desempenho."
        acoes={
          <BotaoPrimario type="button" onClick={() => abrir()}>
            + Novo cargo
          </BotaoPrimario>
        }
      >
        {cargos.erro && <Aviso tipo="erro" className="mb-3">{cargos.erro}</Aviso>}
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <Th>Cargo</Th>
                <Th>Métricas de desempenho</Th>
                <Th>Regra de salário</Th>
                <Th>Acesso ao sistema</Th>
                <Th>Desconto máximo</Th>
                <Th>Funcionários</Th>
              </tr>
            </thead>
            <tbody>
              {cargos.carregando && <LinhasCarregando colunas={6} />}
              {!cargos.carregando && ordenados.length === 0 && (
                <LinhaVazia colunas={6}>Nenhum cargo cadastrado. Clique em “+ Novo cargo”.</LinhaVazia>
              )}
              {!cargos.carregando &&
                ordenados.map((c) => {
                  const regra = regraDoCargo(regras.itens, c.id)
                  return (
                    <LinhaTabelaClicavel key={c.id} aoClicar={() => abrir(c)} ariaLabel={`Abrir cargo ${c.nome}`}>
                      <td className="px-2 py-2 font-medium">
                        {c.nome}
                        {c.fixo && <span className="ml-2 text-xs font-normal text-muted-foreground">(fixo)</span>}
                      </td>
                      <td className="px-2 py-2 text-muted-foreground">
                        {(c.metricas ?? []).length
                          ? c.metricas.map((m) => `${m.nome} (meta ${m.meta.toLocaleString('pt-BR')}${m.unidade ? ` ${m.unidade}` : ''})`).join(' · ')
                          : '—'}
                      </td>
                      <td className="px-2 py-2 text-muted-foreground">{regra?.nome ?? 'Sem regra'}</td>
                      <td className="px-2 py-2">
                        {c.acesso?.administrador ? <BadgeStatus variante="info">Administrador</BadgeStatus> : <span className="text-muted-foreground">{resumoAcesso(c.acesso)}</span>}
                      </td>
                      <td className="px-2 py-2 text-muted-foreground">
                        {c.acesso?.administrador ? 'Sem limite' : textoDoLimite(limiteDoCargo(c.descontoMaximo)).replace(/^./, (l) => l.toUpperCase())}
                      </td>
                      <td className="px-2 py-2">
                        <BadgeStatus variante={qtdFuncionarios(c.id) ? 'ativo' : 'inativo'}>{qtdFuncionarios(c.id)}</BadgeStatus>
                      </td>
                    </LinhaTabelaClicavel>
                  )
                })}
            </tbody>
          </table>
        </div>
      </CardPadrao>
    </div>
  )
}

export default function PaginaCargos() {
  return (
    <ProtegerRota chaveDaPagina="cargos">
      <ConteudoCargos />
    </ProtegerRota>
  )
}
