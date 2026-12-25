# Starts the finished Ferdium with dangerous start switches. It must show a message instead, open no
# remote-control port and start no window process. With the installer's own switch it must start.
# Uses an empty profile per start; run on a machine where Ferdium is not running.
# Usage: pwsh -File switches.ps1 <path to Ferdium.exe>
param([Parameter(Mandatory)][string]$Exe, [int]$Port = 9333)
$ErrorActionPreference = 'Stop'

$work = Join-Path ([IO.Path]::GetTempPath()) "ferdium-switches-$PID"
$failed = 0
$number = 0
$lastMessage = ''

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes

function Test-Port {
  $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
  @($listeners | Where-Object { $_.Port -eq $Port }).Count -gt 0
}

# The text of the program's message window ('' without one)
function Get-Message($App) {
  if ($App.MainWindowHandle -eq [IntPtr]::Zero) { return '' }
  try {
    $window = [Windows.Automation.AutomationElement]::FromHandle($App.MainWindowHandle)
    if ($window.Current.ClassName -ne '#32770') { return '' }
    $parts = $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
    (@($parts | ForEach-Object { $_.Current.Name }) | Where-Object { $_ }) -join ' | '
  } catch { '' }
}

function Start-Ferdium([string]$Arguments) {
  $script:number++
  $env:FERDIUM_APPDATA_DIR = Join-Path $work "profile$script:number"
  New-Item -ItemType Directory -Force $env:FERDIUM_APPDATA_DIR | Out-Null
  Start-Process -FilePath $Exe -ArgumentList $Arguments -PassThru
}

# What happens first: a message window of the program, a window process, or an open port
function Get-Outcome($App, [int]$Seconds) {
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    if (Test-Port) { return 'port' }
    $App.Refresh()
    if ($App.HasExited) { return "ended ($($App.ExitCode))" }
    $message = Get-Message $App
    if ($message -match 'Ferdium did not start') { $script:lastMessage = $message; return 'message' }
    if ($message -match 'JavaScript error') { return "error: $message" }
    $children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($App.Id)" | Where-Object { $_.CommandLine -match '--type=renderer' })
    if ($children.Count -gt 0) { return 'started' }
    Start-Sleep -Milliseconds 300
  }
  'nothing'
}

if (Test-Port) { throw "Port $port is already in use on this machine" }
$tests = @(
  @("--remote-debugging-port=$port", 'message'),
  @("/remote-debugging-port=$port", 'message'),
  @("-Remote-Debugging-Port=$port", 'message'),
  @("--updated --remote-debugging-port=$port", 'message'),
  @("--remote-debugging-pipe", 'message'),
  @('--no-sandbox', 'message'),
  @('--proxy-server=127.0.0.1:1', 'message'),
  @('--updated', 'started')
)
try {
  foreach ($test in $tests) {
    $app = Start-Ferdium $test[0]
    try {
      $outcome = Get-Outcome $app 90
      # A refused start must also stay without port and window process while the message is open
      if ($outcome -eq 'message') {
        Start-Sleep -Seconds 1
        $later = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($app.Id)" | Where-Object { $_.CommandLine -match '--type=' })
        if ((Test-Port) -or $later.Count -gt 0) { $outcome = 'message, but Chrome started too' }
      }
      $ok = $outcome -eq $test[1]
      if (-not $ok) { $failed++ }
      "$(if ($ok) { 'ok   ' } else { 'FAIL ' })$($test[0]): $outcome$(if (-not $ok) { ", wanted $($test[1])" })"
    } finally {
      if (-not $app.HasExited) { & taskkill.exe /PID $app.Id /T /F | Out-Null }
      $app.WaitForExit(5000) | Out-Null
    }
  }
} finally {
  Remove-Item Env:\FERDIUM_APPDATA_DIR -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 500
  Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
}
if ($failed -gt 0) { throw "$failed of $($tests.Count) start switch checks failed" }
"$($tests.Count) start switch checks passed. The message: $lastMessage"
exit 0
