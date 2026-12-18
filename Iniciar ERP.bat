@echo off
title ERP - servidor local
chcp 65001 >nul
cd /d "%~dp0frontend"

rem Se o sistema ja estiver rodando, so abre o navegador.
netstat -ano | findstr /r /c:":3333 .*LISTENING" >nul
if %errorlevel%==0 (
  start "" http://localhost:3333/login
  exit /b
)

if not exist node_modules (
  echo Instalando dependencias pela primeira vez...
  call npm install
)

echo Iniciando o ERP em http://localhost:3333
echo Usuario: admin   Senha: admin123
echo Para encerrar o sistema, feche esta janela.
echo.

rem Abre o navegador alguns segundos depois, quando o servidor ja subiu.
start "" /min cmd /c "timeout /t 10 /nobreak >nul & start http://localhost:3333/login"

call npm run dev
pause
