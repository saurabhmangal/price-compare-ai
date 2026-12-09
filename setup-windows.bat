@echo off
echo %date% %time% launched %*>>"%~dp0setup.log"
if /i not "%~1"=="--inner" (
  start "Price Compare AI - setup" cmd /k ""%~f0" --inner"
  exit /b
)
setlocal EnableDelayedExpansion
title Price Compare AI - setup
cd /d "%~dp0"
echo.
echo  ===============================================================
echo   Price Compare AI - one-time setup for this PC
echo  ===============================================================
echo.

rem ---------- 1. Claude Code ----------
echo %time% step-1 >>"%~dp0setup.log"
set "CLAUDE="
if exist "%USERPROFILE%\.local\bin\claude.exe" set "CLAUDE=%USERPROFILE%\.local\bin\claude.exe"
if not defined CLAUDE for /f "delims=" %%i in ('where $PATH:claude.exe 2^>nul') do if not defined CLAUDE set "CLAUDE=%%i"
if not defined CLAUDE for /f "delims=" %%i in ('where $PATH:claude.cmd 2^>nul') do if not defined CLAUDE set "CLAUDE=%%i"
if defined CLAUDE goto :have_claude
echo [1/5] Installing Claude Code with Anthropic's official installer
echo       (powershell: irm https://claude.ai/install.ps1 ^| iex). This takes a minute and shows no progress...
powershell -NoProfile -Command "irm https://claude.ai/install.ps1 | iex"
if exist "%USERPROFILE%\.local\bin\claude.exe" set "CLAUDE=%USERPROFILE%\.local\bin\claude.exe"
if not defined CLAUDE (
  echo.
  echo  Claude Code could not be installed. See https://code.claude.com/docs/en/troubleshoot-install
  goto :fail
)
:have_claude
echo [1/5] Claude Code: !CLAUDE!
call "!CLAUDE!" --version
echo.

rem ---------- 2. Sign in ----------
echo %time% step-2 >>"%~dp0setup.log"
"!CLAUDE!" auth status --json 2>nul | findstr /c:"\"loggedIn\": true" >nul
if not errorlevel 1 goto :signed_in
echo [2/5] Sign in to Claude: a browser window opens. Log in with your Claude account (Pro/Max/Team) and approve.
echo       If it asks you to paste a code, paste it here and press Enter.
call "!CLAUDE!" auth login
"!CLAUDE!" auth status --json 2>nul | findstr /c:"\"loggedIn\": true" >nul
if errorlevel 1 (
  echo  Still not signed in. Run this file again to retry.
  goto :fail
)
:signed_in
echo [2/5] Signed in to Claude:
call "!CLAUDE!" auth status --text
echo.

rem ---------- 3. Python ----------
echo %time% step-3 >>"%~dp0setup.log"
set "PY="
py -3 -c "import sys" >nul 2>nul && set "PY=py -3"
if not defined PY python -c "import sys; sys.exit(0 if sys.version_info >= (3,8) else 1)" >nul 2>nul && set "PY=python"
if defined PY goto :have_python
echo [3/5] Python 3 was not found. The extension's helper needs it.
choice /m "      Install Python 3.12 now with winget"
if errorlevel 2 goto :fail
winget install -e --id Python.Python.3.12 --accept-package-agreements --accept-source-agreements
py -3 -c "import sys" >nul 2>nul && set "PY=py -3"
if not defined PY (
  echo  Python installed: close this window and double-click setup-windows.bat again.
  goto :fail
)
:have_python
for /f "delims=" %%v in ('!PY! -c "import sys; print(sys.version.split()[0])"') do echo [3/5] Python %%v found (!PY!)
echo.

rem ---------- 4. Helper for Chrome ----------
echo %time% step-4 >>"%~dp0setup.log"
echo [4/5] Registering the local helper with Chrome, Edge and Brave...
call !PY! host\install.py --claude "!CLAUDE!"
if errorlevel 1 goto :fail
echo.

rem ---------- 5. Chrome ----------
echo %time% step-5 >>"%~dp0setup.log"
echo started> "host\autostart-test.flag"
echo [5/5] Load the extension in Chrome (one time):
echo        a. Open Chrome and go to  chrome://extensions
echo        b. Turn on "Developer mode" (top right)
echo        c. Click "Load unpacked" and choose this folder:
echo           %~dp0
echo           (the path is on your clipboard - paste it into the folder box)
echo|set /p="%~dp0" | clip
echo.
echo        The 50-product accuracy test then starts by itself in a new Chrome tab
echo        (both modes, stops at 10 USD of usage). Waiting for it to start...
set /a WAITED=0
:waitloop
if exist "test-results\ai-test-status.json" goto :running
timeout /t 5 /nobreak >nul
set /a WAITED+=5
if !WAITED! lss 1800 goto :waitloop
echo.
echo  The test has not started yet. After loading the extension, open its Settings page once.
goto :done

:running
echo.
echo  The test is running in Chrome. Keep Chrome open; the PC is kept awake while it runs.
echo  Progress is saved in  %~dp0test-results\
goto :done

:fail
echo %time% failed>>"%~dp0setup.log"
echo.
echo  Setup stopped. You can run this file again at any time.
:done
echo.
pause
