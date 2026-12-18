import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// Desmonta as telas renderizadas entre um teste e outro.
afterEach(() => cleanup())
