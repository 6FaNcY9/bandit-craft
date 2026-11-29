#!/usr/bin/env bash
# albert: only the mouse says someone is at the PC (owner 2026-11-29). Copies this checkout's watch.ps1 to
# C:\bandit-ai\watch.ps1, adds "idleSource": "mouse" to C:\bandit-ai\control\gpu-profile.json (other keys
# kept; a missing file becomes {"idleSource":"mouse"}) and restarts the watcher (task bandit-ai-watch). llama-server keeps running; the new watcher adopts it.
#   tools/slayer/deploy-mouse-idle.sh        (asks for the owner's finger through pc-admin)
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
mkdir "$dir/mouse-idle"
cp "$here/watch.ps1" "$dir/mouse-idle/watch.ps1"
cat >"$dir/mouse-idle/apply.ps1" <<'EOF'
$ErrorActionPreference = 'Stop'
$profileFile = 'C:\bandit-ai\control\gpu-profile.json'
# A file with only idleSource keeps the default heat rules (strict needs a heat key).
if (Test-Path -LiteralPath $profileFile) { $p = Get-Content -LiteralPath $profileFile -Raw | ConvertFrom-Json }
else {
    if (-not (Test-Path -LiteralPath 'C:\bandit-ai\control')) { New-Item -ItemType Directory -Path 'C:\bandit-ai\control' | Out-Null }
    $p = [pscustomobject]@{}
}
$p | Add-Member -NotePropertyName idleSource -NotePropertyValue 'mouse' -Force
# The VBS launcher's command line; checks with -TestPort are left alone.
$watchers = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match '-File\s+"?C:\\bandit-ai\\watch\.ps1"?\s*$' })
foreach ($w in $watchers) { Stop-Process -Id $w.ProcessId -Force; "stopped watcher PID $($w.ProcessId)" }
# Overwrite in place so the files keep their ACLs.
[IO.File]::WriteAllBytes('C:\bandit-ai\watch.ps1', [IO.File]::ReadAllBytes("$PSScriptRoot\watch.ps1"))
[IO.File]::WriteAllText($profileFile, ($p | ConvertTo-Json -Compress))
"gpu-profile.json: $(Get-Content -LiteralPath $profileFile -Raw)"
try { Start-ScheduledTask -TaskName bandit-ai-watch } catch { "task start failed: $($_.Exception.Message)" }
Start-Sleep -Seconds 10
$running = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match '-File\s+"?C:\\bandit-ai\\watch\.ps1"?\s*$' })
if ($running.Count) { "watcher running again (PID $($running.ProcessId -join ', '))" }
else { 'watcher not running: nobody is logged on, it starts at the next logon' }
EOF
pc-admin run albert "$dir/mouse-idle" apply.ps1
