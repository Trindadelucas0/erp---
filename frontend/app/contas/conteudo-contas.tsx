'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loader2, Pencil, Plus, Search } from 'lucide-react'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import {
  formatarMoedaInput,
  parseNumeroBr,
} from '@/components/cartoes-pagamento/tipos-cartao'
import { CardPadrao } from '@/components/ui/card-padrao'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InputPadrao } from '@/components/ui/input-padrao'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { Label } from '@/components/ui/label'
import { classesCampo } from '@/components/ui/classes-campo'
import { ComboboxBanco } from '@/components/ui/combobox-banco'
import { LinhasSkeletonTabela } from '@/components/ui/linhas-skeleton-tabela'
import { usePermissao } from '@/hooks/use-permissao'
import { formatarMoedaBr } from '@/lib/contas-a-pagar'
import {
  type ContaEmpresaLista,
  type TipoContaEmpresa,
  bancoSelecionadoBrasilApi,
  formatarAgenciaExibicao,
  formatarContaExibicao,
  OPCOES_TIPO_CONTA,
  rotuloTipoConta,
} from '@/lib/contas-empresa'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { rotuloBancoParametro } from '@/lib/parametros-boleto'
import { clienteHttp } from '@/services/api'

type FormConta = {
  nome: string
  tipo: TipoContaEmpresa
  banco: string
  agencia: string
  digitoAgencia: string
  conta: string
  digitoConta: string
  limiteChequeEspecial: string
  ativo: boolean
}

function formVazio(): FormConta {
  return {
    nome: '',
    tipo: 'bancaria',
    banco: '',
    agencia: '',
    digitoAgencia: '',
    conta: '',
    digitoConta: '',
    limiteChequeEspecial: '',
    ativo: true,
  }
}

function contaParaForm(item: ContaEmpresaLista): FormConta {
  return {
    nome: item.nome,
    tipo: item.tipo === 'caixa' ? 'caixa' : 'bancaria',
    banco: item.banco ?? '',
    agencia: item.agencia ?? '',
    digitoAgencia: item.digitoAgencia ?? '',
    conta: item.conta ?? '',
    digitoConta: item.digitoConta ?? '',
    limiteChequeEspecial:
      item.limiteChequeEspecial != null && Number.isFinite(item.limiteChequeEspecial)
        ? formatarMoedaInput(item.limiteChequeEspecial)
        : '',
    ativo: item.ativo,
  }
}

function montarPayload(form: FormConta) {
  const base = {
    nome: form.nome.trim(),
    tipo: form.tipo,
    ativo: form.ativo,
  }

  if (form.tipo === 'caixa') {
    return base
  }

  const limiteTexto = form.limiteChequeEspecial.trim()
  let limiteChequeEspecial: number | null = null
  if (limiteTexto) {
    const n = parseNumeroBr(limiteTexto)
    if (Number.isFinite(n)) limiteChequeEspecial = n
  }

  return {
    ...base,
    banco: form.banco || null,
    agencia: form.agencia.trim() || null,
    digitoAgencia: form.digitoAgencia.trim().toUpperCase() || null,
    conta: form.conta.trim() || null,
    digitoConta: form.digitoConta.trim().toUpperCase() || null,
    limiteChequeEspecial,
  }
}

