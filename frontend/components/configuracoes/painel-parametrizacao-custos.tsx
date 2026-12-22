'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Label } from '@/components/ui/label'
import { classesCampo } from '@/components/ui/classes-campo'
import {
  INICIO_REFORMA,
  PARAMETRIZACAO_PADRAO,
  REGIMES_TRIBUTARIOS,
  cobraCbsIbsPorFora,
  ehSimples,
  irSobreLucro,
  encargosDaVenda,
  type EncargosDaVenda,
  type ErrosParametrizacao,
  type ParametrizacaoCustos,
  type RegimeTributario,
} from '@/lib/parametrizacao-custos'
import { lerNumeroBr, numeroIlegivel } from '@/lib/numero-brasileiro'

const CAMPOS_NUMERICOS = [
  'pis',
  'cofins',
  'impRendaSupSimples',
  'contribuicaoSocial',
  'custoFixo',
  'comissao',
  'margemMinima',
  'aliquotaCbs',
  'aliquotaIbs',
  'jurosMensaisCustoFinanOperac',
] as const

type CampoNumerico = (typeof CAMPOS_NUMERICOS)[number]

type Formulario = Record<CampoNumerico, string> & {
  regimeTributario: RegimeTributario
  precoIncluiCbsIbs: boolean
  validadeOrcamentoDias: string
  chavePix: string
}

function textoPercentual(valor: number | null): string {
  if (valor == null || !Number.isFinite(valor)) return ''
  return String(valor).replace('.', ',')
}

const parsePercentual = lerNumeroBr

function formatarPercentual(valor: number): string {
  return `${valor.toLocaleString('pt-BR', { maximumFractionDigits: 2, minimumFractionDigits: 0 })}%`
}

function paraFormulario(p: ParametrizacaoCustos): Formulario {
  const numeros = Object.fromEntries(CAMPOS_NUMERICOS.map((c) => [c, textoPercentual(p[c])])) as Record<CampoNumerico, string>
  return {
    ...numeros,
    regimeTributario: p.regimeTributario,
    precoIncluiCbsIbs: p.precoIncluiCbsIbs,
    validadeOrcamentoDias: String(p.validadeOrcamentoDias ?? 14),
    chavePix: p.chavePix ?? '',
  }
}

function paraParametrizacao(f: Formulario): ParametrizacaoCustos {
  const numeros = Object.fromEntries(CAMPOS_NUMERICOS.map((c) => [c, parsePercentual(f[c])])) as Record<CampoNumerico, number | null>
  return {
    ...numeros,
    regimeTributario: f.regimeTributario,
    precoIncluiCbsIbs: f.precoIncluiCbsIbs,
    validadeOrcamentoDias: parseInt(f.validadeOrcamentoDias, 10) || 0,
    chavePix: f.chavePix.trim() || null,
    // Definida em Configurações › Integrações › Bancos (serviço Pix); o servidor mantém a gravada.
    contaPixId: null,
  }
}

function CartaoTotal({ titulo, encargos }: { titulo: string; encargos: EncargosDaVenda }) {
  return (
    <div className="rounded-md border border-border p-3">
      <p className="text-xs font-medium text-muted-foreground">{titulo}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{formatarPercentual(encargos.total)}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        {encargos.partes.length
          ? encargos.partes.map((p) => `${p.rotulo} ${formatarPercentual(p.valor)}`).join(' + ')
          : 'Nenhum percentual informado.'}
      </p>
      {encargos.sobreLucro > 0 ? (
        <p className="mt-1 text-xs text-muted-foreground">
          Fora desta soma, sobre o lucro: {encargos.partesSobreLucro.map((p) => `${p.rotulo} ${formatarPercentual(p.valor)}`).join(' + ')}.
        </p>
      ) : null}
    </div>
  )
}

