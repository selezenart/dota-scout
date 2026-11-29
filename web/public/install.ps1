# Captain's Draft Board helper installer for Windows.
#   irm https://captains-board.vercel.app/install.ps1 | iex
# Downloads the latest helper release, checks it against SHA256SUMS, installs it to
# %LOCALAPPDATA%\CaptainsHelper and opens its setup page. Run it again to update.
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}
  $tmp = $null
  $new = $null
  try {
    $base = if ($env:CAPTAINS_HELPER_BASE_URL) { $env:CAPTAINS_HELPER_BASE_URL } else { 'https://github.com/selezenart/dota-scout/releases/latest/download' }
    if ($base -notmatch '^https?://') { throw 'CAPTAINS_HELPER_BASE_URL must start with http:// or https://' }
    if (-not [Environment]::Is64BitOperatingSystem) { throw 'only 64-bit Windows is supported.' }

    $asset = 'captains-helper-windows-x64.exe'
    $dir = Join-Path $env:LOCALAPPDATA 'CaptainsHelper'
    $exe = Join-Path $dir 'captains-helper.exe'
    $new = Join-Path $dir 'captains-helper.new.exe'
    $port = 8765
    if ($env:HELPER_PORT -match '^\d+$') { $port = $env:HELPER_PORT }
    elseif ($env:CAPTAINS_HELPER_PORT -match '^\d+$') { $port = $env:CAPTAINS_HELPER_PORT }
    # Waits up to 5 s until http://127.0.0.1:<port>/status answers ($true) or stops answering ($false).
    function Wait-Status($answering) {
      for ($j = 0; $j -lt 5; $j++) {
        $up = $false
        try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 -Uri "http://127.0.0.1:$port/status" | Out-Null; $up = $true } catch {}
        if ($up -eq $answering) { return $true }
        Start-Sleep -Seconds 1
      }
      return $false
    }
    $tmp = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString())
    New-Item -ItemType Directory -Path $tmp | Out-Null

    Write-Host "Downloading $asset..."
    foreach ($name in @($asset, 'SHA256SUMS')) {
      try { Invoke-WebRequest -UseBasicParsing -Uri "$base/$name" -OutFile (Join-Path $tmp $name) }
      catch { throw "could not download $name." }
    }
    $line = Get-Content (Join-Path $tmp 'SHA256SUMS') | Where-Object { $_ -match "^[0-9a-fA-F]{64}  $([regex]::Escape($asset))$" } | Select-Object -First 1
    if (-not $line) { throw "SHA256SUMS has no entry for $asset." }
    $expected = ($line -split '\s+')[0].ToLowerInvariant()
    $actual = (Get-FileHash -Algorithm SHA256 (Join-Path $tmp $asset)).Hash.ToLowerInvariant()
    if ($actual -ne $expected) { throw "Checksum does not match for $asset. Nothing was installed." }

    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    Copy-Item -Force -ErrorAction Stop (Join-Path $tmp $asset) $new
    if (Test-Path $exe) {
      try { & { $ErrorActionPreference = 'Continue'; & $exe --stop *> $null } 2>$null } catch {}
      Wait-Status $false | Out-Null
    }
    $moved = $false
    for ($i = 0; $i -lt 10; $i++) {
      try { Move-Item -Force -ErrorAction Stop $new $exe; $moved = $true; break } catch { Start-Sleep -Milliseconds 500 }
    }
    if (-not $moved) {
      Remove-Item -Force -ErrorAction SilentlyContinue $new
      throw 'The helper is still running. Close it and run the installer again.'
    }
    Write-Host "Installed to $exe. Opening the setup page..."
    try { Start-Process -FilePath $exe -ArgumentList '--setup' }
    catch { throw "Installed to $exe, but it could not be started: $($_.Exception.Message)" }
    if (-not (Wait-Status $true)) { throw "Installed to $exe, but the helper did not start. Start it with: $exe --setup" }
    Write-Host 'Keep the helper window open while you play, or turn on "Start the helper when I log in" on the setup page.'
  } catch {
    if ($new) { Remove-Item -Force -ErrorAction SilentlyContinue $new }
    Write-Host "Install stopped: $($_.Exception.Message)" -ForegroundColor Red
    $global:LASTEXITCODE = 1
    return
  } finally {
    if ($tmp) { Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue }
  }
}
