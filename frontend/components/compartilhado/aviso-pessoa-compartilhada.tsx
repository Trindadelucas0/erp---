'use client'

/**
 * Aviso no cadastro de quem tem mais de um papel (cliente, fornecedor, transportadora,
 * funcionário) com o mesmo CPF/CNPJ: os dados comuns são um só e a alteração vale para todos.
 */
import { useEffect, useState } from 'react'
import { clienteHttp } from '@/services/api'

type Papel = 'cliente' | 'fornecedor' | 'transportadora' | 'funcionário'

const ROTA_DO_PAPEL: Record<Papel, string> = {
  cliente: 'clientes',
  fornecedor: 'fornecedores',
  transportadora: 'transportadoras',
  'funcionário': 'funcionarios',
}

function juntar(nomes: string[]): string {
  return nomes.length <= 1 ? nomes.join('') : `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`
}

export function AvisoPessoaCompartilhada({ documento, papelAtual }: { documento: string; papelAtual: Papel }) {
  const digitos = documento.toUpperCase().replace(/[^0-9A-Z]/g, '')
  const completo = digitos.length === 11 || digitos.length === 14
  const [consulta, setConsulta] = useState<{ documento: string; papeis: string[] } | null>(null)

  useEffect(() => {
    if (!completo) return
    let ativo = true
    clienteHttp
      .get<{ papeis?: string[] }>(`/${ROTA_DO_PAPEL[papelAtual]}/por-documento/${digitos}`)
      .then(({ data }) => {
        if (ativo) setConsulta({ documento: digitos, papeis: Array.isArray(data.papeis) ? data.papeis : [] })
      })
      .catch(() => {
        if (ativo) setConsulta(null)
      })
    return () => {
      ativo = false
    }
  }, [completo, digitos, papelAtual])

  const outros = completo && consulta?.documento === digitos ? consulta.papeis.filter((p) => p !== papelAtual) : []
  if (!outros.length) return null
  const soNomeEEmail = papelAtual === 'funcionário' || outros.every((p) => p === 'funcionário')
  return (
    <p role="status" data-testid="aviso-pessoa-compartilhada" className="mb-4 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
      Esta pessoa também está cadastrada como {juntar(outros)}, com o mesmo {digitos.length === 11 ? 'CPF' : 'CNPJ'}.{' '}
      {soNomeEEmail
        ? 'O nome e o e-mail são os mesmos nos dois cadastros: o que for alterado aqui vale para o outro.'
        : 'Os dados de identificação, contato e endereço são os mesmos em todos os cadastros dela: o que for alterado aqui vale para os outros.'}
    </p>
  )
}
