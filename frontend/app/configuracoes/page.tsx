'use client'

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useRouterComTransicao as useRouter } from '@/components/compartilhado/provedor-transicao-telas'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { useAtalhos } from '@/components/compartilhado/provedor-de-atalhos'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { usePermissao } from '@/hooks/use-permissao'
import { abreParametrosDaLogistica, usuarioTemAbaConfig } from '@/lib/filtrar-abas-pagina'
import { PortaoAssinaturaComSenha } from '@/components/compartilhado/portao-assinatura-com-senha'
import { PainelConfiguracaoZapsign } from '@/components/assinatura-zapsign/painel-configuracao-zapsign'
import { ListaDocumentosZapsign } from '@/components/assinatura-zapsign/lista-documentos-zapsign'
import { PainelConfiguracaoFocusNfe } from '@/components/focus-nfe/painel-configuracao-focus-nfe'
import { PainelTef } from '@/components/configuracoes/painel-tef'
import { PainelHomologacao } from '@/components/configuracoes/painel-homologacao'
import { PainelLinkCartao } from '@/components/configuracoes/painel-link-cartao'
import { PainelAgenteClaude } from '@/components/configuracoes/painel-agente-claude'
import { PainelUnidadesMedida } from '@/components/configuracoes/painel-unidades-medida'
import { PainelParametrizacaoCustos } from '@/components/configuracoes/painel-parametrizacao-custos'
import { PainelPromocoes } from '@/components/configuracoes/painel-promocoes'
import { PainelMetasVendas } from '@/components/configuracoes/painel-metas-vendas'
import { PainelParametrosVendas } from '@/components/configuracoes/painel-parametros-vendas'
import { PainelRegrasFiscais } from '@/components/configuracoes/painel-regras-fiscais'
import { PainelNcm } from '@/components/configuracoes/painel-ncm'
import { PainelCompras, type SecaoCompras } from '@/components/configuracoes/painel-compras'
import { PainelTiposVeiculo } from '@/components/configuracoes/painel-tipos-veiculo'
import { PainelFrete } from '@/components/configuracoes/painel-frete'
import { PainelDistribuicaoTrabalho } from '@/components/configuracoes/painel-distribuicao-trabalho'
import { PainelLocaisDasPessoas } from '@/components/configuracoes/painel-locais-das-pessoas'
import { PainelParametrosLogistica } from '@/components/configuracoes/painel-parametros-logistica'
import { PainelMetasSeparacao } from '@/components/configuracoes/painel-metas-separacao'
import { PainelVeiculos } from '@/components/configuracoes/painel-veiculos'
import { PainelAparelhos } from '@/components/configuracoes/painel-aparelhos'
import { PainelOperacoesWms } from '@/components/estoque/painel-operacoes-wms'
import { ConteudoDaPaginaCfops } from '@/app/cfops/conteudo-pagina-cfops'
import { ConteudoDaPaginaPlanosFinanceiros } from '@/app/planos-financeiros/conteudo-pagina-planos-financeiros'
import { ConteudoContas } from '@/app/contas/conteudo-contas'
import { PainelRecorrenciasFinanceiras } from '@/components/recorrencias-financeiras/painel-recorrencias-financeiras'
import { PainelAdquirentes } from '@/components/adquirentes/painel-adquirentes'
import { PainelCartoesPagamento } from '@/components/cartoes-pagamento/painel-cartoes-pagamento'
import { PainelCondicoesPagamento } from '@/components/configuracoes/painel-condicoes-pagamento'
import { PainelParametrosBoleto } from '@/components/parametros-boleto/painel-parametros-boleto'
import { CardPadrao } from '@/components/ui/card-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { Abas } from '@/components/ui/abas'
import { CabecalhoColunaOrdenavel } from '@/components/ui/cabecalho-coluna-ordenavel'
import { useOrdenacaoColunas } from '@/hooks/use-ordenacao-colunas'
import { ordenarLista } from '@/lib/ordenacao-lista'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { REGISTRO_DE_ACOES } from '@/lib/atalhos/registro-de-acoes'
import { usuarioPossuiAcessoAPagina } from '@/services/autenticacao'
import {
  montarAtalhosPadrao,
  teclaTemConflitoNavegador,
} from '@/lib/atalhos/atalhos-padrao'
import {
  formatarTeclaParaExibicao,
  interpretarTecla,
  normalizarTecla,
} from '@/lib/atalhos/interpretar-tecla'
import type { AtalhoConfigurado, ChaveDaAcao } from '@/lib/atalhos/tipos'

