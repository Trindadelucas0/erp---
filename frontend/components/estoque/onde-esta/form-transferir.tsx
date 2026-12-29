'use client'

/** Transferir mercadoria de um endereço para outro galpão. */
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { AvisoDaTela, type AvisoTela } from '@/components/estoque/pecas-estoque'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { formatarQtd } from '@/lib/missoes-separacao'
import type { LinhaSaldoProduto } from '@/lib/servidor/estoque-enderecos'
import { clienteHttp } from '@/services/api'

export type Galpao = { id: string; nome: string }
type Props = { linha: LinhaSaldoProduto; origem: string; galpoes: Galpao[]; aoGravar: (texto: string) => void; aoCancelar: () => void }

export function FormTransferir({ linha, origem, galpoes, aoGravar, aoCancelar }: Props) {
  const [galpaoId, setGalpaoId] = useState('')
  const [quantidade, setQuantidade] = useState('')
  const [aviso, setAviso] = useState<AvisoTela>(null)
  const [salvando, setSalvando] = useState(false)
  const lugar = linha.enderecos.find((e) => e.endereco === origem)

  async function criar(e: FormEvent) {
    e.preventDefault()
    setSalvando(true)
    setAviso(null)
    try {
      const { data } = await clienteHttp.post<{ requisicao: { numero: number; destinoCodigo: string | null; quantidade: number | null } }>('/estoque-enderecos/transferir', { produtoId: linha.produtoId, origem, galpaoId, quantidade })
      const r = data.requisicao
      aoGravar(`Transferência criada (tarefa nº ${r.numero}): ${formatarQtd(Number(r.quantidade ?? 0))} ${linha.unidade} de ${origem} para ${r.destinoCodigo}. O sistema chama quem vai levar.`)
    } catch (falha) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(falha, 'Não foi possível criar a transferência.') })
      setSalvando(false)
    }
  }

  return (
    <form className="space-y-4 border-t border-border pt-4" aria-labelledby="titulo-transferir" onSubmit={(e) => void criar(e)}>
      <div>
        <h3 id="titulo-transferir" className="text-lg font-semibold">
          Transferir para outro galpão
        </h3>
        <p className="text-sm text-muted-foreground">
          Sai de <span className="font-mono">{origem}</span>, que tem {formatarQtd(lugar?.quantidade)} {linha.unidade}.
        </p>
      </div>
      <div className="space-y-1.5">
        <label htmlFor="transferir-galpao" className="text-sm font-medium">
          Galpão de destino
        </label>
        <select id="transferir-galpao" name="transferir-galpao" className={classesCampo} value={galpaoId} onChange={(e) => setGalpaoId(e.target.value)}>
          <option value="">Escolha…</option>
          {galpoes
            .filter((g) => g.id !== lugar?.galpaoId)
            .map((g) => (
              <option key={g.id} value={g.id}>
                {g.nome}
              </option>
            ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <label htmlFor="transferir-quantidade" className="text-sm font-medium">
          Quantidade ({linha.unidade})
        </label>
        <input id="transferir-quantidade" name="transferir-quantidade" inputMode="decimal" className={classesCampo} value={quantidade} onChange={(e) => setQuantidade(e.target.value)} />
      </div>
      <p className="text-sm text-muted-foreground">
        A mercadoria fica “em trânsito” quando sai do endereço e entra no recebimento do outro galpão quando chega. Lá o sistema cria a guarda.
      </p>
      <AvisoDaTela aviso={aviso} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" name="criar-transferencia" className="h-11 flex-1" disabled={salvando || !galpaoId || !quantidade.trim()}>
          Criar transferência
        </Button>
        <Button type="button" variant="outline" className="h-11" onClick={aoCancelar}>
          Cancelar
        </Button>
      </div>
    </form>
  )
}
