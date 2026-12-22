'use client'

/**
 * Pessoas › Salários — regras de salário por cargo (ex.: Vendedor = Mínimo + Comissão;
 * Logística = Mínimo + V.A. por dia), as regras de comissão de vendas (aba própria; a regra de
 * salário escolhe uma delas) e os valores legais da folha.
 */
import { FormEvent, useEffect, useMemo, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { ModalConfirmacao } from '@/components/compartilhado/modal-confirmacao'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { LinhaTabelaClicavel } from '@/components/compartilhado/linha-tabela-clicavel'
import { Abas } from '@/components/ui/abas'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Modal } from '@/components/ui/modal'
import { classesCampo } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'
import { Aviso, LinhaVazia, LinhasCarregando, SelectNativo, Th, mensagemDeErroApi, useColecao } from '@/components/pessoas/comum'
import {
  CONFIG_FOLHA_PADRAO,
  GRAUS_INSALUBRIDADE,
  calcularInss,
  calcularIrrf,
  cargosDaRegra,
  descreverRegraSalario,
  formatarMoeda,
  formatarValor,
  interpretarValor,
  validarConfigFolha,
  validarRegraSalario,
  type ConfigFolha,
  type GrauInsalubridade,
  type RegraSalario,
} from '@/lib/rh/folha'
import type { Cargo } from '@/lib/rh/desempenho'
import type { SalarioMinimoOficial } from '@/lib/rh/salario-minimo-bc'
import { PainelComissaoVendas } from '@/components/pessoas/painel-comissao-vendas'
import { PainelPremiacoes } from '@/components/pessoas/painel-premiacoes'
import type { RegraPremiacao } from '@/lib/rh/premiacoes'
import { numeroRecebido, textoDoNumero } from '@/lib/numero-brasileiro'

/** AAAA-MM-DD → DD/MM/AAAA */
const dataBr = (iso: string) => iso.split('-').reverse().join('/')

type Aba = 'salarios' | 'comissao' | 'premiacoes' | 'legais'

// ─── Formulários em texto (valores digitados em R$ / %) ──────────────────────

type FormRegra = {
  nome: string
  cargoIds: string[]
  base: 'minimo' | 'fixo'
  valorFixo: string
  regraComissaoId: string
  valeAlimentacaoDia: string
  insalubridade: GrauInsalubridade
  periculosidade: boolean
  quebraTipo: 'nao' | 'percentual' | 'fixo'
  quebraValor: string
  /** incideInss: '' enquanto ninguém respondeu (obrigatório responder). */
  adicionais: { descricao: string; valor: string; incideInss: '' | 'sim' | 'nao' }[]
}

const REGRA_VAZIA: FormRegra = {
  nome: '',
  cargoIds: [],
  base: 'minimo',
  valorFixo: '',
  regraComissaoId: '',
  valeAlimentacaoDia: '',
  insalubridade: 'nao',
  periculosidade: false,
  quebraTipo: 'nao',
  quebraValor: '',
  adicionais: [],
}

function regraParaForm(r: RegraSalario): FormRegra {
  return {
    nome: r.nome,
    cargoIds: cargosDaRegra(r),
    base: r.base,
    valorFixo: formatarValor(r.valorFixo),
    regraComissaoId: r.regraComissaoId ?? '',
    valeAlimentacaoDia: formatarValor(r.valeAlimentacaoDia),
    insalubridade: r.insalubridade ?? 'nao',
    periculosidade: !!r.periculosidade,
    quebraTipo: r.quebraCaixa?.tipo ?? 'nao',
    quebraValor: !r.quebraCaixa ? '' : r.quebraCaixa.tipo === 'percentual' ? String(r.quebraCaixa.valor).replace('.', ',') : formatarValor(r.quebraCaixa.valor),
    adicionais: (r.adicionais ?? []).map((a) => ({ descricao: a.descricao, valor: formatarValor(a.valor), incideInss: a.incideInss === false ? 'nao' : 'sim' })),
  }
}

function formParaRegra(f: FormRegra): Omit<RegraSalario, 'id'> {
  const num = (t: string) => {
    const v = interpretarValor(t)
    return v == null ? null : v
  }
  return {
    nome: f.nome.trim(),
    cargoIds: f.cargoIds,
    // Limpa o formato antigo (um cargo só) ao salvar.
    cargoId: null,
    base: f.base,
    valorFixo: f.base === 'fixo' ? num(f.valorFixo) : null,
    regraComissaoId: f.regraComissaoId || null,
    valeAlimentacaoDia: num(f.valeAlimentacaoDia),
    insalubridade: f.insalubridade,
    periculosidade: f.periculosidade,
    quebraCaixa:
      f.quebraTipo === 'nao'
        ? null
        : { tipo: f.quebraTipo, valor: f.quebraTipo === 'percentual' ? pct(f.quebraValor) : num(f.quebraValor) ?? NaN },
    // O VT agora é de cada funcionário (Pessoas › Vale-transporte): limpa o valor antigo da regra.
    valeTransporteDia: null,
    adicionais: f.adicionais.map((a) => ({ descricao: a.descricao.trim(), valor: num(a.valor) ?? NaN, incideInss: a.incideInss !== 'nao' })),
  }
}

function pct(t: string) {
  return String(t).trim() === '' ? 0 : numeroRecebido(t)
}

