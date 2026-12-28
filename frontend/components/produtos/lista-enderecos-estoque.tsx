'use client'

import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { classesCampo } from '@/components/ui/classes-campo'
import { ComboboxEnderecoWms } from '@/components/produtos/combobox-endereco-wms'
import { haEnderecoEstoqueDuplicado } from '@/lib/enderecos-estoque-produto'
import { lerNumeroBr } from '@/lib/numero-brasileiro'

/** Picking do produto: o endereço fixo de onde a separação tira primeiro. O pulmão não tem cadastro. */
export type EnderecoEstoqueForm = {
  endereco: string
  /** Abaixo disto o sistema cria a reposição. */
  minimo?: string
  /** Quanto cabe: a guarda e a reposição enchem até aqui. */
  maximo?: string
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

const itemVazio = (): EnderecoEstoqueForm => ({ endereco: '', minimo: '', maximo: '' })

function linhaDuplicada(itens: EnderecoEstoqueForm[], index: number) {
  const chave = itens[index].endereco.trim().toUpperCase()
  if (!chave) return false
  return itens.filter((e) => e.endereco.trim().toUpperCase() === chave).length > 1
}

/** Converte a linha do formulário para o que vai gravado no produto. */
export function enderecoEstoqueParaGravar(e: EnderecoEstoqueForm, ordem: number) {
  const numero = (v: string | undefined) => {
    const n = lerNumeroBr(v)
    return n != null && n >= 0 ? n : null
  }
  return {
    endereco: e.endereco.trim(),
    ordem,
    minimo: numero(e.minimo),
    maximo: numero(e.maximo),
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
        <p className="text-sm font-medium">Picking (endereço fixo do produto)</p>
        {!disabled && (
          <Button type="button" variant="outline" size="sm" name="adicionar-picking" onClick={() => aoMudar([...itens, itemVazio()])}>
            <Plus className="mr-1 size-4" />
            {itens.length ? 'Adicionar outro picking' : 'Adicionar picking'}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        O picking é a posição de onde a separação tira primeiro. Normalmente é um só; use um segundo apenas quando o produto fica em
        dois galpões. O pulmão (a reserva) não se cadastra: é onde a sobra do picking foi guardada, e o sistema registra sozinho.
        Abaixo do mínimo o sistema cria a reposição; a guarda e a reposição enchem o picking até o máximo.
      </p>

      {itens.length === 0 && (
        <p className="text-xs text-muted-foreground">
          Sem picking cadastrado. Se preferir, deixe assim: a posição onde o produto for guardado pela primeira vez vira o picking dele.
        </p>
      )}

      {itens.map((item, index) => {
        const n = index + 1
        return (
          <div key={index} className="space-y-2 rounded-lg border border-border p-3">
            <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
              <ComboboxEnderecoWms
                rotulo={`Picking ${n} *`}
                nome={`picking-endereco-${n}`}
                somentePosicoes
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
                    aria-label={`Remover picking ${n}`}
                    onClick={() => aoMudar(itens.filter((_, i) => i !== index))}
                  >
                    <Trash2 className="size-4" />
                    <span>Remover</span>
                  </Button>
                </div>
              )}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor={`picking-minimo-${n}`} className="text-xs font-medium">
                  Mínimo para repor
                </label>
                <input
                  id={`picking-minimo-${n}`}
                  name={`picking-minimo-${n}`}
                  inputMode="decimal"
                  className={classesCampo}
                  value={item.minimo ?? ''}
                  disabled={disabled}
                  onChange={(e) => atualizar(index, { minimo: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor={`picking-maximo-${n}`} className="text-xs font-medium">
                  Máximo que cabe
                </label>
                <input
                  id={`picking-maximo-${n}`}
                  name={`picking-maximo-${n}`}
                  inputMode="decimal"
                  className={classesCampo}
                  value={item.maximo ?? ''}
                  disabled={disabled}
                  onChange={(e) => atualizar(index, { maximo: e.target.value })}
                />
              </div>
            </div>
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
          O picking entra ao clicar em Cadastrar produto no rodapé.
        </p>
      ) : null}
    </div>
  )
}
