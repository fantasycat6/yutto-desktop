@echo off
chcp 65001 >nul 2>&1
setlocal
cd /d "%~dp0"

echo ============================================
echo   yutto desktop - one-click launcher
echo ============================================
echo.

rem ELECTRON_RUN_AS_NODE makes Electron run as plain Node and breaks startup.
set "ELECTRON_RUN_AS_NODE="

rem Closing the window minimizes it to the taskbar. If the app is already
rem running, NEVER start a second Electron process: that is what creates
rem extra windows and GPU cache access errors. Just tell the user to click
rem the existing taskbar icon.
set "PIDFILE=%~dp0.running.pid"
if not exist "%PIDFILE%" goto :check_done
set "EXISTING_PID="
set /p EXISTING_PID=<"%PIDFILE%"
if not defined EXISTING_PID goto :stale_lock
tasklist /FI "PID eq %EXISTING_PID%" /NH 2>nul | findstr /I "electron.exe" >nul
if errorlevel 1 goto :stale_lock
echo yutto desktop is already running in the background (PID %EXISTING_PID%).
echo.
echo The app is running in the system tray. Left-click the tray icon
echo to show/hide the window, or right-click for Open / Quit.
echo Downloads are still running. No new process was started.
echo.
echo To close that old instance and start the latest version, run:
echo   taskkill /PID %EXISTING_PID% /F
echo then double-click start.cmd again.
echo.
goto :done

:stale_lock
del "%PIDFILE%" >nul 2>&1

:check_done
echo [1/3] Checking dependencies...
if not exist "node_modules\electron\dist\electron.exe" (
  echo Installing npm dependencies, please wait...
  call npm install --no-audit --no-fund
  if errorlevel 1 goto :failed
  if not exist "node_modules\electron\dist\electron.exe" (
    if exist "node_modules\electron\install.js" (
      echo Downloading Electron runtime...
      call node node_modules\electron\install.js
      if errorlevel 1 goto :failed
    )
  )
)

if not exist ".venv\Scripts\python.exe" (
  echo [WARN] .venv not found. The app will try global python instead.
  echo [WARN] Make sure global yutto 2.3.1 is installed, or create .venv first.
)

echo [2/3] Checking yutto executable...
if not exist ".venv\Scripts\yutto.exe" (
  echo [WARN] .venv\Scripts\yutto.exe not found.
  echo [WARN] Configure a valid Python/yutto path in the app if needed.
)

echo [3/3] Launching yutto desktop...
call npm start
if errorlevel 1 goto :failed
exit /b 0

:done
echo.
echo Done.
pause
exit /b 0

:failed
echo.
echo [ERROR] Failed to start yutto desktop. See messages above.
pause
exit /b 1
