@echo off
rem Starts the TRITON Le controller: local web server, then opens Edge. Close this window to stop.
cd /d "%~dp0"
".venv\Scripts\python.exe" tools\serve.py 8765
pause
