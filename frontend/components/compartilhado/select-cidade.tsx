'use client'

import { useEffect, useId } from 'react'
import { useListaDeMunicipios } from '@/hooks/use-municipios'
import { codigoDaCidade, normalizarCidade } from '@/lib/municipios-ibge'
import { paraCaixaAlta } from '@/lib/texto'
import { classesOption } from '@/components/ui/select'
import { classesCampo, classesCampoCompacto } from '@/components/ui/classes-campo'
import { cn } from '@/lib/utils'

const FORA_DA_LISTA = '__fora-da-lista'

type Props = {
  rotulo: string
  /** UF (2 letras): a lista é dos municípios dessa UF. */
  uf: string
  cidade: string
  codigoIbge: string
  /** Sempre recebe cidade e código juntos, tirados da lista do IBGE. */
  aoEscolher: (valor: { cidade: string; codigoIbge: string }) => void
  nome?: string
  obrigatorio?: boolean
  disabled?: boolean
  compacto?: boolean
  mensagemDeErro?: string
}

/**
 * Cidade escolhida só pela lista de municípios do IBGE (sem digitação livre). Escolher a cidade
 * preenche o código IBGE junto. Cidade gravada que não está na lista aparece marcada para ser
 * escolhida de novo.
 */
export function SelectCidade({
  rotulo,
  uf,
  cidade,
  codigoIbge,
  aoEscolher,
  nome = 'cidade',
  obrigatorio,
  disabled,
  compacto,
  mensagemDeErro,
}: Props) {
  const id = useId()
  const { lista, situacao, tentarDeNovo } = useListaDeMunicipios(uf, !disabled)

  const naLista =
    lista.find((m) => m.codigo === codigoIbge) ??
    (cidade ? lista.find((m) => m.codigo === codigoDaCidade(lista, cidade)) : undefined)

  // Cidade gravada (CEP, CNPJ ou cadastro antigo) que bate com a lista: acerta o código (e o nome,
  // se for outra cidade). Só caixa/acento diferente não mexe, para não marcar o cadastro como alterado.
  useEffect(() => {
    if (!naLista) return
    if (naLista.codigo !== codigoIbge || normalizarCidade(naLista.nome) !== normalizarCidade(cidade)) {
      aoEscolher({ cidade: paraCaixaAlta(naLista.nome), codigoIbge: naLista.codigo })
    }
    // aoEscolher muda a cada desenho da tela; o que importa é o município achado.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [naLista?.codigo, cidade, codigoIbge])

  const listaPronta = situacao === 'pronta'
  const valor = naLista ? naLista.codigo : cidade ? FORA_DA_LISTA : ''

  const textoVazio = disabled
    ? '—'
    : situacao === 'sem-uf'
      ? 'Escolha o estado primeiro'
      : situacao === 'carregando'
        ? 'Carregando cidades…'
        : situacao === 'falhou'
          ? 'Lista de cidades indisponível'
          : 'Escolha a cidade'

  const ajuda = mensagemDeErro
    ? null
    : situacao === 'falhou'
      ? 'Não foi possível carregar a lista de cidades do IBGE.'
      : listaPronta && cidade && !naLista
        ? 'Essa cidade não está na lista do IBGE: escolha de novo.'
        : null

  return (
    <div className={compacto ? 'space-y-1' : 'space-y-1.5'}>
      <label
        htmlFor={id}
        className={cn(
          'block',
          compacto ? 'text-xs font-medium text-muted-foreground' : 'text-sm font-semibold',
          // depois do tamanho do texto, senão o tamanho desfaz a altura de linha
          'leading-none'
        )}
      >
        {rotulo}
        {obrigatorio && <span className="ml-0.5 text-destructive">*</span>}
      </label>
      <select
        id={id}
        name={nome}
        className={cn(compacto ? classesCampoCompacto : classesCampo, mensagemDeErro && 'border-destructive')}
        value={valor}
        disabled={disabled || !listaPronta}
        required={obrigatorio}
        aria-invalid={!!mensagemDeErro}
        onChange={(e) => {
          const m = lista.find((x) => x.codigo === e.target.value)
          aoEscolher(m ? { cidade: paraCaixaAlta(m.nome), codigoIbge: m.codigo } : { cidade: '', codigoIbge: '' })
        }}
      >
        <option value="" className={classesOption}>{textoVazio}</option>
        {valor === FORA_DA_LISTA && (
          <option value={FORA_DA_LISTA} disabled className={classesOption}>
            {listaPronta ? `${cidade} (fora da lista)` : cidade}
          </option>
        )}
        {lista.map((m) => (
          <option key={m.codigo} value={m.codigo} className={classesOption}>
            {paraCaixaAlta(m.nome)}
          </option>
        ))}
      </select>
      {mensagemDeErro && <p className="text-sm text-destructive">{mensagemDeErro}</p>}
      {ajuda && <p className="text-xs text-muted-foreground">{ajuda}</p>}
      {situacao === 'falhou' && !disabled && (
        <button type="button" onClick={tentarDeNovo} className="text-xs font-medium text-primary underline">
          Tentar carregar de novo
        </button>
      )}
    </div>
  )
}
