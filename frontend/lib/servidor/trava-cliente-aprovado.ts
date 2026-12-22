/**
 * Fornecedor ou transportadora que também é cliente aprovado: os dados da pessoa (nome, IE, contato,
 * endereço) são os mesmos nos cadastros, então mudar ali é mudar o cliente. Só passa quem tem a
 * liberação "Editar cliente já aprovado". O que é próprio do fornecedor continua livre.
 */
import type { PerfilAutorizacao } from '@/lib/autorizacao'
import { CAMPOS_COMUNS } from '@/lib/campos-da-pessoa'
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { documentoDaPessoa } from '@/lib/servidor/contas-pessoa'

export class ErroClienteAprovado extends Error {
  status = 403
}

/** Cliente já aprovado: só pendente, reprovado ou sem status se edita sem a liberação própria. */
export function clienteJaAprovado(status: unknown): boolean {
  return !!status && status !== 'pendente_aprovacao' && status !== 'reprovado'
}

/** Tem a tela Clientes, edita clientes e a liberação "Editar cliente já aprovado" não foi tirada. */
export function editaClienteAprovado(perfil: PerfilAutorizacao): boolean {
  return (
    perfil.ehAdmin ||
    (perfil.paginas.includes('clientes') && perfil.permissoes.includes('clientes:edit') && !(perfil.bloqueios ?? []).includes('clientes/editar-aprovado'))
  )
}

const clientesAprovados = (banco: Banco, documento: string): Registro[] =>
  documento ? colecao(banco, 'clientes').filter((c) => clienteJaAprovado(c.statusAprovacao) && documentoDaPessoa(c) === documento) : []

export function ehClienteAprovado(banco: Banco, documento: string): boolean {
  return clientesAprovados(banco, documento).length > 0
}

const ROTULOS: Record<string, string> = {
  tipo: 'tipo (física ou jurídica)', nome: 'nome', nomeFantasia: 'nome fantasia', rg: 'RG', dataNascimento: 'data de nascimento',
  dataFundacao: 'data de fundação', ie: 'IE', im: 'IM', indicadorIe: 'indicador de IE', cnaes: 'CNAE', cnae: 'CNAE',
  simplesNacional: 'Simples Nacional', email: 'e-mail', telefone: 'telefone', celular: 'celular', celularWhatsapp: 'WhatsApp',
  contatos: 'contatos', cep: 'CEP', logradouro: 'logradouro', numero: 'número', complemento: 'complemento', bairro: 'bairro',
  cidade: 'cidade', estado: 'UF', codigoIbge: 'código IBGE', enderecos: 'endereços',
}
const SO_DIGITOS = new Set(['cep', 'telefone', 'celular', 'codigoIbge'])

/** Forma comparável: vazio, null e "não" valem o mesmo; máscara e espaço sobrando não são mudança. */
function comparavel(campo: string, valor: unknown): unknown {
  if (valor === undefined || valor === null || valor === false || valor === '') return null
  if (Array.isArray(valor)) {
    const lista = valor.map((v) => comparavel('', v)).filter((v) => v !== null)
    return lista.length ? lista : null
  }
  if (typeof valor === 'object') {
    const dados = valor as Record<string, unknown>
    const telefone = dados.tipo === 'telefone'
    const campos = Object.keys(dados)
      .sort()
      .map((c) => [c, comparavel(telefone && c === 'valor' ? 'telefone' : c, dados[c])] as const)
      .filter(([, v]) => v !== null)
    return campos.length ? Object.fromEntries(campos) : null
  }
  const texto = String(valor).trim()
  return (SO_DIGITOS.has(campo) ? texto.replace(/\D/g, '') : texto) || null
}

const retrato = (cliente: Registro) => Object.fromEntries(CAMPOS_COMUNS.map((c) => [c, JSON.stringify(comparavel(c, cliente[c]))]))

/**
 * Chamar dentro de alterarBanco, antes de gravar o fornecedor ou a transportadora. A função devolvida
 * confere depois da gravação e lança se os dados do cliente aprovado mudaram: lançar não grava nada.
 */
export function vigiarClienteAprovado(banco: Banco, documento: string): () => void {
  const antes = clientesAprovados(banco, documento).map((cliente) => ({ cliente, dados: retrato(cliente) }))
  return () => {
    for (const { cliente, dados } of antes) {
      const depois = retrato(cliente)
      // Cliente antigo sem o tipo gravado: recebê-lo do documento não muda dado nenhum.
      const mudaram = CAMPOS_COMUNS.filter((c) => dados[c] !== depois[c] && !(c === 'tipo' && dados[c] === 'null'))
      if (!mudaram.length) continue
      const nomes = [...new Set(mudaram.map((c) => ROTULOS[c] ?? c))].join(', ')
      throw new ErroClienteAprovado(
        `${String(cliente.nome ?? 'Esta empresa')} também é cliente aprovado, e seu cargo não muda os dados dele (${nomes}). Nada foi gravado. ` +
          'Para mudar, é preciso a liberação “Editar cliente já aprovado” (Pessoas › Cargos › Clientes).'
      )
    }
  }
}