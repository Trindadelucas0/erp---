'use client'

/**
 * Lista dinâmica de endereços.
 * Bloco fixo para o endereço principal + seção de entregas com apelido.
 * Cada endereço de entrega busca CEP via ViaCEP.
 */

import { Select, classesOption, classesSelectCompacto } from '@/components/ui/select'
import { classesCampoCompacto } from '@/components/ui/classes-campo'
import { paraCaixaAlta } from '@/lib/texto'
import { SelectCidade } from '@/components/compartilhado/select-cidade'
import { useId, useRef } from 'react'
import { cn } from '@/lib/utils'

export type EnderecoForm = {
  tipo: 'principal' | 'entrega'
  apelido: string
  cep: string
  logradouro: string
  numero: string
  complemento: string
  bairro: string
  cidade: string
  estado: string
  codigoIbge: string
  /** Ponto do mapa guardado neste endereço por um pedido pago (lib/ponto-entrega); a tela só o preserva. */
  ponto?: unknown
}

const ESTADOS_BR = [
  'AC','AL','AP','AM','BA','CE','DF','ES','GO','MA',
  'MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN',
  'RS','RO','RR','SC','SP','SE','TO',
]

export const ENDERECO_VAZIO: EnderecoForm = {
  tipo: 'entrega',
  apelido: '',
  cep: '',
  logradouro: '',
  numero: '',
  complemento: '',
  bairro: '',
  cidade: '',
  estado: '',
  codigoIbge: '',
}

type Props = {
  enderecos: EnderecoForm[]
  aoMudar: (enderecos: EnderecoForm[]) => void
  disabled?: boolean
  mensagemDeErro?: string
}

async function buscarCep(cep: string): Promise<Partial<EnderecoForm> | null> {
  const nums = cep.replace(/\D/g, '')
  if (nums.length !== 8) return null
  try {
    const res = await fetch(`https://viacep.com.br/ws/${nums}/json/`)
    const dados = await res.json()
    if (dados.erro) return null
    return {
      logradouro: paraCaixaAlta(dados.logradouro || ''),
      bairro: paraCaixaAlta(dados.bairro || ''),
      cidade: paraCaixaAlta(dados.localidade || ''),
      estado: (dados.uf || '').toUpperCase(),
      codigoIbge: dados.ibge || '',
    }
  } catch {
    return null
  }
}

function mascaraCep(v: string): string {
  return v.replace(/\D/g, '').slice(0, 8).replace(/^(\d{5})(\d)/, '$1-$2')
}

function CampoEnderecoInput({
  rotulo,
  valor,
  aoMudar,
  placeholder,
  maxLength,
  tipo,
  onBlur,
  disabled,
  colSpan,
  somenteLeitura,
  nome,
  ajuda,
}: {
  rotulo: string
  valor: string
  aoMudar: (v: string) => void
  placeholder?: string
  maxLength?: number
  tipo?: string
  onBlur?: () => void
  disabled?: boolean
  colSpan?: number
  /** Campo só para ver: o sistema preenche e a pessoa não edita. */
  somenteLeitura?: boolean
  nome?: string
  ajuda?: string
}) {
  const id = useId()
  return (
    <div className={`space-y-1${colSpan ? ` sm:col-span-${colSpan}` : ''}`}>
      <label htmlFor={id} className="block text-xs font-medium leading-none text-muted-foreground">{rotulo}</label>
      <input
        id={id}
        name={nome}
        className={cn(classesCampoCompacto, somenteLeitura && 'cursor-default bg-muted text-muted-foreground focus-visible:ring-0')}
        type={tipo ?? 'text'}
        value={valor}
        onChange={(e) => aoMudar(e.target.value)}
        onBlur={onBlur}
        placeholder={placeholder}
        maxLength={maxLength}
        disabled={disabled}
        readOnly={somenteLeitura}
        aria-readonly={somenteLeitura || undefined}
      />
      {ajuda && <p className="text-xs text-muted-foreground">{ajuda}</p>}
    </div>
  )
}

