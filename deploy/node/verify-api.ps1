# Cakra Guard - verifikasi koneksi backend Node.js dari Windows.
# Pemakaian:
#   powershell -ExecutionPolicy Bypass -File deploy\node\verify-api.ps1
#   powershell -ExecutionPolicy Bypass -File deploy\node\verify-api.ps1 -Local http://127.0.0.1:3001 -Public https://app.teamcakra.com
param(
  [string]$Local = "http://127.0.0.1:3001",
  [string]$Public = "https://app.teamcakra.com"
)

$ErrorActionPreference = "Continue"
$script:Failed = $false

function Get-ResponseInfo {
  param([string]$Url, [string]$Method = "GET")

  try {
    $response = Invoke-WebRequest -UseBasicParsing -Uri $Url -Method $Method -TimeoutSec 15 -ErrorAction Stop
    return @{
      Status = [int]$response.StatusCode
      Type = [string]$response.Headers["Content-Type"]
      Runtime = [string]$response.Headers["X-Cakra-Runtime"]
      Body = [string]$response.Content
    }
  } catch {
    $response = $_.Exception.Response
    if ($null -eq $response) {
      return @{ Status = 0; Type = ""; Runtime = ""; Body = $_.Exception.Message }
    }
    $reader = New-Object System.IO.StreamReader($response.GetResponseStream())
    $body = $reader.ReadToEnd()
    return @{
      Status = [int]$response.StatusCode
      Type = [string]$response.Headers["Content-Type"]
      Runtime = [string]$response.Headers["X-Cakra-Runtime"]
      Body = $body
    }
  }
}

function Test-Health {
  param([string]$Base, [string]$Label)
  $info = Get-ResponseInfo -Url "$Base/api/health"
  $snippet = if ($info.Body.Length -gt 300) { $info.Body.Substring(0, 300) } else { $info.Body }

  Write-Host "------------------------------------------------------------"
  Write-Host "[$Label] $Base/api/health"
  Write-Host "  status       : $($info.Status)"
  Write-Host "  content-type : $($info.Type)"
  Write-Host "  runtime      : $(if ($info.Runtime) { $info.Runtime } else { '<tidak ada>' })"
  Write-Host "  body         : $snippet"

  if ($info.Status -ne 200 -or $info.Type -notmatch "application/json") {
    Write-Host "  HASIL        : GAGAL (harus 200 application/json)" -ForegroundColor Red
    $script:Failed = $true
  } elseif ($info.Body -notmatch "cakra-guard-node") {
    Write-Host "  HASIL        : GAGAL (bukan proses Node yang benar)" -ForegroundColor Red
    $script:Failed = $true
  } else {
    Write-Host "  HASIL        : OK" -ForegroundColor Green
  }
}

function Test-IncidentRoute {
  param([string]$Base)
  $info = Get-ResponseInfo -Url "$Base/api/incidents/1"

  Write-Host "------------------------------------------------------------"
  Write-Host "[public] $Base/api/incidents/1"
  Write-Host "  status       : $($info.Status)"
  Write-Host "  content-type : $($info.Type)"

  if ($info.Status -eq 401 -and $info.Type -match "application/json") {
    Write-Host "  HASIL        : OK (route baru tersedia, butuh login)" -ForegroundColor Green
  } elseif ($info.Status -eq 200 -and $info.Type -match "text/html") {
    Write-Host "  HASIL        : GAGAL (route belum ada / masih kode lama)" -ForegroundColor Red
    $script:Failed = $true
  } else {
    Write-Host "  HASIL        : PERIKSA (harapan: 401 application/json)" -ForegroundColor Yellow
    $script:Failed = $true
  }
}

Write-Host "Cakra Guard API verification"
Write-Host "  local  : $Local"
Write-Host "  public : $Public"

Test-Health -Base $Local -Label "local"
Test-Health -Base $Public -Label "public"
Test-IncidentRoute -Base $Public

Write-Host "------------------------------------------------------------"
if ($script:Failed) {
  Write-Host "ADA PEMERIKSAAN YANG GAGAL - lihat detail di atas" -ForegroundColor Red
  exit 1
}

Write-Host "SEMUA PEMERIKSAAN LULUS" -ForegroundColor Green
exit 0
