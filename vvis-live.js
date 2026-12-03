/*
 * VVIS live station map
 * ---------------------
 * Stations are drawn as Leaflet markers (L.divIcon) instead of server-rendered tiles.
 * Which parameter is shown is decided in the browser, so a new parameter needs only
 * an entry in PARAMS below – no new tile script on the server.
 *
 * Data flow (works on plain shared PHP hosting – no server process needed):
 *   - Every POLL_MS the page asks for stations.json with If-None-Match / If-Modified-Since.
 *   - Apache answers "304 Not Modified" (a few hundred bytes) until the file is rewritten,
 *     then sends the new file. Only stations whose data changed are redrawn.
 *   - Polling pauses while the tab is hidden and runs at once when it becomes visible.
 *
 * File format (see README.md):
 *   {"time":"2026-12-03T19:30:00Z","stations":[Station, ...]}
 *   Station ={"id":"vvis:1401","src":"vvis","name":"Arlanda","lat":59.65,"lon":17.92,
 *              "time":"2026-12-03T19:30:00Z","params":{"vis":12.5,"ws":4.1,"wd":250,"t":-2.3}}
 */
(function () {
  'use strict';

  // ---------------------------------------------------------------- configuration
  var CONFIG = {
    snapshotUrl: 'stations.json',
    pollMs: 30000,           // how often to ask whether stations.json has changed
    staleMinutes: 60,       // observations older than this are drawn greyed out
    defaultParam: 'vis',
    center: [59, 18],
    zoom: 6
  };

  // One entry per parameter. Adding a parameter = adding an entry here.
  //   scale: [[upperLimit, colour], ...] – first entry whose limit is > value wins
  //   kind:  'value' (number in a box) or 'wind' (arrow rotated by a direction parameter)
  var PARAMS = {
    vis: {
      label: 'Sikt', unit: 'km', decimals: 0,
      format: function (v) { return v < 1 ? v.toFixed(1).replace('.', ',') : Math.round(v); },
      scale: [[1, '#e3261f'], [4, '#f08a24'], [10, '#f5e33c'], [20, '#b5e35a'], [Infinity, '#5cc45c']]
    },
    t: {
      label: 'Temperatur', unit: '°C', decimals: 0,
      scale: [[-10, '#6a51a3'], [-5, '#3d7fd9'], [0, '#9ecae1'], [5, '#c7e9c0'], [15, '#fee391'], [25, '#fd8d3c'], [Infinity, '#d7301f']]
    },
    ws: {
      label: 'Vind', unit: 'm/s', decimals: 0, kind: 'wind', dirParam: 'wd',
      scale: [[4, '#c7e9c0'], [8, '#74c476'], [14, '#fdd049'], [20, '#f08a24'], [Infinity, '#e3261f']]
    },
    rh: {
      label: 'Luftfuktighet', unit: '%', decimals: 0,
      scale: [[50, '#fee391'], [80, '#c7e9c0'], [95, '#74c476'], [Infinity, '#3d7fd9']]
    },
    // hidden: shown in the popup but not offered in the parameter menu
    wd: { label: 'Vindriktning', unit: '°', decimals: 0, hidden: true }
  };

  // Per data source: name in the layer control and outline colour of the label.
  var SOURCES = {
    vvis: { label: 'VViS', border: '#333' },
    smhi: { label: 'SMHI', border: '#1f4fa8' }
  };

  // ---------------------------------------------------------------- map
  var map = L.map('map', { preferCanvas: false }).setView(CONFIG.center, CONFIG.zoom);
  var osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);

  var layerControl = L.control.layers({ 'OpenStreetMap': osm }, {}, { collapsed: true }).addTo(map);
  var sourceLayers = {};                 // src -> L.layerGroup
  function layerFor(src) {
    if (!sourceLayers[src]) {
      var g = L.layerGroup().addTo(map);
      sourceLayers[src] = g;
      layerControl.addOverlay(g, (SOURCES[src] && SOURCES[src].label) || src);
    }
    return sourceLayers[src];
  }

  // ---------------------------------------------------------------- state
  var stations = {};                     // id -> {data: Station, marker: L.Marker}
  var currentParam = readParamFromUrl() || CONFIG.defaultParam;
  var lastUpdate = null;

  // ---------------------------------------------------------------- rendering
  function colourFor(def, v) {
    for (var i = 0; i < def.scale.length; i++) if (v < def.scale[i][0]) return def.scale[i][1];
    return '#999';
  }

  function formatValue(def, v) {
    if (def.format) return def.format(v);
    return Number(v).toFixed(def.decimals || 0).replace('.', ',');
  }

  function isStale(s) {
    if (!s.time) return false;
    return (Date.now() - Date.parse(s.time)) > CONFIG.staleMinutes * 60000;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function iconFor(s) {
    var def = PARAMS[currentParam];
    var v = s.params ? s.params[currentParam] : undefined;
    if (!def || v === undefined || v === null || isNaN(v)) return null;   // nothing to show
    var src = SOURCES[s.src] || {};
    var bg = colourFor(def, v);
    var cls = 'st-label' + (isStale(s) ? ' st-stale' : '');
    var html;
    if (def.kind === 'wind' && s.params[def.dirParam] !== undefined) {
      // Arrow points the way the wind blows TO (direction FROM + 180°)
      var rot = (Number(s.params[def.dirParam]) + 180) % 360;
      html = '<div class="' + cls + ' st-wind" style="background:' + bg + ';border-color:' + (src.border || '#333') + '">' +
               '<span class="st-arrow" style="transform:rotate(' + rot + 'deg)">&#x2191;</span>' +
               formatValue(def, v) + '</div>';
    } else {
      html = '<div class="' + cls + '" style="background:' + bg + ';border-color:' + (src.border || '#333') + '">' +
               formatValue(def, v) + '</div>';
    }
    return L.divIcon({ className: 'st-icon', html: html, iconSize: null, iconAnchor: [0, 0] });
  }

  function popupHtml(s) {
    var rows = '';
    Object.keys(s.params || {}).forEach(function (k) {
      var def = PARAMS[k];
      var v = s.params[k];
      if (v === null || v === undefined) return;
      rows += '<tr><td>' + escapeHtml(def ? def.label : k) + '</td><td><b>' +
              escapeHtml(def ? formatValue(def, v) : v) + '</b> ' + escapeHtml(def ? def.unit : '') + '</td></tr>';
    });
    var t = s.time ? new Date(s.time).toLocaleString('sv-SE') : '–';
    return '<div class="st-popup"><div class="st-title">' + escapeHtml(s.name || s.id) + '</div>' +
           '<div class="st-src">' + escapeHtml((SOURCES[s.src] && SOURCES[s.src].label) || s.src || '') + ' · ' + escapeHtml(t) + '</div>' +
           '<table>' + rows + '</table></div>';
  }

  // Create, update or hide the marker for one station.
  function render(entry) {
    var s = entry.data;
    if (typeof s.lat !== 'number' || typeof s.lon !== 'number') return;
    var icon = iconFor(s);
    var group = layerFor(s.src || 'other');
    if (!icon) {                                   // station lacks this parameter -> hide it
      if (entry.marker) group.removeLayer(entry.marker);
      return;
    }
    if (!entry.marker) {
      entry.marker = L.marker([s.lat, s.lon], { icon: icon, keyboard: false, riseOnHover: true })
        .bindPopup(function () { return popupHtml(entry.data); });
    } else {
      entry.marker.setIcon(icon);
      entry.marker.setLatLng([s.lat, s.lon]);
      if (entry.marker.isPopupOpen()) entry.marker.setPopupContent(popupHtml(s));
    }
    if (!group.hasLayer(entry.marker)) group.addLayer(entry.marker);
  }

  function renderAll() {
    Object.keys(stations).forEach(function (id) { render(stations[id]); });
    updateParamSelect();
  }

  // ---------------------------------------------------------------- data handling
  // Replace all data with a new snapshot; only stations whose data changed are redrawn.
  function applySnapshot(msg) {
    var seen = {}, changed = 0;
    (msg.stations || []).forEach(function (s) {
      if (!s || typeof s.id !== 'string') return;
      seen[s.id] = true;
      var json = JSON.stringify(s);
      var e = stations[s.id] || (stations[s.id] = { data: {}, json: '' });
      if (e.json === json) return;
      e.data = s; e.json = json; changed++;
      render(e);
    });
    // Remove stations that are no longer in the file
    Object.keys(stations).forEach(function (id) { if (!seen[id]) removeStation(id); });
    setUpdated(msg.time);
    updateParamSelect();
    return changed;
  }

  function removeStation(id) {
    var e = stations[id];
    if (!e) return;
    if (e.marker) Object.keys(sourceLayers).forEach(function (k) { sourceLayers[k].removeLayer(e.marker); });
    delete stations[id];
  }

  // ---------------------------------------------------------------- status box
  var statusEl = document.getElementById('top');
  function setUpdated(t) {
    if (t) lastUpdate = new Date(t);
    drawStatus();
  }
  var connState = 'connecting', lastCheck = null;
  function drawStatus() {
    var text = {
      open: 'Kontrollerad ' + (lastCheck ? lastCheck.toLocaleTimeString('sv-SE') : '') + ' · kollar var ' + Math.round(CONFIG.pollMs / 1000) + ':e s',
      connecting: 'Hämtar…',
      closed: 'Kunde inte hämta data – försöker igen'
    }[connState];
    statusEl.innerHTML =
      '<span class="conn conn-' + connState + '"></span>' +
      'Senaste uppdatering: ' + (lastUpdate ? lastUpdate.toLocaleString('sv-SE') : '–') +
      '<div class="conn-text">' + escapeHtml(text) + '</div>';
  }

  // ---------------------------------------------------------------- parameter switcher
  var ParamControl = L.Control.extend({
    options: { position: 'topleft' },
    onAdd: function () {
      var div = L.DomUtil.create('div', 'leaflet-bar param-control');
      this.select = L.DomUtil.create('select', '', div);
      this.select.title = 'Parameter';
      L.DomEvent.disableClickPropagation(div);
      L.DomEvent.on(this.select, 'change', function (e) { setParam(e.target.value); });
      return div;
    }
  });
  var paramControl = new ParamControl().addTo(map);

  function availableParams() {
    var have = {};
    Object.keys(stations).forEach(function (id) {
      Object.keys(stations[id].data.params || {}).forEach(function (k) { if (PARAMS[k]) have[k] = true; });
    });
    if (PARAMS[currentParam]) have[currentParam] = true;
    return Object.keys(PARAMS).filter(function (k) { return have[k] && !PARAMS[k].hidden; });
  }

  function updateParamSelect() {
    var sel = paramControl.select, keys = availableParams();
    var sig = keys.join(',');
    if (sel.dataset.sig !== sig) {
      sel.innerHTML = keys.map(function (k) {
        return '<option value="' + k + '">' + escapeHtml(PARAMS[k].label) + ' (' + escapeHtml(PARAMS[k].unit) + ')</option>';
      }).join('');
      sel.dataset.sig = sig;
    }
    sel.value = currentParam;
    drawLegend();
  }

  function setParam(p) {
    if (!PARAMS[p] || PARAMS[p].hidden) return;
    currentParam = p;
    try { history.replaceState(null, '', '#' + p); } catch (e) { /* ignore */ }
    renderAll();
  }

  function readParamFromUrl() {
    var h = location.hash.replace('#', '');
    return PARAMS[h] && !PARAMS[h].hidden ? h : null;
  }

  // ---------------------------------------------------------------- legend
  var legend = L.control({ position: 'bottomleft' });
  legend.onAdd = function () { this._div = L.DomUtil.create('div', 'legend'); return this._div; };
  legend.addTo(map);
  function drawLegend() {
    var def = PARAMS[currentParam];
    if (!def || !def.scale) return;
    var lo = null, html = '<b>' + escapeHtml(def.label) + '</b> (' + escapeHtml(def.unit) + ')<br>';
    def.scale.forEach(function (step) {
      var txt = lo === null ? '< ' + step[0] : (step[0] === Infinity ? '≥ ' + lo : lo + '–' + step[0]);
      html += '<i style="background:' + step[1] + '"></i>' + txt + '<br>';
      lo = step[0];
    });
    legend._div.innerHTML = html;
  }

  // ---------------------------------------------------------------- transport
  // Conditional GET: send the validators from the last response, so Apache replies
  // 304 Not Modified (no body) until make_stations.php has written a new file.
  var etag = null, lastModified = null, inFlight = null, pollTimer = null;

  function poll(force) {
    if (inFlight) return inFlight;
    var headers = {};
    if (!force) {
      // Prefer If-Modified-Since: Apache with mod_deflate rewrites ETags ("…-gzip") and then
      // never matches If-None-Match, which would turn every check into a full download.
      if (lastModified) headers['If-Modified-Since'] = lastModified;
      else if (etag) headers['If-None-Match'] = etag;
    }
    // cache:'no-store' keeps the browser cache out of it, so a 304 reaches us as a 304
    inFlight = fetch(CONFIG.snapshotUrl, { cache: 'no-store', headers: headers })
      .then(function (r) {
        if (r.status === 304) return null;
        if (!r.ok) throw new Error('HTTP ' + r.status);
        etag = r.headers.get('ETag');
        lastModified = r.headers.get('Last-Modified');
        return r.json();
      })
      .then(function (msg) {
        if (msg) applySnapshot(msg);
        connState = 'open'; lastCheck = new Date(); drawStatus();
      })
      .catch(function (e) {
        console.warn('Fetching stations.json failed', e);
        connState = 'closed'; drawStatus();
      })
      .then(function () { inFlight = null; });
    return inFlight;
  }

  function schedule() {
    clearTimeout(pollTimer);
    if (document.hidden) return;                 // no polling in background tabs
    pollTimer = setTimeout(function () { poll().then(schedule); }, CONFIG.pollMs);
  }

  // Background tab: stop. Visible again: check at once, then resume the interval.
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) clearTimeout(pollTimer);
    else poll().then(schedule);
  });

  // Re-evaluate "stale" greying once a minute without new data
  setInterval(function () { if (Object.keys(stations).length) renderAll(); }, 60000);

  // "Uppdatera" button: fetch now, regardless of validators
  window.vvisRefresh = function () { return poll(true).then(schedule); };

  // ---------------------------------------------------------------- start
  drawStatus();
  updateParamSelect();
  poll(true).then(schedule);

  // Exposed for debugging / testing from the console
  window.vvis = { map: map, stations: stations, setParam: setParam, poll: poll, PARAMS: PARAMS };
})();
