@echo off
title Muxing MX
cd /d "%~dp0"
set "PATH=%~dp0node;%~dp0;%PATH%"
set "PORT=8787"
set "NODE_OPTIONS=--max-old-space-size=4096"
echo.
echo   Muxing MX starting ...
echo   Browser will open http://localhost:8787
echo   Keep this window open while using; closing it stops the service.
echo.
start "" /min powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; $e=Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'; $a='--app=http://localhost:8787 --enable-gpu-rasterization --enable-zero-copy --ignore-gpu-blocklist'; if(Test-Path $e){Start-Process $e $a}else{Start-Process 'http://localhost:8787'}"
"%~dp0node\node.exe" "%~dp0server\index.js"
echo.
echo   Service stopped.
pause
