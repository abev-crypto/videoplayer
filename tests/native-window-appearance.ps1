param([int]$TaskProcessId)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;
public static class VideotapeAppearanceTest {
  public delegate bool EnumProc(IntPtr hwnd, IntPtr parameter);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc callback, IntPtr parameter);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint id);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int count);
  [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW")] public static extern IntPtr GetWindowLongPtr(IntPtr hwnd,int index);
  [DllImport("user32.dll")] public static extern bool GetLayeredWindowAttributes(IntPtr hwnd,out uint key,out byte alpha,out uint flags);
  public static List<object> Read(uint processId) {
    var rows=new List<object>();
    EnumWindows((hwnd,parameter)=>{
      uint owner; GetWindowThreadProcessId(hwnd,out owner);if(owner!=processId)return true;
      var text=new StringBuilder(512);GetWindowText(hwnd,text,512);if(text.Length==0)return true;
      uint key,flags;byte alpha;var layered=GetLayeredWindowAttributes(hwnd,out key,out alpha,out flags);
      rows.Add(new{handle=hwnd.ToInt64(),title=text.ToString(),style=GetWindowLongPtr(hwnd,-20).ToInt64(),layered,alpha=layered?(int)alpha:255,flags});
      return true;
    },IntPtr.Zero);
    return rows;
  }
}
'@
$rows = [VideotapeAppearanceTest]::Read([uint32]$TaskProcessId)
ConvertTo-Json -InputObject @($rows.ToArray()) -Compress
