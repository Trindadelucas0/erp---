'use client'

/**
 * Cadastrar endereços: à esquerda de onde até onde (ou os códigos colados); à direita, antes de gravar,
 * o que vai ser criado. A contagem vem do servidor, que é quem cria.
 */
import { useEffect, useMemo, useState } from 'react'
import { AvisoDaTela, EscolhaEmBotoes } from '@/components/estoque/pecas-estoque'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { EXEMPLO_ENDERECO_WMS, REGRAS_ENDERECO_WMS } from '@/lib/endereco-wms'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import {
  cadastroWmsProntoParaPreview,
  camposTravadosWms,
  completarCodigoNivelWms,
  corpoGerarEstruturaWms,
  juntarFaixaWms,
  mascaraCodigoNivelWms,
  PARTE_DO_CAMPO_WMS,
  resumirCadastroWms,
  rotuloNivelEstruturaWms,
  separarFaixaWms,
  type CampoListaWms,
  type FormGerarWms,
  type ItemEstruturaWms,
  type NivelEstruturaWms,
} from '@/lib/estrutura-wms'
import { LIMITE_DE_ETIQUETAS } from '@/lib/imprimir-etiquetas'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'

export type CadastroAberto = { form: FormGerarWms; origem: NivelEstruturaWms | null; caminho: string }
export type ResultadoCadastro = { criados: number; pulados: number; codigos: string[]; idsParaExpandir: string[] }
type Previa = { total: number; novos: number; existentes: number; exemplos: string[] }

const CAMPOS: { campo: CampoListaWms; ajuda: string }[] = [
  { campo: 'ruas', ajuda: '2 números' },
  { campo: 'predios', ajuda: '2 números' },
  { campo: 'niveis', ajuda: '2 números, 01 é o chão' },
  { campo: 'apartamentos', ajuda: '2 números' },
]
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

type Props = {
  inicial: CadastroAberto
  locais: ItemEstruturaWms[]
  existentes: ReadonlySet<string>
  aoCancelar: () => void
  aoCadastrar: (resultado: ResultadoCadastro, imprimir: boolean) => void
}

