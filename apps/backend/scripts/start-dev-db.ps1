# Starts the local development Postgres (embedded, no Docker) in the foreground.
# Usage (PowerShell):  pnpm --filter @society/backend dev:db     or run this script.
# To run it hidden in the background:  Start-Process powershell -ArgumentList '-NoProfile','-File',"$PSScriptRoot\start-dev-db.ps1" -WindowStyle Hidden
Set-Location (Join-Path $PSScriptRoot '..')
pnpm dev:db
