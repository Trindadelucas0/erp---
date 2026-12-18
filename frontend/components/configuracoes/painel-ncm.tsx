'use client'

/**
 * Configurações › Fiscal › NCM: cadastro dos NCMs com a parametrização fiscal que a nota usa
 * (CST do ICMS, redução de base, alíquota interna própria, PIS/COFINS, CEST e IPI).
 * O cadastro de produtos só aceita NCM daqui. Dá para editar vários de uma vez.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { Modal } from '@/components/ui/modal'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, LinhaVazia, LinhasCarregando, Th, mensagemDeErroApi } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'
import {
  CSTS_ICMS,
  REGIMES_PIS_COFINS,
  formatarNcm,
  regimePisCofins,
  validarNcm,
  validarParametros,
  type Ncm,
} from '@/lib/ncm'

type NcmLista = Ncm & { produtos: number }

type FormNcm = {
  codigo: string
  descricao: string
  cstIcms: string
  reducaoBaseIcms: string
  aliquotaIcmsInterna: string
  regimePisCofins: string
  cest: string
  aliquotaIpi: string
  mvaSt: string
  ativo: boolean
}

const FORM_VAZIO: FormNcm = {
  codigo: '',
  descricao: '',
  cstIcms: '00',
  reducaoBaseIcms: '',
  aliquotaIcmsInterna: '',
  regimePisCofins: 'tributado',
  cest: '',
  aliquotaIpi: '',
  mvaSt: '',
  ativo: true,
}

const numeroBr = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','))

function paraForm(n: Ncm): FormNcm {
  return {
    codigo: n.codigo,
    descricao: n.descricao,
    cstIcms: n.cstIcms,
    reducaoBaseIcms: n.reducaoBaseIcms ? numeroBr(n.reducaoBaseIcms) : '',
    aliquotaIcmsInterna: numeroBr(n.aliquotaIcmsInterna),
    regimePisCofins: n.regimePisCofins,
    cest: n.cest,
    aliquotaIpi: n.aliquotaIpi ? numeroBr(n.aliquotaIpi) : '',
    mvaSt: numeroBr(n.mvaSt),
    ativo: n.ativo !== false,
  }
}

/** Campos que a edição em massa pode alterar. */
type CampoMassa = 'cstIcms' | 'reducaoBaseIcms' | 'aliquotaIcmsInterna' | 'regimePisCofins' | 'cest' | 'aliquotaIpi' | 'mvaSt' | 'ativo'

const ROTULOS_MASSA: Record<CampoMassa, string> = {
  cstIcms: 'Situação do ICMS (CST)',
  reducaoBaseIcms: 'Redução da base do ICMS (%)',
  aliquotaIcmsInterna: 'Alíquota interna própria (%)',
  regimePisCofins: 'PIS/COFINS',
  cest: 'CEST',
  aliquotaIpi: 'Alíquota de IPI (%)',
  mvaSt: 'MVA do ST (%)',
  ativo: 'Situação do cadastro',
}

function CampoNumero({ id, rotulo, valor, aoMudar, ajuda, desabilitado }: { id: string; rotulo: string; valor: string; aoMudar: (v: string) => void; ajuda?: string; desabilitado?: boolean }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {rotulo}
      </label>
      <input id={id} name={id} inputMode="decimal" value={valor} onChange={(e) => aoMudar(e.target.value)} disabled={desabilitado} className={classesCampo} />
      {ajuda && <p className="text-xs text-muted-foreground">{ajuda}</p>}
    </div>
  )
}

