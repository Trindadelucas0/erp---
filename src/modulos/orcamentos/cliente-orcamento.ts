import type { Prisma } from '@prisma/client'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { repositorioDeClientes } from '../clientes/repositorio-clientes.js'
import { repositorioParametrizacaoCustos } from '../configuracoes/repositorio-parametrizacao-custos.js'
import type { DadosOrcamento } from './esquema-orcamentos.js'

export async function parametrosVendasDaEmpresa(companyId: string, db?: Prisma.TransactionClient) {
  const registro = await repositorioParametrizacaoCustos.buscarDaEmpresa(companyId, db)
  return { permitirClienteSemCadastro: registro?.permitirClienteSemCadastro ?? true }
}

export async function validarClienteDoOrcamento(
  companyId: string,
  dados: Pick<DadosOrcamento, 'clienteNome' | 'clienteCodigo'>,
  db?: Prisma.TransactionClient
) {
  const { permitirClienteSemCadastro } = await parametrosVendasDaEmpresa(companyId, db)
  if (permitirClienteSemCadastro || !dados.clienteNome.trim()) return

  const documento = dados.clienteCodigo.trim()
  const cliente = documento
    ? await repositorioDeClientes.buscarPessoaPorDocumentoNaEmpresa(documento, companyId, db)
    : null
  if (!cliente?.temPapelCliente) {
    throw new ErroDaAplicacao(
      'Venda só para cliente cadastrado: escolha o cliente em “Buscar cliente” (Configurações › Vendas › Parâmetros de vendas).',
      400
    )
  }
}
