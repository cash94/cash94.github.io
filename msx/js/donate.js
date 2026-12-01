// donate.js — окно доната.
//
// Вид — по макету «Донат: сейчас и после» (Figma): тёмная панель, оранжевый
// акцент, чёрно-белые QR-коды на белых плашках. На телевизоре и
// компьютере — окно по центру, размеры в vh от кадра 1920×1080, как у окна
// описания сцены (catalog.js). На телефоне — нижняя шторка без QR: свой же
// экран камерой не отсканировать, поэтому там доступны прямые ссылки.
//
// Пульт: экран 'donate' ведёт своя стратегия в ScreenStrategies (см. внизу).
// Без неё стрелки и OK в окне не делали ничего, фокус оставался на вкладке
// «Донат» за затемнением, и закрыть окно можно было только «Назад».

var DONATE_URL = 'https://pay.cloudtips.ru/p/d3985402';
var DONATE_QR = 'https://cash94.github.io/msx/qr-donate.png';
var DONATE_BOOSTY_URL = 'https://boosty.to/j0hnny94/donate';
// PNG для DONATE_BOOSTY_URL встроен, чтобы QR-код не зависел от внешнего сервиса.
var DONATE_BOOSTY_QR = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACUAAAAlAQAAAADt5R2uAAAA0UlEQVR42mP8z8DA8JOJgYGBgQGZZPmo6v3Agol9z1t5Bqa/7Yc+MbAw/H58fzkTA5cXAwMTc4MSHwPTT4vviQwM/z9J1v9g/DKF230eE/dW/1wGxk8TT7w8wsL9yDG4gfFDkvqHfhYuzb1P+Jn+PVhygoHh76Ml734w/Of5l/SD6f8LXTYGph/+B54yMPz5UnD1B8PvmJ2MPxj/f1pym4Phg+iGoB+M328t/cPG8CXiNMsPxi8x32KvMjEwvO5iYPh+43vVD6afVqZfGBhx+AIADvRUvTN7wSAAAAAASUVORK5CYII=';

var donateOverlay = null;

function initDonateOverlay() {
    if (donateOverlay) return;

    donateOverlay = document.createElement('div');
    donateOverlay.id = 'donate-overlay';
    donateOverlay.className = 'donate-overlay hidden';
    donateOverlay.innerHTML =
        '<div class="donate-overlay-backdrop"></div>' +
        '<div class="donate-overlay-panel" role="dialog" aria-modal="true" aria-labelledby="donate-title">' +
            '<div class="donate-handle"></div>' +
            '<div class="donate-qr-col">' +
                '<div class="donate-qr-card">' +
                    '<img src="' + DONATE_QR + '" alt="QR-код CloudTips" class="donate-qr-image">' +
                '</div>' +
                '<div class="donate-qr-url">CloudTips</div>' +
            '</div>' +
            '<div class="donate-qr-col">' +
                '<div class="donate-qr-card">' +
                    '<img src="' + DONATE_BOOSTY_QR + '" alt="QR-код Boosty" class="donate-qr-image donate-qr-image-boosty">' +
                '</div>' +
                '<div class="donate-qr-url">Boosty</div>' +
            '</div>' +
            '<div class="donate-main">' +
                '<div class="donate-badge"><i class="fi fi-rr-hand-holding-heart"></i></div>' +
                '<div class="donate-eyebrow">Поддержка проекта</div>' +
                '<h3 class="donate-title" id="donate-title">Нравится TorrStream?<br>Поддержите разработку</h3>' +
                '<p class="donate-text">' +
                    '<span class="donate-text-tv">Наведите камеру телефона на QR-код или откройте страницу доната. </span>' +
                    'Поддержка помогает развивать проект и добавлять новые функции.' +
                '</p>' +
                '<div class="donate-methods">' +
                    '<span class="donate-chip">СБП</span>' +
                    '<span class="donate-chip">T-Pay</span>' +
                    '<span class="donate-chip">Банковская карта</span>' +
                '</div>' +
                '<div class="donate-actions">' +
                    '<a class="donate-btn donate-btn-primary" id="donate-open-btn" href="' + DONATE_URL + '" target="_blank" rel="noopener noreferrer">CloudTips</a>' +
                    '<a class="donate-btn donate-btn-primary" href="' + DONATE_BOOSTY_URL + '" target="_blank" rel="noopener noreferrer">Boosty</a>' +
                    // id прежний: по нему home.js возвращает фокус после закрытия
                    '<button type="button" class="donate-btn donate-btn-secondary" id="donate-close-btn">Позже</button>' +
                '</div>' +
                '<div class="donate-hint">Назад — закрыть</div>' +
            '</div>' +
        '</div>';

    document.body.appendChild(donateOverlay);

    // Нет картинки — прячем плашку, а не показываем битую иконку
    var qrImages = donateOverlay.querySelectorAll('.donate-qr-image');
    for (var i = 0; i < qrImages.length; i++) {
        qrImages[i].addEventListener('error', function () {
            var col = this.closest('.donate-qr-col');
            if (col) col.style.display = 'none';
        });
    }

    var closeBtn = getEl('donate-close-btn');
    var backdrop = donateOverlay.querySelector('.donate-overlay-backdrop');
    if (closeBtn) closeBtn.addEventListener('click', closeDonateOverlay);
    if (backdrop) backdrop.addEventListener('click', closeDonateOverlay);
    setupDonateSwipe(donateOverlay.querySelector('.donate-overlay-panel'), backdrop);
}

