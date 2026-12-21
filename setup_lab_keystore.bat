@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
set "KEY_DIR=D:\EduShield_Keys_Lab"
set "KS_FILE=%KEY_DIR%\edushield_exam_lab.jks"
set "B64_FILE=%KEY_DIR%\EDUSHIELD_LAB_KEYSTORE_B64.txt"
set "KEY_ALIAS=edushield_exam_lab"

if not exist "%KEY_DIR%" mkdir "%KEY_DIR%"
if exist "%KS_FILE%" (
    echo [!] Da ton tai khoa: %KS_FILE% (khong ghi de)
    goto :EXPORT_B64
)
set /p "KS_PASS=Nhap mat khau Keystore moi (toi thieu 8 ky tu, khac pass cu): "
if "%KS_PASS%"=="" exit /b 1
keytool -genkeypair -v -keystore "%KS_FILE%" -keyalg RSA -keysize 2048 -validity 10000 ^
  -alias "%KEY_ALIAS%" -storepass "%KS_PASS%" -keypass "%KS_PASS%" ^
  -dname "CN=EduShield Exam Lab, OU=Education, O=SchoolLab, L=HaiPhong, ST=HaiPhong, C=VN"
if errorlevel 1 exit /b 1
:EXPORT_B64
powershell -NoProfile -Command "[Convert]::ToBase64String([IO.File]::ReadAllBytes('%KS_FILE%')) | Set-Content -NoNewline '%B64_FILE%'"
echo [OK] Keystore: %KS_FILE%
echo [OK] Base64  : %B64_FILE%
echo Secrets can nap len GitHub: EDUSHIELD_LAB_KEYSTORE_B64, EDUSHIELD_LAB_KEYSTORE_PASS, EDUSHIELD_LAB_KEY_ALIAS=%KEY_ALIAS%, EDUSHIELD_LAB_KEY_PASS
pause
