// torrserverstats.js - Модуль для работы со статистикой TorrServer

// Переменные для статистики TorrServer
var torrentStatsCache = {
  preloaded: 0,
  preloadSize: 0,
  downloadSpeed: 0,
  percent: 0,
  activePeers: 0,
  totalPeers: 0,
  connectedSeeders: 0
};

// Функция для получения статистики TorrServer
async function fetchTorrentStatsForBuffer(hash) {
  if (!hash || !AppState.currentTorrserverUrl) return null;

  try {
    var statsUrl = AppState.currentTorrserverUrl + '/cache';

    var headers = {
      'Content-Type': 'application/json',
    };

    var authHeaders = getAuthHeaders();
    for (var key in authHeaders) {
      if (authHeaders.hasOwnProperty(key)) {
        headers[key] = authHeaders[key];
      }
    }

    // Через фоновый поток (poster-prefetch.js: BgFetch) — опрашивается часто
    var statsInit = {
      method: 'POST',
      headers: headers,
      body: JSON.stringify({
        action: 'get',
        hash: hash.toLowerCase()
      })
    };
    var response = await (window.bgFetch ? window.bgFetch(statsUrl, statsInit) : fetch(statsUrl, statsInit));

    if (response.ok) {
      var data = await response.json();

      // Данные могут быть в data.Torrent или прямо в data
      var torrent = data.Torrent || data;

      if (torrent) {
        var torrentData = {
          preloaded_bytes: torrent.preloaded_bytes || 0,
          preload_size: torrent.torrent_size || torrent.preload_size || 1,
          // Объём, который TorrServer греет по ?preload (его «Размер
          // предзагрузки»). Не preload_size выше: тот исторически — размер раздачи
          preload_target: torrent.preload_size || 0,
          download_speed: torrent.download_speed || 0,  // уже в байтах/с
          active_peers: torrent.active_peers || 0,
          total_peers: torrent.total_peers || 0,
          connected_seeders: torrent.connected_seeders || 0,
          percent: torrent.torrent_size
            ? Math.floor((torrent.preloaded_bytes || 0) * 100 / torrent.torrent_size)
            : 0
        };

        return torrentData;
      }
    }
    return null;
  } catch (error) {
    tsLog('⚠️ Ошибка получения статистики TorrServer:', error);
    return null;
  }
}

// Функция для обновления кэша статистики
async function updateTorrentStatsCache() {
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

  var stats = await fetchTorrentStatsForBuffer(currentTimecodeData.hash);
  if (stats) {
    torrentStatsCache.preloaded = stats.preloaded_bytes || 0;
    torrentStatsCache.preloadSize = stats.preload_size || 1;
    torrentStatsCache.downloadSpeed = stats.download_speed || 0;  // уже в байтах/с
    torrentStatsCache.percent = stats.percent;
    torrentStatsCache.activePeers = stats.active_peers || 0;
    torrentStatsCache.totalPeers = stats.total_peers || 0;
    torrentStatsCache.connectedSeeders = stats.connected_seeders || 0;
  }
}

// Функция форматирования скорости
function formatSpeed(speedInBytes) {
  if (speedInBytes === 0 || !speedInBytes) return '0 Mb/s';

  // Переводим байты/с в мегабиты/с: (байты * 8) / 1_000_000
  var speedInMegabits = (speedInBytes * 8) / 1000000;

  if (speedInMegabits < 1) {
    // Если меньше 1 Мбит/с, показываем в килобитах
    var speedInKilobits = (speedInBytes * 8) / 1000;
    return speedInKilobits.toFixed(1) + ' Kb/s';
  }

  return speedInMegabits.toFixed(1) + ' Mb/s';
}

// Функция форматирования размера
function formatSize(bytes) {
  if (bytes === 0 || !bytes) return '0 B';
  if (bytes < 1024) return bytes.toFixed(0) + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

// ==================== Частота опроса /cache ====================
//
// Статистику показывает только строка «TorrServer: … скорость … пиры» в HUD
// плеера, других потребителей у неё нет. Пока HUD скрыт, опрашивать TorrServer
// раз в пару секунд незачем: никто этих цифр не видит. Поэтому частота зависит
// от того, видна ли строка: открыт HUD — раз в секунду, скрыт — раз в 10 с.
// «Не видна» — это ещё и скрытый жёлтой кнопкой буфер (AppState.bufferHidden):
// тогда строки нет даже при открытом HUD.
//
// Цепочка setTimeout, а не setInterval: следующий запрос планируется только
// после ответа на предыдущий. Прежний setInterval на медленном TorrServer
// накладывал запросы друг на друга.
//
// HUD прячут и показывают двое: player.js (setPlayerControlsIdle) и control.js
// (hidePlayerControls / showPlayerControls). Оба работают классом idle-hidden
// на #controls-container, поэтому смену видимости ловим MutationObserver'ом на
// этом классе, а не вызовами из каждого пути. При открытии HUD данные нужны
// сразу, а не через оставшиеся до десяти секунд, — тогда запрос уходит
// немедленно.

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

/**
 * Пересчитать частоту после смены видимости. Строка стала видна — запрос
 * сразу (если последний был не только что), дальше раз в секунду. Скрылась —
 * ничего не делаем: уже назначенный тик отработает и сам перейдёт на 10 с.
 */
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
  torrentStatsObserver.observe(controls, { attributes: true, attributeFilter: ['class'] });
}

