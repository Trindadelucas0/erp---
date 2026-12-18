'use client'

import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { InputPadrao } from '@/components/ui/input-padrao'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { formatarMoeda } from '@/lib/pedido-compra-shared'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { passaDoLimite, textoDoLimite, type LiberacaoDesconto } from '@/lib/descontos'
import type { ItemOrcamentoLayout } from '@/lib/orcamento-layout'
import { CamposLiberacaoDesconto, descontoAcimaDoLimite } from '@/components/orcamentos/campos-liberacao-desconto'

type Props = {
  aberto: boolean
  itens: ItemOrcamentoLayout[]
  selecionados: string[]
  /** Limite de desconto do cargo de quem está usando (null = sem limite). */
  limite: number | null
  aoFechar: () => void
  aoAplicar: (percentual: number, itemIds: string[] | null, liberacao?: LiberacaoDesconto) => Promise<void>
}

const LIBERACAO_VAZIA: LiberacaoDesconto = { usuario: '', senha: '' }

export function ModalDescontoOrcamento({ aberto, itens, selecionados, limite, aoFechar, aoAplicar }: Props) {
  const [abrangencia, setAbrangencia] = useState('inteiro')
  const [percentual, setPercentual] = useState(0)
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [liberacao, setLiberacao] = useState<LiberacaoDesconto>(LIBERACAO_VAZIA)
  const [apiPediuLiberacao, setApiPediuLiberacao] = useState(false)
  const alvos = abrangencia === 'selecionados' ? itens.filter((i) => selecionados.includes(i.id)) : itens
  const impacto = useMemo(
    () =>
      alvos.reduce(
        (soma, item) => soma + item.quantidade * item.precoUnitario * (percentual / 100),
        0
      ),
    [alvos, percentual]
  )
  const precisaLiberacao = passaDoLimite(percentual, limite) || apiPediuLiberacao

  if (!aberto) return null

  function fechar() {
    setErro('')
    setLiberacao(LIBERACAO_VAZIA)
    setApiPediuLiberacao(false)
    aoFechar()
  }

  async function aplicar() {
    if (!Number.isFinite(percentual) || percentual < 0 || percentual > 100) return setErro('Informe um percentual entre 0 e 100.')
    if (abrangencia === 'selecionados' && selecionados.length === 0) return setErro('Selecione ao menos um item.')
    if (precisaLiberacao && (!liberacao.usuario.trim() || !liberacao.senha)) {
      return setErro('Este desconto passa do seu limite: preencha o CPF e a senha de quem libera.')
    }
    setErro('')
    setOcupado(true)
    try {
      await aoAplicar(
        percentual,
        abrangencia === 'selecionados' ? selecionados : null,
        precisaLiberacao ? { usuario: liberacao.usuario.trim(), senha: liberacao.senha } : undefined
      )
      fechar()
    } catch (e) {
      const acima = descontoAcimaDoLimite(e)
      if (acima) setApiPediuLiberacao(true)
      setErro(acima ?? extrairMensagemApi(e, 'Não foi possível aplicar o desconto.'))
    } finally {
      setOcupado(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4">
      <div className="max-h-[90vh] w-full max-w-md space-y-4 overflow-y-auto rounded-lg border bg-card p-5 shadow-xl" role="dialog" aria-modal aria-labelledby="titulo-modal-desconto">
        <div>
          <h2 id="titulo-modal-desconto" className="text-lg font-semibold">Aplicar descontos</h2>
          <p className="text-sm text-muted-foreground">O novo percentual substitui o anterior.</p>
          <p className="mt-1 text-sm">
            Seu limite de desconto: <strong>{textoDoLimite(limite)}</strong>
          </p>
        </div>
        <InputPadrao rotulo="Tipo" name="tipo-desconto" value="Percentual" readOnly />
        <SelectPadrao
          rotulo="Abrangência"
          valor={abrangencia}
          aoMudar={setAbrangencia}
          opcoes={[
            { value: 'inteiro', label: 'Orçamento inteiro' },
            { value: 'selecionados', label: `Itens selecionados (${selecionados.length})` },
          ]}
        />
        <InputPadrao
          rotulo="Valor do desconto (%)"
          name="percentual-desconto"
          type="number"
          min={0}
          max={100}
          value={String(percentual)}
          onChange={(e) => {
            setPercentual(Number(e.target.value))
            setApiPediuLiberacao(false)
          }}
        />
        <div className="rounded-md border p-3 text-sm">
          Impacto financeiro: <strong>{formatarMoeda(impacto)}</strong>
        </div>
        {precisaLiberacao && (
          <CamposLiberacaoDesconto valor={liberacao} aoMudar={setLiberacao} desabilitado={ocupado} />
        )}
        {erro ? <p className="text-sm text-destructive" role="alert">{erro}</p> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={fechar} disabled={ocupado}>Cancelar</Button>
          <Button type="button" disabled={ocupado} onClick={() => void aplicar()}>
            {precisaLiberacao ? 'Liberar e aplicar desconto' : 'Aplicar desconto'}
          </Button>
        </div>
      </div>
    </div>
  )
}
