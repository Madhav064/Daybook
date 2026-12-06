<#
.SYNOPSIS
  Builds the Windows installer and the Android APK from the current commit and
  puts both in a draft GitHub release.

.DESCRIPTION
  1. Checks that every app has the same version (apps/desktop/package.json is
     the source) and that the working tree has no uncommitted changes.
  2. Builds the Windows installer (Tauri, NSIS).
  3. Builds the Android APK (expo prebuild + gradle), signed with the release
     key named in ~/.gradle/gradle.properties (DAYBOOK_UPLOAD_*), and checks
     that it is not signed with the public debug key.
  4. Copies both to dist/release/<version>/ as
       Daybook-<version>-windows-x64-setup.exe
       Daybook-<version>-android.apk
  5. Creates a DRAFT release v<version> with both files, using the notes in
     docs/releases/v<version>.md. Nothing is public until you press Publish
     on GitHub (or run: gh release edit v<version> --draft=false).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts/release.ps1
  powershell -ExecutionPolicy Bypass -File scripts/release.ps1 -NoRelease   # build only
#>
param(
  [switch]$NoRelease,     # build the files but don't create the GitHub release
  [switch]$SkipDesktop,   # reuse an installer already in dist/release/<version>/
  [switch]$SkipAndroid,   # reuse an APK already in dist/release/<version>/
  [switch]$AllowDirty     # build even with uncommitted changes (not for real releases)
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Step($msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }
function Fail($msg) { Write-Host "`nRelease stopped: $msg" -ForegroundColor Red; exit 1 }
# Native tools write progress to stderr; in Windows PowerShell that must not stop the script.
function Quiet([scriptblock]$block) {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { & $block } finally { $ErrorActionPreference = $prev }
}
function Run($exe, [string[]]$argList) {
  & $exe @argList
  if ($LASTEXITCODE -ne 0) { Fail "'$exe $($argList -join ' ')' failed (exit $LASTEXITCODE)." }
}

# ---- 1. versions and a clean tree ------------------------------------------
Step 'Checking versions'
$version = (Get-Content apps/desktop/package.json -Raw | ConvertFrom-Json).version
$found = [ordered]@{
  'apps/desktop/package.json'              = $version
  'apps/desktop/src-tauri/tauri.conf.json' = (Get-Content apps/desktop/src-tauri/tauri.conf.json -Raw | ConvertFrom-Json).version
  'apps/desktop/src-tauri/Cargo.toml'      = ([regex]::Match((Get-Content apps/desktop/src-tauri/Cargo.toml -Raw), '(?m)^version\s*=\s*"([^"]+)"')).Groups[1].Value
  'apps/mobile/app.json'                   = (Get-Content apps/mobile/app.json -Raw | ConvertFrom-Json).expo.version
  'apps/mobile/package.json'               = (Get-Content apps/mobile/package.json -Raw | ConvertFrom-Json).version
}
$found.GetEnumerator() | ForEach-Object { Write-Host ("  {0,-42} {1}" -f $_.Key, $_.Value) }
if (@($found.Values | Select-Object -Unique).Count -ne 1) { Fail 'the versions above differ. Set them all to the same value.' }
$versionCode = (Get-Content apps/mobile/app.json -Raw | ConvertFrom-Json).expo.android.versionCode
Write-Host "  Android versionCode                        $versionCode (must be higher than the last release's)"

$dirty = git status --porcelain --untracked-files=no
if ($dirty -and -not $AllowDirty) { Fail "there are uncommitted changes. Commit them first so the release matches a commit:`n$dirty" }
$commit = (git rev-parse HEAD).Trim()
Write-Host "  Commit $commit"

$out = Join-Path $root "dist/release/$version"
New-Item -ItemType Directory -Force $out | Out-Null
$exeOut = Join-Path $out "Daybook-$version-windows-x64-setup.exe"
$apkOut = Join-Path $out "Daybook-$version-android.apk"

# ---- 2. Windows installer --------------------------------------------------
if (-not $SkipDesktop) {
  Step 'Building the Windows installer'
  Run 'npm.cmd' @('run', 'tauri', '-w', '@daybook/desktop', '--', 'build')
  $nsis = "apps/desktop/src-tauri/target/release/bundle/nsis/Daybook_${version}_x64-setup.exe"
  if (-not (Test-Path $nsis)) { Fail "the installer was not found at $nsis" }
  Copy-Item $nsis $exeOut -Force
}
if (-not (Test-Path $exeOut)) { Fail "no installer at $exeOut" }

# ---- 3. Android APK --------------------------------------------------------
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } elseif ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
if (-not (Test-Path $sdk)) { Fail "Android SDK not found (looked in $sdk). Set ANDROID_HOME." }
$env:ANDROID_HOME = $sdk
$buildTools = Get-ChildItem (Join-Path $sdk 'build-tools') -Directory | Sort-Object { [version]($_.Name -replace '[^0-9.].*$', '') } | Select-Object -Last 1
$apksigner = Join-Path $buildTools.FullName 'apksigner.bat'

