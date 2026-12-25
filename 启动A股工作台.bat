@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动 A 股全周期策略工作台...
start "" http://localhost:3899
"C:\Program Files\nodejs\node.exe" dist\server\server\index.js
pause
