'use client'

/**
 * Hook compartilhado para o fluxo "blur no campo documento":
 *  1. Valida CPF/CNPJ
 *  2. (PJ) Busca dados na BrasilAPI — dedup garantido em brasil-api.ts
 *  3. Verifica duplicidade no ERP via /por-documento
 *
 * Proteção de concorrência:
 *  - consultaRef: a consulta em andamento. O mesmo documento não é consultado duas vezes; consulta
 *    antiga (formulário fechado/trocado, documento ou tipo alterado) não preenche nada
 *  - paramsRef: mantém callbacks sempre atualizados sem invalidar useCallback
 */

import { useCallback, useRef, useState } from 'react'
import { buscarDadosCnpj, type DadosCnpj } from '@/lib/brasil-api'
import { clienteHttp } from '@/services/api'
import {
  normalizarCpf,
  normalizarCnpj,
  validarCpf,
  validarCnpj,
} from '@/lib/documentos'

export type RespostaPorDocumento = {
  encontrado: boolean
  pessoa?: { id: string; nome: string } | null
  papeis?: string[]
  [key: string]: unknown
}

type Params = {
  /** Lê o documento e tipo atuais do formulário sem causar stale closure. */
  getForm: () => { documento: string; tipo: 'PF' | 'PJ' }
  getModoEdicao: () => boolean
  /** Quando true, não dispara BrasilAPI nem verificação de duplicidade (modo visualização). */
  getSomenteLeitura?: () => boolean
  /** Ex.: '/clientes/por-documento' */
  endpointPorDocumento: string
  tocarCampo: (campo: string) => void
  aoAplicarDadosCnpj: (dados: DadosCnpj) => void
  aoProcessarResposta: (data: RespostaPorDocumento) => void
}

type Retorno = {
  aoSairDocumento: () => Promise<void>
  carregandoBrasilApi: boolean
  verificandoDocumento: boolean
  erroConsultaCnpj: string
  limparErroConsulta: () => void
  resetarConsulta: () => void
}

function chaveDoForm(form: { documento: string; tipo: 'PF' | 'PJ' }): string {
  return `${form.tipo}:${form.tipo === 'PF' ? normalizarCpf(form.documento) : normalizarCnpj(form.documento)}`
}

export function useConsultaDocumento(params: Params): Retorno {
  // Ref de params: callbacks sempre frescos, sem invalidar useCallback
  const paramsRef = useRef(params)
  paramsRef.current = params

  const consultaRef = useRef<{ chave: string } | null>(null)

  const [carregandoBrasilApi, setCarregandoBrasilApi] = useState(false)
  const [verificandoDocumento, setVerificandoDocumento] = useState(false)
  const [erroConsultaCnpj, setErroConsultaCnpj] = useState('')

  const limparErroConsulta = useCallback(() => {
    setErroConsultaCnpj('')
  }, [])

  const resetarConsulta = useCallback(() => {
    consultaRef.current = null
    setCarregandoBrasilApi(false)
    setVerificandoDocumento(false)
    setErroConsultaCnpj('')
  }, [])

  const aoSairDocumento = useCallback(async () => {
    const p = paramsRef.current

    p.tocarCampo('documento')
    setErroConsultaCnpj('')
    if (p.getModoEdicao() || p.getSomenteLeitura?.()) return
    const form = p.getForm()
    const nums =
      form.tipo === 'PF'
        ? normalizarCpf(form.documento)
        : normalizarCnpj(form.documento)

    if (form.tipo === 'PF') {
      if (nums.length !== 11 || !validarCpf(nums)) return
    } else {
      if (nums.length !== 14 || !validarCnpj(nums)) return
    }

    const chave = chaveDoForm(form)
    if (consultaRef.current?.chave === chave) return
    const consulta = { chave }
    consultaRef.current = consulta
    setCarregandoBrasilApi(false)
    setVerificandoDocumento(false)
    // Ainda é esta consulta, e o formulário continua com o mesmo documento?
    const vale = () => consultaRef.current === consulta && chaveDoForm(paramsRef.current.getForm()) === chave

    try {
      if (form.tipo === 'PJ') {
        setCarregandoBrasilApi(true)
        try {
          const dados = await buscarDadosCnpj(nums)
          if (dados && vale()) paramsRef.current.aoAplicarDadosCnpj(dados)
        } catch (erro) {
          if (vale()) setErroConsultaCnpj(
            erro instanceof Error
              ? erro.message
              : 'Não foi possível consultar a Receita Federal'
          )
        } finally {
          if (consultaRef.current === consulta) setCarregandoBrasilApi(false)
        }
      }

      if (!vale()) return
      setVerificandoDocumento(true)
      try {
        const { data } = await clienteHttp.get(
          `${p.endpointPorDocumento}/${nums}`,
        )
        if (vale()) paramsRef.current.aoProcessarResposta(data)
      } catch {
        // Ignora erros de duplicidade — não bloquear o usuário
      } finally {
        if (consultaRef.current === consulta) setVerificandoDocumento(false)
      }
    } finally {
      if (consultaRef.current === consulta) consultaRef.current = null
    }
  }, [])

  return {
    aoSairDocumento,
    carregandoBrasilApi,
    verificandoDocumento,
    erroConsultaCnpj,
    limparErroConsulta,
    resetarConsulta,
  }
}
