'use client'

/**
 * Configurações › Vendas › Parâmetros de vendas.
 * - Cliente: permitir ou não vender para cliente sem cadastro (cliente digitado no orçamento)
 *   e para pessoa física (se não, não se cadastra nem se vende para CPF).
 * - Orçamento: quantidade de dias para validade (gravada na parametrização de custos).
 * - Entrega: quantidade de dias máximo para agendar a entrega no orçamento (tipo "Entregar").
 * - Frete: tipo padrão na entrega (FOB, CIF ou nenhum) e os tipos permitidos na venda.
 * - Retirada: quantidade de dias para o cliente retirar a mercadoria (pedido "A retirar").
 */
import { useEffect, useState } from 'react'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import {
  HORAS_ESPERA_PAGAMENTO_MAXIMO,
  OPCOES_ACAO_RETIRADA_VENCIDA,
  OPCOES_TIPO_FRETE,
  PARAMETROS_VENDAS_PADRAO,
  normalizarParametrosVendas,
  validarParametrosVendas,
  type AcaoRetiradaVencida,
  type ParametrosVendas,
  type TipoFrete,
} from '@/lib/entrega-agendada'
import { REGRAS_PAGAMENTO_PADRAO } from '@/lib/financeiro/regras-pagamento'
import { clienteHttp } from '@/services/api'

const CLASSES_SECAO = 'space-y-4 rounded-lg border border-border p-4'

