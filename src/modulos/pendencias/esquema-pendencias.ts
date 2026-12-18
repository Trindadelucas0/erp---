import { z } from 'zod'
import { SETORES_PENDENCIA } from './tipos-pendencias.js'

export const esquemaListagemPendencias = z.object({
  tela: z.string().trim().max(200).optional(),
  setor: z.enum(SETORES_PENDENCIA).optional(),
  limite: z.coerce.number().int().min(1).max(100).optional(),
  pagina: z.coerce.number().int().min(1).optional(),
})
