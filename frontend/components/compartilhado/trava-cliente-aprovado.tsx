'use client'

/**
 * Fornecedor ou transportadora que também é cliente aprovado: quem não tem a liberação "Editar
 * cliente já aprovado" vê os dados da pessoa travados, com o motivo escrito. O servidor confere de novo.
 */
import { useEffect, useState } from 'react'
import { clienteHttp } from '@/services/api'

/** Os dados da pessoa deste CPF/CNPJ estão travados para quem está usando? Quem responde é o servidor. */
export function useDadosTravados(rota: 'fornecedores' | 'transportadoras', documento: string, ativo: boolean): boolean {
  const digitos = documento.toUpperCase().replace(/[^0-9A-Z]/g, '')
  const completo = ativo && (digitos.length === 11 || digitos.length === 14)
  const [resposta, setResposta] = useState<{ documento: string; travados: boolean } | null>(null)

  useEffect(() => {
    if (!completo) return
    let vale = true
    clienteHttp
      .get<{ dadosTravados?: boolean }>(`/${rota}/por-documento/${digitos}`)
      .then(({ data }) => {
        if (vale) setResposta({ documento: digitos, travados: data.dadosTravados === true })
      })
      // Sem a resposta os campos ficam abertos, e o servidor recusa a mudança dizendo por quê.
      .catch(() => {
        if (vale) setResposta(null)
      })
    return () => {
      vale = false
    }
  }, [completo, digitos, rota])

  return completo && resposta?.documento === digitos && resposta.travados
}

export function AvisoDadosTravados({ papel, novo }: { papel: 'fornecedor' | 'transportadora'; novo: boolean }) {
  return (
    <div role="status" data-testid="aviso-dados-travados" className="mb-4 rounded-md border border-amber-500/60 bg-amber-500/10 px-3 py-2 text-sm">
      <p className="font-medium">Dados de identificação, contato e endereço travados: esta empresa ou pessoa também é cliente aprovado.</p>
      <p>
        {novo
          ? 'O cadastro usa os dados que já estão no de cliente; o que for digitado nesses campos não é gravado. '
          : 'São os mesmos dados do cadastro de cliente, e seu cargo não edita cliente aprovado. '}
        Para mudar, peça a liberação “Editar cliente já aprovado” (Pessoas › Cargos › Clientes). O que é só de {papel} continua aberto.
      </p>
    </div>
  )
}