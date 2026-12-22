'use client'

/** Parâmetros da busca de CT-e, dentro do quadro dela no Buscador de NF: liga, quando buscar e até quando. */
import { useState } from 'react'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { InputPadrao } from '@/components/ui/input-padrao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'

export type ConfigCte = { ligada: boolean; desde: string; soComNota: boolean; usarLimite: boolean; diasLimite: number; intervaloMinutos: number }

const CLASSES_OPCAO = 'flex cursor-pointer items-start gap-3 rounded-md border border-border p-3 text-sm'

function Opcao({ id, titulo, marcada, desativada, aoMudar, children }: { id: string; titulo: string; marcada: boolean; desativada: boolean; aoMudar: (v: boolean) => void; children: string }) {
  return (
    <label htmlFor={id} className={CLASSES_OPCAO}>
      <input type="checkbox" id={id} name={id} className="mt-0.5 size-5 shrink-0" checked={marcada} disabled={desativada} aria-label={titulo} aria-describedby={`${id}-explicacao`} onChange={(e) => aoMudar(e.target.checked)} />
      <span>
        <span className="font-medium">
          {titulo}: {marcada ? 'ativado' : 'desativado'}
        </span>
        <span id={`${id}-explicacao`} className="block text-muted-foreground">
          {children}
        </span>
      </span>
    </label>
  )
}

export function ParametrosCte<T extends ConfigCte>({ dados, aoSalvar }: { dados: T; aoSalvar: (novos: T) => void }) {
  // A tela se atualiza sozinha: o que a pessoa está mudando fica aqui até salvar.
  const [config, setConfig] = useState<ConfigCte>(dados)
  const [dias, setDias] = useState(String(dados.diasLimite))
  const [salvando, setSalvando] = useState(false)
  const [mensagem, setMensagem] = useState<{ texto: string; erro: boolean } | null>(null)

  const mudar = (parte: Partial<ConfigCte>) => setConfig((c) => ({ ...c, ...parte }))
  const intervalo = config.intervaloMinutos

  async function salvar() {
    setSalvando(true)
    setMensagem(null)
    try {
      const { ligada, desde, soComNota, usarLimite } = config
      const { data } = await clienteHttp.post<T & { mensagem: string }>('/focus-nfe/recebidas/ctes', { ligada, desde, soComNota, usarLimite, diasLimite: dias.trim() === '' ? null : Number(dias) })
      setConfig(data)
      setDias(String(data.diasLimite))
      aoSalvar(data)
      setMensagem({ texto: `Parâmetros salvos. ${data.mensagem}`, erro: false })
    } catch (e) {
      setMensagem({ texto: extrairMensagemApi(e, 'Não foi possível salvar os parâmetros do CT-e.'), erro: true })
    } finally {
      setSalvando(false)
    }
  }

  return (
    <section aria-labelledby="titulo-parametros-cte" className="space-y-4">
      <h3 id="titulo-parametros-cte" className="text-base font-semibold">
        Parâmetros da busca de CT-e
      </h3>
      <Opcao id="cte-busca-automatica" titulo="Buscar CT-e automaticamente" marcada={config.ligada} desativada={salvando} aoMudar={(ligada) => mudar({ ligada })}>
        Ativado: o sistema busca, vincula à nota e, depois da entrada da mercadoria, lança o frete no custo e no contas a pagar. Desativado: nada é buscado nem lançado.
      </Opcao>
      <Opcao id="cte-so-com-nota" titulo="Buscar só quando houver nota sem CT-e" marcada={config.soComNota} desativada={salvando || !config.ligada} aoMudar={(soComNota) => mudar({ soComNota })}>
        {`Ativado: busca a cada ${intervalo} minutos só enquanto houver nota com frete pago pelo destinatário sem CT-e, e para quando todos forem encontrados. Desativado: busca a cada ${intervalo} minutos o tempo todo, o que também mostra cancelamentos e trocas de CT-e já encontrados.`}
      </Opcao>
      <Opcao id="cte-usar-limite" titulo="Parar depois de um limite de dias" marcada={config.usarLimite} desativada={salvando || !config.ligada || !config.soComNota} aoMudar={(usarLimite) => mudar({ usarLimite })}>
        Ativado: passado o limite, a nota deixa de ser procurada e aparece como nota sem CT-e na lista abaixo. Desativado: procura até encontrar.
      </Opcao>
      <InputPadrao
        rotulo="Limite de dias para buscar o CT-e de cada nota (de 1 a 180, contados da emissão)"
        id="cte-dias-limite"
        name="cte-dias-limite"
        type="number"
        inputMode="numeric"
        min={1}
        max={180}
        step={1}
        value={dias}
        onChange={(e) => setDias(e.target.value)}
        disabled={salvando || !config.ligada || !config.soComNota || !config.usarLimite}
      />
      <InputPadrao rotulo="Buscar CT-e com emissão a partir de" id="cte-desde" name="cte-desde" type="date" value={config.desde ?? ''} onChange={(e) => mudar({ desde: e.target.value })} disabled={salvando} />
      <BotaoPrimario type="button" name="salvar-parametros-cte" onClick={() => void salvar()} disabled={salvando}>
        {salvando ? 'Conferindo na Focus…' : 'Salvar parâmetros do CT-e'}
      </BotaoPrimario>
      {mensagem && (
        <p id="parametros-cte-resultado" role={mensagem.erro ? 'alert' : 'status'} className={mensagem.erro ? 'text-sm text-destructive' : 'text-sm text-primary'}>
          {mensagem.texto}
        </p>
      )}
    </section>
  )
}