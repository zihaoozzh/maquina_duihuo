@echo off
pushd "%~dp0"
set "LOG=D:\duihuo_agente\instalar_log.txt"
set "PY=D:\SmerpsSNSP5\python\python.exe"
if not exist "D:\duihuo_agente" mkdir "D:\duihuo_agente"
echo Instalando... %date% %time% > "%LOG%"
if not exist "%PY%" echo FALTA %PY% >> "%LOG%"
if not exist "D:\duihuo_agente\supabase.txt" echo FALTA supabase.txt >> "%LOG%"
if not exist "D:\duihuo_agente\bohao_db.txt" echo FALTA bohao_db.txt >> "%LOG%"
if not exist "D:\duihuo_agente\agente\lanzar_agente.bat" echo FALTA agente\lanzar_agente.bat >> "%LOG%"
schtasks /create /tn "AgenteDuihuo" /tr "D:\duihuo_agente\agente\lanzar_agente.bat" /sc onstart /ru SYSTEM /rl HIGHEST /f >> "%LOG%" 2>&1
schtasks /run /tn "AgenteDuihuo" >> "%LOG%" 2>&1
type "%LOG%"
echo.
echo Hecho. Dentro de 1 minuto mira D:\duihuo_agente\servicio_log.txt
echo Si hay errores sube al chat D:\duihuo_agente\instalar_log.txt
popd
pause