if (-not $SkipAndroid) {
  Step 'Building the Android APK'
  $props = Join-Path $env:USERPROFILE '.gradle\gradle.properties'
  $hasKey = $env:DAYBOOK_UPLOAD_STORE_FILE -or ((Test-Path $props) -and (Select-String -Path $props -Pattern '^DAYBOOK_UPLOAD_STORE_FILE=' -Quiet))
  if (-not $hasKey) { Fail "no release signing key. Put DAYBOOK_UPLOAD_* in $props (see apps/mobile/plugins/withReleaseSigning.js)." }

  # Build in a fresh copy of this exact commit at a short path. That makes sure
  # the APK matches the commit, and keeps the native (C++) build under the
  # Windows 260-character path limit, which a deep folder such as a git
  # worktree goes over.
  $build = Join-Path $env:USERPROFILE '.daybook-build'
  if (Test-Path $build) { Remove-Item -Recurse -Force $build }
  Run 'git' @('clone', '--quiet', '--no-checkout', $root, $build)
  Run 'git' @('-C', $build, 'checkout', '--quiet', '--detach', $commit)
  Push-Location (Join-Path $build 'apps\mobile')
  try {
    $env:CI = '1'
    Run 'npm.cmd' @('ci', '--no-audit', '--no-fund')
    Run 'npx.cmd' @('expo', 'prebuild', '--platform', 'android', '--clean', '--no-install')
    # Use the newest CMake in the SDK: the default 3.22 ships a ninja that
    # can't handle the long object paths of the React Native C++ build.
    $cmake = Get-ChildItem (Join-Path $sdk 'cmake') -Directory -ErrorAction SilentlyContinue |
      Sort-Object { [version]($_.Name -replace '[^0-9.].*$', '') } | Select-Object -Last 1
    $local = @("sdk.dir=$($sdk -replace '\\', '/')")
    if ($cmake) { $local += "cmake.dir=$($cmake.FullName -replace '\\', '/')"; Write-Host "  CMake $($cmake.Name)" }
    Set-Content -Path android/local.properties -Value $local -Encoding ascii
    Push-Location android
    try {
      # 64-bit phones only (arm64), like earlier releases: a smaller download.
      Run '.\gradlew.bat' @('assembleRelease', '-PreactNativeArchitectures=arm64-v8a', '--no-daemon')
    } finally { Pop-Location }
  } finally {
    Pop-Location
    Remove-Item Env:CI -ErrorAction SilentlyContinue
  }
  Copy-Item (Join-Path $build 'apps\mobile\android\app\build\outputs\apk\release\app-release.apk') $apkOut -Force
  Quiet { Remove-Item -Recurse -Force $build -ErrorAction SilentlyContinue }
}
if (-not (Test-Path $apkOut)) { Fail "no APK at $apkOut" }

Step 'Checking the APK signature'
$certs = Quiet { & $apksigner verify --print-certs $apkOut 2>&1 | Out-String }
if ($LASTEXITCODE -ne 0) { Fail "apksigner could not verify the APK:`n$certs" }
Write-Host ($certs.Trim() -split "`n" | Where-Object { $_ -match 'DN:|SHA-256' } | Out-String).Trim()
if ($certs -match 'CN=Android Debug') { Fail 'the APK is signed with the public debug key. Check DAYBOOK_UPLOAD_* in ~/.gradle/gradle.properties.' }

Step 'Built'
Get-ChildItem $out | ForEach-Object { Write-Host ("  {0}  ({1:N1} MB)" -f $_.FullName, ($_.Length / 1MB)) }

# ---- 4. draft GitHub release -----------------------------------------------
if ($NoRelease) { Write-Host "`nSkipped the GitHub release (-NoRelease)."; exit 0 }
Step "Creating draft release v$version"
$notes = "docs/releases/v$version.md"
if (-not (Test-Path $notes)) { Fail "write the release notes in $notes first." }
Quiet { & gh release view "v$version" *> $null }
if ($LASTEXITCODE -eq 0) { Fail "a release v$version already exists. Delete the draft or upload with: gh release upload v$version <files> --clobber" }
Run 'gh' @('release', 'create', "v$version", '--draft', '--title', "Daybook $version", '--notes-file', $notes, '--target', $commit, $exeOut, $apkOut)
Write-Host "`nDraft created. Check it on GitHub, then press Publish (or: gh release edit v$version --draft=false)." -ForegroundColor Green
