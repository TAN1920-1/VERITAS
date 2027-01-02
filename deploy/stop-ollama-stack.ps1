#Requires -Version 5.1
<#
.SYNOPSIS
    Stops the guard proxy and Cloudflare Quick Tunnel started by
    deploy\start-ollama-stack.ps1. Ollama itself is left running.
#>
[CmdletBinding()]
param(
    [switch]$Quiet
)

$stateDir  = Join-Path $env:TEMP "veritas-ollama-tunnel"
$stateFile = Join-Path $stateDir "state.json"

function Stop-ById {
    param([int]$ProcessId, [string]$Label, [bool]$Silent)
    if (-not $ProcessId) { return $false }
    $process = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    if (-not $process) {
        if (-not $Silent) { Write-Host "    $Label (PID $ProcessId) is not running" }
        return $false
    }
    Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
    if (-not $Silent) { Write-Host "    stopped $Label (PID $ProcessId)" -ForegroundColor Green }
    return $true
}

if (-not (Test-Path $stateFile)) {
    if (-not $Quiet) {
        Write-Host "No stack state found at $stateFile - nothing to stop." -ForegroundColor Yellow
    }
    exit 0
}

if (-not $Quiet) { Write-Host "Stopping the VERITAS Ollama tunnel stack..." -ForegroundColor Cyan }

$state = Get-Content -Path $stateFile -Raw | ConvertFrom-Json
Stop-ById -ProcessId ([int]$state.tunnelPid) -Label "cloudflared tunnel" -Silent $Quiet.IsPresent | Out-Null
Stop-ById -ProcessId ([int]$state.guardPid)  -Label "ollama guard"      -Silent $Quiet.IsPresent | Out-Null

# Safety net: kill any orphaned cloudflared quick tunnels for this guard port.
$guardPort = [int]$state.guardPort
if ($guardPort -gt 0) {
    $orphans = Get-CimInstance Win32_Process -Filter "Name = 'cloudflared.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -like "*127.0.0.1:$guardPort*" }
    foreach ($orphan in $orphans) {
        Stop-Process -Id $orphan.ProcessId -Force -ErrorAction SilentlyContinue
        if (-not $Quiet) { Write-Host "    stopped orphaned cloudflared (PID $($orphan.ProcessId))" -ForegroundColor Green }
    }
}

Remove-Item -Path $stateFile -ErrorAction SilentlyContinue

if (-not $Quiet) {
    Write-Host ""
    Write-Host "Ollama was not touched - it keeps running on 127.0.0.1:11434." -ForegroundColor Yellow
    Write-Host "Remember to set LLM_LOCAL_ENABLED=false in Render (or redeploy after the" -ForegroundColor Yellow
    Write-Host "next start-ollama-stack.ps1 run) so the backend skips the dead endpoint." -ForegroundColor Yellow
}
exit 0
