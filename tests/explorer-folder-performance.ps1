param([Parameter(Mandatory)][string]$Folder)
$ErrorActionPreference='Stop'
$folderPath=(Resolve-Path -LiteralPath $Folder).Path
$files=@(Get-ChildItem -LiteralPath $folderPath -File | Where-Object Extension -in '.mp4','.mov')
if (!$files.Count) {throw 'Choose a folder with videos.'}
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class ThumbnailCache {
 [StructLayout(LayoutKind.Sequential)] public struct Size { public int w,h; }
 [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ImageFactory { [PreserveSig] int GetImage(Size size,uint flags,out IntPtr bmp); }
 [DllImport("shell32.dll", CharSet=CharSet.Unicode)] static extern int SHCreateItemFromParsingName(string path,IntPtr ctx,ref Guid iid,[MarshalAs(UnmanagedType.Interface)]out ImageFactory item);
 [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);
 public static bool HasImage(string path) {
   var iid=typeof(ImageFactory).GUID; ImageFactory item;
   if(SHCreateItemFromParsingName(path,IntPtr.Zero,ref iid,out item)<0)return false;
   try {IntPtr bmp; int hr=item.GetImage(new Size{w=96,h=96},0x18,out bmp); // THUMBNAILONLY | INCACHEONLY
        if(bmp!=IntPtr.Zero) DeleteObject(bmp); return hr>=0;}
   finally {Marshal.ReleaseComObject(item);}
 }
}
"@
function CachedCount { @($files|Where-Object {[ThumbnailCache]::HasImage($_.FullName)}).Count }
function ResourceSample {
 Get-CimInstance Win32_Process -Filter "Name='explorer.exe' OR Name='dllhost.exe' OR Name='ffmpeg.exe'" |
 Select-Object ProcessId,Name,UserModeTime,KernelModeTime,WorkingSetSize,ReadTransferCount,WriteTransferCount
}
$shellApp=New-Object -ComObject Shell.Application
foreach($pass in 1,2) {
 $old=@($shellApp.Windows() | ForEach-Object {$_.HWND})
 $cachedBefore=CachedCount
 $resourcesBefore=@(ResourceSample)
 $clock=[Diagnostics.Stopwatch]::StartNew()
 Start-Process explorer.exe -ArgumentList ('/n,"'+$folderPath+'"')
 do {
  Start-Sleep -Milliseconds 100
  $view=$shellApp.Windows() | Where-Object {$_.HWND -notin $old -and $_.Document.Folder.Self.Path -eq $folderPath} | Select-Object -First 1
 } until ($view -or $clock.Elapsed.TotalSeconds -gt 10)
 if(!$view){throw 'New Explorer window did not expose the requested folder.'}
 try {
  $listed=$clock.ElapsedMilliseconds
  $oldMode=$view.Document.CurrentViewMode
  $oldSize=$view.Document.IconSize
  $view.Document.CurrentViewMode=1
  $view.Document.IconSize=96
  do {
   $cachedAfter=CachedCount
   if($cachedAfter -eq $files.Count){break}
   Start-Sleep -Milliseconds 150
  } until($clock.Elapsed.TotalSeconds -ge 20)
  [pscustomobject]@{pass=$pass;folder=$folderPath;files=$files.Count;cachedBefore=$cachedBefore;listedMs=$listed;cachedAfter=$cachedAfter;observedMs=$clock.ElapsedMilliseconds;before=$resourcesBefore;after=@(ResourceSample)}
 } finally {
  if($view.Document.Folder.Self.Path -eq $folderPath){
   $view.Document.CurrentViewMode=$oldMode
   if($oldSize -gt 0){$view.Document.IconSize=$oldSize}
   $view.Quit()
  }
 }
}
