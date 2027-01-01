param(
  [string]$Executable = "src-tauri\target\release\motion-studio.exe",
  [ValidateSet('native-check', 'benchmark-webview', 'check-native-scenes')]
  [string]$Suite = 'native-check'
)
$ErrorActionPreference = "Stop"
$projectRoot = (Resolve-Path -LiteralPath "$PSScriptRoot\..").Path
$application = (Resolve-Path -LiteralPath (Join-Path $projectRoot $Executable)).Path
$profile = Join-Path $projectRoot (".qa\native-test-" + [Guid]::NewGuid().ToString("N"))
$null = New-Item -ItemType Directory -Force -Path $profile
$oldArguments = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
$oldProfile = $env:WEBVIEW2_USER_DATA_FOLDER
try {
  # Instrument only the new local app process. Use a disposable profile and a
  # system-assigned loopback port, independent of installed browser sessions.
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-address=127.0.0.1 --remote-debugging-port=0 --no-first-run --disable-extensions"
  $env:WEBVIEW2_USER_DATA_FOLDER = $profile
  $appProcess = Start-Process -FilePath $application -WorkingDirectory $projectRoot -WindowStyle Hidden -PassThru
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $oldArguments
  $env:WEBVIEW2_USER_DATA_FOLDER = $oldProfile
  for ($i=0; $i -lt 120; $i++) {
    $file = Get-ChildItem -LiteralPath $profile -Filter DevToolsActivePort -Recurse -File -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($file -or $appProcess.HasExited) { break }
    Start-Sleep -Milliseconds 100
  }
  if (-not $file) { throw "The isolated app did not publish a test endpoint" }
  $port = Get-Content -LiteralPath $file.FullName -First 1
  if ($port -notmatch "^[0-9]+$") { throw "Invalid port" }
  node (Join-Path $PSScriptRoot ($Suite + '.mjs')) $port
  if ($LASTEXITCODE -ne 0) { throw "Desktop smoke test failed" }
  if (-not $appProcess.WaitForExit(7500)) { throw "Desktop close button did not exit the app" }
  Write-Output "PASS native exit"
}
finally {
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $oldArguments
  $env:WEBVIEW2_USER_DATA_FOLDER = $oldProfile
  if ($appProcess -and -not $appProcess.HasExited) {
    $null = $appProcess.CloseMainWindow()
    if (-not $appProcess.WaitForExit(2500)) { Stop-Process -InputObject $appProcess -Force }
  }
  $resolved = (Resolve-Path -LiteralPath $profile).Path
  if ($resolved -eq $profile -and $resolved.StartsWith("$projectRoot\.qa\native-test-") -and
      (Split-Path -Path $resolved -Leaf) -match '^native-test-[a-f0-9]{32}$') {
    for ($retry = 0; $retry -lt 5 -and (Test-Path -LiteralPath $resolved); $retry++) {
      Start-Sleep -Milliseconds 250
      Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
}
