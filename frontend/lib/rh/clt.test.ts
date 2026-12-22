import { describe, expect, it } from 'vitest'
import { JORNADA_VAZIA, avisosJornada, calcularHorasJornada, validarJornada } from './jornadas'

describe('Calculadora de horas da jornada', () => {
  it('soma o trabalho, separa o intervalo e compara com 44h', () => {
    // Seg a Sex, 8h por dia com 1h de almoço
    const c = calcularHorasJornada(JORNADA_VAZIA)
    expect(c).toMatchObject({ trabalhoDia: 480, intervaloDia: 60, dias: 5, semana: 2400, mes: 12000, divisorHora: 200, folgaSemana: 240 })
    // Seg a Sáb: 48h, passa 4h do limite
    const sabado = calcularHorasJornada({ ...JORNADA_VAZIA, dias: ['seg', 'ter', 'qua', 'qui', 'sex', 'sab'] })
    expect(sabado.semana).toBe(2880)
    expect(sabado.folgaSemana).toBe(-240)
  })
})
import { apurarMes, batidasEfetivas, minutosNoturnos, planejarAjustes, proximaMarcacao, type ApuracaoMes } from './ponto'
import { CONFIG_FOLHA_PADRAO, calcularContracheque, calcularInss, calcularIrrf, completarConfigFolha, validarConfigFolha, validarRegraSalario } from './folha'
import { avisosProgramacao, diasDeDireito, maximoAbono, periodosAquisitivos, validarProgramacao, valorEstimadoFerias } from './ferias'
import {
  documentoExigido,
  idadeEm,
  normalizarDocumentos,
  novaAdmissao,
  pendenciasDaAdmissao,
  pendenciasDoContratado,
  progressoDocumentos,
  validarPis,
  type Admissao,
} from './admissao'

