'use client'

/**
 * Liberação de emergência do "ponto para entrar no sistema" (Pessoas › Jornadas).
 * O Administrador libera, com motivo, o acesso sem ponto para todos; vale só hoje.
 * Para o dia em que o leitor ou o terminal de ponto parar.
 */
import { FormEvent, useCallback, useEffect, useState } from 'react'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Aviso, mensagemDeErroApi } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import type { LiberacaoSemPonto } from '@/lib/rh/ponto-para-entrar'

function horaLocal(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

export function CartaoLiberacaoSemPonto({ ehAdmin }: { ehAdmin: boolean }) {
  const [liberacao, setLiberacao] = useState<LiberacaoSemPonto | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [motivo, setMotivo] = useState('')
  const [erro, setErro] = useState('')
  const [enviando, setEnviando] = useState(false)

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<{ liberacao: LiberacaoSemPonto | null }>('/auth/liberacao-sem-ponto')
      setLiberacao(data.liberacao ?? null)
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível consultar a liberação de hoje.'))
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  async function liberar(e: FormEvent) {
    e.preventDefault()
    if (motivo.trim().length < 5) {
      setErro('Escreva o motivo da liberação (pelo menos 5 letras).')
      return
    }
    setEnviando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.post<{ liberacao: LiberacaoSemPonto | null }>('/auth/liberacao-sem-ponto', { motivo })
      setLiberacao(data.liberacao ?? null)
      setMotivo('')
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível liberar.'))
    } finally {
      setEnviando(false)
    }
  }

  async function cancelar() {
    setEnviando(true)
    setErro('')
    try {
      await clienteHttp.delete('/auth/liberacao-sem-ponto')
      setLiberacao(null)
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível cancelar a liberação.'))
    } finally {
      setEnviando(false)
    }
  }

  return (
    <CardPadrao
      titulo="Acesso sem ponto hoje (emergência)"
      descricao="Para o dia em que o ponto parar de funcionar: libera a entrada no sistema de quem é de jornada que exige o ponto. Vale só hoje; amanhã a regra volta sozinha."
    >
      <div className="space-y-3">
        {erro && <Aviso tipo="erro">{erro}</Aviso>}
        {carregando ? (
          <p className="text-sm text-muted-foreground">Consultando...</p>
        ) : liberacao ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="status" className="text-sm">
              <span className="font-semibold">Liberado hoje.</span> Por {liberacao.porNome || 'Administrador'}
              {horaLocal(liberacao.em) && ` às ${horaLocal(liberacao.em)}`}. Motivo: {liberacao.motivo}
            </p>
            {ehAdmin && (
              <Button type="button" variant="outline" name="cancelar-liberacao-sem-ponto" onClick={() => void cancelar()} disabled={enviando}>
                {enviando ? 'Cancelando...' : 'Cancelar liberação'}
              </Button>
            )}
          </div>
        ) : ehAdmin ? (
          <form onSubmit={(e) => void liberar(e)} noValidate className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <InputPadrao
              rotulo="Motivo da liberação"
              name="motivoLiberacaoSemPonto"
              id="motivo-liberacao-sem-ponto"
              obrigatorio
              maxLength={300}
              placeholder="Ex.: leitor de digital parado"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
            />
            <BotaoPrimario type="submit" name="liberar-acesso-sem-ponto" disabled={enviando}>
              {enviando ? 'Liberando...' : 'Liberar acesso sem ponto hoje'}
            </BotaoPrimario>
          </form>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            Sem liberação hoje: vale a regra de cada jornada. Só o Administrador pode liberar.
          </p>
        )}
      </div>
    </CardPadrao>
  )
}
