param(
  [string]$ArtworkPath = (Join-Path $PSScriptRoot 'source\autumn-reader-editorial-artwork.png'),
  [string]$OutputDirectory = $PSScriptRoot
)

Add-Type -AssemblyName System.Drawing
$locales = @{
  'es' = 'Un espacio para cada lectura'
  'en' = 'A quieter place to read'
  'it' = 'Uno spazio tutto tuo per leggere'
  'fr' = 'Un lieu pour vos lectures'
}
$source = [System.Drawing.Image]::FromFile($ArtworkPath)
try {
  foreach ($locale in $locales.Keys) {
    $bitmap = [System.Drawing.Bitmap]::new(1024, 500, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    try {
      $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
      try {
        $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
        $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $graphics.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
        $srcHeight = [int][Math]::Round($source.Width * 500.0 / 1024.0)
        $srcTop = [int][Math]::Round(($source.Height - $srcHeight) * 0.58)
        $srcRect = [System.Drawing.Rectangle]::new(0, $srcTop, $source.Width, $srcHeight)
        $graphics.DrawImage($source, [System.Drawing.Rectangle]::new(0, 0, 1024, 500), $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
        $wine = [System.Drawing.Color]::FromArgb(255, 82, 34, 31)
        $orange = [System.Drawing.Color]::FromArgb(255, 119, 53, 25)
        $titleFont = [System.Drawing.Font]::new('Georgia', 55, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
        $tagFont = [System.Drawing.Font]::new('Georgia', 24, [System.Drawing.FontStyle]::Italic, [System.Drawing.GraphicsUnit]::Pixel)
        $titleBrush = [System.Drawing.SolidBrush]::new($wine)
        $tagBrush = [System.Drawing.SolidBrush]::new($orange)
        $pen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(185, 132, 67, 37), 1.5)
        try {
          $graphics.DrawLine($pen, 565, 195, 928, 195)
          $graphics.DrawString('Autumn Reader', $titleFont, $titleBrush, [single]565, [single]216)
          $graphics.DrawString($locales[$locale], $tagFont, $tagBrush, [single]570, [single]300)
          $path = Join-Path $OutputDirectory ($locale + '.png')
          $bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
        }
        finally { $titleFont.Dispose(); $tagFont.Dispose(); $titleBrush.Dispose(); $tagBrush.Dispose(); $pen.Dispose() }
      }
      finally { $graphics.Dispose() }
    }
    finally { $bitmap.Dispose() }
  }
}
finally { $source.Dispose() }