// Запуск опроса статистики
function startTorrentStatsUpdates() {
  stopTorrentStatsUpdates();

  tsLog('📊 Запуск опроса статистики TorrServer');

  torrentStatsRunning = true;
  torrentStatsWasVisible = isTorrentStatsVisible();
  watchTorrentStatsVisibility();
  // Первоначальное обновление — сразу
  scheduleTorrentStats(0);
}

// Остановка опроса статистики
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

// ==================== Предзагрузка перед воспроизведением ====================
//
// Настройка TorrServer → «Предзагрузка» (AppState.preloadBeforePlay). Перед
// стартом плеера startHLSPlayback (player.js) зовёт runPlaybackPreload: тот
// просит TorrServer прогреть файл (?preload=preload, как preloadTorrents в
// player.js) и раз в секунду показывает в окне скорость, пиры, сиды и сколько
// буфера уже набрано. По окну видно, живая ли раздача, и если нет — «Назад»
// отменяет запуск и останавливает раздачу на сервере.
//
// Окно закрывается, как у Lampa: TorrServer ответил на ?preload=preload (ответ
// он держит открытым, пока греет свой объём — настройку «Размер предзагрузки»)
// или его preloaded_bytes дошёл до PRELOAD_DONE_FRACTION от его же
// preload_size. Раньше цель была своя, 32 МБ: при «Размере предзагрузки»
// больше неё плеер стартовал недогретым, при меньшем — ждал ответа впустую.
// Свои 32 МБ остались запасной целью, пока TorrServer не сообщил preload_size.
//
// Клавиши ловим в фазе перехвата на window, как встроенная клавиатура (osk.js):
// раньше обработчиков control.js, которые иначе увели бы фокус по экрану под
// окном. «Назад» с Android приходит синтетическим Escape из popstate
// (control.js), у него keyCode 0 — поэтому проверяем ещё и e.key.

var PRELOAD_TARGET_BYTES = 32 * 1024 * 1024;
var PRELOAD_DONE_FRACTION = 0.95;
var PRELOAD_POLL_MS = 1000;

/**
 * Сколько байт набрать до старта: 95 % от preload_size TorrServer, а пока он
 * его не сообщил (первый опрос, окно ожидания файла) — PRELOAD_TARGET_BYTES.
 * По этой же цели считается процент в окне — к закрытию шкала полная.
 */
function preloadGoalBytes(state) {
  var target = state.stats && state.stats.preload_target;
  return target > 0 ? Math.max(1, Math.floor(target * PRELOAD_DONE_FRACTION)) : PRELOAD_TARGET_BYTES;
}

// Проба файла (ffprobe на сервере) — пока идёт предзагрузка, а не после неё.
// Раньше плеер после окна ещё ждал /api/playback/prepare, а тот — ffprobe по
// сети на TorrServer. Теперь, как только набрались первые мегабайты (голова
// файла, с которой ffprobe и работает), шлём /api/file/info в фоне: сервер
// кладёт пробу в кэш, и к концу предзагрузки плеер получает всё сразу. Не
// успела — не страшно: сервер склеивает одновременные пробы одного файла
// (services/probe.js), и запрос плеера дождётся той же самой.
var PRELOAD_PROBE_AFTER_BYTES = 4 * 1024 * 1024;

/**
 * Нужна ли проба этому запуску: только потоку через HLS сервера
 * (usesServerHlsPlayback, player.js). Android и Apple отдают ссылку своему
 * плееру, прямой файл и gst живут без пробы — как и прогрев следующей серии.
 */
function preloadWantsProbe() {
  if (typeof usesServerHlsPlayback === 'function') return usesServerHlsPlayback();
  return !window.AndroidJS && !AppState.transcodingOnOff && !AppState.transcodingFullOnOff;
}

