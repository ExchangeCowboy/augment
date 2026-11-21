@echo off
call "%~dp0augment\augment.cmd" %*
exit /b %errorlevel%