/** Regra de comissão da aba "Comissão de vendas" (lista vinda de /regras-comissao). */
type RegraComissaoVendas = { id: string; nome: string; descricao: string }
type ComissoesVendas = { regras: RegraComissaoVendas[]; carregado: boolean }

// ─── Página ──────────────────────────────────────────────────────────────────

function ConteudoSalarios() {
  const [aba, setAba] = useState<Aba>('salarios')
  const regras = useColecao<RegraSalario>('/regras-salario', 'regras')
  const [comissoes, setComissoes] = useState<ComissoesVendas>({ regras: [], carregado: false })
  const cargos = useColecao<Cargo>('/cargos', 'cargos')
  const premiacoes = useColecao<RegraPremiacao>('/regras-premiacao', 'regras')
  const [config, setConfig] = useState<ConfigFolha>(CONFIG_FOLHA_PADRAO)
  const [configCarregada, setConfigCarregada] = useState(false)
  const [mensagem, setMensagem] = useState('')
  const [oficial, setOficial] = useState<SalarioMinimoOficial | null>(null)

  function carregarComissoes() {
    clienteHttp
      .get<{ regras: RegraComissaoVendas[] }>('/regras-comissao')
      .then(({ data }) => setComissoes({ regras: data.regras ?? [], carregado: true }))
      .catch(() => setComissoes((c) => ({ ...c, carregado: true })))
  }

  useEffect(() => {
    clienteHttp
      .get<{ config: ConfigFolha }>('/configuracoes-rh')
      .then(({ data }) => {
        if (data.config) setConfig(data.config)
        setConfigCarregada(true)
      })
      .catch(() => undefined)
    carregarComissoes()
    // Se o Banco Central não responder, a tela segue normal (sem aviso).
    clienteHttp
      .get<SalarioMinimoOficial>('/configuracoes-rh/salario-minimo-oficial')
      .then(({ data }) => setOficial(data))
      .catch(() => undefined)
  }, [])

  // Em janeiro o BC demora alguns dias para publicar: se a série ainda não chegou ao mês atual
  // e mostra um valor menor, o RH provavelmente já salvou o novo — não avisa.
  const mesAtual = new Date().toISOString().slice(0, 7)
  const minimoDiferente =
    configCarregada &&
    oficial &&
    Math.abs(oficial.valor - config.salarioMinimo) >= 0.01 &&
    (oficial.valor > config.salarioMinimo || oficial.ultimaReferencia.slice(0, 7) >= mesAtual)

  return (
    <div className="space-y-4">
      {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}
      {minimoDiferente && (
        <Aviso tipo="alerta">
          <span className="block">
            O Banco Central informa salário mínimo de <strong>{formatarMoeda(oficial.valor)}</strong> desde {dataBr(oficial.vigenteDesde)}; o sistema usa{' '}
            <strong>{formatarMoeda(config.salarioMinimo)}</strong>. Confira e atualize em “Valores legais”.
          </span>
          {aba !== 'legais' && (
            <Button type="button" variant="outline" size="sm" className="mt-2" name="ir-valores-legais" onClick={() => setAba('legais')}>
              Abrir valores legais
            </Button>
          )}
        </Aviso>
      )}
      <CardPadrao titulo="Salários" descricao="Como o salário de cada cargo é composto. Usado para gerar os contracheques.">
        <Abas
          className="mb-4"
          abaAtiva={aba}
          aoMudar={(id) => setAba(id as Aba)}
          abas={[
            { id: 'salarios', rotulo: 'Regras de salário', contador: regras.itens.length },
            { id: 'comissao', rotulo: 'Comissão de vendas', contador: comissoes.regras.length },
            { id: 'premiacoes', rotulo: 'Premiações', contador: premiacoes.itens.length },
            { id: 'legais', rotulo: 'Valores legais (mínimo, INSS, IRRF)' },
          ]}
        />
        {aba === 'salarios' && (
          <AbaRegrasSalario regras={regras} comissoes={comissoes} cargos={cargos.itens} config={config} aoMensagem={setMensagem} />
        )}
        {aba === 'comissao' && <PainelComissaoVendas embutido aoSalvar={carregarComissoes} />}
        {aba === 'premiacoes' && <PainelPremiacoes regras={premiacoes} cargos={cargos.itens} aoMensagem={setMensagem} />}
        {aba === 'legais' && <AbaValoresLegais config={config} aoSalvar={(c) => { setConfig(c); setMensagem('Valores legais atualizados.') }} />}
      </CardPadrao>
    </div>
  )
}