function startPreloadProbe(state) {
  if (state.probeStarted || !preloadWantsProbe()) return;
  state.probeStarted = true;
  var clientId = null;
  try { clientId = localStorage.getItem('clientId'); } catch (e) { }
  var url = SERVER_URL + '/api/file/info?hash=' + state.hash + '&fileId=' + state.fileId +
    (clientId ? '&clientId=' + encodeURIComponent(clientId) : '');
  tsLog('🔎 Проба файла во время предзагрузки');
  // Ответ не нужен — только кэш на сервере. Таймаут — как у плеера: холодная
  // проба уходит за 15 с, и обрывать её раньше сервера нельзя
  if (typeof fetchWithTimeout === 'function') {
    fetchWithTimeout(url, null, typeof FILE_INFO_FETCH_TIMEOUT_MS === 'number' ? FILE_INFO_FETCH_TIMEOUT_MS : 60000)['catch'](function () { });
  } else {
    fetch(url)['catch'](function () { });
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
  // Как экран загрузки Lampa (src/interaction/media_loading.js): кадр фильма,
  // логотип двумя слоями (бледный и цветной поверх — его ширина = процент) и
  // плашка внизу. Подписи «Отменить» / «Смотреть сейчас» — для мыши и тача,
  // с пульта то же делают «Назад» и ОК
  root.innerHTML =
    '<img class="preload-backdrop hidden" alt="">' +
    '<div class="preload-shade"></div>' +
    '<div class="preload-mark"><div class="preload-mark-bg"></div><div class="preload-mark-fill"></div></div>' +
    '<div class="preload-status">' +
    '<span class="preload-peers hidden"><svg class="preload-peers-icon" viewBox="0 0 24 24" aria-hidden="true">' +
    '<path d="M12 3v12m0 0 5-5m-5 5-5-5M5 19h14"></path></svg><span class="preload-peers-value"></span></span>' +
    '<span class="preload-sep preload-sep-peers hidden"></span>' +
    '<span class="preload-speed hidden"></span>' +
    '<span class="preload-sep preload-sep-speed hidden"></span>' +
    '<span class="preload-percent">0%</span>' +
    '</div>' +
    '<div class="preload-hint">' +
    '<button type="button" class="preload-btn" data-action="cancel"><span class="preload-key">←</span>Отменить</button>' +
    '<button type="button" class="preload-btn" data-action="play"><span class="preload-key">ОК</span>Смотреть сейчас</button>' +
    '</div>';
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

// Пауки на паутине в сезон Хэллоуина (SEASONS в index.html): спускаются сверху
// по мере предзагрузки. [доля ширины, длина спуска в vh, с какой доли
// прогресса трогается] — не строем. По краям нити длинные, у средних — не
// длиннее 30 vh: логотип в центре начинается примерно с 40 vh, и пауки над
// ним не закрывают его
var PRELOAD_SPIDER_SPOTS = [
  [0.05, 56, 0], [0.14, 38, 0.18], [0.24, 48, 0.08], [0.35, 26, 0.26],
  [0.65, 22, 0.12], [0.76, 44, 0.22], [0.86, 34, 0.04], [0.95, 60, 0.15]
];
var PRELOAD_SPIDER_H = 5;      // vh, как .preload-spider в styles.css

/** Слой с пауками; вне сезона — null. Экран создаётся один раз на страницу */
function buildPreloadSpiders(root) {
  if (typeof isSeasonActive !== 'function' || !isSeasonActive('halloween')) return null;
  var layer = document.createElement('div');
  layer.className = 'preload-webs';
  var list = [];
  for (var i = 0; i < PRELOAD_SPIDER_SPOTS.length; i++) {
    var spot = PRELOAD_SPIDER_SPOTS[i];
    var web = document.createElement('div');
    web.className = 'preload-web';
    web.style.left = (spot[0] * 100) + '%';
    var thread = document.createElement('div');
    thread.className = 'preload-thread';
    thread.style.height = spot[1] + 'vh';
    var spider = document.createElement('div');
    spider.className = 'preload-spider';
    var img = document.createElement('div');
    img.className = 'preload-spider-img';
    // Качаются вразнобой
    img.style.webkitAnimationDelay = img.style.animationDelay = (-i * 0.45) + 's';
    spider.appendChild(img);
    web.appendChild(thread);
    web.appendChild(spider);
    layer.appendChild(web);
    list.push({ thread: thread, spider: spider, len: spot[1], lag: spot[2] });
  }
  // Над кадром и затемнением, под логотипом и плашкой — те идут в разметке позже
  root.insertBefore(layer, root.querySelector('.preload-mark'));
  return { layer: layer, list: list };
}

/**
 * Спуск пауков: fraction 0…1 — доля набранного буфера. instant — без
 * перехода (новый запуск: наверх сразу, а не обратным подъёмом)
 */
function setPreloadSpiders(fraction, instant) {
  var webs = preloadPanelEls && preloadPanelEls.webs;
  if (!webs) return;
  if (instant) webs.layer.classList.add('preload-webs-instant');
  for (var i = 0; i < webs.list.length; i++) {
    var w = webs.list[i];
    var k = Math.max(0, Math.min(1, (fraction - w.lag) / (1 - w.lag)));
    // При нуле паук целиком за верхним краем, при единице — в конце нити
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

/** Слой логотипа: картинка или, если её нет, название текстом */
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

/**
 * Какой фильм запускают: {id, type, item} или null. Так же, как карточка
 * раздачи (torrents.js): у раздачи id фильма — tmdbId / knownTmdbId, а чаще
 * всего — в названии «[603] Матрица», и в объект раздачи карточка его не
 * записывает. У карточки каталога id — её собственный (у раздачи вместо
 * него hash). Нет ни того, ни другого — карточка фильма, с которой ушли в
 * «Поиск торрентов» (pendingDetail*).
 */
function preloadTmdbRef() {
  var item = AppState.currentDetailItem || null;
  var id = null, type = null;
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
  return { id: id, type: type === 'tv' ? 'tv' : 'movie', item: item };
}

/**
 * Кадр и логотип фильма — из деталей TMDB (getTmdbDetailsWithCache): в них
 * сервер кладёт и backdrop_path, и logo, а карточка, с которой запускают,
 * их уже загрузила — значит, отдаст кэш. Пока не пришли — название текстом и
 * тёмный фон. Картинки показываем, только когда они загрузились: логотип,
 * сменивший текст на пустое место, хуже текста.
 */
/**
 * Номер показа экрана: ответ деталей и загрузка картинок применяются, только
 * если экран с тех пор не открывали заново. Не «идёт ли ещё предзагрузка»:
 * прогретая раздача набирает буфер раньше, чем приходят детали, а экран после
 * этого ещё стоит до первого кадра (holdPreloadScreen) — и оставался пустым.
 */
var preloadMediaGen = 0;

function setPreloadMedia(state, title) {
  var els = getPreloadPanel();
  var gen = ++preloadMediaGen;
  var current = function () { return gen === preloadMediaGen && els.root.classList.contains('active'); };
  els.backdrop.classList.add('hidden');
  els.backdrop.removeAttribute('src');
  setPreloadMark(null, title);

  var ref = preloadTmdbRef();
  if (!ref || typeof getTmdbDetailsWithCache !== 'function') return;
  var item = ref.item || {};
  var tmdbId = ref.id, mediaType = ref.type;
  var image = function (path, size) {
    return typeof getTmdbImageUrl === 'function' ? getTmdbImageUrl(path, size) : path;
  };

  Promise.resolve(getTmdbDetailsWithCache(tmdbId, mediaType)).then(function (details) {
    if (!current() || !details) return;
    var name = title || details.title || details.name || '';
    if (!title && name) setPreloadMark(null, name);
    var backdropPath = details.backdrop_path || item.backdrop_path;
    if (backdropPath) {
      els.backdrop.onload = function () { if (current()) els.backdrop.classList.remove('hidden'); };
      els.backdrop.onerror = function () { els.backdrop.classList.add('hidden'); };
      els.backdrop.src = image(backdropPath, 'w1280');
    }
    var logoPath = details.logo && details.logo.file_path;
    if (logoPath) {
      var probe = new Image();
      probe.onload = function () { if (current()) setPreloadMark(probe.src, name); };
      probe.src = image(logoPath, 'w500');
    }
  })['catch'](function () { });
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
  // На месте скорости — ошибка, если TorrServer не ответил
  var speed = state.error || (stats ? formatSpeed(stats.download_speed) : '');
  els.speed.textContent = speed;
  els.speed.classList.toggle('hidden', !speed);
  els.sepSpeed.classList.toggle('hidden', !speed);
}

function schedulePlaybackPreloadTick(state, delay) {
  state.timer = setTimeout(function () { playbackPreloadTick(state); }, delay);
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
    if (state.loaded >= preloadGoalBytes(state) && !state.waiting) { finishPlaybackPreload(state, true); return; }
    schedulePlaybackPreloadTick(state, PRELOAD_POLL_MS);
  });
}

// Новогодний сезон (SEASONS: newyear в index.html): весь прогрев идёт снег, а
// когда буфер набран — в экран летит снежок, разбивается о него: пятно,
// облачко снежной пыли, брызги разлетаются по дуге к краям экрана, а комья
// налипают на экран и остаются до запуска фильма. Только после этого фильм
// запускается. Всё — transform/opacity на потоке композитора; пока экран
// скрыт (display: none), снег стоит.
var PRELOAD_SNOW_FLAKES = 40;
var PRELOAD_SNOWBALL_FLY_MS = 550;   // как transition у .preload-snowball
var PRELOAD_SNOWBALL_MS = 1450;      // от броска до запуска фильма
var PRELOAD_SNOW_DEBRIS = 36;        // брызги, улетают и тают
var PRELOAD_SNOW_CLUMPS = 16;        // комья, налипают на экран

/** Псевдослучайное 0…1, одинаковое от запуска к запуску */
function preloadSnowRand(i, k) {
  var x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** Слой снега и снежка; вне сезона — null */
function buildPreloadSnow(root) {
  if (typeof isSeasonActive !== 'function' || !isSeasonActive('newyear')) return null;
  var layer = document.createElement('div');
  layer.className = 'preload-snow';
  for (var i = 0; i < PRELOAD_SNOW_FLAKES; i++) {
    var size = 0.5 + preloadSnowRand(i, 1) * 1.1;          // vh
    var dur = 13 - size * 5 + preloadSnowRand(i, 2) * 3;   // крупные (ближние) быстрее
    var flake = document.createElement('div');
    flake.className = 'preload-flake' + (i % 2 ? ' preload-flake-left' : '');
    flake.style.left = (preloadSnowRand(i, 3) * 100).toFixed(2) + '%';
    flake.style.width = flake.style.height = size.toFixed(2) + 'vh';
    flake.style.opacity = (0.45 + size * 0.35).toFixed(2);
    flake.style.webkitAnimationDuration = flake.style.animationDuration = dur.toFixed(2) + 's';
    flake.style.webkitAnimationDelay = flake.style.animationDelay = (-preloadSnowRand(i, 4) * dur).toFixed(2) + 's';
    layer.appendChild(flake);
  }
  // Как и пауки — под логотипом и плашкой
  root.insertBefore(layer, root.querySelector('.preload-mark'));

  // Снежок — поверх всего экрана
  var hit = document.createElement('div');
  hit.className = 'preload-snowhit';
  hit.innerHTML = '<div class="preload-mist"></div><div class="preload-splat"></div><div class="preload-snowball"></div>';
  var moves = [];
  var j, ang, dist, size2, el;
  // Брызги: внешний слой летит от центра (замедляясь), внутренний — вниз с
  // ускорением; вместе выходит дуга, как у брошенного комка
  for (j = 0; j < PRELOAD_SNOW_DEBRIS; j++) {
    ang = (j / PRELOAD_SNOW_DEBRIS + preloadSnowRand(j, 5) * 0.04) * Math.PI * 2;
    dist = 35 + preloadSnowRand(j, 6) * 75;                 // vh
    size2 = 0.8 + preloadSnowRand(j, 7) * 2.8;              // vh
    el = document.createElement('div');
    el.className = 'preload-debris';
    el.innerHTML = '<div class="preload-debris-fall"><div class="preload-debris-bit"></div></div>';
    var bit = el.firstChild.firstChild;
    bit.style.width = bit.style.height = size2.toFixed(2) + 'vh';
    bit.style.marginLeft = bit.style.marginTop = (-size2 / 2).toFixed(2) + 'vh';
    hit.appendChild(el);
    moves.push({ el: el, to: 'translate(' + (Math.cos(ang) * dist * 1.5).toFixed(1) + 'vh,' + (Math.sin(ang) * dist).toFixed(1) + 'vh)' });
    moves.push({ el: el.firstChild, to: 'translateY(' + (12 + preloadSnowRand(j, 8) * 30).toFixed(1) + 'vh)' });
  }
  // Комья: разлетаются по экрану и прилипают
  for (j = 0; j < PRELOAD_SNOW_CLUMPS; j++) {
    ang = (j / PRELOAD_SNOW_CLUMPS + preloadSnowRand(j, 9) * 0.05) * Math.PI * 2;
    dist = 30 + preloadSnowRand(j, 10) * 50;                // vh
    size2 = 3 + preloadSnowRand(j, 11) * 9;                 // vh
    el = document.createElement('div');
    el.className = 'preload-clump';
    el.style.width = size2.toFixed(2) + 'vh';
    el.style.height = (size2 * 0.8).toFixed(2) + 'vh';
    el.style.marginLeft = (-size2 / 2).toFixed(2) + 'vh';
    el.style.marginTop = (-size2 * 0.4).toFixed(2) + 'vh';
    hit.appendChild(el);
    moves.push({
      el: el,
      to: 'translate(' + (Math.cos(ang) * dist * 1.6).toFixed(1) + 'vh,' + (Math.sin(ang) * dist).toFixed(1) + 'vh) rotate(' +
        Math.round(preloadSnowRand(j, 12) * 360) + 'deg)'
    });
  }
  root.appendChild(hit);
  return { layer: layer, hit: hit, moves: moves, timers: [] };
}

/** Снежок обратно в исходное положение, без анимации (новый запуск) */
function resetPreloadSnowball() {
  var snow = preloadPanelEls && preloadPanelEls.snow;
  if (!snow) return;
  for (var t = 0; t < snow.timers.length; t++) clearTimeout(snow.timers[t]);
  snow.timers = [];
  snow.hit.className = 'preload-snowhit preload-snowhit-instant';
  for (var i = 0; i < snow.moves.length; i++) {
    snow.moves[i].el.style.webkitTransform = '';
    snow.moves[i].el.style.transform = '';
  }
  void snow.hit.offsetWidth;
  snow.hit.className = 'preload-snowhit';
}

/**
 * Бросок снежка в конце предзагрузки. Возвращает false вне сезона — тогда
 * done не зовётся и фильм запускают сразу; иначе done — после брызг.
 */
function playPreloadSnowball(done) {
  var snow = preloadPanelEls && preloadPanelEls.snow;
  if (!snow) return false;
  resetPreloadSnowball();
  snow.hit.classList.add('preload-snowhit-fly');
  snow.timers.push(setTimeout(function () {
    snow.hit.classList.add('preload-snowhit-splat');
    for (var i = 0; i < snow.moves.length; i++) {
      snow.moves[i].el.style.webkitTransform = snow.moves[i].to;
      snow.moves[i].el.style.transform = snow.moves[i].to;
    }
  }, PRELOAD_SNOWBALL_FLY_MS));
  snow.timers.push(setTimeout(done, PRELOAD_SNOWBALL_MS));
  return true;
}

/**
 * Закрыть окно. play = true — запускаем воспроизведение, false — отмена:
 * обрываем прогрев и останавливаем раздачу на TorrServer, чтобы негодная
 * раздача не качалась дальше в фоне (так же делает выход из плеера).
 */
function finishPlaybackPreload(state, play) {
  if (activePlaybackPreload !== state) return;
  // «Смотреть сейчас» в окне ожидания: смотреть пока нечего
  if (play && state.waiting) return;
  activePlaybackPreload = null;
  if (state.timer) { clearTimeout(state.timer); state.timer = null; }
  if (play && preloadHoldsUntilPlaying()) holdPreloadScreen(state.skipped);
  else if (play) holdPreloadUntilHidden(state.skipped);
  else releasePreloadScreen(true);
  if (!play) {
    if (state.controller) { try { state.controller.abort(); } catch (e) { } }
    // Отметка «уже прогревали» из player.js: без неё повторный запуск того же
    // файла не стал бы греть его заново — а ничего и не прогрелось
    if (typeof preloadedFilesAt !== 'undefined') delete preloadedFilesAt[state.key];
    if (typeof dropTorrentToServer === 'function') {
      dropTorrentToServer(state.hash)['catch'](function () { });
    }
    tsLog('⏹️ Предзагрузка отменена');
  } else {
    tsLog('▶️ Предзагрузка завершена: ' + formatPreloadMb(state.loaded) + ' МБ');
  }
  // Новый год: сначала снежок в экран, потом фильм
  if (play && playPreloadSnowball(function () { state.resolve(true); })) return;
  state.resolve(play);
}

/**
 * Экран остаётся до первого кадра, как у Lampa: между концом предзагрузки и
 * стартом видео плеер показывал чёрный экран с «Подготовка потока…» /
 * «Воспроизведение…» (пока сервер готовит поток). Теперь поверх этой
 * прослойки стоит тот же кадр с уже цветным логотипом, а гаснет он, когда
 * видео пошло (playing). Только для встроенного плеера: Android и внешние
 * плееры Apple открываются поверх, им ждать нечего.
 */
var PRELOAD_HOLD_MAX_MS = 45000;
var PRELOAD_FADE_MS = 300;
var preloadHold = null;

function preloadHoldsUntilPlaying() {
  if (window.AndroidJS) return false;
  var apple = (typeof getApplePlayer === 'function') ? getApplePlayer() : null;
  return !(apple && apple.template);
}

/**
 * Шкала «набрано»: логотип цветной целиком. noPercent — запуск с таймкода
 * без прогрева (skipPlaybackPreload): буфер не набирали, и «100%» на экране
 * было неправдой — подпись прячем вместе с разделителем перед ней.
 */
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
  // Видео пошло — гасим, но не раньше, чем уберут чёрные прослойки плеера:
  // «Воспроизведение…» снимает уже тот, кто звал startHLSPlayback, после
  // его возврата, и в режиме через сервер это бывает позже первого кадра
  var onPlaying = function () {
    if (!preloadHold) return;
    preloadHold.played = true;
    if (!playerOverlaysBusy()) releasePreloadScreen(false);
  };
  if (preloadHold) releasePreloadScreen(true);
  preloadHold = {
    video: video,
    onPlaying: onPlaying,
    // Видео так и не пошло, а баннера ошибки не было — не держим экран вечно
    timer: setTimeout(function () { releasePreloadScreen(false); }, PRELOAD_HOLD_MAX_MS),
    // Плеер открылся, а потом с него ушли («Назад», выход) — экран больше не
    // нужен. Не через cancelCurrentPlayback: её зовёт и сам запуск, в начале
    // (resetPlaybackState), — экран снимался бы сразу
    seenPlayer: false,
    played: false,
    watch: setInterval(function () {
      if (!preloadHold) return;
      if (AppState.currentScreen === 'player') preloadHold.seenPlayer = true;
      else if (preloadHold.seenPlayer) { releasePreloadScreen(true); return; }
      if (preloadHold.played && !playerOverlaysBusy()) releasePreloadScreen(false);
    }, 300)
  };
  if (video) video.addEventListener('playing', onPlaying);
}

/**
 * Внешний плеер (Android: встроенный или сторонний, Apple: по URL-схеме)
 * открывается поверх страницы не сразу: между концом предзагрузки и его
 * появлением на долю секунды было видно то, что под экраном, — карточку
 * раздачи или выдачу поиска. Держим экран, пока страница не уйдёт на задний
 * план (visibilitychange → hidden, pagehide), и снимаем мгновенно — вернувшись
 * из плеера, его уже не увидеть. Плеер так и не открылся (закрыли окно выбора
 * плеера) — экран уходит сам через PRELOAD_EXTERNAL_HOLD_MS. Отсчёт идёт от
 * открытия плеера (armExternalPreloadHold из player.js), а не от конца
 * предзагрузки: до плеера ещё собираются серии, позиция и заголовок, и при
 * старте с таймкода это секунды — экран уходил раньше, чем открывался плеер.
 * До того страхует PRELOAD_HOLD_MAX_MS.
 */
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
    timer: setTimeout(function () { releasePreloadScreen(false); }, PRELOAD_HOLD_MAX_MS)
  };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', onHide);
}

