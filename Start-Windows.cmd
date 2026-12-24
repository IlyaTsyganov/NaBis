@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
set "PYTHONUTF8=1"
set "UV_HTTP_TIMEOUT=150"
title Na Bis - Karaoke
if exist "NaBis.exe" (
  start "" "%~dp0NaBis.exe"
  exit /b 0
)
if not exist ".venv\Scripts\python.exe" goto setup
if exist ".venv\nabis-ready" goto run
:setup
echo На бис. Первый запуск требует интернета. Подготавливаю программу...
if not exist .runtime mkdir .runtime
if exist ".runtime\uv.exe" goto deps
powershell.exe -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $p=Join-Path $PWD '.runtime\uv.zip'; Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/astral-sh/uv/releases/download/0.14.0/uv-x86_64-pc-windows-msvc.zip' -OutFile $p; if ((Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash -ne '4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f') {throw 'Checksum mismatch'}; Expand-Archive -LiteralPath $p -DestinationPath '.runtime' -Force; Remove-Item -LiteralPath $p"
if errorlevel 1 goto failed
:deps
if exist ".venv\Scripts\python.exe" goto install
".runtime\uv.exe" venv --python 3.12 .venv
if errorlevel 1 goto failed
:install
".runtime\uv.exe" pip install --only-binary :all: --python ".venv\Scripts\python.exe" -r requirements.txt
if errorlevel 1 goto failed
echo ok> ".venv\nabis-ready"
:run
".venv\Scripts\python.exe" server.py
if errorlevel 1 goto failed
exit /b 0
:failed
echo Запуск прерван. Проверь интернет, свободное место и сообщения выше.
pause
exit /b 1
