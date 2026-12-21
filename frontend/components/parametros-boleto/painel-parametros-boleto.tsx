'use client'

import { useCallback, useEffect, useState } from 'react'
import { Landmark, Pencil, Plus, Search } from 'lucide-react'
import { clienteHttp } from '@/services/api'
import { usePermissao } from '@/hooks/use-permissao'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { cn } from '@/lib/utils'
import {
  rotuloAmbienteParametro,
  rotuloBancoParametro,
  type ParametroBoletoListaItem,
} from '@/lib/parametros-boleto'
import { FormularioParametrosBoleto } from './formulario-parametros-boleto'
import { PainelBoletosEmitidos } from './painel-boletos-emitidos'
import { PainelServicosBanco } from './painel-servicos-banco'

/** A busca só aparece quando a lista fica grande o bastante para precisar dela. */
const MINIMO_PARA_BUSCA = 6

/** O que este banco conectado faz hoje no sistema. */
function servicosDe(item: ParametroBoletoListaItem): string[] {
  const usos: string[] = []
  if (item.pixAtivo) usos.push('Pix por QR Code')
  if (item.padrao) usos.push('Boleto')
  if (item.extratoAtivo) usos.push('Extrato e saldo')
  return usos
}

function situacaoDe(item: ParametroBoletoListaItem): { texto: string; tom: 'ok' | 'atencao' | 'desligado' } {
  if (!item.ativo) return { texto: 'Desativado', tom: 'desligado' }
  if (!item.integrado) return { texto: 'Banco sem integração: só boleto de teste', tom: 'atencao' }
  const faltas = item.faltasConexao ?? []
  if (faltas.length) return { texto: `Falta configurar: ${faltas.join(', ')}`, tom: 'atencao' }
  return { texto: 'Conectado', tom: 'ok' }
}

