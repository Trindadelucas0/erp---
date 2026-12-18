'use client'

/**
 * Pessoas › Salários › aba "Premiações": prêmios em R$ por assiduidade, meta de vendas
 * ou meta de separação, por cargo. Ver lib/rh/premiacoes.
 */
import { FormEvent, useMemo, useState } from 'react'
import { LinhaTabelaClicavel } from '@/components/compartilhado/linha-tabela-clicavel'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Modal } from '@/components/ui/modal'
import { Aviso, LinhaVazia, LinhasCarregando, SelectNativo, Th, mensagemDeErroApi, useColecao } from '@/components/pessoas/comum'
import { cn } from '@/lib/utils'
import type { Cargo } from '@/lib/rh/desempenho'
import { formatarValor, interpretarValor } from '@/lib/rh/folha'
import {
  INDICADORES_SEPARACAO,
  TIPOS_PREMIACAO,
  descreverCondicao,
  descreverPremio,
  limparRegraPremiacao,
  rotuloTipoPremiacao,
  validarRegraPremiacao,
  type RegraPremiacao,
  type TipoPremiacao,
} from '@/lib/rh/premiacoes'
import { clienteHttp } from '@/services/api'

type Form = {
  nome: string
  tipo: TipoPremiacao | ''
  cargoIds: string[]
  valor: string
  ativo: boolean
  assiduidadeMinima: string
  pontualidadeMinima: string
  baseMetaVendas: string
  atingimentoMinimo: string
  indicadorSeparacao: string
  metaSeparacao: string
}

const VAZIO: Form = {
  nome: '',
  tipo: '',
  cargoIds: [],
  valor: '',
  ativo: true,
  assiduidadeMinima: '100',
  pontualidadeMinima: '',
  baseMetaVendas: 'vendedor',
  atingimentoMinimo: '100',
  indicadorSeparacao: '',
  metaSeparacao: '',
}

const textoNumero = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','))
const lerNumero = (t: string) => {
  const limpo = t.trim()
  if (!limpo) return null
  const v = Number(limpo.includes(',') ? limpo.replace(/\./g, '').replace(',', '.') : limpo)
  return Number.isFinite(v) ? v : NaN
}

function paraForm(r: RegraPremiacao): Form {
  return {
    nome: r.nome,
    tipo: r.tipo,
    cargoIds: r.cargoIds ?? [],
    valor: formatarValor(r.valor),
    ativo: r.ativo !== false,
    assiduidadeMinima: textoNumero(r.assiduidadeMinima ?? 100),
    pontualidadeMinima: textoNumero(r.pontualidadeMinima),
    baseMetaVendas: r.baseMetaVendas ?? 'vendedor',
    atingimentoMinimo: textoNumero(r.atingimentoMinimo ?? 100),
    indicadorSeparacao: r.indicadorSeparacao ?? '',
    metaSeparacao: textoNumero(r.metaSeparacao),
  }
}

function paraDados(f: Form) {
  return limparRegraPremiacao({
    nome: f.nome,
    tipo: f.tipo,
    cargoIds: f.cargoIds,
    valor: interpretarValor(f.valor) ?? (f.valor.trim() ? NaN : null),
    ativo: f.ativo,
    assiduidadeMinima: lerNumero(f.assiduidadeMinima),
    pontualidadeMinima: lerNumero(f.pontualidadeMinima),
    baseMetaVendas: f.baseMetaVendas,
    atingimentoMinimo: lerNumero(f.atingimentoMinimo),
    indicadorSeparacao: f.indicadorSeparacao,
    metaSeparacao: lerNumero(f.metaSeparacao),
  })
}

