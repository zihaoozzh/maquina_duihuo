@echo off
pushd "%~dp0"
set "LOG=D:\duihuo_agente\reiniciar_log.txt"
echo Reiniciando agente... %date% %time% > "%LOG%"
schtasks /end /tn "AgenteDuihuo" >> "%LOG%" 2>&1
wmic process where "ExecutablePath like 'D:\\duihuo_agente\\python\\%%'" call terminate >> "%LOG%" 2>&1
ping -n 4 127.0.0.1 > nul
schtasks /run /tn "AgenteDuihuo" >> "%LOG%" 2>&1
ping -n 15 127.0.0.1 > nul
type "%LOG%"
echo.
echo Ultimas lineas del servicio_log.txt:
powershell -NoProfile -Command "Get-Content 'D:\duihuo_agente\servicio_log.txt' -Tail 8"
echo.
echo Debe verse: Agente iniciado, version 2026-12-22 precio exacto (ESCRITURA ACTIVADA)
popd
pause
