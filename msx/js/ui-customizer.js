// =====================================================
// UI CUSTOMIZER - Настройка внешнего вида интерфейса
// Работает поверх внешней CSS (cash94.github.io/msx).
// Все переопределения используют реальные селекторы:
//   #catalog-grid / #catalog-rows / #torrents-grid  (display:grid)
//   .torrent-card / .torrent-poster / .torrent-title / .torrent-meta
//   .rating-badge / .catalog-badge / .catalog-row-card / .catalog-show-all
//   #detail-view > * (масштаб детального просмотра через zoom)
// Навигация пультом: собственный обработчик на window (capture),
// срабатывает раньше control.js и перехватывает клавиши, пока панель открыта.
// =====================================================

(function () {
    'use strict';

    tsLog('🎨 Загрузка UI Customizer...');

    // ==================== НАСТРОЙКИ ПО УМОЛЧАНИЮ ====================

    var STORAGE_KEY = 'uiCustomizer';

    var defaultSettings = {
        cardSize: 210,               // ЕДИНЫЙ размер карточек и постеров: ширина в px (макс 260 = 260×460)
        detailScale: 100,            // масштаб содержимого detail-view, %
        detailTextScale: 100,        // шрифт описания в detail-view, % от базового
        topbarScale: 100,            // шрифт шапки (разделы, лупа, часы), % от базового
        topbarStyle: 'text',         // text | icons — пункты шапки подписями или иконками
        settingsScale: 100,          // размер экрана «Настройки», % от базового
        searchScale: 100,            // список результатов поиска по трекерам, % от базового
        catalogColumns: 'auto',      // auto | 3..8  (auto = число колонок считается из cardSize)
        // Размеры подписей карточки — в пикселях, ползунками (см. SLIDERS).
        // Прежний пресет fontSize (small/medium/large) остался только для
        // переноса ранее сохранённых настроек, см. normalizeSettings.
        titleSize: 15,               // название под постером
        ratingSize: 13,              // оценка (и статус раздачи у торрентов)
        typeSize: 13,                // тип: Фильм/Сериал
        yearSize: 12,                // год на постере
        heroTextScale: 100,          // весь текст баннера главной, % от базового
        borderRadius: 'medium',      // none | small | medium | large
        density: 'comfortable',      // compact | comfortable | spacious
        animations: 'normal',        // none | reduced | normal (CSS-переходы и анимации)
        scrollAnim: 'smooth',        // none | fast | smooth — твины ГОРИЗОНТАЛЬНОЙ прокрутки
                                     // (карусели рядов и списки в карточке фильма).
                                     // Отдельно от animations: те правила гасят CSS-переходы,
                                     // а прокрутку двигает gsap, и на слабых устройствах
                                     // тормозит именно она.
        posterBrightness: 'normal',  // dim | normal | bright
        focusColor: '#ff8c00',       // цвет рамки фокуса (#rrggbb)
        showRatings: true,
        showYear: true,
        // Баннер главной сам включает трейлер, когда фокус постоял на карточке
        // (home.js спрашивает getHeroTrailers перед каждым отсчётом)
        heroTrailers: true,
        // Главная: volume — баннер карточкой с тенью и подсветка цветами фильма
        // под рядами (класс home-volume на <html>), flat — прежний плоский вид
        homeStyle: 'volume',
        // Убрать кнопки оценок зрителей («Огонь», «Лайк», «Дизлайк», «Какашка»)
        // из карточки фильма: ни ставить, ни видеть варианты (catalog.js
        // спрашивает getHideUserRatings, когда показывает строку)
        hideUserRatings: false
    };

    // ==================== ТАБЛИЦЫ ЗНАЧЕНИЙ ====================

    // Пропорции постера: самый крупный размер — 260×460
    var CARD_MAX_W = 260;
    var CARD_MAX_H = 460;

    function posterHeight(w) {
        return Math.round(w * CARD_MAX_H / CARD_MAX_W);
    }

    function pxLabel(v) { return v + ' px'; }

    // Ползунки: min/max/шаг/значение по умолчанию/подпись
    var SLIDERS = {
        cardSize: {
            min: 120, max: CARD_MAX_W, step: 1, def: 210,
            fmt: function (v) { return v + ' × ' + posterHeight(v); }
        },
        detailScale: {
            min: 60, max: 160, step: 1, def: 100,
            fmt: function (v) { return v + '%'; }
        },
        titleSize: { min: 10, max: 26, step: 1, def: 15, fmt: pxLabel },
        // Подписи на постере — до 35 px: на крупной сетке и с дальнего дивана
        // мелкие цифры не читаются
        ratingSize: { min: 9, max: 35, step: 1, def: 13, fmt: pxLabel },
        typeSize: { min: 9, max: 35, step: 1, def: 13, fmt: pxLabel },
        yearSize: { min: 8, max: 35, step: 1, def: 12, fmt: pxLabel },
        // Масштаб текста баннера главной: название, строка с рейтингом и
        // жанрами, описание. Множитель, а не пиксели: базовые размеры
        // разные для разных экранов (медиазапросы в styles.css), и ползунок
        // увеличивает именно их.
        heroTextScale: {
            min: 80, max: 220, step: 5, def: 100,
            fmt: function (v) { return v + '%'; }
        },
        // Шрифт описания в карточке фильма. Жалобы: на 1080p с дивана не
        // прочитать. Масштаб всего detail-view (detailScale) тут не выход — он
        // тянет и кнопки, и постеры, а нужно только текст. Множитель, как у
        // баннера: базовые размеры описания свои под каждый экран.
        detailTextScale: {
            min: 80, max: 200, step: 5, def: 100,
            fmt: function (v) { return v + '%'; }
        },
        // Шрифт шапки: TorrStream, разделы, лупа, «Настройки», часы и дата.
        // Шапка — одна строка без переноса: на 1920 px в неё влезает около
        // 180%, а на 960/1280 — около 130%. Не влезает выбранное —
        // fitTopbarScale уменьшает до того, что влезает. Отступы не растут.
        topbarScale: {
            min: 80, max: 200, step: 5, def: 100,
            fmt: function (v) { return v + '%'; }
        },
        // Весь экран «Настройки» — zoom на #config-screen (styles.css). 100% —
        // базовый размер, он и так в 1.2 раза крупнее прежнего.
        settingsScale: {
            min: 80, max: 160, step: 5, def: 100,
            fmt: function (v) { return v + '%'; }
        },
        // Список результатов поиска по трекерам: вся карточка раздачи — шрифты,
        // отступы, чипы. ×1.5 на 1080p одним оказалось крупно, другим без него
        // мелко — пусть выбирают сами, от ×1.0 до ×2.0 шагом 0.1. Хранится в
        // процентах, как остальные множители: шаг 10 без дробной погрешности.
        searchScale: {
            min: 100, max: 200, step: 10, def: 100,
            fmt: function (v) { return '×' + (v / 100).toFixed(1); }
        }
    };

    // Старые пресеты. Нужны только для переноса ранее сохранённых настроек в
    // пиксельные размеры (normalizeSettings); в CSS больше не участвуют.
    var FONT_SIZES = {
        small: { title: '12px', meta: '11px' },
        medium: { title: '15px', meta: '13px' },
        large: { title: '17px', meta: '15px' }
    };

    var RADII = { none: '0px', small: '6px', medium: '12px', large: '20px' };

    var DENSITIES = {
        compact: { gap: '6px', info: '5px' },
        comfortable: { gap: '12px', info: '8px' },
        spacious: { gap: '20px', info: '12px' }
    };

    var BRIGHTNESS = { dim: '0.8', normal: '1', bright: '1.15' };

    // Что расширение может рекомендовать (extensions.js: TS.app.recommend) и в каком
    // виде: значение приводим к тому, что хранится в настройках, недопустимое — undefined.
    // Значения сверяются с теми же таблицами, по которым настройки применяются
    function hasOwn(obj, key) { return Object.prototype.hasOwnProperty.call(obj, key); }
    function recBool(v) { return v === true || v === 'true' ? true : (v === false || v === 'false' ? false : undefined); }
    function recEnum(table) { return function (v) { v = String(v); return hasOwn(table, v) ? v : undefined; }; }
    function recMatch(re) { return function (v) { v = String(v); return re.test(v) ? v : undefined; }; }
    var RECOMMENDABLE = {
        catalogColumns: recMatch(/^(auto|[3-8])$/),
        cardSize: function (v) {
            var n = Number(v);
            return typeof v !== 'boolean' && v !== '' && isFinite(n) ? clampStep(n, SLIDERS.cardSize) : undefined;
        },
        heroTrailers: recBool,
        hideUserRatings: recBool,
        showRatings: recBool,
        showYear: recBool,
        density: recEnum(DENSITIES),
        borderRadius: recEnum(RADII),
        animations: recEnum({ none: 1, reduced: 1, normal: 1 }),
        posterBrightness: recEnum(BRIGHTNESS)
    };

    function recommendValue(key, value) {
        return hasOwn(RECOMMENDABLE, key) ? RECOMMENDABLE[key](value) : undefined;
    }

    // Подписи для меню расширения: что именно поменяет «Применить рекомендуемые настройки»
    var RECOMMEND_LABELS = {
        catalogColumns: 'Колонки каталога', cardSize: 'Размер карточек',
        heroTrailers: 'Трейлеры на главной', hideUserRatings: 'Убрать оценки зрителей', showRatings: 'Оценки', showYear: 'Год',
        density: 'Плотность', borderRadius: 'Скругление', animations: 'Анимации',
        posterBrightness: 'Яркость постеров'
    };
    var RECOMMEND_VALUES = {
        'true': 'вкл', 'false': 'выкл', auto: 'авто',
        compact: 'плотно', comfortable: 'обычно', spacious: 'свободно', none: 'нет', small: 'малое',
        medium: 'среднее', large: 'большое', reduced: 'меньше', normal: 'обычно', dim: 'темнее', bright: 'ярче'
    };

    function recommendLabel(key, value) {
        var v = String(value);
        return (hasOwn(RECOMMEND_LABELS, key) ? RECOMMEND_LABELS[key] : key) + ': ' +
            (hasOwn(RECOMMEND_VALUES, v) ? RECOMMEND_VALUES[v] : v);
    }

    // Режимы анимации горизонтальной прокрутки (применяет control.js, CSS не порождают)
    var SCROLL_ANIMS = { none: 1, fast: 1, smooth: 1 };

    // Палитра популярных цветов фокуса. Первый — исходный цвет приложения.
    var FOCUS_COLORS = [
        ['#ff8c00', 'Оранжевый'],
        ['#ffd60a', 'Жёлтый'],
        ['#ff3b30', 'Красный'],
        ['#ff2d92', 'Розовый'],
        ['#af52de', 'Фиолетовый'],
        ['#4a9eff', 'Синий'],
        ['#00d1ff', 'Голубой'],
        ['#00e0a4', 'Бирюзовый'],
        ['#4caf50', 'Зелёный'],
        ['#ffffff', 'Белый']
    ];

    // #abc / #aabbcc -> '#aabbcc'; мусор -> цвет по умолчанию
    function normalizeColor(v) {
        var s = String(v === undefined || v === null ? '' : v).trim().toLowerCase();
        if (/^#[0-9a-f]{3}$/.test(s)) {
            s = '#' + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2) + s.charAt(3) + s.charAt(3);
        }
        if (/^#[0-9a-f]{6}$/.test(s)) return s;
        return defaultSettings.focusColor;
    }

    // Полупрозрачные подложки для фокуса берём из того же цвета
    function rgba(hex, alpha) {
        var n = parseInt(normalizeColor(hex).slice(1), 16);
        return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + alpha + ')';
    }

    // Цвет, разбавленный белым на долю amount (0..1): светлый текст на
    // полупрозрачной подложке того же цвета. color-mix() в Chrome 66 нет,
    // поэтому считаем здесь.
    function tint(hex, amount) {
        var n = parseInt(normalizeColor(hex).slice(1), 16);
        var ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
        for (var i = 0; i < 3; i++) ch[i] = Math.round(ch[i] + (255 - ch[i]) * amount);
        return 'rgb(' + ch[0] + ',' + ch[1] + ',' + ch[2] + ')';
    }

    // Миграция со старых раздельных настроек -> единый cardSize
    var LEGACY_ROW_TO_W = { small: 170, medium: 210, large: 260 };
    var LEGACY_CARD_TO_W = { small: 150, medium: 190, large: 220, xlarge: 260 };

    // ==================== ЗАГРУЗКА / НОРМАЛИЗАЦИЯ ====================

    function clampStep(value, cfg) {
        var v = parseFloat(value);
        if (isNaN(v)) v = cfg.def;
        v = Math.round(v / cfg.step) * cfg.step;
        if (v < cfg.min) v = cfg.min;
        if (v > cfg.max) v = cfg.max;
        return v;
    }

    // Старые версии хранили размер карточек и постеров раздельно
    // (catalogCardSize + rowPosterSize) — сворачиваем их в один cardSize.
    // Важно: вызывать ДО слияния с defaultSettings, иначе cardSize уже подставлен.
    function migrateLegacy(raw) {
        if (!raw || typeof raw !== 'object') return raw;
        if (raw.cardSize === undefined || raw.cardSize === null || isNaN(parseFloat(raw.cardSize))) {
            var legacy = LEGACY_ROW_TO_W[raw.rowPosterSize];
            if (!legacy) legacy = LEGACY_CARD_TO_W[raw.catalogCardSize];
            if (legacy) raw.cardSize = legacy;
        }
        // Старый пресет «Размер текста» (small/medium/large) — в пиксельные
        // размеры ползунков. Тоже ДО слияния с defaultSettings: после него
        // titleSize уже подставлен дефолтом, и выбор пользователя потерялся бы.
        if (raw.titleSize === undefined && FONT_SIZES[raw.fontSize]) {
            var preset = FONT_SIZES[raw.fontSize];
            raw.titleSize = parseFloat(preset.title);
            raw.ratingSize = parseFloat(preset.meta);
            raw.typeSize = parseFloat(preset.meta);
            raw.yearSize = Math.max(8, parseFloat(preset.meta) - 1);
        }

        delete raw.rowPosterSize;
        delete raw.catalogCardSize;
        return raw;
    }

    // ==================== ПОДГОНКА ПОД НИЗКИЙ ЭКРАН ====================

    // Версия автоподгонки. Лежит в сохранённых настройках и означает «этот экран
    // уже подгоняли». Нужна потому, что saveSettings() пишет ПОЛНЫЙ объект: у всех,
    // кто хоть раз открывал панель, в localStorage лежит cardSize: 210, и новый
    // дефолт до них сам не доберётся.
    var FIT_VERSION = 1;

    // ТВ 960×540 (1080p при DPR 2), лендскейп-планшет и т.п. — широкий, но низкий
    // экран. 1280×720 сюда НЕ попадает: под него есть отдельный медиазапрос.
    function shortLandscape() {
        var h = window.innerHeight || 0;
        var w = window.innerWidth || 0;
        return h > 0 && h <= 620 && w >= 700;
    }

    // На низком экране постер 210×372 съедает 69% высоты — второго ряда не видно,
    // а detail-view не влезает вообще. Считаем ширину от высоты окна так, чтобы
    // постер занимал ~47% экрана (при 540px это 144×255), и уплотняем сетку.
    function viewportDefaults() {
        if (!shortLandscape()) return null;
        return {
            cardSize: clampStep(Math.round((window.innerHeight || 540) * 0.266), SLIDERS.cardSize),
            density: 'compact'
        };
    }

    // Экран сменил класс (низкий ↔ обычный) — в Android так бывает при выборе
    // разрешения интерфейса. Размер карточек и плотность, которых пользователь
    // не трогал, подгоняем под новый экран: иначе карточки 144 px, подобранные
    // под 540, так и остались бы на 720. fitFor/fitAuto — для какого экрана и
    // какие значения выставила подгонка; у сохранённых до них настроек
    // подгонка для 960×540 узнаётся по своим значениям.
    function refitForScreen(raw, fit) {
        var kind = fit ? 'short' : 'normal';
        var auto = raw.fitAuto;
        var prev = raw.fitFor;
        if (!prev) {
            auto = { cardSize: clampStep(Math.round(540 * 0.266), SLIDERS.cardSize), density: 'compact' };
            prev = raw.cardSize === auto.cardSize && raw.density === auto.density ? 'short' : kind;
        }
        if (prev === kind) return raw;
        if (prev === 'normal') auto = { cardSize: defaultSettings.cardSize, density: defaultSettings.density };
        var cs = raw.cardSize === undefined ? defaultSettings.cardSize : raw.cardSize;
        var dn = raw.density === undefined ? defaultSettings.density : raw.density;
        if (!auto || cs !== auto.cardSize || dn !== auto.density) return raw;
        var next = fit || { cardSize: defaultSettings.cardSize, density: defaultSettings.density };
        return Object.assign({}, raw, next);
    }

    // Дефолты с учётом экрана — их же отдаёт кнопка «Сбросить»
    function resolvedDefaults() {
        return Object.assign({}, defaultSettings, viewportDefaults());
    }

    // Приводит настройки к актуальной схеме (клампинг ползунков, чистка старых полей)
    function normalizeSettings(s) {
        if (!s || typeof s !== 'object') s = {};
        delete s.rowPosterSize;
        delete s.catalogCardSize;

        s.cardSize = clampStep(s.cardSize, SLIDERS.cardSize);
        // Ползунков «Масштаб детального просмотра» и «Текст описания» в
        // панели больше нет — сохранённое раньше значение не должно остаться
        // навсегда без способа вернуть: держим 100%
        s.detailScale = defaultSettings.detailScale;
        s.detailTextScale = defaultSettings.detailTextScale;

        delete s.fontSize;

        s.titleSize = clampStep(s.titleSize, SLIDERS.titleSize);
        s.ratingSize = clampStep(s.ratingSize, SLIDERS.ratingSize);
        s.typeSize = clampStep(s.typeSize, SLIDERS.typeSize);
        s.yearSize = clampStep(s.yearSize, SLIDERS.yearSize);
        // Ползунок сначала масштабировал только описание — переносим значение
        if (s.heroTextScale === undefined && s.heroOverviewScale !== undefined) {
            s.heroTextScale = s.heroOverviewScale;
        }
        delete s.heroOverviewScale;
        s.heroTextScale = clampStep(s.heroTextScale, SLIDERS.heroTextScale);
        s.topbarScale = clampStep(s.topbarScale, SLIDERS.topbarScale);
        s.topbarStyle = s.topbarStyle === 'icons' ? 'icons' : 'text';
        s.homeStyle = s.homeStyle === 'flat' ? 'flat' : 'volume';
        s.settingsScale = clampStep(s.settingsScale, SLIDERS.settingsScale);
        s.searchScale = clampStep(s.searchScale, SLIDERS.searchScale);
        s.focusColor = normalizeColor(s.focusColor);

        s.showRatings = !!s.showRatings;
        s.showYear = !!s.showYear;
        // Не !!: у тех, кто сохранял настройки до появления этой галки, ключа в
        // localStorage нет, и трейлеры выключились бы сами собой
        s.heroTrailers = s.heroTrailers !== false;
        s.hideUserRatings = s.hideUserRatings === true;
        return s;
    }

    var currentSettings;
    try {
        var saved = localStorage.getItem(STORAGE_KEY);
        var raw = migrateLegacy(saved ? JSON.parse(saved) : null);
        var fit = viewportDefaults();
        // Разовая подгонка уже сохранённых настроек под низкий экран. Дальше
        // ползунок пользователя главнее: fitVersion сохраняется вместе с ним.
        var needFit = !!fit && !!raw && raw.fitVersion !== FIT_VERSION;
        if (raw && !needFit) raw = refitForScreen(raw, fit);
        currentSettings = normalizeSettings(needFit
            ? Object.assign({}, defaultSettings, raw, fit)
            : Object.assign({}, defaultSettings, fit, raw));
        currentSettings.fitVersion = FIT_VERSION;
        currentSettings.fitFor = fit ? 'short' : 'normal';
        currentSettings.fitAuto = fit;
        // Помечаем только то, что уже лежало в localStorage. Если настроек не было,
        // ничего не пишем — тогда дефолт продолжит подстраиваться под экран сам.
        if (saved) saveSettings();
    } catch (e) {
        currentSettings = resolvedDefaults();
    }

    // ==================== ПРИМЕНЕНИЕ НАСТРОЕК ====================

    function cardWidth() { return clampStep(currentSettings.cardSize, SLIDERS.cardSize); }
    function detailScale() { return clampStep(currentSettings.detailScale, SLIDERS.detailScale); }
    function focusColor() { return normalizeColor(currentSettings.focusColor); }

    // Режим анимации горизонтальной прокрутки — читает control.js через getScrollAnim()
    function scrollAnim() {
        return SCROLL_ANIMS[currentSettings.scrollAnim] ? currentSettings.scrollAnim : 'smooth';
    }

    // Явно заданное число колонок (0 = авто)
    function explicitColumns() {
        if (currentSettings.catalogColumns && currentSettings.catalogColumns !== 'auto') {
            var n = parseInt(currentSettings.catalogColumns, 10);
            if (!isNaN(n) && n > 0) return n;
        }
        return 0;
    }

    function densityGap() {
        var d = DENSITIES[currentSettings.density] || DENSITIES.comfortable;
        return parseFloat(d.gap) || 12;
    }

    // Ширина, доступная под карточки внутри сетки (без её собственного padding).
    // Сам грид может быть скрыт — тогда спрашиваем родителя, в крайнем случае окно.
    function gridAvailWidth() {
        var avail = 0;
        var grid = document.getElementById('catalog-grid') || document.getElementById('torrents-grid');
        if (grid) {
            avail = grid.clientWidth;
            if (!avail && grid.parentElement) avail = grid.parentElement.clientWidth;
            if (avail) avail -= 16; // padding грида 8px с каждой стороны
        }
        if (!(avail > 0)) avail = (window.innerWidth || 1280) - 16;
        return avail;
    }

    /**
     * Колонки и отступ сеток для браузеров без CSS Grid — переписывает
     * значения по умолчанию из css/legacy.css (5 колонок, 10px)
     */
    function legacyGridCss(cols, gap) {
        var grids = ['#catalog-grid', '#torrents-grid', '.global-search-grid'];
        var sel = function (suffix) {
            return grids.map(function (g) { return 'html.legacy-browser ' + g + suffix; }).join(',');
        };
        return sel('') + '{margin-right:-' + gap + '!important;}' +
            sel('>*') + '{width:calc(100% / ' + cols + ' - ' + gap + ' - 0.05px)!important;' +
            'margin:0 ' + gap + ' ' + gap + ' 0!important;}' +
            sel('>[style*="grid-column"]') + ',' +
            ['.catalog-chunk-spacer', '.catalog-header', '.load-more-trigger'].map(function (c) {
                return 'html.legacy-browser #catalog-grid>' + c;
            }).join(',') +
            '{width:calc(100% - ' + gap + ')!important;}';
    }

    // Фактическая ширина колонки: сетка растягивает карточку до 1fr, поэтому она
    // не равна заданной cardWidth() — обычно чуть больше.
    function gridColumnWidth() {
        var cols = getColumns();
        return Math.floor((gridAvailWidth() - (cols - 1) * densityGap()) / cols);
    }

    // Фактическая высота части карточки с подписью: два внутренних отступа,
    // две строки названия (line-clamp: 2), его нижний margin и строка меты.
    function cardInfoHeight() {
        var density = DENSITIES[currentSettings.density] || DENSITIES.comfortable;
        var title = clampStep(currentSettings.titleSize, SLIDERS.titleSize);
        var meta = clampStep(currentSettings.typeSize, SLIDERS.typeSize);
        return 2 * (parseFloat(density.info) || 8) +
            2 * Math.round(title * 1.3) +
            4 +
            Math.round(meta * 1.35);
    }

    // Фактическое число колонок сетки.
    // Считаем в JS (а не через CSS auto-fill), потому что control.js разбирает
    // grid-template-columns регуляркой repeat(<число>) — 'auto-fill' её ломает.
    function getColumns() {
        // Телефон в книжной ориентации — всегда две колонки, какой бы ни была
        // настройка: размер карточки и число колонок подбирают для ТВ, а на
        // узком экране одна колонка — постер во весь экран, три — мелко.
        // Медиазапрос тот же, что у блока «Телефон, книжная ориентация» в styles.css.
        if (window.matchMedia &&
            window.matchMedia('(max-width: 600px) and (orientation: portrait)').matches) return 2;

        var explicit = explicitColumns();
        if (explicit) return explicit;

        var w = cardWidth();
        var gap = densityGap();

        // Столько карточек шириной w влезает в ряд с зазором gap
        var n = Math.floor((gridAvailWidth() + gap) / (w + gap));
        if (n < 1) n = 1;
        if (n > 12) n = 12;
        return n;
    }

    // Цвет фокуса зашит в styles.css двумя цветами: #ff8c00 (общий фокус,
    // detail-view, кнопки плеера) и #4a9eff (ряды каталога, панель фильтров).
    // Перекрываем все эти правила одним выбранным цветом.
    // !important обязателен: базовые правила тоже !important, а animations.js
    // (GSAP) пишет box-shadow инлайном — инлайн проигрывает только !important.
    // Красную .filter-reset-btn-new.focused не трогаем: там цвет смысловой.
    function buildFocusCss(c) {
        var css = [];

        // Переменная для правил, которым нужен свой размер/форма рамки, а цвет —
        // выбранный пользователем (торрентный detail-view в styles.css).
        // Перечислять их здесь не нужно: они сами читают var(--focus-color).
        // --focus-color-bg и --focus-color-text — плашки и акцентные кнопки в
        // цвете фокуса (экран поиска торрентов), чтобы интерфейс был в одном цвете.
        css.push(':root{--focus-color:' + c + ';--focus-color-soft:' + rgba(c, 0.35) +
            ';--focus-color-bg:' + rgba(c, 0.14) + ';--focus-color-text:' + tint(c, 0.35) + ';}');

        // Общий фокус (styles.css:2952) и detail-view (styles.css:3693)
        css.push('.focused{box-shadow:0 0 0 3px ' + c + '!important;}');
        css.push('#detail-view .focused{box-shadow:0 0 0 3px ' + c + '!important;}');

        // Кнопки действий на экране фильма (styles.css:3698)
        css.push('#catalog-watch-btn.focused,.catalog-watch-btn.focused,' +
            '.catalog-trailer-btn.focused,#catalog-trailer-btn.focused,' +
            '.detail-progress-btn.focused,#detail-progress-btn.focused,' +
            '#catalog-toggle-overview-btn.focused,.catalog-toggle-overview-btn.focused{' +
            'box-shadow:0 0 0 3px ' + c + '!important;}');

        // Кнопка «назад» (styles.css:3710)
        css.push('#back-from-detail.focused,.detail-header .back-btn.focused{' +
            'box-shadow:0 0 0 3px ' + c + '!important;background:' + rgba(c, 0.2) + '!important;}');

        // Актёры (styles.css:3716). «Похожие» — карточки .card-modern, их
        // кольцо красит правило карточек сетки ниже
        css.push('.catalog-actor-card.focused{' +
            'box-shadow:0 0 0 3px ' + c + '!important;}');

        // Карточки сетки и «похожие» в карточке фильма: кольцо рисует слой
        // поверх постера (::after), на самой карточке гасим — постер уменьшен
        // до 0.97, и кольцо вокруг карточки висело бы в стороне от него.
        css.push('.card-modern.focused{box-shadow:none!important;}');
        css.push('.card-modern.focused .torrent-poster::after{' +
            'box-shadow:inset 0 0 0 3px ' + c + '!important;}');

        // Карточки рядов-каруселей. Кольцо рисует ТОЛЬКО постер: на самой
        // карточке гасим кольцо общего правила .focused, иначе вокруг постера
        // (он теперь в своих границах, scale 0.97 → 1) их видно два.
        // Тень «подъёма» здесь убрана вслед за styles.css: блюр в 40px
        // перерисовывался на каждую смену фокуса и ронял кадры на телевизоре.
        css.push('.catalog-row-card.focused{box-shadow:none!important;}');
        css.push('.catalog-row-card.focused .torrent-poster::after{' +
            'box-shadow:inset 0 0 0 3px ' + c + '!important;}');

        // Карточка «Показать все» (styles.css:3972)
        css.push('.catalog-show-all.focused .show-all-inner{' +
            'border-color:' + c + '!important;background:#26262d!important;' +
            'box-shadow:0 0 0 3px ' + c + '!important;}');

        // Заголовок ряда (styles.css:3983/3987)
        css.push('.catalog-row-header.focused{background:' + rgba(c, 0.08) + '!important;}');
        css.push('.catalog-row-header.focused .catalog-row-title{' +
            'color:' + c + '!important;text-shadow:0 0 20px ' + rgba(c, 0.4) + '!important;}');

        // Кнопки плеера (styles.css:1515)
        css.push('.control-btn.focused{background:' + rgba(c, 0.2) + '!important;' +
            'box-shadow:0 0 0 3px ' + c + '!important;}');

        // Панель фильтров. :hover вместе с .focused: мышью панель подсвечивалась
        // исходным синим, а пультом — выбранным цветом
        css.push('.filter-back-btn:hover,.filter-close-btn:hover,' +
            '.filter-back-btn:focus-visible,.filter-close-btn:focus-visible,' +
            '.filter-back-btn.focused,.filter-close-btn.focused{' +
            'background:' + rgba(c, 0.2) + '!important;box-shadow:0 0 0 2px ' + c + '!important;}');
        css.push('.filter-item:hover,.filter-item.focused{background:' + rgba(c, 0.1) + '!important;' +
            'box-shadow:0 0 0 2px ' + c + '!important;}');
        css.push('.filter-value-item:hover,.filter-value-item.focused{background:' + rgba(c, 0.15) + '!important;' +
            'box-shadow:0 0 0 2px ' + c + '!important;}');

        // Кнопка «пропустить» в плеере (styles.css:3085/3091)
        css.push('.skip-button.focused{border-color:' + c + '!important;' +
            'box-shadow:0 0 10px ' + c + ',0 2px 8px rgba(0,0,0,0.2)!important;}');
        css.push('.skip-button.focused.filled{' +
            'box-shadow:0 0 15px ' + c + ',0 4px 15px rgba(0,0,0,0.3)!important;}');

        // Сама панель настройки — живой предпросмотр выбранного цвета.
        // Селектор длиннее, чем в injectPanelStyles(), чтобы победить
        // независимо от порядка тегов <style> в head.
        css.push('.ui-customizer-overlay .ui-customizer-panel .ui-focused{' +
            'box-shadow:0 0 0 3px ' + c + '!important;outline:none!important;}');

        return css;
    }

    function buildSettingsCss() {
        var w = cardWidth();
        var h = posterHeight(w);
        var cols = getColumns();
        var titleSize = clampStep(currentSettings.titleSize, SLIDERS.titleSize);
        var ratingSize = clampStep(currentSettings.ratingSize, SLIDERS.ratingSize);
        var typeSize = clampStep(currentSettings.typeSize, SLIDERS.typeSize);
        var yearSize = clampStep(currentSettings.yearSize, SLIDERS.yearSize);
        var heroTextScale = clampStep(currentSettings.heroTextScale, SLIDERS.heroTextScale);
        var detailTextScale = clampStep(currentSettings.detailTextScale, SLIDERS.detailTextScale);
        var topbarScale = clampStep(currentSettings.topbarScale, SLIDERS.topbarScale);
        var settingsScale = clampStep(currentSettings.settingsScale, SLIDERS.settingsScale);
        var searchScale = clampStep(currentSettings.searchScale, SLIDERS.searchScale);
        var radius = RADII[currentSettings.borderRadius] || RADII.medium;
        var density = DENSITIES[currentSettings.density] || DENSITIES.comfortable;
        var bright = BRIGHTNESS[currentSettings.posterBrightness] || BRIGHTNESS.normal;
        var scale = detailScale();

        var css = [];

        // 1. Сетка: ширина карточки задаёт число колонок (либо оно задано явно)
        //    grid-gap — для очень старых Grid-реализаций (Chrome < 66), где
        //    непрефиксного gap ещё нет; современные браузеры берут gap ниже.
        // .global-search-grid — выдача глобального поиска: колонки и отступы
        //    как у каталога, иначе поиск жил бы по базовым 5 колонкам
        css.push('#catalog-grid,#catalog-rows,#torrents-grid,.global-search-grid{' +
            'grid-template-columns:repeat(' + cols + ',1fr)!important;' +
            'grid-gap:' + density.gap + '!important;' +
            'gap:' + density.gap + '!important;}');
        // Старые браузеры без CSS Grid (webOS 4 — Chrome 53): та же сетка на
        // flex с переносом, см. css/legacy.css. Остальным не нужно
        if (document.documentElement.className.indexOf('legacy-browser') !== -1) {
            css.push(legacyGridCss(cols, density.gap));
        }

        // Подсказка для content-visibility, чтобы скролл не «прыгал».
        // Резерв под неотрисованной карточкой должен совпадать с реальной высотой
        // ряда, иначе каждый входящий в кадр ряд меняет размер и толкает всё, что
        // ниже. Поэтому считаем от ФАКТИЧЕСКОЙ ширины колонки (карточка растянута
        // до 1fr, это не заданные cardSize) и от реальной высоты подписи.
        // Точное значение замеряет measureCatalogCardHeight() в catalog.js по
        // отрисованному ряду и пишет в --catalog-card-h; число здесь — резерв на
        // первый кадр, до замера.
        //var colW = gridColumnWidth();
        //css.push('.torrent-card.catalog-card{contain-intrinsic-size:' + colW + 'px ' +
            //'var(--catalog-card-h,' + Math.round((colW - 2) * 1.5 + cardInfoHeight()) + 'px)!important;}');

        // 2. ТОТ ЖЕ размер — постеры в рядах-каруселях каталога (.catalog-row-card)
        css.push('.catalog-row-card,.catalog-row-viewport .catalog-row-card{' +
            'flex:0 0 ' + w + 'px!important;width:' + w + 'px!important;}');
        css.push('.catalog-row-viewport .catalog-row-card{height:' + h + 'px!important;}');
        css.push('.catalog-row-card .torrent-poster,.catalog-row-viewport .catalog-row-card .torrent-poster,.row-poster-img{' +
            'width:' + w + 'px!important;height:' + h + 'px!important;}');
        // Карточка «Показать все» — тот же размер
        css.push('.catalog-show-all,.catalog-row-viewport .catalog-show-all{' +
            'flex:0 0 ' + w + 'px!important;width:' + w + 'px!important;}');
        css.push('.catalog-show-all .show-all-inner,.catalog-row-viewport .catalog-show-all .show-all-inner{' +
            'width:' + w + 'px!important;height:' + h + 'px!important;}');

        // 3. Скругление карточек
        css.push('.torrent-card{border-radius:' + radius + '!important;}');

        // 4. Плотность: внутренний отступ информации
        css.push('.torrent-info{padding:' + density.info + '!important;}');

        // 5. Размеры подписей — с ползунков, каждый отдельно.
        //    height/max-height снимаем: у карточек рядов название с фиксированной
        //    высотой под два ряда строк, и крупный шрифт в неё не влезал бы.
        css.push('.torrent-title{font-size:' + titleSize + 'px!important;' +
            'height:auto!important;max-height:none!important;}');
        // Строка «год · ★ оценка» под названием в сетке категории — тем же
        // кеглем, что и название: отдельным, мельче, она читалась с трудом
        css.push('#catalog-grid .catalog-card-sub,#torrents-grid .catalog-card-sub,.global-search-grid .catalog-card-sub{font-size:' + titleSize + 'px!important;}');
        css.push('.rating-badge,.card-modern .torrent-playing,.card-modern .torrent-size{' +
            'font-size:' + ratingSize + 'px!important;}');
        css.push('.torrent-meta,.torrent-badge{font-size:' + typeSize + 'px!important;}');
        css.push('.card-modern .poster-year{font-size:' + yearSize + 'px!important;}');
        // Текст баннера главной: название, строка с рейтингом и жанрами,
        // описание. Множитель к базовому размеру каждого элемента (переменная
        // --hero-size в styles.css). Именно текст, а не блок: zoom тянул бы
        // вместе с буквами кнопки и отступы, а баннер масштабировать не нужно.
        css.push(':root{--hero-text-scale:' + (heroTextScale / 100) + ';}');
        // Описание в карточке фильма (#catalog-detail-overview) и торрента
        // (#detail-subtitle): все их font-size в styles.css умножаются на эту
        // переменную. Обрезка по строкам остаётся — длинное раскрывает «Подробнее».
        css.push(':root{--detail-text-scale:' + (detailTextScale / 100) + ';}');
        // Шапка разделов (#home-topbar): все её font-size в styles.css
        // умножаются на эту переменную. Высота шапки от этого меняется —
        // главная перекладывается в applySettings (HomeScreen.layout).
        css.push(':root{--topbar-scale:' + (topbarScale / 100) + ';}');
        // Экран «Настройки» (zoom на #config-screen) и панель «Внешний вид»:
        // базовые 1.2 × ползунок
        css.push(':root{--settings-zoom:' + (1.2 * settingsScale / 100).toFixed(3) + ';}');
        // Список результатов поиска по трекерам: шрифты и отступы карточек
        // раздач в styles.css умножаются на эту переменную
        css.push(':root{--search-scale:' + (searchScale / 100) + ';}');

        // Полоса на постере растёт вместе с тем, что в ней лежит
        css.push('.card-modern .poster-bar{height:' +
            (Math.max(ratingSize, typeSize) + 14) + 'px!important;}');

        // 6. Рейтинги / год
        // У «похожих» в карточке фильма в полосе только оценка — без неё
        // гасим полосу целиком, иначе под постером висела бы пустая плашка
        // .catalog-sub-dot-r — точка после оценки в строке под названием сетки
        if (!currentSettings.showRatings) css.push('.rating-badge,.catalog-sub-dot-r,' +
            '.catalog-recommendation-card .poster-bar{display:none!important;}');
        // .catalog-badge — год у карточек рядов, .poster-year — у карточек сетки,
        // .catalog-sub-year — в строке под названием у сетки категории
        // (catalog.js: appendCatalogCardSub) вместе с точкой после него
        if (!currentSettings.showYear) css.push('.catalog-badge,.card-modern .poster-year,' +
            '.catalog-sub-year,.catalog-sub-dot-y{display:none!important;}');

        // 7. Яркость постеров.
        //    При «Обычной» фильтра нет вовсе: brightness(1) ничего не меняет в
        //    картинке, но не бесплатен — на Chrome 66 (Android TV) каждый кадр
        //    с отфильтрованными постерами рисовался втрое дольше (замер в
        //    эмуляторе: 42 мс против 14 мс на кадр ряда каталога).
        //    Фильтр — только на саму картинку: раньше он стоял и на обёртке
        //    .row-poster-img, и на img внутри неё, и «Приглушённая» затемняла
        //    постеры рядов дважды (0.8 × 0.8).
        if (bright !== BRIGHTNESS.normal) {
            css.push('.torrent-poster img,.row-poster-img>img,img.catalog-poster-img{filter:brightness(' + bright + ')!important;}');
        }

        // 8. Масштаб detail-view.
        //    zoom вешаем на содержимое (а не на сам #detail-view — он position:fixed inset:0
        //    и является скролл-контейнером), фон-подложку #catalog-detail-backdrop
        //    (position:fixed) исключаем, иначе она вылезет за экран.
        if (scale !== 100) {
            css.push('#detail-view>*:not(#catalog-detail-extra),' +
                '#detail-view>#catalog-detail-extra>*:not(#catalog-detail-backdrop){' +
                'zoom:' + (scale / 100) + '!important;}');
        }

        // 9. Цвет фокуса
        css = css.concat(buildFocusCss(focusColor()));

        // 10. Анимации (none/reduced помогают производительности на слабых ТВ)
        if (currentSettings.animations === 'none') {
            css.push('*,*::before,*::after{transition:none!important;animation:none!important;}');
            // Фокус панели фильтров задаёт переход с !important и двумя классами
            // (styles.css) — общее правило выше его не перебивает
            css.push('.filter-back-btn.focused,.filter-close-btn.focused,.filter-item.focused,' +
                '.filter-value-item.focused,.filter-reset-btn-new.focused,' +
                '.control-btn.focused,.audio-item.focused,.episode-item.focused,.subtitle-item.focused,' +
                '#exit-player-btn.focused,.close-panel-btn.focused{transition:none!important;}');
        } else if (currentSettings.animations === 'reduced') {
            css.push('*,*::before,*::after{transition-duration:.1s!important;animation-duration:.1s!important;}');
            // Бегущая строка — не украшение, а способ прочитать длинное
            // название: за 0,1 с она пролетала мимо. Длительность — своя,
            // из applyTitleMarquee (control.js)
            css.push('.focused .marquee-text.marquee>span{animation-duration:var(--mq-dur,8s)!important;}');
        }

        return css.join('\n');
    }

    // ==================== ШАПКА: ПОДГОНКА ПО ШИРИНЕ ====================
    //
    // Замер шапки при последнем показе: {w: ширина окна, avail, fixed, unit}.
    // unit — ширина всех пунктов при масштабе 1 (текст растёт с масштабом),
    // fixed — отступы между ними и поля шапки (от масштаба не зависят).
    // Нужен потому, что панель «Внешний вид» открывают из «Настроек», а там
    // шапка скрыта и мерить нечего — берём замер, сделанный при запуске.
    var topbarMetrics = null;
    // Ширина окна, для которой подгонка сделана по живому замеру. Пока null —
    // ensureTopbarFit (его зовёт showContentScreen при показе раздела) доделает.
    var topbarFitWidth = null;

    function measureTopbar(tb, scale) {
        // Кнопки разделов лежат в #home-nav-drawer (index.html). Сама обёртка
        // растянута на всё свободное место, её ширина — не текст: меряем её
        // детей. На телефоне она выезжающая панель (position: fixed) и в строку
        // шапки не входит вовсе — её пропускает проверка ниже.
        var kids = [], textW = 0, fixed = 0;
        for (var k = 0; k < tb.children.length; k++) {
            var child = tb.children[k];
            if (child.id === 'home-nav-drawer' && getComputedStyle(child).position !== 'fixed') {
                for (var d = 0; d < child.children.length; d++) kids.push(child.children[d]);
            } else {
                kids.push(child);
            }
        }
        for (var i = 0; i < kids.length; i++) {
            var cs = getComputedStyle(kids[i]);
            if (cs.position === 'absolute' || cs.position === 'fixed' || cs.display === 'none') continue;
            textW += kids[i].getBoundingClientRect().width;
            // margin-left:auto у лупы — это свободное место, а не отступ
            if (kids[i].id !== 'tab-search') fixed += parseFloat(cs.marginLeft) || 0;
            fixed += parseFloat(cs.marginRight) || 0;
        }
        var tcs = getComputedStyle(tb);
        fixed += (parseFloat(tcs.paddingLeft) || 0) + (parseFloat(tcs.paddingRight) || 0);
        topbarMetrics = { w: window.innerWidth, avail: tb.clientWidth, fixed: fixed, unit: textW / scale };
    }

    /**
     * Масштаб шапки с ползунка, но не больше того, что влезает в строку.
     * Урезанный пишем инлайном на <html> — он перебивает :root из <style>.
     */
    function fitTopbarScale() {
        var root = document.documentElement;
        var want = clampStep(currentSettings.topbarScale, SLIDERS.topbarScale) / 100;
        root.style.removeProperty('--topbar-scale');
        topbarFitWidth = null;
        var tb = document.getElementById('home-topbar');
        if (!tb) return;
        if (tb.clientWidth > 0) {
            measureTopbar(tb, want);
            topbarFitWidth = window.innerWidth;
        }
        var m = topbarMetrics;
        if (!m || m.w !== window.innerWidth || !(m.unit > 0)) return;
        if (m.fixed + m.unit * want <= m.avail) return;
        var fit = Math.floor((m.avail - m.fixed) / m.unit * 20) / 20;
        if (fit < SLIDERS.topbarScale.min / 100) fit = SLIDERS.topbarScale.min / 100;
        if (fit < want) root.style.setProperty('--topbar-scale', String(fit));
    }

    /**
     * Шапку показали (showContentScreen): если подгонку ещё не делали по живому
     * замеру для этой ширины окна — делаем. Иначе выходим сразу, так что звать
     * на каждый показ раздела дёшево. Высота шапки могла смениться — сбрасываем
     * замер отступа баннера главной (home.js: cachedHeroTop).
     */
    function ensureTopbarFit() {
        if (topbarFitWidth === window.innerWidth) return;
        var tb = document.getElementById('home-topbar');
        if (!tb || !tb.clientWidth) return;
        fitTopbarScale();
        try { if (typeof window.invalidateHomeLayoutCache === 'function') window.invalidateHomeLayoutCache(); } catch (e) { }
    }
    window.ensureTopbarFit = ensureTopbarFit;

    function applySettings() {
        var style = document.getElementById('ui-customizer-style');
        if (!style) {
            style = document.createElement('style');
            style.id = 'ui-customizer-style';
            document.head.appendChild(style);
        }
        style.textContent = buildSettingsCss();
        // torrents.js (applyFocusColorVars) дублирует --focus-color инлайном на
        // <html>, а инлайн перебивает :root из <style> выше. Пишем туда же, иначе
        // при выборе цвета в панели всё, что берёт цвет из переменной (ползунки
        // и переключатели панели, настройки, экран поиска), оставалось старого
        // цвета до «Сохранить».
        try {
            var fc = focusColor();
            document.documentElement.style.setProperty('--focus-color', fc);
            document.documentElement.style.setProperty('--focus-color-soft', rgba(fc, 0.35));
        } catch (e) { }
        // Шапка иконками — классом на <html>: подписи и иконки лежат в разметке
        // обе (index.html), styles.css показывает нужные. До подгонки по ширине:
        // иконки занимают меньше места, чем подписи
        try {
            document.documentElement.classList.toggle('topbar-icons', currentSettings.topbarStyle === 'icons');
            topbarFitWidth = null;
        } catch (e) { }
        // Объёмная главная — тоже классом на <html>; подсветку под рядами
        // главная перерисует от текущего кадра сама (home.js: syncVolume)
        try {
            var vol = currentSettings.homeStyle !== 'flat';
            if (document.documentElement.classList.contains('home-volume') !== vol) {
                document.documentElement.classList.toggle('home-volume', vol);
                if (window.HomeScreen && typeof HomeScreen.syncVolume === 'function') HomeScreen.syncVolume();
            }
        } catch (e) { }
        try { fitTopbarScale(); } catch (e) { }
        // Размер карточки/шрифт/плотность изменились — прежний замер высоты ряда
        // больше не годится. Снимаем его, чтобы заработал резерв из buildSettingsCss,
        // и перезамеряем на следующем кадре, когда сетка уже перестроится.
        document.documentElement.style.removeProperty('--catalog-card-h');
        try {
            if (typeof window.measureCatalogCardHeight === 'function') {
                if (typeof requestAnimationFrame === 'function') requestAnimationFrame(window.measureCatalogCardHeight);
                else setTimeout(window.measureCatalogCardHeight, 16);
            }
        } catch (e) { }
        // Число колонок изменилось — сбрасываем кэш навигации в control.js
        try { if (typeof window.invalidateColumnsCache === 'function') window.invalidateColumnsCache(); } catch (e) { }
        // ...и замер отступа баннера на главной: шрифт с плотностью меняют
        // высоту липкой шапки, а размер окна при этом тот же, и по нему одному
        // главная устаревший замер не заметила бы (home.js: cachedHeroTop)
        try { if (typeof window.invalidateHomeLayoutCache === 'function') window.invalidateHomeLayoutCache(); } catch (e) { }
        // Сброса замера мало: ползунок «Шапка» меняет её высоту прямо на
        // глазах, и без перекладки баннер главной уезжал бы под шапку или
        // отрывался от неё до следующего resize. Вне главной layout ничего не
        // делает, а при возврате на неё главная переложится сама.
        try { if (window.HomeScreen && typeof HomeScreen.layout === 'function') HomeScreen.layout(); } catch (e) { }
        // ...и перекладываем нарезку сетки каталога: чанки виртуализации режутся
        // по строкам, а строка теперь другой ширины. Без этого распорка встала бы
        // посреди ряда и раскладка разъехалась бы (catalog.js: chunkAlignedToRows).
        try { if (typeof window.realignCatalogChunks === 'function') window.realignCatalogChunks(); } catch (e) { }
        syncHeroTrailers();
        // Строку оценок в карточке прячет/возвращает catalog.js (там же класс
        // has-user-ratings для вёрстки и сброс кэша фокуса)
        try { if (typeof window.syncUserRatingsVisibility === 'function') window.syncUserRatingsVisibility(); } catch (e) { }
        tsLog('🎨 Настройки внешнего вида применены:', JSON.stringify(currentSettings));
    }

    /**
     * Галка трейлеров на CSS не влияет — её применяем прямо здесь, и только на
     * переходе значения: applySettings зовётся и на resize, и на любую другую
     * настройку, а гасить/перезаводить играющий баннер каждый раз незачем.
     */
    var lastHeroTrailers = null;
    function syncHeroTrailers() {
        var on = currentSettings.heroTrailers !== false;
        if (on === lastHeroTrailers) return;
        lastHeroTrailers = on;
        try {
            if (!window.HomeScreen) return;
            // Выключили — гасим сразу, а не «когда-нибудь потом»: галку жмут
            // именно потому, что мешает прямо сейчас. Включили — заводим отсчёт
            // для карточки под фокусом, не дожидаясь нажатия стрелки.
            var fn = on ? HomeScreen.rearmTrailer : HomeScreen.stopTrailer;
            if (typeof fn === 'function') fn();
        } catch (e) { }
    }

    function saveSettings() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(currentSettings));
        } catch (e) {
            console.error('UI Customizer: ошибка сохранения', e);
        }
    }

    // ==================== СТИЛИ САМОЙ ПАНЕЛИ ====================

    function injectPanelStyles() {
        if (document.getElementById('ui-customizer-panel-style')) return;
        var s = document.createElement('style');
        s.id = 'ui-customizer-panel-style';
        s.textContent = [
            // Оформление — как у экрана «Настройки» (styles.css, #config-screen):
            // тёмные плашки с полупрозрачной рамкой, белые заголовки, выбранное
            // значение и главная кнопка — белые, переключатели вместо галок.
            // Акцентный цвет один — цвет фокуса (--focus-color из buildFocusCss):
            // кольцо фокуса, заливка ползунка, включённый переключатель.
            '.ui-customizer-overlay{position:fixed;top:0;left:0;right:0;bottom:0;z-index:100000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.8);}',
            '.ui-customizer-overlay.hidden{display:none;}',
            // Размер — тем же масштабом, что и экран «Настройки», из которого
            // панель открывают (--settings-zoom: базовые 1.2 × ползунок
            // «Экран Настройки»): на ТВ 1080p прежний был мелковат. vw/vh под
            // zoom тоже умножаются — делим на него, иначе панель вылезла бы за
            // экран. calc с var() в Chrome 66 работает.
            '.ui-customizer-panel{zoom:var(--settings-zoom,1.2);width:calc(92vw / var(--settings-zoom,1.2));max-width:760px;max-height:calc(88vh / var(--settings-zoom,1.2));display:flex;flex-direction:column;background:#0e0e12;border:1px solid rgba(255,255,255,0.08);border-radius:16px;box-shadow:0 24px 80px rgba(0,0,0,0.7);overflow:hidden;color:#e0e0e0;}',
            '.ui-customizer-header{flex:0 0 auto;display:flex;align-items:center;justify-content:space-between;padding:20px 24px 16px;border-bottom:1px solid rgba(255,255,255,0.06);}',
            '.ui-customizer-header h2{margin:0;font-size:24px;font-weight:700;color:#fff;}',
            '.ui-customizer-close{display:flex;align-items:center;justify-content:center;flex:0 0 auto;width:40px;height:40px;padding:0;background:rgba(255,255,255,0.12);color:#fff;border:0;border-radius:50%;font-size:15px;line-height:1;cursor:pointer;}',
            '.ui-customizer-close i{display:block;line-height:1;}',
            '.ui-customizer-close:hover{background:rgba(255,255,255,0.2);}',
            // min-height:0 обязателен, иначе flex-элемент не сжимается и скролл ломается
            '.ui-customizer-content{flex:1 1 auto;min-height:0;padding:0 24px 12px;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;}',
            '.ui-customizer-group{padding:0 0 16px;border-bottom:1px solid rgba(255,255,255,0.06);}',
            '.ui-customizer-group:last-child{border-bottom:none;}',
            // Залипающий заголовок: всегда видно, какой параметр настраиваешь
            '.ui-customizer-group h3{position:sticky;top:0;z-index:3;display:flex;align-items:baseline;justify-content:space-between;' +
            'margin:0 -24px 8px;padding:16px 24px 8px;font-size:17px;font-weight:700;color:#fff;background:#0e0e12;}',
            '.ui-customizer-hint{margin:0 0 10px;font-size:13px;line-height:1.4;color:#8a8a96;}',
            // ВАЖНО: внутри панели отступы делаются margin'ами, а не gap.
            // gap во flexbox работает только с Chrome 84, а панель должна
            // выглядеть одинаково и на старых ТВ (Chrome 66) — там всё
            // «слипалось» в одну кучу. Значения подобраны так, чтобы
            // геометрия совпадала с прежними gap.
            '.ui-customizer-options{display:flex;flex-wrap:wrap;margin:-4px;}',   // -4px + 4px у детей = зазор 8px
            // Варианты — как .settings-chip в настройках, выбранный — белый
            '.ui-option{background:rgba(255,255,255,0.06);color:#cfd4dc;border:1px solid rgba(255,255,255,0.1);border-radius:10px;margin:4px;padding:9px 18px;font-family:inherit;font-size:15px;cursor:pointer;transition:background .15s,color .15s;}',
            '.ui-option:hover{background:rgba(255,255,255,0.12);}',
            '.ui-option.active,.ui-option.active:hover{background:#fff;border-color:#fff;color:#000;font-weight:600;}',
            // Строки выбора — как строки списка настроек (#config-screen
            // .settings-list / .clock-zone-row): общий блок, разделители,
            // значение серым под названием, справа шеврон вниз
            '.ui-choice-list{background:#141419;border:1px solid rgba(255,255,255,0.06);border-radius:14px;}',
            '.ui-choice{position:relative;display:block;width:100%;min-height:62px;margin:0;padding:14px 64px 14px 20px;box-sizing:border-box;background:transparent;border:0;border-top:1px solid rgba(255,255,255,0.06);border-radius:0;color:#fff;font-family:inherit;text-align:left;cursor:pointer;}',
            '.ui-choice:first-child{border-top:0;border-radius:14px 14px 0 0;}',
            '.ui-choice:last-child{border-radius:0 0 14px 14px;}',
            '.ui-choice:hover{background:rgba(255,255,255,0.03);}',
            '.ui-choice.ui-focused{border-radius:14px;}',
            '.ui-choice::after{content:"";position:absolute;top:50%;right:37px;width:9px;height:9px;margin-top:-7px;border-right:2px solid currentColor;border-bottom:2px solid currentColor;-webkit-transform:rotate(45deg);transform:rotate(45deg);}',
            '.ui-choice-title{display:block;font-size:17px;line-height:1.35;}',
            '.ui-choice-value{display:block;margin-top:3px;font-size:14px;color:#8a8a96;}',
            // Окно выбора — поверх всплывающей панели (z-index 100000)
            '.ui-choice-menu{z-index:100001;}',
            '.ui-choice-menu-hint{padding:0 19px 10px;font-size:13px;line-height:1.4;color:#8a8a96;}',
            '.ui-choice-opt{display:flex;align-items:center;}',
            // Тонкая тёмная обводка — чтобы «Белый» было видно на светлом фоне
            '.ui-choice-dot{flex:0 0 auto;width:18px;height:18px;margin-right:12px;border-radius:50%;box-shadow:inset 0 0 0 1px rgba(0,0,0,.35);}',
            // Ползунок: заливка — цветом фокуса, бегунок белый, как у переключателей
            '.ui-slider{display:flex;align-items:center;padding:10px 8px;border-radius:10px;user-select:none;-webkit-user-select:none;touch-action:pan-y;}',
            '.ui-slider>*+*{margin-left:18px;}',
            '.ui-slider-track{position:relative;flex:1 1 auto;height:6px;background:rgba(255,255,255,0.14);border-radius:3px;cursor:pointer;}',
            '.ui-slider-fill{position:absolute;left:0;top:0;bottom:0;width:0;background:var(--focus-color,#ff8c00);border-radius:3px;}',
            '.ui-slider-thumb{position:absolute;top:50%;left:0;width:20px;height:20px;margin:-10px 0 0 -10px;background:#fff;border-radius:50%;box-shadow:0 1px 4px rgba(0,0,0,.5);}',
            '.ui-slider-val{flex:0 0 auto;min-width:104px;text-align:right;font-size:16px;font-weight:600;color:#fff;}',
            '.ui-slider.ui-focused .ui-slider-thumb{width:24px;height:24px;margin:-12px 0 0 -12px;}',
            // Подписи краёв — ровно под концами дорожки: справа от неё в строке
            // ещё отступ 18px и значение (min-width 104px), поэтому правый край
            // подписей сдвинут на 8 + 18 + 104. Раньше они шли во всю строку, и
            // правая («160%», «260 × 460») стояла под значением, а не под концом.
            '.ui-slider-ends{display:flex;justify-content:space-between;margin:0 130px 4px 8px;font-size:12px;color:#6c6c78;}',
            // Галки — переключателями, как на экране «Настройки»: ::before —
            // дорожка, ::after — бегунок. Сам input спрятан, но остаётся —
            // activateFocused() и клик по label меняют его checked.
            '.ui-checkbox{position:relative;display:flex;align-items:center;min-height:52px;margin:0;padding:10px 84px 10px 12px;box-sizing:border-box;color:#fff;font-size:16px;cursor:pointer;border-radius:10px;}',
            '.ui-checkbox:hover{background:rgba(255,255,255,0.03);}',
            '.ui-checkbox input{position:absolute;width:1px;height:1px;margin:0;opacity:0;pointer-events:none;}',
            '.ui-checkbox>span::before,.ui-checkbox>span::after{content:"";position:absolute;top:50%;}',
            '.ui-checkbox>span::before{right:12px;width:46px;height:26px;margin-top:-13px;border-radius:13px;background:#3a3a44;transition:background .2s ease;}',
            '.ui-checkbox>span::after{right:35px;width:20px;height:20px;margin-top:-10px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.4);transition:-webkit-transform .2s ease,transform .2s ease;}',
            '.ui-checkbox input:checked+span::before{background:var(--focus-color,#ff8c00);}',
            '.ui-checkbox input:checked+span::after{-webkit-transform:translateX(20px);transform:translateX(20px);}',
            '.ui-customizer-footer{flex:0 0 auto;display:flex;justify-content:space-between;padding:16px 24px 20px;border-top:1px solid rgba(255,255,255,0.06);}',
            '.ui-customizer-footer>*+*{margin-left:12px;}',
            // Кнопки — как .btn / .btn-primary в настройках
            '.ui-cust-btn{flex:1;padding:12px 26px;border-radius:8px;font-family:inherit;font-size:16px;font-weight:600;cursor:pointer;border:0;background:rgba(255,255,255,0.12);color:#fff;transition:background .15s;}',
            '.ui-cust-btn:hover{background:rgba(255,255,255,0.2);}',
            '.ui-cust-btn.primary{background:#fff;color:#000;}',
            '.ui-cust-btn.primary:hover{background:rgba(255,255,255,0.85);}',
            // Индикатор фокуса для навигации пультом (через box-shadow, чтобы не обрезался в overflow-контейнерах).
            // Цвет перекрывает buildFocusCss() выбранным цветом фокуса.
            '.ui-customizer-panel .ui-focused{box-shadow:0 0 0 3px var(--focus-color,#ff8c00)!important;outline:none!important;}',
            // Строки (ползунок, переключатель) — кольцом внутрь, как строки настроек
            '.ui-customizer-panel .ui-choice.ui-focused,.ui-customizer-overlay .ui-customizer-panel .ui-checkbox.ui-focused,.ui-customizer-overlay .ui-customizer-panel .ui-slider.ui-focused,' +
            '#appearance-tab-content .ui-customizer-panel .ui-checkbox.ui-focused,#appearance-tab-content .ui-customizer-panel .ui-slider.ui-focused{background:rgba(255,255,255,0.06);box-shadow:inset 0 0 0 2px var(--focus-color,#ff8c00)!important;}',
            // Встроенная в раздел «Внешний вид» настроек (embedPanel). Масштаб
            // уже даёт zoom самого экрана настроек — свой снимаем, иначе
            // умножился бы дважды. Своего окна прокрутки нет: прокручивается
            // весь экран настроек, как у прочих разделов (левое меню при этом
            // липкое). Раньше панель держала высоту «экран минус поля» и
            // прокручивала себя сама — на невысоком экране (960×540 под zoom
            // 1.2, телефон боком) шапка и «Сбросить» съедали её почти целиком.
            // Доводку фокуса ведёт scrollFocusIntoView — по #config-screen.
            // Изменения тут сохраняются сразу, как и прочие настройки, поэтому
            // «Сохранить» и крестик не нужны.
            '#appearance-tab-content .ui-customizer-panel{zoom:1;width:auto;max-width:none;max-height:none;overflow:visible;box-shadow:none;}',
            '#appearance-tab-content .ui-customizer-content{overflow:visible;}',
            // Заголовкам групп липнуть не к чему — окно панели убрано
            '#appearance-tab-content .ui-customizer-group h3{position:static;}',
            '#appearance-tab-content .ui-customizer-close,#appearance-tab-content #ui-apply-settings{display:none;}',
            '.ui-embed-hint{display:none;margin:4px 0 0;font-size:13px;color:#8a8a96;}',
            '#appearance-tab-content .ui-embed-hint{display:block;}',

        ].join('\n');
        document.head.appendChild(s);
    }

    // ==================== СОЗДАНИЕ ПАНЕЛИ ====================

    function optionRow(setting, options) {
        var html = '';
        for (var i = 0; i < options.length; i++) {
            html += '<button class="ui-option" data-setting="' + setting + '" data-value="' + options[i][0] + '">' + options[i][1] + '</button>';
        }
        return html;
    }

    // ==================== СТРОКИ ВЫБОРА ====================
    //
    // Как «Размер субтитров» в разделе «Плеер» (app.js: setupChoiceRow): строка
    // с названием и текущим значением, OK — окно со списком вариантов. Окно —
    // та же разметка и стили, что у control.js (.custom-filter-menu
    // .clock-zone-dialog), но ведёт его эта панель: её обработчик клавиш стоит
    // раньше control.js и иначе забрал бы стрелки себе. Подсказка группы — в
    // окне под заголовком.
    var CHOICES = [
        { key: 'topbarStyle', title: 'Вид шапки', hint: 'Разделы подписями или иконками: главная — домик, настройки — шестерёнка. Иконки занимают меньше места.',
            options: [['text', 'Текст'], ['icons', 'Иконки']] },
        { key: 'catalogColumns', title: 'Количество колонок', hint: '«Авто» — колонки считаются из размера карточки.',
            options: [['auto', 'Авто'], ['3', '3'], ['4', '4'], ['5', '5'], ['6', '6'], ['7', '7'], ['8', '8']] },
        { key: 'borderRadius', title: 'Скругление углов',
            options: [['none', 'Без'], ['small', 'Малое'], ['medium', 'Среднее'], ['large', 'Большое']] },
        { key: 'density', title: 'Плотность интерфейса',
            options: [['compact', 'Компактный'], ['comfortable', 'Комфортный'], ['spacious', 'Просторный']] },
        { key: 'animations', title: 'Анимации',
            options: [['none', 'Отключить'], ['reduced', 'Быстрые'], ['normal', 'Обычные']] },
        { key: 'scrollAnim', title: 'Анимация прокрутки рядов', hint: 'Горизонтальное движение каруселей каталога и списков в карточке фильма. На слабых устройствах плавное движение может подтормаживать — выберите «Без анимации».',
            options: [['none', 'Без анимации'], ['fast', 'Быстрая'], ['smooth', 'Плавная']] },
        { key: 'posterBrightness', title: 'Яркость постеров',
            options: [['dim', 'Приглушённая'], ['normal', 'Обычная'], ['bright', 'Яркая']] },
        { key: 'focusColor', title: 'Цвет фокуса', hint: 'Цвет рамки вокруг выбранного элемента: карточки, кнопки, ряды, фильтры, плеер.',
            options: FOCUS_COLORS, swatch: true },
        { key: 'homeStyle', title: 'Главная страница', hint: 'Объёмная — баннер карточкой с тенью, под рядами мягкая подсветка цветами фильма. Плоская — ровный чёрный фон.',
            options: [['volume', 'Объёмная'], ['flat', 'Плоская']] }
    ];

    function choiceDef(key) {
        for (var i = 0; i < CHOICES.length; i++) if (CHOICES[i].key === key) return CHOICES[i];
        return null;
    }

    // Индекс текущего значения; цвет сравниваем нормализованным (#FFF = #ffffff)
    function choiceIndex(def) {
        var cur = currentSettings[def.key];
        cur = def.swatch ? normalizeColor(cur) : String(cur);
        for (var i = 0; i < def.options.length; i++) {
            if ((def.swatch ? normalizeColor(def.options[i][0]) : String(def.options[i][0])) === cur) return i;
        }
        return -1;
    }

    function choiceList() {
        var html = '';
        for (var i = 0; i < CHOICES.length; i++) {
            html += '<button type="button" class="ui-choice" data-choice="' + CHOICES[i].key + '">' +
                '<span class="ui-choice-title">' + CHOICES[i].title + '</span>' +
                '<span class="ui-choice-value"></span></button>';
        }
        return '<div class="ui-choice-list">' + html + '</div>';
    }

    function updateChoiceValues() {
        var rows = document.querySelectorAll('#ui-customizer-panel .ui-choice');
        for (var i = 0; i < rows.length; i++) {
            var def = choiceDef(rows[i].getAttribute('data-choice'));
            var val = rows[i].querySelector('.ui-choice-value');
            if (!def || !val) continue;
            var idx = choiceIndex(def);
            val.textContent = idx === -1 ? String(currentSettings[def.key]) : def.options[idx][1];
        }
    }

    var choiceMenu = null;   // { def, index, trigger }

    function ensureChoiceMenu() {
        var m = document.getElementById('ui-choice-menu');
        if (m) return m;
        m = document.createElement('div');
        m.id = 'ui-choice-menu';
        m.className = 'custom-filter-menu clock-zone-dialog ui-choice-menu hidden';
        m.innerHTML = '<div class="custom-filter-menu-backdrop"></div>' +
            '<div class="custom-filter-menu-panel">' +
            '<div class="custom-filter-menu-title"></div>' +
            '<div class="ui-choice-menu-hint"></div>' +
            '<div class="custom-filter-menu-options"></div>' +
            '<button type="button" class="clock-zone-dialog-close" aria-label="Закрыть">×</button>' +
            '</div>';
        document.body.appendChild(m);
        m.addEventListener('click', function (e) {
            var t = e.target;
            if (t.classList.contains('custom-filter-menu-backdrop') || t.classList.contains('clock-zone-dialog-close')) {
                closeChoiceMenu();
                return;
            }
            var o = t.closest ? t.closest('.custom-filter-option') : null;
            if (!o || !choiceMenu) return;
            choiceMenu.index = parseInt(o.getAttribute('data-index'), 10) || 0;
            applyChoiceMenu();
        });
        return m;
    }

    function renderChoiceMenu() {
        var m = ensureChoiceMenu();
        if (!choiceMenu) return;
        var def = choiceMenu.def, cur = choiceIndex(def), html = '';
        for (var i = 0; i < def.options.length; i++) {
            var label = def.options[i][1];
            if (def.swatch) label = '<span class="ui-choice-opt"><span class="ui-choice-dot" style="background:' + def.options[i][0] + '"></span>' + label + '</span>';
            html += '<div class="custom-filter-option' + (i === choiceMenu.index ? ' active' : '') + '" data-index="' + i + '">' +
                label + (i === cur ? '<span aria-hidden="true">✓</span>' : '') + '</div>';
        }
        m.querySelector('.custom-filter-menu-title').textContent = def.title;
        var hint = m.querySelector('.ui-choice-menu-hint');
        hint.textContent = def.hint || '';
        hint.hidden = !def.hint;
        var box = m.querySelector('.custom-filter-menu-options');
        box.innerHTML = html;
        var a = box.querySelector('.custom-filter-option.active');
        if (a) {
            if (a.offsetTop < box.scrollTop) box.scrollTop = a.offsetTop - 10;
            else if (a.offsetTop + a.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = a.offsetTop + a.offsetHeight - box.clientHeight + 10;
        }
    }

    function openChoiceMenu(row) {
        var def = choiceDef(row.getAttribute('data-choice'));
        if (!def) return;
        flushSliderApply();
        var idx = choiceIndex(def);
        choiceMenu = { def: def, index: idx === -1 ? 0 : idx, trigger: row };
        ensureChoiceMenu().classList.remove('hidden');
        renderChoiceMenu();
    }

    function isChoiceMenuOpen() { return !!choiceMenu; }

    function closeChoiceMenu() {
        var m = document.getElementById('ui-choice-menu');
        if (m) m.classList.add('hidden');
        var trigger = choiceMenu && choiceMenu.trigger;
        choiceMenu = null;
        // Фокус — обратно на строку, если панелью водят с пульта
        if (trigger && (isOpen() || embeddedEngaged)) setFocus(trigger, true);
    }

    function moveChoiceMenu(d) {
        var n = choiceMenu.index + d;
        if (n < 0 || n >= choiceMenu.def.options.length) return;
        choiceMenu.index = n;
        renderChoiceMenu();
    }

    function applyChoiceMenu() {
        var def = choiceMenu.def;
        currentSettings[def.key] = def.options[choiceMenu.index][0];
        updateActiveButtons();
        applySettings();
        autoSave();
        closeChoiceMenu();
    }

    function sliderRow(setting, minLabel, maxLabel) {
        var cfg = SLIDERS[setting];
        return '<div class="ui-slider" data-setting="' + setting + '">' +
            '<div class="ui-slider-track">' +
            '<div class="ui-slider-fill"></div>' +
            '<div class="ui-slider-thumb"></div>' +
            '</div>' +
            '<div class="ui-slider-val">' + cfg.fmt(cfg.def) + '</div>' +
            '</div>' +
            '<div class="ui-slider-ends"><span>' + minLabel + '</span><span>' + maxLabel + '</span></div>';
    }

    // ==================== РАЗРЕШЕНИЕ ИНТЕРФЕЙСА (Android) ====================

    // Применяет его скрипт в <head> index.html до загрузки стилей, отсюда —
    // только выбор: значение в localStorage и перезагрузка страницы.
    // window.uiViewport есть только в Android-приложении в лендскейпе и на Apple TV.
    var RESOLUTION_KEY = 'uiResolution';
    var RESOLUTIONS = [[960, '960 × 540'], [1280, '1280 × 720'], [1920, '1920 × 1080']];
    // Apple TV: окно не 16:9, высоту считает resolutionLabel. 960 там нет — это
    // ужатый профиль ТВ на 540 строк, а окно ещё ниже
    var RESOLUTIONS_APPLE = [1600, 1280];

    function resolutionLabel(vp, w) {
        return w + ' × ' + Math.round(w * (vp.height || screen.height) / vp.native);
    }

    function resolutionChoice() {
        try { return String(parseInt(localStorage.getItem(RESOLUTION_KEY), 10) || 'auto'); } catch (e) { return 'auto'; }
    }

    function resolutionGroup() {
        var vp = window.uiViewport;
        if (!vp) return '';
        var autoW = vp.auto || vp.native;
        var opts = [['auto', 'Авто (' + resolutionLabel(vp, autoW) + ')']];
        // Шире физического экрана — только растягивать картинку, не предлагаем
        for (var i = 0; !vp.apple && i < RESOLUTIONS.length; i++) {
            if (RESOLUTIONS[i][0] <= Math.max(vp.phys, 1280)) opts.push([String(RESOLUTIONS[i][0]), RESOLUTIONS[i][1]]);
        }
        for (var j = 0; vp.apple && j < RESOLUTIONS_APPLE.length; j++) {
            opts.push([String(RESOLUTIONS_APPLE[j]), resolutionLabel(vp, RESOLUTIONS_APPLE[j])]);
        }
        return '<div class="ui-customizer-group"><h3>Разрешение интерфейса</h3>' +
            '<div class="ui-customizer-hint">На сколько точек раскладывать экран. Больше — мельче элементы и больше помещается; чёткость та же. После выбора приложение перезагрузит страницу.</div>' +
            '<div class="ui-customizer-options">' + optionRow(RESOLUTION_KEY, opts) + '</div></div>';
    }

    function setResolution(value) {
        if (value === resolutionChoice()) return;
        try {
            if (value === 'auto') localStorage.removeItem(RESOLUTION_KEY);
            else localStorage.setItem(RESOLUTION_KEY, value);
        } catch (e) { return; }
        saveSettings();
        location.reload();
    }

    function createCustomizerPanel() {
        if (document.getElementById('ui-customizer-overlay')) return;

        var overlay = document.createElement('div');
        overlay.id = 'ui-customizer-overlay';
        overlay.className = 'ui-customizer-overlay hidden';

        overlay.innerHTML =
            '<div class="ui-customizer-panel" id="ui-customizer-panel" role="dialog" aria-label="Настройка интерфейса">' +
            '<div class="ui-customizer-header">' +
            '<div><h2>Внешний вид</h2>' +
            '<div class="ui-embed-hint">Всплывающим окном — в любом разделе: жёлтая кнопка пульта или клавиша «C».</div></div>' +
            '<button class="ui-customizer-close" id="ui-close-customizer" title="Закрыть"><i class="fi fi-rr-cross"></i></button>' +
            '</div>' +
            '<div class="ui-customizer-content">' +
            resolutionGroup() +
            '<div class="ui-customizer-group"><h3>Размер карточек и постеров</h3>' +
            '<div class="ui-customizer-hint">Один размер для сетки и для рядов-карусели. Максимум — 260 × 460.</div>' +
            sliderRow('cardSize', '120 × ' + posterHeight(SLIDERS.cardSize.min), CARD_MAX_W + ' × ' + CARD_MAX_H) +
            '</div>' +

            '<div class="ui-customizer-group"><h3>Шапка</h3>' +
            '<div class="ui-customizer-hint">Размер шрифта верхней строки: TorrStream, разделы, лупа, «Настройки», часы и дата. Не влезет в экран — шапка уменьшится до того, что влезает.</div>' +
            sliderRow('topbarScale', SLIDERS.topbarScale.min + '%', SLIDERS.topbarScale.max + '%') +
            '</div>' +

            '<div class="ui-customizer-group"><h3>Экран «Настройки»</h3>' +
            '<div class="ui-customizer-hint">Размер всего экрана настроек — разделы, подписи, поля, переключатели, кнопки — и этой панели.</div>' +
            sliderRow('settingsScale', SLIDERS.settingsScale.min + '%', SLIDERS.settingsScale.max + '%') +
            '</div>' +

            '<div class="ui-customizer-group"><h3>Результаты поиска</h3>' +
            '<div class="ui-customizer-hint">Размер списка раздач в поиске по трекерам: название, трекер, размер, сиды, озвучки и отступы между ними.</div>' +
            sliderRow('searchScale', SLIDERS.searchScale.fmt(SLIDERS.searchScale.min), SLIDERS.searchScale.fmt(SLIDERS.searchScale.max)) +
            '</div>' +

            '<div class="ui-customizer-group"><h3>Размер подписей карточки</h3>' +
            '<div class="ui-customizer-hint">Название под постером.</div>' +
            sliderRow('titleSize', SLIDERS.titleSize.min + ' px', SLIDERS.titleSize.max + ' px') +
            '<div class="ui-customizer-hint">Оценка на постере.</div>' +
            sliderRow('ratingSize', SLIDERS.ratingSize.min + ' px', SLIDERS.ratingSize.max + ' px') +
            '<div class="ui-customizer-hint">Тип: фильм или сериал.</div>' +
            sliderRow('typeSize', SLIDERS.typeSize.min + ' px', SLIDERS.typeSize.max + ' px') +
            '<div class="ui-customizer-hint">Год на постере.</div>' +
            sliderRow('yearSize', SLIDERS.yearSize.min + ' px', SLIDERS.yearSize.max + ' px') +
            '</div>' +

            '<div class="ui-customizer-group"><h3>Текст на баннере главной</h3>' +
            '<div class="ui-customizer-hint">Название, рейтинг с жанрами и описание. Кнопки и сам баннер не меняются.</div>' +
            sliderRow('heroTextScale', SLIDERS.heroTextScale.min + '%', SLIDERS.heroTextScale.max + '%') +
            '</div>' +

            '<div class="ui-customizer-group"><h3>Оформление</h3>' +
            choiceList() +
            '</div>' +

            '<div class="ui-customizer-group"><h3>Отображение элементов</h3>' +
            '<label class="ui-checkbox" data-check="showRatings"><input type="checkbox" id="ui-show-ratings"' + (currentSettings.showRatings ? ' checked' : '') + '><span>Показывать рейтинги</span></label>' +
            '<label class="ui-checkbox" data-check="showYear"><input type="checkbox" id="ui-show-year"' + (currentSettings.showYear ? ' checked' : '') + '><span>Показывать год</span></label>' +
            '<label class="ui-checkbox" data-check="hideUserRatings"><input type="checkbox" id="ui-hide-user-ratings"' + (currentSettings.hideUserRatings ? ' checked' : '') + '><span>Убрать пользовательские оценки</span></label>' +
            '</div>' +

            '<div class="ui-customizer-group"><h3>Трейлеры на главной</h3>' +
            '<div class="ui-customizer-hint">Постояв на карточке 5 секунд, баннер главной сам включает её трейлер вместо картинки. Выключите, если это мешает или тормозит на слабом устройстве.</div>' +
            '<label class="ui-checkbox" data-check="heroTrailers"><input type="checkbox" id="ui-hero-trailers"' + (currentSettings.heroTrailers ? ' checked' : '') + '><span>Автовоспроизведение трейлеров</span></label>' +
            '</div>' +
            '</div>' +
            '<div class="ui-customizer-footer">' +
            '<button class="ui-cust-btn" id="ui-reset-defaults">Сбросить</button>' +
            '<button class="ui-cust-btn primary" id="ui-apply-settings">Сохранить</button>' +
            '</div>' +
            '</div>';

        document.body.appendChild(overlay);

        updateActiveButtons();
        setupPanelListeners();
    }

    // ==================== ПОЛЗУНКИ ====================

    function sliderConfig(el) {
        return el && el.dataset ? SLIDERS[el.dataset.setting] : null;
    }

    function updateSlider(el) {
        var cfg = sliderConfig(el);
        if (!cfg) return;

        var v = clampStep(currentSettings[el.dataset.setting], cfg);
        var pct = (v - cfg.min) / (cfg.max - cfg.min) * 100;

        var fill = el.querySelector('.ui-slider-fill');
        var thumb = el.querySelector('.ui-slider-thumb');
        var val = el.querySelector('.ui-slider-val');
        if (fill) fill.style.width = pct + '%';
        if (thumb) thumb.style.left = pct + '%';
        if (val) val.textContent = cfg.fmt(v);
    }

    function updateSliders() {
        var list = document.querySelectorAll('#ui-customizer-panel .ui-slider');
        for (var i = 0; i < list.length; i++) updateSlider(list[i]);
    }

    /**
     * @param {boolean} [deferred] с пульта: сам ползунок двигается сразу, а
     *        применение (applySettings) и сохранение — через scheduleSliderApply
     */
    function setSliderValue(el, value, deferred) {
        var cfg = sliderConfig(el);
        if (!cfg) return;
        var v = clampStep(value, cfg);
        if (currentSettings[el.dataset.setting] === v) return;
        currentSettings[el.dataset.setting] = v;
        // Двигается один ползунок — остальные (их больше десятка) не трогаем:
        // на телевизоре шаг с пульта должен быть дешёвым
        updateSlider(el);
        if (deferred) { scheduleSliderApply(); return; }
        applySettings();   // живой предпросмотр
        autoSave();
    }

    // Стрелку на ползунке держат. applySettings тяжёлый (пересборка CSS, замер
    // карточек, перекладка главной и нарезки каталога): на телевизоре он дольше
    // интервала повторов пульта. Поэтому стрелка двигает только сам ползунок, а
    // применяем и сохраняем один раз — через SLIDER_IDLE_MS после последнего
    // нажатия. Плюс у длинных ползунков шаг растёт, пока стрелку держат
    // (holdStep).
    //
    // Не по keyup и не по замерам — на Tizen 5.5 (Chrome 69) обман обоих:
    //  - пульт шлёт пару keydown/keyup на каждый тик автоповтора (как и в
    //    control.js: endNavHold), и применение «по отпусканию» шло на каждом шаге;
    //  - стоимость применения, мерянная двумя requestAnimationFrame, выходила
    //    заниженной: накопившиеся нажатия Chrome раздаёт в начале кадра, раньше
    //    второго rAF, и решение «устройство быстрое — применяй сразу» принималось
    //    по недомеренной цифре. Удержание работало ровно один раз, до первого
    //    замера, а потом снова «шаг, пауза, шаг»;
    //  - timeStamp событий пульта идёт от других часов, и отброс «устаревших»
    //    повторов по нему выкидывал каждое нажатие посреди серии.
    // Отбрасывать устаревшие повторы теперь и незачем: пока стрелку держат,
    // страница ничем не занята, и очередь нажатий не копится.
    var SLIDER_IDLE_MS = 450;
    // Ускорение (holdStep) — только от автоповтора: его тики идут чаще этого,
    // а частые отдельные нажатия — по шагу на нажатие
    var SLIDER_REPEAT_GAP_MS = 250;
    var sliderHoldStart = 0;    // начало текущего удержания стрелки
    var sliderApplyPending = false;
    var sliderApplyTimer = null;
    var sliderNudgedAt = 0;

    function scheduleSliderApply() {
        sliderApplyPending = true;
        if (sliderApplyTimer) clearTimeout(sliderApplyTimer);
        sliderApplyTimer = setTimeout(flushSliderApply, SLIDER_IDLE_MS);
    }

    function flushSliderApply() {
        if (sliderApplyTimer) { clearTimeout(sliderApplyTimer); sliderApplyTimer = null; }
        if (!sliderApplyPending) return;
        sliderApplyPending = false;
        applySettings();
        autoSave();
    }

    /**
     * Шаг ползунка с пульта, пока стрелку держат: у длинных (больше 30 шагов —
     * масштабы, размер карточек) первые 0,6 с по одному шагу, чтобы точно
     * попасть в значение, потом всё быстрее — из конца в конец за пару секунд
     */
    function holdStep(cfg, heldMs) {
        var steps = (cfg.max - cfg.min) / cfg.step;
        if (steps <= 30 || heldMs < 600) return 1;
        if (heldMs < 1500) return Math.max(1, Math.round(steps / 50));
        return Math.max(1, Math.round(steps / 20));
    }

    /**
     * В разделе настроек (встроенная панель) изменения сохраняются сразу —
     * как и все прочие настройки. Во всплывающем окне — как раньше, по
     * «Сохранить».
     */
    function autoSave() {
        if (!isOpen()) saveSettings();
    }

    /** Шаг ползунка с пульта */
    function nudgeSlider(el, direction) {
        var cfg = sliderConfig(el);
        if (!cfg) return;
        var now = Date.now();
        if (now - sliderNudgedAt >= SLIDER_REPEAT_GAP_MS) sliderHoldStart = now;
        sliderNudgedAt = now;
        // Применение — после последнего нажатия, в том числе когда ползунок
        // упёрся в край и значение больше не меняется
        if (sliderApplyPending) scheduleSliderApply();
        var step = cfg.step * holdStep(cfg, now - sliderHoldStart);
        setSliderValue(el, clampStep(currentSettings[el.dataset.setting], cfg) + direction * step, true);
    }

    function valueFromPointer(el, clientX) {
        var cfg = sliderConfig(el);
        var track = el.querySelector('.ui-slider-track');
        if (!cfg || !track) return 0;
        var r = track.getBoundingClientRect();
        var t = r.width ? (clientX - r.left) / r.width : 0;
        if (t < 0) t = 0;
        if (t > 1) t = 1;
        return cfg.min + t * (cfg.max - cfg.min);
    }

    function bindSlider(el) {
        el.addEventListener('mousedown', function (e) {
            e.preventDefault();
            var self = this;
            setFocus(self, true);
            setSliderValue(self, valueFromPointer(self, e.clientX));

            var onMove = function (ev) { setSliderValue(self, valueFromPointer(self, ev.clientX)); };
            var onUp = function () {
                document.removeEventListener('mousemove', onMove, true);
                document.removeEventListener('mouseup', onUp, true);
            };
            document.addEventListener('mousemove', onMove, true);
            document.addEventListener('mouseup', onUp, true);
        });

        // Касание. Мышиные события телефон присылает только в конце тапа —
        // поэтому ползунок можно было лишь «тыкать», но не тянуть. Тянем по
        // горизонтальному жесту; вертикальный отдаём прокрутке панели
        // (touch-action: pan-y у .ui-slider), иначе ряд ползунков во всю ширину
        // не давал бы листать настройки.
        var touch = null;
        el.addEventListener('touchstart', function (e) {
            if (e.touches.length !== 1) { touch = null; return; }
            touch = { x: e.touches[0].clientX, y: e.touches[0].clientY, drag: false };
        }, { passive: true });

        el.addEventListener('touchmove', function (e) {
            if (!touch || e.touches.length !== 1) return;
            var p = e.touches[0];
            if (!touch.drag) {
                var dx = Math.abs(p.clientX - touch.x), dy = Math.abs(p.clientY - touch.y);
                if (dx < 6 && dy < 6) return;
                if (dy >= dx) { touch = null; return; }   // это прокрутка
                touch.drag = true;
                setFocus(el, true);
            }
            e.preventDefault();
            setSliderValue(el, valueFromPointer(el, p.clientX));
        }, { passive: false });

        el.addEventListener('touchend', function (e) {
            // Протяжка закончилась — гасим мышиные события, которые браузер
            // досылает следом: они вернули бы значение в точку отпускания,
            // а оно уже стоит
            if (touch && touch.drag && e.cancelable) e.preventDefault();
            touch = null;
        });
        el.addEventListener('touchcancel', function () { touch = null; });
    }

    // ==================== СИНХРОНИЗАЦИЯ КНОПОК <-> НАСТРОЙКИ ====================

    function updateActiveButtons() {
        var buttons = document.querySelectorAll('#ui-customizer-panel .ui-option');
        for (var i = 0; i < buttons.length; i++) {
            var btn = buttons[i];
            var cur = btn.dataset.setting === RESOLUTION_KEY ? resolutionChoice() : currentSettings[btn.dataset.setting];
            btn.classList.toggle('active', String(cur) === String(btn.dataset.value));
        }
        var r = document.getElementById('ui-show-ratings');
        var y = document.getElementById('ui-show-year');
        var t = document.getElementById('ui-hero-trailers');
        var u = document.getElementById('ui-hide-user-ratings');
        if (u) u.checked = !!currentSettings.hideUserRatings;
        if (r) r.checked = !!currentSettings.showRatings;
        if (y) y.checked = !!currentSettings.showYear;
        if (t) t.checked = currentSettings.heroTrailers !== false;
        updateChoiceValues();
        updateSliders();
    }

    function setupPanelListeners() {
        var overlay = document.getElementById('ui-customizer-overlay');
        var panel = document.getElementById('ui-customizer-panel');
        if (!overlay || !panel) return;

        // Клик по фону закрывает
        overlay.addEventListener('click', function (e) {
            if (e.target === overlay) closeCustomizer();
        });

        // Опции (делегирование) — выбираем и сразу применяем (живой предпросмотр)
        panel.addEventListener('click', function (e) {
            var choice = e.target.closest ? e.target.closest('.ui-choice') : null;
            if (choice) {
                setFocus(choice, true);
                openChoiceMenu(choice);
                return;
            }
            var opt = e.target.closest ? e.target.closest('.ui-option') : null;
            if (opt && opt.dataset.setting === RESOLUTION_KEY) {
                setResolution(opt.dataset.value);
                return;
            }
            if (opt) {
                currentSettings[opt.dataset.setting] = opt.dataset.value;
                updateActiveButtons();
                applySettings();
                autoSave();
                setFocus(opt);
                return;
            }
        });

        // Ползунки (мышь)
        var sliders = panel.querySelectorAll('.ui-slider');
        for (var i = 0; i < sliders.length; i++) bindSlider(sliders[i]);

        // Чекбоксы
        var ratings = document.getElementById('ui-show-ratings');
        if (ratings) ratings.addEventListener('change', function () {
            currentSettings.showRatings = this.checked;
            applySettings();
            autoSave();
        });
        var year = document.getElementById('ui-show-year');
        if (year) year.addEventListener('change', function () {
            currentSettings.showYear = this.checked;
            applySettings();
            autoSave();
        });
        var userRatings = document.getElementById('ui-hide-user-ratings');
        if (userRatings) userRatings.addEventListener('change', function () {
            currentSettings.hideUserRatings = this.checked;
            applySettings();            // прячет/возвращает строку оценок в карточке
            autoSave();
        });
        var trailers = document.getElementById('ui-hero-trailers');
        if (trailers) trailers.addEventListener('change', function () {
            currentSettings.heroTrailers = this.checked;
            applySettings();            // гасит играющий трейлер / заводит отсчёт заново
            autoSave();
        });

        // Готово (применить + сохранить + закрыть)
        var apply = document.getElementById('ui-apply-settings');
        if (apply) apply.addEventListener('click', function () {
            applySettings();
            saveSettings();
            closeCustomizer();
        });

        // Сбросить
        var reset = document.getElementById('ui-reset-defaults');
        if (reset) reset.addEventListener('click', function () {
            currentSettings = resolvedDefaults();
            updateActiveButtons();
            updateSliders();
            applySettings();
            autoSave();
        });

        // Закрыть
        var close = document.getElementById('ui-close-customizer');
        if (close) close.addEventListener('click', closeCustomizer);

        // Наведение мышью подсвечивает фокус (без автоскролла — иначе панель «убегает» под курсором)
        var focusables = panel.querySelectorAll('.ui-option,.ui-choice,.ui-checkbox,.ui-slider,.ui-cust-btn,.ui-customizer-close');
        for (var j = 0; j < focusables.length; j++) {
            focusables[j].addEventListener('mouseenter', function () { setFocus(this, true); });
        }
    }

    // ==================== ОТКРЫТЬ / ЗАКРЫТЬ ====================

    var previousBodyOverflow = '';

    function isOpen() {
        var overlay = document.getElementById('ui-customizer-overlay');
        return !!(overlay && !overlay.classList.contains('hidden'));
    }

    // ==================== ВСТРОЕННАЯ ПАНЕЛЬ (раздел «Внешний вид») ====================
    //
    // Панель одна. Обычно она стоит прямо в разделе «Внешний вид» настроек
    // (#appearance-tab-content), по горячей клавише переезжает во всплывающее
    // окно, а при его закрытии возвращается обратно. Навигация пультом — та же
    // своя (moveFocus/setFocus ниже): вход — OK на пункте меню «Внешний вид»
    // (control.js: handleConfigNavigation) или вправо с него, выход — только
    // «назад», фокус возвращается на пункт меню.
    var embeddedEngaged = false;

    function embedPanel() {
        var tab = document.getElementById('appearance-tab-content');
        var panel = document.getElementById('ui-customizer-panel');
        if (!tab || !panel || panel.parentNode === tab) return;
        tab.appendChild(panel);
        updateActiveButtons();
        updateSliders();
    }

    function tabVisible() {
        var tab = document.getElementById('appearance-tab-content');
        var cs = document.getElementById('config-screen');
        return !!(tab && cs && tab.style.display !== 'none' && cs.style.display !== 'none' && tab.offsetParent !== null);
    }

    /** Пульт перешёл из меню настроек в панель */
    function enterEmbedded() {
        embedPanel();
        if (!tabVisible()) return false;
        embeddedEngaged = true;
        // Фокус приложения (.focused) с пункта меню снимаем: у панели свой,
        // иначе на экране было бы два фокуса
        var f = document.querySelector('.focused');
        if (f) f.classList.remove('focused');
        updateActiveButtons();
        updateSliders();
        var first = getFocusables('content')[0] || getFocusables()[0];
        setFocus(first, true);
        return true;
    }

    /** Обратно в меню настроек, на пункт «Внешний вид» */
    function exitEmbedded() {
        if (choiceMenu) closeChoiceMenu();
        flushSliderApply();
        embeddedEngaged = false;
        if (focusedEl) focusedEl.classList.remove('ui-focused');
        focusedEl = null;
        var item = document.getElementById('appearance-tab');
        if (item && typeof window.focusEl === 'function') window.focusEl(item);
    }

    // Пульт внутри встроенной панели. Настройки могли закрыть в обход
    // (мышью, сменой экрана) — тогда режим снимаем молча.
    function isEmbeddedEngaged() {
        if (embeddedEngaged && !tabVisible()) {
            embeddedEngaged = false;
            if (focusedEl) focusedEl.classList.remove('ui-focused');
        }
        return embeddedEngaged;
    }

    function openCustomizer() {
        createCustomizerPanel();
        var overlay = document.getElementById('ui-customizer-overlay');
        if (!overlay) return;
        // Панель могла стоять в разделе настроек — переносим в окно
        var panelEl = document.getElementById('ui-customizer-panel');
        if (panelEl && panelEl.parentNode !== overlay) overlay.appendChild(panelEl);
        if (embeddedEngaged) {
            embeddedEngaged = false;
            if (focusedEl) focusedEl.classList.remove('ui-focused');
        }
        updateActiveButtons();
        overlay.classList.remove('hidden');
        previousBodyOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';

        // Ползунки считают позицию по ширине трека — она известна только после показа
        updateSliders();

        // Начальный фокус на первый элемент, скролл в самое начало
        var content = overlay.querySelector('.ui-customizer-content');
        if (content) content.scrollTop = 0;
        var first = overlay.querySelector('.ui-slider,.ui-option');
        setFocus(first || document.getElementById('ui-close-customizer'), true);
    }

    function closeCustomizer() {
        if (choiceMenu) closeChoiceMenu();
        flushSliderApply();
        var overlay = document.getElementById('ui-customizer-overlay');
        if (overlay) overlay.classList.add('hidden');
        document.body.style.overflow = previousBodyOverflow;
        // Панель — обратно в раздел «Внешний вид»
        if (focusedEl) focusedEl.classList.remove('ui-focused');
        focusedEl = null;
        embedPanel();
        // Восстанавливаем фокус приложения на ТОМ экране, откуда панель открыли.
        // Раньше здесь был только каталог, а входят в панель как раз из настроек
        // (кнопка «Настроить внешний вид» в разделе «Внешний вид»).
        //
        // Панель своя навигация ведёт классом ui-focused и .focused приложения не
        // трогает, поэтому чаще всего фокус никуда и не девался — он так и стоит
        // на кнопке, которой панель открыли. Тогда не вмешиваемся: forced
        // ensureFocus на экране настроек сбрасывает configState к первой вкладке
        // (ветка !configState.initialized), и человек, закрыв панель, оказывался
        // в «TorrServer» вместо «Внешнего вида».
        try {
            var keep = document.querySelector('.focused');
            if (keep && keep.offsetParent !== null) return;

            var scr = (window.AppState && AppState.currentScreen) || null;
            if (scr && window.ScreenStrategies && ScreenStrategies[scr] &&
                typeof ScreenStrategies[scr].ensureFocus === 'function') {
                ScreenStrategies[scr].ensureFocus(true);
            } else if (typeof window.ensureCatalogFocus === 'function' && scr === 'catalog') {
                window.ensureCatalogFocus(true);
            }
        } catch (e) { }
    }

    // ==================== НАВИГАЦИЯ ПУЛЬТОМ (внутри панели) ====================

    var focusedEl = null;
    var FOCUS_SELECTOR = '.ui-option,.ui-choice,.ui-checkbox,.ui-slider,.ui-cust-btn,.ui-customizer-close';

    // Панель поделена на три области. Фокус переходит между ними только
    // последовательно и только по вертикали: header <-> content <-> footer.
    var AREA_SELECTOR = {
        header: '.ui-customizer-header',
        content: '.ui-customizer-content',
        footer: '.ui-customizer-footer'
    };
    var AREAS = ['header', 'content', 'footer'];

    // Видимые элементы одной области (без аргумента — всей панели)
    function getFocusables(area) {
        var panel = document.getElementById('ui-customizer-panel');
        if (!panel) return [];
        var root = area ? panel.querySelector(AREA_SELECTOR[area]) : panel;
        if (!root) return [];
        var list = root.querySelectorAll(FOCUS_SELECTOR);
        var out = [];
        for (var i = 0; i < list.length; i++) {
            if (list[i].offsetParent !== null) out.push(list[i]);
        }
        return out;
    }

    function areaOf(el) {
        if (!el || !el.closest) return null;
        for (var i = 0; i < AREAS.length; i++) {
            if (el.closest(AREA_SELECTOR[AREAS[i]])) return AREAS[i];
        }
        return null;
    }

    // Фокус на крайний элемент области: last=true — на последний
    function focusEdgeOf(area, last) {
        var items = getFocusables(area);
        if (!items.length) return false;
        setFocus(items[last ? items.length - 1 : 0]);
        return true;
    }

    // Прокрутка к элементу с учётом заголовка параметра:
    // если элемент в первой строке своей группы — показываем группу вместе с <h3>.
    function scrollFocusIntoView(el) {
        if (!el) return;

        // Встроенная панель своего окна прокрутки не имеет — докручиваем экран
        // настроек (его правую колонку). Первая строка группы — цель вся группа,
        // чтобы заголовок параметра был виден вместе с ней; сюда же и
        // «Сбросить» из подвала панели.
        //
        // Считаем сами, а не общей доводкой control.js: экран под zoom, и в
        // новых Chrome прямоугольники элементов крупнее единиц scrollTop во
        // столько же раз (в Chrome 66 — нет, оба без увеличения). Общая
        // доводка это не учитывала и перелетала цель — вверх элемент уходил за
        // нижний край. Коэффициент (scale) меряем на месте — верно в обоих.
        if (el.closest && el.closest('#appearance-tab-content')) {
            // Правая колонка настроек, на телефоне в книжной — весь экран
            var screen = typeof window.getConfigScroller === 'function'
                ? window.getConfigScroller()
                : document.getElementById('config-screen');
            if (!screen) return;
            var grp = el.closest('.ui-customizer-group');
            var target = el;
            if (grp) {
                var items = grp.querySelectorAll(FOCUS_SELECTOR);
                var eTop = el.getBoundingClientRect().top;
                var first = true;
                for (var k = 0; k < items.length; k++) {
                    if (items[k] !== el && items[k].getBoundingClientRect().bottom <= eTop + 1) { first = false; break; }
                }
                if (first) target = grp;
            }
            var sRect = screen.getBoundingClientRect();
            var scale = screen.clientHeight ? sRect.height / screen.clientHeight : 1;
            if (!(scale > 0)) scale = 1;
            var pad = 12 * scale;
            var viewTop = sRect.top + pad, viewBottom = sRect.top + sRect.height - pad;
            var tRect = target.getBoundingClientRect();
            var d = 0;
            if (tRect.top < viewTop || tRect.height > viewBottom - viewTop) d = tRect.top - viewTop;
            else if (tRect.bottom > viewBottom) d = tRect.bottom - viewBottom;
            if (!d) return;
            var maxTop = Math.max(0, screen.scrollHeight - screen.clientHeight);
            var to = Math.max(0, Math.min(maxTop, screen.scrollTop + d / scale));
            if (window.Animations && typeof Animations.tweenScroll === 'function') {
                Animations.tweenScroll(screen, { scrollTop: to }, { duration: 0.2 });
            } else {
                screen.scrollTop = to;
            }
            return;
        }

        var content = document.querySelector('#ui-customizer-panel .ui-customizer-content');
        if (!content || !content.contains(el)) return;

        var PAD = 10;
        var eRect = el.getBoundingClientRect();
        var cRect = content.getBoundingClientRect();
        var group = el.closest ? el.closest('.ui-customizer-group') : null;

        // Высота залипающего заголовка — под ним элемент считается скрытым
        var head = group ? group.querySelector('h3') : null;
        var headH = head ? head.offsetHeight : 0;

        var desiredTop = eRect.top;
        var topInset = headH;

        if (group) {
            // Есть ли в этой же группе элемент, который целиком выше текущего?
            var sibs = group.querySelectorAll(FOCUS_SELECTOR);
            var firstRow = true;
            for (var i = 0; i < sibs.length; i++) {
                if (sibs[i] === el) continue;
                if (sibs[i].getBoundingClientRect().bottom <= eRect.top + 1) { firstRow = false; break; }
            }
            if (firstRow) {
                // Первая строка группы — подтягиваем блок целиком, вместе с заголовком
                desiredTop = group.getBoundingClientRect().top;
                topInset = 0;
            }
        }

        var above = (cRect.top + topInset + PAD) - desiredTop;
        if (above > 0) { content.scrollTop -= above; return; }

        var below = (eRect.bottom + PAD) - cRect.bottom;
        if (below > 0) content.scrollTop += below;
    }

    function setFocus(el, skipScroll) {
        if (!el) return;
        if (focusedEl && focusedEl !== el) focusedEl.classList.remove('ui-focused');
        focusedEl = el;
        el.classList.add('ui-focused');
        if (!skipScroll) scrollFocusIntoView(el);
    }

    // Зазор между проекциями прямоугольников на ось (0 = перекрываются)
    function gapBetween(aStart, aEnd, bStart, bEnd) {
        if (bEnd <= aStart) return aStart - bEnd;
        if (bStart >= aEnd) return bStart - aEnd;
        return 0;
    }

    // Геометрический поиск ближайшего элемента в направлении dir внутри списка.
    // Считаем расстояние по краям (а не по центрам) — иначе широкие ползунки
    // «проигрывают» узким кнопкам и до них невозможно добраться.
    // Возвращает true, если фокус переехал.
    function moveWithin(items, dir) {
        var a = focusedEl.getBoundingClientRect();
        var aCx = a.left + a.width / 2, aCy = a.top + a.height / 2;
        var best = null, bestScore = Infinity;

        for (var i = 0; i < items.length; i++) {
            if (items[i] === focusedEl) continue;
            var b = items[i].getBoundingClientRect();
            var bCx = b.left + b.width / 2, bCy = b.top + b.height / 2;
            var primary, cross, weight;

            if (dir === 'left') {
                if (bCx >= aCx - 1) continue;
                primary = Math.max(0, a.left - b.right);
                cross = gapBetween(a.top, a.bottom, b.top, b.bottom);
                weight = 3;
            } else if (dir === 'right') {
                if (bCx <= aCx + 1) continue;
                primary = Math.max(0, b.left - a.right);
                cross = gapBetween(a.top, a.bottom, b.top, b.bottom);
                weight = 3;
            } else if (dir === 'up') {
                if (bCy >= aCy - 1) continue;
                primary = Math.max(0, a.top - b.bottom);
                cross = gapBetween(a.left, a.right, b.left, b.right);
                weight = 2;
            } else if (dir === 'down') {
                if (bCy <= aCy + 1) continue;
                primary = Math.max(0, b.top - a.bottom);
                cross = gapBetween(a.left, a.right, b.left, b.right);
                weight = 2;
            } else continue;

            var score = primary + cross * weight;
            if (score < bestScore) { bestScore = score; best = items[i]; }
        }

        if (!best) return false;
        setFocus(best);
        return true;
    }

    // Навигация с учётом трёх областей панели.
    // header:  вниз -> первый элемент content; выше ничего нет.
    // content: ищем внутри области; если в этом направлении никого нет —
    //          вверх выходим в header, вниз — в footer (влево/вправо не выходят).
    // footer:  вверх -> последний элемент content; вниз не работает;
    //          влево/вправо — только между кнопками футера.
    // Возвращает true, если фокус сдвинулся.
    function moveFocus(dir) {
        var all = getFocusables();
        if (!all.length) return false;
        if (!focusedEl || all.indexOf(focusedEl) === -1) { setFocus(all[0]); return true; }

        var area = areaOf(focusedEl) || 'content';

        if (area === 'header') {
            if (dir === 'up') return false;
            if (dir === 'down') {
                return focusEdgeOf('content', false) || focusEdgeOf('footer', false);
            }
            return moveWithin(getFocusables('header'), dir);   // сейчас в header одна кнопка
        }

        if (area === 'footer') {
            if (dir === 'down') return false;           // ниже футера ничего нет
            if (dir === 'up') {
                return focusEdgeOf('content', true) || focusEdgeOf('header', false);
            }
            return moveWithin(getFocusables('footer'), dir);
        }

        // content: влево/вправо — только между значениями одной настройки, по
        // порядку кнопок (ряд может переноситься на вторую строку). Геометрия
        // тут уводила с крайнего значения на соседнюю настройку («Просторный»
        // → «Количество колонок»); между настройками ходят вверх/вниз.
        if (dir === 'left' || dir === 'right') {
            var row = focusedEl.closest('.ui-customizer-options');
            if (!row) return false;
            var opts = [];
            var list = row.querySelectorAll(FOCUS_SELECTOR);
            for (var i = 0; i < list.length; i++) {
                if (list[i].offsetParent !== null) opts.push(list[i]);
            }
            var next = opts[opts.indexOf(focusedEl) + (dir === 'right' ? 1 : -1)];
            if (!next) return false;
            setFocus(next);
            return true;
        }
        if (moveWithin(getFocusables('content'), dir)) return true;
        if (dir === 'up') return focusEdgeOf('header', false);
        if (dir === 'down') return focusEdgeOf('footer', false);
        return false;
    }

    function activateFocused() {
        if (!focusedEl) return;
        if (focusedEl.classList.contains('ui-slider')) return;   // ползунок меняется влево/вправо
        if (focusedEl.classList.contains('ui-checkbox')) {
            var input = focusedEl.querySelector('input[type="checkbox"]');
            if (input) {
                input.checked = !input.checked;
                var ev;
                try { ev = new Event('change', { bubbles: true }); }
                catch (e) { ev = document.createEvent('Event'); ev.initEvent('change', true, true); }
                input.dispatchEvent(ev);
            }
            return;
        }
        focusedEl.click();
    }

    // ==================== ГЛОБАЛЬНЫЙ ОБРАБОТЧИК КЛАВИШ ====================
    // Регистрируется на window (capture), поэтому срабатывает РАНЬШЕ
    // обработчика control.js на document (capture) и может «съесть» событие.

    // Коды кнопок пульта здесь были выписаны отдельным списком, и он разошёлся
    // с общей платформенной картой в config.js (getKeyMap / isKeyPressed):
    //
    //   BACK в config.js — [4, 8, 27, 461, 111, 10009, 10014]
    //   BACK_KEYS здесь   — [4, 8, 27, 461, 111, 10009]        ← нет 10014
    //
    // На телевизоре, чей пульт шлёт «назад» кодом 10014, панель этот код не
    // узнавала и не гасила событие. Дальше оно доходило до общего обработчика
    // в control.js — тот 10014 знает (isBackKey зовёт isKeyPressed) и уводил
    // фокус ЗА открытой панелью, в меню настроек. Со стороны: панель открыта,
    // «назад» не делает ничего, выйти нельзя. По той же причине не работали
    // стрелки (нет 19/20/21/22 и 10010–10012) и OK (нет 23, 10013, 10020).
    //
    // Теперь коды спрашиваем у config.js, а списки ниже остаются запасными на
    // случай, если config.js не загрузился.
    var ARROW = { 37: 'left', 38: 'up', 39: 'right', 40: 'down' };
    var BACK_KEYS = [4, 8, 27, 461, 111, 10009, 10014];
    var OK_KEYS = [13, 23, 10013, 10020];
    var OPEN_KEYS = [405, 67]; // «жёлтая» кнопка пульта и клавиша C
    var OPEN_SCREENS = ['home', 'catalog', 'torrents', 'search', 'detail', 'config'];

    function keyIs(name, kc, fallback) {
        if (typeof isKeyPressed === 'function' && isKeyPressed(name, kc)) return true;
        return fallback.indexOf(kc) !== -1;
    }

    function isBackKeyCode(kc) { return keyIs('BACK', kc, BACK_KEYS); }
    function isOkKeyCode(kc) { return keyIs('OK', kc, OK_KEYS); }

    /**
     * Направление стрелки или null.
     *
     * Спрашивать надо ПОСЛЕ «назад»: код 10009 в карте config.js значится и как
     * LEFT, и как BACK, а во всём проекте он трактуется как «назад» — в
     * control.js проверка isBackKey стоит раньше isArrowKey. Здесь тот же
     * порядок, поэтому поведение этого кода не меняется.
     */
    function arrowDirCode(kc) {
        if (ARROW[kc]) return ARROW[kc];
        if (typeof isKeyPressed !== 'function') return null;
        if (isKeyPressed('UP', kc)) return 'up';
        if (isKeyPressed('DOWN', kc)) return 'down';
        if (isKeyPressed('LEFT', kc)) return 'left';
        if (isKeyPressed('RIGHT', kc)) return 'right';
        return null;
    }

    function isEditing() {
        var a = document.activeElement;
        return !!(a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT') && !a.closest('#ui-customizer-panel'));
    }

    function currentAppScreen() {
        return (window.AppState && AppState.currentScreen) ? AppState.currentScreen : null;
    }

    window.addEventListener('keydown', function (e) {
        var kc = e.keyCode;

        // --- Окно выбора значения (строки «Оформление») поверх панели ---
        if (isChoiceMenuOpen()) {
            e.preventDefault(); e.stopImmediatePropagation();
            if (isBackKeyCode(kc)) { closeChoiceMenu(); return; }
            if (isOkKeyCode(kc)) { applyChoiceMenu(); return; }
            var cdir = arrowDirCode(kc);
            if (cdir === 'up' || cdir === 'down') moveChoiceMenu(cdir === 'down' ? 1 : -1);
            return;
        }

        // --- Панель открыта: полностью перехватываем навигацию ---
        if (isOpen()) {
            // «Назад» проверяем ПЕРВЫМ — см. комментарий к arrowDirCode
            if (isBackKeyCode(kc)) {
                e.preventDefault(); e.stopImmediatePropagation();
                closeCustomizer();
                return;
            }
            if (isOkKeyCode(kc)) {
                e.preventDefault(); e.stopImmediatePropagation();
                flushSliderApply();
                activateFocused();
                return;
            }
            var dir = arrowDirCode(kc);
            if (dir) {
                e.preventDefault(); e.stopImmediatePropagation();
                // На ползунке влево/вправо меняет значение, вверх/вниз уходит с него
                if (focusedEl && focusedEl.classList.contains('ui-slider') && (dir === 'left' || dir === 'right')) {
                    nudgeSlider(focusedEl, dir === 'right' ? 1 : -1);
                } else {
                    flushSliderApply();
                    moveFocus(dir);
                }
                return;
            }
            return;
        }

        // --- Пульт во встроенной панели (раздел «Внешний вид» настроек) ---
        if (isEmbeddedEngaged() && OPEN_KEYS.indexOf(kc) === -1) {
            if (isBackKeyCode(kc)) {
                e.preventDefault(); e.stopImmediatePropagation();
                exitEmbedded();
                return;
            }
            if (isOkKeyCode(kc)) {
                e.preventDefault(); e.stopImmediatePropagation();
                flushSliderApply();
                activateFocused();
                return;
            }
            var edir = arrowDirCode(kc);
            if (edir) {
                e.preventDefault(); e.stopImmediatePropagation();
                if (focusedEl && focusedEl.classList.contains('ui-slider') && (edir === 'left' || edir === 'right')) {
                    nudgeSlider(focusedEl, edir === 'right' ? 1 : -1);
                } else {
                    flushSliderApply();
                    // Из панели в меню настроек — только «Назад», не влево: кто
                    // держит стрелку, листая значения, не должен вылетать в меню
                    moveFocus(edir);
                }
                return;
            }
            return;
        }

        // --- Панель закрыта: горячая клавиша открытия ---
        if (OPEN_KEYS.indexOf(kc) !== -1 && !isEditing()) {
            var scr = currentAppScreen();
            if (scr === null || OPEN_SCREENS.indexOf(scr) !== -1) {
                e.preventDefault(); e.stopImmediatePropagation();
                openCustomizer();
            }
        }
    }, true);

    // ==================== ИНИЦИАЛИЗАЦИЯ ====================

    function init() {
        applySettings();       // применяем сохранённое сразу
        injectPanelStyles();
        createCustomizerPanel();
        embedPanel();          // сама панель — прямо в разделе «Внешний вид»
        tsLog('✅ UI Customizer инициализирован');
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    // Ширина окна изменилась — пересчитываем число колонок под тот же размер карточки
    var resizeTimer = null;
    window.addEventListener('resize', function () {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(function () {
            resizeTimer = null;
            applySettings();
            if (isOpen() || tabVisible()) updateSliders();
        }, 150);
    });

    // ==================== ЭКСПОРТ ====================

    window.UICustomizer = {
        open: openCustomizer,
        close: closeCustomizer,
        apply: applySettings,
        isOpen: isOpen,
        getColumns: getColumns,          // используется control.js для навигации пультом
        getCardSize: function () { var w = cardWidth(); return { width: w, height: posterHeight(w) }; },
        getFocusColor: focusColor,
        getScrollAnim: scrollAnim,       // control.js: длительность твинов горизонтальной прокрутки
        getHeroTrailers: function () { return currentSettings.heroTrailers !== false; }, // home.js: заводить ли отсчёт трейлера
        getHideUserRatings: function () { return currentSettings.hideUserRatings === true; }, // catalog.js: прятать кнопки оценок зрителей
        enterEmbedded: enterEmbedded,   // control.js: OK на пункте меню «Внешний вид»
        get: function () { return Object.assign({}, currentSettings); },
        // extensions.js: какие настройки расширение может рекомендовать и проверка значения
        recommendKeys: function () { return Object.keys(RECOMMENDABLE); },
        recommendValue: recommendValue,
        recommendLabel: recommendLabel,
        set: function (partial) {
            if (partial && typeof partial === 'object') {
                currentSettings = normalizeSettings(Object.assign({}, currentSettings, partial));
                applySettings();
                saveSettings();
                updateActiveButtons();
            }
        },
        reset: function () {
            currentSettings = resolvedDefaults();
            applySettings();
            saveSettings();
            updateActiveButtons();
        }
    };

})();
