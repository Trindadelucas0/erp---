'use client'

import { useState } from 'react'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { classesCampoBase } from '@/components/ui/classes-campo'
import { Label } from '@/components/ui/label'
import { Modal } from '@/components/ui/modal'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { cn } from '@/lib/utils'
import { clienteHttp } from '@/services/api'

/** Janela para pôr notas pelo arquivo XML: um ou vários arquivos, ou o texto colado. */
export function ImportarXmlNota({ aoFechar, aoImportar }: { aoFechar: () => void; aoImportar: () => void }) {
  const [arquivos, setArquivos] = useState<File[]>([])
  const [texto, setTexto] = useState('')
  // Vale só para a próxima importação: volta a desmarcado depois dela.
  const [outroDestinatario, setOutroDestinatario] = useState(false)
  const [progresso, setProgresso] = useState('')
  const [importadas, setImportadas] = useState<string[]>([])
  const [falhas, setFalhas] = useState<string[]>([])
  /** Muda para limpar o campo de arquivo depois de importar. */
  const [versaoCampo, setVersaoCampo] = useState(0)
  const ocupado = !!progresso

  function escolher(lista: FileList | null) {
    const todos = Array.from(lista ?? [])
    setArquivos(todos.filter((f) => f.name.toLowerCase().endsWith('.xml')))
    setImportadas([])
    setFalhas(todos.filter((f) => !f.name.toLowerCase().endsWith('.xml')).map((f) => `${f.name}: não é um arquivo .xml e não será importado.`))
  }

  async function importar() {
    const colado = texto.trim()
    if (!arquivos.length && !colado) {
      setFalhas(['Escolha um arquivo .xml ou cole o XML da nota.'])
      return
    }
    const certas: string[] = []
    const erradas: string[] = []
    const lista = [...arquivos.map((f) => ({ nome: f.name, ler: () => f.text() })), ...(colado ? [{ nome: 'XML colado', ler: async () => colado }] : [])]
    let coladoFalhou = false
    setImportadas([])
    setFalhas([])
    for (const [i, item] of lista.entries()) {
      setProgresso(`Importando ${i + 1} de ${lista.length}…`)
      try {
        const xml = (await item.ler()).replace(/^\uFEFF/, '').trim()
        const { data } = await clienteHttp.post<{ mensagem: string }>('/focus-nfe/nfe-recebidas/importar-xml', { xml, aceitarOutroDestinatario: outroDestinatario })
        certas.push(data.mensagem)
      } catch (e) {
        erradas.push(`${item.nome}: ${extrairMensagemApi(e, 'não foi possível importar.')}`)
        if (item.nome === 'XML colado') coladoFalhou = true
      }
    }
    setProgresso('')
    setImportadas(certas)
    setFalhas(erradas)
    setArquivos([])
    setVersaoCampo((v) => v + 1)
    if (!coladoFalhou) setTexto('')
    setOutroDestinatario(false)
    if (certas.length) aoImportar()
  }

  return (
    <Modal
      aberto
      aoFechar={() => !ocupado && aoFechar()}
      titulo="Importar XML"
      descricao="Arquivo da nota de compra de mercadoria (NF-e modelo 55)."
      largura="xl"
      rodape={
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" size="lg" disabled={ocupado} onClick={aoFechar}>
            Fechar
          </Button>
          <BotaoPrimario type="button" size="lg" name="importar-xml" disabled={ocupado} onClick={() => void importar()}>
            {progresso || (arquivos.length > 1 ? `Importar ${arquivos.length} arquivos` : 'Importar')}
          </BotaoPrimario>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="space-y-1">
          <Label htmlFor="entrada-xml-arquivos">Arquivos XML (um ou vários)</Label>
          <input
            key={versaoCampo}
            id="entrada-xml-arquivos"
            name="arquivosXml"
            type="file"
            accept=".xml,text/xml,application/xml"
            multiple
            disabled={ocupado}
            onChange={(e) => escolher(e.target.files)}
            className="block w-full text-sm file:mr-3 file:min-h-10 file:rounded-md file:border-0 file:bg-primary file:px-3 file:text-sm file:font-medium file:text-primary-foreground"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="entrada-xml-colar">Ou cole o texto do XML</Label>
          <textarea
            id="entrada-xml-colar"
            name="xmlColado"
            rows={3}
            value={texto}
            disabled={ocupado}
            onChange={(e) => setTexto(e.target.value)}
            className={cn(classesCampoBase, 'min-h-[4.5rem] resize-y py-2 font-mono')}
          />
        </div>
        <label htmlFor="entrada-xml-outro-destinatario" className="flex min-h-10 items-center gap-2 text-sm">
          <input
            id="entrada-xml-outro-destinatario"
            name="aceitarOutroDestinatario"
            type="checkbox"
            checked={outroDestinatario}
            disabled={ocupado}
            onChange={(e) => setOutroDestinatario(e.target.checked)}
            className="size-4 shrink-0"
          />
          Aceitar nota emitida para outro CNPJ ou CPF (só se a compra for mesmo da empresa)
        </label>
        {importadas.length > 0 && (
          <ul role="status" className="space-y-1 rounded-md bg-primary/10 px-3 py-2 text-sm text-primary">
            {importadas.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        )}
        {falhas.length > 0 && (
          <ul role="alert" className="space-y-1 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {falhas.map((m, i) => (
              <li key={i} className="break-words">{m}</li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  )
}