function AbaRegrasSalario({
  regras,
  comissoes,
  cargos,
  config,
  aoMensagem,
}: {
  regras: ReturnType<typeof useColecao<RegraSalario>>
  comissoes: ComissoesVendas
  cargos: Cargo[]
  config: ConfigFolha
  aoMensagem: (m: string) => void
}) {
  const [aberto, setAberto] = useState(false)
  const [idEdicao, setIdEdicao] = useState<string | null>(null)
  const [form, setForm] = useState<FormRegra>(REGRA_VAZIA)
  const [tentou, setTentou] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const dados = useMemo(() => formParaRegra(form), [form])
  const erros = useMemo(() => {
    const e = validarRegraSalario(dados)
    if (!e.adicionais && form.adicionais.some((a) => !a.incideInss)) {
      e.adicionais = 'Responda, em cada adicional, se ele entra na base do INSS.'
    }
    // Cada cargo fica em uma regra só (senão o contracheque não saberia qual usar).
    const repetidos = form.cargoIds
      .map((id) => ({ id, regra: regras.itens.find((r) => r.id !== idEdicao && cargosDaRegra(r).includes(id)) }))
      .filter((x) => x.regra)
    if (repetidos.length) {
      e.cargoIds = repetidos
        .map((x) => `${cargos.find((c) => c.id === x.id)?.nome ?? 'Cargo'} já está na regra “${x.regra!.nome}”`)
        .join('; ')
        .concat('. Tire o cargo da outra regra ou desmarque aqui.')
    }
    return e
  }, [dados, form.cargoIds, regras.itens, idEdicao, cargos])

  function abrir(r?: RegraSalario) {
    setIdEdicao(r?.id ?? null)
    const f = r ? regraParaForm(r) : REGRA_VAZIA
    // Regra de comissão excluída em Configurações: volta para "Sem comissão".
    if (f.regraComissaoId && comissoes.carregado && !comissoes.regras.some((c) => c.id === f.regraComissaoId)) f.regraComissaoId = ''
    setForm(f)
    setTentou(false)
    setErro('')
    setAberto(true)
  }

  async function salvar(e: FormEvent) {
    e.preventDefault()
    setTentou(true)
    if (Object.keys(erros).length) return setErro('Corrija os itens destacados antes de salvar.')
    setSalvando(true)
    try {
      if (idEdicao) await clienteHttp.put(`/regras-salario/${idEdicao}`, dados)
      else await clienteHttp.post('/regras-salario', dados)
      setAberto(false)
      aoMensagem(`Regra ${dados.nome} salva.`)
      await regras.recarregar()
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível salvar a regra.'))
    } finally {
      setSalvando(false)
    }
  }

  const [confirmandoExclusao, setConfirmandoExclusao] = useState(false)

  async function excluir() {
    if (!idEdicao) return
    setConfirmandoExclusao(false)
    setSalvando(true)
    setErro('')
    try {
      await clienteHttp.delete(`/regras-salario/${idEdicao}`)
      setAberto(false)
      aoMensagem(`Regra ${form.nome} excluída.`)
      await regras.recarregar()
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível excluir a regra.'))
    } finally {
      setSalvando(false)
    }
  }

  const salarioBase = form.base === 'minimo' ? config.salarioMinimo : interpretarValor(form.valorFixo) ?? 0

  return (
    <>
      <ModalConfirmacao
        aberto={confirmandoExclusao}
        titulo="Excluir esta regra de salário?"
        mensagem={`Os cargos da regra ${form.nome} ficam sem salário no contracheque, no contrato de trabalho e nas férias até entrarem em outra regra.`}
        textoConfirmar="Excluir a regra"
        textoCancelar="Voltar"
        aoConfirmar={() => void excluir()}
        aoCancelar={() => setConfirmandoExclusao(false)}
      />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Uma regra pode valer para vários cargos (cada cargo fica em uma regra só). É aqui, e só aqui, que ficam o salário e os adicionais de cada cargo: o
          contracheque, o contrato de trabalho e as férias usam esta regra.
        </p>
        <BotaoPrimario type="button" onClick={() => abrir()}>+ Nova regra de salário</BotaoPrimario>
      </div>
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-border bg-muted/50">
              <Th>Regra</Th>
              <Th>Cargos</Th>
              <Th>Composição</Th>
            </tr>
          </thead>
          <tbody>
            {regras.carregando && <LinhasCarregando colunas={3} />}
            {!regras.carregando && !regras.itens.length && <LinhaVazia colunas={3}>Nenhuma regra. Ex.: “Vendedor: Mínimo + Comissão”.</LinhaVazia>}
            {regras.itens.map((r) => (
              <LinhaTabelaClicavel key={r.id} aoClicar={() => abrir(r)} ariaLabel={`Abrir regra ${r.nome}`}>
                <td className="px-2 py-2 font-medium">{r.nome}</td>
                <td className="px-2 py-2">
                  {cargosDaRegra(r)
                    .map((id) => cargos.find((c) => c.id === id)?.nome)
                    .filter(Boolean)
                    .join(', ') || '—'}
                </td>
                <td className="px-2 py-2 text-muted-foreground">{descreverRegraSalario(r, config, comissoes.regras)}</td>
              </LinhaTabelaClicavel>
            ))}
          </tbody>
        </table>
      </div>

      <Modal
        aberto={aberto}
        aoFechar={() => !salvando && setAberto(false)}
        titulo={idEdicao ? `Editar regra — ${form.nome}` : 'Nova regra de salário'}
        largura="2xl"
        rodape={
          <>
            {idEdicao && (
              <Button type="button" variant="outline" className="mr-auto text-destructive" name="excluir-regra" onClick={() => setConfirmandoExclusao(true)} disabled={salvando}>
                Excluir regra
              </Button>
            )}
            <Button type="button" variant="outline" onClick={() => setAberto(false)} disabled={salvando}>Cancelar</Button>
            <BotaoPrimario type="submit" form="form-regra-salario" disabled={salvando}>{salvando ? 'Salvando...' : 'Salvar regra'}</BotaoPrimario>
          </>
        }
      >
        <form id="form-regra-salario" onSubmit={salvar} noValidate className="space-y-4">
          {erro && <Aviso tipo="erro">{erro}</Aviso>}
          <InputPadrao rotulo="Nome da regra" name="nome" obrigatorio placeholder="Ex.: Vendedor" value={form.nome} onChange={(e) => setForm((f) => ({ ...f, nome: e.target.value }))} mensagemDeErro={tentou ? erros.nome : undefined} />

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Cargos que usam esta regra (marque um ou mais)</legend>
            {cargos.length ? (
              <div className="flex flex-wrap gap-2">
                {cargos.map((c) => {
                  const marcado = form.cargoIds.includes(c.id)
                  const emOutra = regras.itens.find((r) => r.id !== idEdicao && cargosDaRegra(r).includes(c.id))
                  return (
                    <label
                      key={c.id}
                      htmlFor={`regra-cargo-${c.id}`}
                      className={cn('flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm', marcado ? 'border-primary bg-primary/5' : 'border-border')}
                    >
                      <input
                        id={`regra-cargo-${c.id}`}
                        type="checkbox"
                        name="cargoIds"
                        value={c.id}
                        checked={marcado}
                        className="size-4"
                        onChange={() =>
                          setForm((f) => {
                            const cargoIds = marcado ? f.cargoIds.filter((x) => x !== c.id) : [...f.cargoIds, c.id]
                            // Sem nome ainda: sugere o nome do primeiro cargo marcado.
                            return { ...f, cargoIds, nome: f.nome || (marcado ? '' : c.nome) }
                          })
                        }
                      />
                      {c.nome}
                      {emOutra && !marcado && <span className="text-xs text-muted-foreground">(na regra {emOutra.nome})</span>}
                    </label>
                  )
                })}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Cadastre cargos em Pessoas › Cargos.</p>
            )}
            {tentou && erros.cargoIds && <p className="text-sm text-destructive">{erros.cargoIds}</p>}
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Salário base</legend>
            <div className="flex flex-wrap gap-4">
              {([
                ['minimo', `Salário mínimo (${formatarMoeda(config.salarioMinimo)})`],
                ['fixo', 'Valor fixo'],
              ] as const).map(([valor, rotulo]) => (
                <label key={valor} htmlFor={`base-${valor}`} className="flex cursor-pointer items-center gap-2 text-sm">
                  <input id={`base-${valor}`} type="radio" name="base" value={valor} checked={form.base === valor} onChange={() => setForm((f) => ({ ...f, base: valor }))} className="size-4" />
                  {rotulo}
                </label>
              ))}
            </div>
            {form.base === 'fixo' && (
              <InputPadrao rotulo="Salário fixo (R$)" name="valorFixo" inputMode="decimal" placeholder="Ex.: 2.200,00" value={form.valorFixo} onChange={(e) => setForm((f) => ({ ...f, valorFixo: e.target.value }))} mensagemDeErro={tentou ? erros.valorFixo : undefined} className="sm:w-60" />
            )}
          </fieldset>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <SelectNativo
                rotulo="+ Comissão de vendas"
                name="regraComissaoId"
                valor={form.regraComissaoId}
                aoMudar={(v) => setForm((f) => ({ ...f, regraComissaoId: v }))}
                opcoes={comissoes.regras.map((c) => ({ valor: c.id, rotulo: `${c.nome} — ${c.descricao}` }))}
                placeholder="Sem comissão"
                dica={
                  comissoes.carregado && !comissoes.regras.length
                    ? 'Nenhuma regra cadastrada. Cadastre na aba “Comissão de vendas”.'
                    : 'Regras da aba “Comissão de vendas”. A escolhida aqui vale para os funcionários destes cargos; o valor sai das vendas do mês.'
                }
              />
            </div>
            <InputPadrao
              rotulo="+ Vale-alimentação por dia trabalhado (R$)"
              name="valeAlimentacaoDia"
              inputMode="decimal"
              placeholder="Ex.: 25,00 (deixe vazio se não tiver)"
              value={form.valeAlimentacaoDia}
              onChange={(e) => setForm((f) => ({ ...f, valeAlimentacaoDia: e.target.value }))}
              mensagemDeErro={tentou ? erros.valeAlimentacaoDia : undefined}
            />
            <p className="self-center text-xs text-muted-foreground sm:col-span-2">
              Vale-transporte não fica na regra: é de cada funcionário, pelo trajeto aprovado em Pessoas › Vale-transporte.
            </p>
          </div>

          <fieldset className="space-y-2 rounded-md border border-border p-3">
            <legend className="px-1 text-sm font-medium">+ Adicionais de risco (conforme laudo)</legend>
            <div className="grid items-end gap-3 sm:grid-cols-2">
              <SelectNativo
                rotulo="Insalubridade (% do salário mínimo)"
                name="insalubridade"
                valor={form.insalubridade}
                aoMudar={(v) => setForm((f) => ({ ...f, insalubridade: v as GrauInsalubridade }))}
                opcoes={GRAUS_INSALUBRIDADE.map((g) => ({ valor: g.valor, rotulo: g.rotulo }))}
              />
              <div className="flex items-start gap-2 pb-2">
                <input
                  id="regra-periculosidade"
                  name="periculosidade"
                  type="checkbox"
                  className="mt-0.5 size-4"
                  checked={form.periculosidade}
                  onChange={(e) => setForm((f) => ({ ...f, periculosidade: e.target.checked }))}
                />
                <label htmlFor="regra-periculosidade" className="cursor-pointer text-sm">
                  Periculosidade (30% do salário, art. 193 da CLT)
                </label>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Inflamáveis, explosivos, eletricidade, segurança patrimonial ou motocicleta, conforme laudo. Insalubridade e periculosidade não se acumulam: o
              contracheque paga só o maior.
            </p>
          </fieldset>

          <fieldset className="space-y-2 rounded-md border border-border p-3">
            <legend className="px-1 text-sm font-medium">+ Quebra de caixa (quem trabalha com caixa)</legend>
            <div className="flex flex-wrap gap-4">
              {([
                ['nao', 'Não tem'],
                ['percentual', '% do salário base'],
                ['fixo', 'Valor fixo por mês'],
              ] as const).map(([valor, rotulo]) => (
                <div key={valor} className="flex items-center gap-2">
                  <input
                    id={`quebra-caixa-${valor}`}
                    name="quebra-caixa-tipo"
                    type="radio"
                    className="size-4"
                    checked={form.quebraTipo === valor}
                    onChange={() => setForm((f) => ({ ...f, quebraTipo: valor, quebraValor: valor === 'nao' ? '' : f.quebraValor }))}
                  />
                  <label htmlFor={`quebra-caixa-${valor}`} className="text-sm">
                    {rotulo}
                  </label>
                </div>
              ))}
            </div>
            {form.quebraTipo !== 'nao' && (
              <InputPadrao
                rotulo={form.quebraTipo === 'percentual' ? 'Quebra de caixa (% do salário base)' : 'Quebra de caixa (R$ por mês)'}
                name="quebraCaixaValor"
                inputMode="decimal"
                placeholder={form.quebraTipo === 'percentual' ? 'Ex.: 10' : 'Ex.: 150,00'}
                value={form.quebraValor}
                onChange={(e) => setForm((f) => ({ ...f, quebraValor: e.target.value }))}
                mensagemDeErro={tentou ? erros.quebraCaixa : undefined}
                className="sm:w-72"
              />
            )}
            <p className="text-xs text-muted-foreground">
              Valor conforme a convenção coletiva da categoria. Tem natureza salarial: entra na base do INSS e do FGTS.
            </p>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">+ Adicionais fixos por mês</legend>
            {form.adicionais.map((a, i) => {
              const mudar = (campo: 'descricao' | 'valor' | 'incideInss', valor: string) =>
                setForm((f) => ({ ...f, adicionais: f.adicionais.map((x, idx) => (idx === i ? { ...x, [campo]: valor } : x)) }))
              return (
                <div key={i} className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-[1fr_9rem_auto_auto] sm:items-end">
                  <InputPadrao rotulo={`Descrição ${i + 1}`} name={`adicional-${i}-descricao`} placeholder="Ex.: Gratificação de função" value={a.descricao} onChange={(e) => mudar('descricao', e.target.value)} />
                  <InputPadrao rotulo={`Valor ${i + 1} (R$)`} name={`adicional-${i}-valor`} inputMode="decimal" value={a.valor} onChange={(e) => mudar('valor', e.target.value)} />
                  <fieldset className="space-y-1">
                    <legend className="text-sm font-medium">
                      Entra na base do INSS?<span className="ml-0.5 text-destructive">*</span>
                    </legend>
                    <div className="flex h-10 items-center gap-3">
                      {(['sim', 'nao'] as const).map((v) => (
                        <label key={v} htmlFor={`adicional-${i}-inss-${v}`} className="flex cursor-pointer items-center gap-1.5 text-sm">
                          <input
                            id={`adicional-${i}-inss-${v}`}
                            type="radio"
                            name={`adicional-${i}-incide-inss`}
                            value={v}
                            checked={a.incideInss === v}
                            onChange={() => mudar('incideInss', v)}
                            className="size-4"
                          />
                          {v === 'sim' ? 'Sim' : 'Não'}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    name={`remover-adicional-${i}`}
                    aria-label={`Remover o adicional ${a.descricao || i + 1}`}
                    title={`Remover o adicional ${a.descricao || i + 1}`}
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() => setForm((f) => ({ ...f, adicionais: f.adicionais.filter((_, idx) => idx !== i) }))}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </Button>
                  {a.incideInss === 'nao' && (
                    <p className="text-xs text-muted-foreground sm:col-span-4">
                      Pago no contracheque fora da base do INSS (e, por isso, também fora do FGTS e do IR). Use só para verbas indenizatórias; na dúvida, confirme com o contador.
                    </p>
                  )}
                </div>
              )
            })}
            <Button type="button" variant="outline" size="sm" onClick={() => setForm((f) => ({ ...f, adicionais: [...f.adicionais, { descricao: '', valor: '', incideInss: '' }] }))}>
              + Adicional fixo
            </Button>
            {tentou && erros.adicionais && <p className="text-sm text-destructive">{erros.adicionais}</p>}
          </fieldset>

          <Aviso>
            <strong>Resumo:</strong> {form.base === 'minimo' ? 'Mínimo' : 'Fixo'} {formatarMoeda(salarioBase)}
            {form.regraComissaoId && ' + comissão'}
            {interpretarValor(form.valeAlimentacaoDia) ? ` + V.A. ${formatarMoeda(interpretarValor(form.valeAlimentacaoDia))}/dia` : ''}
            {form.insalubridade !== 'nao' ? ` + insalubridade ${GRAUS_INSALUBRIDADE.find((g) => g.valor === form.insalubridade)?.percentual ?? 0}%` : ''}
            {form.periculosidade ? ' + periculosidade 30%' : ''}
            {form.quebraTipo === 'percentual' && form.quebraValor ? ` + quebra de caixa ${form.quebraValor}%` : ''}
            {form.quebraTipo === 'fixo' && interpretarValor(form.quebraValor) ? ` + quebra de caixa ${formatarMoeda(interpretarValor(form.quebraValor))}` : ''}
            {form.adicionais.length ? ` + ${form.adicionais.length} adicional(is)` : ''}
          </Aviso>
        </form>
      </Modal>
    </>
  )
}

function textoNumero(v: number | null | undefined) {
  return v == null || Number.isNaN(v) ? '' : String(v).replace('.', ',')
}

function AbaValoresLegais({ config, aoSalvar }: { config: ConfigFolha; aoSalvar: (c: ConfigFolha) => void }) {
  const inicial = () => ({
    minimo: formatarValor(config.salarioMinimo),
    faixas: config.tabelaInss.map((f) => ({ ate: formatarValor(f.ate), aliquota: textoNumero(f.aliquota) })),
    irrf: config.tabelaIrrf.map((f) => ({ ate: formatarValor(f.ate), aliquota: textoNumero(f.aliquota), deducao: formatarValor(f.deducao) })),
    divisor: textoDoNumero(config.divisorHora),
    adicional: textoDoNumero(config.adicionalHoraExtra),
    adicional100: textoDoNumero(config.adicionalHoraExtra100),
    noturno: textoDoNumero(config.adicionalNoturno),
    fgts: textoNumero(config.aliquotaFgts),
    vt: textoNumero(config.percentualValeTransporte),
    dependente: formatarValor(config.deducaoDependenteIrrf),
    simplificado: formatarValor(config.descontoSimplificadoIrrf),
    isencaoAte: formatarValor(config.redutorIrrf.isencaoAte),
    reducaoMaxima: formatarValor(config.redutorIrrf.reducaoMaxima),
    reducaoAte: formatarValor(config.redutorIrrf.reducaoAte),
    constante: formatarValor(config.redutorIrrf.constante),
    fator: textoNumero(config.redutorIrrf.fator),
  })
  const [f, setF] = useState(inicial)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const [buscandoBc, setBuscandoBc] = useState(false)
  const [retornoBc, setRetornoBc] = useState<{ tipo: 'info' | 'erro'; texto: string } | null>(null)

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setF(inicial()), [config])

  async function buscarNoBancoCentral() {
    setBuscandoBc(true)
    setRetornoBc(null)
    try {
      const { data } = await clienteHttp.get<SalarioMinimoOficial>('/configuracoes-rh/salario-minimo-oficial')
      set('minimo', formatarValor(data.valor))
      const igual = Math.abs(data.valor - config.salarioMinimo) < 0.01
      setRetornoBc({
        tipo: 'info',
        texto: igual
          ? `Banco Central: ${formatarMoeda(data.valor)} desde ${dataBr(data.vigenteDesde)}. É o mesmo valor já salvo.`
          : `Banco Central: ${formatarMoeda(data.valor)} desde ${dataBr(data.vigenteDesde)}. Valor preenchido no campo: confira e clique em “Salvar valores legais”.`,
      })
    } catch (err) {
      setRetornoBc({ tipo: 'erro', texto: mensagemDeErroApi(err, 'Não foi possível consultar o Banco Central agora.') })
    } finally {
      setBuscandoBc(false)
    }
  }

  const set = <K extends keyof ReturnType<typeof inicial>>(k: K, v: ReturnType<typeof inicial>[K]) => setF((x) => ({ ...x, [k]: v }))
  const valor = (t: string) => interpretarValor(t) ?? NaN

  const nova: ConfigFolha = {
    salarioMinimo: valor(f.minimo),
    tabelaInss: f.faixas.map((x) => ({ ate: x.ate.trim() ? valor(x.ate) : null, aliquota: pct(x.aliquota) })),
    divisorHora: Number(f.divisor),
    adicionalHoraExtra: Number(f.adicional),
    adicionalHoraExtra100: Number(f.adicional100),
    adicionalNoturno: Number(f.noturno),
    tabelaIrrf: f.irrf.map((x) => ({ ate: x.ate.trim() ? valor(x.ate) : null, aliquota: pct(x.aliquota), deducao: x.deducao.trim() ? valor(x.deducao) : 0 })),
    deducaoDependenteIrrf: valor(f.dependente),
    descontoSimplificadoIrrf: valor(f.simplificado),
    redutorIrrf: {
      isencaoAte: valor(f.isencaoAte),
      reducaoMaxima: valor(f.reducaoMaxima),
      reducaoAte: valor(f.reducaoAte),
      constante: valor(f.constante),
      fator: pct(f.fator),
    },
    aliquotaFgts: pct(f.fgts),
    percentualValeTransporte: pct(f.vt),
  }
  const erroValidacao = validarConfigFolha(nova)

  async function salvar(e: FormEvent) {
    e.preventDefault()
    if (erroValidacao) return setErro(erroValidacao)
    setSalvando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.put<{ config: ConfigFolha }>('/configuracoes-rh', nova)
      aoSalvar(data.config)
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível salvar.'))
    } finally {
      setSalvando(false)
    }
  }

  const exemploIrrf = erroValidacao ? null : calcularIrrf(6000, calcularInss(6000, nova.tabelaInss), 0, nova)

  return (
    <form onSubmit={salvar} noValidate className="max-w-3xl space-y-5">
      <Aviso tipo="alerta">
        Estes valores mudam todo ano. Os preenchidos de início são de referência (2026) — <strong>confira os vigentes em janeiro antes de fechar a folha</strong>{' '}
        (salário mínimo, tabela do INSS e do IRRF).
      </Aviso>
      {erro && <Aviso tipo="erro">{erro}</Aviso>}
      {!erro && erroValidacao && <Aviso tipo="erro">{erroValidacao}</Aviso>}

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Salário e adicionais (CLT)</legend>
        {/* items-end: rótulo que quebra em 2 linhas não desalinha os campos da mesma linha. */}
        <div className="grid items-end gap-3 sm:grid-cols-4">
          <InputPadrao rotulo="Salário mínimo (R$)" name="salarioMinimo" inputMode="decimal" value={f.minimo} onChange={(e) => set('minimo', e.target.value)} />
          <InputPadrao rotulo="Divisor da hora" name="divisorHora" type="number" value={f.divisor} onChange={(e) => set('divisor', e.target.value)} />
          <InputPadrao rotulo="Hora extra em dia útil (%)" name="adicionalHoraExtra" type="number" min={50} value={f.adicional} onChange={(e) => set('adicional', e.target.value)} />
          <InputPadrao rotulo="Hora extra em folga/feriado (%)" name="adicionalHoraExtra100" type="number" min={100} value={f.adicional100} onChange={(e) => set('adicional100', e.target.value)} />
          <InputPadrao rotulo="Adicional noturno (%)" name="adicionalNoturno" type="number" min={20} value={f.noturno} onChange={(e) => set('noturno', e.target.value)} />
          <InputPadrao rotulo="FGTS (%)" name="aliquotaFgts" inputMode="decimal" value={f.fgts} onChange={(e) => set('fgts', e.target.value)} />
          <InputPadrao rotulo="Desconto do vale-transporte (até %)" name="percentualValeTransporte" inputMode="decimal" value={f.vt} onChange={(e) => set('vt', e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" name="buscar-salario-minimo-bc" disabled={buscandoBc} onClick={buscarNoBancoCentral}>
            {buscandoBc ? 'Consultando o Banco Central…' : 'Buscar salário mínimo no Banco Central'}
          </Button>
          {retornoBc && (
            <p role="status" className={cn('text-xs', retornoBc.tipo === 'erro' ? 'text-destructive' : 'text-muted-foreground')}>
              {retornoBc.tipo === 'erro' ? 'Erro: ' : ''}
              {retornoBc.texto}
            </p>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          Mínimos legais: hora extra 50% (CF art. 7º, XVI), 100% em descanso, noturno 20% com hora de 52min30s (art. 73), vale-transporte até 6% (Lei 7.418/1985), FGTS 8%.
          Divisor 220 para 44h semanais (200 para 40h).
        </p>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Faixas do INSS (progressivo)</legend>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border">
              <Th>Faixa</Th>
              <Th>Salário até (R$)</Th>
              <Th>Alíquota (%)</Th>
              <Th className="sr-only">Ações</Th>
            </tr>
          </thead>
          <tbody>
            {f.faixas.map((x, i) => (
              <tr key={i} className="border-b border-border last:border-0">
                <td className="px-2 py-1.5">{i + 1}ª</td>
                <td className="px-2 py-1.5">
                  <label className="sr-only" htmlFor={`inss-${i}-ate`}>INSS faixa {i + 1}: salário até</label>
                  <input id={`inss-${i}-ate`} name={`inss-${i}-ate`} inputMode="decimal" value={x.ate} onChange={(e) => set('faixas', f.faixas.map((y, idx) => (idx === i ? { ...y, ate: e.target.value } : y)))} className={cn(classesCampo, 'w-40')} />
                </td>
                <td className="px-2 py-1.5">
                  <label className="sr-only" htmlFor={`inss-${i}-aliquota`}>INSS faixa {i + 1}: alíquota</label>
                  <input id={`inss-${i}-aliquota`} name={`inss-${i}-aliquota`} inputMode="decimal" value={x.aliquota} onChange={(e) => set('faixas', f.faixas.map((y, idx) => (idx === i ? { ...y, aliquota: e.target.value } : y)))} className={cn(classesCampo, 'w-24')} />
                </td>
                <td className="px-2 py-1.5">
                  <Button type="button" variant="ghost" size="sm" aria-label={`Remover faixa ${i + 1} do INSS`} onClick={() => set('faixas', f.faixas.filter((_, idx) => idx !== i))}>Remover</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Button type="button" variant="outline" size="sm" onClick={() => set('faixas', [...f.faixas, { ate: '', aliquota: '' }])}>+ Faixa do INSS</Button>
        {!erroValidacao && (
          <p className="text-xs text-muted-foreground">
            Exemplo: salário de {formatarMoeda(3000)} → INSS {formatarMoeda(calcularInss(3000, nova.tabelaInss))}. Teto: {formatarMoeda(calcularInss(1e9, nova.tabelaInss))}.
          </p>
        )}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Faixas do IRRF (mensal)</legend>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border">
              <Th>Faixa</Th>
              <Th>Base até (R$)</Th>
              <Th>Alíquota (%)</Th>
              <Th>Parcela a deduzir (R$)</Th>
              <Th className="sr-only">Ações</Th>
            </tr>
          </thead>
          <tbody>
            {f.irrf.map((x, i) => (
              <tr key={i} className="border-b border-border last:border-0">
                <td className="px-2 py-1.5">{i + 1}ª</td>
                <td className="px-2 py-1.5">
                  <label className="sr-only" htmlFor={`irrf-${i}-ate`}>IRRF faixa {i + 1}: base até</label>
                  <input id={`irrf-${i}-ate`} name={`irrf-${i}-ate`} inputMode="decimal" placeholder={i === f.irrf.length - 1 ? 'sem limite' : ''} value={x.ate} onChange={(e) => set('irrf', f.irrf.map((y, idx) => (idx === i ? { ...y, ate: e.target.value } : y)))} className={cn(classesCampo, 'w-36')} />
                </td>
                <td className="px-2 py-1.5">
                  <label className="sr-only" htmlFor={`irrf-${i}-aliquota`}>IRRF faixa {i + 1}: alíquota</label>
                  <input id={`irrf-${i}-aliquota`} name={`irrf-${i}-aliquota`} inputMode="decimal" value={x.aliquota} onChange={(e) => set('irrf', f.irrf.map((y, idx) => (idx === i ? { ...y, aliquota: e.target.value } : y)))} className={cn(classesCampo, 'w-24')} />
                </td>
                <td className="px-2 py-1.5">
                  <label className="sr-only" htmlFor={`irrf-${i}-deducao`}>IRRF faixa {i + 1}: parcela a deduzir</label>
                  <input id={`irrf-${i}-deducao`} name={`irrf-${i}-deducao`} inputMode="decimal" value={x.deducao} onChange={(e) => set('irrf', f.irrf.map((y, idx) => (idx === i ? { ...y, deducao: e.target.value } : y)))} className={cn(classesCampo, 'w-32')} />
                </td>
                <td className="px-2 py-1.5">
                  <Button type="button" variant="ghost" size="sm" aria-label={`Remover faixa ${i + 1} do IRRF`} onClick={() => set('irrf', f.irrf.filter((_, idx) => idx !== i))}>Remover</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Button type="button" variant="outline" size="sm" onClick={() => set('irrf', [...f.irrf, { ate: '', aliquota: '', deducao: '' }])}>+ Faixa do IRRF</Button>
        <div className="grid gap-3 sm:grid-cols-2">
          <InputPadrao rotulo="Dedução por dependente (R$)" name="deducaoDependenteIrrf" inputMode="decimal" value={f.dependente} onChange={(e) => set('dependente', e.target.value)} />
          <InputPadrao rotulo="Desconto simplificado mensal (R$)" name="descontoSimplificadoIrrf" inputMode="decimal" value={f.simplificado} onChange={(e) => set('simplificado', e.target.value)} />
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Redutor do IRRF (Lei 15.270/2025)</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          <InputPadrao rotulo="Isenção para rendimento até (R$)" name="redutorIsencaoAte" inputMode="decimal" value={f.isencaoAte} onChange={(e) => set('isencaoAte', e.target.value)} />
          <InputPadrao rotulo="Redução máxima (R$)" name="redutorReducaoMaxima" inputMode="decimal" value={f.reducaoMaxima} onChange={(e) => set('reducaoMaxima', e.target.value)} />
          <InputPadrao rotulo="Redução parcial até (R$)" name="redutorReducaoAte" inputMode="decimal" value={f.reducaoAte} onChange={(e) => set('reducaoAte', e.target.value)} />
          <InputPadrao rotulo="Redução parcial: constante (R$)" name="redutorConstante" inputMode="decimal" value={f.constante} onChange={(e) => set('constante', e.target.value)} />
          <InputPadrao rotulo="Redução parcial: fator" name="redutorFator" inputMode="decimal" value={f.fator} onChange={(e) => set('fator', e.target.value)} />
        </div>
        <p className="text-xs text-muted-foreground">
          Rendimento até a isenção: o imposto é zerado (até a redução máxima). Entre a isenção e o limite parcial: redução = constante − fator × rendimento.
          {exemploIrrf && ` Exemplo: ${formatarMoeda(6000)} sem dependentes → IRRF ${formatarMoeda(exemploIrrf.valor)} (redução de ${formatarMoeda(exemploIrrf.reducao)}).`}
        </p>
      </fieldset>

      <BotaoPrimario type="submit" disabled={salvando}>{salvando ? 'Salvando...' : 'Salvar valores legais'}</BotaoPrimario>
    </form>
  )
}

export default function PaginaSalarios() {
  return (
    <ProtegerRota chaveDaPagina="salarios">
      <ConteudoSalarios />
    </ProtegerRota>
  )
}
