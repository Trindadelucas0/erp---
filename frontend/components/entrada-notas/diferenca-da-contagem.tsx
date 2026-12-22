'use client'

/** Contagem diferente da nota: decidir a diferença, e depois a foto da nota de devolução assinada. */
import { useState } from 'react'
import { TabelaResultadoContagem } from '@/components/entrada-notas/tabela-resultado-contagem'
import type { ExecutarNaNota, NotaAberta } from '@/components/entrada-notas/tipos-da-nota'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { classesCampoBase } from '@/components/ui/classes-campo'
import { prepararImagemAteBytes } from '@/lib/comprimir-imagem-ate-bytes'
import { moeda } from '@/lib/entrada-notas'
import { cn } from '@/lib/utils'

const MAXIMO_BYTES = 2 * 1024 * 1024
const TIPO_PELA_EXTENSAO: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
const MINIMO_LETRAS = 5

type Anexo = { nomeArquivo: string; mimeType: string; base64Arquivo: string }

const lerArquivo = (arquivo: File) =>
  new Promise<string>((resolve, reject) => {
    const leitor = new FileReader()
    leitor.onload = () => resolve(String(leitor.result ?? ''))
    leitor.onerror = () => reject(new Error('Não foi possível ler o arquivo.'))
    leitor.readAsDataURL(arquivo)
  })

async function prepararAnexo(arquivo: File): Promise<{ anexo: Anexo; aviso: string }> {
  const mimeType = TIPO_PELA_EXTENSAO[arquivo.name.split('.').pop()?.toLowerCase() ?? ''] ?? (Object.values(TIPO_PELA_EXTENSAO).includes(arquivo.type) ? arquivo.type : '')
  if (!mimeType) throw new Error('Tipo não permitido. Use PDF, JPG, PNG ou WEBP.')
  if (mimeType === 'application/pdf') {
    if (arquivo.size > MAXIMO_BYTES) throw new Error('O PDF não pode ter mais de 2 MB.')
    return { anexo: { nomeArquivo: arquivo.name, mimeType, base64Arquivo: await lerArquivo(arquivo) }, aviso: '' }
  }
  const foto = await prepararImagemAteBytes(arquivo, MAXIMO_BYTES)
  return { anexo: { nomeArquivo: foto.nomeArquivo, mimeType: foto.mimeType, base64Arquivo: foto.dataUrl }, aviso: foto.feedback ?? '' }
}

/** Campo de texto obrigatório com o motivo escrito embaixo quando falta. */
export function CampoMotivo({ id, nome, rotulo, valor, aoMudar, erro }: { id: string; nome: string; rotulo: string; valor: string; aoMudar: (v: string) => void; erro: string }) {
  return (
    <div className="max-w-xl space-y-1">
      <label htmlFor={id} className="block text-sm font-medium">
        {rotulo}
      </label>
      <textarea
        id={id}
        name={nome}
        value={valor}
        onChange={(e) => aoMudar(e.target.value)}
        aria-invalid={!!erro}
        aria-describedby={erro ? `${id}-erro` : undefined}
        className={cn(classesCampoBase, 'min-h-[4.5rem] py-2')}
      />
      {erro && (
        <p id={`${id}-erro`} role="alert" className="text-sm text-destructive">
          {erro}
        </p>
      )}
    </div>
  )
}

export function DiferencaDaContagem({ nota, ocupado, executar }: { nota: NotaAberta; ocupado: boolean; executar: ExecutarNaNota }) {
  const devolvendo = nota.situacaoCompra === 'devolucao' && !!nota.devolucao
  return (
    <CardPadrao titulo={devolvendo ? 'Falta a nota de devolução assinada' : 'A contagem ficou diferente da nota'}>
      <div className="space-y-4">
        {nota.contagemResponsavelNome && (
          <p className="text-sm">
            Quem contou: <strong>{nota.contagemResponsavelNome}</strong>
          </p>
        )}
        {nota.resultadoContagem && <TabelaResultadoContagem resultado={nota.resultadoContagem} />}
        {devolvendo ? <FotoDaDevolucao nota={nota} ocupado={ocupado} executar={executar} /> : <DecidirDiferenca nota={nota} ocupado={ocupado} executar={executar} />}
      </div>
    </CardPadrao>
  )
}