function BlocoEndereco({
  endereco,
  idx,
  aoAtualizar,
  aoRemover,
  disabled,
  mostrarApelido,
}: {
  endereco: EnderecoForm
  idx: number
  /** Recebe só os campos que mudaram, todos de uma vez (CEP preenche vários juntos). */
  aoAtualizar: (parcial: Partial<EnderecoForm>) => void
  aoRemover?: () => void
  disabled?: boolean
  mostrarApelido?: boolean
}) {
  const idBase = useId()

  async function aoSairCep() {
    const resultado = await buscarCep(endereco.cep)
    if (resultado) aoAtualizar(resultado)
  }

  return (
    <div className="space-y-3">
      {mostrarApelido && (
        <div className="flex items-start gap-2">
          <div className="flex-1">
            <CampoEnderecoInput
              rotulo='Apelido (ex: "Filial SP", "CD Norte")'
              valor={endereco.apelido}
              aoMudar={(v) => aoAtualizar({ apelido: v })}
              placeholder="Nome para identificar este endereço"
              maxLength={100}
              disabled={disabled}
            />
          </div>
          {aoRemover && (
            <button
              type="button"
              onClick={aoRemover}
              disabled={disabled}
              className="mt-5 text-xs text-destructive hover:underline disabled:opacity-50"
            >
              Remover
            </button>
          )}
        </div>
      )}

      {/* CEP primeiro (preenche o resto); rua, número e complemento na ordem do endereço; estado → cidade → código IBGE juntos. */}
      <div className="grid items-start gap-3 sm:grid-cols-3">
        <CampoEnderecoInput
          rotulo="CEP"
          nome="cep"
          valor={endereco.cep}
          aoMudar={(v) => aoAtualizar({ cep: mascaraCep(v) })}
          onBlur={aoSairCep}
          placeholder="00000-000"
          maxLength={9}
          disabled={disabled}
        />
        <div className="sm:col-span-2">
          <CampoEnderecoInput
            rotulo="Bairro"
            nome="bairro"
            valor={endereco.bairro}
            aoMudar={(v) => aoAtualizar({ bairro: v })}
            maxLength={100}
            disabled={disabled}
          />
        </div>
      </div>

      <CampoEnderecoInput
        rotulo="Logradouro"
        nome="logradouro"
        valor={endereco.logradouro}
        aoMudar={(v) => aoAtualizar({ logradouro: v })}
        placeholder="Rua, Avenida, Travessa..."
        disabled={disabled}
      />

      <div className="grid items-start gap-3 sm:grid-cols-3">
        <CampoEnderecoInput
          rotulo="Número"
          nome="numero"
          valor={endereco.numero}
          aoMudar={(v) => aoAtualizar({ numero: v })}
          placeholder="123 ou S/N"
          maxLength={20}
          disabled={disabled}
        />
        <div className="sm:col-span-2">
          <CampoEnderecoInput
            rotulo="Complemento"
            nome="complemento"
            valor={endereco.complemento}
            aoMudar={(v) => aoAtualizar({ complemento: v })}
            placeholder="Sala, Apto, Bloco..."
            maxLength={100}
            disabled={disabled}
          />
        </div>
      </div>

      <div className="grid items-start gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <label htmlFor={`${idBase}-estado`} className="block text-xs font-medium leading-none text-muted-foreground">Estado (UF)</label>
          <Select
            id={`${idBase}-estado`}
            name="estado"
            className={classesSelectCompacto}
            value={endereco.estado}
            // A cidade é da lista do estado: trocou o estado, escolhe a cidade de novo.
            onChange={(e) => {
              if (e.target.value !== endereco.estado) aoAtualizar({ estado: e.target.value, cidade: '', codigoIbge: '' })
            }}
            disabled={disabled}
          >
            <option value="" className={classesOption}>Selecione</option>
            {ESTADOS_BR.map((uf) => (
              <option key={uf} value={uf} className={classesOption}>{uf}</option>
            ))}
          </Select>
        </div>
        <SelectCidade
          rotulo="Cidade"
          uf={endereco.estado}
          cidade={endereco.cidade}
          codigoIbge={endereco.codigoIbge}
          aoEscolher={(valor) => aoAtualizar(valor)}
          disabled={disabled}
          compacto
        />
        <CampoEnderecoInput
          rotulo="Código IBGE"
          nome="codigoIbge"
          valor={endereco.codigoIbge}
          aoMudar={() => undefined}
          somenteLeitura
          placeholder="Vem da cidade"
          ajuda="Preenchido pela cidade escolhida."
          disabled={disabled}
        />
      </div>
    </div>
  )
}

