'use client'

/**
 * Busca no DF no Ponto (Semob) as linhas que passam perto da empresa e importa as escolhidas
 * para "Linhas e tarifas", já com a tarifa. Fica na tela Pessoas › Vale-transporte.
 */
import { FormEvent, useMemo, useState } from 'react'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, Th, mensagemDeErroApi } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import { interpretarCoordenadas, linkGoogleMaps } from '@/lib/frete'
import { formatarMoeda } from '@/lib/rh/folha'
import type { LinhaDf } from '@/lib/rh/linhas-df'
import type { ConfigValeTransporte } from '@/lib/rh/vale-transporte'

type Local = { latitude: number; longitude: number; descricao: string; origem: 'vale-transporte' | 'frete' }
type Resultado = { local: Local; raio: number; linhas: LinhaDf[]; jaCadastradas: string[] }

const RAIOS = [300, 500, 800, 1000, 1500]
const coordenadas = (l: { latitude: number; longitude: number }) => `${l.latitude.toFixed(6)}, ${l.longitude.toFixed(6)}`

export function ImportarLinhasDf({ config, aoMudar }: { config: ConfigValeTransporte; aoMudar: (texto: string) => void }) {
  const [raio, setRaio] = useState(500)
  const [resultado, setResultado] = useState<Resultado | null>(null)
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set())
  const [filtro, setFiltro] = useState('')
  const [buscando, setBuscando] = useState(false)
  const [importando, setImportando] = useState(false)
  const [erro, setErro] = useState('')
  const [textoLocal, setTextoLocal] = useState(config.localEmpresa ? coordenadas(config.localEmpresa) : '')
  const [salvandoLocal, setSalvandoLocal] = useState(false)

  async function buscar() {
    setBuscando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.post<Resultado>('/vale-transporte/linhas-df', { raio })
      setResultado(data)
      setMarcadas(new Set())
      setFiltro('')
    } catch (e) {
      setResultado(null)
      setErro(mensagemDeErroApi(e, 'Não foi possível buscar as linhas.'))
    } finally {
      setBuscando(false)
    }
  }

  async function salvarLocal(e: FormEvent, limpar = false) {
    e.preventDefault()
    const ponto = limpar ? null : interpretarCoordenadas(textoLocal)
    if (!limpar && !ponto) return setErro('Coordenadas inválidas. No Google Maps, clique com o botão direito no local da empresa e copie os números (ex.: -15.8338, -48.0563).')
    setSalvandoLocal(true)
    setErro('')
    try {
      await clienteHttp.put('/vale-transporte/config', { localEmpresa: ponto ? { ...ponto, descricao: 'Local da empresa (vale-transporte)' } : null })
      if (limpar) setTextoLocal('')
      setResultado(null)
      aoMudar(limpar ? 'A busca de linhas volta a usar o ponto de saída do frete.' : 'Local da empresa salvo. Clique em “Buscar linhas perto da empresa”.')
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível salvar o local.'))
    } finally {
      setSalvandoLocal(false)
    }
  }

  const termo = filtro.trim().toLowerCase()
  const ja = useMemo(() => new Set(resultado?.jaCadastradas ?? []), [resultado])
  const visiveis = (resultado?.linhas ?? []).filter((l) => !termo || `${l.numero} ${l.nome} ${l.faixa}`.toLowerCase().includes(termo))
  // Sem tarifa no DF no Ponto: não dá para importar (cadastre à mão com o valor).
  const escolhiveis = visiveis.filter((l) => !ja.has(l.numero) && l.tarifa > 0)

  async function importar() {
    if (!resultado || !marcadas.size) return
    setImportando(true)
    setErro('')
    try {
      const linhas = resultado.linhas.filter((l) => marcadas.has(l.numero)).map(({ numero, nome, tarifa }) => ({ numero, nome, tarifa }))
      const { data } = await clienteHttp.post<{ importadas: number; ignoradas: number }>('/vale-transporte/importar-linhas-df', { linhas })
      setResultado({ ...resultado, jaCadastradas: [...resultado.jaCadastradas, ...linhas.map((l) => l.numero)] })
      setMarcadas(new Set())
      aoMudar(`${data.importadas} linha(s) importada(s) do DF no Ponto${data.ignoradas ? ` (${data.ignoradas} já estavam cadastradas)` : ''}.`)
    } catch (e) {
      setErro(mensagemDeErroApi(e, 'Não foi possível importar as linhas.'))
    } finally {
      setImportando(false)
    }
  }

  return (
    <section aria-labelledby="titulo-importar-df" className="space-y-3 rounded-md border border-border p-4">
      <div className="space-y-1">
        <h3 id="titulo-importar-df" className="text-sm font-semibold">
          Buscar linhas do DF no Ponto
        </h3>
        <p className="text-xs text-muted-foreground">
          Traz da Semob (a mesma base do app DF no Ponto) só as linhas de ônibus que passam perto da empresa, já com a tarifa. Você escolhe quais importar.
          As linhas importadas ficam no sistema mesmo que o DF no Ponto saia do ar; se a tarifa mudar, ajuste na linha.
        </p>
      </div>
      {erro && <Aviso tipo="erro">{erro}</Aviso>}

      <form onSubmit={(e) => void salvarLocal(e)} noValidate className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label htmlFor="vt-local-empresa" className="text-sm font-medium">
            Local da empresa (coordenadas do Google Maps)
          </label>
          <input
            id="vt-local-empresa"
            name="vt-local-empresa"
            className={classesCampo + ' w-72 max-w-full'}
            placeholder="Vazio = ponto de saída do frete"
            value={textoLocal}
            onChange={(e) => setTextoLocal(e.target.value)}
          />
        </div>
        <Button type="submit" variant="outline" name="salvar-local-empresa-vt" disabled={salvandoLocal || !textoLocal.trim()}>
          {salvandoLocal ? 'Salvando...' : 'Salvar local'}
        </Button>
        {config.localEmpresa && (
          <Button type="button" variant="outline" name="usar-ponto-frete-vt" disabled={salvandoLocal} onClick={(e) => void salvarLocal(e as unknown as FormEvent, true)}>
            Usar o ponto do frete
          </Button>
        )}
      </form>
      <p className="text-xs text-muted-foreground">
        {config.localEmpresa
          ? `Usando o local salvo aqui: ${coordenadas(config.localEmpresa)}.`
          : 'Sem local salvo aqui: usa o ponto de saída do frete (Configurações › Logística › Veículos e frete).'}{' '}
        No Google Maps, clique com o botão direito no local e clique nos números para copiar.
      </p>

      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label htmlFor="vt-raio-busca" className="text-sm font-medium">
            Distância máxima da empresa
          </label>
          <select id="vt-raio-busca" name="vt-raio-busca" className={classesCampo} value={raio} onChange={(e) => setRaio(Number(e.target.value))}>
            {RAIOS.map((r) => (
              <option key={r} value={r}>
                até {r} m
              </option>
            ))}
          </select>
        </div>
        <BotaoPrimario type="button" name="buscar-linhas-df" onClick={() => void buscar()} disabled={buscando}>
          {buscando ? 'Buscando no DF no Ponto...' : 'Buscar linhas perto da empresa'}
        </BotaoPrimario>
      </div>

      {resultado && (
        <div className="space-y-3">
          <p className="text-sm" role="status">
            <strong>{resultado.linhas.length}</strong> linha(s) passam a até {resultado.raio} m de{' '}
            {resultado.local.origem === 'frete' ? 'o ponto de saída do frete' : 'o local salvo'} ({coordenadas(resultado.local)}){' '}
            <a className="text-primary underline" href={linkGoogleMaps(resultado.local)} target="_blank" rel="noreferrer">
              conferir no mapa
            </a>
            .
          </p>
          {resultado.linhas.length > 0 && (
            <>
              <div className="flex flex-wrap items-end gap-3">
                <div className="space-y-1">
                  <label htmlFor="vt-filtro-df" className="text-sm font-medium">
                    Filtrar (número, nome ou faixa)
                  </label>
                  <input id="vt-filtro-df" name="vt-filtro-df" className={classesCampo + ' w-72 max-w-full'} value={filtro} placeholder="Ex.: Gama, 0.110" onChange={(e) => setFiltro(e.target.value)} />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  name="marcar-todas-df"
                  disabled={!escolhiveis.length}
                  onClick={() => setMarcadas(new Set([...marcadas, ...escolhiveis.map((l) => l.numero)]))}
                >
                  Marcar as {escolhiveis.length} da lista
                </Button>
                <Button type="button" variant="outline" name="desmarcar-todas-df" disabled={!marcadas.size} onClick={() => setMarcadas(new Set())}>
                  Desmarcar todas
                </Button>
              </div>
              <div className="max-h-[28rem] overflow-auto rounded-md border border-border">
                <table className="w-full min-w-[760px] text-sm">
                  <caption className="sr-only">Linhas do DF no Ponto perto da empresa</caption>
                  <thead className="sticky top-0 bg-muted">
                    <tr className="border-b border-border">
                      <Th className="w-10">
                        <span className="sr-only">Importar</span>
                      </Th>
                      <Th>Linha</Th>
                      <Th>Nome</Th>
                      <Th>Faixa</Th>
                      <Th className="text-right">Tarifa</Th>
                      <Th className="text-right">Distância</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {visiveis.map((l) => {
                      const cadastrada = ja.has(l.numero)
                      const id = `df-${l.numero.replace(/\W/g, '-')}`
                      return (
                        <tr key={l.numero} className="border-b border-border/60 last:border-0">
                          <td className="px-2 py-2">
                            <input
                              id={id}
                              name="importar-linha-df"
                              value={l.numero}
                              type="checkbox"
                              className="size-4"
                              disabled={cadastrada || !(l.tarifa > 0)}
                              checked={cadastrada || marcadas.has(l.numero)}
                              onChange={(e) => {
                                const novas = new Set(marcadas)
                                if (e.target.checked) novas.add(l.numero)
                                else novas.delete(l.numero)
                                setMarcadas(novas)
                              }}
                            />
                          </td>
                          <td className="px-2 py-2 font-medium">
                            <label htmlFor={id} className="cursor-pointer">
                              {l.numero}
                            </label>
                            {cadastrada && <span className="block text-xs text-muted-foreground">já cadastrada</span>}
                            {!cadastrada && !(l.tarifa > 0) && <span className="block text-xs text-destructive">sem tarifa: cadastre à mão</span>}
                          </td>
                          <td className="px-2 py-2">{l.nome}</td>
                          <td className="px-2 py-2 text-muted-foreground">{l.faixa}</td>
                          <td className="px-2 py-2 text-right tabular-nums">{l.tarifa ? formatarMoeda(l.tarifa) : 'sem tarifa'}</td>
                          <td className="px-2 py-2 text-right tabular-nums">{l.distanciaM} m</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <BotaoPrimario type="button" name="importar-linhas-df" onClick={() => void importar()} disabled={importando || !marcadas.size}>
                {importando ? 'Importando...' : marcadas.size ? `Importar ${marcadas.size} linha(s)` : 'Marque as linhas para importar'}
              </BotaoPrimario>
            </>
          )}
        </div>
      )}
    </section>
  )
}
