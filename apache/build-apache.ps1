param(
    [string]$Output = (Join-Path $PSScriptRoot '..\releases\Kotori-Klick-Apache-PHP.zip'),
    [switch]$RotateToken
)
$ErrorActionPreference = 'Stop'
$project = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$outputPath = [IO.Path]::GetFullPath($Output)
$outputDir = Split-Path -Parent $outputPath
New-Item -ItemType Directory -Force -Path $outputDir | Out-Null
$stage = Join-Path $outputDir ('apache-stage-' + [guid]::NewGuid().ToString('N'))
$temporaryArchive = Join-Path $outputDir ('apache-build-' + [guid]::NewGuid().ToString('N') + '.zip')
$web = Join-Path $stage 'htdocs'
$private = Join-Path $web '.private'
try {
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $token = $null
    if ((Test-Path -LiteralPath $outputPath) -and -not $RotateToken) {
        $oldArchive = [IO.Compression.ZipFile]::OpenRead($outputPath)
        try {
            if (-not $oldArchive.GetEntry('htdocs/assets/kotori-klick.svg')) {
                throw 'Kein Kotori-Klick-Paket. Bitte einen eigenen Ausgabepfad für Kotori-Klick wählen.'
            }
            $entry = $oldArchive.GetEntry('htdocs/.private/control-token.txt')
            if (-not $entry) { throw 'Bestehendes Paket enthält keinen Technikschlüssel. Verwende -RotateToken für einen neuen Schlüssel.' }
            $reader = [IO.StreamReader]::new($entry.Open())
            try { $token = $reader.ReadToEnd().Trim() } finally { $reader.Dispose() }
        } finally { $oldArchive.Dispose() }
        if ($token -notmatch '^[a-f0-9]{64}$') { throw 'Ungültiger Technikschlüssel im bestehenden Paket. Verwende -RotateToken für einen neuen Schlüssel.' }
    }
    New-Item -ItemType Directory -Force -Path $web, $private, (Join-Path $private 'templates'), (Join-Path $private 'uploads'), (Join-Path $web 'demo') | Out-Null
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'index.php'), (Join-Path $PSScriptRoot '.htaccess') -Destination $web
    Copy-Item -LiteralPath (Join-Path $project 'public\admin.html'), (Join-Path $project 'public\stage.html'), (Join-Path $project 'public\image-preview.html') -Destination (Join-Path $private 'templates')
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'stage-login.html') -Destination (Join-Path $private 'templates')
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'stage-login.css') -Destination $web
    Copy-Item -Path (Join-Path $project 'public\*.js'), (Join-Path $project 'public\*.css') -Destination $web
    Copy-Item -Path (Join-Path $project 'public\demo\*.svg') -Destination (Join-Path $web 'demo')
    Copy-Item -LiteralPath (Join-Path $project 'public\assets') -Destination (Join-Path $web 'assets') -Recurse
    Copy-Item -LiteralPath (Join-Path $project 'bundled-media') -Destination $private -Recurse -Force
    foreach ($file in @('README.md', 'README.de.md', 'COPYRIGHT.txt', 'LICENSE', 'ASSETS.md')) {
        Copy-Item -LiteralPath (Join-Path $project $file) -Destination $stage
    }
    'Require all denied' | Set-Content -LiteralPath (Join-Path $private '.htaccess') -Encoding ascii

    if (-not $token) {
        $bytes = New-Object byte[] 32
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
        $token = -join ($bytes | ForEach-Object { $_.ToString('x2') })
    }
    [IO.File]::WriteAllText((Join-Path $private 'control-token.txt'), $token, [Text.UTF8Encoding]::new($false))
    $instructions = @"
Kotori-Klick – Apache/PHP-Paket

English instructions: README.md. Deutsche Anleitung: README.de.md.
Nur den Inhalt von htdocs/ veröffentlichen.

1. Benötigt Apache 2.4 mit mod_rewrite, AllowOverride All,
   PHP 7.4+ und Schreibrecht für htdocs/.private/ samt uploads/.
2. Inhalt des Ordners htdocs/ in einen eigenen Webserver-Unterordner
   kopieren, z. B. https://example.org/kotori-klick/.
   Wichtig: Die Datei .htaccess sowie der versteckte Ordner .private
   müssen beim Übertragen mitkopiert werden. .private ist über Apache
   gesperrt und darf niemals öffentlich erreichbar sein.
