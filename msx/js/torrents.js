// Работа с TorrServer и торрентами

// Переменные для поиска
var searchResults = [];
var filteredResults = [];
var currentSearchQuery = '';
var currentSearchMode = 'globalsearch';
var globalSearchResults = [];
// Что сервер понял в запросе при поиске по смыслу (/api/tmdb/search/all →
// interpreted): { chips: ['гонки', 'фильмы'] } или null — поиск по названию
var globalSearchInterpreted = null;
var tmdbSearchController = null;
var tmdbSearchSequence = 0;

// Настройки фильтрации и сортировки
// Сортировка, качество и тип видео стартуют со значений по умолчанию из
// настроек («Прочее» → «Фильтры поиска»): см. applySearchFilterDefaults ниже.
// Качество — список через запятую («2160,1080») или 'all': выбрать можно
// несколько значений сразу.
var currentSort = 'date-desc';
var currentQualityFilter = 'all';
var currentTrackerFilter = 'all';
var currentYearFilter = '';
var currentSeasonFilter = 'all';
var currentVoiceFilter = 'all';
var currentvideotypeFilter = 'all';

var availableTrackers = [];
var lastAddedTorrentHash = null;
var lastPlaybackFromSearch = false;

// Таймеры для long press удаления
var TORRENT_DELETE_HOLD_MS = 900;
var suppressTorrentClickUntil = 0;

// ==================== LRU CACHE ====================
function LruCache(max, ttl) {
    this.max = max > 0 ? max : 100;
    this.ttl = ttl > 0 ? ttl : 0;
    this.map = new Map();
}

LruCache.prototype._isExpired = function (entry) {
    return this.ttl > 0 && entry.expires > 0 && Date.now() > entry.expires;
};

LruCache.prototype.get = function (key) {
    var entry = this.map.get(key);

    if (!entry) return undefined;

    if (this._isExpired(entry)) {
        this.map.delete(key);
        return undefined;
    }

    // LRU: поднимаем запись в конец
    this.map.delete(key);
    this.map.set(key, entry);

    return entry.value;
};

LruCache.prototype.has = function (key) {
    var entry = this.map.get(key);

    if (!entry) return false;

    if (this._isExpired(entry)) {
        this.map.delete(key);
        return false;
    }

    return true;
};

LruCache.prototype.set = function (key, value, ttl) {
    if (this.map.has(key)) {
        this.map.delete(key);
    } else if (this.map.size >= this.max) {
        var oldestKey = this.map.keys().next().value;
        if (oldestKey !== undefined) {
            this.map.delete(oldestKey);
        }
    }

    var ttlMs = ttl === undefined ? this.ttl : ttl;
    var expires = ttlMs > 0 ? Date.now() + ttlMs : 0;

    this.map.set(key, {
        value: value,
        expires: expires
    });
};

LruCache.prototype.delete = function (key) {
    return this.map.delete(key);
};

LruCache.prototype.clear = function () {
    this.map.clear();
};
// ==================== /LRU CACHE ====================

// Кэш
var torrentFilesCache = new LruCache(80, 60 * 60 * 1000);
var torrentFilesInFlight = {};
var torrentProgressCache = new LruCache(150, 60 * 1000);
var torrentProgressInFlight = {};
var torrentCardMetaCache = new LruCache(300, 0);

var knownTorrentMeta = new LruCache(200, 24 * 60 * 60 * 1000);

window.getKnownTorrentMeta = function (hash) {
    return knownTorrentMeta.get(String(hash || '').toLowerCase());
};

function buildTmdbPosterUrl(path, size) {
    if (!path) return null;
    path = String(path);

    // catalog.js подключает общий выбор зеркала. Все постеры, включая file-item,
    // используют тот же список mirrors.
    if (window.getTmdbImageUrl) return window.getTmdbImageUrl(path, size || 'w342');

    // Если это уже полный URL, заменяем домен на прокси
    if (path.indexOf('http') === 0) {
        return replaceTmdbWithProxy(path);
    }

    size = size || 'w342';

    // Основное зеркало картинок из apiproxy.json (config.js)
    return getPrimaryImageBase() + size +
        (path.charAt(0) === '/' ? path : '/' + path);
}

function getCatalogSearchContext(searchResult) {
    var item = AppState.pendingDetailItem ||
        window.pendingCatalogItem ||
        AppState.androidBackCatalog ||
        null;

    var id = null;

    if (item) {
        id = item.id || item.tmdbId || null;
    }

    if (!id && searchResult) {
        id = searchResult.tmdbId || null;
    }

    if (!id && typeof catalogState !== 'undefined' && catalogState.lastSelectedId) {
        id = catalogState.lastSelectedId;
    }

    var mediaType = null;

    if (item && item.media_type) mediaType = item.media_type;
    if (!mediaType && AppState.pendingDetailMediaType) mediaType = AppState.pendingDetailMediaType;
    if (!mediaType && AppState.mediaType) mediaType = AppState.mediaType;

    if (!mediaType && searchResult && Array.isArray(searchResult.types)) {
        if (searchResult.types.indexOf('tv') !== -1 || searchResult.types.indexOf('serial') !== -1) {
            mediaType = 'tv';
        } else if (searchResult.types.indexOf('movie') !== -1) {
            mediaType = 'movie';
        }
    }

    if (!mediaType && searchResult && Array.isArray(searchResult.seasons) && searchResult.seasons.length > 0) {
        mediaType = 'tv';
    }

    if (!mediaType) mediaType = 'movie';

    var poster = AppState.pendingDetailPoster || window.pendingCatalogPoster || null;

    if (!poster && searchResult && searchResult.poster) {
        poster = searchResult.poster;
    }

    if (!poster && item && typeof catalogState !== 'undefined' && catalogState.posterCache) {
        poster = catalogState.posterCache.get((id || item.id || '') + '_' + (item.media_type || mediaType));
    }

    if (!poster && item && item.poster_path) {
        poster = buildTmdbPosterUrl(item.poster_path, 'w342');
    }

    if (!poster && searchResult && searchResult.poster_path) {
        poster = buildTmdbPosterUrl(searchResult.poster_path, 'w342');
    }

    return {
        id: id,
        mediaType: mediaType,
        poster: poster,
        item: item
    };
}

var SORT_OPTIONS = [
    { value: 'date-desc', label: 'Сначала новые' },
    { value: 'date-asc', label: 'Сначала старые' },
    { value: 'size-desc', label: 'Размер ↓' },
    { value: 'size-asc', label: 'Размер ↑' },
    { value: 'sid-desc', label: 'Сиды ↓' },
    { value: 'sid-asc', label: 'Сиды ↑' },
    { value: 'pir-desc', label: 'Пиры ↓' },
    { value: 'pir-asc', label: 'Пиры ↑' }
];

var QUALITY_OPTIONS = [
    { value: 'all', label: 'Все' },
    { value: '2160', label: '4K (2160p)', short: '4K' },
    { value: '1080', label: 'Full HD (1080p)', short: '1080p' },
    { value: '720', label: 'HD (720p)', short: '720p' },
    { value: '480', label: 'SD (480p)', short: '480p' },
    { value: '360', label: '360p', short: '360p' }
];

// Тип видео у раздач Jacred — только эти два. Список самого фильтра строится
// из выдачи, а этот нужен настройке значения по умолчанию: выдачи там ещё нет.
var VIDEOTYPE_OPTIONS = [
    { value: 'all', label: 'Все' },
    { value: 'sdr', label: 'SDR' },
    { value: 'hdr', label: 'HDR' }
];

// ==================== КАЧЕСТВО: НЕСКОЛЬКО ЗНАЧЕНИЙ ====================
// Строка фильтра → массив значений в порядке QUALITY_OPTIONS. Пустой — «Все».
// Чужие значения отбрасываем: фильтр по качеству, которого нет в списке,
// скрыл бы всю выдачу без возможности это увидеть в панели.
function parseQualityFilter(value) {
    if (!value || value === 'all') return [];
    var parts = String(value).split(',');
    var out = [];
    for (var i = 1; i < QUALITY_OPTIONS.length; i++) {
        var v = QUALITY_OPTIONS[i].value;
        for (var j = 0; j < parts.length; j++) {
            if (parts[j].trim() === v) { out.push(v); break; }
        }
    }
    return out;
}

function qualityFilterFromList(list) {
    var clean = parseQualityFilter((list || []).join(','));
    return clean.length ? clean.join(',') : 'all';
}

// Выбраны все варианты — то же, что «Все»: так фильтр не подсвечивается как
// сужающий выдачу, хотя по сути ничего не отсекает
function toggleQualityFilterValue(filter, value) {
    if (value === 'all') return 'all';
    var list = parseQualityFilter(filter);
    var idx = list.indexOf(String(value));
    if (idx === -1) list.push(String(value)); else list.splice(idx, 1);
    var result = qualityFilterFromList(list);
    return parseQualityFilter(result).length === QUALITY_OPTIONS.length - 1 ? 'all' : result;
}

function qualityFilterMatches(filter, quality) {
    var list = parseQualityFilter(filter);
    if (!list.length) return true;
    return list.indexOf(String(quality || 0)) !== -1;
}

// Подпись для панели фильтров: «4K, 1080p, 720p»
function qualityFilterLabel(filter) {
    var list = parseQualityFilter(filter);
    if (!list.length) return 'Все';
    var labels = [];
    for (var i = 1; i < QUALITY_OPTIONS.length; i++) {
        if (list.indexOf(QUALITY_OPTIONS[i].value) !== -1) labels.push(QUALITY_OPTIONS[i].short);
    }
    return labels.join(', ');
}

// ==================== ФИЛЬТРЫ ПО УМОЛЧАНИЮ ====================
// Хранятся на устройстве, как и прочие настройки интерфейса. Меняются в
// «Настройки → Прочее»; применяются при старте, кнопкой «Сбросить» и, для
// типа видео, в начале каждого нового поиска (clearSearchResults).
var SEARCH_FILTER_DEFAULTS_KEY = 'searchFilterDefaults';

function hasFilterOption(options, value) {
    for (var i = 0; i < options.length; i++) if (options[i].value === value) return true;
    return false;
}

function getSearchFilterDefaults() {
    var saved = {};
    try { saved = JSON.parse(localStorage.getItem(SEARCH_FILTER_DEFAULTS_KEY) || '{}') || {}; } catch (e) { saved = {}; }
    return {
        sort: hasFilterOption(SORT_OPTIONS, saved.sort) ? saved.sort : 'date-desc',
        quality: qualityFilterFromList(parseQualityFilter(saved.quality)),
        videotype: hasFilterOption(VIDEOTYPE_OPTIONS, saved.videotype) ? saved.videotype : 'all'
    };
}

function saveSearchFilterDefaults(defaults) {
    try { localStorage.setItem(SEARCH_FILTER_DEFAULTS_KEY, JSON.stringify(defaults)); } catch (e) { }
}

/** Выставить текущим фильтрам значения по умолчанию — все или один: 'sort' | 'quality' | 'videotype' */
function applySearchFilterDefaults(only) {
    var d = getSearchFilterDefaults();
    if (!only || only === 'sort') currentSort = d.sort;
    if (!only || only === 'quality') currentQualityFilter = d.quality;
    if (!only || only === 'videotype') currentvideotypeFilter = d.videotype;
}

window.QUALITY_OPTIONS = QUALITY_OPTIONS;
window.SORT_OPTIONS = SORT_OPTIONS;
window.VIDEOTYPE_OPTIONS = VIDEOTYPE_OPTIONS;
window.parseQualityFilter = parseQualityFilter;
window.toggleQualityFilterValue = toggleQualityFilterValue;
window.qualityFilterLabel = qualityFilterLabel;
window.getSearchFilterDefaults = getSearchFilterDefaults;
window.saveSearchFilterDefaults = saveSearchFilterDefaults;
window.applySearchFilterDefaults = applySearchFilterDefaults;

applySearchFilterDefaults();

// === УНИВЕРСАЛЬНЫЙ FETCH ДЛЯ TORRSERVER ===
// Через фоновый поток (poster-prefetch.js: BgFetch): список раздач, stat,
// добавление и удаление — запрос и разбор JSON в воркере. Ответ того же вида,
// что у fetch (ok, status, json()), поэтому вызывающим ничего менять не надо.
async function torrServerFetch(endpoint, options = {}) {
    if (!AppState.currentTorrserverUrl) throw new Error('Сервер не подключен');
    var headers = { 'Content-Type': 'application/json', ...getAuthHeaders() };
    var init = {
        ...options,
        headers: { ...headers, ...(options.headers || {}) }
    };
    var url = AppState.currentTorrserverUrl + endpoint;
    return window.bgFetch ? window.bgFetch(url, init) : fetch(url, init);
}

function getTrackerFilterOptions() {
    var options = [{ value: 'all', label: 'Все' }];
    for (var i = 0; i < availableTrackers.length; i++) {
        var tracker = availableTrackers[i];
        options.push({ value: tracker, label: tracker.charAt(0).toUpperCase() + tracker.slice(1) });
    }
    return options;
}

function fillSelectOptions(select, options, selectedValue) {
    if (!select) return;
    var normalizedSelected = String(selectedValue !== null && selectedValue !== undefined ? selectedValue : '');
    var optionsHtml = '';
    for (var i = 0; i < options.length; i++) {
        var option = options[i];
        var selected = String(option.value) === normalizedSelected ? ' selected' : '';
        optionsHtml += `<option value="${option.value}"${selected}>${option.label}</option>`;
    }
    select.innerHTML = optionsHtml;
    select.value = normalizedSelected;
}

function syncSearchFilterButtons() {
    fillSelectOptions(getEl('sort-by'), SORT_OPTIONS, currentSort);
    fillSelectOptions(getEl('filter-quality'), QUALITY_OPTIONS, currentQualityFilter);
    fillSelectOptions(getEl('filter-tracker'), getTrackerFilterOptions(), currentTrackerFilter);

    var yearFilter = getEl('filter-year');
    if (yearFilter) yearFilter.value = (currentYearFilter && currentYearFilter !== 'all') ? currentYearFilter : 'all';

    var seasonFilter = getEl('filter-season');
    if (seasonFilter) seasonFilter.value = (currentSeasonFilter && currentSeasonFilter !== 'all') ? currentSeasonFilter : 'all';

    var voiceFilter = getEl('filter-voice');
    if (voiceFilter) voiceFilter.value = (currentVoiceFilter && currentVoiceFilter !== 'all') ? currentVoiceFilter : 'all';

    var videotypeFilter = getEl('filter-videotype');
    if (videotypeFilter) videotypeFilter.value = (currentvideotypeFilter && currentvideotypeFilter !== 'all') ? currentvideotypeFilter : 'all';

    if (typeof window.updateFilterValueDisplays === 'function') window.updateFilterValueDisplays();
}

function toggleSearchFiltersPanel(forceOpen) {
    var panel = getEl('search-filters-panel');
    var toggleBtn = getEl('filter-toggle');
    var overlay = getEl('filter-overlay');

    if (!panel) return false;

    var shouldOpen = (forceOpen === undefined) ? !panel.classList.contains('active') : !!forceOpen;

    if (shouldOpen) {
        if (typeof window.updateFilterValueDisplays === 'function') window.updateFilterValueDisplays();
        panel.classList.add('active');
        if (overlay) overlay.classList.add('active');
        if (toggleBtn) toggleBtn.classList.add('active');
    } else {
        panel.classList.remove('active');
        if (overlay) overlay.classList.remove('active');
        if (toggleBtn) toggleBtn.classList.remove('active');
    }

    return shouldOpen;
}
window.toggleSearchFiltersPanel = toggleSearchFiltersPanel;

/**
 * Класс search-filters-open на #search-overlay, пока панель фильтров открыта:
 * по нему styles.css приглушает список под панелью и прячет кнопки шапки —
 * панель полупрозрачная, и они просвечивали бы сквозь её заголовок.
 *
 * Следим за классом active самой панели, а не ставим класс рядом с ним: панель
 * открывают и закрывают в нескольких местах (здесь, closeFilterPanel и
 * openFilterPanelAndFocus в control.js), и любое новое место забыло бы о нём.
 */
function watchSearchFiltersPanel() {
    var panel = document.getElementById('search-filters-panel');
    var overlay = document.getElementById('search-overlay');
    if (!panel || !overlay || typeof MutationObserver !== 'function') return;
    function sync() {
        overlay.classList.toggle('search-filters-open', panel.classList.contains('active'));
    }
    new MutationObserver(sync).observe(panel, { attributes: true, attributeFilter: ['class'] });
    sync();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchSearchFiltersPanel);
else watchSearchFiltersPanel();

function getTorrentFiles(torrent) {
    if (!torrent) return [];
    if (torrent.file_stats && Array.isArray(torrent.file_stats) && torrent.file_stats.length > 0) return torrent.file_stats;
    if (torrent.data) {
        try {
            var data = JSON.parse(torrent.data);
            if (data.TorrServer && Array.isArray(data.TorrServer.Files)) return data.TorrServer.Files;
        } catch (e) { console.warn('Ошибка парсинга torrent.data:', e); }
    }
    return [];
}

// ==================== Какие файлы раздачи — видео ====================
// Раньше видео считались только .mp4/.mkv/.avi/.mov/.webm/.m4v, а если таких в
// раздаче не было, запускался «файл № 1». У раздач-папок Blu-ray это служебный
// BDMV/BACKUP/CLIPINF/00000.clpi, у подделок — .exe, и плеер получал не видео
// (отчёты диагностики Android 1.1.30). Теперь видео — и .m2ts/.ts/.wmv…, а из
// каждой папки BDMV/STREAM берётся самый большой файл — сам фильм или серия;
// меню, заставки и BACKUP отбрасываются.
var PLAYABLE_VIDEO_EXTS = ['.mkv', '.mp4', '.avi', '.mov', '.webm', '.m4v', '.m2ts', '.mts', '.ts',
    '.wmv', '.flv', '.mpg', '.mpeg', '.vob'];

function isPlayableVideoPath(path) {
    var name = String(path || '').toLowerCase();
    if (/(^|\/)bdmv\/backup\//.test(name)) return false;
    // DVD: сам фильм — VTS_01_1.VOB…; VIDEO_TS.VOB и VTS_xx_0.VOB — меню
    if (/\.vob$/.test(name)) return /(^|\/)vts_\d\d_[1-9]\.vob$/.test(name);
    for (var i = 0; i < PLAYABLE_VIDEO_EXTS.length; i++) {
        var ext = PLAYABLE_VIDEO_EXTS[i];
        if (name.length > ext.length && name.slice(-ext.length) === ext) return true;
    }
    return false;
}

/** Видео раздачи: без служебных файлов Blu-ray, по одному .m2ts на папку BDMV. */
function pickPlayableVideoFiles(files) {
    var out = [];
    var bdmvBest = {};
    var bdmvOrder = [];
    (files || []).forEach(function (f) {
        var path = String((f && (f.path || f.name)) || '');
        if (!isPlayableVideoPath(path)) return;
        var at = path.toLowerCase().search(/(^|\/)bdmv\/stream\//);
        if (at === -1) { out.push(f); return; }
        var root = path.slice(0, at).toLowerCase();
        var best = bdmvBest[root];
        if (!best) bdmvOrder.push(root);
        if (!best || (f.length || 0) > (best.length || 0)) bdmvBest[root] = f;
    });
    bdmvOrder.forEach(function (root) { out.push(bdmvBest[root]); });
    return out;
}

/** Почему в раздаче нечего играть — текст для человека. */
function describeUnplayableTorrent(files) {
    var names = (files || []).map(function (f) { return String((f && (f.path || f.name)) || '').toLowerCase(); });
    var has = function (re) { return names.some(function (n) { return re.test(n); }); };
    if (has(/\.(exe|msi|scr|bat|cmd|com|lnk|apk)$/)) {
        return 'В раздаче программа, а не видео — похоже на подделку. Выберите другую раздачу';
    }
    if (has(/\.(iso|img|bin|nrg|mdf)$/)) return 'Образ диска (ISO) воспроизвести нельзя — выберите другую раздачу';
    return 'В раздаче нет видео, которое можно воспроизвести';
}

window.isPlayableVideoPath = isPlayableVideoPath;
window.pickPlayableVideoFiles = pickPlayableVideoFiles;
window.describeUnplayableTorrent = describeUnplayableTorrent;

function getVideoFilesFromTorrent(torrent) {
    return sortEpisodeFiles(pickPlayableVideoFiles(getTorrentFiles(torrent)));
}

function inferSearchResultIsSeries(searchResult, torrent) {
    if (searchResult && searchResult.types && Array.isArray(searchResult.types) && searchResult.types.includes('tv')) return true;
    if (torrent && getVideoFilesFromTorrent(torrent).length > 1) return true;
    var title = ((searchResult && (searchResult.title || searchResult.name)) || (torrent && torrent.title) || '').toLowerCase();
    return (title.includes('s') && title.includes('e')) || title.includes('season') || title.includes('сезон') || title.includes('серия') || title.includes('эпизод');
}

function getPreferredPlaybackFile(torrent, searchResult = null) {
    var videoFiles = getVideoFilesFromTorrent(torrent);
    if (videoFiles.length === 0) return { fileId: 1, episodeIndex: null, isSeries: inferSearchResultIsSeries(searchResult, torrent) };
    var isSeries = inferSearchResultIsSeries(searchResult, torrent) || videoFiles.length > 1;
    return { fileId: videoFiles[0].id || 1, episodeIndex: isSeries ? 0 : null, isSeries: isSeries };
}

/**
 * Раздача со списком файлов: только что добавленную TorrServer знает без него,
 * пока не получит метаданные от пиров. Спрашиваем раз в 700 мс, не дольше
 * timeoutMs; пришёл список — раздача обновляется и в AppState.torrents.
 * null — список так и не пришёл (или TorrServer не ответил).
 *
 * Без этого фильм из поиска на Android запускался файлом № 1, а это часто не
 * фильм: .srt, VIDEO_TS.BUP, BDMV/BACKUP/…, AUXDATA — 20 отчётов диагностики
 * плеера с «контейнер не распознан» (1.1.31–1.1.38).
 */
async function waitTorrentFiles(hash, timeoutMs) {
    if (!hash || typeof torrServerFetch !== 'function') return null;
    var h = String(hash).toLowerCase();
    var deadline = Date.now() + (timeoutMs || 15000);
    while (true) {
        try {
            var r = await torrServerFetch('/torrents', { method: 'POST', body: JSON.stringify({ action: 'get', hash: h }) });
            var got = r && r.ok ? await r.json() : null;
            if (got && got.hash && getTorrentFiles(got).length) {
                if (typeof normalizeServerTorrents === 'function') normalizeServerTorrents([got]);
                if (!Array.isArray(AppState.torrents)) AppState.torrents = [];
                var replaced = false;
                for (var i = 0; i < AppState.torrents.length; i++) {
                    var t = AppState.torrents[i];
                    if (t && t.hash && String(t.hash).toLowerCase() === h) {
                        // Поля, которые запуск уже дописал (постер, id TMDB, тип), — не терять
                        ['poster', 'tmdbId', 'media_type'].forEach(function (k) { if (t[k] && !got[k]) got[k] = t[k]; });
                        AppState.torrents[i] = got; replaced = true; break;
                    }
                }
                if (!replaced) AppState.torrents.unshift(got);
                return got;
            }
        } catch (e) { /* TorrServer не ответил — попробуем ещё, пока есть время */ }
        if (Date.now() + 700 > deadline) return null;
        await new Promise(function (resolve) { setTimeout(resolve, 700); });
    }
}
window.waitTorrentFiles = waitTorrentFiles;

window.setTorrentClickSuppressed = function (ms = 1200) { suppressTorrentClickUntil = Date.now() + ms; };

// ==================== ДЕЛЕГИРОВАНИЕ LONG-PRESS УДАЛЕНИЯ ====================
var torrentHoldState = {
    timer: null,
    card: null,
    hash: null,
    pointerId: null,
    startX: 0,
    startY: 0
};

function clearTorrentHoldState() {
    if (torrentHoldState.timer) {
        clearTimeout(torrentHoldState.timer);
    }

    torrentHoldState.timer = null;
    torrentHoldState.card = null;
    torrentHoldState.hash = null;
    torrentHoldState.pointerId = null;
    torrentHoldState.startX = 0;
    torrentHoldState.startY = 0;
}

function setupTorrentLongPressDelegation(grid) {
    if (!grid || grid._longPressBound) return;

    grid._longPressBound = true;

    // Pointer Events — с Chrome 55. На webOS 4 (Chrome 53) их нет, курсор
    // Magic Remote шлёт только mouse-события — удержание слушаем по ним.
    // У mouse-событий нет pointerId и isPrimary: pointerId у начала и конца
    // одинаково undefined, isPrimary проверяем только на явный false
    var hasPointer = typeof window.PointerEvent === 'function';
    var EV_DOWN = hasPointer ? 'pointerdown' : 'mousedown';
    var EV_UP = hasPointer ? 'pointerup' : 'mouseup';
    var EV_MOVE = hasPointer ? 'pointermove' : 'mousemove';

    // Подавление клика после long-press / contextmenu
    grid.addEventListener('click', function (e) {
        var card = e.target && e.target.closest ? e.target.closest('.torrent-card') : null;
        if (!card) return;

        var shouldSuppress = card.dataset.suppressClick === '1' || Date.now() < suppressTorrentClickUntil;

        if (shouldSuppress) {
            e.preventDefault();
            e.stopImmediatePropagation();
            e.stopPropagation();
            delete card.dataset.suppressClick;
            return false;
        }
    }, true);

    // Contextmenu: правый клик / долгое нажатие на некоторых устройствах
    grid.addEventListener('contextmenu', function (e) {
        var card = e.target && e.target.closest ? e.target.closest('.torrent-card') : null;
        if (!card || !card.dataset.hash) return;

        e.preventDefault();

        clearTorrentHoldState();

        suppressTorrentClickUntil = Date.now() + 1200;
        card.dataset.suppressClick = '1';

        removeTorrentByHash(card.dataset.hash, { skipConfirm: true }).finally(function () {
            setTimeout(function () {
                if (card) delete card.dataset.suppressClick;
            }, 1200);
        });
    });

    // Pointer down: старт удержания
    grid.addEventListener(EV_DOWN, function (e) {
        if (e.isPrimary === false) return;

        // Правая кнопка мыши обрабатывается через contextmenu
        if (e.button !== undefined && e.button !== 0) return;

        var target = e.target;
        if (!target || !target.closest) return;

        // Не запускаем long-press на интерактивных элементах
        if (target.closest('button, input, select, textarea, a')) return;

        var card = target.closest('.torrent-card');
        if (!card || !card.dataset.hash) return;

        clearTorrentHoldState();

        torrentHoldState.card = card;
        torrentHoldState.hash = card.dataset.hash;
        torrentHoldState.pointerId = e.pointerId;
        torrentHoldState.startX = e.clientX;
        torrentHoldState.startY = e.clientY;

        torrentHoldState.timer = setTimeout(function () {
            var holdCard = torrentHoldState.card;
            var holdHash = torrentHoldState.hash;

            clearTorrentHoldState();

            if (!holdHash) return;

            suppressTorrentClickUntil = Date.now() + 1200;

            if (holdCard) {
                holdCard.dataset.suppressClick = '1';
                holdCard.classList.remove('touch-active');
            }

            removeTorrentByHash(holdHash, { skipConfirm: true }).finally(function () {
                setTimeout(function () {
                    if (holdCard) delete holdCard.dataset.suppressClick;
                }, 1200);
            });
        }, TORRENT_DELETE_HOLD_MS);
    }, { passive: true });

    // Общие обработчики на document, чтобы корректно отменять удержание
    if (!window._torrentLongPressDocumentBound) {
        window._torrentLongPressDocumentBound = true;

        document.addEventListener(EV_UP, function (e) {
            if (!torrentHoldState.timer) return;
            if (e.pointerId !== torrentHoldState.pointerId) return;
            clearTorrentHoldState();
        }, { passive: true });

        document.addEventListener('pointercancel', function (e) {
            if (!torrentHoldState.timer) return;
            if (e.pointerId !== torrentHoldState.pointerId) return;
            clearTorrentHoldState();
        }, { passive: true });

        document.addEventListener(EV_MOVE, function (e) {
            if (!torrentHoldState.timer) return;
            if (e.pointerId !== torrentHoldState.pointerId) return;

            var dx = e.clientX - torrentHoldState.startX;
            var dy = e.clientY - torrentHoldState.startY;

            // Если палец/курсор сдвинулся больше чем на ~12px — отменяем long-press
            if ((dx * dx + dy * dy) > 144) {
                clearTorrentHoldState();
            }
        }, { passive: true });
    }
}
// ==================== /ДЕЛЕГИРОВАНИЕ LONG-PRESS УДАЛЕНИЯ ====================

async function removeTorrentByHash(hash, options = {}) {
    if (!hash || !AppState.currentTorrserverUrl) return false;
    var torrent = AppState.torrents.find(t => (t.hash || '').toLowerCase() === String(hash).toLowerCase());
    var title = (torrent && torrent.title) || 'эту раздачу';
    if (!options.skipConfirm && !window.confirm('Удалить ' + title + '?')) return false;

    showLoading('Удаление торрента...');
    try {
        var response = await torrServerFetch('/torrents', { method: 'POST', body: JSON.stringify({ action: 'rem', hash: hash }) });
        if (!response.ok) throw new Error('Ошибка удаления: HTTP ' + response.status);
        try { await response.json(); } catch (e) { }

        clearTorrentFilesCache(hash);
        // Сохранённый magnet не стираем: раздачу откроют снова из истории или
        // «Продолжить» — тогда её и поднимут им. Сбрасываем только «на месте»
        if (window.MagnetStore) MagnetStore.forget(hash);
        if (AppState.currentDetailItem && (AppState.currentDetailItem.hash || '').toLowerCase() === String(hash).toLowerCase()) {
            // Раздачи больше нет — закрываем карточку тем же плавным затуханием,
            // что и по кнопке «назад»
            if (typeof Animations !== 'undefined' && typeof Animations.animateDetailHide === 'function') {
                Animations.animateDetailHide();
            } else {
                getEl('detail-view').style.display = 'none';
            }
            AppState.currentDetailItem = null;
            AppState.currentScreen = 'torrents';
            var mainContainer = getEl('main-container');
            if (mainContainer) mainContainer.style.pointerEvents = 'auto';
            getEl('torrserver-section').style.display = 'block';
        }
        await refreshTorrentsList();
        return true;
    } catch (error) {
        console.error('Ошибка удаления торрента:', error);
        alert('Ошибка удаления: ' + error.message);
        return false;
    } finally { hideLoading(); }
}
window.removeTorrentByHash = removeTorrentByHash;

function attachTorrentDeleteLongPress(card, torrent) {
    // Deprecated: long-press удаление теперь делегировано на torrents-grid.
    // Функция оставлена только для совместимости, если где-то ещё вызывается.
}

// ==================== СВОЙ TORRSERVER НА УСТРОЙСТВЕ ====================
//
// Настройки TorrServer сервер хранит по clientId, а под аккаунтом (и после
// «Синхронизации» по коду) clientId у устройств общий — значит, и TorrServer
// один на всех: поменял адрес на одном телевизоре, и он поменялся на другом.
// У кого серверов несколько, включают «Свой TorrServer на этом устройстве»:
// адрес, логин и пароль тогда живут в localStorage и с сервером не ходят ни
// туда, ни обратно. Сервер и его API при этом не меняются.
var TS_LOCAL_FLAG = 'tsLocalOnly';
var TS_LOCAL_CONFIG = 'tsLocalConfig';

function isLocalTorrServer() {
    try { return localStorage.getItem(TS_LOCAL_FLAG) === '1'; } catch (e) { return false; }
}

function readLocalTorrServerConfig() {
    try { return JSON.parse(localStorage.getItem(TS_LOCAL_CONFIG) || 'null'); } catch (e) { return null; }
}

// ==================== АДРЕС TORRSERVER: ПРОТОКОЛ ====================
//
// Адрес можно вводить без протокола («192.168.1.10:8090»): http:// или https://
// подставляет переключатель «Сервер работает по HTTPS». Своего значения у него
// нет — он всегда показывает протокол сохранённого адреса, а включение или
// выключение меняет протокол в самом адресе.

/** Полный адрес: с протоколом и без «/» в конце */
function normalizeTorrServerUrl(raw) {
    var v = String(raw || '').trim();
    if (!v) return '';
    if (!/^https?:\/\//i.test(v)) {
        var https = getEl('ts-https');
        v = (https && https.checked ? 'https://' : 'http://') + v.replace(/^\/+/, '');
    }
    return v.replace(/\/+$/, '');
}

/** Адрес из поля в полном виде — его читают проверка, сохранение и замер скорости */
function torrServerUrlFromField() {
    var el = getEl('torrserver-url');
    return el ? normalizeTorrServerUrl(el.value) : '';
}
window.torrServerUrlFromField = torrServerUrlFromField;

/** Переключатель HTTPS — по протоколу в поле (если он там указан) */
function syncHttpsToggle() {
    var cb = getEl('ts-https');
    var el = getEl('torrserver-url');
    if (!cb || !el) return;
    var v = el.value.trim();
    if (/^https?:\/\//i.test(v)) cb.checked = /^https:/i.test(v);
}

function setupTorrServerUrlProtocol() {
    var cb = getEl('ts-https');
    var el = getEl('torrserver-url');
    if (!cb || !el) return;
    syncHttpsToggle();
    // Ушли из поля — показываем адрес полностью, с протоколом
    el.addEventListener('change', function () {
        if (el.value.trim()) el.value = normalizeTorrServerUrl(el.value);
        syncHttpsToggle();
    });
    cb.addEventListener('change', function () {
        var v = el.value.trim();
        if (!v) return;
        el.value = (cb.checked ? 'https://' : 'http://') + v.replace(/^https?:\/\//i, '');
        checkServer(true);
    });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setupTorrServerUrlProtocol);
else setupTorrServerUrlProtocol();

/** Текущие значения полей раздела TorrServer. */
function torrServerFieldsConfig() {
    return {
        url: torrServerUrlFromField(),
        authEnabled: getEl('auth-checkbox').checked,
        login: getEl('auth-login').value.trim(),
        password: getEl('auth-password').value
    };
}

/** Раскладывает настройки по полям — и серверные, и локальные. */
function applyTorrServerConfig(cfg) {
    if (!cfg) return;
    var urlInput = getEl('torrserver-url');
    var authCheckbox = getEl('auth-checkbox');
    var authLogin = getEl('auth-login');
    var authPassword = getEl('auth-password');
    var authFields = getEl('auth-fields');
    if (cfg.url) urlInput.value = cfg.url;
    syncHttpsToggle();
    authCheckbox.checked = !!cfg.authEnabled;
    AppState.authEnabled = !!cfg.authEnabled;
    if (authFields) authFields.classList.toggle('visible', !!cfg.authEnabled);
    authLogin.value = cfg.login || '';
    authPassword.value = cfg.password || '';
}

function setupLocalTorrServerToggle() {
    var box = getEl('ts-local-only');
    if (!box) return;
    box.checked = isLocalTorrServer();
    box.addEventListener('change', function () {
        if (box.checked) {
            // Устройство остаётся на том сервере, что сейчас в полях, — просто
            // дальше он хранится здесь, а не в общих настройках
            try {
                localStorage.setItem(TS_LOCAL_CONFIG, JSON.stringify(torrServerFieldsConfig()));
                localStorage.setItem(TS_LOCAL_FLAG, '1');
            } catch (e) { }
            return;
        }
        // Обратно на общие: берём настройки аккаунта с сервера и проверяем их
        try { localStorage.removeItem(TS_LOCAL_FLAG); localStorage.removeItem(TS_LOCAL_CONFIG); } catch (e) { }
        loadClientConfig().then(function () {
            if (typeof checkServer === 'function') checkServer(true);
        });
    });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setupLocalTorrServerToggle);
else setupLocalTorrServerToggle();

// ==================== TORRSERVER, УСТАНОВЛЕННЫЙ НА САМОМ УСТРОЙСТВЕ ====================
//
// Только в Android-приложении: TorrServer стоит на том же телевизоре или
// приставке, адрес — http://localhost:8090. Такой адрес верен лишь для этого
// устройства, поэтому заодно включается «Свой TorrServer на этом устройстве»:
// иначе localhost ушёл бы в общие настройки аккаунта и сломал TorrServer на
// остальных его устройствах. Выключили — возвращаем всё, как было до включения.
var TS_DEVICE_FLAG = 'tsDeviceServer';
var TS_DEVICE_BACKUP = 'tsDeviceBackup';
var TS_DEVICE_URL = 'http://localhost:8090';

/**
 * Адрес TorrServer на этом устройстве. На webOS встроенный поднимается на
 * 18090, если 8090 занят (WebOSTorrServer: run.sh), — адрес даёт мост.
 * Android-приложение (с поддержкой MonoServer) присылает адрес в статусе:
 * MonoServer там на 8099 (приложение online.torrstream.monoserver), чтобы не
 * мешать TorrServer на 8090. На Tizen MonoServer-Tizen.wgt — на 8090.
 */
function deviceTorrServerUrl() {
    var b = deviceTorrServerBridge();
    if (b && typeof b.url === 'function') {
        try { return b.url() || TS_DEVICE_URL; } catch (e) { }
    }
    return TS_DEVICE_URL;
}

function isDeviceTorrServer() {
    try { return localStorage.getItem(TS_DEVICE_FLAG) === '1'; } catch (e) { return false; }
}

/**
 * webOS с Chrome 94+: встроенный TorrServer на localhost доступен только с
 * https-страницы (Private Network Access), а удалённый http TorrServer —
 * только с http. Включили встроенный — переезжаем на https этого же сервера,
 * выключили — обратно на http. См. ранний скрипт в index.html: он принимает
 * переданный localStorage и помнит, где основной экземпляр (webosScheme).
 */
function webosNeedsSchemeSwitch() {
    if (!(window.PalmSystem || window.webOSSystem)) return false;
    var m = /Chrome\/(\d+)/.exec(navigator.userAgent || '');
    return !!m && parseInt(m[1], 10) >= 94;
}

/** Переехать на http(s) этого же сервера вместе с localStorage */
function webosSchemeSwitch(target) {
    if (!webosNeedsSchemeSwitch()) return;
    var cur = location.protocol === 'https:' ? 'https' : 'http';
    if (cur === target) return;
    var go = function () {
        var data = {};
        try {
            for (var i = 0; i < localStorage.length; i++) {
                var k = localStorage.key(i);
                data[k] = localStorage.getItem(k);
            }
        } catch (e) { }
        data.webosScheme = target;
        try { localStorage.setItem('webosScheme', target); } catch (e) { }
        location.replace(target + '://' + location.host + location.pathname + location.search +
            '#lsxfer=' + encodeURIComponent(JSON.stringify(data)));
    };
    // На http — сразу; на https — только если он отвечает (иначе остаёмся,
    // а не уводим на страницу ошибки)
    if (target === 'http') { go(); return; }
    var x = new XMLHttpRequest();
    try {
        x.open('GET', target + '://' + location.host + '/api/version?_=' + Date.now(), true);
        x.timeout = 5000;
        x.onload = function () { if (x.status === 200) go(); };
        x.send();
    } catch (e) { }
}

/** Схема под переключатель: встроенный включён — https, выключен — http */
function webosSyncScheme() {
    if (!webosNeedsSchemeSwitch()) return;
    webosSchemeSwitch(isDeviceTorrServer() ? 'https' : 'http');
}

/** Поле адреса и «Свой TorrServer» под включённым переключателем не меняются */
function lockDeviceTorrServerFields(on) {
    var urlInput = getEl('torrserver-url');
    var localBox = getEl('ts-local-only');
    var httpsBox = getEl('ts-https');
    if (urlInput) urlInput.disabled = on;
    if (localBox) localBox.disabled = on;
    if (httpsBox) httpsBox.disabled = on;
    syncHttpsToggle();
}


/**
 * Встроенный TorrServer на webOS (LG) — то же, что TorrServerManager в
 * Android-приложении, но средствами телевизора.
 *
 * В приложении TorrStream-webOS (с 1.0.2 — в основной сборке; до неё была
 * отдельная com.torrstream.app.ts с меткой ?tsdevice=1). Ставить и запускать
 * свой TorrServer можно только с root через Homebrew Channel: команды выполняет
 * его служба luna://org.webosbrew.hbchannel.service/exec (как и в
 * torrserv.matrix.app). Без root — только уже работающий TorrServer на 8090.
 *
 * Бинарник — официальная сборка YouROK/TorrServer под linux-arm7 (пользовательское
 * пространство webOS 32-битное), версия закреплена — PINNED (последний MatriX:
 * с ноября 2026 апстрим выпускает Silo с другим API, releases/latest не берём;
 * уже скачанный не-MatriX refreshRooted сам меняет на PINNED). Всё лежит в
 * DIR: сам TorrServer, его база,
 * version, pid и журнал. Загрузка и сервер идут в фоне (nohup … &) — exec ждёт
 * закрытия вывода команды, поэтому вывод фоновых процессов уходит в файлы.
 * Автозапуск при включении ТВ — скрипт в /var/lib/webosbrew/init.d (его
 * запускает Homebrew Channel); он, как и кнопка «Запустить», не поднимает
 * свою копию, если на 8090 уже кто-то отвечает.
 */
var WebOSTorrServer = (function () {
    var DIR = '/media/developer/torrstream-torrserver';
    var INIT = '/var/lib/webosbrew/init.d/60-torrstream-torrserver';
    var ASSET = 'TorrServer-linux-arm7';
    // Закреплённая версия: размер — для процента загрузки (TorrServer.part / size)
    var PINNED = {
        tag: 'MatriX.150',
        url: 'https://github.com/YouROK/TorrServer/releases/download/MatriX.150/' + ASSET,
        size: 62259360
    };
    var HB = 'luna://org.webosbrew.hbchannel.service';
    // Сторонний ipk TorrServer (torrserv.matrix.app, @aabytt): бинарник
    // torrserver (строчными — у нас TorrServer), автозапуск — ссылка в init.d и
    // флаг в downloads. Сами его не трогаем: работающий — используем, пока
    // человек не нажмёт «Остановить его и запустить встроенный»; из автозапуска
    // убираем, только если он ответит «Убрать» (иначе при включении ТВ он может
    // занять порт 8090 раньше встроенного)
    var MATRIX_DIR = '/media/developer/apps/usr/palm/applications/torrserv.matrix.app';
    var MATRIX_INIT = '/var/lib/webosbrew/init.d/60-torrservmatrixapp';
    var MATRIX_FLAG = '/media/internal/downloads/ts_autostart_flag';

    var st = {
        supported: true, installed: false, version: '', running: false, own: false,
        runningVersion: '', downloading: false, progress: 0, error: '', latest: PINNED.tag,
        unsupportedText: '', note: '', matrix: false, matrixAutostart: false,
        canReplace: false,   // работает чужой TorrServer, а root есть — можно заменить встроенным
        ask: '',             // вопрос «убрать ли matrix из автозапуска», ждём ответа
        starting: false,     // нажали «Запустить» — ждём, отзовётся ли он на 8090
        port: '8090'         // на каком порту поднялся встроенный (run.sh пишет в port)
    };
    var pendingYes = null;   // что сделать после ответа на вопрос (st.ask)
    var pendingNo = null;
    var asked = false;       // про автозапуск matrix в этом сеансе уже спрашивали
    // «Нет, использовать его» на вопрос о чужом TorrServer — помним между
    // запусками, чтобы не спрашивать каждый раз; кнопка «Остановить его и
    // запустить встроенный» в панели остаётся
    var KEEP_FOREIGN_KEY = 'tsDeviceKeepForeign';
    var release = PINNED;      // {tag, url, size} — что ставим
    var replacing = false;     // не-MatriX уже меняем на PINNED (раз за сеанс)
    var refreshing = false;
    var afterInstall = '';     // 'start' — запустить, когда скачается
    var probedAt = 0;
    var execPending = [];
    var rooted = null;         // null — ещё не спрашивали Homebrew Channel
    var rootError = '';

    function enabled() {
        return AppState.platform === 'webos';
    }

    // ---- Выключение при выходе из приложения ----
    // Пользователи просили: TorrServer работает, только пока открыто
    // приложение. Гасить его из страницы ненадёжно: unload приходит и при
    // переезде http↔https (webosSchemeSwitch), а когда приложение убивает
    // система — не приходит вовсе, да и ответа luna при выгрузке не дождаться.
    // Поэтому сторож живёт на телевизоре рядом с TorrServer (watch.sh): раз в
    // 15 с спрашивает applicationManager, открыто ли приложение (свёрнутое
    // кнопкой Home — тоже открыто), и после двух промахов подряд гасит
    // TorrServer, как «Остановить», вместе с автозапуском. Следующий запуск
    // приложения поднимает его снова (onToggle → start). Галка — флаг-файл
    // stop_on_exit: сторож читает его на каждом круге, переключение действует сразу.
    var STOP_ON_EXIT_KEY = 'tsDeviceStopOnExit';

    function stopOnExit() {
        try { return localStorage.getItem(STOP_ON_EXIT_KEY) !== '0'; } catch (e) { return true; }
    }

    function stopOnExitCmd() {
        return (stopOnExit() ? 'touch ' : 'rm -f ') + DIR + '/stop_on_exit';
    }

    function appId() {
        var id = '';
        try { id = String(window.PalmSystem && PalmSystem.identifier || '').split(' ')[0]; } catch (e) { }
        return id || 'com.torrstream.app';
    }

    /** Команда, которая пишет watch.sh (строки без одинарных кавычек — их оборачивает printf) */
    function watchScriptCmd() {
        var watch = [
            '#!/bin/sh',
            '# TorrStream: TorrServer работает, пока открыто приложение (флаг stop_on_exit)',
            'DIR=' + DIR,
            'APP=' + appId(),
            'PATH=/usr/sbin:/usr/bin:/sbin:/bin:$PATH',
            '[ -f $DIR/watch.pid ] && kill -0 $(cat $DIR/watch.pid) 2>/dev/null && exit 0',
            'echo $$ > $DIR/watch.pid',
            'MISS=0',
            'while sleep 15; do',
            // Нечего сторожить — TorrServer остановлен или ещё не записал pid
            '  P=$(cat $DIR/pid 2>/dev/null); [ -n "$P" ] && kill -0 $P 2>/dev/null || break',
            '  [ -f $DIR/stop_on_exit ] || { MISS=0; continue; }',
            // Имя службы на разных версиях webOS разное. Не ответила ни одна —
            // ничего не делаем: гасить сервер вслепую хуже, чем оставить
            '  R=""; for S in com.webos.applicationManager com.webos.service.applicationmanager; do',
            '    R=$(luna-send -n 1 luna://$S/running {} 2>/dev/null | tr -d " \\t\\r\\n")',
            '    case "$R" in *\\"returnValue\\":true*) break;; esac; R=""',
            '  done',
            '  [ -z "$R" ] && continue',
            '  case "$R" in *\\"id\\":\\"$APP\\"*) MISS=0; continue;; esac',
            '  MISS=$((MISS+1)); [ $MISS -lt 2 ] && continue',
            '  echo "[TorrStream] $(date "+%F %T") приложение закрыто — TorrServer остановлен" >> $DIR/ts.log',
            '  kill $P; rm -f $DIR/pid ' + INIT,
            '  break',
            'done',
            'rm -f $DIR/watch.pid'
        ];
        return 'printf "%s\\n" ' + watch.map(function (l) { return "'" + l + "'"; }).join(' ') + ' > ' + DIR + '/watch.sh && chmod +x ' + DIR + '/watch.sh';
    }

    /**
     * Свой TorrServer уже работает (запущен до этой версии или при включении
     * ТВ) — сторожа при нём может не быть: ставим отдельно. Как и run.sh —
     * через systemd-run, иначе его погасят вместе со службой Homebrew Channel.
     */
    function ensureWatch() {
        exec(stopOnExitCmd() + ' && ' + watchScriptCmd() + ' && cd ' + DIR + ' && ' +
            '{ [ -f watch.pid ] && kill -0 $(cat watch.pid) 2>/dev/null && exit 0; true; } && ' +
            'if command -v systemd-run > /dev/null 2>&1; then systemctl reset-failed torrstream-watch > /dev/null 2>&1; ' +
            'systemd-run --unit=torrstream-watch /bin/sh ' + DIR + '/watch.sh > /dev/null 2>&1 && exit 0; fi; ' +
            '$(command -v setsid) nohup sh ' + DIR + '/watch.sh > /dev/null 2>&1 < /dev/null &',
            function () { });
    }

    /**
     * Выход из приложения удержанием «Назад» (config.js: exitApp): при галке
     * гасим свой TorrServer сразу, как «Остановить», — чужой не трогаем.
     * cb — когда Homebrew Channel ответил (или сразу, если гасить нечего).
     */
    function stopForExit(cb) {
        if (!stopOnExit()) { cb(); return; }
        exec('[ -f ' + DIR + '/pid ] && kill -0 $(cat ' + DIR + '/pid) 2>/dev/null && { ' +
            'echo "[TorrStream] $(date "+%F %T") остановлен при выходе из приложения (удержание «Назад»)" >> ' + DIR + '/ts.log; ' +
            'kill $(cat ' + DIR + '/pid); rm -f ' + DIR + '/pid ' + INIT + '; }; true',
            function () { cb(); });
    }

    /** Галка «Выключать при выходе из приложения» */
    function setStopOnExit(on) {
        try { localStorage.setItem(STOP_ON_EXIT_KEY, on ? '1' : '0'); } catch (e) { }
        exec(stopOnExitCmd() + '; true', function () { });
        if (on && st.own) ensureWatch();
    }

    /**
     * Вызов службы Homebrew Channel; cb(r) — её ответ или {returnValue:false,
     * errorText} (нет моста, нет Homebrew Channel, нет ответа за timeoutMs).
     */
    function hb(method, params, cb, timeoutMs) {
        var done = false;
        var finish = function (r) { if (!done) { done = true; cb(r); } };
        try {
            if (typeof window.PalmServiceBridge === 'undefined') { finish({ returnValue: false, errorText: 'нет PalmServiceBridge' }); return; }
            var bridge = new window.PalmServiceBridge();
            // Ссылку держим до ответа: без неё объект может собрать сборщик
            // мусора, и ответ не придёт (вызовы идут параллельно — список)
            execPending.push(bridge);
            var release = function () {
                var i = execPending.indexOf(bridge);
                if (i !== -1) execPending.splice(i, 1);
            };
            bridge.onservicecallback = function (msg) {
                release();
                var r = {};
                try { r = JSON.parse(msg); } catch (e) { }
                finish(r);
            };
            // Homebrew Channel не установлен — ответа может и не быть вовсе
            setTimeout(function () { release(); finish({ returnValue: false, errorText: 'Homebrew Channel не отвечает' }); }, timeoutMs || 5000);
            bridge.call(HB + '/' + method, JSON.stringify(params || {}));
        } catch (e) { finish({ returnValue: false, errorText: e.message }); }
    }

    /** Команда от root через Homebrew Channel; cb(err, stdout) */
    function exec(command, cb) {
        if (rooted !== true) { cb(rootError || 'нет root'); return; }
        hb('exec', { command: command }, function (r) {
            if (r.returnValue === false) cb(r.errorText || r.stderrString || 'ошибка', r.stdoutString || '');
            else cb(null, r.stdoutString || '');
        }, 120000);
    }

    /**
     * Есть ли root: служба Homebrew Channel отвечает checkRoot. Без root (или без
     * самого Homebrew Channel) встроенный TorrServer не ставим — приложение при
     * этом работает как обычно, а уже запущенным TorrServer пользоваться можно.
     */
    function checkRoot(done) {
        if (rooted !== null) { done(); return; }
        hb('checkRoot', {}, function (r) {
            rooted = r.returnValue === true;
            if (!rooted) {
                rootError = /не отвечает|PalmServiceBridge/.test(r.errorText || '')
                    ? 'Встроенный TorrServer ставится только на телевизор с Homebrew Channel и root'
                    : 'Нужен root: Homebrew Channel работает без него';
            }
            done();
        });
    }

    /** Версия TorrServer на порту port (по умолчанию 8090) или '' */
    function echo(done, port) {
        var x = new XMLHttpRequest(), fin = false;
        var finish = function (v) { if (!fin) { fin = true; done(v); } };
        try {
            x.open('GET', 'http://127.0.0.1:' + (port || '8090') + '/echo?_=' + Date.now(), true);
            x.timeout = 1500;
            x.onload = function () { finish(x.status === 200 ? String(x.responseText || '').trim().slice(0, 40) : ''); };
            x.onerror = x.ontimeout = function () { finish(''); };
            x.send();
        } catch (e) { finish(''); }
    }

    /** Совместима ли версия: приложение работает только с API MatriX (Silo — другой) */
    function isMatrix(ver) {
        return /^MatriX\./.test(ver || '');
    }

    /** Состояние: что установлено, что качается, жив ли наш процесс, кто на 8090 */
    function refresh() {
        if (refreshing) return;
        refreshing = true;
        checkRoot(function () {
            if (rooted) { refreshRooted(); return; }
            // Без root: ставить нечего, но чужой TorrServer на 8090 использовать можно
            echo(function (ver) {
                refreshing = false;
                st.running = !!ver;
                st.runningVersion = ver;
                st.own = false; st.installed = false; st.downloading = false;
                st.canReplace = false;
                st.supported = !!ver;
                st.unsupportedText = rootError;
            });
        });
    }

    function refreshRooted() {
        // matrix проверяем первым: нашей папки до первой установки нет, и
        // строка с cd ниже на этом заканчивает команду
        var cmd = '[ -d ' + MATRIX_DIR + ' ] && echo M; ' +
            '[ -e ' + MATRIX_INIT + ' ] && echo MA; ' +
            'cd ' + DIR + ' 2>/dev/null || { echo NODIR; exit 0; }; ' +
            '[ -x TorrServer ] && echo I; ' +
            '[ -f version ] && sed "s/^/V:/" version | head -1; ' +
            '[ -f pid ] && kill -0 $(cat pid) 2>/dev/null && echo R; ' +
            '[ -f dl ] && echo D; ' +
            '[ -f TorrServer.part ] && echo P:$(wc -c < TorrServer.part); ' +
            '[ -f err ] && sed "s/^/E:/" err | head -1; ' +
            '[ -f port ] && sed "s/^/PORT:/" port | head -1; ' +
            '[ -e ' + INIT + ' ] && echo A; true';
        exec(cmd, function (err, out) {
            if (err) {
                refreshing = false;
                st.supported = false;
                st.unsupportedText = 'Нужен Homebrew Channel с root (' + err + ')';
                return;
            }
            st.supported = true;
            var lines = String(out).split('\n');
            var has = function (k) { return lines.indexOf(k) !== -1; };
            var val = function (p) {
                for (var i = 0; i < lines.length; i++) if (lines[i].indexOf(p) === 0) return lines[i].slice(p.length).trim();
                return '';
            };
            var wasDownloading = st.downloading;
            st.installed = has('I');
            st.version = val('V:');
            st.own = has('R');
            st.downloading = has('D');
            var part = parseInt(val('P:'), 10) || 0;
            st.progress = st.downloading && release && release.size ? Math.min(99, Math.round(part * 100 / release.size)) : 0;
            st.error = val('E:');
            st.matrix = has('M');
            st.matrixAutostart = has('MA');
            st.port = val('PORT:') || '8090';
            var autostart = has('A');   // запускали и не останавливали
            // Свой жив — спрашиваем его порт; иначе — 8090, где бывает чужой
            echo(function (ver) {
                refreshing = false;
                st.running = !!ver;
                st.runningVersion = ver;
                st.canReplace = !!ver && !st.own;
                // Поднялся позже, чем ждал verifyStart, — его ошибка уже неправда
                if (ver && st.own && st.error) { st.error = ''; exec('rm -f ' + DIR + '/err', function () { }); }
                // Скачан или работает не MatriX (Silo из releases/latest прежних
                // версий) — меняем на PINNED; работал или стоит в автозапуске —
                // install остановит его и запустит новый
                var have = (st.own && ver) || st.version;
                if (st.installed && !st.downloading && have && !isMatrix(have) && !replacing) {
                    replacing = true;
                    install(st.own || autostart);
                    return;
                }
                if (wasDownloading && !st.downloading && st.installed && !st.error) replacing = false;
                // Скачалось — запускаем (при обновлении старый процесс уже остановлен)
                if (wasDownloading && !st.downloading && afterInstall && st.installed && !st.error) {
                    afterInstall = '';
                    start();
                }
            }, st.own ? st.port : '8090');
        });
    }

    function status() {
        // Панель спрашивает раз в 1,5 с — отдаём последнее известное и обновляем
        if (Date.now() - probedAt > 1000) { probedAt = Date.now(); refresh(); }
        return st;
    }

    /** Скачать PINNED; startAfter === false — не запускать после загрузки */
    function install(startAfter) {
        st.error = '';
        var go = function (rel) {
            st.downloading = true; st.progress = 0;
            afterInstall = startAfter === false ? '' : 'start';
            // Обновление поверх работающего: наш процесс останавливаем, файл
            // заменяем целиком (mv), после загрузки refresh запустит заново
            var cmd = 'mkdir -p ' + DIR + ' && cd ' + DIR + ' && rm -f err && touch dl && ' +
                '( [ -f pid ] && kill -0 $(cat pid) 2>/dev/null && echo "[TorrStream] $(date "+%F %T") остановлен для обновления" >> ts.log; ' +
                '[ -f pid ] && kill $(cat pid) 2>/dev/null; ' +
                '( curl -fsSL -o TorrServer.part "' + rel.url + '" || wget -q -O TorrServer.part "' + rel.url + '" ) ' +
                '&& chmod +x TorrServer.part && mv -f TorrServer.part TorrServer && echo "' + rel.tag + '" > version ' +
                '|| { echo "не удалось скачать TorrServer" > err; rm -f TorrServer.part; }; rm -f dl ) ' +
                '> /dev/null 2>&1 < /dev/null &';
            exec(cmd, function (err) { if (err) { st.error = String(err); st.downloading = false; } refresh(); });
        };
        go(release);
    }

    /** Выключить автозапуск torrserv.matrix.app */
    function disableMatrixAutostart(done) {
        // Как его собственная ветка «выключить» (run_torrserver): ссылка в init.d,
        // флаг и файлы status/action — само приложение тоже покажет «выключено»
        var cmd = 'rm -f ' + MATRIX_INIT + ' ' + MATRIX_FLAG + '; ' +
            '[ -d ' + MATRIX_DIR + ' ] && { echo disabled > ' + MATRIX_DIR + '/status; echo enable > ' + MATRIX_DIR + '/action; }; true';
        exec(cmd, function () { st.matrixAutostart = false; done(); });
    }

    function keepForeign() {
        try { return localStorage.getItem(KEEP_FOREIGN_KEY) === '1'; } catch (e) { return false; }
    }

    function setKeepForeign(on) {
        try { if (on) localStorage.setItem(KEEP_FOREIGN_KEY, '1'); else localStorage.removeItem(KEEP_FOREIGN_KEY); } catch (e) { }
    }

    /** Вопрос в панели: текст, подписи двух кнопок и что делать по каждой */
    function ask(text, yesLabel, noLabel, onYes, onNo) {
        st.ask = text;
        st.askYes = yesLabel;
        st.askNo = noLabel;
        pendingYes = onYes;
        pendingNo = onNo;
    }

    function answer(yes) {
        st.ask = '';
        var f = yes ? pendingYes : pendingNo;
        pendingYes = pendingNo = null;
        if (f) f();
    }

    /**
     * Перед запуском встроенного: matrix в автозапуске — спрашиваем, убрать ли
     * его оттуда. true — вопрос задан, продолжит answer().
     */
    function askAutostart(next) {
        if (asked || !st.matrix || !st.matrixAutostart) return false;
        asked = true;
        ask('TorrServer из приложения torrserv.matrix.app запускается при включении телевизора. ' +
            'Убрать его из автозапуска? Если оставить, он может занять порт раньше встроенного',
            'Убрать из автозапуска', 'Оставить в автозапуске',
            function () { disableMatrixAutostart(next); }, next);
        return true;
    }

    /**
     * Кто отвечает на 8090: cb(null) — никто, cb({ver, own}) — own, если это
     * наш процесс (его pid). Своё st.own для этого не годится: при запуске
     * приложения refresh ещё мог не успеть его выставить.
     */
    function whoRuns(cb) {
        exec('[ -f ' + DIR + '/pid ] && kill -0 $(cat ' + DIR + '/pid) 2>/dev/null && echo R; true', function (err, out) {
            if (!err && String(out).indexOf('R') !== -1) { cb({ ver: st.version, own: true }); return; }
            echo(function (ver) {
                cb(ver ? { ver: ver, own: false, noRoot: !!err } : null);
            });
        });
    }

    /** Остановить работающий на 8090 чужой TorrServer (matrix или любой другой) */
    function stopForeign(done) {
        // matrix — по имени процесса; любой другой — по процессу на порту 8090
        var cmd = 'pidof torrserver > /dev/null 2>&1 && { killall torrserver 2>/dev/null || kill $(pidof torrserver); }; ' +
            'P=$(netstat -tlnp 2>/dev/null | grep ":8090 " | sed -n "s#.* \\([0-9][0-9]*\\)/.*#\\1#p" | head -1); ' +
            '[ -n "$P" ] && [ "$P" != "$(cat ' + DIR + '/pid 2>/dev/null)" ] && { echo "[TorrStream] $(date "+%F %T") остановлен чужой TorrServer на 8090 (pid $P)" >> ' + DIR + '/ts.log; kill $P; }; true';
        exec(cmd, function () { setTimeout(done, 1500); });   // порт освобождается не сразу
    }

    /** «Остановить его и запустить встроенный» */
    function replace() {
        setKeepForeign(false);
        var go = function () {
            stopForeign(function () { if (st.installed) startNow(); else install(); });
        };
        if (!askAutostart(go)) go();
    }

    /**
     * «Запустить» — и сам запуск при включении переключателя и старте
     * приложения. Сначала смотрим, кто уже на 8090: чужой TorrServer (например
     * torrserv.matrix.app) — спрашиваем, заменить ли его встроенным; «нет» —
     * пользуемся им. Раньше встроенный запускался сразу, не глядя на чужой.
     */
    function start() {
        whoRuns(function (r) {
            if (r && r.own) { ensureWatch(); refresh(); return; }
            if (r) {
                // Без root заменить нечем — пользуемся тем, что работает
                if (r.noRoot || keepForeign() || st.ask) { refresh(); return; }
                ask('На устройстве уже работает TorrServer ' + r.ver +
                    (st.matrix ? ' из приложения torrserv.matrix.app' : '') +
                    '. Остановить его и запустить встроенный?',
                    'Остановить и запустить встроенный', 'Нет, использовать его',
                    replace,
                    function () { setKeepForeign(true); refresh(); });
                return;
            }
            if (askAutostart(startNow)) return;
            startNow();
        });
    }

    function startNow() {
        // На 8090 уже кто-то есть (свой или чужой TorrServer) — вторую копию не поднимаем
        echo(function (ver) {
            if (ver) { refresh(); return; }
            // run.sh — сам запуск. Первым делом уходит в корневую cgroup: на
            // webOS с systemd (webOS 22+) команда Homebrew Channel выполняется
            // внутри его службы, и когда служба засыпает, systemd гасит ВСЮ её
            // группу процессов — TorrServer получал SIGTERM («Server stopped
            // gracefully») сразу после запуска, вместе с обёрткой. Дети
            // наследуют группу, поэтому переносим саму обёртку до запуска.
            // pid — самого TorrServer (его гасит «Остановить»); когда он
            // выходит, в журнал дописывается код (137 — убила система).
            var run = [
                '#!/bin/sh',
                '# TorrStream: запуск TorrServer вне группы процессов службы',
                'DIR=' + DIR,
                // Журнал — в режиме дозаписи: остановки из приложения дописывают
                // в него свою отметку, а открытый с начала файл её затирал бы
                ': > $DIR/ts.log; exec >> $DIR/ts.log 2>&1 < /dev/null',
                'CG=/sys/fs/cgroup',
                'if [ -f $CG/cgroup.controllers ]; then echo $$ > $CG/cgroup.procs; else for f in $CG/*/cgroup.procs; do echo $$ > $f; done; fi 2>/dev/null',
                // Первой строкой журнала — как запущен и в какой группе оказался:
                // по ней видно, ушёл ли он из группы службы Homebrew Channel
                'echo "[TorrStream] $(date "+%F %T") запуск: ${TS_LAUNCH:-nohup}; cgroup: $(head -n 1 /proc/$$/cgroup 2>/dev/null)"',
                'cd $DIR || exit 0',
                // Сторож «выключать при выходе из приложения» — в той же группе,
                // что и TorrServer; без флага stop_on_exit он только ждёт
                '[ -f $DIR/watch.sh ] && sh $DIR/watch.sh > /dev/null 2>&1 < /dev/null &',
                'export GODEBUG=madvdontneed=1',
                // 8090 бывает занят не TorrServer (на /echo не отвечает) —
                // тогда 18090; приложение узнаёт порт из файла port
                'run() { echo $1 > $DIR/port; ./TorrServer -p $1 -d $DIR & echo $! > $DIR/pid; wait $!; }',
                'PORT=8090',
                'netstat -tln 2>/dev/null | grep -q ":8090 " && { echo "[TorrStream] порт 8090 занят — запускаю на 18090"; PORT=18090; }',
                'run $PORT; CODE=$?',
                'if [ $PORT = 8090 ] && grep -q "8090: bind" $DIR/ts.log; then echo "[TorrStream] порт 8090 занят — пробую 18090"; run 18090; CODE=$?; fi',
                'echo "[TorrStream] $(date "+%F %T") TorrServer завершился, код $CODE"'
            ];
            // systemd-run (webOS с systemd) запускает run.sh отдельной службой
            // самого systemd — её не гасят вместе со службой Homebrew Channel,
            // так же «снаружи» работает нативное приложение torrserv.matrix.app.
            // Нет systemd-run или он не сработал — по-старому, setsid + nohup
            var script = [
                '#!/bin/sh',
                '# TorrStream: встроенный TorrServer (автозапуск Homebrew Channel)',
                'DIR=' + DIR,
                '[ -f $DIR/pid ] && kill -0 $(cat $DIR/pid) 2>/dev/null && exit 0',
                'curl -sf -m 3 http://127.0.0.1:8090/echo > /dev/null 2>&1 && exit 0',
                'cd $DIR || exit 0',
                'if command -v systemd-run > /dev/null 2>&1; then systemctl reset-failed torrstream-torrserver > /dev/null 2>&1; systemd-run --unit=torrstream-torrserver --setenv=TS_LAUNCH=systemd-run /bin/sh $DIR/run.sh > $DIR/launch.log 2>&1 && exit 0; fi',
                '$(command -v setsid) nohup sh $DIR/run.sh > /dev/null 2>&1 < /dev/null &'
            ];
            var lines = function (list) { return list.map(function (l) { return "'" + l + "'"; }).join(' '); };
            var cmd = 'cd ' + DIR + ' && rm -f err && ' +
                stopOnExitCmd() + ' && ' + watchScriptCmd() + ' && ' +
                'printf "%s\\n" ' + lines(run) + ' > run.sh && chmod +x run.sh && ' +
                'printf "%s\\n" ' + lines(script) + ' > autostart.sh && chmod +x autostart.sh && ' +
                'mkdir -p /var/lib/webosbrew/init.d && ' +
                'ln -sf ' + DIR + '/autostart.sh ' + INIT + ' && sh ' + DIR + '/autostart.sh';
            st.error = '';
            st.starting = true;
            exec(cmd, function (err) {
                if (err) { st.starting = false; st.error = String(err); setTimeout(refresh, 300); return; }
                verifyStart(0);
            });
        });
    }

    /**
     * После «Запустить»: ждём ответа на 8090 (до ~15 с — первый запуск создаёт
     * базу). Не отозвался — выясняем почему и пишем причину в err: её
     * показывает панель («Ошибка: …»). Раньше кнопка молча ничего не делала.
     */
    var START_CHECKS = 10, START_CHECK_MS = 1500;

    function verifyStart(n) {
        exec('cat ' + DIR + '/port 2>/dev/null; true', function (err, out) {
            var port = String(out || '').trim() || '8090';
            echo(function (ver) {
                if (ver) { st.starting = false; st.port = port; refresh(); return; }
                // Процесс уже умер (refresh не видит его pid) — ждать дальше нечего
                var dead = n >= 2 && !st.own;
                if (n < START_CHECKS && !dead) { setTimeout(function () { verifyStart(n + 1); }, START_CHECK_MS); return; }
                diagnoseStart();
            }, port);
        });
    }

    function diagnoseStart() {
        // Сначала то, что мешает запуститься вовсе, потом — что осталось в
        // журнале самого TorrServer (ошибка exec у nohup тоже попадает туда)
        var cmd = 'cd ' + DIR + ' 2>/dev/null || exit 0; R=""; ' +
            '[ -f TorrServer ] || R="нет файла TorrServer — скачайте его заново"; ' +
            '[ -z "$R" ] && [ ! -x TorrServer ] && R="у файла TorrServer нет права на запуск"; ' +
            '[ -z "$R" ] && grep " /media/developer " /proc/mounts | grep -q noexec && R="раздел /media/developer подключён без права запуска (noexec)"; ' +
            'if [ -f pid ] && kill -0 $(cat pid) 2>/dev/null; then S="процесс работает, но не отвечает на порту $(cat port 2>/dev/null || echo 8090)"; ' +
            'else S="процесс сразу завершился"; fi; ' +
            'K=""; grep -q "код 137" ts.log 2>/dev/null && K=" (его убила система — нехватка памяти или ограничения службы)"; ' +
            'grep -q "код 0$" ts.log 2>/dev/null && K=" (его штатно остановили — сигнал завершения)"; ' +
            'L=$(grep -v "^[[:space:]]*$" ts.log 2>/dev/null | tail -n 3 | cut -c1-160 | tr "\\n" "|" | sed "s/|$//; s/|/ | /g"); ' +
            'F=$(grep -m 1 "TorrStream. запуск" ts.log 2>/dev/null | cut -c1-160); ' +
            'echo "TorrServer не запустился: ${R:-$S}$K${L:+. Журнал: $L}${F:+. $F} (процессор $(uname -m))" > err';
        exec(cmd, function () { st.starting = false; refresh(); });
    }

    function stop() {
        // Как на Android: остановка снимает и автозапуск
        exec('[ -f ' + DIR + '/pid ] && kill -0 $(cat ' + DIR + '/pid) 2>/dev/null && echo "[TorrStream] $(date "+%F %T") остановлен из приложения (кнопка «Остановить» или выключен переключатель)" >> ' + DIR + '/ts.log; ' +
            '[ -f ' + DIR + '/pid ] && kill $(cat ' + DIR + '/pid) 2>/dev/null; rm -f ' + DIR + '/pid ' + INIT + '; true',
            function () { setTimeout(refresh, 800); });
    }

    function checkUpdate() { st.latest = PINNED.tag; }

    return {
        enabled: enabled, status: status, install: install, start: start, stop: stop,
        checkUpdate: checkUpdate, refresh: refresh, replace: replace,
        stopOnExit: stopOnExit, setStopOnExit: setStopOnExit, stopForExit: stopForExit,
        // Адрес: свой работает — на его порту; иначе 8090 (там и чужой)
        url: function () { return 'http://localhost:' + (st.own ? st.port : '8090'); },
        answerRemove: function () { answer(true); }, answerKeep: function () { answer(false); },
        // Ответ на вопрос в панели (st.ask): «да» — левая кнопка, «нет» — правая
        answerYes: function () { answer(true); }, answerNo: function () { answer(false); }
    };
})();
window.WebOSTorrServer = WebOSTorrServer;

/**
 * TorrServer на телевизоре Samsung (приложение TorrStream-Tizen).
 *
 * Скачать и запустить TorrServer сама страница здесь не может, в отличие от
 * webOS с root: веб-приложению Tizen запуск программ и установка пакетов
 * закрыты (packagemanager.install — привилегия уровня платформы). TorrServer
 * на Tizen — отдельная служба-пакет (.tpk): например, no-cover/torr-streaming
 * (служба tv.torr.streaming.tizen запускается вместе с телевизором и
 * поднимает официальный TorrServer-linux-arm7 на 8090). Её ставят так же,
 * как само приложение (Apps2Samsung, Tizen Studio). На Tizen 5.5 служба не
 * может запустить ни одной программы, и официальный TorrServer там не работает —
 * для него свой пакет MonoServer-Tizen.wgt (до 1.0.18 — TorrServer-Tizen.wgt; репозиторий cash94/MonoServer,
 * служба online.torrstream.torrserver: TorrServer на C# с тем же API на 8090).
 * Здесь — только найти: отвечает ли :8090/echo по IP телевизора или
 * 127.0.0.1 (player.js: tizenServiceGet — до localhost страница на ТВ не
 * всегда достаёт), и, если служба стоит, но молчит, — попросить систему её
 * запустить (tizen.application.launch; есть только при доступном странице
 * Device API, см. config.js: detectTizenApp). Адрес, по которому TorrServer
 * ответил, — url(): его и подставляет «TorrServer на этом устройстве».
 */
var TizenTorrServer = (function () {
    var SERVICE_IDS = ['online.torrstream.torrserver', 'tv.torr.streaming.tizen'];
    var PORT = 8090;
    var PROBE_MS = 3000;
    var version = '';         // ответ /echo, '' — не отвечает
    var base = '';            // адрес, по которому ответил
    var probing = false;
    var probedAt = 0;
    var starting = 0;         // когда просили систему запустить службу
    var error = '';

    function enabled() {
        return !!AppState.tizenApp;
    }

    /** id установленной службы TorrServer или '' (без Device API — не узнать) */
    function serviceId() {
        if (!window.tizen || !tizen.application) return '';
        for (var i = 0; i < SERVICE_IDS.length; i++) {
            try { if (tizen.application.getAppInfo(SERVICE_IDS[i])) return SERVICE_IDS[i]; } catch (e) { }
        }
        return '';
    }

    function probe() {
        if (probing || Date.now() - probedAt < PROBE_MS) return;
        probing = true;
        var x = new XMLHttpRequest(), fin = false;
        var finish = function (v) {
            if (fin) return;
            fin = true; probing = false; probedAt = Date.now();
            version = v;
            if (v) { starting = 0; error = ''; }
        };
        if (typeof window.tizenServiceGet === 'function') {
            tizenServiceGet(PORT, '/echo?_=' + Date.now(), 1500, function (err, xhr, at) {
                if (!err && xhr && xhr.status === 200) base = at;
                finish(!err && xhr && xhr.status === 200 ? String(xhr.responseText || '').trim().slice(0, 60) : '');
            });
            return;
        }
        try {
            x.open('GET', 'http://127.0.0.1:' + PORT + '/echo?_=' + Date.now(), true);
            x.timeout = 1500;
            x.onload = function () {
                if (x.status === 200) base = 'http://127.0.0.1:' + PORT;
                finish(x.status === 200 ? String(x.responseText || '').trim().slice(0, 60) : '');
            };
            x.onerror = x.ontimeout = function () { finish(''); };
            x.send();
        } catch (e) { finish(''); }
    }

    /** Адрес TorrServer на телевизоре: где ответил, иначе по IP телевизора */
    function url() {
        if (base) return base;
        var ip = typeof window.detectTizenIp === 'function' ? detectTizenIp() : '';
        return ip ? 'http://' + ip + ':' + PORT : '';
    }

    function status() {
        probe();
        var id = serviceId();
        var running = !!version;
        // MonoServer-Tizen.wgt отвечает на /echo «MatriX.136 (MonoServer 1.0.35)»
        var mono = /\(MonoServer ([^)]+)\)/.exec(version);
        var st = {
            supported: running || !!id,
            installed: running || !!id,
            running: running,
            own: false,
            // Работает — по /echo; молчит — по установленной службе (первая — MonoServer-Tizen)
            server: (running ? mono : id === SERVICE_IDS[0]) ? 'monoserver' : 'torrserver',
            runningVersion: mono ? mono[1] : version,
            starting: !!starting && Date.now() - starting < 20000,
            error: error
        };
        if (!st.supported) {
            st.unsupportedText = 'TorrServer на телевизоре не найден. Его ставят отдельной службой, как само приложение: ' +
                'на Tizen 5.5 — MonoServer-Tizen.wgt (github.com/cash94/MonoServer, релизы), на Tizen 6 и новее — ' +
                'он же или github.com/no-cover/torr-streaming. Обе запускаются вместе с телевизором, после установки TorrServer появится здесь';
        }
        return st;
    }

    function start() {
        var id = serviceId();
        if (!id) return;
        starting = Date.now();
        error = '';
        probedAt = 0;
        try {
            tizen.application.launch(id, function () { probedAt = 0; }, function (e) {
                starting = 0;
                error = (e && (e.message || e.name)) || 'служба не запустилась';
            });
        } catch (e) {
            starting = 0;
            error = e.message || String(e);
        }
    }

    // Службу ставили отдельно — останавливать и обновлять её не нам
    function noop() { }

    return {
        enabled: enabled, status: status, start: start, url: url,
        install: noop, stop: noop, checkUpdate: noop
    };
})();
window.TizenTorrServer = TizenTorrServer;

/**
 * Встроенный TorrServer — общий интерфейс для панели: Android-приложение
 * (AndroidJS.tsLocal*), сборка webOS с TorrServer (WebOSTorrServer) или
 * служба TorrServer на Samsung Tizen (TizenTorrServer — только найти и запустить).
 */
function deviceTorrServerBridge() {
    if (window.AndroidJS && typeof AndroidJS.tsLocalStatus === 'function') {
        return {
            status: function () { try { return JSON.parse(AndroidJS.tsLocalStatus()); } catch (e) { return null; } },
            // Старые сборки url не присылают — тогда localhost:8090
            url: function () {
                try { var s = JSON.parse(AndroidJS.tsLocalStatus()); return (s && s.url) || ''; } catch (e) { return ''; }
            },
            install: function () { AndroidJS.tsLocalInstall(); },
            start: function () { AndroidJS.tsLocalStart(); },
            stop: function () { AndroidJS.tsLocalStop(); },
            checkUpdate: function () { AndroidJS.tsLocalCheckUpdate(); }
        };
    }
    if (WebOSTorrServer.enabled()) return WebOSTorrServer;
    if (TizenTorrServer.enabled()) return TizenTorrServer;
    return null;
}

function setupDeviceTorrServerToggle() {
    var row = getEl('ts-device-row');
    var box = getEl('ts-device-server');
    if (!row || !box || !deviceTorrServerBridge()) return;
    row.hidden = false;
    var localBox = getEl('ts-local-only');

    box.checked = isDeviceTorrServer();
    lockDeviceTorrServerFields(box.checked);
    webosSyncScheme();
    // Адрес в полях мог прийти старый (настройки до обновления) — поправим
    if (box.checked && getEl('torrserver-url').value.trim() !== deviceTorrServerUrl()) {
        getEl('torrserver-url').value = deviceTorrServerUrl();
    }

    box.addEventListener('change', function () {
        // webOS: включили — на https, выключили — на http (после того, как
        // обработчик ниже сохранит настройки)
        setTimeout(webosSyncScheme, 300);
        var urlInput = getEl('torrserver-url');
        if (box.checked) {
            try {
                localStorage.setItem(TS_DEVICE_BACKUP, JSON.stringify({
                    cfg: torrServerFieldsConfig(),
                    wasLocal: isLocalTorrServer()
                }));
                localStorage.setItem(TS_DEVICE_FLAG, '1');
                localStorage.setItem(TS_LOCAL_FLAG, '1');
            } catch (e) { }
            if (localBox) localBox.checked = true;
            urlInput.value = deviceTorrServerUrl();
            syncHttpsToggle();
            lockDeviceTorrServerFields(true);
            try { localStorage.setItem(TS_LOCAL_CONFIG, JSON.stringify(torrServerFieldsConfig())); } catch (e) { }
            checkServer(true);
            deviceTorrServerPanel.onToggle(true);
            return;
        }
        deviceTorrServerPanel.onToggle(false);

        var backup = null;
        try { backup = JSON.parse(localStorage.getItem(TS_DEVICE_BACKUP) || 'null'); } catch (e) { }
        try { localStorage.removeItem(TS_DEVICE_FLAG); localStorage.removeItem(TS_DEVICE_BACKUP); } catch (e) { }
        lockDeviceTorrServerFields(false);
        if (backup && backup.wasLocal) {
            // До включения сервер и так был свой — возвращаем его адрес
            applyTorrServerConfig(backup.cfg);
            if (backup.cfg && !backup.cfg.url) urlInput.value = '';
            try { localStorage.setItem(TS_LOCAL_CONFIG, JSON.stringify(torrServerFieldsConfig())); } catch (e) { }
            checkServer(true);
            return;
        }
        // Был общий сервер аккаунта — снова берём его с сервера
        if (localBox) localBox.checked = false;
        try { localStorage.removeItem(TS_LOCAL_FLAG); localStorage.removeItem(TS_LOCAL_CONFIG); } catch (e) { }
        loadClientConfig().then(function () { checkServer(true); });
    });
}

/**
 * Встроенный TorrServer приложения: скачать, запустить, остановить, обновить.
 *
 * Всё делает приложение (AndroidJS.tsLocal*, TorrServerManager): здесь только
 * кнопки и статус. Методы мгновенные, работа идёт в фоне — поэтому статус
 * опрашиваем, пока панель на экране. Если на localhost:8090 уже работает чужой
 * TorrServer (TorrServe), приложение свою копию не запускает — им и пользуемся.
 */
var deviceTorrServerPanel = (function () {
    var POLL_MS = 1500;
    var timer = null;
    var wasRunning = null;
    var lastStatus = null;

    function bridge() {
        return !!deviceTorrServerBridge();
    }

    function readStatus() {
        var b = deviceTorrServerBridge();
        return b ? b.status() : null;
    }

    function show(id, on) {
        var el = getEl(id);
        if (el) el.hidden = !on;
    }

    /**
     * Встроенный поднялся на другом порту (на webOS — 18090, если 8090 занят)
     * — адрес в поле и в настройках этого устройства за ним
     */
    function syncDeviceUrl() {
        if (!isDeviceTorrServer()) return;
        var urlInput = getEl('torrserver-url');
        var url = deviceTorrServerUrl();
        if (!urlInput || urlInput.value.trim() === url) return;
        urlInput.value = url;
        try { localStorage.setItem(TS_LOCAL_CONFIG, JSON.stringify(torrServerFieldsConfig())); } catch (e) { }
        checkServer(true);
    }

    function render(st) {
        syncDeviceUrl();
        // MonoServer: Android — отдельное приложение на 8099 (st.server, st.monoInstalled
        // присылает приложение с его поддержкой), Tizen — служба MonoServer-Tizen.wgt
        var mono = st.server === 'monoserver';
        var monoIdle = !!st.monoInstalled && !st.running && !st.downloading;
        var text;
        if (st.ask) text = st.ask;
        else if (!st.supported && !st.monoInstalled) text = st.unsupportedText || 'Процессор этого устройства TorrServer не поддерживает';
        else if (st.downloading) text = 'Скачиваю TorrServer… ' + (st.progress || 0) + '%';
        else if (st.starting && !st.running) text = 'Запускаю ' + (mono ? 'MonoServer' : 'TorrServer') + '…';
        else if (st.running && st.own) text = 'Работает встроенный TorrServer ' + (st.version || '');
        else if (st.running && mono) text = 'На устройстве работает MonoServer ' + (st.runningVersion || '') + ' — используется он';
        else if (st.running) text = 'На устройстве уже работает TorrServer ' + (st.runningVersion || '') + ' — используется он';
        else if (monoIdle) text = 'MonoServer установлен, но не отвечает. «Запустить» откроет его приложение — сервер поднимется, и можно вернуться сюда';
        else if (st.installed) text = 'TorrServer ' + (st.version || '') + ' установлен, но не запущен';
        else if ('monoInstalled' in st) text = 'TorrServer на устройстве не найден. Можно скачать официальную сборку (около 65 МБ) ' +
            'или поставить MonoServer — приложение с github.com/cash94/MonoServer (релизы), оно работает на порту 8099';
        else text = 'TorrServer на устройстве не найден. Можно скачать официальную сборку (около 65 МБ)';
        if (st.note && !st.downloading) text += '. ' + st.note;
        if (st.error && !st.downloading && !st.starting) text += '. Ошибка: ' + st.error;
        var status = getEl('ts-device-status');
        if (status) status.textContent = text;

        // Пока ждём ответа «убрать ли из автозапуска» — только его кнопки
        var busy = st.downloading || !!st.ask || !!st.starting;
        var external = st.running && !st.own;
        show('ts-device-install', st.supported && !st.installed && !st.monoInstalled && !external && !busy);
        show('ts-device-start', (st.installed || monoIdle) && !st.running && !busy);
        show('ts-device-stop', st.own && !busy);
        // Обновляем только до MatriX: прежние версии Android-приложения берут
        // latest с GitHub, а там Silo с другим API
        show('ts-device-update', st.installed && !monoIdle && !external && !busy && /^MatriX\./.test(st.latest || '') && st.latest !== st.version);
        show('ts-device-replace', external && !!st.canReplace && !busy);
        show('ts-device-autostart-off', !!st.ask);
        show('ts-device-autostart-keep', !!st.ask);
        // Две кнопки вопроса общие: про автозапуск matrix и про замену чужого
        // TorrServer встроенным — подписи берём у самого вопроса
        if (st.ask) {
            var yesBtn = getEl('ts-device-autostart-off'), noBtn = getEl('ts-device-autostart-keep');
            if (yesBtn && st.askYes && yesBtn.textContent !== st.askYes) yesBtn.textContent = st.askYes;
            if (noBtn && st.askNo && noBtn.textContent !== st.askNo) noBtn.textContent = st.askNo;
        }
        var upd = getEl('ts-device-update');
        if (upd && st.latest) upd.textContent = 'Обновить до ' + st.latest;

        // Сервер поднялся — сразу проверяем адрес, не дожидаясь, пока это сделает человек
        if (st.running && wasRunning === false) checkServer(true);
        wasRunning = !!st.running;

        // Кнопка под фокусом пропала (нажали «Скачать» — началась загрузка):
        // фокус на сам переключатель, иначе он остался бы на скрытом элементе
        var f = document.querySelector('#ts-device-panel .focused');
        if (f && f.hidden) focusEl(getEl('ts-device-server'));
    }

    function tick() {
        var panel = getEl('ts-device-panel');
        if (!panel || panel.hidden) { stop(); return; }
        // Настройки закрыты — не опрашиваем: статус дёргает ещё и проверку порта
        if (panel.offsetParent === null) return;
        var st = readStatus();
        if (!st) return;
        lastStatus = st;
        render(st);
    }

    function start() {
        if (timer) return;
        tick();
        timer = setInterval(tick, POLL_MS);
    }

    function stop() {
        if (timer) { clearInterval(timer); timer = null; }
    }

    function act(method) {
        try { deviceTorrServerBridge()[method](); } catch (e) { console.warn('TorrServer: ' + method, e); }
        setTimeout(tick, 300);
    }

    function setup() {
        if (!bridge()) return;
        var bind = function (id, method) {
            var b = getEl(id);
            if (b) b.addEventListener('click', function () { act(method); });
        };
        bind('ts-device-install', 'install');
        bind('ts-device-start', 'start');
        bind('ts-device-stop', 'stop');
        bind('ts-device-update', 'install');
        // Только webOS: заменить чужой TorrServer встроенным и ответ про автозапуск
        bind('ts-device-replace', 'replace');
        bind('ts-device-autostart-off', 'answerRemove');
        bind('ts-device-autostart-keep', 'answerKeep');
        // Только webOS: выключать встроенный TorrServer, когда приложение закрыто
        var exitBox = getEl('ts-device-stop-on-exit');
        if (exitBox && WebOSTorrServer.enabled()) {
            show('ts-device-exit-row', true);
            exitBox.checked = WebOSTorrServer.stopOnExit();
            exitBox.addEventListener('change', function () {
                WebOSTorrServer.setStopOnExit(exitBox.checked);
            });
        }
        if (isDeviceTorrServer()) onToggle(true, true);
    }

    /** Переключатель включили (или он уже включён при запуске) / выключили */
    function onToggle(on, atStartup) {
        var panel = getEl('ts-device-panel');
        if (!panel || !bridge()) return;
        panel.hidden = !on;
        if (!on) {
            stop();
            // Свой TorrServer больше не нужен — освобождаем память устройства.
            // Зовём всегда, даже если сейчас работает чужой: остановка заодно
            // снимает автозапуск, иначе следующий запуск приложения поднял бы
            // встроенный сервер при выключенном переключателе
            act('stop');
            return;
        }
        try { deviceTorrServerBridge().checkUpdate(); } catch (e) { }
        wasRunning = null;
        // Установлен, но не работает — запускаем сами; при старте приложения это
        // уже сделал автозапуск (TorrServerManager.autostartIfNeeded)
        if (WebOSTorrServer.enabled()) {
            // webOS: и при включении, и при старте приложения (автозапуска, как
            // у Android, нет — TorrServer поднимает init.d при включении ТВ)
            // зовём start() всегда, когда статус придёт: он сам смотрит, кто на
            // 8090 — свой (ничего), чужой, например torrserv.matrix.app
            // (вопрос, заменить ли встроенным), никто (запуск). Раньше по
            // «установлен и не работает» встроенный запускался, не спросив
            setTimeout(function () {
                var s = readStatus();
                if (s && s.supported && s.installed && !s.downloading && !s.ask) act('start');
            }, atStartup ? 2500 : 1500);
        } else {
            // MonoServer установлен, но молчит — «start» откроет его приложение
            var st0 = readStatus();
            if (!atStartup && st0 && (st0.installed || st0.monoInstalled) && !st0.running) act('start');
        }
        start();
    }

    return { setup: setup, onToggle: onToggle, status: function () { return lastStatus; } };
})();

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setupDeviceTorrServerToggle);
else setupDeviceTorrServerToggle();
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', deviceTorrServerPanel.setup);
else deviceTorrServerPanel.setup();

// ==================== ПОИСК TORRSERVER В СЕТИ (mDNS) ====================
//
// TorrServer объявляет себя в локальной сети сервисом _torrserver._tcp (mDNS,
// по умолчанию включено). Искать умеет только Android-приложение
// (TorrServerDiscovery): у браузера доступа к mDNS нет — на остальных
// платформах кнопки не видно. Выбор сервера подставляет его адрес в поле и
// проверяет, как ручной ввод.
function setupTorrServerDiscovery() {
    var box = getEl('ts-discover');
    var btn = getEl('ts-discover-btn');
    var status = getEl('ts-discover-status');
    var list = getEl('ts-discover-list');
    if (!box || !btn || !window.AndroidJS || typeof AndroidJS.tsDiscoverStart !== 'function') return;
    var timer = null;

    // Под «TorrServer на этом устройстве» адрес фиксирован — искать нечего
    function syncVisibility() {
        box.hidden = isDeviceTorrServer();
    }
    syncVisibility();
    var deviceBox = getEl('ts-device-server');
    if (deviceBox) deviceBox.addEventListener('change', syncVisibility);

    function setStatus(text) {
        status.textContent = text;
        status.hidden = !text;
    }

    function render(st) {
        var servers = st.servers || [];
        list.innerHTML = '';
        for (var i = 0; i < servers.length; i++) {
            var s = servers[i];
            var item = document.createElement('button');
            item.className = 'btn';
            item.dataset.url = s.url;
            var meta = s.url.replace(/^http:\/\//, '') + (s.version ? ' · ' + s.version : '') + (s.self ? ' · это устройство' : '');
            item.innerHTML = escapeHtml(s.name || 'TorrServer') + '<span class="ts-discover-meta">' + escapeHtml(meta) + '</span>';
            list.appendChild(item);
        }
        if (st.error) setStatus(st.error);
        else if (st.discovering) setStatus(servers.length ? 'Ищу… найдено: ' + servers.length : 'Ищу TorrServer в сети…');
        else setStatus(servers.length ? 'Найдено: ' + servers.length + '. Выберите сервер' :
            'TorrServer в сети не найден. Он должен быть в той же сети, с включённым Bonjour (mDNS) в его настройках');
        btn.textContent = st.discovering ? 'Поиск…' : 'Найти TorrServer в сети';
    }

    function poll() {
        var st;
        try { st = JSON.parse(AndroidJS.tsDiscoverStatus()); } catch (e) { return; }
        render(st);
        if (!st.discovering && timer) { clearInterval(timer); timer = null; }
    }

    btn.addEventListener('click', function () {
        if (timer) return;
        try { AndroidJS.tsDiscoverStart(); } catch (e) { setStatus('Поиск недоступен'); return; }
        list.innerHTML = '';
        setStatus('Ищу TorrServer в сети…');
        btn.textContent = 'Поиск…';
        // Первый опрос — после того как приложение начнёт поиск: иначе прочли
        // бы прошлое «поиск закончен» и сразу остановились
        setTimeout(function () { poll(); timer = setInterval(poll, 700); }, 400);
    });

    list.addEventListener('click', function (e) {
        var item = e.target.closest ? e.target.closest('button[data-url]') : null;
        if (!item) return;
        var urlInput = getEl('torrserver-url');
        if (!urlInput || urlInput.disabled) return;
        urlInput.value = item.dataset.url;
        syncHttpsToggle();
        setStatus('Выбран ' + item.dataset.url);
        checkServer(true);
    });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setupTorrServerDiscovery);
else setupTorrServerDiscovery();

window.isLocalTorrServer = isLocalTorrServer;

async function loadClientConfig() {
    try {
        var savedClientId = localStorage.getItem('clientId');
        var url = SERVER_URL + '/api/client/config' + (savedClientId ? '?clientId=' + encodeURIComponent(savedClientId) : '');
        var response = await bgFetch(url);   // через фоновый поток
        if (response.ok) {
            var data = await response.json();
            AppState.clientId = data.clientId;
            // Берём clientId сервера, только если за время запроса его никто не
            // поменял: сервер выдаёт новый, когда своего у устройства нет. Иначе
            // ответ на запрос, ушедший ещё со старым clientId, перетирал бы
            // смену аккаунта (account.js), сделанную в эту же секунду.
            var currentClientId = localStorage.getItem('clientId');
            if (currentClientId === savedClientId && currentClientId !== data.clientId) localStorage.setItem('clientId', data.clientId);
            // Свой TorrServer на устройстве — серверные настройки не трогают поля
            if (isLocalTorrServer()) {
                applyTorrServerConfig(readLocalTorrServerConfig());
            } else if (data.config) {
                applyTorrServerConfig({
                    url: data.config.url,
                    authEnabled: data.config.authEnabled,
                    login: data.config.login,
                    password: data.config.hasPassword ? data.config.password : ''
                });
            }
            return data;
        }
    } catch (error) { console.error('Ошибка загрузки конфигурации:', error); }
    return null;
}

async function saveClientConfig() {
    // Свой TorrServer — только на устройстве, общие настройки не трогаем
    if (isLocalTorrServer()) {
        try { localStorage.setItem(TS_LOCAL_CONFIG, JSON.stringify(torrServerFieldsConfig())); } catch (e) { }
        return true;
    }
    var config = {
        url: torrServerUrlFromField(),
        authEnabled: getEl('auth-checkbox').checked,
        login: getEl('auth-login').value.trim(),
        clientId: localStorage.getItem('clientId')
    };
    var password = getEl('auth-password').value.trim();
    if (password) config.password = password;
    try {
        var response = await bgFetch(SERVER_URL + '/api/client/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config) });
        if (response.ok) return true;
    } catch (error) { console.error('Ошибка сохранения конфигурации:', error); }
    return false;
}

/**
 * Прогрев раздачи под пробу файла.
 *
 * Первое обращение ffprobe к /play/<hash>/<fileId> приходится на холодную
 * раздачу: TorrServer ещё ищет пиров и тянет голову файла, поэтому проба на
 * сервере упирается в таймаут (services/probe.js из-за этого делает повтор).
 * На экране деталей человек всё равно несколько секунд читает описание — за
 * это время TorrServer успевает поднять куски, и к нажатию «Играть» проба
 * проходит сразу.
 *
 * Греем ровно тот файл, который запустит кнопка: непросмотренная раздача —
 * первый, с таймкодом — серию из «Продолжить». Отсюда и место вызова: после
 * addProgressToDetail, когда таймкоды уже загружены и dataset кнопки проставлен.
 *
 * Повторы отсекает сам preloadTorrents (player.js), общий для всех вызовов.
 */
function preloadDetailFile(hash, fileId) {
    if (!hash || !fileId) return;
    // Только потоку через HLS сервера (usesServerHlsPlayback, player.js):
    // Android и Apple отдают ссылку своему плееру, webOS, Tizen, VIDAA 9.5+ и
    // gst играют файл напрямую с TorrServer — пробы ffprobe там нет, и прогрев
    // под неё только держал бы раздачу работающей и тратил память TorrServer.
    // torrents.js грузится раньше player.js, где объявлены обе функции
    if (typeof usesServerHlsPlayback !== 'function' || !usesServerHlsPlayback()) return;
    if (typeof preloadTorrents !== 'function') return;
    // Таймкоды грузятся асинхронно, и за это время человек мог уйти на другую
    // карточку: греть раздачу, которой уже нет на экране, незачем.
    if (AppState.currentScreen !== 'detail') return;
    var openItem = AppState.currentDetailItem;
    if (!openItem || String(openItem.hash || '').toLowerCase() !== String(hash).toLowerCase()) return;
    preloadTorrents(hash, fileId);
}

/**
 * Какая раздача сейчас открыта в карточке (hash в нижнем регистре).
 *
 * Карточка торрента одна на все раздачи, а её данные — прогресс просмотра,
 * детали TMDB — приходят асинхронно. Открыл одну раздачу, сразу другую — и
 * ответ по первой, пришедший позже, ложился на вторую: «Продолжить» запускал
 * старую раздачу, «Открыть карточку» вёл в чужой фильм. Каждый, кто пишет в
 * карточку после await, сверяется с этой меткой (isOpenTorrentDetail).
 */
var openTorrentDetailHash = '';

function isOpenTorrentDetail(torrent) {
    return !!(torrent && torrent.hash) &&
        String(torrent.hash).toLowerCase() === openTorrentDetailHash;
}
window.isOpenTorrentDetail = isOpenTorrentDetail;

async function addProgressToDetail(torrent, preloadedFiles) {
    if (!torrent || !torrent.hash) return null;
    var btn = getEl('detail-progress-btn');
    if (!btn) return null;
    var oldProgressBlocks = document.querySelectorAll('#detail-progress');
    for (var i = 0; i < oldProgressBlocks.length; i++) oldProgressBlocks[i].remove();
    if (!btn.dataset.bound) {
        btn.dataset.bound = '1';
        btn.addEventListener('click', async function (e) {
            e.stopPropagation();
            var hash = btn.dataset.hash || '';
            var fileId = parseInt(btn.dataset.fileId || '1', 10) || 1;
            var timecode = parseInt(btn.dataset.timecode || '0', 10) || 0;
            var episodeIndex = parseInt(btn.dataset.episodeIndex || '0', 10) || 0;
            // Раньше здесь был немой return: с выключенным TorrServer нажатие
            // «Играть» просто ничего не делало, и понять почему было нельзя.
            // ensureTorrserverOnline сам объясняет причину баннером.
            if (!hash) {
                if (typeof window.showErrorBanner === 'function') window.showErrorBanner('Не удалось начать воспроизведение', 'У раздачи нет hash');
                return;
            }
            if (!(await ensureTorrserverOnline())) return;
            var playUrl = AppState.currentTorrserverUrl + '/play/' + hash + '/' + fileId;
            getEl('playback-overlay').classList.add('active');
            var detailView = getEl('detail-view');
            if (detailView) detailView.style.pointerEvents = 'none';
            // «▶ Играть» — первая серия, выбранная по сути вручную: прогресс
            // серий после неё стирается (player.js). «Продолжить» и
            // «Следующая серия» (has-progress) идут по месту просмотра — их не трогаем
            var resumeSubtitles = btn.classList.contains('has-progress');
            if (!resumeSubtitles && typeof window.prepareSeriesRewatch === 'function') {
                await window.prepareSeriesRewatch(detailTorrentFor(hash), null, fileId);
            }
            startHLSPlayback(playUrl, timecode, false, episodeIndex, undefined, undefined, resumeSubtitles).finally(function () {
                getEl('playback-overlay').classList.remove('active');
                if (detailView) detailView.style.pointerEvents = 'auto';
            });
        });
    }
    // Кнопку показываем только готовой — с подписью и данными этой раздачи.
    // Раньше она появлялась сразу, со всем, что осталось от прошлой карточки
    // («Продолжить» чужой серии), и быстрое нажатие запускало старую раздачу.
    var showButton = function () {
        btn.classList.remove('hidden');
        btn.style.removeProperty('display');
        var extra = getEl('catalog-detail-extra');
        if (extra) {
            extra.classList.remove('hidden');
            extra.style.removeProperty('display');
        }
    };

    // === Передаём файлы, чтобы loadProgressForTorrent не запрашивал повторно ===
    var progress = await loadProgressForTorrent(torrent, preloadedFiles);
    // Пока ждали, открыли другую раздачу — её кнопку не трогаем
    if (!isOpenTorrentDetail(torrent)) return null;
    btn.dataset.hash = torrent.hash;
    btn.dataset.fileId = '1';
    btn.dataset.timecode = '0';
    btn.dataset.episodeIndex = '0';
    btn.classList.remove('has-progress');
    if (!progress || !(progress.timecode > 0)) {
        btn.innerHTML = '<span class="btn-label">▶ Играть</span>';
        showButton();
        return null;
    }
    var fileId = parseInt(progress.fileId, 10) || 1;
    var timecode = progress.timecode;
    var episodeIndex = progress.episodeIndex || 0;
    var percent = progress.duration > 0 ? (timecode / progress.duration) * 100 : 0;
    var remaining = 100 - percent;
    var isNextFile = false;
    if (remaining <= 5) {
        var videoFiles = getVideoFilesFromTorrent(torrent);
        var nextFile = videoFiles.length ? videoFiles[episodeIndex + 1] : null;
        if (nextFile) {
            fileId = nextFile.id || (fileId + 1);
            timecode = 0;
            episodeIndex = episodeIndex + 1;
            isNextFile = true;
        } else if (progress.isSeries && episodeIndex + 1 < (progress.totalEpisodes || 0)) {
            fileId = fileId + 1;
            timecode = 0;
            episodeIndex = episodeIndex + 1;
            isNextFile = true;
        } else {
            // Досмотрен последний файл раздачи: следующей серии нет, а
            // «Продолжить» с подписью «44:10 / 45:00» запускал его же с начала.
            // Кнопка — обычная «Играть» (первый файл), dataset уже такой
            btn.innerHTML = '<span class="btn-label">▶ Играть</span>';
            showButton();
            return null;
        }
    }
    btn.dataset.fileId = String(fileId);
    btn.dataset.timecode = String(timecode);
    btn.dataset.episodeIndex = String(episodeIndex);
    btn.classList.add('has-progress');
    var timeStr = formatTime(progress.timecode);
    var totalStr = progress.duration ? formatTime(progress.duration) : '??:??';
    var hint = '';
    if (isNextFile) {
        hint = 'Серия ' + (episodeIndex + 1);
    } else {
        hint = timeStr + ' / ' + totalStr;
        if (progress.isSeries) hint = 'Серия ' + (episodeIndex + 1) + ' · ' + hint;
    }
    btn.innerHTML =
        '<span class="btn-label">▶ Продолжить</span>' +
        '<span class="btn-hint">' + hint + '</span>';
    showButton();
    return fileId;
}

/**
 * Сколько ждём /echo, прежде чем считать TorrServer лежащим.
 *
 * Проба уходит по локальной сети и у живого сервера отвечает мгновенно, а у
 * мёртвого адреса fetch без ограничения висит до системного таймаута TCP.
 * Это не абстрактная проблема: на checkServer завязан ensureTorrserverOnline,
 * то есть каждое нажатие «играть» при выключенном сервере зависало вместе с ним.
 */
var TORRSERVER_PROBE_TIMEOUT_MS = 8000;

/**
 * MonoServer ли за адресом TorrServer, и что он умеет: ответ GET /api/info
 * ({name:'MonoServer', version, features, user}) или null — обычный TorrServer.
 * /api/info спрашиваем, только если /echo назвал MonoServer («MatriX.136
 * (MonoServer 1.0.26)») или прислал заголовок X-MonoServer: у TorrServer
 * такого адреса нет, и лишний 404 на каждую проверку ни к чему.
 */
async function detectMonoServer(baseUrl, headers, echoResponse) {
    var hint = '';
    try { hint = echoResponse.headers.get('X-MonoServer') || ''; } catch (e) { }
    if (!hint) {
        try { hint = /MonoServer/.test(await echoResponse.text()) ? 'echo' : ''; } catch (e) { }
    }
    if (!hint) return null;
    var probe = new AbortController();
    var timer = setTimeout(function () { probe.abort(); }, 4000);
    try {
        var r = await bgFetch(baseUrl + '/api/info', { method: 'GET', headers: headers, signal: probe.signal });
        if (!r.ok) return null;
        var info = await r.json();
        return info && info.name === 'MonoServer' ? info : null;
    } catch (e) {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

/** MonoServer хранит у торрента tmdb_id и seasons — название не разбираем и не кодируем */
function monoServerTorrentMeta() {
    var info = AppState.monoServer;
    return !!(info && info.features && info.features.indexOf('torrent_meta') !== -1);
}
window.monoServerTorrentMeta = monoServerTorrentMeta;

/** MonoServer 2.0.3+: ?preload греет с доли файла (&pos=), «Продолжить» с таймкода */
function monoServerPreloadPos() {
    var info = AppState.monoServer;
    return !!(info && info.features && info.features.indexOf('preload_pos') !== -1);
}
window.monoServerPreloadPos = monoServerPreloadPos;

// Метка в названии торрента, добавленного из TorrStream в MonoServer: её видно
// в других клиентах и в веб-интерфейсе сервера, а TorrStream её снимает
var MONOSERVER_TITLE_TAG = '[TorrStream]';

/**
 * Список с сервера — к виду, который читает весь фронтенд: у MonoServer
 * tmdb_id → tmdbId (его первым смотрят карточка, плеер, предзагрузка),
 * seasons остаются массивом; метку [TorrStream] из названия убираем.
 * У TorrServer этих полей нет — для него id и сезоны и дальше берутся
 * из названия («[603] Матрица [сезон 1-3]»).
 */
function normalizeServerTorrents(list) {
    if (!Array.isArray(list)) return [];
    for (var i = 0; i < list.length; i++) {
        var t = list[i];
        if (!t) continue;
        if (t.tmdb_id && !t.tmdbId) t.tmdbId = String(t.tmdb_id);
        // id TMDB без типа не найти: category у таких торрентов — тип, который
        // TorrStream сам прислал при добавлении (movie / tv)
        if (t.tmdb_id && !t.media_type && (t.category === 'tv' || t.category === 'movie')) t.media_type = t.category;
        if (!Array.isArray(t.seasons)) delete t.seasons;
        var title = String(t.title || '');
        if (title.indexOf(MONOSERVER_TITLE_TAG) === 0) t.title = title.slice(MONOSERVER_TITLE_TAG.length).trim();
    }
    return list;
}

/**
 * Сезоны раздачи: у MonoServer — поле seasons, у TorrServer (и у старых
 * торрентов MonoServer без полей) — из названия. parse — свой разборщик
 * названия, если обычного extractSeasonsFromTitle мало
 */
function getTorrentSeasons(torrent, parse) {
    if (torrent && Array.isArray(torrent.seasons) && torrent.seasons.length) {
        return torrent.seasons.filter(function (n) { return typeof n === 'number' && n >= 0; })
            .sort(function (a, b) { return a - b; });
    }
    var title = String((torrent && torrent.title) || '');
    return parse ? parse(title) : extractSeasonsFromTitle(title);
}
window.getTorrentSeasons = getTorrentSeasons;

/**
 * Номер последней проверки, её промис и проба /echo. checkServer() зовут на
 * каждый ввод символа в поле адреса (debouncedCheck в app.js), на смену
 * логина/пароля, при старте — проверки идут внахлёст. Новая обрывает пробу
 * прежней: та отвечает уже не за текущий адрес, и её «Сервер недоступен» или
 * «доступен» затёр бы статус свежей. Оборванная проверка возвращает результат
 * последней — её ждущим (loadTorrents, ensureTorrserverOnline) важен он.
 */
var checkServerSeq = 0;
var checkServerLatest = null;
var checkServerProbe = null;

function checkServer(shouldLoadTorrents = true) {
    var seq = ++checkServerSeq;
    if (checkServerProbe) { try { checkServerProbe.abort(); } catch (e) { } checkServerProbe = null; }
    checkServerLatest = checkServerRun(shouldLoadTorrents, function () { return seq !== checkServerSeq; });
    return checkServerLatest;
}

async function checkServerRun(shouldLoadTorrents, stale) {
    var urlInput = getEl('torrserver-url');
    var statusIndicator = getEl('status-indicator');
    var statusText = getEl('status-text');
    var authCheckbox = getEl('auth-checkbox');
    var authLogin = getEl('auth-login');
    var authPassword = getEl('auth-password');
    // Без протокола — подставляем; в поле пишем только когда его не редактируют,
    // иначе протокол появлялся бы посреди набора адреса
    var url = normalizeTorrServerUrl(urlInput.value);
    if (url && document.activeElement !== urlInput && urlInput.value.trim() !== url) {
        urlInput.value = url;
        syncHttpsToggle();
    }
    if (!url) { statusIndicator.className = 'status-indicator status-offline'; statusText.textContent = 'Введите адрес сервера'; return false; }
    statusIndicator.className = 'status-indicator status-checking'; statusText.textContent = 'Проверка...';
    try {
        var testUrl = url.endsWith('/') ? url.slice(0, -1) : url;
        var headers = getAuthHeaders();
        if (authCheckbox && authCheckbox.checked) {
            var login = authLogin ? authLogin.value.trim() : '';
            var password = authPassword ? authPassword.value : '';
            if (login && password) headers['Authorization'] = 'Basic ' + btoa(login + ':' + password);
        }
        var probe = new AbortController();
        checkServerProbe = probe;
        var probeTimer = setTimeout(function () { probe.abort(); }, TORRSERVER_PROBE_TIMEOUT_MS);
        var response;
        try {
            // Через фоновый поток; text() и заголовки ответа читает detectMonoServer
            response = await bgFetch(testUrl + '/echo', { method: 'GET', headers: headers, signal: probe.signal, bgMode: 'text' });
        } finally {
            clearTimeout(probeTimer);
            if (checkServerProbe === probe) checkServerProbe = null;
        }
        // Пока ждали ответ, началась новая проверка — статус выставит она
        if (stale()) return checkServerLatest;
        if (response.ok) {
            //var text = await response.text();
            //if (text.includes('MatriX.')) {
                statusIndicator.className = 'status-indicator status-online'; statusText.textContent = 'Сервер доступен ✓';
                AppState.currentTorrserverUrl = testUrl; AppState.serverOnline = true;
                // До loadTorrents: список и добавление торрентов зависят от того, MonoServer ли это
                AppState.monoServer = await detectMonoServer(testUrl, headers, response);
                if (authCheckbox && authCheckbox.checked) { AppState.authEnabled = true; AppState.authLogin = authLogin ? authLogin.value.trim() : ''; AppState.authPassword = authPassword ? authPassword.value : ''; }
                else AppState.authEnabled = false;
                await saveClientConfig();
                if (shouldLoadTorrents) await loadTorrents(true);
                return true;
            //}
        }
        throw new Error('Сервер не отвечает');
    } catch (error) {
        // Оборванная новой проверкой проба — не ошибка этого сервера
        if (stale()) return checkServerLatest;
        console.error('Ошибка проверки сервера:', error);
        statusIndicator.className = 'status-indicator status-offline'; statusText.textContent = 'Сервер недоступен ✗'; AppState.serverOnline = false; AppState.monoServer = null; return false;
    }
}

async function loadTorrents(silent = false) {
    if (AppState.torrentsLoading) {
        return false;
    }

    AppState.torrentsLoading = true;

    var torrentsGrid = getEl('torrents-grid');

    try {
        if (!AppState.serverOnline) {
            var checked = await checkServer(false);

            if (!checked) {
                if (!silent) {
                    alert('Сначала подключитесь к серверу');
                    getEl('config-screen').style.display = 'flex';
                    getEl('torrserver-section').style.display = 'none';
                    // Настройки открыты не пользователем, а из-за недоступного
                    // сервера — «назад» вернёт туда, откуда их вызвали (стек, nav.js)
                    if (window.Nav) Nav.push('config', { key: 'config' });
                    AppState.currentScreen = 'config';
                }

                return false;
            }
        }

        if (!silent) {
            showLoading('Загрузка торрентов...');

            if (torrentsGrid) {
                torrentsGrid.innerHTML =
                    '<div style="grid-column: 1 / -1; text-align: center; padding: 40px;">Загрузка...</div>';
            }
        }

        var response = await torrServerFetch('/torrents', {
            method: 'POST',
            body: JSON.stringify({ action: 'list' })
        });

        if (!response.ok) {
            throw new Error('Ошибка загрузки: HTTP ' + response.status);
        }

        var data = await response.json();

        AppState.torrents = normalizeServerTorrents(data);

        // Список был успешно загружен
        AppState.torrentsLoaded = true;

        // Главная (home.js) открывается раньше, чем приходит ответ TorrServer.
        // Список торрентов прогреваем в скрытом #content-torrents, но экран и
        // фокус у главной не отбираем — иначе витрина мигала бы на торренты.
        var homeActive = !!(window.HomeScreen && window.HomeScreen.isActive());

        // То же самое для открытых настроек — и по куда более частому поводу.
        // checkServer() зовётся из app.js на КАЖДЫЙ ввод символа в поле адреса
        // (debouncedCheck) и на смену логина/пароля, а отсюда каждый удачный
        // ответ уводил на «Мои торренты». То есть выкидывало ровно в тот момент,
        // когда человек правит настройки. Список прогреваем, экран не трогаем.
        var configScreen = getEl('config-screen');
        var configOpen = !!(configScreen &&
            configScreen.style.display !== 'none' &&
            !configScreen.classList.contains('hidden'));

        var keepScreen = homeActive || configOpen;

        // Подменять видимые экраны можно только когда мы никому не мешаем
        if (!keepScreen) {
            if (configScreen) configScreen.style.display = 'none';
            getEl('torrserver-section').style.display = 'block';
            AppState.currentScreen = 'torrents';
            AppState.inSearch = 'torrents';
        }

        renderTorrents();

        // ВАЖНО:
        // Не пытаемся фокусировать карточку торрента, если список пустой
        if (
            !keepScreen &&
            AppState.currentScreen === 'torrents' &&
            AppState.torrents.length > 0 &&
            !document.querySelector('.torrent-card.focused')
        ) {
            setTimeout(function () {
                if (typeof window.focusFirstTorrentCard === 'function') {
                    window.focusFirstTorrentCard();
                }
            }, 80);
        }

        return true;
    } catch (error) {
        console.error('Ошибка загрузки торрентов:', error);

        // Чтобы focus-логика не долбила запросы при ошибке,
        // считаем попытку загрузки завершённой
        AppState.torrentsLoaded = true;

        if (!silent && torrentsGrid) {
            torrentsGrid.innerHTML =
                '<div style="grid-column: 1 / -1; text-align: center; padding: 60px 20px;">' +
                '<div style="font-size: 16px; color: #ff6a6a;">Ошибка: ' + error.message + '</div>' +
                '<button class="btn" style="margin-top: 20px;" onclick="loadTorrents()">Попробовать снова</button>' +
                '</div>';
        }

        return false;
    } finally {
        AppState.torrentsLoading = false;

        if (!silent) {
            hideLoading();
        }
    }
}

var lastTorrentsRefreshAt = 0;

async function refreshTorrents(showLoadingFlag = true) {
    var now = Date.now();

    // Защита от спама одинаковыми refreshTorrents()
    if (now - lastTorrentsRefreshAt < 700) {
        return false;
    }

    lastTorrentsRefreshAt = now;

    if (typeof torrentProgressCache !== 'undefined') torrentProgressCache.clear();

    return await loadTorrents(!showLoadingFlag);
}

window.refreshTorrents = refreshTorrents;

/**
 * Тихая сверка списка с TorrServer — по кнопке «Мои торренты».
 *
 * Список грузится один раз за сессию, а торрент мог добавиться в обход этого
 * экрана: стрелкой в поиске, из карточки, с другого устройства. Перерисовываем
 * только если состав действительно поменялся — иначе каждое нажатие вкладки
 * заново тянуло бы постеры и сбрасывало прокрутку. Фокус после перерисовки
 * ставит сам renderTorrents — на первую карточку.
 */
function torrentsSignature(list) {
    var parts = [];
    for (var i = 0; i < list.length; i++) {
        parts.push((list[i].hash || '') + '|' + (list[i].title || ''));
    }
    return parts.join(',');
}

async function syncTorrentsList() {
    if (AppState.torrentsLoading || !AppState.torrentsLoaded) return false;
    try {
        var response = await torrServerFetch('/torrents', { method: 'POST', body: JSON.stringify({ action: 'list' }) });
        if (!response.ok) return false;
        var data = await response.json();
        var list = normalizeServerTorrents(data);
        if (torrentsSignature(list) === torrentsSignature(AppState.torrents || [])) return false;

        AppState.torrents = list;
        renderTorrents();
        if (typeof invalidateFocusCache === 'function') invalidateFocusCache();

        return true;
    } catch (e) {
        console.warn('⚠️ Сверка списка торрентов не удалась:', e);
        return false;
    }
}

window.syncTorrentsList = syncTorrentsList;

// ==================== ВСПОМОГАТЕЛЬНАЯ: экранирование для атрибутов ====================
function escapeAttr(value) {
    if (!value) return '';
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

// ==================== RENDER TORRENTS (оптимизированная версия) ====================
function renderTorrents() {
    var torrentsGrid = getEl('torrents-grid');
    if (!torrentsGrid) return;

    // 1. Полная очистка перед рендером
    torrentsGrid.innerHTML = '';
    // Прогресс просмотра приходит одним батчем и лежит в torrentProgressCache.
    // Раньше здесь чистился progressCache — кэш старого, поштучного пути, куда
    // после его удаления вообще никто не писал, а настоящий оставался
    // нетронутым: карточка после выхода из плеера показывала таймкод
    // минутной давности.
    torrentProgressCache.clear();

    // 2. Пустой список
    if (AppState.torrents.length === 0) {
        torrentsGrid.innerHTML =
            '<div style="grid-column: 1 / -1; text-align: center; padding: 60px 20px;">' +
            '<div style="font-size: 18px; color: #aaa; margin-bottom: 10px;">Нет торрентов</div>' +
            '<div style="font-size: 14px; color: #666;">Используйте поиск выше, чтобы найти и добавить торренты</div>' +
            '</div>';
        return;
    }

    // 3. Защита от гонки: запоминаем, какой экран рендерим
    var currentScreenSnapshot = AppState.currentScreen;

    // 4. Чанкирование: 8 карточек за один кадр (60 FPS)
    var CHUNK_SIZE = 8;
    var index = 0;

    function renderChunk() {
        // Если пользователь ушёл с экрана торрентов — прерываем рендер
        if (AppState.currentScreen !== currentScreenSnapshot) return;

        var fragment = document.createDocumentFragment();
        var end = Math.min(index + CHUNK_SIZE, AppState.torrents.length);

        for (; index < end; index++) {
            var torrent = AppState.torrents[index];
            var card = createTorrentCard(torrent);
            if (card) fragment.appendChild(card);
        }

        torrentsGrid.appendChild(fragment);

        if (index < AppState.torrents.length) {
            // Отдаём управление браузеру для отрисовки кадра
            requestAnimationFrame(renderChunk);
        } else {
            // Все карточки отрендерены — восстанавливаем фокус
            if (AppState.currentScreen === 'torrents' &&
                !document.querySelector('.torrent-card.focused')) {
                setTimeout(function () {
                    if (typeof window.focusFirstTorrentCard === 'function') {
                        window.focusFirstTorrentCard();
                    }
                }, 80);
            }
        }
    }

    requestAnimationFrame(renderChunk);
}

// ==================== МЕТА ТОРРЕНТА ИЗ torrent.data ====================
// Разбор torrent.data кэшируем по хешу: JSON.parse на каждую карточку заметен на ТВ.
// Кэш сбрасывается сам, когда сервер прислал новый data (source !== torrent.data).
// Бросает исключение на битом JSON — вызывающий оборачивает в try/catch.
function getTorrentCardMeta(torrent) {
    var cacheKey = String(torrent.hash || '');
    var cachedMeta = cacheKey ? torrentCardMetaCache.get(cacheKey) : null;

    if (!cachedMeta || cachedMeta.source !== torrent.data) {
        var data = JSON.parse(torrent.data);
        cachedMeta = {
            source: torrent.data,
            isTv: !!(data.TorrServer && data.TorrServer.Files && data.TorrServer.Files.length > 1),
            poster: data.movie ? (data.movie.img || (data.movie.poster_path ? 'https://image.tmdb.org/t/p/w342' + data.movie.poster_path : '')) : ''
        };
        if (cacheKey) torrentCardMetaCache.set(cacheKey, cachedMeta);
    }

    return cachedMeta;
}

/**
 * Тип торрента: 'tv' или 'movie'. Это ровно то, что карточка показывает в бейдже
 * («Сериал» / «Фильм»).
 *
 * Одна и та же функция используется и для бейджа, и для выбора movie/tv в запросах
 * к TMDB (loadAllTmdbDataForTorrent). Раньше detail определял тип заново и мог
 * разойтись с карточкой: на карточке «Сериал», а данные грузились как о фильме —
 * например когда у торрента category = movie, а файлов в раздаче несколько.
 *
 * Признаки, по порядку:
 *   1. больше одного файла в раздаче (file_stats, иначе TorrServer.Files) — сериал;
 *   2. category самого торрента (tv / сериал / serial / series).
 */
function getTorrentMediaTypeFromCard(torrent) {
    if (!torrent) return 'movie';

    var isTv = false;

    try {
        if (torrent.file_stats && Array.isArray(torrent.file_stats) && torrent.file_stats.length > 0) {
            isTv = torrent.file_stats.length > 1;
        } else if (torrent.data) {
            isTv = getTorrentCardMeta(torrent).isTv;
        }
    } catch (e) { }

    if (isTv) return 'tv';

    var category = String(torrent.category || '').toLowerCase();
    if (category.indexOf('tv') !== -1 ||
        category.indexOf('сериал') !== -1 ||
        category.indexOf('serial') !== -1 ||
        category.indexOf('series') !== -1) {
        return 'tv';
    }

    return 'movie';
}

window.getTorrentMediaTypeFromCard = getTorrentMediaTypeFromCard;

// ==================== СОЗДАНИЕ ОДНОЙ КАРТОЧКИ ====================
function createTorrentCard(torrent) {
    var poster = '';
    var title = torrent.title || 'Без названия';

    // Постер из torrent.data — только когда file_stats нет (как было раньше),
    // иначе берём уже готовый torrent.poster
    try {
        var hasFileStats = torrent.file_stats && Array.isArray(torrent.file_stats) && torrent.file_stats.length > 0;
        if (!hasFileStats && torrent.data) poster = getTorrentCardMeta(torrent).poster;
    } catch (e) { }

    if (!poster && torrent.poster) poster = torrent.poster;

    // Тип — общей функцией с detail, чтобы бейдж и запросы TMDB не расходились
    var cardMediaType = getTorrentMediaTypeFromCard(torrent);

    // Статус: идёт просмотр или размер раздачи — в строке под названием, как
    // год и оценка у сетки категории («5.68 GB · Сериал»); «Идет просмотр»
    // встаёт на место размера (markTorrentStopped меняет их местами обратно).
    // На постере ничего поверх: полосы с полупрозрачной подложкой больше нет.
    var isPlaying = torrent.stat_string === 'Torrent working';
    var statusHtml = isPlaying
        ? '<span class="torrent-playing">Идет просмотр</span>'
        : '<span class="torrent-size">' + escapeHtml(formatBytes(torrent.torrent_size)) + '</span>';

    // Безопасный постер: экранируем URL для атрибута src
    var posterHtml;
    if (poster) {
        var safePoster = escapeAttr(poster);
        posterHtml = '<img src="' + safePoster + '" loading="lazy" decoding="async" ' +
            'onerror="this.parentElement.innerHTML=\'<div class=no-poster>Нет постера</div>\'">';
    } else {
        posterHtml = '<div class="no-poster">Нет постера</div>';
    }

    // Создаём карточку через createElement (безопаснее innerHTML для структуры)
    var card = document.createElement('div');
    card.className = 'torrent-card card-modern';
    card.dataset.hash = torrent.hash;
    // Тот же тип, что в бейдже — чтобы его было видно в DOM и можно было брать снаружи
    card.dataset.mediaType = cardMediaType;

    // Long-press удаление
    //attachTorrentDeleteLongPress(card, torrent);

    card.innerHTML =
        '<div class="torrent-poster">' + posterHtml + '</div>' +
        '<div class="torrent-info">' +
        '<div class="torrent-title marquee-text"><span>' + escapeHtml(title) + '</span></div>' +
        '<div class="catalog-card-sub">' + statusHtml +
        '<span class="catalog-sub-dot">·</span>' +
        '<span class="catalog-sub-type">' + (cardMediaType === 'tv' ? 'Сериал' : 'Фильм') + '</span></div>' +
        '</div>';

    return card;
}

// ==================== ДЕЛЕГИРОВАНИЕ СОБЫТИЙ (один раз при инициализации) ====================
function setupTorrentGridDelegation() {
    var torrentsGrid = getEl('torrents-grid');
    if (!torrentsGrid || torrentsGrid._delegationBound) return;

    torrentsGrid._delegationBound = true;

    // Новое делегирование long-press удаления
    setupTorrentLongPressDelegation(torrentsGrid);

    torrentsGrid.addEventListener('click', function (e) {
        var card = e.target.closest('.torrent-card');
        if (card && card.dataset.hash) {
            var torrent = AppState.torrents.find(function (t) {
                return t.hash === card.dataset.hash;
            });
            if (torrent) showDetail(torrent);
        }
    });
}

window.setupTorrentGridDelegation = setupTorrentGridDelegation;

function showDetailByHash(hash) {
    if (!hash) return false;
    var hashLower = hash.toLowerCase();
    var torrent = AppState.torrents.find(t => t.hash && t.hash.toLowerCase() === hashLower);
    if (torrent) { showDetail(torrent); return true; }
    return false;
}

function hideCatalogDetailExtra() {
    var ids = [
        'catalog-detail-extra', 'detail-subtitle', 'catalog-detail-backdrop',
        'catalog-detail-meta', 'catalog-detail-overview',
        'catalog-detail-trailers-wrap', 'catalog-detail-trailers',
        'catalog-detail-screenshots-wrap', 'catalog-detail-screenshots'
    ];

    ids.forEach(function (id) {
        var el = getEl(id);
        if (el) {
            if (id === 'catalog-detail-backdrop') {
                el.style.backgroundImage = '';
            } else if (id === 'catalog-detail-meta' || id === 'catalog-detail-trailers' || id === 'catalog-detail-screenshots') {
                el.innerHTML = '';
            } else if (id === 'detail-subtitle' || id === 'catalog-detail-overview') {
                el.textContent = '';
                el.style.display = 'none';
            }
            // Гарантированно скрываем
            el.classList.add('hidden');
        }
    });
}
window.hideCatalogDetailExtra = hideCatalogDetailExtra;

/**
 * JSON с нашего сервера — через фоновый поток (PosterPrefetch.json в
 * poster-prefetch.js): и запрос, и разбор ответа идут там, основному потоку
 * приходит готовый объект. Одинаковые запросы в пути склеиваются — заранее
 * запущенная догрузка (prefetchTorrentDetail) и открытие карточки ждут одного
 * ответа. Нет воркера — обычный fetch. Ответ или null, не отклоняется.
 */
function tsServerJson(path) {
    if (window.PosterPrefetch && typeof window.PosterPrefetch.json === 'function') {
        return window.PosterPrefetch.json(path);
    }
    return fetch(path).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
}

async function getTmdbDetailsWithCache(tmdbId, mediaType) {
    if (!tmdbId) return null;
    if (!mediaType) mediaType = 'movie';
    var path = '/api/tmdb/details?id=' + tmdbId + '&type=' + mediaType;
    if (window.getFromTmdbCache && window.saveToTmdbCache) {
        var cacheParams = { id: tmdbId, type: mediaType };
        var cachedData = window.getFromTmdbCache('details', cacheParams);
        if (cachedData) return cachedData;
        var data = await tsServerJson(path);
        if (data) window.saveToTmdbCache('details', cacheParams, data);
        return data || null;
    }
    if (!window.tmdbDetailsCache) window.tmdbDetailsCache = new LruCache(200, 24 * 60 * 60 * 1000);
    var cacheKey = tmdbId + '_' + mediaType;
    if (window.tmdbDetailsCache.has(cacheKey)) {
        var cached = window.tmdbDetailsCache.get(cacheKey);
        if (Date.now() - cached.timestamp < 24 * 60 * 60 * 1000) return cached.data;
    }
    var fresh = await tsServerJson(path);
    if (fresh) window.tmdbDetailsCache.set(cacheKey, { data: fresh, timestamp: Date.now() });
    return fresh || null;
}

/** Кадр фона раздачи — тот же адрес, что у карточки фильма (getTmdbImageUrl):
 *  один файл в HTTP-кэше на оба экрана, и его можно скачать заранее */
function torrentBackdropUrl(path) {
    if (!path) return null;
    path = String(path);
    if (path.indexOf('http') === 0) return path;
    if (window.getTmdbImageUrl) return window.getTmdbImageUrl(path, 'w1280');
    return getPrimaryImageBase() + 'w1280' + (path.charAt(0) === '/' ? path : '/' + path);
}
window.renderTorrentTitleLogo = renderTorrentTitleLogo;

// ==================== ЛОГОТИП НАЗВАНИЯ В КАРТОЧКЕ РАЗДАЧИ ====================
// Как в карточке фильма (renderCinemaLogo в catalog.js): вместо текста —
// логотип TMDB w500, тот же файл, что у баннера главной. Откуда адрес:
//   1. главная (HomeScreen.logoUrl) — она знает логотипы всего, что показывала,
//      и отдаёт адрес с зеркала, где файл уже скачан;
//   2. GET /api/tmdb/logo — через фоновый поток (tsServerJson).
// Пока логотип грузится, текст названия невидим (место держит); не пришёл за
// TORRENT_LOGO_WAIT_MS или его нет у TMDB — остаётся текст.
var TORRENT_LOGO_WAIT_MS = 1500;
var torrentLogoGen = 0;
var torrentLogoUrls = new LruCache(300, 24 * 60 * 60 * 1000);   // 'tv:94605' → адрес | ''

function torrentLogoUrl(tmdbId, mediaType) {
    var key = mediaType + ':' + tmdbId;
    if (torrentLogoUrls.has(key)) return Promise.resolve(torrentLogoUrls.get(key) || null);
    var url = null;
    if (window.HomeScreen && typeof window.HomeScreen.logoUrl === 'function') {
        try { url = window.HomeScreen.logoUrl({ id: Number(tmdbId) || tmdbId, media_type: mediaType }); } catch (e) { url = null; }
    }
    if (url) { torrentLogoUrls.set(key, url); return Promise.resolve(url); }
    return tsServerJson('/api/tmdb/logo?id=' + encodeURIComponent(tmdbId) + '&type=' + mediaType).then(function (d) {
        if (!d) return null;      // сбой или старый сервер без /api/tmdb/logo — не запоминаем
        var path = d.logo && d.logo.file_path;
        var u = (path && window.getTmdbImageUrl) ? window.getTmdbImageUrl(path, 'w500') : '';
        torrentLogoUrls.set(key, u);
        return u || null;
    });
}

function ensureTorrentTitleLogo() {
    var img = getEl('detail-title-logo');
    if (img) return img;
    var title = getEl('detail-title-text');
    if (!title || !title.parentNode) return null;
    img = document.createElement('img');
    img.id = 'detail-title-logo';
    img.className = 'detail-title-logo hidden';
    img.alt = '';
    img.decoding = 'async';
    title.parentNode.insertBefore(img, title);
    return img;
}

function resetTorrentTitleLogo() {
    torrentLogoGen++;
    var img = getEl('detail-title-logo');
    if (img) {
        img.onload = img.onerror = null;
        img.classList.add('hidden');
        if (img.getAttribute('src')) img.removeAttribute('src');
    }
    var title = getEl('detail-title-text');
    if (title) {
        title.classList.remove('detail-title-has-logo');
        title.style.visibility = '';
    }
}

/**
 * Придержать текст названия: id или тип ещё не известны (их уточняет воркер),
 * а показать текст и через мгновение сменить его логотипом — мелькание.
 * Не дождались за TORRENT_LOGO_WAIT_MS — текст возвращается сам.
 */
function holdTorrentTitleForLogo() {
    resetTorrentTitleLogo();
    var title = getEl('detail-title-text');
    if (!title) return;
    var mine = torrentLogoGen;
    title.style.visibility = 'hidden';
    setTimeout(function () {
        if (mine === torrentLogoGen) title.style.visibility = '';
    }, TORRENT_LOGO_WAIT_MS);
}
window.holdTorrentTitleForLogo = holdTorrentTitleForLogo;

/** Логотипа не будет (нет id) — вернуть текст, если его придержали */
function releaseTorrentTitleHold() {
    resetTorrentTitleLogo();
}
window.releaseTorrentTitleHold = releaseTorrentTitleHold;

function renderTorrentTitleLogo(torrent, tmdbId, mediaType) {
    // Тот же логотип уже стоит или грузится — второй вызов (сперва по известным
    // id и типу, потом по ответу воркера) ничего не перезапускает
    var key = mediaType + ':' + tmdbId;
    var cur = getEl('detail-title-logo');
    if (cur && cur._logoKey === key && cur._logoGen === torrentLogoGen) return;
    resetTorrentTitleLogo();
    var title = getEl('detail-title-text');
    var img = ensureTorrentTitleLogo();
    if (!title || !img) return;
    var mine = torrentLogoGen;
    img._logoKey = key;
    img._logoGen = mine;
    title.style.visibility = 'hidden';
    var timer = setTimeout(function () {
        if (mine === torrentLogoGen) title.style.visibility = '';
    }, TORRENT_LOGO_WAIT_MS);
    var giveUp = function () {
        clearTimeout(timer);
        if (mine === torrentLogoGen) title.style.visibility = '';
    };

    torrentLogoUrl(tmdbId, mediaType).then(function (url) {
        if (mine !== torrentLogoGen || !isOpenTorrentDetail(torrent)) return;
        if (!url) { giveUp(); img._logoKey = ''; return; }
        // Зеркало может не отдать файл — следующие зеркала того же пути
        var queue = (typeof window._detailBackdropQueue === 'function') ? window._detailBackdropQueue(url) : [url];
        var at = 0;
        var next = function () {
            if (mine !== torrentLogoGen) return;
            if (at >= queue.length) { giveUp(); return; }
            img.src = queue[at++];
        };
        img.onload = function () {
            if (mine !== torrentLogoGen) return;
            if (!img.naturalWidth) { next(); return; }
            clearTimeout(timer);
            img.alt = title.textContent || '';
            img.classList.remove('hidden');
            // Текст остаётся в DOM (его читают «Назад», плеер, озвучка) —
            // прячет его класс, а место занимает логотип
            title.classList.add('detail-title-has-logo');
            title.style.visibility = '';
        };
        img.onerror = next;
        next();
    });
}

// ==================== ЗАРАНЕЕ: КАРТОЧКА РАЗДАЧИ ====================
// Фокус постоял на раздаче в «Моих торрентах» — фоном готовим то, чего
// карточка раздачи (showDetail → loadAllTmdbDataForTorrent) иначе ждала бы
// по сети уже после нажатия OK:
//   • детали TMDB (getTmdbDetailsWithCache) — описание, мета, кадр фона;
//   • сезоны сериала (loadSeasonStills) — названия и кадры серий;
//   • сами картинки — кадр фона w1280 и превью серий w300 — в HTTP-кэш.
// Запросы JSON и картинки качает фоновый поток (poster-prefetch.js), ответы
// ложатся в те же кэши, что читает карточка. Основной поток только
// раскладывает готовые объекты.
//
// Тип и id — тем же путём, что ensureTorrentEpisodeMeta (без файлов раздачи:
// их список — отдельный запрос к TorrServer, его не трогаем). Ошиблись с
// сезоном — карточка запросит свой, лишним будет один маленький ответ.
var TORRENT_PREFETCH_DWELL_MS = 400;
var TORRENT_PREFETCH_SEASONS_MAX = 3;
var TORRENT_PREFETCH_STILLS_MAX = 16;
var torrentPrefetchTimer = null;
var torrentPrefetchDone = new LruCache(200, 30 * 60 * 1000);

function isTorrentsNavBusy() {
    if (window.navHold) return true;
    var mc = getEl('main-container');
    return !!(mc && typeof Animations !== 'undefined' && typeof Animations.isScrollTweening === 'function' &&
        Animations.isScrollTweening(mc));
}

function scheduleTorrentDetailPrefetch(card) {
    if (torrentPrefetchTimer) clearTimeout(torrentPrefetchTimer);
    torrentPrefetchTimer = setTimeout(function run() {
        torrentPrefetchTimer = null;
        if (!card.isConnected || !card.classList.contains('focused')) return;
        if (isTorrentsNavBusy()) { torrentPrefetchTimer = setTimeout(run, TORRENT_PREFETCH_DWELL_MS); return; }
        var hash = String(card.dataset.hash || '').toLowerCase();
        var list = (window.AppState && AppState.torrents) || [];
        for (var i = 0; i < list.length; i++) {
            if (list[i] && String(list[i].hash || '').toLowerCase() === hash) { prefetchTorrentDetail(list[i]); return; }
        }
    }, TORRENT_PREFETCH_DWELL_MS);
}
window.scheduleTorrentDetailPrefetch = scheduleTorrentDetailPrefetch;

function prefetchTorrentDetail(torrent) {
    var hash = torrent && torrent.hash ? String(torrent.hash).toLowerCase() : '';
    if (!hash || torrentPrefetchDone.has(hash)) return;

    var known = knownTorrentMeta.get(hash);
    var tmdbId = torrent.tmdbId || torrent.knownTmdbId || (known && known.id) || null;
    if (!tmdbId) {
        var idMatch = String(torrent.title || '').match(/\[(\d+)\]/);
        if (idMatch) tmdbId = idMatch[1];
    }
    if (!tmdbId) return;     // без id карточка тоже ничего не спросит у TMDB
    torrentPrefetchDone.set(hash, true);

    var cardType = getTorrentMediaTypeFromCard(torrent);
    var seasons = getTorrentSeasons(torrent);
    var isTv = cardType === 'tv' || torrent.media_type === 'tv' || (known && known.mediaType === 'tv');
    if (!isTv && !torrent.media_type && !(known && known.mediaType) && seasons.length) isTv = true;
    var mediaType = isTv ? 'tv' : (torrent.media_type || (known && known.mediaType) || 'movie');

    var pf = window.PosterPrefetch;
    // Картинки карточки: кадр фона и превью серий — по готовым данным
    var wantArt = function (details, seasonLists) {
        if (!pf) return;
        var urls = [];
        if (details && details.backdrop_path) urls.push(torrentBackdropUrl(details.backdrop_path));
        for (var s = 0; s < seasonLists.length && urls.length < TORRENT_PREFETCH_STILLS_MAX + 1; s++) {
            var eps = seasonLists[s] || [];
            for (var e = 0; e < eps.length && urls.length < TORRENT_PREFETCH_STILLS_MAX + 1; e++) {
                if (eps[e] && eps[e].stillPath) urls.push(buildTmdbPosterUrl(eps[e].stillPath, 'w300'));
            }
        }
        if (urls.length) pf.want(urls);
    };

    // Логотип названия — адрес и сам файл
    torrentLogoUrl(tmdbId, mediaType).then(function (u) { if (u && pf) pf.want([u]); });

    /* Детали и сезоны — тем же путём, каким их возьмёт открытие раздачи.
     * Открытие идёт через TorrentsWorker.loadAllTmdbData (torrents-worker-patch.js):
     * воркер сам качает и разбирает детали и сезоны и держит их в СВОЁМ кэше.
     * Значит, и готовить надо его кэш — тем же вызовом, иначе подготовленное
     * лежало бы мимо. Копия раздачи — с тем же уточнением типа по category,
     * что делает открытие перед вызовом воркера. */
    if (window.TorrentsWorker && typeof TorrentsWorker.loadAllTmdbData === 'function') {
        var copy = {}, k;
        for (k in torrent) if (Object.prototype.hasOwnProperty.call(torrent, k)) copy[k] = torrent[k];
        if (!copy.tmdbId) copy.tmdbId = tmdbId;
        if (!copy.media_type && known && known.mediaType) copy.media_type = known.mediaType;
        if (!copy.media_type && /tv|сериал|serial|series/i.test(String(copy.category || ''))) copy.media_type = 'tv';
        TorrentsWorker.loadAllTmdbData(copy).then(function (r) {
            if (!r) return;
            var lists = [];
            var all = r.allSeasonEpisodes || {};
            var order = r.seasonNumbers || Object.keys(all);
            for (var i = 0; i < order.length; i++) if (all[order[i]]) lists.push(all[order[i]]);
            wantArt(r.details, lists);
        }, function () { torrentPrefetchDone.delete(hash); });
        return;
    }

    // Воркера нет — те же данные основным путём (loadAllTmdbDataForTorrent из
    // torrents.js читает именно эти кэши)
    var detailsP = getTmdbDetailsWithCache(tmdbId, mediaType);
    if (mediaType !== 'tv') { detailsP.then(function (d) { wantArt(d, []); }); return; }
    if (!seasons.length) seasons = [1];
    seasons = seasons.slice(0, TORRENT_PREFETCH_SEASONS_MAX);
    Promise.all([detailsP].concat(seasons.map(function (sn) { return loadSeasonStills(tmdbId, sn); })))
        .then(function (res) { wantArt(res[0], res.slice(1)); });
}

function resetDetailBackground() {
    var detailView = getEl('detail-view');
    if (!detailView) return;
    detailView.dataset.torrentHash = '';   // собранной карточки раздачи больше нет
    detailView.style.backgroundImage = ''; detailView.style.backgroundColor = '#000000';
    detailView.style.removeProperty('--torrent-backdrop');
    var existingOverlay = getEl('detail-backdrop-overlay'); if (existingOverlay) existingOverlay.remove();
    var detailSubtitle = getEl('detail-subtitle');
    if (detailSubtitle) {
        detailSubtitle.textContent = ''; detailSubtitle.style.display = 'none';
        // Описание серии под фокусом (updateDetailOverviewForFocus) — от прошлой раздачи
        detailSubtitle._overviewKey = '';
        detailSubtitle.classList.remove('episode-switchable');
    }
    var metaContainer = getEl('catalog-detail-meta'); if (metaContainer) { metaContainer.innerHTML = ''; metaContainer.classList.add('hidden'); }
    // Плитки файлов не сносим: они переиспользуются между открытиями
    // (см. пул ниже), поэтому просто гасим их и служебное сообщение
    var filesList = getEl('files-list');
    if (filesList) { clearFilesList(); filesList.style.display = ''; filesList.style.flexDirection = ''; }
    var detailPoster = getEl('detail-poster'); if (detailPoster) detailPoster.innerHTML = '';
    var detailTitleText = getEl('detail-title-text'); if (detailTitleText) detailTitleText.textContent = '';
    resetTorrentTitleLogo();
    var oldProgressBlocks = document.querySelectorAll('#detail-progress');
    for (var i = 0; i < oldProgressBlocks.length; i++) {
        oldProgressBlocks[i].remove();
    }
    // Netflix-блоки торрентного режима: чистим содержимое и снимаем режим,
    // чтобы каталожный detail получил свою раскладку без остатков торрентной
    clearDetailNetflixBlocks();
    detailView.classList.remove('torrent-detail-mode');
}
window.resetDetailBackground = resetDetailBackground;

function extractSeasonsFromTitle(title) {
    if (!title) return [];

    var seasons = [];

    var rangePatterns = [
        /\[сезон\s*(\d+)\s*[-–]\s*(\d+)\]/i,
        /\[season\s*(\d+)\s*[-–]\s*(\d+)\]/i,
        /сезон\s*(\d+)\s*[-–]\s*(\d+)/i,
        /season\s*(\d+)\s*[-–]\s*(\d+)/i,
        /\bS(\d+)\s*[-–]\s*S?(\d+)\b/i
    ];

    for (var p = 0; p < rangePatterns.length; p++) {
        var m = title.match(rangePatterns[p]);
        if (m && m[1] && m[2]) {
            for (var s = parseInt(m[1], 10); s <= parseInt(m[2], 10); s++) {
                if (seasons.indexOf(s) === -1) seasons.push(s);
            }
            return seasons.sort(function (a, b) { return a - b; });
        }
    }

    var listPatterns = [
        /\[сезон\s*([\d,\s]+)\]/i,
        /\[season\s*([\d,\s]+)\]/i,
        /сезон\s*([\d,\s]+)/i,
        /season\s*([\d,\s]+)/i,
        /\bS([\d,\s]+)/i
    ];

    for (var p2 = 0; p2 < listPatterns.length; p2++) {
        var m2 = title.match(listPatterns[p2]);
        if (m2 && m2[1]) {
            m2[1].split(/[,\s]+/).forEach(function (part) {
                var n = parseInt(part, 10);
                if (!isNaN(n) && seasons.indexOf(n) === -1) seasons.push(n);
            });
            if (seasons.length > 0) break;
        }
    }

    if (seasons.length === 0) {
        var singlePatterns = [
            /\[сезон\s*(\d+)\]/i,
            /\[season\s*(\d+)\]/i,
            /сезон\s*(\d+)/i,
            /season\s*(\d+)/i,
            /\bS(\d+)\b/i
        ];

        for (var p3 = 0; p3 < singlePatterns.length; p3++) {
            var m3 = title.match(singlePatterns[p3]);
            if (m3 && m3[1]) {
                var n2 = parseInt(m3[1], 10);
                if (!isNaN(n2)) seasons.push(n2);
                break;
            }
        }
    }

    return seasons.sort(function (a, b) { return a - b; });
}

function cleanTitleFromSeasons(title, seasons) {
    if (!title) return title;

    return title
        .replace(/\[сезон[^\]]*\]/gi, '')
        .replace(/\[season[^\]]*\]/gi, '')
        .replace(/сезон\s*[\d\s,–-]+/gi, '')
        .replace(/season\s*[\d\s,–-]+/gi, '')
        .replace(/\bS\d+\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
}

var seasonCache = new LruCache(200, 24 * 60 * 60 * 1000);
async function loadSeasonStills(tmdbId, seasonNumber) {
    var cacheKey = tmdbId + 'season' + seasonNumber;
    if (seasonCache.has(cacheKey)) { var cached = seasonCache.get(cacheKey); if (Date.now() - cached.timestamp < 24 * 60 * 60 * 1000) return cached.data; }
    var seasonData = await tsServerJson('/api/tmdb/season?id=' + tmdbId + '&seasonNumber=' + seasonNumber);
    if (seasonData) {
        var episodes = seasonData.episodes || [];
        seasonCache.set(cacheKey, { data: episodes, timestamp: Date.now() });
        return episodes;
    }
    return [];
}

// ==================== СВЕДЕНИЯ О СЕРИЯХ (название, описание, кадр) ====================
// /api/tmdb/season отдаёт у каждой серии не только кадр, но и название с
// описанием. Раньше кадры раскладывались по плиткам просто по порядку, а
// название и описание выбрасывались. Теперь файл раздачи сопоставляется со
// своей серией, и результат живёт здесь по хэшу раздачи: его читают и плитки
// detail-view, и плеер (список серий и заголовок).

var torrentEpisodeMetaStore = new LruCache(60, 24 * 60 * 60 * 1000);
var torrentEpisodeMetaInFlight = {};

// «Эпизод 5» — так TMDB подписывает серию, у которой нет русского названия.
// «Серия 5 - Эпизод 5» хуже, чем просто «Серия 5».
var GENERIC_EPISODE_NAME_RE = /^(эпизод|episode|серия|ep\.?)\s*#?\d+$/i;

function cleanEpisodeName(name) {
    var s = String(name || '').trim();
    if (!s || GENERIC_EPISODE_NAME_RE.test(s)) return '';
    return s;
}

/**
 * Сезон и номер серии из имени файла. Порядок важен: сначала полные формы
 * (S01E05, 1x05), затем одиночный номер (E05, «серия 5») — сезон к нему
 * подставит вызывающий, если сезон в раздаче один.
 * 1920x1080 за «19x20» не принимается: перед сезоном не должно быть цифры.
 */
function parseEpisodeRef(fileName) {
    var s = String(fileName || '').split('/').pop();
    var m = s.match(/S(\d{1,2})[\s._-]*E(\d{1,3})/i);
    if (m) return { season: parseInt(m[1], 10), episode: parseInt(m[2], 10) };
    m = s.match(/(?:^|[^\d])(\d{1,2})x(\d{2,3})(?!\d)/i);
    if (m) return { season: parseInt(m[1], 10), episode: parseInt(m[2], 10) };
    m = s.match(/(?:^|[^a-zа-яё])(?:e|ep|episode|серия|эпизод)[\s._-]*(\d{1,3})(?!\d)/i);
    if (m) return { season: null, episode: parseInt(m[1], 10) };
    return null;
}

/**
 * utils.CompareStrings из TorrServer: true — a раньше b. Числа сравниваются
 * как числа: «Серия 2» раньше «Серия 10».
 */
function torrServerLess(a, b) {
    a = String(a || ''); b = String(b || '');
    var isDigit = function (c) { return c >= '0' && c <= '9'; };
    var p = 0;
    while (p < a.length && p < b.length && a.charAt(p) === b.charAt(p)) p++;
    // Число, на котором кончается общее начало, — целиком («1» и «10»)
    while (p > 0 && isDigit(a.charAt(p - 1))) p--;
    var ra = a.slice(p), rb = b.slice(p);
    var na = ra.match(/^[0-9]+/), nb = rb.match(/^[0-9]+/);
    if (na && nb) {
        var da = parseInt(na[0], 10), db = parseInt(nb[0], 10);
        return da === db ? ra < rb : da < db;
    }
    if (na) return true;
    if (nb) return false;
    return ra < rb;
}

/**
 * Видеофайлы раздачи в порядке TorrServer: по пути, числа как числа
 * (server/torr/torrent.go). TorrServer так и отдаёт file_stats, а TorrServer
 * на Tizen до 1.0.10 и другие серверы — в порядке .torrent, где серии бывают
 * по размеру (2, 10, 3, 1…): список в плеере шёл так же, и «следующая серия»
 * прыгала по нему. Исходный массив не меняется.
 */
function sortEpisodeFiles(files) {
    if (!files) return [];
    var items = files.map(function (f, i) { return { f: f, i: i, path: String(f.path || f.name || '') }; });
    items.sort(function (x, y) {
        if (torrServerLess(x.path, y.path)) return -1;
        if (torrServerLess(y.path, x.path)) return 1;
        return x.i - y.i;
    });
    return items.map(function (it) { return it.f; });
}
window.sortEpisodeFiles = sortEpisodeFiles;

/**
 * Сопоставить видеофайлы раздачи с сериями TMDB.
 * Сначала по номеру из имени файла, иначе — по порядку: i-й файл = i-я серия
 * по всем сезонам раздачи подряд (как раньше раскладывались кадры).
 * @param {Array} files [{id, path}] в порядке плиток / списка серий
 * @returns {object} { fileId: {season, episode, name, overview, stillPath} }
 */
function buildEpisodeMetaByFile(files, seasonNumbers, allSeasonEpisodes) {
    var byFileId = {};
    if (!files || !files.length || !allSeasonEpisodes) return byFileId;

    var seasons = (seasonNumbers && seasonNumbers.length ? seasonNumbers.slice() : Object.keys(allSeasonEpisodes).map(Number))
        .sort(function (a, b) { return a - b; });
    var ordered = [];
    var byKey = {};
    for (var s = 0; s < seasons.length; s++) {
        var eps = (allSeasonEpisodes[seasons[s]] || []).slice()
            .sort(function (a, b) { return (a.episodeNumber || 0) - (b.episodeNumber || 0); });
        for (var e = 0; e < eps.length; e++) {
            var ep = {
                season: seasons[s],
                // Сезонов в раздаче несколько — номер серии без сезона ничего
                // не говорит: «Серия 1» есть в каждом (formatEpisodeLabel)
                multiSeason: seasons.length > 1,
                episode: eps[e].episodeNumber,
                name: cleanEpisodeName(eps[e].name),
                overview: String(eps[e].overview || '').trim(),
                stillPath: eps[e].stillPath || null,
                // Минуты; окно серий из поиска показывает длительность (episode-picker.js)
                runtime: eps[e].runtime || null
            };
            ordered.push(ep);
            byKey[ep.season + '_' + ep.episode] = ep;
        }
    }
    if (!ordered.length) return byFileId;

    // Способ один на всю раздачу. Смешивать нельзя: файл, сопоставленный по
    // имени с 3-й серией, и третий по счёту файл без номера получили бы одну
    // и ту же серию. Номера в именах есть у большинства файлов — верим им, у
    // остальных подписи «Серия N» без названия; иначе — по порядку.
    var singleSeason = seasons.length === 1 ? seasons[0] : null;
    var byName = {}, matched = 0;
    for (var i = 0; i < files.length; i++) {
        var ref = parseEpisodeRef(files[i].path || files[i].name);
        if (!ref) continue;
        var season = ref.season !== null ? ref.season : singleSeason;
        var found = season !== null ? byKey[season + '_' + ref.episode] : null;
        if (found) { byName[String(files[i].id)] = found; matched++; }
    }
    if (matched * 2 >= files.length) return byName;

    for (var j = 0; j < files.length; j++) {
        if (ordered[j]) byFileId[String(files[j].id)] = ordered[j];
    }
    return byFileId;
}

function setTorrentEpisodeMeta(hash, byFileId) {
    if (!hash || !byFileId) return;
    torrentEpisodeMetaStore.set(String(hash).toLowerCase(), byFileId);
}

/** Сведения о серии файла или null (сериал не опознан, TMDB не ответил) */
function getTorrentEpisodeMeta(hash, fileId) {
    if (!hash || fileId === undefined || fileId === null) return null;
    var byFileId = torrentEpisodeMetaStore.get(String(hash).toLowerCase());
    return (byFileId && byFileId[String(fileId)]) || null;
}
window.getTorrentEpisodeMeta = getTorrentEpisodeMeta;

/**
 * Подпись серии: «Серия 5 - Название», без названия — «Серия 5».
 * В раздаче из нескольких сезонов — с сезоном: «Сезон 2, Серия 5 - Название».
 * Номер — из TMDB, если файл с серией сопоставлен, иначе порядковый.
 */
function formatEpisodeLabel(meta, fallbackNumber) {
    var num = (meta && meta.episode) || fallbackNumber;
    var label = 'Серия ' + num;
    if (meta && meta.multiSeason && meta.season) label = 'Сезон ' + meta.season + ', ' + label;
    if (meta && meta.name) label += ' - ' + meta.name;
    return label;
}
window.formatEpisodeLabel = formatEpisodeLabel;

/**
 * Догрузить сведения о сериях, если detail-view этой раздачи не открывали
 * (плеер запущен с главной, из «Продолжить», из каталога). Нужен tmdbId —
 * без него сопоставлять не с чем, и плеер остаётся с «Серия N».
 * @returns {Promise<boolean>} появились ли новые сведения
 */
function ensureTorrentEpisodeMeta(torrent, videoFiles) {
    var hash = torrent && torrent.hash ? String(torrent.hash).toLowerCase() : '';
    if (!hash || !videoFiles || videoFiles.length < 2) return Promise.resolve(false);
    if (torrentEpisodeMetaStore.has(hash)) return Promise.resolve(false);
    if (torrentEpisodeMetaInFlight[hash]) return torrentEpisodeMetaInFlight[hash];

    var known = knownTorrentMeta.get(hash);
    var tmdbId = torrent.tmdbId || (known && known.id) || null;
    if (!tmdbId) {
        var idMatch = String(torrent.title || '').match(/\[(\d+)\]/);
        if (idMatch) tmdbId = idMatch[1];
    }
    var mediaType = torrent.media_type || (known && known.mediaType) || null;
    if (!tmdbId || mediaType === 'movie') return Promise.resolve(false);

    // MonoServer — поле seasons, TorrServer — из названия
    var seasons = getTorrentSeasons(torrent);
    if (!seasons.length) {
        for (var i = 0; i < videoFiles.length; i++) {
            var ref = parseEpisodeRef(videoFiles[i].path);
            if (ref && ref.season && seasons.indexOf(ref.season) === -1) seasons.push(ref.season);
        }
        seasons.sort(function (a, b) { return a - b; });
    }
    if (!seasons.length) seasons = [1];

    var request = Promise.all(seasons.map(function (sn) {
        return loadSeasonStills(tmdbId, sn).then(function (eps) { return { s: sn, e: eps || [] }; });
    })).then(function (arr) {
        var all = {};
        for (var k = 0; k < arr.length; k++) if (arr[k].e.length) all[arr[k].s] = arr[k].e;
        if (!Object.keys(all).length) return false;
        setTorrentEpisodeMeta(hash, buildEpisodeMetaByFile(videoFiles, seasons, all));
        return true;
    }).catch(function () { return false; });

    torrentEpisodeMetaInFlight[hash] = request;
    return request.then(function (changed) {
        delete torrentEpisodeMetaInFlight[hash];
        return changed;
    });
}
window.ensureTorrentEpisodeMeta = ensureTorrentEpisodeMeta;

/**
 * Описание под заголовком detail-view следует за фокусом: на плитке серии —
 * её описание с названием, на остальном (кнопка «Играть», актёры) — описание
 * сериала. Зовёт focusEl в control.js на каждое перемещение фокуса в detail,
 * поэтому повторная запись того же текста отсекается по ключу.
 */
function updateDetailOverviewForFocus(el) {
    if (!isTorrentDetailMode()) return;
    var sub = getEl('detail-subtitle');
    if (!sub) return;

    var meta = null, fileId = '';
    if (el && el.classList && el.classList.contains('file-item') && el.dataset.hash) {
        fileId = el.dataset.fileId;
        meta = getTorrentEpisodeMeta(el.dataset.hash, fileId);
        if (meta && !meta.overview && !meta.name) meta = null;
    }
    var key = meta ? 'ep:' + fileId : 'series';
    // Первый показ описания сериала пишут загрузчики TMDB — сюда он не заходит
    if (!sub._overviewKey && key === 'series') return;
    if (sub._overviewKey === key) return;
    sub._overviewKey = key;

    if (meta) {
        var index = parseInt(el.dataset.episodeIndex, 10);
        var label = formatEpisodeLabel(meta, isNaN(index) ? 1 : index + 1);
        sub.innerHTML = '<span class="detail-episode-heading">' + escapeHtml(label) + '.</span> ' +
            escapeHtml(meta.overview || '');
        sub.style.display = 'block';
        sub.classList.remove('hidden');
        return;
    }

    var seriesOverview = (detailMetaState.details && detailMetaState.details.overview) || '';
    sub.textContent = seriesOverview;
    if (!seriesOverview) sub.style.display = 'none';
}
window.updateDetailOverviewForFocus = updateDetailOverviewForFocus;

async function loadMovieStill(tmdbId) {
    var cacheKey = tmdbId + '_movie_still';
    if (seasonCache.has(cacheKey)) { var cached = seasonCache.get(cacheKey); if (Date.now() - cached.timestamp < 24 * 60 * 60 * 1000) return cached.data; }
    // Те же детали, что у фона карточки, — из общего кэша и через воркер
    var data = await getTmdbDetailsWithCache(tmdbId, 'movie');
    if (data && data.poster_path) {
        var stillUrl = buildTmdbPosterUrl(data.poster_path, 'w300');
        seasonCache.set(cacheKey, { data: stillUrl, timestamp: Date.now() });
        return stillUrl;
    }
    return null;
}

function clearTorrentFilesCache(hash) { if (hash && torrentFilesCache.has(hash)) torrentFilesCache.delete(hash); }
function clearAllTorrentFilesCache() { torrentFilesCache.clear(); }

// Share one TorrServer stat request between the detail view and TMDB enrichment.
async function getTorrentFilesWithCache(torrent, forceRefresh = false) {
    var hash = torrent && torrent.hash;
    if (!hash) return [];

    if (!forceRefresh && torrentFilesCache.has(hash)) {
        var cached = torrentFilesCache.get(hash);
        if (cached && Date.now() - cached.timestamp < 60 * 60 * 1000) return cached.files;
        torrentFilesCache.delete(hash);
    }
    if (!forceRefresh && torrentFilesInFlight[hash]) return torrentFilesInFlight[hash];

    var request = (async function () {
        var files = [];
        if (torrent.file_stats && Array.isArray(torrent.file_stats) && torrent.file_stats.length) {
            files = torrent.file_stats;
        }
        if (!files.length && AppState.currentTorrserverUrl) {
            // /stream?link=<хеш> сам добавит раздачу, если TorrServer её не
            // знает, — но голым хешем, без трекеров. Есть сохранённый magnet —
            // сначала вернём раздачу им (magnet-store.js)
            if (window.MagnetStore) await MagnetStore.ensure(hash);
            try {
                var response = await torrServerFetch('/stream?link=' + hash + '&index=1&stat=stat', {
                    method: 'GET', headers: { accept: 'application/octet-stream' }
                });
                if (response.ok) {
                    var apiData = await response.json();
                    if (Array.isArray(apiData.file_stats)) files = apiData.file_stats;
                    else if (apiData.data) {
                        try {
                            var parsedData = JSON.parse(apiData.data);
                            if (parsedData.TorrServer && Array.isArray(parsedData.TorrServer.Files)) {
                                files = parsedData.TorrServer.Files;
                            }
                        } catch (e) { }
                    }
                }
            } catch (error) {
                console.error('Torrent files request failed:', error);
            }
        }
        torrent.file_stats = files;
        torrentFilesCache.set(hash, { files: files, timestamp: Date.now() });
        return files;
    })();

    torrentFilesInFlight[hash] = request;
    try {
        return await request;
    } finally {
        delete torrentFilesInFlight[hash];
    }
}

// ==================== ТОРРЕНТНЫЙ DETAIL: META-СТРОКА, АКТЁРЫ, ЗАГОЛОВОК РЯДА ====================
// index.html этих блоков не содержит: строим их на ходу, как это делает
// setupDetailLayout в catalog.js. Ряд актёров переиспользует каталожные
// контейнеры (#catalog-detail-actors-wrap / #catalog-detail-actors) — под них
// уже написаны и стили, и навигация пультом.

var detailMetaState = { details: null, isTvSeries: false, filesCount: 0, filesBytes: 0, torrentTitle: '' };

function isTorrentDetailMode() {
    var dv = getEl('detail-view');
    return !!(dv && dv.classList.contains('torrent-detail-mode'));
}

function pluralRu(n, one, few, many) {
    var abs = Math.abs(n) % 100;
    var last = abs % 10;
    if (abs > 10 && abs < 20) return many;
    if (last === 1) return one;
    if (last > 1 && last < 5) return few;
    return many;
}

function formatRuntimeMinutes(minutes) {
    var m = parseInt(minutes, 10);
    if (!m || m <= 0) return '';
    var h = Math.floor(m / 60);
    var rest = m % 60;
    if (h > 0) return rest > 0 ? h + ' ч ' + rest + ' мин' : h + ' ч';
    return rest + ' мин';
}

// Качество раздачи в названии торрента — то, чего в TMDB нет, а зрителю важно.
function extractQualityBadges(title) {
    var t = String(title || '');
    var badges = [];
    if (/2160p|\b4k\b|\buhd\b/i.test(t)) badges.push('4K');
    else if (/1080[pi]/i.test(t)) badges.push('1080p');
    else if (/720p/i.test(t)) badges.push('720p');
    if (/\bhdr10?\+?\b|dolby\s*vision|\bdovi\b/i.test(t)) badges.push('HDR');
    if (/atmos/i.test(t)) badges.push('ATMOS');
    else if (/\b(5\.1|7\.1)\b/.test(t)) badges.push('5.1');
    return badges;
}

function ensureDetailMetaRow() {
    var row = getEl('detail-meta-row');
    if (row) return row;
    var titleBlock = document.querySelector('#detail-view .detail-title');
    if (!titleBlock) return null;
    row = document.createElement('div');
    row.id = 'detail-meta-row';
    row.className = 'detail-meta-row hidden';
    var subtitle = getEl('detail-subtitle');
    // Порядок как в Netflix: заголовок → метаданные → описание
    if (subtitle && subtitle.parentElement === titleBlock) titleBlock.insertBefore(row, subtitle);
    else titleBlock.appendChild(row);
    return row;
}

function ensureFilesListTitle() {
    var title = getEl('files-list-title');
    if (title) return title;
    var filesList = getEl('files-list');
    if (!filesList || !filesList.parentElement) return null;
    title = document.createElement('div');
    title.id = 'files-list-title';
    title.className = 'catalog-detail-section-title hidden';
    title.textContent = 'Серии';
    filesList.parentElement.insertBefore(title, filesList);
    return title;
}

// Тот же id и та же точка вставки, что в setupDetailLayout (catalog.js): какой бы
// режим ни открылся первым, второй найдёт готовый контейнер и не создаст дубль.
function ensureDetailActorsWrap() {
    var wrap = getEl('catalog-detail-actors-wrap');
    if (wrap) return wrap;
    var panel = document.querySelector('#detail-view .catalog-detail-panel');
    if (!panel || !panel.parentElement) return null;
    wrap = document.createElement('div');
    wrap.id = 'catalog-detail-actors-wrap';
    wrap.className = 'catalog-detail-actors-wrap hidden';
    wrap.innerHTML = '<div class="catalog-detail-section-title">В главных ролях</div>' +
        '<div id="catalog-detail-actors" class="catalog-detail-actors-grid"></div>';
    panel.parentElement.insertBefore(wrap, panel.nextSibling);
    return wrap;
}

function clearDetailNetflixBlocks() {
    var row = getEl('detail-meta-row');
    if (row) { row.innerHTML = ''; row.classList.add('hidden'); }
    var actors = getEl('catalog-detail-actors');
    // Гасим карточки, а не сносим: ряд актёров — общий пул с каталожной
    // карточкой (renderDetailActorCards в js/catalog.js)
    if (actors) {
        if (typeof window.clearDetailActorCards === 'function') window.clearDetailActorCards(actors);
        else actors.innerHTML = '';
    }
    var wrap = getEl('catalog-detail-actors-wrap');
    if (wrap) wrap.classList.add('hidden');
    var filesTitle = getEl('files-list-title');
    if (filesTitle) filesTitle.classList.add('hidden');
}

/**
 * Сезоны, которые лежат в раздаче: из названия торрента («[сезон 1-8]»,
 * S05), иначе из имён файлов (S05E01). Ничего не нашлось, а у сериала в TMDB
 * всего один сезон — значит, он и есть.
 */
function getDetailTorrentSeasons() {
    var seasons = detailMetaState.torrentSeasons || [];
    if (seasons.length) return seasons;
    var d = detailMetaState.details;
    if (detailMetaState.isTvSeries && d && parseInt(d.number_of_seasons, 10) === 1) return [1];
    return [];
}

/**
 * Сколько серий в сезоне, 0 — неизвестно. Источников три, берём наибольшее:
 * у идущего сезона TMDB знает только анонсированные серии, а детали сериала
 * и список серий сезона кэшируются порознь и расходятся (2 против 6), трекер
 * же часто пишет итог прямо в названии: «Серии: 1-3 из 22».
 */
function getSeasonEpisodeTotal(details, seasonNumber) {
    var total = 0;
    if (details && Array.isArray(details.seasons)) {
        for (var i = 0; i < details.seasons.length; i++) {
            var s = details.seasons[i];
            if (s && s.season_number === seasonNumber && s.episode_count > total) total = s.episode_count;
        }
    }
    var eps = detailMetaState.seasonEpisodes && detailMetaState.seasonEpisodes[seasonNumber];
    if (eps && eps.length > total) total = eps.length;
    var fromTitle = String(detailMetaState.torrentTitle || '').match(/сери[ийя]\s*:?\s*[\d\s,–-]*из\s*(\d+)/i);
    if (fromTitle && parseInt(fromTitle[1], 10) > total) total = parseInt(fromTitle[1], 10);
    return total;
}

var RU_MONTHS_GENITIVE = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля',
    'августа', 'сентября', 'октября', 'ноября', 'декабря'];

/**
 * «Следующая серия 23 октября» — только когда она из сезона этой раздачи:
 * у раздачи 3-го сезона дата выхода серии 9-го ни к чему.
 * Дату разбираем по частям, а не new Date('YYYY-MM-DD'): та читается как
 * полночь UTC и западнее Гринвича превращается в предыдущий день.
 */
function formatNextEpisodeDate(details, torrentSeasons) {
    var now = new Date();
    var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
    var todayIso = now.getFullYear() + '-' + p2(now.getMonth() + 1) + '-' + p2(now.getDate());

    // Сначала — даты выхода из списка серий сезона (/api/tmdb/season). Детали
    // сериала с их next_episode_to_air бывают на недели старее: одно из зеркал
    // TMDB отдаёт свою давнюю копию, а детали ещё и кэшируются на сервере.
    // Список серий сезона приходит отдельным запросом и обычно свежее.
    var nextDate = '';
    var eps = detailMetaState.seasonEpisodes || {};
    for (var s = 0; s < torrentSeasons.length; s++) {
        var list = eps[torrentSeasons[s]] || [];
        for (var e = 0; e < list.length; e++) {
            var ad = list[e] && list[e].airDate;
            // Сегодняшняя тоже «следующая»: к вечеру её ещё нет на трекере
            if (ad && ad >= todayIso && (!nextDate || ad < nextDate)) nextDate = ad;
        }
    }

    if (!nextDate) {
        var next = details && details.next_episode_to_air;
        if (next && typeof next === 'object' && next.air_date &&
            torrentSeasons.indexOf(next.season_number) !== -1 &&
            String(next.air_date) >= todayIso) {
            nextDate = String(next.air_date);
        }
    }

    var m = nextDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return '';
    var year = parseInt(m[1], 10), month = parseInt(m[2], 10) - 1, day = parseInt(m[3], 10);
    var text = 'Следующая серия ' + day + ' ' + RU_MONTHS_GENITIVE[month];
    if (year !== now.getFullYear()) text += ' ' + year;
    return text;
}

/**
 * Сезоны раздачи одной короткой подписью: подряд идущие — диапазоном.
 *   [5]            → «Сезон 5»
 *   [1, 2]         → «Сезоны 1–2»
 *   [1 … 17]       → «Сезоны 1–17»
 *   [1, 2, 3, 5]   → «Сезоны 1–3, 5»
 * У сериала в TMDB сезонов больше, чем в раздаче, — «из N»: «Сезоны 1–2 из 4».
 * Раньше в название дописывалось «[сезон 1, 2, 3, … 17]», а в мете стояло
 * лишь «17 сезонов», без номеров.
 */
function formatTorrentSeasonsLabel(seasons, tmdbTotal) {
    var list = [];
    for (var i = 0; i < seasons.length; i++) {
        var n = parseInt(seasons[i], 10);
        if (!isNaN(n) && list.indexOf(n) === -1) list.push(n);
    }
    list.sort(function (a, b) { return a - b; });
    if (!list.length) return '';
    var ranges = [];
    for (var j = 0; j < list.length; j++) {
        var from = list[j];
        while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
        ranges.push(from === list[j] ? String(from) : from + '–' + list[j]);
    }
    var label = (list.length === 1 ? 'Сезон ' : 'Сезоны ') + ranges.join(', ');
    var total = parseInt(tmdbTotal, 10) || 0;
    // Сезон 0 («Спецматериалы») в число сезонов TMDB не входит
    var real = 0;
    for (var k = 0; k < list.length; k++) if (list[k] > 0) real++;
    if (total > real && total > 1) label += ' из ' + total;
    return label;
}

// Строка вида «2019 · 8.4 · Сезон 5 · 48 мин · Драма · США · 5/10 серий ·
// Следующая серия 23 октября · 96 ГБ · [4K]».
// Данные приходят из двух источников (TMDB и список файлов) в непредсказуемом
// порядке, поэтому обе стороны только пишут в detailMetaState и перерисовывают.
function renderDetailMetaRow() {
    if (!isTorrentDetailMode()) return;
    var row = ensureDetailMetaRow();
    if (!row) return;

    var d = detailMetaState.details;
    var parts = [];
    var torrentSeasons = getDetailTorrentSeasons();

    if (d) {
        var date = d.release_date || d.first_air_date || '';
        if (date) parts.push(escapeHtml(String(date).substring(0, 4)));

        if (d.vote_average > 0) {
            parts.push('<span class="detail-meta-rating">' + (Math.round(d.vote_average * 10) / 10) + '</span>');
        }

        // Сезоны — те, что в РАЗДАЧЕ, а не сколько их у сериала в TMDB:
        // «8 сезонов» на раздаче одного 5-го сезона сбивало с толку
        if (torrentSeasons.length) {
            parts.push('<span class="detail-meta-seasons">' +
                escapeHtml(formatTorrentSeasonsLabel(torrentSeasons, d.number_of_seasons)) + '</span>');
        } else {
            parts.push(detailMetaState.isTvSeries ? 'Сериал' : 'Фильм');
        }

        var runtime = formatRuntimeMinutes(d.runtime ||
            (Array.isArray(d.episode_run_time) ? d.episode_run_time[0] : 0));
        if (runtime) parts.push(runtime);

        if (d.genres && d.genres.length) {
            var names = [];
            for (var g = 0; g < d.genres.length && names.length < 2; g++) {
                if (d.genres[g] && d.genres[g].name) names.push(d.genres[g].name);
            }
            if (names.length) parts.push(escapeHtml(names.join(', ')));
        }

        var countries = typeof window.getCatalogCountries === 'function' ? window.getCatalogCountries(d, 2) : [];
        if (countries.length) parts.push(escapeHtml(countries.join(', ')));
    }

    var count = detailMetaState.filesCount;
    // Один сезон и известно, сколько в нём серий, — раздача неполная
    // (сезон ещё выходит или выложен не целиком): «5/10 серий»
    var seasonTotal = torrentSeasons.length === 1 ? getSeasonEpisodeTotal(d, torrentSeasons[0]) : 0;
    if (detailMetaState.isTvSeries && count > 0 && seasonTotal > count) {
        parts.push(count + '/' + seasonTotal + ' ' + pluralRu(seasonTotal, 'серия', 'серии', 'серий'));
    } else if (count > 1) {
        parts.push(count + ' ' + (detailMetaState.isTvSeries
            ? pluralRu(count, 'серия', 'серии', 'серий')
            : pluralRu(count, 'файл', 'файла', 'файлов')));
    }

    var nextEpisode = formatNextEpisodeDate(d, torrentSeasons);
    if (nextEpisode) parts.push('<span class="detail-meta-next">' + escapeHtml(nextEpisode) + '</span>');
    if (detailMetaState.filesBytes > 0 && typeof formatBytes === 'function') {
        parts.push(escapeHtml(formatBytes(detailMetaState.filesBytes)));
    }

    var badges = extractQualityBadges(detailMetaState.torrentTitle);

    if (!parts.length && !badges.length) {
        row.innerHTML = '';
        row.classList.add('hidden');
        return;
    }

    var html = '';
    for (var p = 0; p < parts.length; p++) html += '<span class="detail-meta-item">' + parts[p] + '</span>';
    for (var b = 0; b < badges.length; b++) html += '<span class="detail-meta-badge">' + escapeHtml(badges[b]) + '</span>';
    row.innerHTML = html;
    row.classList.remove('hidden');
}

// Актёры берутся из того же ответа /api/tmdb/details, который detail уже ждёт
// ради описания и бэкдропа (поле cast), — дополнительных запросов нет.
function renderDetailActorsFromDetails(details) {
    if (!isTorrentDetailMode()) return;
    var wrap = ensureDetailActorsWrap();
    if (!wrap) return;
    var grid = getEl('catalog-detail-actors');
    if (!grid) return;

    var cast = details && details.cast;
    if (!cast || !cast.length) {
        if (typeof window.clearDetailActorCards === 'function') window.clearDetailActorCards(grid);
        wrap.classList.add('hidden');
        return;
    }

    var max = 12;
    try {
        if (typeof CATALOG_CONSTANTS !== 'undefined' && CATALOG_CONSTANTS.MAX_ACTORS) max = CATALOG_CONSTANTS.MAX_ACTORS;
    } catch (e) { }

    // Приводим cast из /api/tmdb/details к тому виду, что отдаёт
    // fetchCatalogActors, и отрисовываем общим пулом карточек (js/catalog.js):
    // контейнер один на оба режима, и собственный innerHTML здесь уничтожил бы
    // пул каталожной карточки. Заглушка «нет фото» у режимов разная, поэтому
    // символ передаём параметром.
    var actors = [];
    for (var i = 0; i < cast.length && actors.length < max; i++) {
        var a = cast[i];
        if (!a || !a.name) continue;
        actors.push({
            id: a.id || a.personId || '',
            name: a.name,
            character: a.character || '',
            profilePath: a.profile_path || a.profilePath || ''
        });
    }

    var shown = (typeof window.renderDetailActorCards === 'function')
        ? window.renderDetailActorCards(grid, actors, '👤')
        : 0;

    if (!shown) {
        wrap.classList.add('hidden');
        return;
    }

    wrap.classList.remove('hidden');
    // Ряд общий с каталожной карточкой и не пересоздаётся — без сброса он
    // открывался там, где его долистали в прошлой карточке. Сбрасывать можно
    // только после показа: у скрытого ряда запись scrollLeft отбрасывается
    // (подробнее у resetDetailRowScroll в catalog.js, он грузится позже, но
    // к открытию карточки уже есть).
    if (typeof resetDetailRowScroll === 'function') resetDetailRowScroll(grid);
    else grid.scrollLeft = 0;

    // Нажатие по актёру. В карточке КАТАЛОГА это делает делегированный
    // обработчик на #detail-view (setupDetailDelegation в catalog.js), но
    // торрентный detail через него не проходит — вешаем свой, на сам ряд.
    // Обработчик один на всю жизнь элемента: карточки в ряду переиспользуются,
    // а сам grid остаётся, поэтому дубля слушателей не будет.
    if (!grid._actorClickHandler) {
        grid._actorClickHandler = function (e) {
            // Ряд #catalog-detail-actors общий с карточкой каталога, а там клик
            // уже ловит делегирование на #detail-view. Без этой проверки после
            // первой же торрентной карточки клик по актёру в каталожной открывал
            // фильмографию дважды — в путь возвратов ложились два шага, и
            // «назад» проходило «актёр → карточка» по второму кругу.
            if (typeof isTorrentDetailMode === 'function' && !isTorrentDetailMode()) return;
            var card = e.target.closest ? e.target.closest('.catalog-actor-card') : null;
            if (!card || !card.dataset.personId) return;
            if (typeof window.openPersonCatalog !== 'function') return;
            window.openPersonCatalog(card.dataset.personId, card.dataset.personName);
        };
        grid.addEventListener('click', grid._actorClickHandler);
    }

    // Карточки актёров попадают в фокусируемые только после появления в DOM.
    // Сброс кэша обязателен: у detail он живёт 100 мс по времени и по поколению
    // DOM, поэтому без invalidateFocusCache() новый ряд мог не попасть в список.
    if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
    if (typeof updateFocusableElements === 'function') updateFocusableElements();
}
// ==================== /ТОРРЕНТНЫЙ DETAIL ====================


/**
 * Кнопки «Подробнее» и «Открыть карточку» в карточке ТОРРЕНТА.
 *
 * В карточке каталога такие кнопки уже есть (catalog.js), здесь их не было:
 * описание от TMDB загружалось и молча пряталось, а перейти в полноценную
 * карточку с актёрами, похожими и трейлером было неоткуда.
 *
 * Показываем по факту данных, а не заранее: «Подробнее» — только когда пришёл
 * overview (иначе разворачивало бы пустой блок), «Открыть карточку» — только
 * когда у раздачи есть tmdbId (иначе showCatalogDetail пошёл бы в TMDB с
 * пустым id и нарисовал бы пустую карточку).
 *
 * @param {object} torrent раздача, чью карточку показываем
 * @param {object} details ответ TMDB (может быть null)
 */
function revealTorrentDetailExtras(torrent, details) {
    // Детали пришли по раздаче, которую уже закрыли, — «Открыть карточку»
    // повела бы в её фильм
    if (!isOpenTorrentDetail(torrent)) return;
    // --- «Подробнее» ---
    var overviewText = (details && details.overview) || '';
    var ov = getEl('catalog-detail-overview');
    var togBtn = getEl('catalog-toggle-overview-btn');

    if (overviewText && togBtn) {
        // Описание остаётся в подзаголовке — там оно и было. Отдельный блок
        // #catalog-detail-overview в этом режиме не показываем: два одинаковых
        // описания на экране. Кнопка «Подробнее» снимает обрезку подзаголовка
        // (см. initCatalogDetailButtons в catalog.js — она смотрит на режим).
        if (ov) {
            ov.classList.add('hidden');
            ov.classList.remove('expanded');
            ov.style.display = 'none';
        }
        var sub = getEl('detail-subtitle');
        if (sub) sub.classList.remove('expanded');

        togBtn.textContent = 'Подробнее';
        togBtn.classList.remove('hidden');
        togBtn.style.removeProperty('display');

        // Обработчик тот же, что у карточки каталога — ставит
        // initCatalogDetailButtons() один раз на всё приложение
        if (typeof window.initCatalogDetailButtons === 'function') window.initCatalogDetailButtons();
    }

    // --- «Открыть карточку» ---
    var openBtn = getEl('detail-open-card-btn');
    if (!openBtn) return;

    var tmdbId = torrent && (torrent.tmdbId || torrent.id) || (details && details.id) || null;
    if (!tmdbId) {
        openBtn.classList.add('hidden');
        return;
    }

    var mediaType = (torrent && torrent.media_type) ||
        (details && details.media_type) ||
        ((detailMetaState && detailMetaState.isTvSeries) ? 'tv' : 'movie');

    var cardTitle = (details && (details.title || details.name)) ||
        (torrent && torrent.title) || '';

    openBtn.classList.remove('hidden');
    openBtn.style.removeProperty('display');

    // onclick, а не addEventListener: пересобираем на каждую карточку, и
    // накопления обработчиков от прошлых раздач быть не должно
    openBtn.onclick = function () {
        if (typeof window.showCatalogDetail !== 'function') return;
        var item = {
            id: tmdbId,
            tmdbId: tmdbId,
            media_type: mediaType,
            title: cardTitle,
            name: cardTitle,
            poster_path: (torrent && torrent.poster) || (details && details.poster_path) || null
        };
        // Возврат из карточки уводит в каталог, а пришли мы из списка торрентов —
        // поправляем, иначе «назад» высадит не туда
        AppState.androidBackCatalog = item;
        if (window.Nav) Nav.push('detail', Nav.detailData(item));
        window.showCatalogDetail(item, AppState.catalogIndex || 0, item.poster_path);
    };
}
window.revealTorrentDetailExtras = revealTorrentDetailExtras;

function visibleItemsforDetail(change) {
    var detailView = getEl('detail-view');

    if (change === 'showDetail') {
        // Ряд актёров остаётся скрытым до прихода cast: пустая секция с
        // заголовком на пол-экрана выглядит хуже, чем её отсутствие.
        // «Подробнее» и «Открыть карточку» показываются не здесь, а по факту
        // наличия данных: описание — когда придёт overview от TMDB, карточка —
        // когда у раздачи есть tmdbId (см. revealTorrentDetailExtras ниже).
        // Иначе «Подробнее» разворачивало бы пустоту, а «Открыть карточку»
        // вело бы в никуда.
        var massHidden = ['catalog-detail-actors-wrap', 'catalog-detail-backdrop', 'catalog-detail-recommendations-wrap', 'catalog-detail-overview',
            'catalog-detail-meta', 'catalog-resume-btn', 'catalog-watch-btn', 'catalog-toggle-overview-btn', 'catalog-trailer-btn', 'detail-poster', 'files-list-title',
            'detail-open-card-btn', 'catalog-favorite-btn'
        ];
        massHidden.forEach(function (id) {
            var el = getEl(id);
            if (el) el.classList.add('hidden');
        });
        var progressBtn = getEl('detail-progress-btn');
        if (progressBtn) {
            progressBtn.classList.add('hidden');
            progressBtn.dataset.hash = '';
        }

        // «Играть/Продолжить» здесь не показываем: её покажет addProgressToDetail,
        // когда будет знать, что именно запускать (см. там же)
        var massVisible = ['catalog-detail-extra'];
        massVisible.forEach(function (id) {
            var el = getEl(id);
            if (el) {
                el.classList.remove('hidden');
                el.style.removeProperty('display');
            }
        });

        if (detailView) {
            detailView.classList.add('torrent-detail-mode');
            detailView.classList.remove('catalog-detail-mode');
        }
    } else if (change === 'showCatalogDetail') {
        var massVisible2 = ['catalog-detail-actors-wrap', 'catalog-detail-backdrop', 'catalog-detail-recommendations-wrap', 'catalog-detail-overview',
            'catalog-detail-meta', 'catalog-watch-btn', 'catalog-toggle-overview-btn', 'catalog-trailer-btn', 'catalog-detail-extra'
        ];
        massVisible2.forEach(function (id) {
            var el = getEl(id);
            if (el) {
                el.classList.remove('hidden');
                el.style.removeProperty('display');
            }
        });
        // 'detail-open-card-btn' — мы уже в карточке каталога, вести в неё некуда
        var massHidden2 = ['detail-progress-btn', 'detail-meta-row', 'files-list-title', 'detail-open-card-btn'];
        massHidden2.forEach(function (id) {
            var el = getEl(id);
            if (el) el.classList.add('hidden');
        });

        if (detailView) {
            detailView.classList.remove('torrent-detail-mode');
            detailView.classList.add('catalog-detail-mode');
        }
    }
}

window.visibleItemsforDetail = visibleItemsforDetail;

// ==================== ЦВЕТ РАМКИ ФОКУСА ИЗ UI CUSTOMIZER ====================
// Новый torrent-detail рисует рамки своего размера (5px вокруг плитки файла,
// круг вокруг аватара актёра), поэтому его правила в styles.css специфичнее тех,
// которыми UI Customizer перекрывает общий фокус (`.focused{…!important}`) —
// снаружи он их не достаёт. Цвет эти правила берут переменной
// var(--focus-color, #ff8c00), а переменную выставляет сам кастомайзер. Но если
// на устройстве раздаётся его старая сборка (index.html тянет ui-customizer.js с
// msx/js, тогда как styles.css и torrents.js — уже с public/js), строки с :root
// там нет: var() уходит в дефолт, и рамка остаётся оранжевой при любом выбранном
// цвете. Поэтому выставляем переменные и здесь — цвет берём из публичного API
// кастомайзера, а если и его нет, читаем прямо из его хранилища.
var UI_CUSTOMIZER_STORAGE_KEY = 'uiCustomizer';

function readUiFocusColor() {
    try {
        if (window.UICustomizer && typeof UICustomizer.getFocusColor === 'function') {
            var fromApi = UICustomizer.getFocusColor();
            if (fromApi) return fromApi;
        }
    } catch (e) { }
    try {
        var raw = localStorage.getItem(UI_CUSTOMIZER_STORAGE_KEY);
        if (raw) {
            var saved = JSON.parse(raw);
            if (saved && saved.focusColor) return saved.focusColor;
        }
    } catch (e) { }
    return null;
}

// #rgb / #rrggbb → rgba(): для мягкого внешнего свечения (--focus-color-soft)
function focusColorToRgba(color, alpha) {
    var s = String(color || '').trim();
    if (s.charAt(0) !== '#') return null;
    s = s.slice(1);
    if (s.length === 3) {
        s = s.charAt(0) + s.charAt(0) + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2);
    }
    if (!/^[0-9a-f]{6}$/i.test(s)) return null;
    var n = parseInt(s, 16);
    return 'rgba(' + ((n >> 16) & 255) + ', ' + ((n >> 8) & 255) + ', ' + (n & 255) + ', ' + alpha + ')';
}

function applyFocusColorVars() {
    var color = readUiFocusColor();
    if (!color || !focusColorToRgba(color, 1)) return;
    var root = document.documentElement;
    if (!root || !root.style || !root.style.setProperty) return;
    // Инлайн на <html> перебивает :root из <style> кастомайзера, но значение то же
    // самое (берём из его же настроек), а хук ниже держит их синхронными.
    root.style.setProperty('--focus-color', color);
    var soft = focusColorToRgba(color, 0.35);
    if (soft) root.style.setProperty('--focus-color-soft', soft);
}
window.applyFocusColorVars = applyFocusColorVars;

// Один раз оборачиваем apply() кастомайзера, чтобы цвет применялся сразу при
// выборе в панели, а не только при следующем открытии detail.
function hookUiCustomizerFocusColor() {
    if (!window.UICustomizer || typeof UICustomizer.apply !== 'function') return false;
    if (!UICustomizer.__focusVarsHooked) {
        var origApply = UICustomizer.apply;
        UICustomizer.apply = function () {
            var result = origApply.apply(this, arguments);
            applyFocusColorVars();
            return result;
        };
        UICustomizer.__focusVarsHooked = true;
    }
    applyFocusColorVars();
    return true;
}

// Сразу — цвет из хранилища: ui-customizer.js подключается последним из всех
// скриптов, поэтому на момент загрузки torrents.js window.UICustomizer ещё нет.
// Дальше дожидаемся его, чтобы повесить хук на apply().
applyFocusColorVars();
(function waitForUiCustomizer(triesLeft) {
    if (hookUiCustomizerFocusColor() || triesLeft <= 0) return;
    setTimeout(function () { waitForUiCustomizer(triesLeft - 1); }, 300);
})(20);

/**
 * Карточка этой раздачи уже собрана в разметке и сейчас скрыта: закрыли её
 * «назад» и открываем снова. Тогда разбирать и собирать заново незачем — на
 * медленном ТВ это и было «морганием»: в видимую карточку по очереди
 * впрыгивали плитки серий без кадров, пустые кружки актёров, их фото.
 *
 * Метку ставит полная сборка (detailView.dataset.torrentHash), снимает
 * resetDetailBackground. Карточка каталога переключает режим
 * (visibleItemsforDetail → catalog-detail-mode) — тогда проверка не пройдёт.
 */
function isTorrentDetailReusable(torrent) {
    var dv = getEl('detail-view');
    var hash = torrent && torrent.hash ? String(torrent.hash) : '';
    if (!dv || !hash || dv.dataset.torrentHash !== hash) return false;
    if (!dv.classList.contains('torrent-detail-mode') || dv.style.display !== 'none') return false;
    var title = getEl('detail-title-text');
    if (!title || !String(title.textContent || '').trim()) return false;
    var item = document.querySelector('#files-list .file-item:not(.hidden)');
    return !!(item && item.dataset.hash === hash);
}

/** Фокус на «Играть/Продолжить», иначе на первую плитку (после открытия карточки) */
function focusTorrentDetailStart() {
    if (typeof updateFocusableElements !== 'function' || typeof setFocus !== 'function') return;
    if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
    updateFocusableElements();
    // Фокус ставим на «Играть/Продолжить», а не на первую плитку. Строка
    // метаданных и ряд актёров приходят из TMDB позже и сдвигают ряд файлов
    // вниз — вместе со сфокусированной плиткой, и она уезжала за экран.
    // Кнопка стоит в шапке, выше всего, что подгружается, и не двигается.
    detailAutoFocusEl = null;
    var progressBtn = getEl('detail-progress-btn');
    if (progressBtn && progressBtn.offsetParent !== null) {
        for (var i = 0; i < focusableElements.length; i++) {
            if (focusableElements[i] === progressBtn) { setFocus(i); return; }
        }
    }
    if (document.querySelectorAll('#files-list .file-item:not(.hidden)').length > 0) {
        for (var j = 0; j < focusableElements.length; j++) {
            if (focusableElements[j].classList && focusableElements[j].classList.contains('file-item')) {
                setFocus(j);
                // Плитку выбрали за человека, пока кнопки нет, — это не «он
                // здесь был»: вход в ряд сверху должен вести к «Продолжить»
                var autoList = getEl('files-list');
                if (autoList) autoList._lastFocusedTile = null;
                // Кнопка «Играть» ещё не готова — запоминаем, куда встали вместо
                // неё: придёт кнопка, а человек отсюда не уходил — фокус переедет
                detailAutoFocusEl = focusableElements[j];
                return;
            }
        }
    }
    setFocus(0);
}

/** Плитка, на которую focusTorrentDetailStart поставил фокус вместо кнопки «Играть» */
var detailAutoFocusEl = null;

async function showDetail(torrent) {
    // воркер WASM — заранее, как у карточки каталога (wasm-playback.js: warm)
    if (window.WasmPlayback && WasmPlayback.warm) setTimeout(WasmPlayback.warm, 1500);
    if (torrent && torrent.hash) window.lastSelectedTorrentHash = torrent.hash;
    openTorrentDetailHash = torrent && torrent.hash ? String(torrent.hash).toLowerCase() : '';
    var reuse = isTorrentDetailReusable(torrent);
    // Плитка, на которой стояли в прошлый заход (control.js:
    // getDetailFileEntry). С новым заходом ряд серий снова открывается на
    // серии из «Продолжить» — она могла смениться, пока смотрели
    var filesListEl = getEl('files-list');
    if (filesListEl) filesListEl._lastFocusedTile = null;
    if (window.Nav && torrent) Nav.push('torrent-detail', { key: 't:' + String(torrent.hash || '').toLowerCase(), label: torrent.title || torrent.hash, torrent: torrent });
    if (typeof currentFocusIndex !== 'undefined') window.lastSelectedTorrentIndex = currentFocusIndex;
    // Рамки фокуса нового detail читают var(--focus-color) — убеждаемся, что
    // переменная выставлена до первой отрисовки (см. applyFocusColorVars выше)
    applyFocusColorVars();
    // Открыта другая карточка (переход из каталожной в торрентную, смена
    // раздачи) — уводим её ДО resetDetailBackground: тот чистит фон, заголовок
    // и ряды, и на видимой карточке это выглядит как развал с последующим
    // морганием. Открытие с нуля промис отдаёт выполненным сразу.
    if (!reuse && typeof Animations !== 'undefined' && typeof Animations.beginDetailSwap === 'function') {
        await Animations.beginDetailSwap();
    }
    if (!reuse) resetDetailBackground();
    var known = knownTorrentMeta.get(String(torrent.hash || '').toLowerCase());

    if (known) {
        if (!torrent.poster && known.poster) torrent.poster = known.poster;
        if (!torrent.tmdbId && known.id) torrent.tmdbId = known.id;
        if (!torrent.media_type && known.mediaType) torrent.media_type = known.mediaType;
    }

    if (torrent.poster && torrent.poster.indexOf('http') !== 0) {
        torrent.poster = buildTmdbPosterUrl(torrent.poster, 'w342');
    }
    var mainContainer = getEl('main-container');
    if (mainContainer) mainContainer.style.pointerEvents = 'none';
    // Позицию списка сохраняем сами: 'detail' — не контентный экран, showContentScreen
    // здесь не вызывается и обновить contentScroll.torrents не может. Без этого на
    // возврате (app.js: showContentScreen('torrents')) подставится устаревшее
    // значение или ноль, и карточка с фокусом уедет за экран.
    // Как в setupDetailLayout (catalog.js) — ноль тоже валидная позиция.
    if (mainContainer && AppState.currentScreen === 'torrents') {
        AppState.contentScroll = AppState.contentScroll || {};
        AppState.contentScroll.torrents = mainContainer.scrollTop;
    }
    AppState.currentScreen = 'detail';
    if (!window.AndroidJS || !AppState.transcodingFullOnOff) {
        AppState.currentDetailItem = torrent;
    } else {
        AppState.currentDetailItem = AppState.playFromHash ? AppState.androidBackCatalog : torrent;
    }

    if (reuse) {
        // Та же раздача, карточка собрана — показываем сразу как есть. Свежим
        // может быть только прогресс просмотра (вернулись из плеера): его и
        // обновляем, списком файлов из кэша.
        var dvReuse = getEl('detail-view');
        if (typeof Animations !== 'undefined') Animations.animateDetailShow();
        getTorrentFilesWithCache(torrent, false).then(function (files) {
            var items = [].slice.call(document.querySelectorAll('#files-list .file-item:not(.hidden)'));
            if (items.length) loadProgressForFileItems(items, torrent.hash);
            return addProgressToDetail(torrent, files);
        }).then(function (lastField) {
            if (lastField > 0 && typeof updateFocusableElements === 'function') updateFocusableElements();
            var playBtn = getEl('detail-progress-btn');
            if (playBtn && playBtn.dataset.hash) preloadDetailFile(playBtn.dataset.hash, playBtn.dataset.fileId);
        }).catch(function () { });
        setTimeout(function () {
            focusTorrentDetailStart();
            if (typeof Animations !== 'undefined' && typeof Animations.detailContentReady === 'function') {
                Animations.detailContentReady();
            }
        }, 0);
        AppState.mediaType = '';
        return;
    }

    hideCatalogDetailExtra();
    visibleItemsforDetail('showDetail');

    // Netflix-раскладка: строка метаданных, ряд актёров и заголовок ряда файлов
    detailMetaState = {
        details: null,
        isTvSeries: false,
        filesCount: 0,
        filesBytes: 0,
        torrentTitle: torrent.title || '',
        // Сезоны раздачи (поле seasons MonoServer / название / имена файлов) и
        // серии этих сезонов из TMDB. «Сезон: 1-8», «Сезоны 1-8» (так пишет
        // rutracker) шаблоны extractSeasonsFromTitle не узнают — приводим к «сезон 1-8»
        torrentSeasons: getTorrentSeasons(torrent, function (title) {
            return extractSeasonsFromTitle(title
                .replace(/сезон[ыа]?\s*:?\s*/gi, 'сезон ')
                .replace(/seasons?\s*:?\s*/gi, 'season '));
        }),
        seasonEpisodes: {}
    };
    ensureDetailMetaRow();
    ensureDetailActorsWrap();
    ensureFilesListTitle();
    clearDetailNetflixBlocks();

    var posterImg = getEl('detail-poster');
    var titleEl = getEl('detail-title-text');
    var filesList = getEl('files-list');
    setupFilePlayButtonDelegation();
    var detailSubtitle = getEl('detail-subtitle');
    var detailViewDiv = getEl('detail-view');
    var dh = document.querySelector('.detail-header');
    if (dh) dh.style.background = 'rgba(0, 0, 0, 0.3)';
    if (filesList) { filesList.style.display = 'flex'; filesList.style.flexDirection = 'row'; }
    showFilesListMessage('<div class="spinner"></div><div>Загрузка файлов...</div>');
    if (typeof Animations !== 'undefined') Animations.animateDetailShow();
    titleEl.textContent = (torrent.title || 'Без названия')
        .replace(/\[\d+\]/g, '')
        .replace(/\[сезон[^\]]*\]/gi, '')
        .trim();
    var oldProgressBlocks = document.querySelectorAll('#detail-progress');
    for (var i = 0; i < oldProgressBlocks.length; i++) oldProgressBlocks[i].remove();

    // === ПАРАЛЛЕЛЬНЫЙ ЗАПУСК: файлы + TMDB ===
    var filesPromise = getTorrentFilesWithCache(torrent, false);
    var tmdbPromise = loadAllTmdbDataForTorrent(torrent, { titleEl: titleEl, detailViewDiv: detailViewDiv, detailSubtitle: detailSubtitle });

    // Актёры и метаданные не зависят от списка файлов — рисуем отдельной ветвью,
    // иначе при пустом/ошибочном списке файлов ряд актёров вообще не появится.
    tmdbPromise.then(function (tmdbData) {
        if (!tmdbData || !isOpenTorrentDetail(torrent)) return;
        detailMetaState.isTvSeries = !!tmdbData.isTvSeries;
        detailMetaState.seasonEpisodes = tmdbData.allSeasonEpisodes || {};
        renderDetailMetaRow();
        renderDetailActorsFromDetails(tmdbData.details);
    }).catch(function () { });

    try {
        var files = await filesPromise;
        // Пока грузился список файлов, открыли другую раздачу — её карточку
        // (файлы, фокус) рисует уже свой вызов showDetail
        if (!isOpenTorrentDetail(torrent)) return;
        var poster = torrent.poster || '';
        if (!poster && torrent.data) {
            try {
                var data = JSON.parse(torrent.data);
                if (data.movie) poster = data.movie.img || (data.movie.poster_path ? 'https://image.tmdb.org/t/p/w342' + data.movie.poster_path : '');
            } catch (e) { }
        }
        posterImg.innerHTML = poster ? '<img src="' + poster + '" alt="poster">' : '<div class="no-poster">Нет постера</div>';

        if (files.length === 0) {
            showFilesListMessage('📁 Нет файлов', 'files-list-msg-compact');
        } else {
            // === РЕНДЕР ФАЙЛОВ СРАЗУ (не ждём прогресс) ===
            var videoFiles = sortEpisodeFiles(pickPlayableVideoFiles(files));
            var addedItems = renderFileItems(videoFiles, torrent.hash, torrent.title);
            // Карточка этой раздачи собрана — повторный вход её переиспользует
            // (isTorrentDetailReusable)
            if (detailViewDiv) detailViewDiv.dataset.torrentHash = String(torrent.hash || '');
            // Ряд серий — тоже пул плиток в одном и том же #files-list, и
            // прокрутка прошлой раздачи переходила к новой: долистал сериал до
            // 24-й серии, открыл другой — а он уже в конце.
            if (filesList) {
                if (typeof resetDetailRowScroll === 'function') resetDetailRowScroll(filesList);
                else filesList.scrollLeft = 0;
            }

            // Количество и общий вес — в строку метаданных под заголовком
            var totalBytes = 0;
            for (var fb = 0; fb < videoFiles.length; fb++) totalBytes += (videoFiles[fb].length || 0);
            detailMetaState.filesCount = videoFiles.length;
            detailMetaState.filesBytes = totalBytes;
            // В названии сезона нет — берём из имён файлов (S05E01, 5x01)
            if (!detailMetaState.torrentSeasons.length) {
                var fileSeasons = [];
                for (var fs = 0; fs < videoFiles.length; fs++) {
                    var fsRef = parseEpisodeRef(videoFiles[fs].path);
                    if (fsRef && fsRef.season && fileSeasons.indexOf(fsRef.season) === -1) fileSeasons.push(fsRef.season);
                }
                detailMetaState.torrentSeasons = fileSeasons.sort(function (a, b) { return a - b; });
            }
            renderDetailMetaRow();

            // Заголовок ряда нужен только когда файлов несколько: над единственной
            // плиткой с полным названием он лишний
            var filesTitle = ensureFilesListTitle();
            if (filesTitle) {
                if (videoFiles.length > 1) {
                    filesTitle.textContent = 'Серии';
                    filesTitle.classList.remove('hidden');
                } else {
                    filesTitle.classList.add('hidden');
                }
            }

            // Один батч-запрос на все файлы вместо N отдельных
            if (addedItems.length > 0) {
                loadProgressForFileItems(addedItems, torrent.hash);
            }

            // === ПРОГРЕСС АСИНХРОННО (передаём файлы, чтобы не запрашивать повторно) ===
            addProgressToDetail(torrent, files).then(function (lastField) {
                if (!isOpenTorrentDetail(torrent)) return;
                if (typeof updateFocusableElements === 'function') updateFocusableElements();
                // Кнопка появилась позже первой плитки: если фокус всё ещё там,
                // куда его поставили при открытии, — переводим на неё
                if (detailAutoFocusEl && document.querySelector('.focused') === detailAutoFocusEl) {
                    focusTorrentDetailStart();
                }
                // Кнопка уже знает, что запустит: fileId лежит в dataset и для
                // «Играть» (первый файл), и для «Продолжить N серию».
                var playBtn = getEl('detail-progress-btn');
                if (playBtn && playBtn.dataset.hash) {
                    preloadDetailFile(playBtn.dataset.hash, playBtn.dataset.fileId);
                }
            });

            // === TMDB-данные применяем когда готовы ===
            tmdbPromise.then(function (tmdbData) {
                if (!tmdbData || !isOpenTorrentDetail(torrent)) return;
                // Сезоны раздачи в названии больше не пишем («Аркейн [сезон 1, 2]»,
                // а у длинных сериалов — семнадцать чисел подряд): их показывает
                // строка меты — «Сезоны 1–17» (formatTorrentSeasonsLabel)
                if (tmdbData.cleanTitle && tmdbData.cleanTitle !== 'Без названия') titleEl.textContent = tmdbData.cleanTitle;
                loadStillsAndUpdateFiles(tmdbData.seasonNumbers || [], tmdbData.allSeasonEpisodes || {}, tmdbData.movieStill, videoFiles.length);
            }).catch(function (error) { console.error('Ошибка загрузки TMDB данных:', error); });
        }
    } catch (e) {
        console.error('Ошибка:', e);
        showFilesListMessage('❌ Ошибка загрузки файлов: ' + escapeHtml(e.message), 'files-list-msg-compact files-list-msg-error');
    }
    setTimeout(function () {
        focusTorrentDetailStart();
        // Всё отрисовано и фокус на месте — снимаем индикатор «Загрузка…»
        if (typeof Animations !== 'undefined' && typeof Animations.detailContentReady === 'function') {
            Animations.detailContentReady();
        }
    }, 200);
    AppState.mediaType = '';
}

async function loadAllTmdbDataForTorrent(torrent, elements) {
    elements = elements || {};

    var protocolBase = 'https:';
    try {
        protocolBase = String((window.AppState && AppState.protocol) || 'https:').replace(/:+$/, '');
        if (protocolBase.indexOf(':') === -1) protocolBase += ':';
    } catch (e) { }

    function normalizePosterUrl(path, size) {
        if (!path) return null;
        path = String(path);

        if (path.indexOf('http') === 0) return path;

        size = size || 'w342';

        return protocolBase + '//' + getPrimaryImageHost() + '/t/p/' + size +
            (path.charAt(0) === '/' ? path : '/' + path);
    }

    function extractSeasonsFromTitleLocal(title) {
        var seasons = [];

        if (!title) return seasons;

        function addSeason(num) {
            var n = parseInt(num, 10);
            if (!isNaN(n) && n > 0 && n < 1000 && seasons.indexOf(n) === -1) {
                seasons.push(n);
            }
        }

        var rangePatterns = [
            /\[сезон\s*(\d+)\s*[-–]\s*(\d+)\]/i,
            /\[season\s*(\d+)\s*[-–]\s*(\d+)\]/i,
            /сезон\s*(\d+)\s*[-–]\s*(\d+)/i,
            /season\s*(\d+)\s*[-–]\s*(\d+)/i,
            /\bS(\d+)\s*[-–]\s*S?(\d+)\b/i
        ];

        for (var r = 0; r < rangePatterns.length; r++) {
            var rm = title.match(rangePatterns[r]);
            if (rm && rm[1] && rm[2]) {
                var from = parseInt(rm[1], 10);
                var to = parseInt(rm[2], 10);

                if (!isNaN(from) && !isNaN(to)) {
                    if (from > to) {
                        var tmp = from;
                        from = to;
                        to = tmp;
                    }

                    for (var s = from; s <= to; s++) {
                        addSeason(s);
                    }

                    return seasons.sort(function (a, b) { return a - b; });
                }
            }
        }

        var listPatterns = [
            /\[сезон\s*([\d,\s]+)\]/i,
            /\[season\s*([\d,\s]+)\]/i,
            /сезон\s*([\d,\s]+)/i,
            /season\s*([\d,\s]+)/i,
            /\bS([\d,\s]+)/i
        ];

        for (var l = 0; l < listPatterns.length; l++) {
            var lm = title.match(listPatterns[l]);
            if (lm && lm[1]) {
                var parts = String(lm[1]).split(/[,\s]+/);
                for (var p = 0; p < parts.length; p++) {
                    addSeason(parts[p]);
                }

                if (seasons.length > 0) break;
            }
        }

        if (seasons.length === 0) {
            var singlePatterns = [
                /\[сезон\s*(\d+)\]/i,
                /\[season\s*(\d+)\]/i,
                /сезон\s*(\d+)/i,
                /season\s*(\d+)/i,
                /\bS(\d+)\b/i
            ];

            for (var sng = 0; sng < singlePatterns.length; sng++) {
                var sm = title.match(singlePatterns[sng]);
                if (sm && sm[1]) {
                    addSeason(sm[1]);
                    break;
                }
            }
        }

        return seasons.sort(function (a, b) { return a - b; });
    }

    function cleanTitleFromSeasonsLocal(title) {
        if (!title) return title;

        return String(title)
            .replace(/\[сезон[^\]]*\]/gi, '')
            .replace(/\[season[^\]]*\]/gi, '')
            .replace(/сезон\s*[\d\s,–-]+/gi, '')
            .replace(/season\s*[\d\s,–-]+/gi, '')
            .replace(/\bS\d+\b/gi, '')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function extractSeasonsFromFilesLocal() {
        var seasons = [];

        var files = [];
        try {
            if (typeof getTorrentFiles === 'function') {
                files = getTorrentFiles(torrent) || [];
            }
        } catch (e) { }

        if (!files.length) return seasons;

        function addSeason(num) {
            var n = parseInt(num, 10);
            if (!isNaN(n) && n > 0 && n < 1000 && seasons.indexOf(n) === -1) {
                seasons.push(n);
            }
        }

        var patterns = [
            /S(\d{1,2})/i,
            /(\d{1,2})x\d{2}/i,
            /Season\s*(\d{1,2})/i,
            /сезон\s*(\d{1,2})/i
        ];

        for (var i = 0; i < files.length; i++) {
            var path = String(files[i].path || '');

            for (var p = 0; p < patterns.length; p++) {
                var m = path.match(patterns[p]);
                if (m && m[1]) {
                    addSeason(m[1]);
                    break;
                }
            }
        }

        return seasons.sort(function (a, b) { return a - b; });
    }

    var initialTitle = (torrent && torrent.title) ? String(torrent.title) : 'Без названия';

    var result = {
        tmdbId: null,
        cleanTitle: initialTitle,
        seasonNumbers: [],
        isTvSeries: false,
        mediaType: 'movie',
        videoFilesCount: 0,
        allSeasonEpisodes: {},
        movieStill: null,
        details: null
    };

    if (!torrent) return result;

    var hashLower = torrent.hash ? String(torrent.hash).toLowerCase() : '';
    var known = null;

    try {
        if (hashLower) {
            if (typeof knownTorrentMeta !== 'undefined' && knownTorrentMeta && knownTorrentMeta.get) {
                known = knownTorrentMeta.get(hashLower) || null;
            }

            if (!known && typeof window.getKnownTorrentMeta === 'function') {
                known = window.getKnownTorrentMeta(hashLower) || null;
            }

            if (!known &&
                typeof lastAddedTorrentHash !== 'undefined' &&
                lastAddedTorrentHash &&
                hashLower === String(lastAddedTorrentHash).toLowerCase()) {

                var pendingItem =
                    (window.AppState && AppState.pendingDetailItem) ||
                    window.pendingCatalogItem ||
                    null;

                known = {
                    id: (window.AppState && AppState.pendingDetailTmdbId) ||
                        (pendingItem && (pendingItem.id || pendingItem.tmdbId)) ||
                        null,
                    mediaType: (window.AppState && AppState.pendingDetailMediaType) ||
                        (pendingItem && pendingItem.media_type) ||
                        null,
                    poster: (window.AppState && AppState.pendingDetailPoster) ||
                        window.pendingCatalogPoster ||
                        null
                };
            }
        }
    } catch (e) { }

    if (known) {
        if (!torrent.tmdbId && known.id) torrent.tmdbId = known.id;
        if (!torrent.media_type && known.mediaType) torrent.media_type = known.mediaType;
        if (!torrent.poster && known.poster) torrent.poster = normalizePosterUrl(known.poster, 'w342');
    }

    if (torrent.poster) {
        torrent.poster = normalizePosterUrl(torrent.poster, 'w342');
    }

    var cleanTitle = initialTitle;

    var tmdbId = torrent.tmdbId || torrent.knownTmdbId || null;

    if (!tmdbId) {
        var bracketMatch = cleanTitle.match(/\[(\d+)\]/);
        if (bracketMatch && bracketMatch[1]) {
            tmdbId = bracketMatch[1];
        }
    }

    cleanTitle = cleanTitle
        .replace(/\[\d+\]/g, '')
        .replace(/\[(tv|movie|сериал|фильм)\]/gi, '')
        .replace(/\[сезон[^\]]*\]/gi, '')
        .trim();

    // MonoServer прислал сезоны полем — название не разбираем (это для TorrServer)
    var fieldSeasons = Array.isArray(torrent.seasons) && torrent.seasons.length > 0;
    var seasonNumbers = fieldSeasons ? getTorrentSeasons(torrent) : extractSeasonsFromTitleLocal(cleanTitle);

    if (!fieldSeasons && seasonNumbers.length > 0) {
        cleanTitle = cleanTitleFromSeasonsLocal(cleanTitle);
    }

    if (seasonNumbers.length === 0) {
        seasonNumbers = extractSeasonsFromFilesLocal();
    }

    // Тип с карточки торрента (её бейдж «Сериал»/«Фильм»). Считается по самому
    // торренту — число файлов в раздаче плюс его category, — поэтому это самый
    // надёжный локальный признак, и «Сериал» здесь главнее всего остального.
    var cardMediaType = getTorrentMediaTypeFromCard(torrent);

    var forcedTv = false;

    if (cardMediaType === 'tv') forcedTv = true;
    if (torrent.media_type === 'tv') forcedTv = true;
    if (known && known.mediaType === 'tv') forcedTv = true;
    // AppState.mediaType здесь не читаем: это тип предыдущего экрана, а не этого
    // торрента (см. комментарий у knownMediaType ниже).

    // Если мы точно знаем, что это сериал, но сезон не смогли определить,
    // берём сезон 1 как fallback, иначе кадры сезонов не загрузятся.
    if (seasonNumbers.length === 0 && forcedTv) {
        seasonNumbers = [1];
    }

    result.tmdbId = tmdbId;
    result.cleanTitle = cleanTitle;
    result.seasonNumbers = seasonNumbers;

    if (elements.titleEl) {
        elements.titleEl.textContent = cleanTitle;
    }

    // Бейдж «Сериал» перебивает всё: раньше сюда попадал movie из torrent.category
    // (у сериала category бывает movie) и из уже записанного torrent.media_type
    // (мог быть испорчен предыдущим неверным определением — строка с details.media_type
    // ниже). Из-за этого о сериале грузились данные как о фильме (запрос к /movie).
    var knownMediaType = (cardMediaType === 'tv') ? 'tv' : (
        torrent.media_type ||
        torrent.knownMediaType ||
        (known && known.mediaType) ||
        null
    );

    // «Сезон/серия/эпизод/S01» в названии — признак сериала. Считаем один раз:
    // раньше эта проверка была только в самой последней ветке ниже.
    var titleLooksLikeSeries = /(^|[^a-z0-9а-яё])(сезон|season|серия|эпизод|s\d+)([^a-z0-9а-яё]|$)/i
        .test(String(torrent.title || '').toLowerCase());

    // «Фильм» с карточки — сигнал о конкретном торренте. Принимаем его только когда
    // других признаков сериала нет: бейдж считается по числу файлов, а сериал бывает
    // и одним файлом (один сезон / одна серия) — тогда важнее сезон из названия или
    // из имён файлов.
    if (!knownMediaType && cardMediaType === 'movie' &&
        seasonNumbers.length === 0 && !titleLooksLikeSeries) {
        knownMediaType = 'movie';
    }

    // Глобальный AppState.mediaType сюда больше не подмешивается. Это тип текущего
    // экрана (каталог выставляет его по категории), а не этого торрента, и он
    // оставался от предыдущего открытия: после сериала фильм запрашивался как
    // /api/tmdb/details?type=tv, а после фильма сериал — как ?type=movie.
    // Тип из каталога доходит сюда по-другому — через torrent.media_type и
    // knownTorrentMeta по hash (их заполняют playFromHash и addTorrentToServer),
    // а также через category раздачи, которую читает getTorrentMediaTypeFromCard.

    if (!knownMediaType && torrent.category) {
        var categoryLower = String(torrent.category).toLowerCase();

        if (categoryLower.indexOf('tv') !== -1 || categoryLower.indexOf('сериал') !== -1) {
            knownMediaType = 'tv';
        } else if (categoryLower.indexOf('movie') !== -1 || categoryLower.indexOf('фильм') !== -1) {
            knownMediaType = 'movie';
        }
    }

    var isTvSeries = false;

    if (knownMediaType === 'tv') {
        isTvSeries = true;
    } else if (knownMediaType === 'movie') {
        isTvSeries = false;
    } else if (seasonNumbers.length > 0) {
        isTvSeries = true;
    } else {
        try {
            if (torrent.file_stats && Array.isArray(torrent.file_stats) && torrent.file_stats.length > 1) {
                isTvSeries = true;
            } else if (torrent.data) {
                var parsedData = JSON.parse(torrent.data);
                if (
                    parsedData &&
                    parsedData.TorrServer &&
                    parsedData.TorrServer.Files &&
                    parsedData.TorrServer.Files.length > 1
                ) {
                    isTvSeries = true;
                }
            }
        } catch (e) { }

        if (!isTvSeries) {
            isTvSeries = titleLooksLikeSeries;
        }
    }

    var mediaType = isTvSeries ? 'tv' : 'movie';

    // Решение записываем обратно в торрент. Раньше сюда попадал только
    // details.media_type (ниже, если поля ещё не было), и одно неверное определение
    // прилипало к объекту на всю сессию: при следующем заходе в detail запрос опять
    // уходил не туда. Теперь тип всегда согласован с бейджем карточки.
    torrent.media_type = mediaType;

    // Логотип названия вместо текста — здесь, до первого await: это ещё задача
    // открытия, и текст названия не успевает мелькнуть до логотипа
    if (tmdbId && elements.titleEl) renderTorrentTitleLogo(torrent, tmdbId, mediaType);

    var videoFilesCount = 0;
    try {
        if (typeof getVideoFilesFromTorrent === 'function') {
            videoFilesCount = getVideoFilesFromTorrent(torrent).length;
        }
    } catch (e) { }

    var details = null;

    if (tmdbId && typeof getTmdbDetailsWithCache === 'function') {
        try {
            details = await getTmdbDetailsWithCache(tmdbId, mediaType);
        } catch (e) {
            console.warn('Ошибка загрузки TMDB details:', e);
        }
    }

    // Пока ждали TMDB, открыли другую раздачу — фон и описание этой не рисуем
    if (details && elements.detailViewDiv && !isOpenTorrentDetail(torrent)) details = null;

    if (details) {
        if (details.backdrop_path && elements.detailViewDiv) {
            var backdropUrl = torrentBackdropUrl(details.backdrop_path);

            elements.detailViewDiv.style.backgroundImage =
                'linear-gradient(to top, rgba(0, 0, 0, 0.97) 0%, rgba(0, 0, 0, 0.82) 32%, rgba(0, 0, 0, 0.38) 64%, rgba(0, 0, 0, 0.25) 100%), ' +
                'linear-gradient(to right, rgba(0, 0, 0, 0.85) 0%, rgba(0, 0, 0, 0.5) 45%, rgba(0, 0, 0, 0.1) 100%), ' +
                'url("' + backdropUrl + '")';
            elements.detailViewDiv.style.backgroundSize = 'cover';
            elements.detailViewDiv.style.backgroundPosition = 'center';
            elements.detailViewDiv.style.backgroundRepeat = 'no-repeat';
            // Тот же кадр без затемнения — для телефона в книжной ориентации:
            // там он рисуется яркой полосой в .catalog-detail-backdrop, как в
            // карточке каталога, а фон выше гасится (styles.css)
            elements.detailViewDiv.style.setProperty('--torrent-backdrop', 'url("' + backdropUrl + '")');
        }

        if (details.overview) {
            if (elements.detailSubtitle) {
                elements.detailSubtitle.textContent = details.overview;
                elements.detailSubtitle.style.display = 'block';
                elements.detailSubtitle.classList.remove('hidden');
            }
        }

        // Описание и переход в карточку каталога — теперь доступны и здесь
        revealTorrentDetailExtras(torrent, details);

        if (typeof updateDetailMetaInfo === 'function') {
            try {
                updateDetailMetaInfo(details);
            } catch (e) { }
        }

        if (!torrent.poster && details.poster_path) {
            torrent.poster = normalizePosterUrl(details.poster_path, 'w342');
        }

        var posterEl = elements.posterImg || (typeof getEl === 'function' ? getEl('detail-poster') : null);

        if (posterEl && torrent.poster && !posterEl.querySelector('img')) {
            posterEl.innerHTML = '<img src="' + torrent.poster + '" alt="poster">';
        }

        if (details.media_type && !torrent.media_type) {
            torrent.media_type = details.media_type;
        }
    }

    var allSeasonEpisodes = {};

    if (tmdbId && isTvSeries && seasonNumbers.length > 0 && typeof loadSeasonStills === 'function') {
        var seasonPromises = seasonNumbers.map(function (seasonNumber) {
            return loadSeasonStills(tmdbId, seasonNumber)
                .then(function (episodes) {
                    return {
                        season: seasonNumber,
                        episodes: episodes || []
                    };
                })
                .catch(function () {
                    return {
                        season: seasonNumber,
                        episodes: []
                    };
                });
        });

        try {
            var seasonResults = await Promise.all(seasonPromises);

            for (var i = 0; i < seasonResults.length; i++) {
                var seasonResult = seasonResults[i];

                if (seasonResult && seasonResult.episodes && seasonResult.episodes.length > 0) {
                    allSeasonEpisodes[seasonResult.season] = seasonResult.episodes;
                }
            }
        } catch (e) {
            console.warn('Ошибка загрузки кадров сезонов:', e);
        }
    }

    var movieStill = null;

    if (tmdbId && !isTvSeries && seasonNumbers.length === 0 && typeof loadMovieStill === 'function') {
        try {
            movieStill = await loadMovieStill(tmdbId);
        } catch (e) {
            console.warn('Ошибка загрузки постера/кадра фильма:', e);
        }
    }

    if (window.AppState) {
        AppState.isSerials = isTvSeries;

        if (isTvSeries && seasonNumbers.length === 1) {
            AppState.currentTMDB = tmdbId;
            AppState.currentSeason = seasonNumbers[0];
        }
    }

    if (
        hashLower &&
        tmdbId &&
        typeof knownTorrentMeta !== 'undefined' &&
        knownTorrentMeta &&
        knownTorrentMeta.set
    ) {
        try {
            knownTorrentMeta.set(hashLower, {
                id: tmdbId,
                mediaType: mediaType,
                poster: torrent.poster || null
            });
        } catch (e) { }
    }

    result.isTvSeries = isTvSeries;
    result.mediaType = mediaType;
    result.videoFilesCount = videoFilesCount;
    result.allSeasonEpisodes = allSeasonEpisodes;
    result.movieStill = movieStill;
    result.details = details;

    return result;
}

// Кадр серии. Контейнер и затемнение теперь всегда есть в плитке (buildFileItem)
// и просто гасятся классом — разбирать здесь строку разметки больше не нужно.
function updateFileItemStill(fileItem, stillImage) {
    if (!fileItem || !stillImage) return;
    if (fileItem._still) {
        fileItem._still.src = stillImage;
        fileItem._stillBox.classList.remove('hidden');
        fileItem._overlay.classList.remove('hidden');
        return;
    }
    // Плитка не из пула (чужой код мог собрать свою) — прежний путь
    var existingContainer = fileItem.querySelector('.file-still-container');
    if (existingContainer) { var img = existingContainer.querySelector('img'); if (img) img.src = stillImage; }
}

function updateDetailMetaInfo(tmdbData) {
    // Те же данные, но одной строкой под заголовком (торрентный detail).
    // Вызывается из обоих путей загрузки TMDB — и воркерного, и запасного.
    // Стоит ДО проверки #catalog-detail-meta: этот блок создаёт карточка
    // каталога, и пока её в сеансе не открывали, функция выходила сразу —
    // строка метаданных оставалась без года, рейтинга и жанров, а описание
    // сериала не запоминалось (его возвращает updateDetailOverviewForFocus).
    detailMetaState.details = tmdbData;
    if (tmdbData) {
        // /api/tmdb/details отдаёт тип в поле type, media_type там не бывает
        detailMetaState.isTvSeries = detailMetaState.isTvSeries ||
            tmdbData.type === 'tv' || tmdbData.media_type === 'tv' ||
            tmdbData.number_of_seasons !== undefined;
    }
    renderDetailMetaRow();

    var metaContainer = getEl('catalog-detail-meta');
    if (!metaContainer) return;

    metaContainer.innerHTML = '';

    // Год
    if (tmdbData.release_date || tmdbData.first_air_date) {
        var year = (tmdbData.release_date || tmdbData.first_air_date).substring(0, 4);
        var yearChip = document.createElement('div');
        yearChip.className = 'catalog-meta-chip';
        yearChip.textContent = year;
        metaContainer.appendChild(yearChip);
    }
    // Рейтинг
    if (tmdbData.vote_average) {
        var ratingChip = document.createElement('div');
        ratingChip.className = 'catalog-meta-chip';
        ratingChip.textContent = '⭐ ' + tmdbData.vote_average.toFixed(1);
        metaContainer.appendChild(ratingChip);
    }
    // Тип контента
    var typeChip = document.createElement('div');
    typeChip.className = 'catalog-meta-chip';
    typeChip.textContent = (tmdbData.media_type === 'tv' || tmdbData.number_of_seasons !== undefined) ? 'Сериал' : 'Фильм';
    metaContainer.appendChild(typeChip);
    // Жанры
    if (tmdbData.genres && Array.isArray(tmdbData.genres)) {
        var genresLen = Math.min(tmdbData.genres.length, 3);
        for (var i = 0; i < genresLen; i++) {
            var genreChip = document.createElement('div');
            genreChip.className = 'catalog-meta-chip';
            genreChip.textContent = tmdbData.genres[i].name;
            metaContainer.appendChild(genreChip);
        }
    }

    // Если мы добавили хотя бы один чип, показываем контейнер
    if (metaContainer.children.length > 0) {
        metaContainer.classList.add('hidden');
        metaContainer.style.display = 'none';
    }
}

/** Открытая карточка раздачи — с файлами и id TMDB; иначе её hash (найдёт player.js) */
function detailTorrentFor(hash) {
    var cur = AppState.currentDetailItem;
    return cur && cur.hash && String(cur.hash).toLowerCase() === String(hash).toLowerCase() ? cur : String(hash);
}

// ==================== ДЕЛЕГИРОВАНИЕ PLAY-КНОПОК В ФАЙЛАХ ====================
function setupFilePlayButtonDelegation() {
    var filesList = getEl('files-list');
    if (!filesList || filesList._playDelegationBound) return;

    filesList._playDelegationBound = true;

    filesList.addEventListener('click', async function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('.play-btn') : null;
        if (!btn) return;

        e.stopPropagation();

        var item = btn.closest('.file-item');

        var hash = btn.dataset.hash || (item && item.dataset.hash) || '';

        var fileId = parseInt(btn.dataset.fileId || (item && item.dataset.fileId) || '1', 10);
        if (!fileId) fileId = 1;

        var episodeIndex = null;
        var rawEpisode = btn.dataset.episodeIndex;

        if ((!rawEpisode || rawEpisode === 'null') && item && item.dataset.episodeIndex !== undefined) {
            rawEpisode = item.dataset.episodeIndex;
        }

        if (rawEpisode !== undefined && rawEpisode !== '' && rawEpisode !== 'null') {
            var parsedEpisode = parseInt(rawEpisode, 10);
            if (!isNaN(parsedEpisode)) episodeIndex = parsedEpisode;
        }

        // Немой return здесь означал: нажал «играть» на серии — ничего не
        // произошло, причина неизвестна. ensureTorrserverOnline объясняет её
        // баннером и проверяет не только «адрес задан», но и «сервер отвечает».
        if (!hash) {
            if (typeof window.showErrorBanner === 'function') window.showErrorBanner('Не удалось начать воспроизведение', 'У файла нет hash раздачи');
            return;
        }
        if (!(await ensureTorrserverOnline())) return;

        var playUrl = AppState.currentTorrserverUrl + '/play/' + hash + '/' + fileId;

        var overlay = getEl('playback-overlay');
        if (overlay) overlay.classList.add('active');

        var detailView = getEl('detail-view');
        if (detailView) detailView.style.pointerEvents = 'none';

        // Серию выбрали сами: прогресс серий после неё стирается (player.js)
        if (typeof window.prepareSeriesRewatch === 'function') await window.prepareSeriesRewatch(detailTorrentFor(hash), null, fileId);

        startHLSPlayback(playUrl, 0, false, episodeIndex).finally(function () {
            if (overlay) overlay.classList.remove('active');
            if (detailView) detailView.style.pointerEvents = 'auto';
        });
    });
}
// ==================== /ДЕЛЕГИРОВАНИЕ PLAY-КНОПОК ====================

// ==================== ПУЛ ПЛИТОК ФАЙЛОВ ====================
/**
 * У сериала в раздаче бывает и сорок файлов, и шестьдесят, и каждая плитка
 * собиралась шаблонной строкой с инлайновыми стилями — заново на каждое
 * открытие карточки. Теперь плитки живут в #files-list постоянно: пул дорастает
 * до самой длинной раздачи за сеанс, лишние гасятся классом .hidden. Фокус их
 * не увидит: updateFocusableElements отбирает элементы по offsetParent !== null
 * (control.js).
 *
 * Инлайновые стили полосы прогресса ушли в CSS: правила
 * .file-progress-container и .file-progress-fill в styles.css уже были и
 * повторяли их почти один в один.
 *
 * Служебные сообщения («Загрузка файлов…», «Нет файлов», ошибка) переехали в
 * отдельный узел: раньше каждое из них переписывало #files-list целиком и
 * теперь уничтожило бы пул.
 */

/** Контейнер списка с узлом под сообщения. Пересобирается, только если список кто-то очистил */
function ensureFilesListShell() {
    var list = getEl('files-list');
    if (!list) return null;
    if (!list._msg || list._msg.parentNode !== list) {
        list.innerHTML = '';
        var msg = document.createElement('div');
        msg.className = 'files-list-msg hidden';
        list.appendChild(msg);
        list._msg = msg;
        list._pool = [];
    }
    return list;
}

function buildFileItem() {
    var item = document.createElement('div');
    item.className = 'file-item hidden';

    var stillBox = document.createElement('div');
    stillBox.className = 'file-still-container hidden';
    var still = document.createElement('img');
    still.decoding = 'async';
    still.alt = '';
    stillBox.appendChild(still);

    var overlay = document.createElement('div');
    overlay.className = 'file-overlay hidden';

    // Кадр не отдался — прячем и его контейнер, и затемнение над ним,
    // иначе поверх плитки остаётся тёмный прямоугольник ни от чего
    still.onerror = function () {
        stillBox.classList.add('hidden');
        overlay.classList.add('hidden');
    };

    var content = document.createElement('div');
    content.className = 'file-content';
    var play = document.createElement('button');
    play.className = 'play-btn';
    play.textContent = '▶';
    content.appendChild(play);

    var info = document.createElement('div');
    info.className = 'file-info';
    // marquee-text: «Серия 5 - Длинное название» в плитку не помещается,
    // под фокусом подпись прокручивается (applyTitleMarquee в control.js)
    var name = document.createElement('div');
    name.className = 'file-name marquee-text';
    name.appendChild(document.createElement('span'));
    var size = document.createElement('div');
    size.className = 'file-size';
    info.appendChild(name);
    info.appendChild(size);

    var progressBox = document.createElement('div');
    progressBox.className = 'file-progress-container';
    var fill = document.createElement('div');
    fill.className = 'file-progress-fill';
    progressBox.appendChild(fill);

    item.appendChild(stillBox);
    item.appendChild(overlay);
    item.appendChild(content);
    item.appendChild(info);
    item.appendChild(progressBox);

    item._stillBox = stillBox;
    item._still = still;
    item._overlay = overlay;
    item._play = play;
    item._name = name;
    item._size = size;
    item._fill = fill;
    return item;
}

/**
 * Вернуть плитку в исходное состояние и погасить.
 *
 * data-атрибуты чистим обязательно: по ним ищут плитку и updateCurrentFileProgress
 * (js/player.js), и loadProgressForFileItems — погашенная плитка с хэшем прошлой
 * раздачи отвечала бы на этот поиск вместо нужной.
 */
function resetFileItem(item) {
    if (!item) return;
    item.classList.add('hidden');
    item.classList.remove('has-progress');
    item.classList.remove('focused');
    item._stillBox.classList.add('hidden');
    item._overlay.classList.add('hidden');
    if (item._still.getAttribute('src')) item._still.removeAttribute('src');
    item._fill.style.width = '';
    item._fill.style.opacity = '';
    delete item.dataset.hash;
    delete item.dataset.fileId;
    delete item.dataset.fileName;
    delete item.dataset.episodeIndex;
    delete item.dataset.progressTimecode;
    delete item.dataset.progressDuration;
}

function clearFilesList() {
    var list = ensureFilesListShell();
    if (!list) return;
    for (var i = 0; i < list._pool.length; i++) resetFileItem(list._pool[i]);
    hideFilesListMessage(list);
}

function showFilesListMessage(html, modifier) {
    var list = ensureFilesListShell();
    if (!list) return;
    for (var i = 0; i < list._pool.length; i++) resetFileItem(list._pool[i]);
    list._msg.className = 'files-list-msg' + (modifier ? ' ' + modifier : '');
    list._msg.innerHTML = html;
}

function hideFilesListMessage(list) {
    list = list || ensureFilesListShell();
    if (!list || !list._msg) return;
    if (list._msg.innerHTML) list._msg.innerHTML = '';
    list._msg.className = 'files-list-msg hidden';
}

function acquireFileItem(list, index) {
    while (list._pool.length <= index) {
        var el = buildFileItem();
        list.appendChild(el);
        list._pool.push(el);
    }
    return list._pool[index];
}

function fillFileItem(item, file, hash, name, episodeIndex) {
    var fileName = String(file.path || '').split('/').pop() || ('Файл ' + file.id);
    resetFileItem(item);
    item.dataset.hash = hash;
    item.dataset.fileId = file.id;
    item.dataset.fileName = fileName;
    var hasEpisode = episodeIndex !== undefined && episodeIndex !== null;
    if (hasEpisode) item.dataset.episodeIndex = episodeIndex;
    item._play.dataset.hash = hash;
    item._play.dataset.fileId = file.id;
    item._play.dataset.episodeIndex = hasEpisode ? episodeIndex : '';
    setFileItemName(item, name);
    item._size.textContent = formatBytes(file.length);
    item.classList.remove('hidden');
    return item;
}

function setFileItemName(item, name) {
    var box = item._name || item.querySelector('.file-name');
    if (!box) return;
    var span = box.firstElementChild;
    if (span) span.textContent = name; else box.textContent = name;
    box.title = name;
    // Прежняя подпись могла уже крутиться бегущей строкой со своим сдвигом
    box.classList.remove('marquee');
}

var FILE_ITEM_EXTENSIONS = ['mkv', 'mp4', 'avi', 'mov', 'webm', 'm4v'];

/**
 * Разложить файлы раздачи по плиткам пула и погасить остаток.
 * @returns {Array} показанные плитки — в том же порядке, что и раньше
 */
function renderFileItems(videoFiles, hash, singleTitle) {
    var list = ensureFilesListShell();
    if (!list) return [];
    hideFilesListMessage(list);

    var single = videoFiles.length === 1;
    var used = [];
    for (var i = 0; i < videoFiles.length; i++) {
        var file = videoFiles[i];
        var ext = String(file.path || '').split('.').pop().toLowerCase();
        if (FILE_ITEM_EXTENSIONS.indexOf(ext) === -1) continue;
        var item = acquireFileItem(list, used.length);
        // Сведения о сериях уже есть (раздачу открывали, плеер их догружал) —
        // сразу с названием, без перерисовки после ответа TMDB
        var label = single ? singleTitle : formatEpisodeLabel(getTorrentEpisodeMeta(hash, file.id), i + 1);
        fillFileItem(item, file, hash, label, single ? null : i);
        used.push(item);
    }
    for (var j = used.length; j < list._pool.length; j++) resetFileItem(list._pool[j]);
    return used;
}

/** Совместимость: одиночная плитка через пул. Клик по .play-btn ловит делегирование
 *  в setupFilePlayButtonDelegation(). */
function addFileItem(file, hash, name, episodeIndex) {
    var ext = String(file.path || '').split('.').pop().toLowerCase();
    if (FILE_ITEM_EXTENSIONS.indexOf(ext) === -1) return null;
    var list = ensureFilesListShell();
    if (!list) return null;
    var used = 0;
    while (used < list._pool.length && !list._pool[used].classList.contains('hidden')) used++;
    return fillFileItem(acquireFileItem(list, used), file, hash, name, episodeIndex);
}

// Кадр, название и описание серии — по сопоставлению файла с серией
// (buildEpisodeMetaByFile), а не по порядку плиток: раньше серии без кадра
// в TMDB выпадали из списка, и все следующие кадры съезжали на плитку вперёд.
async function loadStillsAndUpdateFiles(seasonNumbers, allSeasonEpisodes, movieStill, totalVideoFiles) {
    if (seasonNumbers.length > 0 && Object.keys(allSeasonEpisodes).length > 0) {
        var fileItems = document.querySelectorAll('#files-list .file-item:not(.hidden)');
        if (!fileItems.length || !fileItems[0].dataset.hash) return;
        var hash = fileItems[0].dataset.hash;
        var files = [];
        for (var f = 0; f < fileItems.length; f++) {
            files.push({ id: fileItems[f].dataset.fileId, path: fileItems[f].dataset.fileName || '' });
        }
        var byFileId = buildEpisodeMetaByFile(files, seasonNumbers, allSeasonEpisodes);
        setTorrentEpisodeMeta(hash, byFileId);

        var single = fileItems.length === 1;
        for (var i = 0; i < fileItems.length; i++) {
            var meta = byFileId[String(fileItems[i].dataset.fileId)];
            if (!meta) continue;
            // У одиночного файла на плитке полное название раздачи — оставляем
            if (!single) setFileItemName(fileItems[i], formatEpisodeLabel(meta, i + 1));
            if (meta.stillPath) {
                (function (item, url, index) { setTimeout(function () { updateFileItemStill(item, buildTmdbPosterUrl(url, 'w300')); }, index * 30); })(fileItems[i], meta.stillPath, i);
            }
        }

        // Описание теперь может зависеть от плитки под фокусом
        var sub = getEl('detail-subtitle');
        if (sub) {
            sub.classList.add('episode-switchable');
            sub._overviewKey = '';
        }
        updateDetailOverviewForFocus(document.querySelector('#files-list .file-item.focused'));
    } else if (totalVideoFiles === 1 && movieStill) {
        var fileItem = document.querySelector('#files-list .file-item:not(.hidden)'); if (fileItem) setTimeout(function () { updateFileItemStill(fileItem, movieStill); }, 100);
    }
}

// Вспомогательная функция применения прогресса к элементу
function applyProgressToItem(item, timecode, duration) {
    var progressPercent = Math.min((timecode / duration) * 100, 98);
    var progressFill = item.querySelector('.file-progress-fill');
    if (progressFill) {
        progressFill.style.width = progressPercent + '%';
        if (progressPercent > 5) {
            progressFill.style.opacity = '1';
            item.classList.add('has-progress');
        }
    }
    item.dataset.progressTimecode = timecode;
    item.dataset.progressDuration = duration;
}

function getVideoFilesForProgress(files) {
    var videoFiles = pickPlayableVideoFiles(files);
    // Номер — в списке серий (как в плеере и на плитках), по нему «Продолжить»
    // берёт следующую серию. Раньше это был номер среди всех файлов раздачи:
    // .srt/.nfo перед видео сдвигали его, а порядок был как в .torrent
    videoFiles = sortEpisodeFiles(videoFiles);
    for (var k = 0; k < videoFiles.length; k++) videoFiles[k]._progressIndex = k;
    return videoFiles;
}

/**
 * Какая из двух отметок просмотра свежее.
 *
 * Раньше «последней серией» считалась та, что дальше по списку файлов
 * (максимальный index). Переключился в плеере с 1-й серии на 2-ю и вышел — всё
 * совпадало случайно; а стоило вернуться к более ранней серии, и карточка
 * продолжала предлагать самую дальнюю из просмотренных.
 *
 * Время правки отдаёт сам сервер: /api/timecode/batch кладёт в ответ поле
 * timestamp (это updated_at из таблицы timecodes). Если сервер старый и поля
 * нет, сравнение откатывается на прежний порядок по индексу.
 */
function isNewerWatchEntry(entry, current) {
    if (entry.timestamp && current.timestamp && entry.timestamp !== current.timestamp) {
        return entry.timestamp > current.timestamp;
    }
    return entry.index > current.index;
}

function getTorrentProgressBatch(hash, files) {
    if (!hash) return Promise.resolve({ byFileId: {}, lastWatched: null });
    var cached = torrentProgressCache.get(hash);
    if (cached) return Promise.resolve(cached);
    if (torrentProgressInFlight[hash]) return torrentProgressInFlight[hash];

    var request = (async function () {
        var videoFiles = getVideoFilesForProgress(files);
        var result = { byFileId: {}, lastWatched: null };
        if (!videoFiles.length) return result;

        try {
            // Фильм/серия каждого файла: сервер запоминает их и отдаёт общий
            // таймкод фильма — начатый в другой раздаче (4K → 1080p) продолжится
            // с того же места (getTimecodeMediaKey в player.js)
            // Сборник фильмов: у каждого файла свой фильм коллекции — карту
            // файлов считаем до ключей (ensureCollectionMap в player.js)
            if (typeof window.ensureCollectionMap === 'function') {
                try { await window.ensureCollectionMap(hash, 1500); } catch (e) { }
            }
            var mediaKeys = null;
            if (typeof window.getTimecodeMediaKey === 'function') {
                for (var m = 0; m < videoFiles.length; m++) {
                    var mk = null;
                    try { mk = window.getTimecodeMediaKey(hash, videoFiles[m].id, videoFiles); } catch (e) { mk = null; }
                    if (mk) (mediaKeys || (mediaKeys = {}))[String(videoFiles[m].id)] = mk;
                }
            }
            var batchBody = {
                hash: hash,
                fileIds: videoFiles.map(function (file) { return parseInt(file.id, 10); }),
                clientId: localStorage.getItem('clientId')
            };
            if (mediaKeys) batchBody.mediaKeys = mediaKeys;
            var response = await bgFetch(SERVER_URL + '/api/timecode/batch', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(batchBody)
            });
            if (!response.ok) return result;
            var data = await response.json();
            if (!data.success || !data.timecodes) return result;

            for (var i = 0; i < videoFiles.length; i++) {
                var file = videoFiles[i];
                var timecode = data.timecodes[file.id];
                if (!timecode || !(timecode.timecode > 0)) continue;
                var entry = {
                    hash: hash,
                    fileId: file.id,
                    timecode: timecode.timecode,
                    duration: timecode.duration || 0,
                    index: file._progressIndex,
                    timestamp: timecode.timestamp || 0,
                    fileName: String(file.path || file.name || '').split('/').pop()
                };
                result.byFileId[String(file.id)] = entry;
                if (!result.lastWatched || isNewerWatchEntry(entry, result.lastWatched)) {
                    result.lastWatched = entry;
                }
            }
        } catch (error) {
            console.error('Progress batch request failed:', error);
        }
        return result;
    })();

    torrentProgressInFlight[hash] = request;
    return request.then(function (result) {
        delete torrentProgressInFlight[hash];
        torrentProgressCache.set(hash, result);
        return result;
    }, function (error) {
        delete torrentProgressInFlight[hash];
        throw error;
    });
}

async function loadProgressForTorrent(torrent, preloadedFiles) {
    if (!torrent || !torrent.hash) return null;
    var files = Array.isArray(preloadedFiles) && preloadedFiles.length
        ? preloadedFiles
        : await getTorrentFilesWithCache(torrent, false);
    var progress = await getTorrentProgressBatch(torrent.hash, files);
    if (!progress.lastWatched) return null;

    var last = progress.lastWatched;
    return {
        hash: torrent.hash,
        fileId: last.fileId,
        timecode: last.timecode,
        duration: last.duration,
        episodeIndex: last.index,
        totalEpisodes: getVideoFilesForProgress(files).length,
        episodeName: last.fileName,
        isSeries: getVideoFilesForProgress(files).length > 1
    };
}

async function loadProgressForFileItems(items, hash) {
    if (!items || !items.length || !hash) return;
    var files = [];
    for (var i = 0; i < items.length; i++) {
        files.push({
            id: items[i].dataset.fileId,
            path: items[i].dataset.fileName || String(items[i].dataset.fileId) + '.mkv'
        });
    }
    var progress = await getTorrentProgressBatch(hash, files);
    for (var j = 0; j < items.length; j++) {
        var itemProgress = progress.byFileId[String(items[j].dataset.fileId)];
        if (itemProgress && itemProgress.duration > 0) {
            applyProgressToItem(items[j], itemProgress.timecode, itemProgress.duration);
        }
    }
}

/* ==================== РАЗБОР ffprobe ====================
 *
 * Рядом с каждой раздачей Jacred отдаёт ffprobe — реальные потоки файла:
 * разрешение, кодеки, битрейт, звуковые дорожки с языками и названиями,
 * субтитры. Отсюда берётся и качество, и та сводка, что показана в списке.
 *
 * Качество берём отсюда, а не из info.quality, потому что info.quality Jacred
 * выводит из НАЗВАНИЯ и на рипах регулярно ошибается. Замер по выдаче «Дюны»
 * (169 раздач, 137 с ffprobe): разошёлся с файлом в 25 случаях, и в 24 из них
 * занизил до 480 — это и есть «в названии 1080p, а в фильтре SD». Ошибается
 * предсказуемо: нет явного «1080p» в названии (BDRip, WEBRip, WEB-DLRip) —
 * ставится 480; а когда «(1080p)» есть, но перед ним лишние блоки в скобках
 * («3D (HSBS) / BDRip (1080p)», «Blu-Ray Remux (1080p)»), разбор до
 * разрешения не доходит.
 *
 * У этих функций есть близнец в torrents-worker.js (нормализацией выдачи
 * занимается воркер, общего кода с ним нет). Править обе копии.
 */

/* Обложку раздачи часто вшивают в контейнер ОТДЕЛЬНЫМ видеопотоком, и она
 * бывает крупнее самого фильма: внутри рипа 1150x480 попадался mjpeg
 * 3840x2160. Без этого списка такой рип определялся бы как 4K. */
var FFPROBE_COVER_CODECS = ['mjpeg', 'png', 'bmp', 'gif', 'jpeg', 'webp'];

var FFPROBE_VIDEO_NAMES = {
    h264: 'H.264', hevc: 'HEVC', av1: 'AV1', vp9: 'VP9',
    mpeg4: 'MPEG-4', mpeg2video: 'MPEG-2', vc1: 'VC-1', xvid: 'XviD'
};

/** Сколько дорожек и языков субтитров показываем, прежде чем свернуть в «+N» */
var FFPROBE_MAX_AUDIO = 4;
var FFPROBE_MAX_SUBS = 5;
var FFPROBE_TRACK_TITLE_MAX = 26;

/** Главный видеопоток: самый крупный из тех, что не обложка */
function pickFfprobeVideoStream(ffprobe) {
    if (!ffprobe || !ffprobe.length) return null;

    var best = null;
    for (var i = 0; i < ffprobe.length; i++) {
        var s = ffprobe[i];
        if (!s || s.codec_type !== 'video') continue;
        if (FFPROBE_COVER_CODECS.indexOf(String(s.codec_name || '').toLowerCase()) !== -1) continue;

        var w = s.width || 0, h = s.height || 0;
        if (!w || !h) continue;
        if (!best || w * h > best.width * best.height) best = s;
    }
    return best;
}

/**
 * Качество по размеру кадра.
 *
 * Ни ширины, ни высоты поодиночке не хватает. У кино чёрные поля обрезаны
 * прямо в файле (1920x800, 3840x1608) — по высоте это уехало бы на ступень
 * вниз. А у кадров 4:3 и обрезанных по бокам (1080x720, 960x720) наоборот
 * мала ширина. Поэтому берём большее из двух прочтений: собственной высоты и
 * высоты, восстановленной из ширины по 16:9.
 *
 * Отдельно — 3D: там два кадра сложены в один файл, сверху-вниз (1920x2160)
 * или бок о бок. Такой кадр не бывает почти квадратным или втрое шире
 * широкоэкранного, так что по форме их и узнаём, возвращая к одному кадру.
 *
 * Проверено на 212 раздачах из четырёх выдач, где разрешение названо и в
 * заголовке: совпало 210. Оба расхождения — там, где врёт заголовок
 * (1024x576 с подписью «720p | iPad», 960x720 с подписью «1080»).
 *
 * Границы подобраны так, чтобы на выходе были только значения из
 * QUALITY_OPTIONS: качество, которого нет в списке фильтра, сделало бы
 * раздачу недостижимой ни одним его вариантом.
 */
function qualityFromFrame(width, height) {
    var w = width || 0, h = height || 0;
    if (!w || !h) return 0;

    if (h > w * 0.9) h = h / 2;        // 3D, кадры сложены сверху-вниз
    if (w > h * 3) w = w / 2;          // 3D, кадры сложены бок о бок

    var eff = Math.max(h, w * 9 / 16);

    if (eff >= 1700) return 2160;
    if (eff >= 900) return 1080;
    if (eff >= 650) return 720;
    if (eff >= 380) return 480;
    return 360;
}

/**
 * Запасной разбор — по названию, когда ffprobe нет (около пятой части выдачи).
 *
 * Берём НАИБОЛЬШЕЕ из встреченных «1080p», «2160p»: в «UHD BDRip 1080p»
 * первым стоит слово UHD, но настоящее разрешение названо цифрой. Латинская p
 * и кириллическая р равноправны — на трекерах встречаются обе.
 */
function qualityFromTitle(title) {
    var t = String(title || '');
    var re = /(\d{3,4})\s*[pi\u0440](?![\da-z\u0430-\u044f])/gi;
    var best = 0, m;

    while ((m = re.exec(t)) !== null) {
        var v = parseInt(m[1], 10);
        if (v > best) best = v;
    }

    if (best >= 2000) return 2160;
    if (best >= 1000) return 1080;
    if (best >= 700) return 720;
    if (best >= 400) return 480;
    if (best >= 300) return 360;

    // Цифр нет вовсе — остаётся словесная пометка
    if (/4\s*[k\u043a]|\buhd\b/i.test(t)) return 2160;
    return 0;
}

/* Признаки HDR в названии. Хвост «(?![буквы])» обязателен: без него под HDR
 * попадала бы студия HDRezka, а она стоит в названии почти каждой второй
 * раздачи. */
var HDR_TITLE_RE = /HDR(?![a-z\u0430-\u044f])|HDR10|Dolby\s*Vision|\bDV\s*[\d.]|\bHLG\b|PQ10/i;

/**
 * SDR или HDR.
 *
 * info.videotype Jacred тоже выводит из названия и тоже иногда не дочитывает:
 * на четырёх раздачах из 449 в заголовке стоит «4K, HEVC, Dolby Vision» или
 * «4K, HEVC, HDR», а videotype всё равно sdr.
 *
 * Поправка односторонняя — только sdr → hdr. Обратный случай тоже встречается
 * (пять раздач помечены hdr, хотя в названии лишь «10-bit» или AV1, а 10 бит
 * сами по себе не HDR), но там нечем проверить: цветовых полей ffprobe не
 * отдаёт. Пропустить значок — ошибка меньшая, чем нарисовать несуществующий.
 */
function resolveVideotype(item, info) {
    var vt = String((info && info.videotype) || (item && item.videotype) || '').toLowerCase();
    if (vt === 'hdr') return vt;

    var title = String((item && (item.Title || item.title)) || '');
    if (HDR_TITLE_RE.test(title)) return 'hdr';

    return vt;
}

/**
 * Качество раздачи: измеренное важнее заявленного.
 *
 * ffprobe (реальный файл) → название (что обещает раздающий) → info.quality
 * (догадка Jacred). Последняя ступень оставлена, чтобы при пустом ffprobe и
 * безымянном разрешении поведение было прежним, а не «N/A».
 */
function resolveTorrentQuality(item, info) {
    var v = pickFfprobeVideoStream(item && item.ffprobe);
    if (v) {
        var byFrame = qualityFromFrame(v.width, v.height);
        if (byFrame) return byFrame;
    }

    var byTitle = qualityFromTitle(item && (item.Title || item.title));
    if (byTitle) return byTitle;

    return (info && info.quality) || (item && item.quality) || 0;
}

/** Раскладка звука в привычном виде: «5.1(side)» → «5.1», «stereo» → «2.0» */
function normalizeChannelLayout(stream) {
    var layout = String((stream && stream.channel_layout) || '').toLowerCase();

    if (layout) {
        if (layout.indexOf('mono') !== -1) return '1.0';
        if (layout.indexOf('stereo') !== -1) return '2.0';
        // «5.1(side)», «7.1(wide)» — уточнение в скобках лишнее
        var m = layout.match(/^(\d+\.\d+)/);
        if (m) return m[1];
    }

    // Раскладку заполняют не всегда, но число каналов есть почти везде
    var ch = stream && stream.channels;
    if (ch === 1) return '1.0';
    if (ch === 2) return '2.0';
    if (ch === 6) return '5.1';
    if (ch === 8) return '7.1';
    return '';
}

/** Битрейт одного потока: BPS (тег Matroska) и bit_rate (поле контейнера)
 *  дополняют друг друга — у одних раздач заполнено одно, у других другое */
function streamBitrate(stream) {
    if (!stream) return 0;
    var bps = parseInt((stream.tags && stream.tags.BPS) || 0, 10) || 0;
    if (!bps) bps = parseInt(stream.bit_rate || 0, 10) || 0;
    return bps > 0 ? bps : 0;
}

/**
 * Битрейт раздачи — сумма битрейтов потоков, но только если известен битрейт
 * ВИДЕО. Иначе ноль: пусть лучше числа не будет совсем.
 *
 * Оба ограничения вынужденные, каждое проверено на данных.
 *
 * Считать из размера и длительности нельзя, хотя соблазн есть: у сборников
 * Size — это ВЕСЬ сезон, а DURATION — одна серия, и деление завышало
 * результат до трёх тысяч раз («Во все тяжкие», 1-5 сезоны). Сумма потоков
 * относится к одному файлу и на фильмах совпадает с делением до сотых.
 *
 * А без битрейта видео сумма вырождается в звук: у 179 раздач из 449 битрейт
 * заполнен только у части звуковых дорожек, и «сумма» давала 0,58 Мбит/с для
 * раздачи 720p на 3,4 ГБ. Битрейт — это ровно то число, по которому сравнивают
 * раздачи одного разрешения, поэтому неверное здесь хуже отсутствующего.
 */
function ffprobeBitrate(ffprobe, videoStream) {
    var videoBps = streamBitrate(videoStream);
    if (!videoBps) return 0;

    var total = videoBps;
    for (var i = 0; i < ffprobe.length; i++) {
        var s = ffprobe[i];
        if (!s || s === videoStream) continue;
        if (s.codec_type !== 'audio' && s.codec_type !== 'subtitle') continue;
        total += streamBitrate(s);
    }

    return total;
}

/**
 * Название дорожки коротко.
 *
 * Выбирают дорожку по студии, а она на трекерах стоит в скобках:
 * «Двухголосый закадровый [Кубик в Кубе]». Обрезание с конца съело бы именно
 * её и оставило четыре неразличимых «Двухголосый закадровый…», поэтому из
 * длинного названия берём скобки, а обрезаем только если и без них длинно.
 */
function shortTrackTitle(title) {
    var t = String(title || '').replace(/\s+/g, ' ').trim();
    if (t.length <= FFPROBE_TRACK_TITLE_MAX) return t;

    var bracket = t.match(/[\[(]([^\])]+)[\])]/);
    if (bracket && bracket[1].length <= FFPROBE_TRACK_TITLE_MAX) return bracket[1].trim();

    return t.slice(0, FFPROBE_TRACK_TITLE_MAX - 1) + '…';
}

/**
 * Короткая сводка по файлу для показа в списке — то, что решает, стоит ли
 * брать именно эту раздачу и пойдёт ли она на конкретном телевизоре:
 * разрешение, видеокодек (HEVC и AV1 старые приставки не тянут), битрейт,
 * раскладка звука, языки и названия дорожек, языки субтитров.
 *
 * Полный ffprobe не храним: в выдаче бывают сотни раздач, у иной по два
 * десятка субтитров, и весь этот массив ещё и передаётся из воркера.
 * Поэтому списки здесь же подрезаются, а остаток считается в more*.
 */
function summarizeFfprobe(ffprobe) {
    if (!ffprobe || !ffprobe.length) return null;

    var v = pickFfprobeVideoStream(ffprobe);
    var audio = [], subs = [], layout = '', bestChannels = 0;
    var audioSeen = {}, audioTotal = 0, subsTotal = 0;

    for (var i = 0; i < ffprobe.length; i++) {
        var s = ffprobe[i];
        if (!s) continue;
        var tags = s.tags || {};
        var lang = String(tags.language || '').toLowerCase();

        if (s.codec_type === 'audio') {
            audioTotal++;

            // Лучшую раскладку показываем одну на раздачу: человеку важно, есть
            // ли вообще многоканальный звук, а не какой он у каждой дорожки
            if ((s.channels || 0) > bestChannels) {
                bestChannels = s.channels || 0;
                layout = normalizeChannelLayout(s);
            }

            var title = shortTrackTitle(tags.title);
            // Безымянная дорожка без языка чипом не станет — рисовать в ней
            // нечего, и чип «+N» её тоже не считает
            if (lang || title) {
                var key = lang + '\u0000' + title;
                if (!audioSeen[key]) {
                    audioSeen[key] = 1;
                    if (audio.length < FFPROBE_MAX_AUDIO) audio.push({ lang: lang, title: title });
                }
            }
        } else if (s.codec_type === 'subtitle') {
            subsTotal++;
            if (lang && subs.indexOf(lang) === -1 && subs.length < FFPROBE_MAX_SUBS) subs.push(lang);
        }
    }

    if (!v && !audioTotal && !subsTotal) return null;

    return {
        w: v ? v.width : 0,
        h: v ? v.height : 0,
        vcodec: v ? String(v.codec_name || '').toLowerCase() : '',
        bitrate: ffprobeBitrate(ffprobe, v),
        layout: layout,
        audio: audio,
        subs: subs,
        // Сколько РАЗНЫХ дорожек не поместилось. audioTotal считает все, включая
        // дубли по языку и названию, поэтому вычитаем именно показанные
        moreAudio: Math.max(0, Object.keys(audioSeen).length - audio.length),
        moreSubs: 0
    };
}

function normalizeSearchResult(item) {

    var info = item.info || {};

    var rawTracker = item.Tracker || item.tracker || '';
    var tracker = String(rawTracker).trim();

    var title = item.Title || item.title || info.name || info.originalname || item.name || 'Без названия';

    // Сохраняем "чистое" название отдельно для внутреннего использования (добавление в TorrServer)
    var cleanName = info.name || item.name || title;

    // Определяем released/year из разных возможных источников
    var releasedRaw = info.relased || info.released || item.PublishDate || null;
    var releasedYear = null;
    if (typeof releasedRaw === 'number') {
        releasedYear = releasedRaw;
    } else if (typeof releasedRaw === 'string') {
        var match = releasedRaw.match(/(19|20)\d{2}/);
        releasedYear = match ? parseInt(match[0], 10) : null;
    }

    // Определяем types (movie/tv)
    var types = Array.isArray(info.types) ? info.types.slice() : [];
    var categoryDesc = (item.CategoryDesc || '').toLowerCase();
    if (categoryDesc.includes('tv') || categoryDesc.includes('сериал') || categoryDesc.includes('series')) {
        if (types.indexOf('tv') === -1) types.push('tv');
    }
    if (categoryDesc.includes('movie') || categoryDesc.includes('фильм') || categoryDesc.includes('film')) {
        if (types.indexOf('movie') === -1) types.push('movie');
    }

    // Нормализуем magnet
    var magnet = item.MagnetUri || item.magnet || null;

    // Вычисляем sizeName если не указан
    var size = item.Size || item.size || 0;
    var sizeName = info.sizeName || item.sizeName;
    if (!sizeName && size > 0) {
        sizeName = formatBytes(size);
    }

    // Вычисляем createTime (timestamp для сортировки по дате)
    var createTime = item.createTime || 0;
    if (!createTime && item.PublishDate) {
        try {
            createTime = new Date(item.PublishDate).getTime() || 0;
        } catch (e) {
            createTime = 0;
        }
    }

    var normalized = {
        title: title,
        name: cleanName,
        originalname: info.originalname || '',
        magnet: magnet,
        size: size,
        sizeName: sizeName || '0 B',
        tracker: tracker,
        sid: item.Seeders !== undefined ? parseInt(item.Seeders, 10) : (item.sid || 0),
        pir: item.Peers !== undefined ? parseInt(item.Peers, 10) : (item.pir || 0),
        quality: resolveTorrentQuality(item, info),
        media: summarizeFfprobe(item.ffprobe),
        videotype: resolveVideotype(item, info),
        voices: Array.isArray(info.voices) ? info.voices : (Array.isArray(item.voices) ? item.voices : []),
        types: types,
        released: releasedYear,
        relased: releasedYear,
        year: releasedYear,
        languages: Array.isArray(info.languages) ? info.languages : (Array.isArray(item.languages) ? item.languages : []),
        createTime: createTime,
        details: item.Details || item.details || null,
        seasons: Array.isArray(info.seasons) ? info.seasons : (Array.isArray(item.seasons) ? item.seasons : [])  // ★ ДОБАВЛЕНО
    };

    return normalized;
}

/**
 * Jacred не ответил: сеть, DNS, неверный хост или не-200. Отдельный тип нужен,
 * чтобы отличить «трекер-агрегатор лежит» от «искали, но ничего не нашли» —
 * пользователю это разные сообщения.
 */
function JacredUnavailableError(host, reason, timedOut) {
    this.name = 'JacredUnavailableError';
    this.jacredHost = host;
    this.jacredTimeout = !!timedOut;
    this.message = 'Jacred (' + host + ') недоступен: ' + reason;
}
JacredUnavailableError.prototype = Object.create(Error.prototype);
JacredUnavailableError.prototype.constructor = JacredUnavailableError;

/**
 * Сколько ждём ответа Jacred, прежде чем считать его лежащим.
 *
 * Без ограничения fetch к мёртвому хосту висит столько, сколько отмерит
 * системный стек TCP — на телевизоре это минуты. Всё это время открытая
 * карточка фильма стоит под оверлеем поиска с крутилкой «Поиск…», кнопка
 * «Торренты» не отвечает, и выйти можно только «назад». Пятнадцати секунд
 * живому jac.red хватает с запасом даже на медленном канале.
 *
 * Значение общее для обеих реализаций поиска: базовой (ниже) и той, что
 * подменяет её в torrents-worker-patch.js.
 */
var JACRED_TIMEOUT_MS = 15000;
window.JACRED_TIMEOUT_MS = JACRED_TIMEOUT_MS;

/**
 * Чем закончился последний поиск торрентов: null — нашли или честно не нашли,
 * объект — Jacred не ответил.
 *
 * Нужен вызывающей стороне. Кнопка «Торренты» в карточке каталога видит только
 * число найденного, и ноль у неё означал «ничего не нашли» — поверх баннера
 * «Jacred недоступен» она рисовала свой «Торренты не найдены», подменяя
 * причину. Теперь по этому признаку она свой баннер не показывает.
 */
function setJacredSearchFailure(error) {
    AppState.lastSearchFailure = (error && error.jacredHost)
        ? { host: error.jacredHost, timedOut: !!error.jacredTimeout }
        : null;
}
window.setJacredSearchFailure = setJacredSearchFailure;

/**
 * Текст баннера «Jacred недоступен» — один на обе реализации поиска.
 *
 * Секунды берём из window: ждёт ответа torrents-worker-patch.js, и он же
 * читает значение оттуда. Если с зеркала приедут разные сборки двух файлов,
 * в баннере всё равно окажется то число, по которому реально ждали.
 */
function showJacredUnavailableBanner(error) {
    if (typeof window.showErrorBanner !== 'function') return false;
    if (!error || !error.jacredHost) return false;
    var seconds = Math.round((window.JACRED_TIMEOUT_MS || JACRED_TIMEOUT_MS) / 1000);
    window.showErrorBanner('Jacred недоступен', error.jacredTimeout
        ? 'Не отвечает ' + error.jacredHost + ': нет ответа за ' + seconds +
          ' секунд. Адрес меняется в настройках.'
        : 'Не отвечает ' + error.jacredHost + '. Адрес меняется в настройках.');
    return true;
}
window.showJacredUnavailableBanner = showJacredUnavailableBanner;

async function searchTorrents(query) {
    if (!query || !query.trim()) { alert('Введите поисковый запрос'); return; }

    /* Свободный поиск, открытый из карточки через шапку, возвращает в карточку —
     * но только пока ничего не искали. Отправленный запрос эту связь рвёт: после
     * чужих результатов падать обратно в фильм, который уже ни при чём, странно,
     * поэтому дальше выход из поиска ведёт туда, откуда открывали карточку:
     * на главную, в категорию, в фильмографию (Nav.dropDetailsUnderTop).
     *
     * После проверки на пустой запрос, а не до: нажатие «Искать» с пустой
     * строкой ничего не ищет и точку возврата менять не должно.
     *
     * Поиск «Торренты» из самой карточки под это не подпадает: там запрос задан
     * карточкой и заперт (setSearchLocked), и возврат в неё как раз обязателен. */
    var navTop = window.Nav ? Nav.top() : null;
    var navUnder = window.Nav ? Nav.prev() : null;
    var overCard = !!(navTop && navTop.screen === 'search' && navUnder &&
        (navUnder.screen === 'detail' || navUnder.screen === 'torrent-detail'));
    if (overCard && !AppState.searchLocked) {
        // Карточку закрываем сразу, а не «когда-нибудь потом»: она лежит под
        // оверлеем поиска с z-index 100 против 1 у #main-container, и на главной
        // осталась бы висеть поверх экрана.
        if (typeof window.dropDetailUnderOverlay === 'function') window.dropDetailUnderOverlay();
        Nav.dropDetailsUnderTop('свой запрос из поиска над карточкой');
    }

    if (getCurrentSearchMode() === 'globalsearch') return await searchTMDB(query);
    return await searchTorrentsLegacy(query);
}

/**
 * Что из открытой карточки разрешено подсказать Jacred.
 *
 * Подсказки действуют только вместе с замком строки поиска, а замок ставится
 * ровно тогда, когда ищется название карточки, а не свой запрос (setSearchLocked).
 * Свободному поиску год и тип пришлись бы от чужого фильма и резали бы выдачу.
 */
function getJacredSearchHints() {
    if (!AppState.searchLocked) return null;
    return AppState.jacredSearchHints || null;
}
window.getJacredSearchHints = getJacredSearchHints;

/**
 * Адрес Jacred из настроек.
 *
 * Пустое поле — общий jac.red, но только не в приложении Tizen: по правилам
 * каталога Apps2Samsung у приложения не должно быть источника контента по
 * умолчанию, адрес своего Jacred или Jackett человек вписывает сам.
 *
 * Адрес можно писать и с протоколом (https://jac.red/), и без него (jac.red).
 *
 * @returns {{protocol: string, host: string}} protocol — 'http:' или 'https:'
 *          из адреса, '' — не указан; host — без протокола и слэша в конце,
 *          '' — искать негде (только Tizen)
 */
function parseJacredAddress() {
    var jacred = getEl('jacred-url');
    var raw = jacred ? String(jacred.value || '').trim() : '';
    var m = /^(https?):\/*/i.exec(raw);
    var host = (m ? raw.slice(m[0].length) : raw).replace(/^\/+|\/+$/g, '');
    if (!host) return { protocol: '', host: AppState.tizenApp ? '' : 'jac.red' };
    return { protocol: m ? m[1].toLowerCase() + ':' : '', host: host };
}

/** Хост Jacred без протокола; '' — искать негде, перед поиском requireJacredHost */
function getJacredHost() {
    return parseJacredAddress().host;
}
window.getJacredHost = getJacredHost;

/**
 * Адрес Jacred есть? Нет — просим его вписать и ведём в настройки прямо на
 * поле (control.js: openSettingsField).
 *
 * @returns {boolean} false — искать не надо
 */
function requireJacredHost() {
    if (getJacredHost()) return true;
    if (typeof window.showErrorBanner === 'function') {
        window.showErrorBanner('Не указан адрес Jacred',
            'Укажите адрес Jacred или Jackett в настройках (например, jac.red)');
    }
    if (typeof window.openSettingsField === 'function') window.openSettingsField('jacred-url');
    return false;
}
window.requireJacredHost = requireJacredHost;

/**
 * Собрать URL поиска к Jacred (Jackett JSON API v2.0).
 *
 * Свободный поиск — одна строка Query. Из карточки TMDB запрос собирается
 * как у Lampa: title + title_original (поиск по названиям раздачи вместо
 * строки), year, is_serial (1 — фильм, 2 — сериал) и Category[] (2000 —
 * фильмы, 5000 — сериалы; Jacred её не смотрит, а настоящий Jackett по ней
 * отбирает). Что и почему кладётся в подсказки — buildJacredSearchHints.
 *
 * Строка собирается здесь один раз на весь проект: второй поиск живёт в
 * torrents-worker-patch.js, и две копии URL разъехались бы при первой же правке.
 *
 * @returns {{url: string, host: string}} host отдаётся отдельно для текста ошибки
 *          «Не отвечает ...».
 */
function buildJacredSearchUrl(query, hints) {
    var address = parseJacredAddress();
    var host = address.host;

    // Новый API Jackett v2.0. Протокол не указан — тот же, что у страницы
    var url = (address.protocol || AppState.protocol) + '//' + host + '/api/v2.0/indexers/all/results' +
        '?Query=' + encodeURIComponent(query.trim());

    if (hints === undefined) hints = getJacredSearchHints();
    if (hints && hints.title) {
        url += '&title=' + encodeURIComponent(hints.title);
        if (hints.titleOriginal) url += '&title_original=' + encodeURIComponent(hints.titleOriginal);
    } else {
        url += '&exact=true';
    }
    if (hints) {
        if (hints.year) url += '&year=' + hints.year;
        if (hints.isSerial) {
            url += '&is_serial=' + hints.isSerial;
            url += '&Category[]=' + (hints.isSerial === 2 ? 5000 : 2000);
        }
    }

    // API ключ из настроек — только если задан
    var keyEl = getEl('jacred-apikey');
    var apiKey = keyEl ? keyEl.value.trim() : '';
    if (apiKey) url += '&apikey=' + encodeURIComponent(apiKey);

    return { url: url, host: host };
}
window.buildJacredSearchUrl = buildJacredSearchUrl;

/**
 * Адрес поиска в jac.red с подписью запроса (параметр ts) — по ней jac.red
 * отличает TorrStream от чужих клиентов.
 *
 * Подпись выдаёт свой сервер (routes/search-sign.js): ключа в клиенте нет, весь
 * JS открыто лежит на зеркале. Параметр, а не свой заголовок: заголовок
 * вынуждает браузер перед каждым поиском спрашивать разрешения (OPTIONS), а
 * jac.red считает это в лимит частоты, и сам поиск следом получал 429.
 * Только для jac.red: другим Jacred подпись ни к чему.
 *
 * Не ответил свой сервер (старая сборка без маршрута, сеть) — ищем без
 * подписи, как раньше: поиск важнее.
 *
 * @param {string} url адрес из buildJacredSearchUrl
 * @param {string} host хост Jacred оттуда же
 * @param {string} query строка поиска — та же, что ушла в параметр Query
 * @returns {Promise<string>} адрес для fetch
 */
var JACRED_SIGN_TIMEOUT_MS = 2000;

function signJacredSearchUrl(url, host, query) {
    var name = String(host || '').toLowerCase().replace(/[:\/].*$/, '');
    if (!/(^|\.)jac\.red$/.test(name)) return Promise.resolve(url);

    var ctrl = null;
    try { ctrl = new AbortController(); } catch (e) { ctrl = null; }
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, JACRED_SIGN_TIMEOUT_MS);
    return fetch('/api/search-sign?q=' + encodeURIComponent(String(query).trim()), ctrl ? { signal: ctrl.signal } : {})
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) {
            clearTimeout(timer);
            return d && d.token ? url + '&ts=' + encodeURIComponent(d.token) : url;
        })
        .catch(function () {
            clearTimeout(timer);
            return url;
        });
}
window.signJacredSearchUrl = signJacredSearchUrl;

async function searchTorrentsLegacy(query) {
    if (!query || !query.trim()) { alert('Введите поисковый запрос'); return; }
    if (!requireJacredHost()) return;
    var target = buildJacredSearchUrl(query);
    var searchUrl = target.url, jacDefault = target.host;

    showLoading('Поиск...');
    setJacredSearchFailure(null);
    // Ожидание ответа ограничено: мёртвый хост иначе держит поиск минутами
    var timeoutController = new AbortController();
    var timedOut = false;
    var timeoutId = setTimeout(function () { timedOut = true; timeoutController.abort(); }, JACRED_TIMEOUT_MS);
    try {
        // Отдельно от остальных ошибок ловим «Jacred не отвечает»: сеть, DNS,
        // выключенный или неверно указанный хост, молчание дольше таймаута.
        // Именно это чаще всего и происходит, а alert с текстом «Failed to
        // fetch» на телевизоре не показывался вовсе — поиск просто молча
        // ничего не находил.
        var response;
        try {
            searchUrl = await signJacredSearchUrl(searchUrl, jacDefault, query);
            // Через фоновый поток (BgFetch), как и в torrents-worker-patch.js
            response = await (window.bgFetch
                ? window.bgFetch(searchUrl, { signal: timeoutController.signal })
                : fetch(searchUrl, { signal: timeoutController.signal }));
        } catch (netError) {
            if (timedOut) throw new JacredUnavailableError(jacDefault, 'нет ответа за ' + JACRED_TIMEOUT_MS + ' мс', true);
            throw new JacredUnavailableError(jacDefault, netError.message);
        }
        if (!response.ok) throw new JacredUnavailableError(jacDefault, 'HTTP ' + response.status);
        var data = await response.json();

        // Новый формат: {Results: [...]}, старый формат был просто массивом
        var rawResults = [];
        if (data && Array.isArray(data.Results)) {
            rawResults = data.Results;
        } else if (Array.isArray(data)) {
            // Обратная совместимость со старым API
            rawResults = data;
        }

        searchResults = rawResults.map(normalizeSearchResult);
        currentSearchQuery = query;

        var searchInput = getEl('search-query');
        if (searchInput && !AppState.searchLocked) searchInput.value = '';

        updateAvailableTrackers();
        updateAvailableYears();
        applyFiltersAndSort();
        showSearchResults();

        // Число найденного нужно вызывающей стороне: showCatalogSearch прячет
        // карточку фильма только если искать было что (catalog.js)
        return searchResults.length;
    } catch (error) {
        // Таймаут мог сработать и на чтении тела ответа, уже после заголовков —
        // тогда наружу летит голый AbortError. Для человека это тот же самый
        // «Jacred не ответил», и назвать причину надо так же.
        if (timedOut && error && error.name === 'AbortError') {
            error = new JacredUnavailableError(jacDefault, 'нет ответа за ' + JACRED_TIMEOUT_MS + ' мс', true);
        }
        console.error('Ошибка поиска:', error);
        setJacredSearchFailure(error);
        if (!showJacredUnavailableBanner(error)) {
            if (typeof window.showErrorBanner === 'function') {
                window.showErrorBanner('Ошибка поиска', error.message);
            } else alert('Ошибка при поиске: ' + error.message);
        }
        return 0;
    } finally {
        clearTimeout(timeoutId);
        hideLoading();
    }
}

function updateAvailableYears() {
    var yearSet = {}; var yearFilter = getEl('filter-year');
    searchResults.forEach(r => { if (r.released && !isNaN(r.released)) yearSet[r.released] = true; });
    var availableYears = Object.keys(yearSet).map(Number).sort((a, b) => b - a);
    if (yearFilter) {
        var currentYear = yearFilter.value;
        yearFilter.innerHTML = '<option value="all">Все</option>' + availableYears.map(y => `<option value="${y}" ${currentYear !== 'all' && String(y) === currentYear ? 'selected' : ''}>${y}</option>`).join('');
        if (currentYear !== 'all' && !yearSet[currentYear]) { yearFilter.value = 'all'; currentYearFilter = ''; }
    }
}

/* Фильтры глобального поиска (TMDB): год и тип — фильм или сериал.
 *
 * Фильтры раздач (качество, трекер, озвучка, сезон…) к выдаче TMDB не
 * применимы: там карточки фильмов, а не раздачи. Раньше они всё равно стояли в
 * панели и в глобальном поиске ничего не делали. Теперь у каждого режима свой
 * набор пунктов (data-scope у .filter-item, app.js), лишние скрыты, а пульт
 * ходит только по видимым (handleFilterPanelNavigation в control.js).
 *
 * Значения — свои переменные, а не currentYearFilter: год раздачи и год
 * выхода фильма — разные фильтры, и переключение режима не должно сбивать
 * выбранное в другом. */
var globalYearFilter = 'all';
var globalTypeFilter = 'all';

function isGlobalSearchMode() {
    var modeSelect = getEl('torrent-movie');
    return (modeSelect ? modeSelect.value : currentSearchMode) === 'globalsearch';
}

function globalResultYear(r) {
    var date = String(r.release_date || r.first_air_date || '');
    return /^\d{4}/.test(date) ? date.substring(0, 4) : '';
}

function getFilteredGlobalResults() {
    return globalSearchResults.filter(function (r) {
        if (globalTypeFilter !== 'all' && (r.media_type === 'tv' ? 'tv' : 'movie') !== globalTypeFilter) return false;
        if (globalYearFilter !== 'all' && globalResultYear(r) !== globalYearFilter) return false;
        return true;
    });
}

// Годы — из самой выдачи, как у фильтра раздач (updateAvailableYears)
function updateGlobalYearOptions() {
    var yearSelect = getEl('global-filter-year'); if (!yearSelect) return;
    var yearSet = {};
    globalSearchResults.forEach(function (r) { var y = globalResultYear(r); if (y) yearSet[y] = true; });
    var years = Object.keys(yearSet).sort(function (a, b) { return b - a; });
    if (globalYearFilter !== 'all' && !yearSet[globalYearFilter]) globalYearFilter = 'all';
    yearSelect.innerHTML = '<option value="all">Все</option>' + years.map(function (y) { return '<option value="' + y + '">' + y + '</option>'; }).join('');
    yearSelect.value = globalYearFilter;
    var typeSelect = getEl('global-filter-type'); if (typeSelect) typeSelect.value = globalTypeFilter;
    if (typeof window.updateFilterValueDisplays === 'function') window.updateFilterValueDisplays();
}

function setGlobalSearchFilter(filterId, value) {
    if (filterId === 'global-filter-year') globalYearFilter = value || 'all';
    else if (filterId === 'global-filter-type') globalTypeFilter = value || 'all';
    if (globalSearchResults.length) renderFilteredGlobalResults(getFilteredGlobalResults());
}
window.setGlobalSearchFilter = setGlobalSearchFilter;

function resetGlobalFilters() {
    globalYearFilter = 'all'; globalTypeFilter = 'all';
    ['global-filter-year', 'global-filter-type'].forEach(function (id) { var el = getEl(id); if (el) el.value = 'all'; });
    if (globalSearchResults.length) renderFilteredGlobalResults(getFilteredGlobalResults());
}

/**
 * Показать в панели только пункты текущего режима. Режим меняют и в обход
 * панели (карточка ставит «Торренты», выход из поиска — «Глобальный» прямо в
 * select без change), поэтому сверяемся при каждом обновлении подписей
 * (updateFilterValueDisplays) и открытии панели.
 * «Категория» (torrent-movie) общая, её прячет только замок строки поиска
 * (setSearchLocked) — data-scope у неё нет, и её класс hidden тут не трогаем.
 */
function syncSearchFilterScope() {
    var panel = getEl('search-filters-panel'); if (!panel) return;
    var scope = isGlobalSearchMode() ? 'global' : 'torrents';
    var items = panel.querySelectorAll('.filter-item[data-scope]');
    for (var i = 0; i < items.length; i++) items[i].classList.toggle('hidden', items[i].getAttribute('data-scope') !== scope);
    if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
}
window.syncSearchFilterScope = syncSearchFilterScope;

// Переключили «Категорию» в панели: выдачу TMDB, если она есть, рисуем из
// памяти, а не прогоняем через фильтры раздач — applyFiltersAndSort
// нарисовал бы на её месте список раздач
function onSearchModeChanged() {
    getCurrentSearchMode();
    syncSearchFilterScope();
    if (currentSearchMode === 'globalsearch' && globalSearchResults.length) showGlobalSearchResults();
    else applyFiltersAndSort();
}
window.onSearchModeChanged = onSearchModeChanged;

function updateAvailableTrackers() {
    var trackerSet = {};

    searchResults.forEach(function (r) {
        if (r.tracker) {
            var trackers = String(r.tracker).split(',');
            for (var i = 0; i < trackers.length; i++) {
                var t = trackers[i].trim().toLowerCase();
                if (t) trackerSet[t] = true;
            }
        }
    });

    availableTrackers = Object.keys(trackerSet).sort();
    if (!availableTrackers.includes(currentTrackerFilter)) currentTrackerFilter = 'all';
    syncSearchFilterButtons();
    updateAvailableSeasons();
    updateAvailableVoices();
    updateAvailableVideotype();
}

function applyFiltersAndSort() {
    filteredResults = searchResults.filter(item => {
        if (!qualityFilterMatches(currentQualityFilter, item.quality)) return false;
        if (currentTrackerFilter !== 'all') {
            var trackerField = (item.tracker || '').toLowerCase();
            if (trackerField.indexOf(currentTrackerFilter.toLowerCase()) === -1) return false;
        }
        if (currentYearFilter && currentYearFilter !== 'all' && item.released !== parseInt(currentYearFilter, 10)) return false;
        if (currentSeasonFilter && currentSeasonFilter !== 'all' && (!item.seasons || !item.seasons.includes(parseInt(currentSeasonFilter, 10)))) return false;
        if (currentVoiceFilter && currentVoiceFilter !== 'all' && (!item.voices || !item.voices.includes(currentVoiceFilter))) return false;
        if (currentvideotypeFilter && currentvideotypeFilter !== 'all' && item.videotype != currentvideotypeFilter) return false;
        return true;
    });
    filteredResults.sort((a, b) => {
        switch (currentSort) {
            case 'date-desc': return new Date(b.createTime || 0) - new Date(a.createTime || 0);
            case 'date-asc': return new Date(a.createTime || 0) - new Date(b.createTime || 0);
            case 'size-desc': return (b.size || 0) - (a.size || 0);
            case 'size-asc': return (a.size || 0) - (b.size || 0);
            case 'sid-desc': return (b.sid || 0) - (a.sid || 0);
            case 'sid-asc': return (a.sid || 0) - (b.sid || 0);
            case 'pir-desc': return (b.pir || 0) - (a.pir || 0);
            case 'pir-asc': return (a.pir || 0) - (b.pir || 0);
            default: return 0;
        }
    });
    renderSearchResults();
}

function updateAvailableSeasons() {
    var seasonSet = {}; var seasonFilter = getEl('filter-season'); if (!seasonFilter) return;
    searchResults.forEach(r => { if (r.seasons && Array.isArray(r.seasons)) r.seasons.forEach(s => seasonSet[s] = true); });
    var availableSeasons = Object.keys(seasonSet).map(Number).sort((a, b) => a - b);
    var currentSeason = seasonFilter.value;
    seasonFilter.innerHTML = '<option value="all">Все</option>' + availableSeasons.map(s => `<option value="${s}" ${currentSeason !== 'all' && String(s) === currentSeason ? 'selected' : ''}>${s} сезон</option>`).join('');
    if (currentSeason !== 'all' && !seasonSet[parseInt(currentSeason)]) { seasonFilter.value = 'all'; currentSeasonFilter = 'all'; }
}

function updateAvailableVoices() {
    var voiceSet = {}; var voiceFilter = getEl('filter-voice'); if (!voiceFilter) return;
    searchResults.forEach(r => { if (r.voices && Array.isArray(r.voices)) r.voices.forEach(v => { if (v && v.trim()) voiceSet[v.trim()] = true; }); });
    var availableVoices = Object.keys(voiceSet).sort();
    var currentVoice = voiceFilter.value;
    voiceFilter.innerHTML = '<option value="all">Все</option>' + availableVoices.map(v => `<option value="${escapeHtml(v)}" ${currentVoice !== 'all' && v === currentVoice ? 'selected' : ''}>${escapeHtml(v)}</option>`).join('');
    if (currentVoice !== 'all' && !voiceSet[currentVoice]) { voiceFilter.value = 'all'; currentVoiceFilter = 'all'; }
}

function updateAvailableVideotype() {
    var videotypeSet = {}; var videotypeFilter = getEl('filter-videotype'); if (!videotypeFilter) return;
    searchResults.forEach(r => { if (r.videotype && r.videotype.trim()) videotypeSet[r.videotype.trim()] = true; });
    var availablevideotype = Object.keys(videotypeSet).sort();
    // Переменная, а не videotypeFilter.value: до первой выдачи варианта «hdr»
    // в select нет, value у него пустое, и значение по умолчанию из настроек
    // сбрасывалось бы в «Все», не дождавшись списка
    var currentvideotype = currentvideotypeFilter || 'all';
    videotypeFilter.innerHTML = '<option value="all">Все</option>' + availablevideotype.map(v => `<option value="${escapeHtml(v)}" ${currentvideotype !== 'all' && v === currentvideotype ? 'selected' : ''}>${escapeHtml(v.toUpperCase())}</option>`).join('');
    if (currentvideotype !== 'all' && !videotypeSet[currentvideotype]) { videotypeFilter.value = 'all'; currentvideotypeFilter = 'all'; }
}

/**
 * Замок поисковой строки.
 *
 * Из карточки каталога (кнопка «Поиск торрентов») поиск идёт вместе с
 * контекстом TMDB: AppState.pendingDetailItem, pendingDetailTmdbId,
 * pendingDetailPoster и pendingDetailMediaType. Он же прикрепляется к тому,
 * что пользователь добавит на сервер.
 *
 * Пока строку можно было править, получалось так: зашли в карточку сериала A,
 * стёрли запрос, нашли сериал B, добавили — а на сервер и в историю ушли
 * постер, id и тип от A. Данные расходились молча, и заметить это можно было
 * только постфактум.
 *
 * Поэтому в этом режиме строка только для чтения и показывает, что именно
 * ищется. Свободный поиск живёт на своей вкладке и замка не знает.
 */
function setSearchLocked(locked, query) {
    AppState.searchLocked = !!locked;
    setSearchBackdrop(!!locked);

    // Режим «Глобальный / Торренты» карточка тоже задаёт сама (ищутся раздачи
    // её фильма): переключение на глобальный поиск увело бы выдачу от карточки
    var modeItem = document.querySelector('.filter-item[data-filter="torrent-movie"]');
    if (modeItem) modeItem.classList.toggle('hidden', !!locked);

    var input = getEl('search-query');
    if (!input) return;

    // Шапке — чтобы спрятать микрофон: диктовать в запертую строку нечего
    if (input.parentNode && input.parentNode.classList) input.parentNode.classList.toggle('search-locked', !!locked);
    if (locked && typeof window.stopVoiceSearch === 'function') window.stopVoiceSearch();

    if (locked) {
        input.readOnly = true;
        input.classList.add('search-input-locked');
        // Показываем запрос, а не пустое поле: иначе непонятно, что ищется
        if (query) input.value = query;
        input.setAttribute('title', 'Запрос задан карточкой фильма и не редактируется');
    } else {
        input.readOnly = false;
        input.classList.remove('search-input-locked');
        input.removeAttribute('title');
    }

    // Состав фокусируемого меняется: заблокированные поле и кнопку
    // навигация пропускает (control.js)
    if (typeof window.invalidateFocusCache === 'function') window.invalidateFocusCache();
}
window.setSearchLocked = setSearchLocked;

/**
 * Фон выдачи: кадр фильма из карточки или чёрный.
 *
 * Замок ставит только кнопка «Торренты» в карточке (showCatalogSearch в
 * catalog.js) — значит, выдача открыта из карточки, и под списком остаётся тот
 * же кадр, что был за ней (макет «Список раздач», вариант с фоном). Снимается
 * замок при любом уходе в свободный поиск и при закрытии — фон уходит с ним.
 *
 * URL берём из стиля #catalog-detail-backdrop: туда кладётся уже отдавшееся
 * зеркало, и картинка есть в кэше — новой загрузки нет. Класс hidden у
 * карточки не смотрим: его ставит фоновый трейлер, а кадр под ним тот же.
 * Нет кадра — выдача на чёрном, как свободный поиск.
 *
 * Элемент создаётся здесь, а не в index.html: index.html из пакета сервера
 * бывает старым, а js приходит с зеркала свежий.
 */
function setSearchBackdrop(on) {
    var overlay = getEl('search-overlay');
    if (!overlay) return;
    var url = '';
    if (on) {
        var card = getEl('catalog-detail-backdrop');
        url = card ? (card.style.backgroundImage || '') : '';
        if (url === 'none') url = '';
    }
    var box = getEl('search-backdrop');
    if (url && !box) {
        box = document.createElement('div');
        box.id = 'search-backdrop';
        box.className = 'search-backdrop';
        overlay.insertBefore(box, overlay.firstChild);
    }
    if (box) box.style.backgroundImage = url;
    overlay.classList.toggle('search-on-backdrop', !!url);
}

/**
 * Забыть, из какой карточки каталога пришли в поиск.
 *
 * Один замок дыру не закрывает: сняв его где угодно, мы оставили бы
 * pendingDetail* от прежней карточки, и следующая добавленная раздача снова
 * получила бы чужие id, постер и тип. Поэтому контекст сбрасывается там, где
 * начинается СВОБОДНЫЙ поиск — вкладка «Поиск», кнопка «Поиск», вход с главной.
 *
 * В hideSearchResults этого делать нельзя: он читает pendingDetailItem, чтобы
 * восстановить выпотрошенную карточку на выходе из поиска (restoreItem ниже).
 */
function clearCatalogSearchContext() {
    // Год и тип были взяты из той же карточки — без неё они бы сузили
    // чужой запрос до её года и её типа (buildJacredSearchUrl)
    AppState.jacredSearchHints = null;
    AppState.pendingDetailItem = null;
    AppState.pendingDetailTmdbId = null;
    AppState.pendingDetailPoster = null;
    AppState.pendingDetailMediaType = null;
    window.pendingCatalogItem = null;
    window.pendingCatalogPoster = null;
}
window.clearCatalogSearchContext = clearCatalogSearchContext;

/**
 * Фокус на карточку выдачи, из которой открывали фильм.
 *
 * Раньше «назад» из карточки фильма возвращал в поиск и ставил фокус в
 * поисковую строку: приходилось заново листать выдачу до того же места.
 * Карточку ищем по tmdbId + типу, а не по номеру: выдачу за это время могли
 * перерисовать (фильтр «Фильмы / Сериалы»), и номер указал бы на чужую.
 * Нет такой карточки — false, и фокус уходит в строку, как прежде.
 */
function focusLastSearchCard() {
    var key = AppState.lastSearchCardKey;
    if (!key || typeof focusEl !== 'function') return false;
    var cards = document.querySelectorAll('#search-results .global-search-card');
    for (var i = 0; i < cards.length; i++) {
        if (cards[i].dataset.tmdbId + ':' + cards[i].dataset.mediaType === key) {
            if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
            focusEl(cards[i]);
            return true;
        }
    }
    return false;
}

/**
 * Фокус на раздачу, которую открывали из выдачи «Поиска торрентов» (детали
 * раздачи или плеер) — вернувшись, человек продолжает с того же места списка.
 * Хэш кладёт обработчик кнопки воспроизведения. Нет такой — первая раздача.
 */
function focusLastSearchResult() {
    if (typeof focusEl !== 'function') return false;
    var items = document.querySelectorAll('#search-results .search-result-item');
    if (!items.length) return false;
    var hash = String(AppState.lastSearchResultHash || '').toLowerCase();
    var target = items[0];
    if (hash) {
        for (var i = 0; i < items.length; i++) {
            var btn = items[i].querySelector('.search-result-play');
            if (btn && String(btn.dataset.hash || '').toLowerCase() === hash) { target = items[i]; break; }
        }
    }
    if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
    focusEl(target);
    return true;
}
window.focusLastSearchResult = focusLastSearchResult;

function showSearchResults(options = {}) {
    if (window.Nav) Nav.push('search', { key: 'search' });
    var searchOverlay = getEl('search-overlay'); var searchTab = getEl('tab-search'); var torrentsTab = getEl('tab-torrents'); var catalogTab = getEl('tab-catalog'); var searchInput = getEl('search-query');
    if (!searchOverlay || !searchTab || !torrentsTab) return;
    if (searchInput && document.activeElement === searchInput) searchInput.blur();
    var torrserverSection = getEl('torrserver-section');
    searchTab.classList.add('active'); torrentsTab.classList.remove('active'); if (catalogTab) catalogTab.classList.remove('active');
    var favoritesTab = getEl('tab-favorites'); if (favoritesTab) favoritesTab.classList.remove('active');
    AppState.currentScreen = 'search'; syncSearchFilterButtons(); toggleSearchFiltersPanel(false);
    if (typeof Animations !== 'undefined' && typeof Animations.fadeIn === 'function') {
        // Контент под оверлеем прячем только после проявления: иначе на 0.2 с
        // вместо перехода видно пустую страницу
        Animations.fadeIn(searchOverlay, {
            duration: Animations.UI_FADE.overlay,
            display: 'flex',
            onDone: function () {
                if (torrserverSection && AppState.currentScreen === 'search') torrserverSection.style.display = 'none';
                // Выдача полностью закрыла экран — то, что под ней, можно убирать
                // (возврат из карточки прячет карточку только теперь)
                if (typeof options.onShown === 'function') options.onShown();
            }
        });
    } else {
        if (torrserverSection) torrserverSection.style.display = 'none';
        searchOverlay.classList.remove('hidden'); searchOverlay.style.display = 'flex';
        if (typeof options.onShown === 'function') options.onShown();
    }
    if (options.runSearch && searchInput && searchInput.value.trim()) setTimeout(function () { searchTorrents(searchInput.value.trim()); }, 0);
    setTimeout(function () {
        // Вернулись из карточки фильма — фокус на ту же карточку выдачи
        if (options.restoreCard && focusLastSearchCard()) return;
        // Выдача раздач (вернулись из деталей раздачи) — на ту, что открывали
        if (options.restoreCard && focusLastSearchResult()) return;
        if (typeof window.focusSearchHome === 'function') { window.focusSearchHome(options.focusQuery !== false); return; }
        if (typeof updateFocusableElements === 'function' && typeof setFocus === 'function') {
            updateFocusableElements();
            var searchInputIndex = -1, searchBtnIndex = -1, filterToggleIndex = -1, firstFilterIndex = -1;
            for (var i = 0; i < focusableElements.length; i++) {
                var el = focusableElements[i];
                if (el.id === 'search-query') searchInputIndex = i; if (el.id === 'search-btn') searchBtnIndex = i; if (el.id === 'filter-toggle') filterToggleIndex = i;
                if (['sort-by', 'filter-quality', 'filter-tracker', 'filter-year', 'reset-filters', 'close-search'].indexOf(el.id) !== -1 && firstFilterIndex === -1) firstFilterIndex = i;
            }
            var targetIndex = options.focusQuery !== false ? (searchInputIndex !== -1 ? searchInputIndex : (searchBtnIndex !== -1 ? searchBtnIndex : filterToggleIndex)) : (firstFilterIndex !== -1 ? firstFilterIndex : (filterToggleIndex !== -1 ? filterToggleIndex : 0));
            setFocus(targetIndex !== -1 ? targetIndex : 0);
        }
    }, 80);
}

/**
 * Закрыть поиск и вернуться туда, откуда его открыли.
 *
 * Место возврата — запись стека переходов под поиском (nav.js). opts.returnTo —
 * для тех, кто закрывает поиск не «назад», а уходя дальше: фильмография актёра,
 * открытая из выдачи, — там наверху стека уже не поиск.
 */
function hideSearchResults(opts) {
    opts = opts || {};
    // Уходим из поиска — контекст карточки больше не действует
    setSearchLocked(false);
    // И микрофон, если ещё слушал, больше не нужен
    if (typeof window.stopVoiceSearch === 'function') window.stopVoiceSearch();
    // Ушли из выдачи раньше, чем она проявилась после возврата из карточки:
    // карточка всё ещё под ней и без этого осталась бы висеть поверх экрана
    if (AppState.detailUnderSearch) {
        AppState.detailUnderSearch = false;
        if (typeof window.hideDetailView === 'function') window.hideDetailView();
    }
    var searchOverlay = getEl('search-overlay'); var searchTab = getEl('tab-search'); var torrentsTab = getEl('tab-torrents'); var catalogTab = getEl('tab-catalog'); var searchInput = getEl('search-query'); var modeSelect = getEl('torrent-movie');
    if (modeSelect) modeSelect.value = 'globalsearch';
    if (!searchOverlay || !searchTab || !torrentsTab) return;
    var navEntry = window.Nav ? Nav.pop('search') : null;
    var navBack = window.Nav ? Nav.returnTarget(navEntry) : null;
    var returnTo = opts.returnTo || navBack || AppState.inSearch;
    var torrserverSection = getEl('torrserver-section');
    // Контент показываем сразу — он проявляется из-под уходящего оверлея
    if (torrserverSection) torrserverSection.style.display = 'block';
    searchTab.classList.remove('active'); toggleSearchFiltersPanel(false);
    if (typeof Animations !== 'undefined' && typeof Animations.fadeOut === 'function') {
        // Прятать оверлей по-настоящему и чистить результаты можно только в конце
        // затухания: display:none обрывает CSS-переход мгновенно
        Animations.fadeOut(searchOverlay, {
            duration: Animations.UI_FADE.overlay,
            display: 'none',
            addHidden: true,
            onDone: function () { resetSearchVisibilityWindow(); releaseGlobalPosters(); var sr = getEl('search-results'); if (sr) sr.innerHTML = ''; }
        });
    } else {
        searchOverlay.classList.add('hidden'); searchOverlay.style.display = 'none';
        resetSearchVisibilityWindow();
        releaseGlobalPosters();
        var searchResultsEl = getEl('search-results'); if (searchResultsEl) searchResultsEl.innerHTML = '';
    }
    if (returnTo === 'detail') {
        AppState.currentScreen = 'detail'; var mainContainer = getEl('main-container'); if (mainContainer && AppState.backupScroll > 0) mainContainer.scrollTop = AppState.backupScroll;
        if (catalogTab) catalogTab.classList.remove('active'); torrentsTab.classList.remove('active');
        var detailView = getEl('detail-view');
        if (typeof Animations !== 'undefined' && typeof Animations.ensureDetailVisible === 'function') {
            // Возвращаем уже отрисованный detail без затухания, но со снятием
            // недоигранного закрытия — иначе экран останется прозрачным
            Animations.ensureDetailVisible();
        } else if (detailView && detailView.style.display !== 'block') { detailView.style.display = 'block'; detailView.style.zIndex = '100'; detailView.style.pointerEvents = 'auto'; }
        // Страховка: карточку могли выпотрошить, пока она стояла под оверлеем
        // поиска. Цепочка «карточка каталога → поиск торрентов → детали торрента
        // → назад»: на выходе из деталей торрента app.js заново рисует карточку
        // каталога и сразу прячет её, а затухание в конце зовёт
        // resetDetailBackground — тот чистит заголовок, подзаголовок, постер и ряд
        // актёров. Показывать половину карточки нельзя — рисуем её заново.
        //
        // Карточку под поиском знает стек переходов: запись 'detail' под ним.
        // Её же надо нарисовать заново, если на её месте сейчас другое — детали
        // раздачи, открытые из выдачи (они занимают тот же #detail-view).
        var detailTitleEl = getEl('detail-title-text');
        var navItem = navEntry && navEntry.screen === 'detail' && navEntry.data && navEntry.data.item;
        var underTorrent = navEntry && navEntry.screen === 'torrent-detail';
        var restoreItem = navItem || AppState.pendingDetailItem || AppState.androidBackCatalog || AppState.currentDetailItem;
        var shownItem = AppState.currentDetailItem;
        var detailGutted = !!(!underTorrent && restoreItem && restoreItem.id &&
            typeof window.showCatalogDetail === 'function' && (
                isTorrentDetailMode() ||
                (detailTitleEl && !String(detailTitleEl.textContent || '').trim()) ||
                (navItem && (!shownItem || String(shownItem.id) !== String(navItem.id)))));
        // Фокус — на «Поиск торрентов» карточки: вернулись из него же
        var focusDetailWatch = function () {
            if (typeof updateFocusableElements === 'function' && typeof setFocus === 'function') {
                updateFocusableElements(); var watchBtn = getEl('catalog-watch-btn'); if (watchBtn) { for (var i = 0; i < focusableElements.length; i++) { if (focusableElements[i].id === 'catalog-watch-btn') { setFocus(i); return; } } }
            }
            if (typeof window.ensureCatalogDetailFocus === 'function') window.ensureCatalogDetailFocus(true);
        };
        if (detailGutted) {
            // Карточку рисуем заново и ставим фокус, когда она готова: сама она
            // не перебивает фокус, оставшийся на строке уходящего поиска
            var redraw = navItem
                ? window.showCatalogDetail(navItem, navEntry.data.index || 0, null)
                : window.showCatalogDetail(restoreItem, AppState.catalogIndex || 0, AppState.catalogPu || null);
            Promise.resolve(redraw).then(function () {
                if (AppState.currentScreen === 'detail') setTimeout(focusDetailWatch, 100);
            });
        } else {
            setTimeout(focusDetailWatch, 100);
        }
    } else if (returnTo === 'catalog') {
        // Под поиском «Избранное», открытое кнопкой шапки, — подсвечиваем её, а не «Каталог»
        var favTab = getEl('tab-favorites');
        var favFromTopbar = !!(favTab && typeof catalogState !== 'undefined' && catalogState.favoritesFromTopbar);
        if (favFromTopbar) favTab.classList.add('active');
        else if (catalogTab) catalogTab.classList.add('active');
        torrentsTab.classList.remove('active'); AppState.currentScreen = 'catalog';
        setTimeout(function () {
            // focusCatalogCardByIndex работает только по сетке категории и
            // возвращает false, если карточек нет (открыты ряды-карусели) —
            // тогда фокус ставит стратегия экрана
            var done = false;
            if (typeof window.focusCatalogCardByIndex === 'function') {
                var savedIndex = localStorage.getItem('lastCatalogCardIndex');
                done = window.focusCatalogCardByIndex(parseInt(savedIndex || 0, 10));
            }
            if (!done && typeof window.focusFirstCatalogCard === 'function') window.focusFirstCatalogCard();
        }, 80);
    } else if (returnTo === 'home' && window.HomeScreen) {
        // Пришли в поиск с главной — туда и возвращаемся. Ни одна вкладка не
        // активна: на главной навигация своя, а обработчики вкладок проверяют
        // .active и иначе не сработали бы с первого нажатия.
        if (catalogTab) catalogTab.classList.remove('active'); torrentsTab.classList.remove('active');
        window.HomeScreen.show({ restoreFocus: true });
    } else {
        torrentsTab.classList.add('active'); if (catalogTab) catalogTab.classList.remove('active'); AppState.currentScreen = 'torrents';
        setTimeout(function () {
            if (typeof window.focusFirstTorrentCard === 'function' && window.focusFirstTorrentCard()) return;
            if (typeof updateFocusableElements === 'function' && typeof setFocus === 'function') {
                updateFocusableElements(); for (var i = 0; i < focusableElements.length; i++) { if (focusableElements[i].classList && focusableElements[i].classList.contains('torrent-card')) { setFocus(i); return; } } setFocus(0);
            }
        }, 80);
    }
    if (searchInput && document.activeElement === searchInput) searchInput.blur();
}

/**
 * Поиск торрентов из карточки фильма: фильтры — снова по умолчанию, если
 * фильм другой. Иначе качество, трекер или озвучка, выбранные под прошлый
 * фильм, молча резали выдачу следующего. Тот же фильм (вернулись из плеера и
 * ищут заново) фильтры сохраняет. Как «Сбросить», но без applyFiltersAndSort:
 * на экране ещё прошлые результаты, их вот-вот заменит новый поиск.
 */
var lastCardSearchKey = null;
function resetFiltersForCardSearch(key) {
    if (key && key === lastCardSearchKey) return;
    lastCardSearchKey = key || null;
    currentTrackerFilter = 'all'; currentYearFilter = ''; currentSeasonFilter = 'all'; currentVoiceFilter = 'all';
    applySearchFilterDefaults();
    syncSearchFilterButtons();
    ['filter-year', 'filter-season', 'filter-voice'].forEach(function (id) { var el = getEl(id); if (el) el.value = 'all'; });
}
window.resetFiltersForCardSearch = resetFiltersForCardSearch;

// «Сбросить» возвращает к значениям по умолчанию из настроек, а не к «Все».
// В глобальном поиске сбрасывает только его фильтры: фильтры раздач там
// скрыты, а applyFiltersAndSort нарисовал бы раздачи поверх выдачи TMDB
function resetFilters() {
    if (isGlobalSearchMode()) { resetGlobalFilters(); return; }
    currentTrackerFilter = 'all'; currentYearFilter = ''; currentSeasonFilter = 'all'; currentVoiceFilter = 'all';
    applySearchFilterDefaults();
    syncSearchFilterButtons();
    ['filter-year', 'filter-season', 'filter-voice'].forEach(id => { var el = getEl(id); if (el) el.value = 'all'; });
    applyFiltersAndSort();
}

async function dropTorrentToServer(hash) {
    if (!(await ensureTorrserverOnline())) return null;
    try {
        if (window.MagnetStore) MagnetStore.forget(hash);
        var response = await torrServerFetch('/torrents', { method: 'POST', body: JSON.stringify({ action: 'drop', hash: hash }) });
        if (!response.ok) throw new Error('Ошибка остановки: ' + response.status);
        return true;
    } catch (error) { console.error('Ошибка остановки торрента:', error); throw error; }
}
window.dropTorrentToServer = dropTorrentToServer;

/**
 * Уходим из карточки раздачи — drop на TorrServer, как при выходе из плеера.
 *
 * Открытая карточка поднимает раздачу в TorrServer (список файлов, прогрев
 * preloadDetailFile), и без drop она так и оставалась работать: в списке висела
 * «Идет просмотр», а несколько открытых по очереди карточек грели каждая свою
 * раздачу и расходовали память устройства с TorrServer.
 *
 * Зовут: «назад» из карточки (app.js) и переход в раздел из шапки поверх неё
 * (home.js). Запуск воспроизведения сюда не попадает — раздачу, которую сейчас
 * будут смотреть, останавливать нельзя; её остановит выход из плеера.
 */
function dropOpenTorrentDetail() {
    var it = AppState.currentDetailItem;
    var dv = getEl('detail-view');
    // Каталожная карточка (TMDB) раздачи не держит
    if (!it || !it.hash || (dv && dv.classList.contains('catalog-detail-mode'))) return;
    var hash = it.hash;
    if (window.MagnetStore) MagnetStore.forget(hash);
    if (typeof abortPendingPreload === 'function') abortPendingPreload();
    // Мимо dropTorrentToServer: тот при недоступном TorrServer показывает
    // баннер ошибки, а на выходе из карточки он ни к чему
    torrServerFetch('/torrents', { method: 'POST', body: JSON.stringify({ action: 'drop', hash: hash }) })
        .then(function (r) { if (r && r.ok) markTorrentStopped(hash); })['catch'](function () { });
}
window.dropOpenTorrentDetail = dropOpenTorrentDetail;

/**
 * Плашку «Идет просмотр» снимаем на месте. Перерисовка списка сбивала бы
 * фокус, а сверка syncTorrentsList статус не сравнивает вовсе.
 */
function markTorrentStopped(hash) {
    var h = String(hash).toLowerCase();
    var list = AppState.torrents || [];
    var torrent = null;
    for (var i = 0; i < list.length; i++) {
        if (String(list[i].hash || '').toLowerCase() === h) { torrent = list[i]; break; }
    }
    if (!torrent) return;
    torrent.stat_string = 'Torrent in db';
    var cards = document.querySelectorAll('.torrent-card[data-hash]');
    for (var j = 0; j < cards.length; j++) {
        if (String(cards[j].dataset.hash).toLowerCase() !== h) continue;
        var playing = cards[j].querySelector('.torrent-playing');
        if (!playing) continue;
        var size = document.createElement('span');
        size.className = 'torrent-size';
        size.textContent = formatBytes(torrent.torrent_size);
        playing.parentNode.replaceChild(size, playing);
    }
}

async function addTorrentToServer(magnet, hash, searchResult, options = {}) {
    var refreshList = options.refreshList !== false;
    if (!(await ensureTorrserverOnline())) return null;
    var ctx = getCatalogSearchContext(searchResult);
    var poster = options.poster || ctx.poster || null;
    var tmdbId = options.tmdbId || ctx.id || null;
    var mediaType = options.mediaType || ctx.mediaType || AppState.mediaType || 'movie';
    var seasons = [];

    if (searchResult && Array.isArray(searchResult.seasons)) {
        seasons = searchResult.seasons.slice();
    }
    if (!seasons.length && searchResult && searchResult.title) {
        seasons = extractSeasonsFromTitle(searchResult.title);
    }
    if (!seasons.length && ctx.item && (ctx.item.title || ctx.item.name)) {
        seasons = extractSeasonsFromTitle(ctx.item.title || ctx.item.name);
    }

    // options.title — название задаёт вызывающий: в свободном поиске ctx.item
    // бывает картой, оставшейся от прошлого запуска (androidBackCatalog), и
    // раздача получила бы чужое название (окно серий, playSearchResultFile)
    var baseName = options.title ||
        (ctx.item && (ctx.item.title || ctx.item.name)) ||
        (searchResult && (searchResult.name || searchResult.title)) ||
        'Без названия';
    AppState.mediaType = mediaType;
    // MonoServer хранит id TMDB и сезоны полями — в названии только метка, что
    // торрент из TorrStream. TorrServer полей не знает: id и сезоны — в названии
    // («[603] Матрица [сезон 1-3]»), их потом оттуда и разбирают
    var mono = monoServerTorrentMeta();
    var torrname;
    if (mono) {
        torrname = MONOSERVER_TITLE_TAG + ' ' + baseName;
    } else {
        torrname = (tmdbId ? '[' + tmdbId + '] ' : '') + baseName;
        if (mediaType === 'tv' && seasons.length > 0) {
            torrname += ' [сезон ' +
                (seasons.length > 1 ? seasons[0] + '-' + seasons[seasons.length - 1] : seasons[0]) +
                ']';
        }
    }

    var requestBody = {
        action: 'add',
        link: magnet,
        title: torrname,
        category: mediaType,
        // Настройка «Добавлять в базу» решает за запуск просмотра; явное
        // «добавить» (стрелка вправо в поиске) сохраняет всегда — иначе
        // TorrServer держит торрент только до перезапуска
        save_to_db: options.saveToDb === true ? true : AppState.addToDbEnabled
    };
    if (mono) {
        if (tmdbId) requestBody.tmdb_id = parseInt(tmdbId, 10) || tmdbId;
        // Все сезоны раздачи, а не диапазон: «1, 3, 5» в название не влезали
        if (mediaType === 'tv' && seasons.length > 0) requestBody.seasons = seasons;
    }

    if (poster) {
        // ★★★ ВАЖНО: заменяем image.tmdb.org на прокси перед отправкой ★★★
        requestBody.poster = replaceTmdbWithProxy(poster);
    }

    try {
        var response = await torrServerFetch('/torrents', {
            method: 'POST',
            body: JSON.stringify(requestBody)
        });

        if (!response.ok) {
            throw new Error('Ошибка добавления: ' + response.status);
        }

        var hashLower = hash ? String(hash).toLowerCase() : null;
        // Полный magnet (с трекерами) — в свою базу на устройстве: если
        // TorrServer потом забудет раздачу, её поднимут им, а не голым хешем
        // (раздачи LostFilm без своих ретрекеров не находят пиров). magnet-store.js
        if (hashLower && window.MagnetStore) {
            MagnetStore.remember(hashLower, magnet, requestBody);
            MagnetStore.forget(hashLower);
        }
        if (hashLower) {
            knownTorrentMeta.set(hashLower, {
                id: tmdbId,
                mediaType: mediaType,
                poster: requestBody.poster, // Используем уже заменённый URL
                // Без метки [TorrStream] — так же, как название придёт в списке
                title: mono ? baseName : torrname
            });
        }

        if (
            (window.AndroidJS && !AppState.isCatalogSerials) ||
            (AppState.transcodingFullOnOff && !AppState.isCatalogSerials)
        ) {
            return true;
        }

        await response.json();
        window.pendingCatalogPoster = null;
        window.pendingCatalogItem = null;
        lastAddedTorrentHash = hashLower;

        if (refreshList) {
            await refreshTorrentsList();
            var found = AppState.torrents.find(function (t) {
                return t.hash && t.hash.toLowerCase() === hashLower;
            });
            if (found) {
                found.poster = found.poster || requestBody.poster;
                found.tmdbId = found.tmdbId || tmdbId;
                found.media_type = found.media_type || mediaType;
                knownTorrentMeta.set(found.hash.toLowerCase(), {
                    id: tmdbId,
                    mediaType: mediaType,
                    poster: requestBody.poster,
                    title: found.title
                });
            }
            return found || true;
        }
        return true;
    } catch (error) {
        console.error('❌ Ошибка добавления торрента:', error);
        alert('Ошибка при добавлении торрента: ' + error.message);
        window.pendingCatalogPoster = null;
        window.pendingCatalogItem = null;
        return null;
    }
}

window.addTorrentSearchToServer = function (magnet, hash, searchResult) { return addTorrentToServer(magnet, hash, searchResult, { refreshList: false, saveToDb: true }); };

async function refreshTorrentsList() {
    var focusedCard = document.querySelector('.torrent-card.focused');
    var preserveHash = (focusedCard && focusedCard.dataset.hash) || window.lastSelectedTorrentHash || null;
    var preserveIndex = typeof window.lastSelectedTorrentIndex === 'number' ? window.lastSelectedTorrentIndex : 0;
    try {
        var response = await torrServerFetch('/torrents', { method: 'POST', body: JSON.stringify({ action: 'list' }) });
        if (response.ok) {
            var data = await response.json();
            AppState.torrents = normalizeServerTorrents(data);
            if (!window.AndroidJS || !AppState.transcodingFullOnOff || !AppState.isCatalogSearch || AppState.isCatalogSerials) renderTorrents();
            if (!window.AndroidJS && !AppState.transcodingFullOnOff && !AppState.playFromHash && AppState.currentScreen === 'torrents') {
                setTimeout(function () {
                    if (typeof updateFocusableElements === 'function' && typeof setFocus === 'function') {
                        updateFocusableElements();
                        var targetIndex = -1;
                        for (var i = 0; i < focusableElements.length; i++) { if (focusableElements[i].classList && focusableElements[i].classList.contains('torrent-card') && preserveHash && focusableElements[i].dataset.hash === preserveHash) { targetIndex = i; break; } }
                        if (targetIndex === -1) { var cards = focusableElements.filter(el => el.classList && el.classList.contains('torrent-card')); if (cards[preserveIndex]) targetIndex = focusableElements.indexOf(cards[preserveIndex]); }
                        if (targetIndex === -1) { for (var l = 0; l < focusableElements.length; l++) { if (focusableElements[l].classList && focusableElements[l].classList.contains('torrent-card')) { targetIndex = l; break; } } }
                        if (targetIndex !== -1) setFocus(targetIndex);
                    }
                }, 80);
            }
            return true;
        }
    } catch (error) { console.error('Ошибка обновления списка:', error); }
    return false;
}
window.refreshTorrentsList = refreshTorrentsList;


/**
 * TorrServer точно доступен? Иначе показать баннер и не начинать.
 *
 * Проверка «!AppState.currentTorrserverUrl» ловила только «адрес не задан».
 * Если сервер был настроен, но лежит (выключили, сменился IP, порт занят),
 * воспроизведение падало уже внутри — в alert('Ошибка воспроизведения: …'),
 * а alert на телевизоре не показывается вовсе. Человек нажимал «смотреть»
 * и не понимал, почему ничего не происходит.
 *
 * Быстрый путь — по флагу AppState.serverOnline, его держит checkServer().
 * Реальный запрос уходит только когда флаг снят: лишняя секунда перед стартом
 * лучше, чем немой отказ.
 */
async function ensureTorrserverOnline() {
    var banner = (typeof window.showErrorBanner === 'function') ? window.showErrorBanner : null;

    if (!AppState.currentTorrserverUrl) {
        if (banner) banner('TorrServer не подключён', 'Укажите адрес сервера в настройках');
        else alert('Сначала подключитесь к TorrServer');
        return false;
    }

    if (AppState.serverOnline) return true;

    var ok = false;
    try { ok = await checkServer(false); } catch (e) { ok = false; }

    if (!ok) {
        if (banner) banner('TorrServer недоступен',
            'Не отвечает ' + AppState.currentTorrserverUrl + '. Проверьте, запущен ли сервер.');
        else alert('TorrServer недоступен');
        return false;
    }
    return true;
}
window.ensureTorrserverOnline = ensureTorrserverOnline;

/**
 * Запуск серии из выдачи — как фильма из неё же: выдача ждёт под плеером, и
 * выход из него возвращает в неё. Нативный плеер открывается поверх, оверлей
 * там остаётся, а экраны, которые он переключил под собой, возвращаем.
 * @param {Object} start ответ findSeriesStart
 * @param {Function} restoreSearch возврат в выдачу, если плеер не поднялся
 */
async function playSeriesFromSearch(torrent, start, restoreSearch) {
    // Этот флаг — для карточки раздачи, а её не будет
    AppState.isCatalogSerials = false;
    var searchOverlay = getEl('search-overlay');
    var section = getEl('torrserver-section');
    var sectionDisplay = section ? section.style.display : '';
    var hash = String(torrent.hash).toLowerCase();
    var playUrl = AppState.currentTorrserverUrl + '/play/' + hash + '/' + start.fileId;
    if (window.AndroidJS) androidReturnSearch = true;
    else if (searchOverlay) searchOverlay.classList.add('hidden');
    getEl('playback-overlay').classList.remove('active');
    var started = await startHLSPlayback(playUrl, start.seek, true, start.index);
    if (started === false) {
        androidReturnSearch = false;
        AppState.currentDetailItem = AppState.androidBackCatalog;
        restoreSearch(searchOverlay);
    } else if (window.AndroidJS) {
        AppState.currentScreen = 'search';
        if (section) section.style.display = sectionDisplay;
    }
}

/** Раздача выдачи за элементом .search-result-item (окно серий, episode-picker.js) */
function getSearchResultForItem(el) {
    if (!el || !el.dataset) return null;
    var index = parseInt(el.dataset.index, 10);
    return !isNaN(index) && filteredResults[index] ? filteredResults[index] : null;
}
window.getSearchResultForItem = getSearchResultForItem;

/** Раздача в выдаче (.search-result-item) по hash; null — её там нет */
function findSearchResultItem(hash) {
    var h = String(hash || '').toLowerCase();
    var items = document.querySelectorAll('#search-results .search-result-item');
    for (var i = 0; i < items.length; i++) {
        var btn = items[i].querySelector('.search-result-play');
        if (btn && String(btn.dataset.hash || '').toLowerCase() === h) return items[i];
    }
    return null;
}

/** Метка «Выбирали …» на раздаче в выдаче — как при обычном запуске из неё */
function markSearchResultPicked(hash) {
    var items = document.querySelectorAll('#search-results .search-result-item');
    for (var i = 0; i < items.length; i++) {
        var btn = items[i].querySelector('.search-result-play');
        if (!btn || String(btn.dataset.hash || '').toLowerCase() !== hash) continue;
        if (items[i].classList.contains('search-result-picked')) return;
        items[i].classList.add('search-result-picked');
        var titleEl = items[i].querySelector('.search-result-title');
        if (titleEl) titleEl.insertAdjacentHTML('afterbegin', buildPickedBadge(Date.now()));
        return;
    }
}

/**
 * Запуск файла, выбранного в окне серий (episode-picker.js): раздачу — в
 * TorrServer (с сохранением по настройке, как обычный запуск), файл — сразу в
 * плеер.
 *
 * Окно предзагрузки (или «Добавление раздачи…») встаёт СРАЗУ, до первого await:
 * окно серий закрывается уже под ним (choose в episode-picker.js зовёт это и
 * только потом закрывается). Раздачу добавляем за окном, как у «Лучших»
 * (playBestPick, player.js); startHLSPlayback продолжает в нём же прогрев файла.
 * «Назад», пока раздача добавляется, отменяет запуск (seriesStartCancel).
 *
 * Куда из плеера:
 *  - поиск открыт из карточки фильма/сериала — в неё. Поиск закрываем ещё под
 *    окном предзагрузки, и под плеером лежит сама карточка: выход из плеера
 *    сразу в ней (AppState.cardPlayback, returnToDetailCard в player.js), а не
 *    через выдачу, которая мелькала бы и закрывалась;
 *  - свободный поиск — в карточку раздачи, как в «Моих торрентах». Под плеер
 *    кладём её запись (torrent-detail) поверх поиска: выход из плеера её
 *    соберёт (lastPlaybackFromSearch → showDetailByHash), а «Назад» из неё
 *    вернёт в выдачу.
 *
 * @param {Object} searchResult раздача выдачи
 * @param {number} fileId       id файла в TorrServer
 * @param {number} episodeIndex номер файла в files — для серий в плеере
 * @param {Object} [info] из окна: { tmdbId, mediaType, poster, title, files, preExisting }
 */
async function playSearchResultFile(searchResult, fileId, episodeIndex, info) {
    info = info || {};
    var hash = String(searchResultHash(searchResult) || '').toLowerCase();
    if (!hash) return;
    var card = AppState.searchLocked && AppState.pendingDetailItem && AppState.pendingDetailItem.id ? AppState.pendingDetailItem : null;
    var overlay = getEl('playback-overlay'), overlayText = document.querySelector('.playback-text');
    var searchOverlay = getEl('search-overlay');

    // Окно — до всякого await (см. выше)
    var withWindow = !!AppState.preloadBeforePlay && typeof runPlaybackPreload === 'function';
    var cancelled = false;
    var onCancel = new Promise(function (resolve) {
        seriesStartCancel = function () { cancelled = true; resolve('cancelled'); };
    });
    if (withWindow) {
        runPlaybackPreload(hash, null, info.title || (card && (card.title || card.name)) || searchResult.name || '').then(function (ok) {
            if (ok === false && seriesStartCancel) seriesStartCancel();
        });
    } else {
        overlay.classList.add('active');
        if (overlayText) overlayText.textContent = 'Добавление раздачи...';
    }
    var closeWindow = function () {
        seriesStartCancel = null;
        if (withWindow) endPlaybackPreloadWait();
        overlay.classList.remove('active');
        if (overlayText) overlayText.textContent = 'Воспроизведение...';
    };
    var restoreSearch = function () {
        if (AppState.currentScreen === 'player') return;
        AppState.playFromHash = false;
        AppState.isCatalogSearch = false;
        AppState.isCatalogSerials = false;
        AppState.currentScreen = 'search';
        if (searchOverlay) searchOverlay.classList.remove('hidden');
        setTimeout(function () {
            if (typeof window.focusLastSearchResult === 'function' && window.focusLastSearchResult()) return;
            if (typeof window.focusSearchHome === 'function') window.focusSearchHome();
        }, 80);
    };
    // Отменили, когда раздачу уже добавили: её поднимали ради запуска — убираем,
    // если до окна серий её на сервере не было
    var dropIfCancelled = function () {
        if (!info.preExisting) Promise.resolve(dropTorrentToServer(hash))['catch'](function () { });
    };

    try {
        if (!(await Promise.race([ensureTorrserverOnline(), onCancel]))) { closeWindow(); return; }
        if (cancelled) return;
        AppState.lastSearchResultHash = hash;
        SearchPicks.add(hash, searchResult);
        markSearchResultPicked(hash);
        AppState.androidBackCatalog = AppState.currentDetailItem;
        var ctx = getCatalogSearchContext(searchResult);
        var meta = card
            ? { poster: ctx.poster, tmdbId: ctx.id, mediaType: ctx.mediaType }
            : { poster: info.poster || null, tmdbId: info.tmdbId || null, mediaType: info.mediaType || ctx.mediaType,
                title: info.title || searchResult.name || searchResult.title || null };
        if (card && window.addToWatchHistory) {
            Promise.resolve(window.addToWatchHistory(String(card.id), currentSearchQuery, card.media_type, AppState.pendingDetailPoster || null))['catch'](function () { });
        }
        var adding = (async function () {
            var t = await addTorrentToServer(searchResult.magnet || hash, hash, searchResult, meta);
            if (!t || t === true) {
                await refreshTorrentsList();
                t = AppState.torrents.find(function (x) { return String(x.hash || '').toLowerCase() === hash; });
            }
            return t;
        })();
        adding.then(function () { if (cancelled) dropIfCancelled(); }, function () { });
        var added = await Promise.race([adding, onCancel]);
        if (added === 'cancelled') return;
        if (!added || typeof added !== 'object') throw new Error('TorrServer не вернул раздачу');
        added.poster = added.poster || meta.poster;
        added.tmdbId = added.tmdbId || meta.tmdbId;
        added.media_type = added.media_type || meta.mediaType;
        knownTorrentMeta.set(hash, { id: meta.tmdbId, mediaType: meta.mediaType, poster: meta.poster, title: added.title });
        lastAddedTorrentHash = hash;
        if (overlayText) overlayText.textContent = 'Воспроизведение...';

        if (card) {
            var files = Array.isArray(info.files) && info.files.length ? info.files : extractVideoFiles(added.file_stats || []);
            var idx = files[episodeIndex] && String(files[episodeIndex].id) === String(fileId) ? episodeIndex : -1;
            for (var fi = 0; idx === -1 && fi < files.length; fi++) if (String(files[fi].id) === String(fileId)) idx = fi;
            if (idx === -1) throw new Error('В раздаче нет выбранного файла');
            if (!torrentVideoFiles(added).length) added.file_stats = files.slice();
            // Серию выбрали сами — прогресс серий после неё стираем (player.js)
            if (await Promise.race([prepareSeriesRewatch(added, files, fileId), onCancel]) === 'cancelled') return;
            // Поиск закрываем под окном: под плеером — карточка. Фокус на ней
            // hideSearchResults ставит с задержкой — ждём её, чтобы он не
            // пришёл уже в плеер
            hideSearchResults({ returnTo: 'detail' });
            if (await Promise.race([pauseFor(SEARCH_CLOSE_SETTLE_MS), onCancel]) === 'cancelled') return;
            seriesStartCancel = null;
            overlay.classList.remove('active');
            var from = getEl('catalog-watch-btn');
            var started = await playOpenedTorrent(card, added, files, idx, null, from && from.offsetParent !== null ? from : null);
            // Плеер упал раньше предзагрузки — окно ожидания само не закроется
            if (withWindow) endPlaybackPreloadWait();
            if (started === false) dropIfCancelled();
            return;
        }

        // Файлы окна — раздаче: плеер берёт серии из неё (loadEpisodesInfo), и
        // при автопереключении в него уходит весь список, а не одна серия, даже
        // если TorrServer отдал раздачу ещё без file_stats
        if (Array.isArray(info.files) && info.files.length && !torrentVideoFiles(added).length) added.file_stats = info.files.slice();
        if (await Promise.race([prepareSeriesRewatch(added, info.files, fileId), onCancel]) === 'cancelled') return;
        AppState.playFromHash = false;
        AppState.isCatalogSearch = false;
        AppState.isCatalogSerials = false;
        AppState.currentDetailItem = added;
        if (window.Nav) Nav.push('torrent-detail', { key: 't:' + hash, label: added.title || hash, torrent: added });
        // Выдача уходит и под нативным плеером Android: по возврату на экране —
        // карточка раздачи, а оверлей поиска лежал бы поверх неё
        if (searchOverlay) searchOverlay.classList.add('hidden');
        seriesStartCancel = null;
        overlay.classList.remove('active');
        var startedFree = await startHLSPlayback(AppState.currentTorrserverUrl + '/play/' + hash + '/' + fileId, null, true, episodeIndex);
        if (withWindow) endPlaybackPreloadWait();
        if (startedFree === false) {
            if (window.Nav) Nav.pop('torrent-detail');
            AppState.currentDetailItem = AppState.androidBackCatalog;
            restoreSearch();
        }
    } catch (error) {
        console.error('❌ Ошибка запуска из окна серий:', error);
        closeWindow();
        restoreSearch();
        if (typeof window.showErrorBanner === 'function') window.showErrorBanner('Не удалось начать воспроизведение', error.message);
    } finally {
        if (seriesStartCancel && cancelled) seriesStartCancel = null;
        if (cancelled) closeWindow();
        overlay.classList.remove('active');
        if (overlayText) overlayText.textContent = 'Воспроизведение...';
    }
}
// Затухание оверлея поиска (Animations.UI_FADE.overlay, 0,24 с) и фокус
// карточки после него (hideSearchResults, +100 мс) — с запасом
var SEARCH_CLOSE_SETTLE_MS = 400;
function pauseFor(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }
window.playSearchResultFile = playSearchResultFile;

async function playFromHash(hash, magnet, searchResult = null) {
    if (!hash) {
        if (typeof window.showErrorBanner === 'function') window.showErrorBanner('Не удалось открыть раздачу', 'В результате поиска нет hash');
        else alert('Ошибка: hash не найден');
        return;
    }
    if (!(await ensureTorrserverOnline())) return;
    AppState.androidBackCatalog = AppState.currentDetailItem;
    if (window.addToWatchHistory && AppState.pendingDetailItem && AppState.pendingDetailItem.id) {
        await window.addToWatchHistory(String(AppState.pendingDetailItem.id), currentSearchQuery, AppState.pendingDetailItem.media_type, AppState.pendingDetailPoster || null);
    }
    // Сериал из его карточки, раздача уже на сервере, а серии для запуска нет —
    // сразу окно серий, без оверлея «Поиск серии…», который мелькал перед ним
    var pickerCard = AppState.searchLocked && AppState.pendingDetailItem && AppState.pendingDetailItem.id &&
        AppState.pendingDetailItem.media_type === 'tv' ? AppState.pendingDetailItem : null;
    if (pickerCard && searchResult && window.EpisodePicker && !EpisodePicker.isOpen() && typeof window.seriesPickerFiles === 'function') {
        var readyFiles = await window.seriesPickerFiles(hash, pickerCard);
        if (readyFiles) {
            AppState.playFromHash = false;
            EpisodePicker.open(searchResult, findSearchResultItem(hash), { preExisting: true, files: readyFiles });
            return;
        }
    }
    getEl('playback-overlay').classList.add('active'); document.querySelector('.playback-text').textContent = 'Поиск постера и добавление...';
    try {
        var ctx = getCatalogSearchContext(searchResult);

        AppState.pendingDetailPoster = ctx.poster;
        window.pendingCatalogPoster = ctx.poster;
        AppState.pendingDetailTmdbId = ctx.id;
        AppState.pendingDetailMediaType = ctx.mediaType;

        var isSerial =
            ctx.mediaType === 'tv' ||
            AppState.mediaType === 'tv' ||
            (searchResult && searchResult.types && Array.isArray(searchResult.types) &&
                (searchResult.types.indexOf('tv') !== -1 || searchResult.types.indexOf('serial') !== -1)) ||
            (searchResult && Array.isArray(searchResult.seasons) && searchResult.seasons.length > 0);

        if (isSerial) AppState.isCatalogSerials = true;
        AppState.isCatalogSearch = true;

        // Для окна серий ниже: раздачу, добавленную только ради него, по
        // закрытию без выбора серии остановят
        var wasOnServer = AppState.torrents.some(function (t) { return String(t.hash || '').toLowerCase() === hash.toLowerCase(); });
        var addedTorrent = await addTorrentToServer(magnet, hash, searchResult, {
            poster: ctx.poster,
            tmdbId: ctx.id,
            mediaType: ctx.mediaType
        });

        if (!addedTorrent || addedTorrent === true) {
            await refreshTorrentsList();
            addedTorrent = AppState.torrents.find(function (t) {
                return (t.hash || '').toLowerCase() === hash.toLowerCase();
            });
        }

        if (addedTorrent && typeof addedTorrent === 'object') {
            addedTorrent.poster = addedTorrent.poster || ctx.poster;
            addedTorrent.tmdbId = addedTorrent.tmdbId || ctx.id;
            addedTorrent.media_type = addedTorrent.media_type || ctx.mediaType;

            knownTorrentMeta.set(hash.toLowerCase(), {
                id: ctx.id,
                mediaType: ctx.mediaType,
                poster: ctx.poster,
                title: addedTorrent.title
            });
        }
        if (!window.AndroidJS || !AppState.transcodingFullOnOff) { AppState.currentDetailItem = addedTorrent; }
        // Плеер не поднялся или предзагрузку отменили «Назад» — результаты
        // поиска уже спрятаны, и без возврата экран остался бы пустым
        var restoreSearchAfterFailedStart = function (searchOverlay) {
            if (AppState.currentScreen === 'player') return;
            AppState.playFromHash = false;
            AppState.currentScreen = 'search';
            if (searchOverlay) searchOverlay.classList.remove('hidden');
            setTimeout(function () { if (typeof window.focusSearchHome === 'function') window.focusSearchHome(); }, 80);
        };
        if (!isSerial) {
            var fileId = 1;
            if (window.AndroidJS) {
                // Какой файл раздачи — фильм. Только что добавленная раздача ещё без
                // списка файлов: ждём его, иначе играл бы файл № 1 (субтитры,
                // служебный файл DVD или Blu-ray, программа вместо фильма)
                var withFiles = (addedTorrent && typeof addedTorrent === 'object' && getTorrentFiles(addedTorrent).length)
                    ? addedTorrent : null;
                if (!withFiles) {
                    document.querySelector('.playback-text').textContent = 'Получение списка файлов...';
                    withFiles = await waitTorrentFiles(hash, 15000);
                    if (withFiles && addedTorrent && typeof addedTorrent === 'object') {
                        addedTorrent.file_stats = withFiles.file_stats;
                        if (withFiles.data && !addedTorrent.data) addedTorrent.data = withFiles.data;
                    }
                }
                if (withFiles) {
                    if (!getVideoFilesFromTorrent(withFiles).length) {
                        getEl('playback-overlay').classList.remove('active');
                        var unplayable = describeUnplayableTorrent(getTorrentFiles(withFiles));
                        if (typeof window.showErrorBanner === 'function') window.showErrorBanner('Не удалось начать воспроизведение', unplayable);
                        else if (typeof window.showToast === 'function') window.showToast(unplayable);
                        return false;
                    }
                    fileId = getPreferredPlaybackFile(withFiles, searchResult).fileId || 1;
                }
                getEl('playback-overlay').classList.remove('active');
                // Нативный плеер открывается мимо startHLSPlayback, поэтому окно
                // предзагрузки (настройка «Предзагрузка») — здесь. Отменили —
                // остаёмся в результатах поиска, они и не прятались
                if (AppState.preloadBeforePlay && typeof runPlaybackPreload === 'function' &&
                    !(await runPlaybackPreload(hash, fileId, addedTorrent.title))) return false;
                var playURL = AppState.currentTorrserverUrl + "/stream?link=" + hash + "&index=" + fileId + "&play=play";
                // Признак «вернуться на главную» (player.js) ставит каждый запуск
                // через playInExternalPlayer, а этот идёт мимо него: оставшийся от
                // прошлого «Продолжить» уводил по выходу на главную и останавливал
                // ту, прошлую раздачу, а эта качалась дальше
                androidReturnHome = null;
                // Через openAndroidPlayer, а не напрямую: там дедуп повторного
                // запуска и запись currentTimecodeData, от которой зависит
                // сохранение таймкода при выходе из плеера.
                window.openAndroidPlayer(playURL, {
                    url: playURL, title: addedTorrent.title || 'Видео', iptv: false, timecode: 0,
                    timeline: { hash: hash + '_' + fileId, time: 0, duration: 0, percent: 0 },
                    poster: addedTorrent.poster || null,
                    id: addedTorrent.tmdbId || null,
                    type: addedTorrent.media_type || (isSerial ? 'tv' : 'movie')
                });
                return true;
            }
            if (AppState.transcodingFullOnOff) {
                getEl('playback-overlay').classList.remove('active');
                var playURL = AppState.currentTorrserverUrl + '/play/' + hash + '/' + fileId;
                var searchOverlay = getEl('search-overlay');
                if (searchOverlay) searchOverlay.classList.add('hidden');
                if (!(await startHLSPlayback(playURL, null, true, fileId))) restoreSearchAfterFailedStart(searchOverlay);
                return true;
            }
            var playbackTarget = getPreferredPlaybackFile(addedTorrent, searchResult);
            fileId = playbackTarget.fileId || 1;
            document.querySelector('.playback-text').textContent = 'Воспроизведение...';
            var playUrl = AppState.currentTorrserverUrl + '/play/' + hash + '/' + fileId;
            // Результаты поиска не уничтожаем — только прячем оверлей, как в ветке
            // transcodingFullOnOff выше: из плеера вернёмся прямо в них — под
            // записью плеера в стеке переходов лежит поиск (showDetailView).
            // Раньше здесь был hideSearchResults() + inSearch = 'torrents', и выход
            // из плеера уводил в detail торрента, а оттуда — на «Мои торренты».
            var searchOverlay = getEl('search-overlay');
            if (searchOverlay) searchOverlay.classList.add('hidden');
            var started = await startHLSPlayback(playUrl, null, true, playbackTarget.episodeIndex);
            // Раньше на этом месте hideSearchResults() уводил на «Мои торренты»
            if (!started) restoreSearchAfterFailedStart(searchOverlay);
        } else {
            AppState.currentDetailItem = addedTorrent; AppState.isCatalogSerials = true;
            // Поиск из карточки сериала: раздачу выбрали, чтобы смотреть, — сразу
            // в плеер. Свободный поиск раздачу добавляет: она открывается ниже,
            // как в «Моих торрентах». Не вышло подобрать серию — тоже ниже
            var seriesCard = AppState.searchLocked && ctx.mediaType === 'tv' ? AppState.pendingDetailItem : null;
            if (seriesCard && seriesCard.id && addedTorrent && typeof addedTorrent === 'object') {
                document.querySelector('.playback-text').textContent = 'Поиск серии...';
                var seriesStart = await findSeriesStart(addedTorrent, seriesCard);
                if (seriesStart === 'cancelled') {
                    // Карточки раздачи не будет — снимаем то, что поставили ради неё
                    AppState.isCatalogSerials = false;
                    AppState.currentDetailItem = AppState.androidBackCatalog;
                    restoreSearchAfterFailedStart(getEl('search-overlay'));
                    return false;
                }
                if (seriesStart) {
                    await playSeriesFromSearch(addedTorrent, seriesStart, restoreSearchAfterFailedStart);
                    return true;
                }
                // Серию не подобрать: сериал досмотрен до конца раздачи или
                // место просмотра неизвестно. Вместо карточки раздачи — окно
                // серий поверх выдачи, как по долгому OK: выбор серии там
                // запускает её и стирает прогресс серий после неё
                // (prepareSeriesRewatch), «Назад» возвращает в выдачу
                if (searchResult && window.EpisodePicker && !EpisodePicker.isOpen()) {
                    AppState.isCatalogSerials = false;
                    AppState.playFromHash = false;
                    AppState.currentDetailItem = AppState.androidBackCatalog;
                    getEl('playback-overlay').classList.remove('active');
                    var addedFiles = torrentVideoFiles(addedTorrent);
                    EpisodePicker.open(searchResult, findSearchResultItem(hash),
                        { preExisting: wasOnServer, files: addedFiles.length ? addedFiles : null });
                    return true;
                }
            }
            // Результаты поиска не уничтожаем — только прячем оверлей. «Назад» из
            // деталей раздачи вернёт в них: под записью раздачи в стеке
            // переходов лежит поиск (back-from-detail). Раньше здесь звали
            // hideSearchResults() и ставили inSearch = 'torrents', и «назад» из
            // деталей сериала уходило на «Мои торренты», минуя поиск и карточку.
            var searchOverlay = getEl('search-overlay');
            if (searchOverlay) searchOverlay.classList.add('hidden');
            // Дальше из поиска уходим туда, откуда его открыли: 'catalog' — только
            // если под поиском действительно карточка каталога (поиск запущен из неё).
            // Со вкладки «Поиск» карточки нет, и уводить в каталог некуда.
            if (AppState.androidBackCatalog && AppState.androidBackCatalog.id) AppState.inSearch = "catalog";
            showDetail(addedTorrent);
        }
    } catch (error) {
        console.error('❌ Ошибка воспроизведения:', error);
        // Сюда попадаем и когда сервер отвалился уже посреди добавления раздачи
        if (typeof window.showErrorBanner === 'function') {
            window.showErrorBanner('Не удалось начать воспроизведение', error.message);
        } else alert('Ошибка воспроизведения: ' + error.message);
    }
    finally { getEl('playback-overlay').classList.remove('active'); document.querySelector('.playback-text').textContent = 'Воспроизведение...'; }
}
window.playFromHash = playFromHash;

function clearSearchResults() {
    searchResults = []; filteredResults = []; currentSearchQuery = ''; availableTrackers = [];
    currentTrackerFilter = 'all'; currentSeasonFilter = 'all'; currentVoiceFilter = 'all';
    // Тип видео подстраивается под выдачу (нет HDR-раздач — «Все»), поэтому
    // каждый новый поиск начинает с него заново, со значения по умолчанию
    applySearchFilterDefaults('videotype');
    syncSearchFilterButtons();
}
window.clearSearchResults = clearSearchResults;

var QUALITY_LABELS = [
    { min: 2160, label: '4K' },
    { min: 1080, label: 'FHD' },
    { min: 720, label: 'HD' },
    { min: 0, label: 'SD' }
];

/** «4K», «FHD», «HD», «SD» — крупная метка, как на постере раздачи */
function qualityLabel(quality) {
    for (var i = 0; i < QUALITY_LABELS.length; i++) {
        if (quality >= QUALITY_LABELS[i].min) return QUALITY_LABELS[i].label;
    }
    return '';
}

function formatBitrate(bps) {
    if (!bps || bps <= 0) return '';
    return (bps / 1000000).toFixed(2).replace('.', ',') + ' Мбит/с';
}

function mediaChip(text, extraClass, icon) {
    return '<div class="search-result-media' + (extraClass ? ' ' + extraClass : '') + '">' +
        (icon ? '<i class="fi ' + icon + '"></i>' : '') + escapeHtml(text) + '</div>';
}

/**
 * Строка характеристик файла под строкой «трекер · год · тип».
 *
 * Порядок от «решает сразу» к «решает потом»: метка качества и HDR видно
 * издалека, дальше точное разрешение и кодек, битрейт (при равном
 * разрешении именно он отличает хорошую раздачу от сжатой), звук, дорожки,
 * субтитры. Дорожки и субтитры — с иконками uicons, а не «♪» и «СТ»: этих
 * знаков нет в Inter, и на ТВ они рисовались чужим шрифтом.
 *
 * Метка качества есть всегда, поэтому ряд не пропадает и у раздач без данных
 * ffprobe — высота карточек в выдаче одна.
 */
/**
 * «1–4», «1, 3, 5», «1–3, 5» — номера по возрастанию, подряд идущие слиты
 * в диапазон.
 */
function formatNumberRanges(nums) {
    var list = [];
    for (var i = 0; i < nums.length; i++) {
        var n = nums[i];
        if (typeof n === 'number' && n > 0 && n < 200 && list.indexOf(n) === -1) list.push(n);
    }
    list.sort(function (a, b) { return a - b; });
    var parts = [];
    for (var j = 0; j < list.length; j++) {
        var start = list[j];
        while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
        parts.push(start === list[j] ? String(start) : start + '–' + list[j]);
    }
    return { count: list.length, text: parts.join(', ') };
}

/**
 * Серии раздачи из названия: { from, to, total } или null.
 *
 * Как пишут трекеры: «Серии: 1-12 из 16» (rutracker), «1-8 серии из 10»
 * (kinozal), «S01E01-10» / «S02E05» (LostFilm и зарубежные), «E01-E08»,
 * «[1-8 из 10]». Одиночное «8 серий» не берём — это может быть и номер,
 * и количество.
 */
function parseEpisodeRangeFromTitle(title) {
    var t = String(title || '');
    if (!t) return null;
    var m, from, to, total;
    var D = '[-–—]';
    if ((m = t.match(new RegExp('(?:сери[яийю]|эпизод(?:ы|ов)?|episodes?)\\s*[:.]?\\s*(\\d{1,4})(?:\\s*' + D + '\\s*(\\d{1,4}))?(?:\\s*(?:из|of)\\s*(\\d{1,4}))?', 'i')))) {
        from = m[1]; to = m[2] || m[1]; total = m[3];
    } else if ((m = t.match(new RegExp('(\\d{1,4})\\s*' + D + '\\s*(\\d{1,4})\\s*(?:сери[яийю]|эпизод[а-я]*|эп\\.)(?:\\s*из\\s*(\\d{1,4}))?', 'i')))) {
        from = m[1]; to = m[2]; total = m[3];
    } else if ((m = t.match(new RegExp('(\\d{1,4})\\s*(?:сери[яю]|эпизод)\\s*из\\s*(\\d{1,4})', 'i')))) {
        from = m[1]; to = m[1]; total = m[2];
    } else if ((m = t.match(new RegExp('\\bS\\d{1,2}\\s*E(\\d{1,4})(?:\\s*' + D + '\\s*(?:S\\d{1,2}\\s*)?E?(\\d{1,4}))?', 'i')))) {
        from = m[1]; to = m[2] || m[1];
    } else if ((m = t.match(new RegExp('\\bE(\\d{1,4})\\s*' + D + '\\s*E?(\\d{1,4})\\b', 'i')))) {
        from = m[1]; to = m[2];
    } else if ((m = t.match(new RegExp('[\\[(]\\s*(\\d{1,4})\\s*' + D + '\\s*(\\d{1,4})\\s*(?:из|of)\\s*(\\d{1,4})\\s*[\\])]', 'i')))) {
        from = m[1]; to = m[2]; total = m[3];
    } else {
        return null;
    }
    from = parseInt(from, 10); to = parseInt(to, 10); total = total ? parseInt(total, 10) : 0;
    // Годы («2010-2014») и мусор — мимо
    if (!(from >= 1) || !(to >= from) || to > 1500) return null;
    if (!(total >= to) || total > 1500) total = 0;
    return { from: from, to: to, total: total };
}

/**
 * Чипы «Сезон 2» / «Сезоны 1–4» и «Серии 1–12» / «Серии 1–8 из 10» для
 * раздачи сериала — первыми в ряду, своим цветом: по ним раздачи сериала и
 * выбирают. Сезоны — из Jacred (result.seasons), без них — из названия.
 * «из N» показываем, только когда серий в раздаче меньше, чем в сезоне.
 */
function buildSeriesChips(result) {
    var title = result.title || '';
    var isTv = !!(result.types && result.types.indexOf('tv') !== -1);
    var seasons = Array.isArray(result.seasons) ? result.seasons : [];
    if (!seasons.length && (isTv || /сезон|season|\bS\d{1,2}(?:E\d|\b)/i.test(title))) {
        seasons = extractSeasonsFromTitle(title);
    }
    var chips = '';
    var s = formatNumberRanges(seasons);
    if (s.count) chips += mediaChip((s.count > 1 ? 'Сезоны ' : 'Сезон ') + s.text, 'search-result-media-series');
    if (isTv || s.count) {
        var ep = parseEpisodeRangeFromTitle(title);
        if (ep) {
            var label = ep.from === ep.to ? 'Серия ' + ep.from : 'Серии ' + ep.from + '–' + ep.to;
            if (ep.total > ep.to) label += ' из ' + ep.total;
            chips += mediaChip(label, 'search-result-media-series');
        }
    }
    return chips;
}

function buildMediaRow(result) {
    var media = result.media;
    var chips = '';

    chips += buildSeriesChips(result);

    var label = qualityLabel(result.quality || 0);
    if (label) chips += mediaChip(label, 'search-result-media-tag');
    if (result.videotype === 'hdr') chips += mediaChip('HDR', 'search-result-media-tag');

    if (media) {
        if (media.w && media.h) chips += mediaChip(media.w + '×' + media.h);
        if (media.vcodec) chips += mediaChip(FFPROBE_VIDEO_NAMES[media.vcodec] || media.vcodec.toUpperCase());

        var bitrate = formatBitrate(media.bitrate);
        if (bitrate) chips += mediaChip(bitrate);
        if (media.layout) chips += mediaChip(media.layout);

        for (var i = 0; i < media.audio.length; i++) {
            var track = media.audio[i];
            var name = (track.lang ? track.lang.toUpperCase() : '');
            if (track.title) name += (name ? ' · ' : '') + track.title;
            if (name) chips += mediaChip(name, '', 'fi-rr-headphones');
        }
        if (media.moreAudio > 0) chips += mediaChip('+' + media.moreAudio, '', 'fi-rr-headphones');

        if (media.subs.length) {
            chips += mediaChip(media.subs.join(', ').toUpperCase(), '', 'fi-rr-subtitles');
        }
    }

    if (!chips) return '';
    return '<div class="search-result-media-row">' + chips + '</div>';
}

/**
 * Раздача в выдаче — по макету «Список раздач» в Figma, за образец взята Lampa.
 *
 * Слева три строки: название (с меткой «Выбирали …»), строка текста «трекер ·
 * год (дата раздачи) · тип / качество» и чипы файла (buildMediaRow). Справа —
 * колонка «стоит ли качать»: размер, под ним сиды и пиры. Колонкой, а не
 * чипами в строке: раздачи сравниваются взглядом сверху вниз.
 *
 * Ряда озвучек (info.voices: «Дубляж», «HDRezka») больше нет: дорожки с
 * языком и названием есть в чипах ffprobe, перевод обычно указан и в названии
 * раздачи, а выбрать по нему можно фильтром «Озвучка».
 */
function buildSearchResultMarkup(result, index) {
    var hash = extractHashFromMagnet(result.magnet);
    var trackerDisplay = result.tracker || 'Unknown';
    var pickedAt = SearchPicks.pickedAt(hash);
    var dot = '<span class="search-result-dot">·</span>';

    return '<div class="search-result-item' + (pickedAt ? ' search-result-picked' : '') + '" data-index="' + index + '">' +
        '<div class="search-result-info">' +
        '<div class="search-result-title">' + (pickedAt ? buildPickedBadge(pickedAt) : '') + escapeHtml(result.title || 'Без названия') + '</div>' +
        '<div class="search-result-meta">' +
        '<span class="search-result-meta-tracker">' + escapeHtml(trackerDisplay) + '</span>' + dot +
        '<span class="search-result-meta-year">' + (result.released || 'N/A') + ' (' + (result.createTime ? new Date(result.createTime).toLocaleDateString() : 'N/A') + ')</span>' + dot +
        '<span class="search-result-meta-type">' + ((result.types && result.types.indexOf('tv') !== -1) ? 'Сериал' : 'Фильм') + ' / ' + (result.quality || 'N/A') + 'p</span>' +
        '</div>' +
        buildMediaRow(result) +
        '</div>' +
        '<div class="search-result-stats">' +
        '<div class="search-result-size">' + escapeHtml(result.sizeName || formatBytes(result.size)) + '</div>' +
        '<div class="search-result-peers">' +
        '<span class="search-result-sid"><i class="fi fi-rr-arrow-small-up"></i>' + (result.sid !== undefined ? result.sid : 0) + '</span>' +
        '<span class="search-result-pir"><i class="fi fi-rr-arrow-small-down"></i>' + (result.pir !== undefined ? result.pir : 0) + '</span>' +
        '</div>' +
        '</div>' +
        '<button class="search-result-play" data-hash="' + hash + '" data-magnet="' + escapeAttr(result.magnet) + '" data-index="' + index + '" ' + (!hash ? 'disabled' : '') + '>' + (hash ? '▶' : '❌ Нет hash') + '</button>' +
        '</div>';
}

// ==================== ОКОННАЯ ВИДИМОСТЬ СПИСКА РЕЗУЛЬТАТОВ ====================

/**
 * Элементы списка результатов, которые дальше SEARCH_VISIBILITY_WINDOW_ROWS
 * высот карточки от вьюпорта, получают класс search-offscreen
 * (visibility: hidden в styles.css) и перестают отрисовываться. По мере
 * приближения класс снимается, с уходящей стороны — ставится, поэтому
 * «живыми» всегда остаются только видимые карточки плюс запас.
 *
 * Тот же приём, что у рядов каталога (OFFSCREEN_CLASS в catalog.js), и по тем
 * же причинам: visibility, а не display: none — бокс остаётся на месте,
 * значит высота списка и позиция скролла не меняются, IntersectionObserver
 * продолжает видеть элемент (у display:none прямоугольник нулевой, и класс
 * уже никогда бы не сняли), а offsetParent не null — то есть VISIBLE()
 * в control.js по-прежнему пускает на скрытую карточку фокус.
 *
 * Ошибка в безопасную сторону: карточки создаются видимыми, гасит их только
 * колбэк наблюдателя. Нет IntersectionObserver (или он молчит) — потеряем
 * оптимизацию, но не покажем пустой список.
 */
var SEARCH_OFFSCREEN_CLASS = 'search-offscreen';
var SEARCH_VISIBILITY_WINDOW_ROWS = 5;
var SEARCH_VISIBILITY_FALLBACK_MARGIN_PX = 700;
var searchVisibilityObserver = null;

function createSearchVisibilityObserver(container, marginPx) {
    return new IntersectionObserver(function (entries) {
        for (var i = 0; i < entries.length; i++) {
            // Нулевая высота — оверлей поиска скрыт (display:none) или список
            // очищен. Наблюдатель честно рапортует «не пересекается», но гасить
            // по такому сообщению нельзя: вернёмся к результатам и увидим
            // пустой экран до следующего пересчёта.
            if (!entries[i].boundingClientRect.height) continue;
            if (entries[i].isIntersecting) entries[i].target.classList.remove(SEARCH_OFFSCREEN_CLASS);
            else entries[i].target.classList.add(SEARCH_OFFSCREEN_CLASS);
        }
    }, {
        root: container,
        rootMargin: marginPx + 'px 0px',   // запас только по вертикали
        threshold: 0
    });
}

/** Берёт под наблюдение карточки, которых наблюдатель ещё не видел */
function observeSearchResultItems(container) {
    if (!container || !('IntersectionObserver' in window)) return;
    var items = container.querySelectorAll('.search-result-item');
    if (!items.length) return;

    if (!searchVisibilityObserver) {
        // rootMargin у наблюдателя потом не поменять, поэтому запас считаем
        // один раз — по уже лежащей в DOM карточке
        var h = items[0].offsetHeight;
        var margin = h ? Math.round(h * SEARCH_VISIBILITY_WINDOW_ROWS)
            : SEARCH_VISIBILITY_FALLBACK_MARGIN_PX;
        searchVisibilityObserver = createSearchVisibilityObserver(container, margin);
    }

    for (var i = 0; i < items.length; i++) {
        if (items[i].dataset.visObserved === '1') continue;
        items[i].dataset.visObserved = '1';
        searchVisibilityObserver.observe(items[i]);
    }
}

/**
 * Список пересобирается или очищается: старые карточки отсоединяются от DOM,
 * а наблюдатель держал бы их ссылками. Новый создаст observeSearchResultItems.
 */
function resetSearchVisibilityWindow() {
    if (!searchVisibilityObserver) return;
    searchVisibilityObserver.disconnect();
    searchVisibilityObserver = null;
}

/**
 * Снимает погашение немедленно. Нужно потому, что колбэк наблюдателя приходит
 * через кадр-два после сдвига скролла, а карточка под фокусом обязана быть
 * видимой сразу. Зовёт focusEl() из control.js. Рассинхрон самоисправляется:
 * наблюдатель всё равно пришлёт своё состояние.
 */
function revealSearchResultItem(el) {
    if (!el || !el.classList) return;
    el.classList.remove(SEARCH_OFFSCREEN_CLASS);
}
window.revealSearchResultItem = revealSearchResultItem;

// ==================== ВЫБРАННЫЕ РАЗДАЧИ ====================

/**
 * Раздачи, которые запускали из выдачи поиска, — метка «Выбирали» и место в
 * начале списка при следующем поиске, что бы ни стояло в фильтрах и
 * сортировке. Ищут обычно тот же фильм заново (вернулись досмотреть, следующая
 * серия), и листать сотню раздач в поисках той самой незачем.
 *
 * Ключ — хэш раздачи: он одинаков у неё на любом трекере и в любой выдаче, а
 * к фильму его привязывать не нужно — чужому фильму этот хэш не попадётся.
 * Запись живёт 30 дней от последнего выбора; старше — удаляется при открытии
 * базы. Хэши держим ещё и в памяти: выдача сортируется синхронно, ждать
 * IndexedDB там нечего.
 */
var SearchPicks = (function () {
    var DB_NAME = 'SearchPicksDB';
    var STORE_NAME = 'picks';
    var TTL_MS = 30 * 24 * 60 * 60 * 1000;

    var picks = {};          // hash -> время выбора
    var loaded = false;
    var dbPromise = null;

    function openDB() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise(function (resolve, reject) {
            if (!window.indexedDB) { reject(new Error('IndexedDB недоступна')); return; }
            var req = indexedDB.open(DB_NAME, 1);
            req.onupgradeneeded = function (e) {
                var db = e.target.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME, { keyPath: 'hash' }).createIndex('pickedAt', 'pickedAt', { unique: false });
                }
            };
            req.onsuccess = function (e) { resolve(e.target.result); };
            req.onerror = function () { dbPromise = null; reject(req.error); };
        });
        return dbPromise;
    }

    /** Чтение всех записей с уборкой просроченных — одной транзакцией, курсором */
    function load() {
        return openDB().then(function (db) {
            return new Promise(function (resolve) {
                var border = Date.now() - TTL_MS;
                var tx = db.transaction(STORE_NAME, 'readwrite');
                tx.objectStore(STORE_NAME).openCursor().onsuccess = function (e) {
                    var cursor = e.target.result;
                    if (!cursor) return;
                    var rec = cursor.value;
                    if (!rec || !(rec.pickedAt > border)) cursor['delete']();
                    else picks[rec.hash] = rec.pickedAt;
                    cursor['continue']();
                };
                tx.oncomplete = tx.onerror = tx.onabort = function () { resolve(); };
            });
        })['catch'](function (e) {
            console.warn('⚠️ SearchPicksDB: выбранные раздачи не загружены:', e);
        }).then(function () { loaded = true; });
    }

    function pickedAt(hash) {
        if (!hash) return 0;
        var t = picks[String(hash).toLowerCase()];
        return t && t > Date.now() - TTL_MS ? t : 0;
    }

    function add(hash, result) {
        if (!hash) return;
        var h = String(hash).toLowerCase();
        var now = Date.now();
        picks[h] = now;
        var ctx = AppState.pendingDetailItem;
        var rec = {
            hash: h,
            pickedAt: now,
            title: (result && result.title) || '',
            tracker: (result && result.tracker) || '',
            // Из карточки фильма — для чего выбирали; на будущее, метке не нужно
            tmdbId: ctx && ctx.id ? String(ctx.id) : null,
            mediaType: ctx && ctx.media_type ? ctx.media_type : null
        };
        openDB().then(function (db) {
            db.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).put(rec);
        })['catch'](function (e) { console.warn('⚠️ SearchPicksDB: запись не сохранена:', e); });
    }

    return {
        ready: load(),
        isLoaded: function () { return loaded; },
        pickedAt: pickedAt,
        add: add
    };
})();
window.SearchPicks = SearchPicks;

/**
 * Раздача из списка «Лучшие» — на сервер, с контекстом карточки. Поиска здесь нет,
 * поэтому карточку подставляем на время добавления: addTorrentToServer берёт из
 * неё название, а в pendingDetailItem могла остаться другая, от прошлого поиска.
 * @returns {Promise<?Object>} раздача; null — не добавилась (ошибку показали)
 */
async function addBestPickToServer(item, row, poster) {
    var hash = extractHashFromMagnet(row.magnet);
    if (!hash) return null;
    var pending = AppState.pendingDetailItem;
    var mediaType = item.media_type || AppState.mediaType || 'movie';
    AppState.pendingDetailItem = item;
    AppState.isCatalogSerials = false;
    SearchPicks.add(hash, row);
    var added;
    try {
        added = await addTorrentToServer(row.magnet, hash, row, { poster: poster, tmdbId: item.id, mediaType: mediaType });
    } finally {
        AppState.pendingDetailItem = pending;
    }
    if (!added) return null;
    if (added === true) {
        await refreshTorrentsList();
        added = AppState.torrents.find(function (t) { return (t.hash || '').toLowerCase() === hash; }) ||
            { hash: hash, title: item.title || item.name || row.title };
    }
    added.poster = added.poster || poster;
    added.tmdbId = added.tmdbId || item.id;
    added.media_type = added.media_type || mediaType;
    return added;
}
window.addBestPickToServer = addBestPickToServer;

function searchResultHash(result) {
    if (!result) return null;
    if (result._hash === undefined) result._hash = extractHashFromMagnet(result.magnet) || null;
    return result._hash;
}

/**
 * Выбранные раздачи — в начало filteredResults, свежий выбор первым. Берутся
 * из всей выдачи (searchResults), а не из отфильтрованной: фильтр «4K» не
 * должен прятать раздачу, которую уже смотрели в 1080p. Порядок остальных не
 * трогаем — его задала сортировка.
 */
function pinPickedSearchResults() {
    if (!searchResults.length) return;
    var pinned = [];
    for (var i = 0; i < searchResults.length; i++) {
        var t = SearchPicks.pickedAt(searchResultHash(searchResults[i]));
        if (t) pinned.push({ r: searchResults[i], t: t });
    }
    if (!pinned.length) return;
    pinned.sort(function (a, b) { return b.t - a.t; });
    // Сравниваем по хэшу, а не по ссылке: выдача из воркера
    // (torrents-worker-patch.js) — копии объектов searchResults
    var head = [], seen = {};
    for (var j = 0; j < pinned.length; j++) {
        var h = searchResultHash(pinned[j].r);
        if (seen[h]) continue;   // одна раздача с двух трекеров — один раз
        seen[h] = true;
        head.push(pinned[j].r);
    }
    var rest = filteredResults.filter(function (r) { return !seen[searchResultHash(r)]; });
    filteredResults = head.concat(rest);
}

/** Метка «Выбирали …» с датой: по ней видно, давно ли это было */
function buildPickedBadge(t) {
    var d = new Date(t);
    var label = d.getDate() + ' ' + ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'][d.getMonth()];
    return '<span class="search-result-picked-badge"><i class="fi fi-rr-check"></i>Выбирали ' + label + '</span>';
}

// Выдача успела прийти раньше, чем прочиталась база (первый поиск сразу после
// запуска) — пересортировываем, если в ней есть выбранные
SearchPicks.ready.then(function () {
    if (!searchResults.length || AppState.currentScreen !== 'search') return;
    for (var i = 0; i < searchResults.length; i++) {
        if (SearchPicks.pickedAt(searchResultHash(searchResults[i]))) { applyFiltersAndSort(); return; }
    }
});

// Render result cards in frames. Large tracker responses no longer monopolise the UI thread.
function renderSearchResults() {
    var searchResultsDiv = getEl('search-results');
    if (!searchResultsDiv) return;
    var renderId = (searchResultsDiv._renderId || 0) + 1;
    searchResultsDiv._renderId = renderId;
    // Прежние карточки сейчас уедут из DOM вместе с innerHTML
    resetSearchVisibilityWindow();
    // В том числе сетка глобального поиска, если выдачу Jacred открыли поверх
    // неё: её постеры иначе остались бы висеть под наблюдателем
    releaseGlobalPosters();
    // Здесь, а не в applyFiltersAndSort: у той две версии (воркер и запасная
    // в главном потоке), а рисуют обе через эту функцию
    pinPickedSearchResults();

    if (filteredResults.length === 0) {
        searchResultsDiv.innerHTML = '<div class="filter-stats">Всего найдено: <span>' + searchResults.length + '</span></div><div class="search-result-empty">' + (currentSearchQuery ? 'Нет результатов по фильтрам для "' + escapeHtml(currentSearchQuery) + '"' : 'Введите запрос для поиска') + '</div>';
        return;
    }

    // Вся выдача — в одной обёртке: её, а не сам список, сдвигает прокрутка
    // переходом transform (FLIP, flipContentFor в control.js). Строка «Показано»
    // — внутри, иначе она стояла бы на месте, пока список едет под ней
    searchResultsDiv.innerHTML = '<div class="search-results-body"><div class="filter-stats search-results-stats">' +
        '<span class="search-results-heading">Раздачи</span>' +
        'Показано <span>' + filteredResults.length + '</span> из <span>' + searchResults.length + '</span></div></div>';
    var resultsBody = searchResultsDiv.firstChild;
    searchResultsDiv.onclick = function (event) {
        var playBtn = event.target.closest('.search-result-play');
        if (playBtn && !playBtn.disabled) {
            event.stopPropagation();
            var hash = playBtn.dataset.hash;
            var index = parseInt(playBtn.dataset.index, 10);
            var sourceResult = !isNaN(index) ? filteredResults[index] : null;
            var searchResult = sourceResult;
            if (sourceResult && window.pendingCatalogPoster) {
                searchResult = {};
                for (var key in sourceResult) {
                    if (sourceResult.hasOwnProperty(key)) searchResult[key] = sourceResult[key];
                }
                searchResult.poster = window.pendingCatalogPoster;
            }
            if (hash) {
                // Запуск из результатов поиска — во всех режимах одинаково:
                // по этому флагу «назад» из деталей и плеера возвращает в поиск,
                // а не на «Мои торренты» (app.js: restoreFocusAfterNavigation)
                AppState.playFromHash = true;
                AppState.lastSearchResultHash = hash;
                // Метку ставим сразу, но список не пересортировываем: вернувшись
                // из плеера, человек продолжает с того же места (focusLastSearchResult)
                SearchPicks.add(hash, sourceResult);
                var pickedItem = playBtn.closest('.search-result-item');
                if (pickedItem && !pickedItem.classList.contains('search-result-picked')) {
                    pickedItem.classList.add('search-result-picked');
                    var titleEl = pickedItem.querySelector('.search-result-title');
                    if (titleEl) titleEl.insertAdjacentHTML('afterbegin', buildPickedBadge(Date.now()));
                }
                playFromHash(hash, playBtn.dataset.magnet, searchResult);
            }
            return;
        }
        var item = event.target.closest('.search-result-item');
        if (item) {
            var button = item.querySelector('.search-result-play');
            if (button && !button.disabled) button.click();
        }
    };
    // ПКМ на ПК — окно серий раздачи, как долгое OK с пульта (episode-picker.js).
    // Долгое касание на Android тоже шлёт contextmenu — окно тогда откроет
    // таймер удержания там же. Дальше событие не пускаем в обоих случаях: на
    // document contextmenu — это «Назад» (setupMouseControls, control.js), и он
    // закрыл бы поиск
    searchResultsDiv.oncontextmenu = function (event) {
        var item = event.target.closest('.search-result-item');
        if (!item || !window.EpisodePicker) return;
        event.preventDefault();
        event.stopPropagation();
        // Долгое касание: окно откроет таймер удержания (episode-picker.js)
        if (EpisodePicker.isTouchHolding() || EpisodePicker.isOpen()) return;
        if (typeof focusEl === 'function') focusEl(item);
        EpisodePicker.openFor(item);
    };

    var index = 0;
    // Первая порция — сразу, в ближайший кадр: 15 раздач с запасом покрывают
    // экран (на 1080p их видно около девяти). Хвост — такими же порциями, но
    // в простой (requestIdleCallback). Раньше весь список шёл по 30 на кадр
    // подряд: на полутора сотнях раздач это пять-шесть задач по 175–270 мс в
    // первые две секунды (Chrome 66, замер при CPU x4) — ровно тогда, когда
    // человек начинает листать выдачу, и нажатия ждали за ними в очереди.
    // Порция в 15 вдвое короче, а простой браузер находит между нажатиями.
    var FIRST_CHUNK_SIZE = 15;
    var CHUNK_SIZE = 15;

    function scheduleNextChunk() {
        if (typeof window.requestIdleCallback === 'function') {
            // timeout — чтобы хвост дорисовался и при непрерывной анимации
            window.requestIdleCallback(function () { renderChunk(); }, { timeout: 400 });
        } else {
            setTimeout(renderChunk, 16);
        }
    }

    function renderChunk() {
        if (searchResultsDiv._renderId !== renderId) return;

        /* Человек ведёт фокус — хвост списка не дорисовываем.
         *
         * Тот же приём, что у обрезки чанков каталога (trimGridChunks в
         * catalog.js): пока идёт серия нажатий, кадр должен принадлежать
         * навигации, а не вставке карточек, которых на экране всё равно ещё
         * нет. На WebView 66 вставка тридцати карточек с пересчётом раскладки
         * растущего списка занимает кадр целиком, и нажатия копятся в очереди —
         * отсюда и ощущение, что до конца отрисовки навигации нет. На короткой
         * выдаче кадров мало и заметить нечего, на полусотне и больше — видно.
         *
         * Совсем мелко не дробим: раскладка пересчитывается на каждую вставку,
         * и 250 карточек по 4 штуки за кадр обошлись вдвое дороже, чем по 30
         * (проверено моделью). 15 в простой — компромисс, см. CHUNK_SIZE.
         * Главный размен здесь — уступать кадры вводу. */
        if (window.navHold) { setTimeout(renderChunk, 120); return; }

        var html = '';
        var end = Math.min(index + (index === 0 ? FIRST_CHUNK_SIZE : CHUNK_SIZE), filteredResults.length);
        for (; index < end; index++) html += buildSearchResultMarkup(filteredResults[index], index);
        resultsBody.insertAdjacentHTML('beforeend', html);
        // Карточки приходят пачками, значит и наблюдателю их отдаём пачками
        observeSearchResultItems(searchResultsDiv);
        // Навигация держится на поколении DOM: и список фокусируемых, и выдача
        // для стрелок (getSearchResults в control.js). Без этого свежая пачка
        // не попала бы в навигацию.
        if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
        if (index < filteredResults.length) scheduleNextChunk();
    }
    requestAnimationFrame(renderChunk);
}

function extractHashFromMagnet(magnet) {
    if (!magnet) return null;
    var match = magnet.match(/xt=urn:btih:([a-fA-F0-9]{40})/i);
    if (match && match[1]) return match[1].toLowerCase();
    var altMatch = magnet.match(/[a-fA-F0-9]{40}/);
    if (altMatch) return altMatch[0].toLowerCase();
    return null;
}

function getCurrentSearchMode() {
    var modeSelect = getEl('torrent-movie'); if (modeSelect) currentSearchMode = modeSelect.value; return currentSearchMode;
}

async function searchTMDB(query) {
    if (!query || !query.trim()) { alert('Введите поисковый запрос'); return; }
    if (tmdbSearchController) tmdbSearchController.abort();
    tmdbSearchController = new AbortController();
    var controller = tmdbSearchController;
    var searchSequence = ++tmdbSearchSequence;
    showLoading('Поиск в TMDB...');
    try {
        var encodedQuery = encodeURIComponent(query.trim());
        var allResults = null;
        var interpreted = null;
        // «Фильмы про гонки» — сначала модуль поиска по смыслу (smart-search).
        // Он отвечает smart: false, если это похоже на название, — тогда
        // ищем по названию, как всегда
        var smart = await fetchSmartSearch(encodedQuery, controller.signal);
        if (searchSequence !== tmdbSearchSequence) return;
        if (smart) {
            allResults = smart.results;
            interpreted = smart.interpreted;
        } else {
            // Варианты с «ё»/«е» — параллельно с основным запросом (yoVariants)
            var variants = yoVariants(query.trim());
            var variantsPromise = Promise.all(variants.map(function (v) {
                return searchTMDBByTitle(encodeURIComponent(v), controller.signal)['catch'](function (e) {
                    if (e && e.name === 'AbortError') throw e;
                    return null;
                });
            }));
            allResults = await searchTMDBByTitle(encodedQuery, controller.signal);
            var variantResults = await variantsPromise;
            if (searchSequence !== tmdbSearchSequence) return;
            allResults = mergeYoResults(allResults, variantResults, query);
        }
        for (var ri = 0; ri < allResults.length; ri++) allResults[ri].searchQuery = query;
        globalSearchResults = allResults; globalSearchInterpreted = interpreted; currentSearchQuery = query;
        // Запись поиска в стеке переходов помнит, что это выдача TMDB и по
        // какому запросу, — чтобы вернуть её, если её подменят раздачами
        if (window.Nav) { var navSearch = Nav.top(); if (navSearch && navSearch.screen === 'search') { navSearch.data.tmdb = true; navSearch.data.query = query; navSearch.data.label = query; } }
        showGlobalSearchResults();
    } catch (error) {
        if (!error || error.name !== 'AbortError') {
            console.error('Ошибка поиска в TMDB:', error);
            alert('Ошибка при поиске: ' + error.message);
        }
    } finally {
        if (searchSequence === tmdbSearchSequence) hideLoading();
    }
}

/**
 * Поиск по названию: фильмы и сериалы одним запросом — оба похода в TMDB и
 * склейку делает сервер (/api/tmdb/search/all), он же сортирует. Маршрута нет
 * (404) — старый серверный бинарник, а js пришёл с зеркала свежий: двумя
 * запросами, как раньше.
 */
async function searchTMDBByTitle(encodedQuery, signal) {
    var combined = await fetch('/api/tmdb/search/all?query=' + encodedQuery, { signal: signal });
    if (combined.ok) {
        var combinedData = await combined.json();
        if (combinedData && Array.isArray(combinedData.results)) return combinedData.results;
    }
    if (combined.status === 404) return await searchTMDBLegacy(encodedQuery, signal);
    throw new Error('TMDB: HTTP ' + combined.status);
}

// «е» и «ё». TMDB их не уравнивает: «Плейлист волонтёра» находился, а
// «Плейлист волонтера» — нет. Какая из «е» в запросе на самом деле «ё», не
// угадать, поэтому пробуем по одной: каждая «е» по очереди → «ё» (в одном
// названии «ё» обычно одна). Запрос с «ё» — ещё и целиком через «е»: название
// могли записать без неё. Запросов не больше YO_MAX_VARIANTS.
var YO_MAX_VARIANTS = 4;

function yoVariants(query) {
    var out = [];
    // «ё» человек уже поставил сам — остальные «е» не перебираем
    if (/[ёЁ]/.test(query)) return [query.replace(/ё/g, 'е').replace(/Ё/g, 'Е')];
    for (var i = 0; i < query.length && out.length < YO_MAX_VARIANTS; i++) {
        var ch = query.charAt(i);
        if (ch === 'е' || ch === 'Е') out.push(query.slice(0, i) + (ch === 'е' ? 'ё' : 'Ё') + query.slice(i + 1));
    }
    return out;
}

/** Для сравнения: регистр и «ё» не важны, знаки препинания — пробелы */
function yoFold(s) {
    return String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^0-9a-zа-я]+/g, ' ').trim();
}

/** Все слова запроса есть в названии (русском или оригинальном), без учёта «ё» */
function yoTitleMatches(item, words) {
    var hay = ' ' + yoFold([item.title, item.name, item.original_title, item.original_name].join(' ')) + ' ';
    for (var i = 0; i < words.length; i++) {
        if (hay.indexOf(' ' + words[i]) === -1) return false;
    }
    return true;
}

/**
 * Основная выдача + то, что нашли варианты с «ё»/«е». Из вариантов берём только
 * совпавшее с запросом по названию (без учёта «ё») — остальное там шум — и
 * ставим в начало: это то, что человек и искал. Повторы (тот же id и тип) — нет.
 */
function mergeYoResults(main, variantLists, query) {
    var words = yoFold(query).split(' ').filter(Boolean);
    var seen = {};
    var key = function (r) { return (r.media_type || '') + ':' + r.id; };
    (main || []).forEach(function (r) { seen[key(r)] = true; });
    var extra = [];
    (variantLists || []).forEach(function (list) {
        (list || []).forEach(function (r) {
            var k = key(r);
            if (seen[k] || !words.length || !yoTitleMatches(r, words)) return;
            seen[k] = true;
            extra.push(r);
        });
    });
    return extra.concat(main || []);
}

// Модуля smart-search на сервере нет (ответил 404) — до перезагрузки
// страницы его больше не спрашиваем
var smartSearchModuleMissing = false;

/**
 * Поиск по смыслу через модуль сервера smart-search (/api/smart-search).
 * { results, interpreted } — модуль понял запрос («фильмы про гонки»);
 * null — не понял, модуля нет или он не ответил: искать по названию.
 * Ошибку модуля наружу не пускаем — поиск по названию должен работать всегда.
 */
async function fetchSmartSearch(encodedQuery, signal) {
    if (smartSearchModuleMissing) return null;
    try {
        var res = await fetch('/api/smart-search?query=' + encodedQuery, { signal: signal });
        if (res.status === 404) { smartSearchModuleMissing = true; return null; }
        if (!res.ok) return null;
        var data = await res.json();
        if (!data || !data.smart || !Array.isArray(data.results)) return null;
        var chips = data.interpreted && Array.isArray(data.interpreted.chips) ? data.interpreted.chips : [];
        return { results: data.results, interpreted: chips.length ? { chips: chips } : null };
    } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        return null;
    }
}

/**
 * Прежний путь глобального поиска — для старого сервера без
 * /api/tmdb/search/all: два запроса и склейка на клиенте.
 */
async function searchTMDBLegacy(encodedQuery, signal) {
    var responses = await Promise.all([
        fetch('/api/tmdb/search?query=' + encodedQuery + '&type=movie&year=', { signal: signal }),
        fetch('/api/tmdb/search?query=' + encodedQuery + '&type=tv&year=', { signal: signal })
    ]);
    var all = [];
    if (responses[0] && responses[0].ok) {
        var moviesData = await responses[0].json();
        if (moviesData.results) moviesData.results.forEach(function (item) { all.push({ id: item.id, media_type: 'movie', title: item.title, name: item.title, release_date: item.release_date, vote_average: item.vote_average, vote_count: item.vote_count, overview: item.overview, poster_path: item.poster_path, backdrop_path: item.backdrop_path }); });
    }
    if (responses[1] && responses[1].ok) {
        var tvData = await responses[1].json();
        if (tvData.results) tvData.results.forEach(function (item) { all.push({ id: item.id, media_type: 'tv', title: item.name, name: item.name, first_air_date: item.first_air_date, vote_average: item.vote_average, vote_count: item.vote_count, overview: item.overview, poster_path: item.poster_path, backdrop_path: item.backdrop_path }); });
    }
    all.sort(function (a, b) { return (b.vote_average || 0) - (a.vote_average || 0) || (b.vote_count || 0) - (a.vote_count || 0); });
    return all;
}

function getRatingColor(rating) { if (rating >= 8) return '#4caf50'; if (rating >= 6) return '#ffc107'; if (rating >= 4) return '#ff9800'; return '#f44336'; }

function showGlobalSearchResults() { updateGlobalYearOptions(); renderFilteredGlobalResults(getFilteredGlobalResults()); }

/**
 * Вернуть выдачу TMDB, если её подменили.
 *
 * «Поиск торрентов» из карточки открывает тот же оверлей и кладёт в него
 * раздачи, а при закрытии и вовсе чистит список. Сами результаты TMDB при этом
 * целы (globalSearchResults), поэтому «назад» к ним перерисовывает их из
 * памяти — без повторного запроса. entry — запись 'search' стека (nav.js).
 */
function restoreSearchEntry(entry) {
    var d = entry && entry.data;
    if (!d || !d.tmdb || !globalSearchResults.length) return false;
    if (document.querySelector('#search-results .global-search-card')) return false;
    setSearchLocked(false);
    if (typeof window.clearCatalogSearchContext === 'function') window.clearCatalogSearchContext();
    var modeSelect = getEl('torrent-movie'); if (modeSelect) modeSelect.value = 'globalsearch';
    currentSearchMode = 'globalsearch';
    var searchInput = getEl('search-query'); if (searchInput && d.query) searchInput.value = d.query;
    if (d.query) currentSearchQuery = d.query;
    showGlobalSearchResults();
    return true;
}
window.restoreSearchEntry = restoreSearchEntry;

/* Наблюдатель ленивых постеров глобального поиска.
 *
 * Держим ссылку, потому что его надо ОТКЛЮЧАТЬ. Раньше он был локальной
 * переменной: каждая перерисовка выдачи (смена запроса, переключение фильтра
 * «Фильмы/Сериалы») заводила новый, а старый оставался жив и продолжал
 * наблюдать за сорока уже выброшенными из DOM картинками. Отпустить их сборщик
 * не мог, а это до сорока декодированных постеров 342×513 — десятки мегабайт,
 * которые на телевизоре никуда не девались и давили на память ровно тогда,
 * когда следом открывался тяжёлый список выдачи Jacred.
 */
var globalPosterObserver = null;

function releaseGlobalPosters() {
    if (!globalPosterObserver) return;
    try { globalPosterObserver.disconnect(); } catch (e) { }
    globalPosterObserver = null;
}
window.releaseGlobalPosters = releaseGlobalPosters;

function renderFilteredGlobalResults(results) {
    var searchResultsDiv = getEl('search-results');
    var searchOverlay = getEl('search-overlay');
    if (!searchResultsDiv) return;
    if (searchOverlay) searchOverlay.classList.remove('hidden');
    // Прежняя сетка сейчас уедет из DOM — снимаем с неё наблюдателя
    releaseGlobalPosters();

    if (results.length === 0) {
        var emptyText = !currentSearchQuery ? 'Введите запрос для поиска'
            : globalSearchResults.length ? 'Нет результатов по фильтрам для "' + escapeHtml(currentSearchQuery) + '"'
                : 'Ничего не найдено для "' + escapeHtml(currentSearchQuery) + '" в TMDB';
        searchResultsDiv.innerHTML = '<div class="filter-stats">Всего найдено: <span>' + globalSearchResults.length + '</span></div><div class="search-result-empty">' + emptyText + '</div>';
        return;
    }

    // Ограничиваем рендер, чтобы не вешать DOM на слабых ТВ
    var limit = Math.min(results.length, 40);
    resetSearchVisibilityWindow();   // тут своя сетка карточек, списка больше нет
    searchResultsDiv.innerHTML = ''; // Очищаем безопасно

    // Обёртка выдачи — её сдвигает прокрутка переходом transform (FLIP,
    // flipContentFor в control.js); строка «Найдено» — внутри, вместе с сеткой
    var resultsBody = document.createElement('div');
    resultsBody.className = 'search-results-body';
    searchResultsDiv.appendChild(resultsBody);

    var statsDiv = document.createElement('div');
    statsDiv.className = 'filter-stats';
    // Поиск по смыслу — показываем, что поняли: «По смыслу: гонки · фильмы»
    var interpretedHtml = globalSearchInterpreted ? 'По смыслу: <span>' + escapeHtml(globalSearchInterpreted.chips.join(' · ')) + '</span> · ' : '';
    statsDiv.innerHTML = interpretedHtml + 'Найдено в TMDB: <span>' + results.length + '</span>' + (results.length > limit ? ' (показано ' + limit + ')' : '');
    resultsBody.appendChild(statsDiv);

    /* Сетка и карточки — те же, что у сетки каталога.
     *
     * Раньше выдача собиралась своими карточками на инлайн-стилях (синяя
     * рамка, свой бейдж оценки, подпись «Фильм · год» под постером) в сетке,
     * зашитой на 5 колонок. От каталога она отличалась и видом, и тем, что
     * настройки «Внешнего вида» её не касались: размер карточек, число
     * колонок, рейтинги и год. А стрелки вверх-вниз при этом считали колонки
     * по каталогу (getColumns в control.js) — выбрали 6 колонок, и навигация
     * по поиску шагала мимо.
     *
     * Теперь карточку собирает общий createCardElement (catalog.js), у сетки
     * те же правила, что у #catalog-grid (styles.css и ui-customizer.js), а
     * постер ставит updatePosterDOM: размер — из настроек, проявление — через
     * общую очередь, при ошибке — следующее зеркало.
     *
     * Класс global-search-card оставлен: по нему выдачу находит навигация
     * пульта (control.js). */
    var grid = document.createElement('div');
    grid.className = 'global-search-grid';

    var fragment = document.createDocumentFragment();

    // Год, оценка и тип — строкой под названием, как у сетки каталога
    // (appendCatalogCardSub в catalog.js); тип — только если в выдаче есть и
    // фильмы, и сериалы
    var hasTv = false, hasMovie = false;
    for (var mi = 0; mi < limit; mi++) {
        if (results[mi].media_type === 'tv') hasTv = true; else hasMovie = true;
    }
    var mixedTypes = hasTv && hasMovie;

    for (var idx = 0; idx < limit; idx++) {
        var result = results[idx];
        var title = result.title || result.name || 'Без названия';
        var date = String(result.release_date || result.first_air_date || '');
        var year = /^\d{4}/.test(date) ? date.substring(0, 4) : '';
        var mt = result.media_type === 'tv' ? 'tv' : 'movie';
        // Как у карточки каталога: одна цифра после запятой, целые — без неё
        var rating = result.vote_average ? Math.round(result.vote_average * 10) / 10 : null;

        var card = createCardElement({
            className: 'global-search-card',
            dataset: {
                tmdbId: result.id,
                mediaType: mt,
                title: title,
                rating: rating || '',
                posterPath: result.poster_path || ''
            },
            title: title.substring(0, 60) + (title.length > 60 ? '...' : ''),
            ratingText: rating || '',
            ratingColor: rating ? getRatingColor(rating) : '',
            metaType: mt === 'tv' ? 'Сериал' : 'Фильм',
            metaBadge: year
        });

        if (typeof window.appendCatalogCardSub === 'function') {
            window.appendCatalogCardSub(card, year, rating || '', mt, mixedTypes);
        }

        if (!result.poster_path) {
            // Скелет-загрузка без постера так и мигал бы вечно — меняем на
            // заглушку. Не через updatePosterDOM: тот переписывает весь блок
            // постера целиком.
            var ph = card.querySelector('.no-poster');
            if (ph) {
                ph.classList.remove('catalog-poster-loading');
                ph.textContent = 'Нет постера';
            }
        }
        fragment.appendChild(card);
    }

    grid.appendChild(fragment);
    resultsBody.appendChild(grid);

    // Навигация пультом держится на поколении DOM: без этого свежая сетка
    // карточек не попала бы ни в список фокусируемых, ни в getSearchResults
    if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
    // Колонки теперь задаёт тот же CSS, что у каталога, — пусть навигация
    // перечитает их с экрана, а не держит прежнее число
    if (typeof invalidateColumnsCache === 'function') invalidateColumnsCache();

    // Постеры — лениво, как и раньше: за 300 px до появления в кадре
    var loadPoster = function (card) {
        var path = card.dataset.posterPath;
        if (!path || card.dataset.posterRequested === '1') return;
        card.dataset.posterRequested = '1';
        updatePosterDOM(card.querySelector('.torrent-poster'), null, path);
    };
    var postered = grid.querySelectorAll('.global-search-card[data-poster-path]:not([data-poster-path=""])');
    if ('IntersectionObserver' in window) {
        var imageObserver = new IntersectionObserver(function (entries, observer) {
            entries.forEach(function (entry) {
                if (!entry.isIntersecting) return;
                loadPoster(entry.target);
                observer.unobserve(entry.target);
            });
        }, {
            rootMargin: '300px 0px'
        });
        for (var pi = 0; pi < postered.length; pi++) imageObserver.observe(postered[pi]);
        globalPosterObserver = imageObserver;
    } else {
        // Фоллбэк для совсем старых браузеров
        for (var pj = 0; pj < postered.length; pj++) loadPoster(postered[pj]);
    }

    // Делегирование клика (вешается на grid, а не на каждую карточку)
    grid.onclick = function (e) {
        var card = e.target.closest('.global-search-card');
        if (card) {
            var tmdbId = card.dataset.tmdbId;
            var result = results.find(function (r) { return String(r.id) === tmdbId; });
            if (result) showGlobalSearchDetail(result);
        }
    };
}

async function showGlobalSearchDetail(item) {
    var catalogItem = { id: item.id, media_type: item.media_type, title: item.title || item.name, name: item.name || item.title, overview: item.overview, poster_path: item.poster_path, backdrop_path: item.backdrop_path, vote_average: item.vote_average, release_date: item.release_date, first_air_date: item.first_air_date, torrent: [{ name: item.title || item.name }] };
    AppState.mediaType = item.media_type;
    var posterUrl = item.poster_path ? buildTmdbPosterUrl(item.poster_path, 'w342') : null;
    if (typeof window.showCatalogDetail === 'function') {
        // Точку выхода из самого поиска (главная, каталог, торренты) и возврат
        // карточка → поиск помнит стек переходов (nav.js)
        AppState.currentScreen = 'detail';
        // Прежняя карточка ещё могла стоять под проявляющейся выдачей — теперь её
        // место занимает новая, прятать её по окончании проявления уже нельзя
        AppState.detailUnderSearch = false;
        // Какую карточку выдачи открыли — чтобы «назад» вернул фокус на неё,
        // а не в поисковую строку (focusLastSearchCard)
        AppState.lastSearchCardKey = item.id + ':' + (item.media_type === 'tv' ? 'tv' : 'movie');
        // Оверлей поиска снимаем СРАЗУ, а не после await: он лежит выше
        // #detail-view и индикатора «Загрузка…», и пока showCatalogDetail ждал
        // /details и актёров, на экране висела выдача, будто нажатие не
        // сработало. Теперь как в каталоге: нажал → загрузка → карточка.
        // Чёрная подложка закрывает экран под поиском на время проявления
        // карточки; снимает её animateDetailShow в конце перехода.
        var hasShade = typeof Animations !== 'undefined' && typeof Animations.raiseDetailShade === 'function';
        if (hasShade) Animations.raiseDetailShade();
        if (window.Nav) Nav.push('detail', Nav.detailData(catalogItem));
        var detailPromise = window.showCatalogDetail(catalogItem, 0, posterUrl);
        var searchOverlay = getEl('search-overlay'); if (searchOverlay) searchOverlay.classList.add('hidden');
        try {
            await detailPromise;
        } catch (e) {
            if (hasShade && typeof Animations.dropDetailShade === 'function') Animations.dropDetailShade();
            throw e;
        }
    }
}

function clearSearchResultsContainer() { resetSearchVisibilityWindow(); var searchResultsDiv = getEl('search-results'); if (searchResultsDiv) searchResultsDiv.innerHTML = ''; }
window.clearSearchResultsContainer = clearSearchResultsContainer;

function initTorrentDelegations() {
    setupTorrentGridDelegation();
    setupFilePlayButtonDelegation();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initTorrentDelegations);
} else {
    initTorrentDelegations();
}
