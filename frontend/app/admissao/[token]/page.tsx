'use client'

/**
 * Página do contratado (sem login): abre pelo link gerado na tela Contratação.
 * Confirma o CPF, preenche os dados pessoais, anexa os documentos, cria a senha
 * de acesso e envia para o RH conferir. Pensada para funcionar bem no celular.
 */
import { FormEvent, useCallback, useEffect, useState, use } from 'react'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { ESTADOS_CIVIS, GRAUS_INSTRUCAO, PARENTESCOS, RACAS_COR, SEXOS, TAMANHO_MAXIMO_FOTO_ORIGINAL, TAMANHO_MAXIMO_PDF, documentoExigido } from '@/lib/rh/admissao'
import { comprimirFoto } from '@/lib/comprimir-imagem'
import { ComboboxBanco } from '@/components/ui/combobox-banco'
import { Upload } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { BancoBrasilApi } from '@/lib/brasil-api'
import { EditorTrajetoVt } from '@/components/pessoas/editor-trajeto-vt'
import { limparTrechos, type LinhaTransporte, type TrechoVT } from '@/lib/rh/vale-transporte'

type Dados = Record<string, string | number | boolean | TrechoVT[]>
type Documento = { chave: string; nome: string; obrigatorio: boolean; dica: string; daEmpresa: boolean; arquivos: { id: string; nome: string; tamanho: number }[] }
type Portal = {
  status: 'aguardando_contratado' | 'em_conferencia'
  cpf: string
  empresa: string
  cargo: string
  dataAdmissao: string
  dados: Dados
  documentos: Documento[]
  temSenha: boolean
  devolucao: { motivo: string; por: string; em: string } | null
  enviadaEm: string | null
  linkExpiraEm: string
  pendencias: string[]
}

const dataBr = (iso: string) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—')

function CampoTexto({ id, rotulo, valor, aoMudar, tipo = 'text', obrigatorio, autoComplete, inputMode, maxLength }: {
  id: string
  rotulo: string
  valor: string
  aoMudar: (v: string) => void
  tipo?: string
  obrigatorio?: boolean
  autoComplete?: string
  inputMode?: 'numeric' | 'tel' | 'email' | 'text'
  maxLength?: number
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-medium">
        {rotulo}
        {obrigatorio && <span className="text-destructive"> (obrigatório)</span>}
      </label>
      <input id={id} name={id} type={tipo} className={classesCampo} value={valor} onChange={(e) => aoMudar(e.target.value)} autoComplete={autoComplete} inputMode={inputMode} maxLength={maxLength} />
    </div>
  )
}

function CampoLista({ id, rotulo, valor, aoMudar, opcoes }: { id: string; rotulo: string; valor: string; aoMudar: (v: string) => void; opcoes: readonly { valor: string; rotulo: string }[] }) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-medium">
        {rotulo}
        <span className="text-destructive"> (obrigatório)</span>
      </label>
      <select id={id} name={id} className={classesCampo} value={valor} onChange={(e) => aoMudar(e.target.value)}>
        <option value="">Escolha</option>
        {opcoes.map((o) => (
          <option key={o.valor} value={o.valor}>
            {o.rotulo}
          </option>
        ))}
      </select>
    </div>
  )
}

function lerComoBase64(arquivo: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader()
    leitor.onload = () => resolve(String(leitor.result).replace(/^data:[^,]+,/, ''))
    leitor.onerror = () => reject(leitor.error)
    leitor.readAsDataURL(arquivo)
  })
}

