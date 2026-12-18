import path from 'node:path'
import { defineConfig } from 'vitest/config'

/**
 * Testes: o atalho "@/" aponta para a raiz do frontend (igual ao tsconfig) e as telas
 * (.tsx) rodam num navegador simulado (jsdom).
 */
export default defineConfig({
  resolve: {
    alias: { '@': path.resolve(__dirname, '.') },
  },
  // O tsconfig usa jsx "preserve" (o Next compila); nos testes o JSX vira React direto.
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    environment: 'jsdom',
    setupFiles: ['./vitest.setup.ts'],
    exclude: ['node_modules/**', '.next/**', 'dados/**'],
  },
})
