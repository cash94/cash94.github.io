// user-data.js — данные зрителя на устройстве: история, позиции просмотра,
// выбранные дорожки, избранное и адрес TorrServer.
//
// Без учётной записи всё это живёт только здесь, в IndexedDB «UserDataDB»:
// на сервере гость ничего не хранит. При первом запуске он один раз забирает
// то, что сервер накопил для него раньше (GET /api/user-data).
// С учётной записью здесь резервная копия: запись ложится сначала сюда, потом
// уходит на сервер (POST /api/user-data/sync). Нет связи — ждёт в очереди.
//
// Остальные модули об этом не знают. Они, как и раньше, зовут /api/history,
// /api/timecode/… и другие адреса из API ниже, а bgFetch (poster-prefetch.js)
// сначала предлагает запрос сюда: handle() отвечает сам в том же формате, что
// сервер, или возвращает null — тогда запрос идёт в сеть.
//
// Сервер старый, без /api/user-data (404) — модуль не вмешивается: всё, кроме
// избранного, работает через сервер, как раньше.
//
// Записи лежат в памяти (их немного, а отвечать надо сразу) и дублируются в
// IndexedDB. Ключ — «владелец|раздел|ключ», владелец — id данных учётки или
// 'guest'. Он не меняется, пока открыта страница: смена профиля её перезагружает.
//
// Совместимость: ES5 (Chrome 53 на телевизорах).
(function () {
    'use strict';

    var DB_NAME = 'UserDataDB';
    var STORE = 'rows';
    var GUEST = 'guest';
    var PARTS = ['history', 'timecodes', 'media', 'prefs', 'favorites', 'queue', 'meta'];
    var SYNC_PARTS = 'history,timecodes,media,prefs,favorites';
    var MAX_HISTORY = 100;            // как на сервере
    var MAX_ROWS = 3000;              // таймкодов и дорожек; лишние — самые старые
    var CHUNK = 400;                  // строк в одном запросе
    var FRESH_MS = 20000;             // чаще данные других устройств не спрашиваем
    var FRESH_WAIT_MS = 4000;         // дольше ответа не ждём — показываем свои
    var FIRST_WAIT_MS = 10000;        // а при первом запуске показывать ещё нечего
    var RETRY_MS = 30000;
    var FULL_MS = 24 * 3600 * 1000;   // раз в сутки таймкоды и дорожки — целиком
    var VIEW_MS = 7 * 24 * 3600 * 1000;
    var LS_SERVER = 'userDataServer'; // сервер, который умеет /api/user-data
    var LS_EXIT = 'userDataExit:';    // позиция, записанная при закрытии страницы
    var LS_TICK = 'userDataTick';     // «данные изменились» — другим вкладкам
    var LS_TS = 'userDataTorrServer'; // адрес гостя — каналам Android TV (MainActivity.kt)

    function ls(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
    function lsSet(key, val) { try { localStorage.setItem(key, val); } catch (e) { } }
    function lsDel(key) { try { localStorage.removeItem(key); } catch (e) { } }

    var account = (ls('authToken') && ls('clientId')) || '';
    var owner = account || GUEST;

    var mem = null;
    var local = null;         // null — ещё не решили, true — отвечаем сами
    var clock = 0;            // на сколько часы сервера впереди часов устройства
    var stale = false;        // другая вкладка что-то записала
    var links = {};           // «hash|файл» → фильм, если своей позиции у файла нет
    var told = {};            // о каких файлах сервер учётки уже знает

    function now() { return Date.now() + clock; }
    function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }
    function values(obj) { return Object.keys(obj).map(function (k) { return obj[k]; }); }
    function newestFirst(a, b) { return b.at - a.at; }

    function limit(promise, ms) {
        return new Promise(function (resolve) {
            var timer = setTimeout(function () { resolve(null); }, ms);
            var done = function (v) { clearTimeout(timer); resolve(v); };
            promise.then(done, function () { done(null); });
        });
    }

    // ==================== IndexedDB ====================

    var dbPromise = null;

    function openDB() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise(function (resolve, reject) {
            var req = indexedDB.open(DB_NAME, 1);
            req.onupgradeneeded = function () { req.result.createObjectStore(STORE, { keyPath: 'k' }); };
            req.onsuccess = function () { resolve(req.result); };
            req.onerror = function () { reject(req.error); };
        });
        return dbPromise;
    }

    /** Все записи владельца: { раздел: { ключ: запись } } */
    function readAll(who) {
        return openDB().then(function (db) {
            return new Promise(function (resolve, reject) {
                var req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll(IDBKeyRange.bound(who + '|', who + '|\uffff'));
                req.onerror = function () { reject(req.error); };
                req.onsuccess = function () {
                    var out = {};
                    PARTS.forEach(function (p) { out[p] = {}; });
                    req.result.forEach(function (r) {
                        var rest = r.k.slice(who.length + 1), i = rest.indexOf('|');
                        if (out[rest.slice(0, i)]) out[rest.slice(0, i)][rest.slice(i + 1)] = r.v;
                    });
                    resolve(out);
                };
            });
        });
    }

    /** ops: [раздел, ключ, запись или null — удалить] */
    function write(who, ops) {
        if (!ops.length) return Promise.resolve();
        return openDB().then(function (db) {
            return new Promise(function (resolve, reject) {
                var tx = db.transaction(STORE, 'readwrite'), store = tx.objectStore(STORE);
                ops.forEach(function (op) {
                    var k = who + '|' + op[0] + '|' + op[1];
                    if (op[2] === null) store['delete'](k); else store.put({ k: k, v: op[2] });
                });
                tx.oncomplete = function () { lsSet(LS_TICK, String(Math.random())); resolve(); };
                tx.onerror = tx.onabort = function () { reject(tx.error); };
            });
        })['catch'](function (e) { console.warn('⚠️ Данные зрителя не записаны:', e); });
    }

    /** Записать у себя: память сразу, база следом */
    function save(ops) {
        ops.forEach(function (op) {
            if (op[2] === null) delete mem[op[0]][op[1]]; else mem[op[0]][op[1]] = op[2];
        });
        return write(owner, ops);
    }
    function setMeta(key, val) { return save([['meta', key, val]]); }
    function shareTorrServer() { if (!account && mem.meta.torrserver) lsSet(LS_TS, JSON.stringify(mem.meta.torrserver)); }

    window.addEventListener('storage', function (e) { if (e.key === LS_TICK) stale = true; });

    // ==================== ОЧЕРЕДЬ НА СЕРВЕР ====================

    /** Сервер примет только числовой id TMDB; прочее остаётся на устройстве */
    function syncable(part, row) {
        if (part !== 'history' && part !== 'favorites') return true;
        return /^\d{1,10}$/.test(row.tmdbId) && (row.mediaType === 'movie' || row.mediaType === 'tv');
    }

    /** Изменить записи и, с учёткой, отметить их к отправке */
    function change(ops) {
        var all = ops.slice();
        if (account) {
            ops.forEach(function (op) {
                var row = op[2] || mem[op[0]][op[1]];
                if (!row || !syncable(op[0], row)) return;
                var q = { n: Math.random(), part: op[0], key: op[1] };
                if (!op[2]) { q.gone = { tmdbId: row.tmdbId, mediaType: row.mediaType, at: now() }; }
                all.push(['queue', op[0] + '|' + op[1], q]);
            });
        }
        var saved = save(all);
        if (account) flushSoon();
        return saved;
    }

    function clearPart(part) {
        var ops = Object.keys(mem[part]).map(function (k) { return [part, k, null]; });
        if (account) {
            Object.keys(mem.queue).forEach(function (k) { if (mem.queue[k].part === part) ops.push(['queue', k, null]); });
            ops.push(['queue', part + '|*', { n: Math.random(), part: part, key: '*', cleared: now() }]);
        }
        var saved = save(ops);
        if (account) flushSoon();
        return saved;
    }

    var flushTimer = null;
    function flushSoon(ms) {
        if (flushTimer || !local) return;
        flushTimer = setTimeout(function () { flushTimer = null; if (Object.keys(mem.queue).length) sync(false); }, ms || 300);
    }
    window.addEventListener('online', function () { downUntil = 0; if (account && mem) flushSoon(); });

    // ==================== СЕРВЕР ====================

    function net(url, init) { return window.BgFetch && BgFetch.direct ? BgFetch.direct(url, init) : fetch(url, init); }

    function supported() { return ls(LS_SERVER) === SERVER_URL; }

    /** Ответ сервера; e.missing — маршрута нет, сервер старый */
    function call(path, init) {
        return net(SERVER_URL + path, init).then(function (r) {
            var fail = function (missing) {
                var e = new Error('HTTP ' + r.status);
                e.missing = missing;
                throw e;
            };
            if (r.status === 404 || r.status === 405) fail(true);
            if (!r.ok) fail(false);
            // Старый сервер на незнакомый адрес может отдать и страницу
            return r.json().then(function (d) { return d && d.success ? d : fail(true); }, function () { return fail(true); });
        }).then(function (d) {
            lsSet(LS_SERVER, SERVER_URL);
            return d;
        });
    }

    var busy = null;          // { pull, done } — запрос в пути
    var pulledAt = 0;
    var downUntil = 0;

    /** Отправить накопленное; pull — заодно забрать изменения других устройств */
    function sync(pull) {
        if (busy && (busy.pull || !pull)) return busy.done;
        var job = { pull: pull };
        job.done = (busy ? busy.done : Promise.resolve()).then(function () { return exchange(pull); }).then(function () {
            downUntil = 0;
            return true;
        }, function (e) {
            downUntil = Date.now() + RETRY_MS;
            if (e.missing && !supported()) local = false;
            console.warn('⚠️ Синхронизация с учётной записью:', e.message);
            return false;
        }).then(function (ok) {
            if (busy === job) busy = null;
            if (Object.keys(mem.queue).length) flushSoon(ok ? 50 : RETRY_MS * 2);
            return ok;
        });
        busy = job;
        return job.done;
    }

    function exchange(pull) {
        var body = { removed: {} }, sent = {}, n = 0;
        Object.keys(mem.queue).some(function (k) {
            var q = mem.queue[k], cleared = mem.queue[q.part + '|*'];
            // Раздел очищен — вместо списка удалений одно время, самое позднее
            if (cleared && (q.cleared || q.gone)) {
                body.removed[q.part] = Math.max(body.removed[q.part] || 0, cleared.cleared, q.gone ? q.gone.at : 0);
            } else if (q.gone) {
                (body.removed[q.part] = body.removed[q.part] || []).push(q.gone);
            } else if (mem[q.part][q.key]) (body[q.part] = body[q.part] || []).push(mem[q.part][q.key]);
            sent[k] = q.n;
            return ++n >= CHUNK;
        });
        var full = !mem.meta.fullAt || Math.abs(Date.now() - mem.meta.fullAt) > FULL_MS;
        if (pull) {
            body.want = SYNC_PARTS;
            body.since = full ? 0 : mem.meta.since || 0;
        }
        return call('/api/user-data/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(function (d) {
            clock = d.now - Date.now();
            var ops = [['meta', 'clock', clock]];
            Object.keys(sent).forEach(function (k) {
                // Пока запрос шёл, запись могли изменить ещё раз
                if (mem.queue[k] && mem.queue[k].n === sent[k]) { delete mem.queue[k]; ops.push(['queue', k, null]); }
            });
            if (pull) {
                pulledAt = Date.now();
                ops.push(['meta', 'since', d.now]);
                if (full) ops.push(['meta', 'fullAt', Date.now()]);
                ops = ops.concat(mirrorPart('history', d.history), mirrorPart('favorites', d.favorites), mergeRows(d));
            }
            return save(ops);
        });
    }

    var KEYS = {
        history: function (r) { return r.tmdbId + '|' + r.mediaType; },
        favorites: function (r) { return r.tmdbId + '|' + r.mediaType; },
        timecodes: function (r) { return r.hash + '|' + r.fileId; },
        prefs: function (r) { return r.hash + '|' + r.fileId; },
        media: function (r) { return r.mediaKey; }
    };

    /** История и избранное: на сервере — полный список, повторяем его у себя */
    function mirrorPart(part, rows) {
        var ops = [], there = {}, cleared = mem.queue[part + '|*'];
        (rows || []).forEach(function (r) {
            var k = KEYS[part](r), q = mem.queue[part + '|' + k], mine = mem[part][k];
            // Ещё не отправленное своё важнее
            if (q || (cleared && r.at <= cleared.cleared)) return;
            there[k] = 1;
            if (!mine || mine.at !== r.at || mine.title !== r.title) ops.push([part, k, r]);
        });
        Object.keys(mem[part]).forEach(function (k) {
            if (!there[k] && !mem.queue[part + '|' + k] && syncable(part, mem[part][k])) ops.push([part, k, null]);
        });
        if (part === 'favorites' && ops.length && typeof window.invalidateFavoritesRow === 'function') setTimeout(window.invalidateFavoritesRow, 0);
        return ops;
    }

    /** Записи, которых здесь нет или которые свежее своих */
    function mergeRows(d, parts) {
        var ops = [];
        (parts || ['timecodes', 'media', 'prefs']).forEach(function (part) {
            (d[part] || []).forEach(function (r) {
                var k = KEYS[part](r), mine = mem[part][k];
                r.at = r.at || 0;
                if (!mine || mine.at < r.at) ops.push([part, k, r]);
            });
        });
        return ops;
    }

    /** Перед чтением: с учёткой — что нового на других устройствах */
    function fresh() {
        if (account) {
            if (Date.now() - pulledAt < FRESH_MS || Date.now() < downUntil) return Promise.resolve();
            return limit(sync(true), FRESH_WAIT_MS);
        }
        if (mem.meta.imported || Date.now() < downUntil) return Promise.resolve();
        return limit(importGuest(), FRESH_WAIT_MS);
    }

    // ==================== ПЕРВЫЙ ЗАПУСК ====================

    var importing = null;

    /** Гость один раз забирает с сервера то, что тот хранил для него раньше */
    function importGuest() {
        var id = ls('clientId');
        // Своего id ещё нет — забирать нечего, узнаём только, новый ли сервер (на
        // запрос без id такой отвечает 400). Появится id — fresh() проверит и его
        if (!id) {
            return supported() ? Promise.resolve(true) : net(SERVER_URL + '/api/user-data').then(function (r) {
                if (r.status === 400) lsSet(LS_SERVER, SERVER_URL);
            });
        }
        if (importing) return importing;
        importing = call('/api/user-data?clientId=' + encodeURIComponent(id)).then(function (d) {
            // Не дождались и работаем через сервер — заберём при следующем запуске
            if (local === false) return;
            clock = d.now - Date.now();
            var ops = mergeRows(d, ['history', 'timecodes', 'media', 'prefs', 'favorites']);
            if (d.torrserver && !mem.meta.torrserver) ops.push(['meta', 'torrserver', torrServerRow(d.torrserver)]);
            ops.push(['meta', 'imported', d.now], ['meta', 'clock', clock]);
            // В учётку эти данные уже попали при входе — второй раз не понесём
            if (Profiles.owner().id) ops.push(['meta', 'adoptedAt', d.now]);
            return save(ops);
        }).then(function () { importing = null; return true; }, function (e) {
            importing = null;
            downUntil = Date.now() + RETRY_MS;
            if (e.missing && !supported()) local = false;
            return false;
        });
        return importing;
    }

    /** Вошли в первую учётку устройства — данные гостя переходят в неё */
    var guestTorrServer = null;

    function adoptGuest() {
        if (!account || Profiles.owner().id !== account) return Promise.resolve();
        return readAll(GUEST).then(function (g) {
            var since = g.meta.adoptedAt || 0, ops = [], last = since;
            ['history', 'timecodes', 'media', 'prefs', 'favorites'].forEach(function (part) {
                Object.keys(g[part]).forEach(function (k) {
                    var r = g[part][k], mine = mem[part][k];
                    if (r.at <= since) return;
                    last = Math.max(last, r.at);
                    if (!mine || mine.at < r.at) ops.push([part, k, r]);
                });
            });
            var ts = g.meta.torrserver;
            if (ts && ts.at > since) { guestTorrServer = ts; last = Math.max(last, ts.at); }
            if (last === since) return;
            return change(ops).then(function () { return write(GUEST, [['meta', 'adoptedAt', last]]); });
        });
    }

    /** Самые старые таймкоды и дорожки не копим */
    function trim() {
        var ops = [];
        ['timecodes', 'media', 'prefs'].forEach(function (part) {
            var keys = Object.keys(mem[part]);
            if (keys.length <= MAX_ROWS) return;
            keys.sort(function (a, b) { return mem[part][a].at - mem[part][b].at; });
            keys.slice(0, keys.length - MAX_ROWS + 500).forEach(function (k) { if (!mem.queue[part + '|' + k]) ops.push([part, k, null]); });
        });
        return save(ops);
    }

    var opened = openDB().then(function () { return readAll(owner); }).then(function (data) {
        mem = data;
        clock = mem.meta.clock || 0;
        links = mem.meta.links || {};
        var exit = null;
        try { exit = JSON.parse(ls(LS_EXIT + owner) || 'null'); } catch (e) { }
        lsDel(LS_EXIT + owner);
        if (exit && exit.hash) saveTimecode(exit, exit.at);
        return trim().then(adoptGuest);
    });

    /** Решаем один раз: отвечаем сами (true) или всё идёт на сервер (false) */
    var ready = opened.then(function () {
        if (account ? mem.meta.since : mem.meta.imported) { local = true; return; }
        // Первый запуск: ждём данные с сервера, показывать пока нечего
        local = true;
        return limit(account ? sync(true) : importGuest(), FIRST_WAIT_MS).then(function () {
            // Связи не было, и умеет ли сервер хранить по-новому, неизвестно
            if (!supported()) local = false;
        });
    }).then(function () {
        if (local && account) flushSoon(1000);
        if (local) shareTorrServer();
        return local;
    })['catch'](function (e) {
        console.warn('⚠️ UserDataDB недоступна — данные хранит сервер:', e);
        local = false;
        return false;
    });

    /** Другая вкладка записала своё — перечитываем базу; встроенный плеер — забираем */
    function current() {
        if (!stale) return fromPlayer();
        stale = false;
        return readAll(owner).then(function (data) { mem = data; }, function () { }).then(fromPlayer);
    }

    // ==================== ВСТРОЕННЫЙ ПЛЕЕР ANDROID ====================
    //
    // С учётной записью он сам пишет на сервер, без неё — в свою память
    // (PlayerLocalData.kt), а мы забираем оттуда позиции и озвучку.

    function appKeepsData() { return !account && !!(window.AndroidJS && typeof AndroidJS.takePlayerData === 'function'); }

    function fromPlayer() {
        if (!appKeepsData()) return Promise.resolve();
        var rows = [];
        try { rows = JSON.parse(AndroidJS.takePlayerData() || '[]'); } catch (e) { }
        return Promise.all(rows.map(function (r) {
            var at = r.at + clock;
            return r.audioTrack === undefined ? saveTimecode(r, at) : savePref(r, 'audioTrack', at);
        }));
    }

    /** Данные для запуска плеера (local_data): озвучка по файлам раздачи. null — хранит сервер */
    function playerData(hash) {
        if (!appKeepsData() || !local) return null;
        var out = { audio: {} }, last = null, mine = {};
        values(mem.prefs).forEach(function (p) {
            if (p.hash !== hash || num(p.audioTrack) === null) return;
            out.audio[p.fileId] = p.audioTrack;
            if (!last || last.at < p.at) last = p;
        });
        if (last) out.audioLast = last.audioTrack;
        // Плеер фильма не знает, а страницу могут закрыть вместе с ним
        Object.keys(links).forEach(function (k) { if (k.indexOf(hash + '|') === 0) mine[k] = links[k]; });
        setMeta('links', mine);
        return out;
    }

    // ==================== ИСТОРИЯ ====================

    /** «Продолжить» для карточки истории; tv — последние серии по сериалам */
    function resumeOf(row, tv) {
        var m = row.mediaType === 'tv' ? tv[row.tmdbId] : mem.media['movie:' + row.tmdbId];
        if (!m || !(m.timecode > 0) || !m.hash) return null;
        var out = { hash: m.hash, fileId: m.fileId, timecode: m.timecode, duration: m.duration || 0, updatedAt: m.at };
        var p = m.mediaKey.split(':');
        if (p[0] === 'tv') { out.season = +p[2]; out.episode = +p[3]; }
        return out;
    }

    function history() {
        var tv = {};
        values(mem.media).forEach(function (m) {
            var p = m.mediaKey.split(':');
            if (p[0] === 'tv' && (!tv[p[1]] || tv[p[1]].at < m.at)) tv[p[1]] = m;
        });
        var list = values(mem.history).sort(newestFirst).map(function (r) {
            var o = { tmdbId: r.tmdbId, title: r.title, mediaType: r.mediaType, posterPath: r.posterPath, timestamp: r.at, watchedAt: new Date(r.at).toISOString() };
            var resume = resumeOf(r, tv);
            if (resume) o.resume = resume;
            return o;
        });
        return { success: true, clientId: ls('clientId'), history: list, total: list.length, lastUpdated: list.length ? list[0].timestamp : now(), timestamp: now() };
    }

    function addHistory(b) {
        var row = { tmdbId: String(b.tmdbId || ''), mediaType: b.mediaType, title: String(b.title || '').slice(0, 500), posterPath: b.posterPath || null, at: now() };
        if (!syncable('history', row) || !row.title) return null;
        var k = KEYS.history(row), old = mem.history[k];
        row.seen = old && old.seen;
        // Гость историю на сервер не шлёт — для «В тренде» считаем просмотр без
        // указания, кто смотрел: раз в неделю на фильм
        if (!account && !(now() - row.seen < VIEW_MS)) {
            row.seen = row.at;
            net(SERVER_URL + '/api/history/view', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    tmdbId: row.tmdbId, mediaType: row.mediaType, title: row.title.slice(0, 200),
                    posterPath: /^\/[A-Za-z0-9._-]+$/.test(row.posterPath || '') ? row.posterPath : null
                })
            })['catch'](function () { });
        }
        return change([['history', k, row]]).then(function () {
            var extra = Object.keys(mem.history).sort(function (a, b2) { return newestFirst(mem.history[a], mem.history[b2]); }).slice(MAX_HISTORY);
            return save(extra.map(function (key) { return ['history', key, null]; }));
        }).then(function () { return { success: true, clientId: ls('clientId') }; });
    }

    function removeRow(part, id, mediaType) {
        var k = String(id) + '|' + mediaType;
        return mem[part][k] ? change([[part, k, null]]) : Promise.resolve();
    }

    // ==================== ПОЗИЦИИ ПРОСМОТРА ====================
    //
    // Те же правила, что у сервера (timecodes.rs): позиция хранится по файлу
    // раздачи и, если известно, какой в нём фильм или серия (mediaKey), ещё и
    // общая на все раздачи. Отдаём ту, что новее.

    /** Какой фильм в файле. Свою более свежую позицию поднимаем в общую */
    function mediaKeyOf(k, given, ops) {
        var own = mem.timecodes[k], known = (own && own.mediaKey) || links[k];
        if (!given) return known;
        links[k] = given;
        if (own && own.mediaKey !== given) {
            own = Object.assign({}, own, { mediaKey: given });
            ops.push(['timecodes', k, own]);
        }
        var common = mem.media[given];
        if (own && own.timecode > 0 && (!common || common.at < own.at)) ops.push(['media', given, mediaRow(own, given)]);
        return given;
    }
    function mediaRow(t, key) { return { mediaKey: key, timecode: t.timecode, duration: t.duration, hash: t.hash, fileId: t.fileId, at: t.at }; }

    function saveTimecode(b, at) {
        var row = { hash: String(b.hash), fileId: String(b.fileId), timecode: num(b.timecode) || 0, duration: num(b.duration), at: at || now() };
        var k = KEYS.timecodes(row), own = mem.timecodes[k];
        if (own && own.at > row.at) return Promise.resolve();
        row.mediaKey = b.mediaKey || (own && own.mediaKey) || links[k] || null;
        var ops = [['timecodes', k, row]];
        if (row.mediaKey) ops.push(['media', row.mediaKey, mediaRow(row, row.mediaKey)]);
        return change(ops);
    }

    function findTimecode(hash, fileId, given, ops) {
        var k = hash + '|' + fileId, key = mediaKeyOf(k, given, ops);
        var own = mem.timecodes[k], common = key && mem.media[key];
        return !common || (own && own.at >= common.at) ? own : common;
    }

    /**
     * Встроенный плеер Android шлёт позиции на сервер сам и без названия
     * фильма: какой фильм в файле, сервер узнаёт из этих запросов страницы.
     */
    function tellServer(hash, fileIds, url, init) {
        if (!account) return;
        var unknown = fileIds.filter(function (f) { return !told[hash + '|' + f]; });
        if (!unknown.length) return;
        unknown.forEach(function (f) { told[hash + '|' + f] = 1; });
        net(url, init)['catch'](function () { });
    }

    function batch(b, url, init) {
        var ops = [], out = {}, keys = b.mediaKeys || {};
        (b.fileIds || []).forEach(function (f) {
            var t = findTimecode(b.hash, String(f), keys[f], ops);
            if (t && t.timecode > 0) out[f] = { timecode: t.timecode, duration: t.duration, timestamp: t.at };
        });
        if (ops.length) change(ops);
        tellServer(b.hash, Object.keys(keys), url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: init.body });
        return { success: true, timecodes: out };
    }

    function timecode(q, url) {
        var ops = [], t = findTimecode(q.hash, q.fileId, q.mediaKey, ops);
        if (ops.length) change(ops);
        if (q.mediaKey) tellServer(q.hash, [q.fileId], url);
        return t ? { success: true, timecode: t.timecode, duration: t.duration, timestamp: t.at } : { success: true, timecode: 0, duration: null };
    }

    // ==================== ДОРОЖКИ ====================

    function savePref(b, field, at) {
        var k = b.hash + '|' + b.fileId;
        if (at && mem.prefs[k] && mem.prefs[k].at > at) return Promise.resolve();
        var row = Object.assign({ hash: String(b.hash), fileId: String(b.fileId), audioTrack: null, subtitleTrack: null }, mem.prefs[k]);
        row[field] = num(b[field]);
        row.at = at || now();
        return change([['prefs', k, row]]).then(function () { return { success: true }; });
    }

    /** Нет выбора для файла — берём последний в этой же раздаче */
    function prefs(q) {
        var own = mem.prefs[q.hash + '|' + q.fileId] || {};
        var pick = function (field) {
            if (num(own[field]) !== null) return own[field];
            var near = values(mem.prefs).filter(function (p) { return p.hash === q.hash && num(p[field]) !== null; }).sort(newestFirst)[0];
            return near ? near[field] : null;
        };
        var sub = pick('subtitleTrack');
        return { success: true, audioTrack: pick('audioTrack'), subtitleTrack: sub === null ? -1 : sub };
    }

    // ==================== TORRSERVER ====================

    function torrServerRow(c) {
        return { url: c.url || '', authEnabled: !!c.authEnabled, login: c.login || '', password: c.password || '', at: now() };
    }

    function readConfig(url, init) {
        return net(url, init).then(function (r) { return r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status)); }).then(function (d) {
            var own = account ? null : mem.meta.torrserver;
            // Гость вошёл в учётку, где адреса ещё нет, — переносим свой
            if (account && guestTorrServer && !(d.config && d.config.url)) {
                own = guestTorrServer;
                net(SERVER_URL + '/api/client/config', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ clientId: account, url: own.url, authEnabled: own.authEnabled, login: own.login, password: own.password })
                })['catch'](function () { });
            }
            if (own) d.config = configOf(own);
            else if (account && d.config && d.config.url) setMeta('torrserver', torrServerRow(d.config));
            return d;
        }, function (e) {
            // Сервер недоступен — адрес знаем и без него
            if (!mem.meta.torrserver) throw e;
            return { clientId: ls('clientId'), config: configOf(mem.meta.torrserver), hasSavedConfig: true };
        });
    }
    function configOf(ts) {
        return { url: ts.url, authEnabled: ts.authEnabled, login: ts.login, password: ts.password, hasPassword: !!ts.password };
    }

    /**
     * Свой сервер дома пускает к TorrServer в домашней сети только по адресам,
     * которые ему сохранили, — такому адрес сообщаем и без учётной записи.
     */
    function isHomeServer() {
        var host = SERVER_URL.replace(/^https?:\/\//, '').replace(/[:\/].*$/, '');
        return /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(host) || /\.(local|lan|home)$/.test(host) || host.indexOf('.') === -1;
    }

    function saveConfig(b, url, init) {
        var saved = setMeta('torrserver', torrServerRow(b));
        shareTorrServer();
        if (account || isHomeServer()) return net(url, init);
        return saved.then(function () { return { success: true, clientId: ls('clientId') }; });
    }

    // ==================== ЗАПРОСЫ ====================

    /** Гость держит адрес TorrServer у себя — серверу он нужен для пробы файла */
    function withTorrServer(url) {
        var ts = !account && ((window.AppState && AppState.currentTorrserverUrl) || (mem.meta.torrserver && mem.meta.torrserver.url));
        return ts ? url + '&torrserver=' + encodeURIComponent(ts) : url;
    }

    /** Проба файла — с сервера, позиция и дорожки — свои */
    function prepare(q, url, init) {
        return Promise.all([net(withTorrServer(url), init), fresh()]).then(function (both) {
            var r = both[0];
            if (!r.ok) return r;
            return r.json().then(function (d) {
                if (!d || !d.success) return d;
                d.prefs = prefs(q);
                if (q.timecode === '1') {
                    var t = findTimecode(q.hash, q.fileId, null, []);
                    d.timecode = (t && t.timecode) || 0;
                }
                return d;
            });
        });
    }

    // Чтение: сначала спрашиваем, что нового на других устройствах
    var READ = {
        'GET /api/history': history,
        'GET /api/timecode/get': timecode,
        'POST /api/timecode/batch': batch,
        'GET /api/media/prefs/get': prefs,
        'GET /api/audio/pref/get': prefs,
        'GET /api/subtitle/pref/get': prefs
    };
    var WRITE = {
        'POST /api/history/add': addHistory,
        'DELETE /api/history/remove': function (b) { return removeRow('history', b.tmdbId, b.mediaType).then(function () { return { success: true }; }); },
        'DELETE /api/history/clear': function () { return clearPart('history').then(function () { return { success: true }; }); },
        'POST /api/timecode/save': function (b) { return saveTimecode(b).then(function () { return { success: true }; }); },
        'POST /api/audio/pref/save': function (b) { return savePref(b, 'audioTrack'); },
        'POST /api/subtitle/pref/save': function (b) { return savePref(b, 'subtitleTrack'); },
        'GET /api/client/config': function (q, url, init) { return readConfig(url, init); },
        'POST /api/client/config': saveConfig,
        'GET /api/playback/prepare': prepare,
        'GET /api/file/info': function (q, url, init) { return net(withTorrServer(url), init); }
    };

    function params(url) {
        var out = {}, at = url.indexOf('?');
        if (at !== -1) url.slice(at + 1).split('&').forEach(function (p) {
            var i = p.indexOf('=');
            if (i > 0) out[p.slice(0, i)] = decodeURIComponent(p.slice(i + 1).replace(/\+/g, ' '));
        });
        return out;
    }

    /** Ответ того же вида, что у fetch: дальше его читают как ответ сервера */
    function reply(data) {
        if (data && typeof data.json === 'function') return data;
        var ok = data !== null, text = JSON.stringify(ok ? data : { success: false });
        return {
            ok: ok, status: ok ? 200 : 400,
            json: function () { return Promise.resolve(JSON.parse(text)); },
            text: function () { return Promise.resolve(text); }
        };
    }

    /** Обещание с ответом или null — запрос не наш */
    function handle(url, init) {
        url = String(url);
        if (local === false) return null;
        var path = url.indexOf(SERVER_URL + '/') === 0 ? url.slice(SERVER_URL.length) : url;
        var name = ((init && init.method) || 'GET').toUpperCase() + ' ' + path.split('?')[0];
        var read = READ[name], run = read || WRITE[name];
        if (!run) return null;
        var q = params(path), b = {};
        try { b = init && init.body ? JSON.parse(init.body) : {}; } catch (e) { return null; }
        // Чужой clientId — не про эти данные
        var id = q.clientId || b.clientId;
        if (id && id !== String(ls('clientId'))) return null;
        return ready.then(function () {
            if (!local) return net(url, init);
            return current().then(function () { return read ? fresh() : null; }).then(function () {
                if (!local) return net(url, init);
                return Promise.resolve(run(name.indexOf('GET ') === 0 ? q : b, url, init || {})).then(reply);
            });
        });
    }

    /**
     * Страница закрывается: IndexedDB уже не успеет, поэтому позиция — в
     * localStorage, в базу её переложит следующий запуск. true — серверу её
     * слать не нужно.
     */
    function saveOnExit(b) {
        if (local === false) return false;
        lsSet(LS_EXIT + owner, JSON.stringify({ hash: b.hash, fileId: b.fileId, timecode: b.timecode, duration: b.duration, mediaKey: b.mediaKey, at: now() }));
        return local === true && !account;
    }

    // ==================== ИЗБРАННОЕ ====================

    /** FavoritesDB поверх этих данных; old — прежняя база, из неё забираем раз */
    function favorites(old) {
        var key = function (id, mt) { return String(id) + '|' + (mt || 'movie'); };
        var usable = function (id) { return id !== undefined && id !== null && id !== ''; };
        var pack = function (it) {
            return {
                tmdbId: String(it.id !== undefined ? it.id : it.tmdbId), mediaType: it.media_type || 'movie', title: String(it.title || it.name || '').slice(0, 500),
                posterPath: it.poster_path || null, voteAverage: num(it.vote_average), releaseDate: it.release_date || it.first_air_date || null, at: it.addedAt || now()
            };
        };
        var unpack = function (r) {
            return {
                key: r.tmdbId + '_' + r.mediaType, id: /^\d+$/.test(r.tmdbId) ? +r.tmdbId : r.tmdbId, media_type: r.mediaType, title: r.title, name: r.title,
                poster_path: r.posterPath, vote_average: r.voteAverage, release_date: r.releaseDate, addedAt: r.at
            };
        };
        var broken = false;
        var moved = opened.then(function () {
            if (mem.meta.favorites) return;
            return old.list().then(function (items) {
                if (!items.length) return;
                var ops = items.map(pack).filter(function (r) { return !mem.favorites[KEYS.favorites(r)]; })
                    .map(function (r) { return ['favorites', KEYS.favorites(r), r]; });
                return change(ops).then(function () { return setMeta('favorites', 1); });
            });
        })['catch'](function () { broken = true; });
        /** Без своей базы избранное остаётся в прежней */
        var via = function (name, run) {
            return function (a, b) {
                return moved.then(function () { return broken ? old[name](a, b) : current().then(function () { return run(a, b); }); });
            };
        };
        var has = function (id, mt) { return broken ? old.has(id, mt) : !!(mem && usable(id) && mem.favorites[key(id, mt)]); };
        var add = function (it) {
            if (!it || !usable(it.id !== undefined ? it.id : it.tmdbId)) return Promise.resolve(false);
            var r = pack(it);
            r.at = now();
            return change([['favorites', KEYS.favorites(r), r]]).then(function () { return true; });
        };
        var remove = function (id, mt) { return removeRow('favorites', id, mt || 'movie').then(function () { return true; }); };
        return {
            ready: function () { return moved.then(function () { return broken ? old.ready() : null; }); },
            has: has,
            add: via('add', add),
            remove: via('remove', remove),
            toggle: via('toggle', function (it) {
                var id = it && (it.id !== undefined ? it.id : it.tmdbId), mt = it && it.media_type;
                if (has(id, mt)) return remove(id, mt).then(function () { return false; });
                return add(it);
            }),
            list: via('list', function () {
                return ready.then(function () { return local ? fresh() : null; }).then(function () {
                    return values(mem.favorites).sort(newestFirst).map(unpack);
                });
            }),
            clear: via('clear', function () { return clearPart('favorites').then(function () { return true; }); }),
            count: function () { return broken ? old.count() : mem ? Object.keys(mem.favorites).length : 0; }
        };
    }

    window.UserData = {
        handle: handle,
        saveOnExit: saveOnExit,
        favorites: favorites,
        playerData: playerData,
        ready: ready,
        /** Данные только на этом устройстве: учётной записи нет */
        isLocalOnly: function () { return local === true && !account; },
        /** Адрес TorrServer гостя: { url, authEnabled, login, password } или null */
        torrServer: function () { return ready.then(function () { return local && !account ? mem.meta.torrserver || null : null; }); }
    };
})();
