@echo off
title CamDrive V380 Pro 24/7 NVR + TeleDrive Cloud
cd /d "%~dp0"

echo ========================================================
echo   CamDrive V380 Pro 24/7 NVR + TeleDrive Cloud
echo ========================================================

:: 1. Pastikan folder TeleDrive sync tersedia
if not exist "%USERPROFILE%\Videos\CamDrive" mkdir "%USERPROFILE%\Videos\CamDrive"
if not exist "%USERPROFILE%\Pictures\CamDrive" mkdir "%USERPROFILE%\Pictures\CamDrive"

:: 2. Jalankan TeleDrive Desktop di background jika terinstal & belum berjalan
tasklist /FI "IMAGENAME eq TeleDrive.exe" | find /I "TeleDrive.exe" >nul
if errorlevel 1 (
    if exist "%LOCALAPPDATA%\TeleDrive\TeleDrive.exe" (
        echo [TeleDrive] Menyalakan TeleDrive Desktop...
        start "" "%LOCALAPPDATA%\TeleDrive\TeleDrive.exe"
    )
)

:: 3. Aktifkan Tailscale Funnel HTTPS 8443 -> 3800 agar bisa dipantau 24 jam dari HP/perangkat mana pun
where tailscale >nul 2>&1
if not errorlevel 1 (
    echo [Tailscale] Mengaktifkan HTTPS publik port 8443 untuk akses 24 jam...
    tailscale funnel --bg --https=8443 http://127.0.0.1:3800
    tailscale funnel status
)

:: 4. Jalankan server CamDrive dalam loop auto-restart 24 jam
:loop
echo [CamDrive] Menjalankan server V380 NVR di http://localhost:3800 ...
node server/index.js
echo [CamDrive] Server berhenti, menyalakan ulang dalam 3 detik...
timeout /t 3 /nobreak >nul
goto loop
