'use client'

/** Aba Agora enquanto a nota está em preparação: resolver o que falta e, no fim, uma ação só. */
import { useState, type ReactNode } from 'react'
import { useRouterComTransicao as useRouter } from '@/components/compartilhado/provedor-transicao-telas'
import type { ExecutarNaNota, NotaAberta } from '@/components/entrada-notas/tipos-da-nota'
import { ParcelasAPagar } from '@/components/entrada-notas/parcelas-a-pagar'
import { VencimentosDaNota } from '@/components/entrada-notas/vencimentos-da-nota'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { dataBr, DESTINOS_NA_TELA, moeda, type Destino } from '@/lib/entrada-notas'
import { gravarDeepLinkFornecedor } from '@/lib/fornecedor-deep-link'

type Props = { nota: NotaAberta; ocupado: boolean; executar: ExecutarNaNota; irPara: (aba: string) => void; aoRecusar: () => void }

export function PrepararNota({ nota, ocupado, executar, irPara, aoRecusar }: Props) {
  const router = useRouter()
  const tem = (tipo: string) => nota.pendencias.some((p) => p.tipo === tipo)
  const textoDe = (tipo: string) => nota.pendencias.find((p) => p.tipo === tipo)?.texto ?? ''

  if (nota.canceladaNaSefaz) {
    return (
      <CardPadrao titulo="O fornecedor cancelou esta nota">
        <p className="text-sm">A nota foi cancelada na SEFAZ e não vale mais. Recuse a nota para tirá-la da lista e não receba mercadoria com ela.</p>
        <Button type="button" size="lg" className="mt-3" disabled={ocupado} onClick={aoRecusar}>
          Recusar nota
        </Button>
      </CardPadrao>
    )
  }

  // Sem confirmar, é a primeira pergunta; confirmado, fica no fim só para quem precisar mudar.
  const destino = <DestinoDaNota key={nota.destino + nota.destinoConfirmado} nota={nota} ocupado={ocupado} executar={executar} />

  return (
    <div className="space-y-4">
      <p role="status" className="text-sm font-medium">
        {nota.pendencias.length === 0 ? 'Nada pendente nesta nota.' : nota.pendencias.length === 1 ? 'Falta resolver 1 ponto:' : `Faltam resolver ${nota.pendencias.length} pontos:`}
      </p>

      {tem('fornecedor') && (
        <CardPadrao titulo="Fornecedor novo">
          <p className="text-sm">
            <strong>{nota.nomeEmitente}</strong> ainda não está cadastrado. Nome, endereço e inscrição já vêm na nota.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <BotaoPrimario type="button" size="lg" name="cadastrar-fornecedor" disabled={ocupado} onClick={() => void executar('/entrada-notas/cadastrar-fornecedores', { documentos: [nota.documentoEmitente] }, 'Fornecedor cadastrado e ligado à nota.')}>
              Cadastrar com os dados da nota
            </BotaoPrimario>
            <Button
              type="button"
              size="lg"
              variant="outline"
              disabled={ocupado || !nota.documentoEmitente}
              onClick={() => {
                gravarDeepLinkFornecedor({ documento: nota.documentoEmitente!, nome: nota.nomeEmitente ?? undefined, retorno: `/entrada-notas/${nota.id}` })
                router.push('/fornecedores')
              }}
            >
              Preencher em Fornecedores
            </Button>
          </div>
        </CardPadrao>
      )}

      {!nota.destinoConfirmado && destino}

      {(tem('itens') || tem('conversao')) && (
        <CardPadrao titulo="Itens da nota">
          <p className="text-sm">{[textoDe('itens'), textoDe('conversao')].filter(Boolean).join(' e ')}. Diga qual é o produto da loja e quantas unidades vêm em cada embalagem.</p>
          <BotaoPrimario type="button" size="lg" className="mt-3" name="abrir-itens" onClick={() => irPara('itens')}>
            Resolver itens
          </BotaoPrimario>
        </CardPadrao>
      )}

      {nota.pagamentoParaConferir && <PagamentoParaConferir nota={nota} ocupado={ocupado} executar={executar} />}
      {tem('vencimento') && <Vencimentos nota={nota} ocupado={ocupado} executar={executar} />}

      {nota.pendencias.length === 0 &&
        (nota.destino === 'revenda' ? <RegistrarChegada nota={nota} ocupado={ocupado} executar={executar} /> : <ConfirmarRecebimento nota={nota} ocupado={ocupado} executar={executar} />)}

      {nota.destinoConfirmado && destino}

      {nota.destino === 'revenda' && nota.destinoConfirmado && <JaRecebida nota={nota} ocupado={ocupado} executar={executar} />}
    </div>
  )
}

