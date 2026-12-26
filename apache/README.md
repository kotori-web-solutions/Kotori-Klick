# Kotori-Klick für Apache und PHP

## Quick start

1. Run `powershell -File apache/build-apache.ps1` from the project root and extract `releases/Kotori-Klick-Apache-PHP.zip`. Keep the ZIP and `INSTALLATION.txt` private. Both contain the technician key.
2. Upload only the contents of `htdocs/`, including both `.htaccess` files and `.private/`, to a dedicated directory on Apache 2.4 with `mod_rewrite`, `AllowOverride All` and PHP 7.4+. Grant PHP write access to `.private/` and `.private/uploads/` using the ACL instructions below.
3. Before going public, set your own stage password by saving the output of PHP’s `password_hash` in `.private/stage-password.hash`. Use HTTPS and verify that `.private/control-token.txt` returns HTTP 403.
4. Open the directory URL for the stage and use the technician link in `INSTALLATION.txt` for the controls. The first session starts with three original SVG demos and the included background song. Enable music in the technician window.

## Installation

`powershell -File apache/build-apache.ps1` im Projektordner erzeugt `releases/Kotori-Klick-Apache-PHP.zip`. Nur den Inhalt von `htdocs/` in einen eigenen Webserver-Unterordner kopieren. Die ZIP-Datei und `INSTALLATION.txt` enthalten den Technikschlüssel und müssen privat bleiben. Die Anleitungen `README.md` und `README.de.md` sowie `LICENSE`, `ASSETS.md` und `COPYRIGHT.txt` liegen neben `htdocs/`.

Beim ersten Build erzeugt das Skript einen eigenen Technikschlüssel. Ein erneuter Build am selben Ausgabepfad übernimmt ihn aus dem Kotori-Klick-Paket. Für einen neuen Schlüssel `-RotateToken` verwenden. Der Paketbau übernimmt keine lokalen Spielstände oder Uploads.

Voraussetzungen: Apache 2.4, `mod_rewrite`, `AllowOverride All`, PHP 7.4 oder neuer sowie Schreibrecht des PHP-Prozesses auf `htdocs/.private/`. Die `.htaccess`-Dateien und der versteckte Ordner `.private` müssen beim Hochladen mitkopiert werden. Vor produktivem Betrieb muss der Abruf von `/.private/control-token.txt` mit **403** gesperrt sein. Bei öffentlichen Netzen HTTPS verwenden.

## Dateirechte und ACLs

Nach der Installation den tatsächlichen Arbeitsbenutzer von Apache beziehungsweise PHP ermitteln:

```sh
ps -eo user,group,args | grep -E '[a]pache2|[h]ttpd|[p]hp-fpm'
```

Der als `root` laufende Apache-Masterprozess wird dabei ignoriert; maßgeblich sind die nicht privilegierten Apache-Worker oder der Benutzer des passenden PHP-FPM-Pools. In den folgenden Befehlen ist `www-data` nur ein Beispiel und muss durch diesen Benutzer ersetzt werden, wenn die Ausgabe einen anderen Namen zeigt. Die Befehle im installierten `htdocs`-Verzeichnis als `root` beziehungsweise mit `sudo` ausführen:

```sh
setfacl -m u:www-data:rwx,d:u:www-data:rwx .private .private/uploads
for file in .private/state.json .private/state.lock; do
    [ ! -e "$file" ] || setfacl -m u:www-data:rw- "$file"
done
setfacl -m u:www-data:r-x .private/templates
setfacl -m u:www-data:r-- .private/templates/admin.html .private/templates/stage.html .private/templates/image-preview.html .private/templates/stage-login.html
```

Die Schleife legt keine Spielstandsdateien an. Das Default-ACL auf `.private` und `.private/uploads` sorgt dafür, dass neu angelegte Dateien und Verzeichnisse die benötigten Rechte erben. Für `templates` werden die Rechte anschließend gezielt auf Lesen und Betreten des Verzeichnisses begrenzt; die HTML-Dateien erhalten kein Ausführungsrecht.

