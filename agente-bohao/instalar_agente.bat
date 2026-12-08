@echo off
rem Instala el agente para que arranque solo con Windows. Ejecutar como administrador.
rem Antes: copiar esta carpeta a D:\duihuo_agente\agente y crear D:\duihuo_agente\supabase.txt
set "PY=D:\SmerpsSNSP5\python\python.exe"
if not exist "D:\duihuo_agente\python\python.exe" if not exist "%PY%" (echo No se encuentra %PY% & pause & exit /b 1)
if not exist "D:\duihuo_agente\supabase.txt" (echo Falta D:\duihuo_agente\supabase.txt & pause & exit /b 1)
if not exist "D:\duihuo_agente\bohao_db.txt" (echo Falta D:\duihuo_agente\bohao_db.txt & pause & exit /b 1)
schtasks /create /tn "AgenteDuihuo" /tr "\"D:\duihuo_agente\agente\lanzar_agente.bat\"" /sc onstart /ru SYSTEM /rl HIGHEST /f
schtasks /run /tn "AgenteDuihuo"
echo.
echo Listo. Mira D:\duihuo_agente\servicio_log.txt en un minuto.
pause