export function PainelParametrosVendas({ podeAlterar }: { podeAlterar: boolean }) {
  const [travarForma, setTravarForma] = useState(REGRAS_PAGAMENTO_PADRAO.travarFormaMaisCara)
  const [travarCredito, setTravarCredito] = useState(REGRAS_PAGAMENTO_PADRAO.travarCreditoDeFormaMaisCara)
  const [dias, setDias] = useState('')
  const [validade, setValidade] = useState('')
  const [diasRetirada, setDiasRetirada] = useState('')
  const [horasEspera, setHorasEspera] = useState('')
  const [acaoVencida, setAcaoVencida] = useState<AcaoRetiradaVencida>(PARAMETROS_VENDAS_PADRAO.acaoRetiradaVencida)
  const [permitirSemCadastro, setPermitirSemCadastro] = useState(PARAMETROS_VENDAS_PADRAO.permitirClienteSemCadastro)
  const [permitirPf, setPermitirPf] = useState(PARAMETROS_VENDAS_PADRAO.permitirVendaPessoaFisica)
  const [fretePadrao, setFretePadrao] = useState<TipoFrete | ''>(PARAMETROS_VENDAS_PADRAO.fretePadraoEntrega)
  const [fretesPermitidos, setFretesPermitidos] = useState<TipoFrete[]>(PARAMETROS_VENDAS_PADRAO.fretesPermitidos)
  const [permitirFobSemFrete, setPermitirFobSemFrete] = useState(PARAMETROS_VENDAS_PADRAO.permitirFobSemFrete)
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [mensagem, setMensagem] = useState<{ texto: string; erro: boolean } | null>(null)

  function aplicar(parametros: unknown) {
    const p = normalizarParametrosVendas(parametros)
    setDias(String(p.diasMaximoEntrega))
    setValidade(String(p.validadeOrcamentoDias))
    setDiasRetirada(String(p.diasRetirada))
    setHorasEspera(String(p.horasEsperaPagamento))
    setAcaoVencida(p.acaoRetiradaVencida)
    setPermitirSemCadastro(p.permitirClienteSemCadastro)
    setPermitirPf(p.permitirVendaPessoaFisica)
    setTravarForma(p.regrasPagamento.travarFormaMaisCara)
    setTravarCredito(p.regrasPagamento.travarCreditoDeFormaMaisCara)
    setFretePadrao(p.fretePadraoEntrega)
    setFretesPermitidos(p.fretesPermitidos)
    setPermitirFobSemFrete(p.permitirFobSemFrete)
  }

  function alternarFretePermitido(tipo: TipoFrete, marcado: boolean) {
    setFretesPermitidos((atual) => OPCOES_TIPO_FRETE.map((o) => o.value).filter((v) => (v === tipo ? marcado : atual.includes(v))))
  }

  useEffect(() => {
    clienteHttp
      .get<{ parametros: ParametrosVendas }>('/configuracoes/parametros-vendas')
      .then(({ data }) => aplicar(data.parametros))
      .catch((erro) => setMensagem({ texto: extrairMensagemApi(erro, 'Não foi possível carregar os parâmetros de vendas.'), erro: true }))
      .finally(() => setCarregando(false))
  }, [])

  const proposta = {
    regrasPagamento: { travarFormaMaisCara: travarForma, travarCreditoDeFormaMaisCara: travarCredito },
    diasMaximoEntrega: dias.trim() === '' ? NaN : Number(dias),
    permitirClienteSemCadastro: permitirSemCadastro,
    permitirVendaPessoaFisica: permitirPf,
    validadeOrcamentoDias: validade.trim() === '' ? NaN : Number(validade),
    diasRetirada: diasRetirada.trim() === '' ? NaN : Number(diasRetirada),
    acaoRetiradaVencida: acaoVencida,
    horasEsperaPagamento: horasEspera.trim() === '' ? NaN : Number(horasEspera),
    fretePadraoEntrega: fretePadrao,
    fretesPermitidos,
    permitirFobSemFrete,
  }
  const problema = validarParametrosVendas(proposta)
  // Erro de cada campo, para aparecer embaixo do campo certo.
  const erroValidade = validarParametrosVendas({ diasMaximoEntrega: 0, validadeOrcamentoDias: proposta.validadeOrcamentoDias })
  const erroDias = validarParametrosVendas({ diasMaximoEntrega: proposta.diasMaximoEntrega })
  const erroRetirada = validarParametrosVendas({ diasMaximoEntrega: 0, diasRetirada: proposta.diasRetirada })
  const erroEspera = validarParametrosVendas({ diasMaximoEntrega: 0, horasEsperaPagamento: proposta.horasEsperaPagamento })
  const erroFrete = validarParametrosVendas({ diasMaximoEntrega: 0, fretePadraoEntrega: fretePadrao, fretesPermitidos })
  const bloqueado = carregando || !podeAlterar

  async function salvar() {
    if (problema) {
      setMensagem({ texto: problema, erro: true })
      return
    }
    setSalvando(true)
    setMensagem(null)
    try {
      const { data } = await clienteHttp.put<{ parametros: ParametrosVendas }>('/configuracoes/parametros-vendas', proposta)
      aplicar(data.parametros)
      setMensagem({ texto: 'Parâmetros de vendas salvos.', erro: false })
    } catch (erro) {
      setMensagem({ texto: extrairMensagemApi(erro, 'Não foi possível salvar os parâmetros de vendas.'), erro: true })
    } finally {
      setSalvando(false)
    }
  }

  return (
    <CardPadrao>
      <div className="space-y-6">
        {/* Duas colunas em tela larga: Cliente/Orçamento/Entrega à esquerda; Retirada/Pagamento à direita. */}
        <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className="space-y-6">
        <section className={CLASSES_SECAO} aria-labelledby="titulo-secao-cliente">
          <h2 id="titulo-secao-cliente" className="text-base font-semibold">Cliente</h2>
        <fieldset className="space-y-2" disabled={bloqueado}>
          <legend className="text-sm font-medium">Permitir vender para cliente sem cadastro?</legend>
          <div className="flex gap-6">
            <label htmlFor="permitir-cliente-sem-cadastro-sim" className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="radio"
                id="permitir-cliente-sem-cadastro-sim"
                name="permitir-cliente-sem-cadastro"
                value="sim"
                className="h-4 w-4"
                checked={permitirSemCadastro}
                onChange={() => setPermitirSemCadastro(true)}
              />
              Sim
            </label>
            <label htmlFor="permitir-cliente-sem-cadastro-nao" className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="radio"
                id="permitir-cliente-sem-cadastro-nao"
                name="permitir-cliente-sem-cadastro"
                value="nao"
                className="h-4 w-4"
                checked={!permitirSemCadastro}
                onChange={() => setPermitirSemCadastro(false)}
              />
              Não
            </label>
          </div>
          <p className="text-sm text-muted-foreground">
            {permitirSemCadastro
              ? 'Sim: no orçamento o vendedor pode buscar o cliente no cadastro ou digitar o nome.'
              : 'Não: no orçamento o cliente só pode ser escolhido do cadastro, em “Buscar cliente”.'}
          </p>
        </fieldset>

        <fieldset className="space-y-2" disabled={bloqueado}>
          <legend className="text-sm font-medium">Permitir vender para PF?</legend>
          <div className="flex gap-6">
            <label htmlFor="permitir-venda-pf-sim" className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="radio"
                id="permitir-venda-pf-sim"
                name="permitir-venda-pf"
                value="sim"
                className="h-4 w-4"
                checked={permitirPf}
                onChange={() => setPermitirPf(true)}
              />
              Sim
            </label>
            <label htmlFor="permitir-venda-pf-nao" className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="radio"
                id="permitir-venda-pf-nao"
                name="permitir-venda-pf"
                value="nao"
                className="h-4 w-4"
                checked={!permitirPf}
                onChange={() => setPermitirPf(false)}
              />
              Não
            </label>
          </div>
          <p className="text-sm text-muted-foreground">
            {permitirPf
              ? 'Sim: pode cadastrar e vender para pessoa física (CPF) e jurídica (CNPJ).'
              : 'Não: o sistema não deixa cadastrar cliente pessoa física nem vender para CPF; o orçamento só aceita cliente com CNPJ. Clientes PF já cadastrados continuam no cadastro, mas não compram.'}
          </p>
        </fieldset>
        </section>

        <div className={CLASSES_SECAO}>
          <div>
            <h2 className="text-base font-semibold">Orçamento</h2>
            <p className="text-sm text-muted-foreground">
              Orçamento novo (ou copiado) vale de hoje até a quantidade de dias abaixo.
            </p>
          </div>
          <InputPadrao
            rotulo="Quantidade de dias para validade do orçamento"
            id="validade-orcamento-dias"
            name="validade-orcamento-dias"
            type="number"
            inputMode="numeric"
            min={1}
            max={365}
            step={1}
            value={validade}
            onChange={(e) => setValidade(e.target.value)}
            disabled={bloqueado}
            mensagemDeErro={!carregando && validade !== '' && erroValidade ? erroValidade : undefined}
          />
        </div>

        <div className={CLASSES_SECAO}>
          <div>
            <h2 className="text-base font-semibold">Entrega</h2>
            <p className="text-sm text-muted-foreground">
              No orçamento com tipo de entrega “Entregar”, o vendedor escolhe a data e o período (manhã ou tarde).
              A data pode ir de hoje até a quantidade de dias abaixo.
            </p>
          </div>
          <InputPadrao
            rotulo="Quantidade de dias máximo para entrega"
            id="dias-maximo-entrega"
            name="dias-maximo-entrega"
            type="number"
            inputMode="numeric"
            min={0}
            max={365}
            step={1}
            value={dias}
            onChange={(e) => setDias(e.target.value)}
            disabled={bloqueado}
            mensagemDeErro={!carregando && dias !== '' && erroDias ? erroDias : undefined}
          />
        </div>

        <section className={CLASSES_SECAO} aria-labelledby="titulo-secao-frete">
          <div>
            <h2 id="titulo-secao-frete" className="text-base font-semibold">Frete</h2>
            <p className="text-sm text-muted-foreground">
              Vale para o campo “Frete” do orçamento, que aparece nos tipos de entrega “Entregar” e “Por encomenda”.
              FOB: frete pago pelo cliente. CIF: frete pago por nós.
            </p>
          </div>
          <fieldset className="space-y-2" disabled={bloqueado}>
            <legend className="text-sm font-medium">Tipo de frete padrão na entrega</legend>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              {[...OPCOES_TIPO_FRETE, { value: '' as const, label: 'Nenhum' }].map((opcao) => (
                <label key={opcao.value || 'nenhum'} htmlFor={`frete-padrao-${opcao.value || 'nenhum'}`} className="flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="radio"
                    id={`frete-padrao-${opcao.value || 'nenhum'}`}
                    name="frete-padrao-entrega"
                    value={opcao.value || 'nenhum'}
                    className="h-4 w-4"
                    checked={fretePadrao === opcao.value}
                    onChange={() => setFretePadrao(opcao.value)}
                  />
                  {opcao.label}
                </label>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">
              {fretePadrao
                ? `${fretePadrao.toUpperCase()}: o orçamento com entrega já vem com o frete ${fretePadrao.toUpperCase()} escolhido; o vendedor pode trocar por outro tipo permitido.`
                : 'Nenhum: o orçamento vem com o frete em branco e o vendedor escolhe.'}
            </p>
          </fieldset>
          <fieldset className="space-y-2" disabled={bloqueado}>
            <legend className="text-sm font-medium">Tipo de frete permitido na venda</legend>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              {OPCOES_TIPO_FRETE.map((opcao) => (
                <label key={opcao.value} htmlFor={`frete-permitido-${opcao.value}`} className="flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    id={`frete-permitido-${opcao.value}`}
                    name={`frete-permitido-${opcao.value}`}
                    className="h-4 w-4"
                    checked={fretesPermitidos.includes(opcao.value)}
                    onChange={(e) => alternarFretePermitido(opcao.value, e.target.checked)}
                  />
                  {opcao.label}
                </label>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">
              Pode marcar mais de um. O vendedor só escolhe os tipos marcados, e o pedido não fecha com um tipo desmarcado.
            </p>
            {!carregando && erroFrete ? <p role="alert" className="text-sm text-destructive">{erroFrete}</p> : null}
          </fieldset>
          <fieldset className="space-y-2" disabled={bloqueado}>
            <legend className="text-sm font-medium">Se frete for FOB, permitir vender sem frete?</legend>
            <div className="flex gap-6">
              <label htmlFor="permitir-fob-sem-frete-sim" className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="radio"
                  id="permitir-fob-sem-frete-sim"
                  name="permitir-fob-sem-frete"
                  value="sim"
                  className="h-4 w-4"
                  checked={permitirFobSemFrete}
                  onChange={() => setPermitirFobSemFrete(true)}
                />
                Sim
              </label>
              <label htmlFor="permitir-fob-sem-frete-nao" className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="radio"
                  id="permitir-fob-sem-frete-nao"
                  name="permitir-fob-sem-frete"
                  value="nao"
                  className="h-4 w-4"
                  checked={!permitirFobSemFrete}
                  onChange={() => setPermitirFobSemFrete(false)}
                />
                Não
              </label>
            </div>
            <p className="text-sm text-muted-foreground">
              {permitirFobSemFrete
                ? 'Sim: o pedido com frete FOB fecha mesmo com o valor do frete zerado.'
                : 'Não: o pedido com frete FOB só fecha (e só é recebido) com o valor do frete preenchido. O orçamento pode ser salvo sem o valor.'}
            </p>
          </fieldset>
        </section>
        </div>

        <div className="space-y-6">
        <div className={CLASSES_SECAO}>
          <div>
            <h2 className="text-base font-semibold">Retirada</h2>
            <p className="text-sm text-muted-foreground">
              No pedido com tipo de entrega “A retirar”, o cliente tem até a quantidade de dias abaixo, contando da data
              do pedido, para retirar a mercadoria. O prazo aparece no pedido como “Retirar até”.
            </p>
          </div>
          <InputPadrao
            rotulo="Quantidade de dias para o cliente retirar a mercadoria"
            id="dias-retirada"
            name="dias-retirada"
            type="number"
            inputMode="numeric"
            min={0}
            max={365}
            step={1}
            value={diasRetirada}
            onChange={(e) => setDiasRetirada(e.target.value)}
            disabled={bloqueado}
            mensagemDeErro={!carregando && diasRetirada !== '' && erroRetirada ? erroRetirada : undefined}
          />
          <fieldset className="space-y-2" disabled={bloqueado}>
            <legend className="text-sm font-medium">
              Ação para clientes que não retiraram a mercadoria “A retirar” no prazo
            </legend>
            {OPCOES_ACAO_RETIRADA_VENCIDA.map((opcao) => (
              <label
                key={opcao.value}
                htmlFor={`acao-retirada-vencida-${opcao.value}`}
                className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-3 text-sm"
              >
                <input
                  type="radio"
                  id={`acao-retirada-vencida-${opcao.value}`}
                  name="acao-retirada-vencida"
                  value={opcao.value}
                  aria-label={opcao.label}
                  aria-describedby={`acao-retirada-vencida-${opcao.value}-explicacao`}
                  className="mt-0.5 h-4 w-4"
                  checked={acaoVencida === opcao.value}
                  onChange={() => setAcaoVencida(opcao.value)}
                />
                <span>
                  <span className="font-medium">{opcao.label}</span>
                  <span id={`acao-retirada-vencida-${opcao.value}-explicacao`} className="block text-muted-foreground">
                    {opcao.explicacao}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
        </div>
        <div className={CLASSES_SECAO}>
          <div>
            <h2 className="text-base font-semibold">Pedido aguardando pagamento</h2>
            <p className="text-sm text-muted-foreground">
              O pedido que o vendedor fechou fica em Receber pagamento com o estoque reservado. Passada a quantidade de
              horas abaixo sem pagamento, contando da hora em que o pedido foi fechado, ele volta sozinho a orçamento: o pedido é cancelado,
              a reserva do estoque é solta e as contas a receber em aberto são canceladas.
            </p>
          </div>
          <InputPadrao
            rotulo="Quantidade de horas que o pedido espera o pagamento"
            id="horas-espera-pagamento"
            name="horas-espera-pagamento"
            type="number"
            inputMode="numeric"
            min={0}
            max={HORAS_ESPERA_PAGAMENTO_MAXIMO}
            step={1}
            value={horasEspera}
            onChange={(e) => setHorasEspera(e.target.value)}
            disabled={bloqueado}
            mensagemDeErro={!carregando && horasEspera !== '' && erroEspera ? erroEspera : undefined}
          />
          <p className="text-sm text-muted-foreground">
            {Number(horasEspera) > 0
              ? `Com ${Number(horasEspera)} hora(s), um pedido fechado agora volta a orçamento se não for pago em ${Number(horasEspera)} hora(s)${Number(horasEspera) >= 48 ? ` (cerca de ${Math.round(Number(horasEspera) / 24)} dias)` : ''}. Pedido que já recebeu algum valor não volta sozinho.`
              : '0 = desligado: o pedido fica em Receber pagamento até ser pago.'}
          </p>
        </div>
        <div className={CLASSES_SECAO}>
          <div>
            <h2 className="text-base font-semibold">Pagamento no caixa</h2>
            <p className="text-sm text-muted-foreground">
              Cada condição de pagamento tem um custo para a empresa (taxa do cartão, do boleto…). As travas abaixo comparam
              o custo do que o cliente quer usar no caixa com o do que foi negociado no orçamento.
            </p>
          </div>
          <fieldset className="space-y-2" disabled={bloqueado}>
            <legend className="text-sm font-medium">Travas</legend>
            <label htmlFor="travar-forma-mais-cara" className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-3 text-sm">
              <input
                type="checkbox"
                id="travar-forma-mais-cara"
                name="travar-forma-mais-cara"
                className="mt-0.5 h-4 w-4"
                checked={travarForma}
                onChange={(e) => setTravarForma(e.target.checked)}
              />
              <span>
                <span className="font-medium">Não receber em forma mais cara que a negociada</span>
                <span className="block text-muted-foreground">
                  Ex.: o vendedor negociou cartão de crédito em 1x e o cliente quer pagar em 12x. O caixa só recebe na forma
                  negociada ou em outra de custo igual ou menor; para mudar, o vendedor renegocia o orçamento.
                </span>
              </span>
            </label>
            <label htmlFor="travar-credito-forma-mais-cara" className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-3 text-sm">
              <input
                type="checkbox"
                id="travar-credito-forma-mais-cara"
                name="travar-credito-forma-mais-cara"
                className="mt-0.5 h-4 w-4"
                checked={travarCredito}
                onChange={(e) => setTravarCredito(e.target.checked)}
              />
              <span>
                <span className="font-medium">Não usar crédito do cliente que veio de forma mais cara</span>
                <span className="block text-muted-foreground">
                  Ex.: o crédito de uma devolução de venda paga no cartão em 12x não entra em uma venda negociada no dinheiro.
                  Vale para os créditos gerados a partir de agora (os antigos não têm a forma de origem gravada).
                </span>
              </span>
            </label>
          </fieldset>
          <p className="text-sm text-muted-foreground">
            O custo de cada condição (e de cada quantidade de parcelas no cartão de crédito) é cadastrado em Configurações ›
            Financeiro › Condições de Pagamento, no campo “Custo para a empresa”. Condição sem custo cadastrado conta como 0%.
          </p>
        </div>
        </div>
        </div>
        {!podeAlterar ? (
          <p className="text-sm text-muted-foreground">Você pode ver, mas só quem tem “Configurações: editar” altera.</p>
        ) : null}
        <div className="flex items-center gap-3">
          <BotaoPrimario type="button" onClick={() => void salvar()} disabled={carregando || salvando || !podeAlterar}>
            {salvando ? 'Salvando…' : 'Salvar parâmetros'}
          </BotaoPrimario>
          {mensagem ? (
            <p role={mensagem.erro ? 'alert' : 'status'} className={mensagem.erro ? 'text-sm text-destructive' : 'text-sm text-emerald-600 dark:text-emerald-400'}>
              {mensagem.texto}
            </p>
          ) : null}
        </div>
      </div>
    </CardPadrao>
  )
}