export function CadastroEnderecos({ inicial, locais, existentes, aoCancelar, aoCadastrar }: Props) {
  const { origem, caminho } = inicial
  const [form, setForm] = useState(inicial.form)
  const [previa, setPrevia] = useState<Previa | null>(null)
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [imprimir, setImprimir] = useState(true)

  const resumo = useMemo(() => resumirCadastroWms(form), [form])
  const travado = camposTravadosWms(origem)
  const colar = form.aba === 'colar'
  const local = form.novoDepartamento ? form.departamentoCodigo : locais.find((l) => l.id === form.departamentoId)?.codigo ?? ''

  function mudar(parte: Partial<FormGerarWms>) {
    setForm((f) => ({ ...f, ...parte }))
    setPrevia(null)
    setErro('')
  }

  useEffect(() => {
    if (!cadastroWmsProntoParaPreview(form)) return
    let valida = true
    const espera = window.setTimeout(() => {
      clienteHttp
        .post<Previa>('/estrutura-wms/gerar-preview', corpoGerarEstruturaWms(form))
        .then(({ data }) => valida && setPrevia(data))
        .catch((falha) => valida && setErro(extrairMensagemApi(falha, 'Não foi possível calcular a prévia.')))
    }, 350)
    return () => {
      valida = false
      window.clearTimeout(espera)
    }
  }, [form])

  async function cadastrar() {
    setSalvando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.post<ResultadoCadastro>('/estrutura-wms/gerar', corpoGerarEstruturaWms(form))
      aoCadastrar(data, imprimir)
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível cadastrar.'))
      setSalvando(false)
    }
  }

  const novos = previa?.novos ?? 0
  const codigos = previa?.exemplos ?? []
  const etiquetas = Math.min(novos, LIMITE_DE_ETIQUETAS)
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TituloPagina subtitulo={origem ? `Abaixo de ${rotuloNivelEstruturaWms(origem).toLowerCase()} ${caminho}` : undefined}>Cadastrar endereços</TituloPagina>
        <Button type="button" variant="outline" className="h-11" onClick={aoCancelar}>
          Voltar ao mapa
        </Button>
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_25rem]">
        <div className="min-w-0 space-y-5">
          {origem ? null : (
            <EscolhaEmBotoes
              nome="modo-cadastro"
              rotulo="Como cadastrar"
              opcoes={[
                { valor: 'campos', rotulo: 'Montar por faixa' },
                { valor: 'colar', rotulo: 'Colar códigos' },
              ]}
              valor={form.aba}
              aoMudar={(aba) => mudar({ aba })}
            />
          )}
          {colar ? (
            <div className="space-y-2">
              <label htmlFor="gerar-codigos" className="text-sm font-medium">
                Códigos, um por linha
              </label>
              <textarea
                id="gerar-codigos"
                name="gerar-codigos"
                spellCheck={false}
                disabled={salvando}
                className={cn(classesCampo, 'h-auto min-h-52 py-2 font-mono')}
                placeholder={'A-07-12-02-03\nA-07-13-01-01\nA 07 14 03 02'}
                value={form.codigos}
                onChange={(e) => mudar({ codigos: e.target.value })}
              />
              <p className="text-sm text-muted-foreground">
                Aceita <span className="font-mono">{EXEMPLO_ENDERECO_WMS}</span>, com espaços ou em colunas copiadas de planilha. Local, rua, prédio e nível que não existirem são criados.
              </p>
              {resumo.colados.erros.length ? (
                <ul role="alert" className="max-h-40 space-y-1 overflow-auto rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {resumo.colados.erros.map((e) => (
                    <li key={e.linha}>
                      Linha {e.linha} (<span className="font-mono">{e.texto}</span>): {e.erro}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : (
            <>
              {travado.departamento ? (
                <p className="text-sm">
                  Local <strong className="font-mono">{local}</strong>
                </p>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label htmlFor="gerar-local" className="text-sm font-medium">
                      Local
                    </label>
                    <select
                      id="gerar-local"
                      name="gerar-local"
                      className={classesCampo}
                      disabled={salvando}
                      value={form.novoDepartamento ? 'novo' : form.departamentoId}
                      onChange={(e) => mudar({ novoDepartamento: e.target.value === 'novo', departamentoId: e.target.value === 'novo' ? '' : e.target.value })}
                    >
                      {locais.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.nome && l.nome !== l.codigo ? `${l.codigo} (${l.nome})` : l.codigo}
                        </option>
                      ))}
                      <option value="novo">Criar um local novo</option>
                    </select>
                  </div>
                  {form.novoDepartamento ? (
                    <div className="grid grid-cols-[6rem_1fr] gap-3">
                      <div className="space-y-1.5">
                        <label htmlFor="gerar-local-codigo" className="text-sm font-medium">
                          Código
                        </label>
                        <input id="gerar-local-codigo" name="gerar-local-codigo" disabled={salvando} className={cn(classesCampo, 'font-mono')} placeholder="Ex.: C" value={form.departamentoCodigo} onChange={(e) => mudar({ departamentoCodigo: mascaraCodigoNivelWms('departamento', e.target.value) })} />
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="gerar-local-nome" className="text-sm font-medium">
                          Nome (opcional)
                        </label>
                        <input id="gerar-local-nome" name="gerar-local-nome" disabled={salvando} className={classesCampo} placeholder="Ex.: Galpão 2" value={form.departamentoNome} onChange={(e) => mudar({ departamentoNome: e.target.value })} />
                      </div>
                    </div>
                  ) : null}
                </div>
              )}
              <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
                {CAMPOS.map(({ campo, ajuda }) => (
                  <CampoFaixa
                    key={campo}
                    campo={campo}
                    ajuda={ajuda}
                    valor={form[campo]}
                    erro={form[campo] ? resumo.listas[campo].erro : ''}
                    desligado={salvando}
                    travado={campo !== 'apartamentos' && travado[campo]}
                    aoMudar={(v) => mudar({ [campo]: v })}
                  />
                ))}
              </div>
            </>
          )}
        </div>

        <section aria-labelledby="titulo-previa" aria-live="polite" className="space-y-4 rounded-lg border border-border bg-card p-4 sm:p-6">
          <div>
            <h2 id="titulo-previa" className="text-lg font-semibold">
              {previa ? (novos ? `Vão ser criados ${plural(novos, 'endereço', 'endereços')}` : 'Todos já existem') : resumo.erro || erro ? 'O que vai ser criado' : 'Calculando…'}
            </h2>
            <p className="text-sm text-muted-foreground">
              {previa ? (previa.existentes ? `${plural(previa.existentes, 'já existe e fica como está', 'já existem e ficam como estão')}.` : 'Nenhum deles existe ainda.') : resumo.erro ? resumo.erro : ''}
            </p>
          </div>
          {previa && !colar ? <DesenhoDaPrevia form={form} local={local} existentes={existentes} /> : null}
          {codigos.length ? (
            <dl className="divide-y divide-border border-t border-border text-sm">
              <div className="flex justify-between gap-3 py-2">
                <dt className="text-muted-foreground">Primeiro</dt>
                <dd className="font-mono font-semibold">{codigos[0]}</dd>
              </div>
              <div className="flex justify-between gap-3 py-2">
                <dt className="text-muted-foreground">Último</dt>
                <dd className="font-mono font-semibold">{codigos[codigos.length - 1]}</dd>
              </div>
            </dl>
          ) : null}
          {novos ? (
            <label htmlFor="gerar-imprimir" className="flex min-h-11 items-center gap-3 text-sm">
              <input id="gerar-imprimir" name="gerar-imprimir" type="checkbox" className="size-5 accent-primary" checked={imprimir} onChange={(e) => setImprimir(e.target.checked)} />
              {novos > LIMITE_DE_ETIQUETAS ? `Imprimir as ${etiquetas} primeiras etiquetas em seguida` : etiquetas === 1 ? 'Imprimir a etiqueta em seguida' : `Imprimir as ${etiquetas} etiquetas em seguida`}
            </label>
          ) : null}
          <AvisoDaTela aviso={erro ? { tipo: 'erro', texto: erro } : null} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" name="cadastrar-enderecos" className="h-11 flex-1" disabled={salvando || !novos} onClick={() => void cadastrar()}>
              {salvando ? 'Cadastrando…' : novos ? `Cadastrar ${plural(novos, 'endereço', 'endereços')}` : 'Cadastrar'}
            </Button>
            <Button type="button" variant="outline" className="h-11" disabled={salvando} onClick={aoCancelar}>
              Cancelar
            </Button>
          </div>
        </section>
      </div>
    </div>
  )
}