type Parte = Pick<Props, 'nota' | 'ocupado' | 'executar'>

/** Nota sem duplicatas: datas e valores são digitados. Com duplicatas sem data: só falta a data. */
export function Vencimentos({ nota, ocupado, executar }: Parte) {
  if (nota.parcelasEditaveis) {
    return (
      <ParcelasAPagar
        key={JSON.stringify(nota.parcelasEntrada)}
        parcelas={nota.parcelasEntrada}
        total={nota.valorTotal}
        emissao={nota.dataEmissao}
        explicacao={nota.pagamentoPeloCfop.tipo === 'venda' && nota.declaradaSemPagamento ? 'O fornecedor escreveu "sem pagamento", mas o CFOP é de venda, e toda venda tem pagamento.' : undefined}
        comBonificacao={nota.pagamentoPeloCfop.comBonificacao}
        ocupado={ocupado}
        aoSalvar={async (parcelas) => !(await executar('/definir-parcelas', { parcelas }, 'Parcelas salvas.'))}
      />
    )
  }
  return (
    <VencimentosDaNota
      parcelas={nota.parcelasEntrada}
      emissao={nota.dataEmissao}
      ocupado={ocupado}
      aoSalvar={async (parcelas) => !(await executar('/definir-vencimentos', { parcelas }, 'Vencimento salvo.'))}
    />
  )
}

export function PagamentoParaConferir({ ocupado, nota, executar }: Parte) {
  return (
    <CardPadrao titulo="Há pagamento combinado?">
      <p className="text-sm">
        O fornecedor escreveu &quot;sem pagamento&quot; na nota, mas ela vale {moeda(nota.valorTotal)}. Se houver cobrança e ninguém avisar, a conta não aparece em Contas a pagar.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" size="lg" name="ha-pagamento" disabled={ocupado} onClick={() => void executar('/confirmar-pagamento', { haPagamento: true }, 'Certo: informe agora as parcelas.')}>
          Há pagamento combinado
        </Button>
        <Button type="button" size="lg" variant="outline" name="nada-a-pagar" disabled={ocupado} onClick={() => void executar('/confirmar-pagamento', { haPagamento: false }, 'Confirmado: esta nota não gera conta a pagar.')}>
          Não há nada a pagar
        </Button>
      </div>
    </CardPadrao>
  )
}

/** Clicou na resposta errada, ou a nota de valor baixo tem cobrança: dá para mudar até a nota sair do preparo. */
export function CorrigirPagamento({ ocupado, nota, executar }: Parte) {
  if (nota.pagamentoPeloCfop.tipo !== 'outro' || nota.situacaoCompra !== 'vinculo' || !nota.declaradaSemPagamento || nota.pagamentoParaConferir) return null
  return (
    <CardPadrao titulo="Pagamento combinado">
      <p className="text-sm">
        {nota.semPagamento
          ? 'O fornecedor escreveu "sem pagamento" na nota, e ela não gera conta a pagar.'
          : 'O fornecedor escreveu "sem pagamento" na nota, mas alguém informou que há pagamento combinado.'}
      </p>
      <Button
        type="button"
        size="lg"
        variant="outline"
        className="mt-3"
        name="corrigir-pagamento"
        disabled={ocupado}
        onClick={() => void executar('/confirmar-pagamento', { haPagamento: nota.semPagamento }, nota.semPagamento ? 'Certo: informe agora as parcelas.' : 'Corrigido: esta nota não gera conta a pagar.')}
      >
        {nota.semPagamento ? 'Há pagamento combinado' : 'Não há nada a pagar'}
      </Button>
    </CardPadrao>
  )
}

