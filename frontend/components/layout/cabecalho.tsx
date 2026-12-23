'use client'

import { usePathname } from 'next/navigation'
import { Menu } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SeletorDeEmpresa } from '@/components/layout/seletor-de-empresa'
import { AlternadorDeTema } from '@/components/layout/alternador-de-tema'
import { SinoPendencias } from '@/components/pendencias/sino-pendencias'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { ResumoDoPerfil } from '@/components/layout/resumo-do-perfil'
import { CartaoMeuPonto } from '@/components/layout/cartao-meu-ponto'
import { BotaoAprovacoesPendentes } from '@/components/layout/botao-aprovacoes-pendentes'
import { BotaoTrocarSenha } from '@/components/layout/botao-trocar-senha'
import { textoVersaoSistema } from '@/lib/versao-sistema'
import { AvisoPixAguardando } from '@/components/orcamentos/pix-aguardando'

const TITULOS_POR_ROTA: Record<string, string> = {
  '/login': 'Login',
  '/inicio': 'Início',
  '/cadastros': 'Empresas',
  '/users': 'Usuários',
  '/papeis': 'Gerenciar papéis',
  '/auditoria': 'Auditoria',
  '/auditoria-entradas': 'Auditoria de entradas',
  '/precificacao': 'Precificação',
  '/configuracoes': 'Configurações',
  '/clientes': 'Clientes',
  '/clientes/aprovacao': 'Aprovação de clientes',
  '/fornecedores': 'Fornecedores',
  '/transportadoras': 'Transportadoras',
  '/funcionarios': 'Funcionários',
  '/devolucoes-venda': 'Devolução de vendas',
  '/vida-cliente': 'Vida do cliente',
  '/vida-fornecedor': 'Vida do fornecedor',
  '/confirmar-devolucao': 'Devoluções de clientes',
  '/notas-fiscais/emissao': 'Emissão de nota fiscal',
  '/notas-fiscais/manual': 'Gerar nota manual',
  '/notas-fiscais/apuracao': 'Apuração de impostos',
  '/pessoas/jornadas': 'Jornadas',
  '/pessoas/feriados': 'Feriados',
  '/pessoas/vale-transporte': 'Vale-transporte',
  '/pessoas/cargos': 'Cargos',
  '/pessoas/controle-ponto': 'Controle de ponto',
  '/pessoas/contratacao': 'Contratação',
  '/pessoas/salarios': 'Salários',
  '/pessoas/contra-cheques': 'Contra cheques',
  '/pessoas/desempenho': 'Desempenho',
  '/pessoas/ferias': 'Férias',
  '/produtos': 'Produtos',
  '/sugestao-compras': 'Sugestão de compras',
  '/dashboard': 'Dashboard',
  '/pedidos-compra': 'Pedidos de compra',
  '/pedidos-compra/novo': 'Novo pedido de compra',
  '/entrada-notas': 'Entrada de Notas',
  '/contagens': 'Contar notas',
  '/guardar-mercadorias': 'Guardar',
  '/estoque': 'Histórico do estoque',
  '/enderecos-wms': 'Endereços',
  '/saldos-endereco': 'Onde está',
  '/saldos-endereco/inventario': 'Inventário',
  '/painel-logistica': 'Painel da logística',
  '/painel-logistica/tarefas-livres': 'Tarefas livres',
  '/requisicoes': 'Todas as tarefas',
  '/requisicoes/nova': 'Nova tarefa de estoque',
  '/separacao': 'Separação de pedidos',
  '/separacao/missao': 'Minha missão',
  '/separacao/indicadores': 'Indicadores da logística',
  '/separacao/conferencia': 'Conferência da separação',
  '/entregas': 'Pedidos',
  '/minhas-entregas': 'Minhas entregas',
  '/totem-retirada': 'Totem de retirada',
  '/aprovacoes-pendentes': 'Aprovações pendentes',
  '/relatorios/dre': 'DRE',
  '/relatorios/comissao': 'Comissão',
  '/relatorios/vendas': 'Vendas',
  '/relatorios/estoque': 'Estoque',
  '/estrutura-wms': 'Estrutura WMS',
  '/contas-a-pagar': 'Contas a Pagar',
  '/contas-a-pagar/notas-servico': 'Notas de serviço',
  '/contas-a-receber': 'Contas a Receber',
  '/contas': 'Contas',
  '/pendencias': 'Pendências',
  '/coletor/consulta': 'Consulta rápida',
}