/*
 * Шторка на телефоне закрывается, если потянуть её вниз — за полоску сверху
 * или за саму панель, пока она не прокручена. Панель едет за пальцем, фон
 * бледнеет; отпустили ниже DONATE_SWIPE_CLOSE_SHARE высоты или смахнули
 * быстрее DONATE_SWIPE_FLICK_PX_MS — шторка уезжает и окно закрывается,
 * иначе возвращается на место. Только в режиме шторки (DONATE_SHEET_MQ —
 * тот же медиазапрос, что в стилях ниже): окно по центру на ТВ не трогаем.
 * Касание короче DONATE_SWIPE_START_PX — обычный тап по кнопке.
 */
var DONATE_SHEET_MQ = '(max-aspect-ratio: 6/5), (max-height: 559px), (max-width: 1024px) and (hover: none) and (pointer: coarse)';
var DONATE_SWIPE_START_PX = 8;
var DONATE_SWIPE_CLOSE_SHARE = 0.3;
var DONATE_SWIPE_FLICK_PX_MS = 0.5;
var DONATE_SWIPE_ANIM_MS = 200;

function setupDonateSwipe(panel, backdrop) {
    if (!panel) return;
    var drag = null;

    function setOffset(dy, animate) {
        var t = animate ? 'transform ' + DONATE_SWIPE_ANIM_MS + 'ms ease-out' : 'none';
        panel.style.webkitTransition = animate ? '-webkit-' + t : 'none';
        panel.style.transition = t;
        panel.style.webkitTransform = 'translateY(' + dy + 'px)';
        panel.style.transform = 'translateY(' + dy + 'px)';
        if (backdrop) {
            var h = panel.offsetHeight || 1;
            backdrop.style.transition = animate ? 'opacity ' + DONATE_SWIPE_ANIM_MS + 'ms ease-out' : 'none';
            backdrop.style.opacity = String(Math.max(0, 1 - dy / h));
        }
    }

    function clearOffset() {
        panel.style.webkitTransition = panel.style.transition = '';
        panel.style.webkitTransform = panel.style.transform = '';
        if (backdrop) backdrop.style.transition = backdrop.style.opacity = '';
    }

    panel.addEventListener('touchstart', function (e) {
        drag = null;
        if (!e.touches || e.touches.length !== 1) return;
        if (!(window.matchMedia && window.matchMedia(DONATE_SHEET_MQ).matches)) return;
        var onHandle = !!(e.target && e.target.closest && e.target.closest('.donate-handle'));
        // Прокрученную панель палец сначала листает к началу, а не закрывает
        if (!onHandle && panel.scrollTop > 0) return;
        var t = e.touches[0];
        drag = { x: t.clientX, y: t.clientY, dy: 0, active: false, at: Date.now(), lastY: t.clientY, lastAt: Date.now(), v: 0 };
    }, { passive: true });

    panel.addEventListener('touchmove', function (e) {
        if (!drag || !e.touches || e.touches.length !== 1) return;
        var t = e.touches[0];
        var dx = t.clientX - drag.x, dy = t.clientY - drag.y;
        if (!drag.active) {
            if (Math.abs(dy) < DONATE_SWIPE_START_PX && Math.abs(dx) < DONATE_SWIPE_START_PX) return;
            // Вверх или вбок — это не закрытие: отдаём жест прокрутке панели
            if (dy <= 0 || Math.abs(dx) > Math.abs(dy)) { drag = null; return; }
            drag.active = true;
            drag.y = t.clientY;                 // порог не считаем за путь
            dy = 0;
        }
        if (e.cancelable) e.preventDefault();   // ни прокрутки, ни «потянуть для обновления»
        var now = Date.now();
        if (now > drag.lastAt) drag.v = (t.clientY - drag.lastY) / (now - drag.lastAt);
        drag.lastY = t.clientY; drag.lastAt = now;
        drag.dy = Math.max(0, dy);
        setOffset(drag.dy, false);
    }, { passive: false });

    function finish() {
        var d = drag;
        drag = null;
        if (!d || !d.active) return;
        var h = panel.offsetHeight || 1;
        if (d.dy > h * DONATE_SWIPE_CLOSE_SHARE || (d.v > DONATE_SWIPE_FLICK_PX_MS && d.dy > DONATE_SWIPE_START_PX)) {
            setOffset(h, true);
            setTimeout(function () {
                closeDonateOverlay();
                clearOffset();
            }, DONATE_SWIPE_ANIM_MS);
        } else {
            setOffset(0, true);
            setTimeout(clearOffset, DONATE_SWIPE_ANIM_MS);
        }
    }
    panel.addEventListener('touchend', finish, { passive: true });
    panel.addEventListener('touchcancel', finish, { passive: true });
}

