'use client'

import { useMemo } from 'react'
import { Modal } from '@/components/ui/modal'
import { Abas } from '@/components/ui/abas'
import { InputPadrao } from '@/components/ui/input-padrao'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { TextareaPadrao } from '@/components/ui/textarea-padrao'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  EXEMPLO_ENDERECO_WMS,
  REGRAS_ENDERECO_WMS,
  resumirListaWms,
} from '@/lib/endereco-wms'
import {
  camposTravadosWms,
  completarCodigoNivelWms,
  mascaraCodigoNivelWms,
  resumirCadastroWms,
  rotuloNivelEstruturaWms,
  PARTE_DO_CAMPO_WMS,
  type CampoListaWms,
  type FormGerarWms,
  type ItemEstruturaWms,
  type NivelEstruturaWms,
} from '@/lib/estrutura-wms'
import { cn } from '@/lib/utils'

export type PreviaCadastroWms = {
  total: number
  novos: number
  existentes: number
  exemplos: string[]
}

type Props = {
  aberto: boolean
  form: FormGerarWms
  departamentos: ItemEstruturaWms[]
  previa: PreviaCadastroWms | null
  calculando: boolean
  salvando: boolean
  erro: string
  origemNivel?: NivelEstruturaWms | null
  caminho?: string
  aoMudar: (form: FormGerarWms) => void
  aoFechar: () => void
  aoConfirmar: () => void
}

const CAMPOS: { campo: CampoListaWms; plural: string; singular: string; exemplo: string }[] = [
  { campo: 'ruas', plural: 'ruas', singular: 'rua', exemplo: '7 ou 1-5' },
  { campo: 'predios', plural: 'prédios', singular: 'prédio', exemplo: '41 ou 1-20' },
  { campo: 'niveis', plural: 'níveis', singular: 'nível', exemplo: '0 ou 0-4' },
  { campo: 'apartamentos', plural: 'apartamentos', singular: 'apartamento', exemplo: '101 ou 101-105' },
]

const EXEMPLO_COLAR = `14-7-41-0-203\n14-7-42-0-101\n14 7 44 0 301`

function plural(qtd: number, singular: string, pluralTexto: string) {
  return `${qtd} ${qtd === 1 ? singular : pluralTexto}`
}

function rotuloOpcao(item: ItemEstruturaWms) {
  return item.nome && item.nome !== item.codigo ? `${item.codigo} — ${item.nome}` : item.codigo
}

