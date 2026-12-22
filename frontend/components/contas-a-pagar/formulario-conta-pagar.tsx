'use client'

import { lerNumeroBr } from '@/lib/numero-brasileiro'
import { useState } from 'react'
import { InputPadrao } from '@/components/ui/input-padrao'
import { TextareaPadrao } from '@/components/ui/textarea-padrao'
import { Label } from '@/components/ui/label'
import { classesCampo } from '@/components/ui/classes-campo'
import { ComboboxPessoa } from '@/components/pedidos-compra/combobox-pessoa'
import { ComboboxPlanoFinanceiro } from '@/components/contas-a-pagar/combobox-plano-financeiro'
import { AnexosContaPagar } from '@/components/contas-a-pagar/anexos-conta-pagar'
import {
  type FormContaPagar,
  type RepeticaoConta,
  MAXIMO_DE_REPETICOES,
  MEIOS_PAGAMENTO,
  OPCOES_TIPO_TRIBUTO,
  contasDaRepeticao,
  formatarDataBr,
  formatarMoedaBr,
  lerLinhaDigitavel,
} from '@/lib/contas-a-pagar'

type Opcao = { id: string; nome: string; codigo?: string }

export type RepeticaoDoForm = { tipo: RepeticaoConta; quantidade: string }

type Props = {
  form: FormContaPagar
  aoMudar: (proximo: FormContaPagar) => void
  fornecedores: Opcao[]
  planos: Opcao[]
  hoje: string
  somenteLeitura?: boolean
  /** Independente dos campos: anexos podem ser liberados em conta que veio de nota. */
  anexosSomenteLeitura?: boolean
  erro?: string | null
  /** Aviso (não impede gravar): já existe conta parecida deste fornecedor. */
  aviso?: string | null
  /** Id da conta gravada — necessário para anexar. */
  contaId?: string | null
  /** Nome que veio do documento (CT-e ou NFS-e) quando a pessoa não está no cadastro. */
  nomeDoDocumento?: string
  /** Só na conta nova: parcelar ou repetir todo mês. */
  repeticao?: RepeticaoDoForm
  aoMudarRepeticao?: (proxima: RepeticaoDoForm) => void
}

const numeroDoTexto = (texto: string) => lerNumeroBr(texto) ?? 0

function Campo({ id, rotulo, obrigatorio, children, ajuda }: { id: string; rotulo: string; obrigatorio?: boolean; children: React.ReactNode; ajuda?: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>
        <span>
          {rotulo}
          {obrigatorio && <span className="ml-0.5 text-destructive">*</span>}
        </span>
      </Label>
      {children}
      {ajuda}
    </div>
  )
}

/**
 * Cadastro curto da conta: quem, quanto, quando e em qual plano. Juros, multa e desconto ficam
 * para a hora do pagamento; o resto fica em "Mais detalhes".
 */
