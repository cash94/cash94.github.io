/* Собрано из js-src/home.js (tools/legacy-build), руками не править: 53958aa0 */
(function () {
    'use strict';
    var HOME = {
        TTL_MS: 24 * 60 * 60 * 1000,
        STALE_RETRY_MS: 60 * 60 * 1000,
        FOCUS_DELAY_MS: 100,
        CATEGORY_FADE_S: 0.2,
        DETAIL_COVER_MS: 450,
        POSTER_CONCURRENCY: 10,
        MAX_PARALLEL_ROW_LOADS: 3,
        FETCH_TIMEOUT_MS: 10000,
        ITEMS_PER_ROW: 20,
        HIDDEN_ROW_CLASS: 'home-row-hidden',
        WARM_ROW_CLASS: 'home-row-warm',
        ROW_SHARE: 0.48,
        HERO_MIN_H: 190,
        HERO_MIN_SHARE: 0.45,
        BOTTOM_PAD_PX: 16,
        ROW_CHROME_FALLBACK_PX: 72,
        CARD_ASPECT: 460 / 260,
        CARD_MIN_W: 84,
        CARD_MAX_W: 240,
        HERO_DEBOUNCE_MS: 260,
        BACKDROP_GRACE_MS: 1200,
        LOGO_WAIT_MS: 700,
        LOGO_FETCH_TIMEOUT_MS: 6000,
        LOGO_SIZE: 'w500',
        LOGO_NEAR: 2,
        LOGO_PRELOAD_MAX: 2,
        ART_NEAR: 2,
        ART_PREFETCH_DELAY_MS: 150,
        PREFETCH_ROWS_AHEAD: 2,
        PREFETCH_ROWS_BEHIND: 1,
        PREFETCH_RESUME_MS: 700,
        STARTUP_BACKDROPS: 2,
        STARTUP_CAT_BANNERS: 2,
        LOADER_POSTERS_MAX_MS: 6000,
        LOADER_CATALOGS_MAX_MS: 8000,
        LOADER_POLL_MS: 100,
        TRAILER_DELAY_MS: 5000,
        RING_LEN: 119.4,
        RING_TICK_MS: 250,
        WATCHDOG_MS: 1000,
        NAV_PAUSE_RESUME_MS: 1200,
        PREFETCH_DELAY_MS: 700,
        WARM_DELAY_MS: 120,
        WARM_IDLE_TIMEOUT_MS: 300,
        CATEGORY_ROTATE_MS: 20000,
        CATEGORY_FADE_MS: 350,
        CATEGORY_REVEAL_MAX_MS: 1500,
        HERO_BACKDROP_KEEP: 3,
        HERO_LOGO_KEEP: 10,
        TILE_IMG_TIMEOUT_MS: 4000,
        CATEGORY_PLACEHOLDER_MS: 400,
        CATEGORY_LABEL_PX: 40,
        CATEGORY_LABEL_MIN_PX: 22,
        CATEGORY_TILE_MAX_SHARE: 0.62,
        WHEEL_STEP_PX: 40,
        SWIPE_STEP_PX: 60,
        SWIPE_AXIS_PX: 10,
        GESTURE_COOLDOWN_MS: 260,
        HOVER_SCROLL_MS: 320,
        HOVER_SCROLL_SEC: 0.3
    };
    var TRENDING_ROW = { key: 'trending_week', name: 'В тренде на этой неделе', source: 'tmdb' };
    var HOME_ROWS = [
        { key: 'history', name: 'Продолжить просмотр', source: 'history' },
        { key: 'categories', name: 'Категории', source: 'categories' },
        { key: 'halloween', name: 'Хэллоуин', url: '/api/halloween/collection', season: 'halloween' },
        { key: 'newyear', name: 'Новый год', url: '/api/newyear/collection', season: 'winter' },
        { key: 'christmas', name: 'Рождество', url: '/api/christmas/collection', season: 'winter' },
        { key: 'holiday_classics', name: 'Новогодняя классика', url: '/api/holiday_classics/collection', season: 'winter' },
        { key: 'popular_weekly', name: 'В тренде у пользователей за неделю', url: '/api/history/popular-weekly' },
        TRENDING_ROW,
        { key: 'pop_streaming', name: 'Что популярно · Онлайн', source: 'tmdb' },
        { key: 'pop_ontv', name: 'Что популярно · По ТВ', source: 'tmdb' },
        { key: 'pop_rent', name: 'Что популярно · Напрокат', source: 'tmdb' },
        { key: 'pop_theatres', name: 'Что популярно · В кинотеатрах', source: 'tmdb' },
        { key: 'top_movies', name: 'Топ рейтинга: фильмы', source: 'tmdb' },
        { key: 'top_tv', name: 'Топ рейтинга: сериалы', source: 'tmdb' },
        { key: 'popular_movies', name: 'Популярные фильмы', source: 'tmdb' },
        { key: 'popular_tv', name: 'Популярные сериалы', source: 'tmdb' },
        { key: 'kp_zombie', name: 'Кинопоиск · Про зомби', source: 'kinopoisk' },
        { key: 'kp_vampire', name: 'Кинопоиск · Про вампиров', source: 'kinopoisk' },
        { key: 'kp_disaster', name: 'Кинопоиск · Катастрофы', source: 'kinopoisk' },
        { key: 'kp_kids', name: 'Кинопоиск · Мультфильмы детям', source: 'kinopoisk' }
    ];
    var NAV_BUTTONS = ['home-nav-home', 'tab-torrents',
        'tab-donate', 'tab-favorites', 'tab-search', 'settings-btn'];
    var homeState = {
        built: false,
        loading: false,
        staleAt: 0,
        activated: false,
        rows: [],
        rowEls: [],
        rowKeys: [],
        rowCols: [],
        activeRow: 0,
        data: {},
        historySync: null,
        historyAgain: null,
        historyGen: 0,
        historyMore: false,
        lastRowKey: null,
        lastColIndex: 0,
        lastNavBtnId: 'home-nav-home',
        posterQueue: [],
        activePosterLoads: 0,
        prefetchTimer: null,
        warmTimer: null,
        resizeTimer: null,
        cardWidth: 0,
        cardCssKey: null,
        tileImgSize: 'w300',
        heroTopCache: null,
        heroDetails: {},
        logos: {},
        logoInflight: {},
        goodBackdrops: {},
        backdropWaiters: {},
        logoUnsupported: false,
        hero: {
            key: null,
            pendingKey: null,
            item: null,
            timer: null,
            ringTimer: null,
            ringTick: null,
            ringDone: false,
            gen: 0,
            backdropUrl: null,
            trailerUrl: null,
            trailerSearched: false,
            video: null,
            hls: null,
            watchdog: null,
            logoTimer: null,
            logoKey: null,
            cat: {
                key: null,
                list: [],
                index: 0,
                seq: 0,
                timer: null,
                fadeTimer: null,
                placeholderTimer: null
            }
        }
    };
    function el(id) { return document.getElementById(id); }
    function serverUrl() {
        return (window.SERVER_URL || window.location.origin);
    }
    function esc(s) {
        if (typeof window.escapeHtml === 'function') return window.escapeHtml(s);
        return s ? String(s).replace(/[&<>]/g, function (m) {
            return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[m];
        }) : '';
    }
    function itemTitle(item) {
        return (item && (item.title || item.name)) || 'Без названия';
    }
    function itemYear(item) {
        var r = (item && (item.release_date || item.first_air_date)) || '';
        var m = String(r).match(/(19|20)\d{2}/);
        return m ? m[0] : null;
    }
    function posterSize() {
        return (typeof window.getPosterCardSize === 'function')
            ? window.getPosterCardSize() : 'w342';
    }
    function tmdbImage(path, size) {
        if (!path) return '';
        if (typeof window.getTmdbImageUrl === 'function') {
            return window.getTmdbImageUrl(path, size);
        }
        var p = String(path);
        if (/^https?:\/\//i.test(p)) return p;
        if (p.charAt(0) !== '/') p = '/' + p;
        return getPrimaryImageBase() + size + p;
    }
    function posterUrlFor(path) { return tmdbImage(path, posterSize()); }
    function backdropUrlFor(path) { return tmdbImage(path, 'w1280'); }
    function invalidateFocus() {
        if (typeof window.invalidateFocusCache === 'function') window.invalidateFocusCache();
    }
    function scrollHomeToTop() {
        var mc = el('main-container');
        if (mc && isHomeVisible()) mc.scrollTop = 0;
        if (window.AppState) {
            AppState.contentScroll = AppState.contentScroll || {};
            AppState.contentScroll.home = 0;
        }
    }
    function isHomeVisible() {
        var screen = el('content-home');
        if (!screen || screen.hidden) return false;
        var section = el('torrserver-section');
        if (section && section.style.display === 'none') return false;
        return true;
    }
    function isHomeFocusable() {
        if (playerBusy()) return false;
        return isHomeVisible() && !!(window.AppState && AppState.currentScreen === 'home');
    }
    function playerBusy() {
        if (window.AppState && AppState.currentScreen === 'player') return true;
        var overlay = el('playback-overlay');
        if (overlay && overlay.classList.contains('active')) return true;
        var screen = el('player-screen');
        if (screen && screen.style.display && screen.style.display !== 'none') return true;
        return false;
    }
    function moduleLoaderUp() {
        var l = el('module-loader');
        if (!l) return false;
        return l.style.display !== 'none' && l.style.opacity !== '0';
    }
    function heroTrailersOn() {
        try {
            if (window.UICustomizer && typeof UICustomizer.getHeroTrailers === 'function') {
                return UICustomizer.getHeroTrailers();
            }
        } catch (e) { }
        return true;
    }
    function dismissModuleLoader() {
        if (typeof window.hideModuleLoader === 'function') {
            window.hideModuleLoader();
            return;
        }
        var l = el('module-loader');
        if (l) l.style.display = 'none';
    }
    function dismissLoaderWhenReady() {
        if (!moduleLoaderUp()) return;
        var started = Date.now();
        (function check() {
            if (!moduleLoaderUp()) return;
            var postersPart = (visiblePostersReady() && heroBackdropReady()) ||
                Date.now() - started >= HOME.LOADER_POSTERS_MAX_MS;
            if (!isHomeVisible() || (postersPart && catalogsStartupReady())) {
                dismissModuleLoader();
                rearmHeroTrailer();
                return;
            }
            setTimeout(check, HOME.LOADER_POLL_MS);
        })();
    }
    function catalogsStartupReady() {
        var cs = window.CatalogStartup;
        if (!cs || typeof cs.isDone !== 'function') return true;
        var at = cs.startedAt();
        if (!at || cs.isDone()) return true;
        return Date.now() - at >= HOME.LOADER_CATALOGS_MAX_MS;
    }
    function visiblePostersReady() {
        var cards = homeState.rows[homeState.activeRow];
        if (!cards || !cards.length) return false;
        var w = window.innerWidth;
        var seen = 0;
        for (var i = 0; i < cards.length; i++) {
            var r = cards[i].getBoundingClientRect();
            if (!r.width) return false;
            if (r.left >= w) break;
            seen++;
            var d = cards[i].dataset;
            if (d.posterLoaded !== '1' || d.posterPending === '1') return false;
        }
        return seen > 0;
    }
    function heroBackdropReady() {
        var box = el('home-hero-backdrop');
        if (!box || (!homeState.hero.key && !homeState.hero.pendingKey)) return true;
        return backdropFailed || !box.classList.contains('home-hero-empty');
    }
    function homeFetch(url, bypassCache) {
        return new Promise(function (resolve) {
            var ctrl = null;
            try { ctrl = new AbortController(); } catch (e) { ctrl = null; }
            var timer = setTimeout(function () {
                if (ctrl) { try { ctrl.abort(); } catch (e) { } }
            }, HOME.FETCH_TIMEOUT_MS);
            var init = ctrl ? { signal: ctrl.signal } : {};
            if (bypassCache) init.cache = 'no-store';
            (window.bgFetch ? window.bgFetch(url, init) : fetch(url, init))
                .then(function (r) {
                    if (!r.ok) throw new Error('HTTP ' + r.status);
                    return r.json();
                })
                .then(function (d) { clearTimeout(timer); resolve(d); })
                .catch(function (e) {
                    clearTimeout(timer);
                    console.warn('🏠 Запрос не удался:', url, e && e.message);
                    resolve(null);
                });
        });
    }
    var DB_NAME = 'HomeCacheDB';
    var DB_VERSION = 1;
    var DB_STORE = 'collections';
    var ITEMS_SCHEMA_VERSION = 3;
    var TRENDING_ITEMS_SCHEMA_VERSION = 5;
    var WINTER_ITEMS_SCHEMA_VERSION = 4;
    var dbPromise = null;
    function openDb() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise(function (resolve) {
            if (!window.indexedDB) { resolve(null); return; }
            var req;
            try { req = indexedDB.open(DB_NAME, DB_VERSION); } catch (e) { resolve(null); return; }
            req.onupgradeneeded = function (e) {
                var db = e.target.result;
                if (!db.objectStoreNames.contains(DB_STORE)) {
                    db.createObjectStore(DB_STORE, { keyPath: 'key' });
                }
            };
            req.onsuccess = function () { resolve(req.result); };
            req.onerror = function () {
                console.warn('🏠 IndexedDB недоступна:', req.error && req.error.message);
                resolve(null);
            };
            req.onblocked = function () { resolve(null); };
        });
        return dbPromise;
    }
    function dbGet(key) {
        return openDb().then(function (db) {
            if (!db) return null;
            return new Promise(function (resolve) {
                try {
                    var rq = db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).get(key);
                    rq.onsuccess = function () { resolve(rq.result || null); };
                    rq.onerror = function () { resolve(null); };
                } catch (e) { resolve(null); }
            });
        });
    }
    function collectionSchemaVersion(key) {
        if (window.WinterCache && WinterCache.isKey(key)) return WINTER_ITEMS_SCHEMA_VERSION;
        return key === TRENDING_ROW.key ? TRENDING_ITEMS_SCHEMA_VERSION : ITEMS_SCHEMA_VERSION;
    }
    function dbPut(key, items, ts) {
        if (window.WinterCache && WinterCache.isKey(key) &&
            !window.isSeasonActive('winter')) return Promise.resolve();
        return openDb().then(function (db) {
            if (!db) return;
            return new Promise(function (resolve) {
                try {
                    var tx = db.transaction(DB_STORE, 'readwrite');
                    tx.objectStore(DB_STORE).put({
                        key: key, items: items, ts: ts || Date.now(), v: collectionSchemaVersion(key)
                    });
                    tx.oncomplete = function () { resolve(); };
                    tx.onerror = function () { resolve(); };
                    tx.onabort = function () { resolve(); };
                } catch (e) { resolve(); }
            });
        });
    }
    function dbClear() {
        return openDb().then(function (db) {
            if (!db) return;
            return new Promise(function (resolve) {
                try {
                    var tx = db.transaction(DB_STORE, 'readwrite');
                    tx.objectStore(DB_STORE).clear();
                    tx.oncomplete = function () { resolve(); };
                    tx.onerror = function () { resolve(); };
                    tx.onabort = function () { resolve(); };
                } catch (e) { resolve(); }
            });
        });
    }
    function dbDeleteWinter() {
        return openDb().then(function (db) {
            if (!db) return;
            return new Promise(function (resolve) {
                try {
                    var tx = db.transaction(DB_STORE, 'readwrite');
                    var store = tx.objectStore(DB_STORE);
                    store.delete('newyear');
                    store.delete('christmas');
                    store.delete('holiday_classics');
                    tx.oncomplete = tx.onerror = tx.onabort = function () { resolve(); };
                } catch (e) { resolve(); }
            });
        });
    }
    if (window.WinterCache) WinterCache.onExpiry(dbDeleteWinter);
    function historyRowItem(it) {
        var pp = it.posterPath;
        if (pp && pp.indexOf('http') !== 0) pp = (pp.charAt(0) === '/' ? pp : '/' + pp);
        return {
            id: it.tmdbId,
            title: it.title,
            name: it.title,
            media_type: it.mediaType,
            poster_path: pp,
            vote_average: null,
            isHistoryItem: true,
            resume: it.resume || null
        };
    }
    function loadHistoryItems() {
        return homeFetch(withClientId(serverUrl() + '/api/history')).then(function (data) {
            if (!data || !data.success || !data.history || !data.history.length) return [];
            homeState.historyMore = data.history.length > HOME.ITEMS_PER_ROW;
            return data.history.slice(0, HOME.ITEMS_PER_ROW).map(historyRowItem);
        });
    }
    function noteRowExpiry(key, ts) {
        var at = ts + HOME.TTL_MS;
        if (key === TRENDING_ROW.key) {
            trendingCheckAt = at;
            return;
        }
        if (!homeState.staleAt || at < homeState.staleAt) homeState.staleAt = at;
    }
    function homeRowsStale() {
        return !!homeState.staleAt && Date.now() >= homeState.staleAt;
    }
    function loadCollectionItems(cfg, keepCurrent) {
        var ttl = HOME.TTL_MS;
        var isPopular = cfg.key === 'popular_weekly';
        return dbGet(cfg.key).then(function (rec) {
            var winter = window.WinterCache && WinterCache.isKey(cfg.key);
            var fresh = rec && rec.items && (rec.items.length || isPopular) &&
                rec.v === collectionSchemaVersion(cfg.key) &&
                (winter ? WinterCache.isFresh(rec.ts) : (Date.now() - (rec.ts || 0)) < ttl);
            if (fresh) {
                if (!winter) noteRowExpiry(cfg.key, rec.ts);
                return rec.items.slice(0, HOME.ITEMS_PER_ROW);
            }
            var url = cfg.url ? serverUrl() + cfg.url
                : cfg.source === 'kinopoisk'
                ? serverUrl() + '/api/kinopoisk/collection?preset=' + encodeURIComponent(cfg.key)
                : serverUrl() + '/api/tmdb/collection?preset=' + encodeURIComponent(cfg.key);
            var isTrending = cfg.key === TRENDING_ROW.key;
            return homeFetch(url, isTrending || isPopular).then(function (data) {
                    if (data && data.success && data.items && (data.items.length || isPopular)) {
                        var now = Date.now();
                        var ts = now;
                        if (data.stale) ts = now - ttl + HOME.STALE_RETRY_MS;
                        else if (isPopular) ts = now - ttl + data.refreshIn;
                        else if (typeof data.age === 'number' && data.age > 0 && data.age < ttl) ts = now - data.age;
                        if (data.stale && keepCurrent && !winter) {
                            noteRowExpiry(cfg.key, ts);
                            return [];
                        }
                        var rowItems = data.items.slice(0, HOME.ITEMS_PER_ROW);
                        dbPut(cfg.key, rowItems, ts);
                        if (!winter) noteRowExpiry(cfg.key, ts);
                        return rowItems;
                    }
                    if (isTrending) trendingCheckAt = Date.now() + HOME.STALE_RETRY_MS;
                    if (keepCurrent) return [];
                    if (rec && rec.items && rec.items.length &&
                        (!winter || WinterCache.isFresh(rec.ts))) {
                        console.warn('🏠 Подборка ' + cfg.key + ': сеть недоступна, берём старый кэш');
                        return rec.items.slice(0, HOME.ITEMS_PER_ROW);
                    }
                    return [];
                });
        });
    }
    var trendingCheckAt = 0;
    var trendingCheckTimer = null;
    var trendingCheckPending = false;
    var trendingItemsSignature = null;
    function scheduleTrendingCheck() {
        clearTimeout(trendingCheckTimer);
        if (!trendingCheckAt || trendingCheckPending || homeState.loading ||
            !homeState.built || document.hidden || !isHomeVisible()) return;
        trendingCheckTimer = setTimeout(checkTrendingRow, Math.max(0, trendingCheckAt - Date.now()));
    }
    function checkTrendingRow() {
        if (homeState.loading || !homeState.built || document.hidden || !isHomeVisible()) return;
        if (Date.now() < trendingCheckAt) { scheduleTrendingCheck(); return; }
        var data = homeState.data;
        trendingCheckPending = true;
        loadCollectionItems(TRENDING_ROW, !!data[TRENDING_ROW.key]).then(function (items) {
            if (homeState.built && homeState.data === data && items.length) syncTrendingRow(items);
        }).catch(function () {
            trendingCheckAt = Date.now() + HOME.STALE_RETRY_MS;
        }).then(function () {
            trendingCheckPending = false;
            scheduleTrendingCheck();
        });
    }
    function syncTrendingRow(items) {
        var key = TRENDING_ROW.key;
        var oldItems = homeState.data[key] || [];
        if (oldItems.length && JSON.stringify(items) === trendingItemsSignature) return;
        var index = homeState.rowKeys.indexOf(key);
        if (index < 0) {
            var container = el('home-rows');
            if (!container) return;
            index = homeState.rowKeys.length;
            for (var i = HOME_ROWS.indexOf(TRENDING_ROW) + 1; i < HOME_ROWS.length; i++) {
                var next = homeState.rowKeys.indexOf(HOME_ROWS[i].key);
                if (next !== -1) { index = next; break; }
            }
            var nextRow = homeState.rowEls[index] || null;
            container.insertBefore(createHomeRow(TRENDING_ROW, items, index), nextRow);
            if (index <= homeState.activeRow) homeState.activeRow++;
            updateRowCounters();
            invalidateFocus();
            return;
        }
        var oldRow = homeState.rowEls[index];
        var focused = oldRow.querySelector('.catalog-row-card.focused');
        var oldCol = focused ? parseInt(focused.dataset.itemIndex, 10) : homeState.rowCols[index];
        var anchor = heroKey(oldItems[oldCol]);
        var col = Math.min(oldCol, items.length - 1);
        for (var j = 0; anchor && j < items.length; j++) {
            if (heroKey(items[j]) === anchor) { col = j; break; }
        }
        var row = createHomeRow(TRENDING_ROW, items, index, 1);
        row.className = oldRow.className;
        oldRow.parentNode.replaceChild(row, oldRow);
        homeState.rowCols[index] = col;
        if (homeState.lastRowKey === key) homeState.lastColIndex = col;
        delete prefetchedRows[key];
        updateRowCounters();
        invalidateFocus();
        if (homeState.activeRow === index && isHomeVisible()) {
            loadRowPosters(index);
            if (focused && isHomeFocusable()) focusCard(index, col);
        }
    }
    function loadCategoryTiles() {
        var cfgs = (typeof CATALOG_CONFIG !== 'undefined') ? CATALOG_CONFIG : {};
        var out = [];
        for (var k in cfgs) {
            if (!cfgs.hasOwnProperty(k)) continue;
            var c = cfgs[k];
            if (!c || c.isHistory || c.isFavorites || !c.url) continue;
            out.push({ catKey: k, name: c.name });
        }
        return Promise.resolve(out);
    }
    function loadRowItems(cfg) {
        if (cfg.source === 'history') return loadHistoryItems();
        if (cfg.source === 'categories') return loadCategoryTiles();
        if (cfg.source === 'ext') {
            extRowSig[cfg.key] = cfg.sig;
            return Promise.resolve(cfg.tiles.slice());
        }
        return loadCollectionItems(cfg);
    }
    var extRows = [];
    var extRowSig = {};
    function withExtRows(cfgs) {
        if (!extRows.length) return cfgs;
        var out = cfgs.slice();
        for (var i = 0; i < extRows.length; i++) {
            var at = -1;
            for (var j = 0; j < out.length; j++) if (out[j].key === extRows[i].after) { at = j; break; }
            if (at === -1) for (j = 0; j < out.length; j++) if (out[j].key === 'categories') { at = j; break; }
            out.splice(at === -1 ? out.length : at + 1, 0, extRows[i]);
        }
        return out;
    }
    function setExtRow(owner, spec) {
        var key = 'ext:' + owner + ':' + spec.id;
        var tiles = [];
        for (var i = 0; i < spec.tiles.length; i++) {
            var t = spec.tiles[i];
            registerExtBanner(key + ':' + t.id, t);
            tiles.push({ extTile: true, id: t.id, name: t.title, icon: t.icon, text: t.text, c1: t.c1, c2: t.c2,
                extList: { id: key + ':' + t.id, title: t.title, subtitle: t.subtitle, sources: t.sources, list: t.list } });
        }
        var cfg = { key: key, owner: owner, name: spec.title, after: spec.after || 'categories', source: 'ext',
            tiles: tiles, sig: JSON.stringify(spec) };
        var found = false;
        for (i = 0; i < extRows.length; i++) {
            if (extRows[i].key === key) { extRows[i] = cfg; found = true; break; }
        }
        if (!found) extRows.push(cfg);
        syncExtRows();
        return true;
    }
    var extCatNames = {};
    function registerExtBanner(listId, tile) {
        var catKey = 'ext:' + listId;
        extCatNames[catKey] = tile.title;
        if (!window.CategoryBanners || typeof CategoryBanners.register !== 'function') return;
        var sources = tile.sources.slice(0, 3);
        CategoryBanners.register(catKey, function () {
            if (typeof window.loadExtListItems !== 'function') return Promise.resolve([]);
            return window.loadExtListItems(sources, tile.list).then(function (r) { return r.items; });
        });
    }
    function removeExtRow(owner, id) {
        var prefix = 'ext:' + owner + ':';
        extRows = extRows.filter(function (cfg) {
            return id == null ? cfg.key.indexOf(prefix) !== 0 : cfg.key !== prefix + id;
        });
        syncExtRows();
        return true;
    }
    function syncExtRows() {
        if (!homeState.built || homeState.loading || !homeState.rowEls.length) return;
        var container = el('home-rows');
        if (!container) return;
        var changed = false, i, idx;
        for (i = homeState.rowKeys.length - 1; i >= 0; i--) {
            var rk = homeState.rowKeys[i];
            if (rk.indexOf('ext:') !== 0) continue;
            var keep = false;
            for (var j = 0; j < extRows.length; j++) if (extRows[j].key === rk) { keep = true; break; }
            if (!keep) { dropHomeRow(i); changed = true; }
        }
        for (i = 0; i < extRows.length; i++) {
            var cfg = extRows[i];
            idx = homeState.rowKeys.indexOf(cfg.key);
            if (idx !== -1 && extRowSig[cfg.key] === cfg.sig) continue;
            var items = cfg.tiles.slice();
            extRowSig[cfg.key] = cfg.sig;
            if (idx !== -1) {
                var oldRow = homeState.rowEls[idx];
                var hadFocus = !!oldRow.querySelector('.catalog-row-card.focused');
                var col = Math.min(homeState.rowCols[idx] || 0, items.length - 1);
                var row = createHomeRow(cfg, items, idx, 1);
                row.className = oldRow.className;
                oldRow.parentNode.replaceChild(row, oldRow);
                homeState.rowCols[idx] = col;
                if (hadFocus && isHomeFocusable()) focusCard(idx, col);
            } else {
                var at = homeState.rowKeys.indexOf(cfg.after);
                if (at === -1) at = homeState.rowKeys.indexOf('categories');
                idx = at === -1 ? homeState.rowKeys.length : at + 1;
                var nextRow = homeState.rowEls[idx] || null;
                container.insertBefore(createHomeRow(cfg, items, idx), nextRow);
                if (idx <= homeState.activeRow) homeState.activeRow++;
            }
            changed = true;
        }
        if (changed) {
            updateRowCounters();
            invalidateFocus();
        }
    }
    function dropHomeRow(index) {
        var row = homeState.rowEls[index];
        var hadFocus = !!(row && row.querySelector('.catalog-row-card.focused'));
        if (row && row.parentNode) row.parentNode.removeChild(row);
        delete homeState.data[homeState.rowKeys[index]];
        delete extRowSig[homeState.rowKeys[index]];
        homeState.rows.splice(index, 1);
        homeState.rowEls.splice(index, 1);
        homeState.rowKeys.splice(index, 1);
        homeState.rowCols.splice(index, 1);
        if (index < homeState.activeRow) {
            homeState.activeRow--;
        } else if (index === homeState.activeRow) {
            var next = Math.min(index, homeState.rowEls.length - 1);
            homeState.activeRow = -1;
            if (next >= 0) {
                setActiveRow(next);
                if (hadFocus && isHomeFocusable()) focusCard(next, homeState.rowCols[next] || 0);
            }
        }
    }
    function heroKey(item) {
        if (!item || item.id == null) return null;
        return String(item.id) + '_' + (item.media_type || 'movie');
    }
    function ensureHeroDom() {
        var hero = el('home-hero');
        if (hero) return hero;
        var screen = el('content-home');
        if (!screen) return null;
        hero = document.createElement('section');
        hero.id = 'home-hero';
        if (window.AppState && (AppState.platform === 'vidaa' || AppState.platform === 'tizen' || AppState.tizenApp)) {
            hero.classList.add('home-hero-backdrop-overlay');
        }
        hero.innerHTML =
            '<div id="home-hero-media">' +
            '<div id="home-hero-backdrop" class="home-hero-empty"></div>' +
            '</div>' +
            '<div id="home-hero-shade"></div>' +
            '<div class="home-hero-ring" id="home-hero-ring" hidden>' +
            '<svg viewBox="0 0 44 44">' +
            '<circle class="home-ring-track" cx="22" cy="22" r="19"></circle>' +
            '<circle class="home-ring-bar" cx="22" cy="22" r="19" transform="rotate(-90 22 22)"></circle>' +
            '</svg>' +
            '<div class="home-ring-icon">▶</div>' +
            '</div>' +
            '<div id="home-hero-body">' +
            '<div id="home-hero-head">' +
            '<div id="home-hero-logo"><img alt=""></div>' +
            '<h1 id="home-hero-title"></h1>' +
            '</div>' +
            '<div id="home-hero-meta"></div>' +
            '<div id="home-hero-overview"></div>' +
            '<div class="home-hero-actions">' +
            '<button type="button" class="home-hero-btn" id="home-play-btn" hidden>' +
            '<span class="home-hero-btn-icon">▶</span><span id="home-play-label">Смотреть</span></button>' +
            '<button type="button" class="home-hero-btn home-hero-arrow" id="home-prev-btn" hidden' +
            ' title="Предыдущий"><i class="fi fi-rr-angle-left"></i></button>' +
            '<button type="button" class="home-hero-btn home-hero-arrow" id="home-next-btn" hidden' +
            ' title="Следующий"><i class="fi fi-rr-angle-right"></i></button>' +
            '<div class="home-hero-dots" id="home-hero-dots" hidden></div>' +
            '</div>' +
            '</div>';
        var rows = el('home-rows');
        if (rows) screen.insertBefore(hero, rows);
        else screen.appendChild(hero);
        setupHeroFx(screen);
        hero.addEventListener('click', function (e) {
            if (!e.target.closest) return;
            if (e.target.closest('#home-play-btn')) playHeroItem();
            else if (e.target.closest('#home-prev-btn')) stepCategory(-1);
            else if (e.target.closest('#home-next-btn')) stepCategory(1);
        });
        return hero;
    }
    function heroMetaText(item, details) {
        var src = details || item || {};
        var mt = (item && item.media_type) === 'tv' ? 'tv' : 'movie';
        var parts = [];
        parts.push(mt === 'tv' ? 'Сериал' : 'Фильм');
        var year = itemYear(src) || itemYear(item);
        if (year) parts.push(year);
        var rating = Number(src.vote_average || (item && item.vote_average));
        if (rating > 0) parts.push('★ ' + (Math.round(rating * 10) / 10));
        var genres = (typeof window.getNormalizedCatalogGenres === 'function')
            ? window.getNormalizedCatalogGenres({
                media_type: mt, genres: src.genres,
                genre_ids: src.genre_ids || (item && item.genre_ids)
            }) : [];
        if (genres.length) parts.push(genres.slice(0, 2).join(', '));
        return parts.join('  •  ');
    }
    function setHeroMeta(m, text) {
        if (!m) return;
        var i = text.indexOf('★');
        if (i === -1) { m.textContent = text; return; }
        var j = text.indexOf('  •  ', i);
        if (j === -1) j = text.length;
        m.textContent = text.slice(0, i);
        var s = document.createElement('span');
        s.className = 'home-meta-rating';
        s.textContent = text.slice(i, j);
        m.appendChild(s);
        if (j < text.length) m.appendChild(document.createTextNode(text.slice(j)));
    }
    var backdropLoad = 0;
    var backdropTimer = null;
    var backdropFailed = false;
    function cancelBackdropTimer() {
        if (backdropTimer) { clearTimeout(backdropTimer); backdropTimer = null; }
    }
    function createImgStore(max) {
        var order = [];
        var map = {};
        return {
            get: function (url) { return (url && map[url]) || null; },
            put: function (url, img) {
                if (!url || !img) return;
                var i = order.indexOf(url);
                if (i !== -1) order.splice(i, 1);
                order.push(url);
                map[url] = img;
                while (order.length > max) delete map[order.shift()];
            }
        };
    }
    var backdropImgs = createImgStore(HOME.HERO_BACKDROP_KEEP);
    var logoImgs = createImgStore(HOME.HERO_LOGO_KEEP);
    function showBackdropImg(box, img) {
        img.className = 'home-hero-bd-img';
        img.alt = '';
        if (img.parentNode !== box) {
            while (box.firstChild) box.removeChild(box.firstChild);
            box.appendChild(img);
        }
        box.classList.remove('home-hero-empty');
        heroFxBackdrop(img);
    }
    var AMBIENT_REST_MS = 600;
    var heroAmbient = null;
    function homeVolumeOn() {
        return document.documentElement.classList.contains('home-volume');
    }
    function setupHeroFx(screen) {
        var box = document.createElement('div');
        box.id = 'home-ambient';
        box.setAttribute('aria-hidden', 'true');
        var cv = [];
        for (var i = 0; i < 2; i++) {
            var c = document.createElement('canvas');
            c.width = 32;
            c.height = 18;
            c.className = 'home-ambient-cv';
            box.appendChild(c);
            cv.push(c);
        }
        screen.insertBefore(box, screen.firstChild);
        var tmp = document.createElement('canvas');
        tmp.width = 128;
        tmp.height = 72;
        heroAmbient = { box: box, cv: cv, cur: 0, tmp: tmp, timer: null };
    }
    function heroFxBackdrop(img) {
        if (!heroAmbient || !homeVolumeOn()) return;
        clearTimeout(heroAmbient.timer);
        var gen = heroAmbient.gen = (heroAmbient.gen || 0) + 1;
        heroAmbient.timer = setTimeout(function () {
            if (!img) { paintAmbient(null); return; }
            ambientSample(img, function (src) {
                if (heroAmbient.gen === gen) paintAmbient(src);
            });
        }, AMBIENT_REST_MS);
    }
    var AMBIENT_SAMPLE_KEEP = 4;
    var ambientSamples = createImgStore(AMBIENT_SAMPLE_KEEP);
    function ambientSampleUrl(src) {
        var m = /^(.*\/t\/p\/)w1280(\/[^?#]+)/i.exec(src || '');
        return m ? m[1] + 'w300' + m[2] : '';
    }
    function ambientSample(img, done) {
        var url = ambientSampleUrl(img.currentSrc || img.src);
        if (!url) { done(img); return; }
        var ready = ambientSamples.get(url);
        if (ready) { done(ready); return; }
        var small = new Image();
        var settled = false;
        var finish = function (ok) {
            if (settled) return;
            settled = true;
            if (ok && small.naturalWidth) { ambientSamples.put(url, small); done(small); }
            else done(img);
        };
        small.onload = function () { finish(true); };
        small.onerror = function () { finish(false); };
        small.src = url;
        if (small.complete) finish(true);
    }
    function paintAmbient(img) {
        var a = heroAmbient;
        if (!homeVolumeOn() || (img && (!img.complete || !img.naturalWidth))) return;
        var next = a.cv[a.cur ^ 1], prev = a.cv[a.cur];
        try {
            var c = next.getContext('2d');
            c.globalAlpha = 1;
            c.fillStyle = '#000';
            c.fillRect(0, 0, 32, 18);
            if (img) {
                a.tmp.getContext('2d').drawImage(img, 0, 0, 128, 72);
                c.globalAlpha = 0.85;
                c.drawImage(a.tmp, 0, 0, 32, 18);
                var g = c.createLinearGradient(0, 0, 0, 18);
                g.addColorStop(0, '#000');
                g.addColorStop(0.04, '#000');
                g.addColorStop(0.16, 'rgba(0, 0, 0, 0.65)');
                g.addColorStop(0.7, 'rgba(0, 0, 0, 0.35)');
                g.addColorStop(1, 'rgba(0, 0, 0, 0.55)');
                c.globalAlpha = 1;
                c.fillStyle = g;
                c.fillRect(0, 0, 32, 18);
            }
        } catch (e) { return; }
        next.className = 'home-ambient-cv';
        void next.offsetWidth;
        prev.className = 'home-ambient-cv home-ambient-under';
        next.className = 'home-ambient-cv home-ambient-on';
        a.cur ^= 1;
    }
    function heroFxClear() {
        heroFxBackdrop(null);
    }
    function syncHomeVolume() {
        if (!homeVolumeOn()) return;
        var img = document.querySelector('#home-hero-backdrop > .home-hero-bd-img');
        if (img) heroFxBackdrop(img);
    }
    function clearHeroBackdrop() {
        var box = el('home-hero-backdrop');
        if (!box) return;
        while (box.firstChild) box.removeChild(box.firstChild);
        box.classList.add('home-hero-empty');
        heroFxClear();
    }
    function pushMirrors(out, url) {
        if (!url || out.indexOf(url) !== -1) return;
        var sources = typeof window.getTmdbImageSources === 'function' ? window.getTmdbImageSources(url) : [url];
        for (var i = 0; i < sources.length; i++) {
            if (out.indexOf(sources[i]) === -1) out.push(sources[i]);
        }
    }
    function applyHeroBackdrop(url, extra, onDone) {
        var box = el('home-hero-backdrop');
        var doneCalled = false;
        var done = function () {
            if (doneCalled || typeof onDone !== 'function') return;
            doneCalled = true;
            onDone();
        };
        if (!box) { done(); return; }
        var queue = [];
        pushMirrors(queue, url);
        pushMirrors(queue, extra);
        if (!queue.length) {
            backdropLoad++;
            cancelBackdropTimer();
            homeState.hero.backdropUrl = null;
            clearHeroBackdrop();
            done();
            return;
        }
        if (homeState.hero.backdropUrl === queue[0] && !backdropFailed) { done(); return; }
        for (var c = 0; c < queue.length; c++) {
            var ready = backdropImgs.get(queue[c]);
            if (!ready) continue;
            backdropLoad++;
            cancelBackdropTimer();
            homeState.hero.backdropUrl = queue[0];
            backdropFailed = false;
            showBackdropImg(box, ready);
            done();
            return;
        }
        homeState.hero.backdropUrl = queue[0];
        backdropFailed = false;
        var mine = ++backdropLoad;
        var at = 0;
        var shown = false;
        function fallback() {
            if (!shown) clearHeroBackdrop();
        }
        function tryNext() {
            cancelBackdropTimer();
            if (shown) return;
            if (mine !== backdropLoad) return;
            if (at >= queue.length) { backdropFailed = true; fallback(); done(); return; }
            var candidate = queue[at++];
            var img = new Image();
            var settled = false;
            backdropTimer = setTimeout(function () {
                backdropTimer = null;
                if (mine !== backdropLoad) return;
                fallback();
                tryNext();
            }, HOME.BACKDROP_GRACE_MS);
            function finish() {
                if (settled) return;
                settled = true;
                if (mine !== backdropLoad) return;
                if (!img.naturalWidth) { fallback(); tryNext(); return; }
                cancelBackdropTimer();
                shown = true;
                backdropFailed = false;
                backdropImgs.put(candidate, img);
                showBackdropImg(box, img);
                done();
            }
            img.onerror = function () {
                if (settled) return;
                settled = true;
                if (mine !== backdropLoad) return;
                fallback();
                tryNext();
            };
            img.onload = function () {
                if (typeof img.decode === 'function') img.decode().then(finish).catch(finish);
                else finish();
            };
            img.src = candidate;
        }
        tryNext();
    }
    function renderHero(item, details, onBackdrop) {
        var hero = ensureHeroDom();
        if (!hero) { if (onBackdrop) onBackdrop(); return; }
        var src = details || item || {};
        var t = el('home-hero-title');
        if (t) t.textContent = itemTitle(src) !== 'Без названия' ? itemTitle(src) : itemTitle(item);
        var m = el('home-hero-meta');
        setHeroMeta(m, heroMetaText(item, details));
        var o = el('home-hero-overview');
        if (o) o.textContent = src.overview || (item && item.overview) || '';
        var btn = el('home-play-btn');
        if (btn && btn.hidden) {
            btn.hidden = false;
            invalidateFocus();
        }
        setPlayLabel(item);
        var path = src.backdrop_path || (item && item.backdrop_path);
        var poster = (src.poster_path || (item && item.poster_path)) || '';
        var bd = path ? (homeState.goodBackdrops[path] || backdropUrlFor(path)) : '';
        applyHeroBackdrop(bd, poster ? posterUrlFor(poster) : '', onBackdrop);
    }
    function preloadBackdrop(path, done) {
        if (!path) { if (done) done(false); return; }
        if (backdropImgs.get(homeState.goodBackdrops[path])) { if (done) done(true); return; }
        var waiting = homeState.backdropWaiters[path];
        if (waiting) { if (done) waiting.push(done); return; }
        waiting = homeState.backdropWaiters[path] = done ? [done] : [];
        var queue = [];
        pushMirrors(queue, homeState.goodBackdrops[path] || backdropUrlFor(path));
        loadFirstImg(queue, HOME.BACKDROP_GRACE_MS, function (img, url) {
            if (url) {
                homeState.goodBackdrops[path] = url;
                backdropImgs.put(url, img);
            }
            delete homeState.backdropWaiters[path];
            for (var i = 0; i < waiting.length; i++) waiting[i](!!url);
        });
    }
    function loadFirstImg(queue, timeoutMs, done, alive) {
        var at = 0;
        var next = function () {
            if (at >= queue.length || (alive && !alive())) { done(null, null); return; }
            var url = queue[at++];
            var img = new Image();
            img.decoding = 'async';
            var settled = false;
            var timer = setTimeout(function () {
                if (settled) return;
                settled = true;
                next();
            }, timeoutMs);
            img.onload = function () {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                if (img.naturalWidth) done(img, url); else next();
            };
            img.onerror = function () {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                next();
            };
            img.src = url;
        };
        next();
    }
    function setHeroItem(item) {
        var k = heroKey(item);
        if (!k) return;
        if (k === homeState.hero.pendingKey) return;
        homeState.hero.pendingKey = k;
        homeState.hero.item = item;
        if (homeState.hero.timer) clearTimeout(homeState.hero.timer);
        homeState.hero.timer = setTimeout(function () {
            homeState.hero.timer = null;
            applyHero(item);
        }, HOME.HERO_DEBOUNCE_MS);
    }
    function applyHero(item) {
        var hero = ensureHeroDom();
        if (!hero || !item) return;
        var k = heroKey(item);
        var gen = ++homeState.hero.gen;
        leaveCategoryHero();
        stopHeroTrailer();
        resetHeroRing();
        homeState.hero.key = k;
        homeState.hero.pendingKey = k;
        homeState.hero.item = item;
        homeState.hero.trailerUrl = null;
        homeState.hero.trailerSearched = false;
        var cached = homeState.heroDetails[k] || null;
        renderHero(item, cached);
        applyHeroLogo(item, k);
        if (cached || (item.backdrop_path && item.overview)) {
            if (!cached) homeState.heroDetails[k] = item;
            startTrailerCountdown(item, cached || item, gen);
        } else {
            enrichHero(item, k, gen);
        }
    }
    function enrichHero(item, k, gen) {
        if (typeof window.fetchCatalogItemDetails !== 'function') {
            startTrailerCountdown(item, null, gen);
            return;
        }
        Promise.resolve(window.fetchCatalogItemDetails(item)).then(function (d) {
            if (gen !== homeState.hero.gen) return;
            if (d) {
                homeState.heroDetails[k] = d;
                renderHero(item, d);
            }
            startTrailerCountdown(item, d, gen);
        }).catch(function () {
            if (gen !== homeState.hero.gen) return;
            startTrailerCountdown(item, null, gen);
        });
    }
    function logoFromData(src) {
        if (!src || !Object.prototype.hasOwnProperty.call(src, 'logo')) return undefined;
        return (src.logo && src.logo.file_path)
            ? { url: tmdbImage(src.logo.file_path, HOME.LOGO_SIZE), loaded: false }
            : null;
    }
    function knownLogo(item, k) {
        if (Object.prototype.hasOwnProperty.call(homeState.logos, k)) return homeState.logos[k];
        var info = logoFromData(item);
        if (info === undefined) info = logoFromData(homeState.heroDetails[k]);
        if (info !== undefined) homeState.logos[k] = info;
        return info;
    }
    function knownLogoUrl(item) {
        var k = heroKey(item);
        if (!k) return null;
        var info = knownLogo(item, k);
        return (info && info.url) ? info.url : null;
    }
    function fetchHeroLogo(item, k) {
        var known = knownLogo(item, k);
        if (known !== undefined) return Promise.resolve(known);
        if (homeState.logoUnsupported) return Promise.resolve(null);
        if (homeState.logoInflight[k]) return homeState.logoInflight[k];
        var url = serverUrl() + '/api/tmdb/logo?id=' + encodeURIComponent(item.id) +
            '&type=' + ((item.media_type === 'tv') ? 'tv' : 'movie');
        var timeout = new Promise(function (resolve, reject) {
            setTimeout(function () { reject(new Error('timeout')); }, HOME.LOGO_FETCH_TIMEOUT_MS);
        });
        var req = window.bgFetch ? window.bgFetch(url) : fetch(url);
        var p = Promise.race([req, timeout]).then(function (r) {
            if (r.status === 404) { homeState.logoUnsupported = true; return null; }
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json().then(function (d) {
                var info = logoFromData(d || {});
                if (info === undefined) info = null;
                homeState.logos[k] = info;
                return info;
            });
        }).catch(function () {
            return null;
        });
        homeState.logoInflight[k] = p;
        p.then(function () { delete homeState.logoInflight[k]; });
        return p;
    }
    function preloadLogo(k, info, done) {
        if (info.loaded) { if (done) done(true); return; }
        if (!info.waiters) info.waiters = [];
        if (done) info.waiters.push(done);
        if (info.loading) return;
        info.loading = true;
        var queue = [];
        pushMirrors(queue, info.url);
        var at = 0;
        var finish = function (ok) {
            info.loading = false;
            info.loaded = ok;
            if (!ok) homeState.logos[k] = null;
            var w = info.waiters;
            info.waiters = [];
            for (var i = 0; i < w.length; i++) w[i](ok);
        };
        var tryUrl = function (url) {
            var im = new Image();
            var settled = false;
            var fail = function () {
                if (settled) return;
                settled = true;
                if (++at < queue.length) tryUrl(queue[at]);
                else finish(false);
            };
            var timer = setTimeout(fail, HOME.BACKDROP_GRACE_MS);
            im.onload = function () {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                info.url = url;
                logoImgs.put(url, im);
                finish(true);
            };
            im.onerror = function () { clearTimeout(timer); fail(); };
            im.src = url;
        };
        tryUrl(info.url);
    }
    var logoPreloadJob = null;
    function preloadNearLogos(items, idx) {
        if (logoPreloadJob !== null) {
            if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(logoPreloadJob);
            else clearTimeout(logoPreloadJob);
        }
        var runJob = function () {
            logoPreloadJob = null;
            var started = 0;
            for (var d = 1; d <= HOME.LOGO_NEAR && started < HOME.LOGO_PRELOAD_MAX; d++) {
                var pair = [idx + d, idx - d];
                for (var j = 0; j < 2 && started < HOME.LOGO_PRELOAD_MAX; j++) {
                    var it = items[pair[j]];
                    var k = it ? heroKey(it) : null;
                    if (!k) continue;
                    var info = knownLogo(it, k);
                    if (!info || info.loaded || info.loading) continue;
                    preloadLogo(k, info, null);
                    started++;
                }
            }
        };
        logoPreloadJob = (typeof window.requestIdleCallback === 'function')
            ? window.requestIdleCallback(runJob, { timeout: 1500 })
            : setTimeout(runJob, 400);
    }
    function setHeroLogoState(hasLogo, url) {
        var body = el('home-hero-body');
        if (!body) return;
        if (homeState.hero.logoTimer) {
            clearTimeout(homeState.hero.logoTimer);
            homeState.hero.logoTimer = null;
        }
        var box = hasLogo ? el('home-hero-logo') : null;
        if (box) {
            var cur = box.querySelector('img');
            var ready = logoImgs.get(url);
            if (!ready && url) {
                ready = new Image();
                ready.src = url;
                logoImgs.put(url, ready);
            }
            if (ready && cur !== ready) {
                ready.alt = '';
                if (cur) box.replaceChild(ready, cur);
                else box.appendChild(ready);
            }
        }
        var cl = body.classList;
        if (cl.contains('home-hero-has-logo') !== !!hasLogo) cl.toggle('home-hero-has-logo', !!hasLogo);
        if (cl.contains('home-hero-logo-wait')) cl.remove('home-hero-logo-wait');
    }
    function applyHeroLogo(item, k) {
        var body = el('home-hero-body');
        if (!body) return;
        homeState.hero.logoKey = k;
        var known = k ? knownLogo(item, k) : null;
        if (known === null || (known === undefined && homeState.logoUnsupported)) {
            setHeroLogoState(false);
            return;
        }
        if (known && known.loaded) { setHeroLogoState(true, known.url); return; }
        body.classList.remove('home-hero-has-logo');
        body.classList.add('home-hero-logo-wait');
        if (homeState.hero.logoTimer) clearTimeout(homeState.hero.logoTimer);
        homeState.hero.logoTimer = setTimeout(function () {
            homeState.hero.logoTimer = null;
            if (homeState.hero.logoKey === k) body.classList.remove('home-hero-logo-wait');
        }, HOME.LOGO_WAIT_MS);
        fetchHeroLogo(item, k).then(function (info) {
            if (homeState.hero.logoKey !== k) return;
            if (!info) { setHeroLogoState(false); return; }
            preloadLogo(k, info, function (ok) {
                if (homeState.hero.logoKey === k) setHeroLogoState(ok, info.url);
            });
        });
    }
    function stopCategoryTimers() {
        var c = homeState.hero.cat;
        if (c.timer) { clearTimeout(c.timer); c.timer = null; }
        if (c.fadeTimer) { clearTimeout(c.fadeTimer); c.fadeTimer = null; }
        if (c.placeholderTimer) { clearTimeout(c.placeholderTimer); c.placeholderTimer = null; }
        var hero = el('home-hero');
        if (hero && hero.classList.contains('home-hero-fading')) hero.classList.remove('home-hero-fading');
    }
    function leaveCategoryHero() {
        var c = homeState.hero.cat;
        if (!c.key) return;
        stopCategoryTimers();
        c.seq++;
        c.key = null;
        c.list = [];
        c.index = 0;
        renderCategoryDots();
        setCategoryArrows(false);
    }
    function renderCategoryDots() {
        var box = el('home-hero-dots');
        if (!box) return;
        var c = homeState.hero.cat;
        var n = c.key ? c.list.length : 0;
        if (n < 2) {
            if (!box.hidden) { box.hidden = true; box.innerHTML = ''; }
            return;
        }
        var html = '';
        for (var i = 0; i < n; i++) html += '<span' + (i === c.index ? ' class="home-dot-on"' : '') + '></span>';
        box.innerHTML = html;
        box.hidden = false;
    }
    function setCategoryArrows(on) {
        var changed = false;
        var ids = ['home-prev-btn', 'home-next-btn'];
        for (var i = 0; i < ids.length; i++) {
            var b = el(ids[i]);
            if (b && b.hidden === !!on) { b.hidden = !on; changed = true; }
        }
        if (changed) invalidateFocus();
    }
    function categoryName(key) {
        var cfg = (typeof CATALOG_CONFIG !== 'undefined') ? CATALOG_CONFIG[key] : null;
        return (cfg && cfg.name) || extCatNames[key] || '';
    }
    function setHeroCategory(catKey) {
        var pk = 'cat:' + catKey;
        if (pk === homeState.hero.pendingKey) return;
        homeState.hero.pendingKey = pk;
        if (homeState.hero.timer) clearTimeout(homeState.hero.timer);
        homeState.hero.timer = setTimeout(function () {
            homeState.hero.timer = null;
            applyCategoryHero(catKey);
        }, HOME.HERO_DEBOUNCE_MS);
    }
    function applyCategoryHero(catKey) {
        if (!ensureHeroDom()) return;
        var c = homeState.hero.cat;
        homeState.hero.key = 'cat:' + catKey;
        homeState.hero.pendingKey = homeState.hero.key;
        if (c.key === catKey && c.list.length) {
            showCategoryItem(c.index, false);
            return;
        }
        homeState.hero.gen++;
        stopHeroTrailer();
        resetHeroRing();
        stopCategoryTimers();
        var seq = ++c.seq;
        c.key = catKey;
        c.list = [];
        c.index = 0;
        renderCategoryDots();
        setCategoryArrows(false);
        if (!window.CategoryBanners) { renderCategoryPlaceholder(catKey, true); return; }
        var shown = false;
        c.placeholderTimer = setTimeout(function () {
            c.placeholderTimer = null;
            if (seq === c.seq && !shown) renderCategoryPlaceholder(catKey, false);
        }, HOME.CATEGORY_PLACEHOLDER_MS);
        function first(list) {
            if (seq !== c.seq || shown || !list.length) return;
            shown = true;
            c.list = list;
            showCategoryItem(0, false);
        }
        CategoryBanners.get(catKey, first).then(function (list) {
            if (seq !== c.seq) return;
            if (c.placeholderTimer) { clearTimeout(c.placeholderTimer); c.placeholderTimer = null; }
            if (!list.length) { if (!shown) renderCategoryPlaceholder(catKey, true); return; }
            if (!shown) { first(list); return; }
            var cur = c.list[c.index];
            c.list = list;
            var idx = list.indexOf(cur);
            c.index = idx === -1 ? 0 : idx;
            renderCategoryDots();
            setCategoryArrows(list.length > 1);
        });
    }
    function renderCategoryPlaceholder(catKey, empty) {
        homeState.hero.item = null;
        var t = el('home-hero-title');
        if (t) t.textContent = categoryName(catKey);
        var m = el('home-hero-meta');
        if (m) m.textContent = empty ? 'Категория' : 'Подбираем фильмы…';
        var o = el('home-hero-overview');
        if (o) o.textContent = '';
        homeState.hero.logoKey = null;
        setHeroLogoState(false);
        var poster = (typeof POSTER_URLS !== 'undefined' && POSTER_URLS[catKey]) || '';
        applyHeroBackdrop(poster, '');
    }
    function showCategoryItem(idx, fade) {
        var c = homeState.hero.cat;
        if (!c.key || !c.list.length) return;
        var n = c.list.length;
        idx = ((idx % n) + n) % n;
        stopCategoryTimers();
        stopHeroTrailer();
        resetHeroRing();
        var gen = ++homeState.hero.gen;
        var hero = el('home-hero');
        if (!fade || !hero) { renderCategoryItem(idx, gen, null); return; }
        hero.classList.add('home-hero-fading');
        var item = c.list[idx];
        var faded = false, ready = false, rendered = false, shown = false;
        var reveal = function () {
            if (shown || gen !== homeState.hero.gen) return;
            shown = true;
            if (c.fadeTimer) { clearTimeout(c.fadeTimer); c.fadeTimer = null; }
            hero.classList.remove('home-hero-fading');
        };
        var tryRender = function () {
            if (rendered || !faded || !ready || gen !== homeState.hero.gen) return;
            rendered = true;
            if (c.fadeTimer) { clearTimeout(c.fadeTimer); c.fadeTimer = null; }
            renderCategoryItem(idx, gen, reveal);
            c.fadeTimer = setTimeout(reveal, HOME.CATEGORY_REVEAL_MAX_MS);
        };
        preloadBackdrop(item && item.backdrop_path, function () { ready = true; tryRender(); });
        c.fadeTimer = setTimeout(function () {
            c.fadeTimer = null;
            faded = true;
            if (!ready) {
                c.fadeTimer = setTimeout(function () { ready = true; tryRender(); }, HOME.CATEGORY_REVEAL_MAX_MS);
            }
            tryRender();
        }, HOME.CATEGORY_FADE_MS);
    }
    function preloadCategoryNeighbours(idx) {
        var c = homeState.hero.cat;
        var n = c.list.length;
        if (n < 2) return;
        var next = c.list[(idx + 1) % n];
        var prev = c.list[(idx - 1 + n) % n];
        preloadBackdrop(next && next.backdrop_path, null);
        if (prev !== next) preloadBackdrop(prev && prev.backdrop_path, null);
    }
    function renderCategoryItem(idx, gen, onBackdrop) {
        var c = homeState.hero.cat;
        var item = c.list[idx];
        if (!item) return;
        c.index = idx;
        var k = heroKey(item);
        homeState.hero.item = item;
        homeState.hero.trailerUrl = null;
        homeState.hero.trailerSearched = false;
        homeState.heroDetails[k] = item;
        renderHero(item, item, onBackdrop);
        var m = el('home-hero-meta');
        setHeroMeta(m, categoryName(c.key) + '  •  ' + heroMetaText(item, item));
        applyHeroLogo(item, k);
        renderCategoryDots();
        setCategoryArrows(c.list.length > 1);
        preloadNearLogos(c.list, idx);
        preloadCategoryNeighbours(idx);
        c.timer = setTimeout(function () {
            c.timer = null;
            advanceCategory(gen);
        }, HOME.CATEGORY_ROTATE_MS);
        if (heroTrailersOn()) startTrailerCountdown(item, item, gen);
        else hideHeroRing();
    }
    function advanceCategory(gen) {
        var c = homeState.hero.cat;
        if (!c.key || gen !== homeState.hero.gen) return;
        if (!isHomeVisible() || playerBusy() || moduleLoaderUp() ||
            (window.AppState && AppState.screensaverActive)) {
            c.timer = setTimeout(function () {
                c.timer = null;
                advanceCategory(gen);
            }, HOME.CATEGORY_ROTATE_MS);
            return;
        }
        if (c.list.length < 2) {
            showCategoryItem(c.index, false);
            return;
        }
        showCategoryItem(c.index + 1, true);
    }
    function stepCategory(delta) {
        var c = homeState.hero.cat;
        if (!c.key || c.list.length < 2) return true;
        showCategoryItem(c.index + delta, true);
        return true;
    }
    function isHeroButton(f) {
        return !!(f && (f.id === 'home-play-btn' || f.id === 'home-prev-btn' || f.id === 'home-next-btn'));
    }
    function ringBar() { return document.querySelector('#home-hero-ring .home-ring-bar'); }
    function runHeroRing() {
        stopRingTick();
        var ring = el('home-hero-ring');
        if (ring) ring.hidden = false;
        var bar = ringBar();
        if (!bar) return;
        bar.style.strokeDashoffset = HOME.RING_LEN;
        var started = Date.now();
        homeState.hero.ringTick = setInterval(function () {
            var p = Math.min(1, (Date.now() - started) / HOME.TRAILER_DELAY_MS);
            if (!bar.isConnected) { stopRingTick(); return; }
            bar.style.strokeDashoffset = (HOME.RING_LEN * (1 - p)).toFixed(1);
            if (p >= 1) stopRingTick();
        }, HOME.RING_TICK_MS);
    }
    function stopRingTick() {
        if (homeState.hero.ringTick) {
            clearInterval(homeState.hero.ringTick);
            homeState.hero.ringTick = null;
        }
    }
    function resetHeroRing() {
        if (homeState.hero.ringTimer) {
            clearTimeout(homeState.hero.ringTimer);
            homeState.hero.ringTimer = null;
        }
        homeState.hero.ringDone = false;
        hideHeroRing();
        var bar = ringBar();
        if (bar) bar.style.strokeDashoffset = HOME.RING_LEN;
    }
    function hideHeroRing() {
        stopRingTick();
        var ring = el('home-hero-ring');
        if (ring) ring.hidden = true;
    }
    function focusedIsHomeCard() {
        var f = document.querySelector('.focused');
        return !!(f && findCardPosition(f));
    }
    function focusedIsHeroCard() {
        var f = document.querySelector('.focused');
        if (homeState.hero.cat.key && isHeroButton(f)) return true;
        if (!f || !f.dataset || !findCardPosition(f)) return false;
        if (f.dataset.homeCat) return f.dataset.homeCat === homeState.hero.cat.key;
        var items = homeState.data[f.dataset.homeKey];
        var idx = parseInt(f.dataset.itemIndex, 10);
        if (!items || isNaN(idx) || !items[idx]) return false;
        return heroKey(items[idx]) === homeState.hero.key;
    }
    function startTrailerCountdown(item, details, gen) {
        if (gen !== homeState.hero.gen) return;
        if (!isHomeVisible() || playerBusy() || moduleLoaderUp()) return;
        if (!heroTrailersOn()) { hideHeroRing(); return; }
        runHeroRing();
        homeState.hero.ringTimer = setTimeout(function () {
            homeState.hero.ringTimer = null;
            if (gen !== homeState.hero.gen) return;
            homeState.hero.ringDone = true;
            if (!isHomeVisible() || playerBusy() || !focusedIsHeroCard()) { hideHeroRing(); return; }
            if (!heroTrailersOn()) { hideHeroRing(); return; }
            if (homeState.hero.trailerUrl) {
                startHeroTrailer(homeState.hero.trailerUrl, gen);
                return;
            }
            if (homeState.hero.trailerSearched) { hideHeroRing(); return; }
            findHeroTrailer(item, details, gen);
        }, HOME.TRAILER_DELAY_MS);
    }
    function findHeroTrailer(item, details, gen) {
        var src = details || item || {};
        var mt = item.media_type || 'movie';
        var cacheKey = String(item.id || '') + '_' + mt;
        var title = itemTitle(src) !== 'Без названия' ? itemTitle(src) : itemTitle(item);
        var getShared = window.getCachedRutubeTrailer;
        var putShared = window.putCachedRutubeTrailer;
        var shared = getShared ? getShared(cacheKey) : null;
        if (shared) {
            onTrailerFound(shared.url, gen);
            return;
        }
        if (typeof window.fetchRutubeTrailer !== 'function') { onTrailerMissing(gen); return; }
        var orig = src.original_title || src.original_name || '';
        var date = src.release_date || src.first_air_date ||
            (item.release_date || item.first_air_date || '');
        var find = window.fetchRutubeTrailerCached
            ? window.fetchRutubeTrailerCached({ id: item.id, type: item.media_type }, title, orig, date)
            : window.fetchRutubeTrailer(title, orig, date);
        Promise.resolve(find).then(function (res) {
            if (gen !== homeState.hero.gen) return;
            if (res && res.url) {
                if (putShared) putShared(cacheKey, res.url, res.title || title);
                onTrailerFound(res.url, gen);
            } else {
                onTrailerMissing(gen);
            }
        }).catch(function (e) {
            console.warn('🏠 Поиск трейлера не удался:', e && e.message);
            onTrailerMissing(gen);
        });
    }
    function onTrailerFound(url, gen) {
        if (gen !== homeState.hero.gen) return;
        homeState.hero.trailerUrl = url;
        homeState.hero.trailerSearched = true;
        if (homeState.hero.ringDone && !playerBusy() && focusedIsHeroCard()) startHeroTrailer(url, gen);
        else hideHeroRing();
    }
    function onTrailerMissing(gen) {
        if (gen !== homeState.hero.gen) return;
        homeState.hero.trailerSearched = true;
        hideHeroRing();
    }
    function hlsUrl(url) {
        if (typeof window.wrapRutubeHls === 'function') return window.wrapRutubeHls(url);
        return url;
    }
    function startHeroTrailer(url, gen) {
        if (!url || gen !== homeState.hero.gen) return;
        if (!isHomeVisible() || playerBusy()) return;
        if (!heroTrailersOn()) { hideHeroRing(); return; }
        var hero = el('home-hero');
        var media = el('home-hero-media');
        if (!hero || !media) return;
        stopHeroTrailer(true);
        hideHeroRing();
        var nativeApi = heroNativeApi();
        var video = nativeApi ? createNativeTrailer(hero) : document.createElement('video');
        video.id = 'home-hero-video';
        video.className = 'home-hero-video';
        video.muted = true;
        video.volume = 0;
        var catMode = !!homeState.hero.cat.key;
        video.loop = !catMode;
        video.autoplay = true;
        video.playsInline = true;
        video.setAttribute('playsinline', '');
        video.controls = false;
        video.removeAttribute('controls');
        video.setAttribute('disableremoteplayback', '');
        media.appendChild(video);
        homeState.hero.video = video;
        if (hero.classList.contains('home-hero-backdrop-overlay')) {
            fitTrailerBox(video);
        } else if (heroTvPlayer()) {
            fitTrailerBox(video);
            video.style.left = 'auto';
            video.style.right = '0';
            video.style.width = 'var(--trailer-w, 100%)';
        }
        var volumeStarted = false;
        function startVolumeFade() {
            if (volumeStarted || homeState.hero.video !== video) return;
            volumeStarted = true;
            try { video.muted = false; video.volume = 0; } catch (e) { }
            var vol = 0;
            video._volumeTimer = setInterval(function () {
                vol = Math.min(1, vol + 0.1);
                try { video.volume = vol; } catch (e) { }
                if (vol >= 1 && video._volumeTimer) {
                    clearInterval(video._volumeTimer);
                    video._volumeTimer = null;
                }
            }, 1000);
        }
        function revealVideo() {
            if (homeState.hero.video !== video) return;
            if (video.classList.contains('home-hero-video-on')) return;
            fitTrailerBox(video);
            video.classList.add('home-hero-video-on');
            hero.classList.add('home-hero-playing');
        }
        video.addEventListener('loadedmetadata', function () { fitTrailerBox(video); });
        video.addEventListener('resize', function () { fitTrailerBox(video); });
        video.addEventListener('playing', function () {
            revealVideo();
            startVolumeFade();
        });
        video.addEventListener('timeupdate', function () {
            if (video.currentTime > 0) revealVideo();
            startVolumeFade();
        });
        if (catMode) {
            var catGuard = function () {
                if (homeState.hero.video !== video) return;
                var c = homeState.hero.cat;
                if (c.timer) clearTimeout(c.timer);
                var d = video.duration;
                var ms = (d && isFinite(d)) ? Math.round(d * 1000) + 15000 : 5 * 60 * 1000;
                c.timer = setTimeout(function () {
                    c.timer = null;
                    advanceCategory(gen);
                }, ms);
            };
            var catNext = function () {
                if (homeState.hero.video === video) advanceCategory(gen);
            };
            video.addEventListener('playing', catGuard);
            video.addEventListener('ended', catNext);
            video.addEventListener('error', function () {
                setTimeout(function () {
                    if (video._trailerRetrying) { video._trailerRetrying = false; return; }
                    catNext();
                }, 0);
            });
        }
        if (nativeApi) {
            startNativeTrailer(video, nativeApi, hlsUrl(url));
        } else if (window.trailerUsesHlsJs ? window.trailerUsesHlsJs() : (window.Hls && Hls.isSupported())) {
            var hls = new Hls({
                maxBufferSize: 30 * 1024 * 1024,
                maxBufferLength: 10,
                startLevel: 2,
                capLevelToPlayerSize: true,
                enableWorker: true
            });
            hls.loadSource(hlsUrl(url));
            hls.attachMedia(video);
            hls.on(Hls.Events.MANIFEST_PARSED, function () {
                if (homeState.hero.video !== video) return;
                video.play().catch(function () { });
            });
            if (catMode) {
                hls.on(Hls.Events.ERROR, function (ev, data) {
                    if (data && data.fatal && homeState.hero.video === video) advanceCategory(gen);
                });
            }
            homeState.hero.hls = hls;
        } else {
            if (typeof window.setTrailerVideoSrc === 'function') window.setTrailerVideoSrc(video, url);
            else video.src = hlsUrl(url);
            video.play().catch(function () { });
        }
        startHeroWatchdog();
    }
    var TRAILER_WIDEN = 1.08;
    function heroTvPlayer() {
        return !!(window.AppState && (AppState.platform === 'webos' || AppState.platform === 'vidaa' || AppState.tizenApp) &&
            typeof window.trailerUsesHlsJs === 'function' && !window.trailerUsesHlsJs());
    }
    function fitTrailerBox(video) {
        var hero = el('home-hero');
        if (!hero || !video) return;
        var vw = video.videoWidth, vh = video.videoHeight;
        var ar = (vw && vh) ? vw / vh : 16 / 9;
        if (!(ar >= 1.2 && ar <= 2.5)) ar = 16 / 9;
        var tvPlayer = heroTvPlayer();
        var h = hero.clientHeight - 2;
        var w = Math.min(hero.clientWidth, Math.round(h * ar * (tvPlayer ? 1 : TRAILER_WIDEN)));
        if (w > 0) hero.style.setProperty('--trailer-w', w + 'px');
        if (typeof window.noteRutubeFrame === 'function') {
            window.noteRutubeFrame('кадр ' + (vw && vh ? vw + '×' + vh : '?') + ', блок ' + w + '×' + h +
                (tvPlayer ? ' (плеер ТВ)' : ''));
        }
    }
    var heroNative = { seq: 0, video: null, syncQueued: false, listening: false };
    var NATIVE_STOP_DELAY_MS = 120;
    function heroNativeApi() {
        if (!(window.AndroidJS && typeof AndroidJS.heroTrailerStart === 'function')) return null;
        try { if (localStorage.getItem('heroNativeTrailer') === '0') return null; } catch (e) { }
        return AndroidJS;
    }
    function createNativeTrailer(hero) {
        var v = document.createElement('div');
        var muted = true;
        var volume = 0;
        v._nativeTrailer = true;
        v._ntId = 0;
        v.paused = true;
        v.currentTime = 0;
        v.duration = NaN;
        v.videoWidth = 0;
        v.videoHeight = 0;
        v.ended = false;
        v.loop = false;
        function pushVolume() {
            if (!v._ntId) return;
            try { AndroidJS.heroTrailerVolume(v._ntId, muted ? 0 : volume); } catch (e) { }
        }
        Object.defineProperty(v, 'muted', {
            get: function () { return muted; },
            set: function (x) { muted = !!x; pushVolume(); }
        });
        Object.defineProperty(v, 'volume', {
            get: function () { return volume; },
            set: function (x) { volume = Math.max(0, Math.min(1, +x || 0)); pushVolume(); }
        });
        v.pause = function () {
            v.paused = true;
            if (v._ntId) { try { AndroidJS.heroTrailerPause(v._ntId); } catch (e) { } }
        };
        v.play = function () {
            v.paused = false;
            if (v._ntId) { try { AndroidJS.heroTrailerPlay(v._ntId); } catch (e) { } }
        };
        v.load = function () { };
        if (!hero.classList.contains('home-hero-backdrop-overlay')) {
            hero.classList.add('home-hero-backdrop-overlay');
            v._addedOverlay = true;
        }
        return v;
    }
    function startNativeTrailer(v, api, src) {
        heroNative.seq++;
        v._ntId = heroNative.seq;
        heroNative.video = v;
        listenNativeLayout();
        var a = document.createElement('a');
        a.href = src;
        var r = v.getBoundingClientRect();
        var ok = false;
        try {
            ok = api.heroTrailerStart(v._ntId, a.href, !!v.loop, r.left, r.top, r.width, r.height, window.innerWidth);
        } catch (e) { ok = false; }
        if (!ok) {
            v._ntId = 0;
            setTimeout(function () { fireNative(v, 'error'); }, 0);
            return;
        }
        v.paused = false;
        if (window.rutubeTrailerDiag && typeof rutubeTrailerDiag.video === 'string') {
            var cut = rutubeTrailerDiag.video.lastIndexOf(' · ');
            rutubeTrailerDiag.video = (cut >= 0 ? rutubeTrailerDiag.video.slice(0, cut) : rutubeTrailerDiag.video) + ' · плеер Android';
        }
    }
    function fireNative(v, name) {
        var ev = document.createEvent('Event');
        ev.initEvent(name, false, false);
        v.dispatchEvent(ev);
    }
    window.onAndroidHeroTrailer = function (id, name, data) {
        var v = heroNative.video;
        if (!v || v._ntId !== id) return;
        data = data || {};
        if (name === 'ready') {
            document.documentElement.classList.add('hero-native-hole');
        } else if (name === 'size') {
            v.videoWidth = data.w || 0;
            v.videoHeight = data.h || 0;
            fireNative(v, 'loadedmetadata');
            queueNativeSync();
        } else if (name === 'playing') {
            v.currentTime = Math.max(data.t || 0, 0.01);
            if (data.d) v.duration = data.d;
            beginNativeReveal(v, function () {
                fireNative(v, 'playing');
                queueNativeSync();
            });
        } else if (name === 'ended' || name === 'error') {
            v.paused = true;
            v.ended = name === 'ended';
            fireNative(v, name);
        }
    };
    function beginNativeReveal(v, done) {
        if (v._revealed) { done(); return; }
        v._revealed = true;
        var media = el('home-hero-media');
        var bd = el('home-hero-backdrop');
        var img = (bd && !bd.classList.contains('home-hero-empty')) ? bd.querySelector('.home-hero-bd-img') : null;
        if (!media) { done(); return; }
        var cover = img ? img.cloneNode(false) : document.createElement('div');
        cover.removeAttribute('id');
        cover.className = 'home-hero-native-fade';
        var go = function () {
            if (heroNative.video !== v) return;
            media.appendChild(cover);
            v._fade = cover;
            done();
            requestAnimationFrame(function () {
                requestAnimationFrame(function () { cover.style.opacity = '0'; });
            });
            setTimeout(function () {
                if (cover.parentNode) cover.parentNode.removeChild(cover);
                if (v._fade === cover) v._fade = null;
            }, 900);
        };
        if (img && typeof cover.decode === 'function') cover.decode().then(go, go);
        else go();
    }
    function stopNativeTrailer(v, now) {
        var id = v._ntId;
        v._ntId = 0;
        if (heroNative.video === v) heroNative.video = null;
        closeNativeHole(v);
        if (!id) return;
        if (now) {
            try { AndroidJS.heroTrailerStop(id); } catch (e) { }
            return;
        }
        setTimeout(function () {
            try { AndroidJS.heroTrailerStop(id); } catch (e) { }
        }, NATIVE_STOP_DELAY_MS);
    }
    function closeNativeHole(v) {
        document.documentElement.classList.remove('hero-native-hole');
        var veil = el('hero-native-veil');
        if (veil && veil.parentNode) veil.parentNode.removeChild(veil);
        if (v._fade && v._fade.parentNode) v._fade.parentNode.removeChild(v._fade);
        v._fade = null;
        if (v._addedOverlay) {
            var hero = el('home-hero');
            if (hero) hero.classList.remove('home-hero-backdrop-overlay');
        }
    }
    function veilNativeTrailer(sec) {
        if (!heroNative.video) return;
        var veil = document.createElement('div');
        veil.id = 'hero-native-veil';
        veil.className = 'hero-native-veil';
        document.body.appendChild(veil);
        void veil.offsetWidth;
        veil.style.transition = 'opacity ' + sec + 's cubic-bezier(0.4, 0, 0.6, 1)';
        veil.style.opacity = '1';
    }
    function listenNativeLayout() {
        if (heroNative.listening) return;
        heroNative.listening = true;
        window.addEventListener('resize', queueNativeSync);
        document.addEventListener('scroll', function (e) {
            var v = heroNative.video;
            var t = e.target;
            if (!v) return;
            if (t !== document && !(t && t.contains && t.contains(v))) return;
            queueNativeSync();
        }, true);
    }
    function queueNativeSync() {
        if (!heroNative.video || heroNative.syncQueued) return;
        heroNative.syncQueued = true;
        requestAnimationFrame(function () {
            heroNative.syncQueued = false;
            var v = heroNative.video;
            if (!v || !v._ntId) return;
            var r = v.getBoundingClientRect();
            try { AndroidJS.heroTrailerRect(v._ntId, r.left, r.top, r.width, r.height, window.innerWidth); } catch (e) { }
        });
    }
    function startHeroWatchdog() {
        stopHeroWatchdog();
        homeState.hero.watchdog = setInterval(function () {
            if (!homeState.hero.video) { stopHeroWatchdog(); return; }
            if (isHomeVisible() && !playerBusy() && focusedIsHeroCard()) return;
            if (homeState.hero.timer && isHomeVisible() && !playerBusy() && focusedIsHomeCard()) {
                stopHeroTrailer();
                resetHeroRing();
                return;
            }
            suspendHero(!isHomeVisible() || playerBusy());
        }, HOME.WATCHDOG_MS);
    }
    function stopHeroWatchdog() {
        if (homeState.hero.watchdog) {
            clearInterval(homeState.hero.watchdog);
            homeState.hero.watchdog = null;
        }
    }
    var heroTeardownQueue = [];
    var heroTeardownJob = false;
    function queueHeroTeardown(video, hls) {
        if (hls) {
            heroTeardownQueue.push(function () { hls.stopLoad(); });
            heroTeardownQueue.push(function () { hls.detachMedia(); });
            heroTeardownQueue.push(function () { hls.destroy(); });
        }
        if (video) {
            heroTeardownQueue.push(function () {
                if (!video.hasAttribute('src') && !video.currentSrc) return;
                video.removeAttribute('src');
                video.load();
            });
        }
        scheduleHeroTeardown();
    }
    function scheduleHeroTeardown() {
        if (heroTeardownJob || !heroTeardownQueue.length) return;
        heroTeardownJob = true;
        var run = function (deadline) {
            heroTeardownJob = false;
            if (window.navHold && !(deadline && deadline.didTimeout)) { scheduleHeroTeardown(); return; }
            var step = heroTeardownQueue.shift();
            if (step) { try { step(); } catch (e) { } }
            scheduleHeroTeardown();
        };
        if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(run, { timeout: 1500 });
        else setTimeout(run, 600);
    }
    function flushHeroTeardown() {
        while (heroTeardownQueue.length) {
            try { heroTeardownQueue.shift()(); } catch (e) { }
        }
    }
    function stopHeroTrailer(now) {
        stopHeroWatchdog();
        var hero = el('home-hero');
        if (hero) hero.classList.remove('home-hero-playing');
        var hls = homeState.hero.hls;
        homeState.hero.hls = null;
        var video = homeState.hero.video || el('home-hero-video');
        homeState.hero.video = null;
        if (video) {
            if (video._volumeTimer) {
                clearInterval(video._volumeTimer);
                video._volumeTimer = null;
            }
            try { video.muted = true; video.pause(); } catch (e) { }
            if (video.parentNode) video.parentNode.removeChild(video);
        }
        if (navPause.video && navPause.video === video) navPause.video = null;
        if (video && video._nativeTrailer) stopNativeTrailer(video, now);
        else if (hls || video) queueHeroTeardown(video, hls);
        if (now) flushHeroTeardown();
    }
    var navPause = { video: null, timer: null };
    function pauseTrailerForNav() {
        var v = homeState.hero.video;
        if (!v) return;
        if (navPause.video !== v) {
            if (v.paused) return;
            navPause.video = v;
            try { v.pause(); } catch (e) { }
        }
        if (navPause.timer) clearTimeout(navPause.timer);
        navPause.timer = setTimeout(resumeTrailerAfterNav, HOME.NAV_PAUSE_RESUME_MS);
    }
    function resumeTrailerAfterNav() {
        navPause.timer = null;
        var v = navPause.video;
        navPause.video = null;
        if (!v || homeState.hero.video !== v) return;
        if (!isHomeVisible() || playerBusy()) return;
        try {
            var p = v.play();
            if (p && p.catch) p.catch(function () { });
        } catch (e) { }
    }
    function pauseHeroForExit() {
        homeState.hero.gen++;
        if (homeState.hero.timer) { clearTimeout(homeState.hero.timer); homeState.hero.timer = null; }
        stopCategoryTimers();
        resetHeroRing();
        var video = homeState.hero.video || el('home-hero-video');
        if (video) { try { video.muted = true; video.pause(); } catch (e) { } }
    }
    function suspendHero(now) {
        homeState.hero.gen++;
        if (homeState.hero.timer) { clearTimeout(homeState.hero.timer); homeState.hero.timer = null; }
        stopCategoryTimers();
        homeState.hero.key = null;
        homeState.hero.pendingKey = null;
        resetHeroRing();
        stopHeroTrailer(now);
    }
    function rearmHeroTrailer() {
        if (!isHomeVisible() || !heroTrailersOn()) return;
        var f = document.querySelector('.focused');
        if (!f || !findCardPosition(f)) return;
        homeState.hero.pendingKey = null;
        setHeroFromCard(f);
    }
    function userCardWidth() {
        try {
            if (window.UICustomizer && typeof UICustomizer.getCardSize === 'function') {
                var s = UICustomizer.getCardSize();
                if (s && s.width) return s.width;
            }
        } catch (e) { }
        return 0;
    }
    function tileGeometry(cardW, posterH, availW) {
        var labelH = Math.max(HOME.CATEGORY_LABEL_MIN_PX,
            Math.min(HOME.CATEGORY_LABEL_PX, Math.round(posterH * 0.12)));
        var w = Math.round(cardW * 2.08);
        if (availW && w > availW * HOME.CATEGORY_TILE_MAX_SHARE) w = Math.round(availW * HOME.CATEGORY_TILE_MAX_SHARE);
        var imgH = Math.round(w * 9 / 16);
        return { w: w, imgH: imgH, labelH: labelH, h: imgH + labelH };
    }
    function applyCardCss(g) {
        var key = g.w + 'x' + g.h;
        if (homeState.cardCssKey === key) return;
        homeState.cardCssKey = key;
        homeState.cardWidth = g.w;
        var vp = window.uiViewport;
        var dpr = (window.devicePixelRatio || 1) * (vp ? vp.native / vp.width : 1);
        homeState.tileImgSize = g.w * dpr <= 400 ? 'w300' : 'w780';
        var st = el('home-card-style');
        if (!st) {
            st = document.createElement('style');
            st.id = 'home-card-style';
            document.head.appendChild(st);
        }
        st.textContent =
            '.catalog-row-card.home-card,' +
            '.catalog-row-viewport .catalog-row-card.home-card{' +
            'flex:0 0 ' + g.w + 'px!important;width:' + g.w + 'px!important;height:' + g.h + 'px!important}' +
            '.catalog-row-card.home-card .torrent-poster,' +
            '.catalog-row-viewport .catalog-row-card.home-card .torrent-poster,' +
            '.catalog-row-card.home-card .row-poster-img{' +
            'width:' + g.w + 'px!important;height:' + g.imgH + 'px!important}' +
            '.home-tile-label{height:' + g.labelH + 'px;line-height:' + g.labelH + 'px;' +
            'font-size:' + Math.round(g.labelH * 0.5) + 'px}' +
            '.home-cat-mark{font-size:' + Math.round(g.imgH * 0.34) + 'px}' +
            '.home-cat-text{font-size:' + Math.round(g.imgH * 0.3) + 'px}' +
            '.home-cat-text.home-cat-long{font-size:' + Math.round(g.imgH * 0.2) + 'px}' +
            '.home-cat-watermark{font-size:' + Math.round(g.imgH * 1.15) + 'px}';
    }
    function rowChrome() {
        var row = homeState.rowEls[homeState.activeRow];
        var cards = homeState.rows[homeState.activeRow];
        if (row && row.offsetHeight && cards && cards.length && cards[0].offsetHeight) {
            var c = row.offsetHeight - cards[0].offsetHeight;
            if (c > 20 && c < 220) return c;
        }
        return HOME.ROW_CHROME_FALLBACK_PX;
    }
    function cachedHeroTop(hero, mc, availH, availW) {
        var c = homeState.heroTopCache;
        if (c && c.h === availH && c.w === availW) return c.top;
        hero.style.marginTop = '0px';
        var mcTop = mc ? mc.getBoundingClientRect().top : 0;
        var top = Math.max(0, Math.round(hero.getBoundingClientRect().top - mcTop));
        homeState.heroTopCache = { h: availH, w: availW, top: top };
        return top;
    }
    function invalidateHeroTop() { homeState.heroTopCache = null; }
    window.invalidateHomeLayoutCache = invalidateHeroTop;
    function layoutHome() {
        if (cover.on) { cover.layoutPending = true; return; }
        var hero = ensureHeroDom();
        if (!hero || !isHomeVisible()) return;
        var mc = el('main-container');
        var avail = (mc && mc.clientHeight) || window.innerHeight || 720;
        var availW = (mc && mc.clientWidth) || 0;
        var needScrollReset = !!(mc && mc.scrollTop);
        var chrome = rowChrome();
        var heroTop = cachedHeroTop(hero, mc, avail, availW);
        var free = Math.max(200, avail - heroTop - HOME.BOTTOM_PAD_PX);
        var heroMin = Math.min(HOME.HERO_MIN_H, Math.round(free * HOME.HERO_MIN_SHARE));
        var rowBlock = Math.round(free * HOME.ROW_SHARE);
        var maxRow = free - heroMin;
        if (rowBlock > maxRow) rowBlock = maxRow;
        var w = Math.round((rowBlock - chrome) / HOME.CARD_ASPECT);
        var lim = userCardWidth();
        if (lim && w > lim) w = lim;
        w = Math.max(HOME.CARD_MIN_W, Math.min(HOME.CARD_MAX_W, w));
        var posterH = Math.round(w * HOME.CARD_ASPECT);
        var tile = tileGeometry(w, posterH, availW);
        var heroH = Math.max(heroMin, free - (tile.h + chrome));
        if (needScrollReset) mc.scrollTop = 0;
        applyCardCss(tile);
        hero.style.marginTop = (-heroTop) + 'px';
        hero.style.height = (heroH + heroTop) + 'px';
        if (heroAmbient) heroAmbient.box.style.top = (heroH + heroTop) + 'px';
        if (homeState.hero.video) fitTrailerBox(homeState.hero.video);
    }
    function createHomeCard(item, key, index) {
        var title = itemTitle(item);
        var mt = item.media_type || 'movie';
        var card = document.createElement('div');
        card.className = 'torrent-card catalog-card catalog-row-card home-card';
        card.dataset.homeKey = key;
        card.dataset.itemIndex = index;
        card.dataset.itemId = item.id;
        card.dataset.mediaType = mt;
        card.dataset.title = title;
        card.innerHTML =
            '<div class="torrent-poster">' +
            '<div class="row-poster-img"><div class="no-poster catalog-poster-loading"></div></div>' +
            '</div>' +
            '<div class="home-tile-label">' + esc(title) + '</div>';
        if (item.isHistoryItem) setCardProgress(card, item.resume);
        return card;
    }
    function setCardProgress(card, r) {
        var pct = (r && r.duration > 0) ? Math.min(100, Math.max(0, r.timecode / r.duration * 100)) : 0;
        var bar = card._progressBar;
        if (!(pct > 0)) {
            if (bar) bar.parentNode.style.display = 'none';
            return;
        }
        if (!bar) {
            var poster = card.querySelector('.torrent-poster');
            if (!poster) return;
            var track = document.createElement('div');
            track.className = 'home-card-progress';
            bar = document.createElement('i');
            track.appendChild(bar);
            poster.appendChild(track);
            card._progressBar = bar;
        }
        bar.parentNode.style.display = '';
        bar.style.width = pct.toFixed(1) + '%';
    }
    function createCategoryTile(item, key, index) {
        var card = document.createElement('div');
        card.className = 'torrent-card catalog-card catalog-row-card home-card home-cat-tile';
        card.dataset.homeKey = key;
        card.dataset.itemIndex = index;
        card.dataset.homeCat = item.catKey;
        card.dataset.title = item.name;
        card.dataset.posterLoaded = '1';
        card.innerHTML =
            '<div class="torrent-poster">' +
            '<div class="row-poster-img">' + categoryTileArt(item.catKey) + '</div>' +
            '</div>' +
            '<div class="home-tile-label">' + esc(item.name) + '</div>';
        return card;
    }
    var CATEGORY_ART = {
        halloween: { icon: 'pumpkin', c1: '#ff8a1f', c2: '#3d1403' },
        newyear: { icon: 'snowflake', c1: '#3b88d6', c2: '#102744' },
        christmas: { icon: 'gift', c1: '#c93d4b', c2: '#3c1020' },
        holiday_classics: { icon: 'star', c1: '#b9993e', c2: '#3d2b0b' },
        movie: { icon: 'film', c1: '#e5383b', c2: '#33090e' },
        tv: { icon: 'tv-retro', c1: '#3a86ff', c2: '#0a1a40' },
        cartoons: { icon: 'balloons', c1: '#ffb703', c2: '#4d2a00' },
        cartoons_tv: { icon: 'child-head', c1: '#14c9a0', c2: '#03302a' },
        anime: { icon: 'dragon', c1: '#b86bff', c2: '#250b3d' },
        rus: { icon: 'flag', c1: '#2f6fd6', c2: '#7a1620' },
        kp_popular: { icon: 'fire-flame-curved', c1: '#ff6a00', c2: '#2b1000' },
        kp_pop_movies: { icon: 'clapperboard', c1: '#ff7f11', c2: '#2e1300' },
        kp_pop_series: { icon: 'screen', c1: '#f28c18', c2: '#2b1500' },
        kp_reality: { icon: 'screen', c1: '#f28c18', c2: '#2b1500' },
        kp_top250: { icon: 'trophy', c1: '#f2b705', c2: '#332500' },
        kp_top250_tv: { icon: 'medal', c1: '#e8a33d', c2: '#2e1d00' },
        kp_family: { icon: 'family', c1: '#ff9b42', c2: '#33190a' },
        kp_comics: { icon: 'bolt', c1: '#ff5e3a', c2: '#330d05' },
        kp_love: { icon: 'heart', c1: '#ff5a76', c2: '#3a0a16' },
        quadhd: { text: '4K', icon: 'diamond', c1: '#00b4d8', c2: '#031c4a' },
        legends: { icon: 'crown', c1: '#d9a62e', c2: '#261b00' }
    };
    var CATEGORY_ART_DEFAULT = { icon: 'film', c1: '#5a5f8a', c2: '#1c1d33' };
    function categoryTileArt(catKey) {
        var a = CATEGORY_ART[catKey] || CATEGORY_ART_DEFAULT;
        var mark = a.text
            ? '<span class="home-cat-mark home-cat-text">' + esc(a.text) + '</span>'
            : '<i class="fi fi-rr-' + a.icon + ' home-cat-mark"></i>';
        return '<div class="home-cat-art" style="--cat-c1:' + a.c1 + ';--cat-c2:' + a.c2 + '">' +
            '<i class="fi fi-rr-' + a.icon + ' home-cat-watermark"></i>' + mark + '</div>';
    }
    function createExtTile(item, key, index) {
        var card = document.createElement('div');
        card.className = 'torrent-card catalog-card catalog-row-card home-card home-cat-tile';
        card.dataset.homeKey = key;
        card.dataset.itemIndex = index;
        card.dataset.homeCat = 'ext:' + item.extList.id;
        card.dataset.title = item.name;
        card.dataset.posterLoaded = '1';
        var icon = item.icon || 'film';
        var label = item.text || item.name;
        var mark = item.icon && !item.text
            ? '<i class="fi fi-rr-' + icon + ' home-cat-mark"></i>'
            : '<span class="home-cat-mark home-cat-text' + (label.length > 7 ? ' home-cat-long' : '') + '">' + esc(label) + '</span>';
        card.innerHTML =
            '<div class="torrent-poster">' +
            '<div class="row-poster-img"><div class="home-cat-art" style="--cat-c1:' + item.c1 + ';--cat-c2:' + item.c2 + '">' +
            '<i class="fi fi-rr-' + icon + ' home-cat-watermark"></i>' + mark + '</div></div>' +
            '</div>' +
            '<div class="home-tile-label">' + esc(item.name) + '</div>';
        return card;
    }
    function createHomeRow(cfg, items, index, replaceCount) {
        var row = document.createElement('section');
        row.className = 'catalog-row home-row ' + HOME.HIDDEN_ROW_CLASS;
        row.dataset.homeKey = cfg.key;
        var header = document.createElement('div');
        header.className = 'catalog-row-header';
        header.innerHTML = '<h2 class="catalog-row-title">' + esc(cfg.name) + '</h2>' +
            '<div class="home-row-counter"></div>';
        row.appendChild(header);
        var carousel = document.createElement('div');
        carousel.className = 'catalog-row-carousel';
        var viewport = document.createElement('div');
        viewport.className = 'catalog-row-viewport';
        var track = document.createElement('div');
        track.className = 'catalog-row-track';
        if (window.AppState && AppState.homeRowTransform) {
            viewport.className += ' row-tx';
            viewport._txTrack = track;
        }
        if (cfg.key === TRENDING_ROW.key) trendingItemsSignature = JSON.stringify(items);
        homeState.data[cfg.key] = items;
        var cards = [];
        for (var i = 0; i < items.length; i++) {
            var card = items[i].catKey
                ? createCategoryTile(items[i], cfg.key, i)
                : items[i].extTile
                ? createExtTile(items[i], cfg.key, i)
                : createHomeCard(items[i], cfg.key, i);
            track.appendChild(card);
            cards.push(card);
        }
        viewport.appendChild(track);
        carousel.appendChild(viewport);
        row.appendChild(carousel);
        if (index == null) index = homeState.rowKeys.length;
        if (replaceCount == null) replaceCount = 0;
        homeState.rows.splice(index, replaceCount, cards);
        homeState.rowEls.splice(index, replaceCount, row);
        homeState.rowKeys.splice(index, replaceCount, cfg.key);
        homeState.rowCols.splice(index, replaceCount, 0);
        return row;
    }
    function updateRowCounters() {
        var total = homeState.rowEls.length;
        for (var i = 0; i < total; i++) {
            var c = homeState.rowEls[i].querySelector('.home-row-counter');
            if (!c) continue;
            if (total < 2) { c.textContent = ''; continue; }
            var next = i + 1 < total ? homeState.rowEls[i + 1].querySelector('.catalog-row-title') : null;
            var hint = next ? next.textContent : '';
            c.innerHTML = (hint ? '<span class="home-row-next">Дальше: ' + esc(hint) + '</span>' : '') +
                (i + 1) + ' / ' + total;
        }
    }
    function setPosterFallback(box, url) {
        return new Promise(function (resolve) {
            var img = new Image();
            img.style.cssText = 'width:100%;height:100%;object-fit:cover';
            img.className = 'loaded poster-instant';
            img.onload = function () {
                if (box.isConnected) { box.innerHTML = ''; box.appendChild(img); }
                resolve();
            };
            img.onerror = function () {
                if (box.isConnected) box.innerHTML = '<div class="no-poster">Нет постера</div>';
                resolve();
            };
            img.src = url;
        });
    }
    function loadCardPoster(card, item) {
        var box = card.querySelector('.row-poster-img');
        if (!box || !item) return Promise.resolve();
        return tileBackdropPath(item).then(function (path) {
            if (path) {
                return loadTileImg(box, tmdbImage(path, homeState.tileImgSize)).then(function (url) {
                    if (!url) return loadTilePoster(box, item);
                });
            }
            return loadTilePoster(box, item);
        });
    }
    function tileBackdropPath(item) {
        if (item.backdrop_path) return Promise.resolve(item.backdrop_path);
        if (item.backdropChecked || item.id == null) return Promise.resolve(null);
        var url = serverUrl() + '/api/tmdb/item?id=' + encodeURIComponent(item.id) +
            '&type=' + (item.media_type === 'tv' ? 'tv' : 'movie');
        return homeFetch(url).then(function (d) {
            item.backdropChecked = true;
            if (d && d.backdrop_path) item.backdrop_path = d.backdrop_path;
            if (d && d.overview && !item.overview) item.overview = d.overview;
            return item.backdrop_path || null;
        });
    }
    function loadTilePoster(box, item) {
        var url = item.poster_path ? posterUrlFor(item.poster_path) : '';
        if (!url) {
            box.innerHTML = '<div class="no-poster">Нет постера</div>';
            return Promise.resolve();
        }
        return loadTileImg(box, url).then(function (ok) {
            if (!ok && box.isConnected) box.innerHTML = '<div class="no-poster">Нет постера</div>';
        });
    }
    function loadTileImg(box, url) {
        return new Promise(function (resolve) {
            var queue = [];
            pushMirrors(queue, url);
            loadFirstImg(queue, HOME.TILE_IMG_TIMEOUT_MS, function (img, src) {
                if (!img) { resolve(null); return; }
                var insert = function () {
                    if (!box.isConnected) { resolve(null); return; }
                    img.className = 'loaded poster-instant';
                    box.innerHTML = '';
                    box.appendChild(img);
                    resolve(src);
                };
                if (typeof img.decode === 'function') img.decode().then(insert, insert);
                else insert();
            }, function () { return box.isConnected; });
        });
    }
    function processPosterQueue() {
        while (homeState.activePosterLoads < HOME.POSTER_CONCURRENCY &&
            homeState.posterQueue.length > 0) {
            var task = homeState.posterQueue.shift();
            if (!task.card.isConnected) { delete task.card.dataset.posterPending; continue; }
            homeState.activePosterLoads++;
            (function (card, item) {
                loadCardPoster(card, item)
                    .catch(function () { })
                    .then(function () {
                        if (card.dataset) delete card.dataset.posterPending;
                        homeState.activePosterLoads--;
                        setTimeout(processPosterQueue, 5);
                    });
            })(task.card, task.item);
        }
    }
    function loadRowPosters(index) {
        var cards = homeState.rows[index];
        if (!cards) return;
        var items = homeState.data[homeState.rowKeys[index]] || [];
        for (var i = 0; i < cards.length; i++) {
            var card = cards[i];
            var box = card.querySelector('.row-poster-img');
            if (card.dataset.posterPending === '1') continue;
            if (card.dataset.homeCat) continue;
            if (card.dataset.posterLoaded === '1' && box && box.querySelector('img')) continue;
            var idx = parseInt(card.dataset.itemIndex, 10);
            if (isNaN(idx) || !items[idx]) continue;
            card.dataset.posterLoaded = '1';
            card.dataset.posterPending = '1';
            homeState.posterQueue.push({ card: card, item: items[idx] });
        }
        processPosterQueue();
    }
    function prefetchNeighbourPosters(index) {
        if (homeState.prefetchTimer) clearTimeout(homeState.prefetchTimer);
        homeState.prefetchTimer = setTimeout(function () {
            homeState.prefetchTimer = null;
            if (homeState.activeRow !== index) return;
            warmNeighbours(index);
            loadRowPosters(index + 1);
            loadRowPosters(index - 1);
            prefetchHomeWindow();
        }, HOME.PREFETCH_DELAY_MS);
    }
    function warmRow(i) {
        var row = homeState.rowEls[i];
        if (row && i !== homeState.activeRow) row.classList.add(HOME.WARM_ROW_CLASS);
    }
    function warmNeighbours(index) {
        if (homeState.activeRow !== index) return;
        for (var i = 0; i < homeState.rowEls.length; i++) {
            if (Math.abs(i - index) > 1) homeState.rowEls[i].classList.remove(HOME.WARM_ROW_CLASS);
        }
        warmRow(index + 1);
        warmRow(index - 1);
    }
    function scheduleWarm(index) {
        if (homeState.warmTimer) clearTimeout(homeState.warmTimer);
        homeState.warmTimer = setTimeout(function () {
            homeState.warmTimer = null;
            if (homeState.activeRow !== index) return;
            if (typeof window.requestIdleCallback === 'function') {
                window.requestIdleCallback(function () { warmNeighbours(index); }, { timeout: HOME.WARM_IDLE_TIMEOUT_MS });
            } else {
                warmNeighbours(index);
            }
        }, HOME.WARM_DELAY_MS);
    }
    function resetPosterQueue() {
        for (var i = 0; i < homeState.posterQueue.length; i++) {
            var c = homeState.posterQueue[i].card;
            if (c && c.dataset) delete c.dataset.posterPending;
        }
        homeState.posterQueue = [];
        homeState.activePosterLoads = 0;
        if (homeState.prefetchTimer) {
            clearTimeout(homeState.prefetchTimer);
            homeState.prefetchTimer = null;
        }
    }
    function setActiveRow(index) {
        if (index < 0 || index >= homeState.rowEls.length) return false;
        var prev = homeState.activeRow;
        var changed = prev !== index;
        homeState.activeRow = index;
        for (var i = 0; i < homeState.rowEls.length; i++) {
            var cl = homeState.rowEls[i].classList;
            if (i === index) {
                cl.remove(HOME.HIDDEN_ROW_CLASS);
                cl.remove(HOME.WARM_ROW_CLASS);
            } else if (i === prev) {
                cl.add(HOME.HIDDEN_ROW_CLASS);
                cl.add(HOME.WARM_ROW_CLASS);
            } else {
                cl.add(HOME.HIDDEN_ROW_CLASS);
            }
        }
        homeState.lastRowKey = homeState.rowKeys[index];
        if (changed) invalidateFocus();
        layoutHome();
        loadRowPosters(index);
        scheduleWarm(index);
        prefetchNeighbourPosters(index);
        return true;
    }
    function getNavButtons() {
        var out = [];
        for (var i = 0; i < NAV_BUTTONS.length; i++) {
            var b = el(NAV_BUTTONS[i]);
            if (b && b.offsetParent !== null) out.push(b);
        }
        return out;
    }
    function playButton() {
        var b = el('home-play-btn');
        return (b && !b.hidden && b.offsetParent !== null) ? b : null;
    }
    function heroButtons() {
        var out = [];
        var ids = ['home-play-btn', 'home-prev-btn', 'home-next-btn'];
        for (var i = 0; i < ids.length; i++) {
            var b = el(ids[i]);
            if (b && !b.hidden && b.offsetParent !== null) out.push(b);
        }
        return out;
    }
    function focusHomeEl(target) {
        if (!target) return true;
        if (typeof updateFocusableElements === 'function') updateFocusableElements();
        var list = window.focusableElements;
        var idx = (list && list.indexOf) ? list.indexOf(target) : -1;
        if (idx !== -1 && typeof setFocus === 'function') setFocus(idx);
        else if (typeof focusEl === 'function') focusEl(target);
        return true;
    }
    function scrollToCard(card) {
        if (typeof window.scrollRowToCard === 'function') {
            window.scrollRowToCard(card);
            return;
        }
        var viewport = card.closest ? card.closest('.catalog-row-viewport') : null;
        if (!viewport || typeof getScrollX !== 'function' || typeof setScrollX !== 'function') return;
        var cur = getScrollX(viewport);
        var cr = card.getBoundingClientRect(), vr = viewport.getBoundingClientRect();
        var pad = 50, target = null;
        if (cr.left < vr.left + pad) target = cur + (cr.left - vr.left - pad);
        else if (cr.right > vr.right - pad) target = cur + (cr.right - vr.right + pad);
        if (target === null) return;
        setScrollX(viewport, target, true, 0.42);
    }
    function focusCard(ri, ci, noScroll) {
        var cards = homeState.rows[ri];
        if (!cards || !cards[ci]) return true;
        if (ri !== homeState.activeRow) setActiveRow(ri);
        homeState.rowCols[ri] = ci;
        homeState.lastRowKey = homeState.rowKeys[ri];
        homeState.lastColIndex = ci;
        focusHomeEl(cards[ci]);
        if (!noScroll) scrollToCard(cards[ci]);
        setHeroFromCard(cards[ci]);
        return true;
    }
    function setHeroFromCard(card) {
        if (card.dataset.homeCat) {
            setHeroCategory(card.dataset.homeCat);
            prefetchNearCats(card);
            return;
        }
        var items = homeState.data[card.dataset.homeKey];
        var idx = parseInt(card.dataset.itemIndex, 10);
        if (!items || isNaN(idx) || !items[idx]) return;
        setHeroItem(items[idx]);
        prefetchNearArt(items, idx);
        preloadNearLogos(items, idx);
    }
    var prefetchedRows = {};
    var prefetchGen = 0;
    var prefetchResumeTimer = null;
    var prefetchPaused = false;
    function homeAway() {
        return !isHomeVisible() || detailShownState(el('detail-view'));
    }
    function prefetchHomeWindow() {
        if (!window.PosterPrefetch || homeAway()) return;
        prefetchPaused = false;
        var active = homeState.activeRow;
        var count = homeState.rowKeys.length;
        if (!count || active < 0) return;
        var order = [active];
        for (var d = 1; d <= Math.max(HOME.PREFETCH_ROWS_AHEAD, HOME.PREFETCH_ROWS_BEHIND); d++) {
            if (d <= HOME.PREFETCH_ROWS_AHEAD && active + d < count) order.push(active + d);
            if (d <= HOME.PREFETCH_ROWS_BEHIND && active - d >= 0) order.push(active - d);
        }
        var tiles = [], art = [], catKeys = [];
        var seen = {};
        var add = function (list, url) { if (url && !seen[url]) { seen[url] = true; list.push(url); } };
        for (var o = 0; o < order.length; o++) {
            var r = order[o];
            var rowKey = homeState.rowKeys[r];
            var cards = homeState.rows[r];
            if (!rowKey || !cards || !cards.length || prefetchedRows[rowKey]) continue;
            prefetchedRows[rowKey] = true;
            var items = homeState.data[rowKey] || [];
            var pageLoads = Math.abs(r - active) <= 1;
            var n = 0;
            for (var c = 0; c < cards.length; c++) {
                var card = cards[c];
                if (card.dataset.homeCat) {
                    if (Math.abs(c - (homeState.rowCols[r] || 0)) <= HOME.ART_NEAR &&
                        catKeys.indexOf(card.dataset.homeCat) === -1) catKeys.push(card.dataset.homeCat);
                    continue;
                }
                var it = items[parseInt(card.dataset.itemIndex, 10)];
                if (!it) continue;
                if (!pageLoads) {
                    add(tiles, it.backdrop_path
                        ? tmdbImage(it.backdrop_path, homeState.tileImgSize)
                        : (it.poster_path ? posterUrlFor(it.poster_path) : ''));
                }
                if (it.backdrop_path && n < HOME.STARTUP_BACKDROPS && !(r === active && n === 0)) {
                    var bd = homeState.goodBackdrops[it.backdrop_path] || backdropUrlFor(it.backdrop_path);
                    if (!backdropImgs.get(bd)) add(art, bd);
                }
                var k = n < HOME.STARTUP_BACKDROPS ? heroKey(it) : null;
                var info = k ? knownLogo(it, k) : null;
                if (info && info.url && !info.loaded && !info.loading) add(art, info.url);
                n++;
            }
        }
        if (tiles.length || art.length) window.PosterPrefetch.want(tiles.concat(art), { low: true });
        if (catKeys.length) prefetchCategoryBanners(catKeys);
    }
    function pauseHomePrefetch() {
        if (prefetchResumeTimer) { clearTimeout(prefetchResumeTimer); prefetchResumeTimer = null; }
        if (prefetchPaused) return;
        prefetchPaused = true;
        if (artPrefetchTimer) { clearTimeout(artPrefetchTimer); artPrefetchTimer = null; }
        prefetchGen++;
        prefetchedRows = {};
        if (window.PosterPrefetch && typeof PosterPrefetch.dropLow === 'function') PosterPrefetch.dropLow();
    }
    function resumeHomePrefetch() {
        if (!prefetchPaused) return;
        if (prefetchResumeTimer) clearTimeout(prefetchResumeTimer);
        prefetchResumeTimer = setTimeout(function () {
            prefetchResumeTimer = null;
            if (homeAway()) return;
            prefetchPaused = false;
            prefetchHomeWindow();
        }, HOME.PREFETCH_RESUME_MS);
    }
    function prefetchCategoryBanners(keys) {
        if (!window.CategoryBanners || typeof CategoryBanners.get !== 'function') return;
        var gen = prefetchGen;
        var at = 0;
        (function next() {
            if (at >= keys.length || gen !== prefetchGen) return;
            var key = keys[at++];
            Promise.resolve(CategoryBanners.get(key)).then(function (list) {
                if (gen !== prefetchGen) return;
                var urls = [];
                for (var i = 0; list && i < list.length && i < HOME.STARTUP_CAT_BANNERS; i++) {
                    var it = list[i];
                    if (it && it.backdrop_path) {
                        var bd = homeState.goodBackdrops[it.backdrop_path] || backdropUrlFor(it.backdrop_path);
                        if (!backdropImgs.get(bd)) urls.push(bd);
                    }
                    var info = logoFromData(it);
                    if (info && info.url) urls.push(info.url);
                }
                if (urls.length) window.PosterPrefetch.want(urls, { low: true });
            }, function () { }).then(next);
        })();
    }
    var artPrefetchTimer = null;
    function prefetchNearCats(card) {
        if (!window.PosterPrefetch) return;
        if (artPrefetchTimer) clearTimeout(artPrefetchTimer);
        artPrefetchTimer = setTimeout(function run() {
            if (window.navHold) { artPrefetchTimer = setTimeout(run, HOME.ART_PREFETCH_DELAY_MS); return; }
            artPrefetchTimer = null;
            if (homeAway()) return;
            var cards = homeState.rows[homeState.activeRow] || [];
            var at = cards.indexOf(card), keys = [];
            if (at === -1) return;
            for (var d = 1; d <= HOME.ART_NEAR; d++) {
                var pair = [cards[at + d], cards[at - d]];
                for (var j = 0; j < 2; j++) {
                    if (pair[j] && pair[j].dataset.homeCat) keys.push(pair[j].dataset.homeCat);
                }
            }
            if (keys.length) prefetchCategoryBanners(keys);
        }, HOME.ART_PREFETCH_DELAY_MS);
    }
    function prefetchNearArt(items, idx) {
        if (!window.PosterPrefetch) return;
        if (artPrefetchTimer) clearTimeout(artPrefetchTimer);
        artPrefetchTimer = setTimeout(function run() {
            if (window.navHold) { artPrefetchTimer = setTimeout(run, HOME.ART_PREFETCH_DELAY_MS); return; }
            artPrefetchTimer = null;
            if (homeAway()) return;
            var urls = [];
            for (var d = 1; d <= HOME.ART_NEAR; d++) {
                var pair = [idx + d, idx - d];
                for (var j = 0; j < 2; j++) {
                    var it = items[pair[j]];
                    var k = it ? heroKey(it) : null;
                    if (!k) continue;
                    var path = it.backdrop_path;
                    if (path) {
                        var bd = homeState.goodBackdrops[path] || backdropUrlFor(path);
                        if (!backdropImgs.get(bd)) urls.push(bd);
                    }
                    var info = knownLogo(it, k);
                    if (info && info.url && !info.loaded && !info.loading) urls.push(info.url);
                }
            }
            if (urls.length) window.PosterPrefetch.want(urls);
        }, HOME.ART_PREFETCH_DELAY_MS);
    }
    function focusActiveRowCard(col) {
        var ri = homeState.activeRow;
        var cards = homeState.rows[ri];
        if (!cards || !cards.length) return focusTopbar();
        if (col === undefined || col === null || isNaN(col)) col = homeState.rowCols[ri] || 0;
        return focusCard(ri, Math.max(0, Math.min(cards.length - 1, col)));
    }
    function focusRow(index) {
        if (!setActiveRow(index)) return true;
        return focusActiveRowCard(homeState.rowCols[index]);
    }
    function findCardPosition(target) {
        var rows = homeState.rows;
        for (var i = 0; i < rows.length; i++) {
            for (var j = 0; j < rows[i].length; j++) {
                if (rows[i][j] === target) return { row: i, col: j };
            }
        }
        return null;
    }
    function focusTopbar() {
        var btns = getNavButtons();
        if (!btns.length) return true;
        var target = el(homeState.lastNavBtnId);
        if (!target || btns.indexOf(target) === -1) target = el('home-nav-home') || btns[0];
        return focusHomeEl(target);
    }
    function removeHistoryItem(id, mediaType, focusNext) {
        var ri = homeState.rowKeys.indexOf('history');
        if (ri === -1) return false;
        var cards = homeState.rows[ri];
        var ci = -1;
        for (var i = 0; i < cards.length; i++) {
            if (String(cards[i].dataset.itemId) === String(id) && cards[i].dataset.mediaType === mediaType) { ci = i; break; }
        }
        if (ci === -1) return false;
        var refill = homeState.historyMore;
        homeState.historyGen++;
        var card = cards[ci];
        if (card.parentNode) card.parentNode.removeChild(card);
        cards.splice(ci, 1);
        if (homeState.data.history) homeState.data.history.splice(ci, 1);
        for (var k = ci; k < cards.length; k++) cards[k].dataset.itemIndex = k;
        invalidateFocus();
        if (cards.length) {
            homeState.rowCols[ri] = Math.min(ci, cards.length - 1);
            if (homeState.lastRowKey === 'history') homeState.lastColIndex = homeState.rowCols[ri];
            if (focusNext) focusCard(ri, homeState.rowCols[ri]);
            if (refill) updateHistoryResume();
            return true;
        }
        var rowEl = homeState.rowEls[ri];
        if (rowEl.parentNode) rowEl.parentNode.removeChild(rowEl);
        var wasActive = homeState.activeRow === ri;
        homeState.rows.splice(ri, 1);
        homeState.rowEls.splice(ri, 1);
        homeState.rowKeys.splice(ri, 1);
        homeState.rowCols.splice(ri, 1);
        if (homeState.activeRow > ri) homeState.activeRow--;
        updateRowCounters();
        invalidateFocus();
        if (!homeState.rowEls.length) return focusNext ? focusTopbar() : true;
        if (wasActive) {
            homeState.activeRow = -1;
            setActiveRow(Math.min(ri, homeState.rowEls.length - 1));
            if (focusNext) focusActiveRowCard(0);
        }
        return true;
    }
    function restoreHomeFocus() {
        uncoverHome();
        if (!homeState.rowEls.length) return focusTopbar();
        var idx = homeState.rowKeys.indexOf(homeState.lastRowKey);
        if (idx === -1) idx = Math.min(homeState.activeRow, homeState.rowEls.length - 1);
        setActiveRow(idx);
        var col = (homeState.rowKeys[idx] === homeState.lastRowKey)
            ? homeState.lastColIndex : homeState.rowCols[idx];
        return focusActiveRowCard(col);
    }
    function ensureHomeFocus(force) {
        if (force === undefined) force = false;
        if (!isHomeFocusable()) return false;
        if (window.AppState && AppState.restoringFocus) return false;
        var f = document.querySelector('.focused');
        if (!force && f && belongsToHome(f)) return true;
        return restoreHomeFocus();
    }
    function belongsToHome(target) {
        if (!target) return false;
        if (target.classList && target.classList.contains('home-nav-btn')) return true;
        if (!target.closest) return false;
        return !!target.closest('#content-home');
    }
    function handleHomeNavigation(dir) {
        window.lastNavDirection = dir;
        var f = document.querySelector('.focused');
        var btns = getNavButtons();
        var bi = (f && btns.indexOf) ? btns.indexOf(f) : -1;
        if (bi !== -1) {
            homeState.lastNavBtnId = f.id || homeState.lastNavBtnId;
            if (dir === 'left') return focusHomeEl(btns[Math.max(0, bi - 1)]);
            if (dir === 'right') return focusHomeEl(btns[Math.min(btns.length - 1, bi + 1)]);
            if (dir === 'down') {
                var pb = playButton();
                if (pb) return focusHomeEl(pb);
                if (!homeState.rowEls.length) return true;
                return focusActiveRowCard();
            }
            return true;
        }
        if (isHeroButton(f)) {
            var hb = heroButtons();
            var hi = hb.indexOf(f);
            if (dir === 'left') return hi > 0 ? focusHomeEl(hb[hi - 1]) : true;
            if (dir === 'right') return hi < hb.length - 1 ? focusHomeEl(hb[hi + 1]) : true;
            if (dir === 'down') {
                if (!homeState.rowEls.length) return true;
                return focusActiveRowCard();
            }
            if (dir === 'up') {
                if (homeState.hero.cat.key && homeState.activeRow > 0) return focusRow(homeState.activeRow - 1);
                return focusTopbar();
            }
            return true;
        }
        var pos = f ? findCardPosition(f) : null;
        if (!pos) return ensureHomeFocus(true);
        var cards = homeState.rows[pos.row];
        if (dir === 'left') {
            if (pos.col > 0) return focusCard(pos.row, pos.col - 1);
            return true;
        }
        if (dir === 'right') {
            if (pos.col < cards.length - 1) return focusCard(pos.row, pos.col + 1);
            return true;
        }
        if (dir === 'up') {
            if (f.dataset && f.dataset.homeCat && f.dataset.homeCat === homeState.hero.cat.key) {
                var pbc = playButton();
                if (pbc) return focusHomeEl(pbc);
            }
            if (pos.row > 0) return focusRow(pos.row - 1);
            var pb2 = playButton();
            if (pb2) return focusHomeEl(pb2);
            return focusTopbar();
        }
        if (dir === 'down') {
            if (pos.row < homeState.rowEls.length - 1) return focusRow(pos.row + 1);
            return true;
        }
        return true;
    }
    function handleHomeBack() {
        var f = document.querySelector('.focused');
        var btns = getNavButtons();
        if (f && btns.indexOf(f) !== -1) {
            if (typeof window.rootBackPress === 'function') window.rootBackPress(!!window.backFromPointer);
            return true;
        }
        if (isHeroButton(f)) { focusTopbar(); return true; }
        if (f && findCardPosition(f)) {
            var pb = playButton();
            if (pb) { focusHomeEl(pb); return true; }
            focusTopbar();
            return true;
        }
        ensureHomeFocus(true);
        return true;
    }
    function openCategory(catKey, key, index, extList) {
        homeState.lastRowKey = key;
        homeState.lastColIndex = index;
        if (typeof window.loadCatalog !== 'function') return true;
        if (homeState.openingCategory) return true;
        pauseHeroForExit();
        pauseHomePrefetch();
        if (window.Nav) Nav.push('grid', { key: 'cat:' + catKey, label: catKey });
        if (window.AppState) AppState.inSearch = 'catalog';
        if (typeof catalogState !== 'undefined') catalogState.favoritesFromTopbar = false;
        try { localStorage.removeItem('lastCatalogCardIndex'); } catch (e) { }
        var homeEl = el('content-home');
        var anim = typeof Animations !== 'undefined' ? Animations : null;
        var canFade = !!(homeEl && anim && typeof anim.fadeOut === 'function' && anim.beginContentEnter);
        homeState.openingCategory = true;
        var go = function () {
            homeState.openingCategory = false;
            suspendHero();
            if (window.AppState && AppState.currentScreen !== 'home') {
                if (canFade) anim.resetFade(homeEl);
                return;
            }
            scrollHomeToTop();
            var grid = el('catalog-grid');
            if (canFade && grid) anim.beginContentEnter(grid);
            if (typeof window.showContentScreen === 'function') window.showContentScreen('catalog');
            if (canFade) anim.resetFade(homeEl);
            var load = extList && typeof window.openExtListCatalog === 'function'
                ? window.openExtListCatalog(extList) : window.loadCatalog(catKey);
            Promise.resolve(load).then(function () {
                if (canFade && grid) anim.playContentEnter(grid);
                setTimeout(function () {
                    if (!window.AppState || AppState.currentScreen !== 'catalog') return;
                    if (typeof catalogState !== 'undefined' && catalogState.currentCatalog !== catKey) return;
                    if (typeof window.ensureCatalogFocus === 'function') window.ensureCatalogFocus(true);
                }, HOME.FOCUS_DELAY_MS);
            }, function () {
                if (canFade && grid) anim.clearContentEnter(grid);
            });
        };
        if (canFade) {
            veilNativeTrailer(HOME.CATEGORY_FADE_S);
            anim.fadeOut(homeEl, { duration: HOME.CATEGORY_FADE_S, keepFaded: true, onDone: go });
        }
        else go();
        return true;
    }
    function isHomeScreenActive() {
        return isHomeVisible() && (!window.AppState || AppState.currentScreen === 'home');
    }
    function openCategoryByKey(catKey) {
        var tile = null;
        var tiles = document.querySelectorAll('#home-rows .home-cat-tile');
        for (var i = 0; i < tiles.length; i++) {
            if (tiles[i].dataset.homeCat === catKey) { tile = tiles[i]; break; }
        }
        if (!tile) return false;
        var key = tile.dataset.homeKey, index = parseInt(tile.dataset.itemIndex, 10) || 0;
        if (isHomeScreenActive()) return openCategory(catKey, key, index);
        if (typeof window.loadCatalog !== 'function') return false;
        if (window.AppState && AppState.currentScreen === 'catalog' &&
            typeof catalogState !== 'undefined' && catalogState.currentCatalog === catKey) return true;
        homeState.lastRowKey = key;
        homeState.lastColIndex = index;
        if (window.Nav) {
            var t = Nav.top();
            var fromGrid = window.AppState && AppState.currentScreen === 'catalog' &&
                t && t.screen === 'grid' && /^cat:/.test(String(t.data && t.data.key));
            if (fromGrid) {
                var below = Nav.pop('grid');
                var saved = below ? below.restore : null;
                Nav.push('grid', { key: 'cat:' + catKey, label: catKey });
                if (below) below.restore = saved;
            } else {
                Nav.reset('home');
                Nav.push('grid', { key: 'cat:' + catKey, label: catKey });
            }
        }
        if (window.AppState) AppState.inSearch = 'catalog';
        if (typeof catalogState !== 'undefined') catalogState.favoritesFromTopbar = false;
        try { localStorage.removeItem('lastCatalogCardIndex'); } catch (e) { }
        if ((!window.AppState || AppState.currentScreen !== 'catalog') && typeof window.showContentScreen === 'function') {
            window.showContentScreen('catalog');
        }
        Promise.resolve(window.loadCatalog(catKey)).then(function () {
            setTimeout(function () {
                if (!window.AppState || AppState.currentScreen !== 'catalog') return;
                if (typeof catalogState !== 'undefined' && catalogState.currentCatalog !== catKey) return;
                if (typeof window.ensureCatalogFocus === 'function') window.ensureCatalogFocus(true);
            }, HOME.FOCUS_DELAY_MS);
        }, function (e) {
            console.warn('🏠 Категория ' + catKey + ' не загрузилась:', e && e.message);
        });
        return true;
    }
    function openRowByIndex(index) {
        var cards = homeState.rows[index];
        if (!cards || !cards.length) return false;
        var col = Math.max(0, Math.min(cards.length - 1, homeState.rowCols[index] || 0));
        homeState.lastRowKey = homeState.rowKeys[index];
        homeState.lastColIndex = col;
        if (isHomeScreenActive()) {
            focusCard(index, col);
            return true;
        }
        if (window.Nav) Nav.reset('home');
        showHome({ restoreFocus: true });
        return true;
    }
    function openHomeItem(item, key, index) {
        if (item && item.catKey) return openCategory(item.catKey, key, index);
        if (item && item.extList) return openCategory('extlist', key, index, item.extList);
        homeState.lastRowKey = key;
        homeState.lastColIndex = index;
        if (window.Nav) Nav.push('detail', Nav.detailData(item, index));
        pauseHeroForExit();
        pauseHomePrefetch();
        setTimeout(function () {
            suspendHero();
            if (window.AppState && AppState.currentScreen === 'home') {
                var f = document.querySelector('.focused');
                if (f && findCardPosition(f)) setHeroFromCard(f);
                return;
            }
            scrollHomeToTop();
        }, HOME.DETAIL_COVER_MS);
        if (window.AppState) {
            AppState.catalogIndex = index;
            AppState.androidBackCatalog = item;
            AppState.catalogPu = null;
            AppState.openInRow = true;
        }
        if (typeof window.showCatalogDetail === 'function') {
            window.showCatalogDetail(item, index, null);
        }
        return true;
    }
    function heroResume(item) {
        var r = item && item.isHistoryItem ? item.resume : null;
        if (!r || !r.hash || !(r.timecode > 0)) return null;
        var finished = typeof window.isResumeFinished === 'function' && window.isResumeFinished(r);
        if (finished && item.media_type !== 'tv') return null;
        return r;
    }
    function resumeForItem(item) {
        var list = homeState.data && homeState.data.history;
        var type = item && (item.media_type || 'movie');
        for (var i = 0; item && list && i < list.length; i++) {
            if (String(list[i].id) === String(item.id) && list[i].media_type === type) return heroResume(list[i]);
        }
        return heroResume(item);
    }
    function fetchResumeFor(item) {
        var saved = typeof awaitPendingTimecodeSave === 'function' ? awaitPendingTimecodeSave() : Promise.resolve();
        return saved.then(function () {
            return homeFetch(withClientId(serverUrl() + '/api/history'));
        }).then(function (data) {
            var list = data && data.success && data.history;
            if (!list) return resumeForItem(item);
            for (var i = 0; i < list.length; i++) {
                if (String(list[i].tmdbId) === String(item.id) && list[i].mediaType === item.media_type) return list[i].resume || null;
            }
            return null;
        });
    }
    function formatResumeTime(sec) {
        sec = Math.max(0, Math.floor(sec || 0));
        var h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60;
        var mm = (h && m < 10 ? '0' : '') + m, ss = (s < 10 ? '0' : '') + s;
        return (h ? h + ':' : '') + mm + ':' + ss;
    }
    function resumeLabel(item, r) {
        var finished = typeof window.isResumeFinished === 'function' && window.isResumeFinished(r);
        var ep = r.season !== undefined && r.episode ? 'S' + r.season + ' E' + r.episode : '';
        if (finished) return 'Следующая серия';
        return 'Продолжить' + (ep ? ' · ' + ep : '') + ' · ' + formatResumeTime(r.timecode);
    }
    function heroPlayResume(item) {
        var r = heroResume(item);
        if (r && typeof window.resumeHasNextKnown === 'function' && window.resumeHasNextKnown(r) === false &&
            window.isResumeFinished(r)) return null;
        return r;
    }
    function setPlayLabel(item) {
        var label = el('home-play-label');
        if (!label) return;
        var r = heroPlayResume(item);
        var text = r ? resumeLabel(item, r) : 'Смотреть';
        if (label.textContent !== text) label.textContent = text;
        if (r && typeof window.checkResumeHasNext === 'function' && window.isResumeFinished(r) &&
            window.resumeHasNextKnown(r) === null) {
            window.checkResumeHasNext(r).then(function (hasNext) {
                if (hasNext === false && homeState.hero.item === item) setPlayLabel(item);
            })['catch'](function () { });
        }
    }
    function resumeHeroItem(item, r) {
        suspendHero();
        window.resumeWatching(item, r).then(function (res) {
            if (res === 'started' || res === 'offline' || res === 'cancelled') return;
            if (res !== 'last' && typeof window.showToast === 'function') window.showToast('Раздачи больше нет в TorrServer — выберите её заново');
            openHomeItem(item, homeState.rowKeys[homeState.activeRow], homeState.lastColIndex);
        }, function () {
            openHomeItem(item, homeState.rowKeys[homeState.activeRow], homeState.lastColIndex);
        });
        return true;
    }
    function historyKey(item) {
        return String(item.id) + '_' + item.media_type;
    }
    function insertHistoryRow(list) {
        var container = el('home-rows');
        var cfg = null;
        for (var i = 0; i < HOME_ROWS.length; i++) if (HOME_ROWS[i].key === 'history') { cfg = HOME_ROWS[i]; break; }
        if (!container || !cfg) return;
        var hadRows = homeState.rowEls.length > 0;
        var row = createHomeRow(cfg, list);
        if (!row) return;
        homeState.rows.unshift(homeState.rows.pop());
        homeState.rowEls.unshift(homeState.rowEls.pop());
        homeState.rowKeys.unshift(homeState.rowKeys.pop());
        homeState.rowCols.unshift(homeState.rowCols.pop());
        if (!hadRows) container.innerHTML = '';
        container.insertBefore(row, container.firstChild);
        updateRowCounters();
        if (hadRows) homeState.activeRow++;
        else setActiveRow(0);
        invalidateFocus();
    }
    function syncHistoryRow(fresh) {
        var old = homeState.data.history || [];
        var known = {}, i;
        for (i = 0; i < old.length; i++) known[historyKey(old[i])] = old[i];
        var same = fresh.length === old.length;
        var list = fresh.map(function (it, n) {
            var was = known[historyKey(it)];
            if (was) was.resume = it.resume;
            if (was !== old[n]) same = false;
            return was || it;
        });
        homeState.data.history = list;
        if (!homeState.built) return;
        var ri = homeState.rowKeys.indexOf('history');
        if (ri === -1) {
            if (list.length) insertHistoryRow(list);
            return;
        }
        var cards = homeState.rows[ri];
        if (!same) {
            var track = homeState.rowEls[ri].querySelector('.catalog-row-track');
            var anchor = cards[homeState.rowCols[ri]];
            var hadFocus = !!(anchor && anchor.classList.contains('focused'));
            var byKey = {};
            for (i = 0; i < cards.length; i++) byKey[cards[i].dataset.itemId + '_' + cards[i].dataset.mediaType] = cards[i];
            var next = list.map(function (it, n) {
                var card = byKey[historyKey(it)] || createHomeCard(it, 'history', n);
                card.dataset.itemIndex = n;
                return card;
            });
            for (i = 0; i < cards.length; i++) {
                if (next.indexOf(cards[i]) === -1 && cards[i].parentNode) cards[i].parentNode.removeChild(cards[i]);
            }
            for (i = 0; i < next.length; i++) track.appendChild(next[i]);
            homeState.rows[ri] = cards = next;
            var col = Math.max(0, next.indexOf(anchor));
            homeState.rowCols[ri] = col;
            if (homeState.lastRowKey === 'history') homeState.lastColIndex = col;
            invalidateFocus();
            loadRowPosters(ri);
            if (hadFocus) focusCard(ri, col);
        }
        for (i = 0; i < cards.length; i++) setCardProgress(cards[i], list[i].resume);
    }
    function updateHistoryResume() {
        if (homeState.historySync) {
            if (!homeState.historyAgain) {
                homeState.historyAgain = homeState.historySync.then(function () {
                    homeState.historyAgain = null;
                    return updateHistoryResume();
                });
            }
            return homeState.historyAgain;
        }
        if (!homeState.data) return Promise.resolve();
        var gen = homeState.historyGen;
        var saved = typeof awaitPendingTimecodeSave === 'function' ? awaitPendingTimecodeSave() : Promise.resolve();
        var sync = saved.then(function () {
            return homeFetch(withClientId(serverUrl() + '/api/history'));
        }).then(function (data) {
            if (gen !== homeState.historyGen) return;
            if (!data || !data.success || !data.history || !data.history.length) return;
            homeState.historyMore = data.history.length > HOME.ITEMS_PER_ROW;
            syncHistoryRow(data.history.slice(0, HOME.ITEMS_PER_ROW).map(historyRowItem));
            if (homeState.hero.item) setPlayLabel(homeState.hero.item);
        })['catch'](function () { }).then(function () {
            homeState.historySync = null;
        });
        homeState.historySync = sync;
        return sync;
    }
    function playHeroItem() {
        var item = homeState.hero.item;
        if (!item) return ensureHomeFocus(true);
        var resume = heroPlayResume(item);
        if (resume && typeof window.resumeWatching === 'function') return resumeHeroItem(item, resume);
        suspendHero();
        var details = homeState.heroDetails[heroKey(item)] || item;
        var title = itemTitle(details) !== 'Без названия' ? itemTitle(details) : itemTitle(item);
        var poster = item.poster_path ? posterUrlFor(item.poster_path) : null;
        if (typeof window.showCatalogSearch === 'function') {
            if (window.AppState) {
                AppState.androidBackCatalog = item;
                AppState.catalogIndex = homeState.lastColIndex;
            }
            window.showCatalogSearch(title, poster, item);
            return true;
        }
        return openHomeItem(item, homeState.rowKeys[homeState.activeRow], homeState.lastColIndex);
    }
    function onHomeRowsClick(e) {
        var card = e.target.closest ? e.target.closest('.catalog-row-card') : null;
        if (!card) return;
        var key = card.dataset.homeKey;
        var idx = parseInt(card.dataset.itemIndex, 10);
        var items = homeState.data[key];
        if (!key || isNaN(idx) || !items || !items[idx]) return;
        openHomeItem(items[idx], key, idx);
    }
    function openSearchFromHome() {
        if (typeof window.setSearchLocked === 'function') window.setSearchLocked(false);
        if (typeof window.clearCatalogSearchContext === 'function') window.clearCatalogSearchContext();
        if (typeof window.showSearchResults === 'function') {
            window.showSearchResults({ focusQuery: true });
            return true;
        }
        var tab = el('tab-search');
        if (tab) tab.click();
        return true;
    }
    function clickHidden(id) {
        var target = el(id);
        if (!target) return false;
        try { target.click(); } catch (e) { return false; }
        return true;
    }
    function onNavButton(id, viaClick) {
        homeState.lastNavBtnId = id;
        if (window.AppState && AppState.currentScreen === 'detail' &&
            typeof window.dropOpenTorrentDetail === 'function') window.dropOpenTorrentDetail();
        if (id === 'home-nav-home') return goHome();
        suspendHero();
        scrollHomeToTop();
        if (viaClick) return true;
        if (id === 'tab-search') return openSearchFromHome();
        return clickHidden(id);
    }
    function goHome() {
        if (window.Nav) Nav.reset('home');
        if (!isHomeVisible() || (window.AppState && AppState.currentScreen !== 'home')) {
            return showHome({ restoreFocus: true });
        }
        if (!homeState.rowEls.length) return true;
        return focusRow(0);
    }
    function onHomeOk(f) {
        if (!f) return ensureHomeFocus(true);
        if (f.id === 'home-play-btn') return playHeroItem();
        if (f.id === 'home-prev-btn') return stepCategory(-1);
        if (f.id === 'home-next-btn') return stepCategory(1);
        if (f.classList && f.classList.contains('home-nav-btn')) return onNavButton(f.id);
        var pos = findCardPosition(f);
        if (pos) {
            var items = homeState.data[homeState.rowKeys[pos.row]];
            if (items && items[pos.col]) {
                return openHomeItem(items[pos.col], homeState.rowKeys[pos.row], pos.col);
            }
            return true;
        }
        return ensureHomeFocus(true);
    }
    function loadHomeRows() {
        var container = el('home-rows');
        if (!container) return Promise.resolve(false);
        var cfgs = withExtRows(HOME_ROWS.filter(function (cfg) {
            return !cfg.season || isSeasonActive(cfg.season);
        }));
        extRowSig = {};
        var results = new Array(cfgs.length);
        var nextToLoad = 0, nextToRender = 0;
        var activeLoads = 0, completedLoads = 0, renderedRows = 0;
        var finished = false;
        homeState.rows = [];
        homeState.rowEls = [];
        homeState.rowKeys = [];
        prefetchedRows = {};
        homeState.rowCols = [];
        homeState.activeRow = 0;
        homeState.data = {};
        homeState.activated = false;
        homeState.staleAt = 0;
        resetPosterQueue();
        if (moduleLoaderUp() && typeof window.holdModuleLoader === 'function') {
            window.holdModuleLoader();
        }
        if (window.CatalogStartup && typeof window.CatalogStartup.start === 'function') {
            window.CatalogStartup.start();
        }
        container.innerHTML = '<div class="catalog-rows-loading">' +
            '<div class="loading-spinner" style="margin:0 auto 20px"></div>' +
            '<div style="font-size:16px;color:#aaa">Загрузка подборок...</div></div>';
        invalidateFocus();
        return new Promise(function (resolve) {
            function finish(value) {
                if (finished) return;
                finished = true;
                if (!homeState.activated) dismissModuleLoader();
                resolve(value);
            }
            function activate() {
                if (homeState.activated) return;
                homeState.activated = true;
                dismissLoaderWhenReady();
                requestAnimationFrame(function () {
                    if (!isHomeFocusable()) { loadRowPosters(homeState.activeRow); return; }
                    if (typeof updateFocusableElements === 'function') updateFocusableElements();
                    setTimeout(function () {
                        if (isHomeFocusable()) restoreHomeFocus();
                        else loadRowPosters(homeState.activeRow);
                    }, HOME.FOCUS_DELAY_MS);
                });
            }
            function renderReadyRows() {
                if (!isHomeVisible()) { finish(false); return; }
                var appended = 0;
                while (nextToRender < cfgs.length && results[nextToRender] !== undefined) {
                    var res = results[nextToRender++];
                    if (!res.items || !res.items.length) continue;
                    var row = createHomeRow(res.cfg, res.items);
                    if (!row) continue;
                    if (renderedRows === 0) container.innerHTML = '';
                    container.appendChild(row);
                    renderedRows++;
                    appended++;
                    if (renderedRows === 1) setActiveRow(0);
                    activate();
                }
                if (appended) {
                    updateRowCounters();
                    invalidateFocus();
                }
            }
            function scheduleLoads() {
                if (finished) return;
                if (!isHomeVisible()) { finish(false); return; }
                if (completedLoads === cfgs.length) {
                    if (renderedRows === 0) {
                        container.innerHTML = '<div class="catalog-rows-loading">' +
                            '<div style="font-size:48px;margin-bottom:20px">🎬</div>' +
                            '<div style="font-size:18px;color:#aaa">Подборки недоступны</div>' +
                            '<div style="font-size:14px;color:#777;margin-top:10px">Проверьте подключение к интернету</div></div>';
                        invalidateFocus();
                        if (isHomeFocusable()) focusTopbar();
                        dismissModuleLoader();
                    }
                    if (renderedRows > 0) prefetchHomeWindow();
                    finish(renderedRows > 0);
                    return;
                }
                while (activeLoads < HOME.MAX_PARALLEL_ROW_LOADS && nextToLoad < cfgs.length) {
                    (function (index, cfg) {
                        activeLoads++;
                        loadRowItems(cfg)
                            .then(function (items) { results[index] = { cfg: cfg, items: items || [] }; })
                            .catch(function () { results[index] = { cfg: cfg, items: [] }; })
                            .then(function () {
                                activeLoads--;
                                completedLoads++;
                                renderReadyRows();
                                scheduleLoads();
                            });
                    })(nextToLoad, cfgs[nextToLoad]);
                    nextToLoad++;
                }
            }
            scheduleLoads();
        });
    }
    function showHome(opts) {
        opts = opts || {};
        var screen = el('content-home');
        if (!screen) return false;
        uncoverHome();
        var section = el('torrserver-section');
        if (section) section.style.display = 'block';
        var configScreen = el('config-screen');
        if (configScreen) configScreen.style.display = 'none';
        var tabs = document.querySelectorAll('.view-tab');
        for (var i = 0; i < tabs.length; i++) tabs[i].classList.remove('active');
        if (typeof window.showContentScreen === 'function') window.showContentScreen('home');
        else if (window.AppState) AppState.currentScreen = 'home';
        screen.hidden = false;
        var homeBtn = el('home-nav-home');
        if (homeBtn) homeBtn.classList.add('active');
        if (window.AppState) {
            AppState.inSearch = 'home';
            AppState.isCatalogSearch = false;
        }
        if (typeof catalogState !== 'undefined' && catalogState.currentCatalog &&
            typeof window.releaseCatalogGrid === 'function') {
            window.releaseCatalogGrid();
        }
        ensureHeroDom();
        invalidateFocus();
        if (homeState.built && !homeState.loading && homeRowsStale()) {
            tsLog('🏠 Подборки старше суток — пересобираем главную');
            leaveCategoryHero();
            suspendHero();
            homeState.built = false;
            homeState.heroDetails = {};
        }
        if (!homeState.built && !homeState.loading) {
            homeState.loading = true;
            layoutHome();
            loadHomeRows().then(function (ok) {
                homeState.loading = false;
                homeState.built = !!ok;
                syncExtRows();
                scheduleTrendingCheck();
            });
            return true;
        }
        homeState.hero.key = null;
        homeState.hero.pendingKey = null;
        homeState.cardCssKey = null;
        invalidateHeroTop();
        homeState.activated = true;
        setActiveRow(Math.min(homeState.activeRow, Math.max(0, homeState.rowEls.length - 1)));
        updateHistoryResume();
        scheduleTrendingCheck();
        requestAnimationFrame(function () {
            if (!isHomeFocusable()) return;
            if (typeof updateFocusableElements === 'function') updateFocusableElements();
            setTimeout(function () {
                if (!isHomeFocusable()) return;
                if (opts.restoreFocus === false) return;
                restoreHomeFocus();
            }, HOME.FOCUS_DELAY_MS);
        });
        return true;
    }
    function refreshHome() {
        var clearBanners = window.CategoryBanners ? CategoryBanners.clear() : null;
        return Promise.all([dbClear(), clearBanners]).then(function () {
            leaveCategoryHero();
            suspendHero();
            homeState.built = false;
            homeState.loading = false;
            homeState.lastRowKey = null;
            homeState.lastColIndex = 0;
            homeState.heroDetails = {};
            return showHome();
        });
    }
    function patchGlobals() {
        var origShowContentScreen = window.showContentScreen;
        window.showContentScreen = function (screen) {
            var homeScreen = el('content-home');
            var homeBtn = el('home-nav-home');
            if (window.AppState && AppState.currentScreen === 'home' && screen !== 'home') {
                AppState.contentScroll = AppState.contentScroll || {};
                AppState.contentScroll.home = 0;
                suspendHero();
            }
            if (screen !== 'home') pauseHomePrefetch();
            if (screen === 'home') {
                var screens = document.querySelectorAll('#torrserver-section .content-screen');
                for (var i = 0; i < screens.length; i++) {
                    if (screens[i] !== homeScreen) screens[i].hidden = true;
                }
            }
            if (homeScreen) {
                var canFade = typeof Animations !== 'undefined' && typeof Animations.fadeIn === 'function';
                if (screen === 'home' && homeScreen.hidden && canFade) {
                    Animations.fadeIn(homeScreen, { duration: Animations.UI_FADE.screen });
                } else {
                    if (canFade) Animations.resetFade(homeScreen);
                    homeScreen.hidden = (screen !== 'home');
                }
            }
            if (homeBtn) {
                if (screen === 'home') homeBtn.classList.add('active');
                else homeBtn.classList.remove('active');
            }
            if (screen === 'home') resumeHomePrefetch();
            if (typeof origShowContentScreen === 'function') {
                return origShowContentScreen.apply(this, arguments);
            }
            if (window.AppState) AppState.currentScreen = screen;
        };
        var origCloseDonate = window.closeDonateOverlay;
        window.closeDonateOverlay = function () {
            var r = (typeof origCloseDonate === 'function')
                ? origCloseDonate.apply(this, arguments) : undefined;
            scheduleFocusAfterOverlay();
            return r;
        };
        document.addEventListener('click', function (e) {
            if (!e.target.closest) return;
            if (!e.target.closest('#donate-close-btn, .donate-overlay-backdrop')) return;
            scheduleFocusAfterOverlay();
        });
        document.addEventListener('visibilitychange', function () {
            if (document.hidden) { suspendHero(true); return; }
            if (!isHomeVisible()) return;
            if (homeState.built && !homeState.loading && homeRowsStale() && isHomeFocusable()) {
                showHome({ restoreFocus: true });
                return;
            }
            scheduleTrendingCheck();
            var f = document.querySelector('.focused');
            if (f && findCardPosition(f)) setHeroFromCard(f);
        });
        var origStartPlayback = window.startHLSPlayback;
        if (typeof origStartPlayback === 'function') {
            window.startHLSPlayback = function () {
                suspendHero(true);
                return origStartPlayback.apply(this, arguments);
            };
        }
        window.addEventListener('resize', function () {
            if (!isHomeVisible()) return;
            if (homeState.resizeTimer) clearTimeout(homeState.resizeTimer);
            homeState.resizeTimer = setTimeout(function () {
                homeState.resizeTimer = null;
                homeState.cardCssKey = null;
                invalidateHeroTop();
                layoutHome();
            }, 150);
        });
        if (document.fonts && document.fonts.addEventListener) {
            document.fonts.addEventListener('loadingdone', function () {
                invalidateHeroTop();
                if (homeState.built && isHomeVisible()) layoutHome();
            });
        }
    }
    function scheduleFocusAfterOverlay() {
        setTimeout(function () {
            if (!isHomeFocusable()) return;
            var f = document.querySelector('.focused');
            if (f && belongsToHome(f)) return;
            restoreHomeFocus();
        }, 160);
    }
    function registerStrategy() {
        if (typeof ScreenStrategies === 'undefined' || !ScreenStrategies.torrents) {
            setTimeout(registerStrategy, 100);
            return;
        }
        if (ScreenStrategies.home) return;
        ScreenStrategies.home = {
            getItems: function () {
                var out = getNavButtons().concat(heroButtons());
                var rows = document.querySelectorAll('#home-rows .catalog-row');
                for (var i = 0; i < rows.length; i++) {
                    if (rows[i].classList.contains(HOME.HIDDEN_ROW_CLASS)) continue;
                    var cards = rows[i].querySelectorAll('.catalog-row-card');
                    for (var k = 0; k < cards.length; k++) out.push(cards[k]);
                }
                return out;
            },
            ensureFocus: ensureHomeFocus,
            handleNavigation: handleHomeNavigation,
            focusItem: function (card) {
                var pos = findCardPosition(card);
                if (pos) return focusCard(pos.row, pos.col);
                return focusHomeEl(card);
            },
            onOk: onHomeOk
        };
    }
    var wheelAccum = 0;
    var wheelAccumAt = 0;
    var gestureLockUntil = 0;
    var swipe = null;
    function homeGestureTarget(target) {
        if (playerBusy() || moduleLoaderUp() || !isHomeVisible()) return false;
        if (!target || !target.closest) return false;
        return !!(target.closest('#content-home') || target.closest('#home-topbar'));
    }
    function gestureStepRow(down) {
        if (!homeState.rowEls.length) return false;
        window.lastNavDirection = down ? 'down' : 'up';
        var f = document.querySelector('.focused');
        var pos = f ? findCardPosition(f) : null;
        if (!pos && f && belongsToHome(f)) {
            if (!down) return false;
            focusActiveRowCard();
            return true;
        }
        var from = pos ? pos.row : homeState.activeRow;
        var next = from + (down ? 1 : -1);
        if (next < 0 || next >= homeState.rowEls.length) return false;
        focusRow(next);
        return true;
    }
    function onHomeWheel(e) {
        if (e.defaultPrevented) return;
        if (!homeGestureTarget(e.target)) return;
        var dy = e.deltaY || e.wheelDeltaY ||
            (e.wheelDelta ? -e.wheelDelta / 40 : 0) || e.detail || 0;
        var dx = e.deltaX || e.wheelDeltaX || 0;
        if (!dy || Math.abs(dx) > Math.abs(dy)) return;
        var now = Date.now();
        if (now - wheelAccumAt > 400 || (wheelAccum > 0) !== (dy > 0)) wheelAccum = 0;
        wheelAccumAt = now;
        wheelAccum += dy;
        e.preventDefault();
        if (Math.abs(wheelAccum) < HOME.WHEEL_STEP_PX) return;
        if (now < gestureLockUntil) return;
        wheelAccum = 0;
        gestureLockUntil = now + HOME.GESTURE_COOLDOWN_MS;
        gestureStepRow(dy > 0);
    }
    function onHomeTouchStart(e) {
        swipe = null;
        touchedAt = Date.now();
        stopHoverScroll();
        if (!e.touches || e.touches.length !== 1) return;
        if (!homeGestureTarget(e.target)) return;
        var t = e.touches[0];
        swipe = { x: t.clientX, y: t.clientY, anchor: t.clientY, vertical: false };
    }
    function onHomeTouchMove(e) {
        if (!swipe || !e.touches || e.touches.length !== 1) return;
        var t = e.touches[0];
        var dx = t.clientX - swipe.x;
        var dy = t.clientY - swipe.y;
        if (!swipe.vertical) {
            if (Math.abs(dx) < HOME.SWIPE_AXIS_PX && Math.abs(dy) < HOME.SWIPE_AXIS_PX) return;
            if (Math.abs(dx) > Math.abs(dy)) { swipe = null; return; }
            swipe.vertical = true;
            swipe.anchor = t.clientY;
        }
        e.preventDefault();
        var now = Date.now();
        if (now < gestureLockUntil) return;
        var travel = t.clientY - swipe.anchor;
        if (Math.abs(travel) < HOME.SWIPE_STEP_PX) return;
        swipe.anchor = t.clientY;
        gestureLockUntil = now + HOME.GESTURE_COOLDOWN_MS;
        gestureStepRow(travel < 0);
    }
    function onHomeTouchEnd() {
        swipe = null;
        touchedAt = Date.now();
    }
    var hover = { viewport: null, dir: 0, timer: null };
    var hoverMetrics = { el: null, at: 0, box: null, step: 0 };
    var lastMoveAt = 0;
    var lastMoveX = -1;
    var lastMoveY = -1;
    var touchedAt = 0;
    function cardStep(viewport) {
        var track = viewport.firstElementChild;
        var cards = track ? track.children : null;
        if (cards && cards.length > 1) {
            var s = cards[1].offsetLeft - cards[0].offsetLeft;
            if (s > 10) return s;
        }
        if (cards && cards.length === 1) return cards[0].offsetWidth;
        return Math.max(120, (viewport.clientWidth || 600) * 0.25);
    }
    function rowMetrics(v) {
        var now = Date.now();
        if (hoverMetrics.el !== v || now - hoverMetrics.at > 500) {
            hoverMetrics.el = v;
            hoverMetrics.at = now;
            hoverMetrics.box = v.getBoundingClientRect();
            hoverMetrics.step = cardStep(v);
        }
        return hoverMetrics;
    }
    function stopHoverScroll() {
        if (hover.timer) { clearInterval(hover.timer); hover.timer = null; }
        hover.viewport = null;
        hover.dir = 0;
    }
    function hoverScrollStep() {
        var v = hover.viewport;
        if (!v || !v.isConnected || !hover.dir) { stopHoverScroll(); return; }
        if (playerBusy() || !isHomeVisible()) { stopHoverScroll(); return; }
        if (v.offsetParent === null || (v.closest && v.closest('.' + HOME.HIDDEN_ROW_CLASS))) { stopHoverScroll(); return; }
        if (typeof getScrollX !== 'function' || typeof setScrollX !== 'function') { stopHoverScroll(); return; }
        var cur = getScrollX(v);
        var max = (typeof getMaxScrollX === 'function') ? getMaxScrollX(v) : 0;
        if ((hover.dir < 0 && cur <= 0.5) || (hover.dir > 0 && cur >= max - 0.5)) {
            stopHoverScroll();
            return;
        }
        setScrollX(v, cur + hover.dir * rowMetrics(v).step, true, HOME.HOVER_SCROLL_SEC);
    }
    function startHoverScroll(viewport, dir) {
        if (hover.viewport === viewport && hover.dir === dir && hover.timer) return true;
        stopHoverScroll();
        hover.viewport = viewport;
        hover.dir = dir;
        hoverScrollStep();
        if (!hover.dir) return false;
        hover.timer = setInterval(hoverScrollStep, HOME.HOVER_SCROLL_MS);
        return true;
    }
    function hoverFocusableFrom(node) {
        if (!node || !node.closest) return null;
        return node.closest('#home-rows .torrent-card.catalog-card') ||
            node.closest('#home-topbar .home-nav-btn') ||
            node.closest('#home-play-btn');
    }
    function hoverFocus(target) {
        if (!target || target.classList.contains('focused')) return;
        var pos = findCardPosition(target);
        if (pos) {
            var vp = target.closest('.catalog-row-viewport');
            if (vp) {
                var cb = target.getBoundingClientRect(), vb = rowMetrics(vp).box;
                if (cb.left < vb.left - 1 || cb.right > vb.right + 1) return;
            }
            focusCard(pos.row, pos.col, true);
            return;
        }
        if (target.classList.contains('home-nav-btn')) {
            homeState.lastNavBtnId = target.id || homeState.lastNavBtnId;
        }
        focusHomeEl(target);
    }
    function onHomeMouseMove(e) {
        var now = Date.now();
        if (now - touchedAt < 800) return;
        if (now - lastMoveAt < 50) return;
        if (e.clientX === lastMoveX && e.clientY === lastMoveY) return;
        lastMoveAt = now;
        lastMoveX = e.clientX;
        lastMoveY = e.clientY;
        if (!homeGestureTarget(e.target)) { stopHoverScroll(); return; }
        var v = (e.target && e.target.closest)
            ? e.target.closest('#home-rows .catalog-row-viewport') : null;
        if (v) {
            var m = rowMetrics(v);
            var w = m.box.width || v.clientWidth || 0;
            var zone = Math.max(60, Math.min(m.step, w * 0.3));
            if (e.clientX >= m.box.right - zone) {
                if (startHoverScroll(v, 1)) return;
            } else if (e.clientX <= m.box.left + zone) {
                if (startHoverScroll(v, -1)) return;
            }
        }
        stopHoverScroll();
        hoverFocus(hoverFocusableFrom(e.target));
    }
    function lockHomeScroll() {
        var mc = el('main-container');
        if (!mc) return;
        mc.addEventListener('scroll', function () {
            if (!window.AppState || AppState.currentScreen !== 'home') return;
            if (isHomeFocusable() && mc.scrollTop) mc.scrollTop = 0;
        }, { passive: true });
    }
    function initGestures() {
        lockHomeScroll();
        document.addEventListener('wheel', onHomeWheel, { passive: false });
        document.addEventListener('touchstart', onHomeTouchStart, { passive: true });
        document.addEventListener('touchmove', onHomeTouchMove, { passive: false });
        document.addEventListener('touchend', onHomeTouchEnd, { passive: true });
        document.addEventListener('touchcancel', onHomeTouchEnd, { passive: true });
        document.addEventListener('mousemove', onHomeMouseMove, { passive: true });
        document.addEventListener('mouseout', function (e) {
            if (!e.relatedTarget) stopHoverScroll();
        }, { passive: true });
        window.addEventListener('blur', stopHoverScroll);
    }
    var CLOCK_DAYS = ['воскресенье', 'понедельник', 'вторник', 'среда',
        'четверг', 'пятница', 'суббота'];
    var CLOCK_MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
        'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
    function startTopbarClock() {
        var timeEl = el('home-clock-time');
        if (!timeEl) return;
        var dayEl = el('home-clock-day');
        var wdEl = el('home-clock-weekday');
        var lastTime = '';
        var lastDay = '';
        var zoneEl = el('home-clock-zone');
        var zoneButton = el('home-clock-zone-button');
        var zoneValue = el('home-clock-zone-value');
        var zone = '';
        if (zoneEl) {
            try { zoneEl.value = localStorage.getItem('homeClockZone') || ''; } catch (e) { }
            zone = zoneEl.value;
            if (zoneButton) zoneButton.addEventListener('focus', function () { focusEl(zoneButton); });
            if (zoneButton) zoneButton.addEventListener('click', function () {
                focusEl(zoneButton);
                openNativeSearchControl(zoneEl, zoneButton);
            });
            if (zoneValue && zoneEl.selectedIndex >= 0) zoneValue.textContent = zoneEl.options[zoneEl.selectedIndex].textContent;
            zoneEl.addEventListener('change', function () {
                zone = zoneEl.value;
                if (zoneValue && zoneEl.selectedIndex >= 0) zoneValue.textContent = zoneEl.options[zoneEl.selectedIndex].textContent;
                try { localStorage.setItem('homeClockZone', zone); } catch (e) { }
                tick();
            });
        }
        function pad(n) { return (n < 10 ? '0' : '') + n; }
        function tick() {
            var d = new Date();
            if (zone !== '') d = new Date(d.getTime() + Number(zone) * 60000);
            var t = zone === '' ? d.getHours() + ':' + pad(d.getMinutes()) :
                d.getUTCHours() + ':' + pad(d.getUTCMinutes());
            if (t !== lastTime) {
                lastTime = t;
                timeEl.textContent = t;
            }
            var day = (zone === '' ? d.getDate() : d.getUTCDate()) + ' ' +
                CLOCK_MONTHS[zone === '' ? d.getMonth() : d.getUTCMonth()] + ' ' +
                (zone === '' ? d.getFullYear() : d.getUTCFullYear()) + 'г.';
            if (day !== lastDay) {
                lastDay = day;
                if (dayEl) dayEl.textContent = day;
                if (wdEl) wdEl.textContent = CLOCK_DAYS[zone === '' ? d.getDay() : d.getUTCDay()];
            }
        }
        tick();
        setInterval(tick, 1000);
    }
    var COVER_CLASS = 'home-under-detail';
    var COVER_DELAY_MS = 700;
    var cover = { on: false, timer: null, rows: null, layoutPending: false };
    function detailShownState(dv) {
        if (!dv || !dv.style.display || dv.style.display === 'none') return false;
        return dv.getAttribute('data-hiding') !== '1';
    }
    function coverHome() {
        cover.timer = null;
        var screen = el('content-home');
        var dv = el('detail-view');
        if (cover.on || !screen || screen.hidden || !detailShownState(dv)) return;
        if (parseFloat(window.getComputedStyle(dv).opacity) < 0.99) {
            cover.timer = setTimeout(coverHome, COVER_DELAY_MS);
            return;
        }
        var vps = screen.querySelectorAll('.catalog-row-viewport');
        cover.rows = [];
        for (var i = 0; i < vps.length; i++) cover.rows.push([vps[i], vps[i].scrollLeft]);
        screen.classList.add(COVER_CLASS);
        cover.on = true;
    }
    function uncoverHome() {
        if (cover.timer) { clearTimeout(cover.timer); cover.timer = null; }
        if (!cover.on) return false;
        cover.on = false;
        var screen = el('content-home');
        if (screen) screen.classList.remove(COVER_CLASS);
        var rows = cover.rows || [];
        cover.rows = null;
        for (var i = 0; i < rows.length; i++) {
            if (rows[i][0].isConnected && rows[i][0].scrollLeft !== rows[i][1]) rows[i][0].scrollLeft = rows[i][1];
        }
        if (cover.layoutPending) {
            cover.layoutPending = false;
            layoutHome();
        }
        return true;
    }
    function watchDetailForCover() {
        var dv = el('detail-view');
        if (!dv || typeof MutationObserver === 'undefined') return;
        new MutationObserver(function () {
            if (!detailShownState(dv)) { uncoverHome(); resumeHomePrefetch(); return; }
            pauseHomePrefetch();
            if (!cover.on && !cover.timer) cover.timer = setTimeout(coverHome, COVER_DELAY_MS);
        }).observe(dv, { attributes: true, attributeFilter: ['style', 'data-hiding'] });
    }
    var topbarHome = null;
    function detailTopbarShown() {
        var bar = el('home-topbar');
        return !!(bar && bar.parentNode && bar.parentNode.id === 'detail-view');
    }
    function detailTopbarShow() {
        var bar = el('home-topbar');
        var dv = el('detail-view');
        if (!bar || !dv) return false;
        if (detailTopbarShown()) return true;
        topbarHome = { parent: bar.parentNode, next: bar.nextSibling };
        bar.classList.add('detail-topbar');
        dv.insertBefore(bar, dv.firstChild);
        return true;
    }
    function detailTopbarEnsureHome() {
        var bar = el('home-topbar');
        if (!bar || !detailTopbarShown()) return false;
        bar.classList.remove('detail-topbar');
        var parent = topbarHome && topbarHome.parent;
        if (parent && parent.isConnected) {
            var next = topbarHome.next;
            parent.insertBefore(bar, (next && next.parentNode === parent) ? next : null);
        } else {
            var sec = el('torrserver-section');
            if (sec) sec.insertBefore(bar, sec.firstChild);
        }
        topbarHome = null;
        return true;
    }
    function detailTopbarFocus(btn) {
        if (!btn) return false;
        homeState.lastNavBtnId = btn.id || homeState.lastNavBtnId;
        focusHomeEl(btn);
        return true;
    }
    function detailTopbarPreferred() {
        var btns = getNavButtons();
        if (!btns.length) return null;
        var last = el(homeState.lastNavBtnId);
        if (last && btns.indexOf(last) !== -1) return last;
        return el('home-nav-home') || btns[0];
    }
    window.DetailTopbar = {
        show: detailTopbarShow,
        hide: detailTopbarEnsureHome,
        ensureHome: detailTopbarEnsureHome,
        isShown: detailTopbarShown,
        buttons: getNavButtons,
        focus: detailTopbarFocus,
        preferred: detailTopbarPreferred
    };
    var MOBILE_NAV_QUERY = '(max-width: 600px) and (orientation: portrait)';
    var BACK_KEYS = { 8: 1, 27: 1, 461: 1, 10009: 1 };
    function mobileNavApplies() {
        return !!(window.matchMedia && window.matchMedia(MOBILE_NAV_QUERY).matches);
    }
    function mobileNavOpen() {
        return document.body.classList.contains('mobile-nav-open');
    }
    var topbarRaisedForMenu = false;
    function setMobileNav(open) {
        if (open && !mobileNavApplies()) return;
        document.body.classList.toggle('mobile-nav-open', !!open);
        if (!open && topbarRaisedForMenu) {
            topbarRaisedForMenu = false;
            detailTopbarEnsureHome();
        }
    }
    function openMenuFromDetail() {
        if (!mobileNavApplies()) return;
        if (!detailTopbarShown()) {
            if (!detailTopbarShow()) return;
            topbarRaisedForMenu = true;
        }
        setMobileNav(true);
    }
    function settingsNavOpen() {
        return document.body.classList.contains('settings-nav-open');
    }
    function setSettingsNav(open) {
        if (open && !mobileNavApplies()) return;
        document.body.classList.toggle('settings-nav-open', !!open);
    }
    function initSettingsNav() {
        var title = document.querySelector('#config-screen .settings-title');
        if (title) title.addEventListener('click', function () { setSettingsNav(!settingsNavOpen()); });
        var backdrop = el('settings-nav-backdrop');
        if (backdrop) backdrop.addEventListener('click', function () { setSettingsNav(false); });
        var nav = document.querySelector('#config-screen .settings-nav');
        if (nav) {
            nav.addEventListener('click', function (e) {
                if (e.target.closest && e.target.closest('.menu-item')) setSettingsNav(false);
            }, true);
        }
    }
    function initMobileNav(topbar) {
        var detailMenu = el('detail-menu-btn');
        if (detailMenu) detailMenu.addEventListener('click', openMenuFromDetail);
        var logo = topbar.querySelector('.section-title-header');
        if (logo) {
            logo.addEventListener('click', function () { setMobileNav(!mobileNavOpen()); });
        }
        var backdrop = el('home-nav-backdrop');
        if (backdrop) backdrop.addEventListener('click', function () { setMobileNav(false); });
        window.addEventListener('keydown', function (e) {
            if (e.keyCode < 37 || e.keyCode > 40) return;
            if (homeState.hero.video && isHomeVisible()) pauseTrailerForNav();
        }, true);
        window.addEventListener('keydown', function (e) {
            if (!mobileNavOpen() && !settingsNavOpen()) return;
            if (!BACK_KEYS[e.keyCode] && e.key !== 'Escape' && e.key !== 'GoBack') return;
            e.preventDefault();
            e.stopImmediatePropagation();
            setMobileNav(false);
            setSettingsNav(false);
        }, true);
        if (window.matchMedia) {
            var mq = window.matchMedia(MOBILE_NAV_QUERY);
            var onChange = function () {
                if (mq.matches) return;
                setMobileNav(false);
                setSettingsNav(false);
            };
            if (mq.addEventListener) mq.addEventListener('change', onChange);
            else if (mq.addListener) mq.addListener(onChange);
        }
        initSettingsNav();
    }
    function preloadSymbolGlyphs() {
        try {
            if (document.fonts && typeof document.fonts.load === 'function') {
                document.fonts.load('16px Inter', '\u2605\u25B6').catch(function () { });
            }
        } catch (e) { }
    }
    function initHome() {
        preloadSymbolGlyphs();
        var screen = el('content-home');
        if (!screen) {
            console.warn('🏠 #content-home не найден — главная не запускается');
            return;
        }
        var topbar = el('home-topbar');
        if (topbar) {
            topbar.addEventListener('click', function (e) {
                var btn = e.target.closest ? e.target.closest('.home-nav-btn') : null;
                if (!btn) return;
                setMobileNav(false);
                onNavButton(btn.id, true);
            }, true);
            initMobileNav(topbar);
        }
        var detailView = el('detail-view');
        if (detailView) {
            detailView.addEventListener('click', function (e) {
                var btn = e.target.closest ? e.target.closest('.home-nav-btn') : null;
                if (!btn) return;
                if (typeof window.detailTopbarNavigate === 'function') {
                    window.detailTopbarNavigate(btn.id);
                }
            }, true);
        }
        var rows = el('home-rows');
        if (rows) rows.addEventListener('click', onHomeRowsClick);
        startTopbarClock();
        watchDetailForCover();
        patchGlobals();
        registerStrategy();
        initGestures();
        if (window.Nav) Nav.reset('home');
        showHome({ initial: true });
        tsLog('🏠 Главная страница инициализирована');
    }
    window.HomeScreen = {
        show: showHome,
        openCategory: openCategoryByKey,
        openRow: openRowByIndex,
        setExtRow: setExtRow,
        syncVolume: syncHomeVolume,
        removeExtRow: removeExtRow,
        isActive: isHomeVisible,
        isFocusable: isHomeFocusable,
        ensureFocus: ensureHomeFocus,
        restoreFocus: restoreHomeFocus,
        handleBack: handleHomeBack,
        refresh: refreshHome,
        layout: layoutHome,
        stopTrailer: suspendHero,
        uncover: uncoverHome,
        rearmTrailer: rearmHeroTrailer,
        removeHistoryItem: removeHistoryItem,
        updateResume: updateHistoryResume,
        resumeFor: resumeForItem,
        fetchResume: fetchResumeFor,
        resumeLabel: resumeLabel,
        refreshPlayLabel: function () { if (homeState.hero.item) setPlayLabel(homeState.hero.item); },
        logoUrl: knownLogoUrl,
        state: homeState
    };
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initHome);
    } else {
        initHome();
    }
})();
