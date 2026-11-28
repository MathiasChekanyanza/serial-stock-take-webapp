#Requires -Version 5.1
<#
.SYNOPSIS
  One-time Windows Server setup for Serial Stock Take (Node.js + React PWA + SQLite).
  - Installs npm dependencies and builds the React PWA (dist/)
  - Opens Windows Firewall TCP ports 8080 (HTTP) and 8443 (HTTPS)
  - Registers and starts an automatic Windows Startup background service ("SerialStockTakeServer")
#>

$ErrorActionPreference = 'Stop'
$ProjectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ProjectDir

# Ensure running as Administrator
$currentPrincipal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $currentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Host ""
  Write-Host "  ERROR: Please right-click Setup-Windows-Server.ps1 and choose 'Run with PowerShell' as Administrator," -ForegroundColor Red
  Write-Host "  or run from an Administrator PowerShell window:" -ForegroundColor Red
  Write-Host "      powershell -ExecutionPolicy Bypass -File .\Setup-Windows-Server.ps1" -ForegroundColor Yellow
  Write-Host ""
  Read-Host "Press Enter to exit"
  exit 1
}

# Verify Node.js
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  Write-Host ""
  Write-Host "  ERROR: Node.js is not installed or not in PATH." -ForegroundColor Red
  Write-Host "  Install Node.js 22.5 or newer from https://nodejs.org and run this script again." -ForegroundColor Yellow
  Write-Host ""
  Read-Host "Press Enter to exit"
  exit 1
}
$nodePath = $nodeCmd.Source
Write-Host "  Found Node.js at: $nodePath ($(node -v))" -ForegroundColor Cyan

# Install & build
Write-Host "  Installing npm packages..." -ForegroundColor Cyan
& npm install --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw "npm install failed." }

Write-Host "  Building production React PWA..." -ForegroundColor Cyan
& npm run build
if ($LASTEXITCODE -ne 0) { throw "npm run build failed." }

# Configure Windows Firewall
$ruleName = "Serial Stock Take (HTTP & HTTPS)"
$existingRule = Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
if ($existingRule) {
  Remove-NetFirewallRule -DisplayName $ruleName
}
New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8080,8443 -Profile Private,Domain | Out-Null
Write-Host "  Opened Windows Firewall ports 8080 (HTTP) and 8443 (HTTPS)." -ForegroundColor Green

# Register Scheduled Task running as SYSTEM at startup
$taskName = "SerialStockTakeServer"
$existingTask = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($existingTask) {
  Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 1
}

$action = New-ScheduledTaskAction -Execute $nodePath -Argument "`"$ProjectDir\server\index.js`"" -WorkingDirectory $ProjectDir
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -User "SYSTEM" -RunLevel Highest -Force | Out-Null
Start-ScheduledTask -TaskName $taskName
Write-Host "  Registered and started background service '$taskName'." -ForegroundColor Green

# Show LAN addresses
$ips = Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Select-Object -ExpandProperty IPAddress
Write-Host ""
Write-Host "  =============================================================" -ForegroundColor Cyan
Write-Host "  Serial Stock Take Server is LIVE and set to start on boot!" -ForegroundColor Green
Write-Host "  =============================================================" -ForegroundColor Cyan
foreach ($ip in $ips) {
  Write-Host "    HTTP  (Browser):       http://${ip}:8080"
  Write-Host "    HTTPS (Offline PWA):   https://${ip}:8443"
  Write-Host "    Root CA Certificate:   http://${ip}:8080/ca.crt"
}
Write-Host ""
Read-Host "Press Enter to close"
