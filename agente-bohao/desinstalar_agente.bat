@echo off
rem Quita el arranque automatico y para el agente. Ejecutar como administrador.
schtasks /end /tn "AgenteDuihuo"
schtasks /delete /tn "AgenteDuihuo" /f
echo Hecho.
pause
