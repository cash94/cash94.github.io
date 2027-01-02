// account.js — аккаунт: вход, регистрация, выход, восстановление пароля.
//
// Как устроено (сервер: services/accounts.js). Все данные приложения —
// история, позиции просмотра, выбор дорожек, настройки TorrServer — сервер
// хранит по clientId. У аккаунта свой идентификатор данных (dataId), и после
// входа устройство просто работает под ним как под своим clientId: тот же
// приём, что у «Синхронизации» по коду. Поэтому остальные модули ничего про
// аккаунт не знают, а нативная часть Android (каналы, «Продолжить просмотр»,
// встроенный плеер) подхватывает его сама — она берёт clientId из
// localStorage страницы.
//
// В каждый аккаунт, куда на устройстве входили, можно вернуться без пароля —
// это профиль. Кто есть кто и чьи данные сейчас на месте — profiles.js, здесь
// только вход и экран.
//
// localStorage:
//   authToken       — токен сессии (не пароль: пароль на устройстве не лежит)
//   authLogin       — логин
//   deviceClientId  — собственный clientId устройства до входа; при выходе из
//                     последнего профиля устройство возвращается к нему
//
// Вход, выход и смена профиля перезагружают страницу: clientId и настройки
// читают десятки мест, и подменить их на лету надёжно нельзя.
//
// Совместимость: ES5 (Chrome 66 на телевизорах).
(function () {
    'use strict';

    var LS_TOKEN = 'authToken';
    var LS_LOGIN = 'authLogin';
    // Флаг «уже перезагружались, чтобы выровнять clientId» — от зацикливания
    var SS_ALIGN = 'authAlignReload';

    function ls(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
    function lsSet(key, val) { try { localStorage.setItem(key, val); } catch (e) { } }
    function lsDel(key) { try { localStorage.removeItem(key); } catch (e) { } }

    function el(id) { return document.getElementById(id); }
    function show(id, on) { var e = el(id); if (e) { if (on) e.removeAttribute('hidden'); else e.setAttribute('hidden', ''); } }

    function isSignedIn() { return !!ls(LS_TOKEN); }

    function api(path, body, token) {
        var opts = { method: body ? 'POST' : 'GET', headers: {} };
        if (body) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
        if (token) opts.headers.Authorization = 'Bearer ' + token;
        return fetch(SERVER_URL + '/api/account/' + path, opts).then(function (r) {
            return r.json().catch(function () { return {}; }).then(function (data) {
                data._status = r.status;
                return data;
            });
        });
    }

    // ------------------------------------------------------------ сообщения

    function message(text, isError) {
        var m = el('account-message');
        if (!m) return;
        if (!text) { m.setAttribute('hidden', ''); m.textContent = ''; return; }
        m.textContent = text;
        m.classList.toggle('account-message-error', !!isError);
        m.removeAttribute('hidden');
    }

    function busy(on) {
        var all = document.querySelectorAll('#account-tab-content button');
        for (var i = 0; i < all.length; i++) all[i].disabled = !!on;
    }

    // --------------------------------------------------------- переключение

    /** Какое из четырёх состояний вкладки показать. */
    function render(state) {
        var many = Profiles.list().length > 0;
        show('account-profiles', state === 'profiles');
        show('account-signed-out', state === 'out');
        show('account-recovery-banner', state === 'banner');
        show('account-recover', state === 'recover');
        if (state === 'profiles') renderProfiles();
        // Форма входа поверх уже заведённых профилей — «Добавить профиль»
        show('account-form-title', many);
        show('account-cancel-btn', many);
        show('account-copy-row', !!Profiles.owner().id);
        show('account-register-btn', true);
        // Состав кнопок вкладки поменялся — пульту нужен свежий список
        if (typeof window.invalidateFocusCache === 'function') window.invalidateFocusCache();
    }

    /** Исходное состояние вкладки: профили, а пока их нет — вход */
    function home() {
        message('', false);
        var any = Profiles.list().length > 0;
        render(any ? 'profiles' : 'out');
        focusIn(any ? 'profile-first' : 'account-login');
    }

    /** Фокус пульта — на элемент вкладки, если пульт сейчас внутри неё. */
    function focusIn(id) {
        var e = el(id);
        if (!e || typeof window.focusEl !== 'function') return;
        var f = document.querySelector('#account-tab-content .focused');
        if (f || document.activeElement && document.activeElement.closest && document.activeElement.closest('#account-tab-content')) {
            window.focusEl(e);
        }
    }

    // ------------------------------------------------------------ вход/выход

    /**
     * Вошли: аккаунт становится профилем устройства, данные под него подставит
     * profiles.js при перезагрузке. Возвращает Promise — перезагружать после него.
     */
    function enterAccount(data) {
        var box = el('account-copy-settings');
        // Уже бывшему здесь профилю чужие настройки не нужны: у него есть свои
        var copy = !!Profiles.owner().id && !Profiles.known(data.dataId) && !!box && box.checked;
        var from = ls('clientId');
        Profiles.put(data.dataId, data.login, data.token);
        Profiles.request({ to: data.dataId, copy: copy });
        return copy && from && from !== data.dataId ? copyTorrServer(from, data.dataId, data.token) : Promise.resolve();
    }

    /** Адрес TorrServer хранит сервер — новому профилю отдаём копию, если своего нет */
    function copyTorrServer(from, to, token) {
        var url = SERVER_URL + '/api/client/config';
        // Настройки аккаунта сервер отдаёт только с его входом: прежний —
        // с прежним токеном, новый — с только что полученным
        var headers = function (token) { return token ? { Authorization: 'Bearer ' + token } : {}; };
        var read = function (id, token) {
            return fetch(url + '?clientId=' + encodeURIComponent(id), { headers: headers(token) }).then(function (r) { return r.json(); });
        };
        // Без входа адрес лежит на устройстве (user-data.js)
        var own = window.UserData ? UserData.torrServer() : Promise.resolve(null);
        return Promise.all([read(from, ls(LS_TOKEN)), read(to, token), own]).then(function (r) {
            var c = r[2] || r[0].config || {};
            if (!c.url || (r[1].config && r[1].config.url)) return;
            return fetch(url, {
                method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers(token)),
                body: JSON.stringify({ clientId: to, url: c.url, authEnabled: c.authEnabled, login: c.login, password: c.password })
            });
        })['catch'](function () { /* адрес введут в настройках */ });
    }

    function reloadSoon(text) {
        message(text || 'Готово, перезагружаем приложение…', false);
        setTimeout(function () { location.reload(); }, 1200);
    }

    function credentials() {
        var l = el('account-login'), p = el('account-password');
        return { login: l ? l.value.trim() : '', password: p ? p.value : '' };
    }

    /**
     * clientId для слияния: данные устройства уходят в аккаунт — но только в
     * первый. Второму профилю чужая история не нужна.
     */
    function deviceIdForMerge(login) {
        var owner = Profiles.owner();
        if (Profiles.activeId() !== Profiles.DEVICE_ID) return undefined;
        if (owner.id && String(owner.login).toLowerCase() !== String(login).toLowerCase()) return undefined;
        return ls('clientId') || undefined;
    }

    function doLogin() {
        var c = credentials();
        if (!c.login || !c.password) { message('Введите логин и пароль', true); return; }
        busy(true); message('Входим…', false);
        api('login', { login: c.login, password: c.password, clientId: deviceIdForMerge(c.login) }).then(function (d) {
            if (!d.success) { busy(false); message(d.error || 'Не удалось войти', true); return; }
            enterAccount(d).then(function () {
                reloadSoon('Вы вошли как ' + d.login + '. Перезагружаем приложение…');
            });
        })['catch'](function () { busy(false); message('Сервер недоступен', true); });
    }

    var entering = null;   // вход после регистрации — перезагрузка после показа кода

    function doRegister() {
        var c = credentials();
        if (!c.login || !c.password) { message('Придумайте логин и пароль', true); return; }
        busy(true); message('Создаём аккаунт…', false);
        api('register', { login: c.login, password: c.password, clientId: deviceIdForMerge(c.login) }).then(function (d) {
            busy(false);
            if (!d.success) { message(d.error || 'Не удалось зарегистрироваться', true); return; }
            // Сразу входим: токен уже выдан. Перезагрузка — после того как
            // человек увидит и сохранит код, иначе код исчез бы вместе со страницей
            entering = enterAccount(d);
            message('', false);
            var nl = el('account-new-login'); if (nl) nl.textContent = d.login;
            var rc = el('account-recovery-code'); if (rc) rc.textContent = d.recoveryCode;
            render('banner');
            focusIn('account-recovery-ok-btn');
        })['catch'](function () { busy(false); message('Сервер недоступен', true); });
    }

    function doRecoveryOk() {
        busy(true);
        entering.then(function () { reloadSoon(); });
    }

    /**
     * Выход из активного профиля: токен отзываем, с устройства профиль убираем.
     * Остались другие — открываем первый из них, иначе устройство возвращается
     * к своим данным. Настройки и избранное вышедшего не удаляются: войдёт
     * снова — они на месте.
     */
    function doLogout() {
        var token = ls(LS_TOKEN), id = Profiles.activeId();
        busy(true); message('Выходим…', false);
        var finish = function () {
            Profiles.drop(id);
            var next = Profiles.list().filter(function (p) { return !!p.token; })[0];
            var go = function (to) {
                Profiles.request({ to: to });
                reloadSoon('Вы вышли из профиля. Перезагружаем приложение…');
            };
            if (!next) { go(Profiles.DEVICE_ID); return; }
            // Заодно сервер ставит cookie нового профиля взамен снятой
            api('me', null, next.token).then(function (d) { go(d.success ? next.id : Profiles.DEVICE_ID); },
                function () { go(next.id); });
        };
        api('logout', {}, token).then(finish, finish);
    }

    // -------------------------------------------------------------- профили

    /** Открыть форму входа; login — профиль уже есть, но вход устарел */
    function openAdd(login) {
        message(login ? 'Вход в «' + login + '» больше не действует — введите пароль' : '', !!login);
        var t = el('account-form-title'), l = el('account-login'), p = el('account-password');
        t.textContent = login ? 'Войти снова' : 'Новый профиль';
        l.value = login || '';
        p.value = '';
        render('out');
        if (login) {
            // Профиль уже есть: ни заводить его, ни копировать настройки не нужно
            show('account-copy-row', false);
            show('account-register-btn', false);
        }
        focusIn(login ? 'account-password' : 'account-login');
    }

    function switchTo(id) {
        var p = Profiles.find(id);
        if (!p || id === Profiles.activeId()) return;
        if (!p.token) { openAdd(p.login); return; }
        busy(true); message('Переключаем на «' + p.login + '»…', false);
        api('me', null, p.token).then(function (d) {
            if (d._status === 401) { busy(false); Profiles.expire(id); openAdd(p.login); return; }
            if (!d.success) { busy(false); message(d.error || 'Не удалось переключить профиль', true); return; }
            Profiles.request({ to: id });
            location.reload();
        })['catch'](function () { busy(false); message('Сервер недоступен', true); });
    }

    function esc(text) {
        return String(text).replace(/[&<>"]/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; });
    }

    /** Кружок с первой буквой логина; без профиля — «+» */
    function avatar(p) {
        return '<span class="profile-avatar" data-color="' + (p ? p.color : 'add') + '" aria-hidden="true">' +
            (p ? esc(p.login.charAt(0).toUpperCase()) : '+') + '</span>';
    }

    /** Ряд кружков: профили и «Добавить», под ним — выход из текущего */
    function renderProfiles() {
        var active = Profiles.activeId(), cur = Profiles.find(active);
        var html = Profiles.list().map(function (p, i) {
            var on = p.id === active;
            return '<button type="button" class="profile-tile' + (on ? ' active' : '') + '"' + (i ? '' : ' id="profile-first"') +
                ' data-profile="' + esc(p.id) + '">' + avatar(p) + '<span class="profile-name">' + esc(p.login) + '</span>' +
                '<span class="profile-note">' + (on ? 'Активен' : p.token ? '' : 'Нужен вход') + '</span></button>';
        }).join('');
        el('account-profiles').innerHTML = '<div class="action-row profile-tiles">' + html +
            '<button type="button" class="profile-tile" data-act="add">' + avatar(null) +
            '<span class="profile-name">Добавить</span><span class="profile-note"></span></button></div>' +
            (cur ? '<div class="settings-list"><div class="checkbox-container clock-zone-row no-chevron">' +
                '<button type="button" data-act="logout" aria-labelledby="profile-logout-label"></button>' +
                '<span><span id="profile-logout-label">Выйти из профиля «' + esc(cur.login) + '»</span>' +
                '<small class="setting-desc">Профиль исчезнет с этого устройства. История останется в аккаунте, настройки и избранное вернутся, когда войдёте снова</small></span></div></div>' : '');
    }

    var armTimer = null;

    /** Первое нажатие взводит, второе за 4 секунды — выходит (как «Очистить историю») */
    function armLogout(btn) {
        var label = el('profile-logout-label');
        if (armTimer) { clearTimeout(armTimer); armTimer = null; doLogout(); return; }
        var text = label.textContent;
        btn.classList.add('btn-armed');
        label.textContent = 'Нажмите ещё раз, чтобы выйти';
        armTimer = setTimeout(function () {
            armTimer = null;
            btn.classList.remove('btn-armed');
            label.textContent = text;
        }, 4000);
    }

    function onProfilesClick(e) {
        var btn = e.target.closest ? e.target.closest('button') : null;
        if (!btn || btn.disabled) return;
        if (typeof window.focusEl === 'function') window.focusEl(btn);
        var id = btn.getAttribute('data-profile'), act = btn.getAttribute('data-act');
        if (id) switchTo(id);
        else if (act === 'add') openAdd();
        else if (act === 'logout') armLogout(btn);
    }

    // ------------------------------------------------------- восстановление

    var recoverCode = '';
    var recoverLogin = '';

    function openRecover() {
        message('', false);
        recoverCode = '';
        var c = el('account-recover-code'); if (c) { c.value = ''; c.disabled = false; }
        var p = el('account-new-password'); if (p) p.value = '';
        show('account-recover-step2', false);
        show('account-recover-check-btn', true);
        show('account-recover-reset-btn', false);
        render('recover');
        focusIn('account-recover-code');
    }

    function doRecoverCheck() {
        var c = el('account-recover-code');
        var code = c ? c.value.trim() : '';
        if (!code) { message('Введите код восстановления', true); return; }
        busy(true); message('Проверяем код…', false);
        api('recover/check', { code: code }).then(function (d) {
            busy(false);
            if (!d.success) { message(d.error || 'Неверный код', true); return; }
            recoverCode = code;
            recoverLogin = d.login;
            message('', false);
            var l = el('account-recover-login'); if (l) l.textContent = d.login;
            if (c) c.disabled = true;
            show('account-recover-step2', true);
            show('account-recover-check-btn', false);
            show('account-recover-reset-btn', true);
            if (typeof window.invalidateFocusCache === 'function') window.invalidateFocusCache();
            focusIn('account-new-password');
        })['catch'](function () { busy(false); message('Сервер недоступен', true); });
    }

    function doRecoverReset() {
        var p = el('account-new-password');
        var password = p ? p.value : '';
        if (!password) { message('Введите новый пароль', true); return; }
        busy(true); message('Сохраняем пароль…', false);
        api('recover/reset', { code: recoverCode, password: password, clientId: deviceIdForMerge(recoverLogin) }).then(function (d) {
            if (!d.success) { busy(false); message(d.error || 'Не удалось сменить пароль', true); return; }
            enterAccount(d).then(function () {
                reloadSoon('Пароль изменён, вы вошли как ' + d.login + '. Перезагружаем приложение…');
            });
        })['catch'](function () { busy(false); message('Сервер недоступен', true); });
    }

    // -------------------------------------------------- проверка при старте

    /**
     * Сессия ещё жива? Выход на другом устройстве её не трогает, а вот
     * восстановление пароля закрывает все сессии аккаунта — такое устройство
     * возвращаем к его собственным данным, а профиль попросит войти снова.
     *
     * Если clientId разошёлся с аккаунтом (например, поверх сделали
     * «Синхронизацию» по коду), выравниваем его — один раз за сессию вкладки,
     * чтобы не уйти в цикл перезагрузок.
     */
    function verifySession() {
        var token = ls(LS_TOKEN);
        if (!token) return;
        api('me', null, token).then(function (d) {
            if (d._status === 401) {
                Profiles.expire(Profiles.activeId());
                Profiles.request({ to: Profiles.DEVICE_ID });
                location.reload();
                return;
            }
            if (!d.success) return;
            if (d.login && d.login !== ls(LS_LOGIN)) lsSet(LS_LOGIN, d.login);
            if (d.dataId && ls('clientId') !== d.dataId) {
                var aligned = false;
                try { aligned = sessionStorage.getItem(SS_ALIGN) === '1'; } catch (e) { }
                if (aligned) return;
                try { sessionStorage.setItem(SS_ALIGN, '1'); } catch (e) { }
                Profiles.realign(ls('clientId'), d.dataId);
                lsSet('clientId', d.dataId);
                location.reload();
            }
        })['catch'](function () { /* сервер недоступен — работаем как есть */ });
    }

    // ----------------------------------------------------------- подключение

    function bind(id, fn) {
        var e = el(id);
        if (e) e.addEventListener('click', function (ev) { ev.preventDefault(); fn(); });
    }

    function init() {
        if (!el('account-tab-content')) return;
        bind('account-login-btn', doLogin);
        bind('account-register-btn', doRegister);
        bind('account-forgot-btn', openRecover);
        bind('account-cancel-btn', home);
        el('account-profiles').addEventListener('click', onProfilesClick);
        bind('account-recovery-ok-btn', doRecoveryOk);
        bind('account-recover-check-btn', doRecoverCheck);
        bind('account-recover-reset-btn', doRecoverReset);
        bind('account-recover-cancel-btn', home);
        el('account-form-title').textContent = 'Новый профиль';
        render(Profiles.list().length ? 'profiles' : 'out');
        verifySession();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();

    window.Account = {
        isSignedIn: isSignedIn,
        login: function () { return ls(LS_LOGIN); }
    };
})();