export default function PaginaContratado({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params)
  const [cpf, setCpf] = useState('')
  const [portal, setPortal] = useState<Portal | null>(null)
  const [dados, setDados] = useState<Dados>({})
  const [mensagem, setMensagem] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [senha, setSenha] = useState('')
  const [confirmacao, setConfirmacao] = useState('')

  const chamar = useCallback(
    async (metodo: string, sufixo = '', corpo?: unknown, cpfInformado = cpf) => {
      const r = await fetch(`/api/portal-contratado/${encodeURIComponent(token)}${sufixo}`, {
        method: metodo,
        headers: { 'Content-Type': 'application/json', 'x-cpf': cpfInformado.replace(/\D/g, '') },
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
      })
      const json = (await r.json().catch(() => ({}))) as Portal & { mensagem?: string }
      if (!r.ok) throw new Error(json.mensagem ?? 'Não foi possível concluir. Tente de novo.')
      return json
    },
    [token, cpf]
  )

  /** Lista de bancos pelo próprio link (a página não tem login). */
  const carregarBancos = useCallback(async () => {
    const r = (await chamar('GET', '/bancos')) as unknown as { bancos?: BancoBrasilApi[] }
    return r.bancos ?? []
  }, [chamar])

  // Linhas e tarifas do vale-transporte (carrega quando a pessoa marca "Quero vale-transporte").
  const [linhasVt, setLinhasVt] = useState<LinhaTransporte[] | null>(null)
  const querVt = dados.optaValeTransporte === true
  useEffect(() => {
    if (!portal || !querVt || linhasVt) return
    chamar('GET', '/linhas-transporte')
      .then((r) => setLinhasVt(((r as unknown as { linhas?: LinhaTransporte[] }).linhas ?? []) as LinhaTransporte[]))
      .catch(() => setLinhasVt([]))
  }, [portal, querVt, linhasVt, chamar])

  /** Os dados digitados só são trocados pelos do servidor ao abrir e ao salvar (anexar não apaga o que não foi salvo). */
  function aplicar(p: Portal, substituirDados = false) {
    setPortal(p)
    if (substituirDados) setDados(p.dados)
  }

  async function entrar(e: FormEvent) {
    e.preventDefault()
    setMensagem(null)
    if (cpf.replace(/\D/g, '').length !== 11) return setMensagem({ tipo: 'erro', texto: 'Informe o CPF com 11 números.' })
    setOcupado(true)
    try {
      aplicar(await chamar('GET'), true)
    } catch (err) {
      setMensagem({ tipo: 'erro', texto: (err as Error).message })
    } finally {
      setOcupado(false)
    }
  }

  async function executar(acao: () => Promise<Portal>, sucesso: string, substituirDados = false) {
    setOcupado(true)
    setMensagem(null)
    try {
      aplicar(await acao(), substituirDados)
      setMensagem({ tipo: 'ok', texto: sucesso })
    } catch (err) {
      setMensagem({ tipo: 'erro', texto: (err as Error).message })
    } finally {
      setOcupado(false)
    }
  }

  /** Foto: comprimida aqui antes de enviar. PDF: vai como está (até 5 MB). */
  async function enviarArquivo(chave: string, arquivo: File | undefined) {
    if (!arquivo) return
    const ehPdf = arquivo.type === 'application/pdf' || /\.pdf$/i.test(arquivo.name)
    if (ehPdf) {
      if (arquivo.size > TAMANHO_MAXIMO_PDF) return setMensagem({ tipo: 'erro', texto: `${arquivo.name} passa de 5 MB. Envie uma foto do documento ou um PDF menor.` })
      await executar(async () => chamar('POST', '/documentos', { chave, nome: arquivo.name, tipo: 'application/pdf', base64: await lerComoBase64(arquivo) }), `${arquivo.name} anexado.`)
      return
    }
    if (!arquivo.type.startsWith('image/') && arquivo.type !== '') return setMensagem({ tipo: 'erro', texto: `${arquivo.name} não é foto nem PDF. Envie uma foto ou um PDF do documento.` })
    if (arquivo.size > TAMANHO_MAXIMO_FOTO_ORIGINAL) return setMensagem({ tipo: 'erro', texto: `${arquivo.name} é grande demais. Tire outra foto.` })
    await executar(async () => {
      const foto = await comprimirFoto(arquivo)
      return chamar('POST', '/documentos', { chave, nome: foto.nome, tipo: foto.tipo, base64: await lerComoBase64(foto.blob) })
    }, `${arquivo.name} anexado (foto comprimida).`)
  }

  const set = (campo: string) => (v: string | boolean) => setDados((d) => ({ ...d, [campo]: v }))
  const texto = (campo: string) => String(dados[campo] ?? '')
  const somenteLeitura = portal?.status === 'em_conferencia'
  const exigenciaAtual = {
    dataNascimento: texto('dataNascimento'),
    dataAdmissao: portal?.dataAdmissao ?? '',
    estadoCivil: texto('estadoCivil'),
    filhosMenores14: Number(dados.filhosMenores14) || 0,
    dependentesIrrf: Number(dados.dependentesIrrf) || 0,
  }

  if (!portal) {
    return (
      <main className="mx-auto max-w-md space-y-4 bg-background p-4 sm:p-8">
        <h1 className="text-xl font-semibold">Seus dados de admissão</h1>
        <p className="text-sm text-muted-foreground">Para sua segurança, confirme o seu CPF para abrir esta página.</p>
        <form className="space-y-3" onSubmit={(e) => void entrar(e)}>
          <CampoTexto id="cpf-confirmacao" rotulo="Seu CPF" valor={cpf} aoMudar={setCpf} inputMode="numeric" autoComplete="off" />
          <Button type="submit" name="abrir-admissao" className="w-full" disabled={ocupado}>
            {ocupado ? 'Abrindo...' : 'Abrir'}
          </Button>
        </form>
        {mensagem && (
          <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            {mensagem.texto}
          </p>
        )}
      </main>
    )
  }

  return (
    <main className="mx-auto max-w-2xl space-y-6 bg-background p-4 pb-16 sm:p-8">
      {/* Recusa do RH: a primeira coisa que o colaborador vê ao abrir o link de novo. */}
      {portal.devolucao && !somenteLeitura && (
        <div role="alert" className="space-y-1 rounded-md border-2 border-amber-500 bg-amber-500/10 p-4">
          <p className="text-base font-semibold">O RH recusou o envio e pediu uma correção</p>
          <p className="text-sm">
            <strong>O que precisa corrigir:</strong> {portal.devolucao.motivo}
          </p>
          <p className="text-xs text-muted-foreground">
            Corrija abaixo e clique em “Enviar para o RH” de novo. Recusado em {new Date(portal.devolucao.em).toLocaleString('pt-BR')}.
          </p>
        </div>
      )}
      <header className="space-y-1">
        <h1 className="text-xl font-semibold">Seus dados de admissão</h1>
        <p className="text-sm">
          {portal.empresa ? `${portal.empresa} · ` : ''}Cargo: <strong>{portal.cargo || '—'}</strong>
          {portal.dataAdmissao ? ` · Início: ${dataBr(portal.dataAdmissao)}` : ''}
        </p>
        <p className="text-xs text-muted-foreground">Este link vale até {dataBr(portal.linkExpiraEm)}. Você pode salvar e voltar depois.</p>
      </header>

      {somenteLeitura && (
        <p role="status" className="rounded-md border border-emerald-500/40 bg-emerald-500/5 p-3 text-sm">
          Recebemos seus dados em {new Date(portal.enviadaEm ?? '').toLocaleString('pt-BR')}. O RH vai conferir e entrar em contato. Não é preciso fazer mais nada agora.
        </p>
      )}
      {mensagem && (
        <p role={mensagem.tipo === 'erro' ? 'alert' : 'status'} className={mensagem.tipo === 'erro' ? 'rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive' : 'rounded-md border border-emerald-500/40 bg-emerald-500/5 p-3 text-sm'}>
          {mensagem.texto}
        </p>
      )}

      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void executar(() => chamar('PUT', '', dados), 'Dados salvos.', true)
        }}
      >
        <fieldset disabled={somenteLeitura || ocupado} className="space-y-4">
          <legend className="text-base font-semibold">1. Dados pessoais</legend>
          <CampoTexto id="nome" rotulo="Nome completo" valor={texto('nome')} aoMudar={set('nome')} obrigatorio autoComplete="name" />
          <div className="grid gap-3 sm:grid-cols-2">
            <CampoTexto id="dataNascimento" rotulo="Data de nascimento" tipo="date" valor={texto('dataNascimento')} aoMudar={set('dataNascimento')} obrigatorio />
            <CampoTexto id="rg" rotulo="Número do RG" valor={texto('rg')} aoMudar={set('rg')} />
            <CampoTexto id="nacionalidade" rotulo="Nacionalidade" valor={texto('nacionalidade')} aoMudar={set('nacionalidade')} />
            <div className="space-y-2 sm:col-span-2">
              <CampoTexto
                id="pis"
                rotulo="Número do PIS/PASEP"
                valor={texto('pis')}
                aoMudar={set('pis')}
                obrigatorio={dados.primeiroEmprego !== true}
                inputMode="numeric"
              />
              <p className="text-xs text-muted-foreground">Aparece na Carteira de Trabalho Digital, no app Meu INSS ou no extrato do FGTS.</p>
              <div className="flex items-start gap-2">
                <input id="primeiroEmprego" name="primeiroEmprego" type="checkbox" className="mt-1 size-4" checked={dados.primeiroEmprego === true} onChange={(e) => set('primeiroEmprego')(e.target.checked)} />
                <label htmlFor="primeiroEmprego" className="text-sm">
                  É meu primeiro emprego e não tenho PIS
                  <span className="block text-xs text-muted-foreground">A empresa faz o cadastro pelo eSocial.</span>
                </label>
              </div>
            </div>
            <CampoLista id="sexo" rotulo="Sexo" valor={texto('sexo')} aoMudar={set('sexo')} opcoes={SEXOS} />
            <CampoLista id="racaCor" rotulo="Raça/cor" valor={texto('racaCor')} aoMudar={set('racaCor')} opcoes={RACAS_COR} />
            <CampoLista id="estadoCivil" rotulo="Estado civil" valor={texto('estadoCivil')} aoMudar={set('estadoCivil')} opcoes={ESTADOS_CIVIS} />
            <CampoLista id="grauInstrucao" rotulo="Grau de instrução" valor={texto('grauInstrucao')} aoMudar={set('grauInstrucao')} opcoes={GRAUS_INSTRUCAO} />
            <CampoTexto id="telefone" rotulo="Telefone (WhatsApp)" valor={texto('telefone')} aoMudar={set('telefone')} obrigatorio inputMode="tel" autoComplete="tel" />
            <CampoTexto id="email" rotulo="E-mail" tipo="email" valor={texto('email')} aoMudar={set('email')} obrigatorio autoComplete="email" inputMode="email" />
          </div>
          {/* items-end: o "(obrigatório)" quebra linha nas colunas estreitas; as caixas ficam alinhadas pela base. */}
          <div className="grid gap-3 sm:grid-cols-[10rem_1fr_7rem] sm:items-end">
            <CampoTexto id="cep" rotulo="CEP" valor={texto('cep')} aoMudar={set('cep')} obrigatorio inputMode="numeric" autoComplete="postal-code" />
            <CampoTexto id="logradouro" rotulo="Rua / avenida" valor={texto('logradouro')} aoMudar={set('logradouro')} obrigatorio autoComplete="address-line1" />
            <CampoTexto id="numero" rotulo="Número" valor={texto('numero')} aoMudar={set('numero')} obrigatorio />
          </div>
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_6rem] sm:items-end">
            <CampoTexto id="bairro" rotulo="Bairro" valor={texto('bairro')} aoMudar={set('bairro')} />
            <CampoTexto id="cidade" rotulo="Cidade" valor={texto('cidade')} aoMudar={set('cidade')} obrigatorio />
            <CampoTexto id="estado" rotulo="UF" valor={texto('estado')} aoMudar={(v) => set('estado')(v.toUpperCase())} obrigatorio maxLength={2} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <CampoTexto id="filhosMenores14" rotulo="Filhos com menos de 14 anos" tipo="number" valor={texto('filhosMenores14') || '0'} aoMudar={set('filhosMenores14')} inputMode="numeric" />
              <p className="text-xs text-muted-foreground">Se tiver, pedimos a certidão de nascimento, o CPF, o comprovante de escolaridade e o cartão de vacinação deles (salário-família).</p>
            </div>
            <CampoTexto id="dependentesIrrf" rotulo="Dependentes para o Imposto de Renda" tipo="number" valor={texto('dependentesIrrf') || '0'} aoMudar={set('dependentesIrrf')} inputMode="numeric" />
            <div className="flex items-start gap-2 self-end rounded-md border border-border p-3">
              <input id="optaValeTransporte" name="optaValeTransporte" type="checkbox" className="mt-1 size-4" checked={dados.optaValeTransporte === true} onChange={(e) => set('optaValeTransporte')(e.target.checked)} />
              <label htmlFor="optaValeTransporte" className="text-sm">
                Quero vale-transporte
                <span className="block text-xs text-muted-foreground">Desconto de até 6% do salário.</span>
              </label>
            </div>
          </div>
          {querVt && (
            <div className="space-y-2 rounded-md border border-border p-3">
              <p className="text-sm font-semibold">Como você vai de casa para o trabalho e volta</p>
              <p className="text-xs text-muted-foreground">
                Se souber, escolha as linhas que usa (a tarifa já vem da lista da empresa). Não é obrigatório: se não souber agora, o RH define com você. O RH
                confere o trajeto e pode indicar uma linha mais barata que faça o mesmo caminho. Informar trajeto falso ou usar o vale para outra coisa é falta
                grave.
              </p>
              {linhasVt === null ? (
                <p className="text-sm text-muted-foreground">Carregando as linhas...</p>
              ) : (
                <EditorTrajetoVt
                  prefixo="admissao-vt"
                  rotulo="Conduções (opcional)"
                  trechos={limparTrechos(dados.vtTrajeto)}
                  linhas={linhasVt}
                  aoMudar={(t) => setDados((d) => ({ ...d, vtTrajeto: t }))}
                  desabilitado={somenteLeitura || ocupado}
                />
              )}
              {linhasVt !== null && !linhasVt.length && (
                <p className="text-sm text-destructive">A empresa ainda não cadastrou as linhas de ônibus/metrô. Pode enviar assim: o RH define o trajeto com você.</p>
              )}
            </div>
          )}
          <fieldset className="space-y-3 rounded-md border border-border p-3">
            <legend className="px-1 text-sm font-semibold">Conta para receber o salário</legend>
            <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
              <ComboboxBanco valor={texto('banco')} aoMudar={set('banco')} carregarLista={carregarBancos} obrigatorio disabled={somenteLeitura || ocupado} />
              <div className="space-y-1">
                <label htmlFor="tipoConta" className="text-sm font-medium">Tipo de conta</label>
                <select id="tipoConta" name="tipoConta" className={classesCampo} value={texto('tipoConta')} onChange={(e) => set('tipoConta')(e.target.value)}>
                  <option value="">Escolha</option>
                  <option value="corrente">Corrente</option>
                  <option value="poupanca">Poupança</option>
                </select>
              </div>
              {/* Agência, conta e dígito na mesma linha; a coluna do dígito comporta o "(obrigatório)" sem quebrar. */}
              <div className="grid gap-3 sm:col-span-2 sm:grid-cols-[1fr_1fr_9.5rem] sm:items-end">
                <CampoTexto id="agencia" rotulo="Agência" valor={texto('agencia')} aoMudar={set('agencia')} obrigatorio inputMode="numeric" />
                <CampoTexto id="conta" rotulo="Conta" valor={texto('conta')} aoMudar={set('conta')} obrigatorio inputMode="numeric" />
                <CampoTexto id="digitoConta" rotulo="Dígito" valor={texto('digitoConta')} aoMudar={(v) => set('digitoConta')(v.slice(0, 2).toUpperCase())} obrigatorio maxLength={2} />
              </div>
              <div className="sm:col-span-2">
                <CampoTexto id="chavePix" rotulo="Chave PIX (CPF, celular, e-mail ou chave aleatória)" valor={texto('chavePix')} aoMudar={set('chavePix')} obrigatorio />
              </div>
            </div>
          </fieldset>

          <fieldset className="space-y-3 rounded-md border border-border p-3">
            <legend className="px-1 text-sm font-semibold">Contato para emergência</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <CampoTexto id="emergenciaNome" rotulo="Nome" valor={texto('emergenciaNome')} aoMudar={set('emergenciaNome')} obrigatorio />
              </div>
              <CampoTexto id="emergenciaTelefone" rotulo="Telefone" valor={texto('emergenciaTelefone')} aoMudar={set('emergenciaTelefone')} obrigatorio inputMode="tel" />
              <div className="space-y-1">
                <label htmlFor="emergenciaParentesco" className="text-sm font-medium">
                  Grau de parentesco<span className="text-destructive"> (obrigatório)</span>
                </label>
                <select id="emergenciaParentesco" name="emergenciaParentesco" className={classesCampo} value={texto('emergenciaParentesco')} onChange={(e) => set('emergenciaParentesco')(e.target.value)}>
                  <option value="">Escolha</option>
                  {PARENTESCOS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </fieldset>

          <Button type="submit" name="salvar-dados" variant="outline" disabled={somenteLeitura || ocupado}>
            Salvar dados pessoais
          </Button>
        </fieldset>
      </form>

      <section aria-labelledby="titulo-documentos" className="space-y-3">
        <h2 id="titulo-documentos" className="text-base font-semibold">
          2. Documentos
        </h2>
        <p className="text-sm text-muted-foreground">
          Em cada documento, toque no botão <strong>“Anexar foto ou PDF”</strong> e tire a foto ou escolha o arquivo. Ele é enviado na hora. As fotos são comprimidas no seu celular antes de enviar; PDF vai até 5 MB. Pode enviar mais de
          um arquivo por documento (ex.: frente e verso). O que é obrigatório muda conforme o estado civil e os filhos informados acima.
        </p>
        <ul className="space-y-3">
          {portal.documentos.map((d) => {
            const enviado = d.arquivos.length > 0
            // Recalcula com o que está digitado agora (filhos, estado civil, nascimento), sem esperar salvar.
            const obrigatorio = d.daEmpresa ? d.obrigatorio : documentoExigido(d.chave, exigenciaAtual)
            const pendente = !enviado && obrigatorio && !d.daEmpresa
            const situacao = enviado ? 'Enviado' : d.daEmpresa ? 'A empresa providencia' : obrigatorio ? 'Falta enviar (obrigatório)' : 'Opcional'
            return (
              <li
                key={d.chave}
                className={cn(
                  'space-y-2 rounded-md border p-3',
                  enviado ? 'border-emerald-500/50 bg-emerald-500/5' : pendente ? 'border-amber-500/60' : 'border-border'
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium">{d.nome}</p>
                  <p
                    className={cn(
                      'rounded-full px-2 py-0.5 text-xs font-medium',
                      enviado ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300' : pendente ? 'bg-amber-500/15 text-amber-900 dark:text-amber-200' : 'bg-muted text-muted-foreground'
                    )}
                  >
                    {enviado ? '✓ ' : ''}
                    {situacao}
                  </p>
                </div>
                {d.dica && <p className="text-xs text-muted-foreground">{d.dica}</p>}
                {d.arquivos.length > 0 && (
                  <ul className="space-y-1">
                    {d.arquivos.map((a) => (
                      <li key={a.id} className="flex items-center justify-between gap-2 text-sm">
                        <span className="truncate">
                          {a.nome} ({Math.ceil(a.tamanho / 1024)} KB)
                        </span>
                        {!somenteLeitura && (
                          <Button type="button" size="sm" variant="outline" name={`remover-${a.id}`} disabled={ocupado} onClick={() => void executar(() => chamar('DELETE', `/documentos/${a.id}`), `${a.nome} removido.`)}>
                            Remover
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {!somenteLeitura && (
                  <div>
                    {/* O campo de arquivo nativo fica escondido visualmente (continua acessível); o rótulo é o botão grande. */}
                    <input
                      id={`arquivo-${d.chave}`}
                      name={`arquivo-${d.chave}`}
                      type="file"
                      accept="image/*,application/pdf"
                      className="peer sr-only"
                      disabled={ocupado}
                      onChange={(e) => {
                        void enviarArquivo(d.chave, e.target.files?.[0])
                        e.target.value = ''
                      }}
                    />
                    <label
                      htmlFor={`arquivo-${d.chave}`}
                      className={cn(
                        'flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-md border-2 px-4 py-2 text-sm font-semibold transition-colors',
                        'peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-disabled:cursor-not-allowed peer-disabled:opacity-60',
                        enviado ? 'border-border bg-background hover:bg-muted' : 'border-primary bg-primary text-primary-foreground hover:bg-primary/90'
                      )}
                    >
                      <Upload className="size-4" aria-hidden="true" />
                      {enviado ? `Enviar outro arquivo (ex.: verso) para ${d.nome}` : `Anexar foto ou PDF de ${d.nome}`}
                    </label>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </section>

      {!somenteLeitura && (
        <section aria-labelledby="titulo-senha" className="space-y-3">
          <h2 id="titulo-senha" className="text-base font-semibold">
            3. Senha para entrar no sistema
          </h2>
          <p className="text-sm text-muted-foreground">
            Você vai entrar com o seu CPF e esta senha, depois que o administrador liberar o acesso. {portal.temSenha ? 'Senha já criada — preencha só se quiser trocar.' : ''}
          </p>
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault()
              void executar(async () => {
                const r = await chamar('POST', '/senha', { senha, confirmacao })
                setSenha('')
                setConfirmacao('')
                return r
              }, 'Senha criada.')
            }}
          >
            <CampoTexto id="senha-nova" rotulo="Senha (mínimo 8 caracteres)" tipo="password" valor={senha} aoMudar={setSenha} autoComplete="new-password" />
            <CampoTexto id="senha-confirmacao" rotulo="Repita a senha" tipo="password" valor={confirmacao} aoMudar={setConfirmacao} autoComplete="new-password" />
            <Button type="submit" name="salvar-senha" variant="outline" disabled={ocupado || !senha}>
              {portal.temSenha ? 'Trocar senha' : 'Criar senha'}
            </Button>
          </form>
        </section>
      )}

      {!somenteLeitura && (
        <section aria-labelledby="titulo-enviar" className="space-y-3 border-t border-border pt-4">
          <h2 id="titulo-enviar" className="text-base font-semibold">
            4. Enviar para o RH
          </h2>
          {portal.pendencias.length ? (
            <div className="rounded-md border border-amber-500/50 bg-amber-500/5 p-3 text-sm">
              <p className="font-medium">Para enviar, ainda falta:</p>
              <ul className="list-disc pl-5">
                {portal.pendencias.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
              <p className="mt-1 text-xs">Lembre de clicar em “Salvar dados pessoais” depois de preencher.</p>
            </div>
          ) : (
            <p className="text-sm">Tudo preenchido. Confira e envie.</p>
          )}
          <Button
            type="button"
            name="enviar-para-rh"
            className="w-full"
            disabled={ocupado}
            onClick={() =>
              void executar(
                async () => {
                  // Salva o que estiver digitado antes de enviar.
                  await chamar('PUT', '', dados)
                  return chamar('POST', '/enviar')
                },
                'Enviado! O RH vai conferir seus dados.',
                true
              )
            }
          >
            Enviar para o RH
          </Button>
        </section>
      )}
    </main>
  )
}
