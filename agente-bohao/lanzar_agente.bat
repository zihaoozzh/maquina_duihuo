@echo off
rem Arranca el agente con la carpeta y el PATH del Python de Bohao (arregla "DLL load failed while importing _socket").
set "PYD=D:\SmerpsSNSP5\python"
if exist "D:\duihuo_agente\python\python.exe" set "PYD=D:\duihuo_agente\python"
set "PATH=%PYD%;%PYD%\DLLs;%PATH%"
set PYTHONHOME=
set PYTHONPATH=
cd /d "%PYD%"
"%PYD%\python.exe" "D:\duihuo_agente\agente\servicio.py" %* >> "D:\duihuo_agente\lanzador_log.txt" 2>&1
