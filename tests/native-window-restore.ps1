param([long]$WindowHandle)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class VideotapeRestoreTest {
  [DllImport("user32.dll", SetLastError=true)] public static extern bool PostMessageW(IntPtr hwnd,uint message,UIntPtr wparam,IntPtr lparam);
}
'@
# Use the same system restore command as the window menu/taskbar.
if (-not [VideotapeRestoreTest]::PostMessageW([IntPtr]$WindowHandle,0x0112,[UIntPtr][uint64]0xF120,[IntPtr]::Zero)) {
  throw ('Window restore failed: ' + [Runtime.InteropServices.Marshal]::GetLastWin32Error())
}