Eine Anzeige wie `drwxrwxr-x+` durch `ls -l` reicht zur Beurteilung nicht aus: Das `+` weist auf zusätzliche ACL-Einträge hin. Ein benannter Eintrag wie `user:www-data:r-x` übersteuert die normalen Gruppenrechte für diesen Benutzer, und ein Default-ACL kann `r-x` an neue Inhalte vererben. `chmod g+w` ändert bei einer erweiterten ACL nur die ACL-Maske; der benannte Eintrag bleibt `r-x` und gewährt deshalb weiterhin kein Schreibrecht. Nach der Installation und nach jedem Upload oder Update deshalb die effektiven ACLs prüfen:

```sh
getfacl -p .private .private/uploads .private/templates
sudo -u www-data test -w .private
sudo -u www-data test -w .private/uploads
[ ! -e .private/state.lock ] || sudo -u www-data test -w .private/state.lock
sudo -u www-data test -r .private/templates/admin.html
sudo -u www-data test -r .private/templates/stage.html
sudo -u www-data test -r .private/templates/image-preview.html
sudo -u www-data test -r .private/templates/stage-login.html
```

Auch bei erfolgreichen Tests `/api/state` nach Anmeldung auf gültiges JSON, den Upload und das Speichern eines Spielstands prüfen. Falls restriktive Rechte in einem übergeordneten Verzeichnis den Zugriff verhindern, helfen `namei -l` auf dem Installationspfad und `getfacl` auf den betroffenen Vorfahren. Weder `chmod 777` noch ein Eigentümerwechsel sind für diese Konfiguration nötig.

## Bühne und Technik

Die Bühne wird unter `/` geöffnet und verlangt bei einem frischen Browser das Anfangspasswort **knallbonbon**. **Vor öffentlichem Betrieb ein eigenes Bühnenpasswort setzen.** Die Technik ist unter `/admin?token=…` erreichbar. Eine Installation in einem Unterordner wie `/spiele/kotori-klick/` ist vorgesehen. Die Technikoberfläche verwendet den Paketlink und benötigt keinen Serverprozess auf dem Windows-Rechner. Bilder, Musik und Spielstand verbleiben im jeweiligen `.private`-Ordner des Webservers. Mehrere Browser können gleichzeitig Bühne und Technik anzeigen. Der gültige Techniklink meldet seinen Browser automatisch auch für die Bühne an. Die Bühnenanmeldung gewährt keine Technikrechte.

Die Anmeldung verwendet ein signiertes HttpOnly-Cookie mit SameSite=Lax und bei HTTPS Secure, gültig bis zum Browserende, längstens zwölf Stunden. Ohne Anmeldung oder gültigen Technikschlüssel liefern `/api/state`, Medien und Demo-Bilder HTTP 401. Nach dem Hochladen zuerst diese Sperre, dann die Anmeldung und den Zugriff auf den Spielstand prüfen. Cookies müssen im Browser erlaubt sein; PHP-Sessiondateien werden nicht benötigt. Bühnenpasswort und Techniklink vertraulich behandeln.

Ein eigenes Bühnenpasswort kann als mit PHP `password_hash` erzeugter Hash in `.private/stage-password.hash` hinterlegt werden. Die Datei enthält nur den Hash und benötigt Leserecht für PHP. Änderungen an Passwort oder Technikschlüssel machen bestehende Anmeldungen ungültig. Die Datei bei Updates beibehalten; ohne sie gilt das Anfangspasswort.

Das Spiel startet mit drei eigenen SVG-Demobildern aus `htdocs/demo/` und dem mitgelieferten Hintergrundsong. Beim ersten Aufruf ohne `state.json` prüft PHP den Song anhand von `.private/bundled-media/manifest.json`, legt eine Arbeitskopie in `.private/uploads/` an und wählt sie aus. PHP benötigt Leserecht auf das Manifest und die Musikdatei. Die Musik spielt erst nach Aktivierung im Technikfenster. Bei vorhandenem Spielstand bleiben Bildliste, Einstellungen und Musikauswahl erhalten.

