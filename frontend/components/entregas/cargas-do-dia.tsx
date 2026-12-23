'use client'

/**
 * Pedidos › Cargas: as cargas que o sistema montou, com o andamento de cada uma. Mudar ordem,
 * veículo ou motorista é exceção; registrar pelo motorista, só quando o celular dele falha.
 */
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, dataBr, mensagemDeErroApi } from '@/components/pessoas/comum'
import { CARGA_NA_LOJA, ROTULO_STATUS_CARGA, ROTULO_TURNO } from '@/lib/cargas'
import type { CargaNaTela } from '@/lib/servidor/cargas'
import { clienteHttp } from '@/services/api'

type Resposta = { cargas: CargaNaTela[]; veiculos: { id: string; placa: string; tipoNome: string }[]; motoristas: { id: string; nome: string }[] }
const kg = (n: number) => `${n.toLocaleString('pt-BR')} kg`
const RESULTADO = { pendente: '', entregue: 'Entregue', nao_entregue: 'Não entregue' } as const

export function CargasDoDia() {
  const [dados, setDados] = useState<Resposta | null>(null)
  const [erroCarga, setErroCarga] = useState('')
  const [erroAcao, setErro] = useState('')
  const erro = erroAcao || erroCarga
  const [mensagem, setMensagem] = useState('')
  const [ocupado, setOcupado] = useState(false)

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<Resposta>('/cargas')
      setDados(data)
      setErroCarga('')
    } catch (e) {
      setErroCarga(mensagemDeErroApi(e, 'Não foi possível carregar as cargas.'))
    }
  }, [])

  useEffect(() => {
    void carregar()
    const t = setInterval(() => void carregar(), 20_000)
    return () => clearInterval(t)
  }, [carregar])

  async function executar(acao: () => Promise<string>) {
    setOcupado(true)
    setErro('')
    setMensagem('')
    try {
      setMensagem(await acao())
    } catch (e) {
      setErro(mensagemDeErroApi(e, 'Não foi possível mudar a carga.'))
    } finally {
      await carregar()
      setOcupado(false)
    }
  }

  const mudar = (c: CargaNaTela, corpo: object, ok: string) =>
    void executar(async () => {
      await clienteHttp.put(`/cargas/${c.id}`, corpo)
      return ok
    })

  function mover(c: CargaNaTela, i: number, passo: -1 | 1) {
    const ordem = c.paradas.map((p) => p.pedidoId)
    ;[ordem[i], ordem[i + passo]] = [ordem[i + passo], ordem[i]]
    mudar(c, { ordem }, `Ordem da carga nº ${c.numero} mudada.`)
  }

  return (
    <div className="space-y-4">
      {mensagem ? <Aviso tipo="sucesso">{mensagem}</Aviso> : null}
      {erro ? <Aviso tipo="erro">{erro}</Aviso> : null}
      {!dados && !erro ? <p className="text-sm text-muted-foreground">Carregando…</p> : null}
      {dados && !dados.cargas.length ? (
        <p className="rounded-md border border-border bg-card px-3 py-6 text-center text-sm text-muted-foreground">
          Nenhuma carga agora. O sistema monta as cargas quando a separação das entregas do dia começa.
        </p>
      ) : null}
      {dados?.cargas.map((c) => {
        const naLoja = CARGA_NA_LOJA.includes(c.status)
        return (
          <CardPadrao
            key={c.id}
            titulo={`Carga nº ${c.numero}: ${ROTULO_STATUS_CARGA[c.status]}`}
            descricao={[
              `${dataBr(c.data)}${c.turno ? `, ${ROTULO_TURNO[c.turno].toLowerCase()}` : ''}`,
              `${c.paradas.length} entrega(s)`,
              c.veiculo?.capacidadeKg ? `${kg(c.pesoKg)} de ${kg(c.veiculo.capacidadeKg)}` : kg(c.pesoKg),
              c.conferirVolumes ? `${c.volumesLidos} de ${c.volumes} volume(s) conferido(s)` : `${c.volumes} volume(s)`,
            ].join(' · ')}
          >
            <div className="space-y-3">
              {c.espera ? <p className="text-sm font-medium text-amber-700 dark:text-amber-400">{c.espera}</p> : null}
              {c.aviso ? <p className="text-sm font-medium text-destructive">{c.aviso}</p> : null}
              {c.pronta && c.status === 'montada' ? <p className="text-sm">Pronta para carregar: o sistema está chamando quem carrega.</p> : null}
              {c.carregadorNome && c.status === 'carregando' ? <p className="text-sm">Carregando: {c.carregadorNome}.</p> : null}
              <div className="grid gap-3 sm:grid-cols-2 lg:max-w-2xl">
                <div className="space-y-1">
                  <label htmlFor={`carga-veiculo-${c.numero}`} className="block text-sm font-medium">
                    Veículo
                  </label>
                  <select
                    id={`carga-veiculo-${c.numero}`}
                    name={`carga-veiculo-${c.numero}`}
                    className={classesCampo}
                    disabled={!naLoja || ocupado}
                    value={c.veiculo?.id ?? ''}
                    onChange={(e) => mudar(c, { veiculoId: e.target.value || null }, `Veículo da carga nº ${c.numero} trocado.`)}
                  >
                    <option value="">{dados.veiculos.length ? 'Sem veículo' : 'Nenhum veículo cadastrado'}</option>
                    {c.veiculo && !dados.veiculos.some((v) => v.id === c.veiculo!.id) ? <option value={c.veiculo.id}>{c.veiculo.placa}</option> : null}
                    {dados.veiculos.map((v) => (
                      <option key={v.id} value={v.id}>
                        {[v.tipoNome, v.placa].filter(Boolean).join(' ')}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor={`carga-motorista-${c.numero}`} className="block text-sm font-medium">
                    Motorista
                  </label>
                  <select
                    id={`carga-motorista-${c.numero}`}
                    name={`carga-motorista-${c.numero}`}
                    className={classesCampo}
                    disabled={!naLoja || ocupado}
                    value={c.motoristaId ?? ''}
                    onChange={(e) => mudar(c, { motoristaId: e.target.value || null }, `Motorista da carga nº ${c.numero} trocado.`)}
                  >
                    <option value="">O sistema chama quem estiver livre</option>
                    {c.motoristaId && !dados.motoristas.some((m) => m.id === c.motoristaId) ? <option value={c.motoristaId}>{c.motoristaNome}</option> : null}
                    {dados.motoristas.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.nome}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <ol className="divide-y divide-border rounded-md border border-border">
                {c.paradas.map((p, i) => (
                  <li key={p.pedidoId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium">
                        {i + 1}. {p.nome} · {p.clienteNome}
                      </p>
                      <p className="text-muted-foreground">
                        {[p.bairro, p.cidade].filter(Boolean).join(', ') || 'Sem endereço no pedido'} · {c.conferirVolumes && naLoja ? `${p.lidos} de ${p.volumes}` : p.volumes} volume(s)
                      </p>
                      {p.status !== 'pendente' ? (
                        <p className={p.status === 'entregue' ? 'font-medium text-emerald-700 dark:text-emerald-400' : 'font-medium text-destructive'}>
                          {RESULTADO[p.status]}
                          {p.motivo ? `: ${p.motivo}` : ''}
                        </p>
                      ) : null}
                    </div>
                    {naLoja ? (
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" size="sm" variant="outline" disabled={ocupado || i === 0} aria-label={`Entregar o ${p.nome} mais cedo`} onClick={() => mover(c, i, -1)}>
                          Subir
                        </Button>
                        <Button type="button" size="sm" variant="outline" disabled={ocupado || i === c.paradas.length - 1} aria-label={`Entregar o ${p.nome} mais tarde`} onClick={() => mover(c, i, 1)}>
                          Descer
                        </Button>
                        {c.paradas.length > 1 ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={ocupado}
                            aria-label={`Tirar o ${p.nome} da carga`}
                            onClick={() =>
                              void executar(async () => {
                                await clienteHttp.post(`/cargas/${c.id}/tirar`, { pedidoId: p.pedidoId })
                                return `O ${p.nome} saiu da carga nº ${c.numero} e vai em outra.`
                              })
                            }
                          >
                            Tirar da carga
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ol>
              {c.status === 'carregada' && c.motoristaId ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={ocupado}
                    onClick={() =>
                      void executar(async () => {
                        const { data } = await clienteHttp.post<{ avisos: string[] }>(`/cargas/${c.id}/sair`)
                        return [`A carga nº ${c.numero} saiu. Estoque baixado.`, ...data.avisos].join(' ')
                      })
                    }
                  >
                    Registrar a saída por {c.motoristaNome}
                  </Button>
                  <span className="text-sm text-muted-foreground">O motorista faz isso no celular dele. Use só se o celular falhar.</span>
                </div>
              ) : null}
              {c.status === 'na_rua' && c.paradas.every((p) => p.status !== 'pendente') ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={ocupado}
                  onClick={() =>
                    void executar(async () => {
                      await clienteHttp.post(`/cargas/${c.id}/voltei`)
                      return `Carga nº ${c.numero} encerrada.`
                    })
                  }
                >
                  O veículo voltou
                </Button>
              ) : null}
            </div>
          </CardPadrao>
        )
      })}
    </div>
  )
}