/** Внешний плеер сейчас откроется — экран ждёт его не дольше PRELOAD_EXTERNAL_HOLD_MS */
function armExternalPreloadHold() {
  if (!preloadHold || !preloadHold.onHide) return;
  clearTimeout(preloadHold.timer);
  preloadHold.timer = setTimeout(function () { releasePreloadScreen(false); }, PRELOAD_EXTERNAL_HOLD_MS);
}
window.armExternalPreloadHold = armExternalPreloadHold;

/** Видна ли чёрная прослойка плеера: «Воспроизведение…» или «Подготовка потока…» */
function playerOverlaysBusy() {
  var po = document.getElementById('playback-overlay');
  var lo = document.getElementById('loading-player-overlay');
  return !!((po && po.classList.contains('active')) || (lo && lo.classList.contains('active')));
}

/**
 * Убрать экран. immediate — без затухания: отмена, ошибка (баннер не должен
 * оказаться под экраном), новый запуск. Зовут: playing, showErrorBanner
 * (app.js), «Назад» во время запуска (control.js), уход с плеера (watch выше),
 * уход страницы на задний план под внешним плеером (holdPreloadUntilHidden).
 */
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

/**
 * Экран держится до первого кадра (или до ухода под внешний плеер), а плеера
 * ещё нет: запуск идёт — серии, позиция, метаданные потока. Пульт экрану под
 * ним не отдаём: раньше, особенно при старте с таймкода, где прогрева нет и
 * экран сразу переходит в это состояние, под ним можно было листать список и
 * даже запустить другое. «Назад» — отмена запуска, как в самом окне.
 */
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
  if (typeof cancelPlaybackLaunch === 'function') cancelPlaybackLaunch();
  else if (typeof cancelCurrentPlayback === 'function') cancelCurrentPlayback();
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
  if (isBack) { finishPlaybackPreload(activePlaybackPreload, false); return; }
  if (typeof isOkKey === 'function' ? isOkKey(kc) : kc === 13) {
    // keyup этого ОК придёт уже без окна — не отдаём его экрану под ним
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

/**
 * Показать окно предзагрузки и ждать буфер. Промис: true — запускать
 * воспроизведение, false — пользователь отменил.
 *
 * fileId null — окно ожидания: файл ещё неизвестен, потому что у новой раздачи
 * нет метаданных. Греть нечего, но пиры уже видно: по ним понятно, живая ли
 * раздача, а «Назад» отменяет запуск. Следующий вызов с той же раздачей и файлом
 * продолжает в этом же окне: кадр, логотип и шкала остаются, начинается только
 * прогрев. Открой мы окно заново, на экране мелькнул бы второй экран.
 */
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
      // Доля файла для «Продолжить» (MonoServer, preloadPositionSupported):
      // греть с места просмотра, а не с начала. 0 — как раньше, с начала
      pos: pos > 0 && pos < 1 ? pos : 0,
      key: String(hash).toLowerCase() + ':' + fileId,
      resolve: resolve,
      timer: null,
      controller: (typeof AbortController === 'function') ? new AbortController() : null,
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
    // Заливка логотипа и пауки — с нуля без анимации отката от прошлого запуска
    els.fill.style.transition = 'none';
    setPreloadSpiders(0, true);
    resetPreloadSnowball();
    renderPlaybackPreload(state);
    void els.fill.offsetWidth;
    els.fill.style.transition = '';
    els.root.classList.add('active');

    // Прогрев после отмены чужого: старый (карточка, с которой ушли) держал
    // бы соединение к TorrServer впустую. Отметка в player.js — чтобы
    // preparePlaybackMetadata не повторил прогрев этого же файла
    if (typeof abortPendingPreload === 'function') abortPendingPreload();
    if (!state.waiting) startPreloadRequest(state);
    schedulePlaybackPreloadTick(state, 0);
  });
}

