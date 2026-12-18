<#
  Leitor de digital Nitgen (Hamster DX e compatíveis) pelo componente COM do kit
  da Nitgen (eNBSP / NBioBSP). Chamado pelo agente-biometria.mjs; responde uma linha JSON.

    nitgen.ps1 status
    nitgen.ps1 cadastrar               -> captura a digital para cadastro (a janela da Nitgen pede o dedo)
    nitgen.ps1 identificar <arquivo>   -> arquivo JSON [{ "id": "...", "digitais": ["FIR em texto", ...] }]

  Pré-requisitos no computador do leitor:
    - driver do Hamster DX instalado;
    - kit eNBSP da Nitgen instalado (registra o componente "NBioBSPCOM.NBioBSP").
  O componente costuma ser de 32 bits: o agente tenta o PowerShell de 64 e, se a classe
  não estiver registrada, usa o de 32 bits (C:\Windows\SysWOW64\WindowsPowerShell).

  IMPORTANTE: escrito a partir da documentação do NBioBSP COM; precisa ser testado com o
  leitor e o kit instalados antes de usar no ponto de verdade.
#>
param(
  [Parameter(Mandatory = $true)][string]$Comando,
  [string]$Arquivo
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$DISPOSITIVO_AUTO = 255
$FINALIDADE_VERIFICAR = 1

function Responder($objeto) {
  $objeto | ConvertTo-Json -Compress -Depth 4
  exit 0
}

try {
  $bsp = New-Object -ComObject 'NBioBSPCOM.NBioBSP'
} catch {
  Responder @{ ok = $false; erro = 'COM_NAO_REGISTRADO'; mensagem = "Kit da Nitgen (NBioBSP) não encontrado neste computador: $($_.Exception.Message)" }
}

$dispositivo = $bsp.Device
$extracao = $bsp.Extraction
$comparacao = $bsp.Matching

$dispositivo.Open($DISPOSITIVO_AUTO)
if ($dispositivo.ErrorCode -ne 0) {
  Responder @{ ok = $false; erro = 'LEITOR_NAO_ENCONTRADO'; mensagem = "Leitor não encontrado ou ocupado (código $($dispositivo.ErrorCode)). Confira o cabo USB e o driver." }
}

try {
  switch ($Comando) {
    'status' {
      Responder @{ ok = $true; leitor = 'conectado' }
    }
    'cadastrar' {
      $extracao.Enroll($null, $null)
      if ($extracao.ErrorCode -ne 0) {
        Responder @{ ok = $false; erro = 'CAPTURA'; mensagem = "Captura cancelada ou falhou (código $($extracao.ErrorCode))." }
      }
      Responder @{ ok = $true; digital = [string]$extracao.TextEncodeFIR }
    }
    'identificar' {
      $cadastros = Get-Content -Raw -LiteralPath $Arquivo | ConvertFrom-Json
      $extracao.Capture($FINALIDADE_VERIFICAR)
      if ($extracao.ErrorCode -ne 0) {
        Responder @{ ok = $false; erro = 'CAPTURA'; mensagem = "Captura cancelada ou falhou (código $($extracao.ErrorCode))." }
      }
      $capturada = [string]$extracao.TextEncodeFIR
      foreach ($cadastro in $cadastros) {
        foreach ($digital in $cadastro.digitais) {
          $comparacao.VerifyMatch($capturada, [string]$digital)
          if ($comparacao.ErrorCode -eq 0 -and $comparacao.MatchingResult -eq 1) {
            Responder @{ ok = $true; id = [string]$cadastro.id }
          }
        }
      }
      Responder @{ ok = $true; id = $null }
    }
    default {
      Responder @{ ok = $false; erro = 'COMANDO'; mensagem = "Comando desconhecido: $Comando" }
    }
  }
} finally {
  try { $dispositivo.Close($DISPOSITIVO_AUTO) } catch { }
}
