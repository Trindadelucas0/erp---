'use client'

/**
 * Pessoas › Cargos — cargos da empresa: acesso ao sistema (lista do que é permitido,
 * lib/permissoes), limites, métricas de desempenho (alimentam a tela Desempenho) e CBO.
 *
 * A lista mostra os cargos; ao abrir um, a página inteira vira o editor do cargo, com abas
 * (Dados, Resumo, Permissões, Limites e funções, Pessoas neste cargo). Antes de gravar uma
 * mudança de acesso, a tela mostra o que o cargo ganha e perde e pede confirmação.
 */
import { FormEvent, Fragment, useEffect, useMemo, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { LinhaTabelaClicavel } from '@/components/compartilhado/linha-tabela-clicavel'
import { BadgeStatus } from '@/components/ui/badge-status'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'
import { AreaTexto, Aviso, LinhaVazia, LinhasCarregando, SelectNativo, Th, mensagemDeErroApi, useColecao } from '@/components/pessoas/comum'
import { FONTES_METRICA, validarCargo, type Cargo, type FonteMetrica, type MetricaCargo } from '@/lib/rh/desempenho'
import type { Funcionario } from '@/lib/funcionarios'
import { regraDoCargo, type RegraSalario } from '@/lib/rh/folha'
import { EditorPermissoes } from '@/components/pessoas/editor-permissoes'
import { TelaInicialDoCargo } from '@/components/pessoas/tela-inicial-do-cargo'
import { diferencaPermitidas, normalizarPermitidas, permitidasDoCargo, resumoPermitidas } from '@/lib/permissoes'
import { paginasPermitidas } from '@/lib/perfil-design-cliente'
import { paginasParaInicio, rotuloTelaInicial, telaPadrao } from '@/lib/tela-inicial'
import { Abas } from '@/components/ui/abas'
import { lerLimiteDesconto, limiteDoCargo, textoDoLimite } from '@/lib/descontos'
import { rotuloAtividade, type FuncaoLogisticaCadastro } from '@/lib/funcoes-logistica'
import { ExcecoesDaPessoa, ListaHistoricoAcessos, useHistoricoAcessos } from '@/components/pessoas/excecoes-pessoa'
import { QuemPodePainel } from '@/components/pessoas/quem-pode'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { descreverExcecao, excecoesValidas, hojeIso } from '@/lib/excecoes-acesso'
import {
  LIMITES_VALOR,
  ROTULO_ESCOPO,
  TELAS_COM_ESCOPO,
  conflitosDasPermitidas,
  escopoCompletoDoCargo,
  lerValorLimite,
  normalizarEscopo,
  textoLimiteValor,
  valorParaTexto,
  type CampoLimite,
  type Escopo,
} from '@/lib/regras-cargo'

type AcessoForm = { administrador: boolean; permitidas: string[] }
type FormCargo = Omit<Cargo, 'id' | 'acesso' | 'fixo'> & { acesso: AcessoForm }
type AbaCargo = 'dados' | 'resumo' | 'permissoes' | 'limites' | 'escopo' | 'pessoas' | 'historico'
type Diferenca = { ganha: string[]; perde: string[]; adminAntes: boolean; adminDepois: boolean; outras: string[] }
type LimitesTexto = Record<CampoLimite, string>
const LIMITES_TEXTO_VAZIO: LimitesTexto = { pagamento: '', pedidoCompra: '', estorno: '' }
const ID_FORM = 'form-cargo'
const ACESSO_VAZIO: AcessoForm = { administrador: false, permitidas: [] }
const CARGO_VAZIO: FormCargo = { nome: '', descricao: '', metricas: [], acesso: ACESSO_VAZIO, funcoes: [], cbo: '', escopo: normalizarEscopo({}), telaInicial: null }

function resumoAcesso(a: Cargo['acesso'] | undefined): string {
  if (!a) return 'Sem acesso'
  if (a.administrador) return 'Administrador (tudo)'
  const permitidas = permitidasDoCargo(a)
  const telas = permitidas.filter((c) => c.endsWith('/ver')).length
  if (!telas) return 'Sem acesso'
  const itens = permitidas.length - telas
  return `${telas} tela(s)${itens ? ` · ${itens} liberação(ões)` : ' · só consulta'}`
}

function novaMetrica(fonte: FonteMetrica = 'manual'): MetricaCargo {
  const f = FONTES_METRICA.find((x) => x.valor === fonte)!
  return {
    id: `m-${Math.random().toString(36).slice(2, 10)}`,
    nome: fonte === 'manual' ? '' : f.rotulo.replace(' (ponto)', ''),
    fonte,
    unidade: f.unidade,
    meta: fonte === 'assiduidade' || fonte === 'pontualidade' ? 95 : 0,
    maiorMelhor: true,
  }
}

function ListaDeItens({ titulo, itens, vazio }: { titulo: string; itens: string[]; vazio: string }) {
  return (
    <div>
      <p className="text-sm font-semibold">
        {titulo} ({itens.length})
      </p>
      {itens.length ? (
        <ul className="list-disc pl-5 text-sm">
          {itens.map((i) => (
            <li key={i}>{i}</li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{vazio}</p>
      )}
    </div>
  )
}

function ConteudoCargos() {
  const cargos = useColecao<Cargo>('/cargos', 'cargos')
  const funcionarios = useColecao<Funcionario>('/funcionarios', 'funcionarios')
  const regras = useColecao<RegraSalario>('/regras-salario', 'regras')
  const [editando, setEditando] = useState(false)
  const [idEdicao, setIdEdicao] = useState<string | null>(null)
  const [fixo, setFixo] = useState<Cargo['fixo']>(undefined)
  const [form, setForm] = useState<FormCargo>(CARGO_VAZIO)
  const [original, setOriginal] = useState<{ form: FormCargo; desconto: string; limites: LimitesTexto }>({ form: CARGO_VAZIO, desconto: '', limites: LIMITES_TEXTO_VAZIO })
  const [descontoTexto, setDescontoTexto] = useState('')
  const [limitesTexto, setLimitesTexto] = useState<LimitesTexto>(LIMITES_TEXTO_VAZIO)
  const [aba, setAba] = useState<AbaCargo>('dados')
  const [tentou, setTentou] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erroSalvar, setErroSalvar] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [aviso, setAviso] = useState('')
  const [confirmando, setConfirmando] = useState<Diferenca | null>(null)
  const [confirmarSaida, setConfirmarSaida] = useState(false)
  const [confirmarExclusao, setConfirmarExclusao] = useState(false)
  const [copiarDe, setCopiarDe] = useState('')
  const [compararCom, setCompararCom] = useState('')
  const [pessoaAberta, setPessoaAberta] = useState<string | null>(null)
  const [quemPodeAberto, setQuemPodeAberto] = useState(false)
  const ehAdmin = !!useSessaoDoUsuario().perfil?.ehAdmin
  const historicoCargo = useHistoricoAcessos({ cargoId: idEdicao }, editando && aba === 'historico')

  const [funcoesLogistica, setFuncoesLogistica] = useState<FuncaoLogisticaCadastro[]>([])
  const [situacaoFuncoes, setSituacaoFuncoes] = useState<'carregando' | 'pronto' | 'erro'>('carregando')
  useEffect(() => {
    let vivo = true
    clienteHttp
      .get<{ funcoes: FuncaoLogisticaCadastro[] }>('/funcoes-logistica')
      .then(({ data }) => {
        if (!vivo) return
        setFuncoesLogistica(data.funcoes ?? [])
        setSituacaoFuncoes('pronto')
      })
      .catch(() => {
        // Sem a lista, o cargo mantém as funções que já tinha.
        if (vivo) setSituacaoFuncoes('erro')
      })
    return () => {
      vivo = false
    }
  }, [])

  const erros = useMemo(() => validarCargo(form), [form])
  const ativosDoCargo = (id: string | null) => funcionarios.itens.filter((f) => !!id && f.cargoId === id && !f.dataDesligamento)
  const pessoas = ativosDoCargo(idEdicao)
  const outrosCargos = [...cargos.itens].filter((c) => c.id !== idEdicao).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
  const alterado =
    JSON.stringify(form) !== JSON.stringify(original.form) || descontoTexto !== original.desconto || JSON.stringify(limitesTexto) !== JSON.stringify(original.limites)
  const resumo = useMemo(() => resumoPermitidas(form.acesso.permitidas), [form.acesso.permitidas])
  const telasComAcesso = resumo.length
  const paginasDoCargo = useMemo(
    () => (form.acesso.administrador ? paginasPermitidas : paginasPermitidas.filter((p) => resumo.some((r) => r.tela.chave === p.chave))),
    [form.acesso.administrador, resumo]
  )
  /** A escolhida só vale enquanto o cargo tem acesso a ela. */
  const telaInicial = paginasParaInicio(paginasDoCargo).some((p) => p.chave === form.telaInicial) ? form.telaInicial ?? null : null
  const conflitos = useMemo(() => (form.acesso.administrador ? [] : conflitosDasPermitidas(form.acesso.permitidas)), [form.acesso])

  function abrir(c?: Cargo) {
    const novoForm: FormCargo = c
      ? {
          nome: c.nome,
          descricao: c.descricao ?? '',
          metricas: (c.metricas ?? []).map((m) => ({ ...m })),
          acesso: { administrador: !!c.acesso?.administrador, permitidas: c.acesso?.administrador ? [] : permitidasDoCargo(c.acesso) },
          funcoes: [...(c.funcoes ?? [])],
          cbo: c.cbo ?? '',
          // Já com a regra de partida (cargo de vendedor sem escolha gravada = só os meus).
          escopo: escopoCompletoDoCargo(c),
          telaInicial: c.telaInicial ?? null,
        }
      : { ...CARGO_VAZIO, acesso: { ...ACESSO_VAZIO }, metricas: [novaMetrica('assiduidade')], escopo: normalizarEscopo({}) }
    const desconto = c?.descontoMaximo != null ? String(c.descontoMaximo).replace('.', ',') : ''
    setIdEdicao(c?.id ?? null)
    setFixo(c?.fixo)
    setForm(novoForm)
    const limites: LimitesTexto = {
      pagamento: valorParaTexto(c?.limites?.pagamento),
      pedidoCompra: valorParaTexto(c?.limites?.pedidoCompra),
      estorno: valorParaTexto(c?.limites?.estorno),
    }
    setOriginal({ form: novoForm, desconto, limites })
    setDescontoTexto(desconto)
    setLimitesTexto(limites)
    setAba(c ? 'resumo' : 'dados')
    setTentou(false)
    setErroSalvar('')
    setAviso('')
    setMensagem('')
    setConfirmando(null)
    setConfirmarSaida(false)
    setConfirmarExclusao(false)
    setCopiarDe('')
    setCompararCom('')
    setPessoaAberta(null)
    setEditando(true)
    window.scrollTo({ top: 0 })
  }

  function fechar() {
    setEditando(false)
    setConfirmarSaida(false)
    setConfirmarExclusao(false)
    setConfirmando(null)
  }

  /** Excluir pede confirmação escrita na tela; com gente no cargo, nem chega a perguntar. */
  function pedirExclusao() {
    if (!idEdicao) return
    if (funcionarios.itens.some((f) => f.cargoId === idEdicao)) {
      setErroSalvar('Há funcionários neste cargo. Troque o cargo deles antes de excluir.')
      return
    }
    setErroSalvar('')
    setConfirmarSaida(false)
    setConfirmando(null)
    setConfirmarExclusao(true)
    window.scrollTo({ top: 0 })
  }

  function mudarPermitidas(permitidas: string[], texto?: string) {
    setForm((f) => ({ ...f, acesso: { ...f.acesso, permitidas } }))
    setConfirmando(null)
    setAviso(texto ?? '')
  }

  function alterarMetrica(i: number, mudanca: Partial<MetricaCargo>) {
    setForm((f) => ({ ...f, metricas: f.metricas.map((m, idx) => (idx === i ? { ...m, ...mudanca } : m)) }))
  }

  function copiarPermissoes() {
    const origem = cargos.itens.find((c) => c.id === copiarDe)
    if (!origem) {
      setAviso('Escolha de qual cargo copiar as permissões.')
      return
    }
    mudarPermitidas(
      permitidasDoCargo(origem.acesso),
      `Permissões copiadas de ${origem.nome}. Revise nas abas Resumo e Permissões e clique em “Salvar cargo” para gravar.`
    )
  }

  /** Confere o formulário; numa mudança de acesso de cargo existente, mostra antes o que muda. */
  function salvar(e: FormEvent) {
    e.preventDefault()
    setTentou(true)
    if (Object.keys(erros).length) {
      setAba('dados')
      setErroSalvar('Corrija os itens destacados na aba “Dados e desempenho” antes de salvar.')
      return
    }
    const limite = lerLimiteDesconto(descontoTexto)
    if (limite.erro && !form.acesso.administrador) {
      setAba('limites')
      setErroSalvar(`Desconto máximo: ${limite.erro}`)
      return
    }
    if (!form.acesso.administrador) {
      const comErro = LIMITES_VALOR.find(({ campo }) => lerValorLimite(limitesTexto[campo]).erro)
      if (comErro) {
        setAba('limites')
        setErroSalvar(`${comErro.rotulo.replace(' (R$)', '')}: ${lerValorLimite(limitesTexto[comErro.campo]).erro}`)
        return
      }
    }
    setErroSalvar('')
    if (idEdicao) {
      const antes = original.form.acesso
      const depois = form.acesso
      const d = diferencaPermitidas(antes.administrador ? [] : antes.permitidas, depois.administrador ? [] : depois.permitidas)
      const mudouAdmin = antes.administrador !== depois.administrador
      const outras = depois.administrador ? [] : outrasMudancas()
      if (mudouAdmin || d.ganha.length || d.perde.length || outras.length) {
        setConfirmando({ ...d, adminAntes: antes.administrador, adminDepois: depois.administrador, outras })
        window.scrollTo({ top: 0 })
        return
      }
    }
    void gravar()
  }

  /** Mudanças em limites de valor, desconto e escopo (em texto, para a confirmação). */
  function outrasMudancas(): string[] {
    const linhas: string[] = []
    if (descontoTexto !== original.desconto) {
      const texto = (s: string) => textoDoLimite(limiteDoCargo(lerLimiteDesconto(s).valor ?? null))
      linhas.push(`Desconto máximo: de ${texto(original.desconto)} para ${texto(descontoTexto)}.`)
    }
    for (const { campo, rotulo } of LIMITES_VALOR) {
      const de = lerValorLimite(original.limites[campo]).valor
      const para = lerValorLimite(limitesTexto[campo]).valor
      if (de !== para) linhas.push(`${rotulo.replace(' (R$)', '')}: de ${textoLimiteValor(de)} para ${textoLimiteValor(para)}.`)
    }
    for (const { chave, rotulo } of TELAS_COM_ESCOPO) {
      const de = original.form.escopo?.[chave] ?? 'todos'
      const para = form.escopo?.[chave] ?? 'todos'
      if (de !== para) linhas.push(`Escopo em ${rotulo}: de "${ROTULO_ESCOPO[de]}" para "${ROTULO_ESCOPO[para]}".`)
    }
    return linhas
  }

  async function gravar() {
    const limite = lerLimiteDesconto(descontoTexto)
    setSalvando(true)
    setErroSalvar('')
    try {
      const acesso = {
        administrador: form.acesso.administrador,
        permitidas: form.acesso.administrador ? [] : normalizarPermitidas(form.acesso.permitidas),
      }
      const admin = form.acesso.administrador
      const limites = Object.fromEntries(LIMITES_VALOR.map(({ campo }) => [campo, admin ? null : lerValorLimite(limitesTexto[campo]).valor]))
      const corpo = { ...form, acesso, nome: form.nome.trim(), descontoMaximo: admin ? null : limite.valor, limites, escopo: normalizarEscopo(form.escopo), telaInicial }
      if (idEdicao) await clienteHttp.put(`/cargos/${idEdicao}`, corpo)
      else await clienteHttp.post('/cargos', corpo)
      fechar()
      setMensagem(`Cargo ${corpo.nome} ${idEdicao ? 'atualizado' : 'cadastrado'}.`)
      await cargos.recarregar()
    } catch (err) {
      setConfirmando(null)
      setErroSalvar(mensagemDeErroApi(err, 'Não foi possível salvar o cargo.'))
    } finally {
      setSalvando(false)
    }
  }

  async function excluir() {
    if (!idEdicao) return
    if (funcionarios.itens.some((f) => f.cargoId === idEdicao)) {
      setErroSalvar('Há funcionários neste cargo. Troque o cargo deles antes de excluir.')
      return
    }
    setSalvando(true)
    try {
      await clienteHttp.delete(`/cargos/${idEdicao}`)
      fechar()
      setMensagem(`Cargo ${form.nome} excluído.`)
      await cargos.recarregar()
    } catch (err) {
      setConfirmarExclusao(false)
      setErroSalvar(mensagemDeErroApi(err, 'Não foi possível excluir.'))
    } finally {
      setSalvando(false)
    }
  }

  const ordenados = [...cargos.itens].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))

  if (editando) {
    const comparado = cargos.itens.find((c) => c.id === compararCom)
    const comparacao =
      comparado && !comparado.acesso?.administrador && !form.acesso.administrador
        ? diferencaPermitidas(form.acesso.permitidas, permitidasDoCargo(comparado.acesso))
        : null

    return (
      <form id={ID_FORM} onSubmit={salvar} noValidate className="space-y-4">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs text-muted-foreground">Pessoas › Cargos</p>
            <h1 className="text-xl font-semibold">{idEdicao ? `Cargo: ${form.nome || original.form.nome}` : 'Novo cargo'}</h1>
            <p className="text-sm text-muted-foreground">
              {idEdicao ? `${pessoas.length} pessoa(s) neste cargo` : 'Preencha os dados e as permissões e clique em “Cadastrar cargo”.'}
              {fixo && ' · cargo fixo do sistema: não pode ser excluído nem renomeado'}
              {alterado && ' · há alterações não salvas'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" name="voltar-lista" onClick={() => (alterado ? setConfirmarSaida(true) : fechar())} disabled={salvando}>
              Voltar à lista
            </Button>
            {idEdicao && !fixo && (
              <Button type="button" variant="outline" name="excluir-cargo" className="text-destructive" onClick={pedirExclusao} disabled={salvando || confirmarExclusao}>
                Excluir cargo
              </Button>
            )}
            <BotaoPrimario type="submit" name="salvar-cargo" disabled={salvando}>
              {salvando ? 'Salvando...' : idEdicao ? 'Salvar cargo' : 'Cadastrar cargo'}
            </BotaoPrimario>
          </div>
        </header>

        {erroSalvar && <Aviso tipo="erro">{erroSalvar}</Aviso>}

        {confirmarSaida && (
          <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100" role="alert">
            <p className="font-semibold">Há alterações não salvas neste cargo.</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" name="descartar-e-voltar" onClick={fechar}>
                Descartar alterações e voltar
              </Button>
              <Button type="button" variant="outline" name="continuar-editando" onClick={() => setConfirmarSaida(false)}>
                Continuar editando
              </Button>
            </div>
          </div>
        )}

        {confirmarExclusao && (
          <div className="space-y-2 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-950 dark:border-red-800 dark:bg-red-950 dark:text-red-100" role="alert">
            <p className="font-semibold">Excluir o cargo {original.form.nome || form.nome}?</p>
            <p>O cargo, as permissões, os limites e as métricas dele são apagados. Não dá para desfazer.</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" name="confirmar-excluir-cargo" className="text-destructive" onClick={() => void excluir()} disabled={salvando}>
                {salvando ? 'Excluindo...' : 'Sim, excluir o cargo'}
              </Button>
              <Button type="button" variant="outline" name="cancelar-excluir-cargo" onClick={() => setConfirmarExclusao(false)} disabled={salvando}>
                Não excluir
              </Button>
            </div>
          </div>
        )}

        {confirmando && (
          <div className="space-y-3 rounded-md border border-sky-300 bg-sky-50 p-3 text-sky-950 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-100" role="alert">
            <p className="font-semibold">Confira o que muda no acesso de quem está neste cargo ({pessoas.length} pessoa(s)):</p>
            {confirmando.adminAntes !== confirmando.adminDepois && (
              <p className="text-sm font-semibold">
                {confirmando.adminDepois ? 'O cargo passa a ser Administrador: acesso total.' : 'O cargo deixa de ser Administrador e fica só com as permissões marcadas.'}
              </p>
            )}
            {!confirmando.adminDepois && (
              <div className="grid gap-3 md:grid-cols-2">
                <ListaDeItens titulo="Passa a poder" itens={confirmando.ganha} vazio="Nada novo." />
                <ListaDeItens titulo="Deixa de poder" itens={confirmando.perde} vazio="Nada sai." />
              </div>
            )}
            {confirmando.outras.length > 0 && <ListaDeItens titulo="Limites e escopo" itens={confirmando.outras} vazio="" />}
            {conflitos.length > 0 && (
              <p className="text-sm">
                <strong>Atenção:</strong> este cargo junta funções que deveriam ficar com pessoas diferentes (veja a aba “Resumo do acesso”). Dá para salvar assim.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <BotaoPrimario type="button" name="confirmar-salvar" onClick={() => void gravar()} disabled={salvando}>
                {salvando ? 'Salvando...' : 'Confirmar e salvar'}
              </BotaoPrimario>
              <Button type="button" variant="outline" name="voltar-revisar" onClick={() => setConfirmando(null)} disabled={salvando}>
                Voltar e revisar
              </Button>
            </div>
          </div>
        )}

        <Abas
          abaAtiva={aba}
          aoMudar={(id) => setAba(id as AbaCargo)}
          abas={[
            { id: 'dados', rotulo: 'Dados e desempenho' },
            { id: 'resumo', rotulo: 'Resumo do acesso' },
            { id: 'permissoes', rotulo: `Permissões (${form.acesso.administrador ? 'tudo' : `${telasComAcesso} tela(s)`})` },
            { id: 'limites', rotulo: 'Limites e funções' },
            { id: 'escopo', rotulo: 'Escopo de dados' },
            ...(idEdicao
              ? [
                  { id: 'pessoas', rotulo: 'Pessoas neste cargo', contador: pessoas.length },
                  { id: 'historico', rotulo: 'Histórico' },
                ]
              : []),
          ]}
        />

        {aba === 'resumo' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <p>
                Primeira tela ao entrar no sistema: <strong>{telaInicial ? rotuloTelaInicial(telaInicial) : `${telaPadrao(paginasDoCargo)} (padrão)`}</strong>
              </p>
              <Button type="button" variant="outline" size="sm" name="mudar-tela-inicial" onClick={() => setAba('dados')}>
                Mudar a primeira tela
              </Button>
            </div>
            {form.acesso.administrador ? (
              <Aviso>Este cargo é Administrador: acesso total a todas as telas, inclusive funcionários, cargos e acessos.</Aviso>
            ) : resumo.length === 0 ? (
              <Aviso>Este cargo ainda não acessa nenhuma tela. Marque o que ele pode na aba “Permissões”.</Aviso>
            ) : (
              <div className="overflow-x-auto rounded-md border border-border">
                <table className="w-full min-w-[640px] text-sm">
                  <thead className="bg-muted/50 text-left">
                    <tr>
                      <Th>Tela</Th>
                      <Th>O que pode fazer</Th>
                      <Th>O que fica de fora</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {resumo.map((r) => (
                      <tr key={r.tela.chave} className="border-t border-border align-top">
                        <th scope="row" className="px-2 py-2 text-left font-medium">
                          {r.tela.rotulo}
                        </th>
                        <td className="px-2 py-2">{r.pode.length ? `Ver; ${r.pode.join('; ')}` : r.fora.length ? 'Só consulta' : 'Consulta'}</td>
                        <td className="px-2 py-2 text-muted-foreground">{r.fora.length ? r.fora.join('; ') : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-sm text-muted-foreground">
              Desconto máximo:{' '}
              {form.acesso.administrador ? 'sem limite' : textoDoLimite(limiteDoCargo(lerLimiteDesconto(descontoTexto).valor ?? null))}. Telas que não
              aparecem aqui ficam fechadas para este cargo.
            </p>
            {!form.acesso.administrador && (
              <div className="grid gap-3 md:grid-cols-2">
                <ListaDeItens
                  titulo="Limites de valor"
                  itens={LIMITES_VALOR.map(({ campo, rotulo }) => `${rotulo.replace(' (R$)', '')}: ${textoLimiteValor(lerValorLimite(limitesTexto[campo]).valor)}`)}
                  vazio=""
                />
                <ListaDeItens
                  titulo="Escopo de dados"
                  itens={TELAS_COM_ESCOPO.map(({ chave, rotulo }) => `${rotulo}: ${ROTULO_ESCOPO[form.escopo?.[chave] ?? 'todos']}`)}
                  vazio=""
                />
              </div>
            )}
            <section aria-label="Separação de funções" className="space-y-2">
              <h2 className="text-sm font-semibold">Separação de funções ({conflitos.length} aviso(s))</h2>
              {conflitos.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {form.acesso.administrador
                    ? 'O Administrador pode tudo: este aviso não se aplica.'
                    : 'Nenhum aviso: o cargo não junta funções que deveriam ficar com pessoas diferentes.'}
                </p>
              ) : (
                <ul className="space-y-2">
                  {conflitos.map(({ conflito, de, com }) => (
                    <li key={conflito.id} className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
                      <strong>Aviso: {conflito.texto}.</strong> {conflito.risco}
                      <span className="block text-xs">
                        Por causa de: {de.join('; ')} + {com.join('; ')}. É só um aviso: o cargo pode ser salvo assim.
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>          </div>
        )}

        {aba === 'permissoes' && (
          <div className="space-y-4">
            <label htmlFor="cargo-administrador" className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-3 text-sm">
              <input
                id="cargo-administrador"
                name="administrador"
                type="checkbox"
                className="mt-0.5 size-4"
                checked={form.acesso.administrador}
                disabled={fixo === 'administrador'}
                onChange={(e) => {
                  const administrador = e.target.checked
                  setForm((f) => ({ ...f, acesso: { ...f.acesso, administrador } }))
                  setConfirmando(null)
                }}
              />
              <span>
                <strong>Administrador</strong> — acesso total a todas as telas e permissões, inclusive cadastrar funcionários, cargos e acessos.
                {fixo === 'administrador' && ' Sempre marcado neste cargo.'}
              </span>
            </label>

            {form.acesso.administrador ? (
              <Aviso>Com “Administrador” marcado, não é preciso escolher permissões: o cargo acessa tudo.</Aviso>
            ) : (
              <>
                <div className="grid gap-3 rounded-md border border-border p-3 md:grid-cols-2">
                  <div className="space-y-2">
                    <SelectNativo
                      rotulo="Copiar as permissões de outro cargo"
                      name="copiar-de-cargo"
                      valor={copiarDe}
                      aoMudar={setCopiarDe}
                      placeholder="Escolha o cargo..."
                      opcoes={outrosCargos.filter((c) => !c.acesso?.administrador).map((c) => ({ valor: c.id, rotulo: c.nome }))}
                    />
                    <Button type="button" variant="outline" size="sm" name="copiar-permissoes" onClick={copiarPermissoes} disabled={!copiarDe}>
                      Copiar permissões (substitui as marcadas)
                    </Button>
                  </div>
                  <SelectNativo
                    rotulo="Comparar com outro cargo"
                    name="comparar-com-cargo"
                    valor={compararCom}
                    aoMudar={setCompararCom}
                    placeholder="Escolha o cargo..."
                    opcoes={outrosCargos.map((c) => ({ valor: c.id, rotulo: c.nome }))}
                  />
                </div>

                {comparado && (
                  <section aria-label={`Comparação com ${comparado.nome}`} className="space-y-2 rounded-md border border-border bg-muted/20 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-sm font-semibold">Este cargo comparado com {comparado.nome}</h2>
                      <Button type="button" variant="outline" size="sm" name="fechar-comparacao" onClick={() => setCompararCom('')}>
                        Fechar comparação
                      </Button>
                    </div>
                    {comparacao ? (
                      <div className="grid gap-3 md:grid-cols-2">
                        <ListaDeItens titulo="Só este cargo pode" itens={comparacao.perde} vazio="Nada além do que o outro cargo pode." />
                        <ListaDeItens titulo={`Só ${comparado.nome} pode`} itens={comparacao.ganha} vazio="Nada além do que este cargo pode." />
                      </div>
                    ) : (
                      <p className="text-sm">O cargo {comparado.nome} é Administrador: pode tudo o que este cargo pode e mais.</p>
                    )}
                  </section>
                )}

<EditorPermissoes permitidas={form.acesso.permitidas} aoMudar={mudarPermitidas} aviso={aviso} aoFecharAviso={() => setAviso('')} />
              </>
            )}
          </div>
        )}

        {aba === 'limites' && (
          <div className="space-y-4">
            <div className="max-w-md space-y-1">
              <InputPadrao
                rotulo="Desconto máximo nas vendas (%)"
                name="desconto-maximo"
                inputMode="decimal"
                placeholder={form.acesso.administrador ? 'Sem limite (Administrador)' : 'Em branco = não permite desconto'}
                value={form.acesso.administrador ? '' : descontoTexto}
                disabled={form.acesso.administrador}
                onChange={(e) => setDescontoTexto(e.target.value)}
                mensagemDeErro={tentou && !form.acesso.administrador ? lerLimiteDesconto(descontoTexto).erro || undefined : undefined}
              />
              <p className="text-xs text-muted-foreground">
                {form.acesso.administrador
                  ? 'O Administrador não tem limite de desconto.'
                  : 'Em branco, quem ocupa o cargo não pode dar desconto. Acima do percentual informado, o orçamento só fecha com a liberação (CPF e senha) de alguém com limite maior.'}
              </p>
            </div>
            {LIMITES_VALOR.map(({ campo, rotulo, descricao }) => {
              const lido = lerValorLimite(limitesTexto[campo])
              return (
                <div key={campo} className="max-w-md space-y-1">
                  <InputPadrao
                    rotulo={rotulo}
                    name={`limite-${campo}`}
                    inputMode="decimal"
                    placeholder={form.acesso.administrador ? 'Sem limite (Administrador)' : 'Em branco = sem limite'}
                    value={form.acesso.administrador ? '' : limitesTexto[campo]}
                    disabled={form.acesso.administrador}
                    onChange={(e) => setLimitesTexto((l) => ({ ...l, [campo]: e.target.value }))}
                    mensagemDeErro={tentou && !form.acesso.administrador ? lido.erro || undefined : undefined}
                  />
                  <p className="text-xs text-muted-foreground">
                    {form.acesso.administrador ? 'O Administrador não tem limite.' : `${descricao} Em branco: sem limite. Hoje: ${textoLimiteValor(lido.erro ? null : lido.valor)}.`}
                  </p>
                </div>
              )
            })}
            <fieldset className="space-y-2 rounded-md border border-border p-3">
              <legend className="px-1 text-sm font-medium">Funções na logística</legend>              <p className="text-xs text-muted-foreground">
                O sistema manda o trabalho sozinho para quem tem a função, está no turno (ponto batido) e está livre, na ordem de prioridade da função. As
                funções e a ordem são cadastradas em Configurações › Logística › Distribuição do trabalho. Para separar, o cargo também precisa da tela
                “Separação de pedidos”; para contar entradas, da tela “Contagens de entrada”.
              </p>
              {situacaoFuncoes === 'carregando' ? (
                <p className="text-sm text-muted-foreground" role="status">
                  Carregando as funções da logística…
                </p>
              ) : null}
              {situacaoFuncoes === 'erro' ? (
                <p className="text-sm text-destructive" role="alert">
                  Não foi possível carregar as funções da logística. As funções que o cargo já tem continuam valendo; recarregue a página para alterar.
                </p>
              ) : null}
              {funcoesLogistica.map((funcao) => (
                <label key={funcao.id} htmlFor={`cargo-funcao-${funcao.id}`} className="flex cursor-pointer items-start gap-2 text-sm">
                  <input
                    id={`cargo-funcao-${funcao.id}`}
                    name={`funcao-${funcao.id}`}
                    type="checkbox"
                    className="mt-0.5 size-4"
                    checked={(form.funcoes ?? []).includes(funcao.id)}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        funcoes: e.target.checked ? [...new Set([...(f.funcoes ?? []), funcao.id])] : (f.funcoes ?? []).filter((x) => x !== funcao.id),
                      }))
                    }
                  />
                  <span>
                    {funcao.nome}
                    {funcao.ativo ? '' : ' (inativa: não convoca ninguém)'}
                    <span className="block text-xs text-muted-foreground">
                      Prioridade: {funcao.atividades.map((a, i) => `${i + 1}ª ${rotuloAtividade(a)}`).join(' · ')}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
          </div>
        )}

        {aba === 'pessoas' && idEdicao && (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              Quem está neste cargo entra no sistema com as permissões dele. Para uma pessoa poder algo a mais ou a menos, use “Exceções desta pessoa” (com motivo e,
              se quiser, data de fim).
            </p>
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full min-w-[560px] text-sm">
                <thead className="bg-muted/50 text-left">
                  <tr>
                    <Th>Pessoa</Th>
                    <Th>Entra no sistema</Th>
                    <Th>Exceções que valem hoje</Th>
                    <Th>Ação</Th>
                  </tr>
                </thead>
                <tbody>
                  {funcionarios.carregando && <LinhasCarregando colunas={4} />}
                  {!funcionarios.carregando && pessoas.length === 0 && <LinhaVazia colunas={4}>Ninguém ativo neste cargo.</LinhaVazia>}
                  {pessoas.map((p) => {
                    const validas = excecoesValidas(p.acesso?.excecoes, hojeIso())
                    const aberta = pessoaAberta === p.id
                    return (
                      <Fragment key={p.id}>
                        <tr className="border-t border-border align-top">
                          <th scope="row" className="px-2 py-2 text-left font-medium">
                            {p.nome}
                          </th>
                          <td className="px-2 py-2">{p.acesso?.habilitado ? 'Sim' : 'Não (sem login)'}</td>
                          <td className="px-2 py-2">
                            {validas.length
                              ? validas.map((e) => (
                                  <span key={e.id} className="block">
                                    {e.tipo === 'conceder' ? '+ ' : '− '}
                                    {descreverExcecao(e)}
                                    {e.validaAte ? ` (até ${e.validaAte.split('-').reverse().join('/')})` : ''}
                                  </span>
                                ))
                              : 'Nenhuma'}
                          </td>
                          <td className="px-2 py-2">
                            <Button type="button" variant="outline" size="sm" name={`excecoes-${p.id}`} onClick={() => setPessoaAberta(aberta ? null : p.id)}>
                              {aberta ? 'Fechar exceções' : 'Exceções desta pessoa'}
                            </Button>
                          </td>
                        </tr>
                        {aberta && (
                          <tr>
                            <td colSpan={4} className="bg-muted/20 px-3 py-3">
                              <ExcecoesDaPessoa pessoa={p} cargo={{ nome: form.nome || original.form.nome, acesso: original.form.acesso }} podeAlterar={ehAdmin} aoMudar={funcionarios.recarregar} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {aba === 'escopo' && (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Escolha, tela por tela, se quem está neste cargo vê os registros de todos ou só os seus. Só as telas em que o registro sabe quem é o
              vendedor aparecem aqui. O servidor confere: não basta esconder na tela.
            </p>
            {form.acesso.administrador ? (
              <Aviso>O Administrador vê todos os registros.</Aviso>
            ) : (
              TELAS_COM_ESCOPO.map(({ chave, rotulo, descricao }) => (
                <fieldset key={chave} className="space-y-2 rounded-md border border-border p-3">
                  <legend className="px-1 text-sm font-medium">{rotulo}</legend>
                  <div className="flex flex-wrap gap-4 text-sm">
                    {(['todos', 'meus'] as Escopo[]).map((valor) => (
                      <label key={valor} htmlFor={`escopo-${chave}-${valor}`} className="flex cursor-pointer items-center gap-2">
                        <input
                          id={`escopo-${chave}-${valor}`}
                          type="radio"
                          name={`escopo-${chave}`}
                          value={valor}
                          className="size-4"
                          checked={(form.escopo?.[chave] ?? 'todos') === valor}
                          onChange={() => {
                            setForm((f) => ({ ...f, escopo: { ...normalizarEscopo(f.escopo), [chave]: valor } }))
                            setConfirmando(null)
                          }}
                        />
                        {valor === 'todos' ? 'Todos' : 'Só os meus'}
                      </label>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">{descricao}</p>
                </fieldset>
              ))
            )}
          </div>
        )}

        {aba === 'historico' && idEdicao && (          <section aria-label="Histórico de acesso do cargo" className="space-y-2">
            <p className="text-sm text-muted-foreground">
              Mudanças de acesso deste cargo e as exceções das pessoas que estavam nele, da mais nova para a mais antiga.
            </p>
            <ListaHistoricoAcessos entradas={historicoCargo.entradas} carregando={historicoCargo.carregando} erro={historicoCargo.erro} vazio="Nenhuma mudança registrada ainda." />
          </section>
        )}

        {aba === 'dados' && (
          <>
            <div className="max-w-md space-y-1">
              <InputPadrao
                rotulo="Nome do cargo"
                name="nome"
                obrigatorio
                placeholder="Ex.: Vendedor"
                value={form.nome}
                disabled={!!fixo}
                onChange={(e) => setForm((f) => ({ ...f, nome: e.target.value }))}
                mensagemDeErro={tentou ? erros.nome : undefined}
              />
              {fixo && <p className="text-xs text-muted-foreground">Cargo fixo do sistema: o nome não muda.</p>}
            </div>
            <AreaTexto
              rotulo="Descrição das atividades"
              name="descricao"
              valor={form.descricao}
              aoMudar={(v) => setForm((f) => ({ ...f, descricao: v }))}
              placeholder="O que a pessoa faz neste cargo"
            />

            <TelaInicialDoCargo paginas={paginasDoCargo} valor={form.telaInicial ?? null} aoMudar={(v) => setForm((f) => ({ ...f, telaInicial: v }))} />

            <fieldset className="space-y-3 rounded-md border border-border p-3">
              <legend className="px-1 text-sm font-medium">Dados trabalhistas</legend>
              <div className="sm:w-60">
                <InputPadrao
                  rotulo="CBO"
                  name="cbo"
                  inputMode="numeric"
                  placeholder="Ex.: 5211-10"
                  value={form.cbo ?? ''}
                  onChange={(e) => setForm((f) => ({ ...f, cbo: e.target.value }))}
                  mensagemDeErro={tentou ? erros.cbo : undefined}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                O CBO (Classificação Brasileira de Ocupações) é obrigatório no eSocial. Salário e adicionais (insalubridade, periculosidade e outros) ficam
                na regra de salário do cargo, em Pessoas › Salários.
              </p>
            </fieldset>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Métricas de desempenho</legend>
              <p className="text-xs text-muted-foreground">
                Métricas do ponto são calculadas sozinhas. As de lançamento manual (ex.: valor vendido) são preenchidas na tela Desempenho.
              </p>
              {form.metricas.length > 0 && (
                <div className="overflow-x-auto rounded-md border border-border">
                  <table className="w-full min-w-[760px] text-sm">
                    <thead>
                      <tr className="border-b border-border bg-muted/50">
                        <Th>Métrica</Th>
                        <Th>Origem do resultado</Th>
                        <Th>Unidade</Th>
                        <Th>Meta mensal</Th>
                        <Th>Melhor quando</Th>
                        <Th className="sr-only">Ações</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {form.metricas.map((m, i) => (
                        <tr key={m.id} className="border-b border-border last:border-0">
                          <td className="px-2 py-1.5">
                            <label className="sr-only" htmlFor={`metrica-${i}-nome`}>
                              Nome da métrica {i + 1}
                            </label>
                            <input
                              id={`metrica-${i}-nome`}
                              name={`metrica-${i}-nome`}
                              value={m.nome}
                              placeholder="Ex.: Valor vendido"
                              onChange={(e) => alterarMetrica(i, { nome: e.target.value })}
                              className={classesCampo}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <label className="sr-only" htmlFor={`metrica-${i}-fonte`}>
                              Origem da métrica {i + 1}
                            </label>
                            <select
                              id={`metrica-${i}-fonte`}
                              name={`metrica-${i}-fonte`}
                              value={m.fonte}
                              onChange={(e) => {
                                const fonte = e.target.value as FonteMetrica
                                const info = FONTES_METRICA.find((f) => f.valor === fonte)!
                                alterarMetrica(i, { fonte, unidade: info.unidade || m.unidade })
                              }}
                              className={classesCampo}
                            >
                              {FONTES_METRICA.map((f) => (
                                <option key={f.valor} value={f.valor}>
                                  {f.rotulo}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-1.5">
                            <label className="sr-only" htmlFor={`metrica-${i}-unidade`}>
                              Unidade da métrica {i + 1}
                            </label>
                            <input
                              id={`metrica-${i}-unidade`}
                              name={`metrica-${i}-unidade`}
                              value={m.unidade}
                              placeholder="R$, un, %"
                              disabled={m.fonte !== 'manual'}
                              onChange={(e) => alterarMetrica(i, { unidade: e.target.value })}
                              className={cn(classesCampo, 'w-24')}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <label className="sr-only" htmlFor={`metrica-${i}-meta`}>
                              Meta da métrica {i + 1}
                            </label>
                            <input
                              id={`metrica-${i}-meta`}
                              name={`metrica-${i}-meta`}
                              type="number"
                              min={0}
                              step="any"
                              value={m.meta || ''}
                              onChange={(e) => alterarMetrica(i, { meta: Number(e.target.value) })}
                              className={cn(classesCampo, 'w-32')}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <label className="sr-only" htmlFor={`metrica-${i}-direcao`}>
                              Direção da métrica {i + 1}
                            </label>
                            <select
                              id={`metrica-${i}-direcao`}
                              name={`metrica-${i}-direcao`}
                              value={m.maiorMelhor ? 'maior' : 'menor'}
                              onChange={(e) => alterarMetrica(i, { maiorMelhor: e.target.value === 'maior' })}
                              className={cn(classesCampo, 'w-36')}
                            >
                              <option value="maior">Maior que a meta</option>
                              <option value="menor">Menor que a meta</option>
                            </select>
                          </td>
                          <td className="px-2 py-1.5">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={`Remover métrica ${i + 1}`}
                              onClick={() => setForm((f) => ({ ...f, metricas: f.metricas.filter((_, idx) => idx !== i) }))}
                            >
                              Remover
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setForm((f) => ({ ...f, metricas: [...f.metricas, novaMetrica('manual')] }))}>
                  + Métrica manual (ex.: vendas)
                </Button>
                {(['assiduidade', 'pontualidade', 'horas_trabalhadas'] as const)
                  .filter((fonte) => !form.metricas.some((m) => m.fonte === fonte))
                  .map((fonte) => (
                    <Button
                      key={fonte}
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setForm((f) => ({ ...f, metricas: [...f.metricas, novaMetrica(fonte)] }))}
                    >
                      + {FONTES_METRICA.find((f) => f.valor === fonte)!.rotulo}
                    </Button>
                  ))}
              </div>
              {tentou && erros.metricas && <p className="text-sm text-destructive">{erros.metricas}</p>}
            </fieldset>
          </>
        )}
      </form>
    )
  }

  return (
    <div className="space-y-4">
      {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}

      <CardPadrao
        titulo="Cargos"
        descricao="Cada cargo define o que a pessoa acessa no sistema, a regra de salário e as metas de desempenho."
        acoes={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" name="quem-pode" onClick={() => setQuemPodeAberto((v) => !v)}>
              {quemPodeAberto ? 'Fechar “Quem pode…?”' : 'Quem pode…?'}
            </Button>
            <BotaoPrimario type="button" name="novo-cargo" onClick={() => abrir()}>
              + Novo cargo
            </BotaoPrimario>
          </div>
        }
      >
        {cargos.erro && <Aviso tipo="erro" className="mb-3">{cargos.erro}</Aviso>}
        {quemPodeAberto && <QuemPodePainel cargos={cargos.itens} pessoas={funcionarios.itens} aoAbrirCargo={(id) => abrir(cargos.itens.find((c) => c.id === id))} />}
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <Th>Cargo</Th>
                <Th>Métricas de desempenho</Th>
                <Th>Regra de salário</Th>
                <Th>Acesso ao sistema</Th>
                <Th>Desconto máximo</Th>
                <Th>Funcionários</Th>
              </tr>
            </thead>
            <tbody>
              {cargos.carregando && <LinhasCarregando colunas={6} />}
              {!cargos.carregando && ordenados.length === 0 && <LinhaVazia colunas={6}>Nenhum cargo cadastrado. Clique em “+ Novo cargo”.</LinhaVazia>}
              {!cargos.carregando &&
                ordenados.map((c) => {
                  const regra = regraDoCargo(regras.itens, c.id)
                  const qtd = ativosDoCargo(c.id).length
                  return (
                    <LinhaTabelaClicavel key={c.id} aoClicar={() => abrir(c)} ariaLabel={`Abrir cargo ${c.nome}`}>
                      <td className="px-2 py-2 font-medium">
                        {c.nome}
                        {c.fixo && <span className="ml-2 text-xs font-normal text-muted-foreground">(fixo)</span>}
                      </td>
                      <td className="px-2 py-2 text-muted-foreground">
                        {(c.metricas ?? []).length
                          ? c.metricas.map((m) => `${m.nome} (meta ${m.meta.toLocaleString('pt-BR')}${m.unidade ? ` ${m.unidade}` : ''})`).join(' · ')
                          : '—'}
                      </td>
                      <td className="px-2 py-2 text-muted-foreground">{regra?.nome ?? 'Sem regra'}</td>
                      <td className="px-2 py-2">
                        {c.acesso?.administrador ? <BadgeStatus variante="info">Administrador</BadgeStatus> : <span className="text-muted-foreground">{resumoAcesso(c.acesso)}</span>}
                      </td>
                      <td className="px-2 py-2 text-muted-foreground">
                        {c.acesso?.administrador ? 'Sem limite' : textoDoLimite(limiteDoCargo(c.descontoMaximo)).replace(/^./, (l) => l.toUpperCase())}
                      </td>
                      <td className="px-2 py-2">
                        <BadgeStatus variante={qtd ? 'ativo' : 'inativo'}>{qtd}</BadgeStatus>
                      </td>
                    </LinhaTabelaClicavel>
                  )
                })}
            </tbody>
          </table>
        </div>
      </CardPadrao>
    </div>
  )
}

export default function PaginaCargos() {
  return (
    <ProtegerRota chaveDaPagina="cargos">
      <ConteudoCargos />
    </ProtegerRota>
  )
}
