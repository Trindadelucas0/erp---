'use client'

import { InputPadrao } from '@/components/ui/input-padrao'
import { TextareaPadrao } from '@/components/ui/textarea-padrao'
import { Label } from '@/components/ui/label'
import { classesCampo } from '@/components/ui/classes-campo'
import { ComboboxPessoa } from '@/components/pedidos-compra/combobox-pessoa'
import { ComboboxPlanoFinanceiro } from '@/components/contas-a-pagar/combobox-plano-financeiro'
import { AnexosContaReceber } from '@/components/contas-a-receber/anexos-conta-receber'
import { type RepeticaoConta, MAXIMO_DE_REPETICOES, contasDaRepeticao } from '@/lib/contas-a-pagar'
import { type FormContaReceber, formatarDataBr, formatarMoedaBr } from '@/lib/contas-a-receber'

type Opcao = { id: string; nome: string; codigo?: string }

export type RepeticaoDoForm = { tipo: RepeticaoConta; quantidade: string }

type Props = {
  form: FormContaReceber
  aoMudar: (proximo: FormContaReceber) => void
  clientes: Opcao[]
  planos: Opcao[]
  somenteLeitura?: boolean
  anexosSomenteLeitura?: boolean
  erro?: string | null
  /** Aviso (não impede gravar): já existe título parecido deste cliente. */
  aviso?: string | null
  /** Id do título gravado — necessário para anexar. */
  contaId?: string | null
  /** Só no título novo: parcelar ou repetir todo mês. */
  repeticao?: RepeticaoDoForm
  aoMudarRepeticao?: (proxima: RepeticaoDoForm) => void
}

