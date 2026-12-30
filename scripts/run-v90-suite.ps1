param(
  [switch]$Fast,
  [switch]$KeepGoing,
  [string]$Only = "",
  [switch]$SkipStatic,
  [switch]$SkipRegression
)
$ErrorActionPreference = "Stop"
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8
$root = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $root "_logs"
$logPath = Join-Path $logDir "last_run_v90_suite.log"
$chunks = New-Object System.Collections.Generic.List[string]
$failed = $false
$report = ""
try {
  Push-Location $root
  New-Item -ItemType Directory -Force -Path $logDir | Out-Null
  if (-not $SkipStatic) {
    $rChk = @(& npm run check 2>&1)
    $cChk = $LASTEXITCODE
    $chunks.Add("===== npm run check (exit=$cChk) =====`n" + ($rChk -join "`n"))
    if ($cChk -ne 0) { throw "npm run check FAIL (exit=$cChk)" }
  }
  $suiteArgs = @("tests/stage_v90_all_rounds_suite.mjs")
  if ($Fast) { $suiteArgs += "--fast" }
  if ($KeepGoing) { $suiteArgs += "--keep-going" }
  if ($Only) { $suiteArgs += "--only=$Only" }
  $rSuite = @(& node @suiteArgs 2>&1)
  $cSuite = $LASTEXITCODE
  $chunks.Add("===== v90 suite (exit=$cSuite) =====`n" + ($rSuite -join "`n"))
  if ($cSuite -ne 0) { throw "v90 suite FAIL (exit=$cSuite)" }
  if (-not $SkipRegression) {
    $rReg = @(& npm run test:qbank:fast 2>&1)
    $cReg = $LASTEXITCODE
    $chunks.Add("===== test:qbank:fast (exit=$cReg) =====`n" + ($rReg -join "`n"))
    if ($cReg -ne 0) { throw "test:qbank:fast FAIL (exit=$cReg)" }
  }
  $sumLine = (@($rSuite | Where-Object { "$_" -match "V90_SUITE_SUMMARY" } | Select-Object -Last 1)) -join ""
  $report = "=== V90 SUITE: PASS ===`n$sumLine`nLog goc: _logs\last_run_v90_suite.log"
} catch {
  $failed = $true
  $report = "=== V90 SUITE: FAIL ===`n" + $_.Exception.Message + "`nLog goc: _logs\last_run_v90_suite.log"
} finally {
  try { [System.IO.File]::WriteAllText($logPath, ($chunks -join "`n`n"), $utf8) } catch {}
  try { Pop-Location } catch {}
  try { Set-Clipboard -Value $report } catch {}
  Write-Host "`n$report" -ForegroundColor $(if ($failed) { "Red" } else { "Cyan" })
}