function isDonateOpen() {
    return !!(donateOverlay && !donateOverlay.classList.contains('hidden'));
}

// Кнопки окна в порядке обхода пультом; скрытые (offsetParent === null) не в счёт
function getDonateItems() {
    if (!isDonateOpen()) return [];
    var all = donateOverlay.querySelectorAll('.donate-btn');
    var out = [];
    for (var i = 0; i < all.length; i++) if (all[i].offsetParent !== null) out.push(all[i]);
    return out;
}

function focusDonateItem(el) {
    if (!el || typeof focusEl !== 'function') return false;
    focusEl(el);
    return true;
}

function ensureDonateFocus(force) {
    var items = getDonateItems();
    if (!items.length) return false;
    var f = document.querySelector('.focused');
    if (!force && f && items.indexOf(f) !== -1) return true;
    return focusDonateItem(items[0]);
}

function showDonateOverlay() {
    if (window.Nav) Nav.push('donate', { key: 'donate' });
    initDonateOverlay();
    if (!donateOverlay) return;
    AppState.currentScreen = 'donate';
    donateOverlay.classList.remove('hidden');
    // Фокус — на CloudTips. Ставим после кадра: до этого
    // кнопки ещё не разложены и offsetParent у них null. На сенсорном экране
    // рамка фокуса ни к чему; если так ответит и какой-то ТВ, первое же
    // нажатие стрелки или OK поставит фокус (стратегия ниже).
    var touch = window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches;
    if (!touch) setTimeout(function () { ensureDonateFocus(true); }, 50);
}

function closeDonateOverlay() {
    // Куда вернуться — запись стека переходов под донатом (nav.js)
    var navBack = window.Nav ? Nav.returnTarget(Nav.pop('donate')) : null;
    if (donateOverlay) {
        donateOverlay.classList.add('hidden');
        var f = donateOverlay.querySelector('.focused');
        if (f) f.classList.remove('focused');

        // Донат открывали поверх карточки — возвращаемся в неё, а не в раздел.
        // AppState.inSearch ниже указывает на каталог или торренты, то есть на
        // экран ПОД карточкой: фокус уходил бы туда, куда человек не смотрит.
        if (typeof window.restoreDetailAfterOverlay === 'function' &&
            window.restoreDetailAfterOverlay()) return;

        AppState.currentScreen = navBack || AppState.inSearch;
        // Возвращаем фокус на кнопку доната
        setTimeout(function () {
            var donateTab = getEl('tab-donate');
            if (donateTab && typeof updateFocusableElements === 'function' && typeof setFocus === 'function') {
                updateFocusableElements();
                var donateIndex = -1;
                for (var i = 0; i < focusableElements.length; i++) {
                    if (focusableElements[i].id === 'tab-donate') {
                        donateIndex = i;
                        break;
                    }
                }
                if (donateIndex !== -1) {
                    setFocus(donateIndex);
                }
            }
        }, 100);
    }
}

