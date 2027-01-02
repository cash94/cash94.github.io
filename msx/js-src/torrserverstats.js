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
      els.backdrop.onload = function () {
        if (!current()) return;
        els.backdrop.classList.remove('hidden');
        // Бросок уже идёт — стекло под ногами не меняем
        if (activePlaybackPreload === state) preparePreloadGlass();
      };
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
// когда буфер набран — в экран летит снежок. Удар: снежок взрывается кусками
// и пылью, по «стеклу» разбегаются трещины, потом экран осыпается осколками,
// а за ним — чёрный фон с кольцом загрузки плеера. Только после этого фильм
// запускается.
//
// Всё движение — transform и opacity, то есть поток композитора, главный поток
// в кадрах не участвует. Но каждый движущийся элемент — отдельный слой:
// композитор платит за него на каждом кадре, а GPU — за первую отрисовку.
// Раньше слоёв было 40 (снежинка — слой) и ещё 88 на брызги с комьями: на ТВ
// с MT9652 бросок терял по 4–7 кадров в секунду. Поэтому:
//   • снежинки собраны в группы, движется группа; на ударе снег убираем;
//   • брызги и комья — готовые картинки: картинка с разбросанными точками,
//     которая растёт от центра, и есть разлёт;
//   • осколки и картинки удара собираются заранее, пока идёт прогрев
//     (preparePreloadGlass), по одному, и стоят за нижним краем экрана:
//     браузер их там рисует, но в кадре они ничего не стоят. Собранные в
//     момент броска, они останавливали экран на 200–400 мс ровно на ударе.
// Пока экран скрыт (display: none), снег стоит.
var PRELOAD_SNOW_GROUPS = 8;
var PRELOAD_SNOW_PER_GROUP = 6;
var PRELOAD_SNOWBALL_FLY_MS = 550;   // как transition у .preload-snowball
var PRELOAD_CRACK_MS = 100;          // от удара до трещин во весь экран
var PRELOAD_GLASS_MS = 1250;         // от броска до осыпания
var PRELOAD_SNOWBALL_MS = 1950;      // от броска до запуска фильма
var PRELOAD_GLASS_CLEAR_MS = 2500;   // осколки упали все — убираем их слои
var PRELOAD_GLASS_SPOKES = 7;        // лучей трещин; осколков втрое больше
var PRELOAD_GLASS_STEP_MS = 50;      // пауза между осколками при сборке
var PRELOAD_GLASS_NO_BACKDROP_MS = 1500; // столько ждём кадр фильма, потом собираем без него
var PRELOAD_GLASS_WAIT_MS = 900;     // столько бросок ждёт сборку (прогретая раздача)
var preloadSnowThrows = 0;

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
  for (var g = 0; g < PRELOAD_SNOW_GROUPS; g++) {
    // Группы через одну — ближние (крупнее и быстрее) и дальние
    var near = g % 2;
    var dur = (near ? 8.5 : 12.5) + preloadSnowRand(g, 2) * 2;
    var group = document.createElement('div');
    group.className = 'preload-flakes' + (preloadSnowRand(g, 5) > 0.5 ? ' preload-flakes-left' : '');
    group.style.left = (g * 100 / PRELOAD_SNOW_GROUPS - 3 + preloadSnowRand(g, 3) * 4).toFixed(1) + '%';
    group.style.webkitAnimationDuration = group.style.animationDuration = dur.toFixed(2) + 's';
    // Сдвиги по золотому сечению: группы не сбиваются в одну полосу
    group.style.webkitAnimationDelay = group.style.animationDelay = (-((g * 0.618 + 0.1) % 1) * dur).toFixed(2) + 's';
    for (var i = 0; i < PRELOAD_SNOW_PER_GROUP; i++) {
      var n = g * PRELOAD_SNOW_PER_GROUP + i;
      var size = (near ? 1.5 : 0.8) + preloadSnowRand(n, 1) * 0.9;   // vh, вместе с мягким краем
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
  // Как и пауки — под логотипом и плашкой
  root.insertBefore(layer, root.querySelector('.preload-mark'));

  // Стекло — поверх кадра, под логотипом и плашкой; за ним кольцо загрузки.
  // Снежок — поверх всего экрана. Осколки, комья и брызги собирает
  // preparePreloadGlass, пока идёт прогрев
  var glass = document.createElement('div');
  glass.className = 'preload-glass';
  glass.innerHTML = '<div class="preload-next"><div class="loading-spinner"></div></div><div class="preload-shards"></div>';
  root.insertBefore(glass, root.querySelector('.preload-mark'));
  var hit = document.createElement('div');
  hit.className = 'preload-snowhit';
  hit.innerHTML = '<div class="preload-mist"></div><div class="preload-impact"></div><div class="preload-snowball"></div>';
  root.appendChild(hit);
  return {
    layer: layer, hit: hit, impact: hit.querySelector('.preload-impact'),
    glass: glass.querySelector('.preload-shards'),
    shards: [], timers: [],
    glassKey: '', glassReady: false, glassTimer: null
  };
}

/** SVG-картинка фоном: рисуется один раз, дальше движется готовой */
function preloadSvgUrl(w, h, body) {
  return 'url("data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' +
    w.toFixed(1) + ' ' + h.toFixed(1) + '">' + body + '</svg>').replace(/'/g, '%27') + '")';
}

/** Слой во весь экран с картинкой */
function preloadSheet(className, image) {
  var el = document.createElement('div');
  el.className = 'preload-sheet ' + className;
  el.style.backgroundImage = image;
  return el;
}

/**
 * Брызги: точки вокруг центра. Разлёт даёт рост картинки (styles.css) — до
 * масштаба 1, не больше: для большего браузер рисовал бы её заново, крупнее,
 * и ровно в момент удара (пауза 140 мс на MT9652).
 */
function preloadBurstSvg(w, h, seed) {
  var s = '';
  for (var j = 0; j < 26; j++) {
    var ang = (j + preloadSnowRand(j, seed) * 0.8) / 26 * Math.PI * 2;
    var dist = h * (0.2 + preloadSnowRand(j, seed + 1) * 0.42);
    var r = h * (0.006 + preloadSnowRand(j, seed + 2) * 0.02);
    var x = (w / 2 + Math.cos(ang) * dist * 1.5).toFixed(1), y = (h / 2 + Math.sin(ang) * dist).toFixed(1);
    s += '<ellipse cx="' + x + '" cy="' + y + '" rx="' + (r * 1.3).toFixed(1) + '" ry="' + r.toFixed(1) +
      '" transform="rotate(' + Math.round(ang * 180 / Math.PI) + ' ' + x + ' ' + y + ')"/>';
  }
  return preloadSvgUrl(w, h, '<g fill="#f4f8ff">' + s + '</g>');
}

/**
 * Куски снега вокруг центра: count штук размером size (доли высоты), не ближе
 * near. Крупные — сам снежок, разлетевшийся от удара, мелкие — комья, которые
 * налипают на стекло.
 */
function preloadChunksSvg(w, h, seed, count, near, size) {
  var d = 'M22 8C30 4 37 10 42 8C49 6 55 13 52 20C50 25 57 30 53 36C49 42 40 39 34 43C27 47 20 41 14 41C7 41 3 34 7 28C10 23 4 17 9 13C13 9 17 10 22 8Z';
  var s = '';
  for (var j = 0; j < count; j++) {
    var ang = (j + preloadSnowRand(j, seed) * 0.8) / count * Math.PI * 2;
    var dist = h * (near + preloadSnowRand(j, seed + 1) * 0.24);
    var k = h * size * (0.4 + preloadSnowRand(j, seed + 2)) / 60;
    var at = 'translate(' + (w / 2 + Math.cos(ang) * dist * 1.5).toFixed(1) + ' ' + (h / 2 + Math.sin(ang) * dist).toFixed(1) +
      ') rotate(' + Math.round(preloadSnowRand(j, seed + 3) * 360) + ') scale(' + k.toFixed(3) + ') translate(-30 -24)';
    s += '<g transform="' + at + '"><path d="' + d + '" fill="#8798bd" opacity=".5" transform="translate(2 3)"/>' +
      '<path d="' + d + '" fill="#eef3fc"/></g>';
  }
  return preloadSvgUrl(w, h, s);
}

/** Обрезка многоугольника прямоугольником экрана (Сазерленд — Ходжмен) */
function preloadClipPoly(pts, w, h) {
  var edges = [[0, 0, 1], [0, w, -1], [1, 0, 1], [1, h, -1]];      // ось, граница, сторона
  for (var e = 0; e < 4 && pts.length; e++) {
    var ax = edges[e][0], lim = edges[e][1], sign = edges[e][2], out = [];
    for (var i = 0; i < pts.length; i++) {
      var a = pts[i], b = pts[(i + 1) % pts.length];
      var da = (a[ax] - lim) * sign, db = (b[ax] - lim) * sign;
      if (da >= 0) out.push(a);
      if ((da >= 0) !== (db >= 0)) {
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

/**
 * Узор трещин: лучи от места удара через две ломаные «окружности». Ячейки
 * узора и есть осколки: { pts — многоугольник, ring — 0 у удара … 2 у краёв
 * экрана, twigs — тонкие трещинки внутри ячейки }.
 */
function preloadCrackCells(w, h, seed) {
  var n = PRELOAD_GLASS_SPOKES, cx = w / 2, cy = h / 2;
  var far = Math.sqrt(w * w + h * h) * 0.75;
  var unit = Math.min(h, w * 0.75);
  var rings = [[], [], []], radii = [unit * 0.2, unit * 0.47, far], spread = [0.35, 0.3, 0];
  var i, r;
  for (i = 0; i < n; i++) {
    var base = (i + preloadSnowRand(i, seed) * 0.6) / n * Math.PI * 2;
    for (r = 0; r < 3; r++) {
      var ang = base + (preloadSnowRand(i, seed + 3 + r) - 0.5) * 0.25;
      var rad = radii[r] * (1 + (preloadSnowRand(i, seed + 7 + r) - 0.5) * 2 * spread[r]);
      rings[r].push([cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad]);
    }
  }
  // Излом посередине: точка сдвинута поперёк отрезка. Общая для соседних
  // осколков, поэтому щелей между ними нет
  var bend = function (a, b, k, i, key) {
    var f = 0.35 + preloadSnowRand(i, seed + key) * 0.3, off = (preloadSnowRand(i, seed + key + 1) - 0.5) * k;
    return [a[0] + (b[0] - a[0]) * f - (b[1] - a[1]) * off, a[1] + (b[1] - a[1]) * f + (b[0] - a[0]) * off];
  };
  var arcs = [[], []], rays = [];
  for (i = 0; i < n; i++) {
    for (r = 0; r < 2; r++) arcs[r].push(bend(rings[r][i], rings[r][(i + 1) % n], 0.5, i, 15 + r * 2));
    rays.push(bend(rings[0][i], rings[1][i], 0.3, i, 21));
  }
  // Трещинка: ломаная из точки from в направлении dir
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
    cells.push({ ring: 0, pts: [[cx, cy], rings[0][i], arcs[0][i], rings[0][j]], twigs: [] });
    cells.push({
      ring: 1, pts: [rings[0][i], rays[i], rings[1][i], arcs[1][i], rings[1][j], rays[j], rings[0][j], arcs[0][i]],
      twigs: [twig(arcs[0][i], Math.atan2(arcs[0][i][1] - cy, arcs[0][i][0] - cx), 24), twig(arcs[1][i], out + Math.PI, 27)]
    });
    cells.push({
      ring: 2, pts: [rings[1][i], rings[2][i], rings[2][j], rings[1][j], arcs[1][i]],
      twigs: [twig(arcs[1][i], out, 30), twig(rings[1][i], Math.atan2(rings[1][i][1] - cy, rings[1][i][0] - cx) + 0.45, 33)]
    });
  }
  return cells;
}

/** Обрезка многоугольником есть не везде: без неё экран остаётся с пятном, как раньше */
function preloadGlassSupported() {
  var css = window.CSS;
  if (!css || !css.supports) return false;
  return css.supports('clip-path', 'polygon(0 0, 1px 0, 0 1px)') ||
    css.supports('-webkit-clip-path', 'polygon(0 0, 1px 0, 0 1px)');
}

/**
 * Осколок: слой размером с ячейку, внутри — кадр фильма, обрезанный по ней, и
 * её край со светлой кромкой (эти кромки и видны как трещины, пока стекло
 * держится). Логотип, плашка и снег падают сами: копии их в каждом осколке
 * GPU рисовал бы слишком долго. Обрезка — на вложенном элементе: на самом
 * слое её пересчитывал бы композитор на каждом кадре.
 */
function buildPreloadShard(cell, index, seed, w, h, backdrop) {
  var pts = preloadClipPoly(cell.pts, w, h);
  if (pts.length < 3) return null;
  var x0 = w, y0 = h, x1 = 0, y1 = 0, i;
  for (i = 0; i < pts.length; i++) {
    x0 = Math.min(x0, pts[i][0]); x1 = Math.max(x1, pts[i][0]);
    y0 = Math.min(y0, pts[i][1]); y1 = Math.max(y1, pts[i][1]);
  }
  x0 = Math.floor(x0); y0 = Math.floor(y0); x1 = Math.ceil(x1); y1 = Math.ceil(y1);
  if (x1 - x0 < 2 || y1 - y0 < 2) return null;
  var poly = [], path = '';
  for (i = 0; i < pts.length; i++) {
    poly.push((pts[i][0] - x0).toFixed(1) + 'px ' + (pts[i][1] - y0).toFixed(1) + 'px');
    // По краю экрана трещины нет
    var a = pts[i], b = pts[(i + 1) % pts.length];
    if ((a[0] === b[0] && (a[0] === 0 || a[0] === w)) || (a[1] === b[1] && (a[1] === 0 || a[1] === h))) continue;
    path += 'M' + a[0].toFixed(1) + ' ' + a[1].toFixed(1) + 'L' + b[0].toFixed(1) + ' ' + b[1].toFixed(1);
  }
  for (i = 0; i < cell.twigs.length; i++) {
    for (var k = 0; k < 3; k++) path += (k ? 'L' : 'M') + cell.twigs[i][k][0].toFixed(1) + ' ' + cell.twigs[i][k][1].toFixed(1);
  }
  var shape = 'polygon(' + poly.join(',') + ')';
  // Половину кромки срезает обрезка, поэтому у края линия вдвое шире
  var lw = Math.max(1, h / 480);

  var el = document.createElement('div');
  el.className = 'preload-shard';
  el.style.left = x0 + 'px';
  el.style.top = y0 + 'px';
  el.style.width = (x1 - x0) + 'px';
  el.style.height = (y1 - y0) + 'px';
  var full = 'left:' + (-x0) + 'px;top:' + (-y0) + 'px;width:' + w + 'px;height:' + h + 'px';
  el.innerHTML = '<div class="preload-shard-clip"><div class="preload-film" style="' + full + '"></div>' +
    '<svg style="' + full + '" viewBox="0 0 ' + w + ' ' + h + '"><path d="' + path + '" fill="none" stroke="#f2f8ff" stroke-opacity="0.8" stroke-width="' +
    (lw * 1.6).toFixed(1) + '"/></svg></div>';
  var clip = el.firstChild;
  clip.style.webkitClipPath = shape;
  clip.style.clipPath = shape;
  if (backdrop) {
    var img = backdrop.cloneNode(false);
    img.className = 'preload-shard-img';
    img.style.cssText = full;
    clip.insertBefore(img, clip.firstChild);
  }

  // Полёт: толчок от места удара и падение за нижний край. Время — как корень
  // из пути (свободное падение), первыми срываются ближние к удару
  var rnd = function (key) { return preloadSnowRand(index, seed + key) - 0.5; };
  var dx = ((x0 + x1) / 2 - w / 2) / w, dy = h - y0 + h * 0.3;
  var pose = function (x, y, rx, ry, rz) {
    return 'perspective(' + Math.round(h * 1.6) + 'px) translate3d(' + Math.round(x) + 'px,' + Math.round(y) + 'px,0) rotateX(' +
      Math.round(rx) + 'deg) rotateY(' + Math.round(ry) + 'deg) rotateZ(' + Math.round(rz) + 'deg)';
  };
  var shard = {
    el: el,
    ring: cell.ring,
    rest: pose(0, 0, 0, 0, 0),
    to: pose((dx * 0.35 + rnd(60) * 0.12) * w, dy, rnd(61) * 150, rnd(62) * 110, rnd(63) * 90),
    dur: 0.85 * Math.sqrt(dy / (h * 1.3)),
    delay: cell.ring * 0.06 + preloadSnowRand(index, seed + 64) * 0.1
  };
  // Стоит сразу под экраном: там его рисуют заранее, а в кадр он не попадает.
  // Запись позы та же, что потом: с другой браузер рисовал бы слой заново
  setPreloadPose(shard, pose(0, h - y0 + 8, 0, 0, 0));
  return shard;
}

function setPreloadPose(shard, pose) {
  shard.el.style.webkitTransform = pose;
  shard.el.style.transform = pose;
}

/**
 * Собрать стекло и картинки удара — заранее, пока идёт прогрев: по одному
 * элементу за шаг, чтобы снег не споткнулся. Зовут: кадр фильма загрузился
 * (setPreloadMedia), кадра долго нет (runPlaybackPreload), бросок — если к
 * нему не успели. Повторный вызов с тем же кадром и размером ничего не делает.
 */
function preparePreloadGlass() {
  var els = preloadPanelEls, snow = els && els.snow;
  if (!snow || !els.root.classList.contains('active')) return;
  var w = els.root.clientWidth, h = els.root.clientHeight;
  if (!w || !h) return;
  var backdrop = els.backdrop.getAttribute('src') && !els.backdrop.classList.contains('hidden') ? els.backdrop : null;
  var key = w + 'x' + h + ' ' + (backdrop ? backdrop.src : '');
  if (snow.glassKey === key) return;
  clearPreloadGlass(snow);
  snow.glassKey = key;

  var seed = 20 + (preloadSnowThrows++ % 7) * 17;
  var cells = preloadGlassSupported() ? preloadCrackCells(w, h, seed) : [];
  var sheets = [
    function () { return preloadSheet('preload-clumps', preloadChunksSvg(w, h, seed, 12, 0.22, 0.06)); },
    function () { return preloadSheet('preload-burst', preloadBurstSvg(w, h, seed + 40)); },
    function () { return preloadSheet('preload-burst preload-burst-slow', preloadChunksSvg(w, h, seed + 50, 12, 0.24, 0.19)); },
    function () { var el = document.createElement('div'); el.className = 'preload-splat'; return el; }
  ];
  var at = 0;
  var step = function () {
    if (at < cells.length) {
      var shard = buildPreloadShard(cells[at], at, seed, w, h, backdrop);
      if (shard) { snow.glass.appendChild(shard.el); snow.shards.push(shard); }
    } else {
      snow.impact.appendChild(sheets[at - cells.length]());
    }
    at++;
    // Последний элемент тоже должен успеть нарисоваться — готово шагом позже
    if (at < cells.length + sheets.length) snow.glassTimer = setTimeout(step, PRELOAD_GLASS_STEP_MS);
    else snow.glassTimer = setTimeout(function () { snow.glassTimer = null; snow.glassReady = true; }, PRELOAD_GLASS_STEP_MS * 3);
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

/** Снежок и стекло — в исходное положение, без анимации (новый запуск) */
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

/**
 * Бросок снежка в конце предзагрузки. Возвращает false вне сезона — тогда
 * done не зовётся и фильм запускают сразу; иначе done — когда стекло осыпалось.
 */
function playPreloadSnowball(done) {
  var snow = preloadPanelEls && preloadPanelEls.snow;
  if (!snow) return false;
  var started = Date.now();
  // Прогретая раздача набирает буфер раньше, чем собрано стекло, — ждём его
  // недолго: брошенный сразу, снежок замер бы на ударе
  var wait = function () {
    preparePreloadGlass();
    if (snow.glassReady || Date.now() - started >= PRELOAD_GLASS_WAIT_MS) throwPreloadSnowball(snow, done);
    else snow.timers.push(setTimeout(wait, 50));
  };
  wait();
  return true;
}

function throwPreloadSnowball(snow, done) {
  var root = preloadPanelEls.root;
  var at = function (ms, fn) { snow.timers.push(setTimeout(fn, ms)); };
  var finished = false;
  var finish = function () { if (!finished) { finished = true; done(); } };
  // Осколки — на свои места: с кромками это и есть трещины. На места они
  // встают ещё на вылете снежка, но прозрачными (opacity 0 при will-change:
  // opacity браузер всё равно растрирует), а на ударе только проявляются.
  // Раньше их переносили из-под нижнего края в момент удара: там их никто не
  // растрировал, и кадр фильма в осколках декодировался прямо на ударе —
  // 120–160 мс без единого кадра на TCL P725.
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
  // Фильм запускаем, когда упал последний осколок: запуск плеера на Android
  // занимает поток окна на полсекунды, и осколки, падавшие в это время,
  // замирали в воздухе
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
  at(PRELOAD_SNOWBALL_FLY_MS + PRELOAD_CRACK_MS, function () { crack(2, 2); });
  // Стекло закрыло экран целиком — кадр под ним рисовать незачем
  at(PRELOAD_SNOWBALL_FLY_MS + PRELOAD_CRACK_MS * 2, function () { if (snow.shards.length) root.classList.add('preload-covered'); });
  at(PRELOAD_GLASS_MS, function () {
    // Без осколков (нет clip-path) ждать нечего — сразу к фильму
    if (!snow.shards.length) { finish(); return; }
    root.classList.add('preload-shattered');
    for (var i = 0; i < snow.shards.length; i++) {
      var s = snow.shards[i], move = s.dur.toFixed(2) + 's cubic-bezier(0.35, 0, 0.75, 0.5) ' + s.delay.toFixed(2) + 's';
      s.el.style.webkitTransition = '-webkit-transform ' + move;
      s.el.style.transition = 'transform ' + move;
      setPreloadPose(s, s.to);
    }
  });
  at(Math.max(PRELOAD_GLASS_CLEAR_MS, finishMs), function () { if (snow.shards.length) clearPreloadGlass(snow); });
  at(finishMs, finish);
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
 * план (visibilitychange, pagehide), и снимаем мгновенно — вернувшись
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
  // Любой visibilitychange, а не только hidden: Android под плеером ставит
  // таймеры WebView на паузу, и событие ухода приходит уже по возврату, когда
  // страница снова видима, — окно так и висело, пока не сработает таймер
  var onHide = function () { releasePreloadScreen(true); };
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
    // Кадра у фильма может не быть — тогда стекло собираем без него
    setTimeout(function () { if (activePlaybackPreload === state) preparePreloadGlass(); }, PRELOAD_GLASS_NO_BACKDROP_MS);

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
