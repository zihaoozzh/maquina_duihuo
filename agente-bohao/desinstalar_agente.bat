@echo off
schtasks /end /tn "AgenteDuihuo"
schtasks /delete /tn "AgenteDuihuo" /f
pause
