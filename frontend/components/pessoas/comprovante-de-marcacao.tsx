'use client'

export type Comprovante = {
  numero: number; instante: string; dia: string; hora: string; empregador: string; documentoEmpregador: string
  empregado: string; documentoEmpregado: string; resumo: string
}

export const diaPonto = (valor: string) => valor.slice(0, 10).split('-').reverse().join('/')
export const diaAtualPonto = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })

export function ComprovanteDeMarcacao({ dados }: { dados: Comprovante }) {
  const campos = [
    ['Registro', String(dados.numero)], ['Data e hora', diaPonto(dados.dia) + ' · ' + dados.hora + ' (Brasília)'],
    ['Empregador', dados.empregador], ['Documento do empregador', dados.documentoEmpregador],
    ['Empregado', dados.empregado], ['CPF', dados.documentoEmpregado],
  ]
  return <article className="space-y-3 rounded-lg border border-border p-4">
    <h2 className="text-lg font-semibold">Comprovante de marcação</h2>
    <dl className="grid gap-3 sm:grid-cols-2">
      {campos.map(([rotulo, valor]) => <div key={rotulo} className="min-w-0">
        <dt className="font-medium">{rotulo}</dt><dd className="break-words">{valor}</dd>
      </div>)}
      <div className="min-w-0 sm:col-span-2">
        <dt className="font-medium">Código de integridade</dt><dd className="break-all font-mono text-xs">{dados.resumo}</dd>
      </div>
    </dl>
  </article>
}