export function ListaEnderecos({ enderecos, aoMudar, disabled, mensagemDeErro }: Props) {
  const principal = enderecos.find((e) => e.tipo === 'principal') ?? null
  const entregas = enderecos.filter((e) => e.tipo === 'entrega')

  // Lista mais recente: dois endereços que mudam no mesmo instante (ex.: as cidades acertadas
  // quando a lista do IBGE chega) não apagam a mudança um do outro.
  const atual = useRef(enderecos)
  atual.current = enderecos
  function mudar(novos: EnderecoForm[]) {
    atual.current = novos
    aoMudar(novos)
  }

  function atualizarPrincipal(parcial: Partial<EnderecoForm>) {
    const lista = atual.current
    const idx = lista.findIndex((e) => e.tipo === 'principal')
    if (idx === -1) {
      mudar([...lista, { ...ENDERECO_VAZIO, ...parcial, tipo: 'principal' }])
    } else {
      mudar(lista.map((e, i) => (i === idx ? { ...e, ...parcial } : e)))
    }
  }

  function adicionarEntrega() {
    aoMudar([...enderecos, { ...ENDERECO_VAZIO, tipo: 'entrega' }])
  }

  function atualizarEntrega(entregaIdx: number, parcial: Partial<EnderecoForm>) {
    let count = -1
    mudar(
      atual.current.map((e) => {
        if (e.tipo !== 'entrega') return e
        count++
        return count === entregaIdx ? { ...e, ...parcial, tipo: 'entrega' } : e
      })
    )
  }

  function removerEntrega(entregaIdx: number) {
    let count = -1
    aoMudar(
      enderecos.filter((e) => {
        if (e.tipo !== 'entrega') return true
        count++
        return count !== entregaIdx
      })
    )
  }

  return (
    <div className="space-y-5">
      {mensagemDeErro && (
        <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {mensagemDeErro}
        </p>
      )}
      {/* Endereço principal */}
      <div>
        <p className="mb-3 text-sm font-medium">Endereço principal</p>
        <div className="rounded-md border border-border bg-muted/30 px-3 py-2 mb-3">
          <p className="text-xs text-muted-foreground">
            O endereço completo é <strong>obrigatório para emissão de NF-e</strong>.
            Digite o CEP para preencher automaticamente.
          </p>
        </div>
        <BlocoEndereco
          endereco={
            principal ?? {
              ...ENDERECO_VAZIO,
              tipo: 'principal',
            }
          }
          idx={0}
          aoAtualizar={atualizarPrincipal}
          disabled={disabled}
          mostrarApelido={false}
        />
      </div>

      {/* Endereços de entrega */}
      {entregas.length > 0 && (
        <div className="space-y-4">
          <p className="text-sm font-medium">Endereços de entrega</p>
          {entregas.map((entrega, i) => (
            <div key={i} className="rounded-md border border-border p-3 space-y-3">
              <BlocoEndereco
                endereco={entrega}
                idx={i}
                aoAtualizar={(parcial) => atualizarEntrega(i, parcial)}
                aoRemover={() => removerEntrega(i)}
                disabled={disabled}
                mostrarApelido={true}
              />
            </div>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={adicionarEntrega}
        disabled={disabled}
        className="flex items-center gap-1.5 rounded-md border border-dashed border-border px-3 py-2 text-sm text-muted-foreground transition-colors hover:border-primary hover:text-primary disabled:opacity-50"
      >
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
          <path d="M7 2v10M2 7h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
        Adicionar endereço de entrega
      </button>
    </div>
  )
}
