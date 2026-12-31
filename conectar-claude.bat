@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
title Conectar o Claude ao Folha eSocial
pushd "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js nao encontrado. Abra primeiro o iniciar.bat e siga as orientacoes.
  pause
  popd
  exit /b 1
)
echo Antes de continuar, feche o Claude por completo:
echo clique com o botao direito no icone dele, perto do relogio, e escolha Sair.
echo.
pause
node mcp\conectar.mjs %*
echo.
pause
popd
endlocal
