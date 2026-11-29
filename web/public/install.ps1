# Captain's Draft Board helper installer for Windows.
#   irm https://captains-board.vercel.app/install.ps1 | iex
# Downloads the latest helper release, checks it against SHA256SUMS, installs it to
# %LOCALAPPDATA%\CaptainsHelper and opens its setup page. Run it again to update.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
function Fail($message) { Write-Host "Install stopped: $message" -ForegroundColor Red; exit 1 }

$base = if ($env:CAPTAINS_HELPER_BASE_URL) { $env:CAPTAINS_HELPER_BASE_URL } else { 'https://github.com/selezenart/dota-scout/releases/latest/download' }
if ($base -notmatch '^https?://') { Fail 'CAPTAINS_HELPER_BASE_URL must start with http:// or https://' }
if (-not [Environment]::Is64BitOperatingSystem) { Fail 'only 64-bit Windows is supported.' }

$asset = 'captains-helper-windows-x64.exe'
$dir = Join-Path $env:LOCALAPPDATA 'CaptainsHelper'
$exe = Join-Path $dir 'captains-helper.exe'
$tmp = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
  Write-Host "Downloading $asset..."
  Invoke-WebRequest -UseBasicParsing -Uri "$base/$asset" -OutFile (Join-Path $tmp $asset)
  Invoke-WebRequest -UseBasicParsing -Uri "$base/SHA256SUMS" -OutFile (Join-Path $tmp 'SHA256SUMS')
  $line = Get-Content (Join-Path $tmp 'SHA256SUMS') | Where-Object { $_ -match "^[0-9a-fA-F]{64}  $([regex]::Escape($asset))$" } | Select-Object -First 1
  if (-not $line) { Fail "SHA256SUMS has no entry for $asset." }
  $expected = ($line -split '\s+')[0].ToLowerInvariant()
  $actual = (Get-FileHash -Algorithm SHA256 (Join-Path $tmp $asset)).Hash.ToLowerInvariant()
  if ($actual -ne $expected) { Fail "Checksum does not match for $asset. Nothing was installed." }
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  Copy-Item -Force (Join-Path $tmp $asset) (Join-Path $dir 'captains-helper.new.exe')
  if (Test-Path $exe) { & $exe --stop *> $null; Start-Sleep -Milliseconds 500 }
  Move-Item -Force (Join-Path $dir 'captains-helper.new.exe') $exe
  Write-Host "Installed to $exe. Opening the setup page..."
  Start-Process -FilePath $exe -ArgumentList '--setup'
  Write-Host 'Keep the helper window open while you play, or turn on "Start the helper when I log in" on the setup page.'
} finally {
  Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}