3. Bühne: die URL des Unterordners öffnen und mit knallbonbon anmelden.
   Das Passwort gilt nur für die Apache-Bühne; es gewährt keine Technikrechte.
   Vor öffentlichem Betrieb ein eigenes Bühnenpasswort setzen (siehe unten).
4. Technik: dieselbe URL mit /admin?token=... öffnen.

Technikschlüssel: $token

Beispiel: https://example.org/kotori-klick/admin?token=$token

Diese Datei enthält den Technikschlüssel. Sicher aufbewahren und nicht
in den öffentlichen htdocs-Ordner hochladen. Der Schlüssel kann durch
Ersetzen von htdocs/.private/control-token.txt geändert werden.

Nach dem Hochladen prüfen:
- /api/state ohne Anmeldung liefert HTTP 401, nach Anmeldung gültiges JSON.
- Ein frischer Browser zeigt beim Bühnenaufruf zuerst die Passwortabfrage.
- /.private/control-token.txt liefert HTTP 403.
- /admin ohne Token liefert HTTP 401.
- Im Technikfenster ein Bild hochladen und auf der Bühne anzeigen.

Update einer bestehenden Installation:
- Zuerst die gesamte Installation samt .private/ sichern.
- Anwendungsdateien ersetzen, auch .private/templates/,
  .private/bundled-media/ und .htaccess.
- .private/state.json, .private/state.lock, .private/control-token.txt,
  .private/stage-password.hash (falls vorhanden) und den Inhalt von
  .private/uploads/ beibehalten.
- .private/ nicht als Ganzes ersetzen; den vorhandenen Technikschlüssel
  nicht überschreiben. Templates müssen zum neuen JavaScript passen.

Nach Installation und nach jedem Update: Dateirechte und ACLs prüfen
---------------------------------------------------------------------
Zuerst den tatsächlichen Arbeitsbenutzer von Apache beziehungsweise PHP
ermitteln:

  ps -eo user,group,args | grep -E '[a]pache2|[h]ttpd|[p]hp-fpm'

Den als root laufenden Apache-Masterprozess ignorieren. Maßgeblich sind
die nicht privilegierten Apache-Worker oder der Benutzer des passenden
PHP-FPM-Pools. In allen folgenden Befehlen ist www-data nur ein Beispiel:
Zeigt die Ausgabe einen anderen Benutzer, www-data überall ersetzen.

Die folgenden Befehle im installierten htdocs-Verzeichnis als root oder
mit sudo ausführen:
"@ + @'

  setfacl -m u:www-data:rwx,d:u:www-data:rwx .private .private/uploads
  for file in .private/state.json .private/state.lock; do
      [ ! -e "$file" ] || setfacl -m u:www-data:rw- "$file"
  done
  setfacl -m u:www-data:r-x .private/templates
  setfacl -m u:www-data:r-- .private/templates/admin.html .private/templates/stage.html .private/templates/image-preview.html .private/templates/stage-login.html

Die Schleife legt state.json und state.lock nicht neu an. Das Default-ACL
auf .private und .private/uploads vererbt die nötigen Rechte an neue
Inhalte. Das Templates-Verzeichnis bleibt nur les- und betretbar; die
HTML-Dateien erhalten kein Ausführungsrecht.

Eine Ausgabe wie drwxrwxr-x+ von ls -l genügt nicht. Das Pluszeichen
weist auf zusätzliche ACL-Einträge hin. Ein benannter Eintrag wie
user:www-data:r-x übersteuert für www-data die normalen Gruppenrechte;
ein Default-ACL kann r-x an neu hochgeladene Inhalte vererben. chmod g+w
ändert bei einer erweiterten ACL nur die Maske, nicht den benannten
Eintrag. Deshalb danach und nach jedem Upload oder Update kontrollieren:

  getfacl -p .private .private/uploads .private/templates
  sudo -u www-data test -w .private
  sudo -u www-data test -w .private/uploads
  [ ! -e .private/state.lock ] || sudo -u www-data test -w .private/state.lock
  sudo -u www-data test -r .private/templates/admin.html
  sudo -u www-data test -r .private/templates/stage.html
  sudo -u www-data test -r .private/templates/image-preview.html
  sudo -u www-data test -r .private/templates/stage-login.html

Auch /api/state nach Anmeldung auf gültiges JSON, einen Upload und das Speichern eines
Spielstands testen. Bei restriktiven Vorfahren namei -l auf dem
Installationspfad und getfacl auf den betroffenen Vorfahren verwenden.
Kein chmod 777 verwenden. Der Eigentümer muss nicht gewechselt werden.
FTP- und SFTP-Uploads können ACLs ersetzen oder die Vererbung beeinflussen;
daher die ACL-Befehle und Prüfungen nach jedem Update wiederholen.
'@ + @"

