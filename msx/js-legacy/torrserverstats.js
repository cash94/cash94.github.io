/* Сборка для старых браузеров (Chrome 53) из js/torrserverstats.js — tools/legacy-build/build.js. Руками не править. */
function asyncGeneratorStep(n, t, e, r, o, a, c) { try { var i = n[a](c), u = i.value; } catch (n) { return void e(n); } i.done ? t(u) : Promise.resolve(u).then(r, o); }
function _asyncToGenerator(n) { return function () { var t = this, e = arguments; return new Promise(function (r, o) { var a = n.apply(t, e); function _next(n) { asyncGeneratorStep(a, r, o, _next, _throw, "next", n); } function _throw(n) { asyncGeneratorStep(a, r, o, _next, _throw, "throw", n); } _next(void 0); }); }; }
var torrentStatsCache = {
  preloaded: 0,
  preloadSize: 0,
  downloadSpeed: 0,
  percent: 0,
  activePeers: 0,
  totalPeers: 0,
  connectedSeeders: 0
};
function fetchTorrentStatsForBuffer(_x) {
  return _fetchTorrentStatsForBuffer.apply(this, arguments);
}
function _fetchTorrentStatsForBuffer() {
  _fetchTorrentStatsForBuffer = _asyncToGenerator(function* (hash) {
    if (!hash || !AppState.currentTorrserverUrl) return null;
    try {
      var statsUrl = AppState.currentTorrserverUrl + '/cache';
      var headers = {
        'Content-Type': 'application/json'
      };
      var authHeaders = getAuthHeaders();
      for (var key in authHeaders) {
        if (authHeaders.hasOwnProperty(key)) {
          headers[key] = authHeaders[key];
        }
      }
      var statsInit = {
        method: 'POST',
        headers: headers,
        body: JSON.stringify({
          action: 'get',
          hash: hash.toLowerCase()
        })
      };
      var response = yield window.bgFetch ? window.bgFetch(statsUrl, statsInit) : fetch(statsUrl, statsInit);
      if (response.ok) {
        var data = yield response.json();
        var torrent = data.Torrent || data;
        if (torrent) {
          var torrentData = {
            preloaded_bytes: torrent.preloaded_bytes || 0,
            preload_size: torrent.torrent_size || torrent.preload_size || 1,
            preload_target: torrent.preload_size || 0,
            download_speed: torrent.download_speed || 0,
            active_peers: torrent.active_peers || 0,
            total_peers: torrent.total_peers || 0,
            connected_seeders: torrent.connected_seeders || 0,
            percent: torrent.torrent_size ? Math.floor((torrent.preloaded_bytes || 0) * 100 / torrent.torrent_size) : 0
          };
          return torrentData;
        }
      }
      return null;
    } catch (error) {
      tsLog('⚠️ Ошибка получения статистики TorrServer:', error);
      return null;
    }
  });
  return _fetchTorrentStatsForBuffer.apply(this, arguments);
}
function updateTorrentStatsCache() {
  return _updateTorrentStatsCache.apply(this, arguments);
}
function _updateTorrentStatsCache() {
  _updateTorrentStatsCache = _asyncToGenerator(function* () {
    if (!currentTimecodeData.hash) {
      torrentStatsCache = {
        preloaded: 0,
        preloadSize: 0,
        downloadSpeed: 0,
        percent: 0,
        activePeers: 0,
        totalPeers: 0,
        connectedSeeders: 0
      };
      return;
    }
    var stats = yield fetchTorrentStatsForBuffer(currentTimecodeData.hash);
    if (stats) {
      torrentStatsCache.preloaded = stats.preloaded_bytes || 0;
      torrentStatsCache.preloadSize = stats.preload_size || 1;
      torrentStatsCache.downloadSpeed = stats.download_speed || 0;
      torrentStatsCache.percent = stats.percent;
      torrentStatsCache.activePeers = stats.active_peers || 0;
      torrentStatsCache.totalPeers = stats.total_peers || 0;
      torrentStatsCache.connectedSeeders = stats.connected_seeders || 0;
    }
  });
  return _updateTorrentStatsCache.apply(this, arguments);
}
function formatSpeed(speedInBytes) {
  if (speedInBytes === 0 || !speedInBytes) return '0 Mb/s';
  var speedInMegabits = speedInBytes * 8 / 1000000;
  if (speedInMegabits < 1) {
    var speedInKilobits = speedInBytes * 8 / 1000;
    return speedInKilobits.toFixed(1) + ' Kb/s';
  }
  return speedInMegabits.toFixed(1) + ' Mb/s';
}
function formatSize(bytes) {
  if (bytes === 0 || !bytes) return '0 B';
  if (bytes < 1024) return bytes.toFixed(0) + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}
