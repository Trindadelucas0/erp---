'use client'

import { FormEvent } from 'react'
import { Modal } from '@/components/ui/modal'
import { InputPadrao } from '@/components/ui/input-padrao'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import {
  completarCodigoNivelWms,
  dicaCodigoNivelWms,
  mascaraCodigoNivelWms,
  rotuloNivelEstruturaWms,
  type NivelEstruturaWms,
} from '@/lib/estrutura-wms'
import { FORMATO_ENDERECO_WMS } from '@/lib/endereco-wms'

/** O que o formulário edita: um item da árvore, uma posição, uma área do local ou uma vaga da expedição. */
export type AlvoModalWms = NivelEstruturaWms | 'apartamento' | 'area' | 'vaga'

/** Campos que só alguns itens têm: de quem são as áreas (local) e o limite de peso (nível). */
export type ExtrasNivelWms = { usaAreasDe: string; capacidadePesoKg: string }

export const EXTRAS_NIVEL_WMS_VAZIOS: ExtrasNivelWms = { usaAreasDe: '', capacidadePesoKg: '' }

type Props = {
  aberto: boolean
  titulo: string
  nivel: AlvoModalWms
  /** Área e vaga já criadas: o código não muda. */
  editando: boolean
  hierarquia?: string
  codigo: string
  nome: string
  status: string
  extras: ExtrasNivelWms
  /** Locais que podem emprestar as áreas (têm as próprias e não são o local em edição). */
  locaisComAreas: { id: string; rotulo: string }[]
  salvando: boolean
  erro: string
  aoMudarCodigo: (v: string) => void
  aoMudarNome: (v: string) => void
  aoMudarStatus: (v: string) => void
  aoMudarExtras: (e: ExtrasNivelWms) => void
  aoFechar: () => void
  aoSalvar: (e: FormEvent) => void
}

const AVISO_BLOQUEIO: Record<AlvoModalWms, string> = {
  departamento: 'Bloquear o local bloqueia todas as ruas, posições e áreas dele. O que estiver guardado ali sai do disponível para venda até desbloquear.',
  rua: 'Bloquear a rua bloqueia todas as posições dela. O que estiver guardado ali sai do disponível para venda até desbloquear.',
  predio: 'Bloquear o prédio bloqueia todas as posições dele. O que estiver guardado ali sai do disponível para venda até desbloquear.',
  nivel: 'Bloquear o nível bloqueia todas as posições dele. O que estiver guardado ali sai do disponível para venda até desbloquear.',
  apartamento: 'O que estiver guardado nesta posição sai do disponível para venda até ela ser desbloqueada.',
  area: 'Com a área bloqueada, o sistema deixa de mandar mercadoria para ela.',
  vaga: 'Com a vaga bloqueada, a separação não pode ser deixada nela.',
}

