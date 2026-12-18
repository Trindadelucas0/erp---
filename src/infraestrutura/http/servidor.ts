/**
 * Cria e configura o servidor Fastify com CORS, JWT e tratamento de erros.
 */
import Fastify from 'fastify'
import cors from '@fastify/cors'
import jwt from '@fastify/jwt'
import { TEMPO_DE_EXPIRACAO_DO_TOKEN } from '../../compartilhado/utilitarios/token-jwt.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { registrarRotas } from './registrar-rotas.js'
import {
  ehProducao,
  marcarMensagemDeErro,
  registrarHooksDeLog,
} from './logs-http.js'

/**
 * Monta o servidor HTTP pronto para receber requisições.
 * @returns Instância configurada do Fastify
 */
export async function criarServidor() {
  const producao = ehProducao()

  const aplicacao = Fastify({
    logger: producao ? true : { level: 'warn' },
    disableRequestLogging: !producao,
    // NFe XML completo pode passar de 1 MB (default Fastify)
    bodyLimit: 15 * 1024 * 1024,
  })

  if (!producao) {
    registrarHooksDeLog(aplicacao)
  }

  await aplicacao.register(cors, {
    origin: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Company-Id', 'X-Reauth-Token'],
  })

  const chaveSecretaJwt = process.env.JWT_SECRET
  if (!chaveSecretaJwt) {
    throw new Error('Configure JWT_SECRET no arquivo .env')
  }

  await aplicacao.register(jwt, {
    secret: chaveSecretaJwt,
    sign: { expiresIn: TEMPO_DE_EXPIRACAO_DO_TOKEN },
  })

  aplicacao.setErrorHandler((erro, requisicao, resposta) => {
    const ehErroDaAplicacao =
      erro instanceof ErroDaAplicacao ||
      (erro instanceof Error &&
        erro.name === 'ErroDaAplicacao' &&
        'codigoHttp' in erro)

    if (ehErroDaAplicacao) {
      const erroDaAplicacao = erro as ErroDaAplicacao
      marcarMensagemDeErro(requisicao, erroDaAplicacao.message)
      return resposta.status(erroDaAplicacao.codigoHttp).send({
        mensagem: erroDaAplicacao.message,
        ...(erroDaAplicacao.codigo ? { codigo: erroDaAplicacao.codigo } : {}),
        ...(erroDaAplicacao.detalhes ? { detalhes: erroDaAplicacao.detalhes } : {}),
      })
    }

    const mensagem =
      erro instanceof Error ? erro.message : 'Erro interno do servidor'
    if (mensagem.includes('REQUISICAO_GERENCIADA_POR_MISSAO')) {
      const aviso = 'Continue a separação pela tela Minha missão.'
      marcarMensagemDeErro(requisicao, aviso)
      return resposta.status(409).send({ mensagem: aviso })
    }
    const status = typeof erro === 'object' && erro !== null && 'statusCode' in erro ? erro.statusCode : undefined
    if (typeof status === 'number' && status >= 400 && status < 500) {
      const aviso = status === 413 ? 'A requisição ultrapassou o limite de tamanho.' : mensagem
      marcarMensagemDeErro(requisicao, aviso)
      return resposta.status(status).send({ mensagem: aviso })
    }
    marcarMensagemDeErro(requisicao, mensagem)

    // Resumo fica no onResponse; aqui só stack / JSON de produção
    if (producao) {
      aplicacao.log.error(erro)
    } else if (erro instanceof Error && erro.stack) {
      console.error(erro.stack)
    } else {
      console.error(erro)
    }

    return resposta.status(500).send({ mensagem: 'Erro interno do servidor' })
  })

  await registrarRotas(aplicacao)

  return aplicacao
}