export function PainelPremiacoes({
  regras,
  cargos,
  aoMensagem,
}: {
  regras: ReturnType<typeof useColecao<RegraPremiacao>>
  cargos: Cargo[]
  aoMensagem: (m: string) => void
}) {
  const [aberto, setAberto] = useState(false)
  const [idEdicao, setIdEdicao] = useState<string | null>(null)
  const [form, setForm] = useState<Form>(VAZIO)
  const [tentou, setTentou] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const dados = useMemo(() => paraDados(form), [form])
  const erros = useMemo(() => validarRegraPremiacao(dados), [dados])
  const nomeCargo = (id: string) => cargos.find((c) => c.id === id)?.nome

  function abrir(r?: RegraPremiacao) {
    setIdEdicao(r?.id ?? null)
    setForm(r ? paraForm(r) : VAZIO)
    setTentou(false)
    setErro('')
    setAberto(true)
  }

  async function recarregar() {
    await regras.recarregar()
  }

  async function salvar(e: FormEvent) {
    e.preventDefault()
    setTentou(true)
    if (Object.keys(erros).length) return setErro('Corrija os itens destacados antes de salvar.')
    setSalvando(true)
    try {
      if (idEdicao) await clienteHttp.put(`/regras-premiacao/${idEdicao}`, dados)
      else await clienteHttp.post('/regras-premiacao', dados)
      setAberto(false)
      aoMensagem(`Premiação ${dados.nome} salva.`)
      await recarregar()
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível salvar a premiação.'))
    } finally {
      setSalvando(false)
    }
  }

  async function excluir() {
    if (!idEdicao) return
    setSalvando(true)
    try {
      await clienteHttp.delete(`/regras-premiacao/${idEdicao}`)
      setAberto(false)
      aoMensagem(`Premiação ${form.nome} excluída.`)
      await recarregar()
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível excluir a premiação.'))
    } finally {
      setSalvando(false)
    }
  }

  const campo = (chave: keyof Form) => (tentou ? erros[chave] : undefined)
  const indicador = INDICADORES_SEPARACAO.find((i) => i.valor === form.indicadorSeparacao)

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Prêmio em R$ no mês para quem ocupa os cargos da regra e cumpre a condição. Um cargo pode ter várias premiações: os prêmios somam. Ao gerar o
          contracheque, o prêmio entra nos proventos (sem INSS e FGTS, com IRRF); quem não cumpriu aparece nos avisos com o motivo.
        </p>
        <BotaoPrimario type="button" name="nova-premiacao" onClick={() => abrir()}>
          + Nova premiação
        </BotaoPrimario>
      </div>
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b border-border bg-muted/50">
              <Th>Premiação</Th>
              <Th>Tipo</Th>
              <Th>Cargos</Th>
              <Th>Condição</Th>
              <Th>Prêmio</Th>
              <Th>Situação</Th>
            </tr>
          </thead>
          <tbody>
            {regras.carregando && <LinhasCarregando colunas={6} />}
            {!regras.carregando && !regras.itens.length && (
              <LinhaVazia colunas={6}>Nenhuma premiação. Ex.: “Assiduidade: R$ 150,00 para quem não faltar no mês”.</LinhaVazia>
            )}
            {!regras.carregando &&
              regras.itens.map((r) => (
                <LinhaTabelaClicavel key={r.id} aoClicar={() => abrir(r)} ariaLabel={`Abrir premiação ${r.nome}`}>
                  <td className="px-2 py-2 font-medium">{r.nome}</td>
                  <td className="px-2 py-2">{rotuloTipoPremiacao(r.tipo)}</td>
                  <td className="px-2 py-2">{(r.cargoIds ?? []).map(nomeCargo).filter(Boolean).join(', ') || '—'}</td>
                  <td className="px-2 py-2 text-muted-foreground">{descreverCondicao(r)}</td>
                  <td className="px-2 py-2 tabular-nums">{descreverPremio(r)}</td>
                  <td className="px-2 py-2">{r.ativo === false ? 'Inativa' : 'Ativa'}</td>
                </LinhaTabelaClicavel>
              ))}
          </tbody>
        </table>
      </div>
      {regras.erro && <Aviso tipo="erro" className="mt-3">{regras.erro}</Aviso>}

      <Modal
        aberto={aberto}
        aoFechar={() => !salvando && setAberto(false)}
        titulo={idEdicao ? `Editar premiação — ${form.nome}` : 'Nova premiação'}
        largura="2xl"
        rodape={
          <>
            {idEdicao && (
              <Button type="button" variant="outline" name="excluir-premiacao" className="mr-auto text-destructive" onClick={excluir} disabled={salvando}>
                Excluir premiação
              </Button>
            )}
            <Button type="button" variant="outline" name="cancelar-premiacao" onClick={() => setAberto(false)} disabled={salvando}>
              Cancelar
            </Button>
            <BotaoPrimario type="submit" form="form-premiacao" name="salvar-premiacao" disabled={salvando}>
              {salvando ? 'Salvando...' : 'Salvar premiação'}
            </BotaoPrimario>
          </>
        }
      >
        <form id="form-premiacao" onSubmit={salvar} noValidate className="space-y-4">
          {erro && <Aviso tipo="erro">{erro}</Aviso>}

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              Tipo de premiação<span className="ml-0.5 text-destructive">*</span>
            </legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {TIPOS_PREMIACAO.map((t) => (
                <label
                  key={t.valor}
                  htmlFor={`premiacao-tipo-${t.valor}`}
                  className={cn('flex cursor-pointer gap-2 rounded-md border p-3 text-sm', form.tipo === t.valor ? 'border-primary bg-primary/5' : 'border-border')}
                >
                  <input
                    id={`premiacao-tipo-${t.valor}`}
                    type="radio"
                    name="tipo"
                    value={t.valor}
                    checked={form.tipo === t.valor}
                    onChange={() => setForm((f) => ({ ...f, tipo: t.valor, nome: f.nome || t.rotulo }))}
                    className="mt-0.5 size-4"
                  />
                  <span>
                    <span className="block font-medium">{t.rotulo}</span>
                    <span className="block text-xs text-muted-foreground">{t.ajuda}</span>
                  </span>
                </label>
              ))}
            </div>
            {campo('tipo') && <p className="text-sm text-destructive">{campo('tipo')}</p>}
          </fieldset>

          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
            <InputPadrao
              id="premiacao-nome"
              rotulo="Nome da premiação"
              name="nome"
              obrigatorio
              placeholder="Ex.: Assiduidade da logística"
              value={form.nome}
              onChange={(e) => setForm((f) => ({ ...f, nome: e.target.value }))}
              mensagemDeErro={campo('nome')}
            />
            <InputPadrao
              id="premiacao-valor"
              rotulo="Prêmio no mês (R$)"
              name="valor"
              obrigatorio
              inputMode="decimal"
              placeholder="Ex.: 150,00"
              value={form.valor}
              onChange={(e) => setForm((f) => ({ ...f, valor: e.target.value }))}
              mensagemDeErro={campo('valor')}
            />
          </div>

          {form.tipo === 'assiduidade' && (
            <fieldset className="space-y-3 rounded-md border border-border p-3">
              <legend className="px-1 text-sm font-medium">Condição: assiduidade (pelo ponto)</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <InputPadrao
                  id="premiacao-assiduidade-minima"
                  rotulo="Assiduidade mínima (%)"
                  name="assiduidadeMinima"
                  inputMode="decimal"
                  value={form.assiduidadeMinima}
                  onChange={(e) => setForm((f) => ({ ...f, assiduidadeMinima: e.target.value }))}
                  mensagemDeErro={campo('assiduidadeMinima')}
                />
                <InputPadrao
                  id="premiacao-pontualidade-minima"
                  rotulo="Pontualidade mínima (%) — opcional"
                  name="pontualidadeMinima"
                  inputMode="decimal"
                  placeholder="Em branco = não exige"
                  value={form.pontualidadeMinima}
                  onChange={(e) => setForm((f) => ({ ...f, pontualidadeMinima: e.target.value }))}
                  mensagemDeErro={campo('pontualidadeMinima')}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                Assiduidade = dias trabalhados ÷ dias previstos na jornada (100% = nenhuma falta). Pontualidade = dias sem atraso ÷ dias trabalhados.
              </p>
            </fieldset>
          )}

          {form.tipo === 'meta_vendas' && (
            <fieldset className="space-y-3 rounded-md border border-border p-3">
              <legend className="px-1 text-sm font-medium">Condição: meta de vendas do mês</legend>
              <div className="flex flex-wrap gap-4">
                {([
                  ['vendedor', 'Meta do próprio vendedor'],
                  ['empresa', 'Meta geral da empresa'],
                ] as const).map(([valor, rotulo]) => (
                  <label key={valor} htmlFor={`premiacao-base-${valor}`} className="flex cursor-pointer items-center gap-2 text-sm">
                    <input
                      id={`premiacao-base-${valor}`}
                      type="radio"
                      name="baseMetaVendas"
                      value={valor}
                      checked={form.baseMetaVendas === valor}
                      onChange={() => setForm((f) => ({ ...f, baseMetaVendas: valor }))}
                      className="size-4"
                    />
                    {rotulo}
                  </label>
                ))}
              </div>
              {campo('baseMetaVendas') && <p className="text-sm text-destructive">{campo('baseMetaVendas')}</p>}
              <InputPadrao
                id="premiacao-atingimento-minimo"
                rotulo="Percentual da meta a atingir (%)"
                name="atingimentoMinimo"
                inputMode="decimal"
                value={form.atingimentoMinimo}
                onChange={(e) => setForm((f) => ({ ...f, atingimentoMinimo: e.target.value }))}
                mensagemDeErro={campo('atingimentoMinimo')}
                className="sm:w-48"
              />
              <p className="text-xs text-muted-foreground">
                As metas do mês são cadastradas em Configurações › Vendas › Metas de Vendas. 100% = bater a meta; 110% = passar 10% da meta.
              </p>
            </fieldset>
          )}

          {form.tipo === 'meta_separacao' && (
            <fieldset className="space-y-3 rounded-md border border-border p-3">
              <legend className="px-1 text-sm font-medium">Condição: meta de separação (WMS)</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <SelectNativo
                  rotulo="Indicador"
                  name="indicadorSeparacao"
                  obrigatorio
                  valor={form.indicadorSeparacao}
                  aoMudar={(v) => setForm((f) => ({ ...f, indicadorSeparacao: v }))}
                  opcoes={INDICADORES_SEPARACAO.map((i) => ({ valor: i.valor, rotulo: i.rotulo }))}
                  mensagemDeErro={campo('indicadorSeparacao')}
                />
                <InputPadrao
                  id="premiacao-meta-separacao"
                  rotulo={`Meta no mês${indicador ? ` (${indicador.unidade})` : ''}`}
                  name="metaSeparacao"
                  inputMode="decimal"
                  placeholder={indicador?.percentual ? 'Ex.: 98' : 'Ex.: 60'}
                  value={form.metaSeparacao}
                  onChange={(e) => setForm((f) => ({ ...f, metaSeparacao: e.target.value }))}
                  mensagemDeErro={campo('metaSeparacao')}
                />
              </div>
              <p className="text-xs text-muted-foreground">Os números vêm das missões de separação de cada pessoa no mês (tela Minha missão).</p>
            </fieldset>
          )}

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              Cargos que recebem esta premiação<span className="ml-0.5 text-destructive">*</span>
            </legend>
            {cargos.length ? (
              <div className="flex flex-wrap gap-2">
                {cargos.map((c) => {
                  const marcado = form.cargoIds.includes(c.id)
                  return (
                    <label
                      key={c.id}
                      htmlFor={`premiacao-cargo-${c.id}`}
                      className={cn('flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm', marcado ? 'border-primary bg-primary/5' : 'border-border')}
                    >
                      <input
                        id={`premiacao-cargo-${c.id}`}
                        type="checkbox"
                        name="cargoIds"
                        value={c.id}
                        checked={marcado}
                        className="size-4"
                        onChange={() =>
                          setForm((f) => ({ ...f, cargoIds: marcado ? f.cargoIds.filter((x) => x !== c.id) : [...f.cargoIds, c.id] }))
                        }
                      />
                      {c.nome}
                    </label>
                  )
                })}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Cadastre cargos em Pessoas › Cargos.</p>
            )}
            {campo('cargoIds') && <p className="text-sm text-destructive">{campo('cargoIds')}</p>}
          </fieldset>

          <label htmlFor="premiacao-ativo" className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              id="premiacao-ativo"
              type="checkbox"
              name="ativo"
              checked={form.ativo}
              onChange={(e) => setForm((f) => ({ ...f, ativo: e.target.checked }))}
              className="size-4"
            />
            Premiação ativa (desmarque para pausar sem excluir)
          </label>

          {form.tipo && !Object.keys(erros).length && (
            <p id="premiacao-resumo" className="rounded-md bg-muted/50 p-3 text-sm">
              <strong>Resumo:</strong> {descreverCondicao(dados)} → {descreverPremio(dados)} para{' '}
              {dados.cargoIds.map(nomeCargo).filter(Boolean).join(', ')}.
            </p>
          )}
        </form>
      </Modal>
    </>
  )
}
