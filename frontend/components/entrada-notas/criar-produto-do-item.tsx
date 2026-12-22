'use client'

import { useEffect, useId, useState } from 'react'
import type { ItemDaNota } from '@/components/entrada-notas/tipos-da-nota'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { InputPadrao } from '@/components/ui/input-padrao'
import { normalizarUnidade } from '@/lib/embalagem-compra'
import { lerNumeroBr } from '@/lib/numero-brasileiro'
import { clienteHttp } from '@/services/api'

export type ProdutoNovo = { nomeVenda: string; unidade: string; itensPorEmbalagem?: number }

/** Unidades em que a loja costuma vender. Caixa, pacote e palete ficam em branco: quem cadastra escolhe. */
const JA_E_DE_VENDA = ['UN', 'M', 'KG', 'L', 'SC']

/** Cadastro curto do produto que veio na nota e não existe na loja. O resto do cadastro se completa em Produtos. */
export function CriarProdutoDoItem({ item, ocupado, aoCriar, aoVoltar }: { item: ItemDaNota; ocupado: boolean; aoCriar: (p: ProdutoNovo) => void; aoVoltar: () => void }) {
  const id = useId()
  const [nome, setNome] = useState((item.descricao ?? '').toUpperCase())
  const daNotaNormal = normalizarUnidade(item.unidade) || 'UN'
  const [unidade, setUnidade] = useState(JA_E_DE_VENDA.includes(daNotaNormal) ? daNotaNormal : '')
  const [unidades, setUnidades] = useState<{ sigla: string; nome: string }[]>([])
  const [conversao, setConversao] = useState('')
  const [conferido, setConferido] = useState(false)
  useEffect(() => {
    // Sem a lista, ainda dá para usar a unidade que veio na nota.
    clienteHttp
      .get<{ unidades?: { sigla: string; nome: string }[] }>('/produtos/unidades-medida')
      .then(({ data }) => setUnidades(data.unidades ?? []))
      .catch(() => {})
  }, [])
  const daNota = item.unidade?.trim() || 'UN'
  const mesmaUnidade = normalizarUnidade(unidade) === daNotaNormal
  const opcoes = [...unidades, ...[daNotaNormal, 'UN'].filter((s, i, l) => l.indexOf(s) === i && !unidades.some((u) => u.sigla === s)).map((sigla) => ({ sigla, nome: sigla === 'UN' ? 'Unidade' : 'unidade da nota' }))]
  const fator = lerNumeroBr(conversao)
  const erroNome = nome.trim().length < 2 ? 'Escreva o nome do produto.' : ''
  const erroUnidade = unidade ? '' : 'Escolha a unidade de estoque.'
  const erroConversao = mesmaUnidade || (fator != null && fator > 0) ? '' : 'Informe um número maior que zero.'

  return (
    <form
      aria-labelledby={`${id}-titulo`}
      className="space-y-3 rounded-md border p-3 text-sm"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        setConferido(true)
        if (erroNome || erroUnidade || erroConversao || ocupado) return
        aoCriar({ nomeVenda: nome.trim(), unidade, ...(mesmaUnidade ? {} : { itensPorEmbalagem: fator! }) })
      }}
    >
      <p id={`${id}-titulo`} className="font-medium">
        Criar produto novo com os dados da nota
      </p>
      <InputPadrao
        id="produto-novo-nome"
        name="produto-novo-nome"
        rotulo="Nome do produto na loja"
        value={nome}
        onChange={(e) => setNome(e.target.value.toUpperCase())}
        mensagemDeErro={conferido ? erroNome : undefined}
      />
      <div className="space-y-1.5">
        <label htmlFor="produto-novo-unidade" className="block font-medium">
          Unidade em que a loja estoca e vende
        </label>
        <select id="produto-novo-unidade" name="produto-novo-unidade" className={classesCampo} value={unidade} onChange={(e) => setUnidade(e.target.value)}>
          <option value="">Escolha a unidade</option>
          {opcoes.map((u) => (
            <option key={u.sigla} value={u.sigla}>
              {u.sigla} - {u.nome}
            </option>
          ))}
        </select>
        {conferido && erroUnidade && (
          <p role="alert" className="text-destructive">
            {erroUnidade}
          </p>
        )}
      </div>
      {!mesmaUnidade && unidade && (
        <InputPadrao
          id="produto-novo-conversao"
          name="produto-novo-conversao"
          rotulo={`Quantos ${unidade} há em 1 ${daNota} da nota? (obrigatório)`}
          inputMode="decimal"
          value={conversao}
          onChange={(e) => setConversao(e.target.value)}
          mensagemDeErro={conferido ? erroConversao : undefined}
        />
      )}
      <p className="text-muted-foreground">
        O código é criado pelo sistema{item.ncm ? ` e o NCM ${item.ncm} vem da nota, se estiver na tabela de NCM da loja` : ''}. O produto nasce sem preço de venda: complete em Produtos e em Precificação.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="lg" name="criar-produto" disabled={ocupado}>
          {ocupado ? 'Criando…' : 'Criar produto e ligar'}
        </Button>
        <Button type="button" size="lg" variant="outline" disabled={ocupado} onClick={aoVoltar}>
          Voltar à busca
        </Button>
      </div>
    </form>
  )
}
