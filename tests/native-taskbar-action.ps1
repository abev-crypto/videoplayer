param([long]$WindowHandle, [int]$ButtonId = 0x4104)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class VideotapeTaskbarTest {
  [DllImport("user32.dll", SetLastError=true)] public static extern bool PostMessageW(IntPtr hwnd,uint message,UIntPtr wparam,IntPtr lparam);
}
'@
# Deliver the exact registered thumbnail-toolbar command without activating HWND.
$parameter = [uint64]((0x1800 -shl 16) -bor $ButtonId)
if (-not [VideotapeTaskbarTest]::PostMessageW([IntPtr]$WindowHandle,0x0111,[UIntPtr]$parameter,[IntPtr]::Zero)) {
  throw ('Taskbar command failed: ' + [Runtime.InteropServices.Marshal]::GetLastWin32Error())
}
