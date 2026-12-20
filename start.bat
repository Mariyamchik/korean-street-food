@echo off
cd /d "%~dp0"
echo Starting Korean Street Food on http://localhost:3000 ...
start "" cmd /c "timeout /t 2 >nul & start http://localhost:3000"
call npm start
pause