const numeroDoTexto = (texto: string) => {
  const n = Number(texto.trim().replace(/\./g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : 0
}

/**
 * Cadastro curto do título: quem, quanto, quando e em qual plano. Juros, multa e desconto ficam
 * para a hora de receber; o resto fica em "Mais detalhes".
 */
export function FormularioContaReceber({ form, aoMudar, clientes, planos, somenteLeitura = false, anexosSomenteLeitura, erro, aviso, contaId = null, repeticao, aoMudarRepeticao }: Props) {
  const patch = (parcial: Partial<FormContaReceber>) => aoMudar({ ...form, ...parcial })
  const repete = !!repeticao && repeticao.tipo !== 'unica'
  const valor = numeroDoTexto(form.valorTotal)
  const previa = repete && valor > 0 && form.vencimento ? contasDaRepeticao(valor, form.vencimento, repeticao!.tipo, Number(repeticao!.quantidade)) : []

  return (
    <div className="min-w-0 space-y-4">
      {erro && <p className="text-sm text-destructive" role="alert">{erro}</p>}
      {aviso && !erro && <p className="rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm" role="status"><strong>Atenção:</strong> {aviso}</p>}

      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="min-w-0 sm:col-span-2">
          <ComboboxPessoa rotulo="Cliente" pessoas={clientes} valor={form.pessoaId} aoMudar={(pessoaId) => patch({ pessoaId })} disabled={somenteLeitura} obrigatorio placeholder="Digite para buscar o cliente..." />
        </div>

        <InputPadrao id="titulo-valor" name="titulo-valor" rotulo={repeticao?.tipo === 'parcelar' ? 'Valor total' : repeticao?.tipo === 'mensal' ? 'Valor de cada mês' : 'Valor'} inputMode="decimal" value={form.valorTotal} onChange={(e) => patch({ valorTotal: e.target.value })} obrigatorio disabled={somenteLeitura} placeholder="0,00" />
        <InputPadrao id="titulo-vencimento" name="titulo-vencimento" rotulo={repete ? 'Primeiro vencimento' : 'Vencimento'} type="date" value={form.vencimento} onChange={(e) => patch({ vencimento: e.target.value })} obrigatorio disabled={somenteLeitura} />

        <div className="min-w-0 sm:col-span-2">
          <ComboboxPlanoFinanceiro rotulo="Plano financeiro" planos={planos} valor={form.planoFinanceiroId} aoMudar={(planoFinanceiroId) => patch({ planoFinanceiroId })} disabled={somenteLeitura} obrigatorio={planos.length > 0} permitirVazio={planos.length === 0} rotuloVazio="Sem plano" placeholder="Digite o código ou o nome do plano..." />
        </div>

        <div className="min-w-0 sm:col-span-2">
          <InputPadrao id="titulo-documento" name="titulo-documento" rotulo="Nº do documento" value={form.numeroDocumento} onChange={(e) => patch({ numeroDocumento: e.target.value })} disabled={somenteLeitura} placeholder="Nota, contrato, recibo…" />
        </div>
      </div>

      {repeticao && aoMudarRepeticao && (
        <fieldset className="min-w-0 space-y-3 rounded-lg border border-border/70 p-3">
          <legend className="px-1 text-sm font-medium">Repetição</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            {([['unica', 'Título único'], ['parcelar', 'Parcelar o valor'], ['mensal', 'Repetir todo mês']] as const).map(([valorOpcao, rotulo]) => (
              <label key={valorOpcao} htmlFor={`titulo-repeticao-${valorOpcao}`} className="flex cursor-pointer items-center gap-2">
                <input id={`titulo-repeticao-${valorOpcao}`} type="radio" name="titulo-repeticao" className="size-4 accent-primary" value={valorOpcao} checked={repeticao.tipo === valorOpcao} onChange={() => aoMudarRepeticao({ ...repeticao, tipo: valorOpcao })} />
                {rotulo}
              </label>
            ))}
          </div>
          {repete && (
            <>
              <div className="max-w-[12rem]">
                <InputPadrao id="titulo-repeticao-quantidade" name="titulo-repeticao-quantidade" rotulo={repeticao.tipo === 'parcelar' ? 'Número de parcelas' : 'Por quantos meses'} type="number" min={2} max={MAXIMO_DE_REPETICOES} value={repeticao.quantidade} onChange={(e) => aoMudarRepeticao({ ...repeticao, quantidade: e.target.value })} />
              </div>
              {previa.length > 0 ? (
                <div>
                  <p className="mb-1 text-sm text-muted-foreground">
                    Serão lançados {previa.length} títulos, um por mês, somando {formatarMoedaBr(previa.reduce((s, p) => s + Math.round(p.valor * 100), 0) / 100)}:
                  </p>
                  <ul className="max-h-40 overflow-y-auto rounded-md bg-muted/50 px-3 py-2 text-sm" aria-label="Títulos que serão lançados">
                    {previa.map((p) => (
                      <li key={p.rotulo} className="flex justify-between gap-4 font-mono tabular-nums">
                        <span>{p.rotulo} · {formatarDataBr(p.vencimento)}</span>
                        <span>{formatarMoedaBr(p.valor)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Informe o valor e o primeiro vencimento para ver os títulos que serão lançados.</p>
              )}
            </>
          )}
        </fieldset>
      )}

      <details className="group rounded-lg border border-border/70">
        <summary className="cursor-pointer select-none px-3 py-2.5 text-sm font-medium">Mais detalhes <span className="font-normal text-muted-foreground">(tipo, emissão, desconto, comissão, observação)</span></summary>
        <div className="space-y-3 border-t border-border/70 p-3">
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="titulo-tipo">Tipo</Label>
              <select id="titulo-tipo" name="titulo-tipo" className={classesCampo} value={form.tipo} disabled={somenteLeitura} onChange={(e) => patch({ tipo: e.target.value as FormContaReceber['tipo'] })}>
                <option value="duplicata">Duplicata (venda ou serviço)</option>
                <option value="credito">Crédito</option>
              </select>
            </div>
            <InputPadrao id="titulo-emissao" name="titulo-emissao" rotulo="Data de emissão" type="date" value={form.dataEmissao} onChange={(e) => patch({ dataEmissao: e.target.value })} disabled={somenteLeitura} />
            {!repete && (
              <>
                <InputPadrao id="titulo-desconto" name="titulo-desconto" rotulo="Desconto já combinado" inputMode="decimal" value={form.valorDesconto} onChange={(e) => patch({ valorDesconto: e.target.value })} disabled={somenteLeitura} />
                <InputPadrao id="titulo-comissao" name="titulo-comissao" rotulo="Comissão" inputMode="decimal" value={form.valorComissao} onChange={(e) => patch({ valorComissao: e.target.value })} disabled={somenteLeitura} />
              </>
            )}
          </div>
          <p className="text-sm text-muted-foreground">Juros, multa e desconto por antecipação são informados na hora de receber.</p>
          <TextareaPadrao rotulo="Observação" value={form.observacao} onChange={(e) => patch({ observacao: e.target.value })} disabled={somenteLeitura} className="min-h-[80px]" />
        </div>
      </details>

      {contaId && <AnexosContaReceber contaId={contaId} somenteLeitura={anexosSomenteLeitura ?? somenteLeitura} />}
    </div>
  )
}
