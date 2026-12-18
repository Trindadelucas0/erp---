# Gera o pacote do coletor para enviar à Play Console (Google Play).
#
# Como usar (no PowerShell, dentro desta pasta):
#   powershell -ExecutionPolicy Bypass -File publicar-loja.ps1
#
# Na primeira vez o script cria a CHAVE DE ENVIO e pede uma senha (você escolhe; mínimo 6 caracteres).
# Nas seguintes, pede a mesma senha. A senha não é gravada em lugar nenhum.
#
# GUARDE uma cópia do arquivo da chave e a senha em lugar seguro:
#   %USERPROFILE%\.android\coletor-envio.jks
# Sem eles só dá para voltar a enviar versões pedindo ao Google a troca da chave de envio.
#
# Antes de cada envio, aumente versionCode (e versionName) em app\build.gradle.kts:
# a Play Console recusa um código que já foi enviado.

$ErrorActionPreference = 'Stop'
$projeto = $PSScriptRoot
$chave = Join-Path $env:USERPROFILE '.android\coletor-envio.jks'

if (-not $env:JAVA_HOME -or -not (Test-Path "$env:JAVA_HOME\bin\java.exe")) {
    $env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
}
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk" }
if (-not (Test-Path "$env:JAVA_HOME\bin\java.exe")) { throw "Java não encontrado em $env:JAVA_HOME" }
if (-not (Test-Path $env:ANDROID_HOME)) { throw "Kit Android não encontrado em $env:ANDROID_HOME" }

function Read-Senha([string]$pergunta) {
    $segura = Read-Host -Prompt $pergunta -AsSecureString
    $ponteiro = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($segura)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ponteiro) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ponteiro) }
}

$nova = -not (Test-Path $chave)
if ($nova) {
    Write-Output 'Primeira vez: vou criar a chave de envio da loja.'
    $senha = Read-Senha 'Escolha a senha da chave de envio (mínimo 6 caracteres)'
    if ($senha.Length -lt 6) { throw 'A senha precisa ter pelo menos 6 caracteres.' }
    if ((Read-Senha 'Digite a mesma senha de novo') -cne $senha) { throw 'As duas senhas não são iguais.' }
} else {
    $senha = Read-Senha 'Senha da chave de envio'
}

$env:COLETOR_LOJA_CHAVE = $chave
$env:COLETOR_LOJA_SENHA = $senha
try {
    if ($nova) {
        New-Item -ItemType Directory -Force (Split-Path $chave) | Out-Null
        & "$env:JAVA_HOME\bin\keytool.exe" -genkeypair -keystore $chave -alias envio -keyalg RSA -keysize 2048 -validity 10000 `
            -storepass:env COLETOR_LOJA_SENHA -keypass:env COLETOR_LOJA_SENHA -dname 'CN=Coletor ERP, O=Conexao Atacadista, C=BR'
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path $chave)) { throw 'Não foi possível criar a chave de envio.' }
        Write-Output "Chave criada em $chave — guarde uma cópia dela e a senha."
    }
    cmd /c "cd /d `"$projeto`" && `"$projeto\gradlew.bat`" bundleLojaRelease --no-daemon --console=plain -q"
    if ($LASTEXITCODE -ne 0) { throw 'A compilação falhou (senha errada da chave também cai aqui).' }
} finally {
    $env:COLETOR_LOJA_SENHA = $null
    $senha = $null
}

$pacote = Join-Path $projeto 'app\build\outputs\bundle\lojaRelease\app-loja-release.aab'
& "$env:JAVA_HOME\bin\jarsigner.exe" -verify $pacote | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'O pacote saiu sem assinatura válida.' }

$gradle = Get-Content (Join-Path $projeto 'app\build.gradle.kts') -Raw
$codigo = if ($gradle -match 'versionCode\s*=\s*(\d+)') { $Matches[1] } else { '?' }
$nome = if ($gradle -match 'versionName\s*=\s*"([^"]+)"') { $Matches[1] } else { '?' }
Get-ChildItem $projeto -Filter 'ColetorERP-loja-*.aab' | Remove-Item -Force -Confirm:$false
$destino = Join-Path $projeto "ColetorERP-loja-$nome.aab"
Copy-Item $pacote $destino -Force

Write-Output "Versão $nome (código $codigo) pronta para a loja:"
Write-Output "  $destino"
Write-Output 'Falta: na Play Console, em Teste interno, criar uma versão e enviar este arquivo.'