export function ModalNivelWms({
  aberto,
  titulo,
  nivel,
  editando,
  hierarquia,
  codigo,
  nome,
  status,
  extras,
  locaisComAreas,
  salvando,
  erro,
  aoMudarCodigo,
  aoMudarNome,
  aoMudarStatus,
  aoMudarExtras,
  aoFechar,
  aoSalvar,
}: Props) {
  const ehArea = nivel === 'area'
  const ehVaga = nivel === 'vaga'
  const daArvore = !ehArea && !ehVaga
  return (
    <Modal
      aberto={aberto}
      aoFechar={aoFechar}
      titulo={titulo}
      largura="md"
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={salvando}>
            Cancelar
          </Button>
          <BotaoPrimario type="submit" form="form-nivel-wms" disabled={salvando}>
            {salvando ? 'Salvando...' : 'Salvar'}
          </BotaoPrimario>
        </>
      }
    >
      <form id="form-nivel-wms" onSubmit={aoSalvar} className="space-y-4">
        {hierarquia && (
          <p className="text-sm text-muted-foreground">
            {ehArea || (ehVaga && editando) ? 'Código' : 'Fica em'}: <span className="font-mono">{hierarquia}</span>
          </p>
        )}
        {erro && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {erro}
          </p>
        )}
        {daArvore && (
          <InputPadrao
            rotulo={rotuloNivelEstruturaWms(nivel)}
            name="endereco-codigo"
            obrigatorio
            inputMode={nivel === 'departamento' ? 'text' : 'numeric'}
            value={codigo}
            onChange={(e) => aoMudarCodigo(mascaraCodigoNivelWms(nivel, e.target.value))}
            onBlur={() => aoMudarCodigo(completarCodigoNivelWms(nivel, codigo))}
            disabled={salvando}
            className="font-mono"
            placeholder={dicaCodigoNivelWms(nivel)}
          />
        )}
        {ehVaga && !editando && (
          <InputPadrao
            rotulo="Número da vaga"
            name="endereco-vaga"
            obrigatorio
            inputMode="numeric"
            value={codigo}
            onChange={(e) => aoMudarCodigo(e.target.value.replace(/\D/g, '').slice(0, 2))}
            disabled={salvando}
            className="font-mono"
            placeholder="de 1 a 99 (ex.: 01)"
          />
        )}
        {(nivel === 'departamento' || ehVaga) && (
          <InputPadrao
            rotulo={ehVaga ? 'Nome da vaga (opcional)' : 'Nome'}
            name="endereco-nome"
            value={nome}
            onChange={(e) => aoMudarNome(e.target.value)}
            disabled={salvando}
            placeholder={ehVaga ? 'Ex.: Balcão, Doca 1' : 'Ex.: Galpão principal'}
          />
        )}
        <div className="space-y-1.5">
          <label htmlFor="endereco-situacao" className="text-sm font-medium">
            Situação
          </label>
          <select id="endereco-situacao" name="endereco-situacao" className={classesCampo} value={status} disabled={salvando} onChange={(e) => aoMudarStatus(e.target.value)}>
            <option value="ativo">Em uso</option>
            <option value="bloqueado">Bloqueado</option>
          </select>
        </div>
        {status === 'bloqueado' ? (
          <p role="status" className="rounded-md border border-amber-500/60 bg-amber-500/10 px-3 py-2 text-sm">
            {AVISO_BLOQUEIO[nivel]}
          </p>
        ) : null}
        {nivel === 'departamento' && (
          <div className="space-y-1.5">
            <label htmlFor="endereco-usa-areas-de" className="text-sm font-medium">
              Recebimento, expedição e avaria
            </label>
            <select
              id="endereco-usa-areas-de"
              name="endereco-usa-areas-de"
              className={classesCampo}
              value={extras.usaAreasDe}
              disabled={salvando}
              onChange={(e) => aoMudarExtras({ ...extras, usaAreasDe: e.target.value })}
            >
              <option value="">Este local tem as próprias áreas</option>
              {locaisComAreas.map((l) => (
                <option key={l.id} value={l.id}>
                  Usa as áreas do local {l.rotulo}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">
              Local afastado tem as próprias áreas, criadas automaticamente. Local vizinho de outro pode usar as áreas dele.
            </p>
          </div>
        )}
        {nivel === 'nivel' && (
          <div className="space-y-1.5">
            <InputPadrao
              rotulo="Limite de peso por posição, em kg (opcional)"
              name="endereco-limite-peso"
              inputMode="decimal"
              value={extras.capacidadePesoKg}
              onChange={(e) => aoMudarExtras({ ...extras, capacidadePesoKg: e.target.value })}
              disabled={salvando}
              placeholder="Vazio = sem limite"
            />
            <p className="text-xs text-muted-foreground">Vale para todas as posições deste nível. A guarda não sugere posição onde o peso não cabe.</p>
          </div>
        )}
        {daArvore && (
          <p className="text-xs text-muted-foreground">
            {`${rotuloNivelEstruturaWms(nivel)}: ${dicaCodigoNivelWms(nivel)}.`}
            {nivel === 'apartamento' ? ` O código completo (${FORMATO_ENDERECO_WMS}) é montado automaticamente.` : ''}
          </p>
        )}
      </form>
    </Modal>
  )
}
