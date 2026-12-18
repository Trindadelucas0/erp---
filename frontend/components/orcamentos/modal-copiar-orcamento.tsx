'use client'

import { useEffect, useState } from 'react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { classesCampo } from '@/components/ui/classes-campo'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { formatarDataCivil } from '@/lib/orcamento-layout'
import { formatarMoeda } from '@/lib/pedido-compra-shared'
import { nomeCurto } from '@/lib/nome-curto'
import type { ResumoOrcamentoOutroVendedor } from '@/lib/vendas/copiar-orcamento'
import { clienteHttp } from '@/services/api'

const ROTULO_STATUS: Record<string, string> = {
  em_aberto: 'Em aberto',
  expirado: 'Vencido',
  perdido: 'Perdido',
}

/**
 * "Copiar orçamento de outro vendedor": busca pelo nº, cliente ou CPF/CNPJ, escolhe um e
 * cria uma cópia em nome de quem está logado. O original continua com o outro vendedor.
 */
export function ModalCopiarOrcamento({
  aberto,
  aoFechar,
  aoCopiar,
}: {
  aberto: boolean
  aoFechar: () => void
  aoCopiar: (copia: { id: string; numero: string }, origem: ResumoOrcamentoOutroVendedor) => void
}) {
  const [termo, setTermo] = useState('')
  const [lista, setLista] = useState<ResumoOrcamentoOutroVendedor[]>([])
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState('')
  const [selecionado, setSelecionado] = useState<string>('')
  const [copiando, setCopiando] = useState(false)

  useEffect(() => {
    if (!aberto) return
    setErro('')
    setCarregando(true)
    const espera = setTimeout(() => {
      clienteHttp
        .get<{ orcamentos: ResumoOrcamentoOutroVendedor[] }>('/orcamentos/outros-vendedores', { params: { q: termo } })
        .then(({ data }) => {
          setLista(data.orcamentos ?? [])
          setSelecionado((atual) => (data.orcamentos ?? []).some((o) => o.id === atual) ? atual : '')
        })
        .catch((falha: unknown) => setErro(extrairMensagemApi(falha, 'Não foi possível buscar os orçamentos.')))
        .finally(() => setCarregando(false))
    }, 300)
    return () => clearTimeout(espera)
  }, [aberto, termo])

  useEffect(() => {
    if (aberto) return
    setTermo('')
    setSelecionado('')
    setLista([])
  }, [aberto])

  async function copiar() {
    const origem = lista.find((o) => o.id === selecionado)
    if (!origem) {
      setErro('Selecione o orçamento que você quer copiar.')
      return
    }
    setCopiando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.post<{ orcamento: { id: string; numero: string } }>(`/orcamentos/${origem.id}/copiar`)
      aoCopiar(data.orcamento, origem)
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível copiar o orçamento.'))
    } finally {
      setCopiando(false)
    }
  }

  return (
    <Modal
      aberto={aberto}
      aoFechar={() => !copiando && aoFechar()}
      titulo="Copiar orçamento de outro vendedor"
      descricao="A cópia fica em seu nome, com data de hoje e validade nova. O orçamento original continua com o outro vendedor."
      largura="3xl"
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={copiando}>
            Cancelar
          </Button>
          <BotaoPrimario type="button" name="confirmar-copia-orcamento" onClick={copiar} disabled={copiando || !selecionado}>
            {copiando ? 'Copiando...' : 'Copiar orçamento selecionado'}
          </BotaoPrimario>
        </>
      }
    >
      <div className="space-y-3">
        <div className="space-y-1">
          <label htmlFor="busca-orcamento-outro-vendedor" className="text-sm font-medium">
            Buscar orçamento
          </label>
          <input
            id="busca-orcamento-outro-vendedor"
            name="busca-orcamento-outro-vendedor"
            type="search"
            className={classesCampo}
            placeholder="Nº, cliente ou CPF/CNPJ"
            value={termo}
            onChange={(e) => setTermo(e.target.value)}
            autoFocus
          />
        </div>

        {erro && (
          <p role="alert" className="text-sm text-destructive">
            {erro}
          </p>
        )}

        {carregando && !lista.length ? (
          <p className="text-sm text-muted-foreground">Buscando…</p>
        ) : !lista.length ? (
          <p className="text-sm text-muted-foreground">
            {termo.trim() ? 'Nenhum orçamento de outro vendedor encontrado para essa busca.' : 'Nenhum orçamento de outro vendedor.'}
          </p>
        ) : (
          <fieldset className="max-h-[50vh] overflow-y-auto rounded-md border border-border">
            <legend className="sr-only">Orçamentos de outros vendedores</legend>
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-background">
                <tr className="border-b text-left text-muted-foreground">
                  <th className="w-10 px-2 py-2 font-medium">
                    <span className="sr-only">Selecionar</span>
                  </th>
                  <th className="px-2 py-2 font-medium">Nº</th>
                  <th className="px-2 py-2 font-medium">Cliente</th>
                  <th className="px-2 py-2 font-medium">Vendedor</th>
                  <th className="px-2 py-2 font-medium">Data</th>
                  <th className="px-2 py-2 font-medium">Situação</th>
                  <th className="px-2 py-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {lista.map((o) => {
                  const idCampo = `copiar-orcamento-${o.id}`
                  return (
                    <tr key={o.id} className={'border-b border-border/70 align-middle ' + (selecionado === o.id ? 'bg-primary/10' : '')}>
                      <td className="px-2 py-2">
                        <input
                          id={idCampo}
                          type="radio"
                          name="orcamento-para-copiar"
                          value={o.id}
                          checked={selecionado === o.id}
                          onChange={() => setSelecionado(o.id)}
                          className="size-4"
                          aria-label={`Orçamento nº ${o.numero} — ${o.clienteNome}`}
                        />
                      </td>
                      <td className="px-2 py-2 font-medium">
                        <label htmlFor={idCampo}>{o.numero}</label>
                      </td>
                      <td className="px-2 py-2">
                        <label htmlFor={idCampo} className="block">
                          {o.clienteNome}
                          {o.cnpj && <span className="block text-xs text-muted-foreground">{o.cnpj}</span>}
                        </label>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2" title={o.vendedorNome}>
                        {nomeCurto(o.vendedorNome)}
                      </td>
                      <td className="px-2 py-2">{formatarDataCivil(o.data)}</td>
                      <td className="px-2 py-2">{ROTULO_STATUS[o.status] ?? o.status}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{formatarMoeda(o.total)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </fieldset>
        )}
      </div>
    </Modal>
  )
}
