@echo off
setlocal
cd /d "%~dp0"

if not exist .env (
  copy .env.example .env >nul
  echo Created .env from the sample. Set DATABASE_URL, then run this launcher again.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Installing Unyx dependencies...
  call npm ci
  if errorlevel 1 exit /b %errorlevel%
)

echo Building Unyx...
call npm run build
if errorlevel 1 exit /b %errorlevel%

echo Starting Unyx...
start "Unyx Server" cmd /k "npm run start"
for /L %%i in (1,1,60) do (
  curl --fail --silent --output NUL http://127.0.0.1:3000/api/health >nul 2>&1 && goto ready
  timeout /t 1 /nobreak >nul
)

echo Unyx did not finish starting. Check PostgreSQL and DATABASE_URL.
echo For a new database, run: npm run db:migrate
pause
exit /b 1

:ready
echo Unyx is ready at http://127.0.0.1:3000
start "" http://127.0.0.1:3000
exit /b 0