function startPreloadRequest(state) {
  if (typeof wasPreloadedRecently === 'function') wasPreloadedRecently(state.hash, state.fileId);
  var url = AppState.currentTorrserverUrl + '/stream?link=' + state.hash + '&index=' + state.fileId + '&preload=preload' +
    (state.pos > 0 ? '&pos=' + state.pos.toFixed(5) : '');
  // bgMode 'none': через фоновый поток, тело ответа не нужно — важен сам ответ
  var options = { method: 'GET', headers: getAuthHeaders(), bgMode: 'none' };
  if (state.controller) options.signal = state.controller.signal;
  (window.bgFetch ? window.bgFetch(url, options) : fetch(url, options)).then(function (response) {
    if (activePlaybackPreload !== state) return;
    if (response.ok) {
      // TorrServer догрел свой объём — ждать больше нечего
      state.loaded = Math.max(state.loaded, preloadGoalBytes(state));
      renderPlaybackPreload(state);
      finishPlaybackPreload(state, true);
    } else {
      state.error = 'TorrServer ответил ' + response.status;
      renderPlaybackPreload(state);
    }
  }, function (error) {
    if (activePlaybackPreload !== state || (error && error.name === 'AbortError')) return;
    state.error = 'Нет ответа от TorrServer';
    renderPlaybackPreload(state);
  });
}

/** Закрыть окно ожидания, если оно ещё ждёт файл: отказ, как «Назад» */
function endPlaybackPreloadWait() {
  var state = activePlaybackPreload;
  if (state && state.waiting) finishPlaybackPreload(state, false);
}

/**
 * Запуск без прогрева («Продолжить» с таймкода, player.js): окно ожидания
 * этой раздачи закрываем как успешное — экран стоит до первого кадра, — но
 * ?preload не шлём: TorrServer грел бы начало файла, а плеер стартует с середины.
 * MonoServer умеет греть с места (&pos=), для него сюда не попадаем.
 */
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

/** Окно предзагрузки на экране: идёт набор буфера или оно ждёт первого кадра */
function isPreloadScreenShown() {
  return !!activePlaybackPreload || !!preloadHold;
}

// Экспортируем функции для использования в других модулях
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
