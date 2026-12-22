'use client'

/** Aba Agora depois que a nota saiu do preparo: contagem em andamento, entrada feita ou nota recusada. */
import { useState } from 'react'
import Link from 'next/link'
import { CampoMotivo } from '@/components/entrada-notas/diferenca-da-contagem'
import type { ExecutarNaNota, NotaAberta } from '@/components/entrada-notas/tipos-da-nota'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { useCampoSenhaSemSalvar } from '@/hooks/use-campo-senha-sem-salvar'
import { cabeNoCode128 } from '@/lib/codigo-barras'
import { dispararDownloadArquivo } from '@/lib/disparar-download-arquivo'
import { moeda } from '@/lib/entrada-notas'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { imprimirEtiquetas } from '@/lib/imprimir-etiquetas'
import { formatarNumeroRequisicao } from '@/lib/requisicoes-wms'
import { clienteHttp } from '@/services/api'

const elo = 'text-foreground underline'

type Props = { nota: NotaAberta; ocupado: boolean; executar: ExecutarNaNota; avisar: (mensagem: string, erro?: string) => void }

export function ContagemEmAndamento({ nota, ocupado, executar }: Omit<Props, 'avisar'>) {
  const campoSenha = useCampoSenhaSemSalvar()
  const [senha, setSenha] = useState('')
  // Contagem que bateu numa versão antiga do sistema, à espera de alguém dar a entrada com a senha.
  if (nota.statusEntrada === 'entrada_contagem_ok') {
    return (
      <CardPadrao titulo="A contagem bateu com a nota">
        <p className="text-sm">Dê a entrada para pôr a mercadoria no estoque e gerar as contas a pagar, ou mande contar de novo.</p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <label htmlFor="senha-dar-entrada" className="block text-sm font-medium">
              Sua senha
            </label>
            <input id="senha-dar-entrada" name="senhaDarEntrada" {...campoSenha} className={classesCampo} value={senha} onChange={(e) => setSenha(e.target.value)} />
          </div>
          <BotaoPrimario type="button" size="lg" disabled={ocupado || !senha.trim()} onClick={() => void executar('/baixar-contagem', { senha }, 'Mercadoria no estoque.')}>
            Dar entrada
          </BotaoPrimario>
          <Button type="button" size="lg" variant="outline" disabled={ocupado} onClick={() => void executar('/voltar-para-contagem', {}, 'Nota devolvida para a contagem.')}>
            Contar de novo
          </Button>
        </div>
      </CardPadrao>
    )
  }
  return (
    <CardPadrao titulo="Em contagem">
      <div className="space-y-3 text-sm">
        <p role="status">
          {nota.contagemResponsavelNome ? (
            <>
              Com <strong>{nota.contagemResponsavelNome}</strong>.
            </>
          ) : (
            <>
              <strong>Na fila:</strong> ninguém disponível no coletor agora. O sistema chama assim que alguém ficar disponível na tela Minha missão.
            </>
          )}{' '}
          Se bater com a nota, a mercadoria entra no estoque na hora. Se não bater, a diferença aparece aqui para você decidir.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="lg" variant="outline" name="atualizar-contagem" disabled={ocupado} onClick={() => void executar('')}>
            Atualizar
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link href="/contagens">Abrir Contagens de entrada</Link>
          </Button>
        </div>
      </div>
    </CardPadrao>
  )
}

export function OrdensDeGuarda({ nota }: { nota: NotaAberta }) {
  const total = nota.requisicoesGuarda.length
  if (!total && !nota.semGuarda.length) return null
  return (
    <div className="space-y-2 text-sm">
      {total > 0 && (
        <>
          <p>
            <strong>{nota.guardasAbertas ? `Falta guardar ${nota.guardasAbertas} de ${total}.` : 'Tudo guardado.'}</strong> A logística guarda em{' '}
            <Link href="/guardar-mercadorias" className={elo}>
              Guardar mercadorias
            </Link>
            .
          </p>
          <ul className="list-disc space-y-1 pl-5">
            {nota.requisicoesGuarda.map((g) => (
              <li key={g.id}>
                <Link href={`/requisicoes/${g.id}`} className={elo}>
                  {formatarNumeroRequisicao(g.numero)}
                </Link>
                : {g.quantidade ?? '?'} de {g.produtoNome ?? 'produto'} para {g.destinoCodigo ?? 'endereço a definir'}
              </li>
            ))}
          </ul>
        </>
      )}
      {nota.semGuarda.length > 0 && <p className="text-muted-foreground">Sem ordem de guarda, porque o produto ainda não tem controle por endereço: {nota.semGuarda.join('; ')}.</p>}
    </div>
  )
}

export function ContasDaNota({ nota }: { nota: NotaAberta }) {
  if (!nota.contasPagar.length) return <p className="text-sm">Esta nota não gerou conta a pagar.</p>
  const total = nota.contasPagar.reduce((s, c) => s + c.valorTotal, 0)
  return (
    <p className="text-sm">
      <strong>{nota.contasPagar.length === 1 ? '1 conta a pagar' : `${nota.contasPagar.length} contas a pagar`}</strong>, {moeda(total)}.{' '}
      <Link href={`/contas-a-pagar?nfeRecebidaId=${encodeURIComponent(nota.id)}`} className={elo}>
        Ver em Contas a pagar
      </Link>
    </p>
  )
}