function CamposFiscais({ form, aoMudar, prefixo }: { form: FormNcm; aoMudar: (f: Partial<FormNcm>) => void; prefixo: string }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1.5">
        <label htmlFor={`${prefixo}-cst-icms`} className="text-sm font-medium">
          Situação do ICMS (CST)
        </label>
        <select id={`${prefixo}-cst-icms`} name={`${prefixo}-cst-icms`} value={form.cstIcms} onChange={(e) => aoMudar({ cstIcms: e.target.value })} className={classesCampo}>
          {CSTS_ICMS.map((c) => (
            <option key={c.valor} value={c.valor}>
              {c.rotulo}
            </option>
          ))}
        </select>
      </div>
      <CampoNumero
        id={`${prefixo}-reducao`}
        rotulo="Redução da base do ICMS (%)"
        valor={form.cstIcms === '20' ? form.reducaoBaseIcms : ''}
        aoMudar={(v) => aoMudar({ reducaoBaseIcms: v })}
        desabilitado={form.cstIcms !== '20'}
        ajuda={form.cstIcms === '20' ? 'Ex.: 33,33 reduz a base em um terço.' : 'Só no CST 20.'}
      />
      <CampoNumero
        id={`${prefixo}-aliquota-interna`}
        rotulo="Alíquota interna própria (%)"
        valor={form.aliquotaIcmsInterna}
        aoMudar={(v) => aoMudar({ aliquotaIcmsInterna: v })}
        ajuda="Em branco = alíquota padrão da empresa. Vale só dentro do estado."
      />
      <div className="space-y-1.5">
        <label htmlFor={`${prefixo}-pis-cofins`} className="text-sm font-medium">
          PIS/COFINS
        </label>
        <select id={`${prefixo}-pis-cofins`} name={`${prefixo}-pis-cofins`} value={form.regimePisCofins} onChange={(e) => aoMudar({ regimePisCofins: e.target.value })} className={classesCampo}>
          {REGIMES_PIS_COFINS.map((r) => (
            <option key={r.valor} value={r.valor}>
              {r.rotulo}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <label htmlFor={`${prefixo}-cest`} className="text-sm font-medium">
          CEST
        </label>
        <input
          id={`${prefixo}-cest`}
          name={`${prefixo}-cest`}
          inputMode="numeric"
          value={form.cest}
          onChange={(e) => aoMudar({ cest: e.target.value.replace(/\D/g, '').slice(0, 7) })}
          placeholder="7 dígitos (produtos com ST)"
          className={classesCampo}
        />
      </div>
      <CampoNumero id={`${prefixo}-ipi`} rotulo="Alíquota de IPI (%)" valor={form.aliquotaIpi} aoMudar={(v) => aoMudar({ aliquotaIpi: v })} ajuda="Informativa: o comércio não destaca IPI na revenda." />
      <CampoNumero
        id={`${prefixo}-mva-st`}
        rotulo="MVA do ST (%)"
        valor={form.mvaSt}
        aoMudar={(v) => aoMudar({ mvaSt: v })}
        ajuda="Para produto com ST (CST 60) que chega sem ST na nota: a Precificação calcula o ST da guia e soma no custo. Em branco = não calcula."
      />
    </div>
  )
}

export function PainelNcm({ podeAlterar }: { podeAlterar: boolean }) {
  const [ncms, setNcms] = useState<NcmLista[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [busca, setBusca] = useState('')
  const [selecionados, setSelecionados] = useState<string[]>([])
  const [editando, setEditando] = useState<NcmLista | 'novo' | null>(null)
  const [form, setForm] = useState<FormNcm>(FORM_VAZIO)
  const [erroForm, setErroForm] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [emMassa, setEmMassa] = useState(false)
  const [camposMassa, setCamposMassa] = useState<CampoMassa[]>([])
  const [formMassa, setFormMassa] = useState<FormNcm>(FORM_VAZIO)
  const [erroMassa, setErroMassa] = useState('')

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.get<{ ncms: NcmLista[] }>('/ncms')
      setNcms(data.ncms)
      setSelecionados((atual) => atual.filter((id) => data.ncms.some((n) => n.id === id)))
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível carregar os NCMs.'))
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  const filtrados = useMemo(() => {
    const termo = busca.trim().toLowerCase()
    const digitos = termo.replace(/\D/g, '')
    if (!termo) return ncms
    return ncms.filter((n) => n.descricao.toLowerCase().includes(termo) || (digitos && n.codigo.startsWith(digitos)))
  }, [busca, ncms])

  const todosVisiveisMarcados = filtrados.length > 0 && filtrados.every((n) => selecionados.includes(n.id))

  function abrir(n?: NcmLista) {
    setEditando(n ?? 'novo')
    setForm(n ? paraForm(n) : FORM_VAZIO)
    setErroForm('')
    setMensagem('')
  }

  async function salvar() {
    const { erro: problema } = validarNcm(form as unknown as Record<string, unknown>)
    if (problema) return setErroForm(problema)
    setSalvando(true)
    setErroForm('')
    try {
      if (editando === 'novo') await clienteHttp.post('/ncms', form)
      else if (editando) await clienteHttp.put(`/ncms/${editando.id}`, form)
      setMensagem(`NCM ${formatarNcm(form.codigo)} ${editando === 'novo' ? 'cadastrado' : 'atualizado'}.`)
      setEditando(null)
      await carregar()
    } catch (falha) {
      setErroForm(mensagemDeErroApi(falha, 'Não foi possível salvar o NCM.'))
    } finally {
      setSalvando(false)
    }
  }

  async function excluir() {
    if (!editando || editando === 'novo') return
    if (!window.confirm(`Excluir o NCM ${formatarNcm(editando.codigo)}?`)) return
    setSalvando(true)
    try {
      await clienteHttp.delete(`/ncms/${editando.id}`)
      setMensagem(`NCM ${formatarNcm(editando.codigo)} excluído.`)
      setEditando(null)
      await carregar()
    } catch (falha) {
      setErroForm(mensagemDeErroApi(falha, 'Não foi possível excluir.'))
    } finally {
      setSalvando(false)
    }
  }

  function abrirMassa() {
    setEmMassa(true)
    setCamposMassa([])
    setFormMassa(FORM_VAZIO)
    setErroMassa('')
    setMensagem('')
  }

  async function aplicarMassa() {
    if (!camposMassa.length) return setErroMassa('Marque pelo menos um campo para alterar.')
    const alteracoes: Record<string, unknown> = {}
    for (const campo of camposMassa) alteracoes[campo] = formMassa[campo]
    if (camposMassa.includes('cstIcms') && formMassa.cstIcms === '20' && !camposMassa.includes('reducaoBaseIcms')) {
      return setErroMassa('Ao mudar para o CST 20, marque também a redução da base.')
    }
    const { erro: problema } = validarParametros(alteracoes, true)
    if (problema) return setErroMassa(problema)
    setSalvando(true)
    setErroMassa('')
    try {
      const { data } = await clienteHttp.post<{ alterados: number }>('/ncms/em-massa', { ids: selecionados, alteracoes })
      setMensagem(`${data.alterados} NCM(s) alterado(s): ${camposMassa.map((c) => ROTULOS_MASSA[c]).join(', ')}.`)
      setEmMassa(false)
      setSelecionados([])
      await carregar()
    } catch (falha) {
      setErroMassa(mensagemDeErroApi(falha, 'Não foi possível alterar os NCMs.'))
    } finally {
      setSalvando(false)
    }
  }

  const alternarCampoMassa = (campo: CampoMassa, marcado: boolean) =>
    setCamposMassa((atual) => (marcado ? [...new Set([...atual, campo])] : atual.filter((c) => c !== campo)))

  return (
    <CardPadrao
      titulo="NCM"
      descricao="Cada NCM usado nos produtos fica cadastrado aqui com a sua parametrização fiscal. O cadastro de produtos só aceita NCM desta lista, e a nota fiscal calcula os impostos com estes parâmetros."
      acoes={
        podeAlterar ? (
          <BotaoPrimario type="button" onClick={() => abrir()}>
            + Novo NCM
          </BotaoPrimario>
        ) : undefined
      }
    >
      <div className="space-y-3">
        {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}
        {erro && <Aviso tipo="erro">{erro}</Aviso>}
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[14rem] flex-1 space-y-1.5">
            <label htmlFor="busca-ncm" className="text-sm font-medium">
              Buscar NCM
            </label>
            <input id="busca-ncm" name="busca-ncm" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Código ou descrição" className={classesCampo} />
          </div>
          {podeAlterar && (
            <Button type="button" variant="outline" disabled={!selecionados.length} onClick={abrirMassa}>
              Editar selecionados em massa ({selecionados.length})
            </Button>
          )}
        </div>

        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[880px] text-sm">
            <caption className="sr-only">NCMs cadastrados</caption>
            <thead>
              <tr className="border-b border-border bg-muted/50">
                {podeAlterar && (
                  <Th className="w-10">
                    <label className="sr-only" htmlFor="ncm-marcar-todos">
                      Marcar todos os NCMs da lista
                    </label>
                    <input
                      id="ncm-marcar-todos"
                      name="ncm-marcar-todos"
                      type="checkbox"
                      className="size-4"
                      checked={todosVisiveisMarcados}
                      onChange={(e) =>
                        setSelecionados((atual) =>
                          e.target.checked ? [...new Set([...atual, ...filtrados.map((n) => n.id)])] : atual.filter((id) => !filtrados.some((n) => n.id === id))
                        )
                      }
                    />
                  </Th>
                )}
                <Th>NCM</Th>
                <Th>Descrição</Th>
                <Th>ICMS</Th>
                <Th>PIS/COFINS</Th>
                <Th>CEST</Th>
                <Th className="text-right">IPI</Th>
                <Th className="text-right">Produtos</Th>
                <Th>Situação</Th>
                <Th className="sr-only">Ações</Th>
              </tr>
            </thead>
            <tbody>
              {carregando && ncms.length === 0 && <LinhasCarregando colunas={10} />}
              {!carregando && filtrados.length === 0 && (
                <LinhaVazia colunas={10}>{ncms.length ? 'Nenhum NCM para esta busca.' : 'Nenhum NCM cadastrado. Clique em “+ Novo NCM”.'}</LinhaVazia>
              )}
              {filtrados.map((n) => (
                <tr key={n.id} className={cn('border-b border-border align-top last:border-0', selecionados.includes(n.id) && 'bg-primary/5')}>
                  {podeAlterar && (
                    <td className="px-2 py-2">
                      <label className="sr-only" htmlFor={`ncm-sel-${n.id}`}>
                        Selecionar NCM {formatarNcm(n.codigo)}
                      </label>
                      <input
                        id={`ncm-sel-${n.id}`}
                        name={`ncm-sel-${n.codigo}`}
                        type="checkbox"
                        className="size-4"
                        checked={selecionados.includes(n.id)}
                        onChange={(e) => setSelecionados((atual) => (e.target.checked ? [...atual, n.id] : atual.filter((id) => id !== n.id)))}
                      />
                    </td>
                  )}
                  <td className="px-2 py-2 font-mono font-medium">{formatarNcm(n.codigo)}</td>
                  <td className="px-2 py-2">{n.descricao}</td>
                  <td className="px-2 py-2">
                    CST {n.cstIcms}
                    {n.cstIcms === '20' && <span className="block text-xs text-muted-foreground">redução {numeroBr(n.reducaoBaseIcms)}%</span>}
                    {n.aliquotaIcmsInterna != null && <span className="block text-xs text-muted-foreground">interna {numeroBr(n.aliquotaIcmsInterna)}%</span>}
                  </td>
                  <td className="px-2 py-2">
                    CST {regimePisCofins(n.regimePisCofins).cst}
                    <span className="block text-xs text-muted-foreground">{regimePisCofins(n.regimePisCofins).rotulo.replace(/\s*\(CST \d+\)/, '')}</span>
                  </td>
                  <td className="px-2 py-2">{n.cest || '—'}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{n.aliquotaIpi ? `${numeroBr(n.aliquotaIpi)}%` : '—'}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{n.produtos}</td>
                  <td className="px-2 py-2">{n.ativo === false ? <span className="text-muted-foreground">Inativo</span> : <span className="text-emerald-700">Ativo</span>}</td>
                  <td className="px-2 py-2 text-right">
                    <Button type="button" variant="outline" size="sm" onClick={() => abrir(n)} aria-label={`Editar NCM ${formatarNcm(n.codigo)}`}>
                      {podeAlterar ? 'Editar' : 'Ver'}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        aberto={editando !== null}
        aoFechar={() => !salvando && setEditando(null)}
        titulo={editando === 'novo' ? 'Novo NCM' : editando ? `NCM ${formatarNcm(editando.codigo)}` : 'NCM'}
        largura="3xl"
        rodape={
          <>
            {editando && editando !== 'novo' && podeAlterar && (
              editando.produtos > 0 ? (
                <p className="mr-auto text-sm text-muted-foreground">Usado em {editando.produtos} produto(s): não pode ser excluído.</p>
              ) : (
                <Button type="button" variant="outline" className="mr-auto text-destructive" onClick={() => void excluir()} disabled={salvando}>
                  Excluir NCM
                </Button>
              )
            )}
            <Button type="button" variant="outline" onClick={() => setEditando(null)} disabled={salvando}>
              {podeAlterar ? 'Cancelar' : 'Fechar'}
            </Button>
            {podeAlterar && (
              <BotaoPrimario type="button" onClick={() => void salvar()} disabled={salvando}>
                {salvando ? 'Salvando...' : editando === 'novo' ? 'Cadastrar NCM' : 'Salvar alterações'}
              </BotaoPrimario>
            )}
          </>
        }
      >
        <fieldset className="space-y-4" disabled={!podeAlterar || salvando}>
          {erroForm && <Aviso tipo="erro">{erroForm}</Aviso>}
          <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
            <div className="space-y-1.5">
              <label htmlFor="ncm-codigo" className="text-sm font-medium">
                Código NCM (8 dígitos)
              </label>
              <input
                id="ncm-codigo"
                name="ncm-codigo"
                inputMode="numeric"
                value={editando === 'novo' ? form.codigo : formatarNcm(form.codigo)}
                onChange={(e) => setForm((f) => ({ ...f, codigo: e.target.value.replace(/\D/g, '').slice(0, 8) }))}
                disabled={editando !== 'novo'}
                placeholder="Ex.: 84672100"
                className={cn(classesCampo, 'font-mono')}
              />
              {editando !== 'novo' && <p className="text-xs text-muted-foreground">O código não muda depois de cadastrado.</p>}
            </div>
            <div className="space-y-1.5">
              <label htmlFor="ncm-descricao" className="text-sm font-medium">
                Descrição
              </label>
              <input id="ncm-descricao" name="ncm-descricao" value={form.descricao} onChange={(e) => setForm((f) => ({ ...f, descricao: e.target.value }))} placeholder="Ex.: Furadeiras elétricas" className={classesCampo} />
            </div>
          </div>
          <CamposFiscais form={form} aoMudar={(parcial) => setForm((f) => ({ ...f, ...parcial }))} prefixo="ncm" />
          <label htmlFor="ncm-ativo" className="flex items-center gap-2 text-sm">
            <input id="ncm-ativo" name="ncm-ativo" type="checkbox" className="size-4" checked={form.ativo} onChange={(e) => setForm((f) => ({ ...f, ativo: e.target.checked }))} />
            Ativo (inativo não aparece no cadastro de produtos)
          </label>
        </fieldset>
      </Modal>

      <Modal
        aberto={emMassa}
        aoFechar={() => !salvando && setEmMassa(false)}
        titulo={`Editar ${selecionados.length} NCM(s) em massa`}
        descricao="Marque só os campos que quer mudar; os outros ficam como estão em cada NCM."
        largura="3xl"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={() => setEmMassa(false)} disabled={salvando}>
              Cancelar
            </Button>
            <BotaoPrimario type="button" onClick={() => void aplicarMassa()} disabled={salvando}>
              {salvando ? 'Aplicando...' : `Aplicar em ${selecionados.length} NCM(s)`}
            </BotaoPrimario>
          </>
        }
      >
        <div className="space-y-4">
          {erroMassa && <Aviso tipo="erro">{erroMassa}</Aviso>}
          <p className="text-sm text-muted-foreground">
            NCMs: {ncms.filter((n) => selecionados.includes(n.id)).map((n) => formatarNcm(n.codigo)).join(', ')}
          </p>
          <fieldset className="grid gap-2 sm:grid-cols-2" aria-label="Campos a alterar">
            {(Object.keys(ROTULOS_MASSA) as CampoMassa[]).map((campo) => (
              <label key={campo} htmlFor={`massa-alterar-${campo}`} className="flex items-center gap-2 text-sm">
                <input
                  id={`massa-alterar-${campo}`}
                  name={`massa-alterar-${campo}`}
                  type="checkbox"
                  className="size-4"
                  checked={camposMassa.includes(campo)}
                  onChange={(e) => alternarCampoMassa(campo, e.target.checked)}
                />
                Alterar: {ROTULOS_MASSA[campo]}
              </label>
            ))}
          </fieldset>
          {camposMassa.length > 0 && (
            <div className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-2">
              {camposMassa.includes('cstIcms') && (
                <div className="space-y-1.5">
                  <label htmlFor="massa-cst-icms" className="text-sm font-medium">
                    Nova situação do ICMS (CST)
                  </label>
                  <select id="massa-cst-icms" name="massa-cst-icms" value={formMassa.cstIcms} onChange={(e) => setFormMassa((f) => ({ ...f, cstIcms: e.target.value }))} className={classesCampo}>
                    {CSTS_ICMS.map((c) => (
                      <option key={c.valor} value={c.valor}>
                        {c.rotulo}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {camposMassa.includes('reducaoBaseIcms') && (
                <CampoNumero id="massa-reducao" rotulo="Nova redução da base (%)" valor={formMassa.reducaoBaseIcms} aoMudar={(v) => setFormMassa((f) => ({ ...f, reducaoBaseIcms: v }))} ajuda="Só vale nos NCMs que ficarem no CST 20." />
              )}
              {camposMassa.includes('aliquotaIcmsInterna') && (
                <CampoNumero id="massa-aliquota-interna" rotulo="Nova alíquota interna (%)" valor={formMassa.aliquotaIcmsInterna} aoMudar={(v) => setFormMassa((f) => ({ ...f, aliquotaIcmsInterna: v }))} ajuda="Em branco = voltar para a alíquota padrão da empresa." />
              )}
              {camposMassa.includes('regimePisCofins') && (
                <div className="space-y-1.5">
                  <label htmlFor="massa-pis-cofins" className="text-sm font-medium">
                    Novo regime de PIS/COFINS
                  </label>
                  <select id="massa-pis-cofins" name="massa-pis-cofins" value={formMassa.regimePisCofins} onChange={(e) => setFormMassa((f) => ({ ...f, regimePisCofins: e.target.value }))} className={classesCampo}>
                    {REGIMES_PIS_COFINS.map((r) => (
                      <option key={r.valor} value={r.valor}>
                        {r.rotulo}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {camposMassa.includes('cest') && (
                <div className="space-y-1.5">
                  <label htmlFor="massa-cest" className="text-sm font-medium">
                    Novo CEST
                  </label>
                  <input id="massa-cest" name="massa-cest" inputMode="numeric" value={formMassa.cest} onChange={(e) => setFormMassa((f) => ({ ...f, cest: e.target.value.replace(/\D/g, '').slice(0, 7) }))} placeholder="Em branco = sem CEST" className={classesCampo} />
                </div>
              )}
              {camposMassa.includes('mvaSt') && (
                <CampoNumero id="massa-mva-st" rotulo="Nova MVA do ST (%)" valor={formMassa.mvaSt} aoMudar={(v) => setFormMassa((f) => ({ ...f, mvaSt: v }))} ajuda="Em branco = não calcular o ST da guia." />
              )}
              {camposMassa.includes('aliquotaIpi') && (
                <CampoNumero id="massa-ipi" rotulo="Nova alíquota de IPI (%)" valor={formMassa.aliquotaIpi} aoMudar={(v) => setFormMassa((f) => ({ ...f, aliquotaIpi: v }))} />
              )}
              {camposMassa.includes('ativo') && (
                <div className="space-y-1.5">
                  <label htmlFor="massa-ativo" className="text-sm font-medium">
                    Nova situação
                  </label>
                  <select id="massa-ativo" name="massa-ativo" value={formMassa.ativo ? 'ativo' : 'inativo'} onChange={(e) => setFormMassa((f) => ({ ...f, ativo: e.target.value === 'ativo' }))} className={classesCampo}>
                    <option value="ativo">Ativo</option>
                    <option value="inativo">Inativo</option>
                  </select>
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>
    </CardPadrao>
  )
}
