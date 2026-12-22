@echo off
chcp 65001 >nul
cd /d "D:\EduShield_v2\EduShield-Mobile_v1"
echo === DONG GOI TEP WEB SACH VAO hosting_public ===
if exist hosting_public rmdir /s /q hosting_public
mkdir hosting_public
copy /y index.html hosting_public\ >nul
copy /y index-v2.html hosting_public\ >nul
copy /y tai-app.html hosting_public\ >nul
copy /y version.json hosting_public\ >nul
robocopy portal hosting_public\portal /E /NFL /NDL /NJH /NJS /NC /NS >nul
if errorlevel 8 (
  echo [LOI] Khong sao chep duoc thu muc portal!
  pause
  exit /b 1
)
echo === TRIEN KHAI LEN https://edushield-exam-edu.web.app ===
call firebase deploy --only hosting:exam --project edushield-lab
echo.
pause