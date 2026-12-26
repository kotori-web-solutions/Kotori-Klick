<?php
declare(strict_types=1);

// Shared hosting may forbid executable memory. These small patterns need no JIT.
ini_set('pcre.jit', '0');

const DATA = __DIR__ . '/.private';
const UPLOADS = DATA . '/uploads';
const DEFAULT_STAGE_PASSWORD_HASH = '$2y$12$3EgvX/t273gQK4SUesxcA.VYzeRVH0UgNQ50DgDw6dxv8t0yPom9O';

function stage_password_hash(): string {
    $file = DATA . '/stage-password.hash';
    if (!file_exists($file)) return DEFAULT_STAGE_PASSWORD_HASH;
    $hash = trim((string) @file_get_contents($file));
    if (strlen($hash) > 255 || (password_get_info($hash)['algoName'] ?? 'unknown') === 'unknown') fail(500, 'Ungültiger Bühnenpasswort-Hash.');
    return $hash;
}
function stage_signature(string $purpose, string $value, string $base): string {
    $secret = trim((string) @file_get_contents(DATA . '/control-token.txt'));
    if ($secret === '') fail(500, 'Zugangsschlüssel fehlt.');
    return hash_hmac('sha256', $purpose . '|' . $base . '|' . $value, hash_hmac('sha256', stage_password_hash(), $secret, true));
}
function stage_ticket(string $purpose, string $base, int $lifetime): string {
    $value = (time() + $lifetime) . '.' . bin2hex(random_bytes(16));
    return $value . '.' . stage_signature($purpose, $value, $base);
}
function stage_ticket_valid(string $purpose, $ticket, string $base): bool {
    if (!is_string($ticket) || !preg_match('/^([0-9]{10})\.([a-f0-9]{32})\.([a-f0-9]{64})$/D', $ticket, $parts)) return false;
    return (int) $parts[1] > time() && hash_equals(stage_signature($purpose, $parts[1] . '.' . $parts[2], $base), $parts[3]);
}
function stage_cookie(string $name, string $value, string $base): void {
    setcookie($name, $value, ['expires' => 0, 'path' => $base, 'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off', 'httponly' => true, 'samesite' => 'Lax']);
}
function stage_grant(string $base): void { stage_cookie('kotori_stage', stage_ticket('stage', $base, 43200), $base); }
function stage_allowed(string $base): bool {
    // A viewer cookie never participates in technician authorization.
    if (stage_ticket_valid('stage', $_COOKIE['kotori_stage'] ?? '', $base)) return true;
    try { auth(); return true; } catch (RuntimeException $e) { if ($e->getCode() !== 401) throw $e; }
    return false;
}
function stage_require(string $base): void { if (!stage_allowed($base)) fail(401, 'Bühnenzugang erforderlich.'); }
function stage_login_page(string $base, int $status = 200, string $error = ''): void {
    $html = @file_get_contents(DATA . '/templates/stage-login.html');
    if ($html === false) fail(500, 'Oberfläche fehlt.');
    $csrf = stage_ticket('csrf', $base, 3600);
    stage_cookie('kotori_stage_csrf', $csrf, $base);
    http_response_code($status);
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: private, no-store');
    echo strtr($html, ['{{CSRF}}' => htmlspecialchars($csrf, ENT_QUOTES, 'UTF-8'), '{{ERROR}}' => htmlspecialchars($error, ENT_QUOTES, 'UTF-8'), '{{APP_VERSION}}' => '2.0.1']);
    exit;
}
function stage_login(string $base): void {
    if (!starts_with(strtolower($_SERVER['CONTENT_TYPE'] ?? ''), 'application/x-www-form-urlencoded')) fail(415, 'Formular erwartet.');
    $raw = file_get_contents('php://input', false, null, 0, 4097);
    if ($raw === false || strlen($raw) > 4096) fail(413, 'Anfrage zu groß.');
    parse_str($raw, $input);
    $csrf = $input['csrf'] ?? '';
    $cookie = $_COOKIE['kotori_stage_csrf'] ?? '';
    $scheme = !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off' ? 'https' : 'http';
    $origin = $_SERVER['HTTP_ORIGIN'] ?? null;
    // no-referrer may serialize a same-origin form's Origin as "null".
    // The signed double-submit token remains mandatory in that case.
    if (($origin !== null && $origin !== 'null' && $origin !== $scheme . '://' . ($_SERVER['HTTP_HOST'] ?? '')) || !is_string($csrf) || !is_string($cookie) || !hash_equals($cookie, $csrf) || !stage_ticket_valid('csrf', $csrf, $base)) {
        stage_login_page($base, 403, 'Bitte die Seite neu laden und erneut anmelden.');
    }
    $password = $input['password'] ?? null;
    if (!is_string($password) || strlen($password) > 1024 || !password_verify($password, stage_password_hash())) stage_login_page($base, 401, 'Das Passwort ist nicht korrekt.');
    stage_grant($base);
    header('Cache-Control: private, no-store');
    header('Location: ' . $base, true, 303);
    exit;
}

