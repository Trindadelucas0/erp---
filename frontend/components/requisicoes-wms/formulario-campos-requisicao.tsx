'use client'

import { useCallback, useEffect, useState } from 'react'
import { ComboboxEnderecoWms } from '@/components/produtos/combobox-endereco-wms'
import { ComboboxProduto, type ProdutoOpcao } from '@/components/pedidos-compra/combobox-produto'
import { InputPadrao } from '@/components/ui/input-padrao'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { clienteHttp } from '@/services/api'
import {
  OPCOES_PRIORIDADE,
  OPCOES_TIPO_OPERACAO,
  ROTULO_TIPO_OPERACAO,
  type RequisicaoWms,
} from '@/lib/requisicoes-wms'
import { numeroOpcional, textoDoNumero } from '@/lib/numero-brasileiro'

export type FormRequisicao = {
  tipoOperacao: string
  prioridade: string
  origemEnderecoId: string
  destinoEnderecoId: string
  produtoId: string
  quantidade: string
  responsavelId: string
  observacao: string
}

export function formVazioRequisicao(): FormRequisicao {
  return {
    tipoOperacao: 'reposicao',
    prioridade: '3',
    origemEnderecoId: '',
    destinoEnderecoId: '',
    produtoId: '',
    quantidade: '',
    responsavelId: '',
    observacao: '',
  }
}

export function requisicaoParaForm(item: RequisicaoWms): FormRequisicao {
  return {
    tipoOperacao: item.tipoOperacao,
    prioridade: String(item.prioridade),
    origemEnderecoId: item.origemEnderecoId ?? '',
    destinoEnderecoId: item.destinoEnderecoId ?? '',
    produtoId: item.produtoId ?? '',
    quantidade: textoDoNumero(item.quantidade),
    responsavelId: item.responsavelId ?? '',
    observacao: item.observacao ?? '',
  }
}

export function formParaPayload(form: FormRequisicao) {
  const qtd = form.quantidade.trim()
  return {
    tipoOperacao: form.tipoOperacao,
    prioridade: Number(form.prioridade),
    origemEnderecoId: form.origemEnderecoId || null,
    destinoEnderecoId: form.destinoEnderecoId || null,
    produtoId: form.produtoId || null,
    quantidade: numeroOpcional(qtd),
    responsavelId: form.responsavelId || null,
    observacao: form.observacao.trim() || null,
  }
}

/** Mover e repor sem destino tiraria a mercadoria da origem para lugar nenhum: o servidor também recusa. */
export const exigeDestino = (tipoOperacao: string) => tipoOperacao === 'reposicao' || tipoOperacao === 'movimentacao'
export const ERRO_SEM_DESTINO = 'Escolha o endereço de destino.'

/** Só os campos que a pessoa mudou na ficha: o que ela não tocou não é regravado. */
export function mudancasDaFicha(form: FormRequisicao, item: RequisicaoWms) {
  const antes: Record<string, unknown> = formParaPayload(requisicaoParaForm(item))
  return Object.fromEntries(Object.entries(formParaPayload(form)).filter(([campo, valor]) => valor !== antes[campo]))
}

type Operador = { id: string; name: string }

type Props = {
  form: FormRequisicao
  aoMudar: (form: FormRequisicao) => void
  operadores: Operador[]
  disabled?: boolean
  /** Erro escrito embaixo do campo Destino. */
  erroDestino?: string
}

