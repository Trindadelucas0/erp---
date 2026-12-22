'use client'

/**
 * Pessoas › Contratação — admissão do colaborador.
 *
 * Fluxo principal: o RH gera um link (CPF + cargo) → o contratado preenche os dados,
 * anexa os documentos e cria a senha → o RH confere e aprova (ou devolve com motivo)
 * → o funcionário é cadastrado e o acesso vai para "Aprovações pendentes", onde o
 * Administrador libera. Toda admissão começa pelo link: não há admissão feita só pelo RH.
 * O CPF segue o cadastro compartilhado: se a pessoa já existe, os dados são reaproveitados.
 */
import { FormEvent, useMemo, useRef, useState } from 'react'
import { ModalConfirmacao } from '@/components/compartilhado/modal-confirmacao'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { LinhaTabelaClicavel } from '@/components/compartilhado/linha-tabela-clicavel'
import { Abas } from '@/components/ui/abas'
import { BadgeStatus } from '@/components/ui/badge-status'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { ComboboxBanco } from '@/components/ui/combobox-banco'
import { EVENTO_APROVACOES } from '@/components/layout/botao-aprovacoes-pendentes'
import { Modal } from '@/components/ui/modal'
import { clienteHttp } from '@/services/api'
import { useConsultaDocumento } from '@/hooks/use-consulta-documento'
import { mascaraCpf, mascaraTelefone, mascaraCep } from '@/lib/documentos'
import { mesclarTexto } from '@/lib/mesclar-pre-preenchimento'
import { cn } from '@/lib/utils'
import { AreaTexto, Aviso, LinhaVazia, LinhasCarregando, SelectNativo, Th, dataBr, mensagemDeErroApi, useColecao } from '@/components/pessoas/comum'
import {
  DOCUMENTOS_ADMISSAO,
  ESTADOS_CIVIS,
  GRAUS_INSTRUCAO,
  PARENTESCOS,
  RACAS_COR,
  documentoExigido,
  normalizarDocumentos,
  ROTULO_STATUS_ADMISSAO,
  SEXOS,
  validarPis,
  novaAdmissao,
  pendenciasDaAdmissao,
  progressoDocumentos,
  type Admissao,
} from '@/lib/rh/admissao'
import { formatarMoeda, formatarValor, interpretarValor } from '@/lib/rh/folha'
import { CONTRATOS_EXPERIENCIA_SUGERIDOS } from '@/lib/funcionarios'
import { resumoJornada, type Jornada } from '@/lib/rh/jornadas'
import type { Cargo } from '@/lib/rh/desempenho'
import { urlPublicaDoApp } from '@/lib/url-publica'
import { validarCpf } from '@/lib/documentos'
import { EditorTrajetoVt } from '@/components/pessoas/editor-trajeto-vt'
import { acimaDoTeto, custoDia, descreverTrajeto, limparTrechos, trajetoAjustado, validarTrechos, type LinhaTransporte, type TrechoVT } from '@/lib/rh/vale-transporte'

/** O link precisa abrir no celular do contratado: "localhost" só funciona neste computador. */
function avisoEnderecoLocal(link: string): string {
  return /\/\/(localhost|127\.0\.0\.1)[:/]/.test(link)
    ? 'Atenção: este endereço (localhost) só abre neste computador. Para o contratado abrir de casa, o sistema precisa estar publicado na internet; na mesma rede, use o IP deste computador (ex.: http://192.168.0.222:3333).'
    : ''
}

type Empresa = { id: string; name: string; active?: boolean }
type FormAdmissao = Omit<Admissao, 'id' | 'salario'>
type Aba = 'pessoais' | 'contrato' | 'documentos'

function paraForm(a?: Admissao): FormAdmissao {
  // Admissões antigas não têm os campos novos: completa com os padrões.
  const base = a ? { ...novaAdmissao(), ...a } : { ...novaAdmissao(), id: '' }
  // O salário não é da admissão (vem da regra de salário do cargo): fica fora do formulário.
  const { id: _id, salario: _salario, ...resto } = base
  return { ...resto, documentos: normalizarDocumentos(base.documentos), cpf: base.cpf ? mascaraCpf(base.cpf) : '' }
}

function paraCorpo(f: FormAdmissao): Omit<Admissao, 'id'> {
  return { ...f, cpf: f.cpf.replace(/\D/g, ''), nome: f.nome.trim(), salario: null }
}