function toggleDonateOverlay() {
    if (isDonateOpen()) {
        closeDonateOverlay();
    } else {
        showDonateOverlay();
    }
}

// Пульт в окне доната. Кнопки в ряд (на телефоне — столбиком, но там
// пульта нет): влево/вверх — предыдущая, вправо/вниз — следующая, без
// перескока по кругу. OK нажимает кнопку в фокусе.
function registerDonateStrategy() {
    if (typeof ScreenStrategies === 'undefined' || !ScreenStrategies.torrents) {
        setTimeout(registerDonateStrategy, 100);
        return;
    }
    if (ScreenStrategies.donate) return;
    ScreenStrategies.donate = {
        getItems: getDonateItems,
        ensureFocus: ensureDonateFocus,
        handleNavigation: function (dir) {
            var items = getDonateItems();
            var i = items.indexOf(document.querySelector('.focused'));
            if (i === -1) return ensureDonateFocus(true);
            var next = (dir === 'left' || dir === 'up') ? i - 1 : i + 1;
            if (next < 0 || next >= items.length) return true;
            return focusDonateItem(items[next]);
        },
        onOk: function (f) {
            if (getDonateItems().indexOf(f) === -1) return ensureDonateFocus(true);
            f.click();
            return true;
        }
    };
}

// Настройка кнопки доната в интерфейсе
function setupDonateButton() {
    var donateTab = getEl('tab-donate');
    if (!donateTab) {
        console.warn('⚠️ Кнопка tab-donate не найдена');
        return;
    }

    donateTab.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        tsLog('❤️ Открытие окна доната');
        showDonateOverlay();
    });

    tsLog('✅ Кнопка доната настроена');
}