type AbaConfig = 'geral' | 'vendas' | 'compras' | 'logistica' | 'financeiro' | 'fiscal' | 'integracoes'
type SecaoGeral = 'atalhos'
type SecaoFiscal = 'cfop' | 'regras' | 'ncm'
type SecaoIntegracoes = 'assinatura' | 'buscador' | 'boleto' | 'tef' | 'linkcartao' | 'claude' | 'homologacao'
type SecaoFinanceiro = 'planos' | 'recorrencia' | 'adquirentes' | 'cartoes' | 'condicoes' | 'contas'
type SecaoLogistica = 'pedidos' | 'recebimento' | 'separacao' | 'funcoes' | 'inventario' | 'veiculos' | 'aparelhos' | 'unidades'
// A comissão de vendas fica em Pessoas › Salários › aba "Comissão de vendas" (cadastro único).
type SecaoVendas = 'parametrizacao' | 'metas' | 'promocoes' | 'parametros'

const ABAS_VENDAS = [
  { id: 'parametros', rotulo: 'Parâmetros de vendas' },
  { id: 'parametrizacao', rotulo: 'Parametrização de custos' },
  { id: 'metas', rotulo: 'Metas de Vendas' },
  { id: 'promocoes', rotulo: 'Promoções' },
]

// Usuários e papéis saíram daqui: usuários = funcionários com acesso (Cadastros ›
// Funcionários) e papéis = cargos (Pessoas › Cargos).
const ABAS_GERAL = [{ id: 'atalhos', rotulo: 'Atalhos' }]

const ABAS_ASSINATURA = [
  { id: 'configuracao', rotulo: 'Configuração' },
  { id: 'documentos', rotulo: 'Documentos' },
]

const ABAS_FISCAL = [
  { id: 'cfop', rotulo: 'CFOP' },
  { id: 'regras', rotulo: 'Regras Fiscais' },
  { id: 'ncm', rotulo: 'NCM' },
]

const ABAS_COMPRAS = [
  { id: 'limites', rotulo: 'Limite de compras' },
  { id: 'metas', rotulo: 'Metas de compras' },
]

const ABAS_FINANCEIRO = [
  { id: 'planos', rotulo: 'Planos Financeiros' },
  { id: 'recorrencia', rotulo: 'Recorrência' },
  { id: 'adquirentes', rotulo: 'Adquirentes' },
  { id: 'cartoes', rotulo: 'Cartões de Pagamento' },
  { id: 'condicoes', rotulo: 'Condições de Pagamento' },
  { id: 'contas', rotulo: 'Contas' },
]

const ABAS_INTEGRACOES = [
  { id: 'assinatura', rotulo: 'ZapSign (assinatura digital)' },
  { id: 'buscador', rotulo: 'Buscador de NF' },
  // O id continua "boleto" (links salvos e permissão financeiro:boleto); só o nome mudou.
  { id: 'boleto', rotulo: 'Bancos' },
  { id: 'tef', rotulo: 'TEF (pinpad)' },
  { id: 'linkcartao', rotulo: 'Link de cartão' },
  { id: 'claude', rotulo: 'Agentes Claude (IA)' },
  { id: 'homologacao', rotulo: 'Modo homologação' },
]

const ABAS_LOGISTICA = [
  { id: 'pedidos', rotulo: 'Pedidos e entregas' },
  { id: 'recebimento', rotulo: 'Recebimento e guarda' },
  { id: 'separacao', rotulo: 'Separação e conferência' },
  { id: 'funcoes', rotulo: 'Quem o sistema chama' },
  { id: 'inventario', rotulo: 'Estoque e inventário' },
  { id: 'veiculos', rotulo: 'Veículos e frete' },
  { id: 'aparelhos', rotulo: 'Aparelhos' },
  { id: 'unidades', rotulo: 'Unidades de medida' },
]

function SecaoAssinaturaDigital() {
  const [abaAtiva, setAbaAtiva] = useState('configuracao')

  return (
    <CardPadrao
      titulo="ZapSign"
      descricao="Assinatura eletrônica: contratos de trabalho da contratação e outros documentos. Cole o token da ZapSign em Configuração."
    >
      <div className="space-y-4">
        <Abas abas={ABAS_ASSINATURA} abaAtiva={abaAtiva} aoMudar={setAbaAtiva} />
        {abaAtiva === 'configuracao' && <PainelConfiguracaoZapsign />}
        {abaAtiva === 'documentos' && (
          <PortaoAssinaturaComSenha descricao="Para visualizar o status e enviar documentos de assinatura, confirme sua senha de administrador.">
            <ListaDocumentosZapsign />
          </PortaoAssinaturaComSenha>
        )}
      </div>
    </CardPadrao>
  )
}

