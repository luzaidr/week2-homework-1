@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "PY="
where python >nul 2>nul
if not errorlevel 1 set "PY=python"
if not defined PY (
  where py >nul 2>nul
  if not errorlevel 1 set "PY=py -3"
)
if not defined PY (
  if exist "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe" (
    set "PY=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe"
  )
)
if not defined PY (
  echo 未找到 Python 3，已改为直接打开离线页面。
  start "" "%~dp0index.html"
  pause
  exit /b 1
)
echo 正在启动本地服务，并打开浏览器...
%PY% server.py --open
if errorlevel 1 (
  echo.
  echo 本地服务已退出。可双击“启动-离线版.cmd”使用离线检索。
  pause
)
