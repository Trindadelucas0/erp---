/**
 * Endereço que a pessoa digitou no navegador. Atrás do proxy (Caddy), a URL da requisição
 * é o endereço interno do Next (localhost:3333): redirecionar para ele manda quem está
 * fora do servidor para o próprio computador. O proxy repassa o endereço real nos cabeçalhos.
 */
export function origemVistaPeloNavegador(cabecalhos: Headers, urlInterna: string): string {
  const primeiro = (valor: string | null) => (valor ?? '').split(',')[0].trim()
  const host = primeiro(cabecalhos.get('x-forwarded-host')) || primeiro(cabecalhos.get('host'))
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) return new URL(urlInterna).origin
  const informado = primeiro(cabecalhos.get('x-forwarded-proto'))
  const protocolo = informado === 'https' || informado === 'http' ? informado : new URL(urlInterna).protocol.replace(':', '')
  return `${protocolo}://${host}`
}