export function PainelParametrizacaoCustos() {
  const [form, setForm] = useState<Formulario>(() => paraFormulario(PARAMETRIZACAO_PADRAO))
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const [errosCampos, setErrosCampos] = useState<ErrosParametrizacao>({})
  const [mensagem, setMensagem] = useState('')

  const parametrizacao = useMemo(() => paraParametrizacao(form), [form])
  // Data local (não UTC): em 31/12 à noite ainda vale a regra de 2026.
  const hoje = new Date().toLocaleDateString('sv-SE')
  const encargosAtual = useMemo(() => encargosDaVenda(parametrizacao, '2026-12-31'), [parametrizacao])
  const encargosReforma = useMemo(() => encargosDaVenda(parametrizacao, INICIO_REFORMA), [parametrizacao])
  const simples = ehSimples(form.regimeTributario)
  const sobreLucro = irSobreLucro(form.regimeTributario)
  const cbsIbsPorFora = cobraCbsIbsPorFora(form.regimeTributario)
  const jaEmVigor = hoje >= INICIO_REFORMA

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro('')
    setMensagem('')
    try {
      const { data } = await clienteHttp.get<{ parametrizacao?: ParametrizacaoCustos }>(
        '/configuracoes/parametrizacao-custos'
      )
      setForm(paraFormulario({ ...PARAMETRIZACAO_PADRAO, ...(data.parametrizacao ?? {}) }))
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível carregar a parametrização de custos.'))
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  function alterarCampo<K extends keyof Formulario>(campo: K, valor: Formulario[K]) {
    setForm((atual) => ({ ...atual, [campo]: valor }))
    setErrosCampos((atual) => ({ ...atual, [campo]: undefined }))
    setMensagem('')
  }

  async function gravar() {
    setErro('')
    setMensagem('')
    // Percentual que não dá para ler: avisa no campo em vez de gravar vazio.
    const ilegiveis = CAMPOS_NUMERICOS.filter((c) => numeroIlegivel(form[c]))
    if (ilegiveis.length) {
      setErrosCampos(Object.fromEntries(ilegiveis.map((c) => [c, 'Use só números (ex.: 3,5).'])))
      setErro('Confira os percentuais destacados: use só números (ex.: 3,5).')
      return
    }
    setSalvando(true)
    try {
      const { data } = await clienteHttp.put<{ parametrizacao: ParametrizacaoCustos }>(
        '/configuracoes/parametrizacao-custos',
        parametrizacao
      )
      setForm(paraFormulario(data.parametrizacao))
      setErrosCampos({})
      setMensagem('Parametrização gravada.')
    } catch (e) {
      const erros = (e as { response?: { data?: { erros?: ErrosParametrizacao } } }).response?.data?.erros
      if (erros) setErrosCampos(erros)
      setErro(extrairMensagemApi(e, 'Não foi possível gravar a parametrização.'))
    } finally {
      setSalvando(false)
    }
  }

  const campoPercentual = (campo: CampoNumerico, rotulo: string, extra?: { placeholder?: string }) => (
    <InputPadrao
      rotulo={`${rotulo} (%)`}
      name={campo}
      inputMode="decimal"
      value={form[campo]}
      onChange={(e) => alterarCampo(campo, e.target.value)}
      mensagemDeErro={errosCampos[campo]}
      placeholder={extra?.placeholder}
    />
  )

  return (
    <CardPadrao
      titulo="Parametrização de custos"
      descricao="Percentuais da empresa ativa usados na formação de preço (Auditoria → Precificar). Não alteram o custo da Auditoria nem o kardex, e mudar um percentual não reescreve o catálogo: o preço do produto só muda no Gravar da grade."
    >
      <div className="space-y-6">
        {erro && (
          <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            {erro}
          </p>
        )}
        {mensagem && (
          <p role="status" className="rounded-md border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300">
            {mensagem}
          </p>
        )}

        <section aria-labelledby="titulo-reforma" className="rounded-md border border-border bg-muted/30 px-4 py-3 text-sm">
          <h3 id="titulo-reforma" className="font-medium">Reforma tributária: o que muda em 01/01/2027</h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
            <li>PIS e COFINS deixam de existir; a CBS (federal) entra no lugar.</li>
            <li>O IBS (estadual e municipal) começa em 0,1% em 2027 e 2028 (0,05% + 0,05%).</li>
            <li>CBS e IBS são cobrados por fora e geram crédito nas compras. O IPI vai a zero, exceto na Zona Franca de Manaus.</li>
            <li>ICMS e ISS continuam até 2028 e caem 10 pontos por ano de 2029 a 2032; em 2033 só restam IBS e CBS.</li>
          </ul>
          <p className="mt-2 text-muted-foreground">
            O sistema usa os percentuais de cada período pela data: até 31/12/2026, PIS e COFINS; a partir de 01/01/2027, CBS e IBS.
          </p>
        </section>

        <fieldset disabled={carregando || salvando} className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="regimeTributario">Regime tributário</Label>
              <select
                id="regimeTributario"
                name="regimeTributario"
                className={classesCampo}
                value={form.regimeTributario}
                onChange={(e) => alterarCampo('regimeTributario', e.target.value as RegimeTributario)}
              >
                {REGIMES_TRIBUTARIOS.map((r) => (
                  <option key={r.valor} value={r.valor}>
                    {r.rotulo}
                  </option>
                ))}
              </select>
              {errosCampos.regimeTributario && <p className="text-sm text-destructive">{errosCampos.regimeTributario}</p>}
              <p className="text-xs text-muted-foreground">
                {simples
                  ? form.regimeTributario === 'simples_nacional'
                    ? 'No Simples, PIS, COFINS e, a partir de 2027, CBS e IBS já estão dentro da alíquota do DAS.'
                    : 'Opção do Simples a partir de 2027: CBS e IBS saem do DAS e são cobrados por fora, com crédito para o cliente.'
                  : 'Lucro Real e Presumido pagam CBS e IBS por fora a partir de 2027.'}
              </p>
            </div>
          </div>

          {!simples && (
            <div>
              <h3 className="mb-1 text-sm font-medium">Até 31/12/2026</h3>
              <p className="mb-3 text-xs text-muted-foreground">
                {jaEmVigor ? 'Período encerrado: estes valores não entram mais no cálculo.' : 'Usados só até 31/12/2026.'}
              </p>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {campoPercentual('pis', 'PIS')}
                {campoPercentual('cofins', 'COFINS')}
              </div>
            </div>
          )}

          <div>
            <h3 className="mb-1 text-sm font-medium">A partir de 01/01/2027</h3>
            {cbsIbsPorFora ? (
              <>
                <p className="mb-3 text-xs text-muted-foreground">
                  Use a alíquota de referência da CBS publicada para 2027. O IBS é 0,1% em 2027 e 2028.
                </p>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {campoPercentual('aliquotaCbs', 'Alíquota CBS')}
                  {campoPercentual('aliquotaIbs', 'Alíquota IBS')}
                </div>
                {parametrizacao.aliquotaCbs == null && (
                  <p role="alert" className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
                    Atenção: a alíquota da CBS está vazia. Sem ela, os preços formados a partir de janeiro ficam sem o tributo.
                  </p>
                )}
                <div className="mt-3 flex items-start gap-2">
                  <input
                    id="precoIncluiCbsIbs"
                    name="precoIncluiCbsIbs"
                    type="checkbox"
                    className="mt-0.5 size-4"
                    checked={form.precoIncluiCbsIbs}
                    onChange={(e) => alterarCampo('precoIncluiCbsIbs', e.target.checked)}
                  />
                  <div>
                    <Label htmlFor="precoIncluiCbsIbs">Preço de venda já inclui CBS e IBS</Label>
                    <p className="text-xs text-muted-foreground">
                      {form.precoIncluiCbsIbs
                        ? 'Marcado: o preço de prateleira é o valor final; a parte da CBS e do IBS dentro dele entra nos encargos.'
                        : 'Desmarcado: CBS e IBS são somados ao preço na nota e não entram nos encargos.'}
                    </p>
                  </div>
                </div>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">
                No Simples com IBS/CBS dentro do DAS não há alíquota separada: atualize a alíquota do Simples abaixo se ela mudar.
              </p>
            )}
          </div>

          <div>
            <h3 className="mb-3 text-sm font-medium">Demais custos da venda (valem nos dois períodos)</h3>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {campoPercentual('impRendaSupSimples', simples ? 'Alíquota do Simples (DAS)' : sobreLucro ? 'Imposto de renda — IRPJ (sobre o lucro)' : 'Imposto de renda (sobre o faturamento)')}
              {!simples && campoPercentual('contribuicaoSocial', sobreLucro ? 'Contribuição social — CSLL (sobre o lucro)' : 'Contribuição social (sobre o faturamento)')}
              {campoPercentual('custoFixo', 'Custo fixo')}
              {campoPercentual('comissao', 'Comissão')}
              {campoPercentual('margemMinima', 'Margem mínima (aviso na Precificação)')}
            </div>
            <p className="mt-2 text-xs text-muted-foreground" id="aviso-ir-csll">
              {sobreLucro
                ? 'Lucro Real: imposto de renda e contribuição social incidem sobre o lucro da venda (ex.: 25% e 9%), não sobre o faturamento. Ficam fora do total abaixo, e a margem da Precificação é a que sobra depois deles.'
                : simples
                  ? 'Simples: a alíquota do DAS é um percentual do faturamento.'
                  : 'Lucro Presumido: imposto de renda e contribuição social são um percentual do faturamento (no comércio, 1,20% e 1,08%).'}
            </p>
          </div>

          <div>
            <h3 className="mb-3 text-sm font-medium">Total dos encargos sobre o preço de venda</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <CartaoTotal titulo={jaEmVigor ? 'Até 31/12/2026 (encerrado)' : 'Em vigor hoje (até 31/12/2026)'} encargos={encargosAtual} />
              <CartaoTotal titulo={jaEmVigor ? 'Em vigor hoje (desde 01/01/2027)' : 'A partir de 01/01/2027'} encargos={encargosReforma} />
            </div>
          </div>

          <div>
            {/* A validade do orçamento fica em Configurações › Vendas › Parâmetros de vendas. */}
            <h3 className="mb-1 text-sm font-medium">Recebimento</h3>
            <p className="text-sm text-muted-foreground">
              A Chave Pix e a conta que recebe o Pix ficam em Configurações › Integrações › Bancos, no serviço Pix
              {form.chavePix ? ` (chave atual: ${form.chavePix})` : ' (nenhuma chave cadastrada)'}.
            </p>
          </div>

          <div>
            <h3 className="mb-1 text-sm font-medium">Fora do total da venda</h3>
            <p className="mb-3 text-xs text-muted-foreground">Informativo: não entra nos encargos acima.</p>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {campoPercentual('jurosMensaisCustoFinanOperac', 'Juros mensais p/ custo finan. operac.')}
            </div>
          </div>
        </fieldset>

        <BotaoPrimario type="button" onClick={() => void gravar()} disabled={carregando || salvando}>
          {salvando ? 'Gravando…' : 'Gravar'}
        </BotaoPrimario>
      </div>
    </CardPadrao>
  )
}
