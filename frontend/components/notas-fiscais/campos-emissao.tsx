'use client'
import { SelectPadrao } from '@/components/ui/select-padrao'

export type DestinatarioEmissao = {
  destinatario: string; documento: string; indicadorIe: '1' | '2' | '9'; ieDestinatario: string | null
  logradouro: string; numeroEndereco: string; bairro: string; municipio: string; codigoMunicipio: string; uf: string; cep: string
}
export type FiscalItemEmissao = {
  cfop: string; cstIcms: '00' | '40' | '41'; cstPis: '01' | '07' | '08' | '09'; cstCofins: '01' | '07' | '08' | '09'
  aliquotaIcms: string; aliquotaPis: string; aliquotaCofins: string
}
export const destinatarioVazio = (): DestinatarioEmissao => ({
  destinatario: '', documento: '', indicadorIe: '9', ieDestinatario: null, logradouro: '', numeroEndereco: '',
  bairro: '', municipio: '', codigoMunicipio: '', uf: '', cep: '',
})
export const fiscalVazio = (): FiscalItemEmissao => ({
  cfop: '', cstIcms: '00', cstPis: '01', cstCofins: '01', aliquotaIcms: '', aliquotaPis: '', aliquotaCofins: '',
})
const ufs = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ')
function Campo({ rotulo, valor, aoMudar }: { rotulo: string; valor: string; aoMudar: (valor: string) => void }) {
  return <label className="space-y-1 text-sm">{rotulo}<input required value={valor} onChange={(e) => aoMudar(e.target.value)} className="block w-full rounded-md border px-3 py-2" /></label>
}
export function CamposDestinatario({ valor, aoMudar }: { valor: DestinatarioEmissao; aoMudar: (novo: DestinatarioEmissao) => void }) {
  const alterar = <K extends keyof DestinatarioEmissao>(chave: K, novo: DestinatarioEmissao[K]) => aoMudar({ ...valor, [chave]: novo })
  return <section className="space-y-3 rounded-md border p-4"><h2 className="font-semibold">Destinatário</h2><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
    <Campo rotulo="Nome ou razão social" valor={valor.destinatario} aoMudar={(v) => alterar('destinatario', v)} />
    <Campo rotulo="CPF ou CNPJ" valor={valor.documento} aoMudar={(v) => alterar('documento', v)} />
    <SelectPadrao rotulo="Indicador de inscrição estadual" valor={valor.indicadorIe} aoMudar={(v) => alterar('indicadorIe', v as DestinatarioEmissao['indicadorIe'])} opcoes={[{ value: '1', label: 'Contribuinte' }, { value: '2', label: 'Isento' }, { value: '9', label: 'Não contribuinte' }]} />
    {valor.indicadorIe === '1' && <Campo rotulo="Inscrição estadual" valor={valor.ieDestinatario ?? ''} aoMudar={(v) => alterar('ieDestinatario', v || null)} />}
    <Campo rotulo="Logradouro" valor={valor.logradouro} aoMudar={(v) => alterar('logradouro', v)} />
    <Campo rotulo="Número" valor={valor.numeroEndereco} aoMudar={(v) => alterar('numeroEndereco', v)} />
    <Campo rotulo="Bairro" valor={valor.bairro} aoMudar={(v) => alterar('bairro', v)} />
    <Campo rotulo="Município" valor={valor.municipio} aoMudar={(v) => alterar('municipio', v)} />
    <Campo rotulo="Código IBGE do município" valor={valor.codigoMunicipio} aoMudar={(v) => alterar('codigoMunicipio', v)} />
    <SelectPadrao rotulo="UF" valor={valor.uf} aoMudar={(v) => alterar('uf', v)} opcoes={ufs.map((uf) => ({ value: uf, label: uf }))} obrigatorio />
    <Campo rotulo="CEP" valor={valor.cep} aoMudar={(v) => alterar('cep', v)} />
  </div></section>
}
export function CamposFiscalItem({ valor, aoMudar }: { valor: FiscalItemEmissao; aoMudar: (novo: FiscalItemEmissao) => void }) {
  const alterar = <K extends keyof FiscalItemEmissao>(chave: K, novo: FiscalItemEmissao[K]) => aoMudar({ ...valor, [chave]: novo })
  return <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
    <Campo rotulo="CFOP" valor={valor.cfop} aoMudar={(v) => alterar('cfop', v)} />
    <SelectPadrao rotulo="CST ICMS" valor={valor.cstIcms} aoMudar={(v) => alterar('cstIcms', v as FiscalItemEmissao['cstIcms'])} opcoes={['00', '40', '41'].map((v) => ({ value: v, label: v }))} />
    <SelectPadrao rotulo="CST PIS" valor={valor.cstPis} aoMudar={(v) => alterar('cstPis', v as FiscalItemEmissao['cstPis'])} opcoes={['01', '07', '08', '09'].map((v) => ({ value: v, label: v }))} />
    <SelectPadrao rotulo="CST COFINS" valor={valor.cstCofins} aoMudar={(v) => alterar('cstCofins', v as FiscalItemEmissao['cstCofins'])} opcoes={['01', '07', '08', '09'].map((v) => ({ value: v, label: v }))} />
    <Campo rotulo="Alíquota ICMS (%)" valor={valor.aliquotaIcms} aoMudar={(v) => alterar('aliquotaIcms', v)} />
    <Campo rotulo="Alíquota PIS (%)" valor={valor.aliquotaPis} aoMudar={(v) => alterar('aliquotaPis', v)} />
    <Campo rotulo="Alíquota COFINS (%)" valor={valor.aliquotaCofins} aoMudar={(v) => alterar('aliquotaCofins', v)} />
  </div>
}
export function fiscalValido(valor: FiscalItemEmissao): boolean {
  return /^[1256]\d{3}$/.test(valor.cfop) && [valor.aliquotaIcms, valor.aliquotaPis, valor.aliquotaCofins]
    .every((campo) => /^\d{1,10}([.,]\d{1,4})?$/.test(campo) && Number(campo.replace(',', '.')) <= 100)
}
