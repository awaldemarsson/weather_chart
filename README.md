# VVIS live station map

The map no longer uses server-rendered tiles for the observations. The browser fetches all station data as one JSON file and draws each station itself as a Leaflet marker. Switching between parameters happens in the browser, so the server never has to draw a new tile.

The page runs on ordinary shared PHP hosting (one.com web hotel) with no extra server process:

```
 data refresh ──► make_stations.php ──► stations.json ◄── browser asks every 30 s:
                  (only rewrites the file                 "changed since <time>?"
                   when something changed)                 Apache: 304 Not Modified (no data)
                                                           or 200 + new file
```

## Files

| File | Where it goes | What it does |
|---|---|---|
| `index.html` | `/vvis/` | Replaces the current page. Keeps your `leaflet.js` / `leaflet.css` (1.9.4) |
| `vvis-live.js` | `/vvis/` | All client logic: markers, parameter menu, legend, popups, polling |
| `vvis.css` | `/vvis/` | Replaces the current one: same status box, plus label styles |
| `make_stations.php` | `/vvis/` | Template: writes `stations.json` from the same data as `tile*.php` |
| `htaccess-snippet.txt` | `/vvis/.htaccess` | No browser caching of `stations.json`, gzip for JSON |
| `stations.example.json` | – | Example of the file format |

`tile.php`, `tile_smhi.php`, `tile_wind.php` and `update.txt` are no longer used by the page. You can remove them once the new page works.

## Getting it running

1. Fill in `load_vvis()` and `load_smhi()` in `make_stations.php` with the queries your `tile*.php` scripts already do.
2. Run `make_stations.php` wherever the data is refreshed today. You can call it at the end of the ingest script, or as a scheduled task in the one.com control panel. Open `/vvis/stations.json` in a browser to check it.
3. Add the lines from `htaccess-snippet.txt` to `/vvis/.htaccess`.
4. Upload `index.html`, `vvis-live.js` and `vvis.css`.

## How the updates work

* Every 30 seconds, the browser asks for `stations.json` with an `If-Modified-Since` header. If the file hasn't changed, Apache answers `304 Not Modified` with no body. That is a few hundred bytes and uses no PHP at all, because the file is static.
* `make_stations.php` writes the file only when at least one station changed. It writes to a temporary file and renames it, so no visitor ever receives a half-written file.
* When the file has changed, the browser downloads it and redraws only the stations whose data differs.
* Polling stops while the tab is in the background, and the page checks immediately when the tab is shown again.
* The **Uppdatera** button fetches the file at once.
* The status box shows the time of the data and when the server was last checked. The dot is green when data is OK and red when the file could not be fetched; the page keeps trying.
* To change the interval, edit `pollMs` in `vvis-live.js`.

## File format

One object per station. `params` maps each parameter name to its value:

```json
{
  "time": "2026-12-03T18:30:00Z",
  "stations": [
    { "id": "vvis:1401", "src": "vvis", "name": "Arlanda", "lat": 59.65, "lon": 17.92,
      "time": "2026-12-03T18:30:00Z",
      "params": { "vis": 12.5, "t": -2.3, "ws": 4.1, "wd": 250, "rh": 93 } }
  ]
}
```

* `id` must be unique across sources, so use a prefix (`vvis:` / `smhi:`).
* `src` decides which overlay in the layer control the station belongs to (VViS / SMHI).
* `time` is the observation time. Stations older than 60 minutes are greyed out (`staleMinutes`).
* A station that lacks the selected parameter is simply not shown for that parameter.

## Adding a parameter

1. Put it in `params` in `make_stations.php`, e.g. `'rr' => num($r['precip'])`.
2. Add an entry to `PARAMS` in `vvis-live.js`:
   ```js
   rr: { label: 'Nederbörd', unit: 'mm/h', decimals: 1,
         scale: [[0.1, '#eee'], [1, '#9ecae1'], [4, '#3d7fd9'], [Infinity, '#6a51a3']] }
   ```
   The parameter menu lists only parameters that at least one station actually has. Use `hidden: true` for a value that should appear in the popup but not in the menu, as `wd` (wind direction) does.

`scale` holds `[upper limit, colour]` pairs. The first limit greater than the value wins. **Check the visibility colours/limits against your old `tile.php`**: I estimated them from the rendered map.

`#vis`, `#t`, `#ws` or `#rh` in the URL selects the parameter, so links can point straight to a view.

## If you later want instant push

Moving the page itself isn't necessary. Put a small WebSocket server on a VPS (e.g. `ws.rabonet.se`) and have the page listen to it. In that design the polling code becomes the fallback. Ask Claude for the WebSocket version from the earlier conversation.