function CampoFaixa({ campo, ajuda, valor, erro, desligado, travado, aoMudar }: { campo: CampoListaWms; ajuda: string; valor: string; erro: string; desligado: boolean; travado: boolean; aoMudar: (valor: string) => void }) {
  const parte = PARTE_DO_CAMPO_WMS[campo]
  const { de, ate } = separarFaixaWms(valor)
  const entrada = (ponta: 'de' | 'ate', rotulo: string, atual: string) => (
    <div className="space-y-1">
      <label htmlFor={`gerar-${campo}-${ponta}`} className="text-sm">
        {rotulo}
      </label>
      <input
        id={`gerar-${campo}-${ponta}`}
        name={`gerar-${campo}-${ponta}`}
        inputMode="numeric"
        autoComplete="off"
        className={cn(classesCampo, 'font-mono')}
        disabled={desligado || travado}
        aria-invalid={!!erro}
        aria-describedby={`gerar-${campo}-ajuda`}
        value={atual}
        onChange={(e) => {
          const v = mascaraCodigoNivelWms(parte, e.target.value)
          aoMudar(ponta === 'de' ? juntarFaixaWms(v, ate) : juntarFaixaWms(de, v))
        }}
        onBlur={() => aoMudar(juntarFaixaWms(completarCodigoNivelWms(parte, de), completarCodigoNivelWms(parte, ate)))}
      />
    </div>
  )
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-sm font-semibold">
        {REGRAS_ENDERECO_WMS[parte].rotulo} <span className="font-normal text-muted-foreground">{ajuda}</span>
      </legend>
      <div className="grid grid-cols-2 gap-3">
        {entrada('de', 'De', de)}
        {travado ? null : entrada('ate', 'Até', ate)}
      </div>
      <p id={`gerar-${campo}-ajuda`} className={cn('mt-1 text-sm', erro ? 'text-destructive' : 'text-muted-foreground')}>
        {erro || (travado || ate ? '' : 'Até vazio: cria só o primeiro.')}
      </p>
    </fieldset>
  )
}

/** Desenho da primeira rua, até onde cabe; o que já existe aparece apagado e escrito. */
function DesenhoDaPrevia({ form, local, existentes }: { form: FormGerarWms; local: string; existentes: ReadonlySet<string> }) {
  const { listas } = resumirCadastroWms(form)
  const ruas = listas.ruas.valores
  const predios = listas.predios.valores.slice(0, 3)
  const niveis = listas.niveis.valores.slice(0, 5).reverse()
  const posicoes = listas.apartamentos.valores.slice(0, 3)
  const cortou = listas.predios.valores.length > 3 || listas.niveis.valores.length > 5 || listas.apartamentos.valores.length > 3
  return (
    <div className="space-y-2 text-sm">
      <p className="font-semibold">Rua {ruas[0]}</p>
      <div className="overflow-x-auto">
        <table data-sem-cartoes className="border-separate border-spacing-1">
          <thead>
            <tr>
              <td />
              {predios.map((p) => (
                <th key={p} scope="col" className="font-medium whitespace-nowrap text-muted-foreground">
                  Prédio {p}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {niveis.map((n) => (
              <tr key={n}>
                <th scope="row" className="pr-1 text-left font-normal whitespace-nowrap text-muted-foreground">
                  Nível {n}
                </th>
                {predios.map((p) => (
                  <td key={p}>
                    <span className="flex gap-1">
                      {posicoes.map((a) => {
                        const existe = existentes.has([local, ruas[0], p, n, a].join('-'))
                        return (
                          <span key={a} className={cn('min-w-10 rounded px-1.5 py-1.5 text-center font-mono font-semibold', existe ? 'bg-muted text-muted-foreground' : 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-200')}>
                            {a}
                            {existe ? <span className="block font-sans text-xs font-normal">já existe</span> : null}
                          </span>
                        )
                      })}
                    </span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {cortou || ruas.length > 1 ? (
        <p className="text-muted-foreground">
          {cortou ? 'O desenho mostra só o começo. ' : ''}
          {ruas.length > 1 ? `${plural(ruas.length - 1, 'outra rua igual', 'outras ruas iguais')}, até a ${ruas[ruas.length - 1]}.` : ''}
        </p>
      ) : null}
    </div>
  )
}
