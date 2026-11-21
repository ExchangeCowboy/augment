@echo off
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
set "AUGMENT_INSTALL_EXIT=%ERRORLEVEL%"
echo.
pause
exit /b %AUGMENT_INSTALL_EXIT%
