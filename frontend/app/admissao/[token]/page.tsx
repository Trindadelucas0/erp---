'use client'
import { use, useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import axios from 'axios'
import { Button } from '@/components/ui/button'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { URL_DA_API } from '@/services/api'

type Convite = { company: { name: string }; cargo: { nome: string }; dataAdmissao: string; motivoRevisao: string | null; arquivos: { id: string; tipoDocumento: string }[] }
type Ficha = {
  cpf: string; nome: string; rg: string; email: string; senha: string; telefone: string; dataNascimento: string
  sexo: string; nacionalidade: string; estadoCivil: string; grauInstrucao: string; pis: string
  cep: string; logradouro: string; numero: string; bairro: string; cidade: string; uf: string
  filhosMenores14: string; dependentesIrrf: string
}
const inicial: Ficha = { cpf: '', nome: '', rg: '', email: '', senha: '', telefone: '', dataNascimento: '',
  sexo: '', nacionalidade: 'Brasileira', estadoCivil: '', grauInstrucao: '', pis: '', cep: '',
  logradouro: '', numero: '', bairro: '', cidade: '', uf: '', filhosMenores14: '0', dependentesIrrf: '0' }
const campos: { chave: keyof Ficha; rotulo: string; tipo?: string }[] = [
  { chave: 'cpf', rotulo: 'CPF' }, { chave: 'nome', rotulo: 'Nome completo' }, { chave: 'rg', rotulo: 'RG' },
  { chave: 'email', rotulo: 'E-mail', tipo: 'email' }, { chave: 'senha', rotulo: 'Senha de acesso', tipo: 'password' },
  { chave: 'telefone', rotulo: 'Telefone' }, { chave: 'dataNascimento', rotulo: 'Data de nascimento', tipo: 'date' },
  { chave: 'nacionalidade', rotulo: 'Nacionalidade' }, { chave: 'pis', rotulo: 'PIS (opcional)' },
  { chave: 'cep', rotulo: 'CEP' }, { chave: 'logradouro', rotulo: 'Logradouro' },
  { chave: 'numero', rotulo: 'Número' }, { chave: 'bairro', rotulo: 'Bairro' }, { chave: 'cidade', rotulo: 'Cidade' },
  { chave: 'filhosMenores14', rotulo: 'Filhos menores de 14 anos', tipo: 'number' },
  { chave: 'dependentesIrrf', rotulo: 'Dependentes para IRRF', tipo: 'number' },
]
const tipos = [
  ['rg', 'RG'], ['cpf', 'CPF'], ['ctps', 'Carteira de trabalho'], ['residencia', 'Comprovante de residência'],
  ['escolaridade', 'Escolaridade'], ['aso', 'ASO'], ['foto', 'Foto'], ['titulo', 'Título de eleitor'],
  ['divorcio', 'Certidão de divórcio'], ['certidao_filhos', 'Certidão dos filhos'],
  ['cpf_dependentes', 'CPF dos dependentes'], ['escolaridade_filhos', 'Escolaridade dos filhos'],
  ['vacinacao_filhos', 'Vacinação dos filhos'], ['certidao', 'Certidão'],
] as const
const ufs = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ')
const api = axios.create({ baseURL: URL_DA_API })
function erroApi(erro: unknown) { return erro instanceof Error && !axios.isAxiosError(erro) ? erro.message : axios.isAxiosError(erro) ? String(erro.response?.data?.mensagem ?? 'Não foi possível concluir a operação.') : 'Não foi possível concluir a operação.' }
function base64(arquivo: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader()
    leitor.onload = () => resolve(String(leitor.result).split(',')[1] ?? '')
    leitor.onerror = () => reject(leitor.error)
    leitor.readAsDataURL(arquivo)
  })
}
export default function PaginaAdmissao({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params)
  const cabecalhos = { Authorization: `Admissao ${token}` }
  const [convite, setConvite] = useState<Convite | null>(null)
  const [ficha, setFicha] = useState<Ficha>(inicial)
  const [confirmacaoSenha, setConfirmacaoSenha] = useState('')
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [ocupado, setOcupado] = useState(false)
  useEffect(() => {
    api.get<Convite>('/admissoes-rh/publico/convite', { headers: cabecalhos })
      .then(({ data }) => setConvite(data))
      .catch((e) => setErro(erroApi(e)))
  }, [token])
  function alterar(chave: keyof Ficha, valor: string) { setFicha((atual) => ({ ...atual, [chave]: valor })) }
  async function anexar(tipoDocumento: string, e: ChangeEvent<HTMLInputElement>) {
    const arquivo = e.target.files?.[0]; if (!arquivo) return
    setErro(''); setOcupado(true)
    try {
      if (!['application/pdf', 'image/jpeg', 'image/png'].includes(arquivo.type)) throw new Error('Envie um PDF, JPG ou PNG.')
      if (tipoDocumento === 'foto' && arquivo.type === 'application/pdf') throw new Error('Envie a foto em JPG ou PNG.')
      if (arquivo.size > (arquivo.type === 'application/pdf' ? 5 : 3) * 1024 * 1024) throw new Error('O arquivo excede o limite permitido.')
      const { data } = await api.post<{ id: string }>('/admissoes-rh/publico/arquivos',
        { tipoDocumento, nomeOriginal: arquivo.name, mimeType: arquivo.type, base64: await base64(arquivo) }, { headers: cabecalhos })
      setConvite((atual) => atual ? { ...atual, arquivos: [...atual.arquivos, { id: data.id, tipoDocumento }] } : atual)
      setMensagem('Documento anexado.')
    } catch (err) { setErro(erroApi(err)) } finally { setOcupado(false); e.target.value = '' }
  }
  async function remover(id: string) {
    setErro(''); setOcupado(true)
    try {
      await api.delete(`/admissoes-rh/publico/arquivos/${id}`, { headers: cabecalhos })
      setConvite((atual) => atual ? { ...atual, arquivos: atual.arquivos.filter((a) => a.id !== id) } : atual)
    } catch (err) { setErro(erroApi(err)) } finally { setOcupado(false) }
  }
  async function enviar(e: FormEvent) {
    e.preventDefault(); setErro(''); setOcupado(true)
    try {
      if (ficha.senha.length < 8) throw new Error('A senha deve ter pelo menos 8 caracteres.')
      if (ficha.senha !== confirmacaoSenha) throw new Error('A confirmação da senha deve ser igual à nova senha.')
      await api.post('/admissoes-rh/publico/ficha', { ...ficha, pis: ficha.pis || null,
        filhosMenores14: Number(ficha.filhosMenores14), dependentesIrrf: Number(ficha.dependentesIrrf) }, { headers: cabecalhos })
      setMensagem('Ficha enviada ao RH para conferência.'); setConvite(null)
    } catch (err) { setErro(erroApi(err)) } finally { setOcupado(false) }
  }
  return <main className="mx-auto max-w-3xl space-y-5 p-5">
    <h1 className="text-2xl font-semibold">Admissão</h1>
    {erro && <p role="alert" className="rounded border border-destructive p-3 text-destructive">{erro}</p>}
    {mensagem && <p role="status" className="rounded border p-3">{mensagem}</p>}
    {convite && <><p>{convite.company.name} · Cargo: {convite.cargo.nome} · Admissão: {convite.dataAdmissao.slice(0, 10).split('-').reverse().join('/')}</p>
      {convite.motivoRevisao && <p role="alert">Correção solicitada pelo RH: {convite.motivoRevisao}</p>}
      <form onSubmit={(e) => void enviar(e)} className="space-y-5">
        <section className="grid gap-3 sm:grid-cols-2"><h2 className="col-span-full font-semibold">Dados pessoais</h2>
          {campos.map(({ chave, rotulo, tipo }) => <label key={chave} className="text-sm">{rotulo}<input required={chave !== 'pis'} type={tipo ?? 'text'} min={tipo === 'number' ? 0 : undefined} value={ficha[chave]} onChange={(e) => alterar(chave, e.target.value)} className="block w-full rounded border p-2" /></label>)}
          <label className="text-sm">Confirmar senha<input required type="password" minLength={8} value={confirmacaoSenha} onChange={(e) => setConfirmacaoSenha(e.target.value)} className="block w-full rounded border p-2" /></label>
          <SelectPadrao rotulo="Sexo" valor={ficha.sexo} aoMudar={(v) => alterar('sexo', v)} opcoes={[{ value: 'F', label: 'Feminino' }, { value: 'M', label: 'Masculino' }]} obrigatorio />
          <SelectPadrao rotulo="Estado civil" valor={ficha.estadoCivil} aoMudar={(v) => alterar('estadoCivil', v)} opcoes={['solteiro', 'casado', 'divorciado', 'separado', 'viuvo'].map((v) => ({ value: v, label: v }))} obrigatorio />
          <SelectPadrao rotulo="Grau de instrução" valor={ficha.grauInstrucao} aoMudar={(v) => alterar('grauInstrucao', v)} opcoes={Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1).padStart(2, '0'), label: String(i + 1).padStart(2, '0') }))} obrigatorio />
          <SelectPadrao rotulo="UF" valor={ficha.uf} aoMudar={(v) => alterar('uf', v)} opcoes={ufs.map((v) => ({ value: v, label: v }))} obrigatorio />
        </section>
        <section className="space-y-3"><h2 className="font-semibold">Documentos</h2><p className="text-sm">Anexe RG, CPF, carteira de trabalho, comprovante de residência, escolaridade, ASO e foto. O RH poderá solicitar outros documentos conforme sua ficha.</p>
          <div className="grid gap-3 sm:grid-cols-2">{tipos.map(([tipoDocumento, rotulo]) => <div key={tipoDocumento} className="rounded border p-3"><label className="block text-sm">{rotulo}<input type="file" accept={tipoDocumento === 'foto' ? 'image/jpeg,image/png' : 'application/pdf,image/jpeg,image/png'} disabled={ocupado} onChange={(e) => void anexar(tipoDocumento, e)} className="block w-full" /></label>{convite.arquivos.filter((a) => a.tipoDocumento === tipoDocumento).map((a) => <div key={a.id} className="mt-2 flex justify-between text-sm"><span>Documento anexado</span><Button type="button" variant="outline" disabled={ocupado} onClick={() => void remover(a.id)}>Remover</Button></div>)}</div>)}</div>
        </section><Button type="submit" disabled={ocupado}>Enviar ficha ao RH</Button>
      </form>
    </>}
  </main>
}
