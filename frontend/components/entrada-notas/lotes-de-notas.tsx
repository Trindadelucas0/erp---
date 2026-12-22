'use client'

/** As duas revisões que resolvem várias notas de uma vez: fornecedores novos e destino das notas. */
import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { Modal } from '@/components/ui/modal'
import { mascaraCnpj, mascaraCpf } from '@/lib/documentos'
import { DESTINOS_NA_TELA, moeda, type Destino, type PainelDeNotas } from '@/lib/entrada-notas'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'

const documentoLegivel = (d: string) => (d.length === 11 ? mascaraCpf(d) : mascaraCnpj(d))

function JanelaDeLote({
  titulo,
  descricao,
  botao,
  impedido,
  falha,
  aoFechar,
  aoConfirmar,
  children,
}: {
  titulo: string
  descricao: string
  botao: string
  impedido: boolean
  /** Mensagem quando o servidor não explica o erro. */
  falha: string
  aoFechar: () => void
  aoConfirmar: () => Promise<void>
  children: ReactNode
}) {
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')

  async function confirmar() {
    setSalvando(true)
    setErro('')
    try {
      await aoConfirmar()
    } catch (e) {
      setErro(extrairMensagemApi(e, falha))
      setSalvando(false)
    }
  }

  return (
    <Modal
      aberto
      aoFechar={() => !salvando && aoFechar()}
      titulo={titulo}
      descricao={descricao}
      largura="3xl"
      rodape={
        <div className="space-y-2">
          {erro && (
            <p role="alert" className="text-sm text-destructive">
              {erro}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" size="lg" disabled={salvando} onClick={aoFechar}>
              Cancelar
            </Button>
            <BotaoPrimario type="button" size="lg" name="confirmar-lote" disabled={salvando || impedido} onClick={() => void confirmar()}>
              {salvando ? 'Salvando…' : botao}
            </BotaoPrimario>
          </div>
        </div>
      }
    >
      {children}
    </Modal>
  )
}

export function FornecedoresNovos({ fornecedores: recebidos, aoFechar, aoSalvar }: { fornecedores: PainelDeNotas['fornecedoresNovos']; aoFechar: () => void; aoSalvar: (mensagem: string) => void }) {
  // A busca automática atualiza a lista por trás: quem chega com a janela aberta fica para a próxima revisão.
  const [fornecedores] = useState(recebidos)
  const [fora, setFora] = useState<string[]>([])
  const escolhidos = fornecedores.filter((f) => !fora.includes(f.documento))

  async function salvar() {
    const { data } = await clienteHttp.post<{ cadastrados: number; notasLigadas: number }>('/entrada-notas/cadastrar-fornecedores', { documentos: escolhidos.map((f) => f.documento) })
    aoSalvar(`${data.cadastrados} fornecedor(es) cadastrado(s) e ${data.notasLigadas} nota(s) ligada(s) a eles.`)
  }

  return (
    <JanelaDeLote
      titulo="Cadastrar fornecedores novos"
      descricao="Nome, CNPJ, endereço e inscrição vêm da própria nota. Desmarque quem não deve ser cadastrado."
      botao={escolhidos.length === 1 ? 'Cadastrar 1 fornecedor' : `Cadastrar ${escolhidos.length} fornecedores`}
      impedido={!escolhidos.length}
      falha="Não foi possível cadastrar os fornecedores."
      aoFechar={aoFechar}
      aoConfirmar={salvar}
    >
      <ul className="divide-y divide-border">
        {fornecedores.map((f) => (
          <li key={f.documento}>
            <label htmlFor={`fornecedor-${f.documento}`} className="flex min-h-12 cursor-pointer items-start gap-3 py-2 text-sm">
              <input
                id={`fornecedor-${f.documento}`}
                name={`fornecedor-${f.documento}`}
                type="checkbox"
                className="mt-1 size-4 shrink-0"
                checked={!fora.includes(f.documento)}
                onChange={(e) => setFora((l) => (e.target.checked ? l.filter((d) => d !== f.documento) : [...l, f.documento]))}
              />
              <span className="min-w-0">
                <span className="block break-words font-medium">{f.nome}</span>
                <span className="block text-muted-foreground">
                  {[documentoLegivel(f.documento), f.cidade, f.notas === 1 ? '1 nota' : `${f.notas} notas`, moeda(f.valor)].filter(Boolean).join(' · ')}
                </span>
                {f.jaCadastradoComo.length > 0 && <span className="block">Já está no sistema como {f.jaCadastradoComo.join(' e ')}: ficam os dados do cadastro.</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
    </JanelaDeLote>
  )
}

export function DestinosParaConfirmar({ notas: recebidas, aoFechar, aoSalvar }: { notas: PainelDeNotas['destinosParaConfirmar']; aoFechar: () => void; aoSalvar: (mensagem: string) => void }) {
  const [notas] = useState(recebidas)
  const [escolhas, setEscolhas] = useState<Record<string, Destino | ''>>({})
  const destinoDe = (n: (typeof notas)[number]) => escolhas[n.id] ?? n.destino
  const decididas = notas.filter((n) => destinoDe(n))

  async function salvar() {
    const { data } = await clienteHttp.post<{ confirmados: number }>('/entrada-notas/destinos', { destinos: decididas.map((n) => ({ id: n.id, destino: destinoDe(n) })) })
    aoSalvar(`Destino de ${data.confirmados} nota(s) confirmado.`)
  }

  return (
    <JanelaDeLote
      titulo="Para que são estas notas?"
      descricao="Pelo conteúdo, elas não parecem mercadoria para revenda. Confira a sugestão de cada uma."
      botao={decididas.length === 1 ? 'Confirmar 1 nota' : `Confirmar ${decididas.length} notas`}
      impedido={!decididas.length}
      falha="Não foi possível confirmar os destinos."
      aoFechar={aoFechar}
      aoConfirmar={salvar}
    >
      <p className="mb-2 text-sm text-muted-foreground">
        Só <strong>Revenda</strong> passa pela contagem e entra no estoque. Uso e consumo e equipamento geram apenas as contas a pagar.
      </p>
      <ul className="divide-y divide-border">
        {notas.map((n) => (
          <li key={n.id} className="grid gap-2 py-3 text-sm sm:grid-cols-[minmax(0,1fr)_15rem] sm:items-center">
            <div className="min-w-0">
              <Link href={`/entrada-notas/${n.id}`} className="break-words font-medium text-foreground underline">
                NF {n.numeroNota} · {n.fornecedorNome}
              </Link>
              <p className="break-words text-muted-foreground">
                {moeda(n.valorTotal)} · {n.primeiroItem}
                {n.qtdItens > 1 ? ` e mais ${n.qtdItens - 1}` : ''}
              </p>
              <p>Sugestão pelo conteúdo: {n.motivo}.</p>
            </div>
            <div className="space-y-1">
              <label htmlFor={`destino-${n.id}`} className="block font-medium">
                Destino da NF {n.numeroNota}
              </label>
              <select
                id={`destino-${n.id}`}
                name={`destino-${n.id}`}
                className={classesCampo}
                value={destinoDe(n)}
                onChange={(e) => setEscolhas((s) => ({ ...s, [n.id]: e.target.value as Destino | '' }))}
              >
                {DESTINOS_NA_TELA.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.rotulo}
                  </option>
                ))}
                <option value="">Decidir depois</option>
              </select>
            </div>
          </li>
        ))}
      </ul>
    </JanelaDeLote>
  )
}