export function ConteudoContas() {
  const { estaAutenticado, carregando: carregandoSessao } = useSessaoDoUsuario()
  const podeCriar = usePermissao('financeiro:create')
  const podeEditar = usePermissao('financeiro:edit')

  const [lista, setLista] = useState<ContaEmpresaLista[]>([])
  const [busca, setBusca] = useState('')
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [mostrarForm, setMostrarForm] = useState(false)
  const [editandoId, setEditandoId] = useState<string | null>(null)
  const [form, setForm] = useState<FormConta>(formVazio())
  const [salvando, setSalvando] = useState(false)

  // Conta que recebe o Pix do caixa (gravada à parte, pelo botão ao lado do campo).
  const [contaPixGravada, setContaPixGravada] = useState('')
  const [contaPix, setContaPix] = useState('')
  // Chave Pix mostrada no totem (gravada junto com a conta).
  const [chavePixGravada, setChavePixGravada] = useState('')
  const [chavePix, setChavePix] = useState('')
  const [salvandoPix, setSalvandoPix] = useState(false)
  const [erroPix, setErroPix] = useState('')
  const [mensagemPix, setMensagemPix] = useState('')
  const [contasParaPix, setContasParaPix] = useState<ContaEmpresaLista[]>([])

  const ehBancaria = form.tipo === 'bancaria'

  const carregarPix = useCallback(async () => {
    try {
      const [pix, todas] = await Promise.all([
        clienteHttp.get<{ contaPixId: string | null; chavePix?: string | null }>('/contas/conta-pix'),
        clienteHttp.get<{ contas: ContaEmpresaLista[] }>('/contas', { params: { incluirInativos: true } }),
      ])
      const id = pix.data.contaPixId ?? ''
      setContaPixGravada(id)
      setContaPix(id)
      setChavePixGravada(pix.data.chavePix ?? '')
      setChavePix(pix.data.chavePix ?? '')
      setContasParaPix(todas.data.contas ?? [])
      setErroPix('')
    } catch (err) {
      setErroPix(extrairMensagemApi(err, 'Não foi possível carregar a conta que recebe o Pix'))
    }
  }, [])

  async function gravarContaPix() {
    setErroPix('')
    setMensagemPix('')
    setSalvandoPix(true)
    try {
      const { data } = await clienteHttp.put<{ contaPixId: string | null; chavePix?: string | null }>('/contas/conta-pix', {
        contaId: contaPix || null,
        chavePix: chavePix.trim() || null,
      })
      const id = data.contaPixId ?? ''
      setContaPixGravada(id)
      setContaPix(id)
      setChavePixGravada(data.chavePix ?? '')
      setChavePix(data.chavePix ?? '')
      setMensagemPix(id ? 'Pix gravado.' : 'Gravado: o Pix do caixa não entra em Movimentações.')
    } catch (err) {
      setErroPix(extrairMensagemApi(err, 'Erro ao gravar a conta que recebe o Pix'))
    } finally {
      setSalvandoPix(false)
    }
  }

  // Bancárias ativas, mais a já gravada (mesmo inativa ou apagada) para o campo não mudar sozinho.
  const opcoesPix = contasParaPix.filter((c) => (c.ativo && c.tipo !== 'caixa') || c.id === contaPixGravada)
  const gravadaSumiu = !!contaPixGravada && !contasParaPix.some((c) => c.id === contaPixGravada)
  const gravadaInativa = contasParaPix.some((c) => c.id === contaPixGravada && !c.ativo)

  const carregar = useCallback(async (termo?: string) => {
    setCarregando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.get<{ contas: ContaEmpresaLista[] }>('/contas', {
        params: {
          incluirInativos: true,
          ...(termo?.trim() ? { q: termo.trim() } : {}),
        },
      })
      setLista(data.contas ?? [])
    } catch (err) {
      setErro(extrairMensagemApi(err, 'Não foi possível carregar as contas'))
      setLista([])
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    if (!estaAutenticado || carregandoSessao) return
    void carregar()
    void carregarPix()
  }, [estaAutenticado, carregandoSessao, carregar, carregarPix])

  function abrirNovo() {
    setEditandoId(null)
    setForm(formVazio())
    setMostrarForm(true)
    setErro('')
    setMensagem('')
  }

  function abrirEdicao(item: ContaEmpresaLista) {
    setEditandoId(item.id)
    setForm(contaParaForm(item))
    setMostrarForm(true)
    setErro('')
    setMensagem('')
  }

  function fecharForm() {
    setMostrarForm(false)
    setEditandoId(null)
    setForm(formVazio())
  }

  async function salvar() {
    setErro('')
    setMensagem('')
    setSalvando(true)
    try {
      const payload = montarPayload(form)
      if (editandoId) {
        await clienteHttp.put(`/contas/${editandoId}`, payload)
        setMensagem('Conta atualizada.')
      } else {
        await clienteHttp.post('/contas', payload)
        setMensagem('Conta cadastrada.')
      }
      fecharForm()
      await carregar(busca)
      await carregarPix()
    } catch (err) {
      setErro(extrairMensagemApi(err, 'Erro ao salvar conta'))
    } finally {
      setSalvando(false)
    }
  }

  async function alternarAtivo(item: ContaEmpresaLista) {
    if (!podeEditar) return
    setErro('')
    try {
      await clienteHttp.patch(`/contas/${item.id}/ativo`, { ativo: !item.ativo })
      await carregar(busca)
      await carregarPix()
    } catch (err) {
      setErro(extrairMensagemApi(err, 'Erro ao alterar situação'))
    }
  }

  const podeSalvar =
    form.nome.trim().length >= 2 &&
    (!ehBancaria ||
      (bancoSelecionadoBrasilApi(form.banco) &&
        form.agencia.trim().length > 0 &&
        form.conta.trim().length > 0 &&
        form.digitoConta.trim().length > 0))

  return (
    <CardPadrao
      titulo="Contas"
      descricao="Contas bancárias e caixas desta empresa."
      acoes={
        podeCriar ? (
          <BotaoPrimario type="button" onClick={abrirNovo}>
            <Plus className="h-4 w-4" />
            Nova conta
          </BotaoPrimario>
        ) : undefined
      }
    >
      <div className="space-y-4">
        <section aria-labelledby="titulo-conta-pix" className="rounded-lg border border-border bg-muted/20 p-4">
          <h3 id="titulo-conta-pix" className="mb-3 text-sm font-medium">Pix recebido no caixa</h3>
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[260px] flex-1 space-y-1.5 sm:max-w-md">
              <Label htmlFor="contaPixId">Conta que recebe o Pix</Label>
              <select
                id="contaPixId"
                name="contaPixId"
                className={classesCampo}
                value={contaPix}
                disabled={!podeEditar || salvandoPix}
                onChange={(e) => {
                  setContaPix(e.target.value)
                  setMensagemPix('')
                }}
              >
                <option value="">Nenhuma (o Pix do caixa não entra em Movimentações)</option>
                {gravadaSumiu && <option value={contaPixGravada}>Conta não encontrada</option>}
                {opcoesPix.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nome}
                    {c.ativo ? '' : ' (inativa)'}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-[260px] flex-1 space-y-1.5 sm:max-w-md">
              <Label htmlFor="chavePix">Chave Pix (mostrada no totem)</Label>
              <input
                id="chavePix"
                name="chavePix"
                className={classesCampo}
                maxLength={77}
                value={chavePix}
                disabled={!podeEditar || salvandoPix}
                onChange={(e) => {
                  setChavePix(e.target.value)
                  setMensagemPix('')
                }}
              />
            </div>
            {podeEditar && (
              <BotaoPrimario
                type="button"
                name="gravarContaPix"
                disabled={salvandoPix || (contaPix === contaPixGravada && chavePix.trim() === chavePixGravada)}
                onClick={() => void gravarContaPix()}
              >
                {salvandoPix ? 'Gravando…' : 'Gravar Pix'}
              </BotaoPrimario>
            )}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {contaPix
              ? 'Cada Pix recebido no caixa entra na hora nesta conta, em Movimentações e no Fluxo de caixa.'
              : 'Sem conta escolhida, o Pix recebido no caixa fica só na conta a receber paga e não aparece em Movimentações.'}
            {contaPix !== contaPixGravada || chavePix.trim() !== chavePixGravada ? ' Alteração ainda não gravada.' : ''}
          </p>
          {(gravadaInativa || gravadaSumiu) && (
            <p role="alert" className="mt-2 text-sm text-destructive">
              Atenção: a conta gravada para o Pix {gravadaSumiu ? 'não existe mais' : 'está inativa'}. Enquanto isso, o Pix do caixa não é lançado. Escolha outra conta.
            </p>
          )}
          {mensagemPix && <p role="status" className="mt-2 text-sm text-green-700 dark:text-green-400">{mensagemPix}</p>}
          {erroPix && <p role="alert" className="mt-2 text-sm text-destructive">{erroPix}</p>}
        </section>

        <div className="flex flex-wrap gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-9"
              placeholder="Buscar conta..."
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void carregar(busca)
              }}
            />
          </div>
          <Button type="button" variant="outline" onClick={() => void carregar(busca)}>
            Buscar
          </Button>
        </div>

        {mostrarForm && (podeCriar || podeEditar) && (
          <div className="grid gap-3 rounded-lg border border-border bg-muted/20 p-4 sm:grid-cols-2">
            <InputPadrao
              rotulo="Nome *"
              value={form.nome}
              onChange={(e) => setForm((f) => ({ ...f, nome: e.target.value }))}
              placeholder="Ex.: Itaú matriz"
              maxLength={80}
            />
            <SelectPadrao
              rotulo="Tipo *"
              valor={form.tipo}
              aoMudar={(v) =>
                setForm((f) => ({ ...f, tipo: v as TipoContaEmpresa }))
              }
              opcoes={OPCOES_TIPO_CONTA}
            />
            {ehBancaria && (
              <>
                <ComboboxBanco
                  rotulo="Banco *"
                  valor={form.banco}
                  aoMudar={(v) => setForm((f) => ({ ...f, banco: v }))}
                />
                <div className="grid grid-cols-[1fr_auto] gap-2 sm:col-span-2">
                  <InputPadrao
                    rotulo="Agência *"
                    value={form.agencia}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, agencia: e.target.value.replace(/\D/g, '') }))
                    }
                    maxLength={5}
                    inputMode="numeric"
                  />
                  <InputPadrao
                    rotulo="Dígito agência"
                    value={form.digitoAgencia}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        digitoAgencia: e.target.value.slice(0, 1).toUpperCase(),
                      }))
                    }
                    maxLength={1}
                    className="w-20"
                  />
                </div>
                <div className="grid grid-cols-[1fr_auto] gap-2 sm:col-span-2">
                  <InputPadrao
                    rotulo="CC *"
                    value={form.conta}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, conta: e.target.value.replace(/\D/g, '') }))
                    }
                    maxLength={12}
                    inputMode="numeric"
                  />
                  <InputPadrao
                    rotulo="Dígito conta *"
                    value={form.digitoConta}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        digitoConta: e.target.value.slice(0, 1).toUpperCase(),
                      }))
                    }
                    maxLength={1}
                    className="w-20"
                  />
                </div>
                <InputPadrao
                  rotulo="Limite de cheque especial"
                  value={form.limiteChequeEspecial}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, limiteChequeEspecial: e.target.value }))
                  }
                  placeholder="0,00"
                />
              </>
            )}
            <div className="flex items-end gap-3 pb-1">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.ativo}
                  onChange={(e) => setForm((f) => ({ ...f, ativo: e.target.checked }))}
                  className="h-4 w-4 rounded border-input accent-primary"
                />
                Ativo
              </label>
            </div>
            <div className="sm:col-span-2 flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={fecharForm}>
                Cancelar
              </Button>
              <BotaoPrimario
                type="button"
                disabled={salvando || !podeSalvar}
                onClick={() => void salvar()}
              >
                {salvando ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Salvando...
                  </>
                ) : (
                  'Salvar'
                )}
              </BotaoPrimario>
            </div>
          </div>
        )}

        {mensagem && <p className="text-sm text-green-700 dark:text-green-400">{mensagem}</p>}
        {erro && <p className="text-sm text-destructive">{erro}</p>}

        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-muted/50">
              <tr className="border-b border-border text-left">
                <th className="px-4 py-3 font-medium">Nome</th>
                <th className="px-4 py-3 font-medium">Tipo</th>
                <th className="px-4 py-3 font-medium">Banco</th>
                <th className="px-4 py-3 font-medium">Agência</th>
                <th className="px-4 py-3 font-medium">CC</th>
                <th className="px-4 py-3 font-medium">Limite</th>
                <th className="px-4 py-3 font-medium">Situação</th>
                <th className="px-4 py-3 font-medium">Ações</th>
              </tr>
            </thead>
            <tbody>
              {carregando ? (
                <LinhasSkeletonTabela colunas={8} linhas={4} />
              ) : lista.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-6 text-center text-muted-foreground">
                    Nenhuma conta cadastrada.
                  </td>
                </tr>
              ) : (
                lista.map((item) => (
                  <tr key={item.id} className="border-b border-border last:border-0">
                    <td className="px-4 py-3 font-medium">
                      {item.nome}
                      {item.id === contaPixGravada && (
                        <span className="ml-2 rounded border border-border px-1.5 py-0.5 text-xs font-normal text-muted-foreground">Recebe o Pix</span>
                      )}
                    </td>
                    <td className="px-4 py-3">{rotuloTipoConta(item.tipo)}</td>
                    <td className="px-4 py-3">
                      {item.tipo === 'caixa' ? '—' : rotuloBancoParametro(item.banco)}
                    </td>
                    <td className="px-4 py-3">
                      {item.tipo === 'caixa'
                        ? '—'
                        : formatarAgenciaExibicao(item.agencia, item.digitoAgencia)}
                    </td>
                    <td className="px-4 py-3">
                      {item.tipo === 'caixa'
                        ? '—'
                        : formatarContaExibicao(item.conta, item.digitoConta)}
                    </td>
                    <td className="px-4 py-3">
                      {item.limiteChequeEspecial != null
                        ? formatarMoedaBr(item.limiteChequeEspecial)
                        : '—'}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={
                          item.ativo
                            ? 'text-green-700 dark:text-green-400'
                            : 'text-muted-foreground'
                        }
                      >
                        {item.ativo ? 'Ativo' : 'Inativo'}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-2">
                        {podeEditar && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => abrirEdicao(item)}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Editar
                          </Button>
                        )}
                        {podeEditar && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => void alternarAtivo(item)}
                          >
                            {item.ativo ? 'Desativar' : 'Ativar'}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </CardPadrao>
  )
}

