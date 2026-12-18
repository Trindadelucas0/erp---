import { SelectPadrao, type OpcaoSelect } from '@/components/ui/select-padrao'

type Props = {
  rotulo: string
  valor: string
  aoMudar: (valor: string) => void
  opcoes: OpcaoSelect[]
  obrigatorio?: boolean
  mensagemDeErro?: string
  disabled?: boolean
  /** 'normal' deixa o select da mesma altura dos campos de texto ao lado. */
  tamanho?: 'compacto' | 'normal'
}

/** Select com rótulo para formulários de cadastro (clientes, fornecedores, etc.). */
export function CampoSelect({
  rotulo,
  valor,
  aoMudar,
  opcoes,
  obrigatorio,
  mensagemDeErro,
  disabled,
  tamanho = 'compacto',
}: Props) {
  return (
    <SelectPadrao
      rotulo={rotulo}
      valor={valor}
      aoMudar={aoMudar}
      opcoes={opcoes}
      obrigatorio={obrigatorio}
      mensagemDeErro={mensagemDeErro}
      disabled={disabled}
      compacto={tamanho === 'compacto'}
    />
  )
}