const PREFIXOS_TITULO: { prefixo: string; titulo: string }[] = [
  { prefixo: '/auditoria-entradas/', titulo: 'Auditoria de entradas' },
  { prefixo: '/pedidos-compra/', titulo: 'Pedido de compra' },
  { prefixo: '/entrada-notas/', titulo: 'Entrada de Notas' },
  { prefixo: '/contagens/', titulo: 'Contagem de entrada' },
  { prefixo: '/requisicoes/', titulo: 'Tarefa de estoque' },
  { prefixo: '/separacao/', titulo: 'Separação de pedidos' },
]

export function resolverTituloRota(caminho: string | null): string {
  if (!caminho) return 'Sistema de Gestão'
  if (TITULOS_POR_ROTA[caminho]) {
    return TITULOS_POR_ROTA[caminho]
  }
  if (/\/requisicoes\/[^/]+\/executar\/?$/.test(caminho)) {
    return 'Fazer a tarefa'
  }
  if (/\/auditoria-entradas\/[^/]+\/precificacao\/?$/.test(caminho)) {
    return 'Precificação'
  }

  for (const { prefixo, titulo } of PREFIXOS_TITULO) {
    if (caminho.startsWith(prefixo) && caminho.length > prefixo.length) {
      return titulo
    }
  }

  return 'Sistema de Gestão'
}

type Props = {
  titulo?: string
  acoes?: React.ReactNode
  aoAbrirMenuMobile?: () => void
}

export function Cabecalho({ titulo, acoes, aoAbrirMenuMobile }: Props) {
  const caminhoAtual = usePathname()
  const tituloExibido = titulo ?? resolverTituloRota(caminhoAtual)
  const { estaAutenticado, perfil } = useSessaoDoUsuario()
  const logado = estaAutenticado && perfil

  return (
    <>
    <header className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-border bg-background px-3 py-2 print:hidden sm:h-14 sm:flex-nowrap sm:px-4 sm:py-0 md:px-6">
      <div className="flex min-w-0 flex-1 items-center gap-2 max-sm:flex-none md:gap-3">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="shrink-0"
          onClick={aoAbrirMenuMobile}
          aria-label="Abrir menu"
        >
          <Menu className="size-5" />
        </Button>
        {/* No celular não cabe ao lado dos botões; a própria tela já mostra o título dela. */}
        <h2 className="hidden truncate text-base font-semibold tracking-tight sm:block sm:text-lg">
          {tituloExibido}
        </h2>
      </div>
      {logado && (
        // No celular vira uma segunda linha da barra (com o texto); nas telas maiores fica ao lado dos outros itens.
        <div className="order-last flex w-full flex-wrap items-center gap-1.5 sm:order-none sm:w-auto sm:shrink-0 sm:flex-nowrap sm:gap-3">
          <CartaoMeuPonto key={perfil.usuario.id} />
          <AvisoPixAguardando />
          {perfil.ehAdmin && <BotaoAprovacoesPendentes />}
        </div>
      )}
      {/* No celular ocupa o que sobra ao lado do menu; o nome da empresa é que encolhe. */}
      <div className="flex shrink-0 items-center gap-1.5 max-sm:min-w-0 max-sm:flex-1 max-sm:basis-0 max-sm:justify-end max-sm:gap-0.5 sm:gap-3">
        <span
          className="hidden max-w-[11rem] truncate text-[11px] text-muted-foreground sm:inline lg:max-w-none"
          title={textoVersaoSistema()}
        >
          {textoVersaoSistema()}
        </span>
        <SinoPendencias />
        <AlternadorDeTema />
        <SeletorDeEmpresa />
        {acoes && <div className="flex items-center gap-2">{acoes}</div>}
        {/* No celular o "Trocar senha" fica só no menu lateral (lá ele aparece com o texto). */}
        {logado && <BotaoTrocarSenha variante="topo" className="hidden sm:inline-flex" />}
        {logado && <ResumoDoPerfil perfil={perfil} />}
      </div>
    </header>
    {logado && perfil.homologacao && (
      <p
        role="status"
        data-modo-homologacao="ligado"
        className="shrink-0 border-b border-amber-600 bg-amber-400 px-4 py-1.5 text-center text-sm font-semibold text-black md:px-6"
      >
        HOMOLOGAÇÃO — dados de teste. Pix, cartão e boleto são simulados: nada é cobrado de verdade.
      </p>
    )}
    {logado && perfil.avisoPonto && (
      <p role="status" className="shrink-0 border-b border-amber-500/40 bg-amber-500/15 px-4 py-2 text-sm font-medium print:hidden md:px-6">
        {perfil.avisoPonto}{' '}
        <a href="/terminal-ponto" className="underline">
          Abrir o terminal de ponto
        </a>
      </p>
    )}
    </>
  )
}
