@echo off
rem Starts the TRITON Le controller: local web server, then opens Chrome (or Edge if Chrome is missing). Close this window to stop.
cd /d "%~dp0"
setlocal
set "PYTHON_EXE=.venv\Scripts\python.exe"
if not exist "%PYTHON_EXE%" (
  for /d %%D in ("%LOCALAPPDATA%\Python\pythoncore-3.*") do if exist "%%D\python.exe" set "PYTHON_EXE=%%D\python.exe"
)
if not exist "%PYTHON_EXE%" set "PYTHON_EXE=python"
"%PYTHON_EXE%" tools\serve.py 8765
pause
