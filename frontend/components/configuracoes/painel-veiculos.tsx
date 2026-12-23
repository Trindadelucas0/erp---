'use client'

/** Configurações › Logística › Veículos e frete: os veículos da empresa, com placa e motorista de costume. */
import { FormEvent, useCallback, useEffect, useState } from 'react'
import { ModalConfirmacao } from '@/components/compartilhado/modal-confirmacao'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { numeroOpcional, textoDoNumero } from '@/lib/numero-brasileiro'
import { clienteHttp } from '@/services/api'

type Veiculo = { id: string; placa: string; tipoVeiculoId: string | null; tipoNome: string; motoristaId: string | null; capacidadeKg: number; ativo: boolean }
type Resposta = {
  veiculos: Veiculo[]
  /** Capacidade digitada no veículo (vazia = a do tipo). */
  capacidades: { id: string; capacidadeKg: number | null }[]
  motoristas: { id: string; nome: string }[]
  tipos: { id: string; nome: string; pesoMaximoKg: number }[]
}
type Form = { id: string | null; placa: string; tipoVeiculoId: string; motoristaId: string; capacidadeKg: string; ativo: boolean }
const VAZIO: Form = { id: null, placa: '', tipoVeiculoId: '', motoristaId: '', capacidadeKg: '', ativo: true }
const kg = (n: number) => (n ? `${n.toLocaleString('pt-BR')} kg` : 'Sem limite')