function DecidirDiferenca({ nota, ocupado, executar }: { nota: NotaAberta; ocupado: boolean; executar: ExecutarNaNota }) {
  const [motivo, setMotivo] = useState('')
  const [erro, setErro] = useState('')

  function decidir(resolucao: 'contato' | 'devolucao', mensagem: string) {
    if (motivo.trim().length < MINIMO_LETRAS) return setErro(`Escreva o motivo (pelo menos ${MINIMO_LETRAS} letras).`)
    setErro('')
    void executar('/resolver-divergencia', { resolucao, motivo }, mensagem)
  }

  return (
    <div className="space-y-3">
      <ul className="list-disc space-y-1 pl-5 text-sm">
        <li>
          <strong>Resolver com o fornecedor:</strong> dá entrada agora do que foi contado e deixa uma pendência aberta até ele resolver.
        </li>
        <li>
          <strong>Gerar nota de devolução:</strong> cobra do fornecedor o que veio a menos. A entrada só acontece depois da foto da nota assinada pelo motorista.
        </li>
        <li>
          <strong>Contar de novo:</strong> a logística reconta só o que ficou diferente.
        </li>
      </ul>
      <CampoMotivo id="motivo-divergencia" nome="motivoDivergencia" rotulo="Motivo (obrigatório para as duas primeiras)" valor={motivo} aoMudar={setMotivo} erro={erro} />
      <div className="flex flex-wrap gap-2">
        <BotaoPrimario type="button" size="lg" name="resolver-por-contato" disabled={ocupado} onClick={() => decidir('contato', 'Entrada feita com o que foi contado. A pendência com o fornecedor ficou aberta.')}>
          Resolver com o fornecedor
        </BotaoPrimario>
        <Button type="button" size="lg" variant="outline" name="gerar-devolucao" disabled={ocupado || !nota.podeDevolver} onClick={() => decidir('devolucao', 'Nota de devolução gerada. Falta a foto dela assinada pelo motorista.')}>
          Gerar nota de devolução
        </Button>
        <Button type="button" size="lg" variant="outline" name="contar-de-novo" disabled={ocupado} onClick={() => void executar('/voltar-para-contagem', {}, 'Nota devolvida para a contagem.')}>
          Contar de novo
        </Button>
      </div>
      {!nota.podeDevolver && (
        <p className="text-sm text-muted-foreground">A nota de devolução só cobre o que veio a menos. Aqui só veio a mais: resolva com o fornecedor ou peça a recontagem.</p>
      )}
    </div>
  )
}

function FotoDaDevolucao({ nota, ocupado, executar }: { nota: NotaAberta; ocupado: boolean; executar: ExecutarNaNota }) {
  const devolucao = nota.devolucao!
  const [anexo, setAnexo] = useState<Anexo | null>(null)
  const [aviso, setAviso] = useState('')
  const [erro, setErro] = useState('')
  const [motivo, setMotivo] = useState('')
  const [erroMotivo, setErroMotivo] = useState('')

  async function escolher(arquivo: File | undefined) {
    setAnexo(null)
    setAviso('')
    setErro('')
    if (!arquivo) return
    try {
      const pronto = await prepararAnexo(arquivo)
      setAnexo(pronto.anexo)
      setAviso(pronto.aviso)
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível ler o arquivo.')
    }
  }

  return (
    <div className="space-y-4 text-sm">
      <p role="status">
        Nota de devolução nº <strong>{devolucao.notaNumero}</strong> gerada ({moeda(devolucao.valor)}), com a conta a receber {devolucao.contaCodigo} aberta para o fornecedor. A mercadoria só entra no estoque depois da foto da nota assinada pelo motorista.
      </p>
      <ul className="list-disc space-y-1 pl-5">
        {devolucao.itens.map((d, i) => (
          <li key={i}>
            {d.descricao}: {d.quantidade} {d.unidade} ({moeda(d.valor)})
          </li>
        ))}
      </ul>
      <div className="max-w-xl space-y-1">
        <label htmlFor="anexo-devolucao-assinada" className="block font-medium">
          Foto da nota de devolução assinada (JPG, PNG, WEBP ou PDF de até 2 MB)
        </label>
        <input
          id="anexo-devolucao-assinada"
          name="anexoDevolucaoAssinada"
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp,application/pdf"
          className="block w-full rounded-md border bg-background px-3 py-2"
          onChange={(e) => void escolher(e.target.files?.[0])}
        />
        {anexo && <p role="status">Arquivo pronto: {anexo.nomeArquivo}. {aviso}</p>}
        {erro && (
          <p role="alert" className="text-destructive">
            {erro}
          </p>
        )}
      </div>
      <BotaoPrimario
        type="button"
        size="lg"
        name="anexar-devolucao"
        disabled={ocupado}
        onClick={() => (anexo ? void executar('/comprovante-devolucao', { anexo }, 'Foto anexada. A mercadoria entrou no estoque.') : setErro('Escolha a foto da nota assinada.'))}
      >
        Anexar foto e dar entrada no estoque
      </BotaoPrimario>
      <div className="space-y-2 border-t border-border pt-3">
        <CampoMotivo id="motivo-desistir-devolucao" nome="motivoDesistirDevolucao" rotulo="O motorista não levou a devolução? Escreva o motivo para desistir" valor={motivo} aoMudar={setMotivo} erro={erroMotivo} />
        <Button
          type="button"
          size="lg"
          variant="outline"
          name="desistir-devolucao"
          disabled={ocupado}
          onClick={() => {
            if (motivo.trim().length < MINIMO_LETRAS) return setErroMotivo(`Escreva o motivo (pelo menos ${MINIMO_LETRAS} letras).`)
            setErroMotivo('')
            void executar('/desistir-devolucao', { motivo }, 'Devolução desfeita. Escolha de novo como fica a diferença.')
          }}
        >
          Desistir da devolução
        </Button>
      </div>
    </div>
  )
}