Die anklickbare Verlaufsleiste im Technikfenster springt in Runde und Hintergrundsong zum gewählten Zeitpunkt. Laufende Runden laufen weiter; angehaltene bleiben angehalten. Ein Sprung vor dem Start oder vom Rundenende zurück pausiert an der gewählten Stelle, der Endpunkt löst das Bild auf. Pfeiltasten sowie Pos1/Ende sind am fokussierten Regler verfügbar. Die zwei Soundboard-Signale liegen als lokale WAV-Dateien im Paket und werden ausschließlich im Technikfenster abgespielt.

## Updates

Für ein Update zuerst die vorhandene Installation einschließlich `.private/` sichern. Anschließend die Anwendungsdateien aus `htdocs/` ersetzen, **auch `.private/templates/`, `.private/bundled-media/` und die `.htaccess`-Dateien**. Die vorhandenen Dateien `.private/state.json`, `.private/state.lock`, `.private/control-token.txt`, eine vorhandene `.private/stage-password.hash` sowie der Inhalt von `.private/uploads/` bleiben erhalten. Den `.private`-Ordner nicht als Ganzes ersetzen und seinen Technikschlüssel nicht mit dem aus einem anderen Paket überschreiben. Templates gehören zur Anwendung und müssen zusammen mit dem JavaScript aktualisiert werden.

Nach jedem Update die oben beschriebenen `setfacl`-Befehle erneut ausführen und mit `getfacl` sowie den Zugriffstests kontrollieren. FTP- und SFTP-Uploads können vorhandene ACLs ersetzen oder die Default-ACL-Vererbung anders behandeln als erwartet.

## Fehlerdiagnose und Integrationstests

Die Anwendung deaktiviert die optionale PCRE-JIT-Beschleunigung vor der ersten Regex-Auswertung. So benötigt sie keinen ausführbaren Speicher für reguläre Ausdrücke und funktioniert auch bei entsprechend eingeschränktem Hosting. Interne Fehler erscheinen im PHP-Errorlog mit dem Präfix `[Kotori-Klick]`; die öffentliche API zeigt weiterhin nur „Serverfehler.“. Bei HTTP 500 auf `/api/state` erlaubt dieser Logeintrag die Unterscheidung zwischen nicht lesbarem Spielstand, fehlenden Dateirechten und anderen Fehlern.

PHP-Integration lokal prüfen: `node apache/check-integration.mjs C:\Pfad\zu\php.exe`. Der Test verlangt PHP 8+ und prüft Authentifizierung, Einstellungen, Runde, Upload, Medien, Persistenz, deaktiviertes PCRE JIT, Fehlerprotokollierung und URL-Pfade in einem Unterordner. Die Anwendung bleibt mit PHP 7.4 kompatibel. Der Test verwendet den eingebauten PHP-Server; die Wirksamkeit der Apache-`.htaccess` muss auf dem Zielserver geprüft werden.

Musikdateien können auch direkt nach `htdocs/.private/uploads/` kopiert werden. Die Technik zeigt unter „Vorhandene Musikdatei“ erkannte MP3-, OGG- und WAV-Dateien bis 50 MB an. Die Erkennung prüft den Dateiinhalt; Unterordner und symbolische Links werden ausgelassen. Die Auswahl ist nur außerhalb einer laufenden oder pausierten Runde möglich. Musikwechsel, neue Musik-Uploads und das Entfernen der aktiven Auswahl bewahren die bisherigen Dateien zur erneuten Auswahl. Nur die aktive Auswahl wird über ihre Medien-ID ausgeliefert; das Uploadverzeichnis bleibt privat.

Die Integration prüft zusätzlich manuell abgelegte Musik, geschützte Bibliotheksabfragen und Auswahl, ungültige Dateinamen und Inhalte sowie den Erhalt vorhandener Dateien. Für diese Prüfungen PHP 8 verwenden.

© kotori web solutions Maren Arnhold, Berlin 2026 · CC BY-NC 4.0. Siehe [LICENSE](../LICENSE) und [ASSETS.md](../ASSETS.md).