function DestinoDaNota({ nota, ocupado, executar }: Parte) {
  const [escolha, setEscolha] = useState<Destino>(nota.destino)
  const mudou = escolha !== nota.destino
  return (
    <CardPadrao titulo="Para que é esta nota?" descricao={nota.destinoConfirmado ? undefined : `Pelo conteúdo (${nota.destinoMotivo}), não parece mercadoria para revenda. Confira e confirme.`}>
      <fieldset disabled={ocupado} className="grid gap-2 sm:grid-cols-3">
        <legend className="sr-only">Para que é esta nota?</legend>
        {DESTINOS_NA_TELA.map((d) => (
          <label key={d.id} htmlFor={`destino-${d.id}`} className="flex min-h-12 cursor-pointer items-start gap-2 rounded-md border border-border p-3 text-sm has-checked:border-primary">
            <input id={`destino-${d.id}`} name="destino" type="radio" value={d.id} checked={escolha === d.id} onChange={() => setEscolha(d.id)} className="mt-0.5 size-4 shrink-0" />
            <span>
              <span className="block font-medium">{d.rotulo}</span>
              <span className="text-muted-foreground">{d.explicacao}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {(mudou || !nota.destinoConfirmado) && (
        <Button type="button" size="lg" className="mt-3" name="confirmar-destino" disabled={ocupado} onClick={() => void executar('/definir-destino', { destino: escolha }, 'Destino da nota salvo.')}>
          {mudou ? 'Mudar o destino' : 'Confirmar destino'}
        </Button>
      )}
    </CardPadrao>
  )
}

/** O que vai para Contas a pagar, escrito antes de confirmar. */
function contasPrevistas(nota: NotaAberta): string {
  const parcelas = nota.parcelasEntrada
  if (nota.semPagamento || !parcelas.length) return `Nenhuma conta a pagar: ${nota.pagamentoPeloCfop.tipo === 'bonificacao' ? 'a nota é de bonificação' : 'a nota não tem pagamento'}.`
  const escrito = parcelas.map((p) => `${moeda(p.valor)} em ${dataBr(p.vencimento)}`).join('; ')
  return `${parcelas.length === 1 ? 'Nasce 1 conta a pagar' : `Nascem ${parcelas.length} contas a pagar`}: ${escrito}.`
}

function AoConfirmar({ nota, titulo, passos, children }: { nota: NotaAberta; titulo: string; passos: string[]; children: ReactNode }) {
  return (
    <CardPadrao titulo={titulo}>
      <div className="space-y-3 text-sm">
        <div>
          <p className="font-medium">Ao confirmar:</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {passos.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
        {nota.avisoParcelas && <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2">{nota.avisoParcelas}</p>}
        {children}
      </div>
    </CardPadrao>
  )
}

const MOTIVO_MINIMO = 5

/** Nota FOB sem CT-e: avisa antes da entrada e pede o motivo para continuar. */
function SemCte({ nota, motivo, aoMudar }: { nota: NotaAberta; motivo: string; aoMudar: (motivo: string) => void }) {
  if (!nota.faltaCte) return null
  return (
    <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2">
      <p role="status">
        <strong>O CT-e do frete ainda não chegou.</strong> Nesta nota o frete é por conta da empresa (FOB). Se der, espere o CT-e. Se ele chegar depois, o frete é lançado sozinho
        {nota.destino === 'revenda' ? ', mas o que já tiver sido vendido fica sem o frete no custo' : ''}.
      </p>
      <label htmlFor="motivo-sem-cte" className="block font-medium">
        Motivo para continuar sem o CT-e
      </label>
      <input id="motivo-sem-cte" name="motivoSemCte" type="text" maxLength={300} placeholder="Ex.: retirada com veículo próprio" className={classesCampo} value={motivo} onChange={(e) => aoMudar(e.target.value)} />
      {motivo.trim().length < MOTIVO_MINIMO && <p className="text-muted-foreground">Escreva o motivo para liberar o botão.</p>}
    </div>
  )
}

const faltaMotivo = (nota: NotaAberta, motivo: string) => nota.faltaCte && motivo.trim().length < MOTIVO_MINIMO

function RegistrarChegada({ nota, ocupado, executar }: Parte) {
  const [motivo, setMotivo] = useState('')
  return (
    <AoConfirmar
      nota={nota}
      titulo="A mercadoria chegou?"
      passos={[
        'A nota vai para a contagem, e quem estiver disponível no coletor é chamado. Quem conta não vê as quantidades da nota.',
        `Se a contagem bater, ${nota.itens.length === 1 ? 'o item entra' : `os ${nota.itens.length} itens entram`} no estoque na hora e a logística recebe as ordens para guardar.`,
        `Junto com a entrada: ${contasPrevistas(nota).replace(/^N/, 'n')}`,
        ...(nota.pedidoCompraNumero ? [`O pedido de compra nº ${nota.pedidoCompraNumero} recebe a baixa do que chegou.`] : []),
        'Se a contagem não bater, nada entra: a nota volta aqui para você decidir a diferença.',
      ]}
    >
      <SemCte nota={nota} motivo={motivo} aoMudar={setMotivo} />
      <BotaoPrimario type="button" size="lg" name="registrar-chegada" disabled={ocupado || faltaMotivo(nota, motivo)} onClick={() => void executar('/liberar-para-contagem', nota.faltaCte ? { motivoSemCte: motivo } : {}, 'Chegada registrada. A nota está na contagem.')}>
        Registrar chegada
      </BotaoPrimario>
    </AoConfirmar>
  )
}

function ConfirmarRecebimento({ nota, ocupado, executar }: Parte) {
  const [plano, setPlano] = useState('')
  const [motivo, setMotivo] = useState('')
  return (
    <AoConfirmar nota={nota} titulo="A compra foi recebida?" passos={['A nota é concluída sem contagem e sem mexer no estoque.', contasPrevistas(nota)]}>
      {nota.planosDespesa.length > 0 && !nota.semPagamento && (
        <div className="max-w-md space-y-1">
          <label htmlFor="plano-financeiro" className="block font-medium">
            Plano financeiro da despesa
          </label>
          <select id="plano-financeiro" name="planoFinanceiroId" className={classesCampo} value={plano} onChange={(e) => setPlano(e.target.value)}>
            <option value="">Usar o plano do cadastro do fornecedor</option>
            {nota.planosDespesa.map((p) => (
              <option key={p.id} value={p.id}>
                {p.codigo} {p.nome}
              </option>
            ))}
          </select>
          <p className="text-muted-foreground">Se o fornecedor não tiver um plano só no cadastro, a conta nasce sem plano.</p>
        </div>
      )}
      <SemCte nota={nota} motivo={motivo} aoMudar={setMotivo} />
      <BotaoPrimario
        type="button"
        size="lg"
        name="confirmar-recebimento"
        disabled={ocupado || faltaMotivo(nota, motivo)}
        onClick={() => void executar('/confirmar-recebimento', { ...(plano ? { planoFinanceiroId: plano } : {}), ...(nota.faltaCte ? { motivoSemCte: motivo } : {}) }, 'Recebimento confirmado. Nota concluída sem estoque.')}
      >
        Confirmar recebimento
      </BotaoPrimario>
    </AoConfirmar>
  )
}

/** Mercadoria que entrou na loja antes de a nota estar aqui: conclui sem somar o estoque de novo. */
function JaRecebida({ nota, ocupado, executar }: Parte) {
  const [certeza, setCerteza] = useState(false)
  const [baixarPedido, setBaixarPedido] = useState(false)
  // Ligar os itens não faz falta: o estoque não muda.
  const antes = nota.pendencias.filter((p) => p.tipo !== 'itens' && p.tipo !== 'conversao')
  return (
    <CardPadrao titulo="Esta mercadoria já foi recebida e contada antes?">
      <div className="space-y-3 text-sm">
        <p>Use quando os produtos já estão na loja e no estoque do sistema. A nota é concluída só com as contas a pagar, sem somar o estoque de novo e sem passar pela contagem.</p>
        {antes.length > 0 ? (
          <p role="status">
            Antes, resolva acima: <strong>{antes.map((p) => p.texto).join('; ')}</strong>.
          </p>
        ) : (
          <>
            <p>{contasPrevistas(nota)}</p>
            {nota.pedidoCompraNumero && (
              <label htmlFor="ja-recebida-baixar-pedido" className="flex min-h-10 items-center gap-2">
                <input id="ja-recebida-baixar-pedido" name="baixarPedido" type="checkbox" className="size-4 shrink-0" checked={baixarPedido} onChange={(e) => setBaixarPedido(e.target.checked)} />
                <span>
                  Esta mercadoria era do pedido de compra nº {nota.pedidoCompraNumero}: dar baixa nele também. Sem marcar, o pedido continua esperando a entrega.
                </span>
              </label>
            )}
            <label htmlFor="ja-recebida-certeza" className="flex min-h-10 items-center gap-2">
              <input id="ja-recebida-certeza" name="jaRecebida" type="checkbox" className="size-4 shrink-0" checked={certeza} onChange={(e) => setCerteza(e.target.checked)} />
              Confirmo: a mercadoria desta nota já está na loja e no estoque do sistema.
            </label>
            <Button type="button" size="lg" variant="outline" name="ja-recebida" disabled={ocupado || !certeza} onClick={() => void executar('/ja-recebida', { baixarPedido }, 'Nota concluída sem mexer no estoque.')}>
              Concluir sem somar no estoque
            </Button>
            {!certeza && <p className="text-muted-foreground">Marque a confirmação para liberar o botão.</p>}
          </>
        )}
      </div>
    </CardPadrao>
  )
}
