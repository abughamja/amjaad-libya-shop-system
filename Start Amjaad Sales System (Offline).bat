@echo off
title Amjaad Sales System (Offline Mode)
echo Starting Amjaad Sales System (Offline Mode)...

if exist "%~dp0desktop-app\dist\Amjaad Sales System-win32-x64\Amjaad Sales System.exe" (
    start "" "%~dp0desktop-app\dist\Amjaad Sales System-win32-x64\Amjaad Sales System.exe"
    exit
)

if exist "%~dp0Amjaad Sales System-win32-x64\Amjaad Sales System.exe" (
    start "" "%~dp0Amjaad Sales System-win32-x64\Amjaad Sales System.exe"
    exit
)

if exist "%~dp0Amjaad Sales System.exe" (
    start "" "%~dp0Amjaad Sales System.exe"
    exit
)

echo Could not find Amjaad Sales System.exe.
pause