describe('Contratação pelo link (contratado)', () => {
  const preenchida: Omit<Admissao, 'id'> = {
    ...novaAdmissao(),
    cpf: '52998224725',
    nome: 'Maria Teste',
    dataNascimento: '1995-04-10',
    sexo: 'F',
    racaCor: 'parda',
    estadoCivil: 'solteiro',
    grauInstrucao: '07',
    telefone: '(11) 99999-0000',
    email: 'maria@exemplo.com',
    pis: '12056412545',
    cep: '01310-100',
    logradouro: 'Av. Paulista',
    numero: '1000',
    cidade: 'São Paulo',
    estado: 'SP',
    banco: '001',
    agencia: '1234',
    conta: '56789',
    digitoConta: '0',
    tipoConta: 'corrente',
    chavePix: 'maria@exemplo.com',
    emergenciaNome: 'Ana Teste',
    emergenciaTelefone: '(11) 98888-0000',
    emergenciaParentesco: 'Mãe',
  }
  const anexar = (a: Omit<Admissao, 'id'>) => ({
    ...a,
    documentos: a.documentos.map((d) =>
      documentoExigido(d.chave, a) ? { ...d, arquivos: [{ id: 'a', nome: 'x.pdf', tipo: 'application/pdf', tamanho: 1, enviadoEm: '' }] } : d
    ),
  })
  const comAnexos = anexar(preenchida)

  it('pede RG e CPF separados, título (maior de 18), exame admissional e senha', () => {
    const p = pendenciasDoContratado(preenchida, false)
    expect(p).toContain('Senha de acesso ao sistema')
    expect(p).toContain('Anexo: RG')
    expect(p).toContain('Anexo: CPF')
    expect(p).toContain('Anexo: Título de eleitor')
    expect(p).toContain('Anexo: Exame admissional (ASO)')
    expect(p.some((x) => x.includes('divórcio') || x.includes('filhos'))).toBe(false)
  })

  it('libera o envio quando tudo está preenchido', () => {
    expect(pendenciasDoContratado(comAnexos, true)).toEqual([])
  })

  it('exige endereço, telefone, e-mail, PIS, conta, PIX e contato de emergência', () => {
    const p = pendenciasDoContratado({ ...comAnexos, numero: '', telefone: ' ', email: '', pis: '', digitoConta: '', chavePix: '', emergenciaParentesco: '' }, true)
    expect(p).toEqual([
      'Telefone',
      'E-mail',
      'Endereço completo',
      'Número do PIS/PASEP (ou marque “primeiro emprego”)',
      'Dados da conta (banco, agência, conta e dígito)',
      'Chave PIX',
      'Contato para emergência (nome, telefone e parentesco)',
    ])
    // Primeiro emprego: sem PIS.
    expect(pendenciasDoContratado({ ...comAnexos, pis: '', primeiroEmprego: true }, true)).toEqual([])
  })

  it('documentos condicionais: divórcio, filhos, dependentes e título só a partir de 18 anos', () => {
    expect(documentoExigido('divorcio', { estadoCivil: 'divorciado' })).toBe(true)
    expect(documentoExigido('divorcio', { estadoCivil: 'casado' })).toBe(false)
    expect(documentoExigido('certidao_filhos', { filhosMenores14: 2 })).toBe(true)
    // Certidão de nascimento ou casamento: opcional.
    expect(documentoExigido('certidao', { estadoCivil: 'casado' })).toBe(false)
    expect(documentoExigido('cpf_dependentes', { filhosMenores14: 0, dependentesIrrf: 1 })).toBe(true)
    expect(documentoExigido('cpf_dependentes', { filhosMenores14: 0, dependentesIrrf: 0 })).toBe(false)
    expect(documentoExigido('titulo', { dataNascimento: '2009-06-01', dataAdmissao: '2026-12-10' })).toBe(false)
    expect(documentoExigido('titulo', { dataNascimento: '2008-06-01', dataAdmissao: '2026-12-10' })).toBe(true)
    // Escolaridade e vacinação dos filhos: obrigatórias só com filhos menores de 14.
    expect(documentoExigido('vacinacao_filhos', { filhosMenores14: 3 })).toBe(true)
    expect(documentoExigido('escolaridade_filhos', { filhosMenores14: 1 })).toBe(true)
    expect(documentoExigido('vacinacao_filhos', { filhosMenores14: 0 })).toBe(false)
    // Documento que saiu da lista.
    expect(documentoExigido('reservista', {})).toBe(false)
    const comFilhos = { ...comAnexos, estadoCivil: 'divorciado', filhosMenores14: 1 }
    expect(pendenciasDoContratado(comFilhos, true)).toEqual([
      'Anexo: Certidão de divórcio',
      'Anexo: Certidão de nascimento dos filhos',
      'Anexo: CPF dos dependentes',
      'Anexo: Comprovante de escolaridade dos filhos (salário-família)',
      'Anexo: Cartão de vacinação dos filhos',
    ])
  })

  it('admissão antiga: lista nova sem perder anexos já enviados', () => {
    const arquivo = { id: 'z', nome: 'rg.jpg', tipo: 'image/jpeg', tamanho: 10, enviadoEm: '' }
    const docs = normalizarDocumentos([
      { chave: 'rg_cpf', nome: 'RG e CPF', obrigatorio: true, entregue: true, arquivos: [arquivo] },
      { chave: 'reservista', nome: 'Reservista', obrigatorio: false, entregue: false },
      { chave: 'ctps', nome: 'CTPS', obrigatorio: true, entregue: true, arquivos: [arquivo] },
    ])
    expect(docs.find((d) => d.chave === 'ctps')).toMatchObject({ entregue: true, nome: 'Carteira de Trabalho (CTPS)' })
    expect(docs.find((d) => d.chave === 'rg_cpf')).toMatchObject({ obrigatorio: false, arquivos: [arquivo] })
    expect(docs.some((d) => d.chave === 'reservista')).toBe(false)
    expect(docs.some((d) => d.chave === 'foto')).toBe(true)
    expect(progressoDocumentos({ documentos: docs, estadoCivil: 'solteiro' }).obrigatorios).toBeGreaterThan(0)
  })
})

const jornada = { ...JORNADA_VAZIA, nome: 'Comercial', compensacao: 'hora_extra' as const }
const opcoes = { hoje: '2026-11-10' }

