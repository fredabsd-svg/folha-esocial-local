@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
title Folha eSocial Local
rem entra na pasta antes de ligar a expansao atrasada, que apagaria "!" do caminho
pushd "%~dp0"
setlocal EnableDelayedExpansion

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js nao encontrado. Instale o Node.js LTS ^(versao 24.x^) em https://nodejs.org e execute novamente.
  pause
  popd
  exit /b 1
)

for /f "tokens=1,2 delims=." %%A in ('node -v') do (
  set "NODE_MAIOR=%%A"
  set "NODE_MENOR=%%B"
)
set "NODE_MAIOR=!NODE_MAIOR:v=!"
set "NODE_OK=0"
if "!NODE_MAIOR!"=="20" if !NODE_MENOR! GEQ 19 set "NODE_OK=1"
if "!NODE_MAIOR!"=="22" set "NODE_OK=1"
if "!NODE_MAIOR!"=="24" set "NODE_OK=1"
if "!NODE_MAIOR!"=="26" set "NODE_OK=1"
if "!NODE_OK!"=="0" (
  echo.
  echo AVISO: Versao do Node.js detectada: v!NODE_MAIOR!.!NODE_MENOR!
  echo Versoes aceitas: Node.js 20.19+, 22.x, 24.x ou 26.x ^(https://nodejs.org^).
  echo O sistema tentara continuar, mas podem ocorrer incompatibilidades.
  echo.
)

set "RECOMPILAR=0"
for %%A in (%*) do (
  if /i "%%~A"=="--recompilar" set "RECOMPILAR=1"
)

if not exist "node_modules\" goto instalar
node scripts\verificar-build.mjs --dependencias || goto instalar
goto dependencias_ok

:instalar
echo Instalando dependencias ^(primeira execucao ou atualizacao; precisa de internet^)...
if exist "package-lock.json" (
  call npm ci --no-audit --no-fund
  if errorlevel 1 (
    echo npm ci falhou; tentando npm install...
    call npm install --no-audit --no-fund || goto erro_instalacao
  )
) else (
  call npm install --no-audit --no-fund || goto erro_instalacao
)

:dependencias_ok

if "!RECOMPILAR!"=="1" goto compilar
if not exist "server\dist\index.js" goto compilar
if not exist "web\dist\index.html" goto compilar
node scripts\verificar-build.mjs || goto compilar
goto verificar_porta

:compilar
echo Compilando o sistema e a interface...
call npm run build || goto erro
node scripts\verificar-build.mjs --registrar || goto erro

:verificar_porta
set "PORTA=%FOLHA_PORTA%"
if not defined PORTA set "PORTA=5178"
set "PORTA=!PORTA: =!"

netstat -ano | findstr /R /C:":!PORTA! .*LISTENING" /C:":!PORTA! .*ESCUTANDO" >nul 2>nul
if not errorlevel 1 (
  echo.
  echo AVISO: A porta !PORTA! ja parece estar em uso neste computador.
  echo Se o Folha eSocial Local ja estiver em execucao, acesse http://127.0.0.1:!PORTA!
  echo Para usar outra porta, execute: set "FOLHA_PORTA=5179" ^&^& iniciar.bat
  echo.
  pause
  goto fim
)

echo.
echo Iniciando em http://127.0.0.1:!PORTA!  ^(acesso somente neste computador^)
echo Para encerrar, feche esta janela ou pressione Ctrl+C.
echo.
node server\dist\index.js
if errorlevel 1 goto erro
goto fim

:erro_instalacao
echo.
echo ============================================================
echo Nao foi possivel instalar os componentes do sistema.
echo Node.js neste computador: v!NODE_MAIOR!.!NODE_MENOR!
if "!NODE_OK!"=="0" (
  echo Esta versao do Node.js nao e aceita. Instale a versao 24 LTS
  echo em https://nodejs.org e abra este arquivo de novo.
) else (
  echo 1. Confira a internet.
  echo 2. Feche outras janelas do Folha eSocial Local.
  echo 3. Apague a pasta node_modules, que fica nesta mesma pasta.
  echo 4. Abra este arquivo de novo.
)
echo Os seus dados ficam em outra pasta e nao foram alterados.
echo ============================================================
pause
popd
exit /b 1

:erro
echo.
echo Ocorreu um erro. Verifique as mensagens acima.
pause
popd
exit /b 1

:fim
popd
endlocal