function SecaoAtalhosTeclado() {
  const { recarregarAtalhos } = useAtalhos()
  const [atalhos, setAtalhos] = useState<AtalhoConfigurado[]>(montarAtalhosPadrao())
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [capturandoAcao, setCapturandoAcao] = useState<ChaveDaAcao | null>(null)
  const [mensagem, setMensagem] = useState('')
  const [erro, setErro] = useState('')
  const { ordenacao, alternarOrdenacao } = useOrdenacaoColunas<'acao' | 'tecla' | 'ativo'>()

  const acoesExibidas = useMemo(
    () =>
      ordenarLista([...REGISTRO_DE_ACOES], ordenacao, (def, coluna) => {
        const atalho = atalhos.find((a) => a.acao === def.chave)
        switch (coluna) {
          case 'acao':
            return def.rotulo
          case 'tecla':
            return atalho?.tecla ?? ''
          case 'ativo':
            return atalho?.ativo ? 1 : 0
        }
      }),
    [atalhos, ordenacao]
  )

  const carregarAtalhos = useCallback(async () => {
    setCarregando(true)
    try {
      const { data } = await clienteHttp.get<{ atalhos: AtalhoConfigurado[] }>(
        '/configuracoes/atalhos'
      )
      setAtalhos(data.atalhos)
    } catch {
      setAtalhos(montarAtalhosPadrao())
      setErro('Não foi possível carregar os atalhos. Exibindo padrões locais.')
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    void carregarAtalhos()
  }, [carregarAtalhos])

  useEffect(() => {
    if (!capturandoAcao) return

    function aoCapturarTecla(evento: KeyboardEvent) {
      evento.preventDefault()
      evento.stopPropagation()

      if (evento.key === 'Escape') {
        setCapturandoAcao(null)
        return
      }

      const tecla = interpretarTecla(evento)
      if (!tecla || ['Control', 'Alt', 'Shift', 'Meta'].includes(evento.key)) {
        return
      }

      setAtalhos((lista) =>
        lista.map((item) =>
          item.acao === capturandoAcao
            ? { ...item, tecla: normalizarTecla(tecla) }
            : item
        )
      )
      setCapturandoAcao(null)
    }

    document.addEventListener('keydown', aoCapturarTecla, true)
    return () => document.removeEventListener('keydown', aoCapturarTecla, true)
  }, [capturandoAcao])

  const duplicatas = useMemo(() => {
    const mapa = new Map<string, string[]>()
    for (const atalho of atalhos) {
      if (!atalho.ativo) continue
      const tecla = normalizarTecla(atalho.tecla)
      const lista = mapa.get(tecla) ?? []
      lista.push(atalho.acao)
      mapa.set(tecla, lista)
    }
    return [...mapa.entries()].filter(([, acoes]) => acoes.length > 1)
  }, [atalhos])

  function alterarAtivo(acao: ChaveDaAcao, ativo: boolean) {
    setAtalhos((lista) =>
      lista.map((item) => (item.acao === acao ? { ...item, ativo } : item))
    )
  }

  async function salvar() {
    setSalvando(true)
    setErro('')
    setMensagem('')
    try {
      const { data } = await clienteHttp.put<{ atalhos: AtalhoConfigurado[] }>(
        '/configuracoes/atalhos',
        { atalhos }
      )
      setAtalhos(data.atalhos)
      await recarregarAtalhos()
      setMensagem('Atalhos salvos com sucesso.')
    } catch (err) {
      setErro(extrairMensagemApi(err, 'Erro ao salvar atalhos'))
    } finally {
      setSalvando(false)
    }
  }

  async function restaurarPadroes() {
    setSalvando(true)
    setErro('')
    setMensagem('')
    try {
      const { data } = await clienteHttp.post<{ atalhos: AtalhoConfigurado[] }>(
        '/configuracoes/atalhos/restaurar-padroes'
      )
      setAtalhos(data.atalhos)
      await recarregarAtalhos()
      setMensagem('Atalhos restaurados para o padrão.')
    } catch (err) {
      setErro(extrairMensagemApi(err, 'Erro ao restaurar padrões'))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <CardPadrao
      titulo="Atalhos de teclado"
      descricao="Clique em Capturar tecla e pressione a combinação desejada. Esc cancela a captura."
    >
      {mensagem && (
        <p className="mb-3 rounded-md bg-primary/10 px-3 py-2 text-sm text-primary">
          {mensagem}
        </p>
      )}
      {erro && (
        <p className="mb-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {erro}
        </p>
      )}
      {duplicatas.length > 0 && (
        <p className="mb-3 rounded-md bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
          Teclas duplicadas:{' '}
          {duplicatas
            .map(([tecla, acoes]) => `${formatarTeclaParaExibicao(tecla)} (${acoes.join(', ')})`)
            .join('; ')}
        </p>
      )}

      {carregando ? (
        <p className="text-sm text-muted-foreground">Carregando...</p>
      ) : (
        <div className="space-y-4">
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <CabecalhoColunaOrdenavel
                    className="px-4 py-3"
                    rotulo="Ação"
                    coluna="acao"
                    ordenacao={ordenacao}
                    onOrdenar={alternarOrdenacao}
                  />
                  <CabecalhoColunaOrdenavel
                    className="px-4 py-3"
                    rotulo="Tecla"
                    coluna="tecla"
                    ordenacao={ordenacao}
                    onOrdenar={alternarOrdenacao}
                  />
                  <CabecalhoColunaOrdenavel
                    className="px-4 py-3"
                    rotulo="Ativo"
                    coluna="ativo"
                    ordenacao={ordenacao}
                    onOrdenar={alternarOrdenacao}
                  />
                  <th className="px-4 py-3 text-left font-medium">Ações</th>
                </tr>
              </thead>
              <tbody>
                {acoesExibidas.map((def) => {
                  const atalho = atalhos.find((a) => a.acao === def.chave)
                  if (!atalho) return null
                  const conflito = teclaTemConflitoNavegador(atalho.tecla)

                  return (
                    <tr key={def.chave} className="border-b border-border">
                      <td className="px-4 py-3">
                        <p className="font-medium">{def.rotulo}</p>
                        <p className="text-xs text-muted-foreground">{def.descricao}</p>
                      </td>
                      <td className="px-4 py-3">
                        <kbd className="rounded border border-border bg-muted px-2 py-1 font-mono text-xs">
                          {formatarTeclaParaExibicao(atalho.tecla)}
                        </kbd>
                        {conflito && (
                          <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">
                            Pode conflitar com o navegador
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          checked={atalho.ativo}
                          onChange={(e) => alterarAtivo(def.chave, e.target.checked)}
                          className="size-4 rounded border-input"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setCapturandoAcao(def.chave)}
                        >
                          {capturandoAcao === def.chave
                            ? 'Pressione uma tecla...'
                            : 'Capturar tecla'}
                        </Button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap gap-2">
            <BotaoPrimario
              type="button"
              onClick={() => void salvar()}
              disabled={salvando || duplicatas.length > 0}
            >
              {salvando ? 'Salvando...' : 'Salvar'}
            </BotaoPrimario>
            <Button
              type="button"
              variant="outline"
              onClick={() => void restaurarPadroes()}
              disabled={salvando}
            >
              Restaurar padrões
            </Button>
          </div>
        </div>
      )}
    </CardPadrao>
  )
}

function ConteudoDaPaginaDeConfiguracoes() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { perfil } = useSessaoDoUsuario()
  const ehAdmin = perfil?.ehAdmin === true
  const temAcessoConfiguracoes = ehAdmin || usuarioPossuiAcessoAPagina(perfil, 'configuracoes')
  const podeFinanceiro = usePermissao('financeiro:view')
  const podeContas =
    (ehAdmin || usuarioPossuiAcessoAPagina(perfil, 'contas')) && podeFinanceiro
  const podeConfig = usePermissao('configuracoes:view')
  const podeEditarConfiguracoes = usePermissao('configuracoes:edit')

  const podeProdutos = usePermissao('produtos:view')
  const podeGeral =
    temAcessoConfiguracoes &&
    (ehAdmin || podeConfig) &&
    usuarioTemAbaConfig(perfil, 'geral:atalhos')
  const podeAssinatura =
    temAcessoConfiguracoes &&
    ehAdmin &&
    (usuarioTemAbaConfig(perfil, 'geral:assinatura:configuracao') ||
      usuarioTemAbaConfig(perfil, 'geral:assinatura:documentos'))
  const podeAtalhos =
    temAcessoConfiguracoes &&
    (ehAdmin || podeConfig) && usuarioTemAbaConfig(perfil, 'geral:atalhos')
  const podeUnidades =
    temAcessoConfiguracoes &&
    (ehAdmin || podeConfig || podeProdutos) &&
    usuarioTemAbaConfig(perfil, 'logistica:unidades')
  const podeTiposVeiculo =
    temAcessoConfiguracoes &&
    (ehAdmin || podeConfig) && usuarioTemAbaConfig(perfil, 'logistica:veiculos')
  const podeFrete =
    temAcessoConfiguracoes &&
    (ehAdmin || podeConfig) && usuarioTemAbaConfig(perfil, 'logistica:frete')
  const podeFuncoesLogistica = abreParametrosDaLogistica(perfil)
  const [versaoTipos, setVersaoTipos] = useState(0)
  const temTela = (chave: string) => ehAdmin || !!perfil?.paginasPermitidas.some((p) => p.chave === chave)
  const podeLogistica = podeUnidades || podeTiposVeiculo || podeFrete || podeFuncoesLogistica
  const podeFinanceiroConfiguracoes =
    temAcessoConfiguracoes && (ehAdmin || podeFinanceiro) &&
    (usuarioTemAbaConfig(perfil, 'financeiro:planos:receitas') ||
      usuarioTemAbaConfig(perfil, 'financeiro:planos:despesas') ||
      usuarioTemAbaConfig(perfil, 'financeiro:planos:resultado') ||
      usuarioTemAbaConfig(perfil, 'financeiro:recorrencia') ||
      usuarioTemAbaConfig(perfil, 'financeiro:adquirentes') ||
      usuarioTemAbaConfig(perfil, 'financeiro:cartoes') ||
      usuarioTemAbaConfig(perfil, 'financeiro:condicoes'))
  const podeFinanceiroAba = podeFinanceiroConfiguracoes || podeContas
  const podeFiscalCfop =
    temAcessoConfiguracoes &&
    (ehAdmin || podeFinanceiro) && usuarioTemAbaConfig(perfil, 'fiscal:cfop')
  const podeBuscadorNf = temAcessoConfiguracoes && ehAdmin && usuarioTemAbaConfig(perfil, 'fiscal:buscador')
  const podeRegrasFiscais = temAcessoConfiguracoes && ehAdmin && usuarioTemAbaConfig(perfil, 'fiscal:regras')
  // NCM: ver é de quem acessa configurações; cadastrar/alterar exige Configurações: editar.
  const podeNcm = temAcessoConfiguracoes && usuarioTemAbaConfig(perfil, 'fiscal:ncm')
  const podeFiscal = podeFiscalCfop || podeRegrasFiscais || podeNcm
  const podeBoleto =
    temAcessoConfiguracoes &&
    (ehAdmin || podeFinanceiro) && usuarioTemAbaConfig(perfil, 'financeiro:boleto')
  const podeTef =
    temAcessoConfiguracoes &&
    (ehAdmin || podeFinanceiro) && usuarioTemAbaConfig(perfil, 'financeiro:tef')
  // Agente Claude (IA): a chave dá acesso ao sistema, então só o Administrador configura.
  const podeAgenteClaude = temAcessoConfiguracoes && ehAdmin
  const podeIntegracoes = podeAssinatura || podeBuscadorNf || podeBoleto || podeTef || podeAgenteClaude
  // Compras (limite e metas): vê quem acessa configurações; altera quem pode editar configurações.
  const podeCompras = temAcessoConfiguracoes && usuarioTemAbaConfig(perfil, 'compras:limites')
  const podeParametrizacao =
    temAcessoConfiguracoes &&
    ehAdmin && usuarioTemAbaConfig(perfil, 'vendas:parametrizacao')
  const podePromocoes = temAcessoConfiguracoes && ehAdmin && usuarioTemAbaConfig(perfil, 'vendas:promocoes')
  const podeMetasVendas = temAcessoConfiguracoes && ehAdmin && usuarioTemAbaConfig(perfil, 'vendas:metas')
  // Parâmetros de vendas: vê quem acessa configurações; altera quem pode editar configurações.
  const podeParametrosVendas = temAcessoConfiguracoes && usuarioTemAbaConfig(perfil, 'vendas:parametros')
  const podeVendasParam = podeParametrizacao || podeMetasVendas || podePromocoes || podeParametrosVendas

  const abasDisponiveis = useMemo(() => {
    const lista: Array<{ id: AbaConfig; rotulo: string }> = []
    if (podeGeral || podeAtalhos) {
      lista.push({ id: 'geral', rotulo: 'Geral' })
    }
    if (podeVendasParam) {
      lista.push({ id: 'vendas', rotulo: 'Vendas' })
    }
    if (podeCompras) lista.push({ id: 'compras', rotulo: 'Compras' })
    if (podeLogistica) lista.push({ id: 'logistica', rotulo: 'Logística' })
    if (podeFinanceiroAba) lista.push({ id: 'financeiro', rotulo: 'Financeiro' })
    if (podeFiscal) lista.push({ id: 'fiscal', rotulo: 'Fiscal' })
    if (podeIntegracoes) lista.push({ id: 'integracoes', rotulo: 'Integrações' })
    return lista
  }, [
    podeGeral,
    podeIntegracoes,
    podeAtalhos,
    podeVendasParam,
    podeCompras,
    podeLogistica,
    podeFinanceiroAba,
    podeFiscal,
  ])

  const abaOriginal = searchParams.get('aba') as AbaConfig | null
  const secaoParam = searchParams.get('secao')
  const integracaoLegada =
    (abaOriginal === 'geral' && secaoParam === 'assinatura') ||
    (abaOriginal === 'fiscal' && secaoParam === 'buscador') ||
    (abaOriginal === 'financeiro' && secaoParam === 'boleto')
  const abaParam = integracaoLegada ? 'integracoes' : abaOriginal

  useEffect(() => {
    if (!integracaoLegada) return
    const params = new URLSearchParams(searchParams.toString())
    params.set('aba', 'integracoes')
    router.replace(`/configuracoes?${params.toString()}`)
  }, [integracaoLegada, router, searchParams])

  const secoesIntegracoes = useMemo(
    () => ABAS_INTEGRACOES.filter((s) => {
      if (s.id === 'assinatura') return podeAssinatura
      if (s.id === 'buscador') return podeBuscadorNf
      // Link de cartão: mesmo acesso do TEF (é recebimento em cartão).
      if (s.id === 'tef' || s.id === 'linkcartao') return podeTef
      if (s.id === 'claude') return podeAgenteClaude
      // Modo homologação: só o Administrador liga e encerra.
      if (s.id === 'homologacao') return podeAgenteClaude
      return podeBoleto
    }),
    [podeAssinatura, podeBuscadorNf, podeBoleto, podeTef, podeAgenteClaude]
  )

  const secaoIntegracoes: SecaoIntegracoes =
    secoesIntegracoes.some((s) => s.id === secaoParam)
      ? (secaoParam as SecaoIntegracoes)
      : ((secoesIntegracoes[0]?.id as SecaoIntegracoes) ?? 'assinatura')

  const abaAtiva: AbaConfig = useMemo(() => {
    if (abaParam && abasDisponiveis.some((a) => a.id === abaParam)) return abaParam
    return abasDisponiveis[0]?.id ?? 'geral'
  }, [abaParam, abasDisponiveis])

  const secoesFiscal = useMemo(() => {
    return ABAS_FISCAL.filter((s) => {
      if (s.id === 'cfop') return podeFiscalCfop
      if (s.id === 'regras') return podeRegrasFiscais
      if (s.id === 'ncm') return podeNcm
      return false
    })
  }, [podeFiscalCfop, podeRegrasFiscais, podeNcm])

  const secaoFiscal: SecaoFiscal = useMemo(() => {
    if (
      abaAtiva === 'fiscal' &&
      secaoParam &&
      secoesFiscal.some((s) => s.id === secaoParam)
    ) {
      return secaoParam as SecaoFiscal
    }
    return (secoesFiscal[0]?.id as SecaoFiscal) ?? 'cfop'
  }, [abaAtiva, secaoParam, secoesFiscal])

  const secoesFinanceiro = useMemo(
    () => ABAS_FINANCEIRO.filter((s) => {
      if (s.id === 'contas') return podeContas
      if (!podeFinanceiroConfiguracoes) return false
      if (s.id === 'planos') {
        return ['receitas', 'despesas', 'resultado'].some((tipo) =>
          usuarioTemAbaConfig(perfil, `financeiro:planos:${tipo}`)
        )
      }
      return usuarioTemAbaConfig(perfil, `financeiro:${s.id}`)
    }),
    [podeContas, podeFinanceiroConfiguracoes, perfil]
  )

  const secaoFinanceiro: SecaoFinanceiro =
    secoesFinanceiro.some((s) => s.id === secaoParam)
      ? (secaoParam as SecaoFinanceiro)
      : ((secoesFinanceiro[0]?.id as SecaoFinanceiro) ?? 'contas')

  const secoesLogistica = useMemo(() => {
    return ABAS_LOGISTICA.filter((s) => {
      if (s.id === 'unidades') return podeUnidades
      if (s.id === 'veiculos') return podeTiposVeiculo || podeFrete
      return podeFuncoesLogistica
    })
  }, [podeUnidades, podeTiposVeiculo, podeFrete, podeFuncoesLogistica])

  const secaoLogistica: SecaoLogistica = useMemo(() => {
    // Endereço antigo: o frete agora fica junto com os veículos.
    const pedida = secaoParam === 'frete' ? 'veiculos' : secaoParam
    if (abaAtiva === 'logistica' && pedida && secoesLogistica.some((s) => s.id === pedida)) return pedida as SecaoLogistica
    return (secoesLogistica[0]?.id as SecaoLogistica) ?? 'unidades'
  }, [abaAtiva, secaoParam, secoesLogistica])

  const secoesVendas = useMemo(
    () =>
      ABAS_VENDAS.filter((s) =>
        s.id === 'parametrizacao'
          ? podeParametrizacao
          : s.id === 'metas'
            ? podeMetasVendas
            : s.id === 'parametros'
              ? podeParametrosVendas
              : podePromocoes
      ),
    [podeParametrizacao, podeMetasVendas, podePromocoes, podeParametrosVendas]
  )

  const secaoVendas: SecaoVendas =
    abaAtiva === 'vendas' && secaoParam && secoesVendas.some((s) => s.id === secaoParam)
      ? (secaoParam as SecaoVendas)
      : ((secoesVendas[0]?.id as SecaoVendas) ?? 'parametrizacao')

  function mudarSecaoVendas(id: string) {
    router.replace(`/configuracoes?aba=vendas&secao=${id}`)
  }

  const secoesGeral = useMemo(() => {
    return ABAS_GERAL.filter((s) => (s.id === 'atalhos' ? podeAtalhos : false))
  }, [podeAtalhos])

  const secaoGeral: SecaoGeral = useMemo(() => {
    if (
      abaAtiva === 'geral' &&
      secaoParam &&
      secoesGeral.some((s) => s.id === secaoParam)
    ) {
      return secaoParam as SecaoGeral
    }
    return (secoesGeral[0]?.id as SecaoGeral) ?? 'atalhos'
  }, [abaAtiva, secaoParam, secoesGeral])

  function mudarAba(id: string) {
    const params = new URLSearchParams()
    params.set('aba', id)
    if (id === 'geral' && secaoGeral) params.set('secao', secaoGeral)
    if (id === 'fiscal' && secaoFiscal) params.set('secao', secaoFiscal)
    if (id === 'compras') params.set('secao', secaoCompras)
    if (id === 'integracoes') params.set('secao', secaoIntegracoes)
    if (id === 'financeiro') params.set('secao', secaoFinanceiro)
    if (id === 'logistica' && secaoLogistica) params.set('secao', secaoLogistica)
    if (id === 'vendas') params.set('secao', secaoVendas)
    router.replace(`/configuracoes?${params.toString()}`)
  }

  function mudarSecaoGeral(id: string) {
    router.replace(`/configuracoes?aba=geral&secao=${id}`)
  }

  function mudarSecaoFiscal(id: string) {
    router.replace(`/configuracoes?aba=fiscal&secao=${id}`)
  }

  const secaoCompras: SecaoCompras = abaAtiva === 'compras' && secaoParam === 'metas' ? 'metas' : 'limites'

  function mudarSecaoFinanceiro(id: string) {
    router.replace(`/configuracoes?aba=financeiro&secao=${id}`)
  }

  function mudarSecaoLogistica(id: string) {
    router.replace(`/configuracoes?aba=logistica&secao=${id}`)
  }

  return (
    <div className="min-w-0 space-y-6">
      <TituloPagina subtitulo="Parâmetros do sistema organizados por área">
        Configurações
      </TituloPagina>

      <Abas abas={abasDisponiveis} abaAtiva={abaAtiva} aoMudar={mudarAba} />

      {abaAtiva === 'geral' && (
        <div className="space-y-4">
          {secoesGeral.length > 1 && (
            <Abas
              abas={secoesGeral}
              abaAtiva={secaoGeral}
              aoMudar={mudarSecaoGeral}
            />
          )}
          {secaoGeral === 'atalhos' && podeAtalhos && <SecaoAtalhosTeclado />}
          {secoesGeral.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Sem permissão para os parâmetros gerais.
            </p>
          )}
        </div>
      )}

      {abaAtiva === 'vendas' && podeVendasParam && (
        <div className="space-y-4">
          {secoesVendas.length > 1 && <Abas abas={secoesVendas} abaAtiva={secaoVendas} aoMudar={mudarSecaoVendas} />}
          {secaoVendas === 'parametrizacao' && podeParametrizacao && <PainelParametrizacaoCustos />}
          {secaoVendas === 'metas' && podeMetasVendas && <PainelMetasVendas />}
          {secaoVendas === 'promocoes' && podePromocoes && <PainelPromocoes />}
          {secaoVendas === 'parametros' && podeParametrosVendas && (
            <PainelParametrosVendas podeAlterar={ehAdmin || podeEditarConfiguracoes} />
          )}
        </div>
      )}

      {abaAtiva === 'logistica' && podeLogistica && (
        <div className="space-y-4">
          {secoesLogistica.length > 1 && (
            <Abas
              abas={secoesLogistica}
              abaAtiva={secaoLogistica}
              aoMudar={mudarSecaoLogistica}
            />
          )}
          {secaoLogistica === 'unidades' && podeUnidades && <PainelUnidadesMedida />}
          {secaoLogistica === 'veiculos' && (podeTiposVeiculo || podeFrete) && (
            <>
              {podeTiposVeiculo && <PainelVeiculos podeAlterar={ehAdmin || podeEditarConfiguracoes} versao={versaoTipos} />}
              {podeTiposVeiculo && <PainelTiposVeiculo podeAlterar={podeTiposVeiculo} aoMudar={() => setVersaoTipos((v) => v + 1)} />}
              {podeFrete && <PainelFrete podeAlterar={podeFrete} />}
            </>
          )}
          {secaoLogistica === 'pedidos' && podeFuncoesLogistica && (
            <>
              <PainelParametrosLogistica key="pedidos" secao="pedidos" podeAlterar={ehAdmin || podeEditarConfiguracoes} />
              <p className="text-sm">
                O prazo para o cliente retirar fica em{' '}
                {podeParametrosVendas ? (
                  <Link href="/configuracoes?aba=vendas&secao=parametros" className="font-medium text-primary underline">
                    Vendas › Parâmetros de vendas
                  </Link>
                ) : (
                  'Vendas › Parâmetros de vendas'
                )}
                .
              </p>
            </>
          )}
          {secaoLogistica === 'recebimento' && podeFuncoesLogistica && <PainelParametrosLogistica key="recebimento" secao="recebimento" podeAlterar={ehAdmin || podeEditarConfiguracoes} />}
          {secaoLogistica === 'separacao' && podeFuncoesLogistica && (
            <>
              {temTela('indicadores-separacao') ? <PainelMetasSeparacao podeAlterar={ehAdmin || podeEditarConfiguracoes} /> : <p className="text-sm text-muted-foreground">As metas da separação aparecem para quem tem a tela Painel da logística no cargo.</p>}
              {temTela('saldos-endereco') && <PainelOperacoesWms partes={['caminho']} podeGravar={ehAdmin || podeEditarConfiguracoes} />}
            </>
          )}
          {secaoLogistica === 'funcoes' && podeFuncoesLogistica && (
            <>
              <PainelParametrosLogistica key="chamada" secao="chamada" podeAlterar={ehAdmin || podeEditarConfiguracoes} />
              <PainelParametrosLogistica key="livres" secao="livres" podeAlterar={ehAdmin || podeEditarConfiguracoes} />
              <PainelDistribuicaoTrabalho podeAlterar={ehAdmin || podeEditarConfiguracoes} />
              {temTela('enderecos-wms') ? <PainelLocaisDasPessoas podeAlterar={ehAdmin || podeEditarConfiguracoes} /> : null}
            </>
          )}
          {secaoLogistica === 'inventario' && podeFuncoesLogistica && (
            <>
              <PainelParametrosLogistica key="contagens" secao="contagens" podeAlterar={ehAdmin || podeEditarConfiguracoes} />
              {temTela('saldos-endereco') && <PainelOperacoesWms partes={['prazos']} podeGravar={ehAdmin || podeEditarConfiguracoes} />}
            </>
          )}
          {secaoLogistica === 'aparelhos' && podeFuncoesLogistica && <PainelAparelhos />}
        </div>
      )}

      {abaAtiva === 'financeiro' && podeFinanceiroAba && (
        <div className="space-y-4">
          <Abas
            abas={secoesFinanceiro}
            abaAtiva={secaoFinanceiro}
            aoMudar={mudarSecaoFinanceiro}
          />
          {secaoFinanceiro === 'planos' && <ConteudoDaPaginaPlanosFinanceiros />}
          {secaoFinanceiro === 'recorrencia' && <PainelRecorrenciasFinanceiras />}
          {secaoFinanceiro === 'adquirentes' && <PainelAdquirentes />}
          {secaoFinanceiro === 'cartoes' && <PainelCartoesPagamento />}
          {secaoFinanceiro === 'condicoes' && <PainelCondicoesPagamento />}
          {secaoFinanceiro === 'contas' && podeContas && <ConteudoContas />}
        </div>
      )}

      {abaAtiva === 'compras' && podeCompras && (
        <div className="space-y-4">
          <Abas abas={ABAS_COMPRAS} abaAtiva={secaoCompras} aoMudar={(id) => router.replace(`/configuracoes?aba=compras&secao=${id}`)} />
          <PainelCompras key={secaoCompras} secao={secaoCompras} podeAlterar={ehAdmin || podeEditarConfiguracoes} />
        </div>
      )}

      {abaAtiva === 'fiscal' && podeFiscal && (
        <div className="space-y-4">
          <Abas abas={secoesFiscal} abaAtiva={secaoFiscal} aoMudar={mudarSecaoFiscal} />
          {secaoFiscal === 'cfop' && podeFiscalCfop && <ConteudoDaPaginaCfops />}
          {secaoFiscal === 'regras' && podeRegrasFiscais && <PainelRegrasFiscais />}
          {secaoFiscal === 'ncm' && podeNcm && <PainelNcm podeAlterar={ehAdmin || podeEditarConfiguracoes} />}
        </div>
      )}
      {abaAtiva === 'integracoes' && podeIntegracoes && (
        <div className="space-y-4">
          {!ehAdmin && (
            <p role="status" className="rounded-md border border-border bg-muted/30 p-3 text-sm">
              Só consulta: as integrações (bancos, TEF, link de cartão e nota fiscal) só o Administrador altera.
            </p>
          )}
          <Abas
            abas={secoesIntegracoes}
            abaAtiva={secaoIntegracoes}
            aoMudar={(id) => router.replace(`/configuracoes?aba=integracoes&secao=${id}`)}
          />
          {secaoIntegracoes === 'assinatura' && podeAssinatura && <SecaoAssinaturaDigital />}
          {secaoIntegracoes === 'boleto' && podeBoleto && <PainelParametrosBoleto />}
          {secaoIntegracoes === 'tef' && podeTef && <PainelTef podeAlterar={ehAdmin || podeEditarConfiguracoes} />}
          {secaoIntegracoes === 'linkcartao' && podeTef && <PainelLinkCartao podeAlterar={ehAdmin || podeEditarConfiguracoes} />}
          {secaoIntegracoes === 'claude' && podeAgenteClaude && <PainelAgenteClaude />}
          {secaoIntegracoes === 'homologacao' && podeAgenteClaude && <PainelHomologacao />}
          {secaoIntegracoes === 'buscador' && podeBuscadorNf && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold tracking-tight">Buscador de NF</h2>
                <p className="text-sm text-muted-foreground">
                  Token e ambiente Focus NFe para notas recebidas (Entrada de Notas)
                </p>
              </div>
              <PainelConfiguracaoFocusNfe />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export default function PaginaDeConfiguracoes() {
  return (
    <ProtegerRota chavesDaPagina={['configuracoes', 'contas']}>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando…</p>}>
        <ConteudoDaPaginaDeConfiguracoes />
      </Suspense>
    </ProtegerRota>
  )
}