describe('ponto (Portaria 671 e CLT)', () => {
  it('ajuste não apaga a marcação original: desconsidera e inclui', () => {
    expect(batidasEfetivas(['08:00', '12:00'], [
      { tipo: 'desconsiderada', hora: '12:00', motivo: 'm', por: 'g', em: '' },
      { tipo: 'inclusao', hora: '12:05', motivo: 'm', por: 'g', em: '' },
    ])).toEqual(['08:00', '12:05'])
    expect(planejarAjustes(['08:00', '12:00'], ['08:00', '12:05'])).toEqual([
      { tipo: 'desconsiderada', hora: '12:00' },
      { tipo: 'inclusao', hora: '12:05' },
    ])
    expect(proximaMarcacao([])).toBe('Entrada')
    expect(proximaMarcacao(['08:00'])).toBe('Saída')
  })

  it('conta minutos noturnos entre 22h e 5h', () => {
    expect(minutosNoturnos(['21:00', '23:00'])).toBe(60)
    expect(minutosNoturnos(['00:00', '05:30'])).toBe(300)
    expect(minutosNoturnos(['08:00', '17:00'])).toBe(0)
  })

  it('alerta intervalo curto (art. 71) e descanso menor que 11h (art. 66)', () => {
    const m = apurarMes('2026-11', [
      { data: '2026-11-02', batidas: ['08:00', '12:00', '12:30', '23:00'] },
      { data: '2026-11-03', batidas: ['08:00', '12:00', '13:00', '17:00'] },
    ], jornada, opcoes)
    const dia = (d: string) => m.dias.find((x) => x.data === d)!
    expect(dia('2026-11-02').alertas.join()).toMatch(/Intervalo menor que 1h/)
    expect(dia('2026-11-02').alertas.join()).toMatch(/Mais de 2h extras/)
    expect(dia('2026-11-03').alertas.join()).toMatch(/menor que 11h/)
    expect(dia('2026-11-02').noturno).toBe(60)
  })

  it('abono não é falta; trabalho na folga é extra 100%; falta perde o DSR da semana', () => {
    const m = apurarMes('2026-11', [
      { data: '2026-11-02', batidas: ['08:00', '12:00', '13:00', '17:00'] },
      { data: '2026-11-03', batidas: [], abono: { tipo: 'atestado_medico', motivo: 'Atestado', por: 'RH', em: '' } },
      { data: '2026-11-07', batidas: ['08:00', '12:00'] },
    ], jornada, opcoes)
    const dia = (d: string) => m.dias.find((x) => x.data === d)!
    expect(dia('2026-11-03').falta).toBe(false)
    expect(dia('2026-11-03').abonado).toBe(true)
    expect(dia('2026-11-07').trabalhoEmFolga).toBe(true)
    expect(m.extras100).toBe(240)
    expect(m.abonos).toBe(1)
    // Faltas de 04 a 06 e 09: duas semanas com falta.
    expect(m.faltas).toBe(4)
    expect(m.semanasComFalta).toBe(2)
  })
})

