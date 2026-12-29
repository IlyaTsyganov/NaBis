$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$out = $PSScriptRoot
$fontDir = Join-Path (Split-Path $out -Parent) 'web\fonts\Manrope.ttf'
$family = New-Object Drawing.Text.PrivateFontCollection
$family.AddFontFile($fontDir)
function Export-BrandMark([int]$width,[int]$height,[string]$name) {
    $image = New-Object Drawing.Bitmap($width,$height)
    $g = [Drawing.Graphics]::FromImage($image)
    $g.SmoothingMode = 'AntiAlias'
    $g.TextRenderingHint = 'AntiAliasGridFit'
    $g.Clear([Drawing.Color]::FromArgb(17,17,20))
    $banner = $width -gt $height
    $scale = $height / 52.0
    if ($banner) { $scale = 2.0 }
    $x = if ($banner) { 14 } else { $width/2 - 21*$scale }
    $g.TranslateTransform([float]$x,[float]($height/2 - 18*$scale))
    $g.ScaleTransform([float]$scale,[float]$scale)
    $svg = [xml](Get-Content -Raw -Encoding UTF8 (Join-Path (Split-Path $out -Parent) 'web\logo.svg'))
    $color = [Drawing.ColorTranslator]::FromHtml($svg.svg.path.stroke)
    $stroke = New-Object Drawing.Pen($color,[float]$svg.svg.path.'stroke-width')
    $stroke.StartCap = $stroke.EndCap = 'Round'
    $x = $y = 0
    foreach ($m in [regex]::Matches($svg.svg.path.d,'([Mm])(-?\d+) ?(-?\d+)v(\d+)')) {
        $x += [int]$m.Groups[2].Value
        $y += [int]$m.Groups[3].Value
        $end = $y + [int]$m.Groups[4].Value
        $g.DrawLine($stroke,[float]($x+3.5-$y*.194),[float]$y,[float]($x+3.5-$end*.194),[float]$end)
        $y = $end
    }
    $g.ResetTransform()
    if ($banner) {
        $font = New-Object Drawing.Font($family.Families[0],52,[Drawing.FontStyle]::Bold,[Drawing.GraphicsUnit]::Pixel)
        $g.DrawString('на бис',$font,[Drawing.Brushes]::White,100,52)
    }
    $image.Save((Join-Path $out $name),[Drawing.Imaging.ImageFormat]::Png)
    $stroke.Dispose()
    $g.Dispose()
    $image.Dispose()
}
Export-BrandMark 1024 1024 'icon.png'
Export-BrandMark 320 180 'banner.png'
Export-BrandMark 256 256 'app.png'
$png = [IO.File]::ReadAllBytes((Join-Path $out 'app.png'))
$ico = [IO.BinaryWriter]::new([IO.File]::Create((Join-Path $out 'app.ico')))
$ico.Write([byte[]](0,0,1,0,1,0,0,0,0,0,1,0,32,0))
$ico.Write([int]$png.Length)
$ico.Write([int]22)
$ico.Write([byte[]]$png)
$ico.Close()
