$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$snapshot = [Windows.Forms.DataObject]::new()
$copies = [Collections.Generic.List[IDisposable]]::new()
$captured = $false
$restored = $false
$originalFormats = @()
function Send-Result($value) { [Console]::WriteLine(($value | ConvertTo-Json -Compress -Depth 6)) }
function Restore-Clipboard {
  if (-not $captured -or $restored) { return }
  if ($originalFormats.Count -eq 0) { [Windows.Forms.Clipboard]::Clear() }
  else { [Windows.Forms.Clipboard]::SetDataObject($snapshot, $true, 10, 50) }
  $script:restored = $true
}
try {
  $original = [Windows.Forms.Clipboard]::GetDataObject()
  if ($null -ne $original) {
    $originalFormats = @($original.GetFormats($false))
    foreach ($format in $originalFormats) {
      $data = $original.GetData($format, $false)
      if ($null -eq $data) { throw "Cannot safely snapshot clipboard format: $format" }
      if ($data -is [IO.MemoryStream]) { $copy = [IO.MemoryStream]::new($data.ToArray()); $copies.Add($copy) }
      elseif ($data -is [Drawing.Image]) { $copy = $data.Clone(); $copies.Add($copy) }
      elseif ($data -is [ICloneable]) { $copy = $data.Clone() }
      elseif ($data -is [string] -or $data.GetType().IsValueType) { $copy = $data }
      else { throw "Cannot safely snapshot clipboard object type: $($data.GetType().FullName)" }
      $snapshot.SetData($format, $false, $copy)
    }
  }
  $captured = $true
  Send-Result @{ ready = $true; formats = $originalFormats.Count }
  while ($null -ne ($command = [Console]::ReadLine())) {
    if ($command -eq 'inspect') {
      $image = [Windows.Forms.Clipboard]::GetImage()
      if ($null -eq $image) { Send-Result @{ image = $false } }
      else { try {
        $pixel = ([Drawing.Bitmap]$image).GetPixel([int][Math]::Floor($image.Width / 2), [int][Math]::Floor($image.Height / 2))
        Send-Result @{ image = $true; width = $image.Width; height = $image.Height; center = @{ r = $pixel.R; g = $pixel.G; b = $pixel.B; a = $pixel.A } }
      } finally { $image.Dispose() } }
    } elseif ($command -eq 'restore') {
      Restore-Clipboard
      $current = [Windows.Forms.Clipboard]::GetDataObject()
      $formats = if ($null -eq $current) { @() } else { @($current.GetFormats($false)) }
      $missing = @($originalFormats | Where-Object { $_ -notin $formats })
      Send-Result @{ restored = $restored; missing = $missing.Count }
    } elseif ($command -eq 'exit') { break }
  }
} catch {
  Send-Result @{ ready = $false; error = $_.Exception.Message }
} finally {
  Restore-Clipboard
  foreach ($copy in $copies) { $copy.Dispose() }
}
