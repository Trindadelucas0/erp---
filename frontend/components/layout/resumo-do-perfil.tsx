import type { PerfilDoUsuario } from '@/types/sessao'

function montarIniciaisDoNome(nome: string): string {
  const partes = nome.trim().split(/\s+/).filter(Boolean)

  if (partes.length === 0) return '?'

  if (partes.length === 1) {
    return partes[0].slice(0, 2).toUpperCase()
  }

  return `${partes[0][0]}${partes[partes.length - 1][0]}`.toUpperCase()
}

function montarRotuloDoPapel(perfil: PerfilDoUsuario): string {
  if (perfil.ehAdmin) {
    return 'Administrador'
  }

  const nomesDosPapeis =
    perfil.usuario.roles?.map((item) => item.role.name).filter(Boolean) ?? []

  if (nomesDosPapeis.length === 0) {
    return 'Usuário'
  }

  return nomesDosPapeis.join(', ')
}

type Props = {
  perfil: PerfilDoUsuario
}

/**
 * Usuário logado na barra superior: iniciais, nome, cargo e e-mail.
 * No celular aparecem só as iniciais (o texto completo fica no aria-label e no title).
 */
export function ResumoDoPerfil({ perfil }: Props) {
  const { usuario } = perfil
  const iniciais = montarIniciaisDoNome(usuario.name)
  const rotuloDoPapel = montarRotuloDoPapel(perfil)
  const descricao = `${usuario.name} · ${rotuloDoPapel} · ${usuario.email}`

  return (
    <div className="flex min-w-0 items-center gap-2" title={descricao} aria-label={`Usuário: ${descricao}`} role="group">
      <div
        className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
        aria-hidden="true"
      >
        {iniciais}
      </div>
      <div className="hidden min-w-0 leading-tight lg:block">
        <p className="max-w-[12rem] truncate text-xs font-medium">{usuario.name}</p>
        <p className="max-w-[12rem] truncate text-[11px] text-muted-foreground">
          {rotuloDoPapel} · {usuario.email}
        </p>
      </div>
    </div>
  )
}
