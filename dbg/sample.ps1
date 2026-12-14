Add-Type -AssemblyName System.Drawing
$b = [System.Drawing.Bitmap]::FromFile('C:\Users\Osman\Documents\deepseek-harness\default-workspace\qwen4-local\test_qwen_proj\dbg\sky_night_forest.png')
$pts = @(
  @{ Name = 'near3d-canopy'; X = 370; Y = 420 },
  @{ Name = 'near3d-canopy2'; X = 600; Y = 430 },
  @{ Name = 'bb-canopy-a'; X = 880; Y = 380 },
  @{ Name = 'bb-canopy-b'; X = 1000; Y = 400 },
  @{ Name = 'bb-canopy-c'; X = 1150; Y = 390 },
  @{ Name = 'ground'; X = 640; Y = 680 }
)
foreach ($p in $pts) {
  $c = $b.GetPixel($p.X, $p.Y)
  Write-Host ("{0,-16} ({1},{2}) rgb({3},{4},{5})" -f $p.Name, $p.X, $p.Y, $c.R, $c.G, $c.B)
}
$b.Dispose()