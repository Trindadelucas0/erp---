# Gera o aplicativo do coletor (canal direto, fora da loja) e o deixa pronto para os aparelhos se atualizarem sozinhos.
# Para a Play Store use o publicar-loja.ps1.
#
# Como usar:
#   1. Aumente versionCode (e versionName) em app\build.gradle.kts.
#   2. Rode este script:  powershell -ExecutionPolicy Bypass -File publicar.ps1
#      Para obrigar os aparelhos antigos a atualizar: ... -File publicar.ps1 -Minimo <versionCode>
#   3. Faça o commit, o Push origin e atualize o servidor.
# Os coletores baixam a versão nova de https://<servidor>/coletor-app/ ao abrir o aplicativo.
#
# O Android só instala por cima se a assinatura for a mesma: gere sempre neste computador
# (a chave fica em %USERPROFILE%\.android\debug.keystore — guarde uma cópia dela).

param(
    # Versão mínima (versionCode) aceita: aparelho abaixo dela é obrigado a atualizar. Sem informar, mantém a que estava.
    [int]$Minimo = -1
)

$ErrorActionPreference = 'Stop'
$projeto = $PSScriptRoot
$destino = Join-Path (Split-Path $projeto -Parent) 'frontend\public\coletor-app'

if (-not $env:JAVA_HOME -or -not (Test-Path "$env:JAVA_HOME\bin\java.exe")) {
    $env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
}
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk" }
if (-not (Test-Path "$env:JAVA_HOME\bin\java.exe")) { throw "Java não encontrado em $env:JAVA_HOME" }
if (-not (Test-Path $env:ANDROID_HOME)) { throw "Kit Android não encontrado em $env:ANDROID_HOME" }

cmd /c "cd /d `"$projeto`" && `"$projeto\gradlew.bat`" assembleDiretoDebug --no-daemon --console=plain -q"
if ($LASTEXITCODE -ne 0) { throw 'A compilação falhou.' }

$apk = Join-Path $projeto 'app\build\outputs\apk\direto\debug\app-direto-debug.apk'
$aapt = (Get-ChildItem "$env:ANDROID_HOME\build-tools\*\aapt2.exe" | Sort-Object FullName | Select-Object -Last 1).FullName
$pacote = (& $aapt dump badging $apk | Select-String '^package:').Line
if ($pacote -notmatch "versionCode='(\d+)' versionName='([^']+)'") { throw 'Não consegui ler a versão do arquivo gerado.' }
$codigo = [int]$Matches[1]
$nome = $Matches[2]

New-Item -ItemType Directory -Force $destino | Out-Null
$anterior = Join-Path $destino 'versao.json'
if (Test-Path $anterior) {
    $antes = Get-Content $anterior -Raw | ConvertFrom-Json
    $publicado = $antes.versionCode
    if ($Minimo -lt 0 -and $antes.minimo) { $Minimo = [int]$antes.minimo }
    if ($codigo -lt $publicado) { throw "A versão gerada ($codigo) é mais antiga que a publicada ($publicado)." }
    if ($codigo -eq $publicado) { Write-Warning "A versão $codigo já estava publicada: os aparelhos que já a têm NÃO vão baixar de novo. Aumente versionCode para valer." }
}

$arquivo = "coletor-$codigo.apk"
Get-ChildItem $destino -Filter 'coletor-*.apk' | Remove-Item -Force -Confirm:$false
Copy-Item $apk (Join-Path $destino $arquivo) -Force
$sha = (Get-FileHash (Join-Path $destino $arquivo) -Algorithm SHA256).Hash.ToLower()
if ($Minimo -lt 0) { $Minimo = 0 }
if ($Minimo -gt $codigo) { throw "A versão mínima ($Minimo) não pode ser maior que a publicada ($codigo)." }
$json = "{`n  `"versionCode`": $codigo,`n  `"versionName`": `"$nome`",`n  `"arquivo`": `"$arquivo`",`n  `"sha256`": `"$sha`",`n  `"minimo`": $Minimo`n}`n"
[System.IO.File]::WriteAllText($anterior, $json, (New-Object System.Text.UTF8Encoding $false))

# Cópia para instalar à mão em aparelho novo (fica fora do repositório).
Get-ChildItem $projeto -Filter 'ColetorERP-*.apk' | Remove-Item -Force -Confirm:$false
Copy-Item $apk (Join-Path $projeto "ColetorERP-$nome.apk") -Force

Write-Output "Versão $nome (código $codigo) publicada em frontend\public\coletor-app\$arquivo"
Write-Output "Falta: commit, Push origin e atualizar o servidor."
