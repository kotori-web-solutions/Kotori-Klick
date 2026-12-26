param([string]$PackagePath = (Join-Path $PSScriptRoot 'releases\Kotori-Klick-Windows-x64.zip'))

$ErrorActionPreference = 'Stop'
$scratch = Join-Path ([IO.Path]::GetTempPath()) ("kotori-klick-smoke-" + [guid]::NewGuid().ToString('N'))
$launcher = $null
$previousPath = $env:PATH
$previousPort = $env:PORT
$previousHost = $env:HOST
try {
  Expand-Archive -LiteralPath $PackagePath -DestinationPath $scratch
  $app = Join-Path $scratch 'Kotori-Klick'
  if (-not (Test-Path -LiteralPath (Join-Path $app 'runtime\node.exe'))) { throw 'node.exe fehlt im Paket.' }
  if (-not (Test-Path -LiteralPath (Join-Path $app 'runtime\LICENSE'))) { throw 'Node-Lizenz fehlt im Paket.' }
  if (Test-Path -LiteralPath (Join-Path $app 'data')) { throw 'Paket enthaelt lokale Spieldaten.' }
  $notice = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'COPYRIGHT.txt') -Raw -Encoding UTF8).Trim()
  if ((Get-Content -LiteralPath (Join-Path $app 'COPYRIGHT.txt') -Raw -Encoding UTF8).Trim() -cne $notice) { throw 'Copyright-Datei fehlt oder ist falsch.' }
  foreach ($file in @('START-HIER.txt', 'public\admin.html')) {
    if (-not (Get-Content -LiteralPath (Join-Path $app $file) -Raw -Encoding UTF8).Contains($notice)) {
      throw "Copyright-Hinweis fehlt in $file."
    }
  }
  $stageHtml = Get-Content -LiteralPath (Join-Path $app 'public\stage.html') -Raw -Encoding UTF8
  if ($stageHtml -match '\u00a9|copyright') { throw 'Buehnenansicht enthaelt einen Copyright-Hinweis.' }
  if ($stageHtml -match '<(audio|video)\b|eyebrow') { throw 'Buehnenansicht enthaelt Audio oder entferntes Branding.' }
  if ($stageHtml -notmatch 'typography\.css') { throw 'Hausschrift fehlt in der Buehnenansicht.' }
  $adminHtml = Get-Content -LiteralPath (Join-Path $app 'public\admin.html') -Raw -Encoding UTF8
  if ($adminHtml -notmatch '<button\b[^>]*\bid="wrongSound"' -or $adminHtml -notmatch '<button\b[^>]*\bid="rightSound"') { throw 'Soundboard-Tasten fehlen im Paket.' }
  foreach ($file in @('admin.html', 'admin.js', 'admin.css', 'music-player.js', 'soundboard.js')) {
    $relative = "public\$file"
    if ((Get-FileHash -LiteralPath (Join-Path $app $relative)).Hash -ne (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot $relative)).Hash) { throw "$file im Paket weicht vom aktuellen Original ab." }
  }
  if ($adminHtml -notmatch '<audio\b' -or $adminHtml -notmatch 'typography\.css' -or $adminHtml -match 'eyebrow') { throw 'Technikansicht: Audio oder Branding falsch.' }
  if ((Get-Content -LiteralPath (Join-Path $app 'public\stage.js') -Raw -Encoding UTF8) -match 'new\s+Audio\b|\.play\s*\(') { throw 'Buehnenskript spielt Audio ab.' }
  foreach ($weight in @('regular', 'semibold', 'bold', 'black')) {
    $fontRelative = "public\assets\fonts\lato-$weight.ttf"
    if ((Get-FileHash -LiteralPath (Join-Path $app $fontRelative)).Hash -ne (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot $fontRelative)).Hash) { throw "Schrift $weight weicht vom Original ab." }
  }
  $logoPath = Join-Path $app 'public\assets\kotori-klick.svg'
  if (-not (Test-Path -LiteralPath $logoPath)) { throw 'Kotori-Klick-Logo fehlt im Paket.' }
  if ((Get-FileHash -LiteralPath $logoPath).Hash -ne (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot 'public\assets\kotori-klick.svg')).Hash) { throw 'Kotori-Klick-Logo im Paket weicht vom Original ab.' }
  $port = Get-Random -Minimum 47000 -Maximum 49000
  $env:PATH = "$env:SystemRoot\System32;$env:SystemRoot"
  $env:PORT = [string]$port
  $env:HOST = '127.0.0.1'
  $launcher = Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\cmd.exe') -ArgumentList '/c','start.cmd' -WorkingDirectory $app -WindowStyle Hidden -RedirectStandardOutput (Join-Path $scratch 'stdout.txt') -RedirectStandardError (Join-Path $scratch 'stderr.txt') -PassThru
  $env:PATH = $previousPath
  $base = "http://127.0.0.1:$port"
  $ready = $false
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Milliseconds 250
    try {
      $response = Invoke-RestMethod -Uri "$base/api/state" -TimeoutSec 2
      if ($response.settings -and $response.images) { $ready = $true; break }
    } catch {}
    if ($launcher.HasExited) { break }
  }
  if (-not $ready) {
    $errorText = Get-Content -LiteralPath (Join-Path $scratch 'stderr.txt') -Raw -ErrorAction SilentlyContinue
    throw "Portabler Start fehlgeschlagen: $errorText"
  }
  $bundle = Join-Path $app 'bundled-media'
  $manifest = Get-Content -LiteralPath (Join-Path $bundle 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  $expected = @('README.md', 'manifest.json', $manifest.music.file)
  $contents = Get-ChildItem -LiteralPath $bundle -Force
  if (Compare-Object $expected $contents.Name) { throw 'Unerwarteter Inhalt in bundled-media.' }
  if ($manifest.images.Count -ne 0 -or -not $manifest.music.id -or $response.music.id -ne $manifest.music.id) { throw 'Hintergrundmusik oder Manifest fehlerhaft.' }
  if (($response.images.id -join ',') -cne 'one,two,three' -or $response.selectedId -cne 'one') { throw 'Drei Demo-Bilder erwartet.' }
  foreach ($image in $response.images) {
    $relative = "demo/$($image.id).svg"
    $served = Join-Path $scratch "served-$($image.id).svg"
    $demo = Invoke-WebRequest -UseBasicParsing -Uri "$base/$relative" -TimeoutSec 5 -OutFile $served -PassThru
    if ($demo.StatusCode -ne 200 -or $demo.Headers['Content-Type'] -notmatch 'image/svg\+xml') { throw "Demo fehlt: $relative" }
    if ((Get-FileHash -LiteralPath $served).Hash -ne (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot "public/$relative")).Hash) { throw "Demo weicht vom Original ab: $relative" }
  }
  foreach ($folder in @('bundled-media', 'data\uploads')) {
    $song = Join-Path $app "$folder\$($manifest.music.file)"
    if ((Get-FileHash -LiteralPath $song).Hash.ToLowerInvariant() -ne $manifest.music.sha256) { throw "Hintergrundmusik beschaedigt: $folder" }
  }
  $stage = Invoke-WebRequest -UseBasicParsing -Uri "$base/" -TimeoutSec 5
  foreach ($sound in @('ding-ding-ding', 'moeop')) {
    $relative = "assets/sounds/$sound.wav"
    $servedSound = Join-Path $scratch "served-$sound.wav"
    $soundResponse = Invoke-WebRequest -UseBasicParsing -Uri "$base/$relative" -TimeoutSec 5 -OutFile $servedSound -PassThru
    if ($soundResponse.StatusCode -ne 200 -or $soundResponse.Headers['Content-Type'] -notmatch 'audio/wav') { throw "Sound wird nicht als WAV ausgeliefert: $sound" }
    if ((Get-FileHash -LiteralPath $servedSound).Hash -ne (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot "public/$relative")).Hash) { throw "Sound weicht vom Original ab: $sound" }
  }
  if ($stage.StatusCode -ne 200 -or $stage.Content -notmatch 'Kotori-Klick') { throw 'Buehnenansicht nicht erreichbar.' }
  if ($stage.Content -match '\u00a9|copyright' -or $stage.Content -notmatch 'assets/kotori-klick.svg') { throw 'Buehnenbranding falsch.' }
  $typography = Invoke-WebRequest -UseBasicParsing -Uri "$base/typography.css" -TimeoutSec 5
  foreach ($file in @('music-player.js', 'soundboard.js')) {
    $servedModule = Join-Path $scratch "served-$file"
    $module = Invoke-WebRequest -UseBasicParsing -Uri "$base/$file" -TimeoutSec 5 -OutFile $servedModule -PassThru
    if ($module.StatusCode -ne 200 -or $module.Headers['Content-Type'] -notmatch 'javascript') { throw "$file wird nicht als JavaScript ausgeliefert." }
    if ((Get-FileHash -LiteralPath $servedModule).Hash -ne (Get-FileHash -LiteralPath (Join-Path $app "public\$file")).Hash) { throw "$file wird nicht unveraendert ausgeliefert." }
  }
  if ($typography.StatusCode -ne 200 -or $typography.Headers['Content-Type'] -notmatch 'text/css' -or $typography.Content -notmatch 'Lato') { throw 'Hausschrift-CSS nicht erreichbar.' }
  foreach ($weight in @('regular', 'semibold', 'bold', 'black')) {
    $servedFont = Join-Path $scratch "served-$weight.ttf"
    $font = Invoke-WebRequest -UseBasicParsing -Uri "$base/assets/fonts/lato-$weight.ttf" -TimeoutSec 5 -OutFile $servedFont -PassThru
    if ($font.StatusCode -ne 200 -or $font.Headers['Content-Type'] -notmatch 'font/ttf') { throw "Schrift $weight wird nicht als TrueType ausgeliefert." }
    if ((Get-FileHash -LiteralPath $servedFont).Hash -ne (Get-FileHash -LiteralPath (Join-Path $app "public\assets\fonts\lato-$weight.ttf")).Hash) { throw "Ausgelieferte Schrift $weight weicht vom Original ab." }
  }
  $logo = Invoke-WebRequest -UseBasicParsing -Uri "$base/assets/kotori-klick.svg" -TimeoutSec 5 -OutFile (Join-Path $scratch 'served-logo.svg') -PassThru
  if ($logo.StatusCode -ne 200 -or $logo.Headers['Content-Type'] -notmatch 'image/svg\+xml') { throw 'Kotori-Klick-Logo wird nicht als SVG ausgeliefert.' }
  if ((Get-FileHash -LiteralPath (Join-Path $scratch 'served-logo.svg')).Hash -ne (Get-FileHash -LiteralPath $logoPath).Hash) { throw 'Ausgeliefertes Kotori-Klick-Logo weicht vom Original ab.' }
  if (-not (Test-Path -LiteralPath (Join-Path $app 'data\control-token.txt'))) { throw 'Technikschluessel wurde nicht angelegt.' }
  $controlToken = (Get-Content -LiteralPath (Join-Path $app 'data\control-token.txt') -Raw -Encoding UTF8).Trim()
  $imagePreview = Invoke-WebRequest -UseBasicParsing -Uri "$base/image-preview" -Headers @{ Authorization = "Bearer $controlToken" } -TimeoutSec 5
  if ($imagePreview.StatusCode -ne 200 -or $imagePreview.Content -notmatch 'typography\.css' -or $imagePreview.Content -match '<(audio|video)\b') { throw 'Vollbild-Regiefenster nicht korrekt erreichbar.' }
  Write-Output "Portables ZIP startet ohne Node im PATH: $base"
  Write-Output 'Buehnenansicht und Spielzustand erreichbar; Datenordner wird neu erzeugt.'
} finally {
  $env:PATH = $previousPath
  $env:PORT = $previousPort
  $env:HOST = $previousHost
  if ($launcher) {
    $expectedNode = [IO.Path]::GetFullPath((Join-Path $scratch 'Kotori-Klick\runtime\node.exe'))
    foreach ($process in (Get-Process -Name node -ErrorAction SilentlyContinue)) {
      if ($process.Path -eq $expectedNode) {
        Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
        $process.WaitForExit(5000) | Out-Null
      }
    }
    Stop-Process -Id $launcher.Id -Force -ErrorAction SilentlyContinue
  }
  $resolvedScratch = [IO.Path]::GetFullPath($scratch)
  $resolvedTemp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
  if ([IO.Path]::GetDirectoryName($resolvedScratch) -ne $resolvedTemp -or
      [IO.Path]::GetFileName($resolvedScratch) -notmatch '^kotori-klick-smoke-[a-f0-9]{32}$') {
    throw "Unsicherer temporaerer Pfad: $resolvedScratch"
  }
  if (Test-Path -LiteralPath $resolvedScratch) { Remove-Item -LiteralPath $resolvedScratch -Recurse -Force }
}
