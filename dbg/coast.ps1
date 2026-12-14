Add-Type -AssemblyName System.Drawing
$b = [System.Drawing.Bitmap]::FromFile('C:\Users\Osman\Documents\deepseek-harness\default-workspace\qwen4-local\test_qwen_proj\dbg\sky_night.png')
$pts = @(
  @{ Name = 'horizon-trees-a'; X = 620; Y = 510 },
  @{ Name = 'horizon-trees-b'; X = 760; Y = 490 },
  @{ Name = 'horizon-trees-c'; X = 960; Y = 470 },
  @{ Name = 'horizon-trees-d'; X = 1100; Y = 480 },
  @{ Name = 'ground'; X = 400; Y = 690 },
  @{ Name = 'sky'; X = 200; Y = 100 }
)
foreach ($p in $pts) {
  $c = $b.GetPixel($p.X, $p.Y)
  Write-Host ("{0,-18} ({1},{2}) rgb({3},{4},{5})" -f $p.Name, $p.X, $p.Y, $c.R, $c.G, $c.B)
}
$b.Dispose()