# Run after npm run distribute in PowerShell 7.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = (Resolve-Path -LiteralPath "$PSScriptRoot\..").Path
$meta = Get-Content -LiteralPath (Join-Path $root 'src-tauri\tauri.conf.json') -Encoding UTF8 -Raw | ConvertFrom-Json
$release = Join-Path (Split-Path -Path $root -Parent) '发布'
if (-not (Test-Path -LiteralPath $release -PathType Container)) {
  throw 'Run npm run distribute before archiving.'
}
$sourceFiles = @(
  foreach ($leaf in @(
    'index.html', 'package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts',
    '.gitignore', '.prettierrc.json', 'README.md', '使用说明.md', '局部重规划的控制障碍函数与安全交接.pdf', 'THIRD-PARTY-NOTICES.txt',
    'src-tauri\Cargo.toml', 'src-tauri\Cargo.lock', 'src-tauri\build.rs', 'src-tauri\tauri.conf.json'
  )) {
    Get-Item -LiteralPath (Join-Path $root $leaf) -Force
  }
  foreach ($tree in @('src', 'public', 'scripts', 'src-tauri\src', 'src-tauri\icons', 'src-tauri\capabilities')) {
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
$records = foreach ($name in @(
  ($meta.productName + '.exe'), ($meta.productName + '_' + $meta.version + '_x64-安装.exe'),
  $base, '使用说明.md', '局部重规划的控制障碍函数与安全交接.pdf', 'THIRD-PARTY-NOTICES.txt'
)) {
  (Get-FileHash -LiteralPath (Join-Path $release $name) -Algorithm SHA256).Hash.ToLowerInvariant() + '  ' + $name
}
[IO.File]::WriteAllText((Join-Path $release 'SHA256SUMS.txt'), ($records -join "`n") + "`n", [Text.UTF8Encoding]::new($false))
Write-Output "Verified all $($manifest.Count) entries and release ZIP: $zipPath"