function starts_with(string $value, string $prefix): bool {
    return substr($value, 0, strlen($prefix)) === $prefix;
}
function fail(int $status, string $message): void {
    throw new RuntimeException($message, $status);
}
function respond(int $status, array $value): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
function defaults(): array {
    $state = [
        'settings' => ['mode' => 'polygons', 'duration' => 45, 'musicVolume' => 0.6],
        'images' => [
            ['id' => 'one', 'name' => 'Leuchtturm', 'mime' => 'image/svg+xml'],
            ['id' => 'two', 'name' => 'Heißluftballon', 'mime' => 'image/svg+xml'],
            ['id' => 'three', 'name' => 'Fahrrad', 'mime' => 'image/svg+xml'],
        ],
        'music' => null, 'selectedId' => 'one', 'phase' => 'idle',
        'elapsedMs' => 0, 'startedAt' => null, 'roundOffset' => 0, 'seekRevision' => 0, 'seed' => bin2hex(random_bytes(16)),
    ];
    $manifestFile = DATA . '/bundled-media/manifest.json';
    if (!file_exists($manifestFile)) return $state;
    $manifest = json_decode(ltrim((string) file_get_contents($manifestFile), "\xEF\xBB\xBF"), true);
    if (!is_array($manifest) || ($manifest['version'] ?? null) !== 1 || !is_array($manifest['images'] ?? null) || !is_array($manifest['music'] ?? null)) fail(500, 'Ungültiges Standardmedien-Manifest.');
    if (!is_dir(UPLOADS) && !mkdir(UPLOADS, 0700, true)) fail(500, 'Uploadverzeichnis fehlt.');
    $ids = [];
    foreach (array_merge($manifest['images'], [$manifest['music']]) as $entry) {
        if (!is_array($entry) || !preg_match('/^[a-f0-9]{32}$/D', $entry['id'] ?? '') || isset($ids[$entry['id']]) || !preg_match('/^seed-[a-f0-9]{32}\.(jpg|png|webp|mp3)$/D', $entry['file'] ?? '') || !preg_match('/^[a-f0-9]{64}$/D', $entry['sha256'] ?? '') || !is_string($entry['name'] ?? null) || !in_array($entry['mime'] ?? '', ['image/jpeg', 'image/png', 'image/webp', 'audio/mpeg'], true)) fail(500, 'Ungültiger Standardmedien-Eintrag.');
        $ids[$entry['id']] = true;
        $bytes = file_get_contents(DATA . '/bundled-media/' . $entry['file']);
        if ($bytes === false || hash('sha256', $bytes) !== $entry['sha256']) fail(500, 'Standardmedium beschädigt.');
        $target = UPLOADS . '/' . $entry['file'];
        if (file_exists($target) || is_link($target)) {
            if (is_link($target) || !is_file($target) || hash_file('sha256', $target) !== $entry['sha256']) fail(500, 'Standardmedium kollidiert mit vorhandener Datei.');
        } else {
            $stream = fopen($target, 'xb');
            if (!$stream) fail(500, 'Standardmedium konnte nicht angelegt werden.');
            try { if (fwrite($stream, $bytes) !== strlen($bytes)) fail(500, 'Standardmedium konnte nicht gespeichert werden.'); }
            finally { fclose($stream); }
        }
    }
    $clean = function (array $entry): array { unset($entry['sha256']); return $entry; };
    // Keep the built-in SVG demonstrations when only music is bundled.
    if ($manifest['images']) {
        $state['images'] = array_map($clean, $manifest['images']);
        $state['selectedId'] = $state['images'][0]['id'];
    }
    $state['music'] = $clean($manifest['music']);
    return $state;
}
function now_ms(): int { return (int) round(microtime(true) * 1000); }
function load_state(): array {
    $file = DATA . '/state.json';
    if (!is_file($file)) return defaults();
    $state = json_decode((string) file_get_contents($file), true);
    if (!is_array($state)) fail(500, 'Spielstand konnte nicht gelesen werden.');
    return $state;
}
function save_state(array $state): void {
    $file = DATA . '/state.json';
    $temp = DATA . '/state-' . bin2hex(random_bytes(8)) . '.tmp';
    $json = json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if ($json === false || file_put_contents($temp, $json, LOCK_EX) === false || !rename($temp, $file)) {
        @unlink($temp); fail(500, 'Spielstand konnte nicht gespeichert werden.');
    }
}
function elapsed(array $s): int {
    $ms = (int) $s['elapsedMs'];
    if ($s['phase'] === 'running') $ms += max(0, now_ms() - (int) $s['startedAt']);
    return min((int) $s['settings']['duration'] * 1000, $ms);
}
function settle(array &$s): void {
    if ($s['phase'] === 'running' && elapsed($s) >= (int) $s['settings']['duration'] * 1000) {
        $s['phase'] = 'finished'; $s['elapsedMs'] = (int) $s['settings']['duration'] * 1000; $s['startedAt'] = null;
    }
}
function image_number(array $s): int {
    $index = array_search($s['selectedId'], array_column($s['images'], 'id'), true);
    return $index === false ? 1 : $index + 1;
}
function snapshot(array &$s): array {
    settle($s);
    $image = null;
    foreach ($s['images'] as $candidate) if ($candidate['id'] === $s['selectedId']) { $image = $candidate; break; }
    return [
        'settings' => $s['settings'], 'images' => $s['images'], 'music' => $s['music'],
        'selectedId' => $s['selectedId'], 'image' => $image, 'phase' => $s['phase'],
        'elapsedMs' => elapsed($s), 'serverNow' => now_ms(), 'startedAt' => $s['startedAt'],
        'round' => max(1, image_number($s) + (int) ($s['roundOffset'] ?? 0)), 'seed' => $s['seed'],
        'seekRevision' => (int) ($s['seekRevision'] ?? 0),
    ];
}
function editable(array $s, bool $allowPaused = false): void {
    if ($s['phase'] === 'running' || ($s['phase'] === 'paused' && !$allowPaused)) fail(409, 'Runde zuerst zurücksetzen.');
}
function body(): array {
    if (!starts_with(strtolower($_SERVER['CONTENT_TYPE'] ?? ''), 'application/json')) fail(415, 'JSON erwartet.');
    $raw = file_get_contents('php://input', false, null, 0, 32769);
    if ($raw === false || strlen($raw) > 32768) fail(413, 'Anfrage zu groß.');
    $value = json_decode($raw, true);
    if (!is_array($value)) fail(400, 'Ungültiges JSON.');
    return $value;
}
function auth(): void {
    $token = trim((string) @file_get_contents(DATA . '/control-token.txt'));
    $given = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if (starts_with($given, 'Bearer ')) $given = substr($given, 7);
    else $given = $_GET['token'] ?? '';
    if ($token === '' || !is_string($given) || !hash_equals($token, $given)) fail(401, 'Technikzugang erforderlich.');
}
function with_state(callable $fn): void {
    if (!is_dir(DATA) || !is_writable(DATA)) fail(500, 'Datenverzeichnis ist nicht beschreibbar.');
    $lock = fopen(DATA . '/state.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX)) fail(500, 'Spielstand ist nicht verfügbar.');
    try {
        $isNew = !is_file(DATA . '/state.json');
        $state = load_state();
        $before = serialize($state);
        settle($state);
        [$status, $result] = $fn($state);
        if ($isNew || serialize($state) !== $before) save_state($state);
        flock($lock, LOCK_UN); fclose($lock);
        respond($status, $result);
    } catch (Throwable $e) {
        flock($lock, LOCK_UN); fclose($lock);
        throw $e;
    }
}
function normalize_name(string $name): string {
    $name = preg_replace('/[\x00-\x1f<>]/u', '', $name) ?? 'Datei';
    return implode('', array_slice(preg_split('//u', $name ?: 'Datei', -1, PREG_SPLIT_NO_EMPTY) ?: [], 0, 100));
}
function music_types(string $head): array {
    return [
        ['audio/mpeg', 'mp3', starts_with($head, 'ID3') || (strlen($head) >= 2 && ord($head[0]) === 255 && (ord($head[1]) & 224) === 224)],
        ['audio/ogg', 'ogg', starts_with($head, 'OggS')],
        ['audio/wav', 'wav', starts_with($head, 'RIFF') && substr($head, 8, 4) === 'WAVE'],
    ];
}
function checked_music_file($name): array {
    if (!is_string($name) || $name === '' || $name === '.' || $name === '..' || preg_match('~[\\\\/\x00-\x1f:]~', $name) || basename($name) !== $name) fail(400, 'Ungültiger Dateiname.');
    $file = UPLOADS . '/' . $name;
    $directory = realpath(UPLOADS);
    $resolved = realpath($file);
    if ($directory === false || $resolved === false || dirname($resolved) !== $directory || is_link($file) || !is_file($file) || !is_readable($file)) fail(404, 'Musikdatei nicht gefunden.');
    $size = filesize($file);
    if ($size === false || $size > 50000000) fail(413, 'Datei zu groß.');
    $stream = @fopen($file, 'rb');
    if (!$stream) fail(404, 'Musikdatei nicht lesbar.');
    $head = fread($stream, 16);
    fclose($stream);
    if ($head !== false) foreach (music_types($head) as [$mime, $ext, $ok]) if ($ok) return ['file' => $name, 'name' => $name, 'mime' => $mime];
    fail(415, 'Dateiformat nicht unterstützt.');
}
function music_library(array $s): array {
    $files = [];
    foreach (@scandir(UPLOADS) ?: [] as $name) {
        try { $entry = checked_music_file($name); }
        catch (RuntimeException $e) { continue; }
        if (($s['music']['file'] ?? null) === $name) $entry['name'] = $s['music']['name'];
        $files[] = $entry;
    }
    return ['files' => $files];
}
function checked_upload(string $kind): array {
    $max = $kind === 'image' ? 25000000 : 50000000;
    $stream = fopen('php://input', 'rb');
    $bytes = $stream ? stream_get_contents($stream, $max + 1) : false;
    if ($stream) fclose($stream);
    if ($bytes === false || strlen($bytes) > $max) fail(413, 'Datei zu groß.');
    $head = substr($bytes, 0, 16);
    $types = $kind === 'image' ? [
        ['image/png', 'png', starts_with($head, "\x89PNG\r\n\x1a\n")],
        ['image/jpeg', 'jpg', starts_with($head, "\xff\xd8\xff")],
        ['image/webp', 'webp', starts_with($head, 'RIFF') && substr($head, 8, 4) === 'WEBP'],
        ['image/gif', 'gif', starts_with($head, 'GIF87a') || starts_with($head, 'GIF89a')],
    ] : music_types($head);
    foreach ($types as [$mime, $ext, $ok]) if ($ok) return [$bytes, $mime, $ext];
    fail(415, 'Dateiformat nicht unterstützt.');
}
function route(): void {
    $script = str_replace('\\', '/', $_SERVER['SCRIPT_NAME'] ?? '/index.php');
    $base = substr($script, 0, -strlen('index.php'));
    $path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
    if (!starts_with($path, $base)) fail(404, 'Nicht gefunden.');
    $path = '/' . ltrim(substr($path, strlen($base)), '/');
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: no-referrer');
    header("Content-Security-Policy: default-src 'self'; img-src 'self' data:; media-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'");
    if ($method === 'POST' && $path === '/stage-login') stage_login($base);
    if ($method === 'GET' && in_array($path, ['/', '/admin', '/image-preview'], true)) {
        if ($path !== '/') auth();
        if ($path === '/' && !stage_allowed($base)) stage_login_page($base);
        if ($path !== '/' || !stage_ticket_valid('stage', $_COOKIE['kotori_stage'] ?? '', $base)) stage_grant($base);
        $name = $path === '/' ? 'stage.html' : ($path === '/admin' ? 'admin.html' : 'image-preview.html');
        $html = @file_get_contents(DATA . '/templates/' . $name);
        if ($html === false) fail(500, 'Oberfläche fehlt.');
        header('Content-Type: text/html; charset=utf-8'); header('Cache-Control: private, no-store');
        echo $html; exit;
    }
    if ($method === 'GET' && $path === '/api/network') {
        auth();
        $host = $_SERVER['HTTP_HOST'] ?? 'localhost';
        if (!preg_match('/^[a-zA-Z0-9.\-:\[\]]+$/', $host)) fail(400, 'Ungültiger Host.');
        $scheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';
        respond(200, ['bases' => ["$scheme://$host$base"]]);
    }
    if ($method === 'GET' && $path === '/api/state') {
        stage_require($base);
        with_state(function (&$s) { return [200, snapshot($s)]; });
    }
    if ($method === 'GET' && starts_with($path, '/demo/')) {
        stage_require($base);
        if (!preg_match('~^/demo/(one|two|three)\.svg$~D', $path, $match)) fail(404, 'Nicht gefunden.');
        $file = __DIR__ . '/demo/' . $match[1] . '.svg';
        if (!is_file($file)) fail(404, 'Datei nicht gefunden.');
        header('Content-Type: image/svg+xml'); header('Cache-Control: private, no-store');
        readfile($file); exit;
    }
    if ($method === 'GET' && preg_match('~^/media/([a-f0-9]{32})$~', $path, $match)) {
        stage_require($base);
        header('Cache-Control: private, no-store');
        $s = load_state();
        $item = null;
        foreach (array_merge($s['images'], $s['music'] ? [$s['music']] : []) as $candidate) if ($candidate['id'] === $match[1]) { $item = $candidate; break; }
        if (!$item || empty($item['file'])) fail(404, 'Datei nicht gefunden.');
        $file = UPLOADS . '/' . basename($item['file']);
        if (!is_file($file)) fail(404, 'Datei nicht gefunden.');
        $size = filesize($file);
        if ($size === false) fail(404, 'Datei nicht gefunden.');
        $start = 0; $end = $size - 1;
        $range = $_SERVER['HTTP_RANGE'] ?? null;
        header('Accept-Ranges: bytes');
        if ($range !== null) {
            $valid = preg_match('/^bytes=(\d*)-(\d*)$/D', $range, $parts) && ($parts[1] !== '' || $parts[2] !== '');
            if ($valid) {
                $valid = ($parts[1] === '' || (float) $parts[1] <= 9007199254740991) && ($parts[2] === '' || (float) $parts[2] <= 9007199254740991);
                if ($parts[1] !== '') { $start = (int) $parts[1]; $end = $parts[2] !== '' ? (int) $parts[2] : $size - 1; }
                else { $suffix = (int) $parts[2]; $valid = $valid && $suffix > 0; $start = max(0, $size - $suffix); }
                $valid = $valid && $start >= 0 && $start < $size && $end >= $start;
            }
            if (!$valid) { http_response_code(416); header('Content-Range: bytes */' . $size); header('Content-Length: 0'); exit; }
            $end = min($end, $size - 1);
            http_response_code(206); header("Content-Range: bytes $start-$end/$size");
        }
        $stream = fopen($file, 'rb');
        if (!$stream || fseek($stream, $start) !== 0) fail(500, 'Datei nicht lesbar.');
        header('Content-Type: ' . $item['mime']); header('Cache-Control: private, no-store');
        $remaining = max(0, $end - $start + 1);
        header('Content-Length: ' . $remaining);
        try {
            while ($remaining > 0 && !feof($stream) && !connection_aborted()) {
                $chunk = fread($stream, min(65536, $remaining));
                if ($chunk === false || $chunk === '') break;
                echo $chunk; $remaining -= strlen($chunk);
            }
        } finally { fclose($stream); }
        exit;
    }
    if (!starts_with($path, '/api/')) fail(404, 'Nicht gefunden.');
    auth();
    if ($method === 'GET' && $path === '/api/music/library') {
        with_state(function (&$s) { return [200, music_library($s)]; });
    }
    if ($method !== 'POST') fail(404, 'Nicht gefunden.');
    if ($path === '/api/upload') {
        $kind = $_GET['kind'] ?? '';
        if ($kind !== 'image' && $kind !== 'music') fail(400, 'Uploadart fehlt.');
        [$bytes, $mime, $ext] = checked_upload($kind);
        with_state(function (&$s) use ($kind, $bytes, $mime, $ext) {
            editable($s);
            if (!is_dir(UPLOADS) && !mkdir(UPLOADS, 0700, true)) fail(500, 'Uploadverzeichnis fehlt.');
            $id = bin2hex(random_bytes(16)); $filename = "$id.$ext";
            if (file_put_contents(UPLOADS . '/' . $filename, $bytes, LOCK_EX) === false) fail(500, 'Datei konnte nicht gespeichert werden.');
            $entry = ['id' => $id, 'name' => normalize_name((string) ($_GET['name'] ?? 'Datei')), 'file' => $filename, 'mime' => $mime];
            if ($kind === 'image') {
                $s['images'][] = $entry; if (!$s['selectedId']) $s['selectedId'] = $id;
            } else {
                $s['music'] = $entry;
            }
            return [201, snapshot($s)];
        });
    }
    $input = body();
    with_state(function (&$s) use ($path, $input) {
        $duration = (int) $s['settings']['duration'];
        switch ($path) {
            case '/api/seek':
                $target = $input['elapsedMs'] ?? null;
                if (!is_int($target) || $target < 0 || $target > $duration * 1000) fail(400, 'Ungültiger Zeitpunkt.');
                if (!in_array($s['selectedId'], array_column($s['images'], 'id'), true)) fail(409, 'Bitte zuerst ein Bild auswählen.');
                $running = $s['phase'] === 'running';
                $s['elapsedMs'] = $target;
                $s['phase'] = $target === $duration * 1000 ? 'finished' : ($running ? 'running' : 'paused');
                $s['startedAt'] = $s['phase'] === 'running' ? now_ms() : null;
                $s['seekRevision'] = (int) ($s['seekRevision'] ?? 0) + 1;
                break;
            case '/api/action':
                switch ($input['type'] ?? '') {
                    case 'toggle':
                        if ($s['phase'] === 'running') { $s['elapsedMs'] = elapsed($s); $s['startedAt'] = null; $s['phase'] = 'paused'; }
                        elseif ($s['phase'] === 'idle' || $s['phase'] === 'paused') {
                            if (!$s['selectedId']) fail(409, 'Bitte zuerst ein Bild auswählen.');
                            if ($s['phase'] === 'idle') { $s['seed'] = bin2hex(random_bytes(16)); }
                            $s['startedAt'] = now_ms(); $s['phase'] = 'running';
                        }
                        break;
                    case 'reset': $s['phase'] = 'idle'; $s['elapsedMs'] = 0; $s['startedAt'] = null; $s['seed'] = bin2hex(random_bytes(16)); break;
                    case 'reveal':
                        if (!$s['selectedId'] || $s['phase'] === 'idle') fail(409, 'Keine laufende Runde.');
                        $s['phase'] = 'finished'; $s['elapsedMs'] = $duration * 1000; $s['startedAt'] = null; break;
                    case 'next':
                        $s['phase'] = 'idle'; $s['elapsedMs'] = 0; $s['startedAt'] = null; $s['seed'] = bin2hex(random_bytes(16));
                        if ($s['images']) {
                            $ids = array_column($s['images'], 'id'); $i = array_search($s['selectedId'], $ids, true);
                            $s['selectedId'] = $ids[(($i === false ? -1 : $i) + 1) % count($ids)];
                        } break;
                    default: fail(400, 'Unbekannte Aktion.');
                } break;
            case '/api/settings':
                editable($s);
                if (!in_array($input['mode'] ?? null, ['polygons', 'pixels'], true) || !is_int($input['duration'] ?? null) || $input['duration'] < 5 || $input['duration'] > 300) fail(400, 'Bitte Modus und 5–300 Sekunden wählen.');
                $s['settings']['mode'] = $input['mode']; $s['settings']['duration'] = $input['duration'];
                $s['phase'] = 'idle'; $s['elapsedMs'] = 0; $s['startedAt'] = null; break;
            case '/api/select':
                editable($s, true); $ids = array_column($s['images'], 'id');
                if (!in_array($input['id'] ?? null, $ids, true)) fail(404, 'Bild nicht gefunden.');
                $s['selectedId'] = $input['id']; $s['phase'] = 'idle'; $s['elapsedMs'] = 0; $s['startedAt'] = null; break;
            case '/api/reorder':
                editable($s, true); $ids = array_column($s['images'], 'id'); $new = $input['ids'] ?? null;
                if (!is_array($new) || count($new) !== count($ids) || count(array_unique($new)) !== count($ids) || array_diff($new, $ids)) fail(400, 'Ungültige Reihenfolge.');
                $ordered = []; foreach ($new as $id) foreach ($s['images'] as $item) if ($item['id'] === $id) $ordered[] = $item;
                $s['images'] = $ordered; break;
            case '/api/remove':
                editable($s); $index = array_search($input['id'] ?? null, array_column($s['images'], 'id'), true);
                if ($index === false) fail(404, 'Bild nicht gefunden.');
                $removed = array_splice($s['images'], $index, 1)[0];
                if ($s['selectedId'] === $removed['id']) $s['selectedId'] = $s['images'][0]['id'] ?? null;
                $s['phase'] = 'idle'; $s['elapsedMs'] = 0; $s['startedAt'] = null;
                if (!empty($removed['file'])) @unlink(UPLOADS . '/' . basename($removed['file'])); break;
            case '/api/music/select':
                editable($s);
                $entry = checked_music_file($input['file'] ?? null);
                if (($s['music']['file'] ?? null) !== $entry['file']) {
                    $entry['id'] = bin2hex(random_bytes(16));
                    $s['music'] = $entry;
                }
                break;
            case '/api/music/remove':
                editable($s); $s['music'] = null; break;
            case '/api/round':
                if (!is_int($input['round'] ?? null) || $input['round'] < 1 || $input['round'] > 999999) fail(400, 'Ungültige Rundennummer.');
                $s['roundOffset'] = $input['round'] - image_number($s); break;
            case '/api/volume':
                if (!isset($input['volume']) || !is_numeric($input['volume']) || $input['volume'] < 0 || $input['volume'] > 1) fail(400, 'Ungültige Lautstärke.');
                $s['settings']['musicVolume'] = (float) $input['volume']; break;
            default: fail(404, 'Nicht gefunden.');
        }
        return [200, snapshot($s)];
    });
}
try { route(); }
catch (Throwable $e) {
    $status = (int) $e->getCode();
    if ($status < 400 || $status > 599) $status = 500;
    if ($status >= 500) {
        error_log('[Kotori-Klick] ' . get_class($e) . ': ' . str_replace(["\r", "\n"], ' ', $e->getMessage()) . ' in ' . $e->getFile() . ':' . $e->getLine());
    }
    respond($status, ['error' => $status < 500 ? $e->getMessage() : 'Serverfehler.']);
}