export function FormularioCamposRequisicao({ form, aoMudar, operadores, disabled, erroDestino }: Props) {
  const [produtos, setProdutos] = useState<ProdutoOpcao[]>([])
  const [carregandoProdutos, setCarregandoProdutos] = useState(false)

  const buscarProdutos = useCallback(async (termo: string) => {
    setCarregandoProdutos(true)
    try {
      const { data } = await clienteHttp.get('/produtos', {
        params: { q: termo, resumo: 'true', limite: 40, pagina: 1 },
      })
      const lista = (data.produtos ?? data.itens ?? []) as Array<{
        id: string
        nomeVenda: string
        sku: string | null
        unidade?: string
      }>
      setProdutos(
        lista.map((p) => ({
          id: p.id,
          nomeVenda: p.nomeVenda,
          sku: p.sku,
          unidade: p.unidade ?? 'UN',
        }))
      )
    } catch {
      setProdutos([])
    } finally {
      setCarregandoProdutos(false)
    }
  }, [])

  useEffect(() => {
    if (form.produtoId && produtos.every((p) => p.id !== form.produtoId)) {
      void buscarProdutos('')
    }
  }, [form.produtoId, produtos, buscarProdutos])

  function patch(parcial: Partial<FormRequisicao>) {
    aoMudar({ ...form, ...parcial })
  }

  const separacaoJaGravada = form.tipoOperacao === 'separacao'
  // Tipo que não se cria mais por aqui (separação, guarda, limpeza): a ficha antiga continua mostrando o dela.
  const opcoesTipo = OPCOES_TIPO_OPERACAO.some((o) => o.value === form.tipoOperacao)
    ? OPCOES_TIPO_OPERACAO
    : [{ value: form.tipoOperacao, label: ROTULO_TIPO_OPERACAO[form.tipoOperacao as keyof typeof ROTULO_TIPO_OPERACAO] ?? form.tipoOperacao }, ...OPCOES_TIPO_OPERACAO]

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <SelectPadrao
        rotulo="Tipo de operação"
        obrigatorio
        valor={form.tipoOperacao}
        aoMudar={(tipoOperacao) => patch({ tipoOperacao })}
        opcoes={opcoesTipo}
        disabled={disabled || separacaoJaGravada}
      />
      <SelectPadrao
        rotulo="Prioridade"
        obrigatorio
        valor={form.prioridade}
        aoMudar={(prioridade) => patch({ prioridade })}
        opcoes={OPCOES_PRIORIDADE}
        disabled={disabled}
      />
      <ComboboxEnderecoWms
        rotulo="Origem"
        nome="origemEnderecoId"
        valor={form.origemEnderecoId}
        aoMudar={(origemEnderecoId) => patch({ origemEnderecoId })}
        tipoValor="id"
        disabled={disabled}
      />
      <ComboboxEnderecoWms
        rotulo={exigeDestino(form.tipoOperacao) ? 'Destino (obrigatório)' : 'Destino'}
        nome="destinoEnderecoId"
        mensagemDeErro={form.destinoEnderecoId ? undefined : erroDestino || undefined}
        valor={form.destinoEnderecoId}
        aoMudar={(destinoEnderecoId) => patch({ destinoEnderecoId })}
        tipoValor="id"
        disabled={disabled}
      />
      <ComboboxProduto
        rotulo="Produto"
        produtos={produtos}
        valor={form.produtoId}
        aoMudar={(produtoId) => patch({ produtoId })}
        aoBuscar={buscarProdutos}
        carregandoBusca={carregandoProdutos}
        disabled={disabled}
      />
      <InputPadrao
        rotulo="Quantidade"
        name="quantidade"
        obrigatorio={['reposicao', 'movimentacao', 'armazenagem'].includes(form.tipoOperacao)}
        value={form.quantidade}
        onChange={(e) => patch({ quantidade: e.target.value })}
        disabled={disabled}
        inputMode="decimal"
      />
      <SelectPadrao
        rotulo="Responsável"
        valor={form.responsavelId}
        aoMudar={(responsavelId) => patch({ responsavelId })}
        opcoes={[{ value: '', label: 'Sem responsável' }, ...operadores.map((o) => ({ value: o.id, label: o.name }))]}
        disabled={disabled}
      />
      <div className="sm:col-span-2">
        <InputPadrao
          rotulo="Observação"
          value={form.observacao}
          onChange={(e) => patch({ observacao: e.target.value })}
          disabled={disabled}
        />
      </div>
    </div>
  )
}
