param(
    [string]$Project = (Split-Path -Parent $PSScriptRoot),
    [ValidateSet('All', 'Windows-x64', 'Apache-PHP')][string]$Kind = 'All'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
function Assert-ZipFile($Archive, [string]$EntryName, [string]$Source) {
    $entry = $Archive.GetEntry($EntryName)
    if (-not $entry) { throw "Paketdatei fehlt: $EntryName" }
    $stream = $entry.Open()
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $actual = -join ($sha.ComputeHash($stream) | ForEach-Object { $_.ToString('x2') }) }
    finally { $stream.Dispose(); $sha.Dispose() }
    if ($actual -ne (Get-FileHash -LiteralPath $Source -Algorithm SHA256).Hash.ToLowerInvariant()) { throw "Paketdatei weicht vom Original ab: $EntryName" }
}
$kinds = if ($Kind -eq 'All') { @('Windows-x64', 'Apache-PHP') } else { @($Kind) }
foreach ($packageKind in $kinds) {
    $archive = [IO.Compression.ZipFile]::OpenRead((Join-Path $Project "releases/Kotori-Klick-$packageKind.zip"))
    try {
        $windows = $packageKind -eq 'Windows-x64'
        $prefix = if ($windows) { 'Kotori-Klick/' } else { 'htdocs/' }
        foreach ($entry in $archive.Entries) {
            if ($entry.FullName -match '(^|/)(state\.json|state\.lock|external_media|\.packaging)(/|$)' -or ($windows -and $entry.FullName -match '^Kotori-Klick/data/') -or $entry.FullName -match '^htdocs/\.private/uploads/.+') { throw "Unerlaubte lokale Spieldaten im Paket: $($entry.FullName)" }
        }
        foreach ($source in (Get-ChildItem -LiteralPath (Join-Path $Project 'public') -File -Recurse -Force)) {
            $relative = $source.FullName.Substring((Join-Path $Project 'public').Length + 1).Replace('\', '/')
            $entryName = if ($windows) { $prefix + 'public/' + $relative } elseif ($relative -in @('admin.html', 'stage.html', 'image-preview.html')) { $prefix + '.private/templates/' + $relative } else { $prefix + $relative }
            Assert-ZipFile $archive $entryName $source.FullName
        }
        foreach ($source in (Get-ChildItem -LiteralPath (Join-Path $Project 'bundled-media') -File -Force)) {
            $entryName = $prefix + $(if ($windows) { '' } else { '.private/' }) + 'bundled-media/' + $source.Name
            Assert-ZipFile $archive $entryName $source.FullName
        }
        $documentPrefix = if ($windows) { $prefix } else { '' }
        foreach ($file in @('README.md', 'README.de.md', 'LICENSE', 'COPYRIGHT.txt', 'ASSETS.md')) {
            Assert-ZipFile $archive ($documentPrefix + $file) (Join-Path $Project $file)
        }
        if ($windows) {
            foreach ($file in @('server.mjs','game.mjs','bundled-media.mjs','package.json','start.cmd','README.md','ASSETS.md','COPYRIGHT.txt')) { Assert-ZipFile $archive ($prefix + $file) (Join-Path $Project $file) }
        } else {
            Assert-ZipFile $archive 'htdocs/stage-login.css' (Join-Path $Project 'apache/stage-login.css')
            Assert-ZipFile $archive 'htdocs/.private/templates/stage-login.html' (Join-Path $Project 'apache/stage-login.html')
            $version = (Get-Content -Raw -LiteralPath (Join-Path $Project 'package.json') | ConvertFrom-Json).version
            foreach ($template in @('admin.html')) {
                $reader = [IO.StreamReader]::new($archive.GetEntry('htdocs/.private/templates/' + $template).Open())
                try { if ($reader.ReadToEnd() -notmatch ('class="app-version"[^>]*>v' + [regex]::Escape($version) + '</span>')) { throw "Versionsbadge fehlt in $template : $version" } } finally { $reader.Dispose() }
            }
            Assert-ZipFile $archive 'htdocs/index.php' (Join-Path $Project 'apache/index.php')
            Assert-ZipFile $archive 'htdocs/.htaccess' (Join-Path $Project 'apache/.htaccess')
            $entry = $archive.GetEntry('htdocs/.private/.htaccess')
            $reader = [IO.StreamReader]::new($entry.Open())
            try { if ($reader.ReadToEnd() -notmatch 'Require all denied') { throw 'Privates Verzeichnis nicht gesperrt.' } } finally { $reader.Dispose() }
        }
        Write-Output "$packageKind : alle Anwendungsdateien und Standardmedien unveraendert; keine lokalen Spieldaten."
    } finally { $archive.Dispose() }
}