/** `versao` muda quando um tipo de veículo é salvo logo abaixo: a lista de tipos daqui se atualiza. */
export function PainelVeiculos({ podeAlterar, versao = 0 }: { podeAlterar: boolean; versao?: number }) {
  const [dados, setDados] = useState<Resposta | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [excluindo, setExcluindo] = useState<Veiculo | null>(null)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [salvando, setSalvando] = useState(false)

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<Resposta>('/veiculos')
      setDados(data)
      setErro('')
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível carregar os veículos.'))
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar, versao])

  async function executar(acao: () => Promise<unknown>, ok: string) {
    setSalvando(true)
    setErro('')
    setMensagem('')
    try {
      await acao()
      setForm(null)
      await carregar()
      setMensagem(ok)
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível salvar o veículo.'))
    } finally {
      setSalvando(false)
    }
  }

  function salvar(e: FormEvent) {
    e.preventDefault()
    if (!form) return
    const { id, ...resto } = form
    const capacidade = numeroOpcional(form.capacidadeKg)
    if (capacidade != null && !(capacidade > 0)) return setErro('Capacidade inválida. Escreva só o número de quilos, por exemplo 1500.')
    const corpo = { ...resto, motoristaId: form.motoristaId || null, capacidadeKg: capacidade }
    void executar(() => (id ? clienteHttp.put(`/veiculos/${id}`, corpo) : clienteHttp.post('/veiculos', corpo)), 'Veículo salvo. As próximas cargas já contam com ele.')
  }

  const nomeMotorista = (id: string | null) => dados?.motoristas.find((m) => m.id === id)?.nome ?? (id ? 'Sem a função Entrega' : 'Quem estiver livre')

  return (
    <CardPadrao
      titulo="Veículos da empresa"
      descricao="O sistema enche cada veículo pela capacidade ao montar as cargas do dia e chama o motorista dele."
      acoes={
        podeAlterar && !form ? (
          <BotaoPrimario type="button" disabled={!dados} onClick={() => setForm(VAZIO)}>
            Cadastrar veículo
          </BotaoPrimario>
        ) : undefined
      }
    >
      <div className="space-y-4">
        {erro ? (
          <p role="alert" className="text-sm text-destructive">
            {erro}
          </p>
        ) : null}
        {mensagem ? (
          <p role="status" className="text-sm text-emerald-700">
            {mensagem}
          </p>
        ) : null}
        {form && dados ? (
          <form onSubmit={salvar} className="grid gap-3 rounded-md border-2 border-border p-3 sm:grid-cols-2 lg:grid-cols-4" aria-label={form.id ? 'Alterar veículo' : 'Novo veículo'}>
            <div className="space-y-1">
              <label htmlFor="veiculo-placa" className="block text-sm font-medium">
                Placa
              </label>
              <input id="veiculo-placa" name="veiculo-placa" className={classesCampo} maxLength={8} placeholder="ABC1D23" value={form.placa} onChange={(e) => setForm({ ...form, placa: e.target.value.toUpperCase() })} />
            </div>
            <div className="space-y-1">
              <label htmlFor="veiculo-tipo" className="block text-sm font-medium">
                Tipo
              </label>
              <select id="veiculo-tipo" name="veiculo-tipo" className={classesCampo} value={form.tipoVeiculoId} onChange={(e) => setForm({ ...form, tipoVeiculoId: e.target.value })}>
                <option value="">Escolha…</option>
                {dados.tipos.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.nome} ({kg(t.pesoMaximoKg)})
                  </option>
                ))}
              </select>
              {!dados.tipos.length ? <p className="text-xs text-destructive">Cadastre antes um tipo de veículo, logo abaixo.</p> : null}
            </div>
            <div className="space-y-1">
              <label htmlFor="veiculo-motorista" className="block text-sm font-medium">
                Motorista de costume
              </label>
              <select id="veiculo-motorista" name="veiculo-motorista" className={classesCampo} value={form.motoristaId} onChange={(e) => setForm({ ...form, motoristaId: e.target.value })}>
                <option value="">Quem estiver livre</option>
                {dados.motoristas.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.nome}
                  </option>
                ))}
              </select>
              {!dados.motoristas.length ? <p className="text-xs text-muted-foreground">Ninguém tem a função Entrega no cargo ainda.</p> : null}
            </div>
            <div className="space-y-1">
              <label htmlFor="veiculo-capacidade" className="block text-sm font-medium">
                Capacidade (kg)
              </label>
              <input id="veiculo-capacidade" name="veiculo-capacidade" inputMode="numeric" className={classesCampo} placeholder="Vazio: a do tipo" value={form.capacidadeKg} onChange={(e) => setForm({ ...form, capacidadeKg: e.target.value })} />
            </div>
            <div className="flex items-center gap-2 sm:col-span-2 lg:col-span-4">
              <input id="veiculo-ativo" name="veiculo-ativo" type="checkbox" className="size-5" checked={form.ativo} onChange={(e) => setForm({ ...form, ativo: e.target.checked })} />
              <label htmlFor="veiculo-ativo" className="text-sm font-medium">
                Em uso (entra nas cargas)
              </label>
            </div>
            <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-4">
              <BotaoPrimario type="submit" disabled={salvando || !form.placa || !form.tipoVeiculoId}>
                {salvando ? 'Salvando...' : 'Salvar veículo'}
              </BotaoPrimario>
              <Button type="button" variant="outline" onClick={() => setForm(null)}>
                Cancelar
              </Button>
            </div>
          </form>
        ) : null}
        {!dados && !erro ? <p className="text-sm text-muted-foreground">Carregando…</p> : null}
        {dados && !dados.veiculos.length ? <p className="text-sm text-muted-foreground">Nenhum veículo cadastrado. Sem veículo, o sistema junta as entregas do período numa carga só.</p> : null}
        {dados?.veiculos.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm">
              <caption className="sr-only">Veículos da empresa</caption>
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="px-2 py-2">Placa</th>
                  <th className="px-2 py-2">Tipo</th>
                  <th className="px-2 py-2">Capacidade</th>
                  <th className="px-2 py-2">Motorista de costume</th>
                  <th className="px-2 py-2">Situação</th>
                  <th className="px-2 py-2">Ações</th>
                </tr>
              </thead>
              <tbody>
                {dados.veiculos.map((v) => (
                  <tr key={v.id} className="border-b border-border last:border-0">
                    <td className="px-2 py-2 font-medium">{v.placa}</td>
                    <td className="px-2 py-2">{v.tipoNome || '—'}</td>
                    <td className="px-2 py-2">{kg(v.capacidadeKg)}</td>
                    <td className="px-2 py-2">{nomeMotorista(v.motoristaId)}</td>
                    <td className="px-2 py-2">{v.ativo ? 'Em uso' : 'Parado'}</td>
                    <td className="px-2 py-2">
                      {podeAlterar ? (
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            aria-label={`Alterar o veículo ${v.placa}`}
                            onClick={() => {
                              const propria = dados.capacidades.find((c) => c.id === v.id)?.capacidadeKg
                              setMensagem('')
                              setForm({ id: v.id, placa: v.placa, tipoVeiculoId: v.tipoVeiculoId ?? '', motoristaId: v.motoristaId ?? '', capacidadeKg: propria ? textoDoNumero(propria) : '', ativo: v.ativo })
                            }}
                          >
                            Alterar
                          </Button>
                          <Button type="button" size="sm" variant="outline" aria-label={`Excluir o veículo ${v.placa}`} onClick={() => setExcluindo(v)}>
                            Excluir
                          </Button>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
      <ModalConfirmacao
        aberto={!!excluindo}
        aoCancelar={() => setExcluindo(null)}
        aoConfirmar={() => {
          const v = excluindo
          setExcluindo(null)
          if (v) void executar(() => clienteHttp.delete(`/veiculos/${v.id}`), `Veículo ${v.placa} excluído.`)
        }}
        titulo={`Excluir o veículo ${excluindo?.placa ?? ''}?`}
        mensagem="Ele deixa de entrar nas próximas cargas. Se só está parado por um tempo, use Alterar e desmarque “Em uso”."
        textoConfirmar="Excluir veículo"
        textoCancelar="Cancelar"
      />
    </CardPadrao>
  )
}