function ConteudoContratacao() {
  const admissoes = useColecao<Admissao>('/admissoes', 'admissoes')
  const cargos = useColecao<Cargo>('/cargos', 'cargos')
  const jornadas = useColecao<Jornada>('/jornadas', 'jornadas')
  const empresas = useColecao<Empresa>('/companies', 'empresas')
  const [aberto, setAberto] = useState(false)
  const [idEdicao, setIdEdicao] = useState<string | null>(null)
  const [form, setForm] = useState<FormAdmissao>(paraForm())
  const [aba, setAba] = useState<Aba>('pessoais')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const [avisoCpf, setAvisoCpf] = useState<{ tipo: 'info' | 'erro'; texto: string } | null>(null)
  const [criarAcesso, setCriarAcesso] = useState(false)
  const [senhaAcesso, setSenhaAcesso] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [observacaoAprovacao, setObservacaoAprovacao] = useState('')
  const [gerandoLink, setGerandoLink] = useState(false)
  const [motivoDevolucao, setMotivoDevolucao] = useState('')
  const [devolvendo, setDevolvendo] = useState(false)
  // Aprovar pede antes a confirmação de cargo, jornada e data de admissão (com o salário do cargo).
  const [confirmandoAprovacao, setConfirmandoAprovacao] = useState(false)
  const [salarioCargo, setSalarioCargo] = useState<{ salario: number | null; origem: string } | null>(null)
  // Vale-transporte: o RH aprova (ou define) o trajeto junto com a contratação.
  const [linhasVt, setLinhasVt] = useState<LinhaTransporte[] | null>(null)
  const [tetoVt, setTetoVt] = useState<number | null>(null)
  const [vtAprovado, setVtAprovado] = useState<TrechoVT[]>([])
  const [vtMotivo, setVtMotivo] = useState('')
  const [linkCopiado, setLinkCopiado] = useState(false)
  const formRef = useRef(form)
  formRef.current = form
  const concluida = form.status === 'concluida'
  const travado = concluida || form.status === 'cancelada'
  const comContratado = form.status === 'aguardando_contratado'
  const emConferencia = form.status === 'em_conferencia'
  const linkDoContratado = form.linkToken ? `${urlPublicaDoApp()}/admissao/${form.linkToken}` : ''

  const { aoSairDocumento, verificandoDocumento, resetarConsulta } = useConsultaDocumento({
    getForm: () => ({ documento: formRef.current.cpf, tipo: 'PF' }),
    getModoEdicao: () => travado,
    endpointPorDocumento: '/funcionarios/por-documento',
    tocarCampo: () => undefined,
    aoAplicarDadosCnpj: () => undefined,
    aoProcessarResposta: (data) => {
      if (!data.encontrado) return setAvisoCpf(null)
      if (data.temPapelFuncionario) {
        return setAvisoCpf({ tipo: 'erro', texto: `Este CPF já é funcionário: ${data.pessoa?.nome}. Não é preciso admitir de novo.` })
      }
      const p = (data.pessoa ?? {}) as Record<string, string | null | undefined>
      setAvisoCpf({ tipo: 'info', texto: `Pessoa já cadastrada (${(data.papeis ?? []).join(', ')}): ${p.nome}. Dados pessoais reaproveitados do cadastro existente.` })
      setForm((f) => ({
        ...f,
        nome: mesclarTexto(f.nome, p.nome ?? ''),
        rg: mesclarTexto(f.rg, p.rg ?? ''),
        dataNascimento: mesclarTexto(f.dataNascimento, p.dataNascimento ?? ''),
        telefone: mesclarTexto(f.telefone, p.telefone ? mascaraTelefone(p.telefone) : ''),
        email: mesclarTexto(f.email, p.email ?? ''),
        cep: mesclarTexto(f.cep, p.cep ? mascaraCep(p.cep) : ''),
        logradouro: mesclarTexto(f.logradouro, p.logradouro ?? ''),
        numero: mesclarTexto(f.numero, p.numero ?? ''),
        bairro: mesclarTexto(f.bairro, p.bairro ?? ''),
        cidade: mesclarTexto(f.cidade, p.cidade ?? ''),
        estado: mesclarTexto(f.estado, p.estado ?? ''),
      }))
    },
  })

  const pendencias = useMemo(() => pendenciasDaAdmissao(paraCorpo(form)), [form])
  const prog = progressoDocumentos(form)
  const cpfDuplicado = avisoCpf?.tipo === 'erro'

  function set<K extends keyof FormAdmissao>(campo: K, valor: FormAdmissao[K]) {
    setForm((f) => ({ ...f, [campo]: valor }))
  }

  function abrir(a?: Admissao) {
    resetarConsulta()
    setIdEdicao(a?.id ?? null)
    setCriarAcesso(false)
    setSenhaAcesso('')
    setObservacaoAprovacao('')
    setMotivoDevolucao('')
    setDevolvendo(false)
    setConfirmandoAprovacao(false)
    setSalarioCargo(null)
    setLinkCopiado(false)
    const f = paraForm(a)
    if (!a && empresas.itens.length === 1) f.empresaIds = [empresas.itens[0].id]
    setForm(f)
    setAba('pessoais')
    setErro('')
    setAvisoCpf(null)
    setAberto(true)
  }

  async function salvarRascunho(): Promise<string | null> {
    const corpo = paraCorpo(form)
    // Toda admissão nasce do link do contratado, então aqui sempre é edição.
    if (!idEdicao) throw new Error('Gere o link para o contratado para começar a admissão.')
    await clienteHttp.put(`/admissoes/${idEdicao}`, corpo)
    return idEdicao
  }

  async function salvar(e?: FormEvent) {
    e?.preventDefault()
    if (!form.nome.trim() && !form.cpf.trim()) return setErro('Informe pelo menos o CPF ou o nome para salvar.')
    setSalvando(true)
    setErro('')
    try {
      await salvarRascunho()
      setMensagem(`Admissão de ${form.nome || form.cpf} salva. Faltam ${pendencias.length} item(ns) para concluir.`)
      setAberto(false)
      await admissoes.recarregar()
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível salvar.'))
    } finally {
      setSalvando(false)
    }
  }

  async function carregarSalarioCargo(cargoId: string) {
    setSalarioCargo(null)
    if (!cargoId) return setSalarioCargo({ salario: null, origem: 'Escolha o cargo.' })
    try {
      const { data } = await clienteHttp.get<{ salario: number | null; origem: string }>(`/admissoes/salario-cargo/${encodeURIComponent(cargoId)}`)
      setSalarioCargo(data)
    } catch {
      setSalarioCargo({ salario: null, origem: 'Não foi possível consultar o salário do cargo.' })
    }
  }

  /** Primeiro passo do "Aprovar": confere o que falta e abre a confirmação de cargo, jornada e data. */
  async function abrirConfirmacaoAprovacao() {
    if (comContratado) return setErro('O contratado ainda não enviou os dados pelo link.')
    if (pendencias.length) return setErro(`Para aprovar, falta: ${pendencias.join(', ')}.`)
    setErro('')
    setDevolvendo(false)
    setConfirmandoAprovacao(true)
    // A aprovação do VT começa pelo que o contratado declarou (pode estar vazio).
    setVtAprovado(limparTrechos(form.vtTrajeto))
    setVtMotivo('')
    if (!linhasVt) {
      clienteHttp
        .get<{ linhas?: LinhaTransporte[]; tetoDia?: number | null }>('/linhas-transporte')
        .then(({ data }) => {
          setLinhasVt(data.linhas ?? [])
          setTetoVt(data.tetoDia ?? null)
        })
        .catch(() => setLinhasVt([]))
    }
    await carregarSalarioCargo(form.cargoId)
  }

  const vtDeclarado = limparTrechos(form.vtTrajeto)
  const vtAjustado = vtDeclarado.length > 0 && trajetoAjustado(vtDeclarado, vtAprovado)
  /** Erro do VT para aprovar (vazio = ok). */
  function erroVt(): string {
    if (!form.optaValeTransporte) return ''
    if (!vtAprovado.length) return 'Vale-transporte: defina o trajeto aprovado (ou desmarque o vale-transporte na aba Dados pessoais).'
    const e = validarTrechos(vtAprovado, linhasVt ?? [], false)
    if (e) return `Vale-transporte: ${e}`
    if (vtAjustado && !vtMotivo.trim()) return 'Vale-transporte: o trajeto aprovado é diferente do declarado. Informe o motivo.'
    return ''
  }

  async function concluir() {
    if (comContratado) return setErro('O contratado ainda não enviou os dados pelo link.')
    if (pendencias.length) return setErro(`Para aprovar, falta: ${pendencias.join(', ')}.`)
    if (cpfDuplicado) return setErro(avisoCpf?.texto ?? 'CPF já é funcionário.')
    if (criarAcesso && senhaAcesso.length < 8) return setErro('A senha de acesso precisa ter pelo menos 8 caracteres.')
    const problemaVt = erroVt()
    if (problemaVt) return setErro(problemaVt)
    setSalvando(true)
    setErro('')
    try {
      const id = await salvarRascunho()
      // A senha vai só na aprovação (não fica gravada na admissão).
      await clienteHttp.post(`/admissoes/${id}/concluir`, {
        acesso: { habilitado: criarAcesso, senha: criarAcesso ? senhaAcesso : '' },
        observacaoAprovacao: observacaoAprovacao.trim(),
        vtAprovado: form.optaValeTransporte ? vtAprovado : [],
        vtMotivo: vtAjustado ? vtMotivo.trim() : '',
      })
      const pedeAcesso = criarAcesso || !!form.temSenha
      setMensagem(
        `Contratação de ${form.nome} aprovada. ${form.nome} já aparece em Cadastros › Funcionários` +
          (pedeAcesso
            ? '. Foi para o Administrador em “Aprovações pendentes”: ao aprovar, ele libera o acesso e envia o contrato de trabalho para assinatura.'
            : '.')
      )
      setConfirmandoAprovacao(false)
      // Atualiza na hora o contador "Aprovações" da barra superior.
      window.dispatchEvent(new Event(EVENTO_APROVACOES))
      setSenhaAcesso('')
      setAberto(false)
      await admissoes.recarregar()
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível aprovar a contratação.'))
      await admissoes.recarregar()
    } finally {
      setSalvando(false)
    }
  }

  const [confirmandoCancelamento, setConfirmandoCancelamento] = useState(false)

  async function cancelarAdmissao() {
    if (!idEdicao) return setAberto(false)
    setConfirmandoCancelamento(false)
    setSalvando(true)
    setErro('')
    try {
      await clienteHttp.put(`/admissoes/${idEdicao}`, { status: 'cancelada' })
      setMensagem(`Admissão de ${form.nome || form.cpf} cancelada.`)
      setAberto(false)
      await admissoes.recarregar()
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível cancelar a admissão.'))
    } finally {
      setSalvando(false)
    }
  }

  async function devolver() {
    if (!idEdicao) return
    if (!motivoDevolucao.trim()) return setErro('Escreva o que o contratado precisa corrigir.')
    setSalvando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.post<{ admissao: Admissao }>(`/admissoes/${idEdicao}/devolver`, { motivo: motivoDevolucao.trim() })
      setForm(paraForm(data.admissao))
      setDevolvendo(false)
      setMotivoDevolucao('')
      setMensagem(`Admissão de ${form.nome || form.cpf} recusada e o link foi reaberto. Avise o colaborador para abrir o mesmo link: o motivo aparece no topo da página.`)
      await admissoes.recarregar()
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível recusar.'))
    } finally {
      setSalvando(false)
    }
  }

  async function gerarNovoLink() {
    if (!idEdicao || !window.confirm('Gerar um novo link? O link anterior deixa de funcionar.')) return
    setSalvando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.post<{ admissao: Admissao }>(`/admissoes/${idEdicao}/novo-link`)
      setForm(paraForm(data.admissao))
      setLinkCopiado(false)
      await admissoes.recarregar()
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível gerar o link.'))
    } finally {
      setSalvando(false)
    }
  }

  async function copiar(link: string) {
    try {
      await navigator.clipboard.writeText(link)
      setLinkCopiado(true)
    } catch {
      setErro('Não foi possível copiar. Selecione o link e copie manualmente.')
    }
  }

  async function abrirArquivo(arquivoId: string) {
    if (!idEdicao) return
    try {
      const { data } = await clienteHttp.get<{ nome: string; tipo: string; conteudoBase64: string }>(`/admissoes/${idEdicao}/arquivos/${arquivoId}`)
      const bytes = Uint8Array.from(atob(data.conteudoBase64), (c) => c.charCodeAt(0))
      const url = URL.createObjectURL(new Blob([bytes], { type: data.tipo }))
      window.open(url, '_blank', 'noopener')
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível abrir o arquivo.'))
    }
  }

  const ordemStatus: Record<string, number> = { em_conferencia: 0, aguardando_contratado: 1, em_andamento: 2, concluida: 3, cancelada: 4 }
  const lista = [...admissoes.itens].sort((a, b) => (ordemStatus[a.status] ?? 9) - (ordemStatus[b.status] ?? 9) || (b.dataAdmissao ?? '').localeCompare(a.dataAdmissao ?? ''))
  const nomeCargo = (id: string) => cargos.itens.find((c) => c.id === id)?.nome ?? '—'

  return (
    <div className="space-y-4">
      <ModalConfirmacao
        aberto={confirmandoCancelamento}
        titulo="Cancelar esta admissão?"
        mensagem={`A admissão de ${form.nome || form.cpf || 'sem nome'} será encerrada e o link do contratado para de funcionar. Não dá para voltar: seria preciso começar outra, com todos os documentos.`}
        textoConfirmar="Cancelar a admissão"
        textoCancelar="Voltar"
        aoConfirmar={() => void cancelarAdmissao()}
        aoCancelar={() => setConfirmandoCancelamento(false)}
      />
      {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}
      <CardPadrao
        titulo="Contratação"
        descricao="Gere o link para o contratado preencher os dados e anexar os documentos. Depois confira e aprove: o funcionário é cadastrado e o acesso vai para o Administrador liberar."
        acoes={
          <div className="flex flex-wrap gap-2">
            <BotaoPrimario type="button" name="gerar-link-contratado" onClick={() => setGerandoLink(true)}>
              + Gerar link para o contratado
            </BotaoPrimario>
          </div>
        }
      >
        {admissoes.erro && <Aviso tipo="erro" className="mb-3">{admissoes.erro}</Aviso>}
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <Th>Nome</Th>
                <Th>CPF</Th>
                <Th>Cargo</Th>
                <Th>Admissão</Th>
                <Th>Documentos</Th>
                <Th>Situação</Th>
              </tr>
            </thead>
            <tbody>
              {admissoes.carregando && <LinhasCarregando colunas={6} />}
              {!admissoes.carregando && !lista.length && <LinhaVazia colunas={6}>Nenhuma admissão. Clique em “+ Nova admissão”.</LinhaVazia>}
              {lista.map((a) => {
                const p = progressoDocumentos(a)
                return (
                  <LinhaTabelaClicavel key={a.id} aoClicar={() => abrir(a)} ariaLabel={`Abrir admissão de ${a.nome || a.cpf}`}>
                    <td className="px-2 py-2 font-medium">{a.nome || '(sem nome)'}</td>
                    <td className="px-2 py-2 font-mono text-muted-foreground">{a.cpf ? mascaraCpf(a.cpf) : '—'}</td>
                    <td className="px-2 py-2">{nomeCargo(a.cargoId)}</td>
                    <td className="px-2 py-2">{dataBr(a.dataAdmissao)}</td>
                    <td className="px-2 py-2">
                      {p.obrigatoriosEntregues}/{p.obrigatorios} obrigatórios · {p.entregues}/{p.total} no total
                    </td>
                    <td className="px-2 py-2">
                      <BadgeStatus variante={a.status === 'concluida' ? 'sucesso' : a.status === 'cancelada' ? 'inativo' : a.status === 'em_conferencia' ? 'info' : 'pendente'}>
                        {ROTULO_STATUS_ADMISSAO[a.status] ?? a.status}
                      </BadgeStatus>
                    </td>
                  </LinhaTabelaClicavel>
                )
              })}
            </tbody>
          </table>
        </div>
      </CardPadrao>

      <Modal
        aberto={aberto}
        aoFechar={() => !salvando && setAberto(false)}
        titulo={idEdicao ? `Admissão — ${form.nome || form.cpf}` : 'Nova admissão'}
        descricao={
          concluida
            ? 'Contratação aprovada — o funcionário já foi cadastrado.'
            : comContratado
              ? 'Aguardando o contratado preencher pelo link. Você pode ajustar os dados do contrato.'
              : emConferencia
                ? 'O contratado enviou os dados. Confira tudo e aprove, ou recuse dizendo o que precisa corrigir.'
                : 'Salve quando quiser e continue depois. Aprove quando tudo estiver entregue.'
        }
        largura="4xl"
        alturaMinimaConteudo="lg"
        rodape={
          travado ? (
            <Button type="button" variant="outline" onClick={() => setAberto(false)}>Fechar</Button>
          ) : (
            <>
              {idEdicao && (
                <Button type="button" variant="outline" className="mr-auto text-destructive" name="cancelar-admissao" onClick={() => setConfirmandoCancelamento(true)} disabled={salvando}>
                  Cancelar admissão
                </Button>
              )}
              <Button type="button" variant="outline" onClick={() => setAberto(false)} disabled={salvando}>Fechar</Button>
              {emConferencia && (
                <Button type="button" variant="outline" name="recusar-contratacao" onClick={() => { setConfirmandoAprovacao(false); setDevolvendo(true) }} disabled={salvando}>
                  Recusar e pedir correção
                </Button>
              )}
              <Button type="submit" form="form-admissao" variant="outline" name="salvar-admissao" disabled={salvando}>
                {salvando ? 'Salvando...' : comContratado ? 'Salvar dados do contrato' : 'Salvar e continuar depois'}
              </Button>
              {!comContratado && (
                <BotaoPrimario type="button" name="aprovar-contratacao" onClick={() => void abrirConfirmacaoAprovacao()} disabled={salvando || cpfDuplicado}>
                  Aprovar contratação
                </BotaoPrimario>
              )}
            </>
          )
        }
      >
        <form id="form-admissao" onSubmit={salvar} noValidate className="space-y-4">
          {erro && <Aviso tipo="erro">{erro}</Aviso>}
          {(comContratado || emConferencia) && linkDoContratado && (
            <div className="space-y-2 rounded-md border border-border p-3 text-sm">
              <label htmlFor="link-contratado" className="font-medium">
                Link do contratado (vale até {dataBr(form.linkExpiraEm ?? '')})
              </label>
              <div className="flex flex-wrap gap-2">
                <input id="link-contratado" name="link-contratado" readOnly value={linkDoContratado} className="min-w-0 flex-1 max-sm:basis-full rounded-md border border-border bg-muted/40 px-2 py-1 font-mono text-xs" onFocus={(e) => e.target.select()} />
                <Button type="button" size="sm" variant="outline" name="copiar-link" onClick={() => void copiar(linkDoContratado)}>
                  {linkCopiado ? 'Copiado' : 'Copiar link'}
                </Button>
                <Button type="button" size="sm" variant="outline" name="novo-link" onClick={() => void gerarNovoLink()} disabled={salvando}>
                  Gerar novo link
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">O contratado abre o link, confirma o CPF e preenche. {avisoEnderecoLocal(linkDoContratado)}</p>
            </div>
          )}
          {comContratado && (
            <Aviso>
              {form.devolucao
                ? `Recusada em ${new Date(form.devolucao.em).toLocaleString('pt-BR')} por ${form.devolucao.por}: “${form.devolucao.motivo}”. O link foi reaberto; aguardando o contratado corrigir.`
                : 'Aguardando o contratado preencher os dados e anexar os documentos. Quando ele enviar, a situação muda para “Para conferir”.'}
            </Aviso>
          )}
          {emConferencia && form.enviadaEm && (
            <Aviso>Enviada pelo contratado em {new Date(form.enviadaEm).toLocaleString('pt-BR')}. Confira os dados e abra os anexos na aba Documentos.</Aviso>
          )}
          {confirmandoAprovacao && (
            <section aria-labelledby="titulo-confirmar-aprovacao" className="space-y-3 rounded-md border-2 border-primary/60 p-3">
              <h3 id="titulo-confirmar-aprovacao" className="text-sm font-semibold">
                Confirme antes de aprovar
              </h3>
              <p className="text-xs text-muted-foreground">
                Ao aprovar, {form.nome || 'o colaborador'} é cadastrado(a) como funcionário(a) e vai para o Administrador em Aprovações pendentes, que libera o acesso e
                envia o contrato de trabalho para assinatura com estes dados.
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                <SelectNativo
                  rotulo="Cargo"
                  name="confirmar-cargoId"
                  obrigatorio
                  valor={form.cargoId}
                  aoMudar={(v) => { set('cargoId', v); void carregarSalarioCargo(v) }}
                  opcoes={cargos.itens.map((c) => ({ valor: c.id, rotulo: c.nome }))}
                />
                <SelectNativo
                  rotulo="Jornada"
                  name="confirmar-jornadaId"
                  obrigatorio
                  valor={form.jornadaId}
                  aoMudar={(v) => set('jornadaId', v)}
                  opcoes={jornadas.itens.map((j) => ({ valor: j.id, rotulo: j.nome }))}
                  dica={(() => {
                    const j = jornadas.itens.find((x) => x.id === form.jornadaId)
                    return j ? resumoJornada(j) : undefined
                  })()}
                />
                <InputPadrao rotulo="Data de admissão" name="confirmar-dataAdmissao" type="date" obrigatorio value={form.dataAdmissao} onChange={(e) => set('dataAdmissao', e.target.value)} />
              </div>
              {/* O salário não se define aqui: vem da regra de salário do cargo (Pessoas › Salários). */}
              <p className="text-sm" role="status">
                <span className="font-medium">Salário: </span>
                {salarioCargo === null ? (
                  <span className="text-muted-foreground">consultando o salário do cargo...</span>
                ) : salarioCargo.salario ? (
                  <strong>
                    {formatarMoeda(salarioCargo.salario)} ({salarioCargo.origem})
                  </strong>
                ) : (
                  <span className="text-destructive">
                    {salarioCargo.origem} Cadastre a regra de salário do cargo em Pessoas › Salários: sem salário, o contrato de trabalho não é gerado.
                  </span>
                )}
              </p>
              <section aria-labelledby="titulo-confirmar-vt" className="space-y-2 rounded-md border border-border p-3">
                <h4 id="titulo-confirmar-vt" className="text-sm font-semibold">
                  Vale-transporte
                </h4>
                {!form.optaValeTransporte ? (
                  <p className="text-sm text-muted-foreground">Não usa: o contratado não pediu vale-transporte.</p>
                ) : linhasVt === null ? (
                  <p className="text-sm text-muted-foreground">Carregando as linhas...</p>
                ) : (
                  <>
                    <p className="text-sm">
                      {vtDeclarado.length ? (
                        <>
                          Declarado pelo contratado: <strong>{descreverTrajeto(vtDeclarado, linhasVt)}</strong> — {formatarMoeda(custoDia(vtDeclarado, linhasVt))} por dia.
                        </>
                      ) : (
                        <span className="text-destructive">O contratado não informou o trajeto: defina abaixo (combine com ele).</span>
                      )}
                    </p>
                    <EditorTrajetoVt
                      prefixo="contratacao-vt"
                      rotulo="Trajeto aprovado (é o que vale no contracheque; troque por linhas mais baratas, se houver)"
                      trechos={vtAprovado}
                      linhas={linhasVt}
                      aoMudar={setVtAprovado}
                      soAtivas={false}
                    />
                    {acimaDoTeto(custoDia(vtAprovado, linhasVt), { tetoDia: tetoVt }) && (
                      <Aviso tipo="alerta">
                        {formatarMoeda(custoDia(vtAprovado, linhasVt))} por dia, acima do teto de {formatarMoeda(tetoVt ?? 0)}: confira se há linha mais barata.
                      </Aviso>
                    )}
                    {vtAjustado && (
                      <>
                        <p className="text-sm">
                          {custoDia(vtAprovado, linhasVt) < custoDia(vtDeclarado, linhasVt)
                            ? `Economia de ${formatarMoeda(custoDia(vtDeclarado, linhasVt) - custoDia(vtAprovado, linhasVt))} por dia em relação ao declarado.`
                            : 'O aprovado é diferente do declarado.'}
                        </p>
                        <AreaTexto
                          rotulo="Motivo do ajuste (obrigatório)"
                          name="contratacao-vt-motivo"
                          valor={vtMotivo}
                          placeholder="Ex.: linha 0.112 faz o mesmo trajeto e é mais barata"
                          aoMudar={(v) => setVtMotivo(v.slice(0, 300))}
                        />
                      </>
                    )}
                  </>
                )}
              </section>
              {erroVt() && confirmandoAprovacao && form.optaValeTransporte && linhasVt !== null && <p className="text-sm text-destructive">{erroVt()}</p>}
              <div className="flex flex-wrap gap-2">
                <BotaoPrimario type="button" name="confirmar-aprovacao" onClick={() => void concluir()} disabled={salvando || !form.cargoId || !form.jornadaId || !form.dataAdmissao}>
                  {salvando ? 'Aprovando...' : 'Confirmar e aprovar'}
                </BotaoPrimario>
                <Button type="button" variant="outline" name="cancelar-aprovacao" onClick={() => setConfirmandoAprovacao(false)} disabled={salvando}>
                  Voltar
                </Button>
              </div>
            </section>
          )}
          {devolvendo && emConferencia && (
            <div className="space-y-2 rounded-md border border-amber-500/50 p-3">
              <AreaTexto
                rotulo="O que o colaborador precisa corrigir (obrigatório) — aparece no topo do link dele"
                name="motivoDevolucao"
                valor={motivoDevolucao}
                aoMudar={setMotivoDevolucao}
                placeholder="Ex.: a foto do RG está ilegível; envie frente e verso"
              />
              <div className="flex gap-2">
                <BotaoPrimario type="button" name="confirmar-recusa" onClick={() => void devolver()} disabled={salvando}>
                  Recusar e reabrir o link
                </BotaoPrimario>
                <Button type="button" variant="outline" name="cancelar-devolucao" onClick={() => setDevolvendo(false)}>
                  Cancelar
                </Button>
              </div>
            </div>
          )}
          {!travado && !comContratado && (
            <Aviso tipo={pendencias.length ? 'alerta' : 'sucesso'}>
              {pendencias.length ? (
                <>
                  <strong>Para aprovar, falta ({pendencias.length}):</strong> {pendencias.join(' · ')}
                </>
              ) : (
                'Tudo pronto. Clique em “Aprovar contratação” para cadastrar o funcionário.'
              )}
            </Aviso>
          )}
          <Abas
            abaAtiva={aba}
            aoMudar={(id) => setAba(id as Aba)}
            abas={[
              { id: 'pessoais', rotulo: '1. Dados pessoais' },
              { id: 'contrato', rotulo: '2. Contrato' },
              { id: 'documentos', rotulo: `3. Documentos (${prog.entregues}/${prog.total})` },
            ]}
          />
          {comContratado && aba !== 'contrato' && (
            <p className="text-xs text-muted-foreground">Enquanto o contratado preenche, os dados pessoais e os documentos ficam só para leitura. O contrato (aba 2) pode ser ajustado.</p>
          )}
          <fieldset disabled={travado || salvando || (comContratado && aba !== 'contrato')} className="space-y-3">
            {aba === 'pessoais' && (
              <>
                <div className="grid gap-3 sm:grid-cols-[14rem_1fr]">
                  <div>
                    <InputPadrao
                      rotulo="CPF"
                      name="cpf"
                      obrigatorio
                      inputMode="numeric"
                      placeholder="000.000.000-00"
                      value={form.cpf}
                      onChange={(e) => { setAvisoCpf(null); set('cpf', mascaraCpf(e.target.value)) }}
                      onBlur={() => aoSairDocumento()}
                      mensagemDeErro={cpfDuplicado ? avisoCpf?.texto : undefined}
                    />
                    {verificandoDocumento && <p className="mt-1 text-xs text-muted-foreground">Verificando CPF no sistema…</p>}
                  </div>
                  <InputPadrao rotulo="Nome completo" name="nome" obrigatorio value={form.nome} onChange={(e) => set('nome', e.target.value)} />
                </div>
                {avisoCpf?.tipo === 'info' && <Aviso>{avisoCpf.texto}</Aviso>}
                <div className="grid gap-3 sm:grid-cols-3">
                  <InputPadrao rotulo="RG" name="rg" value={form.rg} onChange={(e) => set('rg', e.target.value)} />
                  <InputPadrao rotulo="Data de nascimento" name="dataNascimento" type="date" obrigatorio value={form.dataNascimento} onChange={(e) => set('dataNascimento', e.target.value)} />
                  <InputPadrao rotulo="PIS/PASEP" name="pis" inputMode="numeric" value={form.pis} onChange={(e) => set('pis', e.target.value)} mensagemDeErro={form.pis && !validarPis(form.pis) ? 'PIS/PASEP inválido: confira os 11 dígitos.' : undefined} />
                  <InputPadrao rotulo="Telefone" name="telefone" value={form.telefone} onChange={(e) => set('telefone', mascaraTelefone(e.target.value))} />
                  <InputPadrao rotulo="E-mail" name="email" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} className="sm:col-span-2" />
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <SelectNativo rotulo="Sexo" name="sexo" obrigatorio valor={form.sexo} aoMudar={(v) => set('sexo', v)} opcoes={SEXOS.map((o) => ({ valor: o.valor, rotulo: o.rotulo }))} />
                  <SelectNativo rotulo="Raça/cor" name="racaCor" obrigatorio valor={form.racaCor} aoMudar={(v) => set('racaCor', v)} opcoes={RACAS_COR.map((o) => ({ valor: o.valor, rotulo: o.rotulo }))} />
                  <SelectNativo rotulo="Estado civil" name="estadoCivil" obrigatorio valor={form.estadoCivil} aoMudar={(v) => set('estadoCivil', v)} opcoes={ESTADOS_CIVIS.map((o) => ({ valor: o.valor, rotulo: o.rotulo }))} />
                  <SelectNativo rotulo="Grau de instrução" name="grauInstrucao" obrigatorio valor={form.grauInstrucao} aoMudar={(v) => set('grauInstrucao', v)} opcoes={GRAUS_INSTRUCAO.map((o) => ({ valor: o.valor, rotulo: o.rotulo }))} />
                  <InputPadrao rotulo="Nacionalidade" name="nacionalidade" value={form.nacionalidade} onChange={(e) => set('nacionalidade', e.target.value)} />
                </div>
                <div className="grid gap-3 sm:grid-cols-[10rem_1fr_7rem]">                  <InputPadrao rotulo="CEP" name="cep" value={form.cep} onChange={(e) => set('cep', mascaraCep(e.target.value))} />
                  <InputPadrao rotulo="Logradouro" name="logradouro" value={form.logradouro} onChange={(e) => set('logradouro', e.target.value)} />
                  <InputPadrao rotulo="Número" name="numero" value={form.numero} onChange={(e) => set('numero', e.target.value)} />
                </div>
                <div className="grid gap-3 sm:grid-cols-[1fr_1fr_6rem]">
                  <InputPadrao rotulo="Bairro" name="bairro" value={form.bairro} onChange={(e) => set('bairro', e.target.value)} />
                  <InputPadrao rotulo="Cidade" name="cidade" value={form.cidade} onChange={(e) => set('cidade', e.target.value)} />
                  <InputPadrao rotulo="UF" name="estado" maxLength={2} value={form.estado} onChange={(e) => set('estado', e.target.value.toUpperCase())} />
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <label htmlFor="admissao-primeiro-emprego" className="flex cursor-pointer items-start gap-2 self-end rounded-md border border-border p-3 text-sm">
                    <input id="admissao-primeiro-emprego" name="primeiroEmprego" type="checkbox" className="mt-0.5 size-4" checked={!!form.primeiroEmprego} onChange={(e) => set('primeiroEmprego', e.target.checked)} />
                    Primeiro emprego (sem PIS)
                  </label>
                  <InputPadrao rotulo="Filhos com menos de 14 anos" name="filhosMenores14" type="number" min={0} value={String(form.filhosMenores14 ?? 0)} onChange={(e) => set('filhosMenores14', Math.max(0, Math.floor(Number(e.target.value) || 0)))} />
                </div>
                <fieldset className="space-y-2 rounded-md border border-border p-3">
                  <legend className="px-1 text-sm font-semibold">Conta para o salário</legend>
                  <p className="text-xs text-muted-foreground">Ao aprovar, a conta e o PIX vão para o cadastro de contas da pessoa (o mesmo de cliente e fornecedor).</p>
                  <div className="grid gap-3 sm:grid-cols-3 sm:items-end">
                    <ComboboxBanco valor={form.banco ?? ''} aoMudar={(v) => set('banco', v)} disabled={travado || salvando || comContratado} />
                    <InputPadrao rotulo="Agência" name="agencia" value={form.agencia ?? ''} onChange={(e) => set('agencia', e.target.value)} />
                    <div className="grid grid-cols-[1fr_5rem] gap-2">
                      <InputPadrao rotulo="Conta" name="conta" value={form.conta ?? ''} onChange={(e) => set('conta', e.target.value)} />
                      <InputPadrao rotulo="Dígito" name="digitoConta" maxLength={2} value={form.digitoConta ?? ''} onChange={(e) => set('digitoConta', e.target.value.toUpperCase())} />
                    </div>
                    <SelectNativo
                      rotulo="Tipo de conta"
                      name="tipoConta"
                      valor={form.tipoConta ?? ''}
                      aoMudar={(v) => set('tipoConta', v === 'corrente' || v === 'poupanca' ? v : '')}
                      opcoes={[{ valor: 'corrente', rotulo: 'Corrente' }, { valor: 'poupanca', rotulo: 'Poupança' }]}
                    />
                    <InputPadrao rotulo="Chave PIX" name="chavePix" value={form.chavePix ?? ''} onChange={(e) => set('chavePix', e.target.value)} className="sm:col-span-2" />
                  </div>
                </fieldset>
                <fieldset className="space-y-2 rounded-md border border-border p-3">
                  <legend className="px-1 text-sm font-semibold">Contato para emergência</legend>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <InputPadrao rotulo="Nome" name="emergenciaNome" value={form.emergenciaNome ?? ''} onChange={(e) => set('emergenciaNome', e.target.value)} />
                    <InputPadrao rotulo="Telefone" name="emergenciaTelefone" value={form.emergenciaTelefone ?? ''} onChange={(e) => set('emergenciaTelefone', mascaraTelefone(e.target.value))} />
                    <SelectNativo
                      rotulo="Grau de parentesco"
                      name="emergenciaParentesco"
                      valor={form.emergenciaParentesco ?? ''}
                      aoMudar={(v) => set('emergenciaParentesco', v)}
                      opcoes={PARENTESCOS.map((p) => ({ valor: p, rotulo: p }))}
                    />
                  </div>
                </fieldset>
                <div className="flex justify-end">
                  <Button type="button" variant="outline" onClick={() => setAba('contrato')}>Próximo: Contrato →</Button>
                </div>
              </>
            )}

            {aba === 'contrato' && (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <SelectNativo
                    rotulo="Cargo"
                    name="cargoId"
                    obrigatorio
                    valor={form.cargoId}
                    aoMudar={(v) => set('cargoId', v)}
                    opcoes={cargos.itens.map((c) => ({ valor: c.id, rotulo: c.nome }))}
                    placeholder={cargos.itens.length ? 'Selecione o cargo...' : 'Cadastre cargos em Pessoas › Cargos'}
                  />
                  <SelectNativo
                    rotulo="Jornada"
                    name="jornadaId"
                    obrigatorio
                    valor={form.jornadaId}
                    aoMudar={(v) => set('jornadaId', v)}
                    opcoes={jornadas.itens.map((j) => ({ valor: j.id, rotulo: j.nome }))}
                    placeholder={jornadas.itens.length ? 'Selecione a jornada...' : 'Cadastre jornadas em Pessoas › Jornadas'}
                    dica={(() => {
                      const j = jornadas.itens.find((x) => x.id === form.jornadaId)
                      return j ? resumoJornada(j) : undefined
                    })()}
                  />
                  <InputPadrao rotulo="Data de admissão" name="dataAdmissao" type="date" obrigatorio value={form.dataAdmissao} onChange={(e) => set('dataAdmissao', e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <InputPadrao rotulo="Contrato de experiência (dias)" name="contratoExperiencia" placeholder="Ex.: 45/45" value={form.contratoExperiencia} onChange={(e) => set('contratoExperiencia', e.target.value)} className="sm:w-60" />
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Contratos de experiência comuns">
                    {CONTRATOS_EXPERIENCIA_SUGERIDOS.map((c) => (
                      <button key={c} type="button" onClick={() => set('contratoExperiencia', c)} aria-pressed={form.contratoExperiencia === c}
                        className={cn('rounded-md border px-2.5 py-1 text-xs font-medium', form.contratoExperiencia === c ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-accent')}>
                        {c}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-1.5" role="group" aria-labelledby="rotulo-empresas-admissao">
                  <p id="rotulo-empresas-admissao" className="text-sm font-medium">Empresas<span className="ml-0.5 text-destructive">*</span></p>
                  <div className="flex flex-wrap gap-2">
                    {empresas.itens.filter((e) => e.active !== false).map((e) => {
                      const marcada = form.empresaIds.includes(e.id)
                      return (
                        <label key={e.id} htmlFor={`adm-empresa-${e.id}`} className={cn('flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm', marcada ? 'border-primary bg-primary/5' : 'border-border')}>
                          <input id={`adm-empresa-${e.id}`} type="checkbox" name="empresaIds" checked={marcada} className="size-4"
                            onChange={() => set('empresaIds', marcada ? form.empresaIds.filter((x) => x !== e.id) : [...form.empresaIds, e.id])} />
                          {e.name}
                        </label>
                      )
                    })}
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <InputPadrao
                    rotulo="Dependentes para o IRRF"
                    name="dependentesIrrf"
                    type="number"
                    min={0}
                    value={String(form.dependentesIrrf ?? 0)}
                    onChange={(e) => set('dependentesIrrf', Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                  />
                  <label htmlFor="admissao-vale-transporte" className="flex cursor-pointer items-start gap-2 self-end rounded-md border border-border p-3 text-sm">
                    <input id="admissao-vale-transporte" name="optaValeTransporte" type="checkbox" className="mt-0.5 size-4" checked={!!form.optaValeTransporte} onChange={(e) => set('optaValeTransporte', e.target.checked)} />
                    <span>
                      Optou pelo vale-transporte
                      <span className="block text-xs text-muted-foreground">Desconto de até 6% do salário; a empresa paga o resto (Lei 7.418/1985).</span>
                    </span>
                  </label>
                </div>
                <Aviso>
                  A admissão precisa ser enviada ao eSocial (evento S-2200) até o dia anterior ao início do trabalho, e o exame admissional
                  (ASO) feito antes do início. Contrato de experiência: até 90 dias, com no máximo uma prorrogação (art. 445 e 451 da CLT).
                </Aviso>
                <div className="space-y-2 rounded-md border border-border p-3">
                  {form.temSenha ? (
                    <p className="text-sm">
                      Acesso ao sistema: o contratado já criou a senha. Ao aprovar a contratação, o acesso vai para <strong>Aprovações pendentes</strong> e só
                      funciona depois que o Administrador liberar.
                    </p>
                  ) : (
                  <>
                  <label htmlFor="admissao-criar-acesso" className="flex cursor-pointer items-start gap-2 text-sm">
                    <input
                      id="admissao-criar-acesso"
                      name="criarAcesso"
                      type="checkbox"
                      className="mt-0.5 size-4"
                      checked={criarAcesso}
                      onChange={(e) => setCriarAcesso(e.target.checked)}
                    />
                    <span>
                      Vai usar o sistema
                      <span className="block text-xs text-muted-foreground">
                        Ao aprovar, pede o acesso ao Administrador (Aprovações pendentes): login pelo CPF, com as telas do cargo{' '}
                        {cargos.itens.find((c) => c.id === form.cargoId)?.nome ?? ''}.
                      </span>
                    </span>
                  </label>
                  {criarAcesso && (
                    <InputPadrao
                      rotulo="Senha inicial"
                      name="senhaAcesso"
                      type="password"
                      autoComplete="new-password"
                      value={senhaAcesso}
                      onChange={(e) => setSenhaAcesso(e.target.value)}
                      className="sm:w-72"
                      mensagemDeErro={senhaAcesso && senhaAcesso.length < 8 ? 'Mínimo de 8 caracteres.' : undefined}
                    />
                  )}
                  </>
                  )}
                  {!comContratado && (
                    <AreaTexto
                      rotulo="Observação para o Administrador (opcional)"
                      name="observacaoAprovacao"
                      valor={observacaoAprovacao}
                      aoMudar={setObservacaoAprovacao}
                      placeholder="Ex.: vai operar o caixa da loja 2; liberar a partir do dia da admissão"
                    />
                  )}
                </div>
                <div className="flex justify-between">
                  <Button type="button" variant="outline" onClick={() => setAba('pessoais')}>← Dados pessoais</Button>
                  <Button type="button" variant="outline" onClick={() => setAba('documentos')}>Próximo: Documentos →</Button>
                </div>
              </>
            )}

            {aba === 'documentos' && (
              <>
                <p className="text-sm text-muted-foreground">
                  Confira os anexos do contratado e marque o que foi entregue (inclusive o que chegou em papel). Os marcados com * são obrigatórios para aprovar.
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {form.documentos.map((d, i) => (
                    <div key={d.chave} className={cn('space-y-1 rounded-md border px-3 py-2 text-sm', d.entregue ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-border')}>
                      <div className="flex items-center gap-3">
                        <input id={`doc-${d.chave}`} type="checkbox" name={`doc-${d.chave}`} checked={d.entregue} className="size-4"
                          onChange={() => set('documentos', form.documentos.map((x, idx) => (idx === i ? { ...x, entregue: !x.entregue } : x)))} />
                        <label htmlFor={`doc-${d.chave}`} className="flex-1 cursor-pointer">
                          {d.nome}
                          {documentoExigido(d.chave, form) && <span className="ml-0.5 text-destructive">*</span>}
                          {!DOCUMENTOS_ADMISSAO.some((x) => x.chave === d.chave) && <span className="block text-xs text-muted-foreground">Documento da lista antiga</span>}
                        </label>
                        <span className={cn('text-xs', d.entregue ? 'text-emerald-700' : 'text-muted-foreground')}>{d.entregue ? 'Entregue' : 'Pendente'}</span>
                      </div>
                      {(d.arquivos ?? []).map((arq) => (
                        <div key={arq.id} className="flex items-center justify-between gap-2 pl-7 text-xs">
                          <span className="truncate">{arq.nome}</span>
                          <Button type="button" size="sm" variant="outline" name={`abrir-anexo-${arq.id}`} aria-label={`Abrir anexo ${arq.nome}`} onClick={() => void abrirArquivo(arq.id)}>
                            Abrir
                          </Button>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
                <AreaTexto rotulo="Observações" name="observacoes" valor={form.observacoes} aoMudar={(v) => set('observacoes', v)} placeholder="Ex.: ASO agendado para 05/12" />
                <div className="flex justify-start">
                  <Button type="button" variant="outline" onClick={() => setAba('contrato')}>← Contrato</Button>
                </div>
              </>
            )}
          </fieldset>
        </form>
      </Modal>

      <ModalGerarLink
        aberto={gerandoLink}
        aoFechar={() => setGerandoLink(false)}
        cargos={cargos.itens}
        jornadas={jornadas.itens}
        aoGerar={async (nome) => {
          setMensagem(`Link gerado para ${nome}. Copie e envie ao contratado.`)
          await admissoes.recarregar()
        }}
      />
    </div>
  )
}

/** Gera o link do contratado: o RH informa o CPF e o cargo (o resto é opcional). */
function ModalGerarLink({
  aberto,
  aoFechar,
  cargos,
  jornadas,
  aoGerar,
}: {
  aberto: boolean
  aoFechar: () => void
  cargos: Cargo[]
  jornadas: Jornada[]
  aoGerar: (cpf: string) => Promise<void>
}) {
  const [cpf, setCpf] = useState('')
  const [cargoId, setCargoId] = useState('')
  const [jornadaId, setJornadaId] = useState('')
  const [dataAdmissao, setDataAdmissao] = useState('')
  const [observacoes, setObservacoes] = useState('')
  const [erro, setErro] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [link, setLink] = useState('')
  const [copiado, setCopiado] = useState(false)

  function fechar() {
    setCpf('')
    setCargoId('')
    setJornadaId('')
    setDataAdmissao('')
    setObservacoes('')
    setErro('')
    setLink('')
    setCopiado(false)
    aoFechar()
  }

  async function gerar(e: FormEvent) {
    e.preventDefault()
    setErro('')
    if (!validarCpf(cpf.replace(/\D/g, ''))) return setErro('Informe um CPF válido.')
    if (!cargoId) return setErro('Escolha o cargo.')
    setEnviando(true)
    try {
      const { data } = await clienteHttp.post<{ token: string }>('/admissoes/gerar-link', { cpf: cpf.replace(/\D/g, ''), cargoId, jornadaId, dataAdmissao, observacoes })
      setLink(`${urlPublicaDoApp()}/admissao/${data.token}`)
      await aoGerar(mascaraCpf(cpf))
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível gerar o link.'))
    } finally {
      setEnviando(false)
    }
  }

  return (
    <Modal aberto={aberto} aoFechar={fechar} titulo="Gerar link para o contratado" descricao="O contratado abre o link, confirma o CPF, preenche os dados, anexa os documentos e envia para você conferir." largura="lg">
      {link ? (
        <div className="space-y-3">
          <Aviso tipo="sucesso">Link gerado. Envie ao contratado (WhatsApp ou e-mail). Ele vale por 15 dias.</Aviso>
          <label htmlFor="link-gerado" className="text-sm font-medium">
            Link do contratado
          </label>
          <input id="link-gerado" name="link-gerado" readOnly value={link} className="w-full rounded-md border border-border bg-muted/40 px-2 py-2 font-mono text-xs" onFocus={(e) => e.target.select()} />
          {avisoEnderecoLocal(link) && <Aviso tipo="alerta">{avisoEnderecoLocal(link)}</Aviso>}
          <div className="flex gap-2">
            <BotaoPrimario
              type="button"
              name="copiar-link-gerado"
              onClick={() =>
                void navigator.clipboard
                  .writeText(link)
                  .then(() => setCopiado(true))
                  .catch(() => setErro('Não foi possível copiar. Selecione o link e copie manualmente.'))
              }
            >
              {copiado ? 'Link copiado' : 'Copiar link'}
            </BotaoPrimario>
            <Button type="button" variant="outline" name="fechar-link-gerado" onClick={fechar}>
              Fechar
            </Button>
          </div>
          {erro && <Aviso tipo="erro">{erro}</Aviso>}
        </div>
      ) : (
        <form className="space-y-3" onSubmit={(e) => void gerar(e)} noValidate>
          {erro && <Aviso tipo="erro">{erro}</Aviso>}
          <InputPadrao rotulo="CPF do contratado" name="cpf-contratado" obrigatorio inputMode="numeric" placeholder="000.000.000-00" value={cpf} onChange={(e) => setCpf(mascaraCpf(e.target.value))} />
          <SelectNativo
            rotulo="Cargo"
            name="cargo-contratado"
            obrigatorio
            valor={cargoId}
            aoMudar={setCargoId}
            opcoes={cargos.map((c) => ({ valor: c.id, rotulo: c.nome }))}
            placeholder={cargos.length ? 'Selecione o cargo...' : 'Cadastre cargos em Pessoas › Cargos'}
          />
          <SelectNativo rotulo="Jornada (pode definir depois)" name="jornada-contratado" valor={jornadaId} aoMudar={setJornadaId} opcoes={jornadas.map((j) => ({ valor: j.id, rotulo: j.nome }))} placeholder="Definir depois" />
          <InputPadrao rotulo="Data de admissão (pode definir depois)" name="data-admissao-contratado" type="date" value={dataAdmissao} onChange={(e) => setDataAdmissao(e.target.value)} />
          <AreaTexto rotulo="Observações (opcional, só o RH vê)" name="observacoes-contratado" valor={observacoes} aoMudar={setObservacoes} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={fechar} disabled={enviando}>
              Cancelar
            </Button>
            <BotaoPrimario type="submit" name="confirmar-gerar-link" disabled={enviando}>
              {enviando ? 'Gerando...' : 'Gerar link'}
            </BotaoPrimario>
          </div>
        </form>
      )}
    </Modal>
  )
}

export default function PaginaContratacao() {
  return (
    <ProtegerRota chaveDaPagina="contratacao">
      <ConteudoContratacao />
    </ProtegerRota>
  )
}
