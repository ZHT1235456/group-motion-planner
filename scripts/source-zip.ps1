# Optional developer archive, independent of the portable executable.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = (Resolve-Path -LiteralPath "$PSScriptRoot\..").Path
$meta = Get-Content -LiteralPath (Join-Path $root 'src-tauri\tauri.conf.json') -Encoding UTF8 -Raw | ConvertFrom-Json
$release = Join-Path $root '.qa\archives'
$null = New-Item -ItemType Directory -Path $release -Force
$sourceFiles = @(
  foreach ($leaf in @(
    'index.html', 'package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts',
    '.gitignore', '.prettierrc.json', 'README.md',
    'src-tauri\Cargo.toml', 'src-tauri\Cargo.lock', 'src-tauri\build.rs', 'src-tauri\tauri.conf.json'
  )) {
    Get-Item -LiteralPath (Join-Path $root $leaf) -Force
  }
  foreach ($tree in @('src', 'public', 'scripts', 'docs', 'src-tauri\src', 'src-tauri\planner', 'src-tauri\icons', 'src-tauri\capabilities')) {
    Get-ChildItem -LiteralPath (Join-Path $root $tree) -File -Recurse -Force
  }
) | Sort-Object -Property FullName
$base = $meta.productName + '_' + $meta.version + '_源码.zip'
$zipPath = Join-Path $release $base
$temp = Join-Path $root ('.qa\source-' + [guid]::NewGuid().ToString("N") + '.zip')
$null = New-Item -ItemType Directory -Path (Join-Path $root '.qa') -Force
$archive = [IO.Compression.ZipFile]::Open($temp, [IO.Compression.ZipArchiveMode]::Create)
$manifest = @{}
try {
  foreach ($file in $sourceFiles) {
    if (-not $file.FullName.StartsWith(($root+'\'))) { throw 'Source outside project.' }
    $rel = $file.FullName.Substring($root.Length+1).Replace('\','/')
    if ($rel -match '(^|/)(node_modules|target|dist|gen|\.qa|\.git|\.env)(/|$)') { throw "Excluded file $rel" }
    $manifest[$rel] = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
    $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file.FullName, $rel, [IO.Compression.CompressionLevel]::Optimal)
  }
} finally {
  $archive.Dispose()
}
$check = [IO.Compression.ZipFile]::OpenRead($temp)
try {
  if ($check.Entries.Count -ne $manifest.Count) { throw 'File count mismatch.' }
  foreach ($entry in $check.Entries) {
    $stream = $entry.Open()
    try {
      $hash = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash
      if ($hash -ne $manifest[$entry.FullName]) { throw "Hash mismatch $($entry.FullName)" }
    } finally {
      $stream.Dispose()
    }
  }
} finally {
  $check.Dispose()
}
Copy-Item -LiteralPath $temp -Destination $zipPath -Force
if ((Get-FileHash -LiteralPath $temp).Hash -ne (Get-FileHash -LiteralPath $zipPath).Hash) { throw 'ZIP copy mismatch.' }
Remove-Item -LiteralPath $temp
$hash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText($zipPath + '.sha256', $hash + '  ' + $base + "`n", [Text.UTF8Encoding]::new($false))
Write-Output "Verified all $($manifest.Count) source files in $zipPath"
