param([int]$TaskProcessId, [int]$X, [int]$Y, [int]$Width, [int]$Height)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class FrameWindowTest {
  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int width, int height, uint flags);
}
'@
$taskProcess = Get-Process -Id $TaskProcessId
$taskProcess.Refresh()
if ($taskProcess.MainWindowHandle -eq [IntPtr]::Zero) { throw 'The FRAME window is unavailable.' }
if (-not [FrameWindowTest]::SetWindowPos($taskProcess.MainWindowHandle, [IntPtr]::Zero, $X, $Y, $Width, $Height, 0x0014)) {
  throw ('SetWindowPos failed: ' + [Runtime.InteropServices.Marshal]::GetLastWin32Error())
}