/** Tela Bancos: em cima os bancos conectados; embaixo, o banco que cuida de cada serviço. */
export function PainelParametrosBoleto() {
  const { estaAutenticado, carregando: carregandoSessao } = useSessaoDoUsuario()
  const podeCriar = usePermissao('financeiro:create')
  const podeEditar = usePermissao('financeiro:edit')

  const [lista, setLista] = useState<ParametroBoletoListaItem[]>([])
  const [busca, setBusca] = useState('')
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [modoForm, setModoForm] = useState(false)
  const [registroEmEdicaoId, setRegistroEmEdicaoId] = useState<string | null>(null)

  const carregar = useCallback(async (silencioso = false) => {
    if (!silencioso) setCarregando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.get<{ parametros: ParametroBoletoListaItem[] }>('/parametros-boleto', {
        params: { incluirInativos: true },
      })
      setLista(data.parametros ?? [])
    } catch (err) {
      setErro(extrairMensagemApi(err, 'Não foi possível carregar os bancos conectados.'))
      setLista([])
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    if (!estaAutenticado || carregandoSessao) return
    void carregar()
  }, [estaAutenticado, carregandoSessao, carregar])

  function abrirNovo() {
    setRegistroEmEdicaoId(null)
    setModoForm(true)
    setMensagem('')
    setErro('')
  }

  function abrirEdicao(item: ParametroBoletoListaItem) {
    setRegistroEmEdicaoId(item.id)
    setModoForm(true)
    setMensagem('')
    setErro('')
  }

  function fecharForm() {
    setModoForm(false)
    setRegistroEmEdicaoId(null)
  }

  async function aposSalvar() {
    setMensagem(registroEmEdicaoId ? 'Banco atualizado.' : 'Banco conectado. Confira abaixo os serviços que ele faz.')
    fecharForm()
    await carregar()
  }

  async function alternarAtivo(item: ParametroBoletoListaItem) {
    if (!podeEditar) return
    setErro('')
    setMensagem('')
    try {
      await clienteHttp.patch(`/parametros-boleto/${item.id}/ativo`, { ativo: !item.ativo })
      await carregar(true)
      const usos = servicosDe(item)
      if (item.ativo && usos.length) setMensagem(`Banco desativado. Ele fazia: ${usos.join(' e ')}. Escolha outro banco para esses serviços abaixo.`)
      else setMensagem(item.ativo ? 'Banco desativado.' : 'Banco ativado.')
    } catch (err) {
      setErro(extrairMensagemApi(err, 'Não foi possível alterar a situação.'))
    }
  }

  if (modoForm) {
    return (
      <FormularioParametrosBoleto
        registroId={registroEmEdicaoId}
        conexoes={lista}
        aoCancelar={fecharForm}
        aoSalvo={() => void aposSalvar()}
        podeSalvar={registroEmEdicaoId ? podeEditar : podeCriar}
      />
    )
  }

  const termo = busca.trim().toLowerCase()
  const visiveis = termo ? lista.filter((c) => `${c.nome} ${rotuloBancoParametro(c.banco)}`.toLowerCase().includes(termo)) : lista

  return (
    <div className="space-y-6">
      <CardPadrao
        titulo="Bancos conectados"
        descricao="Cada banco conectado é uma conta no banco: guarda as credenciais, a conta do sistema e a chave Pix. Por enquanto o sistema integra o Banco Inter."
        acoes={
          podeCriar ? (
            <BotaoPrimario type="button" name="nova-conexao-banco" onClick={abrirNovo}>
              <Plus className="h-4 w-4" aria-hidden />
              Conectar banco
            </BotaoPrimario>
          ) : undefined
        }
      >
        <div className="space-y-4">
          {lista.length >= MINIMO_PARA_BUSCA && (
            <div className="space-y-1.5 sm:max-w-sm">
              <Label htmlFor="bancos-buscar">Buscar banco conectado</Label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input id="bancos-buscar" name="bancosBuscar" className="pl-9" placeholder="Nome ou banco" value={busca} onChange={(e) => setBusca(e.target.value)} />
              </div>
            </div>
          )}

          {mensagem && (
            <p role="status" className="text-sm text-green-700 dark:text-green-400">
              {mensagem}
            </p>
          )}
          {erro && (
            <p role="alert" className="text-sm text-destructive">
              {erro}
            </p>
          )}

          {carregando ? (
            <p className="text-sm text-muted-foreground">Carregando os bancos…</p>
          ) : lista.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center">
              <p className="font-medium">Nenhum banco conectado ainda.</p>
              <p className="mt-1 text-sm text-muted-foreground">Conecte um banco para depois escolher o que ele faz: Pix por QR Code, boleto…</p>
              {podeCriar && (
                <Button type="button" variant="outline" className="mt-4" name="conectar-primeiro-banco" onClick={abrirNovo}>
                  <Plus className="mr-1 h-4 w-4" aria-hidden />
                  Conectar o primeiro banco
                </Button>
              )}
            </div>
          ) : visiveis.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum banco conectado com esse nome.</p>
          ) : (
            <ul aria-label="Bancos conectados" className="divide-y divide-border rounded-lg border border-border">
              {visiveis.map((item) => {
                const situacao = situacaoDe(item)
                const usos = servicosDe(item)
                return (
                  <li key={item.id} data-conexao={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground" aria-hidden>
                      <Landmark className="h-5 w-5" />
                    </span>
                    <div className="min-w-[min(200px,100%)] flex-1">
                      <p className="font-medium">{item.nome}</p>
                      <p className="text-sm text-muted-foreground">
                        {rotuloBancoParametro(item.banco)} · {rotuloAmbienteParametro(item.ambiente)}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        Conta: {item.contaNome ?? (item.contasEmConflito?.length ? 'escolha uma (botão Editar)' : 'não informada')} · Chave Pix: {item.pixChave || 'não informada'}
                      </p>
                      {item.ambiente === 'homologacao' && item.integrado && (
                        <p className="text-sm font-medium text-amber-800 dark:text-amber-300">Homologação: ambiente de testes, não movimenta dinheiro de verdade.</p>
                      )}
                    </div>
                    <div className="min-w-[min(200px,100%)] flex-1 text-sm">
                      <p
                        className={cn(
                          'font-medium',
                          situacao.tom === 'ok' && 'text-emerald-700 dark:text-emerald-400',
                          situacao.tom === 'atencao' && 'text-amber-800 dark:text-amber-300',
                          situacao.tom === 'desligado' && 'text-muted-foreground'
                        )}
                      >
                        {situacao.texto}
                      </p>
                      <p className="text-muted-foreground">{usos.length ? `Faz: ${usos.join(' e ')}` : 'Nenhum serviço usa este banco'}</p>
                    </div>
                    {podeEditar && (
                      <div className="flex shrink-0 flex-wrap gap-2">
                        <Button type="button" variant="outline" size="sm" aria-label={`Editar ${item.nome}`} onClick={() => abrirEdicao(item)}>
                          <Pencil className="mr-1 h-3.5 w-3.5" aria-hidden />
                          Editar
                        </Button>
                        <Button type="button" variant="ghost" size="sm" aria-label={`${item.ativo ? 'Desativar' : 'Ativar'} ${item.nome}`} onClick={() => void alternarAtivo(item)}>
                          {item.ativo ? 'Desativar' : 'Ativar'}
                        </Button>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </CardPadrao>

      {!carregando && <PainelServicosBanco conexoes={lista} podeEditar={podeEditar} aoMudar={() => carregar(true)} aoEditarBanco={(id) => { const item = lista.find((c) => c.id === id); if (item) abrirEdicao(item) }} />}

      <PainelBoletosEmitidos podeGerir={podeEditar} />
    </div>
  )
}
