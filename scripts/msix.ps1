<#
.SYNOPSIS
  Builds the Microsoft Store package (MSIX) of the Windows app.

.DESCRIPTION
  1. Builds the release daybook.exe (no installer).
  2. Lays out the package: daybook.exe, the manifest from
     apps/desktop/msix/AppxManifest.xml with the values below filled in, and
     the tile and taskbar icons made from src-tauri/icons/icon.png.
  3. Packs it with makeappx (Windows SDK) into
       dist/msix/<version>/Daybook-<version>-x64.msix

  By default it uses the Store identity of "Daybook Calendar" (Partner Center:
  Product management > Product identity) and is left unsigned: upload it to
  Partner Center, which signs it.

  To try a package on this PC first, add -DevCert. It then gets a separate
  test identity (Daybook.Test, "CN=Daybook Test") so it never clashes with
  the Store version, and is signed with a self-signed certificate for that
  name (made once, kept in dist/msix/devcert.pfx). Windows installs it only
  after you trust that certificate once (the script prints the command,
  which needs admin).

.EXAMPLE
  # A test package for this PC
  powershell -ExecutionPolicy Bypass -File scripts/msix.ps1 -DevCert
.EXAMPLE
  # The Store package
  powershell -ExecutionPolicy Bypass -File scripts/msix.ps1
