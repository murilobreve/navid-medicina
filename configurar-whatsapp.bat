@echo off
rem Liga o numero do WhatsApp do Navid (token, registro, teste, modelos e o servidor no Fly).
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "ferramentas\configurar-whatsapp.ps1"
