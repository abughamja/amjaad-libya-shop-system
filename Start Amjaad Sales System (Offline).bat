@echo off
title Amjaad Sales System (Offline Mode)
echo Starting Amjaad Sales System (Offline Mode)...

if exist "%LOCALAPPDATA%\Programs\Amjaad Sales System\Amjaad Sales System.exe" (
    start "" "%LOCALAPPDATA%\Programs\Amjaad Sales System\Amjaad Sales System.exe"
    exit
)

if exist "%~dp0Amjaad Sales System.exe" (
    start "" "%~dp0Amjaad Sales System.exe"
    exit
)

echo Could not find Amjaad Sales System.exe. Run the installer first.
pause
