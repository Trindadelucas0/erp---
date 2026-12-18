import type { NextConfig } from 'next'
import path from 'path'
import { fileURLToPath } from 'url'
import { config as dotenvConfig } from 'dotenv'
import { loadEnvConfig } from '@next/env'

const diretorioFrontend = path.dirname(fileURLToPath(import.meta.url))
const diretorioRaiz = path.resolve(diretorioFrontend, '..')
const caminhoEnv = path.join(diretorioRaiz, '.env')

dotenvConfig({ path: caminhoEnv })
const { combinedEnv } = loadEnvConfig(diretorioRaiz, false)

const urlPublicaDaApi =
  combinedEnv.NEXT_PUBLIC_API_URL?.trim() ||
  process.env.NEXT_PUBLIC_API_URL?.trim() ||
  ''

// A API agora é servida pelo próprio Next (app/api/[...rota]) a partir de
// frontend/dados/db.json — não há mais backend externo nem proxy para /api.

const nextConfig: NextConfig = {
  outputFileTracingRoot: diretorioFrontend,
  // Default do proxy interno do Next é 30s (hardcoded). As operações longas
  // (sync Focus, conferência por IA) já respondem 202 e são acompanhadas por
  // poll em /jobs/:id, mas a margem cobre uploads grandes e relatórios em PDF.
  experimental: {
    proxyTimeout: 200_000,
  },
  env: {
    NEXT_PUBLIC_API_URL: urlPublicaDaApi || process.env.NEXT_PUBLIC_API_URL,
    NEXT_PUBLIC_APP_URL:
      combinedEnv.NEXT_PUBLIC_APP_URL?.trim() ||
      process.env.NEXT_PUBLIC_APP_URL,
    ERP_TEMPO_TRANSICAO_TELAS_MS:
      combinedEnv.ERP_TEMPO_TRANSICAO_TELAS_MS?.trim() ||
      process.env.ERP_TEMPO_TRANSICAO_TELAS_MS,
  },
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      '@versao-sistema': path.join(diretorioRaiz, 'versao-sistema.json'),
    }
    return config
  },
}

export default nextConfig
