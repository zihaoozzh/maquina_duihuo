@echo off
pushd "%~dp0"
set "OUT=D:\duihuo_agente\diagnostico_python.txt"
set "PYD=D:\SmerpsSNSP5\python"
if not exist "D:\duihuo_agente" mkdir "D:\duihuo_agente"
echo === Fecha: %date% %time% > "%OUT%"
echo === Windows >> "%OUT%"
ver >> "%OUT%" 2>&1
if exist "%SystemDrive%\Program Files (x86)" goto w64
echo Windows de 32 bits >> "%OUT%"
goto w32
:w64
echo Windows de 64 bits >> "%OUT%"
:w32
echo === Carpeta del Python de Bohao >> "%OUT%"
dir /b "%PYD%" >> "%OUT%" 2>&1
echo === Carpeta DLLs >> "%OUT%"
dir /b "%PYD%\DLLs" >> "%OUT%" 2>&1
echo === Otros python.exe en el PC >> "%OUT%"
dir /b /s C:\python*.exe D:\python*.exe >> "%OUT%" 2>&1
where python >> "%OUT%" 2>&1
echo === Prueba A: sin cambios >> "%OUT%"
"%PYD%\python.exe" -c "import _socket; print('A OK')" >> "%OUT%" 2>&1
echo === Prueba B: dentro de la carpeta del Python >> "%OUT%"
cd /d "%PYD%"
"%PYD%\python.exe" -c "import _socket; print('B OK')" >> "%OUT%" 2>&1
echo === Prueba C: carpeta del Python al principio del PATH >> "%OUT%"
set "PATH=%PYD%;%PYD%\DLLs;%PATH%"
"%PYD%\python.exe" -c "import _socket; print('C OK')" >> "%OUT%" 2>&1
echo === Prueba D: modo aislado >> "%OUT%"
"%PYD%\python.exe" -I -c "import _socket; print('D OK')" >> "%OUT%" 2>&1
echo === Version y rutas >> "%OUT%"
"%PYD%\python.exe" -c "import sys; print(sys.version); print(sys.path)" >> "%OUT%" 2>&1
echo === Tarea programada >> "%OUT%"
schtasks /query /tn "AgenteDuihuo" >> "%OUT%" 2>&1
echo === Log del lanzador >> "%OUT%"
if exist "D:\duihuo_agente\lanzador_log.txt" type "D:\duihuo_agente\lanzador_log.txt" >> "%OUT%" 2>&1
echo === Fin >> "%OUT%"
echo.
echo Listo. Sube al chat el archivo %OUT%
popd
pause
