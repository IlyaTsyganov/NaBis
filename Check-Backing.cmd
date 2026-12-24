@echo off
setlocal
chcp 65001 >nul
if exist "%~dp0runtime\python.exe" (
    "%~dp0runtime\python.exe" -B -X utf8 "%~dp0app\backing_library.py"
) else (
    python -B -X utf8 "%~dp0backing_library.py"
)
pause
