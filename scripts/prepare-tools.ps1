$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$projectRoot = Split-Path -Parent $PSScriptRoot
$vendorDir = Join-Path $projectRoot 'vendor\win32-x64'
$licenseDir = Join-Path $vendorDir 'licenses'
$workDir = Join-Path ([System.IO.Path]::GetTempPath()) ('msc-music-tools-' + [guid]::NewGuid().ToString('N'))
$ytDlpPath = Join-Path $vendorDir 'yt-dlp.exe'
$ffmpegPath = Join-Path $vendorDir 'ffmpeg.exe'
$ffprobePath = Join-Path $vendorDir 'ffprobe.exe'

New-Item -ItemType Directory -Force -Path $vendorDir, $licenseDir, $workDir | Out-Null

try {
  $release = Invoke-RestMethod `
    -Uri 'https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest' `
    -Headers @{ 'User-Agent' = 'MSC-Music-Downloader' }
  $asset = $release.assets | Where-Object { $_.name -eq 'yt-dlp.exe' } | Select-Object -First 1
  if (-not $asset) { throw 'yt-dlp.exe asset was not found in the latest release.' }

  Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $ytDlpPath -UseBasicParsing
  Invoke-WebRequest `
    -Uri "https://raw.githubusercontent.com/yt-dlp/yt-dlp/$($release.tag_name)/LICENSE" `
    -OutFile (Join-Path $licenseDir 'yt-dlp-LICENSE.txt') `
    -UseBasicParsing

  $ffmpegArchive = Join-Path $workDir 'ffmpeg.zip'
  $ffmpegExtract = Join-Path $workDir 'ffmpeg'
  Invoke-WebRequest `
    -Uri 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl-shared.zip' `
    -OutFile $ffmpegArchive `
    -UseBasicParsing
  Expand-Archive -LiteralPath $ffmpegArchive -DestinationPath $ffmpegExtract

  $ffmpegExe = Get-ChildItem -LiteralPath $ffmpegExtract -Filter 'ffmpeg.exe' -File -Recurse | Select-Object -First 1
  if (-not $ffmpegExe) { throw 'ffmpeg.exe was not found in the downloaded build.' }
  $ffprobeExe = Join-Path $ffmpegExe.DirectoryName 'ffprobe.exe'
  if (-not (Test-Path -LiteralPath $ffprobeExe)) { throw 'ffprobe.exe was not found beside ffmpeg.exe.' }
  Get-ChildItem -LiteralPath $vendorDir -Filter '*.dll' -File |
    Remove-Item -Force
  Copy-Item -LiteralPath $ffmpegExe.FullName -Destination $ffmpegPath -Force
  Copy-Item -LiteralPath $ffprobeExe -Destination $ffprobePath -Force
  Get-ChildItem -LiteralPath $ffmpegExe.DirectoryName -Filter '*.dll' -File |
    ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $vendorDir -Force }

  Get-ChildItem -LiteralPath $ffmpegExtract -File -Recurse |
    Where-Object { $_.Name -match '^(LICENSE|COPYING|README)(\..*)?$' } |
    ForEach-Object {
      Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $licenseDir ('ffmpeg-' + $_.Name)) -Force
    }

  $notices = @"
MSC Music Downloader includes these third-party tools:

yt-dlp $($release.tag_name)
License: GNU GPL v3 or later.
License text: licenses\yt-dlp-LICENSE.txt
Source: https://github.com/yt-dlp/yt-dlp/tree/$($release.tag_name)

FFmpeg Windows GPL shared build
License and build notices: see the files in licenses\ whose names begin with ffmpeg-.
Build source: https://github.com/BtbN/FFmpeg-Builds
FFmpeg source: https://ffmpeg.org/download.html
"@
  Set-Content -LiteralPath (Join-Path $vendorDir 'THIRD-PARTY-NOTICES.txt') -Value $notices -Encoding UTF8

  Write-Host "Prepared yt-dlp $($release.tag_name) and FFmpeg binaries in vendor\win32-x64."
}
finally {
  if (Test-Path -LiteralPath $workDir) {
    Remove-Item -LiteralPath $workDir -Recurse -Force
  }
}
