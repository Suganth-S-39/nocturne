<#
  Saves a screenshot of the app's window as PNG, even when other windows
  cover it: PrintWindow with PW_RENDERFULLCONTENT captures the window's own
  pixels, WebView2 and WebGL content included. Handy for comparing a style
  with the reference shots without switching windows.

  Usage (while the app is running):
    powershell -File scripts/capture-window.ps1                       # -> nocturne.png here
    powershell -File scripts/capture-window.ps1 -OutFile $env:TEMP\shot.png
#>
param(
  [string]$ProcessName = "nocturne",
  [string]$OutFile = (Join-Path (Get-Location) "nocturne.png")
)

Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class NocturneCapture {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out RECT rect);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
"@
# Physical pixels, so the capture isn't cropped on scaled displays.
[void][NocturneCapture]::SetProcessDPIAware()

$proc = Get-Process -Name $ProcessName -ErrorAction Stop |
  Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $proc) { throw "No window found for $ProcessName" }

$rect = New-Object NocturneCapture+RECT
[void][NocturneCapture]::GetWindowRect($proc.MainWindowHandle, [ref]$rect)
$width = $rect.Right - $rect.Left
$height = $rect.Bottom - $rect.Top

$bitmap = New-Object System.Drawing.Bitmap $width, $height
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$hdc = $graphics.GetHdc()
$PW_RENDERFULLCONTENT = 2
$ok = [NocturneCapture]::PrintWindow($proc.MainWindowHandle, $hdc, $PW_RENDERFULLCONTENT)
$graphics.ReleaseHdc($hdc)
$graphics.Dispose()
$bitmap.Save($OutFile, [System.Drawing.Imaging.ImageFormat]::Png)
$bitmap.Dispose()
if (-not $ok) { Write-Warning "PrintWindow reported failure; the image may be blank." }
"Saved ${width}x${height} -> $OutFile"
