param([string]$Installer = (Join-Path $PSScriptRoot '..\release\windows\FRAME-Explorer-Thumbnails-1.0.0-x64-setup.exe'))
$ErrorActionPreference = 'Stop'
$installerFile = Get-Item -LiteralPath $Installer
$componentSource = Get-Content -LiteralPath (Join-Path $PSScriptRoot '..\windows-thumbnail\src\lib.rs') -Raw
$registrationSource = Get-Content -LiteralPath (Join-Path $PSScriptRoot '..\src-tauri\src\shell_integration.rs') -Raw
$clsid = [regex]::Match($componentSource, 'pub const CLSID_TEXT: &str = "([^"]+)"').Groups[1].Value
$owner = [regex]::Match($registrationSource, 'const OWNER: &str = "([^"]+)"').Groups[1].Value
if (-not $clsid -or -not $owner) { throw 'The component identity/ownership contract could not be read.' }
$machine = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
$classPath = "Software\Classes\CLSID\$clsid"
$target = Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'FRAME\Explorer'
$existingOwner = $null; $existingDll = $null; $classExists = $false
$uninstallExists = $false; $uninstallOwner = $null; $uninstallLocation = $null
try {
    $key = $machine.OpenSubKey($classPath)
    if ($null -ne $key) {
        $classExists = $true
        try {
            $existingOwner = $key.GetValue('FRAME.Owner')
            $server = $key.OpenSubKey('InprocServer32')
            if ($null -ne $server) { try { $existingDll = $server.GetValue('') } finally { $server.Dispose() } }
        } finally { $key.Dispose() }
    }
    $metadata = $machine.OpenSubKey('Software\Microsoft\Windows\CurrentVersion\Uninstall\FRAME.ExplorerThumbnails')
    if ($null -ne $metadata) {
        $uninstallExists = $true
        try { $uninstallOwner = $metadata.GetValue('FRAME.Owner'); $uninstallLocation = $metadata.GetValue('InstallLocation') }
        finally { $metadata.Dispose() }
    }
} finally { $machine.Dispose() }
$decoder = Get-Command ffmpeg.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
[ordered]@{
    installer = $installerFile.FullName
    installerBytes = $installerFile.Length
    sha256 = (Get-FileHash -LiteralPath $installerFile.FullName -Algorithm SHA256).Hash
    signature = (Get-AuthenticodeSignature -LiteralPath $installerFile.FullName).Status.ToString()
    requiresWindowsAdministratorConfirmation = $true
    targetDirectory = $target
    machineClassKey = "HKLM64\$classPath"
    expectedOwner = $owner
    classAlreadyExists = $classExists
    existingOwner = $existingOwner
    existingDll = $existingDll
    safeClassOwnership = (-not $classExists -or ($existingOwner -eq $owner -and (-not $existingDll -or $existingDll -eq (Join-Path $target 'frame_thumbnail_provider.dll'))))
    uninstallEntryAlreadyExists = $uninstallExists
    safeUninstallOwnership = (-not $uninstallExists -or ($uninstallOwner -eq $owner -and $uninstallLocation -eq $target))
    ffmpegOnCurrentPath = $decoder
    msvcRuntimePresent = (Test-Path -LiteralPath (Join-Path $env:WINDIR 'System32\VCRUNTIME140.dll') -PathType Leaf)
    changesFileAssociations = $false
    changesUserChoice = $false
    changesExistingProviders = $false
    disablesIsolation = $false
    restartsExplorer = $false
    note = 'Read-only preflight. No installer, elevation or registry mutation was performed.'
} | ConvertTo-Json -Depth 4
