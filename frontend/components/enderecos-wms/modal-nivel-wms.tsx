'use client'

import { FormEvent } from 'react'
import { Modal } from '@/components/ui/modal'
import { InputPadrao } from '@/components/ui/input-padrao'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import {
  completarCodigoNivelWms,
  dicaCodigoNivelWms,
  mascaraCodigoNivelWms,
  rotuloNivelEstruturaWms,
  type NivelEstruturaWms,
} from '@/lib/estrutura-wms'

export type AtributosEnderecoWms = { tipoEndereco: string; zona: string; capacidadePesoKg: string }

export const TIPO_ENDERECO_OPCOES = [
  { value: 'armazenagem', label: 'Armazenagem (picking ou pulmão)' },
  { value: 'recebimento', label: 'Recebimento (mercadoria que chegou)' },
  { value: 'expedicao', label: 'Expedição' },
  { value: 'avaria', label: 'Avaria (não vende)' },
  { value: 'quarentena', label: 'Quarentena (não vende)' },
]

const STATUS_OPCOES = [
  { value: 'ativo', label: 'Ativo' },
  { value: 'bloqueado', label: 'Bloqueado' },
  { value: 'inativo', label: 'Inativo' },
]

type Props = {
  aberto: boolean
  titulo: string
  nivel: NivelEstruturaWms | 'apartamento'
  hierarquia?: string
  codigo: string
  nome: string
  status: string
  salvando: boolean
  erro: string
  aoMudarCodigo: (v: string) => void
  aoMudarNome: (v: string) => void
  aoMudarStatus: (v: string) => void
  /** Só para apartamento: tipo, zona e limite de peso do endereço. */
  atributos?: AtributosEnderecoWms
  aoMudarAtributos?: (a: AtributosEnderecoWms) => void
  aoFechar: () => void
  aoSalvar: (e: FormEvent) => void
}

export function ModalNivelWms({
  aberto,
  titulo,
  nivel,
  hierarquia,
  codigo,
  nome,
  status,
  salvando,
  erro,
  aoMudarCodigo,
  aoMudarNome,
  aoMudarStatus,
  atributos,
  aoMudarAtributos,
  aoFechar,
  aoSalvar,
}: Props) {
  const ehAp = nivel === 'apartamento'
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
            Hierarquia: <span className="font-mono">{hierarquia}</span>
          </p>
        )}
        {erro && (
          <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{erro}</p>
        )}
        <InputPadrao
          rotulo={rotuloNivelEstruturaWms(nivel)}
          obrigatorio
          inputMode="numeric"
          value={codigo}
          onChange={(e) => aoMudarCodigo(mascaraCodigoNivelWms(nivel, e.target.value))}
          onBlur={() => aoMudarCodigo(completarCodigoNivelWms(nivel, codigo))}
          disabled={salvando}
          className="font-mono"
          placeholder={dicaCodigoNivelWms(nivel)}
        />
        {nivel === 'departamento' && (
          <InputPadrao
            rotulo="Nome"
            value={nome}
            onChange={(e) => aoMudarNome(e.target.value)}
            disabled={salvando}
          />
        )}
        <SelectPadrao
          rotulo="Situação"
          valor={status}
          aoMudar={aoMudarStatus}
          opcoes={STATUS_OPCOES}
          disabled={salvando}
        />
        {ehAp && status !== 'ativo' ? (
          <p role="status" className="rounded-md border border-amber-500/60 bg-amber-500/10 px-3 py-2 text-sm">
            O que estiver guardado neste endereço sai do disponível para venda enquanto ele não voltar a ficar ativo.
          </p>
        ) : null}
        {ehAp && atributos && aoMudarAtributos ? (
          <>
            <SelectPadrao
              rotulo="Tipo do endereço"
              valor={atributos.tipoEndereco}
              aoMudar={(v) => aoMudarAtributos({ ...atributos, tipoEndereco: v })}
              opcoes={TIPO_ENDERECO_OPCOES}
              disabled={salvando}
            />
            <InputPadrao
              rotulo="Zona (opcional)"
              value={atributos.zona}
              onChange={(e) => aoMudarAtributos({ ...atributos, zona: e.target.value })}
              disabled={salvando}
              placeholder="Ex.: Pesados, Frágeis, Inflamáveis"
            />
            <InputPadrao
              rotulo="Limite de peso em kg (opcional)"
              inputMode="decimal"
              value={atributos.capacidadePesoKg}
              onChange={(e) => aoMudarAtributos({ ...atributos, capacidadePesoKg: e.target.value })}
              disabled={salvando}
              placeholder="Vazio = sem limite"
            />
            <p className="text-xs text-muted-foreground">
              A guarda dirigida só sugere endereços de armazenagem, prefere a zona do picking do produto e respeita o limite
              de peso. Recebimento, expedição, avaria e quarentena não entram na separação.
            </p>
          </>
        ) : null}
        <p className="text-xs text-muted-foreground">
          {`${rotuloNivelEstruturaWms(nivel)}: ${dicaCodigoNivelWms(nivel)}.`}
          {ehAp ? ' O código completo (DEP-RUA-PRÉDIO-NÍVEL-APTO) é montado automaticamente.' : ''}
        </p>
      </form>
    </Modal>
  )
}
