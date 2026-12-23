'use client'

/** Todas as tarefas: passar para outra pessoa ou mudar a urgência, sem abrir a ficha. */
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { OPCOES_PRIORIDADE, ROTULO_TIPO_OPERACAO, type RequisicaoWms } from '@/lib/requisicoes-wms'
import { clienteHttp } from '@/services/api'

type Props = { item: RequisicaoWms; operadores: { id: string; name: string }[]; aoFechar: () => void; aoSalvar: (mensagem: string) => void }

export function ModalMudarTarefa({ item, operadores, aoFechar, aoSalvar }: Props) {
  const [pessoa, setPessoa] = useState(item.responsavelId ?? '')
  const [urgencia, setUrgencia] = useState(String(item.prioridade))
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  // Item de uma separação troca de pessoa junto com a separação inteira; tarefa começada precisa ser pausada antes.
  const travada = item.missaoId ? 'Faz parte de uma separação: passe a separação inteira no Painel.' : ['em_execucao', 'pausada'].includes(item.status) ? 'Já começou: cancele ou espere terminar para trocar a pessoa.' : ''

  async function salvar() {
    const corpo: Record<string, unknown> = {}
    if (!travada && pessoa !== (item.responsavelId ?? '')) corpo.responsavelId = pessoa || null
    if (urgencia !== String(item.prioridade)) corpo.prioridade = Number(urgencia)
    if (!Object.keys(corpo).length) return aoFechar()
    setSalvando(true)
    setErro('')
    try {
      await clienteHttp.patch(`/requisicoes/${item.id}`, corpo)
      aoSalvar(`Tarefa nº ${item.numero} atualizada.`)
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível mudar a tarefa.'))
      setSalvando(false)
    }
  }

  return (
    <Modal
      aberto
      aoFechar={aoFechar}
      titulo={`Tarefa nº ${item.numero}: ${ROTULO_TIPO_OPERACAO[item.tipoOperacao]}`}
      descricao={item.produtoNome ?? undefined}
      largura="md"
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="button" disabled={salvando} onClick={() => void salvar()}>
            {salvando ? 'Salvando...' : 'Salvar mudança'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {erro ? (
          <p role="alert" className="text-sm text-destructive">
            {erro}
          </p>
        ) : null}
        <div>
          <SelectPadrao rotulo="Passar para" valor={pessoa} aoMudar={setPessoa} disabled={!!travada} opcoes={[{ value: '', label: 'O sistema escolhe' }, ...operadores.map((o) => ({ value: o.id, label: o.name }))]} />
          {travada ? <p className="mt-1 text-sm text-muted-foreground">{travada}</p> : null}
        </div>
        <SelectPadrao rotulo="Urgência" valor={urgencia} aoMudar={setUrgencia} opcoes={OPCOES_PRIORIDADE} />
      </div>
    </Modal>
  )
}