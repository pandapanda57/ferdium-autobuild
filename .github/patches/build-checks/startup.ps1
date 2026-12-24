# Starts the finished Ferdium on the build machine and fails if it does not stay open, shows no
# window process, or does not write its settings file. Uses an empty profile.
# Usage: pwsh -File startup.ps1 <path to Ferdium.exe>
param([Parameter(Mandatory)][string]$Exe)
$ErrorActionPreference = 'Stop'

$settings = Join-Path $env:APPDATA 'Ferdium\config\settings.json'
if (Test-Path $settings) { throw "The profile is not empty: $settings" }

$app = Start-Process -FilePath $Exe -PassThru
$renderers = @()
try {
  # Up to 90 s to start, then 15 s more to see that it stays open
  $deadline = (Get-Date).AddSeconds(90)
  do {
    Start-Sleep -Seconds 3
    if ($app.HasExited) { throw "Ferdium closed during start, exit code $($app.ExitCode)" }
    $renderers = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($app.Id)" |
      Where-Object { $_.CommandLine -match '--type=renderer' })
  } until (($renderers.Count -gt 0 -and (Test-Path $settings)) -or (Get-Date) -gt $deadline)

  if ($renderers.Count -eq 0) { throw 'Ferdium started no window process' }
  if (-not (Test-Path $settings)) { throw 'Ferdium did not write its settings file' }
  Start-Sleep -Seconds 15
  if ($app.HasExited) { throw "Ferdium closed after start, exit code $($app.ExitCode)" }
  "Ferdium started and stayed open ($($renderers.Count) window process(es))"
} finally {
  if (-not $app.HasExited) { & taskkill.exe /PID $app.Id /T /F | Out-Null }
}
exit 0
