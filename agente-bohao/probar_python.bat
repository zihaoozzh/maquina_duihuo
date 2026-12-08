@echo off
pushd "%~dp0"
set "OUT=D:\duihuo_agente\probar_python.txt"
set "PYD=D:\duihuo_agente\python"
echo === Fecha: %date% %time% > "%OUT%"
if exist "%PYD%\python.exe" goto hay
echo FALTA %PYD%\python.exe >> "%OUT%"
goto fin
:hay
set "PATH=%PYD%;%PATH%"
cd /d "%PYD%"
"%PYD%\python.exe" -c "import sys, socket, ssl; print(sys.version); print('SOCKET Y SSL OK')" >> "%OUT%" 2>&1
"%PYD%\python.exe" "D:\duihuo_agente\agente\servicio.py" --una-vez --catalogo-cada 0 >> "%OUT%" 2>&1
:fin
type "%OUT%"
echo.
echo Si pone SOCKET Y SSL OK, el Python funciona. Sube %OUT% al chat.
popd
pause