export function ModalGerarEstruturaWms({
  aberto,
  form,
  departamentos,
  previa,
  calculando,
  salvando,
  erro,
  origemNivel,
  caminho,
  aoMudar,
  aoFechar,
  aoConfirmar,
}: Props) {
  const resumo = useMemo(() => resumirCadastroWms(form), [form])
  const travado = camposTravadosWms(origemNivel)
  const colar = form.aba === 'colar'
  const opcoesDepartamento = departamentos.map((d) => ({ value: d.id, label: rotuloOpcao(d) }))
  const novos = previa?.novos ?? 0
  const podeConfirmar = !salvando && !calculando && !resumo.erro && !erro && novos > 0

  const textoBotao = salvando
    ? 'Cadastrando...'
    : calculando
      ? 'Calculando...'
      : previa && !resumo.erro
        ? novos > 0
          ? `Cadastrar ${plural(novos, 'endereço', 'endereços')}`
          : 'Todos já existem'
        : 'Cadastrar'

  return (
    <Modal
      aberto={aberto}
      aoFechar={aoFechar}
      titulo={
        origemNivel ? `Cadastrar abaixo de ${rotuloNivelEstruturaWms(origemNivel)}` : 'Cadastrar endereços'
      }
      descricao={
        origemNivel && caminho
          ? `Caminho: ${caminho}. Informe só o que falta abaixo dele.`
          : `Monte vários endereços de uma vez ou cole uma lista. Formato: ${EXEMPLO_ENDERECO_WMS} (departamento-rua-prédio-nível-apartamento).`
      }
      largura="xl"
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={salvando}>
            Cancelar
          </Button>
          <BotaoPrimario type="button" onClick={aoConfirmar} disabled={!podeConfirmar}>
            {textoBotao}
          </BotaoPrimario>
        </>
      }
    >
      <div className="space-y-5">
        {!origemNivel && (
          <Abas
            abas={[
              { id: 'campos', rotulo: 'Montar por faixa' },
              { id: 'colar', rotulo: 'Colar códigos', contador: resumo.colados.codigos.length || undefined },
            ]}
            abaAtiva={form.aba}
            aoMudar={(id) => aoMudar({ ...form, aba: id as FormGerarWms['aba'] })}
          />
        )}

        {colar ? (
          <section className="space-y-2">
            <TextareaPadrao
              rotulo="Códigos (um por linha)"
              value={form.codigos}
              onChange={(e) => aoMudar({ ...form, codigos: e.target.value })}
              placeholder={EXEMPLO_COLAR}
              className="min-h-[180px] font-mono"
              disabled={salvando}
              spellCheck={false}
            />
            <p className="text-xs text-muted-foreground">
              Aceita <span className="font-mono">14-7-41-0-203</span>, com espaços (
              <span className="font-mono">14 7 41 0 203</span>) ou colunas copiadas de planilha.
              Departamentos, ruas, prédios e níveis que não existirem são criados.
            </p>
            {resumo.colados.codigos.length > 0 && (
              <p className="text-sm font-medium text-foreground">
                ✓ {plural(resumo.colados.codigos.length, 'código válido', 'códigos válidos')}
              </p>
            )}
            {resumo.colados.erros.length > 0 && (
              <ul className="max-h-32 space-y-1 overflow-auto rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {resumo.colados.erros.map((e) => (
                  <li key={e.linha}>
                    Linha {e.linha} (<span className="font-mono">{e.texto}</span>): {e.erro}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : (
          <>
            <section className="space-y-2">
              {travado.departamento ? (
                <p className="text-sm">
                  <span className="text-muted-foreground">Departamento: </span>
                  <span className="font-mono font-medium">
                    {departamentos.find((d) => d.id === form.departamentoId)?.codigo ?? '—'}
                  </span>
                </p>
              ) : (
                <>
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={form.novoDepartamento}
                      disabled={salvando}
                      onCheckedChange={(v) =>
                        aoMudar({
                          ...form,
                          novoDepartamento: v === true,
                          departamentoId: v === true ? '' : form.departamentoId,
                        })
                      }
                    />
                    Criar novo departamento
                  </label>
                  {form.novoDepartamento ? (
                    <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
                      <InputPadrao
                        rotulo="Departamento"
                        obrigatorio
                        inputMode="numeric"
                        value={form.departamentoCodigo}
                        onChange={(e) =>
                          aoMudar({
                            ...form,
                            departamentoCodigo: mascaraCodigoNivelWms('departamento', e.target.value),
                          })
                        }
                        onBlur={() =>
                          aoMudar({
                            ...form,
                            departamentoCodigo: completarCodigoNivelWms('departamento', form.departamentoCodigo),
                          })
                        }
                        disabled={salvando}
                        className="font-mono"
                        placeholder="ex.: 14"
                      />
                      <InputPadrao
                        rotulo="Nome (opcional)"
                        value={form.departamentoNome}
                        onChange={(e) => aoMudar({ ...form, departamentoNome: e.target.value })}
                        disabled={salvando}
                        placeholder="ex.: Hidráulica"
                      />
                    </div>
                  ) : (
                    <SelectPadrao
                      rotulo="Departamento"
                      valor={form.departamentoId}
                      aoMudar={(v) => aoMudar({ ...form, departamentoId: v })}
                      opcoes={opcoesDepartamento}
                      obrigatorio
                      disabled={salvando}
                      placeholder={opcoesDepartamento.length ? 'Selecione' : 'Nenhum — marque Criar novo departamento'}
                    />
                  )}
                </>
              )}
            </section>

            <section className="space-y-3">
              <p className="text-xs text-muted-foreground">
                Cada campo aceita um número, uma lista (<span className="font-mono">1, 3, 5</span>) ou uma
                faixa (<span className="font-mono">1-5</span>). Todas as combinações são cadastradas;
                ruas, prédios e níveis que não existirem são criados.
              </p>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {CAMPOS.map(({ campo, plural: pl, singular, exemplo }) => {
                  const lista = resumo.listas[campo]
                  const preenchido = form[campo].trim() !== ''
                  const bloqueado = campo !== 'apartamentos' && travado[campo]
                  return (
                    <div key={campo} className="space-y-1">
                      <InputPadrao
                        rotulo={REGRAS_ENDERECO_WMS[PARTE_DO_CAMPO_WMS[campo]].rotulo}
                        obrigatorio
                        value={form[campo]}
                        onChange={(e) => aoMudar({ ...form, [campo]: e.target.value })}
                        disabled={salvando || bloqueado}
                        className={cn('font-mono', preenchido && lista.erro && 'border-destructive')}
                        placeholder={exemplo}
                        autoComplete="off"
                      />
                      <p
                        className={cn(
                          'min-h-[1rem] text-xs',
                          preenchido && lista.erro ? 'text-destructive' : 'text-muted-foreground'
                        )}
                      >
                        {!preenchido
                          ? REGRAS_ENDERECO_WMS[PARTE_DO_CAMPO_WMS[campo]].dica
                          : lista.erro ||
                            `${plural(lista.valores.length, singular, pl)}: ${resumirListaWms(lista.valores)}`}
                      </p>
                    </div>
                  )
                })}
              </div>
              {resumo.erro ? (
                <p className="rounded-md bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                  Para calcular os endereços: {resumo.erro}
                </p>
              ) : (
                <p className="rounded-md bg-muted/40 px-3 py-2 text-sm">
                  {CAMPOS.map(({ campo, singular, plural: pl }) =>
                    plural(resumo.listas[campo].valores.length, singular, pl)
                  ).join(' × ')}{' '}
                  = <strong>{plural(resumo.total, 'endereço', 'endereços')}</strong>
                </p>
              )}
            </section>
          </>
        )}

        {erro && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{erro}</p>}

        {previa && !resumo.erro && !erro && (
          <div className="rounded-md border border-border bg-muted/30 px-3 py-2 text-sm">
            <p>
              <strong>{plural(previa.novos, 'novo', 'novos')}</strong>
              {previa.existentes > 0 && (
                <span className="text-muted-foreground">
                  {' '}
                  · {plural(previa.existentes, 'já existe e será pulado', 'já existem e serão pulados')}
                </span>
              )}
            </p>
            {previa.exemplos.length > 0 && (
              <ul className="mt-2 grid grid-cols-2 gap-x-4 font-mono text-xs sm:grid-cols-3">
                {previa.exemplos.map((ex, i) => (
                  <li key={`${ex}-${i}`}>{ex}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
