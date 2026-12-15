@echo off
setlocal

rem Island Walk - start the static game server and open it in the browser.
rem Usage: double-click this file, or run "start-server.bat [port]".

set PORT=8021
if not "%~1"=="" set PORT=%~1
cd /d "%~dp0"

rem Pick a python launcher ("python" on Store installs, "py" elsewhere).
set PYCMD=python
where python >nul 2>nul
if errorlevel 1 set PYCMD=py

rem If something already listens on the port, just open the browser.
netstat -an | findstr /c:":%PORT% " | findstr /c:"LISTENING" >nul 2>nul
if not errorlevel 1 (
  echo Server is already running at http://localhost:%PORT%/
  start "" "http://localhost:%PORT%/"
  exit /b 0
)

echo Starting static server: %PYCMD% -m http.server %PORT%
start "Island Walk server" %PYCMD% -m http.server %PORT%

rem Wait for the server to accept connections (about 10s), then open browser.
set /a tries=0
:waitloop
ping -n 2 127.0.0.1 >nul
curl -s -o nul "http://localhost:%PORT%/" 2>nul
if not errorlevel 1 goto up
set /a tries+=1
if %tries% lss 10 goto waitloop
echo Timed out waiting for the server on port %PORT%. Check the "Island Walk server" window for errors.
start "" "http://localhost:%PORT%/"
exit /b 1

:up
echo Server ready at http://localhost:%PORT%/ - opening browser.
start "" "http://localhost:%PORT%/"