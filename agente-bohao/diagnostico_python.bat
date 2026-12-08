@echo off
rem Diagnostico del Python (un clic). Deja D:\duihuo_agente\diagnostico_python.txt para subirlo al chat.
set "PYD=D:\SmerpsSNSP5\python"
set "OUT=D:\duihuo_agente\diagnostico_python.txt"
(
echo === Fecha: %date% %time%
echo === Windows
ver
if defined ProgramFiles(x86) (echo Windows de 64 bits) else (echo Windows de 32 bits)
echo === Carpeta del Python de Bohao
dir /b "%PYD%"
echo === Carpeta DLLs
dir /b "%PYD%\DLLs"
echo === Otros Python en el PC
dir /b /s C:\python*.exe D:\python*.exe 2^>nul
where python 2^>nul
echo === Prueba A: sin cambios
"%PYD%\python.exe" -c "import _socket; print('A OK')" 2^>^&1
echo === Prueba B: dentro de la carpeta del Python
pushd "%PYD%"
python.exe -c "import _socket; print('B OK')" 2^>^&1
popd
echo === Prueba C: carpeta del Python al principio del PATH
set "PATH=%PYD%;%PYD%\DLLs;%PATH%"
"%PYD%\python.exe" -c "import _socket; print('C OK')" 2^>^&1
echo === Prueba D: modo aislado
"%PYD%\python.exe" -I -c "import _socket; print('D OK')" 2^>^&1
echo === Variables de Python
set PYTHON
echo === Version y rutas
"%PYD%\python.exe" -c "import sys; print(sys.version); print(sys.path); print(sys.flags)" 2^>^&1
echo === Fin
) > "%OUT%" 2>&1
echo.
echo Listo. Sube el archivo %OUT% al chat.
pause
