# Kotori-Klick

Deutsch · [English](README.md)

Ein Bilderratespiel für Bühnen, Feiern und Quizabende. Das Publikum errät ein Bild, das nach und nach sichtbar wird. Eine separate Technikoberfläche steuert die Runde; die Bühnenansicht hat keine Bedienelemente.

**Namensnennung:** kotori web solutions Maren Arnhold, Berlin 2026

**Lizenz:** [Creative Commons Namensnennung–Nicht kommerziell 4.0 International (CC BY-NC 4.0)](https://creativecommons.org/licenses/by-nc/4.0/deed.de) — siehe [LICENSE](LICENSE) und [Mediennachweise](ASSETS.md).

## Was das Spiel macht

- Bilder durch zufällige unregelmäßige Polygone aufdecken oder eine Verpixelung schrittweise reduzieren. Die Rundenzeit ist von 5 bis 300 Sekunden einstellbar.
- Bühne und Technik auf zwei Bildschirmen betreiben oder die Technik von einem weiteren Gerät im lokalen Netzwerk bedienen.
- Das vollständige Motiv und den aktuellen Bühnenzustand gleichzeitig in zwei Regievorschauen sehen. Beide lassen sich zusätzlich als eigene Fenster öffnen.
- Eigene Bilder hochladen, per Thumbnail auswählen und durch Ziehen sortieren. Die Rundenzahl folgt der Bildreihenfolge und lässt sich korrigieren.
- Runden starten, pausieren, fortsetzen, zurücksetzen, auflösen und zum nächsten Bild wechseln. Die anklickbare Verlaufsleiste springt gleichzeitig in Runde und Hintergrundsong.
- Hintergrundmusik mit jeweils einer Sekunde Ein- und Ausblendung sowie Ding-Ding-Ding und Mööp abspielen. Nur das Technikfenster spielt Audio; die Bühne bleibt stumm.
- Bilder, Musik und Einstellungen lokal über Neustarts hinweg behalten. Die Spieloberfläche ist auf Deutsch.

Mitgeliefert werden drei eigene SVG-Demomotive und der vom Urheber bereitgestellte Hintergrundsong. Veranstaltungsfotos und Vereinslogo sind nicht enthalten. Eigene Bilder (PNG, JPEG, WebP, GIF bis 25 MB) und Musik (MP3, OGG, WAV bis 50 MB) lassen sich im Technikfenster laden. Bei einer neuen Installation ist der Song bereits ausgewählt. Einmal „Musik im Technikfenster aktivieren“ anklicken, damit der Browser Audio erlaubt. Bei mehreren Technikfenstern Musik nur in einem aktivieren.

## Aus dem Quellordner starten

**Node.js 22 oder neuer** installieren und im Projektordner ausführen:

```sh
npm start
```

Eine Installation weiterer Abhängigkeiten ist nicht nötig. Unter Windows lässt sich auch `start.cmd` doppelklicken. Die Konsole zeigt die Bühnenadresse und einen Techniklink mit zufälligem Zugangsschlüssel. Den Techniklink öffnen und über „Bühnenfenster öffnen“ die Anzeige starten. Auf den zweiten Bildschirm ziehen und mit F11 ins Vollbild wechseln. Für andere Geräte die angezeigten lokalen IPv4-Adressen verwenden und gegebenenfalls den Zugriff im privaten Netzwerk erlauben.

Standardadresse ist `http://localhost:4177`. `PORT` und `HOST` können als Umgebungsvariablen gesetzt werden. Bei belegtem Port erklärt der Server, wie die laufende Instanz geöffnet oder ein anderer Port gewählt werden kann. Die Node-Version ist für ein vertrauenswürdiges lokales Netzwerk vorgesehen. Ihr direkter Bühnenlink verlangt kein Passwort; die Steuerung bleibt durch den Technikschlüssel geschützt.

Beim ersten Start entsteht `data/` mit `uploads/`, `state.json` und `control-token.txt`. Den Technikschlüssel vertraulich behandeln. Vor Updates `data/` sichern und beim Ersetzen der Anwendung erhalten. Bei einer neuen Installation wird nur der Hintergrundsong nach uploads kopiert; die drei Demomotive bleiben unter `public/demo/`. Bestehende Bildlisten und Musikauswahl bleiben bei Updates erhalten.

## Windows-portabel und Apache/PHP

Die Pakete werden getrennt ausgeliefert:

- **Windows:** `releases/Kotori-Klick-Windows-x64.zip` vollständig entpacken und `start.cmd` starten. Eine eigene Node-Laufzeit samt Lizenz liegt bei.
- **Apache:** `releases/Kotori-Klick-Apache-PHP.zip` verwenden. [apache/README.md](apache/README.md) und die erzeugte private `INSTALLATION.txt` beachten. Benötigt werden Apache 2.4 mit Rewrite-Unterstützung, PHP 7.4+ und beschreibbarer privater Datenspeicher. Hier verlangt der direkte Bühnenzugriff ein Passwort. Anfangspasswort ist `knallbonbon`; vor einem öffentlichen Einsatz ein eigenes Passwort setzen. Ein gültiger Techniklink gibt die Bühne im selben Browser automatisch frei. HTTPS verwenden.

Bei Apache-Updates `.private/state.json`, `.private/state.lock`, `.private/uploads/`, `.private/control-token.txt` und gegebenenfalls `.private/stage-password.hash` erhalten. Templates und Anwendungsdateien gemeinsam ersetzen. Dateirechte und wirksame ACLs nach Installation und jedem Update prüfen; die Apache-Anleitung enthält die Befehle.

## Bedienung

| Tastenkürzel | Aktion |
| --- | --- |
| Leertaste | Start / Pause / Fortsetzen |
| F | Bild auflösen |
| R | Runde zurücksetzen und Musik nach dem Ausblenden zurückspulen |
| N | Nächstes Bild und Musik nach dem Ausblenden zurückspulen |
| Alt + Pfeil auf / ab | Fokussiertes Bild in der Liste verschieben |
| Pfeiltasten / Pos1 / Ende | Fokussierte Verlaufsleiste bedienen |

Shortcuts gelten außerhalb von Eingabefeldern. Bilder lassen sich außerhalb einer laufenden Runde auswählen und sortieren. Die Vollbild- und Bühnenvorschau bleiben stumm.

## Entwicklung und Paketbau

```sh
npm test
```

Tests benötigen Node.js 22+. Für optionale PHP-Tests `KOTORI_TEST_PHP` auf eine **PHP-8+-Programmdatei** setzen. PHP 5 und 7 nicht für Tests verwenden; die Anwendung bleibt dennoch mit PHP 7.4 kompatibel.

Für Windows das offizielle `node-v24.19.0-win-x64.zip` und die zugehörige `SHASUMS256.txt` unter `.packaging/` ablegen und `./build-portable.ps1` in PowerShell ausführen (`-Force` ersetzt ein vorhandenes Paket). Alternativ `-NodeExePath` und `-NodeLicensePath` gemeinsam angeben. `./apache/build-apache.ps1` baut das Apache-Paket. Archive mit `./tests/check-packages.ps1` prüfen, den portablen Start mit `./test-portable.ps1`.

Gebautes Material, lokale Laufzeiten, Uploads, Schlüssel und private Medien sind von Git ausgeschlossen. Das Repository hat eine eigene Historie und übernimmt keine privaten Veranstaltungsbilder aus dem Vorgängerprojekt.

## Veranstaltungsgeschichte

Die veranstaltungsspezifische Vorgängerversion wurde bei der **AHA-Berlin e. V. an Silvester 2026** eingesetzt. Kotori-Klick ist die eigenständig gestaltete öffentliche Ausgabe; dieser historische Hinweis erscheint nicht auf den Spielbildschirmen.

## Lizenz und Namensnennung

Eigener Programmcode, Dokumentation, Demomotive, Symbol, Soundboard-Signale und der vom Urheber bereitgestellte Hintergrundsong stehen unter **CC BY-NC 4.0**. Bei nichtkommerzieller Weitergabe und Bearbeitung **kotori web solutions Maren Arnhold, Berlin 2026** nennen, die Lizenz verlinken und Änderungen kennzeichnen. Es gelten die vollständigen Lizenzbedingungen.

Die Lato-Schriftdateien behalten ihre beiliegende SIL Open Font License. Node.js liegt nur im portablen Paket bei und behält seine eigenen Lizenzbedingungen und Hinweise. [ASSETS.md](ASSETS.md) dokumentiert die Zuordnung. Selbst hochgeladene Dateien werden durch dieses Projekt nicht neu lizenziert.
