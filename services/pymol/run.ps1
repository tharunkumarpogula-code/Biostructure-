$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
& "$here\.venv\Scripts\python.exe" -m uvicorn server:app --host 127.0.0.1 --port 8765 --workers 1
