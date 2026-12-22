'use client'

/**
 * Comissão do mês de quem está logado, dentro do quadro da meta em Orçamentos. Fica escondida até a
 * pessoa clicar (o cliente pode estar olhando a tela), e é buscada de novo cada vez que se abre.
 */
import { useState } from 'react'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { formatarMoeda } from '@/lib/pedido-compra-shared'
import { textosDaSobra, type SobraComissao } from '@/lib/vendas/sobra-comissao'
import { clienteHttp } from '@/services/api'

type Dados = { competencia: string; comissao: number; base: number; regra: string; semRegra: string; sobra: SobraComissao; contrachequeFechado: boolean }

const mesPorExtenso = (competencia: string) => new Date(`${competencia}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'long' })

export function MinhaComissao() {
  const [aberta, setAberta] = useState(false)
  const [dados, setDados] = useState<Dados | null>(null)
  const [erro, setErro] = useState('')

  function alternar() {
    setAberta(!aberta)
    if (aberta) return
    setDados(null)
    setErro('')
    clienteHttp
      .get<Dados>('/metas-vendas/minha-comissao')
      .then(({ data }) => setDados(data))
      .catch((falha: unknown) => setErro(extrairMensagemApi(falha, 'Não foi possível calcular a sua comissão. Oculte e tente de novo.')))
  }

  return (
    <div className="mt-1 text-xs text-muted-foreground print:hidden">
      <button type="button" name="ver-minha-comissao" className="py-1.5 underline" aria-expanded={aberta} aria-controls="minha-comissao" onClick={alternar}>
        {aberta ? 'Ocultar minha comissão' : 'Ver minha comissão'}
      </button>
      <div id="minha-comissao" role="status" hidden={!aberta}>
        {aberta && !dados && !erro && <p>Calculando a comissão…</p>}
        {aberta && erro && <p className="text-destructive">{erro}</p>}
        {aberta && dados && (
          <div className="space-y-1">
            <p className="text-sm text-foreground">
              Comissão de {mesPorExtenso(dados.competencia)} até agora: <strong className="tabular-nums">{formatarMoeda(dados.comissao)}</strong>
            </p>
            {dados.semRegra ? <p>{dados.semRegra}.</p> : <p>Sobre {formatarMoeda(dados.base)} em vendas que geram comissão, já sem as devoluções. Regra: {dados.regra}</p>}
            {textosDaSobra(dados.sobra).map((t) => (
              <p key={t}>{t}</p>
            ))}
            {dados.contrachequeFechado && <p>O contracheque deste mês já foi fechado: vale o valor escrito nele.</p>}
          </div>
        )}
      </div>
    </div>
  )
}
