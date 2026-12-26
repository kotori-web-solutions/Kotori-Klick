param(
  [string]$NodeArchivePath = (Join-Path $PSScriptRoot '.packaging\node-v24.19.0-win-x64.zip'),
  [string]$ChecksumFile = (Join-Path $PSScriptRoot '.packaging\SHASUMS256.txt'),
  [string]$NodeExePath,
  [string]$NodeLicensePath,
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
$version = 'v24.19.0'
$archiveName = "node-$version-win-x64.zip"
$output = Join-Path $PSScriptRoot 'releases\Kotori-Klick-Windows-x64.zip'
$usingLooseRuntime = $NodeExePath -or $NodeLicensePath
if ($usingLooseRuntime -and (-not $NodeExePath -or -not $NodeLicensePath)) {
  throw 'NodeExePath und NodeLicensePath muessen zusammen angegeben werden.'
}
if ((Test-Path -LiteralPath $output) -and -not $Force) {
  throw "Paket existiert bereits: $output (zum Ersetzen -Force verwenden)"
}

$scratch = Join-Path ([IO.Path]::GetTempPath()) ("kotori-klick-portable-" + [guid]::NewGuid().ToString('N'))
$package = Join-Path $scratch 'Kotori-Klick'
try {
  New-Item -ItemType Directory -Path (Join-Path $package 'runtime') -Force | Out-Null
  if ($usingLooseRuntime) {
    if (-not (Test-Path -LiteralPath $NodeExePath -PathType Leaf)) { throw "Node nicht gefunden: $NodeExePath" }
    if (-not (Test-Path -LiteralPath $NodeLicensePath -PathType Leaf)) { throw "Node-Lizenz nicht gefunden: $NodeLicensePath" }
    Copy-Item -LiteralPath $NodeExePath -Destination (Join-Path $package 'runtime\node.exe')
    Copy-Item -LiteralPath $NodeLicensePath -Destination (Join-Path $package 'runtime\LICENSE')
  } else {
    if (-not (Test-Path -LiteralPath $NodeArchivePath -PathType Leaf)) { throw "Node-Archiv fehlt: $NodeArchivePath" }
    if (-not (Test-Path -LiteralPath $ChecksumFile -PathType Leaf)) { throw "SHA256-Liste fehlt: $ChecksumFile" }
    $checksumLine = Get-Content -LiteralPath $ChecksumFile | Where-Object { $_ -match "^[a-fA-F0-9]{64}\s+$([regex]::Escape($archiveName))$" } | Select-Object -First 1
    if (-not $checksumLine) { throw "SHA256-Eintrag fuer $archiveName fehlt." }
    $expected = ($checksumLine -split '\s+')[0].ToLowerInvariant()
    $actual = (Get-FileHash -LiteralPath $NodeArchivePath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -ne $expected) { throw "Node-Archiv SHA256 stimmt nicht: $actual" }
    $expanded = Join-Path $scratch 'expanded'
    Expand-Archive -LiteralPath $NodeArchivePath -DestinationPath $expanded
    $nodeRoot = Join-Path $expanded "node-$version-win-x64"
    Copy-Item -LiteralPath (Join-Path $nodeRoot 'node.exe') -Destination (Join-Path $package 'runtime\node.exe')
    Copy-Item -LiteralPath (Join-Path $nodeRoot 'LICENSE') -Destination (Join-Path $package 'runtime\LICENSE')
  }

  $node = Join-Path $package 'runtime\node.exe'
  $actualVersion = (& $node --version).Trim()
  if ($LASTEXITCODE -ne 0 -or $actualVersion -notmatch '^v(2[2-9]|[3-9][0-9])\.') {
    throw "Node.js 22+ erforderlich, gefunden: $actualVersion"
  }
  foreach ($file in @('start.cmd', 'server.mjs', 'game.mjs', 'bundled-media.mjs', 'package.json', 'README.md', 'README.de.md', 'COPYRIGHT.txt', 'LICENSE', 'ASSETS.md')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $package
  }
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'public') -Destination $package -Recurse
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'bundled-media') -Destination $package -Recurse -Force
  @'
Kotori-Klick – portables Windows-Paket
© kotori web solutions Maren Arnhold, Berlin 2026
CC BY-NC 4.0 (LICENSE). Hinweise zu den Medien stehen in ASSETS.md.

1. Das ZIP vollstaendig in einen Ordner entpacken.
2. start.cmd doppelklicken. Das Serverfenster offen lassen.
3. Die dort angezeigte Technikadresse in einem Browser oeffnen.
4. Die Buehnenadresse auf dem zweiten Bildschirm oder Geraet oeffnen.

Windows kann beim ersten Start den Zugriff im privaten Netzwerk erfragen.
Spielbilder, Musik, Einstellungen und der Technikschluessel werden erst nach
dem ersten Start im Unterordner data gespeichert. Diesen Ordner beim Umzug
eines bereits genutzten Spiels mitkopieren, wenn die Daten erhalten bleiben sollen.
Zum Beenden im Serverfenster Strg+C druecken.

Das Spiel startet mit drei eigenen SVG-Demobildern aus public/demo.
Beim ersten Start wird der mitgelieferte Hintergrundsong aus bundled-media
nach data/uploads kopiert und ausgewaehlt. Im Technikfenster die Musik
aktivieren. Dort lassen sich auch eigene Bilder und Musik hochladen.
Die Verlaufsleiste unter den Regiebildern springt in der Runde und im
ausgewaehlten Song zur gewaehlten Stelle. Ding-Ding-Ding und Moeop liegen
als lokale WAVs bei. Vorhandene Spielstaende bleiben bei Updates erhalten.

Anleitung auf Deutsch: README.de.md. English instructions: README.md.
Mitgeliefert wird Node.js mit dessen Lizenz unter runtime\LICENSE.
'@ | Set-Content -LiteralPath (Join-Path $package 'START-HIER.txt') -Encoding UTF8

  if (Test-Path -LiteralPath (Join-Path $package 'data')) { throw 'Das Paket darf keine lokalen Spieldaten enthalten.' }
  $releaseDir = Split-Path -Parent $output
  New-Item -ItemType Directory -Path $releaseDir -Force | Out-Null
  $temporaryZip = Join-Path $scratch 'Kotori-Klick-Windows-x64.zip'
  # Include hidden distribution assets on all PowerShell editions.
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $archive = [IO.Compression.ZipFile]::Open($temporaryZip, [IO.Compression.ZipArchiveMode]::Create)
  try {
    foreach ($source in (Get-ChildItem -LiteralPath $package -File -Recurse -Force)) {
      $entryName = 'Kotori-Klick/' + $source.FullName.Substring($package.Length + 1).Replace('\', '/')
      [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $source.FullName, $entryName) | Out-Null
    }
  } finally { $archive.Dispose() }
  Move-Item -LiteralPath $temporaryZip -Destination $output -Force:$Force
  Write-Output "Paket: $output"
  Write-Output "Node: $actualVersion"
  Write-Output "Groesse: $((Get-Item -LiteralPath $output).Length) Bytes"
} finally {
  $resolvedScratch = [IO.Path]::GetFullPath($scratch)
  $resolvedTemp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
  if ([IO.Path]::GetDirectoryName($resolvedScratch) -ne $resolvedTemp -or
      [IO.Path]::GetFileName($resolvedScratch) -notmatch '^kotori-klick-portable-[a-f0-9]{32}$') {
    throw "Unsicherer temporaerer Pfad: $resolvedScratch"
  }
  if (Test-Path -LiteralPath $resolvedScratch) { Remove-Item -LiteralPath $resolvedScratch -Recurse -Force }
}