export function NotaConcluida({ nota, ocupado, executar, avisar }: Props) {
  /** Etiquetas (código de barras ou código da loja) dos produtos que entraram por esta nota. */
  function etiquetas() {
    const todas = nota.itens
      .filter((i) => i.produto)
      .map((i) => ({ codigo: (i.produto!.codigoBarras || i.produto!.sku || '').trim(), titulo: i.produto!.nomeVenda, detalhe: `SKU ${i.produto!.sku ?? '—'} · NF ${nota.numeroNota}` }))
    const boas = todas.filter((e) => cabeNoCode128(e.codigo))
    const semCodigo = todas.filter((e) => !cabeNoCode128(e.codigo))
    if (!boas.length) return avisar('', 'Nenhum produto desta nota tem código de barras ou SKU que o leitor leia.')
    if (!imprimirEtiquetas(boas)) return avisar('', 'O navegador bloqueou a janela de impressão. Libere pop-ups para este endereço e tente de novo.')
    avisar(`${boas.length} etiqueta(s) na janela de impressão.` + (semCodigo.length ? ` Sem código legível: ${semCodigo.map((e) => e.titulo).join('; ')}.` : ''))
  }

  async function baixarFoto() {
    const anexo = nota.anexoDivergencia!
    try {
      const { data } = await clienteHttp.get<Blob>(`/entrada-notas/${nota.id}/anexo-divergencia/${anexo.id}/download`, { responseType: 'blob' })
      dispararDownloadArquivo(data, anexo.nomeArquivo)
    } catch (e) {
      avisar('', extrairMensagemApi(e, 'Não foi possível baixar a foto.'))
    }
  }

  const titulo = nota.semEstoque === 'ja_recebida' ? 'Nota concluída: a mercadoria já estava na loja' : nota.estoqueLancado ? 'A mercadoria entrou no estoque' : 'Nota concluída, sem estoque'
  return (
    <div className="space-y-4">
      {nota.pendenciaFornecedor?.aberta && <PendenciaComFornecedor nota={nota} ocupado={ocupado} executar={executar} />}
      <CardPadrao titulo={titulo}>
        <div className="space-y-3 text-sm">
          {nota.recorrenciaFinanceira && (
            <p>
              Casada com a despesa recorrente{nota.recorrenciaFinanceira.descricao ? ` "${nota.recorrenciaFinanceira.descricao}"` : ''}, de {moeda(nota.recorrenciaFinanceira.valor)} com vencimento no dia {nota.recorrenciaFinanceira.diaVencimento}.
            </p>
          )}
          <ContasDaNota nota={nota} />
          <OrdensDeGuarda nota={nota} />
          {nota.estoqueLancado && (
            <p>
              Ver no estoque:{' '}
              {[...new Map(nota.itens.flatMap((i) => (i.produto ? [[i.produto.id, i.produto.nomeVenda] as const] : []))).entries()].map(([id, nome], n) => (
                <span key={id}>
                  {n > 0 && '; '}
                  <Link href={`/estoque?produtoId=${encodeURIComponent(id)}`} className={elo}>
                    {nome}
                  </Link>
                </span>
              ))}
              .
            </p>
          )}
          {nota.devolucao && (
            <p>
              Diferença cobrada com a nota de devolução nº {nota.devolucao.notaNumero} ({moeda(nota.devolucao.valor)}), conta a receber {nota.devolucao.contaCodigo}.
              {nota.devolucao.canceladaEm ? ' A nota de devolução e a conta a receber foram canceladas.' : ''}
            </p>
          )}
          {nota.pendenciaFornecedor && !nota.pendenciaFornecedor.aberta && (
            <p>
              Pendência com o fornecedor resolvida{nota.pendenciaFornecedor.resolvidaPor ? ` por ${nota.pendenciaFornecedor.resolvidaPor}` : ''}
              {nota.pendenciaFornecedor.texto ? `: ${nota.pendenciaFornecedor.texto}` : '.'}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {nota.estoqueLancado && (
              <Button type="button" size="lg" variant="outline" name="imprimir-etiquetas" disabled={ocupado} onClick={etiquetas}>
                Imprimir etiquetas
              </Button>
            )}
            {nota.anexoDivergencia && (
              <Button type="button" size="lg" variant="outline" onClick={() => void baixarFoto()}>
                Baixar foto da devolução assinada
              </Button>
            )}
            {nota.estoqueLancado && (
              <Button asChild size="lg" variant="outline">
                <Link href={`/auditoria-entradas/${nota.id}`}>Abrir na Auditoria de entradas</Link>
              </Button>
            )}
          </div>
        </div>
      </CardPadrao>
    </div>
  )
}

function PendenciaComFornecedor({ nota, ocupado, executar }: Omit<Props, 'avisar'>) {
  const [texto, setTexto] = useState('')
  const [erro, setErro] = useState('')
  return (
    <CardPadrao titulo="Pendência aberta com o fornecedor" descricao={`A contagem foi aceita diferente da nota${nota.divergenciaAceita?.motivo ? `: ${nota.divergenciaAceita.motivo}` : '.'}`}>
      <CampoMotivo id="texto-resolver-pendencia" nome="textoResolverPendencia" rotulo="Como a diferença foi resolvida com o fornecedor" valor={texto} aoMudar={setTexto} erro={erro} />
      <Button
        type="button"
        size="lg"
        className="mt-2"
        name="resolver-pendencia"
        disabled={ocupado}
        onClick={() => {
          if (texto.trim().length < 5) return setErro('Escreva como foi resolvida (pelo menos 5 letras).')
          setErro('')
          void executar('/resolver-pendencia', { texto }, 'Pendência resolvida.')
        }}
      >
        Resolver pendência
      </Button>
    </CardPadrao>
  )
}
