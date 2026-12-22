@echo off
rem For developers: runs the translator in this window (instead of the Start button).
setlocal
set "RUNTIME=%LOCALAPPDATA%\DualSubtitles"
if exist "%RUNTIME%\.venv\Scripts\python.exe" (
  "%RUNTIME%\.venv\Scripts\python.exe" "%RUNTIME%\server.py" %*
) else (
  echo Run "Install on Windows.bat" first.
  pause
)
