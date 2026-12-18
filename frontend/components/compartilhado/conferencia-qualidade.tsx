'use client'

/**
 * Conferência de qualidade da mercadoria: condição, observação e foto (reduzida no navegador
 * para não pesar no banco). Mostra o registro já feito com pessoa e hora.
 */
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { CONDICOES_MERCADORIA, rotuloCondicao, validarQualidade, type ConferenciaQualidade } from '@/lib/devolucoes'
import { reduzirFoto } from '@/lib/foto-baixa'

export type DadosQualidade = { condicao: string; observacao: string; foto: string }

const dataHora = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' })

export function RegistroQualidade({ registro }: { registro: ConferenciaQualidade }) {
  return (
    <div className="flex flex-wrap items-start gap-3 rounded-md border border-emerald-600/40 bg-emerald-50/60 p-2 text-sm dark:bg-emerald-950/20">
      {registro.foto && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={registro.foto} alt={`Foto da conferência: ${rotuloCondicao(registro.condicao)}`} className="h-20 w-20 rounded border object-cover" />
      )}
      <div>
        <p className="font-medium">{rotuloCondicao(registro.condicao)}</p>
        {registro.observacao && <p className="text-muted-foreground">{registro.observacao}</p>}
        <p className="text-xs text-muted-foreground">
          Conferido por {registro.pessoaNome} em {dataHora(registro.em)}
          {registro.temFoto || registro.foto ? ' · com foto' : ''}
        </p>
      </div>
    </div>
  )
}

export function ConferenciaQualidadeForm({
  idBase,
  descricao,
  aoRegistrar,
  desabilitado = false,
}: {
  /** Prefixo único dos ids dos campos (ex.: "qualidade-item-1"). */
  idBase: string
  descricao: string
  aoRegistrar: (dados: DadosQualidade) => Promise<void>
  desabilitado?: boolean
}) {
  const [condicao, setCondicao] = useState('')
  const [observacao, setObservacao] = useState('')
  const [foto, setFoto] = useState('')
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState(false)

  async function escolherFoto(arquivo: File | undefined) {
    setErro('')
    if (!arquivo) return
    try {
      setFoto(await reduzirFoto(arquivo))
    } catch (e) {
      setFoto('')
      setErro(e instanceof Error ? e.message : 'Não foi possível usar esta foto.')
    }
  }

  async function registrar() {
    const problema = validarQualidade({ condicao, observacao, foto })
    if (problema) return setErro(problema)
    setOcupado(true)
    setErro('')
    try {
      await aoRegistrar({ condicao, observacao: observacao.trim(), foto })
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível registrar.')
    } finally {
      setOcupado(false)
    }
  }

  const bloqueado = desabilitado || ocupado
  return (
    <fieldset className="space-y-3 rounded-md border border-border p-3" disabled={bloqueado}>
      <legend className="px-1 text-sm font-medium">Qualidade e condição — {descricao}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor={`${idBase}-condicao`} className="text-sm font-medium">
            Condição da mercadoria
          </label>
          <select id={`${idBase}-condicao`} name={`${idBase}-condicao`} value={condicao} onChange={(e) => setCondicao(e.target.value)} className={classesCampo}>
            <option value="">Escolha…</option>
            {CONDICOES_MERCADORIA.map((c) => (
              <option key={c.valor} value={c.valor}>
                {c.rotulo}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`${idBase}-foto`} className="text-sm font-medium">
            Foto da mercadoria
          </label>
          <input
            id={`${idBase}-foto`}
            name={`${idBase}-foto`}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(e) => void escolherFoto(e.target.files?.[0])}
            className="block w-full text-sm file:mr-3 file:min-h-9 file:rounded-md file:border file:border-border file:bg-muted file:px-3"
          />
          <p className="text-xs text-muted-foreground">A foto é reduzida (baixa resolução) antes de salvar.</p>
        </div>
      </div>
      <div className="space-y-1.5">
        <label htmlFor={`${idBase}-observacao`} className="text-sm font-medium">
          Observação {condicao && condicao !== 'perfeita' ? '(obrigatória: descreva o problema)' : '(opcional)'}
        </label>
        <textarea
          id={`${idBase}-observacao`}
          name={`${idBase}-observacao`}
          rows={2}
          value={observacao}
          onChange={(e) => setObservacao(e.target.value)}
          className={classesCampo + ' h-auto py-2'}
          placeholder="Ex.: caixa amassada, produto sem uso"
        />
      </div>
      {foto && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={foto} alt="Prévia da foto da mercadoria" className="h-28 w-28 rounded border object-cover" />
      )}
      {erro && (
        <p className="text-sm text-destructive" role="alert">
          {erro}
        </p>
      )}
      <Button type="button" onClick={() => void registrar()} disabled={bloqueado}>
        {ocupado ? 'Registrando...' : 'Registrar conferência de qualidade'}
      </Button>
    </fieldset>
  )
}
