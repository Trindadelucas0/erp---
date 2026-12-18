'use client'

import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { classesCampo } from '@/components/ui/classes-campo'
import { ComboboxEnderecoWms } from '@/components/produtos/combobox-endereco-wms'
import { haEnderecoEstoqueDuplicado } from '@/lib/enderecos-estoque-produto'

/** Picking: de onde a separação tira primeiro. Pulmão: reserva que repõe o picking. */
export type TipoEnderecoEstoque = '' | 'picking' | 'pulmao'

export type EnderecoEstoqueForm = {
  endereco: string
  /** Vazio: o primeiro endereço é o picking, os demais pulmão. */
  tipo?: TipoEnderecoEstoque
  /** Picking: abaixo disto o sistema cria a reposição. */
  minimo?: string
  /** Picking: quanto cabe (a reposição completa até aqui). */
  capacidade?: string
}

type Props = {
  itens: EnderecoEstoqueForm[]
  aoMudar: (itens: EnderecoEstoqueForm[]) => void
  disabled?: boolean
  podeSalvarNesteProduto?: boolean
  salvandoNesteProduto?: boolean
  mensagemNesteProduto?: string
  aoSalvarNesteProduto?: () => void
}

const itemVazio = (): EnderecoEstoqueForm => ({ endereco: '', tipo: '', minimo: '', capacidade: '' })

function linhaDuplicada(itens: EnderecoEstoqueForm[], index: number) {
  const chave = itens[index].endereco.trim().toUpperCase()
  if (!chave) return false
  return itens.filter((e) => e.endereco.trim().toUpperCase() === chave).length > 1
}

/** Converte a linha do formulário para o que vai gravado no produto. */
export function enderecoEstoqueParaGravar(e: EnderecoEstoqueForm, ordem: number) {
  const numero = (v: string | undefined) => {
    const n = Number(String(v ?? '').replace(',', '.'))
    return String(v ?? '').trim() && Number.isFinite(n) && n >= 0 ? n : null
  }
  return {
    endereco: e.endereco.trim(),
    ordem,
    tipo: e.tipo || null,
    minimo: numero(e.minimo),
    capacidade: numero(e.capacidade),
  }
}

export function ListaEnderecosEstoque({
  itens,
  aoMudar,
  disabled,
  podeSalvarNesteProduto = false,
  salvandoNesteProduto = false,
  mensagemNesteProduto = '',
  aoSalvarNesteProduto,
}: Props) {
  function atualizar(index: number, parte: Partial<EnderecoEstoqueForm>) {
    const nova = [...itens]
    nova[index] = { ...nova[index], ...parte }
    aoMudar(nova)
  }

  return (
    <div className="space-y-3 pb-56">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">Endereços de estoque</p>
        {!disabled && (
          <Button type="button" variant="outline" size="sm" onClick={() => aoMudar([...itens, itemVazio()])}>
            <Plus className="mr-1 size-4" />
            Adicionar
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Só o apartamento (código completo). A lista e o campo mostram departamento, rua, prédio, nível e apartamento. A separação
        tira primeiro do picking; quando o picking fica abaixo do mínimo, o sistema cria uma reposição a partir do pulmão.
      </p>

      {itens.length === 0 && (
        <p className="text-xs text-muted-foreground">Nenhum endereço cadastrado.</p>
      )}

      {itens.map((item, index) => {
        const n = index + 1
        const tipoEfetivo = item.tipo || (index === 0 ? 'picking' : 'pulmao')
        return (
          <div key={index} className="space-y-2 rounded-lg border border-border p-3">
            <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
              <ComboboxEnderecoWms
                valor={item.endereco}
                aoMudar={(codigo) => atualizar(index, { endereco: codigo })}
                disabled={disabled}
                mensagemDeErro={
                  linhaDuplicada(itens, index) ? 'Este endereço já está em outra linha.' : undefined
                }
              />
              {!disabled && (
                <div className="flex items-end pb-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Remover endereço ${n}`}
                    onClick={() => aoMudar(itens.filter((_, i) => i !== index))}
                  >
                    <Trash2 className="size-4" />
                    <span className="sr-only">Remover</span>
                  </Button>
                </div>
              )}
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <div className="space-y-1">
                <label htmlFor={`endereco-tipo-${n}`} className="text-xs font-medium">
                  Tipo do endereço {n}
                </label>
                <select
                  id={`endereco-tipo-${n}`}
                  name={`endereco-tipo-${n}`}
                  className={classesCampo}
                  value={item.tipo ?? ''}
                  disabled={disabled}
                  onChange={(e) => atualizar(index, { tipo: e.target.value as TipoEnderecoEstoque })}
                >
                  <option value="">Automático ({index === 0 ? 'picking' : 'pulmão'})</option>
                  <option value="picking">Picking (separação)</option>
                  <option value="pulmao">Pulmão (reserva)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor={`endereco-minimo-${n}`} className="text-xs font-medium">
                  Mínimo para repor
                </label>
                <input
                  id={`endereco-minimo-${n}`}
                  name={`endereco-minimo-${n}`}
                  inputMode="decimal"
                  className={classesCampo}
                  value={item.minimo ?? ''}
                  disabled={disabled || tipoEfetivo !== 'picking'}
                  onChange={(e) => atualizar(index, { minimo: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor={`endereco-capacidade-${n}`} className="text-xs font-medium">
                  Capacidade
                </label>
                <input
                  id={`endereco-capacidade-${n}`}
                  name={`endereco-capacidade-${n}`}
                  inputMode="decimal"
                  className={classesCampo}
                  value={item.capacidade ?? ''}
                  disabled={disabled || tipoEfetivo !== 'picking'}
                  onChange={(e) => atualizar(index, { capacidade: e.target.value })}
                />
              </div>
            </div>
            {tipoEfetivo !== 'picking' ? (
              <p className="text-xs text-muted-foreground">Mínimo e capacidade valem só para o picking.</p>
            ) : null}
          </div>
        )
      })}

      {podeSalvarNesteProduto && aoSalvarNesteProduto ? (
        <div className="space-y-2">
          <BotaoPrimario
            type="button"
            disabled={disabled || salvandoNesteProduto || haEnderecoEstoqueDuplicado(itens)}
            onClick={aoSalvarNesteProduto}
          >
            {salvandoNesteProduto ? 'Salvando...' : 'Salvar neste produto'}
          </BotaoPrimario>
          {mensagemNesteProduto ? (
            <p className="text-sm text-primary">{mensagemNesteProduto}</p>
          ) : null}
        </div>
      ) : !disabled ? (
        <p className="text-xs text-muted-foreground">
          Os endereços entram ao clicar em Cadastrar produto no rodapé.
        </p>
      ) : null}
    </div>
  )
}
