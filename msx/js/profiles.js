/* Собрано из js-src/profiles.js (tools/legacy-build), руками не править: 4b824216 */
(function () {
    'use strict';
    var LIST = 'profiles';
    var DATA = 'profileData:';
    var PENDING = 'profilePending';
    var ACTIVE = 'profileActive';
    var OWNER = 'profileOwner';
    var SPACE = 'profileSpace';
    var BASE = 'base';
    var DEVICE_ID = 'device';
    var COLORS = 8;
    var DEVICE_KEYS = {
        deviceClientId: 1, uiResolution: 1, webosScheme: 1,
        supportedCodecs: 1, dolbyVisionSupported: 1, dolbyVisionCheckUA: 1,
        wasmPlaybackOff: 1, wasmLastRun: 1, tizenAvplay: 1, heroNativeTrailer: 1,
        tsDeviceWebosPort: 1, tsDeviceTizenPort: 1, tsDeviceStopOnExit: 1,
        tsSmartHubPreview2: 1, tsSmartHubStatus: 1, playerDiag: 1, tsDebug: 1
    };
    var DEVICE_PREFIXES = ['profile', 'userData', 'ts_collmap_', 'ts_img_accept', 'ts_home_row'];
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
        data[SPACE] = get(SPACE) || '';
        return data;
    }
    function restore(data) {
        var keys = profileKeys(), k;
        for (var i = 0; i < keys.length; i++) del(keys[i]);
        for (k in data) if (Object.prototype.hasOwnProperty.call(data, k)) set(k, data[k]);
    }
    function list() {
        var l = json(LIST);
        return Array.isArray(l) ? l.filter(function (p) { return p && p.id && p.login; }) : [];
    }
    function find(id) {
        var l = list();
        for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i];
        return null;
    }
    function put(id, login, token) {
        var l = list(), p = null, used = {};
        for (var i = 0; i < l.length; i++) {
            if (l[i].id === id) p = l[i];
            used[l[i].color] = 1;
        }
        if (!p) {
            p = { id: id, color: 0 };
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
    function activeId() {
        return (get('authToken') && get('clientId')) || DEVICE_ID;
    }
    function owner() { return json(OWNER) || {}; }
    function slotOf(id) {
        return id === DEVICE_ID || id === owner().id ? BASE : id;
    }
    function request(req) {
        set(PENDING, JSON.stringify(req));
    }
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
            if (device) set('clientId', device); else del('clientId');
        }
    }
    function adoptSignedIn() {
        var token = get('authToken'), id = get('clientId'), login = get('authLogin');
        if (!token || !id || !login) return;
        var l = list();
        for (var i = 0; i < l.length; i++) {
            if (l[i].token === token && l[i].id !== id) { set('clientId', l[i].id); id = l[i].id; }
        }
        var p = find(id);
        if (!p || p.token !== token || p.login !== login) put(id, login, token);
        if (!owner().id) set(OWNER, JSON.stringify({ id: id, login: login }));
    }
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
        del(PENDING);
        if (pending) applyPending(pending);
        adoptSignedIn();
        swapData(!!(pending && pending.copy));
    } catch (e) { console.warn('Профили:', e); }
    var space = get(SPACE) || '';
    window.Profiles = {
        DEVICE_ID: DEVICE_ID,
        list: list,
        find: find,
        put: put,
        drop: drop,
        activeId: activeId,
        known: function (id) { return !!find(id) || get(DATA + slotOf(id)) !== null; },
        request: request,
        owner: owner,
        expire: function (id) {
            var p = find(id);
            if (p) put(id, p.login, '');
        },
        realign: function (oldId, newId) {
            var l = list(), o = owner();
            l = l.filter(function (p) { return p.id !== newId; });
            for (var i = 0; i < l.length; i++) if (l[i].id === oldId) l[i].id = newId;
            set(LIST, JSON.stringify(l));
            if (o.id === oldId) set(OWNER, JSON.stringify({ id: newId, login: o.login }));
        },
        dbName: function (base) { return base + space; }
    };
})();
