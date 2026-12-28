@echo off
chcp 65001 >nul
title EduShield v8.5 - Kiem Tra He Thong Production Live
cd /d "%~dp0"

echo ====================================================================
echo   EDUSHIELD v8.5 - KIEM TRA HE THONG PRODUCTION LIVE (9 CONG)
echo   Portal : https://edushield-exam-edu.web.app
echo   Cloud  : https://edushield-cloud-core.onrender.com (Neon RLS)
echo   Thoi gian: %DATE% %TIME%
echo ====================================================================
echo.

call npm run test:live
set "EXIT_CODE=%ERRORLEVEL%"

echo.
if "%EXIT_CODE%"=="0" (
    color 0A
    echo ====================================================================
    echo   [HOAN HAO] HE THONG PRODUCTION DANG HOAT DONG ON DINH 100%%!
    echo ====================================================================
) else (
    color 0C
    echo ====================================================================
    echo   [CANH BAO] PHAT HIEN CONG LOI! Vui long xem chi tiet o tren.
    echo ====================================================================
)
echo.
pause