@echo off
rem Firefox starts this tiny helper when you press Start/Stop in the panel.
rem "@echo off" matters: anything printed here would confuse Firefox.
setlocal
set "HERE=%~dp0"
if exist "%HERE%.venv\Scripts\python.exe" (
  "%HERE%.venv\Scripts\python.exe" -u "%HERE%native_host.py" %*
) else (
  py -3 -u "%HERE%native_host.py" %*
)