describe('jornada (CLT)', () => {
  it('exige intervalo, descanso semanal, 44h e tolerância de até 10 min', () => {
    expect(validarJornada(jornada)).toEqual({})
    expect(validarJornada({ ...jornada, toleranciaMinutos: 15 }).toleranciaMinutos).toMatch(/10 minutos/)
    expect(validarJornada({ ...jornada, dias: ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'] }).dias).toMatch(/descanso semanal/)
    expect(validarJornada({ ...jornada, periodos: [{ tipo: 'trabalho', nome: '', inicio: '08:00', fim: '15:00' }] }).periodos).toMatch(/pelo menos 1h/)
    expect(validarJornada({ ...jornada, dias: ['seg', 'ter', 'qua', 'qui', 'sex', 'sab'] }).periodos).toMatch(/44h/)
    // Banco de horas ou hora extra: obrigatório escolher.
    expect(validarJornada({ ...jornada, compensacao: '' }).compensacao).toMatch(/banco de horas ou são pagas como hora extra/)
    expect(validarJornada({ ...jornada, compensacao: 'banco_horas' })).toEqual({})
  })

  it('banco de horas: extras e atrasos vão para o banco, folga e falta seguem iguais', () => {
    const registros = [
      { data: '2026-11-02', batidas: ['08:00', '12:00', '13:00', '19:00'] }, // seg: +2h
      { data: '2026-11-03', batidas: ['08:30', '12:00', '13:00', '17:00'] }, // ter: -30min
      { data: '2026-11-07', batidas: ['08:00', '12:00'] }, // sáb (folga): 4h a 100%
    ]
    const hora = apurarMes('2026-11', registros, jornada, { hoje: '2026-11-07', admissao: '2026-11-02' })
    expect(hora).toMatchObject({ compensacao: 'hora_extra', extras: 120, debito: 30, bancoHoras: 0, extras100: 240 })
    const banco = apurarMes('2026-11', registros, { ...jornada, compensacao: 'banco_horas' }, { hoje: '2026-11-07', admissao: '2026-11-02' })
    expect(banco).toMatchObject({ compensacao: 'banco_horas', extras: 0, debito: 0, bancoHoras: 90, extras100: 240 })
    // As faltas (qua a sex sem marcação) continuam faltas.
    expect(banco.faltas).toBe(hora.faltas)
  })

  it('feriado de folga: não é falta, não é dia útil (VA/VT) e trabalhar nele é extra a 100%', () => {
    // Novembro/2026: 21 dias úteis de seg a sex; dia 2 (Finados) e 20 (Consciência Negra) caem em segunda e sexta.
    const opcoes = { hoje: '2026-11-30', admissao: '2026-11-01', feriadosFolga: ['2026-11-02', '2026-11-20'] }
    const registros = [{ data: '2026-11-20', batidas: ['08:00', '12:00'] }]
    const m = apurarMes('2026-11', registros, jornada, opcoes)
    const dia2 = m.dias.find((d) => d.data === '2026-11-02')!
    expect(dia2).toMatchObject({ feriado: true, previsto: 0, falta: false })
    expect(m.diasUteis).toBe(19)
    expect(m.feriadosNoMes).toBe(2)
    expect(m.extras100).toBe(240)
    expect(m.diasTrabalhoEmFolga).toBe(1)
    const sem = apurarMes('2026-11', registros, jornada, { ...opcoes, feriadosFolga: [] })
    expect(sem.diasUteis).toBe(21)
    expect(sem.dias.find((d) => d.data === '2026-11-02')!.falta).toBe(true)
  })
  it('avisa trabalho noturno', () => {
    const noturna = { ...jornada, periodos: [
      { tipo: 'trabalho' as const, nome: '', inicio: '18:00', fim: '22:00' },
      { tipo: 'intervalo' as const, nome: '', inicio: '22:00', fim: '23:00' },
      { tipo: 'trabalho' as const, nome: '', inicio: '23:00', fim: '02:00' },
    ] }
    expect(avisosJornada(noturna).join()).toMatch(/3h por dia entre 22h e 5h/)
  })
})

describe('folha (CLT)', () => {
  it('IRRF com simplificado, dependentes e redutor da Lei 15.270/2025', () => {
    const inss5000 = calcularInss(5000, CONFIG_FOLHA_PADRAO.tabelaInss)
    const ate5000 = calcularIrrf(5000, inss5000, 0, CONFIG_FOLHA_PADRAO)
    expect(ate5000.simplificado).toBe(true)
    expect(ate5000.imposto).toBeCloseTo(312.89, 2)
    expect(ate5000.valor).toBe(0)
    const seisMil = calcularIrrf(6000, calcularInss(6000, CONFIG_FOLHA_PADRAO.tabelaInss), 0, CONFIG_FOLHA_PADRAO)
    expect(seisMil.reducao).toBeCloseTo(179.75, 2)
    expect(seisMil.valor).toBeCloseTo(385.1, 1)
    const comDependentes = calcularIrrf(6000, calcularInss(6000, CONFIG_FOLHA_PADRAO.tabelaInss), 2, CONFIG_FOLHA_PADRAO)
    expect(comDependentes.valor).toBeLessThan(seisMil.valor)
    const alto = calcularIrrf(10000, calcularInss(10000, CONFIG_FOLHA_PADRAO.tabelaInss), 0, CONFIG_FOLHA_PADRAO)
    expect(alto.reducao).toBe(0)
  })

  it('noturno com hora reduzida, insalubridade, DSR e vale-transporte de até 6%', () => {
    const apuracao = {
      dias: [], previsto: 0, trabalhado: 0, saldo: 0, extras: 0, extras100: 0, debito: 0, faltas: 0,
      semanasComFalta: 0, abonos: 0, noturno: 105, diasTrabalhados: 20, diasComAtraso: 0, incompletos: 0, diasComAlerta: 0,
      bancoHoras: 0, compensacao: 'hora_extra', diasUteis: 20, feriadosNoMes: 0, diasTrabalhoEmFolga: 0, diasFerias: 0, diasFeriasComMarcacao: 0,
    } satisfies ApuracaoMes
    const cc = calcularContracheque({
      competencia: '2026-11',
      // VT do trajeto aprovado do funcionário: R$ 10 por dia.
      funcionario: { id: 'f', nome: 'Bruno', dataAdmissao: '2025-01-01', optaValeTransporte: true, valeTransporteDia: 10 },
      // Salário e insalubridade vêm da regra de salário; o VT antigo da regra é ignorado.
      regra: {
        id: 'r', nome: 'Logística', cargoId: 'c', base: 'fixo', valorFixo: 2200, regraComissaoId: null, valeAlimentacaoDia: null, valeTransporteDia: 99, adicionais: [],
        insalubridade: 'medio', periculosidade: false,
      },
      comissao: null,
      config: CONFIG_FOLHA_PADRAO,
      apuracao,
      baseComissao: 0,
    })
    const valor = (cod: string) => [...cc.proventos, ...cc.descontos].find((l) => l.codigo === cod)?.valor
    expect(valor('051')).toBe(324.2) // 20% do mínimo
    expect(valor('015')).toBe(4.59) // 105 min = 2 horas noturnas × 20%
    expect(valor('016')).toBe(0.92)
    expect(valor('120')).toBe(132) // 6% de 2.200 (custo 200)

    // Optou pelo VT, mas o RH ainda não aprovou o trajeto: não desconta e avisa.
    const semAprovacao = calcularContracheque({
      competencia: '2026-11',
      funcionario: { id: 'f', nome: 'Bruno', dataAdmissao: '2025-01-01', optaValeTransporte: true, valeTransporteDia: null },
      regra: null,
      comissao: null,
      config: CONFIG_FOLHA_PADRAO,
      apuracao,
      baseComissao: 0,
    })
    expect(semAprovacao.descontos.some((l) => l.codigo === '120')).toBe(false)
    expect(semAprovacao.avisos.join()).toMatch(/sem trajeto aprovado/)
    // Sem regra de salário: salário zero e aviso para cadastrar em Pessoas › Salários.
    expect(semAprovacao.proventos.find((l) => l.codigo === '001')?.valor).toBe(0)
    expect(semAprovacao.avisos.join()).toMatch(/Pessoas › Salários/)
  })

  it('quebra de caixa (% do salário ou valor fixo) entra na base do INSS', () => {
    const base = { id: 'r', nome: 'Caixa', cargoIds: ['c'], base: 'fixo' as const, valorFixo: 2000, regraComissaoId: null, valeAlimentacaoDia: null, adicionais: [] }
    const calc = (regra: Parameters<typeof calcularContracheque>[0]['regra']) =>
      calcularContracheque({ competencia: '2026-11', funcionario: { id: 'f', nome: 'C', dataAdmissao: '2025-01-01' }, regra, comissao: null, config: CONFIG_FOLHA_PADRAO, apuracao: null, baseComissao: 0 })
    const pct = calc({ ...base, quebraCaixa: { tipo: 'percentual', valor: 10 } })
    expect(pct.proventos.find((l) => l.codigo === '025')?.valor).toBe(200)
    expect(pct.baseInss).toBe(2200)
    const fixo = calc({ ...base, quebraCaixa: { tipo: 'fixo', valor: 150 } })
    expect(fixo.proventos.find((l) => l.codigo === '025')?.valor).toBe(150)
    expect(calc(base).proventos.some((l) => l.codigo === '025')).toBe(false)
    expect(validarRegraSalario({ ...base, quebraCaixa: { tipo: 'percentual', valor: 150 } }).quebraCaixa).toMatch(/percentual/)
  })

  it('periculosidade e insalubridade (da regra de salário) não se acumulam: paga a maior', () => {
    const cc = calcularContracheque({
      competencia: '2026-11',
      funcionario: { id: 'f', nome: 'C', dataAdmissao: '2025-01-01' },
      regra: {
        id: 'r', nome: 'Risco', cargoIds: ['c'], base: 'fixo', valorFixo: 3000, regraComissaoId: null, valeAlimentacaoDia: null, adicionais: [],
        insalubridade: 'maximo', periculosidade: true,
      },
      comissao: null, config: CONFIG_FOLHA_PADRAO, apuracao: null, baseComissao: 0,
    })
    expect(cc.proventos.find((l) => l.codigo === '050')?.valor).toBe(900)
    expect(cc.proventos.some((l) => l.codigo === '051')).toBe(false)
    expect(cc.avisos.join()).toMatch(/só o maior/)
  })

  it('valida mínimos legais e completa configurações antigas', () => {
    expect(validarConfigFolha(CONFIG_FOLHA_PADRAO)).toBe('')
    expect(validarConfigFolha({ ...CONFIG_FOLHA_PADRAO, adicionalHoraExtra: 40 })).toMatch(/50%/)
    expect(validarConfigFolha({ ...CONFIG_FOLHA_PADRAO, percentualValeTransporte: 8 })).toMatch(/6%/)
    const antiga = completarConfigFolha({ salarioMinimo: 1518, tabelaInss: CONFIG_FOLHA_PADRAO.tabelaInss, divisorHora: 220, adicionalHoraExtra: 50 })
    expect(antiga.salarioMinimo).toBe(1518)
    expect(antiga.tabelaIrrf.length).toBe(5)
    expect(antiga.adicionalNoturno).toBe(20)
  })
})

describe('férias (CLT)', () => {
  it('faltas reduzem o direito (art. 130) e o abono é 1/3', () => {
    expect(diasDeDireito(5)).toBe(30)
    expect(diasDeDireito(6)).toBe(24)
    expect(diasDeDireito(20)).toBe(18)
    expect(diasDeDireito(33)).toBe(0)
    expect(maximoAbono(24)).toBe(8)
    const [p] = periodosAquisitivos('2024-03-01', '2026-11-30', [], null, () => 10)
    expect(p.direito).toBe(24)
    expect(p.faltas).toBe(10)
  })
  it('não começa na sexta/sábado e avisa prazo de 30 dias', () => {
    const [p] = periodosAquisitivos('2024-03-01', '2026-11-30', [])
    const base = { funcionarioId: 'f', periodoAquisitivoInicio: p.inicio, abonoDias: 0, dias: 30 }
    expect(validarProgramacao({ ...base, inicio: '2025-05-02' }, p, []).join()).toMatch(/134/)
    expect(validarProgramacao({ ...base, inicio: '2025-05-05' }, p, [])).toEqual([])
    expect(avisosProgramacao({ inicio: '2026-12-07', dias: 30 }, p, '2026-12-01').join()).toMatch(/30 dias/)
    expect(valorEstimadoFerias(3000, 20, 10).total).toBe(4000)
  })
})

describe('admissão (eSocial)', () => {
  it('confere PIS, idade mínima e campos do S-2200', () => {
    expect(validarPis('120.34567.89-9')).toBe(true)
    expect(validarPis('12034567890')).toBe(false)
    expect(idadeEm('2010-12-02', '2026-12-01')).toBe(15)
    const a = { ...novaAdmissao(), dataNascimento: '2010-12-02', dataAdmissao: '2026-12-01' }
    const pend = pendenciasDaAdmissao(a).join(' | ')
    expect(pend).toMatch(/Sexo/)
    expect(pend).toMatch(/Grau de instrução/)
    expect(pend).toMatch(/16 anos/)
  })
})
