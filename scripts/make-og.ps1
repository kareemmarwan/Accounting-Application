Add-Type -AssemblyName System.Drawing
$srcPath = Join-Path (Get-Location) "public\icons\background.png"
$outPath = Join-Path (Get-Location) "public\og-image.png"
$src = [System.Drawing.Image]::FromFile($srcPath)
$w = 1200
$h = 630
$bmp = New-Object System.Drawing.Bitmap($w, $h)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$g.Clear([System.Drawing.Color]::White)
$scale = [Math]::Max($w / $src.Width, $h / $src.Height)
$sw = [int]($src.Width * $scale)
$sh = [int]($src.Height * $scale)
$dx = [int](($w - $sw) / 2)
$dy = [int](($h - $sh) / 2)
$g.DrawImage($src, $dx, $dy, $sw, $sh)
$g.Dispose()
$bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
$src.Dispose()
(Get-Item $outPath).Length
