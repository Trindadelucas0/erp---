'use client'

/**
 * Notas Fiscais › Apuração de impostos (Lucro Real, mensal).
 * Débitos vêm das notas de saída geradas no mês; créditos das notas de entrada geradas
 * aqui mais os créditos de compras informados (ICMS das notas de compra e base de
 * PIS/COFINS). IRPJ/CSLL usam o lucro real do período, informado na tela.
 */
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Aviso, SeletorCompetencia, Th, competenciaAtual, mensagemDeErroApi, nomeCompetencia } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import { formatarMoeda } from '@/lib/rh/folha'
import {
  ALIQUOTA_COFINS,
  ALIQUOTA_CSLL,
  ALIQUOTA_PIS,
  CREDITOS_VAZIOS,
  apurarLucroReal,
  type Apuracao,
  type CreditosInformados,
  type NotaFiscal,
} from '@/lib/notas-fiscais'
import { lerNumeroBr, numeroIlegivel, textoDoNumero } from '@/lib/numero-brasileiro'

type CamposCredito = Record<keyof CreditosInformados, string>
const paraCampos = (c: CreditosInformados): CamposCredito => ({
  icmsCompras: c.icmsCompras ? textoDoNumero(c.icmsCompras) : '',
  baseCreditoPisCofinsCompras: c.baseCreditoPisCofinsCompras ? textoDoNumero(c.baseCreditoPisCofinsCompras) : '',
  saldoCredorIcmsAnterior: c.saldoCredorIcmsAnterior ? textoDoNumero(c.saldoCredorIcmsAnterior) : '',
  lucroRealPeriodo: c.lucroRealPeriodo ? textoDoNumero(c.lucroRealPeriodo) : '',
})
const paraNumeros = (c: CamposCredito): CreditosInformados => ({
  icmsCompras: lerNumeroBr(c.icmsCompras) ?? 0,
  baseCreditoPisCofinsCompras: lerNumeroBr(c.baseCreditoPisCofinsCompras) ?? 0,
  saldoCredorIcmsAnterior: lerNumeroBr(c.saldoCredorIcmsAnterior) ?? 0,
  lucroRealPeriodo: lerNumeroBr(c.lucroRealPeriodo) ?? 0,
})

