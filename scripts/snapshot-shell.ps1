param(
    [Parameter(Mandatory=$true)][string]$Output,
    [string]$CompareWith,
    [switch]$AllowFrameForUnclaimed
)
$ErrorActionPreference = 'Stop'
$source = Get-Content -LiteralPath (Join-Path $PSScriptRoot '..\src-tauri\src\video_files.rs') -Raw
$array = [regex]::Match($source, '(?s)pub const SUPPORTED_EXTENSIONS[^=]*=\s*&\[(.*?)\];').Groups[1].Value
$extensions = @([regex]::Matches($array, '"([a-z0-9]+)"') | ForEach-Object { $_.Groups[1].Value })
if ($extensions.Count -eq 0) { throw 'The supported format list is unavailable.' }
Add-Type -TypeDefinition @'
using System.Text;using System.Runtime.InteropServices;
public static class FrameSnapshotAssociation {
[DllImport("shlwapi.dll",CharSet=CharSet.Unicode)] static extern int AssocQueryString(uint flags,uint kind,string association,string extra,StringBuilder output,ref uint length);
public static string Provider(string ext){var output=new StringBuilder(1024);uint n=1024;return AssocQueryString(0,16,ext,"{E357FCCD-A995-4576-B01F-234630154E96}",output,ref n)>=0?output.ToString():null;}
}
'@
function Read-Values([string]$path) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($path)
    if ($null -eq $key) { return $null }
    try { return ,@($key.GetValueNames() | Sort-Object | ForEach-Object { [ordered]@{ name=$_; kind=[int]$key.GetValueKind($_); data=$key.GetValue($_,$null,[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames) } }) }
    finally { $key.Dispose() }
}
function Read-Default([string]$extension) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("Software\Classes\$extension")
    if ($null -eq $key) { return $null }
    try { return $key.GetValue('',$null,[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames) }
    finally { $key.Dispose() }
}
$rows = @($extensions | ForEach-Object {
    $extension = ".$_"
    [ordered]@{ extension=$extension; userChoice=(Read-Values "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\$extension\UserChoice"); userDefault=(Read-Default $extension); thumbnailProvider=[FrameSnapshotAssociation]::Provider($extension) }
})
$rows | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $Output -Encoding UTF8
if ($CompareWith) {
    $before = Get-Content -LiteralPath $CompareWith -Raw | ConvertFrom-Json
    $current = Get-Content -LiteralPath $Output -Raw | ConvertFrom-Json
    foreach ($row in $current) {
        $old = $before | Where-Object {$_.extension -eq $row.extension} | Select-Object -First 1
        if ($null -eq $old) { throw "Missing baseline $($row.extension)" }
        foreach ($field in 'userChoice','userDefault') {
            if ((ConvertTo-Json -InputObject $old.$field -Depth 15 -Compress) -ne (ConvertTo-Json -InputObject $row.$field -Depth 15 -Compress)) { throw "$($row.extension) $field changed." }
        }
        $allowed = $AllowFrameForUnclaimed -and -not $old.thumbnailProvider -and $row.thumbnailProvider -eq '{67A06C3E-2AC9-4E59-9F06-1F1C76B28001}'
        if ($old.thumbnailProvider -ne $row.thumbnailProvider -and -not $allowed) { throw "$($row.extension) existing thumbnail provider changed." }
    }
    Write-Output "PASS $($rows.Count) UserChoice/default snapshots and existing thumbnail providers preserved."
} else { Write-Output "Saved $($rows.Count) current association snapshots without changes." }
