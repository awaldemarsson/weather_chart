<?php
/*
 * Template: build stations.json from the same data your tile scripts use.
 * Run it from whatever currently refreshes the data and update.txt
 * (a one.com scheduled task, or include it at the end of the ingest script).
 * Browsers check the file every 30 s and only download it when it has changed.
 *
 * Replace load_vvis() / load_smhi() with the queries that tile.php and
 * tile_smhi.php already do. Everything else can stay as is.
 */

function load_vvis(): array {
    // Example – replace with your own query:
    // $rows = $pdo->query("SELECT id, name, lat, lon, obs_time, vis_km, wind_ms, wind_dir, temp FROM vvis_latest");
    $rows = [];
    $out = [];
    foreach ($rows as $r) {
        $out[] = [
            'id'     => 'vvis:' . $r['id'],
            'src'    => 'vvis',
            'name'   => $r['name'],
            'lat'    => (float)$r['lat'],
            'lon'    => (float)$r['lon'],
            'time'   => gmdate('Y-m-d\TH:i:s\Z', strtotime($r['obs_time'])),
            'params' => array_filter([
                'vis' => num($r['vis_km']),
                'ws'  => num($r['wind_ms']),
                'wd'  => num($r['wind_dir']),
                't'   => num($r['temp']),
            ], fn($v) => $v !== null),
        ];
    }
    return $out;
}

function load_smhi(): array {
    // Same shape, 'src' => 'smhi', 'id' => 'smhi:<station number>'
    return [];
}

function num($v) {
    return ($v === null || $v === '' || !is_numeric($v)) ? null : round((float)$v, 1);
}

$stations = array_merge(load_vvis(), load_smhi());
$target   = __DIR__ . '/stations.json';
$flags    = JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION;

// Leave the file untouched when no station changed. Browsers then keep getting
// "304 Not Modified" and download nothing.
if (is_file($target)) {
    $old = json_decode(file_get_contents($target), true);
    if (is_array($old) && isset($old['stations'])
        && json_encode($old['stations'], $flags) === json_encode($stations, $flags)) {
        exit(0);
    }
}

$doc = [
    'time'     => gmdate('Y-m-d\TH:i:s\Z'),
    'stations' => $stations,
];

// Atomic write: a browser never receives a half-written file.
$tmp = $target . '.tmp';
file_put_contents($tmp, json_encode($doc, $flags));
rename($tmp, $target);