// Стили окна. Размеры макета — пиксели кадра 1920×1080; u() переводит их в vh,
// чтобы окно на любом телевизоре занимало ту же долю экрана. Обычные vh, а не
// calc(var(...)): на старых ТВ-браузерах так надёжнее. Flex-gap не используем
// (Chrome 66) — отступы margin'ами. Без backdrop-filter и размытых теней:
// на слабых ТВ они пересчитываются каждый кадр.
function addDonateStyles() {
    var styleId = 'donate-styles';
    if (getEl(styleId)) return;

    function u(px) { return (px / 10.8).toFixed(3) + 'vh'; }

    var css = [
        '.donate-overlay { position: fixed; top: 0; left: 0; right: 0; bottom: 0; z-index: 1000;',
        '  display: -webkit-flex; display: flex; -webkit-align-items: center; align-items: center;',
        '  -webkit-justify-content: center; justify-content: center; }',
        '.donate-overlay.hidden { display: none; }',
        '.donate-overlay-backdrop { position: absolute; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0, 0, 0, 0.62); }',

        '.donate-overlay-panel { position: relative; box-sizing: border-box;',
        '  display: -webkit-flex; display: flex; -webkit-align-items: center; align-items: center;',
        '  max-height: 94vh; overflow-y: auto; padding: ' + u(56) + ';',
        '  border-radius: ' + u(28) + '; background: #16161c;',
        '  border: 1px solid rgba(255, 255, 255, 0.1); color: #fff;',
        '  -webkit-animation: donateFadeIn 0.22s ease-out; animation: donateFadeIn 0.22s ease-out; }',
        '@-webkit-keyframes donateFadeIn { from { opacity: 0; -webkit-transform: scale(0.96); } to { opacity: 1; -webkit-transform: scale(1); } }',
        '@keyframes donateFadeIn { from { opacity: 0; transform: scale(0.96); } to { opacity: 1; transform: scale(1); } }',
        '.donate-handle { display: none; }',

        '.donate-qr-col { -webkit-flex: none; flex: none; margin-right: ' + u(28) + ';',
        '  display: -webkit-flex; display: flex; -webkit-flex-direction: column; flex-direction: column;',
        '  -webkit-align-items: center; align-items: center; }',
        '.donate-qr-card { box-sizing: border-box; width: ' + u(260) + '; height: ' + u(260) + '; padding: ' + u(12) + ';',
        '  background: #fff; border-radius: ' + u(24) + '; }',
        '.donate-qr-image { display: block; width: 100%; height: 100%; }',
        '.donate-qr-image-boosty { image-rendering: pixelated; }',
        '.donate-qr-url { margin-top: ' + u(20) + '; font-size: ' + u(20) + '; line-height: ' + u(26) + '; color: #83838f; }',

        '.donate-main { -webkit-flex: none; flex: none; width: ' + u(592) + '; }',
        '.donate-badge { width: ' + u(72) + '; height: ' + u(72) + '; border-radius: ' + u(20) + ';',
        '  background: rgba(255, 140, 0, 0.16); color: #ff8c00;',
        '  display: -webkit-flex; display: flex; -webkit-align-items: center; align-items: center;',
        '  -webkit-justify-content: center; justify-content: center; }',
        '.donate-badge i { font-size: ' + u(36) + '; line-height: 1; display: block; }',
        '.donate-eyebrow { margin-top: ' + u(28) + '; font-size: ' + u(20) + '; line-height: ' + u(26) + ';',
        '  font-weight: 600; letter-spacing: ' + u(2) + '; text-transform: uppercase; color: #ff8c00; }',
        '.donate-title { margin: ' + u(12) + ' 0 0; font-size: ' + u(44) + '; line-height: ' + u(54) + '; font-weight: 700; color: #fff; }',
        '.donate-text { margin: ' + u(20) + ' 0 0; font-size: ' + u(24) + '; line-height: ' + u(36) + '; color: #c4c4cc; }',

        '.donate-methods { margin-top: ' + u(28) + '; display: -webkit-flex; display: flex; -webkit-flex-wrap: wrap; flex-wrap: wrap; }',
        '.donate-chip { display: -webkit-inline-flex; display: inline-flex; -webkit-align-items: center; align-items: center;',
        '  height: ' + u(44) + '; padding: 0 ' + u(20) + '; margin-right: ' + u(12) + ';',
        '  border-radius: ' + u(22) + '; background: rgba(255, 255, 255, 0.14);',
        '  font-size: ' + u(20) + '; font-weight: 500; color: #fff; white-space: nowrap; }',

        '.donate-actions { margin-top: ' + u(34) + '; display: -webkit-flex; display: flex;',
        '  -webkit-flex-wrap: wrap; flex-wrap: wrap; }',
        '.donate-btn { box-sizing: border-box; display: -webkit-inline-flex; display: inline-flex;',
        '  -webkit-align-items: center; align-items: center; -webkit-justify-content: center; justify-content: center;',
        '  height: ' + u(64) + '; margin-top: ' + u(10) + '; padding: 0 ' + u(24) + '; border: none; border-radius: ' + u(12) + ';',
        '  font-family: inherit; font-size: ' + u(24) + '; font-weight: 600; white-space: nowrap;',
        '  text-decoration: none; cursor: pointer; outline: none; }',
        '.donate-btn-primary { margin-right: ' + u(16) + '; background: #fff; color: #000; }',
        '.donate-btn-secondary { background: rgba(255, 255, 255, 0.14); color: #fff; }',
        '.donate-btn-primary:hover { background: #e8e8ec; }',
        '.donate-btn-secondary:hover { background: rgba(255, 255, 255, 0.22); }',
        // Рамка фокуса — общая (.focused в styles.css), скругление — как у кнопки
        '.donate-btn.focused { border-radius: ' + u(12) + '; }',
        '.donate-hint { margin-top: ' + u(24) + '; font-size: ' + u(20) + '; line-height: ' + u(26) + '; color: #83838f; }',

        // Подсказка про пульт на сенсорном экране ни к чему
        '@media (hover: none) and (pointer: coarse) { .donate-hint { display: none; } }',

        // Телефон (и любой низкий экран) — нижняя шторка в пикселях
        '@media ' + DONATE_SHEET_MQ + ' {',
        '  .donate-overlay { -webkit-align-items: flex-end; align-items: flex-end; }',
        '  .donate-overlay-panel { display: block; width: 100%; max-width: 600px; max-height: 92vh;',
        '    padding: 12px 24px 34px; border-radius: 28px 28px 0 0; border: none;',
        '    -webkit-animation: donateSheetIn 0.24s ease-out; animation: donateSheetIn 0.24s ease-out; }',
        // Полоска — ручка шторки (setupDonateSwipe): видно 40×5, а палец ловит
        // зона побольше — прозрачный padding вокруг (background-clip)
        '  .donate-handle { display: block; box-sizing: content-box; width: 40px; height: 5px; padding: 12px 40px; margin: -12px auto 8px;',
        '    border-radius: 15px; background: rgba(255, 255, 255, 0.25); -webkit-background-clip: content-box; background-clip: content-box;',
        '    -ms-touch-action: none; touch-action: none; }',
        '  .donate-qr-col, .donate-text-tv, .donate-hint { display: none; }',
        '  .donate-main { width: auto; }',
        '  .donate-badge { width: 56px; height: 56px; border-radius: 16px; }',
        '  .donate-badge i { font-size: 26px; }',
        '  .donate-eyebrow { margin-top: 20px; font-size: 13px; line-height: 18px; letter-spacing: 1.3px; }',
        '  .donate-title { margin-top: 8px; font-size: 24px; line-height: 30px; }',
        '  .donate-text { margin-top: 12px; font-size: 16px; line-height: 24px; }',
        '  .donate-methods { margin-top: 20px; }',
        '  .donate-chip { height: 32px; padding: 0 14px; margin: 0 8px 8px 0; border-radius: 16px; font-size: 14px; }',
        '  .donate-actions { margin-top: 20px; -webkit-flex-flow: column nowrap; flex-flow: column nowrap; }',
        '  .donate-btn { width: 100%; height: 52px; margin-top: 0; padding: 0 24px; border-radius: 12px; font-size: 17px; }',
        '  .donate-btn.focused { border-radius: 12px; }',
        '  .donate-btn-primary { margin: 0 0 10px; }',
        '}',
        '@supports (padding-bottom: env(safe-area-inset-bottom)) {',
        '  @media ' + DONATE_SHEET_MQ + ' {',
        '    .donate-overlay-panel { padding-bottom: calc(34px + env(safe-area-inset-bottom)); }',
        '  }',
        '}',
        '@-webkit-keyframes donateSheetIn { from { -webkit-transform: translateY(40px); opacity: 0; } to { -webkit-transform: translateY(0); opacity: 1; } }',
        '@keyframes donateSheetIn { from { transform: translateY(40px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }'
    ].join('\n');

    var style = document.createElement('style');
    style.id = styleId;
    style.textContent = css;
    document.head.appendChild(style);
}

// Инициализация модуля
function initDonate() {
    tsLog('❤️ Модуль доната инициализирован');
    addDonateStyles();
    setupDonateButton();
    registerDonateStrategy();

    // Запасное закрытие по «Назад», если общий обработчик (control.js) не
    // поймал клавишу
    document.addEventListener('keydown', function (e) {
        if (isDonateOpen()) {
            var isBackKey = [8, 27, 461, 10009].indexOf(e.keyCode) !== -1 ||
                (typeof isKeyPressed === 'function' &&
                    (isKeyPressed('BACK', e.keyCode) || isKeyPressed('EXIT', e.keyCode)));

            if (isBackKey) {
                e.preventDefault();
                e.stopPropagation();
                closeDonateOverlay();
            }
        }
    });
}

// Делаем функции доступными глобально
window.showDonateOverlay = showDonateOverlay;
window.closeDonateOverlay = closeDonateOverlay;
window.toggleDonateOverlay = toggleDonateOverlay;

// Запускаем инициализацию при загрузке
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDonate);
} else {
    initDonate();
}
