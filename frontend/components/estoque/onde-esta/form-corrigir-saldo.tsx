'use client'

/** Corrigir (ou lançar) o saldo de um endereço: mostra como está e como vai ficar antes de gravar. */
import { useState, type FormEvent } from 'react'
import { LegendaEndereco } from '@/components/compartilhado/legenda-endereco'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { AvisoDaTela, type AvisoTela } from '@/components/estoque/pecas-estoque'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { normalizarCodigo } from '@/lib/logistica'
import { formatarQtd } from '@/lib/missoes-separacao'
import { lerNumeroBr } from '@/lib/numero-brasileiro'
import type { LinhaSaldoProduto } from '@/lib/servidor/estoque-enderecos'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'

const MOTIVOS = ['Contagem na prateleira', 'Quebra ou perda', 'Erro de lançamento', 'Outro motivo'] as const
const OUTRO = MOTIVOS[3]

type Props = {
  linha: LinhaSaldoProduto
  /** null = a pessoa digita o endereço (primeiro lançamento em um lugar novo). */
  endereco: string | null
  aoGravar: (texto: string) => void
  aoCancelar: () => void
}

export function FormCorrigirSaldo({ linha, endereco, aoGravar, aoCancelar }: Props) {
  const [codigoNovo, setCodigoNovo] = useState('')
  const [quantidade, setQuantidade] = useState('')
  const [motivo, setMotivo] = useState<string>(MOTIVOS[0])
  const [observacao, setObservacao] = useState('')
  const [aviso, setAviso] = useState<AvisoTela>(null)
  const [salvando, setSalvando] = useState(false)

  const codigo = (endereco ?? codigoNovo).trim().toUpperCase()
  const atual = linha.enderecos.find((e) => normalizarCodigo(e.endereco) === normalizarCodigo(codigo))?.quantidade ?? 0
  const lido = lerNumeroBr(quantidade)
  const contado = lido != null && lido >= 0 ? lido : null
  const diferenca = contado == null ? null : Math.round((contado - atual) * 1000) / 1000
  const livre = Math.max(0, linha.aEnderecar)
  const passa = diferenca != null && diferenca > livre + 1e-9
  const faltaObservacao = motivo === OUTRO && !observacao.trim()

  async function gravar(e: FormEvent) {
    e.preventDefault()
    if (contado == null || passa || faltaObservacao || !codigo) return
    setSalvando(true)
    setAviso(null)
    try {
      const texto = observacao.trim() ? `${motivo}: ${observacao.trim()}` : motivo
      await clienteHttp.post('/estoque-enderecos/ajuste', { produtoId: linha.produtoId, endereco: codigo, quantidade: contado, motivo: texto })
      aoGravar(`Saldo de ${codigo} gravado: ${formatarQtd(contado)} ${linha.unidade}.`)
    } catch (falha) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(falha, 'Não foi possível gravar o saldo.') })
      setSalvando(false)
    }
  }

  const quadros = [
    { rotulo: 'No sistema', valor: formatarQtd(atual) },
    { rotulo: 'Vai ficar', valor: formatarQtd(contado), destaque: true },
    { rotulo: 'Diferença', valor: diferenca == null ? '—' : `${diferenca > 0 ? '+' : diferenca < 0 ? '−' : ''}${formatarQtd(Math.abs(diferenca))}` },
  ]
  return (
    <form className="space-y-4 border-t border-border pt-4" aria-labelledby="titulo-corrigir-saldo" onSubmit={(e) => void gravar(e)}>
      <div>
        <h3 id="titulo-corrigir-saldo" className="text-lg font-semibold">
          {endereco ? 'Corrigir saldo' : 'Lançar saldo em um endereço'}
        </h3>
        {endereco ? <p className="font-mono text-sm text-muted-foreground">{endereco}</p> : null}
      </div>
      {endereco ? null : (
        <div className="space-y-1.5">
          <label htmlFor="ajuste-endereco" className="text-sm font-medium">
            Endereço
          </label>
          <input id="ajuste-endereco" name="ajuste-endereco" autoFocus className={cn(classesCampo, 'font-mono')} placeholder="Bipe ou digite, ex.: A-01-01-01-01" value={codigoNovo} onChange={(e) => setCodigoNovo(e.target.value)} />
          <LegendaEndereco texto={codigoNovo} aoTrocar={setCodigoNovo} />
        </div>
      )}
      <div className="space-y-1.5">
        <label htmlFor="ajuste-quantidade" className="text-sm font-medium">
          Quantidade que você contou ({linha.unidade})
        </label>
        <input
          id="ajuste-quantidade"
          name="ajuste-quantidade"
          inputMode="decimal"
          autoFocus={!!endereco}
          autoComplete="off"
          className={classesCampo}
          aria-invalid={quantidade.trim() !== '' && (contado == null || passa)}
          aria-describedby="ajuste-explicacao"
          value={quantidade}
          onChange={(e) => setQuantidade(e.target.value)}
        />
      </div>
      <dl className="grid grid-cols-3 divide-x divide-border overflow-hidden rounded-md border border-border">
        {quadros.map((q) => (
          <div key={q.rotulo} className={cn('px-3 py-2', q.destaque && 'bg-primary/10')}>
            <dt className="text-sm text-muted-foreground">{q.rotulo}</dt>
            <dd className="text-xl font-semibold tabular-nums">{q.valor}</dd>
          </div>
        ))}
      </dl>
      <p id="ajuste-explicacao" className={cn('text-sm', passa || (quantidade.trim() && contado == null) ? 'text-destructive' : 'text-muted-foreground')}>
        {quantidade.trim() && contado == null
          ? 'Digite só o número contado, zero ou mais.'
          : passa
            ? `Não cabe: ${livre > 0 ? `só há ${formatarQtd(livre)} ${linha.unidade} sem lugar` : 'todo o estoque deste produto já tem lugar'}. Conte os outros endereços ou dê entrada na nota antes.`
            : diferenca != null && diferenca < 0
              ? `O que faltar (${formatarQtd(-diferenca)} ${linha.unidade}) aparece como “sem lugar” até alguém achar ou pedir a baixa.`
              : 'O estoque do produto não muda aqui: muda só quanto está neste endereço.'}
      </p>
      <div className="space-y-1.5">
        <label htmlFor="ajuste-motivo" className="text-sm font-medium">
          Motivo
        </label>
        <select id="ajuste-motivo" name="ajuste-motivo" className={classesCampo} value={motivo} onChange={(e) => setMotivo(e.target.value)}>
          {MOTIVOS.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <label htmlFor="ajuste-observacao" className="text-sm font-medium">
          {motivo === OUTRO ? 'Qual motivo?' : 'Observação (opcional)'}
        </label>
        <input id="ajuste-observacao" name="ajuste-observacao" required={motivo === OUTRO} maxLength={200} className={classesCampo} placeholder="Ex.: caixa atrás da prateleira" value={observacao} onChange={(e) => setObservacao(e.target.value)} />
      </div>
      <AvisoDaTela aviso={aviso} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" name="gravar-saldo" className="h-11 flex-1" disabled={salvando || contado == null || passa || faltaObservacao || !codigo}>
          {contado == null ? 'Gravar saldo' : `Gravar ${formatarQtd(contado)} ${linha.unidade}`}
        </Button>
        <Button type="button" variant="outline" className="h-11" onClick={aoCancelar}>
          Cancelar
        </Button>
      </div>
    </form>
  )
}