function ConteudoApuracao() {
  const [competencia, setCompetencia] = useState(competenciaAtual())
  const [notas, setNotas] = useState<NotaFiscal[]>([])
  const [campos, setCampos] = useState<CamposCredito>(paraCampos(CREDITOS_VAZIOS))
  const [salvo, setSalvo] = useState(false)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [salvando, setSalvando] = useState(false)

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro('')
    setMensagem('')
    try {
      const [ap, ns] = await Promise.all([
        clienteHttp.get<{ creditos: CreditosInformados; salvo: boolean }>(`/notas-fiscais/apuracao?competencia=${competencia}`),
        clienteHttp.get<{ notas: NotaFiscal[] }>('/notas-fiscais'),
      ])
      setCampos(paraCampos(ap.data.creditos))
      setSalvo(ap.data.salvo)
      setNotas(ns.data.notas ?? [])
    } catch (e) {
      setErro(mensagemDeErroApi(e, 'Não foi possível carregar a apuração.'))
    } finally {
      setCarregando(false)
    }
  }, [competencia])

  useEffect(() => {
    void carregar()
  }, [carregar])

  // Mesma conta do servidor, refeita na hora com os valores digitados.
  const apuracao: Apuracao = useMemo(
    () =>
      apurarLucroReal(notas, competencia, paraNumeros(campos)),
    [notas, competencia, campos]
  )

  async function salvar(e: FormEvent) {
    e.preventDefault()
    if (Object.values(campos).some(numeroIlegivel)) return setErro('Confira os valores: use só números (ex.: 1500 ou 1.500,00).')
    setSalvando(true)
    setErro('')
    try {
      await clienteHttp.put(`/notas-fiscais/apuracao/${competencia}`, paraNumeros(campos))
      setSalvo(true)
      setMensagem(`Apuração de ${nomeCompetencia(competencia)} salva.`)
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível salvar a apuração.'))
    } finally {
      setSalvando(false)
    }
  }

  const campo = (chave: keyof CreditosInformados, rotulo: string, dica: string) => (
    <div>
      <InputPadrao
        rotulo={rotulo}
        name={`apuracao-${chave}`}
        inputMode="decimal"
        mensagemDeErro={numeroIlegivel(campos[chave]) ? 'Use só números (ex.: 1.500,00).' : undefined}
        value={campos[chave]}
        onChange={(e) => setCampos((c) => ({ ...c, [chave]: e.target.value }))}
      />
      <p className="mt-1 text-xs text-muted-foreground">{dica}</p>
    </div>
  )

  return (
    <div className="min-w-0 space-y-6">
      <TituloPagina caminho="Notas Fiscais > Apuração de impostos">Apuração de impostos</TituloPagina>
      {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}
      {erro && <Aviso tipo="erro">{erro}</Aviso>}

      <CardPadrao titulo="Mês da apuração" descricao="Lucro Real: ICMS, PIS e COFINS não cumulativos (débitos − créditos), IRPJ e CSLL sobre o lucro.">
        <div className="flex flex-wrap items-end gap-4">
          <SeletorCompetencia valor={competencia} aoMudar={setCompetencia} rotulo="Mês" name="competencia-apuracao" />
          {!carregando && (
            <p className="text-sm">
              {apuracao.notasSaida} nota(s) de saída · {apuracao.notasEntrada} de entrada · faturamento de vendas{' '}
              <strong>{formatarMoeda(apuracao.faturamento)}</strong>
              {salvo ? ' · apuração salva' : ' · ainda não salva'}
            </p>
          )}
        </div>
      </CardPadrao>

      <form onSubmit={salvar} noValidate className="space-y-6">
        <CardPadrao titulo="Créditos de compras e lucro do período" descricao="As compras ainda não geram nota de entrada no sistema: informe os créditos do mês.">
          <div className="grid gap-4 sm:grid-cols-2">
            {campo('icmsCompras', 'ICMS das notas de compra (R$)', 'Soma do ICMS destacado nas notas de entrada de mercadorias do mês.')}
            {campo('saldoCredorIcmsAnterior', 'Saldo credor de ICMS do mês anterior (R$)', 'Crédito de ICMS que sobrou da apuração anterior.')}
            {campo(
              'baseCreditoPisCofinsCompras',
              'Base de crédito de PIS/COFINS das compras (R$)',
              `Compras de mercadorias para revenda e insumos (sem o ICMS). Gera crédito de ${ALIQUOTA_PIS}% de PIS e ${ALIQUOTA_COFINS}% de COFINS.`
            )}
            {campo('lucroRealPeriodo', 'Lucro real do mês (R$)', 'Lucro contábil ajustado pelo LALUR (adições e exclusões). Prejuízo = não há IRPJ/CSLL.')}
          </div>
          <div className="mt-4">
            <BotaoPrimario type="submit" disabled={salvando || carregando}>
              {salvando ? 'Salvando...' : 'Salvar apuração do mês'}
            </BotaoPrimario>
          </div>
        </CardPadrao>
      </form>

      <CardPadrao titulo={`Resultado — ${nomeCompetencia(competencia)}`}>
        {carregando ? (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        ) : (
          <div className="space-y-4">
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full min-w-[640px] text-sm">
                <caption className="sr-only">Apuração por imposto</caption>
                <thead>
                  <tr className="border-b border-border bg-muted/50">
                    <Th>Imposto</Th>
                    <Th className="text-right">Débitos (saídas)</Th>
                    <Th className="text-right">Créditos</Th>
                    <Th className="text-right">A recolher</Th>
                    <Th className="text-right">Saldo credor p/ próximo mês</Th>
                  </tr>
                </thead>
                <tbody>
                  {apuracao.linhas.map((l) => (
                    <tr key={l.imposto} className="border-b border-border last:border-0">
                      <td className="px-2 py-2 font-medium">{l.imposto}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{formatarMoeda(l.debitos)}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{formatarMoeda(l.creditos)}</td>
                      <td className="px-2 py-2 text-right font-medium tabular-nums">{formatarMoeda(l.aRecolher)}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{l.saldoCredor ? formatarMoeda(l.saldoCredor) : '—'}</td>
                    </tr>
                  ))}
                  <tr className="border-b border-border">
                    <td className="px-2 py-2 font-medium">IRPJ (15%)</td>
                    <td colSpan={2} className="px-2 py-2 text-muted-foreground">sobre o lucro real do mês</td>
                    <td className="px-2 py-2 text-right font-medium tabular-nums">{formatarMoeda(apuracao.irpj)}</td>
                    <td />
                  </tr>
                  <tr className="border-b border-border">
                    <td className="px-2 py-2 font-medium">Adicional de IRPJ (10%)</td>
                    <td colSpan={2} className="px-2 py-2 text-muted-foreground">sobre o lucro acima de R$ 20.000,00 no mês</td>
                    <td className="px-2 py-2 text-right font-medium tabular-nums">{formatarMoeda(apuracao.adicionalIrpj)}</td>
                    <td />
                  </tr>
                  <tr>
                    <td className="px-2 py-2 font-medium">CSLL ({ALIQUOTA_CSLL}%)</td>
                    <td colSpan={2} className="px-2 py-2 text-muted-foreground">sobre o lucro real do mês</td>
                    <td className="px-2 py-2 text-right font-medium tabular-nums">{formatarMoeda(apuracao.csll)}</td>
                    <td />
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-base">
              Total a recolher no mês: <strong>{formatarMoeda(apuracao.totalARecolher)}</strong>
            </p>
            <p className="text-xs text-muted-foreground">
              Valores de apoio para conferência com a contabilidade. Notas canceladas não entram. As notas ainda não são transmitidas à
              SEFAZ.
            </p>
          </div>
        )}
      </CardPadrao>
    </div>
  )
}

export default function PaginaApuracaoImpostos() {
  return (
    <ProtegerRota chaveDaPagina="apuracao-impostos">
      <ConteudoApuracao />
    </ProtegerRota>
  )
}
