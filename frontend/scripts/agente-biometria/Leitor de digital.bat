@echo off
title ERP - Leitor de digital
chcp 65001 >nul
cd /d "%~dp0"

rem Programa do leitor de digital (Nitgen Hamster DX). Deixe esta janela aberta.
rem Para testar sem o leitor: "Leitor de digital.bat" --simulador
where node >nul 2>nul
if errorlevel 1 (
  echo O Node.js nao esta instalado neste computador.
  echo Instale a versao LTS em https://nodejs.org e abra este arquivo de novo.
  pause
  exit /b 1
)
node agente-biometria.mjs %*
pause
