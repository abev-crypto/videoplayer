param([string]$Executable = (Join-Path $PSScriptRoot '..\src-tauri\target\release\frame-review-player.exe'))
$ErrorActionPreference = 'Stop'
$executablePath = (Resolve-Path -LiteralPath $Executable).Path
$userRegistry = [Microsoft.Win32.Registry]::CurrentUser
$classesRegistry = [Microsoft.Win32.Registry]::ClassesRoot
$extensionsSource = Get-Content -LiteralPath (Join-Path $PSScriptRoot '..\src-tauri\src\video_files.rs') -Raw
$supportedArray = [regex]::Match($extensionsSource, '(?s)pub const SUPPORTED_EXTENSIONS[^=]*=\s*&\[(.*?)\];').Groups[1].Value
$extensions = @([regex]::Matches($supportedArray, '"([a-z0-9]+)"') | ForEach-Object { $_.Groups[1].Value })
if ($extensions.Count -eq 0) { throw 'The shared supported video format list could not be read.' }
$provider = '{67A06C3E-2AC9-4E59-9F06-1F1C76B28001}'
$thumbnail = '{E357FCCD-A995-4576-B01F-234630154E96}'

function Read-Tree($root, [string]$path) {
    $key = $root.OpenSubKey($path)
    if ($null -eq $key) { return $null }
    try {
        $values = @($key.GetValueNames() | Sort-Object | ForEach-Object {
            [ordered]@{ name = $_; kind = [int]$key.GetValueKind($_); data = $key.GetValue($_, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames) }
        })
        $children = @($key.GetSubKeyNames() | Sort-Object | ForEach-Object {
            [ordered]@{ name = $_; tree = (Read-Tree $root "$path\$_") }
        })
        return [ordered]@{ values = $values; children = $children }
    } finally { $key.Dispose() }
}
function Write-Tree($root, [string]$path, $tree) {
    $root.DeleteSubKeyTree($path, $false)
    if ($null -eq $tree) { return }
    $key = $root.CreateSubKey($path)
    try { foreach ($value in $tree.values) { $key.SetValue($value.name, $value.data, [Microsoft.Win32.RegistryValueKind]$value.kind) } }
    finally { $key.Dispose() }
    foreach ($child in $tree.children) { Write-Tree $root "$path\$($child.name)" $child.tree }
}
function Read-Value($root, [string]$path, [string]$name = '') {
    $key = $root.OpenSubKey($path)
    if ($null -eq $key) { return $null }
    try {
        if ($key.GetValueNames() -notcontains $name) { return $null }
        return @{ kind = [int]$key.GetValueKind($name); data = $key.GetValue($name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames) }
    } finally { $key.Dispose() }
}
function Restore-Value([string]$path, [string]$name, $value) {
    if ($null -ne $value) {
        $key = $userRegistry.CreateSubKey($path)
        try { $key.SetValue($name, $value.data, [Microsoft.Win32.RegistryValueKind]$value.kind) } finally { $key.Dispose() }
    }
}
function Assert-Equal($actual, $expected, [string]$label) {
    if ((ConvertTo-Json -InputObject $actual -Depth 30 -Compress) -ne (ConvertTo-Json -InputObject $expected -Depth 30 -Compress)) { throw "$label changed unexpectedly." }
}
function Invoke-Integration([string]$argument) {
    $process = Start-Process -FilePath $executablePath -ArgumentList $argument -Wait -PassThru -WindowStyle Hidden
    if ($process.ExitCode -ne 0) { throw "$argument returned exit code $($process.ExitCode)." }
}
$ownedPaths = @('Software\FRAME\Capabilities', 'Software\FRAME\ShellIntegration', "Software\Classes\Applications\$([IO.Path]::GetFileName($executablePath))", "Software\Classes\CLSID\$provider")
$ownedPaths += $extensions | ForEach-Object { "Software\Classes\FRAME.Video.$_" }
$before = @{}; foreach ($path in $ownedPaths) { $before[$path] = Read-Tree $userRegistry $path }
$registeredApp = Read-Value $userRegistry 'Software\RegisteredApplications' 'FRAME'
$choices = @{}; $associations = @{}; $openWith = @{}
foreach ($extension in $extensions) {
    $choices[$extension] = Read-Tree $userRegistry "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.$extension\UserChoice"
    $associations[$extension] = Read-Tree $userRegistry "Software\Classes\.$extension"
    $openWith[$extension] = Read-Value $userRegistry "Software\Classes\.$extension\OpenWithProgids" "FRAME.Video.$extension"
}
try {
    Invoke-Integration '--register-shell'
    Assert-Equal (Read-Value $userRegistry 'Software\RegisteredApplications' 'FRAME').data 'Software\FRAME\Capabilities' 'RegisteredApplications capability path'
    foreach ($extension in $extensions) {
        Assert-Equal (Read-Value $userRegistry 'Software\FRAME\Capabilities\FileAssociations' ".$extension").data "FRAME.Video.$extension" "Capability .$extension"
        Assert-Equal (Read-Value $userRegistry "Software\Classes\FRAME.Video.$extension\shell\open\command").data "`"$executablePath`" `"%1`"" "Quoted command .$extension"
        if ($null -eq (Read-Value $userRegistry "Software\Classes\.$extension\OpenWithProgids" "FRAME.Video.$extension")) { throw "Missing OpenWith .$extension" }
        Assert-Equal (Read-Tree $userRegistry "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.$extension\UserChoice") $choices[$extension] "UserChoice .$extension"
    }
    $engine = (Read-Value $userRegistry 'Software\FRAME\ShellIntegration' 'FfmpegPath').data
    if (-not (Test-Path -LiteralPath $engine -PathType Leaf)) { throw 'The registered FFmpeg path is unavailable.' }
    Write-Output "PASS production CLI: $($extensions.Count) capabilities, OpenWith entries, quoted commands, installed FFmpeg path; UserChoice unchanged."
    Invoke-Integration '--unregister-shell'
    foreach ($extension in $extensions) {
        # Existing FRAME-owned entries are restored below; foreign extension state
        # must already be unchanged by uninstall itself.
        if ($null -eq $openWith[$extension]) {
            Assert-Equal (Read-Tree $userRegistry "Software\Classes\.$extension") $associations[$extension] "Extension/default/provider .$extension"
        }
        Assert-Equal (Read-Tree $userRegistry "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.$extension\UserChoice") $choices[$extension] "Uninstall UserChoice .$extension"
    }
    Write-Output 'PASS production uninstall: existing extension defaults, thumbnail providers and UserChoice preserved.'
} finally {
    Invoke-Integration '--unregister-shell'
    foreach ($path in $ownedPaths) { Write-Tree $userRegistry $path $before[$path] }
    Restore-Value 'Software\RegisteredApplications' 'FRAME' $registeredApp
    foreach ($extension in $extensions) { Restore-Value "Software\Classes\.$extension\OpenWithProgids" "FRAME.Video.$extension" $openWith[$extension] }
    Write-Output 'PASS pre-test FRAME registration state restored.'
}
