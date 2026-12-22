@echo off
rem Double-click this file to set up Dual Subs on Windows.
setlocal
cd /d "%~dp0"

set "PY="
rem Prefer versions that the translation engine surely supports.
for %%V in (3.13 3.12 3.11 3.14 3.10) do (
  if not defined PY py -%%V --version >nul 2>&1 && set "PY=py -%%V"
)
if not defined PY (
  py -3 --version >nul 2>&1 && set "PY=py -3"
)
if not defined PY (
  python --version >nul 2>&1 && set "PY=python"
)
if not defined PY (
  echo.
  echo Python was not found.
  echo 1. Install Python from https://www.python.org/downloads/
  echo    Version 3.13 is a good choice. Tick "Add python.exe to PATH" on its first screen.
  echo 2. Then double-click this file again.
  echo.
  pause
  exit /b 1
)

%PY% "server\install.py" %*
echo.
if errorlevel 1 (
  echo Something went wrong. Read the messages above, then double-click this file again.
) else (
  echo You can close this window now.
)
echo.
pause