export function FormularioContaPagar({
  form,
  aoMudar,
  fornecedores,
  planos,
  hoje,
  somenteLeitura = false,
  anexosSomenteLeitura,
  erro,
  aviso,
  contaId = null,
  nomeDoDocumento,
  repeticao,
  aoMudarRepeticao,
}: Props) {
  const [boleto, setBoleto] = useState<{ texto: string; erro: boolean } | null>(null)
  const patch = (parcial: Partial<FormContaPagar>) => aoMudar({ ...form, ...parcial })
  const ehTributo = form.tipo === 'tributos'
  const repete = !!repeticao && repeticao.tipo !== 'unica'
  const valor = numeroDoTexto(form.valorTotal)
  const previa = repete && valor > 0 && form.vencimento ? contasDaRepeticao(valor, form.vencimento, repeticao!.tipo, Number(repeticao!.quantidade)) : []

  function aoMudarLinha(texto: string) {
    const digitos = texto.replace(/\D/g, '')
    if (![44, 47, 48].includes(digitos.length)) {
      patch({ linhaDigitavel: texto })
      setBoleto(digitos.length ? { texto: `${digitos.length} dígitos — a linha completa tem 47 (boleto) ou 48 (conta de consumo).`, erro: false } : null)
      return
    }
    const lido = lerLinhaDigitavel(digitos, hoje)
    if ('erro' in lido) {
      patch({ linhaDigitavel: texto })
      setBoleto({ texto: lido.erro, erro: true })
      return
    }
    patch({
      linhaDigitavel: texto,
      ...(lido.valor != null ? { valorTotal: lido.valor.toFixed(2).replace('.', ',') } : {}),
      ...(lido.vencimento ? { vencimento: lido.vencimento } : {}),
    })
    const partes = [lido.valor != null ? `valor ${formatarMoedaBr(lido.valor)}` : '', lido.vencimento ? `vencimento ${formatarDataBr(lido.vencimento)}` : ''].filter(Boolean)
    setBoleto({ texto: partes.length ? `Boleto lido: ${partes.join(' e ')}. Confira os campos acima.` : 'Linha completa, mas este boleto não traz valor nem vencimento: preencha à mão.', erro: false })
  }

  return (
    <div className="min-w-0 space-y-4">
      {erro && <p className="text-sm text-destructive" role="alert">{erro}</p>}
      {aviso && !erro && <p className="rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm" role="status"><strong>Atenção:</strong> {aviso}</p>}

      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="min-w-0 sm:col-span-2">
          <ComboboxPessoa
            rotulo="Fornecedor"
            pessoas={fornecedores}
            valor={form.pessoaId}
            aoMudar={(pessoaId) => patch({ pessoaId })}
            disabled={somenteLeitura}
            obrigatorio={!ehTributo && !nomeDoDocumento}
            permitirVazio={ehTributo || !!nomeDoDocumento}
            rotuloVazio={nomeDoDocumento ? `${nomeDoDocumento} (sem cadastro)` : 'Sem fornecedor'}
            placeholder={nomeDoDocumento ? `${nomeDoDocumento} (sem cadastro)` : 'Digite para buscar o fornecedor...'}
          />
        </div>

        <InputPadrao id="conta-valor" name="conta-valor" rotulo={repeticao?.tipo === 'parcelar' ? 'Valor total' : repeticao?.tipo === 'mensal' ? 'Valor de cada mês' : 'Valor'} inputMode="decimal" value={form.valorTotal} onChange={(e) => patch({ valorTotal: e.target.value })} obrigatorio disabled={somenteLeitura} placeholder="0,00" />
        <InputPadrao id="conta-vencimento" name="conta-vencimento" rotulo={repete ? 'Primeiro vencimento' : 'Vencimento'} type="date" value={form.vencimento} onChange={(e) => patch({ vencimento: e.target.value })} obrigatorio disabled={somenteLeitura} />

        <div className="min-w-0 sm:col-span-2">
          <ComboboxPlanoFinanceiro
            rotulo="Plano financeiro"
            planos={planos}
            valor={form.planoFinanceiroId}
            aoMudar={(planoFinanceiroId) => patch({ planoFinanceiroId })}
            disabled={somenteLeitura}
            obrigatorio
            placeholder="Digite o código ou o nome do plano..."
          />
        </div>

        <InputPadrao id="conta-documento" name="conta-documento" rotulo="Nº do documento" value={form.numeroDocumento} onChange={(e) => patch({ numeroDocumento: e.target.value })} disabled={somenteLeitura} placeholder="Nota, fatura, recibo…" />
        <Campo id="conta-meio-pagamento" rotulo="Forma de pagamento">
          <select id="conta-meio-pagamento" name="conta-meio-pagamento" className={classesCampo} value={form.meioPagamento} disabled={somenteLeitura} onChange={(e) => patch({ meioPagamento: e.target.value })}>
            <option value="">Não informada</option>
            {MEIOS_PAGAMENTO.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </Campo>

        {form.meioPagamento === 'boleto' && !repete && (
          <div className="min-w-0 sm:col-span-2">
            <Campo
              id="conta-linha-digitavel"
              rotulo="Linha digitável do boleto"
              ajuda={<p className={boleto?.erro ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'} role="status">{boleto?.texto ?? 'Cole a linha do boleto: o valor e o vencimento são preenchidos sozinhos.'}</p>}
            >
              <input id="conta-linha-digitavel" name="conta-linha-digitavel" className={`${classesCampo} font-mono`} inputMode="numeric" autoComplete="off" value={form.linhaDigitavel} disabled={somenteLeitura} onChange={(e) => aoMudarLinha(e.target.value)} />
            </Campo>
          </div>
        )}
      </div>

      {repeticao && aoMudarRepeticao && (
        <fieldset className="min-w-0 space-y-3 rounded-lg border border-border/70 p-3">
          <legend className="px-1 text-sm font-medium">Repetição</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            {([['unica', 'Conta única'], ['parcelar', 'Parcelar o valor'], ['mensal', 'Repetir todo mês']] as const).map(([valorOpcao, rotulo]) => (
              <label key={valorOpcao} htmlFor={`conta-repeticao-${valorOpcao}`} className="flex cursor-pointer items-center gap-2">
                <input id={`conta-repeticao-${valorOpcao}`} type="radio" name="conta-repeticao" className="size-4 accent-primary" value={valorOpcao} checked={repeticao.tipo === valorOpcao} onChange={() => aoMudarRepeticao({ ...repeticao, tipo: valorOpcao })} />
                {rotulo}
              </label>
            ))}
          </div>
          {repete && (
            <>
              <div className="max-w-[12rem]">
                <InputPadrao id="conta-repeticao-quantidade" name="conta-repeticao-quantidade" rotulo={repeticao.tipo === 'parcelar' ? 'Número de parcelas' : 'Por quantos meses'} type="number" min={2} max={MAXIMO_DE_REPETICOES} value={repeticao.quantidade} onChange={(e) => aoMudarRepeticao({ ...repeticao, quantidade: e.target.value })} />
              </div>
              {previa.length > 0 ? (
                <div>
                  <p className="mb-1 text-sm text-muted-foreground">
                    Serão lançadas {previa.length} contas, uma por mês, somando {formatarMoedaBr(previa.reduce((s, p) => s + Math.round(p.valor * 100), 0) / 100)}:
                  </p>
                  <ul className="max-h-40 overflow-y-auto rounded-md bg-muted/50 px-3 py-2 text-sm" aria-label="Contas que serão lançadas">
                    {previa.map((p) => (
                      <li key={p.rotulo} className="flex justify-between gap-4 font-mono tabular-nums">
                        <span>{p.rotulo} · {formatarDataBr(p.vencimento)}</span>
                        <span>{formatarMoedaBr(p.valor)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Informe o valor e o primeiro vencimento para ver as contas que serão lançadas.</p>
              )}
            </>
          )}
        </fieldset>
      )}

      <details className="group rounded-lg border border-border/70" open={ehTributo || undefined}>
        <summary className="cursor-pointer select-none px-3 py-2.5 text-sm font-medium">Mais detalhes <span className="font-normal text-muted-foreground">(tipo, emissão, desconto, observação)</span></summary>
        <div className="space-y-3 border-t border-border/70 p-3">
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
            <Campo id="conta-tipo" rotulo="Tipo">
              <select
                id="conta-tipo"
                name="conta-tipo"
                className={classesCampo}
                value={form.tipo}
                disabled={somenteLeitura || form.tipo === 'credito'}
                onChange={(e) => {
                  const tipo = e.target.value as FormContaPagar['tipo']
                  patch({ tipo, ...(tipo === 'tributos' ? {} : { tipoTributo: '', codigoReceita: '', numeroReferencia: '' }) })
                }}
              >
                <option value="duplicata">Conta de fornecedor</option>
                <option value="tributos">Tributo</option>
                {form.tipo === 'credito' && <option value="credito">Crédito do cliente</option>}
              </select>
            </Campo>
            <InputPadrao id="conta-emissao" name="conta-emissao" rotulo="Data de emissão" type="date" value={form.dataEmissao} onChange={(e) => patch({ dataEmissao: e.target.value })} disabled={somenteLeitura} />

            {ehTributo && (
              <>
                <Campo id="conta-tipo-tributo" rotulo="Qual tributo" obrigatorio>
                  <select id="conta-tipo-tributo" name="conta-tipo-tributo" className={classesCampo} value={form.tipoTributo} disabled={somenteLeitura} onChange={(e) => patch({ tipoTributo: e.target.value as FormContaPagar['tipoTributo'] })}>
                    <option value="">Selecione</option>
                    {OPCOES_TIPO_TRIBUTO.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </Campo>
                <InputPadrao id="conta-codigo-receita" name="conta-codigo-receita" rotulo="Cód. da receita" value={form.codigoReceita} onChange={(e) => patch({ codigoReceita: e.target.value })} disabled={somenteLeitura} />
                <InputPadrao id="conta-referencia" name="conta-referencia" rotulo="Número de referência" value={form.numeroReferencia} onChange={(e) => patch({ numeroReferencia: e.target.value })} disabled={somenteLeitura} />
              </>
            )}

            {!repete && (
              <>
                <InputPadrao id="conta-desconto" name="conta-desconto" rotulo="Desconto já combinado" inputMode="decimal" value={form.valorDesconto} onChange={(e) => patch({ valorDesconto: e.target.value })} disabled={somenteLeitura} />
                <InputPadrao id="conta-imposto-retido" name="conta-imposto-retido" rotulo="Imposto retido" inputMode="decimal" value={form.valorImpostoRetido} onChange={(e) => patch({ valorImpostoRetido: e.target.value })} disabled={somenteLeitura} />
              </>
            )}
          </div>
          <p className="text-sm text-muted-foreground">Juros, multa e desconto por antecipação são informados na hora de pagar.</p>
          <TextareaPadrao rotulo="Observação" value={form.observacao} onChange={(e) => patch({ observacao: e.target.value })} disabled={somenteLeitura} className="min-h-[80px]" />
        </div>
      </details>

      {contaId && <AnexosContaPagar contaId={contaId} somenteLeitura={anexosSomenteLeitura ?? somenteLeitura} />}
    </div>
  )
}
