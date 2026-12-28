'use client'

/**
 * Configurações › Logística › Distribuição do trabalho › Locais de cada pessoa: em que locais do
 * depósito cada pessoa trabalha. Sem nenhum marcado (ou com todos), a pessoa trabalha em qualquer
 * local. O sistema só chama a pessoa para tarefas dos locais dela; o supervisor ainda pode
 * entregar uma tarefa de outro local à mão.
 */
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'

type Local = { id: string; codigo: string; nome: string }
type Pessoa = { id: string; nome: string; locais: string[] }
type Dados = { locais: Local[]; pessoas: Pessoa[] }

export function PainelLocaisDasPessoas({ podeAlterar }: { podeAlterar: boolean }) {
  const [dados, setDados] = useState<Dados | null>(null)
  const [marcados, setMarcados] = useState<Record<string, string[]>>({})
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [salvando, setSalvando] = useState('')

  const receber = useCallback((d: Dados) => {
    setDados(d)
    setMarcados(Object.fromEntries(d.pessoas.map((p) => [p.id, p.locais])))
  }, [])

  useEffect(() => {
    clienteHttp
      .get<Dados>('/estrutura-wms/pessoas')
      .then(({ data }) => receber(data))
      .catch((e) => setErro(extrairMensagemApi(e, 'Não foi possível carregar os locais de cada pessoa.')))
  }, [receber])

  function alternar(pessoaId: string, localId: string) {
    setMensagem('')
    setMarcados((m) => {
      const atuais = m[pessoaId] ?? []
      return { ...m, [pessoaId]: atuais.includes(localId) ? atuais.filter((l) => l !== localId) : [...atuais, localId] }
    })
  }

  async function salvar(p: Pessoa) {
    setSalvando(p.id)
    setErro('')
    setMensagem('')
    try {
      const { data } = await clienteHttp.put<Dados>(`/estrutura-wms/pessoas/${p.id}`, { locais: marcados[p.id] ?? [] })
      receber(data)
      const ficou = data.pessoas.find((x) => x.id === p.id)?.locais ?? []
      setMensagem(
        ficou.length
          ? `${p.nome} agora trabalha só em: ${data.locais.filter((l) => ficou.includes(l.id)).map(nomeDoLocal).join(', ')}.`
          : `${p.nome} agora trabalha em todos os locais.`
      )
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível gravar os locais da pessoa.'))
    } finally {
      setSalvando('')
    }
  }

  const nomeDoLocal = (l: Local) => (l.nome === l.codigo ? `Local ${l.codigo}` : `${l.codigo} · ${l.nome}`)
  const mudou = (p: Pessoa) => [...(marcados[p.id] ?? [])].sort().join() !== [...p.locais].sort().join()

  return (
    <CardPadrao>
      <div className="space-y-3">
        <div>
          <h3 className="font-semibold">Locais de cada pessoa</h3>
          <p className="text-sm text-muted-foreground">
            Marque os locais em que cada pessoa trabalha. Sem nenhum marcado, ela trabalha em todos. O sistema só chama a pessoa para tarefas dos
            locais dela; o supervisor ainda pode entregar à mão uma tarefa de outro local.
          </p>
        </div>
        {erro ? (
          <p className="text-sm text-destructive" role="alert">
            {erro}
          </p>
        ) : null}
        {mensagem ? (
          <p className="text-sm text-emerald-700" role="status">
            {mensagem}
          </p>
        ) : null}
        {dados && dados.locais.length < 2 ? (
          <p className="text-sm text-muted-foreground">Há só um local em Endereços, então todos trabalham nele. Esta divisão passa a valer quando houver dois ou mais.</p>
        ) : null}
        {dados && dados.locais.length >= 2 && !dados.pessoas.length ? (
          <p className="text-sm text-muted-foreground">Nenhuma pessoa com função da logística no cargo.</p>
        ) : null}
        {dados && dados.locais.length >= 2 ? (
          <ul className="space-y-2">
            {dados.pessoas.map((p) => (
              <li key={p.id}>
                <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border-2 border-border p-3" disabled={!podeAlterar}>
                  <legend className="px-1 text-sm font-medium">{p.nome}</legend>
                  {dados.locais.map((l) => (
                    <label key={l.id} htmlFor={`local-${p.id}-${l.id}`} className="flex min-h-9 items-center gap-2 text-sm">
                      <input
                        id={`local-${p.id}-${l.id}`}
                        name={`local-${p.id}-${l.id}`}
                        type="checkbox"
                        className="size-4"
                        checked={(marcados[p.id] ?? []).includes(l.id)}
                        onChange={() => alternar(p.id, l.id)}
                      />
                      {nomeDoLocal(l)}
                    </label>
                  ))}
                  <span className="text-xs text-muted-foreground">{(marcados[p.id] ?? []).length ? 'Só nos locais marcados' : 'Trabalha em todos os locais'}</span>
                  {podeAlterar ? (
                    <Button type="button" size="sm" disabled={salvando === p.id || !mudou(p)} aria-label={`Gravar os locais de ${p.nome}`} onClick={() => void salvar(p)}>
                      Gravar
                    </Button>
                  ) : null}
                </fieldset>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </CardPadrao>
  )
}
