@echo off
setlocal
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
  echo Creating a local Python environment...
  python -m venv .venv
)
".venv\Scripts\python.exe" -m pip install --upgrade pip
".venv\Scripts\pip.exe" install -r requirements-argos.txt
echo.
echo Downloading the German and English models (one time)...
".venv\Scripts\python.exe" server.py --provider argos --install-models --languages de,en
echo.
echo Done. Start the translator with:
echo   run.bat
pause
