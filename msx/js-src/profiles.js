// profiles.js — профили на устройстве: у каждого свои история, избранное,
// настройки приложения и TorrServer.
//
// Профиль — это аккаунт (account.js), в который на этом устройстве уже входили.
// Историю, позиции просмотра и адрес TorrServer сервер и так хранит отдельно
// для каждого аккаунта (по clientId = dataId). Остальное лежит на устройстве:
//   localStorage — внешний вид, плеер, поиск, трекеры, список расширений…
//   IndexedDB    — избранное, метки «Выбирали», данные расширений.
// История, позиции, дорожки и избранное — в user-data.js: там записи помечены
// владельцем, и подменять при переключении нечего.
// Здесь это разводится по профилям: при переключении ключи localStorage уходят
// в снимок profileData:<id>, на их место встают ключи другого профиля, а базы
// открываются со своим суффиксом (dbName).
//
// Подмена идёт только при загрузке страницы, этим файлом — он стоит раньше
// config.js. Подменить на лету нельзя: значения уже прочитаны десятками мест, и
// запись, начатая одним профилем (позиция просмотра), попала бы в другой.
//
// localStorage:
//   profiles          — [{ id, login, token, color }] в порядке добавления
//   profileData:<слот> — снимок ключей профиля, пока активен другой
//   profileActive     — слот, чьи данные сейчас лежат в localStorage
//   profilePending    — на кого переключиться при следующей загрузке
//   profileOwner      — { id, login } первого аккаунта: ему достались данные, что
//                       были на устройстве до профилей
//   profileSpace      — суффикс баз IndexedDB активного профиля ('' — прежние)
//
// Слот: 'base' — само устройство без входа и первый аккаунт (данные у них одни,
// как и было до профилей), у остальных аккаунтов — их id. Главное — кто вошёл
// (authToken + clientId): данные подтягиваются под него при загрузке, даже если
// вход сделали мимо этого модуля (login.html).
//
// Совместимость: ES5 (Chrome 53 на телевизорах).
(function () {
    'use strict';

    var LIST = 'profiles';
    var DATA = 'profileData:';
    var PENDING = 'profilePending';
    var ACTIVE = 'profileActive';
    var OWNER = 'profileOwner';
    var SPACE = 'profileSpace';
    var BASE = 'base';
    var DEVICE_ID = 'device';  // «профиль» без входа — само устройство
    var COLORS = 8;           // styles.css: .profile-avatar[data-color]

    // Свойства устройства, а не человека: кодеки, экран, порты и кэши.
    // Остаются на месте при любом профиле
    var DEVICE_KEYS = {
        deviceClientId: 1, uiResolution: 1, webosScheme: 1,
        supportedCodecs: 1, dolbyVisionSupported: 1, dolbyVisionCheckUA: 1,
        wasmPlaybackOff: 1, wasmLastRun: 1, tizenAvplay: 1, heroNativeTrailer: 1,
        tsDeviceWebosPort: 1, tsDeviceTizenPort: 1, tsDeviceStopOnExit: 1,
        tsSmartHubPreview2: 1, tsSmartHubStatus: 1, playerDiag: 1, tsDebug: 1
    };
    var DEVICE_PREFIXES = ['profile', 'userData', 'ts_collmap_', 'ts_img_accept', 'ts_home_row'];
    // Кто вошёл — меняет applyPending; ни в снимок, ни под замену не идёт
    var IDENTITY = { clientId: 1, authToken: 1, authLogin: 1 };

    function get(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
    function set(key, val) { localStorage.setItem(key, val); }
    function del(key) { try { localStorage.removeItem(key); } catch (e) { } }
    function json(key) { try { return JSON.parse(get(key) || 'null'); } catch (e) { return null; } }

    function isDeviceKey(key) {
        if (DEVICE_KEYS[key] === 1) return true;
        for (var i = 0; i < DEVICE_PREFIXES.length; i++) if (key.indexOf(DEVICE_PREFIXES[i]) === 0) return true;
        return false;
    }

    // ------------------------------------------------------------ снимки

    /** Ключи активного профиля, что сейчас лежат в localStorage (без самого входа) */
    function profileKeys() {
        var keys = [];
        for (var i = 0; i < localStorage.length; i++) {
            var k = localStorage.key(i);
            if (IDENTITY[k] !== 1 && !isDeviceKey(k)) keys.push(k);
        }
        return keys;
    }

    function snapshot() {
        var data = {}, keys = profileKeys();
        for (var i = 0; i < keys.length; i++) data[keys[i]] = get(keys[i]);
        // Имя начинается на profile — в общий перебор не попадает
        data[SPACE] = get(SPACE) || '';
        return data;
    }

    function restore(data) {
        var keys = profileKeys(), k;
        for (var i = 0; i < keys.length; i++) del(keys[i]);
        for (k in data) if (Object.prototype.hasOwnProperty.call(data, k)) set(k, data[k]);
    }

    // ------------------------------------------------------------ список

    function list() {
        var l = json(LIST);
        return Array.isArray(l) ? l.filter(function (p) { return p && p.id && p.login; }) : [];
    }

    function find(id) {
        var l = list();
        for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i];
        return null;
    }

    /** Добавить профиль или обновить его токен и логин */
    function put(id, login, token) {
        var l = list(), p = null, used = {};
        for (var i = 0; i < l.length; i++) {
            if (l[i].id === id) p = l[i];
            used[l[i].color] = 1;
        }
        if (!p) {
            p = { id: id, color: 0 };
            // Свободный цвет: два профиля подряд одного цвета не различить
            while (used[p.color] && p.color < COLORS - 1) p.color++;
            l.push(p);
        }
        p.login = login;
        p.token = token;
        set(LIST, JSON.stringify(l));
        return p;
    }

    function drop(id) {
        set(LIST, JSON.stringify(list().filter(function (p) { return p.id !== id; })));
    }

    // -------------------------------------------------------- переключение

    /** id активного профиля или DEVICE_ID, если ни в один не вошли */
    function activeId() {
        return (get('authToken') && get('clientId')) || DEVICE_ID;
    }

    function owner() { return json(OWNER) || {}; }

    function slotOf(id) {
        return id === DEVICE_ID || id === owner().id ? BASE : id;
    }

    /**
     * Запрос на переключение: сработает при следующей загрузке страницы.
     * req: { to: id | 'device', copy: новому профилю — настройки текущего }
     */
    function request(req) {
        set(PENDING, JSON.stringify(req));
    }

    /** Кто вошёл — по запросу на переключение. Данные меняет swapData ниже */
    function applyPending(req) {
        var target = find(req.to);
        if (target && target.token) {
            if (activeId() === DEVICE_ID && get('clientId') && get('clientId') !== target.id) set('deviceClientId', get('clientId'));
            set('clientId', target.id);
            set('authToken', target.token);
            set('authLogin', target.login);
        } else if (req.to === DEVICE_ID) {
            del('authToken'); del('authLogin');
            var device = get('deviceClientId');
            del('deviceClientId');
            // Своего clientId не было — сервер выдаст новый
            if (device) set('clientId', device); else del('clientId');
        }
    }

    /**
     * Вошедший — всегда в списке профилей: вход мог быть сделан до их появления
     * или на странице login.html. Первый становится владельцем данных устройства
     */
    function adoptSignedIn() {
        var token = get('authToken'), id = get('clientId'), login = get('authLogin');
        if (!token || !id || !login) return;
        var l = list();
        for (var i = 0; i < l.length; i++) {
            // Тот же вход под другим clientId (синхронизация по коду) — выравниваем
            if (l[i].token === token && l[i].id !== id) { set('clientId', l[i].id); id = l[i].id; }
        }
        var p = find(id);
        if (!p || p.token !== token || p.login !== login) put(id, login, token);
        if (!owner().id) set(OWNER, JSON.stringify({ id: id, login: login }));
    }

    /** Данные на устройстве — под того, кто вошёл */
    function swapData(copy) {
        var from = get(ACTIVE) || BASE, to = slotOf(activeId());
        if (from === to) return;
        var current = snapshot();
        var next = json(DATA + to);
        if (!next) {
            next = {};
            if (copy) for (var k in current) next[k] = current[k];
            next[SPACE] = to === BASE ? '' : '_' + to;
        }
        try {
            set(DATA + from, JSON.stringify(current));
        } catch (e) {
            // Место кончилось — отдаём карты файлов раздач, это только кэш
            for (var i = localStorage.length - 1; i >= 0; i--) {
                var key = localStorage.key(i);
                if (key && key.indexOf('ts_collmap_') === 0) del(key);
            }
            set(DATA + from, JSON.stringify(current));
        }
        restore(next);
        set(ACTIVE, to);
        del(DATA + to);
    }

    try {
        var pending = json(PENDING);
        // Сразу: сбой ниже не должен повторяться при каждом запуске
        del(PENDING);
        if (pending) applyPending(pending);
        adoptSignedIn();
        swapData(!!(pending && pending.copy));
    } catch (e) { console.warn('Профили:', e); }

    // Имя базы — на всю жизнь страницы, как и сам профиль
    var space = get(SPACE) || '';

    window.Profiles = {
        DEVICE_ID: DEVICE_ID,
        list: list,
        find: find,
        put: put,
        drop: drop,
        activeId: activeId,
        /** Профиль уже был на этом устройстве, даже если из него вышли */
        known: function (id) { return !!find(id) || get(DATA + slotOf(id)) !== null; },
        request: request,
        /** Первый аккаунт устройства: { id, login } или {} */
        owner: owner,
        /** Вход больше не действует: профиль остаётся в списке, но попросит пароль */
        expire: function (id) {
            var p = find(id);
            if (p) put(id, p.login, '');
        },
        /** Сервер назвал другой id данных для вошедшего — исправляем и у себя */
        realign: function (oldId, newId) {
            var l = list(), o = owner();
            l = l.filter(function (p) { return p.id !== newId; });
            for (var i = 0; i < l.length; i++) if (l[i].id === oldId) l[i].id = newId;
            set(LIST, JSON.stringify(l));
            if (o.id === oldId) set(OWNER, JSON.stringify({ id: newId, login: o.login }));
        },
        /** Имя базы IndexedDB с личными данными для активного профиля */
        dbName: function (base) { return base + space; }
    };
})();
