// control.js - Модуль управления навигацией, фокусом и обработкой клавиш
// ==================== КОНСТАНТЫ ====================
var KEY_CODES = {
    OK: 13,
    ESC: 27,
    BACK: [4, 8, 27, 461, 111, 10009],
    ARROWS: { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40 },
    SPACE: 32
};

var OK_HOLD_DELETE_MS = 900;
var SEEK_ACCELERATION_STEPS = [
    { time: 0, step: 5 },
    { time: 500, step: 10 },
    { time: 1000, step: 20 },
    { time: 1500, step: 30 },
    { time: 2000, step: 45 },
    { time: 2500, step: 60 },
    { time: 3000, step: 90 },
    { time: 4000, step: 120 }
];

/**
 * Прокрутка едет с ОДНОЙ скоростью — всегда и везде.
 *
 * Длительность твина считается из расстояния (dist / speed), кривая линейная.
 * Раньше было наоборот: фиксированная длительность и power3.out на одиночное
 * нажатие, а второе нажатие в течение 250мс переключало шаг на линейный длиной
 * ровно в интервал автоповтора. Один и тот же жест ехал то за 0.45с, то за
 * 0.1с — это и читалось как рывок-ускорение посреди движения.
 *
 * Плата за постоянную скорость — шаги нельзя отрабатывать быстрее, чем едет
 * прокрутка, иначе фокус уходит за край экрана и прокрутке приходится его
 * догонять (то самое ускорение). Поэтому темп шага единый и не зависит от того,
 * как быстро жмут и держат ли кнопку, — см. acceptNavStep и NAV_STEP_BASE_MS.
 *
 * speedX / speedY — px/с. Ориентиры: карточка ряда с зазором ≈ 278px, высота
 * ряда каталога ≈ 490px, то есть сам по себе шаг занял бы 0.31с и 0.33с. Ровно
 * на эту разницу с NAV_STEP_BASE_MS (350мс) и работает navStepScrollDuration:
 * прокрутка шага укладывается в общий срок, а эти скорости остаются за всем
 * остальным — прокруткой мышью, восстановлением позиции и порогом maxDuration.
 */
var SCROLL_SMOOTH = {
    force: true,
    speedX: 900,
    speedY: 1500,
    // Совсем короткие доводки (несколько px) не должны схлопываться в скачок
    minDuration: 0.12,
    // А слишком длинные не должны ехать вовсе: при постоянной скорости переезд
    // через весь ряд занял бы секунды, и это ровно то ожидание, которое ловится
    // при переходе на ряд, прокрученный в другое место, или при возврате из
    // сетки категории обратно к рядам. Всё, что не укладывается в этот предел,
    // — не поездка, а смена места: ставим позицию сразу. Порог примерно в
    // полтора шага, так что обычная навигация целиком остаётся плавной.
    maxDuration: 0.5,
    // Прокрутка без известного расстояния — Animations.scrollToIfNotVisible,
    // единственный путь, где цель считает не этот файл
    fallbackDuration: 0.35,
    ease: 'none'
};

/* Прокрутка без анимации на время одной операции.
 *
 * Нужна там, где позицию восстанавливают под невидимым содержимым: возврат из
 * сетки категории к рядам каталога сначала ставит фокус на тот ряд, откуда
 * ушли, и только потом проявляет ряды. Ехать туда плавно бессмысленно —
 * зритель этого всё равно не видит, зато к моменту показа лента обязана уже
 * стоять на месте, иначе ряды появятся сверху и дёрнутся на нужную строку.
 *
 * Счётчик, а не флаг: вложенные вызовы не должны гасить друг друга.
 */
var _instantScrollDepth = 0;

function withInstantScroll(fn) {
    _instantScrollDepth++;
    try { return fn(); }
    finally { _instantScrollDepth--; }
}
window.withInstantScroll = withInstantScroll;

// ==================== СОСТОЯНИЕ ====================
var focusableElements = [];
var currentFocusIndex = 0;
var lastSelectedTorrentHash = null;
var lastSelectedTorrentIndex = 0;
var lastPlayerBackPressAt = 0;
// Окно второго нажатия Назад для выхода из плеера; столько же висит и
// предупреждение «нажмите ещё раз» (player.js: showPlayerHint)
var PLAYER_BACK_EXIT_MS = 2000;

/**
 * «Назад» в плеере — с пульта и правой кнопкой мыши (setupMouseControls):
 * открытая панель (серии, дорожки) только закрывается; иначе первое нажатие
 * прячет HUD и предупреждает, второе за PLAYER_BACK_EXIT_MS — выход из плеера.
 *
 * Второе нажатие выходит, даже если HUD к этому времени снова на экране: на
 * webOS аэромышь пульта показывает HUD от малейшего движения руки, и когда
 * «Назад» лишь прятал HUD и сбрасывал счётчик, выйти было нельзя — HUD
 * появлялся, «Назад» его прятал, и так по кругу. Заодно на время ожидания
 * второго нажатия движение мыши HUD не показывает (mutePlayerMouse).
 *
 * @param {boolean} [fromMouse] правая кнопка: HUD к этому моменту всегда
 *        виден — его показало само движение и нажатие мыши, — поэтому его
 *        не прячем, только закрываем панель
 * @param {string} [hint] своя подсказка «ещё раз» (свайп от края на iPhone)
 */
function playerBackPress(fromMouse, hint) {
    // Аудио или субтитры, открытые из меню «Аудио и субтитры», — назад в меню
    if (typeof window.playerPanelBack === 'function' && window.playerPanelBack()) {
        lastPlayerBackPressAt = 0;
        return;
    }
    if (hidePlayerPanelsOnly()) {
        if (!fromMouse) hidePlayerUi();
        lastPlayerBackPressAt = 0;
        return;
    }
    var now = Date.now();
    if (now - lastPlayerBackPressAt < PLAYER_BACK_EXIT_MS) {
        lastPlayerBackPressAt = 0;
        if (typeof window.showDetailView === 'function') window.showDetailView();
    } else {
        if (!fromMouse) {
            hidePlayerUi();
            if (typeof window.mutePlayerMouse === 'function') window.mutePlayerMouse(PLAYER_BACK_EXIT_MS);
        }
        lastPlayerBackPressAt = now;
        if (typeof window.showPlayerHint === 'function') window.showPlayerHint(hint || 'Нажмите «Назад» ещё раз, чтобы выйти из плеера', PLAYER_BACK_EXIT_MS);
    }
}
var seekHoldInterval = null;
var seekHoldStep = 5;
var seekHoldDelay = 150;
var isSeekHoldActive = false;
var accelerationTimer = null;
var okHoldTimer = null;
var okHoldHandled = false;
var okHoldFocused = null;
// OK ещё не отпустили. Android WebView (Chrome 66) шлёт удержание пульта серией
// обычных keydown с e.repeat = false — по одному e.repeat каждое из них
// выглядело новым нажатием, таймер долгого OK перезапускался и не срабатывал
// никогда (в браузере на ПК повторы помечены, там работало). Отметка времени —
// страховка от потерянного keyup: дольше OK_HELD_STALE_MS тишины = отпустили.
var okKeyHeld = false;
var okKeyLastDown = 0;
var OK_HELD_STALE_MS = 1500;
// Пульт Apple TV: TorrStream открыт в клиенте-обёртке, сделанном под Lampa.
// Lampa меряет удержание Enter так же — таймер от keydown, — но отпусканием
// считает ЛЮБОЙ keyup на window, не глядя ни на код клавиши, ни на то, куда
// событие отправлено (yumata/lampa-source, src/core/keypad.js). Короткий Enter
// у неё срабатывает только на этом keyup, значит, клиент его шлёт — но не
// обязательно в виде, который ждали мы (keyup с кодом OK, всплывающий через
// document). Не узнав отпускания, мы дожидались таймера, и короткое нажатие
// на карточке добавляло её в избранное. Поэтому на Apple, пока ждём
// отпускания OK, им считается любой keyup (как в Lampa), а пока ни одного
// такого keyup не было — ещё и «родной» клик/тап клиента: его браузеры
// Apple TV присылают на нажатие ОК вдобавок к Enter. Увидели keyup — клики
// больше не трогаем: от них удержание не должно зависеть.
var appleOkKeyupSeen = false;
var appleOkAwaitingKeyup = false;   // был keydown OK, keyup после него ещё не видели
function isAppleRemote() {
    return !!window.AppState && (AppState.applePlatform === 'apple_tv' || AppState.applePlatform === 'apple');
}
// Кнопку навигации ДЕРЖАТ. На скорость прокрутки не влияет — она единая; флаг
// нужен каталогу (window.navHold), чтобы не вставлять постеры и не трогать DOM,
// пока идёт перемещение по строкам.
var navHold = false;
var navHoldTimer = null;
// Автоповтор от браузера: ставится в обработчиках keydown, читается setNavHold.
// Признак того, что кнопку именно ДЕРЖАТ.
var navKeyRepeat = false;
var navStreak = 0;
var navStreakAt = 0;
var navStreakDir = null;
// До этого момента (Date.now()) следующий шаг навигации не принимается: либо
// ещё едет твин прокрутки, либо не вышел пол NAV_STEP_BASE_MS. Так скорость
// движения остаётся одной и той же — см. SCROLL_SMOOTH и acceptNavStep.
var navStepUntil = 0;
// Предохранитель на случай неожиданно длинного твина (доводка через полэкрана):
// притормаживать автоповтор дольше этого нельзя, иначе пульт «залипнет».
var NAV_STEP_MAX_WAIT_MS = 420;
// Длительность одного шага навигации — единственное число, задающее темп
// движения. Столько шаг занимает и когда прокрутки при нём не было вовсе, и
// когда была: прокрутка шага подгоняется под этот срок (navStepScrollDuration).
//
// Без этого темп гулял в разы: пока фокус идёт по уже видимой части ряда или
// строки, прокрутка не заводится, притормаживать нечем — и лента летит со
// скоростью автоповтора пульта; на краю начинается прокрутка, и движение
// падает до её скорости. То же самое с быстрыми одиночными нажатиями: они не
// притормаживались вообще.
var NAV_STEP_BASE_MS = 200;
// Насколько прокрутка шага вправе оказаться быстрее постоянной скорости
// (SCROLL_SMOOTH.speedX/speedY) ради этого срока. При нынешних 350мс поправка
// обычный шаг наоборот слегка ЗАМЕДЛЯЕТ (карточка ряда сама по себе едет 0.31с,
// строка сетки — 0.33с), и ограничение работает только на редких длинных шагах
// — переход на ряд, прокрученный в другое место: без него такой переезд
// ужимался бы в срок шага и читался бы рывком.
var NAV_STEP_MAX_SPEEDUP = 1.5;
// Прокрутка считается частью шага, если началась не позже этого срока после
// него. По времени, а не по navStepArmed: один шаг умеет двигать сразу две оси
// (переход на другой ряд — и лента вниз, и карусель вбок), и подогнать надо обе,
// иначе одна докрутится, а вторая продолжит ехать. Два кадра — это всё ещё та
// же задача обработчика нажатия, фоновые прокрутки сюда не попадают.
var NAV_STEP_SCROLL_WINDOW_MS = 32;
var navStepAt = 0;
// Экраны с анимированной лентой — только на них шаг притормаживается. Настройки
// и донат не в списке: там нет прокрутки под фокусом, и единый темп читался бы
// просто как тормоза.
var NAV_PACED_SCREENS = ['home', 'catalog', 'torrents', 'search', 'detail'];
// Шаг, пришедший раньше времени: ждёт конца текущего твина — см. queueNavStep
var navQueuedDirection = null;
var navQueuedRun = null;
var navQueuedScreen = null;
var navQueueTimer = null;
// Взводится в navigate() и гаснет на первой же заведённой прокрутке. Нужен,
// чтобы притормаживание считалось по твину ИМЕННО этого шага: applyScroll зовут
// и фоновые пути (сборка рядов, восстановление позиции при возврате), и без
// флага любой из них отодвигал бы следующий шаг пульта на свою длительность.
var navStepArmed = false;
var lastPopStateTime = 0;
var isProcessingBack = false;
var lastNavDirection = 'right';

var configState = {
    activeTabId: 'torrserver-tab',
    isOnMenu: true,
    previousFocusElement: null,
    initialized: false
};

var customFilterMenuState = null;

// Кэш для updateFocusableElements
var _focusCache = {
    timestamp: 0,
    screen: null,
    elements: [],
    gen: -1,
    ttl: 100 // мс
};

// Класс скрытого ряда главной (home.js: CONFIG.HIDDEN_ROW_CLASS). Держим копию
// здесь: control.js грузится раньше home.js и читать оттуда на горячем пути
// нечего — значение не меняется за сессию.
var HOME_HIDDEN_ROW_CLASS = 'home-row-hidden';

// Поколение DOM: инкрементируется в invalidateFocusCache() из всех точек, где
// реально меняется состав фокусируемых элементов. Для экрана каталога кэш живёт
// по поколению, а не по 100-мс TTL: там на каждое нажатие стрелки шёл полный
// обход ~90 карточек с offsetParent, и на Android TV это заметно.
var _focusGen = 0;

// Кэш getCatalogRows() — та же схема, тот же счётчик поколений
var _rowsCache = { gen: -1, rows: null };

// Кэш getCatalogGridCards() — то же самое для режима сетки категории.
// Раньше кэша тут не было вовсе: каждое нажатие стрелки строило список заново
// (querySelectorAll по документу + offsetParent на каждой карточке). В рядах
// это ~90 элементов, а в сетке с catalog-idb-patch.js подгрузка идёт порциями
// по ITEMS_PER_PAGE до CATALOG_FULL_LIMIT — то есть до 1000 offsetParent на
// нажатие, и чем глубже пользователь ушёл, тем сильнее фризит навигация.
var _gridCardsCache = { gen: -1, cards: null };

// Каталог держит кэш фокуса ТОЛЬКО по поколению, без TTL.
//
// Раньше здесь был предохранитель в 1500мс на случай мутации DOM, забывшей
// позвать invalidateFocusCache(). Но при непрерывной навигации он срабатывал
// всегда — раз в полторы секунды список из сотен карточек пересобирался
// целиком (querySelectorAll + offsetParent на каждой), и это ощущалось как
// периодический рывок. Все реальные изменения состава двигают _focusGen:
// renderCatalogGrid, appendCatalogItems, showCatalogGridView/RowsView,
// прогрессивная сборка рядов — каждая из них зовёт invalidateFocusCache().

// ==================== ИНДИКАТОР ПЕРЕМОТКИ ====================
/**
 * Крупное время под курсором перемотки. Живёт в готовом #seek-speed-indicator
 * внутри #player-screen — раньше control.js создавал свой div и вешал его в
 * <body>, из-за чего в полноэкранном режиме индикатора не было видно вообще
 * (браузер рисует только полноэкранный элемент и его потомков), а оформление
 * было прибито инлайном мимо styles.css.
 *
 * Кроме времени показываем текущий шаг ускорения: при удержании кнопки он
 * растёт с 5 до 120 секунд, и без подсказки непонятно, почему полоса вдруг
 * поехала быстрее. Раньше шаг только писался в консоль.
 */
var seekIndicatorEl = null;
var seekIndicatorTimeEl = null;
var seekIndicatorDirEl = null;
var seekIndicatorStepEl = null;
var seekOverlayTimeout = null;

function getSeekIndicator() {
    if (seekIndicatorEl && seekIndicatorEl.parentNode) return seekIndicatorEl;
    seekIndicatorEl = getEl('seek-speed-indicator');
    if (!seekIndicatorEl) return null;
    if (!seekIndicatorEl.firstChild) {
        seekIndicatorEl.innerHTML =
            '<div class="seek-indicator-time" id="seek-time">00:00</div>' +
            '<div class="seek-indicator-step">' +
            '<span class="seek-indicator-dir" id="seek-direction"></span>' +
            '<span class="seek-indicator-speed" id="seek-step"></span>' +
            '</div>';
    }
    seekIndicatorTimeEl = seekIndicatorEl.querySelector('#seek-time');
    seekIndicatorDirEl = seekIndicatorEl.querySelector('#seek-direction');
    seekIndicatorStepEl = seekIndicatorEl.querySelector('#seek-step');
    return seekIndicatorEl;
}

/**
 * @param {number} time  абсолютное время, к которому едем
 * @param {number} direction  +1 вперёд, -1 назад
 * @param {number} [step]  шаг ускорения в секундах (только удержание кнопки)
 */
function showSeekOverlay(time, direction, step) {
    var el = getSeekIndicator();
    if (!el) return;

    if (seekIndicatorTimeEl) seekIndicatorTimeEl.textContent = formatTime(time);
    if (seekIndicatorDirEl) seekIndicatorDirEl.textContent = direction > 0 ? '\u25b6\u25b6' : '\u25c0\u25c0';
    if (seekIndicatorStepEl) seekIndicatorStepEl.textContent = step ? (step + ' сек') : '';

    el.classList.remove('hidden');
    el.classList.add('visible');
    if (seekOverlayTimeout) { clearTimeout(seekOverlayTimeout); seekOverlayTimeout = null; }
    // Файл через WASM: кадр над полосой перемотки (wasm-playback.js: thumbAt)
    if (window.WasmPlayback && WasmPlayback.thumbAt) WasmPlayback.thumbAt(time);
}

function hideSeekOverlay() {
    if (seekIndicatorEl) seekIndicatorEl.classList.remove('visible');
    if (window.WasmPlayback && WasmPlayback.thumbHide) WasmPlayback.thumbHide();
    if (seekOverlayTimeout) { clearTimeout(seekOverlayTimeout); seekOverlayTimeout = null; }
}

// Скрываем индикатор с задержкой после окончания перемотки
function scheduleHideSeekOverlay() {
    if (seekOverlayTimeout) clearTimeout(seekOverlayTimeout);
    seekOverlayTimeout = setTimeout(function () {
        hideSeekOverlay();
    }, 800); // через 800мс после последнего обновления
}

// В window их кладёт initControl() в конце файла — оттуда их берут app.js
// (перетаскивание ползунка мышью) и player.js (выход из плеера)

// ==================== УТИЛИТЫ ====================
/**
 * Удержание кнопки навигации.
 *
 * Нужно каталогу: пока кнопку держат, не вставлять постеры и не сворачивать
 * чанки — эта работа посреди перехода и есть источник фризов. На темп движения
 * флаг больше не влияет: шаг притормаживается одинаково и при удержании, и при
 * быстрых одиночных нажатиях (acceptNavStep).
 *
 * Основной признак удержания — e.repeat от браузера. Он есть не везде (старые
 * WebView на ТВ, часть пультов присылает независимые keydown), поэтому есть и
 * запасной: два шага подряд в одну сторону с интервалом не больше
 * NAV_HOLD_GAP_MS.
 */
var NAV_HOLD_GAP_MS = 250;
var NAV_HOLD_MIN_STREAK = 2;
var NAV_HOLD_IDLE_MS = 260;

function setNavHold(direction) {
    var now = Date.now();
    var gap = now - navStreakAt;
    navStreakAt = now;
    if (gap <= NAV_HOLD_GAP_MS && direction === navStreakDir) {
        navStreak++;
    } else {
        navStreak = 1;
    }
    navStreakDir = direction;

    navHold = navKeyRepeat || navStreak >= NAV_HOLD_MIN_STREAK;
    if (navHoldTimer) clearTimeout(navHoldTimer);
    navHoldTimer = setTimeout(endNavHold, NAV_HOLD_IDLE_MS);
}

/**
 * Серия кончилась: с последнего шага прошло NAV_HOLD_IDLE_MS.
 *
 * Именно по тишине, а не по keyup. Часть ТВ-пультов шлёт пару keydown/keyup на
 * каждый тик автоповтора, и по отпусканию флаг гас бы между шагами — каталог
 * успевал бы вставить постер ровно посреди перехода.
 */
function endNavHold() {
    if (navHoldTimer) { clearTimeout(navHoldTimer); navHoldTimer = null; }
    navHold = false;
    navStreak = 0;
    navStreakDir = null;
    navKeyRepeat = false;
    navStepUntil = 0;
}

function VISIBLE(el) { return !!(el && el.offsetParent !== null && !el.disabled); }

function blurEditor() {
    var a = document.activeElement;
    if (a && a !== document.body && (a.tagName === 'INPUT' || a.tagName === 'SELECT' || a.tagName === 'TEXTAREA')) {
        try { a.blur(); } catch (e) { }
    }
}

/**
 * Элементы, которым мы сами поставили класс focused.
 *
 * Раньше clearFocused() искал их через document.querySelectorAll('.focused') —
 * то есть обходил ВЕСЬ документ на каждое перемещение фокуса. В сетке каталога
 * это прогулка по тысяче с лишним узлов на каждое нажатие стрелки, притом что
 * подсвеченный элемент почти всегда ровно один и мы сами его только что
 * подсветили.
 *
 * Инвариант: всё, что ставит класс focused, обязано зарегистрироваться здесь.
 * Точек всего две — focusEl() ниже и sync.js (поле ввода кода), обе зовут
 * trackFocusedElement(). Если появится третья, а регистрации не будет, на
 * экране останется лишняя подсветка.
 */
var _focusedEls = [];

function trackFocusedElement(el) {
    if (el && _focusedEls.indexOf(el) === -1) _focusedEls.push(el);
}
window.trackFocusedElement = trackFocusedElement;

/**
 * Где стоял фокус на каждом экране: { screen -> element }.
 *
 * Нужно для возврата из настроек: они гасят #torrserver-section целиком, а
 * содержимое экрана под ними остаётся в DOM нетронутым — вернуть надо не просто
 * экран, а место на нём.
 *
 * Кнопки общей шапки (#home-topbar .home-nav-btn) не запоминаем: она одна на все
 * экраны раздела, и уходят в настройки как раз через неё — запись затёрла бы
 * реальное место в контенте ровно в момент ухода.
 */
var _lastFocusedByScreen = {};

function rememberScreenFocus(el) {
    if (!el || !el.classList || el.classList.contains('home-nav-btn')) return;
    var screen = window.AppState && AppState.currentScreen;
    if (!screen || screen === 'config') return;
    _lastFocusedByScreen[screen] = el;
}

/**
 * Вернуть фокус туда, где он стоял на экране screen. Если запомненного элемента
 * нет или он больше не на экране (список перерисовали, каталог сменили) —
 * отдаём решение стратегии экрана.
 */
function restoreScreenFocus(screen) {
    // Состав фокусируемого только что изменился: #torrserver-section вернули из
    // display:none, и всё, что в нём лежит, снова имеет offsetParent
    invalidateFocusCache();

    var el = _lastFocusedByScreen[screen];
    if (el) {
        if (el.isConnected !== false && VISIBLE(el)) {
            updateFocusableElements();
            var idx = focusableElements.indexOf(el);
            if (idx !== -1) setFocus(idx);
            else focusEl(el);
            return true;
        }
        // Элемент больше не на экране (сетку перерисовали, каталог сменили) —
        // не держим ссылку на оторванный узел до следующего фокуса
        delete _lastFocusedByScreen[screen];
    }

    var strategy = ScreenStrategies[screen];
    return !!(strategy && strategy.ensureFocus && strategy.ensureFocus(true));
}

/**
 * Бегущая строка для длинного названия карточки.
 *
 * Включается только у элемента под фокусом: их на экране сотни, и держать
 * анимацию на всех — десятки одновременных анимаций там, где читают одну.
 * Сама анимация живёт в CSS (.focused .marquee-text.marquee) и двигает
 * transform, то есть композитингом.
 *
 * Замер ОТЛОЖЕН и не делается в кадре нажатия. Причина: scrollWidth сразу
 * после смены класса .focused — это принудительный пересчёт раскладки всего
 * документа. На сетке из 75 карточек он стоит 0,6 мс в настольном Chrome, то
 * есть половину всей стоимости focusEl, а на телевизоре в 10–20 раз больше —
 * ровно тот подтормаживающий отклик, который видно при листании. Спешить
 * незачем: строка всё равно трогается не раньше, чем через секунду.
 */
var MARQUEE_MEASURE_DELAY_MS = 350;
var _marqueeTimer = null;
var _marqueeTarget = null;

function applyTitleMarquee(el) {
    if (_marqueeTimer) { clearTimeout(_marqueeTimer); _marqueeTimer = null; }
    _marqueeTarget = el || null;
    if (!el || !el.querySelector) return;

    _marqueeTimer = setTimeout(function () {
        _marqueeTimer = null;
        // Кнопку держат — фокус вот-вот уедет дальше, мерить нечего
        if (window.navHold) return;
        if (_marqueeTarget !== el || !el.isConnected) return;
        if (!el.classList || !el.classList.contains('focused')) return;
        startTitleMarquee(el);
    }, MARQUEE_MEASURE_DELAY_MS);
}

/** Собственно замер и запуск — уже вне кадра нажатия */
function startTitleMarquee(el) {
    var box = el.querySelector('.marquee-text');
    if (!box) return;
    var span = box.firstElementChild;
    if (!span) return;                      // старая разметка без span
    // Меряем по рамке, а не по span: до запуска он строчный (иначе не
    // ставится многоточие), а у строчного элемента scrollWidth всегда 0
    var overflow = box.scrollWidth - box.clientWidth;
    if (overflow <= 4) return;              // помещается целиком
    box.style.setProperty('--mq-shift', -(overflow + 4) + 'px');
    box.style.setProperty('--mq-dur', Math.min(20, Math.max(6, (overflow + 4) / 30 * 2 + 3)).toFixed(1) + 's');
    box.classList.add('marquee');
}

function clearTitleMarquee(el) {
    if (_marqueeTimer) { clearTimeout(_marqueeTimer); _marqueeTimer = null; }
    _marqueeTarget = null;
    if (!el || !el.querySelector) return;
    var box = el.querySelector('.marquee-text.marquee');
    if (box) box.classList.remove('marquee');
}

function clearFocused() {
    if (!_focusedEls.length) return;
    var list = _focusedEls;
    _focusedEls = [];
    for (var i = 0; i < list.length; i++) {
        // gsap.killTweensOf отсюда убран: анимаций фокуса на gsap больше нет,
        // подсветку целиком ведёт CSS
        // Присваивание пустой строки свойству, которого и так нет, — лишняя
        // пометка дерева стилей грязным. Инлайновые значения ставит только
        // анимация фокуса, то есть почти никогда.
        if (list[i].style.boxShadow) list[i].style.boxShadow = '';
        if (list[i].style.transform) list[i].style.transform = '';
        clearTitleMarquee(list[i]);
        list[i].classList.remove('focused');
    }
}

function clickEl(el) {
    try { if (el && el.click) el.click(); } catch (e) { }
}

function isPlayerControlsVisible() {
    var c = getEl('controls-container');
    return !!c && !c.classList.contains('idle-hidden');
}

// Число колонок сетки. Раньше было жёстко зашито 5, из-за чего навигация
// вверх/вниз ломалась, когда UI Customizer менял grid-template-columns.
// Теперь читаем реальное значение, с кэшем (сброс — invalidateColumnsCache()).
var _cachedColumns = 0;

function _readGridColumns(gridId) {
    var grid = getEl(gridId);
    if (!grid) return 0;
    try {
        var tpl = window.getComputedStyle(grid).gridTemplateColumns || '';
        if (!tpl || tpl === 'none') return 0;
        // Скрытый грид (display:none) не резолвится — остаётся 'repeat(5, 1fr)'
        var m = /repeat\(\s*(\d+)/.exec(tpl);
        if (m) return parseInt(m[1], 10) || 0;
        // Видимый грид: '250px 250px 250px 250px 250px'
        var parts = tpl.split(' ').filter(function (b) { return b; });
        return parts.length;
    } catch (e) { }
    return 0;
}

function invalidateColumnsCache() { _cachedColumns = 0; }
window.invalidateColumnsCache = invalidateColumnsCache;
window.addEventListener('resize', invalidateColumnsCache);

function getColumns() {
    if (_cachedColumns > 0) return _cachedColumns;

    // 1. Явная настройка из UI Customizer — самый надёжный источник
    try {
        if (window.UICustomizer && typeof window.UICustomizer.getColumns === 'function') {
            var n = window.UICustomizer.getColumns();
            if (n > 0) { _cachedColumns = n; return n; }
        }
    } catch (e) { }

    // 2. Реально применённый CSS того грида, который сейчас на экране
    var cols = _readGridColumns('catalog-grid') || _readGridColumns('torrents-grid');
    _cachedColumns = cols > 0 ? cols : 5;
    return _cachedColumns;
}

function getTorrentGridColumns() {
    return _readGridColumns('torrents-grid') || getColumns();
}

/**
 * Колонки сетки глобального поиска — по ней самой, а не по каталогу.
 * Правила колонок у них сейчас общие (styles.css, ui-customizer.js), но
 * стрелки должны идти по тому, что реально нарисовано: раньше сетка поиска
 * была зашита на 5 колонок, а навигация считала по каталогу — и промахивалась.
 */
function getSearchGridColumns() {
    var grid = document.querySelector('#search-results .global-search-grid');
    if (grid) {
        try {
            var tpl = window.getComputedStyle(grid).gridTemplateColumns || '';
            var m = /repeat\(\s*(\d+)/.exec(tpl);
            if (m) return parseInt(m[1], 10) || getColumns();
            var parts = tpl.split(' ').filter(function (b) { return b && b !== 'none'; });
            if (parts.length) return parts.length;
        } catch (e) { }
    }
    return getColumns();
}

// Функция для инвалидации кэша фокуса
function invalidateFocusCache() {
    _focusCache.timestamp = 0;
    _focusCache.elements = [];
    _focusGen++;
    _rowsCache.gen = -1;
    _rowsCache.rows = null;
    _gridCardsCache.gen = -1;
    _gridCardsCache.cards = null;
    _searchResultsCache.gen = -1;
    _searchResultsCache.items = null;
}
window.invalidateFocusCache = invalidateFocusCache;

// ==================== ХЕЛПЕРЫ ДЛЯ СТРАТЕГИЙ ====================
function _isScreenVisible(el) {
    if (!el) return false;

    if (el.hidden) return false;

    if (el.classList && el.classList.contains('hidden')) return false;

    if (el.style.display === 'none') return false;

    // Экран, который прямо сейчас плавно закрывается (animations.js: animateDetailHide),
    // для навигации уже не существует: display:none ему поставят в конце затухания,
    // но реагировать на кнопки пульта он больше не должен.
    if (el.dataset && el.dataset.hiding === '1') return false;

    // Если inline display задан — верим ему
    if (el.style.display !== '') return true;

    // Если inline не задан, один раз проверяем computed style
    try {
        return getComputedStyle(el).display !== 'none';
    } catch (e) {
        return true;
    }
}

function currentScreen() {
    try {
        var ss = window.AppState && AppState.currentScreen ? AppState.currentScreen : null;

        if (ss === 'player') return 'player';

        if (_isScreenVisible(getEl('player-screen'))) return 'player';
        if (_isScreenVisible(getEl('sync-overlay'))) return 'sync';
        if (_isScreenVisible(getEl('config-screen'))) return 'config';
        /* Поиск проверяется РАНЬШЕ карточки, и это принципиально.
         *
         * Поиск торрентов из карточки намеренно оставляет #detail-view
         * показанным под оверлеем: если ничего не нашлось, человека возвращают
         * в неё, а прятать и показывать её заново — это мигание (см. кнопку
         * «Торренты» в showCatalogDetail). Но оверлей лежит ВЫШЕ: z-index 1000
         * против 100.
         *
         * Порядок проверок был обратный, и всё время, пока идёт поиск, пульт
         * принадлежал невидимой карточке под оверлеем. Снаружи это выглядело
         * так: фокуса на результатах нет, стрелки «не работают» (на самом деле
         * они ходят по кнопкам и рядам скрытой карточки), а «начинает
         * работать» ровно в тот момент, когда карточку наконец прячут.
         *
         * Кто нарисован выше — тому и пульт. */
        if (_isScreenVisible(getEl('search-overlay'))) return 'search';
        if (_isScreenVisible(getEl('detail-view'))) return 'detail';
        if (_isScreenVisible(getEl('donate-overlay'))) return 'donate';

        // Главная (home.js). Проба идёт после всех оверлеев: _isScreenVisible
        // смотрит только на сам элемент, поэтому #content-home «виден» и когда
        // над ним открыты настройки или поиск. Единственный признак того, что
        // главная активна — снятый с неё атрибут hidden.
        if (_isScreenVisible(getEl('content-home'))) return 'home';

        if (ss === 'catalog' || (window.AppState && AppState.inSearch === 'catalog')) return 'catalog';

        var cg = getEl('catalog-grid') || getEl('catalog-rows');
        if (cg && cg.classList.contains('hidden')) {
            var hc = cg.querySelector('.catalog-card,.catalog-folder-card') !== null;
            if (hc) return 'catalog';
        }

        return ss || 'torrents';
    } catch (e) {
        return 'torrents';
    }
}

function belongsToScreen(el, screen) {
    if (!el) return false;

    if (screen === 'home') {
        return !!(el.closest('#content-home') || el.classList.contains('home-nav-btn'));
    }
    // .home-nav-btn — кнопки общей шапки #home-topbar: она одна на все экраны
    // раздела, поэтому её кнопки принадлежат и торрентам, и каталогу.
    if (screen === 'torrents') {
        return el.closest('.torrent-card') || el.classList.contains('file-item') ||
            el.classList.contains('home-nav-btn') ||
            ['search-query', 'search-btn', 'settings-btn', 'tab-torrents', 'tab-search', 'tab-donate', 'tab-favorites', 'back-from-detail', 'tab-catalog'].indexOf(el.id) !== -1;
    }
    if (screen === 'catalog') {
        return el.closest('.torrent-card.catalog-card') || el.closest('.torrent-card.catalog-folder-card') ||
            el.closest('#catalog-grid') || el.closest('#catalog-rows') ||
            el.id === 'back-from-catalog' || el.classList.contains('file-item') || el.classList.contains('back-btn') ||
            el.classList.contains('home-nav-btn') ||
            ['search-query', 'search-btn', 'settings-btn', 'tab-torrents', 'tab-search', 'tab-catalog', 'tab-donate', 'tab-favorites'].indexOf(el.id) !== -1;
    }
    if (screen === 'search') {
        // ★ Проверяем панель фильтров
        var filterPanel = getEl('search-filters-panel');
        if (filterPanel && filterPanel.classList.contains('active')) {
            if (filterPanel.contains(el)) return true;
        }

        return el.closest('.search-result-item') || el.closest('.global-search-card') ||
            ['voice-search-btn', 'search-query', 'filter-toggle', 'search-btn', 'close-search',
                'filter-back-btn', 'filter-close-btn', 'reset-filters'].indexOf(el.id) !== -1 ||
            el.classList.contains('filter-item') || el.classList.contains('filter-value-item');
    }
    if (screen === 'detail') {
        return !!(el.closest('#detail-view') || el.closest('.file-item') || el.closest('back-from-detail') ||
            el.classList.contains('detail-progress-btn') || el.classList.contains('back-btn'));
    }
    if (screen === 'config') {
        return !!(el.closest('#config-screen') ||
            ['torrserver-url', 'auth-checkbox', 'auth-login', 'auth-password', 'sync-clients-btn', 'speedtest-btn', 'auto-fullscreen', 'hide-clock', 'add-to-db', 'multi-channel-audio', 'torrserver-tab', 'torrents-tab', 'player-tab', 'appearance-tab', 'account-tab', 'sync-tab', 'other-tab', 'device-tab', 'jacred-url', 'jacred-apikey'].indexOf(el.id) !== -1 ||
            el.classList.contains('settings-btn') || el.classList.contains('menu-item'));
    }
    return false;
}

function getTorrentCards() {
    var c = document.querySelectorAll('#torrents-grid .torrent-card'), v = [];
    for (var i = 0; i < c.length; i++) if (VISIBLE(c[i])) v.push(c[i]);
    return v;
}

// Селектор карточек каталога — один на все точки, где раньше он был выписан
// заново (getItems, ensureFocus, handleNavigation, догрузка по «вниз»).
var CATALOG_CARDS_SELECTOR =
    '#catalog-grid .torrent-card.catalog-card, #catalog-grid .torrent-card.catalog-folder-card, ' +
    '#catalog-rows .torrent-card.catalog-card, #catalog-rows .torrent-card.catalog-folder-card';

/**
 * Видимые карточки каталога, с кэшем по поколению DOM — та же схема, что у
 * getCatalogRows(). Обход стоит querySelectorAll по документу плюс offsetParent
 * на каждой карточке; в сетке категории их до CATALOG_FULL_LIMIT (1000), а
 * звалось это на КАЖДОЕ нажатие стрелки, и не по одному разу.
 *
 * isConnected на первом элементе — страховка от пропущенной инвалидации, как
 * в getCatalogRows: если сетку переписали мимо invalidateFocusCache(), кэш
 * отбрасываем. Пустой результат не кэшируется по той же причине, что и там:
 * карточки могли ещё не появиться, и залипший пустой список означал бы экран
 * без фокуса до следующей инвалидации.
 */
/**
 * Показанный сейчас контейнер каталога: сетка категории или ряды.
 *
 * Читаем инлайновый style.display, а НЕ offsetParent. Разница принципиальная:
 * style.display — это чтение атрибута, оно ничего не стоит, а offsetParent
 * заставляет браузер пересчитать раскладку. На сетке из сотен карточек с
 * content-visibility такой пересчёт — самая дорогая операция на нажатие
 * (зонд намерил 527мс на 101 вызов updateFocusableElements).
 *
 * Инвариант держат showCatalogGridView / showCatalogRowsView (catalog.js):
 * показан ровно один из двух, второму ставится display: none. Сетка вдобавок
 * очищается при уходе из категории, так что пустой она быть не может.
 */
function visibleCatalogScope() {
    var grid = getEl('catalog-grid');
    if (grid && grid.style.display !== 'none') return grid;
    var rows = getEl('catalog-rows');
    if (rows && rows.style.display !== 'none') return rows;
    return null;
}

function getCatalogGridCards() {
    if (_gridCardsCache.gen === _focusGen && _gridCardsCache.cards &&
        _gridCardsCache.cards.length > 0 &&
        _gridCardsCache.cards[0].isConnected !== false) {
        return _gridCardsCache.cards;
    }

    // Раньше здесь был обход всех карточек обоих контейнеров с проверкой
    // VISIBLE() на каждой. Она отсеивала карточки скрытого контейнера — но
    // ценой принудительной раскладки, и ровно то же самое даёт выбор
    // контейнера. Погашенные оконной видимостью карточки как проходили
    // проверку (visibility: hidden оставляет offsetParent), так и проходят.
    var scope = visibleCatalogScope();
    var c = [];
    if (scope) {
        var ac = scope.querySelectorAll(
            '.torrent-card.catalog-card, .torrent-card.catalog-folder-card');
        for (var i = 0; i < ac.length; i++) c.push(ac[i]);
    }

    _gridCardsCache.gen = _focusGen;
    _gridCardsCache.cards = c;

    return c;
}

// Отдельной шапки с «Настройками» больше нет: кнопка стоит в одной строке с
// остальной навигацией и приходит из getTorrentTabs(). Функция оставлена
// пустой — все ветки «вверх из табов» тогда просто держат фокус на месте.
function getTorrentHeader() {
    return [];
}

// Кнопки общей шапки #home-topbar в порядке DOM — он же порядок на экране,
// поэтому ←/→ идут ровно по строке. Раньше тут был жёсткий список id вкладок.
function getTorrentTabs() {
    // Видимость шапки целиком определяет её секция: отдельные кнопки никто не
    // прячет, а #torrserver-section переключается инлайновым display. Читаем
    // его, а не offsetParent кнопок: даже одно чтение геометрии заставляет
    // браузер пересчитать раскладку всей сетки каталога, а эта функция стоит
    // в горячем пути updateFocusableElements.
    var sec = getEl('torrserver-section');
    if (sec && sec.style.display === 'none') return [];
    var bar = getEl('home-topbar');
    if (!bar) return [];
    var b = bar.querySelectorAll('.home-nav-btn'), v = [];
    for (var i = 0; i < b.length; i++) {
        // Исключение одно: «Каталог» спрятан стилем (#tab-catalog в
        // styles.css) — его категории теперь ряд главной, а кнопка осталась в
        // разметке ради ссылок из app.js и catalog.js. Без этого фокус из
        // сетки уходил вверх на невидимую кнопку между «Главной» и «Моими
        // торрентами»
        if (b[i].id === 'tab-catalog') continue;
        v.push(b[i]);
    }
    return v;
}

function getSearchTop() {
    // Микрофон — слева от строки; под замком (AppState.searchLocked) он
    // скрыт стилями, и VISIBLE его отсеивает
    var ids = ['voice-search-btn', 'search-query', 'filter-toggle', 'search-btn', 'close-search'], v = [];
    for (var i = 0; i < ids.length; i++) { var e = getEl(ids[i]); if (VISIBLE(e)) v.push(e); }
    return v;
}

function getSearchFilters() {
    // Новая структура: элементы внутри панели фильтров
    var panel = getEl('search-filters-panel');
    if (!panel || !panel.classList.contains('active')) {
        // Панель закрыта - возвращаем только кнопку toggle
        var toggle = getEl('filter-toggle');
        return toggle && VISIBLE(toggle) ? [toggle] : [];
    }

    // Панель открыта - собираем элементы
    var elements = [];
    if (window.AppState && AppState.searchLocked) {
        var filterItems = panel.querySelectorAll('.filter-item:not([data-filter="torrent-movie"])');
    } else {
        var filterItems = panel.querySelectorAll('.filter-item');
    }
    var filterValueItems = panel.querySelectorAll('.filter-value-item');
    var backBtn = getEl('filter-back-btn');
    var closeBtn = getEl('filter-close-btn');
    var resetBtn = getEl('reset-filters');

    // Кнопки навигации
    if (backBtn && VISIBLE(backBtn)) elements.push(backBtn);
    if (closeBtn && VISIBLE(closeBtn)) elements.push(closeBtn);

    // Элементы фильтров (главный экран)
    for (var i = 0; i < filterItems.length; i++) {
        if (VISIBLE(filterItems[i])) elements.push(filterItems[i]);
    }

    // Элементы значений (экран значений)
    for (var j = 0; j < filterValueItems.length; j++) {
        if (VISIBLE(filterValueItems[j])) elements.push(filterValueItems[j]);
    }

    // Кнопка сброса
    if (resetBtn && VISIBLE(resetBtn)) elements.push(resetBtn);

    return elements;
}

var _searchResultsCache = { gen: -1, mode: null, items: null };

/**
 * Карточки выдачи для навигации пультом.
 *
 * Кэш по поколению DOM — как у getCatalogGridCards, и по той же причине:
 * handleNavigation зовёт эту функцию на КАЖДОЕ нажатие стрелки, а раньше она
 * обходила весь документ и спрашивала offsetParent у каждой карточки. На
 * выдаче Jacred это 250 обходов цепочки содержащих блоков за одно нажатие,
 * поверх такого же прохода в updateFocusableElements.
 *
 * Видимость спрашиваем у контейнера, а не у карточек: оконная видимость гасит
 * их классом .search-offscreen, то есть visibility: hidden, при котором
 * offsetParent остаётся — проверка на каждой не отсеивала ровно ничего.
 * Скрывается выдача только целиком, вместе с оверлеем.
 *
 * Поколение двигает invalidateFocusCache(); renderSearchResults зовёт его на
 * каждую вставленную пачку карточек.
 */
function getSearchResults() {
    var cm = typeof window.getCurrentSearchMode === 'function' ? window.getCurrentSearchMode() : 'torrentsearch';
    if (cm !== 'torrentsearch' && cm !== 'globalsearch') return [];

    if (_searchResultsCache.gen === _focusGen && _searchResultsCache.mode === cm &&
        _searchResultsCache.items &&
        (!_searchResultsCache.items.length || _searchResultsCache.items[0].isConnected !== false)) {
        return _searchResultsCache.items;
    }

    var host = getEl('search-results');
    var v = [];
    if (host && host.offsetParent !== null) {
        var sel = cm === 'torrentsearch' ? '.search-result-item' : '.global-search-card';
        var found = host.querySelectorAll(sel);
        for (var j = 0; j < found.length; j++) v.push(found[j]);
    }

    _searchResultsCache.gen = _focusGen;
    _searchResultsCache.mode = cm;
    _searchResultsCache.items = v;
    return v;
}

/**
 * Видимые кнопки строки действий карточки, в порядке разметки.
 *
 * Состав зависит от режима: в карточке каталога это «Торренты», «Подробнее»,
 * «Трейлер»; в карточке торрента — «Играть», «Подробнее», «Открыть карточку».
 * Порядок берём из DOM, а не списком имён: добавили кнопку в index.html —
 * навигация подхватила её сама.
 */
function getDetailActionButtons() {
    var row = getEl('catalog-detail-actions');
    if (!row) return [];
    var all = row.querySelectorAll('button, .catalog-watch-btn, .detail-progress-btn');
    var out = [];
    for (var i = 0; i < all.length; i++) {
        if (VISIBLE(all[i]) && out.indexOf(all[i]) === -1) out.push(all[i]);
    }
    return out;
}

/**
 * Кнопки оценок зрителей (js/catalog.js, модуль user-ratings) — своя строка
 * над строкой действий. Пусто, если строки нет или она спрятана.
 */
function getUserRatingButtons() {
    var row = getEl('catalog-user-ratings');
    if (!row || !VISIBLE(row)) return [];
    var all = row.querySelectorAll('.catalog-user-rating-btn');
    var out = [];
    for (var i = 0; i < all.length; i++) if (VISIBLE(all[i])) out.push(all[i]);
    return out;
}

function getDetailItems() {
    // '#detail-open-card-btn' — кнопка «Открыть карточку» в карточке торрента.
    // Без неё handleNavigation не находил элемент в этом списке (idx === -1) и
    // уходил в ensureFocus, отбрасывая фокус на первую кнопку строки: «влево»
    // с неё прыгало через «Подробнее» сразу на «Играть».
    // '#detail-view .home-nav-btn' — кнопки шапки разделов, поднятой поверх
    // карточки (js/home.js: DetailTopbar). Селектор намеренно привязан к
    // #detail-view: пока шапка на своём месте, он не совпадает ни с чем.
    // '#catalog-detail-actions > .ext-detail-btn' — кнопки расширений и общая
    // «Онлайн» (js/extensions.js): встают между кнопками приложения, и без них
    // шаг с такой кнопки уходил в ensureFocus — на «Торренты».
    var s = ['#detail-view .home-nav-btn', '.detail-progress-btn', '.file-item', '#catalog-resume-btn', '#catalog-watch-btn', '#catalog-best-btn', '#catalog-toggle-overview-btn', '#detail-open-card-btn', '#catalog-favorite-btn', '#catalog-trailer-btn', '#catalog-detail-actions > .ext-detail-btn', '.catalog-user-rating-btn', '.catalog-trailer-link', '.catalog-trailer-play', '.catalog-trailer-card-item', '#catalog-trailer-close', '.catalog-episode-card', '.catalog-actor-card', '.catalog-recommendation-card'];
    // Сборный селектор → порядок обхода совпадает с порядком в DOM, а не с
    // порядком селекторов. Важно для торрентного detail: там ряд актёров идёт
    // ПЕРЕД файлами, и «вверх» от плитки должно попадать в него.
    // Побочный плюс: элемент, подходящий сразу двум селекторам, не дублируется.
    var it = document.querySelectorAll(s.join(','));
    var a = [];
    for (var i = 0; i < it.length; i++) if (VISIBLE(it[i])) a.push(it[i]);
    return a;
}

/**
 * Быстрый путь для «влево/вправо» внутри ленты карточки: файлы, актёры,
 * похожие. Соседа ищем среди братьев в разметке, а не в полном списке
 * getDetailItems().
 *
 * Тот собирает 14 селекторов по всему документу и у каждой находки
 * спрашивает offsetParent — а сразу после прошлого шага (смена .focused,
 * прокрутка ленты) раскладка грязная, и первое же чтение пересчитывает её
 * синхронно. В ряду из 76 файлов сериала это стоило 20–45 мс на нажатие даже
 * на ПК (Chrome 66), а шагу нужен лишь соседний элемент той же ленты.
 *
 * Поведение то же, что у веток isF / isA / isR в handleNavigation: у края
 * ленты файлы стоят на месте, а актёры и похожие перефокусируют ту же
 * карточку. Скрытые элементы ленты (заглушки с .hidden) пропускаются.
 * Вверх/вниз и всё прочее — через общий путь.
 *
 * @returns {boolean} true — шаг сделан здесь
 */
var DETAIL_LANE_CLASSES = ['file-item', 'catalog-episode-card', 'catalog-actor-card', 'catalog-recommendation-card'];

function detailLaneStep(dir) {
    if (dir !== 'left' && dir !== 'right') return false;
    var f = document.querySelector('.focused');
    if (!f || !f.classList || !belongsToScreen(f, 'detail')) return false;
    var lane = null;
    for (var i = 0; i < DETAIL_LANE_CLASSES.length; i++) {
        if (f.classList.contains(DETAIL_LANE_CLASSES[i])) { lane = DETAIL_LANE_CLASSES[i]; break; }
    }
    if (!lane) return false;
    // Скрытость — по классу и атрибуту, а не VISIBLE(): offsetParent после
    // прошлого шага снова заставил бы пересчитать раскладку. Заглушки в лентах
    // прячутся именно классом .hidden.
    var sib = f;
    do {
        sib = dir === 'left' ? sib.previousElementSibling : sib.nextElementSibling;
    } while (sib && !(sib.classList && sib.classList.contains(lane) &&
        !sib.hidden && !sib.classList.contains('hidden') && sib.style.display !== 'none'));
    if (sib) focusEl(sib, { direction: dir });
    else if (lane !== 'file-item') focusEl(f, { direction: dir });
    return true;
}

/**
 * Карточка каталога в раскладке «сцена» (detail-cinema, catalog.js):
 * строка кнопок, а под ней ленты «Серии», «Режиссёр», «В главных ролях», «Похожие».
 * Вверх-вниз ходим по ним как по строкам в порядке разметки — пустые и
 * скрытые пропускаем. В ленту возвращаемся на ту плитку, с которой из неё
 * ушли; в первый раз — на ближайшую по горизонтали к той, откуда пришли.
 * В ленту серий в первый раз — на серию, которую запустит «Продолжить».
 * В строку кнопок — на кнопку, с которой уходили, иначе на главную:
 * «Продолжить», а если её нет — «Торренты».
 */
var CINEMA_LANE_IDS = ['catalog-detail-episodes', 'catalog-detail-crew', 'catalog-detail-actors', 'catalog-detail-collection', 'catalog-detail-recommendations'];
var CINEMA_LANE_TOP = 0.08;          // лента встаёт под верхний край экрана с этим отступом (доля высоты)
// Переезд между сценой и лентами — почти экран. Обычная прокрутка едет с
// постоянной скоростью и всё длиннее SCROLL_SMOOTH.maxDuration ставит сразу, без
// анимации, — здесь это выглядело рывком. Поэтому своя длительность и кривая.
var CINEMA_SCROLL_S = 0.5;
var CINEMA_SCROLL_EASE = 'sine.inOut';
var cinemaNavMemo = { item: null, last: {} };

function isCinemaDetail() {
    var dv = getEl('detail-view');
    return !!(dv && dv.classList.contains('detail-cinema') && dv.classList.contains('catalog-detail-mode'));
}

function isCinemaLaneWrap(el) {
    return !!(el && el.id && /^catalog-detail-(episodes|crew|actors|collection|recommendations)-wrap$/.test(el.id));
}

/** -1 — первая видимая плитка ленты, 1 — последняя, 0 — в середине. Заглушка и лишние карточки пула скрыты */
function cinemaLaneEdge(el) {
    var prev = el.previousElementSibling, next = el.nextElementSibling;
    while (prev && prev.classList.contains('hidden')) prev = prev.previousElementSibling;
    while (next && next.classList.contains('hidden')) next = next.nextElementSibling;
    return !prev ? -1 : !next ? 1 : 0;
}

function getCinemaLanes() {
    var out = [];
    var rates = getUserRatingButtons();
    if (rates.length) out.push({ key: 'ratings', items: rates });
    var acts = getDetailActionButtons();
    if (acts.length) out.push({ key: 'actions', items: acts });
    for (var i = 0; i < CINEMA_LANE_IDS.length; i++) {
        var grid = getEl(CINEMA_LANE_IDS[i]);
        var wrap = grid && grid.parentNode;
        if (!grid || !wrap || wrap.classList.contains('hidden') || wrap.style.display === 'none') continue;
        var items = [];
        for (var c = grid.firstElementChild; c; c = c.nextElementSibling) {
            if (c.classList.contains('hidden') || c.style.display === 'none') continue;
            if (c.classList.contains('catalog-actor-card') || c.classList.contains('catalog-recommendation-card') ||
                c.classList.contains('catalog-episode-card')) items.push(c);
        }
        if (items.length) out.push({ key: CINEMA_LANE_IDS[i], items: items });
    }
    return out;
}

/*
 * Куда прокрутить сцену, чтобы показать ленту, — «страницами».
 *
 * Раньше каждая лента вставала к верхнему краю (CINEMA_LANE_TOP), и на экране,
 * где все ленты уже видны целиком, переход к следующей всё равно сдвигал
 * сцену на пару десятков пикселей — до упора вниз. Теперь ленты делятся на
 * страницы: страница начинается лентой у верхнего края (состав — ниже, у
 * cinemaLaneGeometry). Переходы внутри страницы экран не двигают.
 *
 * Если до целой второй ленты не хватает чуть-чуть, страница опускается
 * ниже, лишь бы верх её первой ленты оставался не выше CINEMA_LANE_MIN_TOP:
 * лишний десяток пикселей отступа лучше ещё одного переезда.
 *
 * Координаты — в системе содержимого (rect + scrollTop минус текущий сдвиг
 * перехода композитора), так что результат от полёта не зависит.
 */
var CINEMA_LANE_MIN_TOP = 0.03;
// Пара лент выше экрана не больше чем на эту долю высоты (~1cu, меньше отступа
// над заголовком ленты) — всё равно по нижнему краю: срезается только отступ
var CINEMA_LANE_SLACK = 0.02;

/*
 * С 2026-11-17 страница — ПАРА соседних лент, и пары перекрываются (просьба
 * пользователя, на всех экранах): сериал — «Серии + актёры», «Актёры +
 * похожие»; фильм с коллекцией — «Актёры + коллекция», «Коллекция +
 * похожие»; лент две — одна страница. Прежде в страницу входили все ленты,
 * что влезут, и на ТВ сериал целиком помещался на одну страницу, а на
 * телефоне те же ленты рвались иначе — счёт страниц зависел от экрана.
 *
 * Средняя лента входит в две страницы: шаг к ней экран не двигает, если она
 * уже видна целиком на той, где стоим; иначе вниз — страница, где она нижняя,
 * вверх — где верхняя.
 *
 * Пара не влезает (размеры лент подобраны так, чтобы влезала, — styles.css,
 * «две ленты на страницу») — страница по верхней ленте; последняя — по
 * нижнему краю, иначе «Похожие» не было бы видно целиком нигде.
 */
function cinemaLaneGeometry(dv) {
    var vh = window.innerHeight;
    var viewH = dv.clientHeight;
    var max = Math.max(0, dv.scrollHeight - viewH);
    var base = dv.getBoundingClientRect().top - dv.scrollTop;
    var clamp = function (v) { return Math.max(0, Math.min(max, Math.round(v))); };
    var off = vh * CINEMA_LANE_TOP, minTop = vh * CINEMA_LANE_MIN_TOP;

    var lanes = [];
    for (var n = 0; n < CINEMA_LANE_IDS.length; n++) {
        var grid = getEl(CINEMA_LANE_IDS[n]);
        var w = grid && grid.parentNode;
        if (!w || w.classList.contains('hidden') || w.style.display === 'none') continue;
        var r = w.getBoundingClientRect();
        if (!r.height) continue;
        lanes.push({ el: w, top: r.top - base, bottom: r.bottom - base });
    }

    // Посреди перехода композитора ленты сдвинуты transform'ом, а scrollTop
    // уже конечный: rect + scrollTop дал бы координаты со сдвигом. Его и вычитаем
    var shift = (dv._flipEl && typeof flipCurrentY === 'function' && isFlipInFlight(dv)) ? flipCurrentY(dv) : 0;
    if (shift) for (var q = 0; q < lanes.length; q++) { lanes[q].top -= shift; lanes[q].bottom -= shift; }

    var pages = [];
    var last = lanes.length - 1;
    for (var i = 0; i <= Math.max(0, last - 1) && lanes.length; i++) {
        var j = Math.min(i + 1, last);
        var s = clamp(lanes[i].top - off);
        if (lanes[j].bottom - lanes[i].top <= viewH + vh * CINEMA_LANE_SLACK) {
            // Пара влезает — по нижнему краю, если сверху от этого остаётся
            // меньше off: на ТВ пары подобраны почти в экран (styles.css, «пара
            // заполняет экран»), и с отступом off снизу торчала бы следующая
            // лента, а сверху над парой — хвост предыдущей. Лишние до
            // CINEMA_LANE_SLACK уходят за верхний край из отступа над заголовком
            s = clamp(Math.max(lanes[i].top - off, lanes[j].bottom - viewH));
        } else if (lanes[j].bottom > s + viewH) {
            // Не хватает чуть-чуть — опускаем страницу, пока верх пары не выше minTop
            if (lanes[j].bottom <= clamp(lanes[i].top - minTop) + viewH) s = clamp(lanes[j].bottom - viewH);
            else if (j === last) s = clamp(lanes[j].bottom - viewH);
        }
        pages.push({ from: i, to: j, top: s });
    }
    return { lanes: lanes, pages: pages, viewH: viewH };
}

/**
 * Куда прокрутить сцену, чтобы показать ленту wrap.
 * @param {string} [dir] 'down' | 'up' — откуда пришли (для средней ленты)
 */
function cinemaLaneScrollTarget(wrap, dv, dir) {
    var g = cinemaLaneGeometry(dv);
    var L = -1;
    for (var n = 0; n < g.lanes.length; n++) if (g.lanes[n].el === wrap) { L = n; break; }
    if (L === -1 || !g.pages.length) return scrollRestTop(dv);
    var cands = [];
    for (var p = 0; p < g.pages.length; p++) {
        if (g.pages[p].from <= L && L <= g.pages[p].to) cands.push(g.pages[p]);
    }
    if (!cands.length) return g.pages[g.pages.length - 1].top;
    if (cands.length === 1) return cands[0].top;
    // Стоим на одной из двух страниц ленты, и она там видна целиком — не двигаем
    var rest = scrollRestTop(dv), lane = g.lanes[L];
    for (var c = 0; c < cands.length; c++) {
        if (Math.abs(cands[c].top - rest) <= 4 && lane.top >= rest - 1 && lane.bottom <= rest + g.viewH + 1) return cands[c].top;
    }
    // cands[0] — страница, где лента нижняя, cands[1] — где верхняя
    return dir === 'up' ? cands[1].top : cands[0].top;
}

function cinemaVerticalStep(f, dir) {
    var lanes = getCinemaLanes();
    var li = -1;
    for (var i = 0; i < lanes.length; i++) if (lanes[i].items.indexOf(f) !== -1) { li = i; break; }
    if (li === -1) return false;
    if (dir === 'up' && li === 0) return false;           // выше кнопок — шапка разделов, общий путь
    var ti = dir === 'down' ? li + 1 : li - 1;
    if (ti >= lanes.length) return true;                  // ниже «Похожих» ничего нет

    var cur = window.AppState && AppState.currentDetailItem;
    if (cinemaNavMemo.item !== cur) cinemaNavMemo = { item: cur, last: {} };
    cinemaNavMemo.last[lanes[li].key] = f;

    var lane = lanes[ti], target = cinemaNavMemo.last[lane.key];
    if (lane.items.indexOf(target) === -1) target = null;
    if (!target && lane.key === 'actions') {
        var rb = getEl('catalog-resume-btn'), wb = getEl('catalog-watch-btn');
        target = lane.items.indexOf(rb) !== -1 ? rb : (lane.items.indexOf(wb) !== -1 ? wb : lane.items[0]);
    }
    if (!target && lane.key === 'catalog-detail-episodes') {
        for (var e = 0; e < lane.items.length && !target; e++) {
            if (lane.items[e].classList.contains('is-current')) target = lane.items[e];
        }
    }
    if (!target) {
        // Ближайшая по горизонтали — по положению покоя ленты, а не текущему
        var fr = f.getBoundingClientRect(), fx = fr.left + fr.width / 2;
        var grid = getEl(lane.key), dx = grid ? pendingScrollDeltaX(grid) : 0, best = Infinity;
        for (var k = 0; k < lane.items.length; k++) {
            var r = lane.items[k].getBoundingClientRect();
            var d = Math.abs(r.left - dx + r.width / 2 - fx);
            if (d < best) { best = d; target = lane.items[k]; }
        }
    }
    // К кнопкам — всегда в самый верх: сцена показывается целиком. Прокрутку
    // заводим ДО фокуса: иначе focusEl успевал поставить свой короткий твин
    // к нулю, а этот, увидев ту же цель, уже не запускался
    if (lane.key === 'actions' || lane.key === 'ratings') {
        var dv = getEl('detail-view');
        if (dv && scrollRestTop(dv) > 1) scrollCinemaTo(dv, 0, true);
    }
    focusEl(target, { direction: dir });
    return true;
}

/*
 * Колесо мыши на сцене — те же «страницы», что и у пульта.
 *
 * Нативная прокрутка #detail-view колесом ехала по пикселям и ни в чём не
 * совпадала с пультом, который переезжает между страницами лент одним твином
 * (CINEMA_SCROLL_S, CINEMA_SCROLL_EASE). Теперь один «мах» колеса — это шаг
 * на соседнюю остановку: верх сцены (0) или начало страницы лент
 * (cinemaLaneScrollTarget, те же числа, что считает навигация фокусом) — и
 * едет он тем же applyScroll. Фокус колесо не трогает: мышью фокус ставит
 * наведение, а не прокрутка.
 */
var CINEMA_WHEEL_STEP_PX = 40;       // сумма deltaY, с которой жест считается шагом
var CINEMA_WHEEL_IDLE_MS = 400;      // пауза, после которой накопленное сбрасывается
var cinemaWheelAccum = 0;
var cinemaWheelAt = 0;
var cinemaWheelLockUntil = 0;

/** Остановки прокрутки сцены по возрастанию: верх и начало каждой страницы лент */
function cinemaPageStops(dv) {
    var stops = [0];
    var pages = cinemaLaneGeometry(dv).pages;
    for (var n = 0; n < pages.length; n++) {
        if (stops.indexOf(pages[n].top) === -1) stops.push(pages[n].top);
    }
    stops.sort(function (a, b) { return a - b; });
    return stops;
}

/** Внутри цели есть своя вертикальная прокрутка — колесо принадлежит ей */
function hasOwnVerticalScroll(target, root) {
    for (var el = target; el && el !== root && el.nodeType === 1; el = el.parentNode) {
        if (el.scrollHeight <= el.clientHeight + 1) continue;
        var oy = getComputedStyle(el).overflowY;
        if (oy === 'auto' || oy === 'scroll') return true;
    }
    return false;
}

document.addEventListener('wheel', function (e) {
    if (e.defaultPrevented || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return;
    if (!isCinemaDetail() || currentScreen() !== 'detail') return;
    var dv = getEl('detail-view');
    if (!dv || !dv.contains(e.target)) return;

    var dy = e.deltaY || e.wheelDeltaY ||
        (e.wheelDelta ? -e.wheelDelta / 40 : 0) || e.detail || 0;
    var dx = e.deltaX || e.wheelDeltaX || 0;
    if (!dy || Math.abs(dx) > Math.abs(dy)) return;
    if (hasOwnVerticalScroll(e.target, dv)) return;

    // Страницу двигаем сами — нативной прокрутки под колесом быть не должно
    e.preventDefault();

    var now = Date.now();
    // Пауза или разворот — счёт с нуля, иначе докрутка назад сложилась бы со старым
    if (now - cinemaWheelAt > CINEMA_WHEEL_IDLE_MS || (cinemaWheelAccum > 0) !== (dy > 0)) cinemaWheelAccum = 0;
    cinemaWheelAt = now;
    cinemaWheelAccum += dy;
    if (Math.abs(cinemaWheelAccum) < CINEMA_WHEEL_STEP_PX) return;
    // Пока едет прежний шаг, новый не начинаем: инерция тачпада не должна
    // пролистывать несколько страниц за один жест
    if (now < cinemaWheelLockUntil) return;
    cinemaWheelAccum = 0;
    cinemaPageStep(dv, dy > 0);
}, { passive: false });

/** Шаг сцены на соседнюю остановку вниз или вверх — общий для колеса и свайпа */
function cinemaPageStep(dv, down) {
    var rest = scrollRestTop(dv), stops = cinemaPageStops(dv), to = null;
    if (down) {
        for (var i = 0; i < stops.length; i++) if (stops[i] > rest + 4) { to = stops[i]; break; }
    } else {
        for (var j = stops.length - 1; j >= 0; j--) if (stops[j] < rest - 4) { to = stops[j]; break; }
    }
    if (to === null) return false;
    cinemaWheelLockUntil = Date.now() + CINEMA_SCROLL_S * 1000 * 0.9;
    scrollCinemaTo(dv, to, true);
    return true;
}

/*
 * На странице — только её ленты (2026-11-18, просьба пользователя). Пары лент
 * заполняют экран не всегда ровно: «Похожие» крупнее актёров, а страницы
 * перекрываются по средней ленте, поэтому у «Актёры + коллекция» и «Серии +
 * актёры» снизу остаётся несколько --cu, и туда заглядывала следующая лента.
 * Ленты, что на странице видны не целиком, прячем (visibility, без анимации —
 * слабые ТВ): входящие — сразу, уходящие — по окончании переезда, когда
 * они уже за краем. На сцене (верх) видно всё.
 */
var cinemaLaneHideTimer = null;

function markCinemaPage(dv, top) {
    if (!dv) return;
    var g = cinemaLaneGeometry(dv);
    var tol = window.innerHeight * CINEMA_LANE_SLACK + 2;
    var hide = [];
    for (var i = 0; i < g.lanes.length; i++) {
        var l = g.lanes[i];
        var onPage = top <= 1 || (l.top >= top - tol && l.bottom <= top + g.viewH + 2);
        if (onPage) l.el.classList.remove('cinema-lane-off');
        else hide.push(l.el);
    }
    clearTimeout(cinemaLaneHideTimer);
    cinemaLaneHideTimer = hide.length ? setTimeout(function () {
        cinemaLaneHideTimer = null;
        for (var k = 0; k < hide.length; k++) hide[k].classList.add('cinema-lane-off');
    }, CINEMA_SCROLL_S * 1000) : null;
}

/** Новая карточка — все ленты снова видны (catalog.js, showCatalogDetail) */
function resetCinemaPage(dv) {
    clearTimeout(cinemaLaneHideTimer);
    cinemaLaneHideTimer = null;
    var off = dv ? dv.querySelectorAll('.cinema-lane-off') : [];
    for (var i = 0; i < off.length; i++) off[i].classList.remove('cinema-lane-off');
}
window.resetCinemaPage = resetCinemaPage;

/** Прокрутка сцены на страницу top: переезд и состав видимых лент вместе */
function scrollCinemaTo(dv, top, smooth) {
    if (Math.abs(scrollRestTop(dv) - top) > 4) applyScroll(dv, { scrollTop: top }, smooth, CINEMA_SCROLL_S, CINEMA_SCROLL_EASE);
    markCinemaPage(dv, top);
}

/*
 * Свайп вверх/вниз на телефоне боком — те же страницы, что у колеса и пульта.
 *
 * Нативную вертикальную прокрутку сцены там выключает CSS (touch-action:
 * pan-x у #detail-view, тот же медиазапрос CINEMA_SWIPE_MQ) — без
 * preventDefault в touchmove: неpassive-слушатель касаний на document тормозил
 * бы прокрутку на всех экранах. Горизонтальные ленты листаются пальцем как
 * раньше. Слушатели пассивные: жест разбираем по началу и концу касания.
 * Книжный телефон и планшеты не трогаем — там прокрутка своя, по пикселям.
 */
var CINEMA_SWIPE_MQ = '(orientation: landscape) and (max-height: 500px)';
var CINEMA_SWIPE_MIN_PX = 30;        // меньше — это тап или дрожание пальца
var cinemaSwipe = null;

function cinemaSwipeActive() {
    return !!(window.matchMedia && window.matchMedia(CINEMA_SWIPE_MQ).matches) &&
        isCinemaDetail() && currentScreen() === 'detail';
}

document.addEventListener('touchstart', function (e) {
    cinemaSwipe = null;
    if (!e.touches || e.touches.length !== 1 || !cinemaSwipeActive()) return;
    var dv = getEl('detail-view');
    if (!dv || !dv.contains(e.target) || hasOwnVerticalScroll(e.target, dv)) return;
    cinemaSwipe = { x: e.touches[0].clientX, y: e.touches[0].clientY };
}, { passive: true });

document.addEventListener('touchend', function (e) {
    var sw = cinemaSwipe;
    cinemaSwipe = null;
    if (!sw || !e.changedTouches || !e.changedTouches.length) return;
    var dx = e.changedTouches[0].clientX - sw.x, dy = e.changedTouches[0].clientY - sw.y;
    // Горизонтальный жест — это лента, не страница
    if (Math.abs(dy) < CINEMA_SWIPE_MIN_PX || Math.abs(dy) < Math.abs(dx)) return;
    if (Date.now() < cinemaWheelLockUntil) return;
    var dv = getEl('detail-view');
    // Палец вверх — страница ниже, как при прокрутке
    if (dv) cinemaPageStep(dv, dy < 0);
}, { passive: true });

document.addEventListener('touchcancel', function () { cinemaSwipe = null; }, { passive: true });

/*
 * Сетки карточек: колесо и свайп — по строкам, как стрелки пульта.
 *
 * Сетка категории (#catalog-grid), «Мои торренты» (#torrents-grid) и выдача
 * поиска TMDB (.global-search-grid) раньше ехали под колесом и пальцем по
 * пикселям: строки вставали где придётся, а фокус оставался на карточке,
 * ушедшей за экран. Теперь вертикальный жест — это шаг «вниз»/«вверх» через
 * ту же стратегию экрана (runScreenNavigation): фокус переходит в соседнюю
 * строку на ту же колонку, а прокрутку делает обычный focusEl. В каталоге
 * вместе с шагом идут те же догрузка и достройка чанков, что у пульта.
 *
 * Жест не уводит из сетки: вверх из первой строки — шапка или строка поиска,
 * туда ходит пульт; вниз из последней строки (кроме каталога, где «вниз»
 * догружает следующую страницу) — стратегия поставила бы фокус на последнюю
 * карточку, а жест должен листать, а не прыгать вбок.
 *
 * Нет фокуса в сетке (только открыли, фокус в шапке или строке поиска) —
 * первый шаг ставит его на карточку под указателем, иначе на первую строку,
 * что видна целиком.
 *
 * Пальцем: нативную вертикаль выключает CSS (touch-action: pan-x у сеток),
 * поэтому слушатели пассивные; длинный свайп проходит несколько строк — по
 * шагу на GRID_SWIPE_STEP_PX пути.
 */
var GRID_WHEEL_STEP_PX = 40;         // как у сцены и главной
var GRID_WHEEL_IDLE_MS = 400;
var GRID_SWIPE_STEP_PX = 70;
var GRID_SWIPE_AXIS_PX = 10;
var gridWheelAccum = 0;
var gridWheelAt = 0;
var gridGestureLockUntil = 0;
var gridSwipe = null;

/** Сетка, которой адресован жест: {grid, cards, cols, view, loadsMore} или null */
function gridGestureScope(target) {
    if (!target || !target.closest) return null;
    var sc = currentScreen(), grid = null, cards = null, cols = 0, view = null;
    if (sc === 'catalog') {
        if (isCatalogRowsMode()) return null;
        grid = getEl('catalog-grid');
        view = getEl('main-container');
        if (!grid || grid.style.display === 'none' || !view || !view.contains(target)) return null;
        return { grid: grid, cards: getCatalogGridCards(), cols: getColumns(), view: view, loadsMore: true };
    }
    if (sc === 'torrents') {
        grid = getEl('torrents-grid');
        view = getEl('main-container');
        if (!grid || !view || !view.contains(target)) return null;
        cards = getTorrentCards(); cols = getColumns();
    } else if (sc === 'search') {
        var cm = typeof window.getCurrentSearchMode === 'function' ? window.getCurrentSearchMode() : '';
        if (cm !== 'globalsearch') return null;
        view = getEl('search-results');
        grid = view && view.querySelector('.global-search-grid');
        if (!grid || !view.contains(target)) return null;
        cards = getSearchResults(); cols = getSearchGridColumns();
    } else {
        return null;
    }
    return { grid: grid, cards: cards, cols: cols, view: view, loadsMore: false };
}

/** Шаг жеста на строку вниз/вверх; true — шаг сделан */
function gridGestureStep(scope, down, target) {
    var cards = scope.cards;
    if (!cards.length || !(scope.cols > 0)) return false;
    var f = scope.grid.querySelector('.focused');
    var fi = f ? cards.indexOf(f) : -1;
    window.lastNavDirection = down ? 'down' : 'up';
    if (fi === -1) {
        var base = target.closest('.torrent-card, .global-search-card');
        if (base && cards.indexOf(base) === -1) base = null;
        if (!base) {
            var top = scope.view.getBoundingClientRect().top;
            for (var i = 0; i < cards.length && !base; i++) {
                var r = cards[i].getBoundingClientRect();
                if (r.height && r.top >= top - 1) base = cards[i];
            }
        }
        return focusEl(base || cards[0], { direction: down ? 'down' : 'up' });
    }
    if (scope.loadsMore) {
        // Каталог: номер элемента, а не позиция в DOM (чанки, см. isFirstRowGridCard)
        if (!down && isFirstRowGridCard(f)) return false;
    } else {
        if (!down && fi < scope.cols) return false;
        if (down && fi + scope.cols >= cards.length &&
            Math.floor(fi / scope.cols) === Math.floor((cards.length - 1) / scope.cols)) return false;
    }
    runScreenNavigation(down ? 'down' : 'up');
    return true;
}

document.addEventListener('wheel', function (e) {
    if (e.defaultPrevented || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return;
    var scope = gridGestureScope(e.target);
    if (!scope) return;

    var dy = e.deltaY || e.wheelDeltaY ||
        (e.wheelDelta ? -e.wheelDelta / 40 : 0) || e.detail || 0;
    var dx = e.deltaX || e.wheelDeltaX || 0;
    if (!dy || Math.abs(dx) > Math.abs(dy)) return;
    // Страницу двигает шаг фокуса — нативной прокрутки под колесом быть не должно
    e.preventDefault();

    var now = Date.now();
    if (now - gridWheelAt > GRID_WHEEL_IDLE_MS || (gridWheelAccum > 0) !== (dy > 0)) gridWheelAccum = 0;
    gridWheelAt = now;
    gridWheelAccum += dy;
    if (Math.abs(gridWheelAccum) < GRID_WHEEL_STEP_PX) return;
    // Инерция тачпада не должна пролистывать полкаталога за один жест
    if (now < gridGestureLockUntil) return;
    gridWheelAccum = 0;
    gridGestureLockUntil = now + NAV_STEP_BASE_MS;
    gridGestureStep(scope, dy > 0, e.target);
}, { passive: false });

document.addEventListener('touchstart', function (e) {
    gridSwipe = null;
    if (!e.touches || e.touches.length !== 1 || !gridGestureScope(e.target)) return;
    var t = e.touches[0];
    gridSwipe = { x: t.clientX, y: t.clientY, anchor: t.clientY, vertical: false, target: e.target };
}, { passive: true });

document.addEventListener('touchmove', function (e) {
    var sw = gridSwipe;
    if (!sw || !e.touches || e.touches.length !== 1) return;
    var t = e.touches[0];
    if (!sw.vertical) {
        var dx = t.clientX - sw.x, dy = t.clientY - sw.y;
        if (Math.abs(dx) < GRID_SWIPE_AXIS_PX && Math.abs(dy) < GRID_SWIPE_AXIS_PX) return;
        if (Math.abs(dx) > Math.abs(dy)) { gridSwipe = null; return; }
        sw.vertical = true;
        sw.anchor = t.clientY;      // порог не считаем за пройденный путь
    }
    var now = Date.now();
    if (now < gridGestureLockUntil) return;
    var travel = t.clientY - sw.anchor;
    if (Math.abs(travel) < GRID_SWIPE_STEP_PX) return;
    // Состав сетки мог смениться (догрузка) — берём его заново на каждом шаге
    var scope = gridGestureScope(sw.target);
    if (!scope) { gridSwipe = null; return; }
    sw.anchor = t.clientY;
    gridGestureLockUntil = now + NAV_STEP_BASE_MS;
    // Палец вверх — строка ниже, как при прокрутке
    gridGestureStep(scope, travel < 0, sw.target);
}, { passive: true });

document.addEventListener('touchend', function () { gridSwipe = null; }, { passive: true });
document.addEventListener('touchcancel', function () { gridSwipe = null; }, { passive: true });

/**
 * Плитка, на которую встаём, входя в ряд серий сверху.
 *
 * Раньше это всегда была первая плитка, и чтобы продолжить 40-ю серию,
 * весь ряд листали стрелкой. Теперь порядок такой:
 *  1. плитка, с которой в этот заход в карточку уже уходили (поднялись к
 *     актёрам и вернулись — оказываемся там же);
 *  2. серия, которую запустит «Продолжить» (её fileId лежит на кнопке,
 *     addProgressToDetail в torrents.js);
 *  3. первая плитка («Играть» без прогресса).
 * Память о плитке сбрасывает showDetail (torrents.js) на каждом открытии.
 */
function getDetailFileEntry(fi) {
    var list = getEl('files-list');
    var last = list && list._lastFocusedTile;
    if (last && fi.indexOf(last) !== -1) return last;
    var btn = getEl('detail-progress-btn');
    var fileId = btn && btn.dataset.fileId;
    if (fileId) {
        for (var i = 0; i < fi.length; i++) {
            if (fi[i].dataset.fileId === fileId && (!btn.dataset.hash || fi[i].dataset.hash === btn.dataset.hash)) return fi[i];
        }
    }
    return fi[0];
}

function getConfigMenuItems() {
    var ids = ['torrserver-tab', 'torrents-tab', 'player-tab', 'appearance-tab', 'account-tab', 'sync-tab', 'extensions-tab', 'other-tab', 'device-tab'];
    var visibleItems = [];
    for (var i = 0; i < ids.length; i++) {
        var element = getEl(ids[i]);
        if (VISIBLE(element)) visibleItems.push(element);
    }
    return visibleItems;
}

function getConfigItems() {
    var ids = ['torrserver-url', 'auth-checkbox', 'auth-login', 'auth-password', 'jacred-url', 'jacred-apikey', '.settings-btn', 'sync-clients-btn', 'speedtest-btn', 'auto-fullscreen', 'hide-clock', 'add-to-db', 'multi-channel-audio'];
    var visibleItems = [];
    for (var i = 0; i < ids.length; i++) {
        var element = getEl(ids[i]);
        if (VISIBLE(element)) visibleItems.push(element);
    }
    var settingsButtons = document.querySelectorAll('.settings-btn');
    for (var j = 0; j < settingsButtons.length; j++) {
        if (VISIBLE(settingsButtons[j])) visibleItems.push(settingsButtons[j]);
    }
    return visibleItems;
}

function getConfigContentItems(tabId) {
    var tabContentId = tabId + '-content';
    var tabContent = getEl(tabContentId);
    if (!tabContent) return [];
    // Один запрос — порядок документа, то есть тот, в котором элементы видны на
    // экране. Раньше шли сначала все поля, потом все кнопки: кнопка внутри списка
    // переключателей (встроенный TorrServer) оказывалась в самом конце, и «вниз»
    // её перепрыгивало
    var visibleItems = [];
    var elements = tabContent.querySelectorAll('input:not([type="hidden"]), button, select, textarea');
    for (var j = 0; j < elements.length; j++) {
        if (VISIBLE(elements[j])) visibleItems.push(elements[j]);
    }
    return visibleItems;
}

// ==================== СТРАТЕГИИ ЭКРАНОВ ====================
/* ============ ШАПКА РАЗДЕЛОВ ПОВЕРХ КАРТОЧКИ ============
 *
 * Показывается по «вверх» из верхней строки карточки, прячется по «вниз» и по
 * «назад». В обычном состоянии карточка выглядит ровно как раньше — полоса
 * лежит вне потока (styles.css: #home-topbar.detail-topbar) и ничего не двигает.
 *
 * Сюда же запоминаем, откуда пришли: вернуть фокус на ту же кнопку — это
 * разница между «шапка мелькнула» и «шапка сбила меня с места».
 */
var detailTopbarReturn = null;

function detailTopbarAvailable() {
    return !!(window.DetailTopbar && typeof DetailTopbar.show === 'function');
}

/**
 * Фокус внутри карточки — тем же способом, что и в шапке: пересобрать список
 * и уйти через setFocus, а не focusEl. Иначе currentFocusIndex остаётся от
 * кнопки шапки, и первое же нажатие после её закрытия прыгает не туда.
 */
function focusDetailEl(target) {
    if (!target) return false;
    updateFocusableElements();
    var idx = (focusableElements && focusableElements.indexOf) ? focusableElements.indexOf(target) : -1;
    if (idx !== -1) { setFocus(idx); return true; }
    return focusEl(target);
}

function revealDetailTopbar(from) {
    if (!detailTopbarAvailable()) return false;
    if (!DetailTopbar.show()) return false;

    // Куда встать, решает сама шапка — там же, где это решает главная
    var target = DetailTopbar.preferred();
    if (!target) { DetailTopbar.hide(); return false; }

    detailTopbarReturn = from || null;
    invalidateFocusCache();
    DetailTopbar.focus(target);
    return true;
}

function hideDetailTopbar(restoreFocus) {
    if (!detailTopbarAvailable() || !DetailTopbar.isShown()) return false;
    DetailTopbar.hide();
    invalidateFocusCache();

    if (restoreFocus) {
        var back = detailTopbarReturn;
        if (back && back.isConnected && back.offsetParent !== null) focusDetailEl(back);
        else if (ScreenStrategies.detail) ScreenStrategies.detail.ensureFocus(true);
    }
    detailTopbarReturn = null;
    return true;
}

var ScreenStrategies = {
    torrents: {
        getItems: getTorrentCards,
        ensureFocus: function (force) {
            if (force === undefined) force = false;
            if (currentScreen() !== 'torrents') return false;
            if (window.AppState && AppState.restoringFocus) return false;
            var f = document.querySelector('.focused');
            if (!force && belongsToScreen(f, 'torrents')) return true;
            var c = getTorrentCards(), t = getTorrentTabs(), h = getTorrentHeader();
            if (!c.length) {
                // Если список торрентов уже загружался и он пустой,
                // не нужно бесконечно вызывать refreshTorrents()
                if (
                    window.AppState &&
                    AppState.torrentsLoaded &&
                    (!AppState.torrents || AppState.torrents.length === 0)
                ) {
                    return focusEl(t[0] || h[0]);
                }

                // Если список торрентов уже загружается, не запускаем новую загрузку
                if (window.AppState && AppState.torrentsLoading) {
                    return false;
                }
                return window.refreshTorrents().then(function () {
                    c = getTorrentCards();
                    var tc = null;
                    var sh = (window.AppState && window.AppState.currentDetailItem && window.AppState.currentDetailItem.hash)
                        ? window.AppState.currentDetailItem.hash.toLowerCase()
                        : null;

                    if (sh) {
                        for (var i = 0; i < c.length; i++) {
                            if (c[i].dataset.hash && c[i].dataset.hash.toLowerCase() === sh) {
                                tc = c[i];
                                break;
                            }
                        }
                    }

                    if (!tc && typeof window.lastSelectedTorrentHash !== 'undefined' && window.lastSelectedTorrentHash) {
                        for (var i = 0; i < c.length; i++) {
                            if (c[i].dataset.hash && c[i].dataset.hash.toLowerCase() === window.lastSelectedTorrentHash.toLowerCase()) {
                                tc = c[i];
                                break;
                            }
                        }
                    }

                    if (!tc && typeof window.lastSelectedTorrentIndex === 'number' && window.lastSelectedTorrentIndex >= 0) {
                        var si = window.lastSelectedTorrentIndex;
                        if (si < c.length) tc = c[si];
                    }

                    if (!tc) tc = c[0];

                    if (window.AppState && window.AppState.currentDetailItem) window.AppState.currentDetailItem = null;
                    if (window.lastSelectedTorrentHash) window.lastSelectedTorrentHash = null;
                    if (typeof window.lastSelectedTorrentIndex !== 'undefined') window.lastSelectedTorrentIndex = 0;

                    return focusEl(tc || t[0] || h[0]);
                });
            } else {
                var tc = null;
                var sh = (window.AppState && window.AppState.currentDetailItem && window.AppState.currentDetailItem.hash) ? window.AppState.currentDetailItem.hash.toLowerCase() : null;
                if (sh) for (var i = 0; i < c.length; i++) if (c[i].dataset.hash && c[i].dataset.hash.toLowerCase() === sh) { tc = c[i]; break; }
                if (!tc && typeof window.lastSelectedTorrentHash !== 'undefined' && window.lastSelectedTorrentHash)
                    for (var i = 0; i < c.length; i++) if (c[i].dataset.hash && c[i].dataset.hash.toLowerCase() === window.lastSelectedTorrentHash.toLowerCase()) { tc = c[i]; break; }
                if (!tc && typeof window.lastSelectedTorrentIndex === 'number' && window.lastSelectedTorrentIndex >= 0) {
                    var si = window.lastSelectedTorrentIndex; if (si < c.length) tc = c[si];
                }
                if (!tc) tc = c[0];
                if (window.AppState && window.AppState.currentDetailItem) window.AppState.currentDetailItem = null;
                if (window.lastSelectedTorrentHash) window.lastSelectedTorrentHash = null;
                if (typeof window.lastSelectedTorrentIndex !== 'undefined') window.lastSelectedTorrentIndex = 0;
                return focusEl(tc);
            }
            return focusEl(t[0] || h[0]);
        },
        handleNavigation: function (dir) {
            var f = (belongsToScreen(document.querySelector('.focused'), 'torrents') ? document.querySelector('.focused') : null);
            var c = getTorrentCards(), h = getTorrentHeader(), t = getTorrentTabs(), cols = getColumns();
            if (!f) return this.ensureFocus(true);
            var ci = -1, hi = -1, ti = -1;
            for (var i = 0; i < c.length; i++) if (f === c[i]) { ci = i; break; }
            for (var i = 0; i < h.length; i++) if (f === h[i]) { hi = i; break; }
            for (var i = 0; i < t.length; i++) if (f === t[i]) { ti = i; break; }
            if (ci !== -1) {
                var row = Math.floor(ci / cols);
                if (dir === 'left') return focusEl(c[Math.max(0, ci - 1)] || f);
                if (dir === 'right') return focusEl(c[Math.min(c.length - 1, ci + 1)] || f);
                if (dir === 'up') { if (row === 0) return focusEl(t[0] || h[0] || f); return focusEl(c[Math.max(0, ci - cols)] || f); }
                if (dir === 'down') return focusEl(c[Math.min(c.length - 1, ci + cols)] || f);
                return true;
            }
            if (ti !== -1) {
                if (dir === 'left') return focusEl(t[Math.max(0, ti - 1)] || f);
                if (dir === 'right') return focusEl(t[Math.min(t.length - 1, ti + 1)] || f);
                if (dir === 'down') return focusEl(c[0] || f);
                if (dir === 'up') return focusEl(h[Math.min(ti, h.length - 1)] || h[0] || f);
                return true;
            }
            if (hi !== -1) {
                if (dir === 'left') return focusEl(h[Math.max(0, hi - 1)] || f);
                if (dir === 'right') return focusEl(h[Math.min(h.length - 1, hi + 1)] || f);
                if (dir === 'down') return focusEl((f.id === 'settings-btn' ? t[0] : t[1]) || t[0] || c[0] || f);
                return true;
            }
            return false;
        },
        onOk: function (f) {
            if (!belongsToScreen(f, 'torrents')) return this.ensureFocus(true);
            if (f.id === 'search-query' || f.id === 'search-btn' || f.id === 'tab-search') return openSearchScreen(true);
            if (f.id === 'tab-catalog') { clickEl(f); return true; }
            clickEl(f);
            return true;
        }
    },

    catalog: {
        getItems: function () {
            return getCatalogGridCards();
        },
        ensureFocus: function (force) {
            if (force === undefined) force = false;
            if (currentScreen() !== 'catalog') return false;

            // ★ Новый вид: ряды-карусели
            if (isCatalogRowsMode()) {
                var fr = document.querySelector('.focused');
                if (!force && fr && belongsToScreen(fr, 'catalog')) return true;
                var rows = getCatalogRows();
                if (!rows.length) return false;
                return focusRowCard(0, 0, rows);
            }

            // Старый вид: сетка (без изменений)
            var f = document.querySelector('.focused');
            if (!force && f && belongsToScreen(f, 'catalog')) return true;
            var c = getCatalogGridCards();
            if (!c.length) return false;
            var si = localStorage.getItem('lastCatalogCardIndex'), tc = null;
            if (si !== null) {
                var sn = parseInt(si, 10);
                if (Number.isFinite(sn)) {
                    for (var j = 0; j < c.length; j++) {
                        var cn = parseInt(c[j].dataset.numIndex || '-1', 10);
                        if (Number.isFinite(cn) && cn === sn) { tc = c[j]; break; }
                    }
                    if (!tc && sn >= 0 && sn < c.length) tc = c[sn];
                }
            }
            if (!tc) tc = c[0];
            return focusEl(tc);
        },
        handleNavigation: function (dir) {
            // ★ Новый вид: ряды-карусели
            if (isCatalogRowsMode()) {
                return handleRowsNavigation(dir);
            }

            // Старый вид: сетка. Списки берём из кэша по поколению DOM
            // (getCatalogGridCards), а .focused ищем один раз, а не дважды
            // подряд, как было: оба запроса шли по всему документу на каждое
            // нажатие стрелки.
            var focused = document.querySelector('.focused');
            var f = belongsToScreen(focused, 'catalog') ? focused : null;
            var c = getCatalogGridCards();
            var h = getTorrentHeader(), t = getTorrentTabs(), cols = getColumns();
            if (!f) return this.ensureFocus(true);
            var ci = -1, hi = -1, ti = -1;
            for (var i = 0; i < c.length; i++) if (f === c[i]) { ci = i; break; }
            for (var i = 0; i < h.length; i++) if (f === h[i]) { hi = i; break; }
            for (var i = 0; i < t.length; i++) if (f === t[i]) { ti = i; break; }
            if (ci !== -1) {
                var row = Math.floor(ci / cols);
                // Влево/вправо идут по списку СКВОЗЬ границы строк: с последней
                // карточки ряда «вправо» переводит на первую карточку следующего,
                // с первой «влево» — на последнюю предыдущего. Раньше проверка
                // ci % cols держала фокус внутри строки, и на краю нажатие
                // просто пропадало.
                if (dir === 'left') { if (ci > 0) return focusEl(c[ci - 1] || f); return true; }
                if (dir === 'right') {
                    if (ci < c.length - 1) {
                        var nextCard = c[ci + 1] || f;
                        var movedRight = focusEl(nextCard);
                        if (typeof window.prefetchCatalogIfNearEnd === 'function') {
                            window.prefetchCatalogIfNearEnd(nextCard, cols);
                        }
                        if (typeof window.prefetchChunkAhead === 'function') {
                            window.prefetchChunkAhead(nextCard, cols);
                        }
                        return movedRight;
                    }
                    // Уперлись в конец загруженного — догружаем, как по «вниз»
                    if (c.length < catalogState.totalItems && !catalogState.isLoadingMore) {
                        window.loadMoreCatalogItems().then(function () {
                            setTimeout(function () {
                                var nc = getCatalogGridCards();
                                if (nc.length > ci + 1) focusEl(nc[ci + 1]);
                            }, 50);
                        });
                    }
                    return true;
                }
                if (dir === 'up') {
                    if (row === 0) return focusEl(t[0] || h[0] || f);
                    var upCard = c[Math.max(0, ci - cols)] || f;
                    var movedUp = focusEl(upCard);
                    // Соседний чанк достраиваем заранее, в паузе между нажатиями:
                    // иначе фокус приходит в недостроенный, и его остаток
                    // вставляется разом прямо в кадре нажатия
                    if (typeof window.prefetchChunkAhead === 'function') {
                        window.prefetchChunkAhead(upCard, cols);
                    }
                    return movedUp;
                }
                if (dir === 'down') {
                    if (ci + cols < c.length) {
                        var downCard = c[Math.min(c.length - 1, ci + cols)] || f;
                        var moved = focusEl(downCard);
                        // Догрузку запускаем ЗАРАНЕЕ — как только до конца
                        // загруженного осталось два ряда. Прежде она начиналась
                        // только на последнем ряду: нажатие «вниз» упиралось,
                        // ждало ответа сервера, и лишь потом появлялись карточки,
                        // а постеры — ещё позже.
                        if (typeof window.prefetchCatalogIfNearEnd === 'function') {
                            window.prefetchCatalogIfNearEnd(downCard, cols);
                        }
                        if (typeof window.prefetchChunkAhead === 'function') {
                            window.prefetchChunkAhead(downCard, cols);
                        }
                        return moved;
                    }
                    else if (c.length < catalogState.totalItems && !catalogState.isLoadingMore) {
                        window.loadMoreCatalogItems().then(function () {
                            setTimeout(function () {
                                // appendCatalogItems уже позвал invalidateFocusCache(),
                                // поэтому кэш здесь гарантированно пересобран
                                var nc = getCatalogGridCards();
                                var tix = Math.min(ci + cols, nc.length - 1);
                                if (tix >= 0 && tix < nc.length && nc[tix]) focusEl(nc[tix]);
                            }, 50);
                        });
                        return true;
                    }
                    return true;
                }
                return true;
            }
            if (ti !== -1) {
                if (dir === 'left') return focusEl(t[Math.max(0, ti - 1)] || f);
                if (dir === 'right') return focusEl(t[Math.min(t.length - 1, ti + 1)] || f);
                if (dir === 'down') return focusEl(c[0] || f);
                if (dir === 'up') return focusEl(h[Math.min(ti, h.length - 1)] || h[0] || f);
                return true;
            }
            if (hi !== -1) {
                if (dir === 'left') return focusEl(h[Math.max(0, hi - 1)] || f);
                if (dir === 'right') return focusEl(h[Math.min(h.length - 1, hi + 1)] || f);
                if (dir === 'down') return focusEl((f.id === 'settings-btn' ? t[0] : t[1]) || t[0] || c[0] || f);
                return true;
            }
            return false;
        },
        onOk: function (f) {
            if (!belongsToScreen(f, 'catalog')) return this.ensureFocus(true);
            clickEl(f);
            return true;
        }
    },

    search: {
        getItems: function () {
            var t = getSearchTop(), fl = getSearchFilters(), r = getSearchResults();
            return t.concat(fl).concat(r);
        },
        ensureFocus: function (force, preferInput) {
            if (force === undefined) force = false;
            if (preferInput === undefined) preferInput = true;
            if (currentScreen() !== 'search') return false;
            var f = document.querySelector('.focused');
            if (!force && belongsToScreen(f, 'search')) return true;
            var t = getSearchTop(), fl = getSearchFilters(), r = getSearchResults(), q = getEl('search-query');
            var panel = getEl('search-filters-panel');
            if (panel && panel.classList.contains('active')) {
                var firstItem = panel.querySelector('.filter-item:not(.hidden), .filter-value-item');
                if (firstItem) return focusEl(firstItem);
            }
            return focusEl((preferInput && q) ? q : (t[0] || fl[0] || r[0] || q));
        },
        handleNavigation: function (dir) {
            var cm = typeof window.getCurrentSearchMode === 'function' ? window.getCurrentSearchMode() : 'torrentsearch';
            var f = belongsToScreen(document.querySelector('.focused'), 'search') ? document.querySelector('.focused') : null;
            var q = getEl('search-query'), t = getSearchTop(), fl = getSearchFilters(), r = getSearchResults();
            var panel = getEl('search-filters-panel');
            var isInFilterPanel = panel && panel.classList.contains('active');
            if (isInFilterPanel) {
                return handleFilterPanelNavigation(dir, f);
            }
            var tWQ = [], vb = null;
            for (var i = 0; i < t.length; i++) {
                if (!t[i] || t[i].id === 'search-query') continue;
                if (t[i].id === 'voice-search-btn') { vb = t[i]; continue; }
                tWQ.push(t[i]);
            }
            var te = tWQ[0] || fl[0] || r[0] || q;
            if (!f) return this.ensureFocus(true, false);
            if (document.activeElement === q && ['left', 'right', 'up', 'down'].indexOf(dir) !== -1) {
                blurEditor();
                // Влево из строки — к микрофону, остальное — как раньше
                return focusEl(dir === 'left' && vb ? vb : te);
            }
            var ti = -1, fi = -1, ri = -1;
            for (var i = 0; i < t.length; i++) if (f === t[i]) { ti = i; break; }
            for (var i = 0; i < fl.length; i++) if (f === fl[i]) { fi = i; break; }
            for (var i = 0; i < r.length; i++) if (f === r[i]) { ri = i; break; }
            if (cm === 'torrentsearch') {
                if (ti !== -1) {
                    if (dir === 'left') return focusEl(t[Math.max(0, ti - 1)] || f);
                    if (dir === 'right') return focusEl(t[Math.min(t.length - 1, ti + 1)] || f);
                    if (dir === 'down') return focusEl(r[Math.min(r.length - 1, ri + 1)] || f, { direction: 'down' });
                    if (dir === 'up') return true;
                    return true;
                }
                if (fi !== -1) {
                    if (dir === 'left') return focusEl(fl[Math.max(0, fi - 1)] || f);
                    if (dir === 'right') {
                        if (f && f.id === 'filter-toggle') { openFilterPanelAndFocus(); return true; }
                        return focusEl(fl[Math.min(fl.length - 1, fi + 1)] || f);
                    }
                    if (dir === 'up') { return focusEl(q); }
                    if (dir === 'down') { if (r.length > 0) { return focusEl(r[0], { direction: 'down' }); } return true; }
                    return true;
                }
                if (ri !== -1) {
                    if (dir === 'up') {
                        if (ri === 0) { return focusEl(q); }
                        return focusEl(r[Math.max(0, ri - 1)] || f, { direction: 'up' });
                    }
                    if (dir === 'down') {
                        return focusEl(r[Math.min(r.length - 1, ri + 1)] || f, { direction: 'down' });
                    }
                    if (dir === 'left') { openFilterPanelAndFocus(); return true; }
                    if (dir === 'right') {
                        if (f && (f.classList.contains('search-result-item') || f.classList.contains('global-search-card'))) {
                            var pb = f.querySelector('.search-result-play');
                            var m = pb ? pb.dataset.magnet : null;
                            var h = pb ? pb.dataset.hash : null;
                            // Берём результат напрямую из filteredResults по индексу,
                            // вместо парсинга data-result, которого нет в DOM
                            var idx = pb ? parseInt(pb.dataset.index, 10) : -1;
                            var sr = (!isNaN(idx) && idx >= 0 && idx < filteredResults.length) ? filteredResults[idx] : null;
                            if (m && typeof window.addTorrentSearchToServer === 'function') window.addTorrentSearchToServer(m, h, sr).then(function (ok) {
                                // null — сервер недоступен или отказал (сообщение уже показано)
                                if (!ok) return;
                                var oh = pb.innerHTML; pb.style.display = 'block'; pb.innerHTML = '✓';
                                setTimeout(function () { pb.style.display = 'none'; pb.innerHTML = oh; }, 2000);
                            }).catch(function (e) { console.error('Ошибка добавления торрента:', e); });
                        }
                        return true;
                    }
                    return true;
                }
                return false;
            }
            else if (cm === 'globalsearch') {
                if (ti !== -1) {
                    if (dir === 'left') return focusEl(t[Math.max(0, ti - 1)] || f);
                    if (dir === 'right') return focusEl(t[Math.min(t.length - 1, ti + 1)] || f);
                    if (dir === 'down') { if (r.length > 0) return focusEl(r[0]); return true; }
                    if (dir === 'up') return true;
                    return true;
                }
                if (fi !== -1) {
                    if (dir === 'left') return focusEl(fl[Math.max(0, fi - 1)] || f);
                    if (dir === 'right') {
                        if (f && f.id === 'filter-toggle') { openFilterPanelAndFocus(); return true; }
                        return focusEl(fl[Math.min(fl.length - 1, fi + 1)] || f);
                    }
                    if (dir === 'up') { return focusEl(q); }
                    if (dir === 'down') { if (r.length > 0) return focusEl(r[0]); return true; }
                    return true;
                }
                if (ri !== -1) {
                    var cols = getSearchGridColumns(), row = Math.floor(ri / cols);
                    if (dir === 'left') return focusEl(r[Math.max(0, ri - 1)] || f);
                    if (dir === 'right') return focusEl(r[Math.min(r.length - 1, ri + 1)] || f);
                    if (dir === 'up') { if (row === 0) return focusEl(q); return focusEl(r[Math.max(0, ri - cols)] || f); }
                    if (dir === 'down') return focusEl(r[Math.min(r.length - 1, ri + cols)] || f);
                    return true;
                }
                return false;
            }
            return false;
        },
        // ✅ onOk НА ВЕРХНЕМ УРОВНЕ стратегии search
        onOk: function (f) {
            if (!belongsToScreen(f, 'search')) return this.ensureFocus(true, true);
            var panel = getEl('search-filters-panel');
            if (panel && panel.classList.contains('active')) {
                if (f.classList.contains('filter-item')) {
                    var clickedFilterId = f.dataset.filter; // запоминаем какой фильтр открыли
                    f.click();
                    // ★ После click() DOM меняется — ждём и фокусируемся на текущем значении
                    setTimeout(function () {
                        invalidateFocusCache();
                        updateFocusableElements();
                        var valuesScreen = panel.querySelector('.filter-values-screen');
                        if (valuesScreen && valuesScreen.style.display !== 'none') {
                            var valuesList = panel.querySelector('#filter-values-list');
                            var selectedItem = valuesList ? valuesList.querySelector('.filter-value-item.selected') : null;
                            if (selectedItem && VISIBLE(selectedItem)) {
                                focusEl(selectedItem);
                            } else if (valuesList) {
                                var firstItem = valuesList.querySelector('.filter-value-item');
                                if (firstItem) focusEl(firstItem);
                            }
                        }
                    }, 50);
                    return true;
                }
                if (f.classList.contains('filter-value-item')) {
                    f.click();
                    // setTimeout(function () {
                    //     invalidateFocusCache();
                    //     updateFocusableElements();
                    //     var mainScreen = panel.querySelector('.filter-main-screen');
                    //     if (mainScreen && mainScreen.style.display !== 'none') {
                    //         var items = panel.querySelectorAll('.filter-item');
                    //         for (var i = 0; i < items.length; i++) {
                    //             if (VISIBLE(items[i])) { focusEl(items[i]); break; }
                    //         }
                    //     }
                    // }, 50);
                    return true;
                }
                if (f.id === 'filter-back-btn') {
                    f.click();
                    setTimeout(function () {
                        invalidateFocusCache();
                        updateFocusableElements();
                        var firstItem = panel.querySelector('.filter-item:not(.hidden)');
                        if (firstItem) focusEl(firstItem);
                    }, 50);
                    return true;
                }
                if (f.id === 'filter-close-btn') {
                    closeFilterPanel();
                    return true;
                }
                if (f.id === 'reset-filters') {
                    f.click();
                    setTimeout(function () {
                        invalidateFocusCache();
                        updateFocusableElements();
                        var firstItem = panel.querySelector('.filter-item:not(.hidden)');
                        if (firstItem) focusEl(firstItem);
                    }, 50);
                    return true;
                }
            }
            if (f.id === 'search-query') { focusEl(f, { nativeFocus: true }); try { f.click(); } catch (e) { } try { f.focus(); } catch (e) { } placeSearchCaretAtEnd(f); return true; }
            if (f.id === 'filter-toggle') {
                var p = getEl('search-filters-panel');
                if (p && !p.classList.contains('active')) { openFilterPanelAndFocus(); return true; }
                else { closeFilterPanel(); return true; }
            }
            if (f.tagName === 'SELECT' || f.id === 'filter-year') return openNativeSearchControl(f);
            clickEl(f);
            return true;
        }
    },
    detail: {
        getItems: getDetailItems,
        ensureFocus: function (force) {
            if (force === undefined) force = false;
            if (currentScreen() !== 'detail') return false;
            var f = document.querySelector('.focused');
            if (!force && belongsToScreen(f, 'detail')) return true;

            // ИСПРАВЛЕНО: используем прямой вызов getDetailItems() вместо this.getItems()
            var items = getDetailItems();
            // Оценки стоят над кнопками действий — первыми в разметке, но
            // карточка открывается фокусом на кнопках, как раньше
            for (var fi0 = 0; fi0 < items.length; fi0++) {
                if (!items[fi0].classList.contains('catalog-user-rating-btn')) return focusEl(items[fi0]);
            }
            return focusEl(items[0]); // || getEl('back-from-detail'));
        },
        handleNavigation: function (dir) {
            if (detailLaneStep(dir)) return true;
            var items = getDetailItems(), f = (belongsToScreen(document.querySelector('.focused'), 'detail') ? document.querySelector('.focused') : null);
            if (!f) return this.ensureFocus(true);

            // Шапка разделов поверх карточки: своя строка, свои правила.
            // Разбираем её до общего поиска по items — она в них есть, но
            // ходить по ней надо как по строке, а не как по списку карточки.
            if (f.classList.contains('home-nav-btn')) {
                if (!detailTopbarAvailable()) return this.ensureFocus(true);
                var nav = DetailTopbar.buttons();
                var ni = nav.indexOf(f);
                if (ni === -1) return this.ensureFocus(true);
                // Упор в край не оставляет фокус висеть: перефокусируем ту же
                // кнопку, как это делает главная (handleHomeNavigation)
                window.lastNavDirection = dir;
                if (dir === 'left') { DetailTopbar.focus(nav[Math.max(0, ni - 1)]); return true; }
                if (dir === 'right') { DetailTopbar.focus(nav[Math.min(nav.length - 1, ni + 1)]); return true; }
                if (dir === 'down') { hideDetailTopbar(true); return true; }
                return true;   // «вверх» из шапки идти некуда
            }
            if ((dir === 'up' || dir === 'down') && isCinemaDetail() && cinemaVerticalStep(f, dir)) return true;
            var idx = -1; for (var i = 0; i < items.length; i++) if (f === items[i]) { idx = i; break; }
            if (idx === -1) return this.ensureFocus(true);
            var tl = [], ac = [], rc = [], fi = [];
            for (var i = 0; i < items.length; i++) {
                var e = items[i];
                if (e.classList.contains('catalog-trailer-play') || e.classList.contains('catalog-trailer-link') || e.classList.contains('catalog-trailer-card-item')) tl.push(e);
                if (e.classList.contains('catalog-actor-card')) ac.push(e);
                if (e.classList.contains('catalog-recommendation-card')) rc.push(e);
                if (e.classList && e.classList.contains('file-item')) fi.push(e);
            }
            var wb = getEl('catalog-watch-btn'), bb = getEl('back-from-detail'); var ovw = getEl('catalog-toggle-overview-btn'); var rut = getEl('catalog-trailer-btn');
            var isT = f.classList.contains('catalog-trailer-play') || f.classList.contains('catalog-trailer-link') || f.classList.contains('catalog-trailer-card-item');
            var isA = f.classList.contains('catalog-actor-card'), isR = f.classList.contains('catalog-recommendation-card');
            var isW = f.id === 'catalog-watch-btn', isOv = f.id === 'catalog-toggle-overview-btn', isB = f.id === 'back-from-detail', isF = f.classList && f.classList.contains('file-item');
            var isRut = f.id === 'catalog-trailer-btn';
            var ti = -1, ai = -1, ri = -1, fii = -1;
            for (var i = 0; i < tl.length; i++) if (f === tl[i]) { ti = i; break; }
            for (var i = 0; i < ac.length; i++) if (f === ac[i]) { ai = i; break; }
            for (var i = 0; i < rc.length; i++) if (f === rc[i]) { ri = i; break; }
            for (var i = 0; i < fi.length; i++) if (f === fi[i]) { fii = i; break; }

            if (isF && fii !== -1) {
                if (dir === 'left') { if (fii > 0) { focusEl(fi[fii - 1], { direction: 'left' }); } return true; }
                if (dir === 'right') { if (fii < fi.length - 1) { focusEl(fi[fii + 1], { direction: 'right' }); } return true; }
                if (dir === 'up') { if (ac.length > 0) { focusEl(ac[Math.min(fii, ac.length - 1)], { direction: 'up' }); return true; } var prevItems = []; for (var k = idx - 1; k >= 0; k--) { if (!items[k].classList || !items[k].classList.contains('file-item')) { prevItems.push(items[k]); } } if (prevItems.length > 0) focusEl(prevItems[0], { direction: 'up' }); return true; }
                if (dir === 'down') return true;
                return true;
            }
            if (isT && ti !== -1) {
                if (dir === 'left') return focusEl(tl[Math.max(0, ti - 1)] || f, { direction: 'left' });
                if (dir === 'right') return focusEl(tl[Math.min(tl.length - 1, ti + 1)] || f, { direction: 'right' });
                if (dir === 'up') { if (wb && wb.offsetParent !== null) { focusEl(wb, { direction: 'up' }); return true; } return focusEl(items[Math.max(0, idx - 1)] || f, { direction: 'up' }); }
                if (dir === 'down') { if (ac.length > 0) { focusEl(ac[0], { direction: 'down' }); return true; } else if (rc.length > 0) { focusEl(rc[0], { direction: 'down' }); return true; } else if (fi.length > 0) { focusEl(getDetailFileEntry(fi), { direction: 'down' }); return true; } return true; }
                return true;
            }
            if (isA && ai !== -1) {
                if (dir === 'left') return focusEl(ac[Math.max(0, ai - 1)] || f, { direction: 'left' });
                if (dir === 'right') return focusEl(ac[Math.min(ac.length - 1, ai + 1)] || f, { direction: 'right' });
                if (dir === 'up') { if (tl.length > 0) { focusEl(tl[tl.length - 1], { direction: 'up' }); return true; } else if (wb && wb.offsetParent !== null) { focusEl(wb, { direction: 'up' }); return true; } var pgb = getEl('detail-progress-btn'); if (pgb && pgb.offsetParent !== null) { focusEl(pgb, { direction: 'up' }); return true; } return focusEl(items[Math.max(0, idx - 1)] || f, { direction: 'up' }); }
                if (dir === 'down') { if (rc.length > 0) { var t = ai < rc.length ? ai : rc.length - 1; focusEl(rc[t], { direction: 'down' }); return true; } else if (fi.length > 0) { focusEl(getDetailFileEntry(fi), { direction: 'down' }); return true; } return true; }
                return true;
            }
            if (isR && ri !== -1) {
                if (dir === 'left') return focusEl(rc[Math.max(0, ri - 1)] || f, { direction: 'left' });
                if (dir === 'right') return focusEl(rc[Math.min(rc.length - 1, ri + 1)] || f, { direction: 'right' });
                if (dir === 'up') { if (ac.length > 0) { var t = ri < ac.length ? ri : ac.length - 1; focusEl(ac[t], { direction: 'up' }); return true; } else if (tl.length > 0) { var t = ri < tl.length ? ri : tl.length - 1; focusEl(tl[t], { direction: 'up' }); return true; } else if (wb && wb.offsetParent !== null) { focusEl(wb, { direction: 'up' }); return true; } return focusEl(items[Math.max(0, idx - 1)] || f, { direction: 'up' }); }
                if (dir === 'down') { if (fi.length > 0) { focusEl(getDetailFileEntry(fi), { direction: 'down' }); return true; } return true; }
                return true;
            }
            // --- Строка действий карточки: «Торренты» / «Играть» / «Подробнее» /
            // «Открыть карточку» / «Трейлер» ---
            //
            // Раньше на каждую кнопку была своя ветка, а соседи в ней прописаны
            // поимённо: isW → вправо всегда ovw, isOv → вправо всегда rut. Из-за
            // этого «Играть» (detail-progress-btn) не обрабатывался вовсе и
            // проваливался в общий хвост, где «вниз» уходило к следующему
            // элементу в порядке DOM — то есть внутрь той же строки кнопок,
            // а «вправо» не делало ничего. Новая кнопка «Открыть карточку» в
            // цепочку тоже не попадала.
            //
            // Теперь строка обходится как строка: влево/вправо — по видимым
            // соседям в порядке разметки, вниз — вон из строки, к ближайшей
            // секции ниже. Ветки для каждой кнопки больше не нужны, состав
            // строки в разных режимах (торрент / каталог) разбирается сам.
            var rateRow = getUserRatingButtons();
            var rateIdx = rateRow.indexOf(f);
            if (rateIdx !== -1) {
                if (dir === 'left') { if (rateIdx > 0) return focusEl(rateRow[rateIdx - 1], { direction: 'left' }); return true; }
                if (dir === 'right') { if (rateIdx < rateRow.length - 1) return focusEl(rateRow[rateIdx + 1], { direction: 'right' }); return true; }
                if (dir === 'down') {
                    var actsBelow = getDetailActionButtons();
                    if (actsBelow.length) return focusEl(actsBelow[Math.min(rateIdx, actsBelow.length - 1)], { direction: 'down' });
                    return true;
                }
                if (dir === 'up') { revealDetailTopbar(f); return true; }
                return true;
            }
            var actionRow = getDetailActionButtons();
            var actIdx = actionRow.indexOf(f);
            if (actIdx !== -1) {
                if (dir === 'left') {
                    if (actIdx > 0) return focusEl(actionRow[actIdx - 1], { direction: 'left' });
                    return true;
                }
                if (dir === 'right') {
                    if (actIdx < actionRow.length - 1) return focusEl(actionRow[actIdx + 1], { direction: 'right' });
                    return true;
                }
                if (dir === 'down') {
                    if (tl.length > 0) { focusEl(tl[0], { direction: 'down' }); return true; }
                    if (ac.length > 0) { focusEl(ac[0], { direction: 'down' }); return true; }
                    if (rc.length > 0) { focusEl(rc[0], { direction: 'down' }); return true; }
                    if (fi.length > 0) { focusEl(getDetailFileEntry(fi), { direction: 'down' }); return true; }
                    return true;
                }
                // Выше строки действий — оценки зрителей, если они есть; выше
                // них (или сразу, если их нет) поднимаем шапку разделов
                if (dir === 'up') {
                    if (rateRow.length) return focusEl(rateRow[Math.min(actIdx, rateRow.length - 1)], { direction: 'up' });
                    revealDetailTopbar(f);
                    return true;
                }
                return true;
            }
            if (isB) {
                if (dir === 'down') { if (wb && wb.offsetParent !== null) { focusEl(wb, { direction: 'down' }); return true; } return focusEl(items[Math.min(items.length - 1, idx + 1)] || f, { direction: 'down' }); }
                if (dir === 'up') { revealDetailTopbar(f); return true; }
                if (dir === 'left' || dir === 'right') return true;
                return true;
            }
            if (dir === 'up') { var t = items[Math.max(0, idx - 1)] || f; focusEl(t, { direction: 'up' }); return true; }
            if (dir === 'down') { var t = items[Math.min(items.length - 1, idx + 1)] || f; focusEl(t, { direction: 'down' }); return true; }
            return true;
        },
        onOk: function (f) {
            if (!belongsToScreen(f, 'detail')) return this.ensureFocus(true);
            if (f.classList.contains('file-item')) { clickEl(f.querySelector('.play-btn') || f); return true; }
            if (f.classList.contains('detail-progress-btn')) { clickEl(f); return true; }
            clickEl(f);
            return true;
        }
    },

    config: {
        getItems: getConfigItems,
        ensureFocus: function (force) {
            if (force === undefined) force = false;
            if (currentScreen() !== 'config') return false;
            if (!configState.initialized) {
                configState.initialized = true;
                configState.activeTabId = 'torrserver-tab';
                configState.isOnMenu = true;
                switchConfigTab('torrserver-tab');
                setConfigMenuActive('torrserver-tab');
            }
            var focusedElement = document.querySelector('.focused');
            if (!force && belongsToScreen(focusedElement, 'config')) return true;
            var menuItems = getConfigMenuItems();
            if (configState.isOnMenu) {
                var targetMenuItem = getEl(configState.activeTabId);
                if (targetMenuItem && VISIBLE(targetMenuItem)) return focusEl(targetMenuItem);
                return focusEl(menuItems[0]);
            } else {
                var contentItems = getConfigContentItems(configState.activeTabId);
                if (contentItems.length > 0) return focusEl(contentItems[0]);
                configState.isOnMenu = true;
                return focusEl(getEl(configState.activeTabId));
            }
        },
        handleNavigation: function (dir) {
            return handleConfigNavigation(dir);
        },
        onOk: function (f) {
            if (!belongsToScreen(f, 'config')) return this.ensureFocus(true);
            if (isChoiceRowButton(f)) {
                f.click();
                return true;
            }
            return handleConfigNavigation('enter');
        }
    }
};

// ==================== НАВИГАЦИЯ В ПАНЕЛИ ФИЛЬТРОВ ====================
function handleFilterPanelNavigation(dir, currentElement) {
    var panel = getEl('search-filters-panel');
    if (!panel) return false;

    // ★ Обязательно инвалидируем кэш!
    invalidateFocusCache();
    updateFocusableElements();

    // Только видимые пункты: у глобального поиска и торрентов свои фильтры,
    // чужие скрыты (syncSearchFilterScope в torrents.js), «Категорию» прячет
    // замок строки поиска. Раньше стрелки ходили и по скрытым — фокус
    // пропадал с экрана на пункт, которого не видно.
    var filterItems = Array.from(panel.querySelectorAll('.filter-item')).filter(VISIBLE);
    var filterValueItems = Array.from(panel.querySelectorAll('.filter-value-item'));
    var backBtn = getEl('filter-back-btn');
    var closeBtn = getEl('filter-close-btn');
    var resetBtn = getEl('reset-filters');

    // Определяем текущий экран
    var mainScreen = panel.querySelector('.filter-main-screen');
    var valuesScreen = panel.querySelector('.filter-values-screen');
    var isMainScreen = mainScreen && mainScreen.style.display !== 'none';
    var isValuesScreen = valuesScreen && valuesScreen.style.display !== 'none';

    if (isMainScreen) {
        // === Навигация на главном экране ===
        var allItems = [];
        if (closeBtn && VISIBLE(closeBtn)) allItems.push(closeBtn);
        for (var i = 0; i < filterItems.length; i++) allItems.push(filterItems[i]);
        if (resetBtn && VISIBLE(resetBtn)) allItems.push(resetBtn);

        var idx = allItems.indexOf(currentElement);

        if (dir === 'up') {
            if (idx > 0) return focusEl(allItems[idx - 1], { direction: 'up' });
            return true;
        }
        if (dir === 'down') {
            if (idx < allItems.length - 1) return focusEl(allItems[idx + 1], { direction: 'down' });
            return true;
        }
        if (dir === 'left') {
            // Закрыть панель
            closeFilterPanel();
            return true;
        }
        if (dir === 'right') return true;
    }

    if (isValuesScreen) {
        // === Навигация на экране значений ===
        var allItems = [];
        if (backBtn && VISIBLE(backBtn)) allItems.push(backBtn);
        for (var i = 0; i < filterValueItems.length; i++) allItems.push(filterValueItems[i]);

        var idx = allItems.indexOf(currentElement);

        if (dir === 'up') {
            if (idx > 0) return focusEl(allItems[idx - 1], { direction: 'up' });
            return true;
        }
        if (dir === 'down') {
            // ★ Если стоим на кнопке "Назад" — прыгаем сразу на selected элемент
            if (currentElement === backBtn) {
                var selectedInList = panel.querySelector('.filter-value-item.selected');
                if (selectedInList && VISIBLE(selectedInList)) {
                    return focusEl(selectedInList, { direction: 'down' });
                }
            }
            if (idx < allItems.length - 1) return focusEl(allItems[idx + 1], { direction: 'down' });
            return true; // конец списка — стоим
        }
        if (dir === 'left') {
            // Кнопка "назад" — вернуться на главный экран
            if (backBtn && VISIBLE(backBtn)) {
                backBtn.click();
                return true;
            }
        }
        if (dir === 'right') return true;
    }

    return true;
}

// ==================== УПРАВЛЕНИЕ ФОКУСОМ ====================
// updateFocusableElements с кэшированием
function updateFocusableElements() {
    var now = Date.now();
    var screen = AppState.currentScreen;

    // Проверяем кэш
    if (_focusCache.screen === screen &&
        _focusCache.elements.length > 0 &&
        _focusCache.gen === _focusGen &&
        (screen === 'catalog' || now - _focusCache.timestamp < _focusCache.ttl) &&
        _focusCache.elements[0].isConnected !== false) {
        focusableElements = _focusCache.elements;
        return;
    }

    // Открытая панель плеера (серии, меню дорожек, аудио, субтитры, настройки)
    // — фокус ходит только внутри неё. Список панелей ведёт player.js
    var openPanel = typeof window.getOpenPlayerPanel === 'function' ? window.getOpenPlayerPanel() : null;
    var list = [];

    if (openPanel) {
        var items = openPanel.querySelectorAll('.episode-item, .audio-item, .subtitle-item, .player-menu-item, .close-panel-btn');
        for (var i = 0; i < items.length; i++) if (items[i] && items[i].offsetParent !== null) list.push(items[i]);
        focusableElements = list;
        _focusCache.timestamp = now;
        _focusCache.screen = screen;
        _focusCache.elements = focusableElements.slice();
        _focusCache.gen = _focusGen;
        return;
    }
    if (screen === 'sync') {
        var btn = getEl('sync-close-btn'); if (btn && btn.offsetParent !== null) list.push(btn);
        var inp = getEl('sync-code-input'); if (inp && inp.offsetParent !== null) list.push(inp);
        focusableElements = list;
        _focusCache.timestamp = now;
        _focusCache.screen = screen;
        _focusCache.elements = focusableElements.slice();
        _focusCache.gen = _focusGen;
        return;
    }
    if (screen === 'player') {
        var c = getEl('controls-container');
        if (c && !c.classList.contains('idle-hidden')) {
            var seek = getEl('seek-slider');
            var skipBtn = getEl('skip-button');
            // Порядок DOM = порядок обхода влево/вправо: серии и ±10 с вокруг
            // воспроизведения, справа — серии, дорожки, шестерёнка, масштаб
            var btns = getEl('controls-container').querySelectorAll('.button-row .control-btn');
            for (var i = 0; i < btns.length; i++) if (btns[i] && btns[i].offsetParent !== null) list.push(btns[i]);
            if (seek && seek.offsetParent !== null) list.unshift(seek);
            if (skipBtn && !skipBtn.classList.contains('hidden') && skipBtn.offsetParent !== null) list.push(skipBtn);
        }
        focusableElements = list.filter(function (e) { return e && e.offsetParent !== null; });
        _focusCache.timestamp = now;
        _focusCache.screen = screen;
        _focusCache.elements = focusableElements.slice();
        _focusCache.gen = _focusGen;
        return;
    }
    if (screen === 'detail') {
        // Карточки актёров/рекомендаций — тоже фокусируемые: без них «вверх» из
        // ряда файлов торрентного detail упирается в кнопки шапки
        var sel = '#detail-view .home-nav-btn, .detail-progress-btn, .file-item, .catalog-watch-btn, .catalog-toggle-overview-btn, .catalog-trailer-btn, .catalog-episode-card, .catalog-actor-card, .catalog-recommendation-card';
        var els = document.querySelectorAll(sel);
        for (var i = 0; i < els.length; i++) if (els[i] && els[i].offsetParent !== null) list.push(els[i]);
        focusableElements = list;
        _focusCache.timestamp = now;
        _focusCache.screen = screen;
        _focusCache.elements = focusableElements.slice();
        _focusCache.gen = _focusGen;
        return;
    }
    if (screen === 'home') {
        // Шапка → кнопка «Смотреть» на баннере → карточки ряда, в порядке DOM.
        //
        // Ни одного offsetParent, и это главное. Раньше проверка стояла на
        // каждой кнопке и каждой карточке; первое же такое чтение заставляет
        // браузер пересчитать раскладку всего документа, а функция стоит на
        // каждом нажатии пульта. Зонд с микросекундными часами намерил здесь
        // 0,19мс против 0,031мс в ветке каталога — при пустых рядах, то есть
        // разница вся приходилась на принудительную раскладку, а не на обход.
        //
        // Та же замена, что раньше сделали для сетки (visibleCatalogScope) и
        // для шапки торрентов (getTorrentTabs): скрывают здесь не отдельные
        // элементы, а контейнеры, поэтому и спрашивать надо контейнер.
        var bar = getEl('home-topbar');
        // Шапку временно уносят в карточку (DetailTopbar в home.js). Экран при
        // этом 'detail', но если порядок когда-нибудь разъедется, кнопки из
        // чужого контейнера в список главной попасть не должны
        var barHere = bar && !(bar.parentNode && bar.parentNode.id === 'detail-view');
        if (barHere && bar.style.display !== 'none' && !bar.classList.contains('hidden')) {
            var navBtns = bar.querySelectorAll('.home-nav-btn');
            for (var i = 0; i < navBtns.length; i++) list.push(navBtns[i]);
        }

        var homePlay = getEl('home-play-btn');
        if (homePlay && !homePlay.hidden && homePlay.style.display !== 'none') list.push(homePlay);

        // Ряд вне экрана скрыт целиком (home-row-hidden, display: none) — на
        // экране всегда ровно один, стрелки вверх/вниз меняют именно его
        // (home.js). Значит спрашиваем ряд, а не каждую его карточку.
        var homeRows = document.querySelectorAll('#home-rows .catalog-row');
        for (var hr = 0; hr < homeRows.length; hr++) {
            if (homeRows[hr].classList.contains(HOME_HIDDEN_ROW_CLASS)) continue;
            var rowCards = homeRows[hr].querySelectorAll('.torrent-card.catalog-card');
            for (var rc = 0; rc < rowCards.length; rc++) list.push(rowCards[rc]);
        }
        focusableElements = list;
        _focusCache.timestamp = now;
        _focusCache.screen = screen;
        _focusCache.elements = focusableElements.slice();
        _focusCache.gen = _focusGen;
        return;
    }
    if (screen === 'torrents') {
        var searchInput = getEl('search-query'), searchBtn = getEl('search-btn'), settingsBtn = getEl('settings-btn');
        var tabTorrents = getEl('tab-torrents'), tabSearch = getEl('tab-search'), tabCatalog = getEl('tab-catalog');
        // Видимость спрашиваем у самой сетки: renderTorrents кладёт в неё ровно
        // по карточке на торрент, ни пула скрытых, ни оконной видимости здесь
        // нет — проверка на каждой ловила только «скрыта вся сетка целиком»
        var torrentsGrid = getEl('torrents-grid');
        var cards = [];
        if (torrentsGrid && torrentsGrid.offsetParent !== null) {
            var allCards = torrentsGrid.querySelectorAll('.torrent-card');
            for (var i = 0; i < allCards.length; i++) cards.push(allCards[i]);
        }
        var cols = getTorrentGridColumns();
        var rows = []; for (var j = 0; j < cards.length; j += cols) rows.push(cards.slice(j, j + cols));
        window.torrentRows = { row1: [searchInput, searchBtn, settingsBtn].filter(Boolean), row2: [tabTorrents, tabSearch, tabCatalog].filter(Boolean), cardRows: rows, allCards: cards };
        var focusList = cards.slice();
        if (searchInput && searchInput.offsetParent !== null) focusList.push(searchInput);
        if (searchBtn && searchBtn.offsetParent !== null) focusList.push(searchBtn);
        // Кнопки общей шапки одним списком в порядке DOM: там же лежат «Главная»
        // и «Настройки», поэтому перечислять вкладки поимённо больше не нужно.
        var navBtns = getTorrentTabs();
        for (var n = 0; n < navBtns.length; n++) if (focusList.indexOf(navBtns[n]) === -1) focusList.push(navBtns[n]);
        // Повторной фильтрации по offsetParent нет: карточки отобраны выше,
        // кнопки поиска проверены поимённо, а getTorrentTabs и так отдаёт
        // только видимые. Она читала offsetParent ВТОРОЙ раз у каждой плитки.
        focusableElements = focusList;
        _focusCache.timestamp = now;
        _focusCache.screen = screen;
        _focusCache.elements = focusableElements.slice();
        _focusCache.gen = _focusGen;
        return;
    }
    if (screen === 'catalog') {
        // Тот же кэш по поколению, что и у навигации: обход карточек с
        // offsetParent делается один раз на изменение DOM, а не здесь заново.
        var cards = getCatalogGridCards();
        for (var i = 0; i < cards.length; i++) list.push(cards[i]);
        // Заголовки берём из того же показанного контейнера — по той же причине,
        // что и карточки: offsetParent здесь стоил бы полной раскладки сетки,
        // хотя заголовков всего десяток. Одного чтения геометрии достаточно,
        // чтобы браузер пересчитал всё.
        var scope = visibleCatalogScope();
        if (scope) {
            var rowHeaders = scope.querySelectorAll('.catalog-row-header');
            for (var rh = 0; rh < rowHeaders.length; rh++) list.push(rowHeaders[rh]);
        }
        // window.catalogCards заполняем ДО кнопок шапки: legacy-навигация по
        // сетке считает по нему индексы карточек, шапке там места нет.
        window.catalogCards = list.slice();
        var catNav = getTorrentTabs();
        for (var cn = 0; cn < catNav.length; cn++) if (list.indexOf(catNav[cn]) === -1) list.push(catNav[cn]);
        // Кэш и focusableElements — один и тот же массив: список нигде не
        // мутируют на месте, только переприсваивают целиком, поэтому вторая
        // копия сотен элементов на каждую пересборку была лишней.
        focusableElements = list;
        _focusCache.timestamp = now;
        _focusCache.screen = screen;
        _focusCache.elements = list;
        _focusCache.gen = _focusGen;
        return;
    }
    if (screen === 'search') {
        var vb = getEl('voice-search-btn'), q = getEl('search-query'), ft = getEl('filter-toggle'), sb = getEl('search-btn'), cs = getEl('close-search');
        // Поиск из карточки каталога: строка только для чтения, и вести в неё
        // фокус незачем — как и в «Поиск», который перезапустил бы тот же
        // запрос. Замок ставит setSearchLocked (torrents.js).
        if (window.AppState && AppState.searchLocked) { vb = null; q = null; sb = null; }
        // Микрофон есть только в Android-приложении (app.js: setupVoiceSearch)
        if (vb && !VISIBLE(vb)) vb = null;
        // Карточки результатов спрашиваем через контейнер, а не каждую по
        // отдельности: .search-offscreen — это visibility: hidden, offsetParent
        // при нём остаётся, то есть проверка на каждой не отсеивала ничего, а
        // стоила обхода цепочки содержащих блоков для всей выдачи
        var resultsHost = getEl('search-results');
        var res = [];
        if (resultsHost && resultsHost.offsetParent !== null) {
            var ris = resultsHost.querySelectorAll('.search-result-item, .global-search-card');
            for (var i = 0; i < ris.length; i++) res.push(ris[i]);
        }

        // Кнопка закрытия поиска скрыта (styles.css) — в навигацию не берём.
        // Сама она на месте: «Назад» закрывает поиск её кликом (onBack)
        if (cs && !VISIBLE(cs)) cs = null;
        var fl = [vb, q, ft, sb, cs];

        // ★ НОВАЯ ПАНЕЛЬ ФИЛЬТРОВ — добавляем её элементы
        var filterPanel = getEl('search-filters-panel');
        if (filterPanel && filterPanel.classList.contains('active')) {
            var backBtn = getEl('filter-back-btn');
            var closeBtn = getEl('filter-close-btn');
            var resetBtn = getEl('reset-filters');

            // Порядок важен: сначала кнопки навигации, потом элементы
            if (backBtn && VISIBLE(backBtn)) fl.push(backBtn);
            if (closeBtn && VISIBLE(closeBtn)) fl.push(closeBtn);

            // Главный экран: .filter-item
            var filterItems = filterPanel.querySelectorAll('.filter-item');
            for (var fi = 0; fi < filterItems.length; fi++) {
                if (filterItems[fi] && filterItems[fi].offsetParent !== null) fl.push(filterItems[fi]);
            }

            // Экран значений: .filter-value-item
            var valueItems = filterPanel.querySelectorAll('.filter-value-item');
            for (var vi = 0; vi < valueItems.length; vi++) {
                if (valueItems[vi] && valueItems[vi].offsetParent !== null) fl.push(valueItems[vi]);
            }

            // Кнопка сброса
            if (resetBtn && VISIBLE(resetBtn)) fl.push(resetBtn);
        }

        // Результаты поиска (после фильтров)
        for (var i = 0; i < res.length; i++) fl.push(res[i]);

        focusableElements = fl.filter(Boolean);
        _focusCache.timestamp = now;
        _focusCache.screen = screen;
        _focusCache.elements = focusableElements.slice();
        _focusCache.gen = _focusGen;
        return;
    }
    if (screen === 'config') {
        var ids = ['torrserver-tab', 'torrents-tab', 'player-tab', 'appearance-tab', 'account-tab', 'sync-tab', 'extensions-tab', 'other-tab', 'device-tab'];
        var cfg = document.querySelectorAll('.settings-btn');
        for (var i = 0; i < ids.length; i++) { var e = getEl(ids[i]); if (e && e.offsetParent !== null) list.push(e); }
        for (var i = 0; i < cfg.length; i++) if (cfg[i] && cfg[i].offsetParent !== null) list.push(cfg[i]);
        focusableElements = list;
        _focusCache.timestamp = now;
        _focusCache.screen = screen;
        _focusCache.elements = focusableElements.slice();
        _focusCache.gen = _focusGen;
        return;
    }
    focusableElements = [];
    _focusCache.timestamp = now;
    _focusCache.screen = screen;
    _focusCache.elements = focusableElements.slice();
    _focusCache.gen = _focusGen;
}

// setFocus с requestAnimationFrame для плавности
function setFocus(index) {
    if (focusableElements.length === 0) { updateFocusableElements(); if (focusableElements.length === 0) return; }
    if (index < 0) index = focusableElements.length - 1;
    if (index >= focusableElements.length) index = 0;
    currentFocusIndex = index;
    var element = focusableElements[currentFocusIndex];
    if (!element) return;

    // Передаём направление навигации в focusEl
    focusEl(element, { direction: lastNavDirection });

    if (AppState.currentScreen === 'config') {
        switchConfigTab(element.id);
    }
    if (AppState.currentScreen === 'torrents' && element.classList.contains('torrent-card')) {
        var row1Len = (window.torrentRows && window.torrentRows.row1 ? window.torrentRows.row1.length : 0);
        var row2Len = (window.torrentRows && window.torrentRows.row2 ? window.torrentRows.row2.length : 0);
        var torrentIndex = currentFocusIndex - (row1Len + row2Len);
        var t = AppState.torrents[torrentIndex];
        if (t && t.hash) { lastSelectedTorrentHash = t.hash; lastSelectedTorrentIndex = torrentIndex; }
        else if (element.dataset.hash) { lastSelectedTorrentHash = element.dataset.hash; lastSelectedTorrentIndex = torrentIndex >= 0 ? torrentIndex : 0; }
        window.lastSelectedTorrentHash = lastSelectedTorrentHash;
        window.lastSelectedTorrentIndex = lastSelectedTorrentIndex;
    }
    if (document.activeElement && document.activeElement.tagName === 'INPUT') {
        var allowed = ['search-query', 'torrserver-url', 'auth-login', 'auth-password', 'jacred-url', 'jacred-apikey', 'extensions-url'];
        if (allowed.indexOf(element.id) === -1) document.activeElement.blur();
    }
}

function focusFirstTorrentCard(retries, delay) {
    if (retries === undefined) retries = 6; if (delay === undefined) delay = 120;
    if (AppState.currentScreen !== 'torrents') return false;
    updateFocusableElements();
    for (var i = 0; i < focusableElements.length; i++) {
        if (focusableElements[i].classList && focusableElements[i].classList.contains('torrent-card')) { setFocus(i); return true; }
    }
    if (retries > 0) setTimeout(function () { focusFirstTorrentCard(retries - 1, delay); }, delay);
    return false;
}

function focusSearchHome(preferQuery) {
    if (preferQuery === undefined) preferQuery = true;
    updateFocusableElements();
    var qi = -1, si = -1, fi = -1;
    for (var i = 0; i < focusableElements.length; i++) {
        var e = focusableElements[i];
        if (e.id === 'search-query') qi = i;
        if (e.id === 'search-btn') si = i;
        if (fi === -1 && ['filter-toggle', 'torrent-movie', 'sort-by', 'filter-quality', 'filter-content-type', 'filter-tracker', 'filter-year', 'filter-season', 'filter-voice', 'filter-videotype', 'reset-filters', 'close-search'].indexOf(e.id) !== -1) fi = i;
    }
    var target = preferQuery && qi !== -1 ? qi : (si !== -1 ? si : (fi !== -1 ? fi : 0));
    setFocus(target);
}

// ==================== НАВИГАЦИЯ ====================
function navigate(direction) {
    if (typeof setNavHold === 'function') setNavHold(direction);

    // Темп шага — общий для всех путей навигации, см. acceptNavStep. Шаг,
    // пришедший раньше срока, откладывается, а не отбрасывается: быстрое
    // «тук-тук» — это намерение пройти ровно две карточки, и оно не должно
    // пропадать, оно просто едет с той же скоростью, что и всё остальное.
    if (!acceptNavStep(direction)) return;

    lastNavDirection = direction;
    var active = document.activeElement;
    if (active && active.id === 'search-query') {
        active.blur(); updateFocusableElements();
        if (AppState.currentScreen === 'search') {
            var ff = -1, fr = -1;
            for (var i = 0; i < focusableElements.length; i++) { var e = focusableElements[i]; if (['filter-toggle', 'torrent-movie', 'sort-by', 'filter-quality', 'filter-content-type', 'filter-tracker', 'filter-year', 'filter-season', 'filter-voice', 'filter-videotype', 'reset-filters', 'close-search'].indexOf(e.id) !== -1 && ff === -1) ff = i; if (e.classList && e.classList.contains('search-result-item') && fr === -1) fr = i; }
            setFocus(direction === 'down' && fr !== -1 ? fr : (ff !== -1 ? ff : (fr !== -1 ? fr : 0))); return;
        }
        var fc = -1; for (var i = 0; i < focusableElements.length; i++) if (focusableElements[i].classList && focusableElements[i].classList.contains('torrent-card')) { fc = i; break; }
        setFocus(fc !== -1 ? fc : 0); return;
    }
    if (focusableElements.length === 0) {
        updateFocusableElements(); if (focusableElements.length === 0) return;
        if (AppState.currentScreen === 'torrents') { var fc = -1; for (var i = 0; i < focusableElements.length; i++) if (focusableElements[i].classList && focusableElements[i].classList.contains('torrent-card')) { fc = i; break; } setFocus(fc !== -1 ? fc : 0); }
        else if (AppState.currentScreen === 'search') { var ff = -1; for (var i = 0; i < focusableElements.length; i++) if (['filter-toggle', 'torrent-movie', 'sort-by', 'filter-quality', 'filter-content-type', 'filter-tracker', 'filter-year', 'filter-season', 'filter-voice', 'filter-videotype', 'reset-filters', 'close-search'].indexOf(focusableElements[i].id) !== -1) { ff = i; break; } setFocus(ff !== -1 ? ff : 0); }
        return;
    }
    var cur = focusableElements[currentFocusIndex];

    // TORRENTS NAV
    if (AppState.currentScreen === 'torrents') {
        var sBtn = getEl('settings-btn'), tT = getEl('tab-torrents'), tS = getEl('tab-search'), tC = getEl('tab-catalog');
        var cards = window.torrentRows && window.torrentRows.allCards ? window.torrentRows.allCards : [];
        if (!cur) { if (cards.length > 0) setFocus(focusableElements.indexOf(cards[0])); else { var f = -1; for (var i = 0; i < focusableElements.length; i++) if (focusableElements[i].id === 'tab-torrents') { f = i; break; } setFocus(f !== -1 ? f : 0); } return; }
        var isSet = cur === sBtn, isTT = cur === tT, isTS = cur === tS, isTC = cur === tC, isC = false, cIdx = -1;
        for (var i = 0; i < cards.length; i++) if (cur === cards[i]) { isC = true; cIdx = i; break; }
        var cols = getTorrentGridColumns();
        switch (direction) {
            case 'up': if (isC) { if (cIdx < cols) setFocus(focusableElements.indexOf(tT)); else setFocus(focusableElements.indexOf(cards[cIdx - cols])); } else if (isTT || isTS || isTC) { if (cards.length > 0) setFocus(focusableElements.indexOf(cards[0])); } break;
            case 'down': if (isSet) setFocus(focusableElements.indexOf(tT)); else if (isTT || isTS || isTC) { if (cards.length > 0) setFocus(focusableElements.indexOf(cards[0])); } else if (isC) { if (cIdx + cols < cards.length) setFocus(focusableElements.indexOf(cards[cIdx + cols])); } break;
            case 'left': if (isSet) setFocus(focusableElements.indexOf(tC)); else if (isTC) setFocus(focusableElements.indexOf(tS)); else if (isTS) setFocus(focusableElements.indexOf(tT)); else if (isC && cIdx > 0 && cIdx % cols !== 0) setFocus(focusableElements.indexOf(cards[cIdx - 1])); break;
            case 'right': if (isTT) setFocus(focusableElements.indexOf(tS)); else if (isTS) setFocus(focusableElements.indexOf(tC)); else if (isC && cIdx < cards.length - 1 && (cIdx + 1) % cols !== 0) setFocus(focusableElements.indexOf(cards[cIdx + 1])); break;
        }
        return;
    }

    // CATALOG NAV
    if (AppState.currentScreen === 'catalog') {
        var cards = window.catalogCards || []; if (!cards.length) return;
        var cIdx = -1; for (var i = 0; i < cards.length; i++) if (cur === cards[i]) { cIdx = i; break; }
        var cols = getTorrentGridColumns();
        switch (direction) {
            case 'left': if (cIdx > 0 && cIdx % cols !== 0) setFocus(focusableElements.indexOf(cards[cIdx - 1])); break;
            case 'right': if (cIdx < cards.length - 1 && (cIdx + 1) % cols !== 0) setFocus(focusableElements.indexOf(cards[cIdx + 1])); break;
            case 'up': if (cIdx >= cols) setFocus(focusableElements.indexOf(cards[cIdx - cols])); break;
            case 'down': if (cIdx + cols < cards.length) { setFocus(focusableElements.indexOf(cards[cIdx + cols])); if (typeof window.checkAndLoadMoreOnNavigation === 'function') window.checkAndLoadMoreOnNavigation(); } else if (cIdx === cards.length - 1 && typeof window.checkAndLoadMoreOnNavigation === 'function') window.checkAndLoadMoreOnNavigation(); break;
        }
        return;
    }

    // PLAYER NAV
    if (AppState.currentScreen === 'player') {
        var cc = getEl('controls-container'); if (!cc || cc.classList.contains('idle-hidden')) return;
        var isOpen = typeof window.getOpenPlayerPanel === 'function' && !!window.getOpenPlayerPanel();

        if (isOpen) {
            // Инвалидируем кэш для получения актуального списка элементов панели
            if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
            updateFocusableElements();

            var panelLen = focusableElements.length;
            if (panelLen === 0) return;

            // Синхронизируем currentFocusIndex с реально сфокусированным элементом
            var actualFocused = document.querySelector('.focused');
            if (actualFocused) {
                var actualIndex = focusableElements.indexOf(actualFocused);
                if (actualIndex !== -1) {
                    currentFocusIndex = actualIndex;
                }
            }

            // принудительно загоняем индекс в допустимые границы
            if (currentFocusIndex < 0) currentFocusIndex = 0;
            if (currentFocusIndex >= panelLen) currentFocusIndex = panelLen - 1;

            // Навигация с защитой от выхода за пределы
            if (direction === 'up') {
                if (currentFocusIndex > 0) {
                    setFocus(currentFocusIndex - 1);
                }
                // Если currentFocusIndex === 0 — ничего не делаем, стоим на первом элементе
            } else if (direction === 'down') {
                if (currentFocusIndex < panelLen - 1) {
                    setFocus(currentFocusIndex + 1);
                }
                // Если currentFocusIndex === panelLen - 1 — ничего не делаем, стоим на последнем
            }
            return;
        }

        if (cur && cur.id === 'seek-slider') {
            // Вниз с ползунка — на воспроизведение посередине, а не на первую кнопку слева
            if (direction === 'down' && focusableElements.length > 1) {
                var pp = focusableElements.indexOf(getEl('play-pause-btn'));
                setFocus(pp > 0 ? pp : 1);
            }
            return;
        }
        if (direction === 'up') setFocus(0); else if (direction === 'left' && currentFocusIndex > 1) setFocus(currentFocusIndex - 1); else if (direction === 'right' && currentFocusIndex < focusableElements.length - 1) setFocus(currentFocusIndex + 1);
        return;
    }
    // SEARCH NAV
    if (AppState.currentScreen === 'search') {
        var q = getEl('search-query'), fl = [], res = [];
        for (var i = 0; i < focusableElements.length; i++) { var e = focusableElements[i]; if (['torrent-movie', 'sort-by', 'filter-quality', 'filter-content-type', 'filter-tracker', 'filter-year', 'filter-season', 'filter-voice', 'filter-videotype', 'reset-filters', 'close-search'].indexOf(e.id) !== -1) fl.push(e); if (e.classList && (e.classList.contains('search-result-item') || e.classList.contains('global-search-card'))) res.push(e); }
        var fIdx = -1, rIdx = -1; for (var i = 0; i < fl.length; i++) if (cur === fl[i]) { fIdx = i; break; } for (var i = 0; i < res.length; i++) if (cur === res[i]) { rIdx = i; break; }
        if (!cur) { if (q && focusableElements.indexOf(q) !== -1) setFocus(focusableElements.indexOf(q)); else if (fl.length > 0) setFocus(focusableElements.indexOf(fl[0])); else if (res.length > 0) setFocus(focusableElements.indexOf(res[0])); return; }
        if (cur === q) { if (['left', 'right', 'down', 'up'].indexOf(direction) !== -1) setFocus(fl.length > 0 ? focusableElements.indexOf(fl[0]) : (res.length > 0 ? focusableElements.indexOf(res[0]) : 0)); return; }
        if (fIdx !== -1) { if (direction === 'left') setFocus(focusableElements.indexOf(fl[Math.max(0, fIdx - 1)])); else if (direction === 'right') setFocus(focusableElements.indexOf(fl[Math.min(fl.length - 1, fIdx + 1)])); else if (direction === 'down') setFocus(res.length > 0 ? focusableElements.indexOf(res[0]) : focusableElements.indexOf(fl[Math.min(fl.length - 1, fIdx + 1)])); else if (direction === 'up') setFocus(q && focusableElements.indexOf(q) !== -1 ? focusableElements.indexOf(q) : focusableElements.indexOf(fl[Math.max(0, fIdx - 1)])); return; }
        if (rIdx !== -1) { if (direction === 'up') setFocus(rIdx === 0 && fl.length > 0 ? focusableElements.indexOf(fl[0]) : focusableElements.indexOf(res[Math.max(0, rIdx - 1)])); else if (direction === 'down') setFocus(focusableElements.indexOf(res[Math.min(res.length - 1, rIdx + 1)])); return; }
    }

    // DEFAULT
    switch (direction) { case 'up': setFocus(currentFocusIndex - 1); break; case 'down': setFocus(currentFocusIndex + 1); break; case 'left': setFocus(currentFocusIndex - 1); break; case 'right': setFocus(currentFocusIndex + 1); break; }
}

// Тот же ответ, что и у arrowDir() ниже по файлу — две одинаковые функции
// жили рядом. Оставлено имя, которым пользуется ветка плеера.
function keyToDirection(keyCode) { return arrowDir(keyCode); }
function stopSeeking() { if (seekHoldInterval) { clearInterval(seekHoldInterval); seekHoldInterval = null; } }

// ==================== ОБРАБОТЧИКИ КЛАВИШ ====================
function onOk() {
    var s = currentScreen();
    var f = document.querySelector('.focused');
    var strategy = ScreenStrategies[s];

    if (!strategy) return false;
    if (!f) return strategy.ensureFocus ? strategy.ensureFocus(true) : false;

    return strategy.onOk(f);
}

// Главная (home.js) как «подложка» под настройками и поиском. currentScreen()
// для этого не годится: настройки гасят #torrserver-section целиком, поэтому
// смотрим только на атрибут hidden самого экрана главной.
function isHomeUnderneath() {
    var h = getEl('content-home');
    return !!(h && !h.hidden);
}

function onBack() {
    // Сюда же приходит аппаратный «Назад» Android (сторож popstate), мимо keydown
    if (isBestTorrentsOpen()) { BestTorrents.close(); return true; }
    // Окно серий из поиска: «Назад» закрывает только его — и с пульта, и правой
    // кнопкой мыши / долгим касанием (contextmenu ниже), и жестом «назад»
    if (isEpisodePickerOpen()) { EpisodePicker.close(); return true; }
    var s = getEl('search-overlay'), d = getEl('detail-view'), c = getEl('config-screen');
    var cat = currentScreen() === 'catalog', dn = currentScreen() === 'donate';
    var hm = currentScreen() === 'home';

    var configScreen = getEl('config-screen');
    // Проверяем, открыта ли панель фильтров
    var filterPanel = getEl('search-filters-panel');
    if (filterPanel && filterPanel.classList.contains('active')) {
        // Проверяем, на каком экране панели находимся
        var valuesScreen = filterPanel.querySelector('.filter-values-screen');
        if (valuesScreen && valuesScreen.style.display !== 'none') {
            // На экране значений - вернуться на главный экран
            var backBtn = getEl('filter-back-btn');
            if (backBtn) backBtn.click();
            return true;
        } else {
            // На главном экране - закрыть панель
            closeFilterPanel();
            return true;
        }
    }
    // Настройщик внешнего вида (ui-customizer.js) лежит поверх любого экрана и
    // гасит клавиши сам. Но если его код кнопки «назад» не совпал с нашим, мы
    // окажемся здесь при ОТКРЫТОЙ панели и уведём фокус за неё — на экране
    // ничего не изменится, и выйти будет нельзя. Проверяем до всех экранов:
    // пока панель открыта, «назад» закрывает её и ничего больше.
    if (window.UICustomizer && typeof UICustomizer.isOpen === 'function' &&
        UICustomizer.isOpen() && typeof UICustomizer.close === 'function') {
        UICustomizer.close();
        return true;
    }
    // Окно описания «сцены» (catalog.js) клавиши ловит само; это запасной путь,
    // чтобы «назад» мимо него не закрыл карточку из-под открытого окна
    if (typeof window.isDetailOverviewPopupOpen === 'function' && window.isDetailOverviewPopupOpen()) {
        window.closeDetailOverviewPopup();
        return true;
    }

    /* Донат — до карточки, а не после.
     *
     * Ниже «назад» разбирает экраны в порядке веток, и ветка карточки идёт
     * раньше донатной. Пока донат нельзя было открыть поверх карточки, это ни
     * на что не влияло; теперь можно — и «назад» закрывал карточку из-под
     * оверлея, оставляя сам оверлей висеть.
     *
     * Проверяем сам элемент, а не currentScreen(): та функция перебирает экраны
     * своим порядком и на видимую карточку отвечает 'detail' раньше, чем дойдёт
     * до доната. Порядок здесь задаёт то, что реально лежит выше: у доната
     * z-index 1000 против 100 у #detail-view. Настройки следующей веткой — по
     * той же причине.
     */
    var donateScreen = getEl('donate-overlay');
    if (donateScreen && _isScreenVisible(donateScreen)) {
        if (typeof window.closeDonateOverlay === 'function') window.closeDonateOverlay();
        return true;
    }

    if (configScreen && _isScreenVisible(configScreen)) {
        var focusedElement = document.querySelector('.focused');
        var menuItems = getConfigMenuItems();
        var isOnMenu = false;
        for (var i = 0; i < menuItems.length; i++) {
            if (focusedElement === menuItems[i]) { isOnMenu = true; break; }
        }
        if (!isOnMenu) { handleConfigNavigation('back'); return true; }
        else {
            for (var i = 0; i < menuItems.length; i++) menuItems[i].classList.remove('active');
            configState.activeTabId = null;
            configState.isOnMenu = true;
            configState.initialized = false;
            configScreen.style.display = 'none';
            var torrserverSection = getEl('torrserver-section');
            // Экран, в который возвращаемся, проявляется так же, как при входе
            // в настройки (app.js, #settings-btn), — иначе туда плавно, обратно рывком
            if (torrserverSection) {
                if (typeof Animations !== 'undefined' && typeof Animations.fadeIn === 'function') {
                    Animations.fadeIn(torrserverSection, { display: 'block', duration: Animations.UI_FADE.screen });
                } else {
                    torrserverSection.style.display = 'block';
                }
            }
            // Из настроек возвращаемся туда, откуда пришли: это запись стека
            // переходов под настройками (nav.js). Запасной вариант — если
            // настройки открыли в обход стека: главная, когда она под ними,
            // иначе торренты.
            var returnTo = window.Nav ? Nav.returnTarget(Nav.pop('config')) : null;
            if (!returnTo) returnTo = isHomeUnderneath() ? 'home' : 'torrents';

            // Настройки открывали поверх карточки — она всё это время стояла
            // под ними и ждёт возврата
            if (returnTo === 'detail' && typeof window.restoreDetailAfterOverlay === 'function' &&
                window.restoreDetailAfterOverlay()) {
                return true;
            }

            if (returnTo === 'home' && window.HomeScreen) {
                window.HomeScreen.show({ restoreFocus: true });
                return true;
            }

            try { window.AppState.currentScreen = returnTo; } catch (e) { }
            setTimeout(function () {
                // Экран мог перестать быть доступным, пока мы сидели в
                // настройках (сервер отвалился, каталог пересобрали) —
                // тогда уходим к торрентам, как было раньше
                if (restoreScreenFocus(returnTo)) return;
                if (returnTo === 'torrents') return;
                try { window.AppState.currentScreen = 'torrents'; } catch (e) { }
                ScreenStrategies.torrents.ensureFocus(true);
            }, 180);
            return true;
        }
    }

    if (AppState.syncCodeScreen == true) { toggleSyncOverlay(); return true; }
    if (typeof window.closeCatalogTrailerOverlay === 'function' && window.closeCatalogTrailerOverlay()) {
        setTimeout(function () { ScreenStrategies.detail.ensureFocus(true); }, 80);
        return true;
    }
    // ★ Панель фильтров — проверяем ПЕРЕД search-overlay
    var filterPanel = getEl('search-filters-panel');
    if (filterPanel && filterPanel.classList.contains('active')) {
        var valuesScreen = filterPanel.querySelector('.filter-values-screen');
        if (valuesScreen && valuesScreen.style.display !== 'none') {
            // На экране значений — вернуться на главный
            var backBtn = getEl('filter-back-btn');
            if (backBtn) backBtn.click();
        } else {
            // На главном экране — закрыть панель
            closeFilterPanel();
        }
        return true;
    }
    if (s && !s.classList.contains('hidden') && _isScreenVisible(s)) {
        if (typeof window.hideSearchResults === 'function') {
            window.hideSearchResults();
            // hideSearchResults сам возвращает фокус на главную (ветка
            // returnTo === 'home'), кнопку поиска в этом случае не трогаем.
            // Ищем её по id: порядок кнопок в шапке теперь задаёт вёрстка.
            // В карточку под поиском фокус ставит сама карточка
            if (!isHomeUnderneath() && AppState.currentScreen !== 'detail') focusEl(getEl('tab-search'));
        }
        else leaveSearchToTorrents();
        return true;
    }
    if (d && _isScreenVisible(d)) {
        // Шапка поверх карточки — «назад» убирает сперва её. Иначе выход из
        // карточки происходил бы мимо неё, а фокус оставался бы в никуда.
        if (hideDetailTopbar(true)) return true;
        if (AppState.trailerPlay) {
            ovh = getEl('catalog-toggle-overview-btn');
            stopTrailerBackground();
            focusEl(ovh);
            return true;
        }
        clickEl(getEl('back-from-detail') || document.querySelector('.back-btn'));
        return true;
    }
    if (dn) { if (typeof window.closeDonateOverlay === 'function') window.closeDonateOverlay(); return true; }
    if (hm) {
        // Главная — точка входа: наружу уходить некуда. «Назад» из рядов
        // поднимает фокус в шапку, из шапки не делает ничего.
        if (window.HomeScreen && typeof window.HomeScreen.handleBack === 'function') {
            return window.HomeScreen.handleBack();
        }
        return true;
    }
    if (cat) {
        // Из рядов уходить некуда: «назад» здесь ничего не делает. Раньше признаком
        // рядов было наличие .catalog-folder-card в #catalog-grid — теперь карточки
        // «Показать все» лежат в #catalog-rows, поэтому спрашиваем режим напрямую.
        if (isCatalogRowsMode()) return true;
        if (window.catalogState) { window.catalogState.lastSelectedIndex = 0; window.catalogState.lastSelectedId = null; localStorage.removeItem('lastCatalogCardIndex'); }
        if (typeof window.backToCatalogList === 'function') { AppState.currentScreen = 'catalog'; window.backToCatalogList(); }
        else clickEl(getEl('back-from-catalog'));
        // Из фильмографии «назад» ведёт в карточку: фокусом там занимается она,
        // а здесь он уехал бы на карточку сетки, спрятанную под ней
        setTimeout(function () { if (AppState.currentScreen === 'catalog') ScreenStrategies.catalog.ensureFocus(true); }, 180);
        return true;
    }
    if (c && _isScreenVisible(c)) {
        var m = getEl('torrserver-section');
        c.style.display = 'none';
        if (m) m.style.display = 'block';
        if (isHomeUnderneath() && window.HomeScreen) {
            window.HomeScreen.show({ restoreFocus: true });
            return true;
        }
        try { window.AppState.currentScreen = 'torrents'; } catch (e) { }
        setTimeout(function () { ScreenStrategies.torrents.ensureFocus(true); }, 180);
        return true;
    }
    return false;
}

function isArrowKey(kc) { return KEY_CODES.ARROWS.LEFT === kc || KEY_CODES.ARROWS.UP === kc || KEY_CODES.ARROWS.RIGHT === kc || KEY_CODES.ARROWS.DOWN === kc || (typeof isKeyPressed === 'function' && (isKeyPressed('UP', kc) || isKeyPressed('DOWN', kc) || isKeyPressed('LEFT', kc) || isKeyPressed('RIGHT', kc))); }
function arrowDir(kc) { if ([37, 38, 39, 40].indexOf(kc) !== -1) return ({ 37: 'left', 38: 'up', 39: 'right', 40: 'down' })[kc]; if (typeof isKeyPressed === 'function') { if (isKeyPressed('UP', kc)) return 'up'; if (isKeyPressed('DOWN', kc)) return 'down'; if (isKeyPressed('LEFT', kc)) return 'left'; if (isKeyPressed('RIGHT', kc)) return 'right'; } return null; }
function isOkKey(kc) { return kc === 13 || (typeof isKeyPressed === 'function' && isKeyPressed('OK', kc)); }
function isBackKey(kc) { return KEY_CODES.BACK.indexOf(kc) !== -1 || (typeof isKeyPressed === 'function' && (isKeyPressed('BACK', kc) || isKeyPressed('EXIT', kc))); }

function focusActivePanelItem(panelType) {
    setTimeout(function () {
        var sel;
        if (panelType === 'episodes') sel = '.episode-item.active';
        else if (panelType === 'subtitles') sel = '#subtitles-list .subtitle-item.active';
        else if (panelType === 'onlinesubs') sel = '#online-subs-list .subtitle-item.active';
        else if (panelType === 'tracks') sel = '#tracks-panel .player-menu-item';
        else if (panelType === 'settings') sel = '#player-settings-panel .player-menu-item';
        else sel = '.audio-item.active';

        // Обязательно инвалидируем кэш, чтобы получить свежий список элементов панели
        if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
        updateFocusableElements();

        var active = document.querySelector(sel);

        // Если активного элемента нет — берём первый элемент списка
        if (!active) {
            var fallbackSel = panelType === 'episodes' ? '.episode-item'
                : panelType === 'subtitles' ? '#subtitles-list .subtitle-item'
                : panelType === 'onlinesubs' ? '#online-subs-list .subtitle-item'
                    : '.audio-item';
            active = document.querySelector(fallbackSel);
        }

        if (!active) {
            // Совсем ничего нет — фокусируемся на close-panel-btn или первом элементе
            if (focusableElements.length > 0) setFocus(0);
            return;
        }

        // Ищем индекс активного элемента в focusableElements
        var targetIndex = -1;
        for (var i = 0; i < focusableElements.length; i++) {
            if (focusableElements[i] === active) {
                targetIndex = i;
                break;
            }
        }

        if (targetIndex !== -1) {
            setFocus(targetIndex);
        } else if (focusableElements.length > 0) {
            // Fallback: первый элемент
            setFocus(0);
        }
    }, 100);
}

/**
 * Клавиатура и пульт разведены по двум обработчикам keydown на document, и это
 * не дубль:
 *
 *   • setupFocusRescue() слушает в фазе ПЕРЕХВАТА и забирает стрелки, OK и
 *     «назад» на всех обычных экранах (главная, торренты, каталог, поиск,
 *     карточка, настройки, донат), передавая их в ScreenStrategies. Он гасит
 *     событие через stopImmediatePropagation, поэтому до обработчика ниже эти
 *     клавиши на этих экранах просто не доходят;
 *   • setupKeyboardHandlers() (здесь) слушает в фазе всплытия и обслуживает
 *     плеер — там перехватчик уходит первой же строкой — плюс остаётся
 *     запасным путём для экранов, которых перехватчик не знает.
 *
 * Порядок регистрации значения не имеет: перехват всегда раньше всплытия.
 * Не сливайте их в один обработчик, не переписав маршрутизацию целиком.
 */
function setupKeyboardHandlers() {
    // Один keyup на оба дела: отпускание перемотки и отпускание OK на карточке
    // торрента (долгое нажатие = удаление). Раньше это были два отдельных
    // слушателя на document в разных функциях и фазах.
    //
    // Слушаем и document, и window: keyup, отправленный самой страницей прямо
    // на window (так может слать клиент-обёртка — Lampa слушает именно window),
    // через document не проходит, а невсплывающий keyup на document не доходит
    // до window. Пришедший обоими путями разбираем один раз (__tsKeyupDone).
    function onKeyUp(e) {
        if (e.__tsKeyupDone) return;
        e.__tsKeyupDone = true;
        var k = e.keyCode || e.which;
        // Apple: пока ждём отпускания OK, отпускание — любой keyup (см.
        // appleOkKeyupSeen). На остальных платформах — только keyup с кодом OK
        var okUp = isOkKey(k);
        if (!okUp && isAppleRemote() && okHoldPending()) okUp = true;
        // Keyup после OK пришёл — клиент их шлёт, клики больше не в счёт (даже
        // если это нажатие клик уже закрыл, а код у keyup не OK)
        if (appleOkAwaitingKeyup) { appleOkAwaitingKeyup = false; appleOkKeyupSeen = true; }
        if (okUp) {
            okKeyHeld = false;
            if (finishOkHold()) return;
        }

        if (isKeyPressed('LEFT', k) || isKeyPressed('RIGHT', k)) {
            if (seekHoldInterval) {
                clearInterval(seekHoldInterval);
                seekHoldInterval = null;

                if (accelerationTimer) {
                    clearInterval(accelerationTimer);
                    accelerationTimer = null;
                }

                var s = getEl('seek-slider');
                if (s) {
                    var ev = document.createEvent('Event');
                    ev.initEvent('change', true, true);
                    s.dispatchEvent(ev);
                }

                setTimeout(function () {
                    isSeekHoldActive = false;
                }, 500);

                // СКРЫВАЕМ ОВЕРЛЕЙ С ЗАДЕРЖКОЙ
                scheduleHideSeekOverlay();
            }
            stopSeeking();
        }
    }
    document.addEventListener('keyup', onKeyUp);
    window.addEventListener('keyup', onKeyUp);

    // Apple: «родной» клик/тап клиента на нажатие ОК — запасной признак
    // отпускания, пока ни одного keyup за OK не пришло (appleOkKeyupSeen).
    // Свои click() из control.js — isTrusted: false, они не в счёт. Событие
    // не гасим: что с ним делать дальше — не наша забота здесь.
    function onAppleTapRelease(e) {
        if (!e.isTrusted || appleOkKeyupSeen || !isAppleRemote() || !okHoldPending()) return;
        okKeyHeld = false;
        finishOkHold();
    }
    ['mouseup', 'pointerup', 'touchend', 'click'].forEach(function (type) {
        window.addEventListener(type, onAppleTapRelease, true);
    });

    document.addEventListener('keydown', function (e) {
        var k = e.keyCode;
        navKeyRepeat = !!e.repeat;       // держат кнопку или короткое нажатие
        var po = getEl('playback-overlay'); var isPA = po && po.classList.contains('active'); if (isPA) return;
        var a = document.activeElement, ed = a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT');
        var skipBtn = getEl('skip-button'); if (k == 13 && skipBtn && !skipBtn.classList.contains('hidden') && skipBtn.classList.contains('focused')) { if (typeof window.executeSkip === 'function') { window.executeSkip(); return true; } }

        // Нативный фокус в поле — клавиши его. Раньше пустое поле пускало
        // клавиши в навигацию, и Backspace (он же «Назад» на Vidaa) после
        // стирания последней буквы уводил с экрана. Backspace в поле теперь
        // вообще не доходит до обработчиков (config.js).
        if (ed) return;
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

        // Дальше — плеер и запасной путь. Экраны поиска, торрентов, каталога,
        // карточки и настроек сюда не доходят: их стрелки, OK и «назад»
        // забирает перехватчик в setupFocusRescue и гасит событие. Здесь для
        // них раньше лежали свои ветки навигации — мёртвый дубль той же логики.
        updateFocusableElements();

        if (AppState.currentScreen === 'player') {
            var vp = getEl('video-player'), cc = getEl('controls-container'), cv = !cc.classList.contains('idle-hidden');
            if (isKeyPressed('UP', k) && !cv) { e.preventDefault(); showPlayerControls('play-pause-btn'); return; }
            // Вниз при скрытой панели — сразу на ползунок перемотки: дальше
            // влево/вправо перематывают без лишнего шага с кнопки паузы
            if (isKeyPressed('DOWN', k) && !cv) { e.preventDefault(); showPlayerControls('seek-slider'); return; }
            if (isKeyPressed('OK', k)) {
                e.preventDefault(); var f = document.querySelector('.focused'); if (!cv) { showPlayerControls('play-pause-btn'); return; } if (f) {
                    var done = false;
                    if (f.id === 'play-pause-btn') { vp.paused ? vp.play() : vp.pause(); if (typeof window.updatePlayPauseButton === 'function') window.updatePlayPauseButton(); done = true; }
                    else if (f.id === 'prev-episode-btn') { if (typeof window.prevEpisode === 'function') window.prevEpisode(); done = true; }
                    else if (f.id === 'next-episode-btn') { if (typeof window.nextEpisode === 'function') window.nextEpisode(); done = true; }
                    else if (f.id === 'episodes-btn') { var eb = getEl('episodes-btn'); if (eb) eb.click(); updateFocusableElements(); focusActivePanelItem('episodes'); }
                    else if (f.id === 'tracks-btn') { f.click(); updateFocusableElements(); focusActivePanelItem('tracks'); }
                    else if (f.id === 'player-settings-btn') { f.click(); updateFocusableElements(); focusActivePanelItem('settings'); }
                    else if (f.id === 'exit-player-btn') { if (typeof window.showDetailView === 'function') window.showDetailView(); return; }
                    else if (f.id === 'seek-slider') { var t = parseFloat(f.value); if (typeof window.showPlayerLoading === 'function') window.showPlayerLoading('⏱️ ' + formatTime(t)); setTimeout(function () { if (typeof window.hidePlayerLoading === 'function') window.hidePlayerLoading(); }, 1000); done = true; }
                    else { f.click(); done = true; }
                    // Панель не прячем сразу после нажатия: пауза, масштаб, звук — человек
                    // хочет увидеть результат и нажать ещё. Гасит её таймер бездействия
                    // (IDLE_TIMEOUT в player.js), он перезапускается на каждом нажатии
                    if (typeof window.resetMouseIdleTimer === 'function') window.resetMouseIdleTimer();
                    return;
                }
            }
            if (isKeyPressed('LEFT', k) || isKeyPressed('RIGHT', k)) {
                e.preventDefault();
                // Панель скрыта (cv посчитан в начале ветки): влево/вправо —
                // сразу перемотка назад/вперёд, как в нативном плеере. Панель
                // открывается на ползунке, дальше — та же перемотка с ускорением
                // при удержании, сам seek — на отпускании (keyup)
                if (!cv) {
                    if (typeof window.getOpenPlayerPanel === 'function' && window.getOpenPlayerPanel()) return;
                    showPlayerControls('seek-slider');
                    updateFocusableElements();
                    var hotSeek = focusableElements.indexOf(getEl('seek-slider'));
                    if (hotSeek === -1) return;
                    setFocus(hotSeek);
                }
                if (typeof window.resetMouseIdleTimer === 'function') window.resetMouseIdleTimer();

                var fe = focusableElements[currentFocusIndex];
                if (fe && fe.id === 'seek-slider') {
                    var s = getEl('seek-slider');
                    var loadingOverlay = getEl('loading-player-overlay');
                    var loadingTimeEl = getEl('loading-time');
                    var currentTimeEl = getEl('current-time');
                    var dir = isKeyPressed('LEFT', k) ? -1 : 1;
                    var cs = seekHoldStep;
                    var lu = Date.now();

                    // Шаг ускорения — из общей таблицы SEEK_ACCELERATION_STEPS
                    // наверху файла. Раньше рядом лежала её вторая, дословная
                    // копия, и таблица-константа не использовалась вообще.
                    var us = function () {
                        var elapsed = Date.now() - lu;
                        var ns = seekHoldStep;
                        for (var i = SEEK_ACCELERATION_STEPS.length - 1; i >= 0; i--) {
                            if (elapsed >= SEEK_ACCELERATION_STEPS[i].time) {
                                ns = SEEK_ACCELERATION_STEPS[i].step;
                                break;
                            }
                        }
                        cs = ns;
                    };

                    // Шаг перемотки: двигаем ползунок и показываем индикатор.
                    // Реальный seek уходит один раз на keyup — событием change.
                    var ps = function () {
                        var nv = parseFloat(s.value) + cs * dir;
                        var mx = parseFloat(s.max);

                        if (nv < 0) nv = 0;
                        if (nv > mx) nv = mx;

                        s.value = nv;

                        if (typeof AppState !== 'undefined') AppState.previewTime = nv;
                        if (currentTimeEl) currentTimeEl.textContent = formatTime(nv);
                        if (loadingTimeEl && (AppState.isSeeking ||
                            (loadingOverlay && loadingOverlay.classList.contains('active')))) {
                            loadingTimeEl.textContent = formatTime(nv);
                        }

                        showSeekOverlay(nv, dir, cs);
                    };

                    if (!seekHoldInterval) {
                        isSeekHoldActive = true;
                        cs = seekHoldStep;
                        lu = Date.now();

                        ps();
                        seekHoldInterval = setInterval(ps, seekHoldDelay);

                        // accelerationTimer — модульная переменная: keyup гасит
                        // именно её. Раньше таймер держала локальная at, и на
                        // отпускании кнопки он крутился ещё до своего же тика.
                        if (accelerationTimer) clearInterval(accelerationTimer);
                        accelerationTimer = setInterval(function () {
                            if (seekHoldInterval) us();
                            else { clearInterval(accelerationTimer); accelerationTimer = null; }
                        }, 200);
                    }
                    return;
                } else {
                    navigate(keyToDirection(k));
                    return;
                }
            }
            // «Скрывать интерфейс вручную»: таймера бездействия нет, и с ползунка
            // перемотки (он верхний в панели) «вверх» убирает её одним нажатием
            if (cv && AppState.playerManualHide && isKeyPressed('UP', k)) {
                var sf = document.querySelector('.focused');
                if (sf && sf.id === 'seek-slider' &&
                    !(typeof window.getOpenPlayerPanel === 'function' && window.getOpenPlayerPanel())) {
                    e.preventDefault();
                    hidePlayerUi();
                    return;
                }
            }
            if (cv) { updateFocusableElements(); if (isKeyPressed('UP', k)) { e.preventDefault(); navigate('up'); if (typeof window.resetMouseIdleTimer === 'function') window.resetMouseIdleTimer(); return; } if (isKeyPressed('DOWN', k)) { e.preventDefault(); navigate('down'); if (typeof window.resetMouseIdleTimer === 'function') window.resetMouseIdleTimer(); return; } }
            if (isKeyPressed('PLAY', k) || isKeyPressed('PAUSE', k) || isKeyPressed('PLAY_PAUSE', k)) { e.preventDefault(); vp.paused ? vp.play() : vp.pause(); if (typeof window.updatePlayPauseButton === 'function') window.updatePlayPauseButton(); if (typeof window.resetMouseIdleTimer === 'function') window.resetMouseIdleTimer(); return; }
            if (isKeyPressed('VOL_UP', k)) { e.preventDefault(); vp.volume = Math.min(1, vp.volume + 0.1); var vs = getEl('volume-slider'); if (vs) vs.value = vp.volume; if (typeof window.resetMouseIdleTimer === 'function') window.resetMouseIdleTimer(); return; }
            if (isKeyPressed('VOL_DOWN', k)) { e.preventDefault(); vp.volume = Math.max(0, vp.volume - 0.1); var vs = getEl('volume-slider'); if (vs) vs.value = vp.volume; if (typeof window.resetMouseIdleTimer === 'function') window.resetMouseIdleTimer(); return; }
            if (isKeyPressed('MUTE', k)) { e.preventDefault(); vp.muted = !vp.muted; if (typeof window.resetMouseIdleTimer === 'function') window.resetMouseIdleTimer(); return; }
            if (isKeyPressed('RED', k)) { e.preventDefault(); if (typeof window.togglePlayerPanel === 'function' && window.togglePlayerPanel('audio')) focusActivePanelItem('audio'); if (typeof window.resetMouseIdleTimer === 'function') window.resetMouseIdleTimer(); return; }
            if (isKeyPressed('GREEN', k)) { e.preventDefault(); var eb = getEl('episodes-btn'); if (eb) eb.click(); if (typeof window.resetMouseIdleTimer === 'function') window.resetMouseIdleTimer(); return; }
            if (isKeyPressed('YELLOW', k)) { e.preventDefault(); if (typeof window.toggleBufferVisibility === 'function') window.toggleBufferVisibility(); if (typeof window.resetMouseIdleTimer === 'function') window.resetMouseIdleTimer(); return; }
            if (isKeyPressed('BLUE', k)) { e.preventDefault(); var eb = getEl('exit-player-btn'); if (eb) eb.click(); if (typeof window.resetMouseIdleTimer === 'function') window.resetMouseIdleTimer(); return; }
            if (isKeyPressed('BACK', k) || isKeyPressed('EXIT', k)) { e.preventDefault(); playerBackPress(); return; }
            if (isKeyPressed('FF', k)) { e.preventDefault(); vp.currentTime = Math.min(vp.duration, vp.currentTime + 30); if (typeof window.resetMouseIdleTimer === 'function') window.resetMouseIdleTimer(); return; }
            if (isKeyPressed('REW', k)) { e.preventDefault(); vp.currentTime = Math.max(0, vp.currentTime - 30); if (typeof window.resetMouseIdleTimer === 'function') window.resetMouseIdleTimer(); return; }
            if (!cv) return;
        }

        if (isKeyPressed('UP', k)) { e.preventDefault(); navigate('up'); } else if (isKeyPressed('DOWN', k)) { e.preventDefault(); navigate('down'); } else if (isKeyPressed('LEFT', k)) { e.preventDefault(); navigate('left'); } else if (isKeyPressed('RIGHT', k)) { e.preventDefault(); navigate('right'); } else if (isKeyPressed('OK', k)) { e.preventDefault(); var f = document.querySelector('.focused'); if (f) { if (f.classList.contains('file-item')) { var pb = f.querySelector('.play-btn'); if (pb) pb.click(); else f.click(); } else f.click(); } else if (focusableElements.length > 0) focusableElements[0].click(); } else if (isKeyPressed('INFO', k)) { e.preventDefault(); console.log('ℹ️ Информация:', { screen: AppState.currentScreen, platform: AppState.platform, focusIndex: currentFocusIndex, focusableCount: focusableElements.length }); }
    });
}

// ==================== LONG PRESS & FOCUS RESCUE ====================
function clearOkHold() { if (okHoldTimer) { clearTimeout(okHoldTimer); okHoldTimer = null; } }

// OK держат на карточке, и срок удержания ещё не вышел
function okHoldPending() { return !!(okHoldTimer && okHoldFocused && !okHoldHandled); }

/**
 * Отпустили OK. Возвращает true, если нажатие было на карточке с удержанием
 * (тогда остальной разбор keyup не нужен).
 */
function finishOkHold() {
    if (isCustomFilterMenuOpen()) return false;
    var s = currentScreen();

    // Долгое OK на карточке торрента: отпустили — либо обычный клик,
    // либо ничего, если удаление уже отработало по таймеру
    if (s === 'torrents') {
        var focused = document.querySelector('.focused');
        var sameCard = focused && okHoldFocused && focused === okHoldFocused;
        clearOkHold();
        if (!okHoldHandled && sameCard && focused.classList.contains('torrent-card')) focused.click();
        okHoldHandled = false;
        okHoldFocused = null;
        return true;
    }

    // То же для карточки истории (главная, каталог) и раздачи в выдаче
    // поиска: отпустили до срока — обычное OK, после удаления или
    // открытия окна серий по таймеру — ничего
    if (okHoldFocused && (s === 'home' || s === 'catalog' || s === 'search')) {
        var hSame = document.querySelector('.focused') === okHoldFocused;
        var hDone = okHoldHandled;
        clearOkHold();
        okHoldHandled = false;
        okHoldFocused = null;
        if (!hDone && hSame) onOk();
        return true;
    }
    return false;
}

function isElementFullyVisible(el, container) {
    if (!el || !container) return true;

    var r = el.getBoundingClientRect();
    var cr = container.getBoundingClientRect();
    // Лента серий торрента сдвигает transform саму себя: без поправки плитка
    // левее окна считалась видимой, и шаг влево ленту не двигал
    if (container._txTrack === container) {
        var crShift = getScrollX(container);
        cr = { left: cr.left + crShift, right: cr.right + crShift, top: cr.top, bottom: cr.bottom, width: cr.width, height: cr.height };
    }

    // Определяем тип контейнта
    var isRowVp = !!(container.classList && container.classList.contains('catalog-row-viewport'));
    var isH = isRowVp ||
        container.id === 'files-list' ||
        container.id === 'catalog-detail-episodes-wrap' ||
        container.id === 'catalog-detail-crew-wrap' ||
        container.id === 'catalog-detail-collection-wrap' ||
        container.id === 'catalog-detail-actors-wrap' ||
        container.id === 'catalog-detail-recommendations-wrap' ||
        container.id === 'catalog-detail-trailers-wrap';

    if (isH) {
        // Для горизонтальных списков проверяем горизонтальную И вертикальную видимость
        var hp = 45;  // горизонтальный отступ от краёв контейнера
        var vp = 65;  // вертикальный отступ от краёв экрана

        // По позиции ПОКОЯ, а не по текущей: см. pendingScrollDelta
        var dx = pendingScrollDeltaX(container);
        var dy = pendingScrollDelta(isRowVp ? getEl('main-container') : getEl('detail-view'));

        var isHorizVisible = (r.left - dx) >= cr.left + hp && (r.right - dx) <= cr.right - hp;
        var isVertVisible = (r.top - dy) >= vp && (r.bottom - dy) <= (window.innerHeight - vp);

        return isHorizVisible && isVertVisible;
    }

    // Для вертикальных списков проверяем вертикальную видимость
    var dv = pendingScrollDelta(container);
    return (r.top - dv) >= cr.top + 35 && (r.bottom - dv) <= cr.bottom - 35 &&
        r.left >= cr.left + 25 && r.right <= cr.right - 25;
}

// ==================== ГОРИЗОНТАЛЬНАЯ ПРОКРУТКА ====================

/**
 * Пока твин прокрутки в полёте, getBoundingClientRect отдаёт позицию «на
 * полпути» — и проверки видимости врут. Именно из-за этого при быстрых коротких
 * нажатиях анимация пропадала через шаг: очередное нажатие видело карточку уже
 * «видимой» (её дотягивал предыдущий твин), прокрутку не запускало, страница
 * замирала там, где её застали, а следующий шаг снова уезжал с анимацией.
 *
 * Поэтому запускаемые твины помечают свою цель, а решения принимаются по
 * позиции ПОКОЯ: текущая минус то, что осталось дотянуть. Пометка живёт ровно
 * длительность твина (+ небольшой запас на кадр).
 */
function markPendingScroll(el, key, value, duration) {
    if (!el) return;
    el[key] = value;
    el[key + 'Until'] = Date.now() + Math.round(duration * 1000) + 50;
}

function clearPendingScroll(el, key) {
    if (!el) return;
    el[key] = null;
    el[key + 'Until'] = 0;
}

/**
 * На сколько картинка сейчас отстаёт от позиции покоя (px, + вниз): видимое
 * положение = покой − это число. Для твина — сколько он ещё дотянет; для
 * FLIP-прокрутки сетки — текущий сдвиг содержимого (flipCurrentY).
 * Прямоугольник «в покое» везде считается как живой rect минус это число.
 */
function pendingScrollDelta(el) {
    if (isFlipInFlight(el)) return flipCurrentY(el);
    if (!el || typeof el._navPendTop !== 'number') return 0;
    if (Date.now() > el._navPendTopUntil) return 0;
    return el._navPendTop - el.scrollTop;
}

/**
 * Куда встанет вертикальная прокрутка. У твина scrollTop — середина пути, и
 * покой — это scrollTop плюс остаток. У FLIP scrollTop уже стоит в покое, а
 * едет только картинка.
 */
function scrollRestTop(el) {
    if (!el) return 0;
    if (isFlipInFlight(el)) return el.scrollTop;
    return el.scrollTop + pendingScrollDelta(el);
}

/* ============ FLIP-ПРОКРУТКА СЕТКИ КАТЕГОРИИ ============
 *
 * Сетку по вертикали двигает не твин scrollTop на requestAnimationFrame, а
 * CSS-переход transform — его ведёт композитор, и сетка едет ровно, даже когда
 * основной поток занят (вставка постеров, смена фокуса, разворот чанка). Тот же
 * выигрыш, что у рядов Главной (isTxScroller ниже).
 *
 * Приём FLIP: scrollTop сразу ставится в конечную позицию, а содержимое
 * (#content-catalog) в тот же миг сдвигается transform'ом обратно — туда, где
 * было видно, — и переходом возвращается к нулю. Поэтому scrollTop всё время
 * равен позиции ПОКОЯ: чанковая виртуализация, наблюдатели постеров и
 * подгрузка страниц видят место назначения сразу, а нативная прокрутка (колесо,
 * палец) работает как раньше. Посреди перехода живые прямоугольники сдвинуты на
 * текущий transform — его отдаёт pendingScrollDelta, и все расчёты «в покое»
 * сходятся без отдельных веток.
 *
 * Где работает (flipContentFor), только с AppState.gridScrollTransform (по
 * умолчанию включён, ?gridtx=0 — выключить на заход):
 *   • сетка категории — #main-container, сдвигается #content-catalog;
 *   • «Мои торренты» — #main-container, сдвигается #content-torrents;
 *   • выдача поиска — #search-results, сдвигается её обёртка
 *     .search-results-body (renderSearchResults / displayGlobalSearchResults
 *     в torrents.js кладут всю выдачу в неё);
 *   • сцена карточки (cinema) — #detail-view, сдвигаются панель и нижние
 *     ленты. Не их общий родитель #catalog-detail-extra: в нём же неподвижный
 *     кадр (position: fixed), а transform у предка увёз бы кадр вместе со
 *     сценой. Раньше сцену крутил твин scrollTop на requestAnimationFrame —
 *     на слабом ТВ первый шаг вниз шёл ~15 кадрами в секунду: каждый кадр
 *     твина ждал основной поток, занятый первой растеризацией лент.
 * Состояние на контейнере прокрутки: _flipEl — ведущий сдвигаемый элемент
 * (по нему читается текущий сдвиг), _flipEls — все сдвигаемые, _flipUntil —
 * срок перехода по стенным часам.
 */
function flipContentFor(el) {
    if (!el || !window.AppState || !AppState.gridScrollTransform) return null;
    if (el.id === 'main-container') {
        var s = AppState.currentScreen;
        if (s === 'catalog') {
            if (!window.catalogState || !catalogState.currentCatalog) return null;
            var grid = getEl('catalog-grid');
            return (grid && grid.style.display !== 'none') ? getEl('content-catalog') : null;
        }
        if (s === 'torrents') {
            var ct = getEl('content-torrents');
            return (ct && !ct.hidden) ? ct : null;
        }
        return null;
    }
    if (el.id === 'search-results') {
        // Обёртка — единственный ребёнок: служебные сообщения выдачи («Ищем…»,
        // «Ничего не найдено») пишутся прямо в контейнер, их двигать незачем
        var body = el.firstElementChild;
        return (body && body.classList.contains('search-results-body') && !body.nextElementSibling) ? body : null;
    }
    if (el.id === 'detail-view') {
        if (!el.classList.contains('detail-cinema') || !el.classList.contains('catalog-detail-mode')) return null;
        var extra = getEl('catalog-detail-extra');
        var panel = extra && extra.querySelector('.catalog-detail-panel');
        var below = getEl('detail-cinema-below');
        return (panel && below && panel.parentNode === extra && below.parentNode === extra) ? [panel, below] : null;
    }
    return null;
}

/** Сдвигаемые элементы: flipContentFor отдаёт один элемент или список */
function flipList(content) {
    if (!content) return [];
    return content.nodeType === 1 ? [content] : content;
}

/* Кривая перехода сцены карточки — кубическая Эрмита, как у твина
 * (easeScroll в animations.js): y(p) = (p³ − 2p² + p)·m0 + 3p² − 2p³.
 * m0 = 0 — плавная ступенька (почти sine.inOut), m0 > 0 — старт с той
 * скоростью, с которой ехал прерванный переход. В CSS это ровно
 * cubic-bezier(1/3, m0/3, 2/3, 1). */
function flipHermiteY(m0, p) {
    return (p * p * p - 2 * p * p + p) * m0 + 3 * p * p - 2 * p * p * p;
}

function flipHermiteSlope(m0, p) {
    return (3 * p * p - 4 * p + 1) * m0 + 6 * p - 6 * p * p;
}

/** Доля времени, на которой кривая прошла долю пути y (кривая монотонна при m0 ≤ 3) */
function flipHermiteTimeAt(m0, y) {
    var lo = 0, hi = 1;
    for (var i = 0; i < 24; i++) {
        var mid = (lo + hi) / 2;
        if (flipHermiteY(m0, mid) < y) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
}

function isFlipScroller(el) {
    return !!flipContentFor(el);
}

/* Срок перехода (_flipUntil) — это предсказание: заказ + длительность + 50 мс.
 * На слабом ТВ переход стартует позже — основной поток ещё занят шагом
 * (разворот чанка, постеры), и к сроку сетка бывает сдвинута на десятки и
 * сотни px. Если считать её в этот момент стоящей, расчёты «в покое» берут
 * сдвинутый прямоугольник за настоящий: доводка прижатия (catalogGridPinTarget)
 * уводила строку вверх, к середине экрана, а следующий шаг стартовал прыжком.
 *
 * Поэтому сразу после срока, в окне FLIP_SETTLE_GRACE_MS, спрашиваем сам
 * transform. Это стиль одного элемента, без раскладки, и только в коротком
 * окне после шага — на ходу и в покое лишней работы нет. */
var FLIP_SETTLE_GRACE_MS = 600;

function isFlipInFlight(el) {
    if (!el || !el._flipEl) return false;
    var until = el._flipUntil || 0;
    if (!until) return false;
    var now = Date.now();
    if (now < until) return true;
    if (now > until + FLIP_SETTLE_GRACE_MS) return false;
    return Math.abs(flipCurrentY(el)) >= 0.5;
}

/* Сдвиг читается из getComputedStyle — это пересчёт стилей, а за одно нажатие
 * его спрашивают несколько раз (isFlipInFlight, pendingScrollDelta, расчёты
 * прижатия), и между вопросами фокус уже переставил классы: каждый раз
 * пересчёт заново. Профиль на приставке: ~5 мс на нажатие в сетке. Значение
 * зависит только от часов анимаций, а они до следующего кадра стоят, — помним
 * его, пока часы те же. flipApply и снятие сдвига память сбрасывают. */
var flipYMemo = { el: null, at: -1, y: 0 };

/* Сетку двигает Web Animations (element.animate), если он есть: тогда сдвиг
 * на ходу считается по currentTime анимации и известной кривой — без
 * getComputedStyle, то есть без пересчёта стилей посреди нажатия. Заодно
 * переходу не нужен принудительный пересчёт стилей на старте (у CSS-перехода
 * начальный сдвиг приходилось «закреплять» чтением стиля, см. flipApply).
 * Профиль на TCL/RTD288O: оба чтения вместе — ~5 мс на шаг сетки. */
var FLIP_WAAPI = typeof Element !== 'undefined' && !!Element.prototype &&
    typeof Element.prototype.animate === 'function';

/** Сдвиг по записи анимации flipApply (WAAPI): px, 0 — доехал или снят */
function flipAnimY(el) {
    var a = el._flipAnim, r = el._flipRec;
    if (!a || !r) return 0;
    var ps = a.playState;
    if (ps === 'finished' || ps === 'idle') return 0;
    // Пока анимация ждёт старта, currentTime — 0 (или null в старых движках)
    var ct = typeof a.currentTime === 'number' ? a.currentTime : 0;
    var p = r.dur > 0 ? (ct - r.delay) / r.dur : 1;
    if (p <= 0) return r.offset;
    if (p >= 1) return 0;
    var y = (r.m0 === null) ? p : flipHermiteY(r.m0, p);
    return r.offset * (1 - y);
}

/** Снять анимации сдвига контейнера (WAAPI) */
function cancelFlipAnims(sc) {
    var list = sc._flipAnims;
    sc._flipAnims = null;
    sc._flipAnim = null;
    sc._flipRec = null;
    if (!list) return;
    for (var i = 0; i < list.length; i++) {
        try { list[i].cancel(); } catch (e) { }
    }
}

/** Текущий сдвиг содержимого посреди перехода (px) */
function flipCurrentY(el) {
    if (el._flipAnim) return flipAnimY(el);
    var at = (document.timeline && typeof document.timeline.currentTime === 'number') ? document.timeline.currentTime : -1;
    if (at >= 0 && flipYMemo.el === el && flipYMemo.at === at) return flipYMemo.y;
    var t = window.getComputedStyle(el._flipEl).transform || '';
    var m = /^matrix(3d)?\(([^)]+)\)/.exec(t);
    var v = m ? parseFloat(m[2].split(',')[m[1] ? 13 : 5]) : 0;
    if (isNaN(v)) v = 0;
    flipYMemo.el = el; flipYMemo.at = at; flipYMemo.y = v;
    return v;
}

/* ============ ПЕРЕХВАТ ПЕРЕХОДА НА ХОДУ — БЕЗ ОТКАТА НАЗАД ============
 *
 * Сетку (FLIP) и ленты (transform трека) двигает CSS-переход на композиторе.
 * Новый шаг посреди движения перезапускает переход с позиции, которую основной
 * поток видит в момент нажатия. Но стартует новый переход только после
 * коммита кадра — когда основной поток разберёт нажатие (фокус, стили,
 * раскладка, отрисовка): на слабом ТВ это десятки миллисекунд. Всё это время
 * композитор вёл прежний переход дальше, а потом картинка возвращалась к
 * позиции «на момент нажатия» и ехала снова. При частых нажатиях — откат на
 * каждом шаге: рябь «старт-отмена-старт».
 *
 * Лечится отрицательной задержкой перехода: он начинается сразу с той
 * доли пути, которую проехал бы за время разбора нажатия, — и продолжает
 * движение с того места, где его застал коммит. Само это время (lag) меряется
 * на ходу, по каждому перехвату: из текущего значения transform видно, когда
 * на самом деле стартовал прежний переход, а момент его заказа известен.
 * Хранится на контейнере — у сетки и у ленты цена шага разная. Сглаживание —
 * пополам со старым значением, предел — TX_LAG_MAX_MS.
 *
 * Время — по часам анимаций документа (document.timeline): по ним же
 * getComputedStyle отдаёт промежуточный transform, и обе метки сходятся.
 */
var TX_LAG_MAX_MS = 150;
// Та же задержка, общая на все ленты, — для темпа шагов (markNavStep). Не
// меньше кадра: твин на requestAnimationFrame (вертикаль карточки, ряды
// каталога) тоже трогается не раньше следующего кадра, а его не меряем
var NAV_SCROLL_LAG_MIN_MS = 17;
var navScrollLagMs = NAV_SCROLL_LAG_MIN_MS;

function animClockNow() {
    var tl = document.timeline;
    if (tl && typeof tl.currentTime === 'number') return tl.currentTime;
    return (window.performance && performance.now) ? performance.now() : Date.now();
}

/**
 * Обновить оценку lag по перехваченному переходу. prog — доля пройденного пути
 * по текущему transform (0..1). Края не берём: там переход ещё не стартовал или
 * уже доехал, и времени старта из них не узнать.
 */
function noteTxLag(el, prog) {
    var r = el._txRun;
    if (!r || !(prog > 0.02 && prog < 0.98)) return;
    // Прогресс = (t − старт − задержка) / длительность
    var started = animClockNow() - prog * r.dur - r.delay;
    var lag = started - r.at;
    if (!(lag >= 0)) lag = 0;
    if (lag > TX_LAG_MAX_MS) lag = TX_LAG_MAX_MS;
    el._txLag = (typeof el._txLag === 'number') ? (el._txLag + lag) / 2 : lag;
    navScrollLagMs = Math.max(NAV_SCROLL_LAG_MIN_MS, (navScrollLagMs + lag) / 2);
}

/**
 * Строка transition для перехода длительностью duration (с): при перехвате на
 * ходу (moving) — с отрицательной задержкой на оценку lag, но не больше
 * половины пути, чтобы короткая доводка не схлопнулась в скачок. С места —
 * без задержки: лента стояла, и забег вперёд на старте читался бы прыжком.
 * Заодно запоминает, когда и как переход заказан.
 */
function txTransition(el, duration, moving, timing) {
    var dur = duration * 1000;
    var lead = moving ? Math.min(el._txLag || 0, dur / 2) : 0;
    el._txRun = { at: animClockNow(), dur: dur, delay: -lead };
    return 'transform ' + duration + 's ' + (timing || 'linear') + (lead >= 1 ? ' ' + (-Math.round(lead)) + 'ms' : '');
}

/**
 * Прокрутить el до top. duration в секундах; 0 — сразу. Новый шаг посреди
 * перехода продолжает с того места, которое сейчас ВИДНО, а не с начала.
 * ease 'sine.inOut' (сцена карточки) — мягкий разгон и торможение, перехват
 * на ходу — с текущей скоростью (кривая Эрмита, см. flipHermiteY); иначе
 * переход линейный, как у всей навигации.
 */
function flipApply(el, top, duration, ease) {
    var content = flipContentFor(el);
    if (!content) { el.scrollTop = top; return; }
    var list = flipList(content);
    var lead = list[0];
    // Твин с прежнего экрана здесь не нужен — ехать будет переход
    if (typeof Animations !== 'undefined' && Animations.stopScrollTween) Animations.stopScrollTween(el);
    clearPendingScroll(el, '_navPendTop');

    var curY = isFlipInFlight(el) ? flipCurrentY(el) : 0;
    var visual = el.scrollTop - curY;
    // Доля времени прежнего перехода: у линейного она равна доле пути, у
    // кривой — по обратной функции
    var prev = el._flipCurve;
    var pathDone = (curY && el._flipOffset) ? 1 - curY / el._flipOffset : 0;
    var timeDone = prev ? flipHermiteTimeAt(prev.m0, pathDone) : pathDone;
    // Перехват на ходу — заодно меряем, насколько старт прежнего перехода
    // отстал от его заказа (см. noteTxLag)
    if (curY && el._flipOffset) noteTxLag(el, timeDone);
    // Контейнер тот же, а сдвигаемое содержимое другое (сменился экран в
    // #main-container) — прежнее отпускаем, иначе его сдвиг так и остался бы
    if (el._flipEl && el._flipEl !== lead) releaseFlipEls(el);
    // Прежнюю анимацию снимаем после замера curY: новая стартует с того же места
    if (FLIP_WAAPI) cancelFlipAnims(el);
    flipYMemo.el = null;                        // сдвиг сейчас поменяется
    el._flipEl = lead;
    el._flipEls = list;
    var i;
    for (i = 0; i < list.length; i++) {
        // Слой у содержимого постоянный, а не на время движения: появление и
        // снятие слоя на каждом шаге — растеризация всей сетки заново
        if (!list[i].classList.contains('grid-tx')) list[i].classList.add('grid-tx');
        // Запись того же значения — тоже мутация инлайн-стиля, а с ней
        // инвалидация стилей элемента; пишем только когда меняется
        if (list[i].style.transition !== 'none') list[i].style.transition = 'none';
    }

    var prevOffset = el._flipOffset || 0;
    el.scrollTop = top;
    var rest = el.scrollTop;                     // у краёв браузер обрежет сам
    var offset = Math.round(rest - visual);
    if (!(duration > 0) || Math.abs(offset) < 1) {
        for (i = 0; i < list.length; i++) if (list[i].style.transform) list[i].style.transform = '';
        el._flipUntil = 0;
        el._flipOffset = 0;
        el._flipCurve = null;
        return;
    }

    var timing = null, curve = null;
    if (ease === 'sine.inOut') {
        var m0 = 0;
        // Прежний ехал в ту же сторону — подхватываем его скорость; навстречу —
        // разворот, честнее с нуля (как у твина в animations.js)
        if (curY && prevOffset * offset > 0 && el._txRun) {
            var slope = prev ? flipHermiteSlope(prev.m0, timeDone) : 1;
            var v0 = Math.abs(prevOffset) * slope / el._txRun.dur;     // px/мс
            m0 = v0 * duration * 1000 / Math.abs(offset);
            // Путь короткий для такой скорости: доезжаем быстрее, а не тормозим
            if (m0 > 3) { duration = duration * 3 / m0; m0 = 3; }
        }
        curve = { m0: m0 };
        timing = 'cubic-bezier(0.3333,' + (m0 / 3).toFixed(4) + ',0.6667,1)';
    }

    if (FLIP_WAAPI) {
        flipAnimate(el, list, offset, duration, curY !== 0, timing, curve);
        return;
    }

    for (i = 0; i < list.length; i++) list[i].style.transform = 'translate3d(0,' + offset + 'px,0)';
    // Начальный сдвиг должен примениться до перехода, иначе браузер склеит
    // обе записи стиля и поедет из нуля в ноль. Читаем стиль, не геометрию —
    // это пересчёт стилей одного элемента, без раскладки
    for (i = 0; i < list.length; i++) window.getComputedStyle(list[i]).transform;
    el._flipOffset = offset;
    el._flipCurve = curve;
    var tr = txTransition(el, duration, curY !== 0, timing);
    for (i = 0; i < list.length; i++) {
        list[i].style.transition = tr;
        list[i].style.transform = 'translate3d(0,0,0)';
    }
    el._flipUntil = Date.now() + Math.round(duration * 1000) + 50;
}

/**
 * Переход сдвига через Web Animations: из translate(offset) в покой. Ключевые
 * кадры заданы явно, поэтому начальный сдвиг не нужно «закреплять» чтением
 * стиля, как у CSS-перехода. Задержка и кривая — те же, что дал бы
 * txTransition: отрицательная задержка при перехвате на ходу, линейно или
 * Эрмита (cubic-bezier(1/3, m0/3, 2/3, 1)). Анимация идёт на композиторе;
 * по её окончании остаётся базовый стиль — тот же translate3d(0,0,0), что
 * оставлял переход.
 */
function flipAnimate(el, list, offset, duration, moving, timing, curve) {
    var dur = duration * 1000;
    var lead = moving ? Math.min(el._txLag || 0, dur / 2) : 0;
    if (lead < 1) lead = 0;
    el._txRun = { at: animClockNow(), dur: dur, delay: -lead };
    var opts = { duration: dur, delay: -lead, easing: timing || 'linear', fill: 'none' };
    var frames = [
        { transform: 'translate3d(0,' + offset + 'px,0)' },
        { transform: 'translate3d(0,0,0)' }
    ];
    var anims = [];
    for (var i = 0; i < list.length; i++) {
        if (list[i].style.transform !== 'translate3d(0px, 0px, 0px)') list[i].style.transform = 'translate3d(0,0,0)';
        try { anims.push(list[i].animate(frames, opts)); } catch (e) { }
    }
    el._flipAnims = anims;
    el._flipAnim = anims[0] || null;
    el._flipRec = { offset: offset, dur: dur, delay: -lead, m0: curve ? curve.m0 : null };
    el._flipOffset = offset;
    el._flipCurve = curve;
    el._flipUntil = Date.now() + Math.round(dur) + 50;
}

/** Снять сдвиг со всех сдвигаемых элементов контейнера */
function releaseFlipEls(sc) {
    flipYMemo.el = null;
    if (FLIP_WAAPI) cancelFlipAnims(sc);
    var list = sc._flipEls || (sc._flipEl ? [sc._flipEl] : []);
    for (var i = 0; i < list.length; i++) {
        list[i].style.transition = 'none';
        list[i].style.transform = '';
    }
}

/**
 * Сетку закрыли или прокрутку поставили мимо FLIP — сдвиг содержимого снимаем.
 * el — контейнер прокрутки; по умолчанию #main-container.
 */
function resetGridScrollTransform(el) {
    var sc = (el && el.nodeType === 1) ? el : getEl('main-container');
    if (!sc || !sc._flipEl) return;
    releaseFlipEls(sc);
    sc._flipUntil = 0;
    sc._flipCurve = null;
}
window.resetGridScrollTransform = resetGridScrollTransform;

/** То же по горизонтали, в координатах scrollLeft */
function pendingScrollDeltaX(container) {
    if (!container || typeof container._navPendX !== 'number') return 0;
    if (Date.now() > container._navPendXUntil) return 0;
    return container._navPendX - getScrollX(container);
}

/**
 * Длительность шага из расстояния — единственный источник длительности для всей
 * навигационной прокрутки. Скорость постоянна, значит шаг подлиннее занимает
 * пропорционально больше времени, а не проезжает то же расстояние рывком.
 * Дальше maxDuration это перестаёт быть движением и становится ожиданием —
 * такие переезды делаем мгновенно (см. maxDuration).
 *
 * Скорость в SCROLL_SMOOTH подобрана под экран высотой 720 CSS px. На 1080 и
 * выше карточки и строки во столько же раз крупнее, и без поправки тот же шаг
 * ехал в полтора раза дольше, а всё, что вылезало за maxDuration (широкие
 * плитки, строка сетки), ставилось сразу — «резкий переход». Поэтому скорость
 * растёт с высотой экрана (scrollSpeedScale): шаг занимает то же время, что и
 * на 720. Ниже 720 поправки нет — там движение и так было плавным.
 *
 * @param {number} distance сколько px предстоит проехать (знак не важен)
 * @param {number} speed    px/с при высоте 720; 0 — «мгновенно», режим none из ui-customizer
 * @returns {number} секунды; 0 — поставить позицию сразу, без анимации
 */
var SCROLL_SPEED_BASE_H = 720;
var _scrollSpeedScale = 0;

function scrollSpeedScale() {
    if (!_scrollSpeedScale) {
        var h = window.innerHeight || document.documentElement.clientHeight || SCROLL_SPEED_BASE_H;
        _scrollSpeedScale = Math.max(1, h / SCROLL_SPEED_BASE_H);
    }
    return _scrollSpeedScale;
}
// Пересчёт — лениво, на следующем шаге: размер окна меняют редко (поворот
// телефона, окно на ПК), а читать его на каждом шаге незачем
window.addEventListener('resize', function () { _scrollSpeedScale = 0; });

function speedDuration(distance, speed) {
    if (!(speed > 0)) return 0;
    var d = Math.abs(distance || 0) / (speed * scrollSpeedScale());
    if (d > SCROLL_SMOOTH.maxDuration) return 0;    // не поездка, а смена места
    return Math.max(SCROLL_SMOOTH.minDuration, d);
}

/**
 * Шаг с прокруткой длиннее пола отодвигает следующий на свою длительность:
 * принимать его раньше, чем доедет твин, нельзя — фокус уйдёт вперёд быстрее,
 * чем едет лента, разрыв будет копиться, и прокрутке придётся его нагонять, а
 * нагон и есть ускорение.
 *
 * Пол на шаг ставит acceptNavStep, здесь срок только продлевается. Ничего не
 * теряется: шаг, пришедший раньше срока, откладывается, а не отбрасывается.
 */
function markNavStep(duration) {
    if (!navStepArmed || !(duration > 0)) return;
    navStepArmed = false;
    // Прокрутка короче пола (доводка на несколько px) не должна разрешать
    // следующий шаг раньше пола, поставленного acceptNavStep.
    //
    // Но и сам срок — без lead: прокрутка стартует не в момент заказа, а после
    // разбора нажатия (navScrollLagMs), и доезжает настолько же позже. Шаг,
    // принятый ровно в конец срока, стартовал бы, когда прежняя прокрутка уже
    // стоит, — на каждом стыке лента замирала на кадр-два: рябь при частых
    // нажатиях. Принятый на lead раньше, он перехватывает её на ходу, а
    // перехват продолжает движение без отката (txTransition, tweenScroll).
    var ms = Math.min(NAV_STEP_MAX_WAIT_MS, Math.round(duration * 1000));
    var lead = Math.min(navScrollLagMs, ms / 2);
    navStepUntil = Math.max(navStepAt + NAV_STEP_BASE_MS, Date.now() + ms) - lead;
}

/**
 * Единый пропускник шагов навигации — через него проходят оба пути: и стрелки
 * пульта (setupFocusRescue → ScreenStrategies), и запасной navigate().
 *
 * Раньше притормаживание жило внутри navigate() и на телевизоре не работало
 * вовсе: перехватчик забирает стрелки в фазе захвата и до navigate() они не
 * доходят. Отсюда и разный темп — движение шло со скоростью автоповтора, а
 * скорость прокрутки была ни при чём.
 *
 * Шаг, пришедший раньше срока, не отбрасывается, а откладывается до него
 * (queueNavStep), поэтому осознанное «тук-тук» не теряется — оно просто едет
 * с той же скоростью, что и всё остальное.
 *
 * @param {string} direction  'up' | 'down' | 'left' | 'right'
 * @param {Function} [run]    чем повторить отложенный шаг; по умолчанию navigate
 * @returns {boolean} true — шаг можно делать прямо сейчас
 */
function acceptNavStep(direction, run) {
    if (NAV_PACED_SCREENS.indexOf(currentScreen()) === -1) return true;
    var now = Date.now();
    if (now < navStepUntil) { queueNavStep(direction, run); return false; }
    navStepUntil = now + NAV_STEP_BASE_MS;
    navStepAt = now;
    navStepArmed = true;
    return true;
}

/** Прокрутка, начатая этим шагом навигации (а не фоном) — см. navStepAt */
function isNavStepScroll() {
    return navStepAt > 0 && (Date.now() - navStepAt) <= NAV_STEP_SCROLL_WINDOW_MS;
}

/**
 * Длительность прокрутки шага: ровно NAV_STEP_BASE_MS, сколько бы px ни
 * пришлось проехать. Без этой поправки шаг с прокруткой и шаг без неё шли
 * вразнобой — при speedY 1500 строка в 490px едет 0.33с, карточка ряда при
 * speedX 900 — 0.31с, а шагу, которому прокручивать нечего, доставался ровно
 * срок NAV_STEP_BASE_MS. Теперь под этот срок подогнано и то, и другое.
 *
 * Поправка касается ТОЛЬКО шагов навигации: всё прочее (краевая прокрутка мышью,
 * восстановление позиции при возврате, сборка рядов) едет с постоянной
 * скоростью, как и ехало.
 *
 * Мгновенный переезд остаётся мгновенным: 0 приходит либо от режима «none» в
 * ui-customizer, либо от maxDuration — «это не поездка, а смена места».
 *
 * @param {number} natural  длительность по постоянной скорости, сек (0 — сразу)
 * @param {number} target   срок шага с поправкой на режим прокрутки, сек
 */
function navStepScrollDuration(natural, target) {
    if (!(natural > 0) || !(target > 0)) return natural;
    if (!isNavStepScroll()) return natural;
    // Ускорять сильнее, чем в NAV_STEP_MAX_SPEEDUP раз, не даём — см. константу
    return Math.max(target, natural / NAV_STEP_MAX_SPEEDUP);
}

/**
 * Шаг навигации через стратегию экрана — основной путь стрелок пульта
 * (setupFocusRescue). Пропускник внутри, как и в navigate(): тогда отложенный
 * шаг, повторённый из очереди, проходит ровно ту же проверку и так же взводит
 * пол для следующего.
 */
function runScreenNavigation(direction) {
    if (!acceptNavStep(direction, runScreenNavigation)) return;
    var strategy = ScreenStrategies[currentScreen()];
    if (strategy && strategy.handleNavigation) strategy.handleNavigation(direction);
}

/**
 * Шаг, пришедший раньше времени, ждёт своей очереди.
 *
 * Направление хранится одно, последнее: при зажатой кнопке автоповтор успевает
 * прислать несколько тиков за время одного твина, и все они схлопываются в один
 * шаг — это и есть притормаживание. Ничего не теряется из того, что человек
 * успел бы заметить: лента всё равно едет не быстрее своей скорости.
 */
function queueNavStep(direction, run) {
    navQueuedDirection = direction;
    navQueuedRun = run || null;
    navQueuedScreen = currentScreen();
    if (navQueueTimer) return;
    navQueueTimer = setTimeout(function () {
        navQueueTimer = null;
        var d = navQueuedDirection, r = navQueuedRun, sc = navQueuedScreen;
        navQueuedDirection = null;
        navQueuedRun = null;
        navQueuedScreen = null;
        if (!d) return;
        // Экран сменился, пока шаг ждал (нажали OK, ушли назад) — отложенное
        // движение относилось к прежнему списку, повторять его незачем.
        if (sc && sc !== currentScreen()) return;
        if (r) r(d); else navigate(d);
    }, Math.max(0, navStepUntil - Date.now()) + 1);
}

/**
 * Режим анимации горизонтальной прокрутки из ui-customizer: none | fast | smooth.
 * На самых слабых устройствах плавную прокрутку хочется укоротить или убрать
 * вовсе, поэтому выбор оставлен пользователю. Отличать устройства из кода
 * нельзя, а поведение по умолчанию не меняется.
 *
 * Без кэша: это чтение строки пару раз на нажатие. getColumns кэшируется только
 * потому, что читает вычисленные стили — здесь инвалидация не нужна.
 *
 * @returns {string} 'none' | 'fast' | 'smooth'
 */
function getScrollAnimMode() {
    try {
        if (window.UICustomizer && typeof window.UICustomizer.getScrollAnim === 'function') {
            var mode = window.UICustomizer.getScrollAnim();
            if (mode === 'none' || mode === 'fast' || mode === 'smooth') return mode;
        }
    } catch (e) { }
    return 'smooth';
}

/** Скорость горизонтали с поправкой на режим: none — мгновенно, fast — вдвое быстрее */
function scrollAnimSpeedX(speed) {
    var mode = getScrollAnimMode();
    if (mode === 'none') return 0;
    if (mode === 'fast') return speed * 2;
    return speed;
}

/** То же для явно заданной длительности (краевая прокрутка мышью в home.js) */
function scrollAnimDurationX(duration) {
    var mode = getScrollAnimMode();
    if (mode === 'none') return 0;
    if (mode === 'fast' && typeof duration === 'number') return duration * 0.5;
    return duration;
}

/**
 * Горизонталь работает ровно тем же механизмом, что и вертикаль: scrollLeft
 * нативного скроллера тянет applyScroll → Animations.tweenScroll.
 *
 * Раньше карусели рядов были исключением — вьюпорт с overflow: hidden, а
 * позиция жила в transform внутреннего трека (.catalog-row-track), в расчёте на
 * то, что кадр обойдётся композитору дешевле твина scrollLeft. На Android TV
 * вышло наоборот: трек — это весь ряд целиком (два десятка карточек, ~5000×490),
 * и анимация трансформации на время твина поднимала его в отдельный слой, а по
 * окончании отпускала. То есть на КАЖДОЕ нажатие стрелки телевизор растрирует
 * многомегапиксельную текстуру, а потом перерисовывает ряд обратно — отсюда
 * рывки и задержки, которых у вертикальной прокрутки нет. Нативный скроллер
 * рисует только окно вьюпорта и умеет сдвигать уже нарисованное.
 *
 * Исключение — ряды Главной (AppState.homeRowTransform, по умолчанию включён,
 * см. ниже isTxScroller).
 *
 * @param {Element} container контейнер прокрутки
 */
function getScrollX(container) {
    if (!container) return 0;
    if (isTxScroller(container)) return txCurrentX(container);
    return container.scrollLeft;
}

function getMaxScrollX(container) {
    if (!container) return 0;
    // У окна-обрезки scrollWidth зависит от сдвига трека (сдвинутое влево в
    // прокручиваемую область не входит), поэтому меряем сам трек: у него
    // width: max-content, и transform на offsetWidth не влияет
    if (isTxScroller(container)) {
        // Трек — сама лента (актёры и похожие в карточке, enableDetailRowTransform).
        // У неё overflow: visible, и scrollWidth кончается на последней плитке, без
        // правого отступа: у упора плитка стояла вплотную к краю окна, и рамку
        // фокуса резало. Меряем сами; transform сдвигает плитку и ленту одинаково
        if (container._txTrack === container) {
            var lastTile = container.lastElementChild;
            while (lastTile && !lastTile.offsetWidth) lastTile = lastTile.previousElementSibling;
            if (!lastTile) return 0;
            var tileEnd = lastTile.getBoundingClientRect().right - container.getBoundingClientRect().left;
            var endPad = parseFloat(window.getComputedStyle(container).paddingRight) || 0;
            return Math.max(0, Math.round(tileEnd + endPad - container.clientWidth));
        }
        return Math.max(0, container._txTrack.offsetWidth - container.clientWidth);
    }
    return Math.max(0, container.scrollWidth - container.clientWidth);
}

/*
 * Ряд Главной двигается не твином scrollLeft, а CSS-переходом transform
 * у трека (home.js при включённом AppState.homeRowTransform вешает на вьюпорт
 * класс row-tx и ссылку _txTrack). Твин scrollLeft пишет позицию из
 * requestAnimationFrame, то есть из основного потока, и стоит, пока тот занят
 * вставкой постеров или сменой фокуса. Переход transform ведёт композитор —
 * ряд едет, даже когда основной поток занят.
 *
 * От прошлой попытки с transform (комментарий выше) отличие в слое: трек
 * держит will-change: transform постоянно, а не на время движения. Ряд
 * растрируется один раз, дальше композитор только сдвигает готовую текстуру. На
 * Главной на экране один ряд, остальные display:none — и слой один.
 *
 * Почему только Главная: пока идёт переход, Chrome 66 на каждом основном кадре
 * пересчитывает стиль трека и делает UpdateLayerTree, а его цена растёт с
 * числом PaintLayer во всём документе (у карточек contain: paint). На Главной
 * их мало — невидимые ряды display:none. В каталоге 17 рядов по ~20 карточек,
 * и там transform вышел дороже твина scrollLeft (см. createCatalogRow).
 *
 * Состояние на вьюпорте: _txX — позиция покоя (цель последнего сдвига),
 * _txUntil — срок идущего перехода по стенным часам, как endAt у твина.
 */
function isTxScroller(container) {
    return !!(container && container._txTrack);
}

/** Позиция, которая рисуется сейчас, в координатах scrollLeft */
function txCurrentX(container) {
    var rest = container._txX || 0;
    if (Date.now() >= (container._txUntil || 0)) return rest;
    // Посреди перехода берём промежуточную позицию: getBoundingClientRect
    // карточек отдаёт её же, и расчёт цели в scrollToElementIfNeeded сходится
    // только с ней
    var t = window.getComputedStyle(container._txTrack).transform || '';
    var m = /^matrix(3d)?\(([^)]+)\)/.exec(t);
    if (!m) return rest;
    var v = parseFloat(m[2].split(',')[m[1] ? 12 : 4]);
    return isNaN(v) ? rest : -v;
}

/**
 * Сдвинуть трек на left. duration в секундах; 0 — сразу. Новый сдвиг посреди
 * перехода браузер продолжает с текущей промежуточной позиции, а не с начала
 * (и с поправкой на задержку старта — см. txTransition).
 */
function txApply(container, left, duration) {
    var track = container._txTrack;
    // Дробный сдвиг слоя размывает текст и рамки карточек
    left = Math.round(left);
    if (duration > 0) {
        var inFlight = Date.now() < (container._txUntil || 0);
        var from = inFlight ? txCurrentX(container) : (container._txX || 0);
        var span = (container._txX || 0) - (container._txFrom || 0);
        if (inFlight && span) noteTxLag(container, (from - container._txFrom) / span);
        // Срок с запасом в 50 мс: переход мог уже доехать — тогда это старт
        // с места, а не перехват
        var moving = inFlight && Math.abs(from - (container._txX || 0)) >= 1;
        container._txFrom = from;
        if (moving) {
            // Точку старта ставим сами, как flipApply. Если отдать её браузеру,
            // он берёт значение прежнего перехода на момент СЛЕДУЮЩЕГО пересчёта
            // стилей, а не этого чтения, — и поправка txTransition ложится
            // поверх уже сдвинутой точки: лента прыгала вперёд
            track.style.transition = 'none';
            track.style.transform = 'translate3d(' + (-from) + 'px,0,0)';
            window.getComputedStyle(track).transform;
        }
        track.style.transition = txTransition(container, duration, moving);
        container._txUntil = Date.now() + Math.round(duration * 1000) + 50;
    } else {
        track.style.transition = 'none';
        container._txUntil = 0;
    }
    container._txX = left;
    track.style.transform = 'translate3d(' + (-left) + 'px,0,0)';
}

/**
 * Шаг ленты на одну плитку, px: от левого края первой видимой плитки до
 * второй (ширина плюс зазор). Зовётся только для переезда длиннее
 * maxDuration — редкий путь, две чтения offsetLeft. 0 — плиток меньше двух.
 */
function tileStepPx(container) {
    var track = (container && container._txTrack) || container;
    var a = track && track.firstElementChild;
    while (a && !a.offsetWidth) a = a.nextElementSibling;
    var b = a && a.nextElementSibling;
    while (b && !b.offsetWidth) b = b.nextElementSibling;
    return a && b ? Math.abs(b.offsetLeft - a.offsetLeft) : 0;
}

/** Смещение без анимации (колесо мыши, драг пальцем) */
function setScrollXImmediate(container, left) {
    if (!container) return;
    clearPendingScroll(container, '_navPendX');
    // Жест перебивает твин навигации, иначе тот продолжит тянуть к своей цели
    if (isTxScroller(container)) {
        // scrollLeft браузер обрезает по краям сам, transform — нет.
        // В начало ленты (карточка открывается, resetDetailRowScroll) правый край
        // не нужен: getMaxScrollX меряет плитки, и посреди сборки карточки это
        // две лишние раскладки — на слабом ТВ до 200 мс
        txApply(container, left <= 0 ? 0 : Math.max(0, Math.min(getMaxScrollX(container), left)), 0);
        return;
    }
    if (typeof Animations !== 'undefined' && Animations.stopScrollTween) {
        Animations.stopScrollTween(container);
    }
    container.scrollLeft = left;
}

/**
 * Прокрутка контейнера к позиции left, с обрезкой по краям: цель считают по
 * геометрии карточек, и на последнем экране она уезжает за предел содержимого.
 *
 * @param {number} [duration] явная длительность в секундах. Навигация её НЕ
 *        передаёт — там длительность считается из расстояния, чтобы скорость
 *        была одна (SCROLL_SMOOTH). Явно её задаёт только краевая прокрутка
 *        мышью в home.js, у которой свой темп.
 */
function setScrollX(container, left, smooth, duration) {
    if (!container) return;
    left = Math.max(0, Math.min(getMaxScrollX(container), left));

    // Считаем от позиции ПОКОЯ: посреди твина текущий scrollLeft — это середина
    // пути, и расстояние (а с ним и длительность) вышло бы заниженным
    var rest = getScrollX(container) + pendingScrollDeltaX(container);

    // Срок шага прогоняем через тот же режим прокрутки, что и саму скорость:
    // при 'fast' он вдвое короче, при 'none' обнуляется, и поправка отключается
    // сама собой — там и постоянной скорости нет, позиция ставится сразу.
    if (typeof duration === 'number') {
        duration = scrollAnimDurationX(duration);
    } else {
        var speedX = scrollAnimSpeedX(SCROLL_SMOOTH.speedX);
        var stepDur = speedDuration(left - rest, speedX);
        // Шаг ровно на одну плитку — всегда поездка, даже если плитка шире
        // порога maxDuration: серии в карточке-«сцене» (33,5cu, ~465px на 720 и
        // ~700 на 1080) выходили за него на сотые доли секунды, и каждая
        // переключалась скачком. Едет за maxDuration, чуть быстрее обычного
        if (!stepDur && speedX > 0 && Math.abs(left - rest) <= tileStepPx(container) * 1.05) {
            stepDur = SCROLL_SMOOTH.maxDuration;
        }
        duration = navStepScrollDuration(stepDur, scrollAnimDurationX(NAV_STEP_BASE_MS / 1000));
    }

    var animated = smooth && !_instantScrollDepth && duration > 0;

    // Уже на месте (с учётом идущего твина) — холостой твин не заводим: он
    // ничего не двигает, но держит признак «идёт прокрутка», а на нём висит откладывание
    // постеров (isRowScrollAnimating в catalog.js). Симметрично ветке в
    // applyScroll для scrollTop.
    if (animated && Math.abs(rest - left) < 2) return;

    if (animated) {
        markPendingScroll(container, '_navPendX', left, duration);
        markNavStep(duration);
    } else {
        clearPendingScroll(container, '_navPendX');
    }
    if (isTxScroller(container)) {
        txApply(container, left, animated ? duration : 0);
        return;
    }
    applyScroll(container, { scrollLeft: left }, smooth, duration, SCROLL_SMOOTH.ease);
}

/**
 * Единая точка прокрутки для навигации фокусом.
 *
 * Раньше здесь было три ветки: gsap + ScrollToPlugin, нативный
 * scrollTo({behavior:'smooth'}) и мгновенное присваивание. Плагин убран из
 * index.html (тормозил прокрутку), а нативный плавный скролл на телевизоре не
 * работает — и не дал бы ни задать длительность, ни узнать окончание. Всё идёт
 * через Animations.tweenScroll: маленький твин на requestAnimationFrame,
 * который тянет scrollTop/scrollLeft линейно.
 *
 * Горизонталь идёт сюда же, но через setScrollX — он обрезает цель по краям
 * содержимого и учитывает режим анимации из ui-customizer.
 *
 * @param {Element} container контейнер с прокруткой
 * @param {Object}  vars      scrollTop и/или scrollLeft
 * @param {boolean} smooth    false — прыжком
 * @param {number}  [duration] длительность в секундах. Не передавать — тогда
 *                             считается из расстояния по SCROLL_SMOOTH.speedY,
 *                             то есть с той же скоростью, что и всё остальное
 * @param {string}  [ease]    уже посчитанная кривая
 */
function applyScroll(container, vars, smooth, duration, ease) {
    if (!container || !vars) return;

    // Вертикаль: длительность из расстояния до позиции покоя — единая скорость,
    // а шаг навигации сверх того подгоняется под единый срок (см. NAV_STEP_BASE_MS)
    if (typeof duration !== 'number' && typeof vars.scrollTop === 'number') {
        duration = navStepScrollDuration(
            speedDuration(
                vars.scrollTop - scrollRestTop(container),
                SCROLL_SMOOTH.speedY),
            NAV_STEP_BASE_MS / 1000);
    }

    var animated = smooth && !_instantScrollDepth && typeof duration === 'number' && duration > 0;

    // Уже на месте — твина не заводим.
    //
    // Ветки isTopAnchoredTarget и 'detail-view' в scrollToElementIfNeeded зовут
    // applyScroll с {scrollTop: 0} безусловно, не глядя на текущую позицию. Для
    // первой строки сетки это означало полсекунды твина из нуля в ноль: ничего
    // не двигалось, но признак прокрутки #main-container всё это время отвечал
    // «идёт». А на этом ответе висит откладывание постеров
    // (deferPosterUntilScrollEnds в catalog.js) — весь первый экран сетки стоял
    // пустым ровно на длину холостого твина, перепланируя себя каждый кадр.
    // Заметнее всего это было на входе в фильмографию актёра: сетку собрали,
    // фокус встал на первую карточку, и постеры ждали «прокрутку», которой нет.
    //
    // Позицию покоя считаем с учётом идущего твина (pendingScrollDelta) — тем
    // же способом и с тем же порогом, что scrollCatalogGridCardIntoView.
    // scrollLeft не трогаем: у него своя ветка и свои координаты.
    if (animated && typeof vars.scrollTop === 'number' && vars.scrollLeft === undefined &&
        Math.abs(scrollRestTop(container) - vars.scrollTop) < 2) {
        return;
    }

    if (typeof vars.scrollTop === 'number') {
        if (animated) {
            markPendingScroll(container, '_navPendTop', vars.scrollTop, duration);
            markNavStep(duration);
        } else {
            clearPendingScroll(container, '_navPendTop');
        }
    }

    // Сетка категории — переходом на композиторе (FLIP, см. flipApply)
    if (typeof vars.scrollTop === 'number' && vars.scrollLeft === undefined && isFlipScroller(container)) {
        flipApply(container, vars.scrollTop, animated ? duration : 0, ease);
        return;
    }
    // Прокрутка мимо FLIP, а содержимое ещё сдвинуто — иначе сдвиг остался бы
    // поверх новой позиции до конца перехода
    if (container._flipEl && typeof vars.scrollTop === 'number') resetGridScrollTransform(container);

    if (typeof Animations !== 'undefined' && typeof Animations.tweenScroll === 'function') {
        Animations.tweenScroll(container, vars, {
            duration: animated ? duration : 0,
            ease: ease || SCROLL_SMOOTH.ease
        });
        return;
    }

    // Animations ещё не загружен — ставим позицию сразу, без анимации
    if (typeof vars.scrollTop === 'number') container.scrollTop = vars.scrollTop;
    if (typeof vars.scrollLeft === 'number') container.scrollLeft = vars.scrollLeft;
}

/**
 * Ряд-карусель — самый верхний в своём контейнере (#home-rows / #catalog-rows).
 * Нужно, чтобы фокус на первом ряду поднимал страницу ровно к нулю.
 */
function isFirstRowViewport(viewport) {
    var row = (viewport && viewport.closest) ? viewport.closest('.catalog-row') : null;
    if (!row || !row.parentElement) return false;
    var kids = row.parentElement.children;
    for (var i = 0; i < kids.length; i++) {
        if (!kids[i].classList || !kids[i].classList.contains('catalog-row')) continue;
        return kids[i] === row;   // первый .catalog-row в контейнере
    }
    return false;
}

/**
 * Карточка ряда-карусели каталога (#catalog-rows).
 *
 * Карточки главной тоже .catalog-row-card, но у них свой ключ (data-home-key)
 * и класс .home-card, а раскладкой рядов на главной заведует home.js — её
 * прокрутку трогать нельзя.
 */
function isCatalogRowCard(el) {
    if (!el || !el.classList || !el.classList.contains('catalog-row-card')) return false;
    if (el.classList.contains('home-card')) return false;
    return !!(el.dataset && el.dataset.catalogKey);
}

/** Карточка сетки категории каталога (#catalog-grid), а не ряда-карусели */
function isCatalogGridCard(el) {
    if (!el || !el.classList) return false;
    if (el.classList.contains('catalog-row-card')) return false;
    if (!el.classList.contains('torrent-card')) return false;
    var grid = getEl('catalog-grid');
    return !!(grid && grid.contains(el));
}

/** Карточка из самой верхней строки сетки (#torrents-grid / #catalog-grid) */
function isFirstRowGridCard(target) {
    if (!target || !target.closest) return false;
    var grid = target.closest('#torrents-grid, #catalog-grid');
    if (!grid) return false;
    var cols = grid.id === 'torrents-grid' ? getTorrentGridColumns() : getColumns();
    if (!cols || cols < 1) return false;

    // Каталог: смотрим на НОМЕР ЭЛЕМЕНТА, а не на позицию в DOM.
    //
    // Позиция не годится с тех пор, как сетка виртуализуется чанками
    // (catalog.js): при прокрутке вглубь первые чанки сворачиваются в распорки,
    // и первой в DOM оказывается карточка из середины каталога. По позиции она
    // считалась бы «верхним рядом», и фокус на ней уводил бы страницу в самое
    // начало. Номер элемента от сворачивания не зависит.
    //
    // Заодно это дешевле прежнего обхода grid.querySelectorAll('.torrent-card')
    // с offsetParent до совпадения — а звалось оно дважды на каждое нажатие
    // (проверка в focusEl плюс ветка в scrollToElementIfNeeded).
    if (grid.id === 'catalog-grid') {
        var n = parseInt(target.dataset.catalogIndex, 10);
        return !isNaN(n) && n < cols;
    }

    var all = grid.querySelectorAll('.torrent-card'), seen = 0;
    for (var i = 0; i < all.length; i++) {
        if (all[i] === target) return seen < cols;
        if (all[i].offsetParent !== null) seen++;
    }
    return false;
}

// Зазор под сфокусированной строкой сетки категории. 10px — ровно столько же
// оставляла прежняя прокрутка «вниз» (Animations.scrollToIfNotVisible с
// offset: 10), чтобы движение вниз на ощупь не изменилось.
var CATALOG_GRID_BOTTOM_PAD = 10;

/**
 * Сетка категории: строка под фокусом всегда прижата к НИЖНЕЙ границе.
 *
 * Раньше вниз и вверх работали по-разному, и вверх фокус «плясал»:
 *   • focusEl вообще не звал прокрутку, если элемент уже целиком виден. Идя
 *     вверх, фокус поэтому просто шагал по видимым строкам от нижней к верхней,
 *     не двигая страницу;
 *   • дойдя до верхней видимой строки, он упирался в невидимую, и только тогда
 *     запускалась прокрутка — с direction 'up', то есть прижимала строку к
 *     ВЕРХНЕЙ границе. Дальше фокус так и оставался наверху;
 *   • вдобавок при быстрых нажатиях (твин ещё в полёте) отрабатывала другая
 *     ветка — она просто доводила элемент до ближайшего края, без учёта
 *     направления. Один и тот же шаг давал разный результат.
 *
 * Теперь цель одна и считается всегда: нижний край карточки встаёт на
 * CATALOG_GRID_BOTTOM_PAD выше низа контейнера. У краёв списка цель упирается в
 * ограничители (0 и максимум прокрутки) — у первых строк это верх страницы, у
 * последних низ, иначе прижать к низу нечем.
 *
 * Считаем от позиции ПОКОЯ (pendingScrollDelta), а не от живого rect: посреди
 * твина живой прямоугольник показывает «полпути», и серия быстрых нажатий
 * получалась рваной — та же причина, что и в соседних ветках.
 */
/** Куда должна встать прокрутка, чтобы строка прижалась к низу, и где она
 *  окажется сама по себе (позиция покоя). Порог сравнения — CATALOG_GRID_PIN_EPS. */
function catalogGridPinTarget(el, scrollContainer) {
    var dy = pendingScrollDelta(scrollContainer);
    var restTop = scrollRestTop(scrollContainer);          // куда встанет прокрутка
    var viewTop = scrollContainer.getBoundingClientRect().top;
    var viewBottom = viewTop + scrollContainer.clientHeight;
    var restBottom = el.getBoundingClientRect().bottom - dy;

    var target = restTop + (restBottom - (viewBottom - CATALOG_GRID_BOTTOM_PAD));
    var maxTop = Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight);

    return { rest: restTop, target: Math.max(0, Math.min(maxTop, target)) };
}

function scrollCatalogGridCardIntoView(el, scrollContainer, smooth) {
    if (!el || !scrollContainer) return;

    var t = catalogGridPinTarget(el, scrollContainer);

    // Уже там (движение влево/вправо внутри строки, упор в край списка) —
    // не пересоздаём твин, иначе прокрутка каждый раз начинала разгон заново
    if (Math.abs(t.rest - t.target) < CATALOG_GRID_PIN_EPS) return;

    applyScroll(scrollContainer, { scrollTop: t.target }, smooth);
    scheduleCatalogGridPinCheck(scrollContainer);
}

/* ============ ДОВОДКА ПРИЖАТИЯ ПОСЛЕ ОСТАНОВКИ ============
 *
 * Цель выше считается ОДИН раз, в момент нажатия, и дальше твин едет к
 * запомненному абсолютному числу. Расчёт опирается на предсказание: «к концу
 * твина карточка поднимется ровно на dy». Это верно, пока единственное, что
 * движет содержимое, — сама прокрутка.
 *
 * При быстрых нажатиях и при удержании кнопки это перестаёт быть верно.
 * Одновременно с твином идёт порционный разворот чанка (hydrationStep в
 * catalog.js): строки вставляются по одной за кадр, распорка на столько же
 * ужимается. Компенсация точна лишь настолько, насколько точна линейка строки
 * — а она берётся из offsetHeight, то есть округлена до целого пикселя. При
 * дробной реальной высоте (узкие раскладки вроде 960x540 — там колонка
 * считается из calc(), и дробь почти неизбежна) каждая вставленная строка
 * сдвигает содержимое на доли пикселя. За серию шагов набегает больше порога,
 * и строка замирает чуть ниже нижнего края.
 *
 * Само чинится нажатием влево-вправо: там цель считается заново, уже от
 * устоявшейся геометрии. Ровно это и делаем сами, когда движение кончилось.
 *
 * Почему доводкой, а не «посчитать точнее»: причин сдвига несколько
 * (округление линейки, догрузка страницы, прерванный твин), и проверка по
 * факту закрывает их все разом, ничего не зная о причине. Стоит она одного
 * сравнения в момент, когда пульт уже отпущен.
 */
var CATALOG_GRID_PIN_EPS = 2;          // px: ближе этого прижатие считаем точным
var CATALOG_GRID_PIN_CHECK_MS = 120;   // как часто переспрашивать «движение кончилось?»
var CATALOG_GRID_PIN_MAX_WAIT = 8;     // и сколько раз, чтобы не ждать вечно
var gridPinTimer = 0;

function scheduleCatalogGridPinCheck(scrollContainer, attempt) {
    if (!scrollContainer) return;
    if (gridPinTimer) clearTimeout(gridPinTimer);
    attempt = attempt || 0;

    gridPinTimer = setTimeout(function () {
        gridPinTimer = 0;

        // Пока кнопку держат или твин ещё едет, мерить нечего: следующий шаг
        // всё равно пересчитает цель сам
        // isFlipInFlight — не только по сроку: переход мог опоздать (см. там)
        var moving = navHold || isFlipInFlight(scrollContainer) ||
            (typeof Animations !== 'undefined' &&
                typeof Animations.isScrollTweening === 'function' &&
                Animations.isScrollTweening(scrollContainer));
        if (moving) {
            if (attempt < CATALOG_GRID_PIN_MAX_WAIT) {
                scheduleCatalogGridPinCheck(scrollContainer, attempt + 1);
            }
            return;
        }

        // Берём ТЕКУЩИЙ фокус, а не запомненный: за время ожидания он мог уйти
        // на другую карточку, и прижимать надо её
        var el = document.querySelector('#catalog-grid .torrent-card.catalog-card.focused');
        if (!el || !el.isConnected || !scrollContainer.isConnected) return;
        if (AppState.currentScreen !== 'catalog') return;

        var t = catalogGridPinTarget(el, scrollContainer);
        if (Math.abs(t.rest - t.target) < CATALOG_GRID_PIN_EPS) return;

        // Длительность applyScroll считает из расстояния: доводка в несколько
        // пикселей занимает minDuration и читается как оседание, а не рывок
        applyScroll(scrollContainer, { scrollTop: t.target }, true);
    }, CATALOG_GRID_PIN_CHECK_MS);
}

// Зазор под сфокусированным рядом. 50px — столько же оставляла прежняя ветка
// «ряд не влез снизу», чтобы движение вниз на ощупь не изменилось.
var CATALOG_ROW_BOTTOM_PAD = 50;

/**
 * Ряды-карусели каталога: ряд под фокусом всегда прижат к НИЖНЕЙ границе —
 * ровно как строка в сетке категории (scrollCatalogGridCardIntoView).
 *
 * Прежняя логика была той же несимметричной парой, что и в сетке:
 *   • ряд ушёл под липкую шапку — подтянуть его ВЕРХ под неё;
 *   • ряд не влез снизу — подтянуть его НИЗ к краю экрана;
 *   • а если ряд целиком виден, focusEl прокрутку вообще не звал.
 * Поэтому вниз ряд честно стоял у нижнего края, а вверх фокус сперва шагал по
 * видимым рядам, никуда не прокручивая, потом одним рывком прыгал под шапку.
 *
 * Целимся в .catalog-row, а не во вьюпорт карусели: вместе с карточками в кадр
 * должен попадать заголовок ряда. Горизонталь остаётся выше на setScrollX.
 *
 * @param {number} dy остаток текущего твина (pendingScrollDelta): считаем от
 *                    позиции ПОКОЯ, иначе серия быстрых нажатий рвётся
 */
function scrollCatalogRowIntoView(viewport, vertEl, dy, smooth) {
    var rowEl = (viewport.closest && viewport.closest('.catalog-row')) || viewport;

    // Липкая шапка перекрывает верх контейнера, и ряд под ней формально «виден»,
    // но не читается. Ниже она задаёт предел, дальше которого ряд не уводим.
    var topPad = 0;
    var topbar = getEl('home-topbar');
    if (topbar && topbar.offsetParent !== null) topPad = topbar.offsetHeight + 10;

    var restTop = vertEl.scrollTop + dy;
    var vertTop = vertEl.getBoundingClientRect().top;
    var rowRect = rowEl.getBoundingClientRect();

    // Границы ряда в координатах прокручиваемого содержимого, от позиции покоя
    var rowTop = restTop + (rowRect.top - dy) - vertTop;
    var rowBottom = restTop + (rowRect.bottom - dy) - vertTop;

    var target = rowBottom - vertEl.clientHeight + CATALOG_ROW_BOTTOM_PAD;

    // Но не настолько, чтобы заголовок ряда уехал под липкую шапку. Сработает
    // только на ряде выше видимой области или на ряде, который сам по себе
    // выше свободной высоты экрана.
    target = Math.min(target, rowTop - topPad);

    var maxTop = Math.max(0, vertEl.scrollHeight - vertEl.clientHeight);
    target = Math.max(0, Math.min(maxTop, target));

    // Уже там (движение влево/вправо внутри ряда, упор в край списка) —
    // не пересоздаём твин, иначе прокрутка каждый раз начинает разгон заново
    if (Math.abs(restTop - target) < 2) return;

    applyScroll(vertEl, { scrollTop: target }, smooth);
}

/**
 * Элементы, при фокусе на которых страница обязана стоять в самом верху:
 * кнопки липкой шапки #home-topbar и всё, что лежит в первой строке контента.
 * Иначе шапка наполовину перекрыта предыдущим рядом, а под ней виден обрезок.
 */
function isTopAnchoredTarget(target) {
    if (!target || !target.classList) return false;
    if (target.classList.contains('home-nav-btn')) return true;
    // Настройки: левое меню и первый пункт открытого раздела — экран в самый
    // верх, иначе после прокрутки вниз и обратно заголовки раздела оставались
    // срезанными сверху (пункт-то виден, прокручивать «незачем»). Проверка —
    // только на экране настроек: сама она не дешёвая.
    if (AppState.currentScreen === 'config') {
        if (target.classList.contains('menu-item')) return true;
        if (typeof configState !== 'undefined' && configState.activeTabId) {
            var cItems = getConfigContentItems(configState.activeTabId);
            if (cItems.length && cItems[0] === target) return true;
        }
    }
    if (target.classList.contains('catalog-row-card')) {
        return isFirstRowViewport(target.closest ? target.closest('.catalog-row-viewport') : null);
    }
    return isFirstRowGridCard(target);
}

function scrollToElementIfNeeded(el, container, smooth, direction) {
    if (smooth === undefined) smooth = true;
    if (SCROLL_SMOOTH.force) smooth = true;
    if (!el || !container) return;
    // Геометрия читается НЕ здесь, а в ветке isH ниже — единственной, где она
    // нужна. Наверху эти два getBoundingClientRect считались на каждое
    // перемещение фокуса, а для сетки категории (контейнер #main-container,
    // isH = false) ответ никто не спрашивал: ниже управление уходит в
    // scrollCatalogGridCardIntoView, и та меряет сама. Хвост функции тоже
    // читает заново, в переменную er.
    var isWindow = container === window || container === document.body;
    var scrollContainer = isWindow ? (window.scrollingElement || document.documentElement) : container;

    // ★ ряд-карусель
    var isRowViewport = !!(container.classList && container.classList.contains('catalog-row-viewport'));

    var isH = isRowViewport ||
        container.id === 'catalog-detail-episodes-wrap' ||
        container.id === 'catalog-detail-crew-wrap' ||
        container.id === 'catalog-detail-collection-wrap' ||
        container.id === 'catalog-detail-actors-wrap' ||
        container.id === 'catalog-detail-recommendations-wrap' ||
        container.id === 'catalog-detail-trailers-wrap' ||
        container.id === 'files-list' ||
        container.id === 'episode-picker-row';

    if (isH) {
        var r = el.getBoundingClientRect();
        var cr = container.getBoundingClientRect();
        // Лента серий торрента сама себе окно и сдвигает transform саму себя
        // (enableFilesRowTransform): рамка уезжает вместе со сдвигом, и цель
        // считалась бы дважды. Возвращаем рамку на место, как rowMetrics
        if (container._txTrack === container) {
            var crShift = getScrollX(container);
            cr = { left: cr.left + crShift, right: cr.right + crShift, width: cr.width };
        }
        var con = "";
        if (container.id === 'catalog-detail-episodes-wrap' ||
            container.id === 'catalog-detail-crew-wrap' ||
            container.id === 'catalog-detail-collection-wrap' ||
            container.id === 'catalog-detail-actors-wrap' ||
            container.id === 'catalog-detail-recommendations-wrap' ||
            container.id === 'catalog-detail-trailers-wrap') {
            con = container.id.replace('-wrap', '');
            con = getEl(con);
        } else {
            con = container;
        }

        // Серии обрезаны по линии остальных блоков (styles.css), и плитка у этой
        // линии видна целиком — запас от края окна ей не нужен
        // Лента окна серий из поиска (episode-picker.js) шагает так же
        var isEpisodes = container.id === 'catalog-detail-episodes-wrap' || container.id === 'episode-picker-row';
        var hp = isEpisodes ? 0 : 30;
        // А рамке фокуса нужен: окно режет всё, что вылезает за него. Левый
        // отступ ленты и есть запас под неё (styles.css), у правого края такой же
        var fullHp = isEpisodes ? (parseFloat(window.getComputedStyle(con).paddingLeft) || 0) : hp;
        // Крайние плитки лент сцены — всегда до упора. Запас от края окна их не
        // довозил: лента вставала правее нуля и не доходила до конца, а обратно
        // на место её возвращала только мышь. У серий шаг плитками ещё и не
        // срабатывал на первой: соседа нет, шаг нулевой, — и рамку резало
        var laneEdge = isCinemaLaneWrap(container) ? cinemaLaneEdge(el) : 0;

        // Позиция покоя: пока лента едет, живой rect показывал бы «уже видно»
        var dx = pendingScrollDeltaX(con);
        var isHorizVisible = (r.left - dx) >= cr.left + fullHp && (r.right - dx) <= cr.right - fullHp;
        if (laneEdge) {
            var laneRest = getScrollX(con) + dx;
            isHorizVisible = laneEdge < 0 ? laneRest < 1 : laneRest > getMaxScrollX(con) - 1;
        }

        if (!isHorizVisible) {
            var curLeft = getScrollX(con);
            var targetLeft;
            if (direction === 'left') {
                targetLeft = curLeft + (r.left - cr.left) - hp;
            } else if (direction === 'right') {
                targetLeft = curLeft + (r.left - cr.left) - (cr.width - r.width - fullHp);
            } else {
                targetLeft = curLeft + (r.left - cr.left) - (cr.width / 2) + (r.width / 2);
            }
            // Шагаем целыми плитками: первая видимая всегда встаёт на линию
            if (isEpisodes) {
                var sib = el.previousElementSibling;
                var tileStep = sib ? el.getBoundingClientRect().left - sib.getBoundingClientRect().left : 0;
                if (tileStep > 0) targetLeft = (direction === 'right' ? Math.ceil(targetLeft / tileStep) : Math.floor(targetLeft / tileStep)) * tileStep;
            }
            if (laneEdge) targetLeft = laneEdge < 0 ? 0 : getMaxScrollX(con);
            // Окно серий: крайние плитки — до упора. У первой нет соседа слева,
            // шаг плитками выше не срабатывал, и лента вставала в паре px от
            // нуля — плитка у самого края, рамку фокуса срезало
            if (container.id === 'episode-picker-row') {
                if (!el.previousElementSibling) targetLeft = 0;
                else if (!el.nextElementSibling) targetLeft = getMaxScrollX(con);
            }
            targetLeft = Math.max(0, Math.min(getMaxScrollX(con), targetLeft));
            // Сравниваем с целью уже запущенного твина, а не с текущим
            // положением: иначе тот же самый доводчик пересоздавал бы твин
            // и прокрутка каждый раз начинала разгон заново
            var fromLeft = dx ? curLeft + dx : curLeft;
            var needsHScroll = Math.abs(fromLeft - targetLeft) > (laneEdge ? 1 : 10);
            if (needsHScroll) {
                setScrollX(con, targetLeft, smooth);
            }
        }

        // Вертикальный скролл (для рядов — main-container)
        // Главная по вертикали неподвижна: баннер и ряд рассчитаны ровно на
        // высоту экрана (layoutHome), а прокрутку #main-container home.js
        // держит в нуле (lockHomeScroll). Карточка у нижней кромки для
        // проверки ниже всегда «не видна целиком», и на каждом шаге по ряду
        // заводился твин вниз, который тут же откатывался — там, где раскладка
        // вылезает за экран хоть на пару пикселей (ТВ с DPR 1.25/1.5), экран
        // дрожал. Горизонталь выше уже отработала — больше двигать нечего.
        if (isRowViewport && el.classList && el.classList.contains('home-card')) return;
        // Окно серий по вертикали не прокручивается
        if (container.id === 'episode-picker-row') return;

        var vertEl = isRowViewport ? getEl('main-container') : getEl('detail-view');
        var dy = pendingScrollDelta(vertEl);        // сколько ещё дотянет твин
        // Первый ряд экрана — всегда самый верх страницы, а не «подтянуть на 50px»:
        // иначе под липкой шапкой остаётся полоска предыдущего скролла.
        if (vertEl && isRowViewport && isFirstRowViewport(container)) {
            // Проверяем цель, а не текущую позицию: твин к нулю уже может идти,
            // и повторный такой же твин только сбивал бы разгон
            if (scrollRestTop(vertEl) > 1) {
                applyScroll(vertEl, { scrollTop: 0 }, smooth);
            }
            return;
        }
        // Ряды-карусели: вертикаль ведём сами (см. ниже), целясь в .catalog-row,
        // а не в вьюпорт карусели, чтобы вместе с карточками в кадр попадал
        // заголовок ряда.
        if (vertEl && isRowViewport) {
            // Одна цель на оба направления: ряд у нижней границы
            // (см. scrollCatalogRowIntoView)
            scrollCatalogRowIntoView(container, vertEl, dy, smooth);
            return;
        }
        // Сцена: лента всегда встаёт у верхнего края, на обоих направлениях
        // одинаково, — ленты разной высоты не гуляют по экрану от шага к шагу
        if (vertEl && !isRowViewport && isCinemaLaneWrap(container) && isCinemaDetail()) {
            scrollCinemaTo(vertEl, cinemaLaneScrollTarget(container, vertEl, direction), smooth);
            return;
        }
        if (vertEl) {
            var containerRect = container.getBoundingClientRect();
            var vertRect = vertEl.getBoundingClientRect();
            var containerTopRelative = containerRect.top - vertRect.top + vertEl.scrollTop;
            var containerBottomRelative = containerTopRelative + containerRect.height;
            var vertViewportTop = scrollRestTop(vertEl);    // куда встанет прокрутка
            var vertViewportBottom = vertViewportTop + vertRect.height;
            var needsVertScroll = false;
            var targetScrollTop = vertViewportTop;

            if (containerTopRelative < vertViewportTop + 50) {
                targetScrollTop = (direction === 'up')
                    ? Math.max(0, containerTopRelative - 30)
                    : Math.max(0, containerTopRelative - 50);
                needsVertScroll = true;
            } else if (containerBottomRelative > vertViewportBottom - 50) {
                targetScrollTop = (direction === 'down')
                    ? Math.max(0, containerBottomRelative - vertRect.height + 30)
                    : Math.max(0, containerBottomRelative - vertRect.height + 50);
                needsVertScroll = true;
            }

            if (needsVertScroll) {
                targetScrollTop = Math.max(0, Math.min(targetScrollTop, vertEl.scrollHeight - vertRect.height));

                // Сравниваем с позицией покоя — тот же приём, что у горизонтали
                // выше (needsHScroll), которого здесь не было.
                //
                // Смещения 30px для direction 'up'/'down' лежат ВНУТРИ порога в
                // 50px, который эту ветку и запускает: докрутив контейнер до
                // цели, условие остаётся истинным, и следующее нажатие снова
                // заводит твин к той же самой точке. Прокрутка при этом никуда
                // не едет, но каждый раз идёт killTweensOf + новый твин — и
                // вниз это заметнее, чем вверх, потому что вниз фокус идёт по
                // рядам актёров и похожих (они сюда и попадают), а вверх
                // выходит к кнопкам панели, у которых путь другой и который
                // при видимом элементе не запускает прокрутку вовсе.
                //
                // Из твина убран backgroundColor: 'rgb(0, 0, 0)'. Чёрный фон
                // #detail-view и так выставляют при открытии — animateDetailShow
                // (animations.js) и ветка торрентной карточки (torrents.js);
                // ничто во всём проекте не красит его в другой цвет, так что
                // это была анимация из чёрного в чёрный на каждую прокрутку.
                // Полноэкранный элемент в списке анимируемых свойств не нужен.
                if (Math.abs(vertViewportTop - targetScrollTop) > 4) {
                    applyScroll(vertEl, { scrollTop: targetScrollTop }, smooth);
                }
            }
        }
        return;
    } else if (container.id === 'detail-view') {
        if (el.id === 'back-from-detail' || el.id === 'catalog-watch-btn' || el.id === 'catalog-resume-btn' || el.id === 'detail-progress-btn') {
            applyScroll(container, { scrollTop: 0 }, smooth);
            return;
        }
    } else if (isTopAnchoredTarget(el)) {
        // Кнопки шапки и первая строка сетки (#torrents-grid / #catalog-grid)
        applyScroll(container, { scrollTop: 0 }, smooth);
        return;
    } else if (isCatalogGridCard(el)) {
        // Сетка категории: строка под фокусом всегда у нижней границы,
        // одинаково вниз и вверх (см. scrollCatalogGridCardIntoView)
        scrollCatalogGridCardIntoView(el, scrollContainer, smooth);
        return;
    } else if (container.id == 'episodes-panel' || container.id == 'audio-panel' || container.id == 'subtitles-panel' || container.id == 'online-subs-panel' || container.id == 'tracks-panel' || container.id == 'player-settings-panel') {
        if (typeof Animations !== 'undefined') Animations.scrollToIfNotVisible(el, container);
    }
    if (!scrollContainer) return;
    var dyTail = pendingScrollDelta(scrollContainer);
    // FLIP-контейнер («Мои торренты», выдача поиска) — всегда этой веткой:
    // Animations.scrollToIfNotVisible ниже крутит твином напрямую, мимо
    // applyScroll, и переход transform там не включился бы
    if (dyTail || isFlipScroller(scrollContainer)) {
        // Тот же расчёт, что в Animations.scrollToIfNotVisible, но от позиции
        // покоя: живой rect посреди твина ответил бы «элемент уже виден», шаг
        // проходил бы без прокрутки, и серия быстрых нажатий получалась рваной.
        var er = el.getBoundingClientRect();
        var viewTop = isWindow ? 0 : scrollContainer.getBoundingClientRect().top;
        var viewBot = isWindow ? window.innerHeight : viewTop + scrollContainer.clientHeight;
        // В #main-container сверху липкая шапка (#home-topbar), и верх видимой
        // области — её низ, а не верх контейнера: иначе карточка, к которой
        // поднялись, вставала бы под шапку
        if (scrollContainer.id === 'main-container') {
            var bar = getEl('home-topbar');
            var barRect = (bar && bar.offsetParent !== null) ? bar.getBoundingClientRect() : null;
            if (barRect && barRect.bottom > viewTop) viewTop = barRect.bottom;
        }
        var over = 0;
        if (er.top - dyTail < viewTop + 10) over = (er.top - dyTail) - (viewTop + 10);
        else if (er.bottom - dyTail > viewBot - 10) over = (er.bottom - dyTail) - (viewBot - 10);
        if (over) {
            var maxTop = Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight);
            applyScroll(scrollContainer,
                { scrollTop: Math.max(0, Math.min(maxTop, scrollRestTop(scrollContainer) + over)) },
                smooth);
        }
        return;
    }
    Animations.scrollToIfNotVisible(el, container, {
        direction: direction,
        // Единственный путь, где расстояние считает не этот файл, поэтому и
        // длительность здесь задана заранее. Шагу навигации отдаём его общий
        // срок — иначе ровно эта прокрутка выбивалась бы из темпа.
        duration: isNavStepScroll() ? NAV_STEP_BASE_MS / 1000 : SCROLL_SMOOTH.fallbackDuration,
        ease: SCROLL_SMOOTH.ease,
        offset: 10,
        overwrite: true
    });
}

/**
 * Контейнер прокрутки экрана настроек. Обычно — правая колонка
 * (.settings-main): левая с разделами стоит на месте. На телефоне в книжной
 * ориентации колонок нет, и прокручивается весь #config-screen (styles.css).
 * Различаем по вычисленному overflow — раскладку решает CSS.
 */
function getConfigScroller() {
    var main = document.querySelector('#config-screen .settings-main');
    if (main) {
        var oy = getComputedStyle(main).overflowY;
        if (oy === 'auto' || oy === 'scroll') return main;
    }
    return getEl('config-screen');
}
window.getConfigScroller = getConfigScroller;

/**
 * Доводка прокрутки настроек: в кадр встаёт вся настройка — подпись и все
 * строки её значений, а не одна кнопка под фокусом. Общая доводка
 * (scrollToElementIfNeeded) при одиночном шаге показывала только саму кнопку,
 * и у ряда, перенесённого на несколько строк («Прочее → Тип видео» на
 * 960×540), нижние строки оставались под экраном; при удержании стрелки
 * работала другая её ветка, и там было видно всё.
 *
 * Экран настроек под zoom (ui-customizer): в новых Chrome прямоугольники
 * крупнее единиц scrollTop во столько же раз, в Chrome 66 — нет. Коэффициент
 * меряем на месте, как scrollFocusIntoView в ui-customizer.js.
 */
function scrollConfigIntoView(el, scroller) {
    // Пункты меню слева в прокрутку не входят (кроме книжной ориентации)
    if (!el || !scroller || !scroller.clientHeight || !scroller.contains(el)) return;
    var sRect = scroller.getBoundingClientRect();
    var scale = sRect.height / scroller.clientHeight;
    if (!(scale > 0)) scale = 1;
    var pad = 24;                                       // в единицах scrollTop
    var view = scroller.clientHeight;
    var block = (el.closest && el.closest('.settings-field, .checkbox-container, .action-row')) || el;
    var bRect = block.getBoundingClientRect();
    // Настройка выше экрана целиком не влезет — тогда хотя бы сама кнопка
    if (bRect.height / scale > view - 2 * pad) { block = el; bRect = el.getBoundingClientRect(); }
    // Позиция покоя: идущий твин ещё дотянет на pendingScrollDelta
    var cur = scroller.scrollTop;
    var rest = cur + pendingScrollDelta(scroller);
    var top = (bRect.top - sRect.top) / scale + cur;    // в координатах содержимого
    var bottom = top + bRect.height / scale;
    var target;
    if (top < rest + pad) target = top - pad;
    else if (bottom > rest + view - pad) target = bottom - view + pad;
    else return;
    target = Math.max(0, Math.min(scroller.scrollHeight - view, target));
    if (Math.abs(target - rest) > 2) applyScroll(scroller, { scrollTop: target }, true);
}

function byId(id) { return getEl(id); };

function focusEl(el, opts) {
    if (opts === undefined) opts = {};
    if (el === undefined) return;
    // Элемент уже не в документе — не трогаем текущий фокус.
    //
    // Иначе clearFocused() снимет подсветку с живой карточки, класс уйдёт на
    // оторванный узел, и document.querySelector('.focused') вернёт null: на
    // телевизоре это означает мёртвый пульт до срабатывания setupFocusRescue.
    // Приходит такое из кэшированных списков (getCatalogGridCards), когда сетку
    // между сборкой кэша и нажатием подрезала чанковая виртуализация. Пропустить
    // одно нажатие несравнимо лучше, чем потерять фокус совсем.
    if (el.isConnected === false) return false;

    // Подсветку переставляем В КОНЦЕ, после всех чтений геометрии.
    //
    // Раньше было наоборот: сначала снимали класс со старой карточки и вешали
    // на новую, а потом читали getBoundingClientRect, чтобы решить, куда
    // прокручивать. Любая запись стиля помечает дерево грязным, и первое же
    // чтение геометрии после неё заставляет браузер пересчитать раскладку
    // синхронно, посреди обработчика нажатия. На сетке в сотни карточек с
    // content-visibility это самая дорогая операция на нажатие — зонд намерил
    // 1003мс на 159 нажатий, и focusEl был первым в списке «перед рывками».
    //
    // Порядок чтения не меняет ничего: всё происходит в одной задаче, кадр
    // рисуется один раз в конце, поэтому визуально подсветка появляется в тот
    // же момент. Проверено, что до конца функции никто не спрашивает
    // document.querySelector('.focused'): ensureChunksAroundFocus работает по
    // переданному элементу, а anchorChunkIndex и isRowScrollAnimating зовутся
    // с задержкой, когда класс уже на месте.
    if (opts.nativeFocus) try { el.focus(); } catch (e) { } else blurEditor();

    var container = null;
    var s = AppState.currentScreen;
    var isFI = el.classList && el.classList.contains('file-item');
    var isAC = el.classList && el.classList.contains('catalog-actor-card');
    var isRC = el.classList && el.classList.contains('catalog-recommendation-card');
    var isTC = el.classList && el.classList.contains('catalog-trailer-card-item');
    var isRowCard = el.classList && el.classList.contains('catalog-row-card');
    var isEpTile = el.classList && el.classList.contains('ep-picker-tile');

    // Оконная видимость каталога (catalog.js): элемент под фокусом обязан быть
    // видимым сразу, а колбэк IntersectionObserver придёт только через кадр-два
    // после сдвига скролла. Рассинхрон самоисправляется — наблюдатель пришлёт
    // своё состояние, когда элемент пересечёт границу окна.
    if ((isRowCard || (el.classList && el.classList.contains('catalog-card'))) &&
        typeof revealCatalogElement === 'function') {
        revealCatalogElement(el);
    }

    // «Мои торренты»: фокус постоял на раздаче — её детали, сезоны и кадры
    // фоном заранее (torrents.js, prefetchTorrentDetail). Здесь только таймер.
    if (s === 'torrents' && el.dataset && el.dataset.hash &&
        typeof window.scheduleTorrentDetailPrefetch === 'function') {
        window.scheduleTorrentDetailPrefetch(el);
    }

    // То же самое для списка результатов поиска (оконная видимость в
    // torrents.js): карточка под фокусом обязана быть видимой сразу, не дожидаясь
    // колбэка IntersectionObserver.
    if (s === 'search' && el.classList && el.classList.contains('search-result-item') &&
        typeof window.revealSearchResultItem === 'function') {
        window.revealSearchResultItem(el);
    }

    // Панель фильтров есть только на экране поиска, а closest() — подъём по DOM
    // до самого корня на каждое перемещение фокуса. В рядах (10 × 20 карточек)
    // эти два прохода ничего не находят и стоят кадров, поэтому спрашиваем
    // только там, где ответ может быть непустым.
    var filterMainScreen = null, filterValuesScreen = null, isInFilterPanel = false;
    if (s === 'search' && el.closest) {
        filterMainScreen = el.closest('.filter-main-screen');
        filterValuesScreen = el.closest('.filter-values-screen');
        isInFilterPanel = !!(filterMainScreen || filterValuesScreen) ||
            el.id === 'filter-back-btn' || el.id === 'filter-close-btn' ||
            el.id === 'reset-filters';
    }

    // 'home' здесь обязателен из-за карточек ряда: контейнером для них должен
    // стать .catalog-row-viewport (горизонтальная доводка каруселью). Сама
    // главная по вертикали не прокручивается — баннер и ряд считаны ровно на
    // высоту экрана, поэтому #main-container для её кнопок остаётся no-op.
    if (isEpTile) {
        // Лента окна серий (episode-picker.js) — поверх любого экрана
        container = getEl('episode-picker-row');
    } else if (s === 'config') {
        // Настройки лежат не в #main-container, а в своём #config-screen.
        // Раньше доводка шла по #main-container — впустую, и пункты ниже
        // экрана были недостижимы. Что именно прокручивается — см.
        // getConfigScroller.
        container = getConfigScroller();
    } else if (s === 'catalog' || s === 'torrents' || s === 'home') {
        var rowVp = (isRowCard && el.closest) ? el.closest('.catalog-row-viewport') : null;
        container = rowVp || getEl('main-container');
    } else if (s === 'search') {
        // ★ Если элемент внутри панели фильтров — используем контейнер панели
        if (isInFilterPanel) {
            if (filterValuesScreen) {
                container = filterValuesScreen;
            } else if (filterMainScreen) {
                container = filterMainScreen;
            } else {
                // Кнопки шапки панели (back, close, reset) — используем саму панель
                var panel = getEl('search-filters-panel');
                container = panel || getEl('search-results');
            }
        } else {
            container = getEl('search-results');
        }
    } else if (s === 'detail') {
        if (isFI) {
            container = getEl('files-list');
            // Вернуться в ряд серий на эту же плитку (getDetailFileEntry)
            if (container) container._lastFocusedTile = el;
        } else if (el.classList && el.classList.contains('catalog-episode-card')) {
            container = getEl('catalog-detail-episodes-wrap');
        } else if (isAC && el.classList.contains('catalog-crew-card')) {
            container = getEl('catalog-detail-crew-wrap');
        } else if (isAC) {
            container = getEl('catalog-detail-actors-wrap');
            if (!container && el.closest) container = el.closest('.catalog-detail-actors-wrap');
        } else if (isRC && el.closest && el.closest('#catalog-detail-collection-wrap')) {
            container = getEl('catalog-detail-collection-wrap');
        } else if (isRC) {
            container = getEl('catalog-detail-recommendations-wrap');
            if (!container && el.closest) container = el.closest('.catalog-detail-recommendations-wrap');
        } else if (isTC) {
            container = getEl('catalog-detail-trailers-wrap');
            if (!container && el.closest) container = el.closest('.catalog-detail-trailers-wrap');
        } else {
            container = getEl('detail-view');
        }
    } else if (s === 'player') {
        var parent = el.parentElement;
        if (parent) container = getEl(parent.id);
    }

    // Передаём direction в scrollToElementIfNeeded
    var scrollDirection = opts.direction || lastNavDirection;
    // isTopAnchoredTarget — фокус в шапке или в первой строке экрана: страницу
    // надо вернуть в ноль даже если элемент уже целиком виден.
    //
    // isCatalogGridCard / isCatalogRowCard — там позиция строки задана жёстко
    // (у нижней границы), поэтому проверка видимости не годится: пока фокус
    // идёт вверх по уже видимым строкам, она возвращала «прокрутка не нужна»,
    // страница стояла на месте, и строка уезжала от нижнего края к верхнему.
    // Решение принимают сами scrollCatalogGridCardIntoView /
    // scrollCatalogRowIntoView — если двигаться некуда, они выходят.
    // Сначала дешёвые признаки, проверка видимости — последней, и порядок
    // здесь не косметика.
    //
    // Все пять условий сложены через ИЛИ, то есть результат от порядка не
    // зависит. Но isElementFullyVisible читает getBoundingClientRect у
    // элемента и у контейнера, а стояла она первой — и для карточки сетки обе
    // геометрии считались впустую: isCatalogGridCard ниже всё равно давал
    // true. Каждое нажатие по сетке платило за два чтения, чей ответ тут же
    // выбрасывался. Остальные признаки — классы, dataset и кэшированное число
    // колонок, геометрию не трогают.
    var needScroll = false;
    if (s === 'config') {
        // Пункт меню и первый элемент раздела — в самый верх (isTopAnchoredTarget),
        // остальное — вся настройка целиком в кадре
        if (isTopAnchoredTarget(el)) {
            if (container && container.scrollTop + pendingScrollDelta(container) > 1) applyScroll(container, { scrollTop: 0 }, true);
        } else {
            scrollConfigIntoView(el, container);
        }
    } else {
        needScroll = el.id === 'back-from-detail' || el.id === 'catalog-watch-btn' || el.id === 'catalog-resume-btn' ||
            isTopAnchoredTarget(el) || isCatalogGridCard(el) || isCatalogRowCard(el);
        if (!needScroll && container) needScroll = !isElementFullyVisible(el, container);
    }

    if (needScroll) {
        scrollToElementIfNeeded(
            el,
            container,
            true,               // прокрутка всегда с анимацией и единой скоростью
            scrollDirection
        );
    }

    // Записи стиля — последними, см. комментарий в начале функции
    clearFocused();
    el.classList.add('focused');
    applyTitleMarquee(el);
    trackFocusedElement(el);
    rememberScreenFocus(el);
    // Карточка торрента: на плитке серии описание сменяется на описание серии
    if (s === 'detail' && typeof window.updateDetailOverviewForFocus === 'function') {
        window.updateDetailOverviewForFocus(el);
    }
    return true;
}

function showPlayerControls(preferredFocusId) {
    if (preferredFocusId === undefined) preferredFocusId = 'play-pause-btn';
    var ids = ['controls-container', 'buffer-stats', 'player-hint', 'exit-player-btn', 'player-title'];
    for (var i = 0; i < ids.length; i++) { var e = getEl(ids[i]); if (e) e.classList.remove('idle-hidden'); }
    if (typeof window.setPlayerCursorHidden === 'function') window.setPlayerCursorHidden(false);
    if (typeof window.syncPlayerTitleVisibility === 'function') window.syncPlayerTitleVisibility(true);
    var pt = getEl('player-title'); if (pt) pt.classList.remove('hidden');
    if (typeof Animations !== 'undefined') Animations.animateControlsShow();
    if (typeof window.resetMouseIdleTimer === 'function') window.resetMouseIdleTimer();

    setTimeout(function () {
        // Открыта панель — фокус в ней не трогаем, даже если его там ещё нет:
        // возможно, focusActivePanelItem ещё не успел его поставить
        if (typeof window.getOpenPlayerPanel === 'function' && window.getOpenPlayerPanel()) return;

        updateFocusableElements();
        var ti = -1;
        for (var j = 0; j < focusableElements.length; j++) {
            if (focusableElements[j].id === preferredFocusId) {
                ti = j;
                break;
            }
        }
        setFocus(ti !== -1 ? ti : 0);
    }, 150); // Увеличиваем задержку до 150мс
}

function hidePlayerControls() {
    if (typeof Animations !== 'undefined') Animations.animateControlsHide();
    var ids = ['controls-container', 'buffer-stats', 'player-hint', 'exit-player-btn', 'player-title'];
    for (var i = 0; i < ids.length; i++) { var e = getEl(ids[i]); if (e) e.classList.add('idle-hidden'); }
    if (typeof window.setPlayerCursorHidden === 'function') window.setPlayerCursorHidden(true);
    if (typeof window.syncPlayerTitleVisibility === 'function') window.syncPlayerTitleVisibility(false);
    var pt = getEl('player-title'); if (pt) pt.classList.add('hidden');
    var focused = document.querySelectorAll('.focused');
    for (var j = 0; j < focused.length; j++) focused[j].classList.remove('focused');
    currentFocusIndex = 0;
    if (window.mouseIdleTimer) { clearTimeout(window.mouseIdleTimer); window.mouseIdleTimer = null; }
}

function hidePlayerPanelsOnly() {
    var hidden = typeof window.getOpenPlayerPanel === 'function' && !!window.getOpenPlayerPanel();
    if (hidden && typeof window.closePlayerPanels === 'function') window.closePlayerPanels();
    return hidden;
}

function hidePlayerUi() { var p = hidePlayerPanelsOnly(); var c = isPlayerControlsVisible(); if (c) hidePlayerControls(); var pt = getEl('player-title'); if ((p || c) && pt) pt.classList.add('hidden'); return p || c; }

/**
 * Курсор строки поиска — в конец текста, а не выделение всей строки: раньше
 * тут был select(), и чтобы исправить одну букву, первая же нажатая клавиша
 * стирала весь запрос. Теперь ←/Backspace правят с конца, как в обычном поле.
 */
function placeSearchCaretAtEnd(input) {
    if (!input) return;
    try {
        var n = String(input.value || '').length;
        if (input.setSelectionRange) input.setSelectionRange(n, n);
    } catch (e) { }
}

function openSearchScreen(fi) {
    if (fi === undefined) fi = true;
    clickEl(getEl('tab-search') || getEl('search-btn'));
    setTimeout(function () {
        ScreenStrategies.search.ensureFocus(true, fi);
        if (fi) {
            var q = getEl('search-query');
            focusEl(q, { nativeFocus: true });
            try { if (q && q.click) q.click(); } catch (e) { }
            placeSearchCaretAtEnd(q);
        }
    }, 120);
}

function leaveSearchToTorrents() {
    if (typeof window.hideSearchResults === 'function') window.hideSearchResults();
    else { clickEl(getEl('close-search') || getEl('tab-torrents')); setTimeout(function () { var rt = (window.AppState && AppState.inSearch === 'catalog') ? 'catalog' : 'torrents'; if (rt === 'catalog') ScreenStrategies.catalog.ensureFocus(true); else ScreenStrategies.torrents.ensureFocus(true); }, 150); }
}

function closeFilterPanel() {
    var panel = getEl('search-filters-panel');
    var toggleBtn = getEl('filter-toggle');
    var overlay = getEl('filter-overlay');
    if (panel) {
        panel.classList.remove('active');
        if (toggleBtn) toggleBtn.classList.remove('active');
        if (overlay) overlay.classList.remove('active');
        invalidateFocusCache();
        setTimeout(function () {
            updateFocusableElements();
            if (toggleBtn && toggleBtn.offsetParent !== null) {
                focusEl(toggleBtn);
            } else {
                var q = getEl('search-query');
                if (q) focusEl(q);
            }
        }, 200);
    }
}

function openFilterPanelAndFocus() {
    var panel = getEl('search-filters-panel');
    var toggleBtn = getEl('filter-toggle');
    var overlay = getEl('filter-overlay');

    if (panel) {
        // Подписи и набор пунктов — по текущему режиму поиска
        if (typeof window.updateFilterValueDisplays === 'function') window.updateFilterValueDisplays();
        panel.classList.add('active');
        if (toggleBtn) toggleBtn.classList.add('active');
        if (overlay) overlay.classList.add('active');

        // ★ Инвалидируем кэш и фокусируемся
        invalidateFocusCache();
        setTimeout(function () {
            updateFocusableElements();
            var closeBtn = getEl('filter-close-btn');
            if (closeBtn && VISIBLE(closeBtn)) {
                focusEl(closeBtn);
            } else {
                var firstItem = panel.querySelector('.filter-item:not(.hidden)');
                if (firstItem) focusEl(firstItem);
            }
        }, 150);
    }
}

function scrollToActiveConfigItem() { var ai = document.querySelector('#config-screen .focused'), cs = document.querySelector('#config-screen'), it = getConfigItems(); if (!ai || !cs) return; var sc = cs; while (sc && sc.scrollHeight <= sc.clientHeight) { sc = sc.parentElement; if (!sc || sc === document.body) { sc = window; break; } } var iw = (sc === window), cur = iw ? window.scrollY : sc.scrollTop, ci = -1; for (var i = 0; i < it.length; i++) if (ai === it[i]) { ci = i; break; } var ar = ai.getBoundingClientRect(), ct = iw ? 0 : sc.getBoundingClientRect().top, ot = ar.top - ct; if (ci === it.length - 2) { if (iw) window.scrollTo(0, document.body.scrollHeight - window.innerHeight); else sc.scrollTop = sc.scrollHeight - sc.clientHeight; return; } if (ci === 1) { if (iw) window.scrollTo(0, 0); else sc.scrollTop = 0; return; } var ch = iw ? window.innerHeight : sc.clientHeight; if (ot < 0) { var ns = cur + ot - 10; if (iw) window.scrollTo(0, ns); else sc.scrollTop = ns; } else if (ot + ar.height > ch) { var ns = cur + (ot + ar.height - ch) + 10; if (iw) window.scrollTo(0, ns); else sc.scrollTop = ns; } }

function handleConfigNavigation(dir) {
    if (currentScreen() !== 'config') return false;
    var menuItems = getConfigMenuItems();
    var currentFocused = document.querySelector('.focused');
    if (!currentFocused) { ScreenStrategies.config.ensureFocus(true); return true; }
    var isOnMenu = false;
    var currentMenuIndex = -1;
    for (var i = 0; i < menuItems.length; i++) {
        if (currentFocused === menuItems[i]) { isOnMenu = true; currentMenuIndex = i; break; }
    }
    if (isOnMenu) {
        if (dir === 'up') {
            if (currentMenuIndex > 0) {
                var targetIndex = currentMenuIndex - 1;
                var targetMenuItem = menuItems[targetIndex];
                var targetTabId = targetMenuItem.id;
                configState.activeTabId = targetTabId;
                switchConfigTab(targetTabId);
                setConfigMenuActive(targetTabId);
                return focusEl(targetMenuItem);
            }
            return true;
        }
        if (dir === 'down') {
            if (currentMenuIndex < menuItems.length - 1) {
                var targetIndex = currentMenuIndex + 1;
                var targetMenuItem = menuItems[targetIndex];
                var targetTabId = targetMenuItem.id;
                configState.activeTabId = targetTabId;
                switchConfigTab(targetTabId);
                setConfigMenuActive(targetTabId);
                return focusEl(targetMenuItem);
            }
            return true;
        }
        if (dir === 'left') return true;
        // Вправо с пункта меню — то же, что OK: раздел справа, туда и идём
        if (dir === 'right' || dir === 'enter') {
            var selectedTabId = currentFocused.id;
            // «Внешний вид»: в разделе стоит панель ui-customizer.js со своей
            // навигацией — отдаём пульт ей (выход из неё — «назад», фокус
            // вернётся на этот пункт меню)
            if (selectedTabId === 'appearance-tab' && window.UICustomizer &&
                typeof UICustomizer.enterEmbedded === 'function') {
                configState.activeTabId = selectedTabId;
                setConfigMenuActive(selectedTabId);
                switchConfigTab(selectedTabId);
                if (UICustomizer.enterEmbedded()) return true;
            }
            configState.activeTabId = selectedTabId;
            configState.isOnMenu = false;
            setConfigMenuActive(selectedTabId);
            switchConfigTab(selectedTabId);
            var contentItems = getConfigContentItems(selectedTabId);
            if (contentItems.length > 0) return focusEl(contentItems[0]);
            return true;
        }
        if (dir === 'back') return true;
    } else {
        var contentItems = getConfigContentItems(configState.activeTabId);
        var currentContentIndex = -1;
        for (var i = 0; i < contentItems.length; i++) {
            if (currentFocused === contentItems[i]) { currentContentIndex = i; break; }
        }
        // Ряды: варианты (.settings-chips, «Прочее → Фильтры поиска»), действия
        // (.action-row, «Войти / Регистрация» в «Аккаунте») и поля в строку
        // (.settings-field-row, логин и пароль TorrServer): влево/вправо —
        // внутри ряда, вверх/вниз — через весь ряд целиком, иначе до следующей
        // настройки пришлось бы прощёлкать все его элементы. Поля в строку
        // рядом считаются, только пока стоят рядом: на телефоне они друг под
        // другом, и там это обычные пункты для вверх/вниз.
        var rowOf = function (el) {
            if (!el || !el.parentNode || !el.classList) return null;
            if (el.classList.contains('settings-chip')) return el.parentNode;
            var p = el.parentNode;
            if (p.classList && p.classList.contains('action-row')) return p;
            var fr = el.closest ? el.closest('.settings-field-row') : null;
            if (fr && getComputedStyle(fr).flexDirection !== 'column') return fr;
            return null;
        };
        var chipRow = rowOf(currentFocused);
        if (chipRow && (dir === 'left' || dir === 'right')) {
            var inRow = [];
            for (var r = 0; r < contentItems.length; r++) {
                if (chipRow.contains(contentItems[r])) inRow.push(contentItems[r]);
            }
            var sib = inRow[inRow.indexOf(currentFocused) + (dir === 'left' ? -1 : 1)];
            if (sib) return focusEl(sib);
            return true;
        }
        // Ряд вариантов, перенесённый на несколько строк: вверх/вниз сначала
        // ходят по его строкам — на ближайшую по горизонтали кнопку соседней
        // строки, — и только с крайней строки уходят на соседнюю настройку
        if (chipRow && currentFocused.classList.contains('settings-chip') && (dir === 'up' || dir === 'down')) {
            var lineTarget = chipInNextLine(chipRow, currentFocused, dir);
            if (lineTarget) return focusEl(lineTarget);
        }
        if (dir === 'up' || dir === 'down') {
            if (currentContentIndex === -1) return true;
            var step = dir === 'up' ? -1 : 1;
            var j = currentContentIndex + step;
            while (chipRow && j >= 0 && j < contentItems.length && chipRow.contains(contentItems[j])) j += step;
            if (j < 0 || j >= contentItems.length) return true;
            var target = contentItems[j];
            // В ряд вариантов входим на выбранное значение, в ряд действий —
            // на первую кнопку, а не на крайнюю со стороны входа
            if (target.classList.contains('settings-chip')) {
                target = target.parentNode.querySelector('.settings-chip.active') ||
                    target.parentNode.querySelector('.settings-chip') || target;
            } else {
                var targetRow = rowOf(target);
                if (targetRow) {
                    for (var k = 0; k < contentItems.length; k++) {
                        if (targetRow.contains(contentItems[k])) { target = contentItems[k]; break; }
                    }
                }
            }
            return focusEl(target);
        }
        if (dir === 'left' || dir === 'right') return true;
        if (dir === 'enter') {
            if (currentFocused) {
                var isTextInput = (currentFocused.tagName === 'INPUT' && currentFocused.type !== 'checkbox') || currentFocused.tagName === 'TEXTAREA' || currentFocused.isContentEditable;
                if (isTextInput) { if (document.activeElement === currentFocused) currentFocused.blur(); else currentFocused.focus(); }
                else { if (typeof currentFocused.click === 'function') currentFocused.click(); }
            }
            return true;
        }
        if (dir === 'back') { configState.isOnMenu = true; return focusEl(getEl(configState.activeTabId)); }
    }
    return false;
}

/**
 * Кнопка ряда на соседней строке (dir — 'up' | 'down'), ближайшая по
 * горизонтали к from; null — from уже на крайней строке ряда.
 */
function chipInNextLine(row, from, dir) {
    var fr = from.getBoundingClientRect();
    var fx = fr.left + fr.width / 2;
    var lineTop = null, best = null, bestDx = Infinity;
    var kids = row.children;
    // Ближайшая строка в нужную сторону: её верх
    for (var i = 0; i < kids.length; i++) {
        if (kids[i] === from || !VISIBLE(kids[i])) continue;
        var r = kids[i].getBoundingClientRect();
        var beyond = dir === 'down' ? r.top >= fr.bottom - 1 : r.bottom <= fr.top + 1;
        if (!beyond) continue;
        if (lineTop === null || (dir === 'down' ? r.top < lineTop : r.top > lineTop)) lineTop = r.top;
    }
    if (lineTop === null) return null;
    for (var j = 0; j < kids.length; j++) {
        if (kids[j] === from || !VISIBLE(kids[j])) continue;
        var rr = kids[j].getBoundingClientRect();
        if (Math.abs(rr.top - lineTop) > 2) continue;
        var dx = Math.abs(rr.left + rr.width / 2 - fx);
        if (dx < bestDx) { bestDx = dx; best = kids[j]; }
    }
    return best;
}

function switchConfigTab(tabId) {
    var tabContents = document.querySelectorAll('.tab-content');
    for (var i = 0; i < tabContents.length; i++) tabContents[i].style.display = 'none';
    var selectedTab = getEl(tabId + '-content');
    if (selectedTab) selectedTab.style.display = 'block';
    // «Об устройстве» — свежие сведения при каждом открытии: режим плеера
    // меняется переключателями на вкладке «Плеер»
    if (tabId === 'device-tab' && typeof window.renderDeviceInfo === 'function') window.renderDeviceInfo();
}

function setConfigMenuActive(menuItemId) {
    var menuItems = getConfigMenuItems();
    for (var i = 0; i < menuItems.length; i++) {
        if (menuItems[i].id === menuItemId) menuItems[i].classList.add('active');
        else menuItems[i].classList.remove('active');
    }
}

/**
 * Настройки открываются на «TorrServer» — сразу, до проявления экрана (app.js,
 * #settings-btn). Раньше вкладка выбиралась только в ensureFocus, через
 * NAVIGATION_DELAY_MS после показа: всё это время на экране стояла вкладка, с
 * которой из настроек ушли, а потом её сменял «TorrServer».
 */
function resetConfigScreenTab() {
    configState.initialized = true;
    configState.activeTabId = 'torrserver-tab';
    configState.isOnMenu = true;
    switchConfigTab('torrserver-tab');
    setConfigMenuActive('torrserver-tab');
}
window.resetConfigScreenTab = resetConfigScreenTab;

/**
 * Открыть настройки сразу на нужном поле — когда без него дальше никак
 * (пустой адрес Jacred в приложении Tizen: torrents.js, requireJacredHost).
 *
 * Настройки открываются той же кнопкой шапки, что и вручную: её обработчик
 * (app.js) кладёт запись в стек переходов, и «назад» вернёт, откуда пришли.
 * Поиск лежит выше настроек (z-index), поэтому его закрываем; карточку под
 * ними прячет catalog.js, как при нажатии кнопки в шапке над карточкой.
 *
 * @param {string} fieldId id поля на одной из вкладок настроек
 * @returns {boolean} false — поля такого нет
 */
function openSettingsField(fieldId) {
    var field = getEl(fieldId);
    var tab = field && field.closest ? field.closest('.tab-content') : null;
    var btn = getEl('settings-btn');
    if (!tab || !btn) return false;
    var tabId = tab.id.replace(/-content$/, '');

    if (_isScreenVisible(getEl('search-overlay')) && typeof window.hideSearchResults === 'function') {
        window.hideSearchResults();
    }
    if (!_isScreenVisible(getEl('config-screen'))) {
        if (_isScreenVisible(getEl('detail-view')) && typeof window.detailTopbarNavigate === 'function') {
            window.detailTopbarNavigate('settings-btn');
        }
        clickEl(btn);
    }
    // После обработчика кнопки: тот через NAVIGATION_DELAY_MS ставит фокус на
    // первый пункт меню
    setTimeout(function () {
        if (currentScreen() !== 'config') return;
        configState.initialized = true;
        configState.activeTabId = tabId;
        configState.isOnMenu = false;
        setConfigMenuActive(tabId);
        switchConfigTab(tabId);
        updateFocusableElements();
        focusEl(field);
        scrollToActiveConfigItem();
    }, (typeof APP_CONSTANTS !== 'undefined' ? APP_CONSTANTS.NAVIGATION_DELAY_MS : 300) + 50);
    return true;
}
window.openSettingsField = openSettingsField;

// ==================== CUSTOM FILTER MENU ====================
function ensureCustomFilterMenu() { var m = getEl('custom-filter-menu'); if (m) return m; m = document.createElement('div'); m.id = 'custom-filter-menu'; m.className = 'custom-filter-menu hidden'; m.innerHTML = '<div class="custom-filter-menu-backdrop"></div><div class="custom-filter-menu-panel"><div class="custom-filter-menu-title" id="custom-filter-menu-title">Выбор</div><div class="custom-filter-menu-options" id="custom-filter-menu-options"></div></div>'; document.body.appendChild(m); var bd = m.querySelector('.custom-filter-menu-backdrop'); if (bd) bd.addEventListener('click', closeCustomFilterMenu); /* Пункт — и мышью, и пальцем (iPhone, iPad): раньше выбрать можно было только пультом */ var oe = m.querySelector('.custom-filter-menu-options'); if (oe) oe.addEventListener('click', function (e) { var o = e.target.closest ? e.target.closest('.custom-filter-option') : null; if (!o || !customFilterMenuState) return; customFilterMenuState.index = parseInt(o.getAttribute('data-index'), 10) || 0; applyCustomFilterMenuSelection(); }); return m; }
function renderCustomFilterMenu() {
    var m = ensureCustomFilterMenu(), te = getEl('custom-filter-menu-title'), oe = getEl('custom-filter-menu-options');
    if (!customFilterMenuState || !te || !oe) return;
    te.textContent = customFilterMenuState.title || 'Выбор';
    var html = [], opts = customFilterMenuState.options;
    for (var i = 0; i < opts.length; i++) {
        var o = opts[i], cls = (i === customFilterMenuState.index) ? 'custom-filter-option active' : 'custom-filter-option', sel = (customFilterMenuState.multi ? customFilterMenuState.selectEl.options[i].selected : String(o.value) === String(customFilterMenuState.value)) ? ' ✓' : '';
        if (sel && customFilterMenuState.trigger) sel = '<span aria-hidden="true">✓</span>';
        html.push('<div class="' + cls + '" data-index="' + i + '">' + o.label + sel + '</div>');
    }
    oe.innerHTML = html.join('');
    setTimeout(scrollToActiveFilterOption, 10);
}
function closeCustomFilterMenu() { var m = getEl('custom-filter-menu'); if (m) m.classList.add('hidden'); customFilterMenuState = null; return true; }
function scrollToActiveFilterOption() { var ao = document.querySelector('.custom-filter-option.active'), oc = getEl('custom-filter-menu-options'); if (!ao || !oc) return; var cr = oc.getBoundingClientRect(), or = ao.getBoundingClientRect(), st = oc.scrollTop, ot = or.top - cr.top; if (ot < 0) oc.scrollTop = st + ot - 10; else if (ot + or.height > cr.height) oc.scrollTop = st + (ot + or.height - cr.height) + 10; }
function moveCustomFilterMenu(d) { if (!customFilterMenuState || !customFilterMenuState.options.length) return true; var l = customFilterMenuState.options.length, n = customFilterMenuState.index + d; if (n < 0 || n >= l) return true; customFilterMenuState.index = n; renderCustomFilterMenu(); setTimeout(scrollToActiveFilterOption, 10); return true; }
function applyCustomFilterMenuSelection() { if (!customFilterMenuState || !customFilterMenuState.selectEl) return false; var s = customFilterMenuState.selectEl, o = customFilterMenuState.options, i = customFilterMenuState.index, c = o[i], trigger = customFilterMenuState.trigger; if (!c) return false; if (customFilterMenuState.multi) return toggleCustomFilterMenuOption(s, i); s.value = String(c.value); try { var e = document.createEvent('Event'); e.initEvent('change', true, true); s.dispatchEvent(e); } catch (e) { } if (!trigger && typeof window.getCurrentSearchMode === 'function') window.getCurrentSearchMode(); closeCustomFilterMenu(); try { focusEl(trigger || s); } catch (e) { } return true; }
/* select multiple (языки онлайн-субтитров): OK ставит или снимает галочку, окно
   остаётся открытым — закрыть «Назад» или крестиком. Последнюю галочку не снять */
function toggleCustomFilterMenuOption(s, i) {
    var opt = s.options[i], count = 0;
    if (!opt) return false;
    for (var k = 0; k < s.options.length; k++) if (s.options[k].selected) count++;
    if (opt.selected && count <= 1) return true;
    opt.selected = !opt.selected;
    try { var e = document.createEvent('Event'); e.initEvent('change', true, true); s.dispatchEvent(e); } catch (e) { }
    renderCustomFilterMenu();
    return true;
}
function isBestTorrentsOpen() { return !!(window.BestTorrents && BestTorrents.isOpen()); }
function isEpisodePickerOpen() { return !!(window.EpisodePicker && EpisodePicker.isOpen()); }
// Стрелки в окне серий — через тот же пропускник шагов, что у остальных лент
function runEpisodePickerNavigation(direction) {
    if (!acceptNavStep(direction, runEpisodePickerNavigation)) return;
    if (isEpisodePickerOpen()) EpisodePicker.handleArrow(direction);
}
function isCustomFilterMenuOpen() { var m = getEl('custom-filter-menu'); return !!(m && !m.classList.contains('hidden') && customFilterMenuState); }
function openNativeSearchControl(el, trigger) {
    if (!VISIBLE(trigger || el)) return false;
    if (el.tagName === 'SELECT') {
        var fg = el.closest('.filter-group'), tl = fg ? fg.querySelector('.filter-label') : null, t = (tl && tl.textContent ? tl.textContent.trim() : 'Выбор'), o = [];
        for (var i = 0; i < el.options.length; i++) o.push({ value: el.options[i].value, label: el.options[i].textContent || el.options[i].label || el.options[i].value });
        var idx = 0; for (var j = 0; j < o.length; j++) if (String(o[j].value) === String(el.value)) { idx = j; break; } if (idx < 0) idx = 0;
        customFilterMenuState = { selectEl: el, trigger: trigger, multi: !!el.multiple, title: trigger ? (trigger.getAttribute('data-menu-title') || 'Часовой пояс') : t, options: o, index: idx, value: el.value };
        var m = ensureCustomFilterMenu();
        m.classList.toggle('clock-zone-dialog', !!trigger);
        m.classList.remove('hidden');
        renderCustomFilterMenu();
        if (trigger) {
            addClockZoneDialogClose(m);
            scrollToActiveFilterOption();
        }
        return true;
    }
    focusEl(el, { nativeFocus: true }); try { el.focus(); } catch (e) { } try { el.click(); } catch (e) { } return true;
}

/** Кнопка строки выбора в настройках (часовой пояс, размер и язык субтитров) */
function isChoiceRowButton(el) {
    return !!(el && el.tagName === 'BUTTON' && el.parentNode && el.parentNode.classList &&
        el.parentNode.classList.contains('clock-zone-row'));
}

function addClockZoneDialogClose(menu) {
    if (menu.querySelector('.clock-zone-dialog-close')) return;
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'clock-zone-dialog-close';
    button.setAttribute('aria-label', 'Закрыть');
    button.textContent = '×';
    button.addEventListener('click', function () {
        var trigger = customFilterMenuState && customFilterMenuState.trigger;
        closeCustomFilterMenu();
        if (trigger) trigger.focus();
    });
    menu.querySelector('.custom-filter-menu-panel').appendChild(button);
}

// ==================== FOCUS RESCUE ====================
function setupFocusRescue() {
    window.focusFirstTorrentCard = function () { return ScreenStrategies.torrents.ensureFocus(true); };
    window.focusFirstCatalogCard = function () { return ScreenStrategies.catalog.ensureFocus(true); };
    window.focusSearchHome = function (p) { if (p === undefined) p = true; return ScreenStrategies.search.ensureFocus(true, p); };
    window.ensureCatalogFocus = ScreenStrategies.catalog.ensureFocus;
    window.ensureDetailFocus = ScreenStrategies.detail.ensureFocus;
    window.ensureTorrentFocus = ScreenStrategies.torrents.ensureFocus;
    window.ensureSearchFocus = ScreenStrategies.search.ensureFocus;
    window.ensureConfigFocus = ScreenStrategies.config.ensureFocus;

    document.addEventListener('keydown', function (e) {
        var s = currentScreen();
        if (s === 'player') return;
        if (['home', 'torrents', 'catalog', 'search', 'detail', 'config', 'donate'].indexOf(s) === -1) return;
        var a = document.activeElement, ed = a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT');
        if (isBackKey(e.keyCode)) {
            e.preventDefault();
            e.stopImmediatePropagation();
            // В поле ввода «Назад» только выводит из поля, с экрана не уходит.
            // Backspace сюда из поля не попадает вовсе — он там стирает
            // (config.js), — так что это настоящий «Назад»: Esc, пульт.
            // Раньше в непустом поле он не делал ничего, а в пустом снимал
            // фокус — и следующий повтор того же Backspace уже уводил с экрана.
            if (ed) { blurEditor(); if (s === 'search') ScreenStrategies.search.ensureFocus(true, true); else if (s === 'catalog') ScreenStrategies.catalog.ensureFocus(true); else if (s === 'config') ScreenStrategies.config.ensureFocus(true); else if (s === 'detail') ScreenStrategies.detail.ensureFocus(true); else ScreenStrategies.torrents.ensureFocus(true); return; }
            var po = getEl('playback-overlay'), ip = po && po.classList.contains('active');
            if (ip) { cancelCurrentPlayback(); if (typeof window.releasePreloadScreen === 'function') window.releasePreloadScreen(true); return; }
            if (isCustomFilterMenuOpen()) { closeCustomFilterMenu(); return; }
            if (isBestTorrentsOpen()) { BestTorrents.close(); return; }
            if (isEpisodePickerOpen()) { EpisodePicker.close(); return; }
            if (s === 'catalog' && window.catalogState && window.catalogState.currentCatalog) { window.catalogState.lastSelectedIndex = 0; window.catalogState.lastSelectedId = null; localStorage.removeItem('lastCatalogCardIndex'); }
            onBack();
            return;
        }
        if (isArrowKey(e.keyCode)) {
            e.preventDefault();
            e.stopImmediatePropagation();
            var d = arrowDir(e.keyCode);
            if (isCustomFilterMenuOpen()) { if (d === 'up') moveCustomFilterMenu(-1); else if (d === 'down') moveCustomFilterMenu(1); return; }
            if (isBestTorrentsOpen()) { BestTorrents.handleArrow(d); return; }
            if (isEpisodePickerOpen()) {
                navKeyRepeat = !!e.repeat;
                setNavHold(d);
                runEpisodePickerNavigation(d);
                return;
            }
            // Ряды каталога и главной идут сюда, а не через navigate(), поэтому
            // флаг удержания взводим здесь: на нём висит откладывание постеров
            // в catalog.js (вставка карточки посреди твина = фриз).
            navKeyRepeat = !!e.repeat;
            setNavHold(d);
            // Единый темп шага — внутри runScreenNavigation. Это основной путь
            // стрелок на телевизоре, и до сих пор он был единственным, где
            // притормаживания не было вовсе: оно жило в navigate(), куда стрелки
            // отсюда не попадают.
            runScreenNavigation(d);
            return;
        }
        if (isOkKey(e.keyCode)) {
            e.preventDefault();
            e.stopImmediatePropagation();
            var okNow = Date.now();
            var okRepeat = e.repeat || (okKeyHeld && okNow - okKeyLastDown < OK_HELD_STALE_MS);
            okKeyHeld = true;
            okKeyLastDown = okNow;
            if (isAppleRemote()) appleOkAwaitingKeyup = true;
            if (isCustomFilterMenuOpen()) {
                if (a && a.classList.contains('clock-zone-dialog-close')) a.click();
                else applyCustomFilterMenuSelection();
                return;
            }
            if (s === 'config' && isChoiceRowButton(a)) {
                if (!okRepeat) a.click();
                return;
            }
            if (isBestTorrentsOpen()) { if (!okRepeat) BestTorrents.handleOk(); return; }
            if (isEpisodePickerOpen()) { if (!okRepeat) EpisodePicker.handleOk(); return; }
            // Долгое OK на раздаче в выдаче поиска — окно её серий
            // (episode-picker.js); обычное нажатие — на отпускании (keyup)
            if (s === 'search' && window.EpisodePicker) {
                if (okRepeat && okHoldFocused) return;
                var sf = document.querySelector('.focused');
                if (sf && sf.classList.contains('search-result-item')) {
                    if (!okRepeat) {
                        okHoldHandled = false;
                        okHoldFocused = sf;
                        clearOkHold();
                        okHoldTimer = setTimeout(function () {
                            okHoldHandled = true;
                            if (okHoldFocused && document.querySelector('.focused') === okHoldFocused) EpisodePicker.openFor(okHoldFocused);
                        }, OK_HOLD_DELETE_MS);
                    }
                    return;
                }
            }
            if (s === 'torrents') {
                var f = document.querySelector('.focused');
                if (f && f.classList.contains('torrent-card')) {
                    if (!okRepeat) {
                        okHoldHandled = false;
                        okHoldFocused = f;
                        clearOkHold();
                        okHoldTimer = setTimeout(async function () {
                            okHoldHandled = true;
                            var h = okHoldFocused && okHoldFocused.dataset ? okHoldFocused.dataset.hash : null;
                            if (typeof window.setTorrentClickSuppressed === 'function') window.setTorrentClickSuppressed(1500);
                            if (okHoldFocused) okHoldFocused.dataset.suppressClick = '1';
                            if (h && typeof window.removeTorrentByHash === 'function') await window.removeTorrentByHash(h, { skipConfirm: true });
                            setTimeout(function () { if (okHoldFocused) delete okHoldFocused.dataset.suppressClick; }, 1500);
                        }, OK_HOLD_DELETE_MS);
                    }
                    return;
                }
            }
            // Долгое OK на карточке истории — «Продолжить просмотр» на главной,
            // «История» в каталоге — убирает запись (removeHistoryCard,
            // catalog.js). Как у торрентов: обычное нажатие тогда срабатывает
            // на отпускании (keyup в setupKeyboardHandlers)
            if ((s === 'home' || s === 'catalog') && typeof window.getHistoryCardEntry === 'function') {
                // OK всё ещё держат после удаления: фокус уже на соседней
                // карточке (может, и не из истории), и автоповтор открыл бы её
                if (okRepeat && okHoldFocused) return;
                var hf = document.querySelector('.focused');
                if (hf && window.getHistoryCardEntry(hf)) {
                    if (!okRepeat) {
                        okHoldHandled = false;
                        okHoldFocused = hf;
                        clearOkHold();
                        okHoldTimer = setTimeout(function () {
                            okHoldHandled = true;
                            if (okHoldFocused && typeof window.removeHistoryCard === 'function') window.removeHistoryCard(okHoldFocused);
                        }, OK_HOLD_DELETE_MS);
                    }
                    return;
                }
                // Остальные карточки фильмов (ряды, сетки категорий и
                // «Избранного») — долгое OK добавляет в избранное или убирает
                // оттуда (toggleFavoriteCard, catalog.js); обычное — на отпускании
                if (hf && typeof window.getCardCatalogItem === 'function' && window.getCardCatalogItem(hf)) {
                    // «Прочее → Отключить добавление в избранное по удержанию»:
                    // ОК открывает карточку сразу на нажатии, без ожидания
                    // отпускания — на случай, когда отпускание до нас не
                    // доходит (клиент Apple TV) и любое нажатие выглядело
                    // удержанием. Повтор при удержании карточку повторно не жмёт
                    if (AppState.noFavoriteHold) {
                        if (!okRepeat) onOk();
                        return;
                    }
                    if (!okRepeat) {
                        okHoldHandled = false;
                        okHoldFocused = hf;
                        clearOkHold();
                        okHoldTimer = setTimeout(function () {
                            okHoldHandled = true;
                            if (okHoldFocused && typeof window.toggleFavoriteCard === 'function') window.toggleFavoriteCard(okHoldFocused);
                        }, OK_HOLD_DELETE_MS);
                    }
                    return;
                }
            }
            onOk();
            return;
        }
    }, true);

    var prevShow = window.showDetail;
    if (typeof prevShow === 'function') {
        window.showDetail = function () {
            var o = prevShow.apply(this, arguments);
            setTimeout(function () { if (currentScreen() !== 'player') ScreenStrategies.detail.ensureFocus(true); }, 220);
            return o;
        };
    }

    var prevSR = window.showSearchResults;
    if (typeof prevSR === 'function') {
        window.showSearchResults = function (opts) {
            var o = prevSR.apply(this, arguments);
            setTimeout(function () {
                // Возврат из карточки фильма: фокус уже поставлен на карточку
                // выдачи (focusLastSearchCard, torrents.js) — строкой поиска его
                // не перебиваем. Раньше этот таймер и уводил фокус из выдачи.
                if (opts && opts.restoreCard) {
                    var f = document.querySelector('.focused');
                    if (f && f.classList.contains('global-search-card')) return;
                }
                ScreenStrategies.search.ensureFocus(true, true);
            }, 120);
            return o;
        };
    }

    setTimeout(function () { ScreenStrategies.torrents.ensureFocus(true); }, 120);

    window.handleConfigNavigation = handleConfigNavigation;
    window.getConfigMenuItems = getConfigMenuItems;
    window.getTorrentTabs = getTorrentTabs;
    window.switchConfigTab = switchConfigTab;
    window.setConfigMenuActive = setConfigMenuActive;
}

/* Навигация «назад» держится на одной лишней записи в history — «часовом».
   Нажатие Назад съедает её, мы ловим popstate, превращаем его в Escape (на него
   реагируют все экраны) и кладём «часового» обратно.

   Ключевой момент: popstate УЖЕ израсходовал запись, независимо от того,
   собираемся мы обрабатывать нажатие или нет. Поэтому возвращать её надо и на
   тех ветках, где нажатие игнорируется (антидребезг, блокировка свайпом,
   повторный вход). Раньше эти ветки просто делали return — «часовой» пропадал,
   история пустела, WebView.canGoBack() навсегда становился false, и нативный
   обработчик в MainActivity начинал глотать Назад вхолостую. Со стороны это
   выглядело как намертво отказавшая кнопка — до перезагрузки страницы. */
function rearmBackSentinel() {
    window.history.pushState({ page: 'main' }, '');
}

window.addEventListener('popstate', function (e) {
    if (window.swipeBlocked) { rearmBackSentinel(); return; }
    // Этот же жест уже засчитан как свайп от края (ниже) — второй раз не считаем
    if (Date.now() - playerEdgeSwipeAt < PLAYER_EDGE_SWIPE_DEDUP_MS) { rearmBackSentinel(); return; }
    var now = Date.now();
    if (now - lastPopStateTime < 500) { rearmBackSentinel(); return; }
    lastPopStateTime = now;
    if (isProcessingBack) { rearmBackSentinel(); return; }
    isProcessingBack = true;
    e.preventDefault();
    e.stopPropagation();
    var be = new KeyboardEvent('keydown', {
        keyCode: 27,
        key: 'Escape',
        bubbles: true,
        cancelable: true
    });
    document.dispatchEvent(be);
    setTimeout(function () {
        rearmBackSentinel();
        setTimeout(function () {
            isProcessingBack = false;
        }, 300);
    }, 150);
});

rearmBackSentinel();

/*
 * Выход из плеера на iPhone и iPad — свайп от левого края, дважды.
 *
 * Пульта и аппаратного «Назад» там нет, и из встроенного плеера было не выйти —
 * только закрыть приложение. Каждый свайп — это «Назад» плеера
 * (playerBackPress): открытая панель закрывается, иначе первый свайп прячет HUD
 * с подсказкой, второй за PLAYER_BACK_EXIT_MS выходит — тем же showDetailView,
 * что и с пульта, с сохранением таймкода. Работает в любой ориентации:
 * координаты касания — по видимому окну.
 *
 * Слушатели пассивные, касания не отменяем: тап по видео, кнопки и перемотка
 * идут как раньше (сдвиг пальца больше 20 px они тапом не считают). Если
 * жест забрал Safari (системный «назад» по краю), страница получает
 * touchcancel, а «назад» приходит через popstate — это тоже playerBackPress.
 * Если успели оба, popstate в пределах PLAYER_EDGE_SWIPE_DEDUP_MS пропускаем.
 */
var PLAYER_EDGE_SWIPE_ZONE_PX = 44;     // жест начинается не дальше от края
var PLAYER_EDGE_SWIPE_MIN_PX = 60;      // столько пройти вправо
var PLAYER_EDGE_SWIPE_DEDUP_MS = 1000;
var playerEdgeSwipe = null;
var playerEdgeSwipeAt = 0;              // когда засчитан последний свайп

document.addEventListener('touchstart', function (e) {
    playerEdgeSwipe = null;
    if (!window.AppState || AppState.applePlatform !== 'apple' || currentScreen() !== 'player') return;
    if (!e.touches || e.touches.length !== 1) return;
    var t = e.touches[0];
    if (t.clientX > PLAYER_EDGE_SWIPE_ZONE_PX) return;
    // Ползунки (перемотка, громкость) тянут пальцем — их не перехватываем
    if (e.target && e.target.tagName === 'INPUT') return;
    playerEdgeSwipe = { x: t.clientX, y: t.clientY };
}, { passive: true });

document.addEventListener('touchmove', function (e) {
    var sw = playerEdgeSwipe;
    if (!sw) return;
    if (!e.touches || e.touches.length !== 1) { playerEdgeSwipe = null; return; }
    var dx = e.touches[0].clientX - sw.x, dy = Math.abs(e.touches[0].clientY - sw.y);
    // Палец ушёл вверх-вниз или назад к краю — это не свайп
    if (dy > PLAYER_EDGE_SWIPE_MIN_PX / 2 && dy > dx) { playerEdgeSwipe = null; return; }
    if (dx < PLAYER_EDGE_SWIPE_MIN_PX || dy > dx * 0.6) return;
    playerEdgeSwipe = null;
    playerEdgeSwipeAt = Date.now();
    playerBackPress(false, 'Смахните от левого края ещё раз, чтобы выйти из плеера');
}, { passive: true });

document.addEventListener('touchend', function () { playerEdgeSwipe = null; }, { passive: true });
document.addEventListener('touchcancel', function () { playerEdgeSwipe = null; }, { passive: true });

window.blockSwipe = function (ms) {
    window.swipeBlocked = true;
    setTimeout(function () {
        window.swipeBlocked = false;
    }, ms || 500);
};

// ==================== УПРАВЛЕНИЕ ГРОМКОСТЬЮ КОЛЕСОМ МЫШИ ====================
/*
 * Колесо в плеере — громкость, шаг 2%.
 *
 * Открыта панель (серии, дорожки, субтитры, настройки) — колесо её, а не
 * громкости: раньше обработчик отменял прокрутку на всём экране плеера, и
 * длинный список серий колесом не листался, а громкость при этом ехала.
 *
 * Новый уровень виден справа — вертикальная шкала в той же плашке, что и
 * индикатор перемотки (#volume-indicator, styles.css): раньше громкость
 * менялась вслепую, ползунок внизу прятался вместе с панелью управления.
 */
var VOLUME_INDICATOR_HIDE_MS = 800;
var volumeIndicatorEl = null;
var volumeIndicatorTimer = null;

function getVolumeIndicator() {
    if (volumeIndicatorEl && volumeIndicatorEl.parentNode) return volumeIndicatorEl;
    var host = getEl('player-screen');
    if (!host) return null;
    volumeIndicatorEl = getEl('volume-indicator');
    if (!volumeIndicatorEl) {
        volumeIndicatorEl = document.createElement('div');
        volumeIndicatorEl.id = 'volume-indicator';
        volumeIndicatorEl.className = 'volume-indicator';
        volumeIndicatorEl.innerHTML =
            '<div class="volume-indicator-value">100</div>' +
            '<div class="volume-indicator-track"><div class="volume-indicator-fill"></div></div>' +
            '<i class="volume-indicator-icon fi fi-rr-volume"></i>';
        host.appendChild(volumeIndicatorEl);
    }
    return volumeIndicatorEl;
}

/** @param {number} volume 0…1 (уже с учётом muted) */
function showVolumeIndicator(volume) {
    var el = getVolumeIndicator();
    if (!el) return;
    var pct = Math.round(Math.max(0, Math.min(1, volume)) * 100);
    var val = el.querySelector('.volume-indicator-value');
    var fill = el.querySelector('.volume-indicator-fill');
    if (val) val.textContent = String(pct);
    // Высота, а не transform: scaleY — шкала в 200px, пересчёт копеечный, а
    // скругление у заполнения не сплющивается
    if (fill) fill.style.height = pct + '%';
    el.classList.toggle('is-muted', pct === 0);
    var icon = el.querySelector('.volume-indicator-icon');
    if (icon) icon.className = 'volume-indicator-icon fi ' + (pct === 0 ? 'fi-rr-volume-slash' : 'fi-rr-volume');
    el.classList.add('visible');
    if (volumeIndicatorTimer) clearTimeout(volumeIndicatorTimer);
    volumeIndicatorTimer = setTimeout(function () {
        volumeIndicatorTimer = null;
        el.classList.remove('visible');
    }, VOLUME_INDICATOR_HIDE_MS);
}

function setupPlayerWheelControl() {
    var STEP = 0.02; // Шаг 2%
    var lastWheelTime = 0;
    var WHEEL_THROTTLE = 50; // Минимальный интервал между обработками (мс)

    document.addEventListener('wheel', function (e) {
        // Работаем только на экране плеера
        if (!AppState || AppState.currentScreen !== 'player') return;
        // Панель открыта — колесо листает её списки, громкость не трогаем
        if (typeof window.getOpenPlayerPanel === 'function' && window.getOpenPlayerPanel()) return;

        // Страницу под плеером колесо не прокручивает
        e.preventDefault();

        // Throttling - не обрабатываем слишком частые события
        var now = Date.now();
        if (now - lastWheelTime < WHEEL_THROTTLE) return;
        lastWheelTime = now;

        var videoPlayer = getEl('video-player');
        var volumeSlider = getEl('volume-slider');

        if (!videoPlayer) return;
        var dy = e.deltaY || 0;
        if (!dy) return;

        // Вверх = громче, вниз = тише. Из «без звука» шаг идёт от нуля:
        // иначе первый щелчок вверх включал звук сразу на прежнем уровне
        var currentVolume = videoPlayer.muted ? 0 : videoPlayer.volume;
        var newVolume = currentVolume + (dy < 0 ? STEP : -STEP);
        newVolume = Math.round(Math.max(0, Math.min(1, newVolume)) * 100) / 100;

        videoPlayer.volume = newVolume;
        if (volumeSlider) volumeSlider.value = newVolume;
        if (newVolume > 0 && videoPlayer.muted) videoPlayer.muted = false;

        showVolumeIndicator(videoPlayer.muted ? 0 : newVolume);

        // Сбрасываем таймер скрытия UI
        if (typeof window.resetMouseIdleTimer === 'function') {
            window.resetMouseIdleTimer();
        }

        try {
            localStorage.setItem('playerVolume', newVolume);
        } catch (err) { /* ignore */ }

    }, { passive: false }); // passive: false необходим для preventDefault
}

// ==================== УПРАВЛЕНИЕ МЫШЬЮ ====================
function setupMouseControls() {
    function backFromContextMenu(e) {
        // Не блокируем контекстное меню в полях ввода
        var target = e.target;
        if (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.isContentEditable) {
            return;
        }

        // Предотвращаем стандартное контекстное меню
        e.preventDefault();
        e.stopPropagation();

        // «Назад»: в плеере — как с пульта (двойное нажатие для выхода),
        // onBack плеер не разбирает — там правая кнопка ничего не делала
        if (isCustomFilterMenuOpen() && customFilterMenuState.trigger) {
            closeCustomFilterMenu();
            return;
        }
        if (AppState.currentScreen === 'player') playerBackPress(true);
        else {
            // С главной по нему не выходим (config.js: rootBackPress)
            window.backFromPointer = true;
            try { onBack(); } finally { window.backFromPointer = false; }
        }
    }

    // ПКМ доходит до «Назад» раньше действий карточки. Долгое касание
    // по-прежнему сначала обрабатывает карточка.
    document.addEventListener('contextmenu', function (e) {
        if (e.button !== 2 || (e.pointerType && e.pointerType !== 'mouse') ||
            (e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents)) return;
        backFromContextMenu(e);
    }, true);
    document.addEventListener('contextmenu', backFromContextMenu);
}

// ==================== НАВИГАЦИЯ ПО РЯДАМ-КАРУСЕЛЯМ (новый вид каталога) ====================

// Режим рядов: открыт список каталогов (не конкретный каталог) и ряды видимы.
// Проверять только наличие .catalog-row нельзя: после разделения экранов ряды
// остаются в DOM и пока открыта категория (и пока идёт затухание при возврате).
function isCatalogRowsMode() {
    if (window.catalogState.currentCatalog) return false;
    var row = document.querySelector('#catalog-rows .catalog-row');
    return !!row && VISIBLE(row);
}

// Массив массивов видимых карточек: rows[ряд][колонка]
function getCatalogRows() {
    // Кэш по поколению DOM: handleRowsNavigation зовёт эту функцию на каждое
    // нажатие стрелки, а обход — querySelectorAll по рядам плюс offsetParent
    // на каждой из ~90 карточек. isConnected — страховка от пропущенной
    // инвалидации: если контейнер рядов переписали, кэш отбрасываем.
    if (_rowsCache.gen === _focusGen && _rowsCache.rows &&
        _rowsCache.rows.length > 0 && _rowsCache.rows[0][0] &&
        _rowsCache.rows[0][0].isConnected !== false) {
        return _rowsCache.rows;
    }

    var rows = [];
    var rowEls = document.querySelectorAll('#catalog-rows .catalog-row');
    for (var i = 0; i < rowEls.length; i++) {
        var cards = rowEls[i].querySelectorAll('.catalog-row-card');
        if (!cards.length) cards = rowEls[i].querySelectorAll('.torrent-card'); // фолбэк
        var visible = [];
        for (var j = 0; j < cards.length; j++) if (VISIBLE(cards[j])) visible.push(cards[j]);
        if (visible.length > 0) rows.push(visible);
    }

    _rowsCache.gen = _focusGen;
    _rowsCache.rows = rows;

    return rows;
}

function getCatalogRowHeaders() {
    var headers = document.querySelectorAll('#catalog-rows .catalog-row-header');
    var visible = [];
    for (var i = 0; i < headers.length; i++) if (VISIBLE(headers[i])) visible.push(headers[i]);
    return visible;
}

function focusRowHeader(ri) {
    var headers = getCatalogRowHeaders();
    if (!headers[ri]) return true;
    var header = headers[ri];
    // invalidateFocusCache() здесь не нужен: перемещение фокуса DOM не меняет,
    // а вызов гарантированно сбрасывал кэш прямо перед updateFocusableElements().
    updateFocusableElements();
    var idx = focusableElements.indexOf(header);
    if (idx !== -1) setFocus(idx);
    else focusEl(header);
    return true;
}

// Позиция карточки в рядах
function findRowPosition(el, rows) {
    for (var i = 0; i < rows.length; i++) {
        for (var j = 0; j < rows[i].length; j++) {
            if (rows[i][j] === el) return { row: i, col: j };
        }
    }
    return null;
}

// Горизонтальный скролл карусели к карточке
function scrollRowToCard(card) {
    var viewport = card.closest ? card.closest('.catalog-row-viewport') : null;
    if (!viewport) return;
    var cr = card.getBoundingClientRect();
    var vr = viewport.getBoundingClientRect();
    var pad = 50;
    var cur = getScrollX(viewport);
    var target = null;
    if (cr.left < vr.left + pad) target = cur + (cr.left - vr.left - pad);
    else if (cr.right > vr.right - pad) target = cur + (cr.right - vr.right + pad);
    if (target === null) return;
    // Через setScrollX, а не scrollBy({behavior:'smooth'}): нативный плавный
    // скролл на телевизоре не работает, а ScrollToPlugin убран из index.html.
    setScrollX(viewport, target, true);
}

// Запас от края вьюпорта, при котором карточка считается видимой целиком, — как
// hp в scrollToElementIfNeeded: иначе карточку, которую мы сочли видимой,
// доводка всё равно прокрутила бы
var ROW_CARD_VISIBLE_PAD = 30;

/**
 * Индекс карточки соседнего ряда, которая на экране ближе всего по горизонтали к
 * from, — то есть под ней (над ней).
 *
 * Раньше бралась карточка с тем же номером: ряды прокручены каждый по-своему, и
 * с 10-й карточки одного ряда фокус уходил на 10-ю другого, хотя под ним была
 * 5-я, — карусель уезжала к ней через полряда.
 *
 * Из карточек, видимых целиком, — ближайшая; обрезанная краем — только если
 * видимых нет: карусели выровнены по-разному, и ближайшей по центру бывает
 * карточка на краю, а её доводка прокрутила бы, сдвинув ряд без нужды.
 *
 * Координаты — от позиции покоя: посреди твина прокрутки (стрелку только что
 * нажали) экранная позиция — середина пути; pendingScrollDeltaX — его остаток.
 */
function nearestRowCardIndex(from, targetRow) {
    if (!targetRow || !targetRow.length) return 0;
    // closest — по разу на ряд, не на карточку: подъём по DOM в горячем пути
    var fromVp = from.closest ? from.closest('.catalog-row-viewport') : null;
    var toVp = targetRow[0].closest ? targetRow[0].closest('.catalog-row-viewport') : null;
    var fr = from.getBoundingClientRect();
    var x = (fr.left + fr.right) / 2 - (fromVp ? pendingScrollDeltaX(fromVp) : 0);
    var dx = toVp ? pendingScrollDeltaX(toVp) : 0;
    var vr = toVp ? toVp.getBoundingClientRect() : null;
    var best = 0, bestD = Infinity, bestVis = -1, bestVisD = Infinity;
    for (var i = 0; i < targetRow.length; i++) {
        var r = targetRow[i].getBoundingClientRect();
        var left = r.left - dx, right = r.right - dx;
        var d = Math.abs((left + right) / 2 - x);
        if (d < bestD) { bestD = d; best = i; }
        if (vr && left >= vr.left + ROW_CARD_VISIBLE_PAD && right <= vr.right - ROW_CARD_VISIBLE_PAD && d < bestVisD) {
            bestVisD = d;
            bestVis = i;
        }
    }
    return bestVis !== -1 ? bestVis : best;
}

// Фокус карточки в ряду + скролл карусели
function focusRowCard(ri, ci, rows) {
    if (!rows || !rows[ri] || !rows[ri][ci]) return true;
    var card = rows[ri][ci];
    // invalidateFocusCache() здесь не нужен — см. focusRowHeader
    updateFocusableElements();
    var idx = focusableElements.indexOf(card);
    if (idx !== -1) setFocus(idx);
    else focusEl(card);
    return true;
}

// Навигация по рядам (←/→ внутри ряда, ↑/↓ между рядами)
function handleRowsNavigation(dir) {
    lastNavDirection = dir;
    var rows = getCatalogRows();
    if (!rows.length) return false;
    var f = (belongsToScreen(document.querySelector('.focused'), 'catalog') ? document.querySelector('.focused') : null);
    var h = getTorrentHeader(), t = getTorrentTabs();
    if (!f) return focusRowCard(0, 0, rows);

    // Фокус на карточке ряда
    var pos = findRowPosition(f, rows);
    if (pos) {
        if (dir === 'left') {
            if (pos.col > 0) return focusRowCard(pos.row, pos.col - 1, rows);
            return true; // левый край — стоим
        }
        if (dir === 'right') {
            if (pos.col < rows[pos.row].length - 1) return focusRowCard(pos.row, pos.col + 1, rows);
            return true; // правый край («Показать все») — стоим
        }
        if (dir === 'up') {
            if (pos.row > 0) return focusRowCard(pos.row - 1, nearestRowCardIndex(f, rows[pos.row - 1]), rows);
            return focusEl(t[0] || h[0] || f); // верхний ряд → на табы
        }
        if (dir === 'down') {
            if (pos.row < rows.length - 1) return focusRowCard(pos.row + 1, nearestRowCardIndex(f, rows[pos.row + 1]), rows);
            return true; // последний ряд — стоим
        }
        return true;
    }

    // Фокус на табах
    var ti = -1;
    for (var i = 0; i < t.length; i++) if (f === t[i]) { ti = i; break; }
    if (ti !== -1) {
        if (dir === 'left') return focusEl(t[Math.max(0, ti - 1)] || f);
        if (dir === 'right') return focusEl(t[Math.min(t.length - 1, ti + 1)] || f);
        if (dir === 'down') return focusRowCard(0, 0, rows);
        if (dir === 'up') return focusEl(h[Math.min(ti, h.length - 1)] || h[0] || f);
        return true;
    }

    // Фокус на шапке (настройки)
    var hi = -1;
    for (var i = 0; i < h.length; i++) if (f === h[i]) { hi = i; break; }
    if (hi !== -1) {
        if (dir === 'left') return focusEl(h[Math.max(0, hi - 1)] || f);
        if (dir === 'right') return focusEl(h[Math.min(h.length - 1, hi + 1)] || f);
        if (dir === 'down') return focusRowCard(0, 0, rows);
        return true;
    }

    // Фокус вне рядов — на первую карточку
    return focusRowCard(0, 0, rows);
}

// ==================== ИНИЦИАЛИЗАЦИЯ ====================
function initControl() {
    setupKeyboardHandlers();
    setupFocusRescue();
    setupPlayerWheelControl();
    setupMouseControls();
    window.updateFocusableElements = updateFocusableElements;
    window.setFocus = setFocus;
    window.navigate = navigate;
    window.showPlayerControls = showPlayerControls;
    window.hidePlayerControls = hidePlayerControls;
    window.hidePlayerPanelsOnly = hidePlayerPanelsOnly;
    window.hidePlayerUi = hidePlayerUi;
    window.focusFirstTorrentCard = focusFirstTorrentCard;
    window.focusSearchHome = focusSearchHome;
    window.focusEl = focusEl;
    window.invalidateFocusCache = invalidateFocusCache;
    window.showSeekOverlay = showSeekOverlay;
    window.hideSeekOverlay = hideSeekOverlay;
    window.scheduleHideSeekOverlay = scheduleHideSeekOverlay;
    window.openNativeSearchControl = window.openNativeSearchControl || function (el) { if (el && (el.tagName === 'SELECT' || el.id === 'filter-year')) { el.focus(); try { el.click(); } catch (e) { } } };
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initControl); else initControl();

/**
 * Горизонтальные ленты: shift + колесо и свайп пальцем.
 *
 * Слушатели делегированы на document. Раньше wheel вешался на каждый
 * найденный контейнер один раз на DOMContentLoaded — то есть до того, как
 * появились ряды главной и каталога (они строятся асинхронно и пересобираются
 * при обновлении подборок), поэтому в рядах колесо не работало вовсе.
 *
 * Свайп вбок — шаги фокуса, как стрелками пульта ←/→, а не драг по пикселям:
 * раньше лента ехала под пальцем и пролетала по инерции, а фокус оставался на
 * карточке, ушедшей за край. Шаг идёт тем же runScreenNavigation, что и у
 * пульта, — прокрутку ленты к карточке делает фокус (как в сетках, жесты по
 * строкам выше). Нативную горизонталь у лент выключает CSS (touch-action:
 * pan-y): вертикаль остаётся странице (#main-container, карточка фильма).
 *
 * С 2026-11-18 один свайп — одна плитка, как бы длинно или сильно ни вели
 * пальцем (просьба пользователя): раньше шаг давали каждые SWIPE_STEP_PX пути,
 * и сильный мах пролистывал несколько карточек. Шаг — на SWIPE_STEP_PX пути
 * или коротким махом при отрыве, дальше жест ничего не добавляет.
 */
(function () {
    var H_SCROLL_SELECTOR = '.files-list, ' +
        '.catalog-detail-episodes-grid, ' +
        '.catalog-detail-crew-grid, ' +
        '.catalog-detail-actors-grid, ' +
        '.catalog-detail-recommendations-grid, ' +
        '.catalog-row-viewport, ' +
        '.catalog-row, ' +
        '.episode-picker-row';

    // Элементы лент, по которым ходит пульт: карточки рядов главной и
    // каталога, файлы и серии, актёры и съёмочная группа, похожие и сборник
    var LANE_ITEM_SELECTOR = '.catalog-row-card, .file-item, .catalog-episode-card, ' +
        '.catalog-actor-card, .catalog-recommendation-card, .ep-picker-tile';

    // Столько же, сколько APP_CONSTANTS.TOUCH_MOVE_THRESHOLD_PX в app.js: до
    // этого порога касание там ещё считается тапом и открывает карточку,
    // так что раньше начинать жест нельзя — сдвинется фокус и откроется фильм
    var TOUCH_AXIS_THRESHOLD = 10;
    var SWIPE_STEP_PX = 60;       // путь пальца на один шаг, как у рядов главной
    var SWIPE_FLICK_PX = 30;      // короткий резкий мах — тоже шаг
    var SWIPE_MAX_OWED = 6;       // столько шагов доезжает после отрыва пальца

    /** Состояние догона кадрами держим на самом элементе: слушатель один на всех */
    function state(cnt) {
        if (!cnt._hScroll) cnt._hScroll = { target: getScrollX(cnt), rafId: null };
        return cnt._hScroll;
    }

    function clampX(cnt, value) {
        return Math.max(0, Math.min(getMaxScrollX(cnt), value));
    }

    function stopGlide(cnt) {
        var st = state(cnt);
        if (st.rafId) { cancelAnimationFrame(st.rafId); st.rafId = null; }
    }

    function step(cnt) {
        var st = state(cnt);
        var current = getScrollX(cnt);
        var diff = st.target - current;

        if (Math.abs(diff) < 0.6) {
            setScrollXImmediate(cnt, st.target);
            st.rafId = null;
            return;
        }

        // Чем меньше коэффициент, тем мягче.
        // 0.10 - очень мягко
        // 0.16 - оптимально
        // 0.22 - быстрее
        // 0.30 - режим «Быстрая» в ui-customizer (меньше кадров догона)
        var factor = getScrollAnimMode() === 'fast' ? 0.3 : 0.16;
        setScrollXImmediate(cnt, current + diff * factor);

        st.rafId = requestAnimationFrame(function () { step(cnt); });
    }

    /** Плавно доехать до позиции left (в координатах scrollLeft) */
    function glideTo(cnt, left) {
        var st = state(cnt);
        st.target = clampX(cnt, left);

        // «Без анимации» — ставим позицию сразу, догон кадрами не запускаем
        if (getScrollAnimMode() === 'none') {
            stopGlide(cnt);
            setScrollXImmediate(cnt, st.target);
            return;
        }
        if (!st.rafId) st.rafId = requestAnimationFrame(function () { step(cnt); });
    }

    /**
     * Контейнер под курсором/пальцем, который реально можно двигать.
     * Заголовок ряда лежит вне вьюпорта — там closest даёт .catalog-row,
     * у которого getMaxScrollX === 0, и жест уходит странице.
     */
    function findContainer(target) {
        if (!target || !target.closest) return null;
        var cnt = target.closest(H_SCROLL_SELECTOR);
        if (!cnt || getMaxScrollX(cnt) <= 0) return null;
        return cnt;
    }

    document.addEventListener('wheel', function (e) {
        var cnt = findContainer(e.target);
        if (!cnt) return;

        var dy =
            e.deltaY ||
            e.wheelDeltaY ||
            (e.wheelDelta ? -e.wheelDelta / 40 : 0) ||
            e.detail ||
            0;

        var dx = e.deltaX || e.wheelDeltaX || 0;
        var delta;

        if (Math.abs(dx) > Math.abs(dy)) {
            // Горизонтальный жест (тачпад, shift+колесо) браузер отработает сам:
            // все эти контейнеры прокручиваются нативно
            return;
        } else {
            // Вертикальное колесо ряды вбок не катает — нигде: оно листает
            // страницу (каталог, карточку фильма) или подборки (главная, home.js).
            // Ряды мышью двигает курсор у края (краевая прокрутка ниже). Событие
            // отдаём как есть, default не отменяем. Shift + колесо остаётся
            // горизонтальным жестом для ряда.
            if (!e.shiftKey) return;
            delta = dy;
        }
        if (!delta) return;

        var st = state(cnt);
        // Догон не идёт — считаем от фактической позиции, а не от старой цели
        // (её мог перебить setScrollX при навигации пультом)
        if (!st.rafId) st.target = getScrollX(cnt);

        // Ряд упёрся в край — колесо отдаём странице (default не отменяем).
        // Иначе на главной, где ряды занимают весь экран, вертикальной
        // прокрутки мышью не было бы вообще.
        var max = getMaxScrollX(cnt);
        if ((delta < 0 && st.target <= 0.5) || (delta > 0 && st.target >= max - 0.5)) return;

        e.preventDefault();
        glideTo(cnt, st.target + delta * 0.9);
    }, { passive: false });

    // ---------- Свайп пальцем: шаги фокуса ----------
    var swipe = null;
    // Шаги, которые ещё должен сделать жест: длинный или быстрый свайп копит
    // их быстрее, чем фокус успевает ходить (один шаг — NAV_STEP_BASE_MS), и
    // они доезжают по одному после отрыва пальца. Знак — направление (+ вправо).
    var owed = 0, owedLane = null, owedTarget = null, owedTimer = null;
    var stepLockUntil = 0;

    /** Лента под пальцем; у заголовка ряда — вьюпорт этого ряда */
    function findLane(target) {
        if (!target || !target.closest) return null;
        var lane = target.closest(H_SCROLL_SELECTOR);
        // Плитки расширений в настройках палец прокручивает нативно (styles.css)
        if (lane && lane.classList.contains('ext-row-viewport')) return null;
        if (lane && lane.classList.contains('catalog-row')) lane = lane.querySelector('.catalog-row-viewport');
        return lane || null;
    }

    /** Экран, которому принадлежит лента, если жест сейчас ему адресован */
    function laneScreen(lane) {
        if (!lane || lane.isConnected === false) return null;
        var sc = currentScreen();
        if (sc === 'player' || !ScreenStrategies[sc] || !ScreenStrategies[sc].handleNavigation) return null;
        // Окно серий (episode-picker.js) лежит поверх экрана, вне его разметки
        if (lane.id === 'episode-picker-row') return isEpisodePickerOpen() ? sc : null;
        return belongsToScreen(lane, sc) ? sc : null;
    }

    /** Видимые элементы ленты в порядке разметки (скрытые заглушки — мимо) */
    function laneItems(lane) {
        var all = lane.querySelectorAll(LANE_ITEM_SELECTOR), out = [];
        for (var i = 0; i < all.length; i++) {
            var it = all[i];
            if (it.hidden || it.classList.contains('hidden') || !it.offsetWidth) continue;
            out.push(it);
        }
        return out;
    }

    /** Карточка, с которой жест входит в ленту: под пальцем, иначе первая видимая целиком */
    function laneEntry(lane, items, target) {
        var base = target && target.closest ? target.closest(LANE_ITEM_SELECTOR) : null;
        if (base && items.indexOf(base) !== -1) return base;
        var vr = lane.getBoundingClientRect();
        // Лента, которая сдвигает transform саму себя, уносит и свою рамку
        var vShift = lane._txTrack === lane ? getScrollX(lane) : 0;
        for (var i = 0; i < items.length; i++) {
            var r = items[i].getBoundingClientRect();
            if (r.left >= vr.left + vShift - 1 && r.right <= vr.right + vShift + 1) return items[i];
        }
        return items[0];
    }

    /** Один шаг жеста — то же, что стрелка ←/→; false — шагать некуда */
    function laneStep(lane, right, target) {
        var sc = laneScreen(lane);
        if (!sc) return false;
        var items = laneItems(lane);
        if (!items.length) return false;
        var dir = right ? 'right' : 'left';
        var f = document.querySelector('.focused');
        var fi = f ? items.indexOf(f) : -1;
        stopGlide(lane);
        // Окно серий: фокус всегда на одной из его плиток, шаг — его собственный
        if (lane.id === 'episode-picker-row') {
            if (fi === -1 || (right ? fi === items.length - 1 : fi === 0)) return false;
            runEpisodePickerNavigation(dir);
            return true;
        }
        if (fi === -1) {
            // Фокус не в этой ленте (шапка, кнопки карточки, другой ряд или его
            // нет вовсе на телефоне) — первый шаг ставит его в ленту
            var entry = laneEntry(lane, items, target);
            lastNavDirection = dir;
            var st = ScreenStrategies[sc];
            if (st.focusItem) { st.focusItem(entry, dir); return true; }
            updateFocusableElements();
            var idx = focusableElements.indexOf(entry);
            if (idx !== -1) setFocus(idx);
            else focusEl(entry, { direction: dir });
            return true;
        }
        // У края стоим: стратегия у иных лент увела бы фокус в соседнюю
        // строку, а жест должен листать ленту, а не прыгать
        if (right ? fi === items.length - 1 : fi === 0) return false;
        runScreenNavigation(dir);
        return true;
    }

    function cancelOwed() {
        owed = 0;
        owedLane = owedTarget = null;
        if (owedTimer) { clearTimeout(owedTimer); owedTimer = null; }
    }

    function pump() {
        owedTimer = null;
        if (!owed || !owedLane) return;
        var now = Date.now();
        if (now < stepLockUntil) { owedTimer = setTimeout(pump, stepLockUntil - now + 1); return; }
        var right = owed > 0;
        owed += right ? -1 : 1;
        stepLockUntil = now + NAV_STEP_BASE_MS;
        if (!laneStep(owedLane, right, owedTarget)) { cancelOwed(); return; }
        if (owed) owedTimer = setTimeout(pump, NAV_STEP_BASE_MS + 1);
    }

    /** Жест должен ещё один шаг в сторону sign (+1 вправо, -1 влево) */
    function addOwed(sw, sign) {
        sw.steps++;
        // Разворот пальца отменяет то, что не успело доехать
        if (owed && (owed > 0) !== (sign > 0)) owed = 0;
        if (Math.abs(owed) < SWIPE_MAX_OWED) owed += sign;
        owedLane = sw.lane;
        owedTarget = sw.target;
        if (!owedTimer) pump();
    }

    document.addEventListener('touchstart', function (e) {
        swipe = null;
        // Новое касание ловит ленту: недоехавшие шаги прошлого свайпа гасим
        cancelOwed();
        if (!e.touches || e.touches.length !== 1) return;
        var lane = findLane(e.target);
        if (!lane || !laneScreen(lane)) return;
        var t = e.touches[0];
        swipe = { lane: lane, target: e.target, x: t.clientX, y: t.clientY, anchor: t.clientX, axis: null, steps: 0 };
    }, { passive: true });

    document.addEventListener('touchmove', function (e) {
        var sw = swipe;
        if (!sw || !e.touches || e.touches.length !== 1) return;
        var t = e.touches[0];

        if (!sw.axis) {
            var dx = t.clientX - sw.x, dy = t.clientY - sw.y;
            if (Math.abs(dx) < TOUCH_AXIS_THRESHOLD && Math.abs(dy) < TOUCH_AXIS_THRESHOLD) return;
            // Жест по вертикали отдаём странице: #main-container скроллится
            // нативно, на главной и в сцене вертикаль ведут свои обработчики
            if (Math.abs(dy) >= Math.abs(dx)) { swipe = null; return; }
            sw.axis = 'x';
            sw.anchor = t.clientX;      // порог не считаем за пройденный путь
        }

        if (e.cancelable) e.preventDefault();

        // Один шаг на жест: он уже сделан — остаток пути ничего не добавляет
        if (sw.steps) return;
        // Палец влево — фокус вправо, как при прокрутке ленты
        var travel = sw.anchor - t.clientX;
        if (Math.abs(travel) >= SWIPE_STEP_PX) addOwed(sw, travel > 0 ? 1 : -1);
    }, { passive: false });

    function endSwipe(e) {
        var sw = swipe;
        swipe = null;
        if (!sw || sw.axis !== 'x' || sw.steps || !e || !e.changedTouches || !e.changedTouches.length) return;
        // Короткий мах не дотянул до шага — всё равно шаг: иначе быстрый
        // щелчок пальцем по ленте ничего бы не делал
        var travel = sw.x - e.changedTouches[0].clientX;
        if (Math.abs(travel) >= SWIPE_FLICK_PX) addOwed(sw, travel > 0 ? 1 : -1);
    }

    document.addEventListener('touchend', endSwipe, { passive: true });
    document.addEventListener('touchcancel', function () { swipe = null; }, { passive: true });

    // Слушатели делегированы, обходить контейнеры больше не нужно —
    // функция оставлена, чтобы не падали внешние вызовы
    window.initSmoothHorizontalScroll = function () { };
})();

/**
 * Мышь у края ряда — ряд едет в эту сторону. Каталог (ряды-карусели) и
 * карточка фильма (актёры, похожие, серии) — так же, как на главной
 * (home.js: startHoverScroll, у неё своя версия, связанная с её фокусом).
 *
 * Колесо ряды вбок не катает (обработчик выше), а горизонтального жеста у
 * обычной мыши нет — без этого до дальних карточек указателем не добраться.
 * Курсор у правого или левого края ряда — ряд едет шагами по карточке, пока
 * не упрётся; ряд у упора зону освобождает.
 */
(function () {
    var EDGE_SELECTOR = '#catalog-rows .catalog-row-viewport, ' +
        '#detail-view .files-list, ' +
        '#detail-view .catalog-detail-actors-grid, ' +
        '#detail-view .catalog-detail-episodes-grid, ' +
        '#detail-view .catalog-detail-crew-grid, ' +
        '#detail-view .catalog-detail-recommendations-grid';
    var STEP_MS = 320;       // как HOME.HOVER_SCROLL_MS
    var STEP_SEC = 0.3;      // как HOME.HOVER_SCROLL_SEC

    var hover = { el: null, dir: 0, timer: null };
    var metrics = { el: null, at: 0, box: null, step: 0 };
    var lastMoveAt = 0, lastX = -1, lastY = -1, touchedAt = 0;

    /** Шаг — расстояние между соседними карточками (ряд каталога — через трек) */
    function cardStep(el) {
        var all = el.children;
        if (all.length === 1 && all[0].children.length > 1) all = all[0].children;
        // Только видимые: в рядах карточки фильма первым лежит скрытая заглушка
        // «Загрузка…» (.catalog-detail-row-msg), и шаг по ней выходил в 48px
        var items = [];
        for (var i = 0; i < all.length && items.length < 2; i++) {
            if (all[i].offsetWidth > 0) items.push(all[i]);
        }
        if (items.length > 1) {
            var s = items[1].offsetLeft - items[0].offsetLeft;
            if (s > 10) return s;
        }
        if (items.length === 1) return items[0].offsetWidth;
        return Math.max(120, (el.clientWidth || 600) * 0.25);
    }

    // getBoundingClientRect посреди твина — пересчёт стилей; mousemove частый,
    // а раскладка меняется только на resize: полсекунды кэша хватает
    function rowMetrics(el) {
        var now = Date.now();
        if (metrics.el !== el || now - metrics.at > 500) {
            metrics.el = el;
            metrics.at = now;
            var r = el.getBoundingClientRect();
            // Лента карточки фильма двигает transform саму себя (enableDetailRowTransform),
            // и рамка уезжает вместе со сдвигом: левая зона пряталась за край
            // экрана, а правая росла. Возвращаем рамку на место
            var shift = el._txTrack === el ? getScrollX(el) : 0;
            metrics.box = { left: r.left + shift, right: r.right + shift, width: r.width };
            metrics.step = cardStep(el);
        }
        return metrics;
    }

    function stop() {
        if (hover.timer) { clearInterval(hover.timer); hover.timer = null; }
        hover.el = null;
        hover.dir = 0;
    }

    function stepOnce() {
        var el = hover.el;
        if (!el || !el.isConnected || !hover.dir || el.offsetParent === null) { stop(); return; }
        var screen = window.AppState && AppState.currentScreen;
        if (screen !== 'catalog' && screen !== 'detail') { stop(); return; }
        var cur = getScrollX(el), max = getMaxScrollX(el);
        if ((hover.dir < 0 && cur <= 0.5) || (hover.dir > 0 && cur >= max - 0.5)) { stop(); return; }
        setScrollX(el, cur + hover.dir * rowMetrics(el).step, true, STEP_SEC);
    }

    /** @returns {boolean} true — ряд поехал, false — уже у края */
    function start(el, dir) {
        if (hover.el === el && hover.dir === dir && hover.timer) return true;
        stop();
        hover.el = el;
        hover.dir = dir;
        stepOnce();
        if (!hover.dir) return false;
        hover.timer = setInterval(stepOnce, STEP_MS);
        return true;
    }

    document.addEventListener('touchstart', function () { touchedAt = Date.now(); stop(); }, { passive: true });

    document.addEventListener('mousemove', function (e) {
        var now = Date.now();
        // Тап рисует ещё и mousemove — курсора там нет
        if (now - touchedAt < 800) return;
        if (now - lastMoveAt < 50) return;
        // Ряд поехал под неподвижным курсором — это не жест мышью
        if (e.clientX === lastX && e.clientY === lastY) return;
        lastMoveAt = now; lastX = e.clientX; lastY = e.clientY;

        var el = (e.target && e.target.closest) ? e.target.closest(EDGE_SELECTOR) : null;
        if (!el || getMaxScrollX(el) <= 0) { stop(); return; }
        var m = rowMetrics(el);
        var w = m.box.width || el.clientWidth || 0;
        // Зона примерно в карточку, но не уже 60px и не больше трети ряда
        var zone = Math.max(60, Math.min(m.step, w * 0.3));
        if (e.clientX >= m.box.right - zone) { if (start(el, 1)) return; }
        else if (e.clientX <= m.box.left + zone) { if (start(el, -1)) return; }
        stop();
    }, { passive: true });

    // Курсор ушёл за окно — mousemove больше не придёт
    document.addEventListener('mouseout', function (e) { if (!e.relatedTarget) stop(); }, { passive: true });
    window.addEventListener('blur', stop);
})();