Die Anwendung deaktiviert PCRE JIT für Hosting ohne ausführbaren
Regex-Speicher. Bei HTTP 500 im PHP-Errorlog nach [Kotori-Klick] suchen.

Standardmedien und Bedienung:
- Das Spiel startet mit drei eigenen SVG-Demobildern aus htdocs/demo/.
  Beim ersten Aufruf ohne state.json kopiert PHP den Hintergrundsong aus
  .private/bundled-media/ nach .private/uploads/ und wählt ihn aus.
  PHP benötigt Leserecht auf manifest.json und den Song im selben Ordner.
  Eigene Bilder und Musik lassen sich im Technikfenster hochladen.
- Vorhandene Bildlisten, Musik, Einstellungen und Schlüssel bleiben bei
  Updates erhalten. Standardmedien werden nicht in Spielstände eingefügt.
- Musik einmal im Technikfenster aktivieren. Die Verlaufsleiste unter den
  Regiebildern springt in Runde und Song zur gewählten Stelle. Sie ist auch
  mit Pfeiltasten sowie Pos1/Ende bedienbar. Angehaltene Runden bleiben
  angehalten; laufende laufen weiter. Der Endpunkt löst das Bild auf.
- Ding-Ding-Ding und Mööp liegen als lokale WAV-Dateien bei. Nur das
  Technikfenster spielt Musik und Signale ab; die Bühne bleibt stumm.

© kotori web solutions Maren Arnhold, Berlin 2026
CC BY-NC 4.0 (LICENSE). Hinweise zu den Medien stehen in ASSETS.md.

Für öffentliche Netze HTTPS verwenden. Bühnenpasswort und Techniklink mit
Schlüssel vertraulich behandeln. Die Bühnenanmeldung benötigt Browser-Cookies
(HttpOnly, SameSite=Lax, bei HTTPS Secure). Sie gilt bis zum Browserende,
längstens zwölf Stunden. Ein gültiger Techniklink meldet diesen Browser
automatisch für die Bühne an. Status, Medien und Demo-Bilder sind ohne
Bühnenanmeldung oder gültigen Technikschlüssel nicht abrufbar.

Eigenes Bühnenpasswort vor öffentlichem Betrieb: Einen mit PHP password_hash erzeugten
Hash in .private/stage-password.hash speichern (nur den Hash, kein Klartext).
PHP benötigt Leserecht auf diese Datei. Bei Updates diese Datei erhalten.
Änderungen an Passwort oder Technikschlüssel machen bestehende Anmeldungen
ungültig. Es werden keine PHP-Sessiondateien benötigt.
"@
    [IO.File]::WriteAllText((Join-Path $stage 'INSTALLATION.txt'), $instructions, [Text.UTF8Encoding]::new($false))
    # Include hidden files and use forward slashes for Apache hosts on Unix.
    $archive = [IO.Compression.ZipFile]::Open($temporaryArchive, [IO.Compression.ZipArchiveMode]::Create)
    try {
        $archive.CreateEntry('htdocs/.private/uploads/') | Out-Null
        foreach ($source in (Get-ChildItem -LiteralPath $stage -File -Recurse -Force)) {
            $entryName = $source.FullName.Substring($stage.Length + 1).Replace('\', '/')
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $source.FullName, $entryName) | Out-Null
        }
    } finally { $archive.Dispose() }
    # Keep the previous release (and its key) intact if packaging or replacement fails.
    if (Test-Path -LiteralPath $outputPath) {
        [IO.File]::Replace($temporaryArchive, $outputPath, [System.Management.Automation.Language.NullString]::Value)
    } else {
        [IO.File]::Move($temporaryArchive, $outputPath)
    }
    Write-Host "Apache-Paket: $outputPath"
} finally {
    if (Test-Path -LiteralPath $temporaryArchive) { Remove-Item -LiteralPath $temporaryArchive -Force }
    $resolvedStage = [IO.Path]::GetFullPath($stage)
    $resolvedOutput = [IO.Path]::GetFullPath($outputDir)
    if ($resolvedStage.StartsWith($resolvedOutput.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $resolvedStage)) {
        Remove-Item -LiteralPath $resolvedStage -Recurse -Force
    }
}