var TORRENT_STATS_VISIBLE_MS = 1000;
var TORRENT_STATS_HIDDEN_MS = 10000;
var torrentStatsTimer = null;
var torrentStatsRunning = false;
var torrentStatsInFlight = false;
var torrentStatsLastAt = 0;
var torrentStatsObserver = null;
var torrentStatsWasVisible = false;
function isTorrentStatsVisible() {
  if (typeof AppState !== 'undefined' && AppState.bufferHidden) return false;
  var controls = getEl('controls-container');
  return !!controls && !controls.classList.contains('idle-hidden');
}
function scheduleTorrentStats(delay) {
  if (torrentStatsTimer) clearTimeout(torrentStatsTimer);
  torrentStatsTimer = setTimeout(torrentStatsTick, delay);
}
function torrentStatsTick() {
  torrentStatsTimer = null;
  if (!torrentStatsRunning || torrentStatsInFlight) return;
  torrentStatsInFlight = true;
  torrentStatsLastAt = Date.now();
  var done = function () {
    torrentStatsInFlight = false;
    if (!torrentStatsRunning) return;
    scheduleTorrentStats(isTorrentStatsVisible() ? TORRENT_STATS_VISIBLE_MS : TORRENT_STATS_HIDDEN_MS);
  };
  updateTorrentStatsCache().then(done, done);
}
function refreshTorrentStatsCadence() {
  if (!torrentStatsRunning) return;
  var visible = isTorrentStatsVisible();
  var becameVisible = visible && !torrentStatsWasVisible;
  torrentStatsWasVisible = visible;
  if (!becameVisible || torrentStatsInFlight) return;
  var sinceLast = Date.now() - torrentStatsLastAt;
  scheduleTorrentStats(sinceLast >= TORRENT_STATS_VISIBLE_MS ? 0 : TORRENT_STATS_VISIBLE_MS - sinceLast);
}
function watchTorrentStatsVisibility() {
  if (torrentStatsObserver || typeof MutationObserver !== 'function') return;
  var controls = getEl('controls-container');
  if (!controls) return;
  torrentStatsObserver = new MutationObserver(refreshTorrentStatsCadence);
  torrentStatsObserver.observe(controls, {
    attributes: true,
    attributeFilter: ['class']
  });
}
function startTorrentStatsUpdates() {
  stopTorrentStatsUpdates();
  tsLog('📊 Запуск опроса статистики TorrServer');
  torrentStatsRunning = true;
  torrentStatsWasVisible = isTorrentStatsVisible();
  watchTorrentStatsVisibility();
  scheduleTorrentStats(0);
}
function stopTorrentStatsUpdates() {
  var wasRunning = torrentStatsRunning;
  torrentStatsRunning = false;
  if (torrentStatsTimer) {
    clearTimeout(torrentStatsTimer);
    torrentStatsTimer = null;
  }
  if (torrentStatsObserver) {
    torrentStatsObserver.disconnect();
    torrentStatsObserver = null;
  }
  if (wasRunning) tsLog('📊 Остановлен опрос статистики TorrServer');
}
var PRELOAD_TARGET_BYTES = 32 * 1024 * 1024;
var PRELOAD_DONE_FRACTION = 0.95;
var PRELOAD_POLL_MS = 1000;
function preloadGoalBytes(state) {
  var target = state.stats && state.stats.preload_target;
  return target > 0 ? Math.max(1, Math.floor(target * PRELOAD_DONE_FRACTION)) : PRELOAD_TARGET_BYTES;
}
var PRELOAD_PROBE_AFTER_BYTES = 4 * 1024 * 1024;
function preloadWantsProbe() {
  if (typeof usesServerHlsPlayback === 'function') return usesServerHlsPlayback();
  return !window.AndroidJS && !AppState.transcodingOnOff && !AppState.transcodingFullOnOff;
}
function startPreloadProbe(state) {
  if (state.probeStarted || !preloadWantsProbe()) return;
  state.probeStarted = true;
  var clientId = null;
  try {
    clientId = localStorage.getItem('clientId');
  } catch (e) {}
  var url = SERVER_URL + '/api/file/info?hash=' + state.hash + '&fileId=' + state.fileId + (clientId ? '&clientId=' + encodeURIComponent(clientId) : '');
  tsLog('🔎 Проба файла во время предзагрузки');
  if (typeof fetchWithTimeout === 'function') {
    fetchWithTimeout(url, null, typeof FILE_INFO_FETCH_TIMEOUT_MS === 'number' ? FILE_INFO_FETCH_TIMEOUT_MS : 60000)['catch'](function () {});
  } else {
    fetch(url)['catch'](function () {});
  }
}
var activePlaybackPreload = null;
var preloadSwallowKeyup = false;
var preloadPanelEls = null;
function getPreloadPanel() {
  if (preloadPanelEls) return preloadPanelEls;
  var root = document.createElement('div');
  root.id = 'preload-panel';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-live', 'polite');
  root.innerHTML = '<img class="preload-backdrop hidden" alt="">' + '<div class="preload-shade"></div>' + '<div class="preload-mark"><div class="preload-mark-bg"></div><div class="preload-mark-fill"></div></div>' + '<div class="preload-status">' + '<span class="preload-peers hidden"><svg class="preload-peers-icon" viewBox="0 0 24 24" aria-hidden="true">' + '<path d="M12 3v12m0 0 5-5m-5 5-5-5M5 19h14"></path></svg><span class="preload-peers-value"></span></span>' + '<span class="preload-sep preload-sep-peers hidden"></span>' + '<span class="preload-speed hidden"></span>' + '<span class="preload-sep preload-sep-speed hidden"></span>' + '<span class="preload-percent">0%</span>' + '</div>' + '<div class="preload-hint">' + '<button type="button" class="preload-btn" data-action="cancel"><span class="preload-key">←</span>Отменить</button>' + '<button type="button" class="preload-btn" data-action="play"><span class="preload-key">ОК</span>Смотреть сейчас</button>' + '</div>';
  var webs = buildPreloadSpiders(root);
  var snow = buildPreloadSnow(root);
  document.body.appendChild(root);
  root.addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('.preload-btn') : null;
    if (!btn || !activePlaybackPreload) return;
    finishPlaybackPreload(activePlaybackPreload, btn.getAttribute('data-action') === 'play');
  });
  preloadPanelEls = {
    root: root,
    backdrop: root.querySelector('.preload-backdrop'),
    markBg: root.querySelector('.preload-mark-bg'),
    fill: root.querySelector('.preload-mark-fill'),
    peers: root.querySelector('.preload-peers'),
    peersValue: root.querySelector('.preload-peers-value'),
    sepPeers: root.querySelector('.preload-sep-peers'),
    speed: root.querySelector('.preload-speed'),
    sepSpeed: root.querySelector('.preload-sep-speed'),
    percent: root.querySelector('.preload-percent'),
    webs: webs,
    snow: snow
  };
  return preloadPanelEls;
}
var PRELOAD_SPIDER_SPOTS = [[0.05, 56, 0], [0.14, 38, 0.18], [0.24, 48, 0.08], [0.35, 26, 0.26], [0.65, 22, 0.12], [0.76, 44, 0.22], [0.86, 34, 0.04], [0.95, 60, 0.15]];
var PRELOAD_SPIDER_H = 5;
function buildPreloadSpiders(root) {
  if (typeof isSeasonActive !== 'function' || !isSeasonActive('halloween')) return null;
  var layer = document.createElement('div');
  layer.className = 'preload-webs';
  var list = [];
  for (var i = 0; i < PRELOAD_SPIDER_SPOTS.length; i++) {
    var spot = PRELOAD_SPIDER_SPOTS[i];
    var web = document.createElement('div');
    web.className = 'preload-web';
    web.style.left = spot[0] * 100 + '%';
    var thread = document.createElement('div');
    thread.className = 'preload-thread';
    thread.style.height = spot[1] + 'vh';
    var spider = document.createElement('div');
    spider.className = 'preload-spider';
    var img = document.createElement('div');
    img.className = 'preload-spider-img';
    img.style.webkitAnimationDelay = img.style.animationDelay = -i * 0.45 + 's';
    spider.appendChild(img);
    web.appendChild(thread);
    web.appendChild(spider);
    layer.appendChild(web);
    list.push({
      thread: thread,
      spider: spider,
      len: spot[1],
      lag: spot[2]
    });
  }
  root.insertBefore(layer, root.querySelector('.preload-mark'));
  return {
    layer: layer,
    list: list
  };
}
function setPreloadSpiders(fraction, instant) {
  var webs = preloadPanelEls && preloadPanelEls.webs;
  if (!webs) return;
  if (instant) webs.layer.classList.add('preload-webs-instant');
  for (var i = 0; i < webs.list.length; i++) {
    var w = webs.list[i];
    var k = Math.max(0, Math.min(1, (fraction - w.lag) / (1 - w.lag)));
    var y = -PRELOAD_SPIDER_H + k * (w.len + PRELOAD_SPIDER_H);
    var ts = 'scaleY(' + (Math.max(0, y + 0.6) / w.len).toFixed(4) + ')';
    w.thread.style.webkitTransform = ts;
    w.thread.style.transform = ts;
    var t = 'translateY(' + y.toFixed(2) + 'vh)';
    w.spider.style.webkitTransform = t;
    w.spider.style.transform = t;
  }
  if (instant) {
    void webs.layer.offsetWidth;
    webs.layer.classList.remove('preload-webs-instant');
  }
}
function formatPreloadMb(bytes) {
  return (bytes / (1024 * 1024)).toFixed(1);
}
function preloadMarkContent(logoUrl, title) {
  var box = document.createElement('div');
  box.className = 'preload-mark-content';
  if (logoUrl) {
    var img = document.createElement('img');
    img.className = 'preload-logo';
    img.alt = '';
    img.src = logoUrl;
    box.appendChild(img);
  } else {
    var text = document.createElement('div');
    text.className = 'preload-title-text';
    text.textContent = title || '';
    box.appendChild(text);
  }
  return box;
}
function setPreloadMark(logoUrl, title) {
  var els = getPreloadPanel();
  els.markBg.innerHTML = '';
  els.fill.innerHTML = '';
  els.markBg.appendChild(preloadMarkContent(logoUrl, title));
  els.fill.appendChild(preloadMarkContent(logoUrl, title));
}
function preloadTmdbRef() {
  var item = AppState.currentDetailItem || null;
  var id = null,
    type = null;
  if (item) {
    id = item.tmdbId || item.knownTmdbId || null;
    if (!id) {
      var m = String(item.title || item.name || '').match(/\[(\d+)\]/);
      if (m) id = m[1];
    }
    if (!id && !item.hash) id = item.id || null;
    type = item.media_type || item.mediaType || item.knownMediaType || null;
  }
  if (!id && AppState.pendingDetailTmdbId) {
    id = AppState.pendingDetailTmdbId;
    type = AppState.pendingDetailMediaType || type;
    item = AppState.pendingDetailItem || item;
  }
  if (!id) return null;
  return {
    id: id,
    type: type === 'tv' ? 'tv' : 'movie',
    item: item
  };
}
var preloadMediaGen = 0;
function setPreloadMedia(state, title) {
  var els = getPreloadPanel();
  var gen = ++preloadMediaGen;
  var current = function () {
    return gen === preloadMediaGen && els.root.classList.contains('active');
  };
  els.backdrop.classList.add('hidden');
  els.backdrop.removeAttribute('src');
  setPreloadMark(null, title);
  var ref = preloadTmdbRef();
  if (!ref || typeof getTmdbDetailsWithCache !== 'function') return;
  var item = ref.item || {};
  var tmdbId = ref.id,
    mediaType = ref.type;
  var image = function (path, size) {
    return typeof getTmdbImageUrl === 'function' ? getTmdbImageUrl(path, size) : path;
  };
  Promise.resolve(getTmdbDetailsWithCache(tmdbId, mediaType)).then(function (details) {
    if (!current() || !details) return;
    var name = title || details.title || details.name || '';
    if (!title && name) setPreloadMark(null, name);
    var backdropPath = details.backdrop_path || item.backdrop_path;
    if (backdropPath) {
      els.backdrop.onload = function () {
        if (!current()) return;
        els.backdrop.classList.remove('hidden');
        if (activePlaybackPreload === state) preparePreloadGlass();
      };
      els.backdrop.onerror = function () {
        els.backdrop.classList.add('hidden');
      };
      els.backdrop.src = image(backdropPath, 'w1280');
    }
    var logoPath = details.logo && details.logo.file_path;
    if (logoPath) {
      var probe = new Image();
      probe.onload = function () {
        if (current()) setPreloadMark(probe.src, name);
      };
      probe.src = image(logoPath, 'w500');
    }
  })['catch'](function () {});
}
function renderPlaybackPreload(state) {
  var els = getPreloadPanel();
  var stats = state.stats;
  var goal = preloadGoalBytes(state);
  var progress = Math.min(state.loaded, goal) * 100 / goal;
  els.fill.style.width = progress.toFixed(1) + '%';
  els.percent.textContent = Math.round(progress) + '%';
  els.percent.classList.remove('hidden');
  setPreloadSpiders(progress / 100);
  var showPeers = !!stats;
  els.peers.classList.toggle('hidden', !showPeers);
  els.sepPeers.classList.toggle('hidden', !showPeers);
  els.peersValue.textContent = showPeers ? (stats.active_peers || 0) + ' / ' + (stats.total_peers || 0) : '';
  var speed = state.error || (stats ? formatSpeed(stats.download_speed) : '');
  els.speed.textContent = speed;
  els.speed.classList.toggle('hidden', !speed);
  els.sepSpeed.classList.toggle('hidden', !speed);
}
function schedulePlaybackPreloadTick(state, delay) {
  state.timer = setTimeout(function () {
    playbackPreloadTick(state);
  }, delay);
}
function playbackPreloadTick(state) {
  state.timer = null;
  if (activePlaybackPreload !== state) return;
  fetchTorrentStatsForBuffer(state.hash).then(function (stats) {
    if (activePlaybackPreload !== state) return;
    if (stats) {
      state.stats = stats;
      state.loaded = Math.max(state.loaded, stats.preloaded_bytes || 0);
    }
    if (state.loaded >= PRELOAD_PROBE_AFTER_BYTES) startPreloadProbe(state);
    renderPlaybackPreload(state);
    if (state.loaded >= preloadGoalBytes(state) && !state.waiting) {
      finishPlaybackPreload(state, true);
      return;
    }
    schedulePlaybackPreloadTick(state, PRELOAD_POLL_MS);
  });
}
var PRELOAD_SNOW_GROUPS = 8;
var PRELOAD_SNOW_PER_GROUP = 6;
var PRELOAD_SNOWBALL_FLY_MS = 550;
var PRELOAD_CRACK_MS = 100;
var PRELOAD_GLASS_MS = 1250;
var PRELOAD_SNOWBALL_MS = 1950;
var PRELOAD_GLASS_CLEAR_MS = 2500;
var PRELOAD_GLASS_SPOKES = 7;
var PRELOAD_GLASS_STEP_MS = 50;
var PRELOAD_GLASS_NO_BACKDROP_MS = 1500;
var PRELOAD_GLASS_WAIT_MS = 900;
var preloadSnowThrows = 0;
function preloadSnowRand(i, k) {
  var x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
  return x - Math.floor(x);
}
function buildPreloadSnow(root) {
  if (typeof isSeasonActive !== 'function' || !isSeasonActive('newyear')) return null;
  var layer = document.createElement('div');
  layer.className = 'preload-snow';
  for (var g = 0; g < PRELOAD_SNOW_GROUPS; g++) {
    var near = g % 2;
    var dur = (near ? 8.5 : 12.5) + preloadSnowRand(g, 2) * 2;
    var group = document.createElement('div');
    group.className = 'preload-flakes' + (preloadSnowRand(g, 5) > 0.5 ? ' preload-flakes-left' : '');
    group.style.left = (g * 100 / PRELOAD_SNOW_GROUPS - 3 + preloadSnowRand(g, 3) * 4).toFixed(1) + '%';
    group.style.webkitAnimationDuration = group.style.animationDuration = dur.toFixed(2) + 's';
    group.style.webkitAnimationDelay = group.style.animationDelay = (-((g * 0.618 + 0.1) % 1) * dur).toFixed(2) + 's';
    for (var i = 0; i < PRELOAD_SNOW_PER_GROUP; i++) {
      var n = g * PRELOAD_SNOW_PER_GROUP + i;
      var size = (near ? 1.5 : 0.8) + preloadSnowRand(n, 1) * 0.9;
      var flake = document.createElement('div');
      flake.className = 'preload-flake';
      flake.style.left = (preloadSnowRand(n, 3) * 94).toFixed(1) + '%';
      flake.style.top = ((i + preloadSnowRand(n, 4) * 0.8) * 100 / PRELOAD_SNOW_PER_GROUP).toFixed(1) + '%';
      flake.style.width = flake.style.height = size.toFixed(2) + 'vh';
      flake.style.opacity = (near ? 0.95 : 0.7).toFixed(2);
      group.appendChild(flake);
    }
    layer.appendChild(group);
  }
  root.insertBefore(layer, root.querySelector('.preload-mark'));
  var glass = document.createElement('div');
  glass.className = 'preload-glass';
  glass.innerHTML = '<div class="preload-next"><div class="loading-spinner"></div></div><div class="preload-shards"></div>';
  root.insertBefore(glass, root.querySelector('.preload-mark'));
  var hit = document.createElement('div');
  hit.className = 'preload-snowhit';
  hit.innerHTML = '<div class="preload-mist"></div><div class="preload-impact"></div><div class="preload-snowball"></div>';
  root.appendChild(hit);
  return {
    layer: layer,
    hit: hit,
    impact: hit.querySelector('.preload-impact'),
    glass: glass.querySelector('.preload-shards'),
    shards: [],
    timers: [],
    glassKey: '',
    glassReady: false,
    glassTimer: null
  };
}
function preloadSvgUrl(w, h, body) {
  return 'url("data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w.toFixed(1) + ' ' + h.toFixed(1) + '">' + body + '</svg>').replace(/'/g, '%27') + '")';
}
function preloadSheet(className, image) {
  var el = document.createElement('div');
  el.className = 'preload-sheet ' + className;
  el.style.backgroundImage = image;
  return el;
}
function preloadBurstSvg(w, h, seed) {
  var s = '';
  for (var j = 0; j < 26; j++) {
    var ang = (j + preloadSnowRand(j, seed) * 0.8) / 26 * Math.PI * 2;
    var dist = h * (0.2 + preloadSnowRand(j, seed + 1) * 0.42);
    var r = h * (0.006 + preloadSnowRand(j, seed + 2) * 0.02);
    var x = (w / 2 + Math.cos(ang) * dist * 1.5).toFixed(1),
      y = (h / 2 + Math.sin(ang) * dist).toFixed(1);
    s += '<ellipse cx="' + x + '" cy="' + y + '" rx="' + (r * 1.3).toFixed(1) + '" ry="' + r.toFixed(1) + '" transform="rotate(' + Math.round(ang * 180 / Math.PI) + ' ' + x + ' ' + y + ')"/>';
  }
  return preloadSvgUrl(w, h, '<g fill="#f4f8ff">' + s + '</g>');
}
function preloadChunksSvg(w, h, seed, count, near, size) {
  var d = 'M22 8C30 4 37 10 42 8C49 6 55 13 52 20C50 25 57 30 53 36C49 42 40 39 34 43C27 47 20 41 14 41C7 41 3 34 7 28C10 23 4 17 9 13C13 9 17 10 22 8Z';
  var s = '';
  for (var j = 0; j < count; j++) {
    var ang = (j + preloadSnowRand(j, seed) * 0.8) / count * Math.PI * 2;
    var dist = h * (near + preloadSnowRand(j, seed + 1) * 0.24);
    var k = h * size * (0.4 + preloadSnowRand(j, seed + 2)) / 60;
    var at = 'translate(' + (w / 2 + Math.cos(ang) * dist * 1.5).toFixed(1) + ' ' + (h / 2 + Math.sin(ang) * dist).toFixed(1) + ') rotate(' + Math.round(preloadSnowRand(j, seed + 3) * 360) + ') scale(' + k.toFixed(3) + ') translate(-30 -24)';
    s += '<g transform="' + at + '"><path d="' + d + '" fill="#8798bd" opacity=".5" transform="translate(2 3)"/>' + '<path d="' + d + '" fill="#eef3fc"/></g>';
  }
  return preloadSvgUrl(w, h, s);
}
function preloadClipPoly(pts, w, h) {
  var edges = [[0, 0, 1], [0, w, -1], [1, 0, 1], [1, h, -1]];
  for (var e = 0; e < 4 && pts.length; e++) {
    var ax = edges[e][0],
      lim = edges[e][1],
      sign = edges[e][2],
      out = [];
    for (var i = 0; i < pts.length; i++) {
      var a = pts[i],
        b = pts[(i + 1) % pts.length];
      var da = (a[ax] - lim) * sign,
        db = (b[ax] - lim) * sign;
      if (da >= 0) out.push(a);
      if (da >= 0 !== db >= 0) {
        var t = da / (da - db);
        var cut = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        cut[ax] = lim;
        out.push(cut);
      }
    }
    pts = out;
  }
  return pts;
}
function preloadCrackCells(w, h, seed) {
  var n = PRELOAD_GLASS_SPOKES,
    cx = w / 2,
    cy = h / 2;
  var far = Math.sqrt(w * w + h * h) * 0.75;
  var unit = Math.min(h, w * 0.75);
  var rings = [[], [], []],
    radii = [unit * 0.2, unit * 0.47, far],
    spread = [0.35, 0.3, 0];
  var i, r;
  for (i = 0; i < n; i++) {
    var base = (i + preloadSnowRand(i, seed) * 0.6) / n * Math.PI * 2;
    for (r = 0; r < 3; r++) {
      var ang = base + (preloadSnowRand(i, seed + 3 + r) - 0.5) * 0.25;
      var rad = radii[r] * (1 + (preloadSnowRand(i, seed + 7 + r) - 0.5) * 2 * spread[r]);
      rings[r].push([cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad]);
    }
  }
  var bend = function (a, b, k, i, key) {
    var f = 0.35 + preloadSnowRand(i, seed + key) * 0.3,
      off = (preloadSnowRand(i, seed + key + 1) - 0.5) * k;
    return [a[0] + (b[0] - a[0]) * f - (b[1] - a[1]) * off, a[1] + (b[1] - a[1]) * f + (b[0] - a[0]) * off];
  };
  var arcs = [[], []],
    rays = [];
  for (i = 0; i < n; i++) {
    for (r = 0; r < 2; r++) arcs[r].push(bend(rings[r][i], rings[r][(i + 1) % n], 0.5, i, 15 + r * 2));
    rays.push(bend(rings[0][i], rings[1][i], 0.3, i, 21));
  }
  var twig = function (from, dir, key) {
    var side = preloadSnowRand(i, seed + key) > 0.5 ? 1 : -1;
    var len = unit * (0.1 + preloadSnowRand(i, seed + key + 1) * 0.14);
    dir += side * (0.15 + preloadSnowRand(i, seed + key + 2) * 0.3);
    var mid = [from[0] + Math.cos(dir) * len * 0.5, from[1] + Math.sin(dir) * len * 0.5];
    dir -= side * 0.45;
    return [from, mid, [mid[0] + Math.cos(dir) * len * 0.5, mid[1] + Math.sin(dir) * len * 0.5]];
  };
  var cells = [];
  for (i = 0; i < n; i++) {
    var j = (i + 1) % n;
    var out = Math.atan2(arcs[1][i][1] - cy, arcs[1][i][0] - cx);
    cells.push({
      ring: 0,
      pts: [[cx, cy], rings[0][i], arcs[0][i], rings[0][j]],
      twigs: []
    });
    cells.push({
      ring: 1,
      pts: [rings[0][i], rays[i], rings[1][i], arcs[1][i], rings[1][j], rays[j], rings[0][j], arcs[0][i]],
      twigs: [twig(arcs[0][i], Math.atan2(arcs[0][i][1] - cy, arcs[0][i][0] - cx), 24), twig(arcs[1][i], out + Math.PI, 27)]
    });
    cells.push({
      ring: 2,
      pts: [rings[1][i], rings[2][i], rings[2][j], rings[1][j], arcs[1][i]],
      twigs: [twig(arcs[1][i], out, 30), twig(rings[1][i], Math.atan2(rings[1][i][1] - cy, rings[1][i][0] - cx) + 0.45, 33)]
    });
  }
  return cells;
}
function preloadGlassSupported() {
  var css = window.CSS;
  if (!css || !css.supports) return false;
  return css.supports('clip-path', 'polygon(0 0, 1px 0, 0 1px)') || css.supports('-webkit-clip-path', 'polygon(0 0, 1px 0, 0 1px)');
}
function buildPreloadShard(cell, index, seed, w, h, backdrop) {
  var pts = preloadClipPoly(cell.pts, w, h);
  if (pts.length < 3) return null;
  var x0 = w,
    y0 = h,
    x1 = 0,
    y1 = 0,
    i;
  for (i = 0; i < pts.length; i++) {
    x0 = Math.min(x0, pts[i][0]);
    x1 = Math.max(x1, pts[i][0]);
    y0 = Math.min(y0, pts[i][1]);
    y1 = Math.max(y1, pts[i][1]);
  }
  x0 = Math.floor(x0);
  y0 = Math.floor(y0);
  x1 = Math.ceil(x1);
  y1 = Math.ceil(y1);
  if (x1 - x0 < 2 || y1 - y0 < 2) return null;
  var poly = [],
    path = '';
  for (i = 0; i < pts.length; i++) {
    poly.push((pts[i][0] - x0).toFixed(1) + 'px ' + (pts[i][1] - y0).toFixed(1) + 'px');
    var a = pts[i],
      b = pts[(i + 1) % pts.length];
    if (a[0] === b[0] && (a[0] === 0 || a[0] === w) || a[1] === b[1] && (a[1] === 0 || a[1] === h)) continue;
    path += 'M' + a[0].toFixed(1) + ' ' + a[1].toFixed(1) + 'L' + b[0].toFixed(1) + ' ' + b[1].toFixed(1);
  }
  for (i = 0; i < cell.twigs.length; i++) {
    for (var k = 0; k < 3; k++) path += (k ? 'L' : 'M') + cell.twigs[i][k][0].toFixed(1) + ' ' + cell.twigs[i][k][1].toFixed(1);
  }
  var shape = 'polygon(' + poly.join(',') + ')';
  var lw = Math.max(1, h / 480);
  var el = document.createElement('div');
  el.className = 'preload-shard';
  el.style.left = x0 + 'px';
  el.style.top = y0 + 'px';
  el.style.width = x1 - x0 + 'px';
  el.style.height = y1 - y0 + 'px';
  var full = 'left:' + -x0 + 'px;top:' + -y0 + 'px;width:' + w + 'px;height:' + h + 'px';
  el.innerHTML = '<div class="preload-shard-clip"><div class="preload-film" style="' + full + '"></div>' + '<svg style="' + full + '" viewBox="0 0 ' + w + ' ' + h + '"><path d="' + path + '" fill="none" stroke="#f2f8ff" stroke-opacity="0.8" stroke-width="' + (lw * 1.6).toFixed(1) + '"/></svg></div>';
  var clip = el.firstChild;
  clip.style.webkitClipPath = shape;
  clip.style.clipPath = shape;
  if (backdrop) {
    var img = backdrop.cloneNode(false);
    img.className = 'preload-shard-img';
    img.style.cssText = full;
    clip.insertBefore(img, clip.firstChild);
  }
  var rnd = function (key) {
    return preloadSnowRand(index, seed + key) - 0.5;
  };
  var dx = ((x0 + x1) / 2 - w / 2) / w,
    dy = h - y0 + h * 0.3;
  var pose = function (x, y, rx, ry, rz) {
    return 'perspective(' + Math.round(h * 1.6) + 'px) translate3d(' + Math.round(x) + 'px,' + Math.round(y) + 'px,0) rotateX(' + Math.round(rx) + 'deg) rotateY(' + Math.round(ry) + 'deg) rotateZ(' + Math.round(rz) + 'deg)';
  };
  var shard = {
    el: el,
    ring: cell.ring,
    rest: pose(0, 0, 0, 0, 0),
    to: pose((dx * 0.35 + rnd(60) * 0.12) * w, dy, rnd(61) * 150, rnd(62) * 110, rnd(63) * 90),
    dur: 0.85 * Math.sqrt(dy / (h * 1.3)),
    delay: cell.ring * 0.06 + preloadSnowRand(index, seed + 64) * 0.1
  };
  setPreloadPose(shard, pose(0, h - y0 + 8, 0, 0, 0));
  return shard;
}
function setPreloadPose(shard, pose) {
  shard.el.style.webkitTransform = pose;
  shard.el.style.transform = pose;
}
function preparePreloadGlass() {
  var els = preloadPanelEls,
    snow = els && els.snow;
  if (!snow || !els.root.classList.contains('active')) return;
  var w = els.root.clientWidth,
    h = els.root.clientHeight;
  if (!w || !h) return;
  var backdrop = els.backdrop.getAttribute('src') && !els.backdrop.classList.contains('hidden') ? els.backdrop : null;
  var key = w + 'x' + h + ' ' + (backdrop ? backdrop.src : '');
  if (snow.glassKey === key) return;
  clearPreloadGlass(snow);
  snow.glassKey = key;
  var seed = 20 + preloadSnowThrows++ % 7 * 17;
  var cells = preloadGlassSupported() ? preloadCrackCells(w, h, seed) : [];
  var sheets = [function () {
    return preloadSheet('preload-clumps', preloadChunksSvg(w, h, seed, 12, 0.22, 0.06));
  }, function () {
    return preloadSheet('preload-burst', preloadBurstSvg(w, h, seed + 40));
  }, function () {
    return preloadSheet('preload-burst preload-burst-slow', preloadChunksSvg(w, h, seed + 50, 12, 0.24, 0.19));
  }, function () {
    var el = document.createElement('div');
    el.className = 'preload-splat';
    return el;
  }];
  var at = 0;
  var step = function () {
    if (at < cells.length) {
      var shard = buildPreloadShard(cells[at], at, seed, w, h, backdrop);
      if (shard) {
        snow.glass.appendChild(shard.el);
        snow.shards.push(shard);
      }
    } else {
      snow.impact.appendChild(sheets[at - cells.length]());
    }
    at++;
    if (at < cells.length + sheets.length) snow.glassTimer = setTimeout(step, PRELOAD_GLASS_STEP_MS);else snow.glassTimer = setTimeout(function () {
      snow.glassTimer = null;
      snow.glassReady = true;
    }, PRELOAD_GLASS_STEP_MS * 3);
  };
  step();
}
function clearPreloadGlass(snow) {
  clearTimeout(snow.glassTimer);
  snow.glassTimer = null;
  snow.glassReady = false;
  snow.glassKey = '';
  snow.impact.innerHTML = '';
  snow.glass.innerHTML = '';
  snow.shards = [];
}
function resetPreloadSnowball() {
  var snow = preloadPanelEls && preloadPanelEls.snow;
  if (!snow) return;
  for (var t = 0; t < snow.timers.length; t++) clearTimeout(snow.timers[t]);
  snow.timers = [];
  clearPreloadGlass(snow);
  preloadPanelEls.root.classList.remove('preload-hit', 'preload-covered', 'preload-shattered');
  snow.hit.className = 'preload-snowhit preload-snowhit-instant';
  void snow.hit.offsetWidth;
  snow.hit.className = 'preload-snowhit';
}
function playPreloadSnowball(done) {
  var snow = preloadPanelEls && preloadPanelEls.snow;
  if (!snow) return false;
  var started = Date.now();
  var wait = function () {
    preparePreloadGlass();
    if (snow.glassReady || Date.now() - started >= PRELOAD_GLASS_WAIT_MS) throwPreloadSnowball(snow, done);else snow.timers.push(setTimeout(wait, 50));
  };
  wait();
  return true;
}
function throwPreloadSnowball(snow, done) {
  var root = preloadPanelEls.root;
  var at = function (ms, fn) {
    snow.timers.push(setTimeout(fn, ms));
  };
  var finished = false;
  var finish = function () {
    if (!finished) {
      finished = true;
      done();
    }
  };
  for (var p = 0; p < snow.shards.length; p++) {
    snow.shards[p].el.style.opacity = '0';
    setPreloadPose(snow.shards[p], snow.shards[p].rest);
  }
  var crack = function (ringFrom, ringTo) {
    for (var i = 0; i < snow.shards.length; i++) {
      var s = snow.shards[i];
      if (s.ring >= ringFrom && s.ring <= ringTo) s.el.style.opacity = '';
    }
  };
  var fallMs = 0;
  for (var f = 0; f < snow.shards.length; f++) {
    fallMs = Math.max(fallMs, (snow.shards[f].delay + snow.shards[f].dur) * 1000);
  }
  var finishMs = snow.shards.length ? Math.max(PRELOAD_SNOWBALL_MS, PRELOAD_GLASS_MS + Math.ceil(fallMs) + 50) : PRELOAD_SNOWBALL_MS;
  snow.hit.classList.add('preload-snowhit-fly');
  at(PRELOAD_SNOWBALL_FLY_MS, function () {
    crack(0, 1);
    snow.hit.classList.add('preload-snowhit-splat');
    root.classList.add('preload-hit');
  });
  at(PRELOAD_SNOWBALL_FLY_MS + PRELOAD_CRACK_MS, function () {
    crack(2, 2);
  });
  at(PRELOAD_SNOWBALL_FLY_MS + PRELOAD_CRACK_MS * 2, function () {
    if (snow.shards.length) root.classList.add('preload-covered');
  });
  at(PRELOAD_GLASS_MS, function () {
    if (!snow.shards.length) {
      finish();
      return;
    }
    root.classList.add('preload-shattered');
    for (var i = 0; i < snow.shards.length; i++) {
      var s = snow.shards[i],
        move = s.dur.toFixed(2) + 's cubic-bezier(0.35, 0, 0.75, 0.5) ' + s.delay.toFixed(2) + 's';
      s.el.style.webkitTransition = '-webkit-transform ' + move;
      s.el.style.transition = 'transform ' + move;
      setPreloadPose(s, s.to);
    }
  });
  at(Math.max(PRELOAD_GLASS_CLEAR_MS, finishMs), function () {
    if (snow.shards.length) clearPreloadGlass(snow);
  });
  at(finishMs, finish);
}
function finishPlaybackPreload(state, play) {
  if (activePlaybackPreload !== state) return;
  if (play && state.waiting) return;
  activePlaybackPreload = null;
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
  if (play && preloadHoldsUntilPlaying()) holdPreloadScreen(state.skipped);else if (play) holdPreloadUntilHidden(state.skipped);else releasePreloadScreen(true);
  if (!play) {
    if (state.controller) {
      try {
        state.controller.abort();
      } catch (e) {}
    }
    if (typeof preloadedFilesAt !== 'undefined') delete preloadedFilesAt[state.key];
    if (typeof dropTorrentToServer === 'function') {
      dropTorrentToServer(state.hash)['catch'](function () {});
    }
    tsLog('⏹️ Предзагрузка отменена');
  } else {
    tsLog('▶️ Предзагрузка завершена: ' + formatPreloadMb(state.loaded) + ' МБ');
  }
  if (play && playPreloadSnowball(function () {
    state.resolve(true);
  })) return;
  state.resolve(play);
}
var PRELOAD_HOLD_MAX_MS = 45000;
var PRELOAD_FADE_MS = 300;
var preloadHold = null;
function preloadHoldsUntilPlaying() {
  if (window.AndroidJS) return false;
  var apple = typeof getApplePlayer === 'function' ? getApplePlayer() : null;
  return !(apple && apple.template);
}
function showPreloadFilled(els, noPercent) {
  els.fill.style.width = '100%';
  els.percent.textContent = '100%';
  els.percent.classList.toggle('hidden', !!noPercent);
  if (noPercent) els.sepSpeed.classList.add('hidden');
  setPreloadSpiders(1);
  els.root.classList.add('preload-holding');
}
function holdPreloadScreen(noPercent) {
  var els = getPreloadPanel();
  showPreloadFilled(els, noPercent);
  var video = document.getElementById('video-player');
  var onPlaying = function () {
    if (!preloadHold) return;
    preloadHold.played = true;
    if (!playerOverlaysBusy()) releasePreloadScreen(false);
  };
  if (preloadHold) releasePreloadScreen(true);
  preloadHold = {
    video: video,
    onPlaying: onPlaying,
    timer: setTimeout(function () {
      releasePreloadScreen(false);
    }, PRELOAD_HOLD_MAX_MS),
    seenPlayer: false,
    played: false,
    watch: setInterval(function () {
      if (!preloadHold) return;
      if (AppState.currentScreen === 'player') preloadHold.seenPlayer = true;else if (preloadHold.seenPlayer) {
        releasePreloadScreen(true);
        return;
      }
      if (preloadHold.played && !playerOverlaysBusy()) releasePreloadScreen(false);
    }, 300)
  };
  if (video) video.addEventListener('playing', onPlaying);
}
var PRELOAD_EXTERNAL_HOLD_MS = 5000;
function holdPreloadUntilHidden(noPercent) {
  var els = getPreloadPanel();
  showPreloadFilled(els, noPercent);
  if (preloadHold) releasePreloadScreen(true);
  var onHide = function (e) {
    if (e.type === 'pagehide' || document.hidden) releasePreloadScreen(true);
  };
  preloadHold = {
    onHide: onHide,
    timer: setTimeout(function () {
      releasePreloadScreen(false);
    }, PRELOAD_HOLD_MAX_MS)
  };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', onHide);
}
function armExternalPreloadHold() {
  if (!preloadHold || !preloadHold.onHide) return;
  clearTimeout(preloadHold.timer);
  preloadHold.timer = setTimeout(function () {
    releasePreloadScreen(false);
  }, PRELOAD_EXTERNAL_HOLD_MS);
}
window.armExternalPreloadHold = armExternalPreloadHold;
function playerOverlaysBusy() {
  var po = document.getElementById('playback-overlay');
  var lo = document.getElementById('loading-player-overlay');
  return !!(po && po.classList.contains('active') || lo && lo.classList.contains('active'));
}
function releasePreloadScreen(immediate) {
  var els = preloadPanelEls;
  if (preloadHold) {
    clearTimeout(preloadHold.timer);
    clearInterval(preloadHold.watch);
    if (preloadHold.video) preloadHold.video.removeEventListener('playing', preloadHold.onPlaying);
    if (preloadHold.onHide) {
      document.removeEventListener('visibilitychange', preloadHold.onHide);
      window.removeEventListener('pagehide', preloadHold.onHide);
    }
    preloadHold = null;
  }
  if (!els || activePlaybackPreload) return;
  clearTimeout(els.fadeTimer);
  els.root.classList.remove('preload-holding');
  if (immediate || !els.root.classList.contains('active')) {
    els.root.classList.remove('active', 'preload-leaving');
    return;
  }
  els.root.classList.add('preload-leaving');
  els.fadeTimer = setTimeout(function () {
    els.root.classList.remove('active', 'preload-leaving');
  }, PRELOAD_FADE_MS);
}
window.releasePreloadScreen = releasePreloadScreen;
function preloadHoldBlocksKeys() {
  return !!preloadHold && !preloadHold.seenPlayer && AppState.currentScreen !== 'player';
}
function onPreloadHoldKeyDown(e) {
  var kc = e.keyCode || e.which;
  e.preventDefault();
  e.stopImmediatePropagation();
  preloadSwallowKeyup = true;
  var isBack = e.key === 'Escape' || (typeof isBackKey === 'function' ? isBackKey(kc) : kc === 27 || kc === 8);
  if (!isBack) return;
  tsLog('⏹️ Запуск отменён');
  releasePreloadScreen(true);
  if (typeof cancelPlaybackLaunch === 'function') cancelPlaybackLaunch();else if (typeof cancelCurrentPlayback === 'function') cancelCurrentPlayback();
}
function onPlaybackPreloadKeyDown(e) {
  if (!activePlaybackPreload) {
    if (preloadHoldBlocksKeys()) onPreloadHoldKeyDown(e);
    return;
  }
  var kc = e.keyCode || e.which;
  e.preventDefault();
  e.stopImmediatePropagation();
  var isBack = e.key === 'Escape' || (typeof isBackKey === 'function' ? isBackKey(kc) : kc === 27 || kc === 8);
  if (isBack) {
    finishPlaybackPreload(activePlaybackPreload, false);
    return;
  }
  if (typeof isOkKey === 'function' ? isOkKey(kc) : kc === 13) {
    preloadSwallowKeyup = true;
    finishPlaybackPreload(activePlaybackPreload, true);
  }
}
function onPlaybackPreloadKeyUp(e) {
  if (!activePlaybackPreload && !preloadSwallowKeyup) return;
  preloadSwallowKeyup = false;
  e.preventDefault();
  e.stopImmediatePropagation();
}
window.addEventListener('keydown', onPlaybackPreloadKeyDown, true);
window.addEventListener('keyup', onPlaybackPreloadKeyUp, true);
function runPlaybackPreload(hash, fileId, title, pos) {
  var open = activePlaybackPreload;
  if (open && open.waiting && fileId !== null && open.hash === String(hash).toLowerCase()) {
    return new Promise(function (resolve) {
      open.waiting = false;
      open.fileId = fileId;
      open.pos = pos > 0 && pos < 1 ? pos : 0;
      open.key = open.hash + ':' + fileId;
      open.resolve = resolve;
      startPreloadRequest(open);
    });
  }
  if (activePlaybackPreload) finishPlaybackPreload(activePlaybackPreload, false);
  return new Promise(function (resolve) {
    var state = {
      hash: String(hash).toLowerCase(),
      fileId: fileId,
      pos: pos > 0 && pos < 1 ? pos : 0,
      key: String(hash).toLowerCase() + ':' + fileId,
      resolve: resolve,
      timer: null,
      controller: typeof AbortController === 'function' ? new AbortController() : null,
      stats: null,
      loaded: 0,
      error: '',
      waiting: fileId === null,
      probeStarted: false
    };
    activePlaybackPreload = state;
    var els = getPreloadPanel();
    releasePreloadScreen(true);
    setPreloadMedia(state, title);
    els.fill.style.transition = 'none';
    setPreloadSpiders(0, true);
    resetPreloadSnowball();
    renderPlaybackPreload(state);
    void els.fill.offsetWidth;
    els.fill.style.transition = '';
    els.root.classList.add('active');
    setTimeout(function () {
      if (activePlaybackPreload === state) preparePreloadGlass();
    }, PRELOAD_GLASS_NO_BACKDROP_MS);
    if (typeof abortPendingPreload === 'function') abortPendingPreload();
    if (!state.waiting) startPreloadRequest(state);
    schedulePlaybackPreloadTick(state, 0);
  });
}
function startPreloadRequest(state) {
  if (typeof wasPreloadedRecently === 'function') wasPreloadedRecently(state.hash, state.fileId);
  var url = AppState.currentTorrserverUrl + '/stream?link=' + state.hash + '&index=' + state.fileId + '&preload=preload' + (state.pos > 0 ? '&pos=' + state.pos.toFixed(5) : '');
  var options = {
    method: 'GET',
    headers: getAuthHeaders(),
    bgMode: 'none'
  };
  if (state.controller) options.signal = state.controller.signal;
  (window.bgFetch ? window.bgFetch(url, options) : fetch(url, options)).then(function (response) {
    if (activePlaybackPreload !== state) return;
    if (response.ok) {
      state.loaded = Math.max(state.loaded, preloadGoalBytes(state));
      renderPlaybackPreload(state);
      finishPlaybackPreload(state, true);
    } else {
      state.error = 'TorrServer ответил ' + response.status;
      renderPlaybackPreload(state);
    }
  }, function (error) {
    if (activePlaybackPreload !== state || error && error.name === 'AbortError') return;
    state.error = 'Нет ответа от TorrServer';
    renderPlaybackPreload(state);
  });
}
function endPlaybackPreloadWait() {
  var state = activePlaybackPreload;
  if (state && state.waiting) finishPlaybackPreload(state, false);
}
function skipPlaybackPreload(hash) {
  var state = activePlaybackPreload;
  if (!state || state.hash !== String(hash).toLowerCase()) return;
  state.waiting = false;
  state.skipped = true;
  finishPlaybackPreload(state, true);
}
function isPlaybackPreloadActive() {
  return !!activePlaybackPreload;
}
function isPreloadScreenShown() {
  return !!activePlaybackPreload || !!preloadHold;
}
window.fetchTorrentStatsForBuffer = fetchTorrentStatsForBuffer;
window.updateTorrentStatsCache = updateTorrentStatsCache;
window.formatSpeed = formatSpeed;
window.formatSize = formatSize;
window.startTorrentStatsUpdates = startTorrentStatsUpdates;
window.stopTorrentStatsUpdates = stopTorrentStatsUpdates;
window.torrentStatsCache = torrentStatsCache;
window.refreshTorrentStatsCadence = refreshTorrentStatsCadence;
window.runPlaybackPreload = runPlaybackPreload;
window.endPlaybackPreloadWait = endPlaybackPreloadWait;
window.skipPlaybackPreload = skipPlaybackPreload;
window.isPlaybackPreloadActive = isPlaybackPreloadActive;
window.isPreloadScreenShown = isPreloadScreenShown;
