@echo off
rem Nobreza Jóias: substitui os dados do sistema pelos de um backup.
rem Uso: "Restaurar backup.cmd" [caminho do arquivo .dump]
rem Sem argumento, lista os backups de Documentos\Nobreza Jóias\Backups.
chcp 65001 >nul
title Nobreza Joias - Restaurar backup
"%~dp0node\node.exe" "%~dp0app\lancador\scripts\local\restaurar.js" %*
echo.
pause
