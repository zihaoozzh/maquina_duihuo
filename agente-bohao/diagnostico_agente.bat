@echo off
rem Diagnostico de un clic: deja D:\duihuo_agente\diagnostico_agente.txt para subirlo al chat.
rem No muestra ni guarda claves (solo dice si existen los archivos).
set "OUT=D:\duihuo_agente\diagnostico_agente.txt"
set "PY=D:\SmerpsSNSP5\python\python.exe"
(
echo === Fecha: %date% %time%
echo === Archivos
if exist "D:\duihuo_agente\supabase.txt" (echo supabase.txt: existe) else (echo supabase.txt: FALTA)
if exist "D:\duihuo_agente\bohao_db.txt" (echo bohao_db.txt: existe) else (echo bohao_db.txt: FALTA)
if exist "D:\duihuo_agente\agente\servicio.py" (echo servicio.py: existe) else (echo servicio.py: FALTA)
if exist "D:\duihuo_agente\agente\vendor" (echo vendor: existe) else (echo vendor: FALTA)
if exist "%PY%" (echo python: existe) else (echo python: FALTA)
echo === Nombres de las lineas de supabase.txt ^(sin valores^)
if exist "D:\duihuo_agente\supabase.txt" for /f "tokens=1 delims==" %%a in (D:\duihuo_agente\supabase.txt) do echo %%a
echo === Python
"%PY%" --version 2^>^&1
echo === Tarea programada
schtasks /query /tn "AgenteDuihuo" /v /fo list
echo === Procesos python
tasklist /fi "imagename eq python.exe"
echo === Contenido de D:\duihuo_agente
dir /b D:\duihuo_agente
echo === Log del servicio ^(ultimas lineas^)
if exist "D:\duihuo_agente\servicio_log.txt" (type "D:\duihuo_agente\servicio_log.txt") else (echo no existe servicio_log.txt)
echo === Error de arranque en TEMP
if exist "%TEMP%\duihuo_agente_error.txt" (type "%TEMP%\duihuo_agente_error.txt") else (echo no hay)
echo === Prueba en primer plano ^(una vez, hasta 2 minutos^)
"%PY%" "D:\duihuo_agente\agente\servicio.py" --una-vez --catalogo-cada 0 2^>^&1
echo === Fin
) > "%OUT%" 2>&1
echo.
echo Listo. Sube el archivo %OUT% al chat.
pause
