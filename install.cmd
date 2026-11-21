@echo off
call "%~dp0augment\app\install.cmd" %*
exit /b %errorlevel%
