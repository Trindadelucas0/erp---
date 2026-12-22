/** Leitura simples dos XML fiscais (CT-e e NFS-e): acha blocos e valores pelo nome, com ou sem prefixo. */
const ENTIDADES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

export const blocos = (xml: string, nome: string) =>
  [...xml.matchAll(new RegExp(`<(?:\\w+:)?${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${nome}>`, 'g'))].map((m) => m[1])

/** Texto da primeira ocorrência, ou ''. */
export const tag = (xml: string, nome: string) => (blocos(xml, nome)[0] ?? '').trim().replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ENTIDADES[e])

/** CNPJ ou CPF do bloco, só com os dígitos. */
export const documento = (bloco: string) => (tag(bloco, 'CNPJ') || tag(bloco, 'CPF')).replace(/\D/g, '')
