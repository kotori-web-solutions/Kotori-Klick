# Kotori-Klick

[Deutsch](README.de.md) · English

A live picture-reveal quiz for stages, parties, and quiz nights. The audience guesses a picture while it gradually appears. A technician controls the game from a separate screen; the audience view has no controls.

**Attribution:** kotori web solutions Maren Arnhold, Berlin 2026

**License:** [Creative Commons Attribution-NonCommercial 4.0 International (CC BY-NC 4.0)](https://creativecommons.org/licenses/by-nc/4.0/) — see [LICENSE](LICENSE) and [asset credits](ASSETS.md).

## What the game does

- Reveal a picture by removing random irregular polygons or gradually reducing pixelation. Set each round to 5–300 seconds.
- Run the audience view and technician screen on two monitors, or use another device on the same local network.
- See both the complete picture and a live preview of the audience view. Open either preview in its own window.
- Upload pictures, select a thumbnail, and arrange the playlist with drag and drop. Round numbers follow the playlist and can be adjusted.
- Start, pause, resume, reset, reveal, or advance using buttons and keyboard shortcuts. Click the timeline to seek within a round and the background song together.
- Play background music with one-second fade-in and fade-out, plus a correct-answer bell and wrong-answer buzzer. All audio comes from the technician window; the stage stays silent.
- Keep pictures, music, and settings locally between restarts. The interface is currently in German.

This edition contains three original SVG demo illustrations and the owner-provided background song. It contains no event photographs or association logo. Add your own pictures (PNG, JPEG, WebP, GIF; up to 25 MB each) and permitted music (MP3, OGG, WAV; up to 50 MB) in the technician screen. The song is selected automatically on a fresh installation; click the music activation button once to allow playback in the browser. Enable music in only one technician window.

## Start from source

Install **Node.js 22 or newer**, then run:

```sh
npm start
```

No dependency installation is needed. On Windows, you can also double-click `start.cmd`. The console prints the stage URL and a technician URL containing a random access token. Open the technician URL, then use “Bühnenfenster öffnen” to open the stage. Move it to the second screen and press F11 for fullscreen. For another device, use the local IPv4 URLs printed by the server and allow access on the private network.

The default address is `http://localhost:4177`. Set `PORT` and `HOST` as environment variables to change the listener. If the port is occupied, the server explains how to open the existing instance or choose a different port. The Node version is intended for a trusted local network. The direct stage URL has no password; the technician token remains required for controls.

Data is created under `data/`, including `uploads/`, `state.json`, and `control-token.txt`. Keep the token private. Back up `data/` before updates and preserve it when replacing application files. A new installation copies only the background song into uploads; the demo illustrations remain under `public/demo/`. Existing playlists and music choices are preserved on update.

## Portable Windows and Apache/PHP

The distributions are separate:

- **Windows:** fully extract `releases/Kotori-Klick-Windows-x64.zip` and run `start.cmd`. The package includes its own Node runtime and license.
- **Apache:** use `releases/Kotori-Klick-Apache-PHP.zip`. Follow [apache/README.md](apache/README.md) and the generated private `INSTALLATION.txt`. Apache 2.4, rewrite support, PHP 7.4+, and writable private storage are required. Unlike the Node version, direct access to the stage is protected by a password. The initial password is `knallbonbon`; set your own password before public deployment. A valid technician link grants stage access to that browser automatically. Use HTTPS.

Apache updates must preserve `.private/state.json`, `.private/state.lock`, `.private/uploads/`, `.private/control-token.txt`, and any `.private/stage-password.hash`. Replace application templates and assets together. Check the effective filesystem ACLs after installation and every update; the Apache guide includes the commands.

## Controls

| Shortcut | Action |
| --- | --- |
| Space | Start / pause / resume |
| F | Reveal the picture |
| R | Reset the round and rewind music after fading out |
| N | Next picture and rewind music after fading out |
| Alt + Up / Down | Reorder the focused playlist item |
| Arrow keys / Home / End | Seek the focused timeline |

Shortcuts are ignored while typing in an input. Images can be selected and reordered outside an active round. The complete-picture and stage previews are always silent.

## Development and packages

```sh
npm test
```

Tests require Node.js 22+. PHP tests are optional: set `KOTORI_TEST_PHP` to a **PHP 8+** executable. PHP 5 and 7 must not be used for testing, while application syntax stays compatible with PHP 7.4.

For a Windows build, place the official `node-v24.19.0-win-x64.zip` and `SHASUMS256.txt` in the ignored `.packaging/` folder, then run `./build-portable.ps1` in PowerShell (`-Force` replaces an existing package). Alternatively supply both `-NodeExePath` and `-NodeLicensePath`. Run `./apache/build-apache.ps1` for the Apache distribution. Check archives with `./tests/check-packages.ps1` and the Windows start with `./test-portable.ps1`.

Build output, local runtimes, uploads, credentials, and private media are excluded from Git. The repository has an independent history and includes no private event assets from its predecessor.

## Event history

The event-specific predecessor was used at **AHA-Berlin e. V. on New Year's Eve 2026**. Kotori-Klick is the independently branded public edition; that historical note is not part of the game screens.

## License and attribution

Original project code, documentation, demo illustrations, icon, soundboard effects, and the owner-provided background song are licensed under **CC BY-NC 4.0**. Credit **kotori web solutions Maren Arnhold, Berlin 2026**, include a link to the license, and indicate changes. The license permits noncommercial sharing and adaptation under its terms.

Lato fonts retain their bundled SIL Open Font License. Node.js, included only in portable builds, retains its own license and notices. See [ASSETS.md](ASSETS.md) for the scope of each asset license. Uploaded files are not relicensed by this project.