#>
param(
  # The Store identity from Partner Center (Product management > Product identity)
  [string]$IdentityName = 'MadhavRaj.DaybookCalendar',
  [string]$Publisher = 'CN=C8338D7F-B8BD-43ED-BBBA-9255A8389884',
  [string]$PublisherDisplayName = 'Madhav Raj',
  # The name reserved in Partner Center; shown in Start and the Store
  [string]$DisplayName = 'Daybook Calendar',
  [switch]$DevCert,       # sign with a self-signed certificate, to install on this PC
  [switch]$SkipBuild,     # reuse the daybook.exe already built
  [switch]$AllowDirty     # build with uncommitted changes (not for the Store)
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Step($msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }
function Fail($msg) { Write-Host "`nMSIX stopped: $msg" -ForegroundColor Red; exit 1 }
function Run($exe, [string[]]$argList) {
  & $exe @argList
  if ($LASTEXITCODE -ne 0) { Fail "'$(Split-Path -Leaf $exe) $($argList -join ' ')' failed (exit $LASTEXITCODE)." }
}

# ---- checks ----------------------------------------------------------------
$version = (Get-Content apps/desktop/package.json -Raw | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { Fail "version '$version' isn't major.minor.patch." }
$msixVersion = "$version.0"   # MSIX wants four parts; the Store needs the last one to be 0
$store = -not $DevCert
if ($DevCert) {
  # A test package must not take the Store identity: that one is signed by the Store only.
  $IdentityName = 'Daybook.Test'; $Publisher = 'CN=Daybook Test'; $PublisherDisplayName = 'Daybook (test)'; $DisplayName = 'Daybook (test)'
}
$dirty = git status --porcelain --untracked-files=no
if ($store -and $dirty -and -not $AllowDirty) { Fail "there are uncommitted changes. Commit them first so the package matches a commit:`n$dirty" }

$kits = 'C:\Program Files (x86)\Windows Kits\10\bin'
$sdk = Get-ChildItem $kits -Directory -ErrorAction SilentlyContinue | Where-Object { Test-Path (Join-Path $_.FullName 'x64\makeappx.exe') } |
  Sort-Object { [version]$_.Name } | Select-Object -Last 1
if (-not $sdk) { Fail "makeappx.exe not found. Install the Windows SDK (winget install Microsoft.WindowsSDK.10.0.26100)." }
$makeappx = Join-Path $sdk.FullName 'x64\makeappx.exe'
$makepri = Join-Path $sdk.FullName 'x64\makepri.exe'
$signtool = Join-Path $sdk.FullName 'x64\signtool.exe'
Write-Host "  $DisplayName $version (package $msixVersion), $IdentityName, $Publisher"
Write-Host "  Windows SDK $($sdk.Name)"

# ---- 1. daybook.exe ---------------------------------------------------------
$exe = 'apps/desktop/src-tauri/target/release/daybook.exe'
if (-not $SkipBuild) {
  Step 'Building daybook.exe'
  Run 'npm.cmd' @('run', 'tauri', '-w', '@daybook/desktop', '--', 'build', '--no-bundle')
}
if (-not (Test-Path $exe)) { Fail "no $exe" }

# ---- 2. the package layout ---------------------------------------------------
Step 'Laying out the package'
$out = Join-Path $root "dist/msix/$version"
$layout = Join-Path $out 'layout'
if (Test-Path $layout) { Remove-Item -Recurse -Force $layout }
New-Item -ItemType Directory -Force (Join-Path $layout 'Assets') | Out-Null
Copy-Item $exe $layout

$manifest = Get-Content apps/desktop/msix/AppxManifest.xml -Raw
$values = @{ IdentityName = $IdentityName; Publisher = $Publisher; PublisherDisplayName = $PublisherDisplayName; DisplayName = $DisplayName; Version = $msixVersion }
foreach ($k in $values.Keys) { $manifest = $manifest.Replace("{{$k}}", [Security.SecurityElement]::Escape($values[$k])) }
if ($manifest -match '\{\{\w+\}\}') { Fail 'a {{value}} in AppxManifest.xml was not filled in.' }
[IO.File]::WriteAllText((Join-Path $layout 'AppxManifest.xml'), $manifest, (New-Object Text.UTF8Encoding $false))

# Icons, drawn from the 512 px app icon. The "unplated" targetsize ones are what
# the taskbar, Start and Alt+Tab use, without a coloured square behind them.
Add-Type -AssemblyName System.Drawing
$source = [Drawing.Image]::FromFile((Resolve-Path 'apps/desktop/src-tauri/icons/icon.png'))
function Save-Icon([string]$name, [int]$size, [double]$fill = 1.0) {
  $bmp = New-Object Drawing.Bitmap $size, $size
  $g = [Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([Drawing.Color]::Transparent)
  $inner = [int][Math]::Round($size * $fill)
  $offset = [int](($size - $inner) / 2)
  $g.DrawImage($source, $offset, $offset, $inner, $inner)
  $g.Dispose()
  $bmp.Save((Join-Path $layout "Assets\$name"), [Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}
Save-Icon 'StoreLogo.png' 50
Save-Icon 'Square44x44Logo.png' 44
foreach ($s in 16, 24, 32, 48, 256) {
  Save-Icon "Square44x44Logo.targetsize-$s.png" $s
  Save-Icon "Square44x44Logo.targetsize-${s}_altform-unplated.png" $s
}
Save-Icon 'Square71x71Logo.png' 71 0.7
Save-Icon 'Square150x150Logo.png' 150 0.6
$source.Dispose()

# resources.pri tells Windows which icon size is which.
$priconfig = Join-Path $out 'priconfig.xml'
Run $makepri @('createconfig', '/cf', $priconfig, '/dq', 'en-US', '/pv', '10.0.0', '/o')
Run $makepri @('new', '/pr', $layout, '/cf', $priconfig, '/mn', (Join-Path $layout 'AppxManifest.xml'), '/of', (Join-Path $layout 'resources.pri'), '/o')

# ---- 3. pack (and sign for this PC) ------------------------------------------
Step 'Packing'
$msix = Join-Path $out "Daybook-$version-x64.msix"
Run $makeappx @('pack', '/d', $layout, '/p', $msix, '/o')

if ($DevCert) {
  Step 'Signing with a test certificate'
  $pfx = Join-Path $root 'dist/msix/devcert.pfx'
  $cer = Join-Path $root 'dist/msix/devcert.cer'
  $password = 'daybook-test'
  $existing = if (Test-Path $pfx) { (Get-PfxData -FilePath $pfx -Password (ConvertTo-SecureString $password -AsPlainText -Force)).EndEntityCertificates[0] }
  if (-not $existing -or $existing.Subject -ne $Publisher) {
    $cert = New-SelfSignedCertificate -Type Custom -Subject $Publisher -KeyUsage DigitalSignature -FriendlyName 'Daybook MSIX test' `
      -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddYears(2) `
      -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
    Export-PfxCertificate -Cert $cert -FilePath $pfx -Password (ConvertTo-SecureString $password -AsPlainText -Force) | Out-Null
    Export-Certificate -Cert $cert -FilePath $cer | Out-Null
    Remove-Item "Cert:\CurrentUser\My\$($cert.Thumbprint)"
  }
  Run $signtool @('sign', '/fd', 'SHA256', '/a', '/f', $pfx, '/p', $password, $msix)
  Write-Host "`nTo install it on this PC, trust the test certificate once (in an admin PowerShell):" -ForegroundColor Yellow
  Write-Host "  Import-Certificate -FilePath `"$cer`" -CertStoreLocation Cert:\LocalMachine\TrustedPeople"
  Write-Host "Then double-click the .msix, or: Add-AppxPackage `"$msix`""
}

Step 'Built'
Write-Host ("  {0}  ({1:N1} MB)" -f $msix, ((Get-Item $msix).Length / 1MB))
if (-not $DevCert) { Write-Host '  Unsigned: upload this file to Partner Center, which signs it.' }
