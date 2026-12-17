@echo off
title Deploy CamDrive Frontend ke Vercel
cd /d "%~dp0web"
echo ========================================================
echo   Deploy CamDrive Frontend ke Vercel (Production)
echo ========================================================
echo Jika belum login Vercel, browser akan terbuka otomatis.
npx --yes vercel --prod
pause
