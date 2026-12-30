// catalog.js - Оптимизированный модуль для работы с каталогами
// Совместим с Android TV (Chromium 70+)

// ==================== КОНСТАНТЫ ====================
var CATALOG_CONSTANTS = {
    CACHE_TTL_MS: 3600000,              // 1 час
    FETCH_TIMEOUT_MS: 5000,             // 5 секунд
    CATALOG_CACHE_TTL_MS: 3600000,      // 1 час для каталогов
    // 50, а не 150: столько карточек отрисовывается при входе в категорию и
    // добавляется за одну догрузку. Сетка всё равно виртуализуется чанками
    // (см. блок перед renderCatalogGrid), поэтому крупная страница ничего не
    // экономила — она лишь делала вход в категорию втрое дороже и собирала
    // работу в редкие большие рывки вместо частых мелких.
    // При 5 колонках страница совпадает с чанком (CHUNK_ROWS × колонки).
    ITEMS_PER_PAGE: 50,
    MAX_POSTER_CACHE: 400,              // только строки-URL: ~50 КБ на 400 записей.
    // Карточек на экране рядов ~90, в сетке до 150 — при лимите 20 кэш почти
    // всегда промахивался и URL постера каждый раз запрашивался у воркера.
    MAX_DETAIL_HISTORY: 50,
    POSTER_BATCH_SIZE: 15,
    // Сколько отложенных постеров сетки отдавать в загрузку за кадр
    // (flushDeferredPosters). Не POSTER_BATCH_SIZE: см. там.
    POSTER_DEFERRED_PER_FRAME: 3,
    TMDB_MAX_CACHE_SIZE: 10,
    TMDB_CLEANUP_INTERVAL_MS: 300000,   // 5 минут
    MAX_ACTORS: 12,
    MAX_CREW: 3,                        // режиссёров или создателей сериала в ленте «Режиссёр»
    MAX_RECOMMENDATIONS: 12,
    MAX_TRAILERS: 6,
    LOAD_MORE_MARGIN_PX: 300,
    // За сколько рядов до конца загруженного начинать тянуть следующую порцию.
    // Прежде порция запрашивалась, только когда фокус упирался в последний ряд:
    // нажатие «вниз» вставало, ждало ответ сервера, и лишь потом появлялись
    // карточки, а постеры — ещё позже. Два ряда дают запасу примерно на два
    // нажатия, и подгрузка успевает пройти незаметно.
    PREFETCH_ROWS: 2,
    // То же для пульта: страница вставляется по строке и только в паузах между
    // шагами (scheduleGridRow), поэтому начинать надо с запасом
    LOAD_AHEAD_ROWS: 5,
    // Промежуток между строками, вставляемыми впрок: новая страница — примерно
    // строка на шаг пульта (столько же, сколько за шаг уходит), возврат
    // свёрнутого чанка — быстрее, до него четыре строки
    APPEND_ROW_PACE_MS: 250,
    HYDRATE_ROW_PACE_MS: 70,
    POSTER_OBSERVER_MARGIN_PX: 1200,
    // Ряды: запас по горизонтали держим маленьким. Вертикальные 1200px — это
    // «следующие ряды», их надо готовить заранее. По горизонтали же 1200px дают
    // +5 карточек за краем экрана, и при входе ряда в кадр в очередь разом
    // улетают все видимые плюс запас — десяток декодов и вставок посреди
    // навигации, то есть фриз. 400px — полторы карточки: постер успевает
    // появиться до того, как до него дойдёт фокус, а работа размазана
    // по нажатиям вместо одного залпа.
    ROW_POSTER_MARGIN_X_PX: 400,
    // Ряды актёров и похожих в открытой карточке. Запас маленький по той же
    // причине, что и у рядов каталога: это горизонтальные скроллеры, и брать
    // «весь ряд плюс экран» значит собрать десяток декодов в один момент.
    DETAIL_POSTER_MARGIN_PX: 300,
    // Постеры лент карточки заранее, в паузах (warmDetailPosters): через
    // сколько после заполнения последней ленты начинать и сколько картинок
    // ставить за одну паузу. Порция маленькая: старт загрузки картинки —
    // 5–7 мс основного потока на ТВ, и нажатие «вниз» посреди порции не
    // должно ждать дольше кадра-двух
    DETAIL_POSTER_WARM_DELAY_MS: 600,
    DETAIL_POSTER_WARM_BATCH: 3,
    // Сколько рядов НИЖЕ сфокусированного набираем в очередь заранее. Ряд под
    // фокусом ставится целиком (queueFocusedRowPosters), но при спуске фокус
    // приходит в следующий ряд раньше, чем наблюдатель с его 1200px успевает
    // до него добраться, — и первая карточка встречала пустой рамкой.
    ROW_POSTER_PRELOAD_ROWS: 2,
    // Собирать ряды сразу со всеми постерами: каждый ряд, попав в DOM при
    // сборке главной каталога, уходит в очередь целиком, не дожидаясь, пока
    // въедет в кадр. Экран получается готовым — куда бы человек ни поехал,
    // картинки уже на месте.
    //
    // Плата — вся пачка сразу: примерно 16 рядов по 11 карточек, то есть под
    // две сотни запросов и декодов на старте. Очередь их размазывает
    // (ROW_POSTER_CONCURRENCY плюс пауза на время навигации), но на слабом
    // устройстве это заметная работа в первые секунды. Выключить — false:
    // тогда постеры грузятся как раньше, по мере появления рядов в кадре
    // плюс ROW_POSTER_PRELOAD_ROWS вперёд от фокуса.
    PRELOAD_ALL_ROW_POSTERS_ON_START: false,
    // Сетка категории: на сколько строк ВНИЗ от фокуса готовим постеры заранее.
    // Наблюдатель со своими 1200px берёт только то, что рядом с вьюпортом, и при
    // быстром движении вниз фокус приезжал на пустые рамки. Две строки — это
    // запас на несколько нажатий, а очередь всё равно ждёт паузы в навигации.
    GRID_POSTER_PRELOAD_ROWS: 2,
    // Скачивание постеров в HTTP-кэш фоновым потоком (prefetchGridPosters):
    // строк вперёд по направлению движения и назад. Идёт и посреди движения —
    // основного потока оно не касается
    GRID_PREFETCH_ROWS_AHEAD: 6,
    GRID_PREFETCH_ROWS_AHEAD_HOLD: 12,
    GRID_PREFETCH_ROWS_BEHIND: 2,
    CATALOG_UPDATE_THRESHOLD_HOURS: 6,
    MAX_POSTER_DECODES: 8,
    FOCUS_DELAY_MS: 100,
    ROW_POSTER_CONCURRENCY: 10,
    ROW_POSTER_RETRY_MS: 120,           // как часто переспрашивать «навигация утихла?»
    POSTER_INSERT_GAP_MS: 16,
    // Постеры сетки на ходу — когда её двигает композитор (gridPostersOnTheMove):
    // стартов за кадр и пауза между показами. Реже, чем в паузе (3 за кадр):
    // основной поток в движении всё равно тикает каждый кадр. Замер на
    // эмуляторе ТВ, 20 строк вниз, холодный кэш: 1 за кадр — 38–41% видимых
    // карточек с постером во время листания, 2 — 47–52%, а CPU основного
    // потока за прогон — в пределах разброса
    POSTER_MOVING_PER_FRAME: 2,
    // Показ готовых постеров на ходу — без паузы: число показов и так
    // ограничено числом стартов выше. С паузой 32 мс очередь показа отставала
    // от движения (строка — 6 карточек, шаг — 160 мс): тёплый кэш давал
    // 31–36% постеров во время листания, без паузы — 49–54%. 3 старта за кадр
    // вместо 2 — 48–57%, то есть уже не прибавляет
    POSTER_MOVING_GAP_MS: 0,
    // Сколько ждать картинку, прежде чем считать зеркало молчащим. Ни load, ни
    // error от него может не прийти вовсе, а на промисе загрузки висит слот
    // очереди — см. сторож в setRowPosterImg.
    // Полный срок — последнему источнику: после него пробовать уже нечего.
    POSTER_LOAD_TIMEOUT_MS: 12000,
    // Первому адресу — меньше: за ним есть запасные. Совсем коротким не делать:
    // постеры стоят в очереди браузера (6 соединений на хост), и срок идёт и там
    POSTER_FIRST_TIMEOUT_MS: 4000,
    // То же для запасных зеркал между первым адресом и последним: их несколько,
    // и по 12 секунд на каждое молчащее слот очереди был бы занят минуту
    POSTER_RETRY_TIMEOUT_MS: 3000,
    // Отдельный, короткий срок на декодирование уже загруженной картинки.
    // img.decode() может не резолвиться вовсе, если приложение не рисует кадры
    // (свернули, ушли в другое приложение, погас экран) — проверено. Картинка
    // при этом целая, поэтому по истечении просто вставляем её без decode().
    POSTER_DECODE_GRACE_MS: 1500,           // пауза между вставками готовых постеров (кадр)
    // Длительность проявления постера. Держать в согласии с transition
    // у .catalog-poster-img в styles.css — по ней снимается скелет под ним.
    POSTER_FADE_MS: 380,
    // Столько тишины после последнего шага пульта, чтобы постер проявлялся
    // переходом, а не появлялся сразу (см. showPosterImg)
    POSTER_FADE_QUIET_MS: 1200,
    VISIBILITY_WINDOW_ROWS: 2,          // сколько строк «запаса» держим отрисованными
    VISIBILITY_FALLBACK_MARGIN_PX: 800, // если высоту строки измерить не удалось
    // Фон детального просмотра: сколько ждём молчащее зеркало, прежде чем идти
    // к следующему — ни load, ни error от него может не прийти вообще.
    DETAIL_BACKDROP_GRACE_MS: 1200,
    // Логотип названия: то же самое, картинка одна
    LOGO_GRACE_MS: 1200,
    // Столько таймаутов постеров подряд — и зеркало считаем молчащим: на этот
    // срок оно уходит в конец перебора (noteMirrorSilent)
    MIRROR_SILENT_LIMIT: 3,
    MIRROR_SILENT_MS: 5 * 60 * 1000,
    IMG_SIZES: {
        POSTER_CARD: 'w342',
        POSTER_SMALL: 'w185',
        POSTER_MEDIUM: 'w342',
        BACKDROP: 'w1280'
    }
};

// Зеркала картинок — общий массив из config.js (AppState.imageMirrors). Он
// приходит с сервера из apiproxy.json (поле tmdbImages) и обновляется на
// месте, поэтому ссылка остаётся живой: новые зеркала подхватываются без
// перезагрузки страницы. Добавлять зеркала — в apiproxy.json, не сюда.
var mirrors = AppState.imageMirrors;

// Молчащие зеркала: хост → { fails: таймаутов подряд, until: до какого времени
// пропускать }. Без этого каждый постер с мёртвого хоста заново ждал свой срок.
var mirrorSilence = {};

/** Хост из адреса картинки TMDB — в том же виде, что в списке mirrors */
function mirrorOfUrl(url) {
    var m = String(url || '').match(/^https?:\/\/(.+?)\/t\/p\//i);
    return m ? m[1] : '';
}

function isMirrorSilent(host) {
    var s = mirrorSilence[host];
    return !!s && s.until > Date.now();
}

/**
 * Зеркало не ответило за срок постера. Счёт сбрасывает только удачная загрузка
 * (noteMirrorAlive): пауза кончилась, а хост всё молчит — хватит одного таймаута.
 */
function noteMirrorSilent(url) {
    var host = mirrorOfUrl(url);
    if (!host) return;
    var s = mirrorSilence[host] || (mirrorSilence[host] = { fails: 0, until: 0 });
    if (++s.fails >= CATALOG_CONSTANTS.MIRROR_SILENT_LIMIT) {
        s.until = Date.now() + CATALOG_CONSTANTS.MIRROR_SILENT_MS;
    }
}

function noteMirrorAlive(url) {
    var host = mirrorOfUrl(url);
    if (host && mirrorSilence[host]) delete mirrorSilence[host];
}

/**
 * Выбирает зеркало детерминированно — по пути самого изображения.
 * Раньше здесь был Math.random(): один и тот же постер каждый раз приезжал
 * с другого хоста, поэтому HTTP-кэш браузера почти не работал (при 5 зеркалах
 * шанс попасть в уже скачанный файл — 1/5), а URL в posterCache не совпадал
 * с тем, что реально грузилось. Балансировка сохраняется: разные постеры
 * по-прежнему расходятся по всем зеркалам, но каждый — всегда на своё.
 * Своё молчит (isMirrorSilent) — следующее по кругу, как в getTmdbImageSources.
 */
function pickMirror(path) {
    var h = 0;
    for (var i = 0; i < path.length; i++) {
        h = ((h << 5) - h + path.charCodeAt(i)) | 0;
    }
    var at = Math.abs(h) % mirrors.length;
    for (var j = 0; j < mirrors.length; j++) {
        var host = mirrors[(at + j) % mirrors.length];
        if (!isMirrorSilent(host)) return host;
    }
    return mirrors[at];
}

/**
 * Все адреса одной картинки TMDB по порядку: сам url, остальные зеркала по
 * кругу и последним — публичный CDN wsrv.nl, который сам берёт файл у TMDB и
 * отдаёт его в WebP. Если он есть и в списке зеркал (apiproxy.json), то идёт в
 * общем порядке и второй раз не добавляется.
 *
 * Перебор нужен из-за детерминированного выбора зеркала: мёртвый хост иначе
 * ронял бы один и тот же набор картинок всегда. Готовым списком, а не «дай
 * следующее»: mirrors меняется на месте (loadClientConfig), и обход по кругу
 * мог бы не замкнуться. Не картинка TMDB — в списке только она сама.
 *
 * Молчащие зеркала — в конец, а не вон: замолчать могла и сама сеть, тогда
 * молчат все и порядок остаётся обычным. Поэтому первым может стоять не url.
 */
function getTmdbImageSources(url) {
    if (!url || typeof url !== 'string') return [];
    var out = [url];
    var m = url.match(/^(https?:)\/\/(.+?)(\/t\/p\/[^?#&]+)/i);
    if (!m) return out;
    var start = mirrors.indexOf(m[2]) + 1;   // хост не из списка — с первого
    for (var i = 0; i < mirrors.length; i++) {
        var next = m[1] + '//' + mirrors[(start + i) % mirrors.length] + m[3];
        if (out.indexOf(next) === -1) out.push(next);
    }
    var cdn = m[1] + '//' + expandImageMirror('wsrv.nl') + m[3];
    if (out.indexOf(cdn) === -1) out.push(cdn);
    var live = [], silent = [];
    for (var k = 0; k < out.length; k++) {
        (isMirrorSilent(mirrorOfUrl(out[k])) ? silent : live).push(out[k]);
    }
    return live.concat(silent);
}

function getTmdbImageUrl(pathOrUrl, size) {
    if (!pathOrUrl || typeof pathOrUrl !== 'string') return pathOrUrl || '';

    var path = null;
    var value = pathOrUrl.trim();

    // Старые записи в кэше могут уже содержать URL tsimg/TMDB/другого зеркала.
    // Для них извлекаем только путь изображения и выбираем зеркало заново.
    if (/^https?:\/\//i.test(value)) {
        var match = value.match(/\/t\/p\/[^/]+(\/[^?#]+)(?:[?#].*)?$/i);
        if (!match) return value; // не TMDB-изображение, например внешний постер
        path = match[1];
    } else {
        path = value.charAt(0) === '/' ? value : '/' + value;
    }

    var mirror = pickMirror(path);
    return getProtocolBase() + '//' + mirror + '/t/p/' +
        (size || CATALOG_CONSTANTS.IMG_SIZES.POSTER_MEDIUM) + path;
}

function replaceTmdbWithProxy(url) {
    // Со слешами: в адресе wsrv.nl image.tmdb.org стоит параметром, его не трогаем
    if (!url || typeof url !== 'string' || url.indexOf('//image.tmdb.org') === -1) return url;
    return getTmdbImageUrl(url);
}

window.replaceTmdbWithProxy = replaceTmdbWithProxy;
window.getTmdbImageUrl = getTmdbImageUrl;

// ==================== КОНФИГУРАЦИЯ КАТАЛОГОВ ====================
var CATALOG_CONFIG = {
    movie: { name: 'Фильмы', url: SERVER_URL + '/api/catalog/movie', mediaType: 'movie' },
    tv: { name: 'Сериалы', url: SERVER_URL + '/api/catalog/tv', mediaType: 'tv' },
    cartoons: { name: 'Мультфильмы', url: SERVER_URL + '/api/catalog/cartoons', mediaType: 'movie' },
    cartoons_tv: { name: 'Мультсериалы', url: SERVER_URL + '/api/catalog/cartoons_tv', mediaType: 'tv' },
    anime: { name: 'Аниме', url: SERVER_URL + '/api/catalog/anime', mediaType: 'tv' },
    rus: { name: 'Русские', url: SERVER_URL + '/api/rus', mediaType: 'movie' },
    // Подборки Кинопоиска. Собирает их тот же парсер, что и остальные каталоги
    // (releases/kp.go), поэтому здесь обычные серверные каталоги — со своими
    // файлами в CATALOG_SOURCES и с торрентом у каждой карточки.
    //
    // Категориями становятся только подборки больше пятидесяти элементов;
    // мелкие лежат рядами главной и приходят из модуля kinopoisk-collections,
    // см. HOME_ROWS в home.js.
    kp_popular: { name: 'Популярное', url: SERVER_URL + '/api/catalog/kp_popular', mediaType: 'movie' },
    kp_pop_movies: { name: 'Популярные фильмы', url: SERVER_URL + '/api/catalog/kp_pop_movies', mediaType: 'movie' },
    kp_pop_series: { name: 'Популярные сериалы', url: SERVER_URL + '/api/catalog/kp_pop_series', mediaType: 'tv' },
    kp_reality: { name: 'Реалити шоу', url: SERVER_URL + '/api/catalog/kp_reality', mediaType: 'tv' },
    kp_top250: { name: 'Топ 250 фильмов', url: SERVER_URL + '/api/catalog/kp_top250', mediaType: 'movie' },
    kp_top250_tv: { name: 'Топ 250 сериалов', url: SERVER_URL + '/api/catalog/kp_top250_tv', mediaType: 'tv' },
    kp_family: { name: 'Семейное', url: SERVER_URL + '/api/catalog/kp_family', mediaType: 'movie' },
    kp_comics: { name: 'Комиксы', url: SERVER_URL + '/api/catalog/kp_comics', mediaType: 'movie' },
    kp_love: { name: 'Про любовь', url: SERVER_URL + '/api/catalog/kp_love', mediaType: 'movie' },
    quadhd: { name: 'Фильмы в 4K', url: SERVER_URL + '/api/catalog/quadhd', mediaType: 'movie' },
    legends: { name: 'Лучшие фильмы', url: SERVER_URL + '/api/catalog/legends', mediaType: 'movie' },
    history: { name: 'История', url: null, mediaType: 'history', isHistory: true },
    // Избранное — как и история, не серверный каталог: url нет, данные лежат
    // локально (favorites-db.js, IndexedDB). Порядок ключей здесь = порядок
    // рядов на экране каталога.
    favorites: { name: 'Избранное', url: null, mediaType: 'favorites', isFavorites: true }
};

// Сезонные категории (SEASONS в config.js) встают первыми рядами в свой сезон.
// Каталог целиком — модуль halloween-collection, формат как у /api/rus.
// Объект пересобирается, потому что порядок ключей — это порядок рядов.
if (isSeasonActive('halloween') || isSeasonActive('winter')) {
    CATALOG_CONFIG = (function (base) {
        var cfg = {};
        if (isSeasonActive('halloween')) {
            cfg.halloween = { name: 'Хэллоуин', url: SERVER_URL + '/api/halloween', mediaType: 'movie' };
        }
        if (isSeasonActive('winter')) {
            cfg.newyear = { name: 'Новый год', url: SERVER_URL + '/api/newyear', mediaType: 'movie' };
            cfg.christmas = { name: 'Рождество', url: SERVER_URL + '/api/christmas', mediaType: 'movie' };
            cfg.holiday_classics = { name: 'Новогодняя классика', url: SERVER_URL + '/api/holiday_classics', mediaType: 'movie' };
        }
        for (var k in base) if (base.hasOwnProperty(k)) cfg[k] = base[k];
        return cfg;
    })(CATALOG_CONFIG);
}

// Сколько всего элементов в категории — для карточки «Показать все» в ряду.
// Живёт дольше перестройки рядов: устаревшее число лучше пустого места.
window.catalogRowTotals = window.catalogRowTotals || {};

var TMDB_GENRES = {
    movie: { 28: 'Боевик', 12: 'Приключения', 16: 'Анимация', 35: 'Комедия', 80: 'Криминал', 99: 'Документальный', 18: 'Драма', 10751: 'Семейный', 14: 'Фэнтези', 36: 'История', 27: 'Ужасы', 10402: 'Музыка', 9648: 'Детектив', 10749: 'Мелодрама', 878: 'Фантастика', 10770: 'ТВ фильм', 53: 'Триллер', 10752: 'Военный', 37: 'Вестерн' },
    tv: { 10759: 'Боевик', 16: 'Анимация', 35: 'Комедия', 80: 'Криминал', 99: 'Документальный', 18: 'Драма', 10751: 'Семейный', 10762: 'Детский', 9648: 'Детектив', 10763: 'Новости', 10764: 'Реалити', 10765: 'Фантастика', 10766: 'Мыльная опера', 10767: 'Ток-шоу', 10768: 'Война и политика', 37: 'Вестерн' }
};

var POSTER_URLS = {
    history: 'https://cash94.github.io/msx/img/History.jpg',
    quadhd: 'https://cash94.github.io/msx/img/Films4k.jpg',
    legends: 'https://cash94.github.io/msx/img/BestFilms.jpg',
    cartoons_tv: 'https://cash94.github.io/msx/img/multserials.jpg',
    tv: 'https://cash94.github.io/msx/img/Serials.jpg',
    cartoons: 'https://cash94.github.io/msx/img/multfilms.jpg',
    anime: 'https://cash94.github.io/msx/img/Anime.jpg',
    movie: 'https://cash94.github.io/msx/img/Films.jpg'
};

// ==================== LRU КЭШ ====================
/**
 * LRU (Least Recently Used) кэш на базе Map.
 * При переполнении удаляет наименее недавно использованный элемент.
 */
function LRUCache(maxSize) {
    this.maxSize = maxSize || 100;
    this.cache = new Map();
}

LRUCache.prototype.get = function (key) {
    if (!this.cache.has(key)) return undefined;
    var value = this.cache.get(key);
    // Перемещаем в конец (most recently used)
    this.cache.delete(key);
    this.cache.set(key, value);
    return value;
};

LRUCache.prototype.set = function (key, value) {
    if (this.cache.has(key)) {
        this.cache.delete(key);
    } else if (this.cache.size >= this.maxSize) {
        // Удаляем наименее используемый (первый элемент Map)
        var firstKey = this.cache.keys().next().value;
        this.cache.delete(firstKey);
    }
    this.cache.set(key, value);
};

LRUCache.prototype.has = function (key) {
    return this.cache.has(key);
};

LRUCache.prototype.delete = function (key) {
    return this.cache.delete(key);
};

LRUCache.prototype.clear = function () {
    this.cache.clear();
};

LRUCache.prototype.size = function () {
    return this.cache.size;
};

// ==================== LRU + TTL КЭШ ====================
function LRUTTLCache(maxSize, ttl) {
    this.maxSize = maxSize > 0 ? maxSize : 100;
    this.ttl = ttl > 0 ? ttl : 0;
    this.cache = new Map();
}

LRUTTLCache.prototype._isExpired = function (entry) {
    if (!entry) return true;
    if (this.ttl <= 0) return false;

    var ts = (entry.value && entry.value.timestamp)
        ? entry.value.timestamp
        : entry.timestamp;

    return (Date.now() - ts) > this.ttl;
};

LRUTTLCache.prototype.get = function (key) {
    var entry = this.cache.get(key);

    if (!entry) return undefined;

    if (this._isExpired(entry)) {
        this.cache.delete(key);
        return undefined;
    }

    // LRU: поднимаем запись в конец
    this.cache.delete(key);
    this.cache.set(key, entry);

    return entry.value;
};

LRUTTLCache.prototype.has = function (key) {
    var entry = this.cache.get(key);

    if (!entry) return false;

    if (this._isExpired(entry)) {
        this.cache.delete(key);
        return false;
    }

    return true;
};

LRUTTLCache.prototype.set = function (key, value) {
    if (this.cache.has(key)) {
        this.cache.delete(key);
    } else if (this.cache.size >= this.maxSize) {
        var firstKey = this.cache.keys().next().value;
        if (firstKey !== undefined) {
            this.cache.delete(firstKey);
        }
    }

    var now = Date.now();
    var ts = (value && value.timestamp) ? value.timestamp : now;

    this.cache.set(key, {
        value: value,
        timestamp: ts
    });
};

LRUTTLCache.prototype.delete = function (key) {
    return this.cache.delete(key);
};

LRUTTLCache.prototype.clear = function () {
    this.cache.clear();
};

LRUTTLCache.prototype.size = function () {
    return this.cache.size;
};

LRUTTLCache.prototype.forEach = function (callback, includeExpired) {
    var self = this;

    this.cache.forEach(function (entry, key) {
        if (includeExpired || !self._isExpired(entry)) {
            callback(entry.value, key, entry);
        }
    });
};

LRUTTLCache.prototype.cleanExpired = function () {
    var self = this;

    this.cache.forEach(function (entry, key) {
        if (self._isExpired(entry)) {
            self.cache.delete(key);
        }
    });
};

LRUTTLCache.prototype.trimToMax = function () {
    while (this.cache.size > this.maxSize) {
        var firstKey = this.cache.keys().next().value;
        if (firstKey === undefined) break;
        this.cache.delete(firstKey);
    }
};
// ==================== /LRU + TTL КЭШ ====================

function getPosterCardSize() {
    return (
        CATALOG_CONSTANTS.IMG_SIZES.POSTER_CARD ||
        CATALOG_CONSTANTS.IMG_SIZES.POSTER_SMALL ||
        'w185'
    );
}

function getProtocolBase() {
    var p = (window.AppState && AppState.protocol) || 'https:';
    p = String(p).replace(/\/+$/, '');
    if (p.indexOf(':') === -1) p += ':';
    return p;
}

function normalizePosterUrl(url) {
    if (!url) return '';

    var size = getPosterCardSize();
    return getTmdbImageUrl(url, size);
}

// ==================== RUTUBE ТРЕЙЛЕРЫ ====================
var rutubeTrailerState = {
    currentUrl: null,
    currentTitle: null,
    bgVideo: null
};

// Кэш найденных трейлеров (ключ: id_mediaType), общий с главной (home.js).
//
// У записи есть срок: в ссылке на плейлист RuTube токен, и через несколько
// часов она перестаёт открываться (см. fetchRutubeTrailerCached) — карточка,
// открытая повторно к вечеру, показывала кнопку трейлера, который уже не
// играет. Заодно кэш не растёт без предела: раньше его подрезали патчи
// memory-fixes.js / catalog-memory-fix.js, их больше нет.
var rutubeTrailerCache = {};
var RUTUBE_TRAILER_CACHE_TTL_MS = 30 * 60 * 1000;
var RUTUBE_TRAILER_CACHE_MAX = 50;

function getCachedRutubeTrailer(key) {
    var e = rutubeTrailerCache[key];
    if (!e || !e.url) return null;
    // Запись без отметки времени тоже считаем просроченной
    if (!(Date.now() - e.at <= RUTUBE_TRAILER_CACHE_TTL_MS)) {
        delete rutubeTrailerCache[key];
        return null;
    }
    return e;
}

function putCachedRutubeTrailer(key, url, title) {
    if (!rutubeTrailerCache[key]) {
        // Ключи вида «603_movie» не числовые, поэтому порядок Object.keys —
        // порядок вставки: первый ключ — самая давняя запись
        var keys = Object.keys(rutubeTrailerCache);
        if (keys.length >= RUTUBE_TRAILER_CACHE_MAX) delete rutubeTrailerCache[keys[0]];
    }
    rutubeTrailerCache[key] = { url: url, title: title, at: Date.now() };
}
window.getCachedRutubeTrailer = getCachedRutubeTrailer;
window.putCachedRutubeTrailer = putCachedRutubeTrailer;

/**
 * Инициализация статичных кнопок детального просмотра.
 * Вызывается ОДИН раз.
 */
function initCatalogDetailButtons() {
    // --- Кнопка «Подробнее» ---
    var togBtn = getEl('catalog-toggle-overview-btn');
    if (togBtn && !togBtn._initialized) {
        togBtn._initialized = true;
        togBtn.onclick = function () {
            // Что именно разворачивать, зависит от режима карточки: в каталоге
            // описание лежит в отдельном блоке, в карточке торрента — прямо в
            // подзаголовке (там оно и остаётся, отдельный блок не показываем).
            // Обрезку задаёт CSS: -webkit-line-clamp, снимает класс .expanded.
            var dv = getEl('detail-view');
            // В «сцене» описания на экране нет (styles.css): длинный текст
            // выталкивал кнопки и ленты за нижний край. Его показывает только
            // эта кнопка — всплывающим окном поверх кадра
            if (isCinemaCatalogDetail(dv)) {
                openDetailOverviewPopup();
                return;
            }
            var torrentMode = !!(dv && dv.classList.contains('torrent-detail-mode'));
            // Карточка раздачи тоже в один экран — описание тем же окном.
            // Текст в #catalog-detail-overview кладёт revealTorrentDetailExtras
            if (torrentMode && dv.classList.contains('detail-cinema')) {
                var tt = getEl('detail-title-text');
                openDetailOverviewPopup(tt ? tt.textContent : '');
                return;
            }
            var target = torrentMode ? getEl('detail-subtitle') : getEl('catalog-detail-overview');
            if (!target) return;
            var exp = target.classList.toggle('expanded');
            togBtn.textContent = exp ? 'Свернуть' : 'Подробнее';
            // Подпись под круглой кнопкой сцены (detail-cinema в styles.css)
            togBtn.setAttribute('data-label', togBtn.textContent);
        };
    }

    // --- Кнопка «Трейлер» ---
    var trailerBtn = getEl('catalog-trailer-btn');
    if (trailerBtn && !trailerBtn._initialized) {
        trailerBtn._initialized = true;

        // Кнопка не кликабельна: ни мышь/тач, ни OK с пульта плеер не открывают,
        // клик лишь переносит на неё фокус (превью играет на фоне)
        trailerBtn.onclick = function () {
            if (typeof window.focusEl === 'function') window.focusEl(trailerBtn);
        };

        // Отслеживаем класс "focused" (навигация с пульта не вызывает нативный focus)
        var observer = new MutationObserver(function (mutations) {
            for (var i = 0; i < mutations.length; i++) {
                if (mutations[i].attributeName !== 'class') continue;
                var hasFocus = trailerBtn.classList.contains('focused');
                if (hasFocus && rutubeTrailerState.currentUrl) {
                    startTrailerBackground(rutubeTrailerState.currentUrl);
                } else if (!hasFocus) {
                    stopTrailerBackground();
                }
            }
        });
        observer.observe(trailerBtn, { attributes: true, attributeFilter: ['class'] });

        // Для управления мышью — нативные события
        trailerBtn.addEventListener('focus', function () {
            if (rutubeTrailerState.currentUrl) startTrailerBackground(rutubeTrailerState.currentUrl);
        });
        trailerBtn.addEventListener('blur', function () {
            stopTrailerBackground();
        });
    }
}

function isCinemaCatalogDetail(dv) {
    dv = dv || getEl('detail-view');
    return !!(dv && dv.classList.contains('detail-cinema') &&
        dv.classList.contains('catalog-detail-mode') &&
        !dv.classList.contains('torrent-detail-mode'));
}

/* ===== ОПИСАНИЕ «СЦЕНЫ» ВО ВСПЛЫВАЮЩЕМ ОКНЕ =====
 * В карточке-«сцене» описания на экране нет; «Подробнее» открывает его в окне
 * поверх карточки. Текст берём из скрытого #catalog-detail-overview — его по-
 * прежнему заполняет renderDetailHeader.
 *
 * Окно живёт в <body>, а не в #detail-view: у карточки бывают transform'ы
 * (анимация входа), и position: fixed внутри них считался бы от карточки.
 *
 * Клавиши окно разбирает само — слушателем window в фазе перехвата, раньше
 * control.js (тот на document). Пока окно открыто: вверх/вниз листают текст,
 * OK и «Назад» закрывают, остальные стрелки глушатся — иначе фокус карточки
 * гулял бы под окном. «Назад» с аппаратной кнопки Android приходит из
 * popstate синтетическим Escape на document — его ловит тот же перехват. */
var detailOverviewPopup = { el: null, text: null, open: false, openedAt: 0, returnFocus: null };

function ensureDetailOverviewPopup() {
    if (detailOverviewPopup.el) return detailOverviewPopup.el;
    var el = document.createElement('div');
    el.id = 'detail-overview-popup';
    el.className = 'detail-overview-popup hidden';
    el.innerHTML =
        '<div class="detail-overview-popup-box">' +
        '<div class="detail-overview-popup-title"></div>' +
        '<div class="detail-overview-popup-text"></div>' +
        '<div class="detail-overview-popup-hint">▲▼ — листать · OK или «Назад» — закрыть</div>' +
        '</div>';
    // Клик мимо окна закрывает; по самому окну — нет (там листают пальцем)
    el.addEventListener('click', function (e) {
        if (e.target === el) closeDetailOverviewPopup();
    });
    document.body.appendChild(el);
    detailOverviewPopup.el = el;
    detailOverviewPopup.text = el.querySelector('.detail-overview-popup-text');
    window.addEventListener('keydown', onDetailOverviewPopupKey, true);
    return el;
}

// title — для карточки раздачи: AppState.currentDetailItem там от каталога
function openDetailOverviewPopup(title) {
    var ov = getEl('catalog-detail-overview');
    var text = ov ? (ov.textContent || '').trim() : '';
    if (!text) return;
    var el = ensureDetailOverviewPopup();
    var item = AppState.currentDetailItem;
    var titleEl = el.querySelector('.detail-overview-popup-title');
    titleEl.textContent = typeof title === 'string' ? title : (item ? getCatalogItemTitle(item) : '');
    detailOverviewPopup.text.textContent = text;
    detailOverviewPopup.returnFocus = document.querySelector('.focused');
    detailOverviewPopup.open = true;
    detailOverviewPopup.openedAt = Date.now();
    el.classList.remove('hidden');
    // После показа: у display:none прокрутка не сбрасывается, и окно
    // открывалось бы там, где его пролистали в прошлый раз
    detailOverviewPopup.text.scrollTop = 0;
}

function closeDetailOverviewPopup() {
    if (!detailOverviewPopup.open) return false;
    detailOverviewPopup.open = false;
    detailOverviewPopup.el.classList.add('hidden');
    var rf = detailOverviewPopup.returnFocus;
    detailOverviewPopup.returnFocus = null;
    if (rf && rf.isConnected !== false && typeof window.focusEl === 'function') window.focusEl(rf);
    return true;
}

function onDetailOverviewPopupKey(e) {
    if (!detailOverviewPopup.open) return;
    var kc = e.keyCode;
    var back = typeof isBackKey === 'function' && isBackKey(kc);
    var ok = !back && typeof isOkKey === 'function' && isOkKey(kc);
    var dir = (!back && !ok && typeof arrowDir === 'function') ? arrowDir(kc) : null;
    if (!back && !ok && !dir) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (back) { closeDetailOverviewPopup(); return; }
    if (ok) {
        // Автоповтор того же OK, которым окно открыли, закрыл бы его сразу
        if (e.repeat || Date.now() - detailOverviewPopup.openedAt < 400) return;
        closeDetailOverviewPopup();
        return;
    }
    if (dir === 'up' || dir === 'down') {
        var t = detailOverviewPopup.text;
        // Шаг — треть окна: строка-две остаются на виду и держат место чтения
        var step = Math.max(40, Math.round(t.clientHeight / 3));
        t.scrollTop += dir === 'down' ? step : -step;
    }
}

window.isDetailOverviewPopupOpen = function () { return detailOverviewPopup.open; };
window.closeDetailOverviewPopup = closeDetailOverviewPopup;

/**
 * Сброс состояния кнопок при открытии новой карточки
 */
function resetDetailButtons() {
    // Звёздочку не гасим, а пересинхронизируем: resetDetailButtons зовётся из
    // renderDetailHeader, то есть УЖЕ после setupFavoriteButton и с актуальным
    // AppState.currentDetailItem. Гашение здесь просто отменяло бы кнопку,
    // выставленную мгновением раньше.
    if (typeof syncFavoriteButton === 'function') syncFavoriteButton(AppState.currentDetailItem);

    var togBtn = getEl('catalog-toggle-overview-btn');
    if (togBtn) { togBtn.textContent = 'Подробнее'; togBtn.setAttribute('data-label', 'Подробнее'); }

    var ov = getEl('catalog-detail-overview');
    if (ov) ov.classList.remove('expanded');

    // Подзаголовок разворачивает та же кнопка в режиме карточки торрента
    var sub = getEl('detail-subtitle');
    if (sub) sub.classList.remove('expanded');

    var trailerBtn = getEl('catalog-trailer-btn');
    if (trailerBtn) {
        trailerBtn.classList.add('hidden');      // ★ возвращаем hidden
        trailerBtn.style.display = 'none';
    }
}

/**
 * Показать кнопку «Трейлер» и обновить фокус-список
 */
function showTrailerButton() {
    var btn = getEl('catalog-trailer-btn');
    if (!btn) return;

    btn.classList.remove('hidden');          // ★ убираем hidden
    btn.style.display = 'inline-block';

    // control.js кэширует список фокуса — инвалидируем и обновляем
    if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
    if (typeof updateFocusableElements === 'function') updateFocusableElements();
}

/**
 * Парсит максимальное разрешение из m3u8 URL (параметр guids)
 * Возвращает { width, height, pixels } или null
 */
function parseMaxQualityFromM3u8Url(url) {
    if (!url) return null;
    try {
        // Ищем все пары WxH в URL (формат: 1920x1080, 1280x720 и т.д.)
        var matches = url.match(/(\d{2,4})x(\d{2,4})/g);
        if (!matches || matches.length === 0) return null;
        var max = { width: 0, height: 0, pixels: 0 };
        for (var i = 0; i < matches.length; i++) {
            var parts = matches[i].split('x');
            var w = parseInt(parts[0], 10);
            var h = parseInt(parts[1], 10);
            var pixels = w * h;
            if (pixels > max.pixels) {
                max.width = w;
                max.height = h;
                max.pixels = pixels;
            }
        }
        return max.pixels > 0 ? max : null;
    } catch (e) {
        return null;
    }
}

/**
 * Извлекает video_balancer URL из ответа play/options
 * Приоритет: m3u8 > default
 */
function extractBalancerUrl(playData) {
    if (!playData || !playData.video_balancer) return null;
    var vb = playData.video_balancer;
    return vb.default || vb.m3u8 || null;
}

/*
 * Настоящий ли это трейлер нужного фильма.
 *
 * Раньше брали всё, где в заголовке есть название и год. Официальные ролики года
 * обычно не пишут («Полураспад | Официальный трейлер» отбрасывался), зато год
 * любят обзорщики — и на главной играл обзор сериала. Теперь заголовок разбираем:
 * название целиком в начале, за ним не продолжение («Мир в огне» — другой фильм,
 * «Дюна 2» — другая часть), есть слово «трейлер» или «тизер», нет обзоров и
 * реакций. Год только уточняет: чужой год в заголовке — почти наверняка другой
 * фильм с тем же названием. −1 — не подходит, иначе чем больше, тем лучше.
 */
var RUTUBE_TRAILER_WORDS = [' трейлер ', ' трейлеры ', ' тизер ', ' trailer ', ' teaser '];
var RUTUBE_NOT_TRAILER = [' обзор ', ' разбор ', ' реакция ', ' рецензия ', ' review ', ' reaction ', ' пересказ ',
    ' мнение ', ' смотреть онлайн ', ' все серии ', ' премьера ', ' как снимали ', ' фильм о фильме ', ' интервью ',
    ' пародия ', ' фанатский ', ' fan made ', ' концепт ', ' нейросеть '];
var RUTUBE_OFFICIAL_AUTHORS = [' okko ', ' кинопоиск ', ' start ', ' wink ', ' иви ', ' ivi ', ' kion ', ' premier ',
    ' амедиатека ', ' more tv ', ' смотрим '];
// Что может стоять перед названием и сразу за ним, не делая ролик другим фильмом
var RUTUBE_NAME_BEFORE = { 'сериал': 1, 'сериала': 1, 'фильм': 1, 'фильма': 1, 'мультфильм': 1, 'мультфильма': 1,
    'аниме': 1, 'к': 1, 'трейлер': 1, 'тизер': 1, 'русский': 1, 'официальный': 1, 'новый': 1 };
var RUTUBE_NAME_AFTER = { 'трейлер': 1, 'трейлеры': 1, 'тизер': 1, 'trailer': 1, 'teaser': 1, 'русский': 1, 'русская': 1,
    'официальный': 1, 'официальная': 1, 'дублированный': 1, 'дубляж': 1, 'сезон': 1, 'сериал': 1, 'фильм': 1,
    'мультфильм': 1, 'hd': 1, '4k': 1, '4к': 1, 'на': 1, 'с': 1, 'season': 1, 'official': 1 };

/** « полураспад официальный трейлер »: без регистра, ё и знаков, пробел по краям */
function rutubeNorm(s) {
    return ' ' + String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^0-9a-zа-я]+/g, ' ').trim() + ' ';
}

function rutubeHasAny(text, list) {
    for (var i = 0; i < list.length; i++) if (text.indexOf(list[i]) !== -1) return true;
    return false;
}

/** Название стоит в заголовке само по себе: перед ним и за ним нет другого фильма */
function rutubeNameFits(text, name, otherName) {
    var at = name.length > 3 ? text.indexOf(name) : -1;
    if (at === -1) return false;
    var before = text.slice(0, at + 1).trim();
    var after = text.slice(at + name.length - 1).trim();
    var other = otherName && otherName.length > 3 ? otherName.trim() : '';
    if (other) {
        before = before.replace(other, '').trim();
        if (after.indexOf(other + ' ') === 0 || after === other) after = after.slice(other.length).trim();
    }
    // «Формула 1 — Русский трейлер / F1»: оригинальное название стоит в конце
    if (before && !rutubeHasAny(' ' + before + ' ', RUTUBE_TRAILER_WORDS)) {
        var words = before.split(' ');
        for (var i = 0; i < words.length; i++) if (!RUTUBE_NAME_BEFORE[words[i]]) return false;
    }
    if (!after) return true;
    var next = after.split(' ');
    if (RUTUBE_NAME_AFTER[next[0]] || /^(19|20)\d{2}$/.test(next[0])) return true;
    // «Полураспад | 1 сезон», но не «Дюна 2»
    return /^\d{1,2}$/.test(next[0]) && (next[1] === 'сезон' || next[1] === 'season');
}

function rutubeTrailerScore(video, title, originalTitle, year) {
    var text = rutubeNorm(video.title);
    var ru = rutubeNorm(title);
    var orig = originalTitle && originalTitle !== title ? rutubeNorm(originalTitle) : '';
    var byRu = rutubeNameFits(text, ru, orig);
    if (!byRu && !(orig && rutubeNameFits(text, orig, ru))) return -1;
    if (!rutubeHasAny(text, RUTUBE_TRAILER_WORDS) || rutubeHasAny(text, RUTUBE_NOT_TRAILER)) return -1;
    if (video.is_adult || video.is_hidden) return -1;
    if (video.duration && (video.duration < 20 || video.duration > 420)) return -1;

    var score = byRu ? 20 : 10;
    if (text.indexOf(' официальн') !== -1) score += 15;
    if (text.indexOf(' русск') !== -1 || text.indexOf(' дублир') !== -1) score += 10;
    if (text.indexOf(' трейлер ') === -1 && text.indexOf(' trailer ') === -1) score -= 5;   // только тизер
    if (video.author && rutubeHasAny(rutubeNorm(video.author.name), RUTUBE_OFFICIAL_AUTHORS)) score += 15;
    var years = String(video.title || '').match(/(19|20)\d{2}/g);
    if (year && years) {
        var near = false;
        for (var i = 0; i < years.length; i++) if (Math.abs(+years[i] - +year) <= 1) near = true;
        score += near ? 15 : -40;
    }
    return score;
}

/** Подходящие ролики выдачи, лучшие первыми */
function rutubeTrailerCandidates(results, title, originalTitle, year) {
    var picked = [];
    for (var i = 0; i < (results || []).length; i++) {
        var score = rutubeTrailerScore(results[i], title, originalTitle, year);
        if (score >= 0 && results[i].id) picked.push({ id: results[i].id, score: score, order: i });
    }
    picked.sort(function (a, b) { return (b.score - a.score) || (a.order - b.order); });
    return picked;
}

function rutubeSearchUrl(name) {
    return 'https://rutube.ru/api/search/combined/video_playlist?query=' +
        encodeURIComponent(name + ' трейлер') + '&duration=short&client=wdp&page=1';
}

/*
 * Прямой режим Android. Приложение (TrailerDirect.kt) само ходит на RuTube и
 * добавляет заголовок CORS, поэтому API и плейлисты идут с устройства мимо прокси
 * сервера. В браузере и в APK без метода trailerDirect — как раньше, через сервер.
 */
var rutubeDirectMode = null;

function isRutubeDirect() {
    if (rutubeDirectMode === null) {
        try {
            rutubeDirectMode = !!(window.AndroidJS && typeof AndroidJS.trailerDirect === 'function' &&
                AndroidJS.trailerDirect());
        } catch (e) { rutubeDirectMode = false; }
    }
    return rutubeDirectMode;
}
window.isRutubeDirect = isRutubeDirect;

/*
 * Приложения TorrStream на телевизорах — webOS и Tizen. Трейлер, как в Android,
 * идёт с телевизора мимо сервера, но иначе: перехватить запросы страницы здесь
 * нечем, а RuTube не отдаёт Access-Control-Allow-Origin.
 *  - Видео (плейлисты и сегменты) — прямой адрес RuTube в <video>: медиаплеер
 *    телевизора CORS не проверяет. hls.js так не может — ответа без заголовка
 *    CORS он не получит, поэтому здесь трейлер играет плеер телевизора.
 *  - API (поиск, play/options) — через свою службу на телевизоре: на Tizen —
 *    служба дорожек (порт 8096, /rutube), на webOS — com.torrstream.app.service
 *    (метод rutube). В приложении без такой службы API, как раньше, — через сервер.
 * Прямое видео не пошло — ролик сразу же через прокси сервера (setTrailerVideoSrc),
 * и дальше до перезапуска приложения — тоже.
 *
 * Обычный браузер, который сам играет m3u8 в <video> (Safari, Chrome и Edge с
 * встроенным HLS, Chrome на Android), — так же: видео прямо с RuTube, мимо
 * сервера. Web Worker тут не помог бы — его запросы проверяет тот же CORS.
 * API в браузере — по-прежнему через сервер: прочитать ответ RuTube страница
 * не может, а службы, как на ТВ, у браузера нет. Firefox и старые Chrome m3u8
 * в <video> не играют — у них, как раньше, hls.js через прокси сервера.
 */
function rutubeTvApp() {
    return !!(window.AppState && (AppState.tizenApp || AppState.platform === 'webos'));
}

var rutubeVideoDirectBroken = false;
var rutubeNativeHls = null;

/** Браузер сам играет HLS в <video> (без hls.js) */
function browserNativeHls() {
    if (rutubeNativeHls === null) {
        try {
            rutubeNativeHls = !!document.createElement('video').canPlayType('application/vnd.apple.mpegurl');
        } catch (e) { rutubeNativeHls = false; }
    }
    return rutubeNativeHls;
}

function rutubeVideoDirect() {
    return !rutubeVideoDirectBroken && !isRutubeDirect() && (rutubeTvApp() || browserNativeHls());
}

/** Чем играет прямой ролик — для «Об устройстве» */
function rutubeNativePlayerName() {
    return rutubeTvApp() ? 'плеер ТВ' : 'встроенный HLS браузера';
}
window.rutubeVideoDirect = rutubeVideoDirect;

/*
 * Как прошёл последний трейлер — для «Об устройстве» (app.js: renderDeviceInfo):
 * видео напрямую с RuTube или через сервер, каким плеером и играло ли; поиск —
 * через службу на телевизоре, напрямую (Android) или через сервер и почему
 */
var rutubeTrailerDiag = { video: '', played: false, api: '', brokenCode: null, at: '', frame: '' };

function noteRutubeApi(text) {
    rutubeTrailerDiag.api = text;
}
window.noteRutubeApi = noteRutubeApi;

// Размер кадра и блока трейлера на главной (home.js: fitTrailerBox)
function noteRutubeFrame(text) {
    rutubeTrailerDiag.frame = text;
}
window.noteRutubeFrame = noteRutubeFrame;

function rutubeTrailerDiagText() {
    var d = rutubeTrailerDiag, parts = [];
    if (!d.video && !d.api) return 'ещё не запускали';
    if (d.video) parts.push('видео: ' + d.video + (d.played ? ', играло' : ''));
    if (d.api) parts.push('поиск: ' + d.api);
    if (d.frame) parts.push(d.frame);
    if (d.brokenCode !== null) parts.push('прямое видео выключено до перезапуска (ошибка плеера, код ' + d.brokenCode + ')');
    if (d.at) parts.push('в ' + d.at);
    return parts.join(' · ');
}
window.rutubeTrailerDiagText = rutubeTrailerDiagText;

function rutubeDiagTime() {
    var t = new Date();
    return (t.getHours() < 10 ? '0' : '') + t.getHours() + ':' + (t.getMinutes() < 10 ? '0' : '') + t.getMinutes();
}

// Служба на телевизоре не ответила или не умеет rutube (приложение старое,
// служба не запущена) — не спрашиваем её до этого времени
var rutubeDeviceOffUntil = 0;
var rutubeDeviceOffWhy = '';
var RUTUBE_DEVICE_RETRY_MS = 5 * 60 * 1000;
var RUTUBE_DEVICE_TIMEOUT_MS = 12000;

function rutubeDeviceAvailable() {
    if (isRutubeDirect() || !rutubeTvApp() || Date.now() < rutubeDeviceOffUntil) return false;
    if (AppState.tizenApp) return typeof tizenServiceGet === 'function';
    return typeof lunaRequest === 'function' && typeof lunaAvailable === 'function' && lunaAvailable();
}
window.rutubeDeviceAvailable = rutubeDeviceAvailable;

/**
 * Ответ API RuTube через службу на телевизоре. Promise с данными или null —
 * тогда спрашиваем сервер. Ошибку самого RuTube (ролик удалён) служба
 * пересылает как есть, начиная текст с «RuTube»: служба тогда жива
 */
function rutubeDeviceJson(apiUrl) {
    return new Promise(function (resolve) {
        var done = false;
        var finish = function (data, serviceDown, why) {
            if (done) return;
            done = true;
            if (serviceDown) {
                rutubeDeviceOffUntil = Date.now() + RUTUBE_DEVICE_RETRY_MS;
                rutubeDeviceOffWhy = why || 'ошибка';
            }
            noteRutubeApi(data ? 'служба на ТВ' : 'сервер (служба: ' + (why || 'ошибка') + ')');
            resolve(data || null);
        };
        setTimeout(function () { finish(null, true, 'нет ответа'); }, RUTUBE_DEVICE_TIMEOUT_MS + 1000);
        try {
            if (AppState.tizenApp) {
                var port = window.TIZEN_TRACKS_PORT || 8096;
                tizenServiceGet(port, '/rutube?url=' + encodeURIComponent(apiUrl), RUTUBE_DEVICE_TIMEOUT_MS, function (err, xhr) {
                    if (err || !xhr) { finish(null, true, err || 'нет ответа'); return; }
                    var text = xhr.responseText || '';
                    if (xhr.status === 200) {
                        try { finish(JSON.parse(text), false); } catch (e) { finish(null, false, 'ответ не разобран'); }
                        return;
                    }
                    // Служба до 1.2.0 /rutube не знает: 404 «нет такого адреса»
                    var rutubeErr = text.indexOf('RuTube') !== -1;
                    finish(null, !rutubeErr, rutubeErr ? 'RuTube HTTP ' + xhr.status : 'нет /rutube — обновите TorrStream-Tizen до 1.1.5');
                });
                return;
            }
            lunaRequest('luna://com.torrstream.app.service', 'rutube', { url: apiUrl }, function (r) {
                try { finish(JSON.parse(r.data), false); } catch (e) { finish(null, false, 'ответ не разобран'); }
            }, function (r) {
                // Ipk до 1.0.6 метода rutube не знает: ошибка Luna, не RuTube
                var text = String((r && r.errorText) || '');
                var rutubeErr = text.indexOf('RuTube') === 0;
                finish(null, !rutubeErr, rutubeErr ? text : 'нет метода rutube — обновите TorrStream-webOS до 1.0.6 (' + (text || 'ошибка Luna') + ')');
            }, true);
        } catch (e) {
            finish(null, true, e.message);
        }
    });
}

/** Ответ API RuTube: напрямую, если умеем, иначе (и при сбое) — через прокси сервера */
async function rutubeApiJson(apiUrl) {
    if (rutubeDeviceAvailable()) {
        var viaDevice = await rutubeDeviceJson(apiUrl);
        if (viaDevice) return viaDevice;
    } else if (rutubeTvApp() && !isRutubeDirect()) {
        noteRutubeApi(Date.now() < rutubeDeviceOffUntil ?
            'сервер (служба: ' + rutubeDeviceOffWhy + '; снова спросим через ' + Math.ceil((rutubeDeviceOffUntil - Date.now()) / 60000) + ' мин)' :
            'сервер (службы на ТВ нет)');
    } else if (!isRutubeDirect()) {
        noteRutubeApi('сервер');
    }
    if (isRutubeDirect()) {
        var controller = new AbortController();
        var timer = setTimeout(function () { controller.abort(); }, 10000);
        try {
            // Обычный fetch, не bgFetch: перехват приложения видит запросы страницы
            var resp = await fetch(apiUrl, { signal: controller.signal });
            if (resp.ok) { noteRutubeApi('напрямую (Android)'); return await resp.json(); }
            noteRutubeApi('сервер (напрямую: HTTP ' + resp.status + ')');
        } catch (e) {
            console.warn('RuTube напрямую не ответил:', e.message);
            noteRutubeApi('сервер (напрямую: ' + (e.message || 'ошибка') + ')');
        } finally {
            clearTimeout(timer);
        }
    }
    return rutubeServerJson(apiUrl);
}

/**
 * Ответ API RuTube через прокси сервера. null — RuTube ответил, что ролика нет
 * (404, 410). Сбой — сеть, таймаут, 5xx и прочее — исключение: «не ответили» и
 * «трейлера нет» путать нельзя, второе сервер помнит сутки для всех устройств.
 */
async function rutubeServerJson(apiUrl) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 10000);
    try {
        var resp = await (window.bgFetch || fetch)('/api/rutube/proxy?url=' + encodeURIComponent(apiUrl), { signal: controller.signal });
        if (resp.ok) return await resp.json();
        if (resp.status === 404 || resp.status === 410) {
            // Отказ RuTube прокси пересылает в JSON; HTML — на сервере нет самого прокси
            await resp.json();
            return null;
        }
        throw new Error('HTTP ' + resp.status);
    } finally {
        clearTimeout(timer);
    }
}

function rutubeYear(releaseDate) {
    var m = String(releaseDate || '').match(/(19|20)\d{2}/);
    return m ? m[0] : '';
}

/**
 * Основная функция: поиск трейлера на RuTube
 * @param {string} title - название фильма
 * @param {string} originalTitle - оригинальное название
 * @param {string} releaseDate - дата релиза (используется только год)
 * @returns {Promise<{url: string, quality: object, title: string}|{failed: boolean}|null>}
 *   null — трейлера нет; {failed: true}, без url, — узнать не удалось (сбой RuTube или сети)
 */
async function fetchRutubeTrailer(title, originalTitle, releaseDate) {
    if (!title) return null;
    var year = rutubeYear(releaseDate);

    try {
        // Шаг 1: поиск и отбор. Только русское название: с годом и вторым
        // названием в запросе выдача мутнела, а настоящий трейлер уезжал вниз
        var searchData = await rutubeApiJson(rutubeSearchUrl(title));
        var picked = rutubeTrailerCandidates(searchData && searchData.results, title, originalTitle, year);
        if (!picked.length && originalTitle && originalTitle !== title) {
            searchData = await rutubeApiJson(rutubeSearchUrl(originalTitle));
            picked = rutubeTrailerCandidates(searchData && searchData.results, title, originalTitle, year);
        }
        if (!picked.length) return null;

        // Шаг 2: лучшие ролики по порядку — первый от 720p. Если все хуже,
        // берём самый чёткий из трёх
        var bestUrl = null;
        var bestQuality = null;
        var bestTitle = '';
        var failed = false;

        for (var j = 0; j < picked.length && j < 3; j++) {
            var playData;
            try {
                playData = await rutubeApiJson('https://rutube.ru/api/play/options/' + picked[j].id);
            } catch (e) {
                console.warn('❌ RuTube play/options:', e.message);
                failed = true;
                continue;
            }
            var balancerUrl = extractBalancerUrl(playData);
            if (!balancerUrl) continue;

            var quality = parseMaxQualityFromM3u8Url(balancerUrl);
            if (!quality) continue;

            if (!bestQuality || quality.pixels > bestQuality.pixels) {
                bestUrl = balancerUrl;
                bestQuality = quality;
                bestTitle = playData.title || title;
            }
            if (quality.height >= 720) {
                bestUrl = balancerUrl;
                bestQuality = quality;
                bestTitle = playData.title || title;
                break;
            }
        }

        if (!bestUrl) return failed ? { failed: true } : null;

        return { url: bestUrl, quality: bestQuality, title: bestTitle };

    } catch (e) {
        console.warn('❌ RuTube trailer error:', e.message);
        return { failed: true };
    }
}

// ==================== КЭШ ТРЕЙЛЕРОВ НА СЕРВЕРЕ ====================
//
// Поиск трейлера — запрос к поиску RuTube и до трёх play/options на сравнение
// качества. Найденный ролик сервер запоминает (routes/trailers.js) по id
// фильма TMDB, и в следующий раз — на любом устройстве — нужен один
// play/options по готовому id. Ссылку на плейлист не храним: в ней токен,
// она со временем перестаёт открываться; плейлист берём из свежего ответа.
// Сервер старше кэша отвечает 404 — тогда всё как раньше, только поиск.

var TRAILER_CACHE_URL = '/api/trailer/cache';

/** id ролика из ссылки балансировщика: bl.rutube.ru/route/<id>.m3u8 */
function rutubeVideoIdFromUrl(url) {
    var m = /\/route\/([0-9a-f]{32})\b/.exec(String(url || ''));
    return m ? m[1] : null;
}

/** Трейлер по готовому id ролика — один play/options. null — ролика нет, сбой — исключение */
async function rutubeTrailerById(videoId, title) {
    var playData = await rutubeApiJson('https://rutube.ru/api/play/options/' + videoId);
    var balancerUrl = extractBalancerUrl(playData);
    if (!balancerUrl) return null;
    return { url: balancerUrl, quality: parseMaxQualityFromM3u8Url(balancerUrl), title: (playData && playData.title) || title };
}

/**
 * Трейлер с кэшем на сервере. ref — {id, type} фильма TMDB; без него — просто
 * поиск. Ответ тот же, что у fetchRutubeTrailer: {url, quality, title} | null.
 */
async function fetchRutubeTrailerCached(ref, title, originalTitle, releaseDate) {
    var search = window.fetchRutubeTrailer || fetchRutubeTrailer;   // воркер или главный поток
    var id = ref && ref.id !== undefined && ref.id !== null ? String(ref.id) : '';
    if (!/^\d+$/.test(id)) return search(title, originalTitle, releaseDate);
    var type = ref.type === 'tv' ? 'tv' : 'movie';
    var query = '?id=' + id + '&type=' + type;

    // Сбой RuTube кэш не трогает: рабочий ролик не забываем, «не нашли» не пишем
    var failed = false;
    var cached = await safeFetch(TRAILER_CACHE_URL + query, { timeout: 4000 });
    if (cached && cached.cached) {
        if (!cached.videoId) return null;           // недавно искали — не нашли
        // Запись могла остаться от старого отбора, бравшего обзоры и чужие фильмы.
        // Такую не показываем: ниже найдётся настоящий трейлер и заменит её
        if (rutubeTrailerScore({ title: cached.title }, title, originalTitle, rutubeYear(releaseDate)) >= 0) {
            try {
                var hit = await rutubeTrailerById(cached.videoId, cached.title || title);
                if (hit) return hit;
                // Ролик удалили или скрыли — забываем и ищем заново
                (window.bgFetch || fetch)(TRAILER_CACHE_URL + query, { method: 'DELETE' })['catch'](function () { });
            } catch (e) {
                console.warn('❌ RuTube play/options:', e.message);
                failed = true;
            }
        }
    }

    var found = await search(title, originalTitle, releaseDate);
    if (found && !found.url) {
        failed = failed || !!found.failed;
        found = null;
    }
    // Кэш на сервере есть (ответ пришёл) — записываем и находку, и «не нашли»
    if (cached) {
        var videoId = found ? rutubeVideoIdFromUrl(found.url) : null;
        if (videoId || (!found && !failed)) {
            (window.bgFetch || fetch)(TRAILER_CACHE_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: id, type: type, videoId: videoId, title: found ? (found.title || title) : null })
            })['catch'](function () { });
        }
    }
    return found;
}
window.fetchRutubeTrailerCached = fetchRutubeTrailerCached;

function wrapRutubeHls(url) {
    if (!url) return url;
    // Уже обёрнут — не оборачиваем повторно
    if (url.indexOf('/api/rutube/hls/proxy') === 0) return url;
    var direct = isRutubeDirect() || rutubeVideoDirect();
    rutubeTrailerDiag.video = (direct ? (isRutubeDirect() ? 'напрямую (перехват Android)' : 'напрямую') : 'через сервер') +
        ' · ' + (trailerUsesHlsJs() ? 'hls.js' : rutubeNativePlayerName());
    rutubeTrailerDiag.played = false;
    rutubeTrailerDiag.frame = '';
    rutubeTrailerDiag.at = rutubeDiagTime();
    return direct ? url : '/api/rutube/hls/proxy?u=' + encodeURIComponent(url);
}

/**
 * src трейлера для <video> без hls.js. В прямом режиме приложений на ТВ
 * (rutubeVideoDirect) ошибка до первого кадра выключает его до перезапуска,
 * а этот же ролик сразу идёт через прокси сервера тем же плеером телевизора —
 * так играли трейлеры старые webOS и Tizen. На время перехода у элемента
 * _trailerRetrying = true: обработчики ошибки рядом (home.js) его пропускают.
 */
function setTrailerVideoSrc(video, url) {
    var direct = rutubeVideoDirect();
    var src = wrapRutubeHls(url);
    video.src = src;
    var markPlayed = function () {
        video.removeEventListener('playing', markPlayed);
        if (video.getAttribute('src') && video.parentNode) rutubeTrailerDiag.played = true;
    };
    video.addEventListener('playing', markPlayed);
    if (!direct) return;
    var onPlaying = function () { cleanup(); };
    var onError = function () {
        cleanup();
        // Трейлер уже сняли (src убран, элемент вынут из разметки) — не сбой
        if (!video.parentNode || video.getAttribute('src') !== src) return;
        rutubeVideoDirectBroken = true;
        var code = video.error ? video.error.code : '?';
        console.warn('Трейлер с RuTube напрямую не пошёл (код ' + code + ') — дальше через сервер');
        video._trailerRetrying = true;
        video.src = wrapRutubeHls(url);
        rutubeTrailerDiag.video = 'напрямую не пошло (код ' + code + ') → через сервер · ' + rutubeNativePlayerName();
        rutubeTrailerDiag.brokenCode = code;
        var p = video.play();
        if (p && p['catch']) p['catch'](function () { });
    };
    var cleanup = function () {
        video.removeEventListener('playing', onPlaying);
        video.removeEventListener('error', onError);
    };
    video.addEventListener('playing', onPlaying);
    video.addEventListener('error', onError);
}
window.setTrailerVideoSrc = setTrailerVideoSrc;

/**
 * Трейлер через hls.js (MSE) или встроенным HLS браузера. webOS 4 (Chrome 53,
 * LEGACY_JS в index.html) поток из MSE не показывает: в эмуляторе — ошибка
 * декодирования, на ТВ — звук без картинки. Тот же m3u8 в video.src играет
 * медиаконвейер webOS — с картинкой. Samsung Tizen 5.5 (Chrome 69) — то же
 * самое: из MSE звук есть, картинки нет, поэтому старым Tizen (до 7, движок
 * до Chrome 94) m3u8 тоже отдаём плееру телевизора. Tizen 7+ про такое пока
 * не сообщали — у них hls.js, как у прочих. Новые webOS и прочие — как раньше.
 * Приложения на ТВ и браузеры со встроенным HLS берут ролик с RuTube напрямую
 * (rutubeVideoDirect) — тоже без hls.js: без заголовка CORS он ответа RuTube
 * не получит, а <video> его не проверяет.
 */
function trailerUsesHlsJs() {
    if (rutubeVideoDirect()) return false;
    if (!(window.Hls && Hls.isSupported())) return false;
    if (window.LEGACY_JS && (window.PalmSystem || window.webOSSystem)) return false;
    if (AppState.tizenLegacy) return false;
    return true;
}
window.trailerUsesHlsJs = trailerUsesHlsJs;

// ==================== TMDB КЭШ ====================

var TMDB_CACHE_CONFIG = {
    ttl: CATALOG_CONSTANTS.CACHE_TTL_MS,
    maxSize: CATALOG_CONSTANTS.TMDB_MAX_CACHE_SIZE,
    cleanupInterval: CATALOG_CONSTANTS.TMDB_CLEANUP_INTERVAL_MS,
    enabled: true
};

var tmdbCache = new LRUTTLCache(
    TMDB_CACHE_CONFIG.maxSize,
    TMDB_CACHE_CONFIG.ttl
);

function getTmdbCacheKey(endpoint, params) {
    var keys = Object.keys(params).sort();
    var sorted = {};
    for (var i = 0; i < keys.length; i++) sorted[keys[i]] = params[keys[i]];
    return endpoint + ':' + JSON.stringify(sorted);
}

function getFromTmdbCache(endpoint, params) {
    if (!TMDB_CACHE_CONFIG.enabled || !tmdbCache) return null;

    var key = getTmdbCacheKey(endpoint, params);
    var cached = tmdbCache.get(key);

    if (!cached) return null;

    return cached.data !== undefined ? cached.data : null;
}

function saveToTmdbCache(endpoint, params, data) {
    if (!TMDB_CACHE_CONFIG.enabled || !tmdbCache) return;

    var key = getTmdbCacheKey(endpoint, params);

    tmdbCache.set(key, {
        data: data,
        timestamp: Date.now()
    });
}

function cleanOldTmdbCache() {
    if (!tmdbCache) return;

    tmdbCache.cleanExpired();
    tmdbCache.trimToMax();
}

function clearTmdbCache() {
    if (tmdbCache) tmdbCache.clear();
}

function getTmdbCacheStats() {
    var now = Date.now();
    var valid = 0;
    var expired = 0;
    var size = 0;

    if (!tmdbCache) {
        return {
            totalEntries: 0,
            validEntries: 0,
            expiredEntries: 0,
            totalSizeMB: '0.00',
            maxSize: TMDB_CACHE_CONFIG.maxSize,
            ttlHours: TMDB_CACHE_CONFIG.ttl / 3600000,
            enabled: TMDB_CACHE_CONFIG.enabled
        };
    }

    tmdbCache.forEach(function (cached, key, entry) {
        try {
            size += JSON.stringify(cached.data).length;
        } catch (e) {
            // если данные не сериализуются — просто пропускаем размер
        }

        var ts = (cached && cached.timestamp)
            ? cached.timestamp
            : entry.timestamp;

        if (now - ts < TMDB_CACHE_CONFIG.ttl) {
            valid++;
        } else {
            expired++;
        }
    }, true);

    return {
        totalEntries: valid + expired,
        validEntries: valid,
        expiredEntries: expired,
        totalSizeMB: (size / 1048576).toFixed(2),
        maxSize: TMDB_CACHE_CONFIG.maxSize,
        ttlHours: TMDB_CACHE_CONFIG.ttl / 3600000,
        enabled: TMDB_CACHE_CONFIG.enabled
    };
}

// ==================== СОСТОЯНИЕ КАТАЛОГА ====================
var catalogState = {
    currentCatalog: null, items: [], totalItems: 0, loading: false, loadingMore: false,
    selectedCatalog: null, lastSelectedIndex: 0, lastSelectedId: null, abortController: null,
    currentPage: 0, itemsPerPage: CATALOG_CONSTANTS.ITEMS_PER_PAGE, hasMore: true,
    isLoadingMore: false, loadedItemIds: {}, loadedPostersCount: 0,
    postersPerBatch: CATALOG_CONSTANTS.POSTER_BATCH_SIZE, isPosterLoading: false,
    posterLoadQueue: [], posterObserver: null, loadMoreObserver: null,
    // Постеры, дождавшиеся конца перехода на другую строку (см. deferPosterUntilScrollEnds)
    posterDeferred: [], posterDeferredRaf: 0,
    // Очередь загрузки пережидает возобновившееся движение (schedulePosterBatchRetry)
    posterBatchTimer: null,
    cardElements: {},
    posterCache: new LRUCache(CATALOG_CONSTANTS.MAX_POSTER_CACHE),
    maxPosterCacheSize: CATALOG_CONSTANTS.MAX_POSTER_CACHE,
    rowPosterObserver: null,
    rowPosterQueue: [],
    rowPosterQueueTimer: null,      // отложенный прогон очереди (ждём конца навигации)
    activeRowPosterLoads: 0,
    // Постер карточки под фокусом: ждёт конца твина карусели (ensureRowPosterNow)
    focusPosterCard: null,
    focusPosterTimer: null,
    // Ряд, чьи постеры уже поставлены в очередь целиком (queueFocusedRowPosters)
    rowPostersQueuedFor: null,
    // Оконная видимость (см. initRowVisibilityWindow / initGridVisibilityWindow)
    rowVisibilityObserver: null,
    gridVisibilityObserver: null,
    gridVisCols: 0,             // колонки, по которым наблюдатель выбрал первые карточки строк
    // Чанковая виртуализация сетки категории (см. блок перед renderCatalogGrid)
    chunks: [],
    chunkSize: 0,
    chunkCols: 0,
    chunkObserver: null,
    chunkTrimTimer: null,
    // Высота строки сетки вместе с бордерами, замеренная по отрисованным
    // карточкам (measureCatalogCardHeight). Ею считаются высота распорки и шаг
    // её ужимания — см. dehydrateChunk.
    rowBoxH: 0
};

// catalogCache удалён: единственным его читателем был loadCatalog ниже, а он
// целиком переопределён в catalog-idb-patch.js. Полные каталоги теперь живут
// в IndexedDB (catalog-worker.js), кэш в куче был только записью в мусор.

// ==================== ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ ====================
function abortCatalogRequests() {
    if (catalogState.abortController) { catalogState.abortController.abort(); catalogState.abortController = null; }
    if (catalogState.posterObserver) { catalogState.posterObserver.disconnect(); catalogState.posterObserver = null; }
    if (catalogState.loadMoreObserver) { catalogState.loadMoreObserver.disconnect(); catalogState.loadMoreObserver = null; }
    if (catalogState.rowPosterObserver) { catalogState.rowPosterObserver.disconnect(); catalogState.rowPosterObserver = null; }
    if (catalogState.chunkObserver) { catalogState.chunkObserver.disconnect(); catalogState.chunkObserver = null; }
    unwatchCatalogCardHeight();
    resetDeferredPosters();
}

function getRatingColor(r) {
    return r >= 8 ? '#4caf50' : r >= 6 ? '#ffc107' : r >= 4 ? '#ff9800' : '#f44336';
}

function escapeHtml(s) {
    return s ? String(s).replace(/[&<>]/g, function (m) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[m]); }) : '';
}

function formatDuration(sec) {
    if (!sec) return '';
    var m = Math.floor(sec / 60), s = Math.floor(sec % 60);
    return m + ':' + (s < 10 ? '0' : '') + s;
}

/**
 * Универсальная обёртка для fetch с таймаутом и обработкой ошибок
 */
async function safeFetch(url, options, fallback) {
    options = options || {};
    var timeout = options.timeout || CATALOG_CONSTANTS.FETCH_TIMEOUT_MS;
    var controller = new AbortController();
    var timeoutId = setTimeout(function () { controller.abort(); }, timeout);
    try {
        // Через фоновый поток (BgFetch в poster-prefetch.js): история, детали,
        // подборки — запрос и разбор JSON в воркере. timeout — не опция fetch
        var init = Object.assign({ signal: controller.signal }, options);
        delete init.timeout;
        var resp = await (window.bgFetch ? window.bgFetch(url, init) : fetch(url, init));
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        return await resp.json();
    } catch (e) {
        if (e.name === 'AbortError') {
            console.warn('⏱️ Fetch timeout:', url);
        } else {
            console.warn('❌ Fetch error:', url, e.message);
        }
        return fallback !== undefined ? fallback : null;
    } finally {
        clearTimeout(timeoutId);
    }
}

async function fetchJsonWithTimeout(url, timeout, options) {
    options = options || {};
    options.timeout = timeout || CATALOG_CONSTANTS.FETCH_TIMEOUT_MS;
    return safeFetch(url, options, null);
}

// ==================== TMDB ФУНКЦИИ ====================
async function fetchCatalogActors(item) {
    var id = item && item.id, type = (item && item.media_type) || 'movie';
    if (!id) return [];
    var p = { id: id, type: type };
    var cached = getFromTmdbCache('actors', p);
    if (cached !== null) return cached;
    try {
        // Через fetchTmdbDetails, а не своим safeFetch: там дедупликация
        // висящих запросов, и параллельный fetchCatalogItemDetails уже тянет
        // ровно этот ответ — второй такой же запрос был чистой потерей времени
        var data = await fetchTmdbDetails({ id: id, media_type: type });
        var actors = [];
        if (data && data.cast && Array.isArray(data.cast)) {
            var limit = Math.min(CATALOG_CONSTANTS.MAX_ACTORS, data.cast.length);
            for (var i = 0; i < limit; i++) {
                var a = data.cast[i];
                actors.push({ id: a.id, name: a.name, character: a.character, profilePath: a.profile_path, order: a.order });
            }
        }
        saveToTmdbCache('actors', p, actors);
        return actors;
    } catch (e) {
        console.warn('Actors fetch error:', e);
        return [];
    }
}

/* Запросы /api/tmdb/details, уже висящие в сети, по ключу «id_тип».
 *
 * Открытие карточки стартует fetchCatalogItemDetails и fetchCatalogActors
 * одновременно, и обе шли за одним и тем же ответом: кэш на момент старта пуст
 * у обеих. Получалось два одинаковых запроса к прокси, а тот тянет с TMDB
 * тяжёлый ответ с append_to_response=credits,videos,images,similar,
 * recommendations. На канале телевизора они мешали друг другу, и открытие
 * рекомендации ощутимо ждало.
 *
 * Теперь второй вызов подхватывает промис первого. */
var tmdbDetailsInFlight = {};

async function fetchTmdbDetails(item) {
    var id = item && item.id, type = (item && item.media_type) || 'movie';
    if (!id) return null;
    var p = { id: id, type: type };
    var cached = getFromTmdbCache('details', p);
    if (cached !== null) return cached;

    var flightKey = id + '_' + type;
    if (tmdbDetailsInFlight[flightKey]) return tmdbDetailsInFlight[flightKey];

    var pending = _fetchTmdbDetailsNow(id, type, p);
    tmdbDetailsInFlight[flightKey] = pending;
    try {
        return await pending;
    } finally {
        delete tmdbDetailsInFlight[flightKey];
    }
}

async function _fetchTmdbDetailsNow(id, type, p) {
    var urls = [
        '/api/tmdb/details?id=' + encodeURIComponent(id) + '&type=' + encodeURIComponent(type),
        '/api/tmdb/item?id=' + encodeURIComponent(id) + '&type=' + encodeURIComponent(type)
    ];
    for (var i = 0; i < urls.length; i++) {
        var d = await safeFetch(urls[i]);
        if (d && (d.id || d.overview || d.videos || d.backdrops)) {
            saveToTmdbCache('details', p, d);
            return d;
        }
    }
    return null;
}

function mergeCatalogDetails(base) {
    var m = {};
    for (var k in base) if (base.hasOwnProperty(k)) m[k] = base[k];
    for (var i = 1; i < arguments.length; i++) {
        var src = arguments[i];
        if (!src || typeof src !== 'object') continue;
        for (var k in src) {
            if (!src.hasOwnProperty(k)) continue;
            var v = src[k];
            if (v === null || v === undefined) continue;
            if (Array.isArray(v)) { if (!Array.isArray(m[k]) || m[k].length === 0) m[k] = v.slice(); continue; }
            if (typeof v === 'string') { if (!m[k] || !String(m[k]).trim()) m[k] = v; continue; }
            if (typeof v === 'number') { if (!m[k]) m[k] = v; continue; }
            if (typeof v === 'object') {
                if (!m[k]) m[k] = {};
                for (var sk in v) if (v.hasOwnProperty(sk)) m[k][sk] = v[sk];
            }
        }
    }
    return m;
}

async function fetchCatalogItemDetails(item) {
    var p = { id: item && item.id, media_type: (item && item.media_type) || 'movie', title: getCatalogItemTitle(item) };
    var c = getFromTmdbCache('itemDetails', p);
    if (c !== null) return c;
    var tmdb = await fetchTmdbDetails(item);
    var merged = mergeCatalogDetails(item, tmdb);
    saveToTmdbCache('itemDetails', p, merged);
    return merged;
}

function getCatalogItemTitle(item) {
    return (item && item.torrent && item.torrent[0] ? item.torrent[0].name : null) ||
        (item && (item.title || item.name)) || 'Без названия';
}

function getCatalogItemYear(item) {
    var r = (item && (item.release_date || item.first_air_date || item.year || item.released)) || '';
    var m = String(r).match(/(19|20)\d{2}/);
    return m ? m[0] : null;
}

function getGenreNames(item, type) {
    type = type || 'movie';
    var names = [];
    if (item && Array.isArray(item.genres)) {
        for (var i = 0; i < item.genres.length; i++) {
            if (item.genres[i]) names.push(typeof item.genres[i] === 'string' ? item.genres[i] : item.genres[i].name);
        }
    }
    if (!names.length && item && Array.isArray(item.genre_ids)) {
        var map = TMDB_GENRES[type] || TMDB_GENRES.movie;
        for (var j = 0; j < item.genre_ids.length; j++) {
            if (map[item.genre_ids[j]]) names.push(map[item.genre_ids[j]]);
        }
    }
    var res = [];
    for (var k = 0; k < names.length; k++) if (names[k]) res.push(names[k]);
    return res;
}

function getCatalogRating(item) {
    var v = Number(item && item.vote_average);
    return Number.isFinite(v) && v > 0 ? (Math.round(v * 10) / 10).toFixed(1) : '';
}

function getNormalizedCatalogGenres(src) {
    if (!src) return [];
    var list = [], mt = (src.media_type || ((src.types && src.types.indexOf('tv') !== -1) ? 'tv' : 'movie')) === 'tv' ? 'tv' : 'movie';
    var map = TMDB_GENRES[mt] || TMDB_GENRES.movie;
    if (Array.isArray(src.genres)) for (var i = 0; i < src.genres.length; i++) { var g = src.genres[i]; if (g) list.push(String(g.name || g).trim()); }
    if (Array.isArray(src.genre_ids)) for (var j = 0; j < src.genre_ids.length; j++) { var id = src.genre_ids[j]; if (map[id] || map[String(id)]) list.push(String(map[id] || map[String(id)]).trim()); }
    if (src.genre) list.push(String(src.genre).trim());
    if (src.genre_name) list.push(String(src.genre_name).trim());
    var u = [];
    for (var k = 0; k < list.length; k++) if (list[k] && u.indexOf(list[k]) === -1) u.push(list[k]);
    return u;
}

// Страны по коду ISO 3166-1. TMDB отдаёт их названия по-английски даже при
// language=ru-RU, а Intl.DisplayNames появился только в Chrome 81 (на ТВ —
// Chrome 66), поэтому словарь. Чего в нём нет — остаётся английское название.
var COUNTRY_NAMES_RU = {
    US: 'США', GB: 'Великобритания', RU: 'Россия', SU: 'СССР', UA: 'Украина', BY: 'Беларусь',
    KZ: 'Казахстан', FR: 'Франция', DE: 'Германия', IT: 'Италия', ES: 'Испания', PT: 'Португалия',
    NL: 'Нидерланды', BE: 'Бельгия', CH: 'Швейцария', AT: 'Австрия', SE: 'Швеция', NO: 'Норвегия',
    DK: 'Дания', FI: 'Финляндия', IS: 'Исландия', IE: 'Ирландия', PL: 'Польша', CZ: 'Чехия',
    SK: 'Словакия', HU: 'Венгрия', RO: 'Румыния', BG: 'Болгария', GR: 'Греция', TR: 'Турция',
    IL: 'Израиль', IN: 'Индия', CN: 'Китай', HK: 'Гонконг', TW: 'Тайвань', JP: 'Япония',
    KR: 'Южная Корея', TH: 'Таиланд', ID: 'Индонезия', PH: 'Филиппины', VN: 'Вьетнам',
    MY: 'Малайзия', SG: 'Сингапур', AU: 'Австралия', NZ: 'Новая Зеландия', CA: 'Канада',
    MX: 'Мексика', BR: 'Бразилия', AR: 'Аргентина', CL: 'Чили', CO: 'Колумбия', PE: 'Перу',
    ZA: 'ЮАР', EG: 'Египет', NG: 'Нигерия', MA: 'Марокко', IR: 'Иран', AE: 'ОАЭ',
    SA: 'Саудовская Аравия', LT: 'Литва', LV: 'Латвия', EE: 'Эстония', GE: 'Грузия',
    AM: 'Армения', AZ: 'Азербайджан', UZ: 'Узбекистан', RS: 'Сербия', HR: 'Хорватия',
    SI: 'Словения', BA: 'Босния и Герцеговина', LU: 'Люксембург', MT: 'Мальта', CY: 'Кипр',
    XC: 'Чехословакия', YU: 'Югославия', DD: 'ГДР', XG: 'ГДР'
};

/**
 * Страны фильма по-русски, не больше limit. Сначала страна происхождения
 * (origin_country — у «Бойцовского клуба» это США), затем остальные страны
 * производства: в production_countries порядок алфавитный, и иначе первой
 * шла бы Германия.
 */
function getCatalogCountries(src, limit) {
    if (!src) return [];
    var codes = [], names = {};
    var oc = src.origin_country;
    if (Array.isArray(oc)) for (var i = 0; i < oc.length; i++) if (oc[i]) codes.push(String(oc[i]).toUpperCase());
    var pc = src.production_countries;
    if (Array.isArray(pc)) for (var j = 0; j < pc.length; j++) {
        var c = pc[j];
        if (!c || !c.iso_3166_1) continue;
        var code = String(c.iso_3166_1).toUpperCase();
        codes.push(code);
        if (c.name) names[code] = c.name;
    }
    var out = [], seen = {};
    for (var k = 0; k < codes.length && out.length < (limit || 2); k++) {
        if (seen[codes[k]]) continue;
        seen[codes[k]] = 1;
        var name = COUNTRY_NAMES_RU[codes[k]] || names[codes[k]];
        if (name) out.push(name);
    }
    return out;
}

window.getCatalogCountries = getCatalogCountries;

function getSafeCatalogRating(s) {
    var r = Number((s && s.vote_average) || (s && s.rating) || (s && s.tmdb_rating));
    return Number.isFinite(r) && r > 0 && r <= 10 ? Math.round(r * 10) / 10 : null;
}

function getCatalogItemSubtitle(item, details) {
    var s = details || item || {};
    var year = getCatalogItemYear(s), type = ((item && item.media_type) || 'movie') === 'tv' ? 'Сериал' : 'Фильм';
    var genres = getNormalizedCatalogGenres(s), safe = getSafeCatalogRating(s);
    var parts = [];
    if (type) parts.push(type);
    if (year) parts.push(year);
    if (safe) parts.push(safe);
    if (genres[0]) parts.push(genres[0]);
    var countries = getCatalogCountries(s, 2);
    if (countries.length) parts.push(countries.join(', '));
    var txt = parts.join(' • ');
    var el = getEl('detail-subtitle');
    if (el) { el.textContent = txt; el.style.display = 'block'; }
    return txt;
}

async function fetchCatalogItemMeta(item, mediaType) {
    mediaType = mediaType || 'movie';
    var title = getCatalogItemTitle(item), year = getCatalogItemYear(item);
    var p = { title: title, year: year, mediaType: mediaType, tmdbId: item && item.id };
    var c = getFromTmdbCache('itemMeta', p);
    if (c !== null) return c;
    var best = {};
    for (var k in item) if (item.hasOwnProperty(k)) best[k] = item[k];
    var url = '/api/tmdb/search?query=' + encodeURIComponent(title) + '&type=' + mediaType + (year ? '&year=' + year : '');
    var d = await safeFetch(url);
    if (d && Array.isArray(d.results) && d.results.length) {
        for (var i = 0; i < d.results.length; i++) {
            if (String(d.results[i].id) === String(item && item.id)) { best = d.results[i]; break; }
        }
        if (!best.id) best = d.results[0];
    }
    var meta = {
        raw: best,
        overview: (best && best.overview) || (item && item.overview) || '',
        posterPath: (best && best.poster_path) || (item && item.poster_path) || null,
        backdropPath: (best && best.backdrop_path) || (item && item.backdrop_path) || null,
        rating: getCatalogRating(best || item),
        genres: getGenreNames(best || item, mediaType),
        year: getCatalogItemYear(best || item) || year
    };
    saveToTmdbCache('itemMeta', p, meta);
    return meta;
}

// ==================== ЗАГРУЗКА КАТАЛОГА ====================
async function loadCatalog(key) {
    // Фильмография актёра — не серверный каталог, в CATALOG_CONFIG её нет.
    // Сюда приходит возврат из карточки фильма, открытой из этой же сетки
    // (restoreFocusAfterNavigation в app.js), поэтому пересобираем по
    // запомненному актёру.
    if (key === 'person') {
        if (!catalogState.person) return;
        return loadPersonCatalog(catalogState.person.id, catalogState.person.name);
    }
    // Подборка расширения (ряд «Студии» и т. п.) — возврат из карточки фильма
    if (key === 'extlist') {
        if (!catalogState.extList) return;
        if (catalogState.currentCatalog === 'extlist' && catalogState.items.length > 0 &&
            getCatalogGridEl() && getCatalogGridEl().querySelector('.torrent-card.catalog-card')) {
            showCatalogGridView();
            return;
        }
        return showExtListCatalog();
    }
    if (!CATALOG_CONFIG[key]) return;
    AppState.openInRow = false;

    if (catalogState.currentCatalog === key &&
        catalogState.items.length > 0 &&
        getCatalogGridEl() &&
        getCatalogGridEl().querySelector('.torrent-card.catalog-card')) {
        showCatalogGridView();
        return;
    }

    AppState.backCurrentCatalog = key;
    abortCatalogRequests();
    catalogState.abortController = new AbortController();
    var config = CATALOG_CONFIG[key];
    catalogState.currentCatalog = key;
    catalogState.cardElements = {};
    catalogState.items = []; catalogState.totalItems = 0; catalogState.currentPage = 0;
    catalogState.hasMore = true; catalogState.isLoadingMore = false; catalogState.loadedItemIds = {};
    catalogState.loadedPostersCount = 0; catalogState.posterLoadQueue = [];
    // Keep the bounded LRU across catalog switches so cached w342 poster URLs
    // can be rendered immediately without another Worker or IndexedDB lookup.
    AppState.mediaType = config.mediaType;
    showCatalogLoading('Загрузка ' + config.name + '...');
    await loadMoreCatalogItems(true);
    catalogState.abortController = null;
}

async function loadHistoryCatalog() {
    abortCatalogRequests();
    AppState.openInRow = false;
    catalogState.currentCatalog = 'history';
    catalogState.cardElements = {};
    catalogState.items = []; catalogState.totalItems = 0; catalogState.currentPage = 0;
    catalogState.hasMore = false; catalogState.isLoadingMore = false; catalogState.loadedItemIds = {};
    catalogState.loadedPostersCount = 0; catalogState.posterLoadQueue = [];
    AppState.mediaType = 'history';
    showCatalogLoading('Загрузка истории просмотра...');
    try {
        var data = await safeFetch(withClientId(SERVER_URL + '/api/history'));
        if (data && data.success && data.history && data.history.length > 0) {
            catalogState.items = data.history.map(function (item, idx) {
                var pp = item.posterPath;
                if (pp && pp.indexOf('http') !== 0) pp = (pp.indexOf('/') === 0 ? pp : '/' + pp);
                return {
                    id: item.tmdbId, title: item.title, name: item.title, media_type: item.mediaType,
                    poster_path: pp, vote_average: null, overview: null,
                    release_date: item.watchedAt ? item.watchedAt.split('T')[0] : null,
                    watchedAt: item.watchedAt, timestamp: item.timestamp,
                    isHistoryItem: true, historyIndex: idx, resume: item.resume || null
                };
            }).sort(function (a, b) { return b.timestamp - a.timestamp; });
            catalogState.totalItems = catalogState.items.length;
            renderCatalogGrid();
        } else {
            showEmptyHistory();
        }
    } catch (e) {
        console.error('History load error:', e);
        showCatalogError('Не удалось загрузить историю просмотра');
    }
    hideCatalogLoading();
    catalogState.abortController = null;
}


/* ==================== ИЗБРАННОЕ ==================== */

/** Перерисовать звёздочку под текущее состояние */
function syncFavoriteButton(item) {
    var btn = getEl('catalog-favorite-btn');
    if (!btn) return;

    if (!item || item.id === undefined || item.id === null || !window.FavoritesDB) {
        btn.classList.add('hidden');
        return;
    }

    var active = FavoritesDB.has(item.id, item.media_type || 'movie');
    var icon = btn.querySelector('.favorite-btn-icon');
    // Пустая звезда — та же ★ контуром (styles.css). ☆ нет в наших шрифтах, и
    // поиск запасного системного стоил рывка при первом открытии карточки
    if (icon) icon.textContent = '★';
    btn.classList.toggle('is-favorite', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.classList.remove('hidden');
    btn.style.removeProperty('display');
}

/**
 * Кнопка «Избранное» в карточке каталога.
 *
 * Состояние читается синхронно из индекса FavoritesDB — иначе звезда успевала
 * бы моргнуть пустой на уже открытой карточке. Запись асинхронная, но кнопку
 * перерисовываем сразу по возвращённому состоянию.
 */
function setupFavoriteButton(item) {
    var btn = getEl('catalog-favorite-btn');
    if (!btn) return;

    if (!item || item.id === undefined || item.id === null || !window.FavoritesDB) {
        btn.classList.add('hidden');
        return;
    }

    // Индекс мог не успеть загрузиться к первой карточке — перерисуем, когда придёт
    FavoritesDB.ready().then(function () { syncFavoriteButton(item); });
    syncFavoriteButton(item);

    // onclick, а не addEventListener: пересобирается на каждую карточку,
    // накопления обработчиков от прошлых фильмов быть не должно
    btn.onclick = function () {
        // Название и год берём резолверами, а не полем item.title: у элементов
        // серверного каталога его нет вовсе — заголовок лежит в torrent[0].name
        // либо приходит из TMDB. Без этого в избранном оказывались безымянные
        // карточки.
        FavoritesDB.toggle(buildFavoriteRecord(item)).then(function () {
            syncFavoriteButton(item);
            // Ряд «Избранное» на экране каталога устарел
            invalidateFavoritesRow();
        });
    };
}

/**
 * Ряд «Избранное» собран из данных, которые только что изменились.
 *
 * Ряды каталога переиспользуются (showCatalogList без force берёт готовый DOM),
 * поэтому просто пометим: при следующем показе список пересобрать.
 */
function invalidateFavoritesRow() {
    if (window.catalogRowsData) delete window.catalogRowsData.favorites;
    catalogState.favoritesRowStale = true;
    // Карточку открыли из сетки «Избранное» — её тоже перечитать на возврате
    // (reloadFavoritesGrid): без этого снятый с избранного фильм оставался в ней
    if (catalogState.currentCatalog === 'favorites') catalogState.favoritesGridStale = true;
}

/**
 * Возврат из карточки в сетку «Избранное», где за это время сняли звёздочку
 * (зовёт restoreFocusAfterNavigation, app.js). Перечитываем сетку и ставим
 * фокус на соседнюю с открытой карточку. Избранное опустело — уходим к рядам:
 * в пустой сетке фокусу встать некуда, раньше он там и терялся.
 */
function reloadFavoritesGrid() {
    var idx = catalogState.lastSelectedIndex || 0;
    return loadFavoritesCatalog().then(function () {
        if (!catalogState.items.length) { backToCatalogList(); return; }
        var target = Math.min(idx, catalogState.items.length - 1);
        catalogState.lastSelectedIndex = target;
        setTimeout(function () {
            var g = getCatalogGridEl();
            var card = g && g.querySelector('[data-catalog-index="' + target + '"]');
            if (card) focusEl(card);
            else if (typeof window.ensureCatalogFocus === 'function') window.ensureCatalogFocus(true);
        }, 120);
    });
}
window.reloadFavoritesGrid = reloadFavoritesGrid;

/**
 * Запись для избранного из элемента каталога.
 *
 * Заголовок собираем getCatalogItemTitle: у элементов серверного каталога поля
 * title нет вовсе — оно либо в torrent[0].name, либо приходит из TMDB и оседает
 * в AppState.currentDetailItem. Без этого в избранное попадали безымянные
 * карточки. Постер берём уже известный, чтобы ряд избранного не ждал
 * повторного запроса.
 */
function buildFavoriteRecord(item) {
    var title = getCatalogItemTitle(item);
    if (title === 'Без названия') {
        var cur = AppState.currentDetailItem;
        if (cur && cur.id === item.id) title = cur.title || cur.name || title;
    }

    return {
        id: item.id,
        media_type: item.media_type || 'movie',
        title: title,
        name: title,
        poster_path: getCatalogKnownPosterUrl(item, item.poster_path) || item.poster_path || null,
        vote_average: (typeof item.vote_average === 'number') ? item.vote_average : null,
        release_date: item.release_date || item.first_air_date || null
    };
}

/**
 * window.catalogRows заново из DOM.
 *
 * createCatalogRow всегда дописывает ряд в КОНЕЦ массива, а точечная замена
 * ставит его на прежнее место в разметке — порядок разъехался бы. Собираем
 * список по документу: он и есть источник истины для порядка рядов.
 */
function syncCatalogRowsFromDom() {
    var rows = document.querySelectorAll('#catalog-rows .catalog-row');
    window.catalogRows = [];
    for (var i = 0; i < rows.length; i++) {
        var cards = rows[i].querySelectorAll('.catalog-row-card');
        var arr = [];
        for (var j = 0; j < cards.length; j++) arr.push(cards[j]);
        if (arr.length) window.catalogRows.push(arr);
    }
}

/**
 * Перерисовать ТОЛЬКО ряд «Избранное», если он устарел.
 *
 * Звёздочку в карточке можно нажимать много раз подряд, и перестраивать ряд на
 * каждое нажатие — лишняя работа на телевизоре. Поэтому клик лишь помечает
 * ряд устаревшим (invalidateFavoritesRow), а собственно перерисовка происходит
 * здесь — один раз, на возврате к рядам каталога.
 *
 * Полная пересборка всех рядов (showCatalogList с force) для этого не годится:
 * она заново тянет по десять элементов на каждую из восьми категорий.
 */
function refreshFavoritesRow() {
    if (!catalogState.favoritesRowStale) return Promise.resolve(false);
    catalogState.favoritesRowStale = false;

    var container = getCatalogRowsEl();
    if (!container) return Promise.resolve(false);

    // Весь список, а не десяток: «Всего: N» на «Показать все» берётся из
    // catalogRowTotals, и без пересчёта там оставалось прежнее число
    return loadFavoritesItems(0).then(function (all) {
        if (window.catalogRowTotals) window.catalogRowTotals.favorites = all.length;
        var items = all.slice(0, 10);
        var existing = container.querySelector('.catalog-row[data-catalog-key="favorites"]');

        // Избранное опустело — ряд убираем совсем, как это делает
        // прогрессивная сборка с пустыми категориями
        if (!items.length) {
            if (existing) {
                if (catalogState.rowVisibilityObserver) catalogState.rowVisibilityObserver.unobserve(existing);
                container.removeChild(existing);
            }
            if (window.catalogRowsData) delete window.catalogRowsData.favorites;
            syncCatalogRowsFromDom();
            if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
            return true;
        }

        var fresh = createCatalogRow('favorites', items);
        if (!fresh) return false;

        if (existing) {
            if (catalogState.rowVisibilityObserver) catalogState.rowVisibilityObserver.unobserve(existing);
            container.replaceChild(fresh, existing);
        } else {
            // Ряда не было (избранное было пустым). favorites — последний ключ
            // CATALOG_CONFIG, поэтому его место в конце.
            container.appendChild(fresh);
        }

        // Новый ряд надо отдать наблюдателям: постеры и оконная видимость
        if (catalogState.rowPosterObserver) {
            var cards = fresh.querySelectorAll('.catalog-row-card');
            for (var i = 0; i < cards.length; i++) {
                if (cards[i].dataset.itemIndex !== undefined) {
                    cards[i].dataset.posterStarted = '0';
                    catalogState.rowPosterObserver.observe(cards[i]);
                }
            }
        }
        observeRowVisibility(fresh);

        syncCatalogRowsFromDom();
        if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
        return true;
    }).catch(function (e) {
        console.warn('⚠️ Ряд «Избранное» не обновился:', e);
        return false;
    });
}
window.refreshFavoritesRow = refreshFavoritesRow;

/** Элементы избранного в том же виде, что и остальные карточки каталога */
function loadFavoritesItems(limit) {
    if (!window.FavoritesDB) return Promise.resolve([]);
    return FavoritesDB.list().then(function (items) {
        var out = [];
        for (var i = 0; i < items.length; i++) {
            var it = items[i];
            out.push({
                id: it.id,
                title: it.title,
                name: it.name || it.title,
                media_type: it.media_type,
                poster_path: it.poster_path,
                vote_average: it.vote_average,
                release_date: it.release_date,
                isFavoriteItem: true
            });
        }
        return (limit && out.length > limit) ? out.slice(0, limit) : out;
    });
}

function showEmptyFavorites() {
    var g = getCatalogGridEl();
    if (!g) return;
    showCatalogGridView();
    g.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:60px 20px;">' +
        '<div style="font-size:64px;margin-bottom:20px">★</div>' +
        '<div style="font-size:18px;color:#aaa;margin-bottom:10px">В избранном пусто</div>' +
        '<div style="font-size:14px;color:#666">Открой карточку фильма и нажми «Избранное»</div></div>';
}

/** Категория «Избранное» — сеткой, как история */
function loadFavoritesCatalog() {
    abortCatalogRequests();
    catalogState.currentCatalog = 'favorites';
    catalogState.favoritesGridStale = false;
    catalogState.cardElements = {};
    catalogState.items = [];
    catalogState.totalItems = 0;
    catalogState.currentPage = 0;
    catalogState.hasMore = false;
    catalogState.isLoadingMore = false;
    catalogState.loadedItemIds = {};
    catalogState.loadedPostersCount = 0;
    catalogState.posterLoadQueue = [];
    catalogState.fullItems = null;
    catalogState.fullItemsTruncated = false;
    AppState.mediaType = 'favorites';
    AppState.openInRow = false;
    AppState.backCurrentCatalog = 'favorites';
    showCatalogLoading('Загрузка избранного...');

    return loadFavoritesItems(0).then(function (items) {
        if (!items.length) { showEmptyFavorites(); return; }
        catalogState.items = items;
        catalogState.totalItems = items.length;
        for (var i = 0; i < items.length; i++) {
            if (items[i].id) catalogState.loadedItemIds[items[i].id] = true;
        }
        renderCatalogGrid();
    }).catch(function (e) {
        console.error('Ошибка загрузки избранного:', e);
        showCatalogError('Не удалось загрузить избранное');
    }).finally(function () {
        hideCatalogLoading();
    });
}
window.loadFavoritesCatalog = loadFavoritesCatalog;
window.loadFavoritesItems = loadFavoritesItems;
window.syncFavoriteButton = syncFavoriteButton;

/* ==================== ФИЛЬМОГРАФИЯ АКТЁРА ==================== */

/**
 * Категория «фильмы с этим актёром» — по нажатию на карточку в ряду
 * «В главных ролях».
 *
 * Ведёт себя как история и избранное: своя сетка, серверного каталога нет,
 * догрузки нет (сервер отдаёт готовую сотню). Ключ категории один на всех
 * актёров — 'person', а кто именно, лежит в catalogState.person: так возврат
 * из карточки фильма (restoreFocusAfterNavigation → loadCatalog) попадает
 * туда же, откуда ушёл, не разбирая ключ на части.
 *
 * «Назад» из сетки уводит в список категорий, как и из любой другой.
 */
/**
 * Переход в фильмографию — новый шаг в стеке переходов (nav.js).
 *
 * Обратный путь «фильмография → карточка, из которой ушли к актёру → её
 * сетка» стек помнит сам: запись 'grid' с актёром лежит над записью карточки,
 * а под карточкой — сетка или раздел, откуда её открыли, со снимком позиции
 * (Nav.register('grid') ниже). Разбирает его backToCatalogList.
 */
function openPersonCatalog(personId, personName) {
    if (!personId) return Promise.resolve();

    // Одно нажатие — один шаг пути. Повторный вызов для того же актёра сразу
    // следом (два обработчика на одном клике, дребезг OK) дописал бы второй шаг,
    // и «назад» вернулось бы в эту же фильмографию ещё раз
    var now = Date.now();
    var last = catalogState.lastPersonOpen;
    if (last && String(last.id) === String(personId) && now - last.at < 1000) return Promise.resolve();
    catalogState.lastPersonOpen = { id: personId, at: now };

    if (window.Nav) Nav.push('grid', { key: 'person:' + personId, label: personName || personId });
    return showPersonCatalog(personId, personName);
}

/**
 * Показ фильмографии без записи пути. Этим же путём идёт возврат в сетку из
 * открытой из неё карточки (loadCatalog('person')): шаг там уже снят, добавлять
 * его второй раз нельзя.
 */
function loadPersonCatalog(personId, personName) {
    if (!personId) return Promise.resolve();
    return showPersonCatalog(personId, personName);
}

function showPersonCatalog(personId, personName) {

    abortCatalogRequests();

    // Уходим из карточки: без этого сетка отрисуется под открытым detail-view.
    if (typeof hideCatalogDetailView === 'function') hideCatalogDetailView(true);
    // hideCatalogDetailView снимает только свой класс раскладки. Уйти сюда
    // можно и из торрентной карточки — её класс тогда остался бы на #detail-view,
    // и isTorrentDetailMode() врал бы про режим до следующего открытия.
    var dvEl = getEl('detail-view');
    if (dvEl) dvEl.classList.remove('torrent-detail-mode');
    // Открытая карточка гасит #main-container (showCatalogDetail:
    // mc.style.pointerEvents = 'none'), а возвращает его только «назад» из
    // карточки (app.js, back-from-detail). Сюда уходят мимо него, и в сетке
    // фильмографии не работали ни тап, ни мышь, ни прокрутка контейнера:
    // пульт слушает document и потому продолжал ходить по карточкам, а всё
    // указательное упиралось в pointer-events: none.
    var mcEl = getEl('main-container');
    if (mcEl) mcEl.style.pointerEvents = 'auto';
    if (typeof Animations !== 'undefined' && typeof Animations.animateDetailHide === 'function') {
        Animations.animateDetailHide(dropCatalogDetailLayout);
    } else {
        var dv = getEl('detail-view');
        if (dv) dv.style.display = 'none';
        dropCatalogDetailLayout();
    }

    // Каждая фильмография помнит свою карточку отдельно. Тот же актёр — это
    // возврат в уже открытую сетку, и объект переиспользуется вместе с
    // запомненной позицией; другой — сетка новая, фокус начинается с первой
    // карточки.
    //
    // Без этого позиция приезжала из прошлой категории: ensureFocus в control.js
    // читает localStorage.lastCatalogCardIndex, а у элементов фильмографии нет
    // num_index, поэтому число применяется как порядковый номер в списке.
    var samePerson = catalogState.person && String(catalogState.person.id) === String(personId);
    if (!samePerson) {
        catalogState.person = { id: String(personId), name: personName || '', lastIndex: 0, lastId: null };
    } else if (personName) {
        catalogState.person.name = personName;
    }
    catalogState.lastSelectedIndex = catalogState.person.lastIndex || 0;
    catalogState.lastSelectedId = catalogState.person.lastId || null;
    try {
        if (catalogState.lastSelectedIndex) {
            localStorage.setItem('lastCatalogCardIndex', String(catalogState.lastSelectedIndex));
        } else {
            localStorage.removeItem('lastCatalogCardIndex');
        }
    } catch (e) { }

    catalogState.currentCatalog = 'person';
    catalogState.cardElements = {};
    catalogState.items = [];
    catalogState.totalItems = 0;
    catalogState.currentPage = 0;
    catalogState.hasMore = false;
    catalogState.isLoadingMore = false;
    catalogState.loadedItemIds = {};
    catalogState.loadedPostersCount = 0;
    catalogState.posterLoadQueue = [];
    catalogState.fullItems = null;
    catalogState.fullItemsTruncated = false;
    // Список смешанный, тип у каждой карточки свой — общий берём нейтральным
    AppState.mediaType = 'movie';
    AppState.openInRow = false;
    AppState.backCurrentCatalog = 'person';
    // Из поиска карточка открывается поверх оверлея результатов, и он остался бы
    // висеть над сеткой. Закрываем его до смены экрана, назначив возврат в
    // каталог явно: наверху стека переходов уже фильмография, а не поиск.
    var searchOverlay = getEl('search-overlay');
    if (searchOverlay && !searchOverlay.hidden && searchOverlay.style.display !== 'none' &&
        typeof hideSearchResults === 'function') {
        hideSearchResults({ returnTo: 'catalog' });
    }

    // Карточку открывают и из каталога, и с главной, и из поиска, а сетка
    // живёт на экране каталога. Просто переставить AppState.currentScreen мало:
    // с главной #content-catalog скрыт (hidden), и сетка отрисовалась бы в
    // невидимый экран. showContentScreen пропатчен в home.js — он и прячет
    // главную, и показывает каталог, и обновляет currentScreen.
    if (typeof showContentScreen === 'function') showContentScreen('catalog');
    else AppState.currentScreen = 'catalog';

    // Трейлер баннера главной останавливаем — экран он больше не свой
    if (window.HomeScreen && typeof HomeScreen.stopTrailer === 'function') HomeScreen.stopTrailer();

    // Текущий раздел — каталог (для тех, кто ещё смотрит на inSearch).
    // Куда вернёт «назад» из карточки, открытой отсюда, знает стек переходов.
    AppState.inSearch = 'catalog';
    showCatalogLoading('Загрузка фильмографии...');

    var ref = parsePersonRef(personId);
    return safeFetch(SERVER_URL + '/api/tmdb/person/credits?id=' + encodeURIComponent(ref.id) +
        (ref.crew ? '&role=crew' : ''), { timeout: 15000 })
        .then(function (d) {
            // Сервер до 1.0.55 role не знает и отдал бы актёрские роли —
            // у режиссёра это чужой список, лучше честное «ничего»
            if (d && ref.crew && d.role !== 'crew') d = null;
            if (!d || !d.success || !d.items || !d.items.length) {
                showEmptyPerson(personName);
                return;
            }
            catalogState.items = d.items;
            catalogState.totalItems = d.items.length;
            for (var i = 0; i < d.items.length; i++) {
                if (d.items[i].id) catalogState.loadedItemIds[d.items[i].id] = true;
            }
            renderCatalogGrid();
            // Сетку собрали после смены экрана — состав фокусируемого сменился
            // целиком, кэш в control.js держится на счётчике поколений DOM
            if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
            if (typeof updateFocusableElements === 'function') updateFocusableElements();
            if (typeof window.ensureCatalogFocus === 'function') window.ensureCatalogFocus(true);
        })
        .catch(function (e) {
            console.error('Ошибка загрузки фильмографии:', e);
            showCatalogError('Не удалось загрузить фильмографию');
        })
        .finally(function () {
            hideCatalogLoading();
        });
}

/**
 * Персона фильмографии: «12345» — актёр, «crew:12345» — режиссёр или
 * создатель сериала (плитка «Режиссёр» в карточке). Роль живёт прямо в id:
 * его хранят шаг пути (Nav) и восстановление сетки (catalogState.person),
 * и возврат «назад» приходит в ту же фильмографию без отдельного поля.
 */
function parsePersonRef(personId) {
    var m = /^crew:(\d+)$/.exec(String(personId || ''));
    return m ? { id: m[1], crew: true } : { id: String(personId || ''), crew: false };
}

function showEmptyPerson(personName) {
    var g = getCatalogGridEl();
    if (!g) return;
    showCatalogGridView();
    g.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:60px 20px;">' +
        '<div style="font-size:64px;margin-bottom:20px">🎭</div>' +
        '<div style="font-size:18px;color:#aaa;margin-bottom:10px">Ничего не нашлось</div>' +
        '<div style="font-size:14px;color:#666">' + escapeHtml(personName || 'У этого актёра') + ' — фильмов и сериалов нет</div></div>';
}

window.openPersonCatalog = openPersonCatalog;
window.loadPersonCatalog = loadPersonCatalog;

/* ==================== ПОДБОРКА РАСШИРЕНИЯ ==================== */

/*
 * Сетка плитки из ряда расширения (TS.home.addRow, home.js): несколько
 * подборок TMDB discover через /api/tmdb/discover (сервер 1.0.73+), склеенных
 * по порядку, без повторов. Как фильмография: ключ один на все — 'extlist',
 * что именно открыто — catalogState.extList; догрузки нет.
 */
var extListSeq = 0;

function openExtListCatalog(spec) {
    catalogState.extList = spec || null;
    return showExtListCatalog();
}

/** Дата для фильтров «по сегодня»: значение 'today' меняется на ГГГГ-ММ-ДД */
function extListToday() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
}

function extListUrl(src) {
    var q = 'type=' + encodeURIComponent(src.type);
    var params = src.params || {};
    for (var k in params) {
        if (!params.hasOwnProperty(k)) continue;
        var v = params[k] === 'today' ? extListToday() : params[k];
        q += '&' + encodeURIComponent(k) + '=' + encodeURIComponent(v);
    }
    return SERVER_URL + '/api/tmdb/discover?' + q;
}

function showExtListCatalog() {
    var spec = catalogState.extList;
    if (!spec) return Promise.resolve();
    abortCatalogRequests();
    var seq = ++extListSeq;
    catalogState.currentCatalog = 'extlist';
    catalogState.cardElements = {};
    catalogState.items = [];
    catalogState.totalItems = 0;
    catalogState.currentPage = 0;
    catalogState.hasMore = false;
    catalogState.isLoadingMore = false;
    catalogState.loadedItemIds = {};
    catalogState.loadedPostersCount = 0;
    catalogState.posterLoadQueue = [];
    catalogState.fullItems = null;
    catalogState.fullItemsTruncated = false;
    AppState.mediaType = 'movie';
    AppState.openInRow = false;
    AppState.backCurrentCatalog = 'extlist';
    AppState.inSearch = 'catalog';
    showCatalogLoading('Загрузка ' + (spec.title || 'подборки') + '...');

    return loadExtListItems(spec.sources, spec.list).then(function (r) {
        if (seq !== extListSeq || catalogState.currentCatalog !== 'extlist') return;
        var items = r.items;
        if (!items.length) {
            showEmptyExtList(spec, !r.answered);
            return;
        }
        for (var i = 0; i < items.length; i++) catalogState.loadedItemIds[items[i].id] = true;
        catalogState.items = items;
        catalogState.totalItems = items.length;
        renderCatalogGrid();
        if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
        if (typeof updateFocusableElements === 'function') updateFocusableElements();
    }).finally(function () {
        hideCatalogLoading();
    });
}

/**
 * Подборки по порядку, склеенные без повторов: { items, answered } — answered
 * сколько подборок ответило (0 — сервер старый или сети нет). Её же берёт
 * баннер плитки на главной (CategoryBanners.register в home.js).
 *
 * list — готовый список сервера ('studios/netflix', с 1.0.75): один запрос
 * вместо запроса на каждую подборку. Не ответил (сервер старше или ещё
 * собирает) — подборки по одной, как раньше.
 */
function loadExtListItems(sources, list) {
    if (!list) return loadExtSources(sources);
    return safeFetch(SERVER_URL + '/api/' + list, { timeout: 15000 }).then(function (d) {
        if (d && d.success && d.items && d.items.length) return { items: d.items, answered: 1 };
        return loadExtSources(sources);
    });
}

function loadExtSources(sources) {
    return Promise.all(sources.map(function (src) {
        return safeFetch(extListUrl(src), { timeout: 15000 });
    })).then(function (res) {
        var items = [], seen = {}, answered = 0;
        for (var i = 0; i < res.length; i++) {
            var d = res[i];
            if (!d || !d.success || !d.items) continue;
            answered++;
            for (var j = 0; j < d.items.length; j++) {
                var it = d.items[j];
                var k = it.media_type + '_' + it.id;
                if (!it.id || seen[k]) continue;
                seen[k] = true;
                items.push(it);
            }
        }
        return { items: items, answered: answered };
    });
}

function showEmptyExtList(spec, failed) {
    var g = getCatalogGridEl();
    if (!g) return;
    showCatalogGridView();
    g.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:60px 20px;">' +
        '<div style="font-size:64px;margin-bottom:20px">🎬</div>' +
        '<div style="font-size:18px;color:#aaa;margin-bottom:10px">' + escapeHtml(spec.title || 'Подборка') +
        (failed ? ' — не загрузилась' : ' — пусто') + '</div>' +
        '<div style="font-size:14px;color:#666">' + (failed
            ? 'Проверьте подключение. Подборкам расширений нужен сервер TorrStream 1.0.73 или новее.'
            : 'В этой подборке сейчас ничего нет') + '</div></div>';
}

window.openExtListCatalog = openExtListCatalog;
window.loadExtListItems = loadExtListItems;

function showEmptyHistory() {
    var g = getCatalogGridEl();
    if (!g) return;
    showCatalogGridView();
    g.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:60px 20px;"><div style="font-size:64px;margin-bottom:20px">📜</div><div style="font-size:18px;color:#aaa;margin-bottom:10px">История просмотра пуста</div><div style="font-size:14px;color:#666">Фильмы и сериалы, которые вы посмотрите, появятся здесь</div></div>';
}

async function clearHistory() {
    if (!confirm('Очистить историю просмотра?')) return;
    try {
        var d = await safeFetch(withClientId(SERVER_URL + '/api/history/clear'), { method: 'DELETE' });
        if (d && d.success) await loadHistoryCatalog();
        else alert('Ошибка очистки');
    } catch (e) {
        console.error(e);
        alert('Ошибка очистки: ' + e.message);
    }
}

// ==================== УДАЛЕНИЕ ИЗ ИСТОРИИ ====================
//
// Одна запись истории — долгим OK на карточке (control.js, как удаление
// торрента) или правой кнопкой мыши / долгим тапом (contextmenu ниже). Карточки
// истории — в трёх местах: «Продолжить просмотр» на главной (home.js), ряд
// «История» и её сетка в каталоге. Сервер — DELETE /api/history/remove.

/**
 * Запись истории за карточкой: { tmdbId, mediaType, title } или null, если
 * карточка не из истории.
 */
function getHistoryCardEntry(card) {
    if (!card || !card.dataset) return null;
    var d = card.dataset;
    if ((d.homeKey === 'history' || d.catalogKey === 'history') && d.itemId) {
        return { tmdbId: d.itemId, mediaType: d.mediaType === 'tv' ? 'tv' : 'movie', title: d.title || '' };
    }
    // Сетка «Истории»: у её карточек нет data-catalog-key, запись — по индексу
    if (catalogState.currentCatalog === 'history' && d.catalogIndex !== undefined && !d.catalogKey && !d.homeKey) {
        var it = catalogState.items[parseInt(d.catalogIndex, 10)];
        if (it && it.isHistoryItem) {
            return { tmdbId: String(it.id), mediaType: it.media_type === 'tv' ? 'tv' : 'movie', title: getCatalogItemTitle(it) };
        }
    }
    return null;
}

/**
 * Убирает запись из ряда каталога («История», «Избранное») на месте, без
 * перезагрузки рядов
 */
function removeCatalogRowItem(key, id, mediaType, focusNext) {
    var row = document.querySelector('.catalog-row[data-catalog-key="' + key + '"]');
    if (!row) return false;
    var target = null;
    var cards = row.querySelectorAll('.catalog-row-card[data-item-id]');
    for (var i = 0; i < cards.length; i++) {
        if (String(cards[i].dataset.itemId) === String(id) && cards[i].dataset.mediaType === mediaType) { target = cards[i]; break; }
    }
    if (!target) return false;
    var idx = parseInt(target.dataset.itemIndex, 10);
    var next = target.nextElementSibling || target.previousElementSibling;
    var data = window.catalogRowsData && window.catalogRowsData[key];
    if (data && !isNaN(idx)) data.splice(idx, 1);
    // Номера за удалённой — на одну меньше: по ним клик находит запись в catalogRowsData
    for (var k = 0; k < cards.length; k++) {
        var ki = parseInt(cards[k].dataset.itemIndex, 10);
        if (!isNaN(ki) && ki > idx) cards[k].dataset.itemIndex = ki - 1;
    }
    var rows = window.catalogRows || [];
    for (var r = 0; r < rows.length; r++) {
        var pos = rows[r].indexOf(target);
        if (pos === -1) continue;
        rows[r].splice(pos, 1);
        // Осталась одна «Показать все» — ряд пуст, убираем его целиком
        if (!data || !data.length) { rows.splice(r, 1); row.parentNode.removeChild(row); next = null; }
        break;
    }
    if (target.parentNode) target.parentNode.removeChild(target);
    if (window.catalogRowTotals && window.catalogRowTotals[key]) {
        window.catalogRowTotals[key]--;
        var cnt = row.querySelector('.show-all-count');
        if (cnt) cnt.textContent = window.catalogRowTotals[key] ? 'Всего: ' + window.catalogRowTotals[key] : '';
    }
    if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
    if (focusNext) {
        if (next && document.body.contains(next)) focusEl(next);
        else if (window.ScreenStrategies && ScreenStrategies.catalog) ScreenStrategies.catalog.ensureFocus(true);
    }
    return true;
}

function removeHistoryRowItem(id, mediaType, focusNext) {
    return removeCatalogRowItem('history', id, mediaType, focusNext);
}

/**
 * Удаляет запись истории за карточкой: сервер, затем все места, где она
 * видна. Подтверждения нет — как у долгого OK на торренте; запись вернётся
 * сама при следующем просмотре.
 */
async function removeHistoryCard(card) {
    var entry = getHistoryCardEntry(card);
    if (!entry) return false;
    var wasFocused = card.classList.contains('focused');
    try {
        var d = await safeFetch(withClientId(SERVER_URL + '/api/history/remove'), {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tmdbId: entry.tmdbId, mediaType: entry.mediaType })
        });
        if (!d || !d.success) throw new Error('нет ответа');
    } catch (e) {
        console.warn('История: не удалено', e);
        if (typeof showToast === 'function') showToast('Не удалось удалить из истории');
        return false;
    }
    tsLog('🗑️ Из истории: ' + entry.title + ' (' + entry.mediaType + ' ' + entry.tmdbId + ')');

    // Главная и ряды каталога собраны заранее и сами не обновятся — правим
    // оба места, фокус переносим только там, где стояла карточка
    var onHome = !!card.dataset.homeKey;
    var inRow = card.dataset.catalogKey === 'history';
    if (window.HomeScreen && typeof HomeScreen.removeHistoryItem === 'function') {
        HomeScreen.removeHistoryItem(entry.tmdbId, entry.mediaType, onHome && wasFocused);
    }
    removeHistoryRowItem(entry.tmdbId, entry.mediaType, inRow && wasFocused);
    if (!onHome && !inRow) {
        // Сетка «Истории»: перечитываем и ставим фокус на соседнюю карточку
        var gi = parseInt(card.dataset.catalogIndex, 10) || 0;
        await loadHistoryCatalog();
        if (wasFocused && catalogState.currentCatalog === 'history') {
            setTimeout(function () {
                var g = getCatalogGridEl();
                var list = g ? g.querySelectorAll('[data-catalog-index]') : [];
                if (list.length) focusEl(list[Math.min(gi, list.length - 1)]);
            }, 120);
        }
    }
    if (typeof showToast === 'function') showToast('Удалено из истории: ' + entry.title);
    return true;
}

window.getHistoryCardEntry = getHistoryCardEntry;
window.removeHistoryCard = removeHistoryCard;

/* ===== ИЗБРАННОЕ ДОЛГИМ OK =====
 * Долгое OK на карточке фильма (ряды главной и каталога, сетки категорий и
 * «Избранного») добавляет её в избранное или убирает оттуда — как звёздочка в
 * карточке фильма. У карточек истории долгое OK своё — убрать из истории
 * (removeHistoryCard), оно главнее. */

/** Элемент каталога за карточкой или null (плитки категорий, «Показать все») */
function getCardCatalogItem(card) {
    if (!card || !card.dataset) return null;
    var d = card.dataset, list = null, idx = NaN;
    if (d.homeCat !== undefined) return null;
    if (d.homeKey) {
        var hs = window.HomeScreen && HomeScreen.state;
        list = hs && hs.data ? hs.data[d.homeKey] : null;
        idx = parseInt(d.itemIndex, 10);
    } else if (d.catalogKey) {
        list = window.catalogRowsData ? window.catalogRowsData[d.catalogKey] : null;
        idx = parseInt(d.itemIndex, 10);
    } else if (d.catalogIndex !== undefined) {
        var g = getCatalogGridEl();
        if (!g || !g.contains(card)) return null;
        list = catalogState.items;
        idx = parseInt(d.catalogIndex, 10);
    }
    var it = list && !isNaN(idx) ? list[idx] : null;
    if (!it || it.catKey || it.id === undefined || it.id === null || it.id === '') return null;
    return it;
}

/**
 * Переключить избранное за карточкой. Снятая с избранного карточка уходит из
 * сетки и ряда «Избранное», фокус — на соседнюю.
 * @returns {Promise<boolean>} удалось ли
 */
function toggleFavoriteCard(card) {
    var item = getCardCatalogItem(card);
    if (!item || !window.FavoritesDB) return Promise.resolve(false);
    var rec = buildFavoriteRecord(item);
    var wasFocused = card.classList.contains('focused');
    var inFavGrid = catalogState.currentCatalog === 'favorites' && card.dataset.catalogIndex !== undefined &&
        !card.dataset.catalogKey && !card.dataset.homeKey;
    var inFavRow = card.dataset.catalogKey === 'favorites';
    return FavoritesDB.ready().then(function () {
        return FavoritesDB.toggle(rec);
    }).then(function (nowFav) {
        invalidateFavoritesRow();
        // Открытая карточка этого фильма — звёздочка в ней тоже
        var cur = AppState.currentDetailItem;
        if (cur && String(cur.id) === String(rec.id)) syncFavoriteButton(cur);
        if (typeof showToast === 'function') {
            showToast((nowFav ? 'Добавлено в избранное: ' : 'Убрано из избранного: ') + rec.title);
        }
        if (!nowFav && inFavRow) removeCatalogRowItem('favorites', rec.id, rec.media_type, wasFocused);
        if (!nowFav && inFavGrid) {
            catalogState.lastSelectedIndex = parseInt(card.dataset.catalogIndex, 10) || 0;
            reloadFavoritesGrid();
        }
        return true;
    }, function (e) {
        console.warn('Избранное: не переключено', e);
        if (typeof showToast === 'function') showToast('Не удалось изменить избранное');
        return false;
    });
}

window.getCardCatalogItem = getCardCatalogItem;
window.toggleFavoriteCard = toggleFavoriteCard;

/**
 * Вся история просмотра — DELETE /api/history/clear, затем убираем её со
 * всех экранов, где она уже собрана: ряд главной, ряд каталога, сетка.
 * Таймкоды (позиции в фильмах) — отдельное хранилище, их это не трогает.
 */
async function clearAllHistory() {
    var d = await safeFetch(withClientId(SERVER_URL + '/api/history/clear'), { method: 'DELETE' });
    if (!d || !d.success) throw new Error('сервер не ответил');

    if (window.HomeScreen && typeof HomeScreen.removeHistoryItem === 'function') {
        var hs = HomeScreen.state;
        var hItems = (hs && hs.data && hs.data.history) ? hs.data.history.slice() : [];
        for (var i = 0; i < hItems.length; i++) {
            HomeScreen.removeHistoryItem(hItems[i].id, hItems[i].media_type === 'tv' ? 'tv' : 'movie', false);
        }
    }
    var rItems = (window.catalogRowsData && window.catalogRowsData.history) ? window.catalogRowsData.history.slice() : [];
    for (var j = 0; j < rItems.length; j++) {
        removeHistoryRowItem(rItems[j].id, rItems[j].media_type === 'tv' ? 'tv' : 'movie', false);
    }
    if (catalogState.currentCatalog === 'history') showEmptyHistory();
    tsLog('🧹 История просмотра очищена');
    return true;
}

/**
 * Кнопка «Очистить историю» в настройках («Прочее»). Первое нажатие её
 * взводит — красная, «Нажмите ещё раз»; второе в течение CLEAR_ARM_MS
 * очищает. Не нажали — возвращается в исходное состояние.
 */
function setupClearHistoryButton() {
    var btn = getEl('clear-history-settings-btn');
    var status = getEl('clear-history-status');
    if (!btn) return;
    var CLEAR_ARM_MS = 4000;
    // Кнопка — пустая, на всю строку списка; подпись — в строке рядом
    var label = getEl('clear-history-label') || btn;
    var LABEL = label.textContent;
    var armTimer = null;
    var busy = false;

    function disarm() {
        if (armTimer) { clearTimeout(armTimer); armTimer = null; }
        btn.classList.remove('btn-armed');
        label.textContent = LABEL;
    }
    function showStatus(text) {
        if (!status) return;
        status.textContent = text;
        status.hidden = !text;
    }

    btn.addEventListener('click', function () {
        if (busy) return;
        if (!armTimer) {
            btn.classList.add('btn-armed');
            label.textContent = 'Нажмите ещё раз, чтобы очистить';
            showStatus('');
            armTimer = setTimeout(disarm, CLEAR_ARM_MS);
            return;
        }
        disarm();
        busy = true;
        label.textContent = 'Очищаю…';
        clearAllHistory().then(function () {
            showStatus('История очищена');
            if (typeof showToast === 'function') showToast('История просмотра очищена');
        }, function (e) {
            console.warn('История не очищена', e);
            showStatus('Не удалось очистить историю — сервер не ответил');
        }).then(function () {
            busy = false;
            label.textContent = LABEL;
        });
    });
}

window.clearAllHistory = clearAllHistory;
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setupClearHistoryButton);
else setupClearHistoryButton();

// Мышь и тач: правая кнопка / долгий тап по карточке истории — убрать из
// истории, по остальным карточкам фильмов — избранное
document.addEventListener('contextmenu', function (e) {
    var card = e.target && e.target.closest ? e.target.closest('.torrent-card') : null;
    if (!card) return;
    if (getHistoryCardEntry(card)) {
        e.preventDefault();
        removeHistoryCard(card);
        return;
    }
    if (!getCardCatalogItem(card)) return;
    e.preventDefault();
    toggleFavoriteCard(card);
});

async function loadMoreCatalogItems(reset) {
    reset = reset || false;
    if (!catalogState.currentCatalog || catalogState.isLoadingMore) return Promise.resolve(false);
    if (reset) {
        catalogState.currentPage = 0; catalogState.items = []; catalogState.loadedItemIds = {};
        catalogState.hasMore = true; catalogState.totalItems = 0;
    }
    if (!catalogState.hasMore) return Promise.resolve(false);
    catalogState.isLoadingMore = true;
    var cfg = CATALOG_CONFIG[catalogState.currentCatalog];
    var from = catalogState.currentPage * catalogState.itemsPerPage;
    try {
        var url = cfg.url + '/items?from=' + from + '&limit=' + catalogState.itemsPerPage;
        var opts = {};
        if (catalogState.abortController) opts.signal = catalogState.abortController.signal;
        var d = await safeFetch(url, opts);
        if (!d || !d.success) throw new Error('Server error');
        var newItems = d.items || [], pag = d.pagination || {};
        if (pag.total) catalogState.totalItems = pag.total;
        catalogState.hasMore = pag.hasMore !== undefined ? pag.hasMore : newItems.length === catalogState.itemsPerPage;
        var unique = [];
        for (var i = 0; i < newItems.length; i++) {
            if (!newItems[i].id || !catalogState.loadedItemIds[newItems[i].id]) {
                if (newItems[i].id) catalogState.loadedItemIds[newItems[i].id] = true;
                unique.push(newItems[i]);
            }
        }
        for (var j = 0; j < unique.length; j++) catalogState.items.push(unique[j]);
        catalogState.currentPage++;
        if (reset) renderCatalogGrid(); else await appendCatalogItems(unique);
        return Promise.resolve(true);
    } catch (e) {
        if (e.name !== 'AbortError') {
            console.error('Catalog load error:', e);
            await fallbackLoadAllCatalogItems();
        }
        return Promise.resolve(false);
    } finally {
        catalogState.isLoadingMore = false;
    }
}

async function fallbackLoadAllCatalogItems() {
    if (!catalogState.currentCatalog) return;
    var cfg = CATALOG_CONFIG[catalogState.currentCatalog];
    try {
        var opts = {};
        if (catalogState.abortController) opts.signal = catalogState.abortController.signal;
        var d = await safeFetch(cfg.url + '/items', opts);
        if (!d || !d.success) throw new Error('Server error');
        catalogState.items = d.items || [];
        catalogState.totalItems = catalogState.items.length;
        catalogState.hasMore = false;
        catalogState.currentPage = 1;
        catalogState.loadedItemIds = {};
        for (var i = 0; i < catalogState.items.length; i++) {
            if (catalogState.items[i].id) catalogState.loadedItemIds[catalogState.items[i].id] = true;
        }
        renderCatalogGrid();
    } catch (e) {
        console.error('Fallback error:', e);
        showCatalogError('Ошибка загрузки каталога');
    }
}

// ==================== УНИФИЦИРОВАННОЕ СОЗДАНИЕ КАРТОЧЕК ====================
/**
 * Заготовка карточки. Собирается один раз, дальше только клонируется.
 *
 * Раньше карточка собиралась склейкой строки и одним innerHTML — то есть на
 * каждую из сотен карточек браузер заново поднимал HTML-парсер. cloneNode
 * копирует уже разобранное дерево и обходится примерно вдвое дешевле, а вместе
 * с выносом бейджа рейтинга в CSS создание карточки подешевело почти впятеро
 * (0.044 → 0.010 мс на десктопе; на телевизоре пропорция та же).
 *
 * Побочная польза: значения теперь кладутся через textContent, а не вклеиваются
 * в разметку, поэтому экранирование названий больше не нужно в принципе.
 */
var _cardTemplate = null;

function getCardTemplate() {
    if (_cardTemplate) return _cardTemplate;
    var card = document.createElement('div');
    // Год — плашкой в правом верхнем углу постера, оценка и тип — в полосе
    // внизу постера, название одной строкой под ним. Название лежит в span:
    // бегущая строка двигает именно его (applyTitleMarquee в control.js).
    card.innerHTML =
        '<div class="torrent-poster">' +
        '<div class="no-poster catalog-poster-loading"></div>' +
        '<div class="poster-year"></div>' +
        '<div class="poster-bar"><span class="rating-badge"></span>' +
        '<span class="torrent-badge"></span></div>' +
        '</div>' +
        '<div class="torrent-info">' +
        '<div class="torrent-title marquee-text"><span></span></div>' +
        '</div>';
    _cardTemplate = card;
    return card;
}

/**
 * Создаёт DOM-элемент карточки с унифицированной структурой.
 *
 * Принимает не куски разметки, а значения: собирать строку, чтобы браузер тут
 * же её разобрал, — самая дорогая часть создания карточки.
 *
 * @param {Object} config className, dataset, title, metaType, metaBadge,
 *                        ratingText + ratingColor (бейдж), posterUrl (готовый
 *                        постер из кэша — кладём сразу, но показываем после
 *                        декода, см. ниже)
 */
function createCardElement(config) {
    var card = getCardTemplate().cloneNode(true);
    // card-modern включает оформление карточки сетки (styles.css). Ряды его не
    // получают: у них прежний вид.
    card.className = 'torrent-card card-modern ' + (config.className || '');
    for (var key in config.dataset) {
        if (config.dataset.hasOwnProperty(key)) {
            card.dataset[key] = config.dataset[key];
        }
    }

    var poster = card.firstChild;
    var info = card.lastChild;
    // [0] скелет, [1] год, [2] полоса (оценка + тип)
    var yearEl = poster.childNodes[1];
    var bar = poster.childNodes[2];

    if (config.ratingText) {
        var badge = bar.firstChild;
        badge.style.color = config.ratingColor || '';
        badge.textContent = config.ratingText;
    }

    // Постер из кэша вставляем прозрачным и показываем после img.decode() —
    // тем же путём, что updatePosterDOM.
    //
    // Раньше картинка вешалась сразу с классом loaded, то есть видимой. Растр
    // при этом разворачивался в кадре ВСТАВКИ карточки, а карточки вставляет
    // разворот чанка — прямо во время движения по сетке. Это и был последний
    // синхронный декод на горячем пути: остальные уже ждут своей очереди.
    //
    // Плата — карточка, вернувшаяся из распорки, на кадр-два показывает скелет
    // вместо готового постера. Картинка в кэше браузера, декод короткий, но
    // мгновенным он не будет: очередь проявления вдобавок ждёт паузы в навигации.
    if (config.posterUrl) {
        var img = document.createElement('img');
        img.className = 'catalog-poster-img';
        img.decoding = 'async';
        img.alt = '';
        img.src = config.posterUrl;
        poster.appendChild(img);

        var showPoster = function () {
            queuePosterReveal(function () {
                if (!img.isConnected) return;
                showPosterImg(img);
                var ph = poster.querySelector('.no-poster');
                if (ph) dropPosterPlaceholder(ph);
            });
        };
        if (typeof img.decode === 'function') img.decode().then(showPoster).catch(showPoster);
        else img.onload = showPoster;
    }

    info.firstChild.firstChild.textContent = config.title || '';
    bar.lastChild.textContent = config.metaType || '';
    // В metaBadge приходит год, но у элементов без даты там подпись каталога —
    // её в плашку года не пускаем
    yearEl.textContent = /^\d{4}$/.test(config.metaBadge || '') ? config.metaBadge : '';

    return card;
}

// ==================== ОТОБРАЖЕНИЕ ====================

// Подмена одного вида другим раньше была рывком: содержимое #catalog-grid
// заменялось мгновенно. Теперь уходящий вид затухает, и только потом на его
// место проявляется приходящий (см. backToCatalogList → showCatalogRowsView).
//
// Гасится всегда ровно один вид, поэтому вместо флага храним сам элемент: только
// он имеет право на проявление через fadeIn, остальным достаётся обычный display.
var catalogFadedEl = null;                // вид, спрятанный затуханием и ждущий проявления

function getCatalogRowsEl() { return getEl('catalog-rows'); }
function getCatalogGridEl() { return getEl('catalog-grid'); }

// Плавно спрятать вид перед подменой содержимого. display не трогаем: спиннер
// «Загрузка...» пишется в невидимый контейнер, а display:none помешал бы
// потом его проявить.
function fadeOutCatalogGrid(onDone, el) {
    var target = el || getCatalogGridEl();
    if (!target || typeof Animations === 'undefined' || typeof Animations.fadeOut !== 'function') {
        if (onDone) onDone();
        return;
    }
    Animations.fadeOut(target, {
        duration: (Animations.UI_FADE && Animations.UI_FADE.contentOut) || 0.3,
        keepFaded: true,
        onDone: function () {
            catalogFadedEl = target;
            if (onDone) onDone();
        }
    });
}

// Проявить вид обратно. Если его никто не прятал — обычное присвоение display,
// как было раньше.
function revealCatalogGrid(display, el) {
    var target = el || getCatalogGridEl();
    if (!target) return;
    if (catalogFadedEl !== target || typeof Animations === 'undefined' || typeof Animations.fadeIn !== 'function') {
        if (typeof display === 'string') target.style.display = display;
        return;
    }
    catalogFadedEl = null;
    var options = { duration: Animations.UI_FADE.content };
    if (typeof display === 'string') options.display = display;
    Animations.fadeIn(target, options);
}

// Сбросить незакончившееся затухание: содержимое, записанное в контейнер помимо
// обычного пути, не должно остаться невидимым
function ensureCatalogGridVisible(el) {
    var target = el || getCatalogGridEl();
    if (catalogFadedEl === target) catalogFadedEl = null;
    if (target && typeof Animations !== 'undefined' && typeof Animations.resetFade === 'function') {
        Animations.resetFade(target);
    } else if (target) {
        target.style.opacity = '';
    }
}

// ==================== ПЕРЕКЛЮЧЕНИЕ ВИДОВ КАТАЛОГА ====================
// Оба вида лежат в общем потоке #content-catalog, одновременно показать их нельзя —
// сетка встала бы под рядами. Поэтому уходящий прячем через display:none.
// Вертикальный скролл (#main-container) у видов общий.

function showCatalogGridView() {
    var rows = getCatalogRowsEl(), grid = getCatalogGridEl();
    if (rows && rows.style.display !== 'none') {
        if (typeof Animations !== 'undefined' && typeof Animations.resetFade === 'function') {
            Animations.resetFade(rows);
        }
        if (catalogFadedEl === rows) catalogFadedEl = null;
        rows.style.display = 'none';
    }
    if (grid) grid.style.display = '';
    // Сменился видимый контейнер → сменился состав фокусируемых элементов
    if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
}

/* Ряды показаны, но ещё невидимы и ждут revealCatalogRowsView. Флаг нужен,
 * чтобы проявление не сработало там, где показ шёл обычным путём. */
var catalogRowsRevealPending = false;

/**
 * @param {{deferReveal?: boolean}} [opts] deferReveal — положить ряды в поток
 *        невидимыми и не проявлять. По ним уже можно считать геометрию и
 *        ставить прокрутку, а зритель увидит их только после
 *        revealCatalogRowsView(). Так возврат из категории показывает ряды
 *        сразу на нужной строке, а не сверху с последующим прыжком.
 */
function showCatalogRowsView(opts) {
    var deferReveal = !!(opts && opts.deferReveal);
    // Прошлый отложенный показ мог не дойти до проявления (ушли с каталога
    // на полпути) — новый заход начинается с чистого состояния
    catalogRowsRevealPending = false;
    var rows = getCatalogRowsEl(), grid = getCatalogGridEl();
    // Сетку категории не держим в DOM: сотни карточек с постерами на слабом ТВ
    // дороже, чем повторная отрисовка при следующем входе в категорию.
    if (grid) {
        if (typeof Animations !== 'undefined' && typeof Animations.resetFade === 'function') {
            Animations.resetFade(grid);
        }
        if (catalogFadedEl === grid) catalogFadedEl = null;
        grid.style.display = 'none';
        grid.innerHTML = '';
        resetGridVisibilityWindow();
        resetGridChunks();
    }
    if (!rows) return;
    // Скролл сбрасываем ДО показа: #main-container остался на позиции сетки
    // категории, а фокус всё равно уедет на первую карточку первого ряда
    // (restoreRowFocus без lastSelectedRowKey). Без сброса ряды сначала
    // появились бы на чужой позиции и только потом прыгнули наверх.
    //
    // При deferReveal обнулять нельзя: там позицию поставит restoreRowFocus,
    // пока ряды невидимы, и ноль был бы лишним промежуточным состоянием.
    var mc = getEl('main-container');
    if (mc && !deferReveal) mc.scrollTop = 0;
    // Оконная видимость: классы остались от прежней позиции скролла
    revealAllCatalogRows();
    var wasHidden = rows.style.display === 'none';

    if (deferReveal) {
        ensureCatalogGridVisible(rows);
        rows.style.display = '';
        // Невидимыми делаем только те ряды, которых на экране и не было:
        // гасить уже показанные значило бы мигнуть на ровном месте
        if (wasHidden) {
            rows.style.opacity = '0';
            catalogRowsRevealPending = true;
        }
        if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
        return;
    }

    if (wasHidden && typeof Animations !== 'undefined' && typeof Animations.fadeIn === 'function') {
        // startAfterLayout: ряды показываются прозрачными, браузер успевает
        // разложить и отрисовать их кадром, и только следующим кадром стартует
        // переход. Иначе анимация начиналась одновременно с раскладкой сотен
        // карточек и была видна уже с середины — тем самым рывком.
        Animations.fadeIn(rows, {
            duration: Animations.UI_FADE.content,
            display: '',
            startAfterLayout: true
        });
    } else {
        ensureCatalogGridVisible(rows);
        rows.style.display = '';
    }
    // Сменился видимый контейнер (плюс сетка категории только что очищена)
    if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
}

/** Проявить ряды, отложенные showCatalogRowsView({ deferReveal: true }) */
function revealCatalogRowsView() {
    var rows = getCatalogRowsEl();
    if (!rows) return;
    if (!catalogRowsRevealPending) return;
    catalogRowsRevealPending = false;

    if (typeof Animations !== 'undefined' && typeof Animations.fadeIn === 'function') {
        // startAfterLayout: ряды уже разложены, но постеры и оконная видимость
        // могли дать ещё работу — переход стартует кадром позже, на чистом
        // композиторе (подробности в showCatalogRowsView выше)
        Animations.fadeIn(rows, {
            duration: Animations.UI_FADE.content,
            startAfterLayout: true
        });
    } else {
        rows.style.opacity = '';
    }
}

/* ==================== ЧАНКОВАЯ ВИРТУАЛИЗАЦИЯ СЕТКИ ====================
 *
 * Карточки категории копились в DOM без предела: 150 за страницу, до
 * CATALOG_FULL_LIMIT. На 900 карточках это 11 тысяч узлов, и каждое нажатие
 * пульта дорожало вчетверо против 150 — не из-за памяти (куча стояла на месте),
 * а из-за layout: focusEl на каждый шаг зовёт getBoundingClientRect дважды
 * (isElementFullyVisible и scrollCatalogGridCardIntoView), а стоимость
 * принудительного пересчёта линейна по размеру документа.
 *
 * Поэтому сетка держится нарезанной на чанки по CHUNK_ROWS строк. Далёкие от
 * фокуса чанки СВОРАЧИВАЮТСЯ: карточки удаляются, а на их место встаёт одна
 * распорка ровно той же высоты. Ключевое здесь — именно распорка, а не простое
 * удаление: scrollHeight не меняется, значит позицию прокрутки компенсировать
 * не надо и рывка нет в принципе.
 *
 * От дёрганья на границе (быстро мотать вверх-вниз) защищают три вещи:
 *   • гистерезис — сворачиваем, только перевалив за CHUNK_HYDRATED_MAX, и лишь
 *     до CHUNK_HYDRATED_KEEP, так что у границы всегда есть запас;
 *   • CHUNK_FOCUS_GUARD — чанк с фокусом и соседние не трогаем вообще;
 *   • работаем только в тишине — тем же условием, что очередь постеров
 *     и оконная видимость (navHold + isCatalogScrollAnimating).
 *
 * Границы чанков выравнены по строкам сетки (кратны числу колонок): иначе
 * распорка во всю ширину встала бы посреди строки и разъехалась бы вёрстка.
 */
var CHUNK_ROWS = 5;              // строк сетки в одном чанке
var CHUNK_HYDRATED_MAX = 6;      // сверх этого начинаем сворачивать
var CHUNK_HYDRATED_KEEP = 5;     // до скольких сворачиваем: по два с каждой стороны и текущий
var CHUNK_FOCUS_GUARD = 2;       // чанков по обе стороны от фокуса не трогаем

/* Почему GUARD = 2 (было 1, KEEP 3, MAX 4).
 *
 * Свёрнутый чанк при развороте получает НОВЫЕ карточки, а с ними — заново
 * загрузку и декод постеров (на TCL/RTD288O 20–90 мс на постер, в одном потоке
 * растра), и всё время декода основной поток ждёт растр на коммите кадра. При
 * GUARD = 1 хватало уйти на десять строк вниз и вернуться, чтобы верхний чанк
 * свернулся и развернулся снова. С двумя чанками запаса туда-обратно в пределах
 * десяти строк сетка не пересобирается вовсе. Цена — до 30 живых карточек
 * больше; дальние из них погашены окном видимости (catalog-offscreen) и не
 * рисуются, а наблюдатель окна смотрит только на первые карточки строк.
 * Ниже рассуждение про KEEP = 2·GUARD + 1 и MAX = KEEP + 1 остаётся верным. */

/* Почему именно 4 и 3.
 *
 * KEEP = 3 — это ровно то, что защищает CHUNK_FOCUS_GUARD: чанк с фокусом плюс
 * по одному с каждой стороны. Меньше поставить нельзя — обрезка всё равно не
 * тронет защищённые и просто отработает вхолостую.
 *
 * MAX = KEEP + 1 даёт запас ровно на одно пересечение границы, и этого хватает,
 * чтобы мотание вверх-вниз через границу не дёргало DOM. Перешли из чанка n в
 * n+1: ensureChunksAroundFocus поднимает n+2, живых становится 4 — это ещё не
 * больше MAX, обрезка молчит. Вернулись в n: n-1 уже живой, ничего поднимать не
 * надо, живых по-прежнему 4. Сколько ни качайся у этой границы, ни одной
 * свёртки и ни одной развёртки не происходит. Только уйдя на чанк дальше,
 * получаем 5 живых, и хвост сворачивается до 3.
 *
 * При 5 колонках это 75–100 карточек в DOM вместо неограниченного роста. */

/* Почему CHUNK_ROWS = 5, а не 10, как было.
 *
 * Живого DOM всегда (2 × GUARD + 1) × колонок × CHUNK_ROWS, то есть при
 * десяти строках выходило 150–200 карточек — вчетверо больше, чем помещается
 * на экран. Пять строк дают 75–100 и заодно вдвое уменьшают ПИК: развернуть
 * чанк ensureChunksAroundFocus обязан синхронно, прямо в обработчике нажатия,
 * и создание 25 карточек — это вдвое более короткая задержка, чем 50. Общая
 * работа на пройденное расстояние та же, но размазана мельче, а зонд считает
 * именно рывки, а не суммарные миллисекунды.
 *
 * Ограничение, которое при этом нельзя нарушить: наблюдатель разворачивает
 * всякую распорку в пределах CHUNK_OBSERVER_MARGIN_PX, а обрезка сворачивает
 * всё, что дальше GUARD чанков от фокуса. Если наблюдатель дотягивается ДАЛЬШЕ,
 * чем достаёт защита, они начинают воевать: обрезка свернула — наблюдатель
 * тут же развернул обратно, и карточки мерцают. Отсюда правило
 *
 *     CHUNK_OBSERVER_MARGIN_PX  <  GUARD × высота чанка
 *
 * Высота чанка = CHUNK_ROWS × высота строки, а строка тем ниже, чем больше
 * колонок выставлено в ui-customizer. Худший случай — много колонок: при
 * десяти строка около 200px, чанк ≈ 1000px. Поэтому вместе с CHUNK_ROWS
 * уменьшен и запас наблюдателя — до 600px, что укладывается в предел на всех
 * поддерживаемых плотностях. Пульту этого хватает с избытком: соседние чанки
 * разворачивает синхронно ensureChunksAroundFocus, не дожидаясь наблюдателя,
 * а тот остаётся для прокрутки пальцем. */
var CHUNK_OBSERVER_MARGIN_PX = 600;    // за сколько до вьюпорта разворачивать
var CHUNK_SCROLL_QUIET_MS = 250;       // сколько ждать после последнего события прокрутки

/**
 * Вертикальный зазор между строками сетки. Читается по одному разу на свёртку
 * чанка (свёртки идут только в тишине) и запоминается на самом чанке, поэтому
 * инвалидировать кэш при смене плотности не нужно — его просто нет.
 */
function readGridRowGap() {
    var grid = getCatalogGridEl();
    if (!grid || !window.getComputedStyle) return 0;
    var cs = window.getComputedStyle(grid);
    var gap = parseFloat(cs.rowGap || cs.gridRowGap || cs.gap || '');
    // Без CSS Grid (webOS 4 — Chrome 53, css/legacy.css) сетка на flex, и
    // зазор между строками — нижнее поле карточки. Свойств gap там нет, и
    // без этого распорка выходила ниже чанка на (строк - 1) × зазор: при
    // свёртке содержимое уезжало вверх
    if (isNaN(gap) && document.documentElement.className.indexOf('legacy-browser') !== -1) {
        var card = grid.querySelector('.torrent-card');
        if (card) gap = parseFloat(window.getComputedStyle(card).marginBottom);
    }
    return (!isNaN(gap) && gap >= 0) ? gap : 0;
}

/* Тишина прокрутки.
 *
 * Свёртку чанков нельзя делать во время движения — иначе карточки исчезают
 * прямо под пальцем. Для пульта это ловят navHold и твин прокрутки, но
 * при свайпе на телефоне нет ни того, ни другого: инерционный скролл идёт
 * сам по себе, обрезка срабатывает посреди него, наблюдатель тут же
 * разворачивает чанк обратно — и карточки мерцают.
 *
 * Поэтому отдельно слушаем сам scroll. Обработчик только пишет отметку
 * времени, ничего не читает из layout и потому ничего не форсирует. */
var _gridScrollAt = 0;
var _gridFreeScrollAt = 0;      // листали не пультом

function initChunkScrollWatch() {
    var mc = getEl('main-container');
    if (!mc || mc._chunkScrollWatch) return;
    mc._chunkScrollWatch = true;
    mc.addEventListener('scroll', function () {
        _gridScrollAt = Date.now();
        // Шаг пульта (FLIP, control.js) тоже ставит scrollTop, но при нём едет
        // переход; без перехода — это палец, колесо или полоса прокрутки
        if (!isCatalogScrollAnimating()) _gridFreeScrollAt = _gridScrollAt;
    }, false);
}

function isGridScrolling() {
    return (Date.now() - _gridScrollAt) < CHUNK_SCROLL_QUIET_MS;
}

function getChunkSize() {
    var cols = (typeof getColumns === 'function' && getColumns()) || 5;
    return cols * CHUNK_ROWS;
}

/** Сетка перерисована или каталог сменился — прежняя нарезка недействительна */
function resetGridChunks() {
    // Метка сетки: порционная догрузка (appendCatalogItems) узнаёт по ней, что
    // дописывала прежнюю
    catalogState.gridGen = (catalogState.gridGen || 0) + 1;
    if (catalogState.chunkObserver) {
        catalogState.chunkObserver.disconnect();
        catalogState.chunkObserver = null;
    }
    if (catalogState.chunkTrimTimer) {
        clearTimeout(catalogState.chunkTrimTimer);
        catalogState.chunkTrimTimer = null;
    }
    for (var i = 0; i < catalogState.chunks.length; i++) cancelHydration(catalogState.chunks[i]);
    catalogState.chunks = [];
    catalogState.chunkSize = 0;
    catalogState.chunkCols = 0;
}

/**
 * Пересобирает описание чанков по текущему составу catalogState.items.
 * Сами карточки при этом не трогаются — только границы диапазонов.
 */
function rebuildChunkRanges() {
    var size = catalogState.chunkSize || getChunkSize();
    var total = catalogState.items.length;
    var chunks = catalogState.chunks;

    for (var start = chunks.length * size; start < total; start += size) {
        chunks.push({
            index: chunks.length,
            start: start,
            end: Math.min(start + size, total),
            spacer: null
        });
    }

    // Последний чанк мог быть неполным и дорасти новой страницей
    if (chunks.length) {
        var last = chunks[chunks.length - 1];
        last.end = Math.min(last.start + size, total);
    }
}

function initChunkObserver() {
    if (catalogState.chunkObserver) catalogState.chunkObserver.disconnect();

    catalogState.chunkObserver = new IntersectionObserver(function (entries) {
        var grew = false;
        for (var i = 0; i < entries.length; i++) {
            if (!entries[i].isIntersecting) continue;
            var ch = entries[i].target._chunk;
            // Порционно: сюда приходят при прокрутке, ждать кадр-другой можно
            if (ch && ch.spacer) { hydrateChunk(ch); grew = true; }
        }
        // Наблюдателей и кэш фокуса обновляет finishHydration — разворот теперь
        // заканчивается позже, чем возвращается hydrateChunk
        if (grew) scheduleChunkTrim();
    }, { root: getEl('main-container'), rootMargin: CHUNK_OBSERVER_MARGIN_PX + 'px 0px', threshold: 0 });
}

/**
 * Начинается и заканчивается ли чанк на границе СТРОКИ сетки.
 *
 * Распорка занимает всю ширину (grid-column: 1/-1). Если чанк начинается
 * посреди строки, карточки перед ним в этой же строке остаются сиротами, а
 * распорка уезжает на следующую строку — раскладка разъезжается, и замер
 * высоты по «первая.top … последняя.bottom» тоже врёт.
 *
 * Такое случается, когда число колонок изменилось уже после построения сетки:
 * его задаёт ui-customizer, а chunkSize считался один раз в renderCatalogGrid.
 * Ниже это лечит realignChunksToColumns(), а здесь стоит последний заслон.
 */
function chunkAlignedToRows(ch, cols) {
    if (!cols || cols < 1) return false;
    if (ch.start % cols !== 0) return false;
    // Последний чанк вправе быть неполным — он и так упирается в конец списка
    if (ch.end < catalogState.items.length && (ch.end - ch.start) % cols !== 0) return false;
    return true;
}

/**
 * Число колонок изменилось (настройки внешнего вида) — режем сетку заново.
 * Сначала разворачиваем всё, иначе прежние распорки останутся с чужой
 * геометрией, а их чанки — с чужими границами.
 */
function realignChunksToColumns() {
    var cols = (typeof getColumns === 'function' && getColumns()) || 0;
    if (!cols || !catalogState.chunks || !catalogState.chunks.length) return false;
    if (cols === catalogState.chunkCols) return false;

    var chunks = catalogState.chunks;
    for (var i = 0; i < chunks.length; i++) {
        if (chunks[i].spacer) hydrateChunk(chunks[i], true);   // нарезку считаем сразу
    }

    catalogState.chunks = [];
    catalogState.chunkCols = cols;
    catalogState.chunkSize = cols * CHUNK_ROWS;
    rebuildChunkRanges();

    if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
    updatePosterObservers();
    updateGridVisibilityWindow();
    return true;
}

/**
 * Отпустить постер удаляемой карточки.
 *
 * Просто выбросить узел из DOM мало: декодированный кадр (при 5 колонках это
 * примерно 210x315 в RGBA, то есть под четверть мегабайта) держится в памяти до
 * сборки мусора, а сворачиваем мы чанки по 25 карточек за раз. Снятый src
 * отпускает кадр сразу и заодно обрывает незавершённую загрузку — тот же приём,
 * что делает Lampa в onDestroy карточки.
 *
 * Обработчики снимаем не для порядка: onerror у постера из кэша возвращает
 * карточку наблюдателю (createCatalogCard), а карточки этой в сетке уже нет.
 */
function releaseCardPoster(card) {
    if (!card) return;
    var img = card.querySelector('img.catalog-poster-img');
    if (!img) return;
    img.onload = null;
    img.onerror = null;
    if (img.getAttribute('src')) img.removeAttribute('src');
    if (img.parentNode) img.parentNode.removeChild(img);
}

/** Свернуть чанк: карточки → одна распорка той же высоты */
/**
 * @param {number} [gapHint] зазор между строками, уже прочитанный вызывающей
 *        стороной. Свёртка идёт циклом (trimGridChunks), а readGridRowGap —
 *        это getComputedStyle: чтение стиля сразу после insertBefore и
 *        removeChild предыдущей итерации заставляет браузер пересчитать стили
 *        всей сетки синхронно, и так на каждый свёрнутый чанк. Зазор задаётся
 *        CSS сетки и от того, сколько карточек мы только что вынули, не
 *        зависит, поэтому читать его достаточно один раз на проход.
 */
function dehydrateChunk(ch, gapHint) {
    // Чанк в процессе разворота не сворачиваем: он дотечёт за пару кадров, и
    // следующий заход обрезки разберётся с ним уже как с обычным. Прерывать
    // на полпути значит остаться с половиной карточек и распоркой.
    if (!ch || ch.spacer || ch.hydrating) return false;
    var cols = (typeof getColumns === 'function' && getColumns()) || 0;
    if (!chunkAlignedToRows(ch, cols)) return false;

    var first = catalogState.cardElements[ch.start];
    var last = catalogState.cardElements[ch.end - 1];
    if (!first || !last || !first.isConnected || !last.isConnected) return false;

    /* Высота распорки и шаг её ужимания при развороте обязаны считаться по
     * ОДНОЙ линейке, иначе разворот сдвигает содержимое.
     *
     * Берём её из measureCatalogCardHeight (catalogState.rowBoxH), а не меряем
     * здесь. Изначально это было вынужденно: при content-visibility: auto
     * getBoundingClientRect у далёкого от кадра чанка отдавал не настоящую
     * высоту, а объявленный резерв contain-intrinsic-size. Свойство из CSS
     * убрали, и это конкретное расхождение ушло — но считать по линейке всё
     * равно правильнее: чтение геометрии стоит здесь посреди цикла с
     * insertBefore и removeChild, то есть ровно там, где синхронная раскладка
     * дороже всего.
     *
     * Опасение «посчитанная разъедется при правке плотности» снимается тем,
     * что и высота строки, и gap пересчитываются на каждую свёртку, а не
     * запоминаются один раз на сессию.
     *
     * Замера ещё нет (первая сетка, шрифт не приехал) — откатываемся на
     * измерение; шаг разворота тогда считается из него же, см. hydrateChunk. */
    var rows = Math.ceil((ch.end - ch.start) / cols);
    var gap = (typeof gapHint === 'number' && gapHint >= 0) ? gapHint : readGridRowGap();
    var boxH = catalogState.rowBoxH || 0;
    var height = (boxH > 0 && rows > 0)
        ? rows * boxH + (rows - 1) * gap
        : (last.getBoundingClientRect().bottom - first.getBoundingClientRect().top);
    if (!(height > 0)) return false;

    // Шаг сетки по вертикали: строка вместе с бордерами плюс зазор до следующей
    ch.rowStride = (boxH > 0) ? boxH + gap : 0;
    ch.gapH = gap;

    var spacer = document.createElement('div');
    spacer.className = 'catalog-chunk-spacer';
    spacer.style.cssText = 'grid-column:1/-1;height:' + height + 'px;';
    spacer._chunk = ch;
    // Запоминаем высоту числом: порционный разворот ужимает распорку по шагам,
    // и без этого ему пришлось бы читать offsetHeight — то есть форсировать
    // раскладку ровно в тот момент, когда мы стараемся её не трогать.
    ch.spacerH = height;

    var grid = getCatalogGridEl();
    if (!grid) return false;
    grid.insertBefore(spacer, first);

    // Свёрнутые карточки снимаем и с наблюдателей: обратно в сетку они не
    // вернутся (разворот создаёт новые), а наблюдатель держал бы их до
    // пересборки каталога и считал бы пересечения отсоединённых карточек на
    // каждом кадре прокрутки — чем дальше листали, тем больше
    var vo = catalogState.gridVisibilityObserver;
    var po = catalogState.posterObserver;
    for (var i = ch.start; i < ch.end; i++) {
        var card = catalogState.cardElements[i];
        if (card) {
            if (vo) { try { vo.unobserve(card); } catch (e) { } }
            if (po) { try { po.unobserve(card); } catch (e) { } }
            releaseCardPoster(card);
            if (card.parentNode === grid) grid.removeChild(card);
        }
        delete catalogState.cardElements[i];
    }

    ch.spacer = spacer;
    ch.filled = ch.start;       // заполнять снова с начала
    if (catalogState.chunkObserver) catalogState.chunkObserver.observe(spacer);
    return true;
}

/**
 * Развернуть чанк обратно: распорка → карточки.
 *
 * По умолчанию — ПОРЦИЯМИ, по одной строке сетки за кадр. Раньше все 25
 * карточек вставлялись одной операцией, и вёрстка с отрисовкой всей пачки
 * падали в тот же кадр — по зонду это и был главный кандидат на худший кадр
 * (200мс). Работы суммарно столько же, но она размазана по кадрам, а рывок
 * определяется пиком, а не суммой.
 *
 * Ключ к тому, чтобы прокрутка не дёргалась: распорка ужимается ровно на
 * высоту вставленной строки. Общая высота сетки не меняется ни на пиксель ни
 * в один момент времени. Высоту строки считаем один раз, делением высоты
 * распорки на число строк — карточки одинаковые, деление точное, и это
 * избавляет от чтения геометрии на каждой порции.
 *
 * @param {boolean} [immediate] развернуть целиком прямо сейчас. Нужно там, где
 *        карточки требуются в этой же задаче: чанк под фокусом и пересчёт
 *        нарезки при смене числа колонок.
 */
function hydrateChunk(ch, immediate) {
    if (!ch) return false;
    if (ch.hydrating) {
        // Уже течёт. Просят немедленно — дольём остаток синхронно.
        if (immediate) finishHydrationNow(ch);
        return true;
    }
    if (!ch.spacer) return false;

    var grid = getCatalogGridEl();
    var spacer = ch.spacer;
    if (!grid || spacer.parentNode !== grid) { ch.spacer = null; return false; }

    var cols = (typeof getColumns === 'function' && getColumns()) || 5;
    var total = ch.end - ch.start;

    if (typeof ch.filled !== 'number' || ch.filled < ch.start) ch.filled = ch.start;

    if (immediate || total <= cols || typeof requestAnimationFrame !== 'function') {
        insertChunkCards(ch, ch.filled, ch.end);
        finishHydration(ch);
        return true;
    }

    // Курсор заполнения держим на самом чанке: разворот можно прервать
    // (свернули сетку, сменили каталог), и тогда следующая попытка обязана
    // продолжить с места, а не вставить уже вставленные карточки заново.
    if (typeof ch.filled !== 'number' || ch.filled < ch.start) ch.filled = ch.start;

    // Высота распорки известна с момента свёртки; читаем элемент только если
    // её почему-то нет (распорка от прежнего состояния сетки)
    var h = (typeof ch.spacerH === 'number' && ch.spacerH > 0)
        ? ch.spacerH : spacer.offsetHeight;

    /* Шаг ужимания распорки — это ПОЛНЫЙ шаг сетки: высота строки плюс зазор.
     *
     * Раньше здесь стояло h / число_строк, и комментарий выше уверял, что общая
     * высота не меняется ни на пиксель. Это было не так: h = N*R + (N-1)*G, то
     * есть h/N = R + G*(N-1)/N — на G/N меньше настоящего шага. Каждая порция
     * добавляла эти G/N к высоте сетки, а снятие распорки в finishHydration
     * разом отдавало накопленное обратно. При движении ВНИЗ это происходит под
     * вьюпортом и не видно; при движении ВВЕРХ порционно растёт чанк НАД ним —
     * и всё видимое ползёт, а на последнем шаге прыгает. Это и была «ступенька».
     *
     * ch.rowStride посчитан при свёртке по той же линейке, что и сама распорка.
     * Его нет (распорка от прежнего состояния сетки) — восстанавливаем шаг из
     * высоты и зазора: (h + G) / N даёт ровно R + G. */
    var rowsTotal = Math.ceil(total / cols);
    var stride = ch.rowStride;
    if (!(stride > 0)) {
        var gapFallback = (typeof ch.gapH === 'number' && ch.gapH >= 0) ? ch.gapH : readGridRowGap();
        stride = rowsTotal > 0 ? (h + gapFallback) / rowsTotal : h;
    }

    ch.hydrating = {
        cols: cols,
        h: h,
        rowH: stride
    };
    scheduleHydrationStep(ch, ch.hydrating);
    return true;
}

/** Вставляет карточки [from, to) перед распоркой чанка */
function insertChunkCards(ch, from, to) {
    var grid = getCatalogGridEl();
    if (!grid || !ch.spacer || ch.spacer.parentNode !== grid) return;

    var frag = document.createDocumentFragment();
    var added = [];
    for (var i = from; i < to; i++) {
        var item = catalogState.items[i];
        if (!item) continue;
        var card = createCatalogCard(item, i);
        frag.appendChild(card);
        added.push(card);
    }
    grid.insertBefore(frag, ch.spacer);

    // Наблюдателям отдаём ровно то, что сейчас создали. Раньше это делал
    // finishHydration через updatePosterObservers + updateGridVisibilityWindow,
    // а те обходят querySelectorAll'ом ВСЮ сетку и дёргают querySelector на
    // каждой карточке — и всё это посреди движения по списку.
    observeNewGridCards(added);
}

/** Взять под наблюдение конкретные карточки, не обходя сетку целиком */
function observeNewGridCards(cards) {
    if (!cards || !cards.length) return;

    // Наблюдателя видимости может не быть вовсе (первая сетка) — этот путь
    // умеет создать его сам. Наблюдатель постеров так не умеет и без него
    // просто молчит, ровно как молчал прежний updatePosterObservers из
    // finishHydration: поднимает его initPosterLazyLoading.
    if (!catalogState.gridVisibilityObserver) updateGridVisibilityWindow();

    var po = catalogState.posterObserver;
    var vo = catalogState.gridVisibilityObserver;
    for (var i = 0; i < cards.length; i++) {
        var card = cards[i];
        if (po && card.dataset.posterRequested !== '1' && !card.querySelector('img.catalog-poster-img')) {
            try { po.observe(card); } catch (e) { }
        }
        if (vo) {
            card.classList.remove(OFFSCREEN_CLASS);
            if (gridRowLeader(card, catalogState.gridVisCols || 1)) {
                try { vo.observe(card); } catch (e) { }
            }
        }
    }
}

function hydrationStep(ch) {
    var st = ch.hydrating;
    if (!st) return;

    var grid = getCatalogGridEl();
    if (!grid || !ch.spacer || ch.spacer.parentNode !== grid) {
        ch.hydrating = null;
        ch.spacer = null;
        return;
    }

    var to = Math.min(ch.filled + st.cols, ch.end);
    insertChunkCards(ch, ch.filled, to);
    ch.filled = to;

    if (ch.filled >= ch.end) { finishHydration(ch); return; }

    // Ужимаем распорку на вставленную строку. Высоту ведём в переменной, а не
    // читаем из элемента: чтение здесь означало бы принудительную раскладку на
    // каждой порции, ровно то, от чего мы уходили в focusEl.
    st.h -= st.rowH;
    ch.spacer.style.height = Math.max(0, st.h) + 'px';

    scheduleHydrationStep(ch, st);
}

/** Следующая порция; разворот за это время могли отменить или закончить разом */
function scheduleHydrationStep(ch, st) {
    scheduleGridRow(ch.filled, ch.end, st.cols, CATALOG_CONSTANTS.HYDRATE_ROW_PACE_MS, function () {
        if (ch.hydrating === st) hydrationStep(ch);
    });
}

/** Долить остаток чанка синхронно — фокус пришёл раньше, чем мы дотекли */
function finishHydrationNow(ch) {
    var st = ch.hydrating;
    if (!st) return;
    insertChunkCards(ch, ch.filled, ch.end);
    finishHydration(ch);
}

/**
 * Разворот закончен: распорка больше не нужна.
 *
 * Здесь же — обновление наблюдателей и кэша фокуса. Раньше это делали сами
 * вызывающие сразу после hydrateChunk(), но теперь она возвращается ДО того,
 * как карточки появились, и знать про них может только этот момент.
 */
function finishHydration(ch) {
    var grid = getCatalogGridEl();
    var spacer = ch.spacer;

    if (spacer && spacer.parentNode === grid) {
        if (catalogState.chunkObserver) catalogState.chunkObserver.unobserve(spacer);
        grid.removeChild(spacer);
    }
    ch.spacer = null;
    ch.hydrating = null;
    ch.filled = ch.end;         // чанк заполнен целиком

    // Карточки взяты под наблюдение сразу при вставке (observeNewGridCards),
    // полный обход сетки здесь больше не нужен — он и был главной работой,
    // которая приходилась на пересечение границы чанка.
    if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
}

/** Отменить недотёкший разворот (чанк сворачивают или сетку выбрасывают) */
function cancelHydration(ch) {
    if (!ch || !ch.hydrating) return;
    ch.hydrating = null;
}

/** Чанк, ближайший к верху видимой области */
function viewportChunkIndex() {
    var mc = getEl('main-container');
    var chunks = catalogState.chunks;
    if (!mc || !chunks || !chunks.length) return -1;

    var viewTop = mc.getBoundingClientRect().top;
    var best = -1, bestDist = Infinity;
    for (var i = 0; i < chunks.length; i++) {
        if (chunks[i].spacer) continue;
        var card = catalogState.cardElements[chunks[i].start];
        if (!card || !card.isConnected) continue;
        var d = Math.abs(card.getBoundingClientRect().top - viewTop);
        if (d < bestDist) { bestDist = d; best = chunks[i].index; }
    }
    return best;
}

/**
 * Чанки, вокруг которых держим развёрнутое окно. Их ДВА, и это принципиально.
 *
 * Раньше якорь был один: чанк с фокусом, а видимая область — только запасной
 * путь на случай, когда фокуса в сетке нет вовсе. Для пульта этого хватало:
 * там фокус и есть то место, куда человек смотрит. Но колесом и пальцем можно
 * уехать сколь угодно далеко, НЕ трогая фокус, — и тогда обрезка считала
 * «далёким» ровно то, что у человека перед глазами, и сворачивала его.
 * Наблюдатель тут же разворачивал обратно (эти чанки в пределах
 * CHUNK_OBSERVER_MARGIN_PX от вьюпорта), следующая обрезка сворачивала снова —
 * и так по кругу. Это и есть мигание карточек при быстрой прокрутке: чанк
 * сворачивается и разворачивается.
 *
 * Поэтому защищаем оба места сразу — и фокус, и вьюпорт. Обычно это один и тот
 * же чанк, и ничего не меняется; расходятся они только при прокрутке мимо
 * фокуса, и вот тогда в DOM временно живёт до шести чанков вместо трёх. Это
 * честная цена: обе области действительно нужны — в одной человек читает,
 * в другую вернётся стрелкой.
 */
function anchorChunkIndexes() {
    var out = [];
    var size = catalogState.chunkSize || getChunkSize();

    var f = document.querySelector('#catalog-grid .torrent-card.catalog-card.focused');
    if (f && f.dataset.catalogIndex) {
        var idx = parseInt(f.dataset.catalogIndex, 10);
        if (!isNaN(idx)) out.push(Math.floor(idx / size));
    }

    var vp = viewportChunkIndex();
    if (vp !== -1 && out.indexOf(vp) === -1) out.push(vp);

    return out;
}

/** Расстояние до ближайшего якоря — по нему решаем, насколько чанк «далёкий» */
function chunkDistanceToAnchors(index, anchors) {
    var best = Infinity;
    for (var i = 0; i < anchors.length; i++) {
        var d = Math.abs(index - anchors[i]);
        if (d < best) best = d;
    }
    return best;
}

/** Отложить обрезку до конца навигации — как очередь постеров */
function scheduleChunkTrim() {
    if (catalogState.chunkTrimTimer) return;
    catalogState.chunkTrimTimer = setTimeout(function () {
        catalogState.chunkTrimTimer = null;
        trimGridChunks();
    }, CATALOG_CONSTANTS.ROW_POSTER_RETRY_MS);
}

function trimGridChunks() {
    realignChunksToColumns();
    var chunks = catalogState.chunks;
    if (!chunks || chunks.length <= CHUNK_HYDRATED_MAX) return;

    var live = [];
    for (var i = 0; i < chunks.length; i++) if (!chunks[i].spacer) live.push(chunks[i]);
    if (live.length <= CHUNK_HYDRATED_MAX) return;

    // Пока кнопку держат, едет твин, палец тянет список или дописывается
    // страница — DOM не трогаем
    if (catalogState.isLoadingMore || window.navHold || isCatalogScrollAnimating() || isGridScrolling()) {
        scheduleChunkTrim();
        return;
    }

    var anchors = anchorChunkIndexes();
    if (!anchors.length) return;    // не от чего отсчитывать «далёкий» чанк

    live.sort(function (a, b) {
        return chunkDistanceToAnchors(b.index, anchors) -
            chunkDistanceToAnchors(a.index, anchors);
    });

    // Запоминаем, где стоял фокус: CHUNK_FOCUS_GUARD его чанк защищает, но
    // защита строится вокруг anchorChunkIndexes(), а там фокуса может не
    // оказаться вовсе — тогда остаётся только вьюпорт. Если такое совпадёт с
    // моментом обрезки, карточка под фокусом может уехать вместе с чанком —
    // ниже поднимем.
    var focusedEl = document.querySelector('#catalog-grid .torrent-card.catalog-card.focused');
    var focusedIdx = focusedEl && focusedEl.dataset
        ? parseInt(focusedEl.dataset.catalogIndex, 10)
        : NaN;

    // Зазор строк — до цикла: внутри он читался бы через getComputedStyle
    // после вставок и удалений предыдущей итерации, то есть по принудительному
    // пересчёту стилей сетки на каждый свёрнутый чанк. Величина одна и та же
    // для всех итераций: её задаёт CSS сетки, а не её содержимое.
    var rowGap = readGridRowGap();

    // Сворачиваем ПО ОДНОМУ чанку за проход и сразу планируем следующий.
    // Прежде цикл убирал все лишние сразу: после долгого листания это разом
    // сотня с лишним карточек — отдельный рывок ровно в тот момент, когда
    // человек остановился и смотрит на экран.
    var removed = 0;
    for (var j = 0; j < live.length && live.length - removed > CHUNK_HYDRATED_KEEP; j++) {
        if (chunkDistanceToAnchors(live[j].index, anchors) <= CHUNK_FOCUS_GUARD) continue;
        if (dehydrateChunk(live[j], rowGap)) { removed++; break; }
    }

    if (!removed) return;
    if (live.length - removed > CHUNK_HYDRATED_KEEP) scheduleChunkTrim();

    if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
    // Обрезка карточек не добавляет — обходить сетку ради наблюдателя незачем,
    // свёрнутые он отпустил в dehydrateChunk. Нужен только сам наблюдатель
    if (!catalogState.gridVisibilityObserver) updateGridVisibilityWindow();

    // Самовосстановление фокуса. Экран без фокуса на телевизоре — это
    // намертво: пульт перестаёт что-либо делать, пока не сработает
    // setupFocusRescue. Возвращаем на ту же карточку, а если её чанк всё-таки
    // свернули — на ближайшую живую, но НЕ на первую в каталоге: прыжок
    // в начало списка хуже самой потери.
    var still = document.querySelector('#catalog-grid .torrent-card.catalog-card.focused');
    if (still && still.isConnected) return;

    var target = !isNaN(focusedIdx) ? catalogState.cardElements[focusedIdx] : null;
    if (!target || !target.isConnected) {
        var cards = document.querySelectorAll('#catalog-grid .torrent-card.catalog-card');
        var best = null, bestD = Infinity;
        for (var k = 0; k < cards.length; k++) {
            var n = parseInt(cards[k].dataset.catalogIndex, 10);
            if (isNaN(n)) continue;
            var d = isNaN(focusedIdx) ? k : Math.abs(n - focusedIdx);
            if (d < bestD) { bestD = d; best = cards[k]; }
        }
        target = best;
    }
    if (target && typeof focusEl === 'function') focusEl(target);
}

/**
 * Страховка на шаг вперёд: соседние с фокусом чанки обязаны быть развёрнуты.
 *
 * Разворачиванием вообще-то заведует наблюдатель (CHUNK_OBSERVER_MARGIN_PX даёт
 * запас примерно в три строки), но его колбэк приходит через кадр, а фокус
 * двигается синхронно. Здесь тот же приём, что и с оконной видимостью:
 * сфокусированный элемент готовим сами, не дожидаясь наблюдателя. Зовётся из
 * focusEl → revealCatalogElement на каждое перемещение по сетке, поэтому к
 * следующему нажатию соседний чанк уже на месте.
 */
function ensureChunksAroundFocus(card) {
    realignChunksToColumns();
    var chunks = catalogState.chunks;
    if (!chunks || !chunks.length || !card.dataset) return;

    var idx = parseInt(card.dataset.catalogIndex, 10);
    if (isNaN(idx)) return;

    var size = catalogState.chunkSize || getChunkSize();
    var here = Math.floor(idx / size);
    var grew = false;

    for (var i = here - 1; i <= here + 1; i++) {
        if (i < 0 || i >= chunks.length) continue;
        // Свой чанк — целиком и сейчас: фокус уже в нём, и следующий шаг стрелки
        // должен найти соседнюю карточку, а не подождать кадр. Соседние — порциями,
        // до них человек доберётся не раньше, чем через несколько нажатий.
        var now = (i === here);
        if (chunks[i].spacer || chunks[i].hydrating) {
            if (hydrateChunk(chunks[i], now)) grew = true;
        }
    }

    if (grew) {
        // Развернув чанк, мы увеличили окно, и хвост надо подрезать. Без этого
        // окно только росло — при движении по сетке чанки поднимались один за
        // другим и не сворачивались никогда, потому что обрезку планировали
        // лишь догрузка страницы и наблюдатель.
        // Наблюдателей и кэш фокуса обновляет finishHydration.
        scheduleChunkTrim();
    }
}

window.trimGridChunks = trimGridChunks;
// Зовёт ui-customizer сразу после смены настроек внешнего вида: число колонок
// могло измениться, и нарезку надо переложить под новые строки, не дожидаясь
// следующего нажатия пульта.
window.realignCatalogChunks = realignChunksToColumns;

function renderCatalogGrid() {
    var grid = getCatalogGridEl();
    if (!grid) return;
    ensureCatalogGridVisible();
    showCatalogGridView();
    grid.innerHTML = '';
    if (catalogState.items.length === 0) { showEmptyCatalog(); return; }
    addCatalogHeader(grid);

    // ⚡ Рендерим ВСЁ сразу — постеры загрузятся фоном через lazy loading
    var frag = document.createDocumentFragment();
    for (var i = 0; i < catalogState.items.length; i++) {
        frag.appendChild(createCatalogCard(catalogState.items[i], i));
    }
    grid.appendChild(frag);

    // Финализация
    if (catalogState.hasMore) addLoadMoreTrigger(grid);
    catalogState.loadedPostersCount = 0;
    if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
    resetDeferredPosters();   // индексы прошлой сетки больше не действительны
    resetGridChunks();
    catalogState.chunkCols = (typeof getColumns === 'function' && getColumns()) || 5;
    catalogState.chunkSize = catalogState.chunkCols * CHUNK_ROWS;
    rebuildChunkRanges();
    initChunkObserver();
    initChunkScrollWatch();
    initPosterLazyLoading();
    initGridVisibilityWindow();
    initLoadMoreObserver();
    loadInitialPosters();

    requestAnimationFrame(function () {
        measureCatalogCardHeight();   // высота ряда известна только после отрисовки
        watchCatalogCardHeight();     // ...а точная — когда приедет шрифт и устоятся стили
        if (AppState.currentScreen === 'catalog' && catalogState.currentCatalog) {
            if (typeof updateFocusableElements === 'function') updateFocusableElements();
            setTimeout(function () {
                if (typeof window.focusFirstCatalogCard === 'function') window.focusFirstCatalogCard();
            }, CATALOG_CONSTANTS.FOCUS_DELAY_MS);
        }
    });
}

/**
 * Вставить следующую строку карточек [from, to), когда это не помешает движению.
 *
 * Движение ведёт композитор, но каждая вставка — это новый коммит и
 * растеризация, и на слабом GPU они отбирают кадры у прокрутки. Проектор
 * Changhong M4000: обычный шаг шёл ровно, а шаг, на который приходилась
 * догрузка страницы, — с паузами 110–160 мс. Поэтому, пока до этих карточек
 * от фокуса больше двух строк, вставляем только на стоящей сетке и с
 * промежутком pace: строки подряд копят очередь на GPU, и она достаётся
 * следующим нажатиям. Фокус подошёл вплотную или листают пальцем, колесом —
 * по строке за кадр.
 */
function scheduleGridRow(from, to, cols, pace, cb) {
    var paced = false;
    function check() {
        if (gridRowsToFocus(from, to, cols) > 2 && !document.hidden) {
            if (isGridNavBusy()) { paced = false; requestAnimationFrame(check); return; }
            if (!paced) { paced = true; setTimeout(check, pace); return; }
        }
        cb();
    }
    requestAnimationFrame(check);
}

/** Сколько строк от фокуса до карточек [from, to); 0 — вплотную, фокуса нет или листают не пультом */
function gridRowsToFocus(from, to, cols) {
    if (Date.now() - _gridFreeScrollAt < 3000) return 0;
    var f = document.querySelector('#catalog-grid .catalog-card.focused');
    var idx = f ? parseInt(f.dataset.catalogIndex, 10) : NaN;
    if (isNaN(idx)) return 0;
    return (idx < from ? from - idx : (idx >= to ? idx - to + 1 : 0)) / cols;
}

/**
 * Дописать страницу в конец сетки — по строке за кадр.
 *
 * Раньше все 50 карточек вставлялись разом. При 8 колонках это рывок каждые
 * шесть строк: задача в 90–190 мс (Chrome, процессор замедлен вшестеро) против
 * обычных ~50 на нажатие. Догрузка начинается за LOAD_AHEAD_ROWS строк до конца,
 * так что порции успевают встать раньше, чем до них дойдёт фокус, даже
 * дожидаясь пауз между шагами (scheduleGridRow).
 *
 * Разом — когда страницы нужны немедленно (extendCatalogToSelected) и когда
 * приложение свёрнуто: requestAnimationFrame там не приходит.
 *
 * @returns {Promise<boolean>} страница встала целиком; false — вставку
 *          прервали (каталог сменили или сетку пересобрали). До этого
 *          вызывающий держит isLoadingMore, иначе «вниз» с последней готовой
 *          строки запросил бы следующую страницу поверх недописанной.
 */
function appendCatalogItems(newItems) {
    var grid = getCatalogGridEl();
    if (!grid) return Promise.resolve(false);
    showCatalogGridView();

    var old = getEl('load-more-trigger');
    if (old) old.remove();

    var start = catalogState.items.length - newItems.length;
    var currentCatalogKey = catalogState.currentCatalog;

    /* Страница дописывается в КОНЕЦ сетки, а rebuildChunkRanges ниже расширяет
     * границу последнего чанка. Если тот сейчас свёрнут, его распорка стоит
     * ПЕРЕД дописанными карточками — и следующий разворот пересоздаст узлы для
     * индексов, которые уже висят в DOM: получаются дубли и скачок высоты.
     * Достижимо всякий раз, когда страница не кратна размеру чанка, то есть при
     * любом числе колонок, кроме 5 и 10 (ITEMS_PER_PAGE = 50).
     * Разворачиваем целиком и сразу: дальше по функции карточки всё равно
     * создаются пачкой, отдельного кадра тут не сэкономить. */
    var lastChunk = catalogState.chunks.length
        ? catalogState.chunks[catalogState.chunks.length - 1] : null;
    if (lastChunk && (lastChunk.spacer || lastChunk.hydrating)) hydrateChunk(lastChunk, true);

    // Границы чанков — сразу: пока карточек чанка ещё нет, dehydrateChunk его
    // не свернёт, и дописывать мы будем не после распорки
    rebuildChunkRanges();

    var cols = (typeof getColumns === 'function' && getColumns()) || 5;
    var items = catalogState.items, gen = catalogState.gridGen, pos = 0;

    return new Promise(function (resolve) {
        function step() {
            // Сетку пересобрали (renderCatalogGrid рисует все items сам) или
            // каталог сменили — дописанное сюда легло бы дублями
            if (catalogState.items !== items || catalogState.gridGen !== gen ||
                catalogState.currentCatalog !== currentCatalogKey) { resolve(false); return; }

            var atOnce = catalogState.appendAtOnce || document.hidden || typeof requestAnimationFrame !== 'function';
            // Первая порция дополняет неполную последнюю строку
            var to = atOnce ? newItems.length
                : Math.min(newItems.length, pos + cols - ((start + pos) % cols));
            var frag = document.createDocumentFragment(), added = [];
            for (; pos < to; pos++) {
                var card = createCatalogCard(newItems[pos], start + pos);
                frag.appendChild(card);
                added.push(card);
            }
            grid.appendChild(frag);
            observeNewGridCards(added);
            if (typeof invalidateFocusCache === 'function') invalidateFocusCache();

            if (pos < newItems.length) { next(); return; }
            finishAppendCatalogItems(grid);
            resolve(true);
        }
        function next() { scheduleGridRow(start + pos, items.length, cols, CATALOG_CONSTANTS.APPEND_ROW_PACE_MS, step); }
        if (catalogState.appendAtOnce || document.hidden || typeof requestAnimationFrame !== 'function') step();
        else next();
    });
}

/** Страница дописана целиком: строка догрузки, наблюдатели, обрезка окна */
function finishAppendCatalogItems(grid) {
    if (catalogState.hasMore) addLoadMoreTrigger(grid);
    initLoadMoreObserver();

    // Сворачивание отложено до тишины
    scheduleChunkTrim();

    if (AppState.currentScreen === 'catalog' && catalogState.currentCatalog) {
        if (typeof updateFocusableElements === 'function') updateFocusableElements();
    }
}

/*
 * Строка под названием карточки сетки: «2026 · ★ 8 · Сериал». В сетке
 * категории год и оценку с постера убирают (styles.css: #catalog-grid), и они
 * переезжают сюда — на картинке не остаётся полупрозрачных плашек.
 * Классы для «Внешнего вида»: оценка — .rating-badge (её прячет «Показывать
 * рейтинги», размер — ползунок оценки), год — .catalog-sub-year («Показывать
 * год»). Тип — только если в списке есть и фильмы, и сериалы: в «Фильмах»
 * слово «Фильм» под каждой карточкой ничего не сообщает.
 */
function catalogItemsMixed() {
    var items = catalogState.items || [];
    if (catalogState._mixedOf === items && catalogState._mixedLen === items.length) return catalogState._mixed;
    var tv = false, movie = false;
    for (var i = 0; i < items.length && !(tv && movie); i++) {
        if ((items[i] && items[i].media_type) === 'tv') tv = true; else movie = true;
    }
    catalogState._mixedOf = items;
    catalogState._mixedLen = items.length;
    catalogState._mixed = tv && movie;
    return catalogState._mixed;
}

/**
 * mixed — показывать ли тип («Фильм»/«Сериал»); не задан — по составу открытой
 * категории (catalogItemsMixed). Выдача поиска TMDB передаёт его сама.
 */
function appendCatalogCardSub(card, year, rating, mt, mixed) {
    var info = card.querySelector('.torrent-info');
    if (!info) return;
    // Плашки года и полосы с оценкой и типом с постера — вон из DOM, а не только
    // display: none: их больше никто не трогает (createCardElement заполняет их
    // при сборке и забывает), а карточек в сетке сотни
    var poster = card.firstChild;
    var py = poster && poster.querySelector('.poster-year');
    var pb = poster && poster.querySelector('.poster-bar');
    if (py) poster.removeChild(py);
    if (pb) poster.removeChild(pb);
    var sub = document.createElement('div');
    sub.className = 'catalog-card-sub';
    var add = function (cls, text) {
        var s = document.createElement('span');
        s.className = cls;
        s.textContent = text;
        sub.appendChild(s);
    };
    if (mixed === undefined) mixed = catalogItemsMixed();
    // Точки — отдельными элементами: «Внешний вид» прячет год или оценку, и
    // точка уходит вместе с ними (.catalog-sub-dot-y / -r в ui-customizer.js)
    if (year) add('catalog-sub-year', year);
    // Точка между годом и оценкой уходит, если спрятан любой из них
    if (year && rating) add('catalog-sub-dot catalog-sub-dot-y catalog-sub-dot-r', '·');
    if (rating) add('rating-badge', rating);
    if (mixed) {
        if (rating) add('catalog-sub-dot catalog-sub-dot-r', '·');
        else if (year) add('catalog-sub-dot catalog-sub-dot-y', '·');
        add('catalog-sub-type', mt === 'tv' ? 'Сериал' : 'Фильм');
    }
    if (sub.firstChild) info.appendChild(sub);
}

window.appendCatalogCardSub = appendCatalogCardSub;

function createCatalogCard(item, index) {
    var title = getCatalogItemTitle(item);
    var mt = item.media_type || 'movie';
    var id = item.id;
    var rating = item.vote_average ? Math.round(item.vote_average * 10) / 10 : null;
    var cacheKey = id + '_' + mt;
    var cached = catalogState.posterCache.get(cacheKey);
    // Зеркало из кэша могло замолчать — тогда первым встанет другое
    if (cached) cached = getTmdbImageSources(cached)[0] || cached;
    var ratingColor = rating ? getRatingColor(rating) : '';

    // Адрес постера уже известен — рисуем картинку сразу, вместе с карточкой.
    //
    // Раньше `cached` здесь вычислялся и не использовался: карточка всегда
    // рождалась с пустым скелетом, а постер приезжал потом обычным конвейером.
    // Для первой отрисовки это незаметно, но чанковая виртуализация ПЕРЕСОЗДАЁТ
    // карточки при каждом развороте — и на быстрой прокрутке колесом или
    // пальцем карточка возвращалась пустой, ждала своей очереди на показ
    // (та придержана, пока идёт движение) и только потом получала постер
    // обратно. Со стороны это выглядит как мигание, а в отладчике — как
    // появляющаяся и исчезающая ссылка на картинку.
    //
    // Класс loaded ставим сразу: это не новый постер, а вернувшийся, проявлять
    // его нечему. Скелет остаётся под картинкой до её загрузки — она лежит
    // поверх (position: absolute в styles.css), так что пустой рамки не будет,
    // даже если браузер выкинул файл из своего кэша.
    var year = getCatalogItemYear(item);
    var card = createCardElement({
        className: 'catalog-card',
        dataset: {
            catalogIndex: index,
            title: title,
            mediaType: mt,
            tmdbId: id,
            itemId: item.id,
            rating: rating || '',
            numIndex: item.num_index !== undefined ? item.num_index : index
        },
        title: title.substring(0, 60) + (title.length > 60 ? '...' : ''),
        ratingText: rating || '',
        ratingColor: ratingColor,
        posterUrl: cached || '',
        metaType: mt === 'tv' ? 'Сериал' : 'Фильм',
        metaBadge: year || 'Каталог'
    });
    appendCatalogCardSub(card, year, rating, mt);
    // Вернувшийся постер: снимаем скелет, когда картинка встала, и откатываемся
    // на обычный конвейер, если адрес из кэша больше не отдаётся (умерло
    // зеркало) — конвейер умеет перебирать зеркала, а мы здесь нет.
    var readyImg = cached ? card.querySelector('img.catalog-poster-img') : null;
    if (readyImg) {
        card.dataset.posterRequested = '1';
        var dropSkeleton = function () {
            var ph = card.querySelector('.no-poster');
            if (ph && ph.parentNode) ph.parentNode.removeChild(ph);
        };
        // Зеркало из кэша молчит (ни load, ни error) — отдаём карточку обычному
        // пути сразу со следующего источника: у него свой сторож и перебор
        var readyTimer = null;
        if (readyImg.complete && readyImg.naturalWidth > 0) dropSkeleton();
        else readyTimer = setTimeout(function () {
            if (!readyImg.isConnected || (readyImg.complete && readyImg.naturalWidth > 0)) return;
            noteMirrorSilent(cached);
            var rest = getTmdbImageSources(cached);
            var next = rest[0] === cached ? rest[1] : rest[0];
            var box = card.querySelector('.torrent-poster');
            if (!next || !box) return;
            releaseCardPoster(card);
            updatePosterDOM(box, card.dataset.rating, next);
        }, CATALOG_CONSTANTS.POSTER_FIRST_TIMEOUT_MS);
        // Не затираем onload сборщика карточки: без img.decode() (Chrome < 64,
        // webOS 4) именно он проявляет постер — иначе картинка так и
        // оставалась прозрачной
        var revealOnload = readyImg.onload;
        readyImg.onload = function (e) {
            clearTimeout(readyTimer);
            noteMirrorAlive(cached);
            if (revealOnload) revealOnload.call(this, e);
            dropSkeleton();
        };
        readyImg.onerror = function () {
            if (readyImg.parentNode) readyImg.parentNode.removeChild(readyImg);
            card.dataset.posterRequested = '0';
            if (catalogState.posterObserver) {
                try { catalogState.posterObserver.observe(card); } catch (e) { }
            }
        };
    }

    catalogState.cardElements[index] = card;
    return card;
}

// Event Delegation для обоих видов каталога: карточки рядов лежат в #catalog-rows,
// карточки категории — в #catalog-grid, обработчик один и тот же.
function onCatalogViewClick(e) {
    // Карточка «Показать все» / папка категории
    var folder = e.target.closest('.catalog-folder-card');
    if (folder) {
        var fkey = folder.dataset.catalogKey;
        rememberRowEntry(fkey, folder);
        if (fkey === 'history') loadHistoryCatalog();
        else if (fkey === 'favorites') loadFavoritesCatalog();
        else loadCatalog(fkey);
        return;
    }

    var card = e.target.closest('.torrent-card.catalog-card');
    if (!card) return;

    // Режим сетки (открыт конкретный каталог)
    if (catalogState.currentCatalog) {
        var idx = parseInt(card.dataset.catalogIndex, 10);
        if (!isNaN(idx) && catalogState.items[idx]) onCatalogItemClick(catalogState.items[idx], idx);
        return;
    }

    // Режим рядов (список каталогов)
    var rkey = card.dataset.catalogKey;
    var itemIdx = parseInt(card.dataset.itemIndex, 10);
    if (rkey && !isNaN(itemIdx) && window.catalogRowsData &&
        window.catalogRowsData[rkey] && window.catalogRowsData[rkey][itemIdx]) {
        onRowItemClick(window.catalogRowsData[rkey][itemIdx], rkey, itemIdx);
    }
}

document.addEventListener('DOMContentLoaded', function () {
    var grid = getCatalogGridEl();
    if (grid) grid.addEventListener('click', onCatalogViewClick);
    var rows = getCatalogRowsEl();
    if (rows) rows.addEventListener('click', onCatalogViewClick);
});

function formatLastModifiedDate(iso) {
    if (!iso) return 'Дата неизвестна';
    var d = new Date(iso), now = new Date(), h = (now - d) / 3600000;
    var dd = ('0' + d.getDate()).slice(-2), mm = ('0' + (d.getMonth() + 1)).slice(-2), yy = d.getFullYear();
    var hh = ('0' + d.getHours()).slice(-2), min = ('0' + d.getMinutes()).slice(-2);
    var ago = h < 1 ? Math.floor(h * 60) + ' мин. назад' : h < 24 ? Math.floor(h) + ' ч. назад' : Math.floor(h / 24) + ' дн. назад';
    return dd + '.' + mm + '.' + yy + ' ' + hh + ':' + min + ' (' + ago + ')';
}

async function checkAndUpdateCatalogIfNeeded(id, iso) {
    if (!iso) return false;
    var h = (new Date() - new Date(iso)) / 3600000;
    if (h > CATALOG_CONSTANTS.CATALOG_UPDATE_THRESHOLD_HOURS) {
        try {
            var d = await safeFetch(SERVER_URL + '/api/catalog/' + id + '/update', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' }
            });
            if (d && d.success) {
                if (catalogState.currentCatalog === id) {
                    setTimeout(function () { loadCatalog(id); }, 500);
                }
                return true;
            }
        } catch (e) {
            console.error('Catalog update error:', e);
        }
    }
    return false;
}

function addCatalogHeader(grid) {
    var header = document.createElement('div');
    header.className = 'catalog-header';
    header.style.cssText = 'grid-column:1/-1;display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;padding:1px 20px;background:rgba(74,158,255,0.1);border-radius:16px;border:1px solid rgba(74,158,255,0.3);flex-wrap:wrap;gap:10px;';
    var name = (CATALOG_CONFIG[catalogState.currentCatalog] && CATALOG_CONFIG[catalogState.currentCatalog].name) || 'Каталог';
    // Фильмографии в CATALOG_CONFIG нет: её имя меняется от актёра к актёру.
    // Ниже по функции идёт запрос к /api/catalogs за датой обновления — для
    // фильмографии там ничего нет и быть не может, поэтому выходим раньше.
    if (catalogState.currentCatalog === 'extlist') {
        var ext = catalogState.extList || {};
        header.innerHTML =
            '<div class="fg-col-5" style="display:flex;flex-direction:column;gap:5px">' +
            '<span style="font-size:20px;font-weight:600;color:#4a9eff">' + escapeHtml(ext.title || 'Подборка') + '</span>' +
            (ext.subtitle ? '<div class="fg-row-15" style="display:flex;gap:15px;font-size:12px;color:#aaa"><span>' +
                escapeHtml(ext.subtitle) + '</span></div>' : '') +
            '</div>' +
            '<span style="font-size:14px;color:#aaa;background:rgba(0,0,0,0.3);padding:5px 12px;border-radius:20px">' +
            catalogState.items.length + '</span>';
        grid.appendChild(header);
        return;
    }
    if (catalogState.currentCatalog === 'person') {
        var pname = (catalogState.person && catalogState.person.name) || 'Фильмография';
        header.innerHTML =
            '<div class="fg-col-5" style="display:flex;flex-direction:column;gap:5px">' +
            '<span style="font-size:20px;font-weight:600;color:#4a9eff">' + escapeHtml(pname) + '</span>' +
            '<div class="fg-row-15" style="display:flex;gap:15px;font-size:12px;color:#aaa"><span>фильмы и сериалы с этим актёром</span></div>' +
            '</div>' +
            '<span style="font-size:14px;color:#aaa;background:rgba(0,0,0,0.3);padding:5px 12px;border-radius:20px">' +
            catalogState.items.length + '</span>';
        grid.appendChild(header);
        return;
    }
    if (catalogState.currentCatalog === 'history') {
        header.innerHTML = '<div class="fg-col-5" style="display:flex;flex-direction:column;gap:5px"><span style="font-size:20px;font-weight:600;color:#4a9eff">' + name + '</span><div class="fg-row-15" style="display:flex;gap:15px;font-size:12px;color:#aaa"><span>' + catalogState.items.length + ' записей</span></div></div>';
        var btn = getEl('clear-history-btn');
        if (btn) btn.onclick = clearHistory;
        grid.appendChild(header);
        return;
    }
    header.innerHTML = '<span style="font-size:20px;font-weight:600;color:#4a9eff">' + name + '</span><span style="font-size:14px;color:#aaa;background:rgba(0,0,0,0.3);padding:5px 12px;border-radius:20px">' + catalogState.items.length + ' / ' + (catalogState.totalItems || catalogState.items.length) + '</span>';
    grid.appendChild(header);
    safeFetch(SERVER_URL + '/api/catalogs').then(function (d) {
        if (d && d.success && d.catalogs) {
            var info = null;
            for (var i = 0; i < d.catalogs.length; i++) {
                if (d.catalogs[i].id === catalogState.currentCatalog) { info = d.catalogs[i]; break; }
            }
            if (info && info.lastModifiedISO) {
                checkAndUpdateCatalogIfNeeded(info.id, info.lastModifiedISO);
                header.innerHTML += '<div class="fg-row-15" style="display:flex;gap:15px;font-size:12px;color:#aaa;margin-top:4px"><span>' + formatLastModifiedDate(info.lastModifiedISO) + '</span></div>';
            }
        }
    });
}

function addLoadMoreTrigger(grid) {
    var t = document.createElement('div');
    t.id = 'load-more-trigger';
    t.className = 'load-more-trigger';
    t.style.cssText = 'grid-column:1/-1;height:50px;margin:20px 0;display:flex;align-items:center;justify-content:center;color:#aaa;font-size:14px;';
    t.innerHTML = '<div class="loading-spinner-small" style="width:20px;height:20px;border:2px solid rgba(74,158,255,0.2);border-top-color:#4a9eff;border-radius:50%;animation:spinner-rotate 1s infinite;margin-right:10px;display:none"></div><span>Загрузка дополнительных элементов...</span>';
    grid.appendChild(t);
}

function showEmptyCatalog() {
    var g = getCatalogGridEl();
    if (!g) return;
    showCatalogGridView();
    g.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:60px 20px"><div style="font-size:48px;margin-bottom:20px">🎬</div><div style="font-size:18px;color:#aaa">Каталог пуст</div></div>';
}

function initLoadMoreObserver() {
    if (catalogState.loadMoreObserver) catalogState.loadMoreObserver.disconnect();
    var t = getEl('load-more-trigger');
    if (!t) return;
    // Запас прокрутки — те же два ряда, что и у навигации пультом. Высоту ряда
    // знает measureCatalogCardHeight; до первого замера берём прежнюю константу.
    var rowH = catalogState.rowBoxH || 0;
    var margin = rowH > 0
        ? Math.round(rowH * CATALOG_CONSTANTS.PREFETCH_ROWS)
        : CATALOG_CONSTANTS.LOAD_MORE_MARGIN_PX;

    catalogState.loadMoreObserver = new IntersectionObserver(function (entries) {
        for (var i = 0; i < entries.length; i++) {
            if (entries[i].isIntersecting && catalogState.hasMore && !catalogState.isLoadingMore) {
                var sp = t.querySelector('.loading-spinner-small');
                if (sp) sp.style.display = 'inline-block';
                loadMoreCatalogItems().then(function () { if (sp) sp.style.display = 'none'; });
            }
        }
    }, { rootMargin: margin + 'px', threshold: 0.1 });
    catalogState.loadMoreObserver.observe(t);
}

// ==================== ПОСТЕРЫ ====================

// initPosterUnloading() удалён вместе с catalogState.unloadObserver.
//
// Он выгружал постеры карточек, ушедших дальше 1200px за экран, но вызовы были
// закомментированы в renderCatalogGrid и appendCatalogItems — наблюдатель не
// создавался никогда. При этом функцию продолжали оборачивать патчи из
// catalog-memory-fix.js и memory-fixes.js, а ветки с unloadObserver висели в
// их периодической уборке. Ту же работу сейчас делают оконная видимость
// (initGridVisibilityWindow) и content-visibility: auto в styles.css.
// Если выгрузка снова понадобится — писать её заново, а не воскрешать эту.

function loadInitialPosters() {
    var idxs = [];
    var limit = Math.min(
        CATALOG_CONSTANTS.POSTER_BATCH_SIZE,
        catalogState.items.length
    );

    for (var i = 0; i < limit; i++) {
        var it = catalogState.items[i];
        if (!it) continue;

        var card = catalogState.cardElements[i];
        if (!card) continue;

        if (card.querySelector('img.catalog-poster-img') || card.dataset.posterRequested === '1') continue;
        card.dataset.posterRequested = '1';

        // Быстрый путь — сразу, в очередь попадает только то, что требует запроса
        if (!loadPosterDirect(i, card)) idxs.push(i);
    }

    if (idxs.length > 0) {
        loadPosterBatch(idxs);
    }
}

/* ============ ПОСТЕРЫ ЖДУТ КОНЦА ПЕРЕХОДА НА ДРУГУЮ СТРОКУ ============
 *
 * При навигации вниз фокус переезжает на следующую строку тваном scrollTop
 * (focusEl -> scrollToElementIfNeeded -> Animations.scrollToIfNotVisible).
 * Ровно в это время IntersectionObserver сообщает о карточках новой строки, и
 * постеры вставляются и декодируются посреди анимации — переход дёргается.
 *
 * Поэтому пока тван идёт, индексы карточек складываются в posterDeferred, а
 * загрузка начинается сразу после его завершения: сначала переход, потом
 * картинки. Сигнал — Animations.isScrollTweening(main-container): он ровно
 * совпадает с «переход идёт» и остаётся false, когда прокрутка мгновенная
 * (duration 0, колесо мыши) — там ждать нечего, поведение прежнее.
 *
 * Первый экран (loadInitialPosters) и допечатка страниц (updatePosterObservers)
 * идут своими путями и не задерживаются: прокрутки в этот момент нет.
 */

/** Идёт ли сейчас твин прокрутки сетки */
function isCatalogScrollAnimating() {
    if (typeof Animations === 'undefined' || typeof Animations.isScrollTweening !== 'function') return false;
    var main = getEl('main-container');
    return !!main && Animations.isScrollTweening(main);
}

/**
 * Навигация по сетке в разгаре: либо едет твин прокрутки, либо кнопку держат.
 * Второе обязательно — твин теперь заканчивается ДО следующего шага серии
 * (шаги притормаживаются под скорость прокрутки, см. navStepUntil в
 * control.js), и по одному лишь isCatalogScrollAnimating постеры влезали бы
 * в каждую паузу между шагами.
 */
function isGridNavBusy() {
    return !!window.navHold || isCatalogScrollAnimating();
}

/** Откладывает постер карточки до конца перехода */
function deferPosterUntilScrollEnds(idx) {
    if (catalogState.posterDeferred.indexOf(idx) === -1) catalogState.posterDeferred.push(idx);
    scheduleDeferredPosters();
}

function scheduleDeferredPosters() {
    if (catalogState.posterDeferredRaf) return;
    if (typeof requestAnimationFrame !== 'function') { flushDeferredPosters(); return; }
    catalogState.posterDeferredRaf = requestAnimationFrame(deferredPostersStep);
}

function deferredPostersStep() {
    catalogState.posterDeferredRaf = 0;
    if (isGridNavBusy()) {
        // Сетку двигает композитор (FLIP, control.js) — ей не помешать: на
        // ходу ставим по POSTER_MOVING_PER_FRAME за кадр, ближние к фокусу
        // первыми, и пока листают, постеры уже видны. Файлы к этому моменту
        // обычно в кэше (prefetchGridPosters), так что это не сеть, а вставка.
        // Цена (эмулятор ТВ): при удержании кнопки фокус за 4 с проходит
        // 18–19 строк вместо 20 — основной поток занят вставкой; ровность
        // самого движения не страдает, его ведёт композитор. Ставить на ходу
        // только видимые строки пробовали — скорости не прибавило, а постеров
        // на ходу стало меньше
        if (gridPostersOnTheMove()) { flushDeferredPosters(CATALOG_CONSTANTS.POSTER_MOVING_PER_FRAME); return; }
        // Иначе пользователь ещё едет твином на основном потоке — ждём и этот
        // шаг, и всю серию
        scheduleDeferredPosters();
        return;
    }
    flushDeferredPosters();
}

/**
 * Можно ли ставить постеры сетки посреди движения. Да — когда сетку двигает
 * переход transform на композиторе (AppState.gridScrollTransform, flipApply в
 * control.js): работа основного потока его не останавливает. Твин scrollTop
 * (?gridtx=0) живёт на основном потоке — там по-прежнему ждём паузы.
 */
function gridPostersOnTheMove() {
    if (!window.AppState || !AppState.gridScrollTransform) return false;
    if (AppState.currentScreen === 'catalog') return !!catalogState.currentCatalog;
    // Выдача поиска TMDB: её постеры проявляются через ту же очередь
    // (updatePosterDOM → queuePosterReveal), а двигает её тот же FLIP
    if (AppState.currentScreen === 'search') {
        return typeof window.isFlipScroller === 'function' && window.isFlipScroller(getEl('search-results'));
    }
    return false;
}

/**
 * Отдаёт отложенное в обычный конвейер: быстрый путь вставляет картинку сразу,
 * остальное уходит в очередь. Порциями по POSTER_DEFERRED_PER_FRAME за кадр —
 * за долгую прокрутку накапливается больше карточек, чем стоит вставлять в
 * один кадр.
 *
 * Порция маленькая, потому что дорог сам СТАРТ загрузки, а не вставка узла:
 * img.src запускает запрос (ResourceFetcher::requestResource) в микрозадаче
 * того же кадра, и на эмуляторе Android TV это 5–7 мс на картинку. Порция в
 * POSTER_BATCH_SIZE = 15 давала кадры по 30–50 мс ровно в паузе между
 * нажатиями — на следующем шаге это виден рывок. По три за кадр отставание
 * в 15 карточек уходит за пять кадров, и каждый следующий кадр заново
 * спрашивает isGridNavBusy: зритель нажал снова — остаток ждёт.
 */
function flushDeferredPosters(perFrame) {
    var pending = catalogState.posterDeferred;
    if (!pending.length) return;

    // Ближние к фокусу — первыми. Раньше очередь шла сверху вниз, а пока
    // листают вниз, в неё копятся постеры всех проеханных строк: после
    // остановки первыми грузились строки, уже ушедшие за верх экрана, и до
    // видимых очередь добиралась через десяток кадров (замер: 12 строк вниз —
    // первые видимые постеры через ~150 мс после конца движения, теперь — в
    // первом же кадре)
    var focused = document.querySelector('#catalog-grid .torrent-card.focused');
    var center = focused ? parseInt(focused.dataset.catalogIndex, 10) : NaN;
    if (isNaN(center)) pending.sort(function (a, b) { return a - b; });
    else pending.sort(function (a, b) { return Math.abs(a - center) - Math.abs(b - center); });
    var chunk = pending.splice(0, perFrame || CATALOG_CONSTANTS.POSTER_DEFERRED_PER_FRAME);

    var slow = [];
    for (var i = 0; i < chunk.length; i++) {
        if (!catalogState.items[chunk[i]]) continue;
        if (!loadPosterDirect(chunk[i])) slow.push(chunk[i]);
    }
    for (var j = 0; j < slow.length; j++) addToPosterQueue(slow[j]);

    if (pending.length) scheduleDeferredPosters();
}

/** Сетка перерисована или каталог сменился — отложенные индексы больше не действительны */
function resetDeferredPosters() {
    if (catalogState.posterDeferredRaf && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(catalogState.posterDeferredRaf);
    }
    catalogState.posterDeferredRaf = 0;
    catalogState.posterDeferred.length = 0;
    dropGridPosterAhead();
    if (catalogState.posterBatchTimer) {
        clearTimeout(catalogState.posterBatchTimer);
        catalogState.posterBatchTimer = null;
    }
    dropPosterReveals();     // ждущие показа картинки — от прежней сетки
}

/**
 * Единственная точка входа в загрузку постера сетки: и наблюдатель, и запас
 * вперёд от фокуса (preloadGridPostersAhead) идут через неё, поэтому карточка
 * не может уехать в работу дважды.
 *
 * Навигация идёт — постер ждёт её конца. Не только твина: при зажатой кнопке
 * между шагами есть паузы, в которые прокрутка уже докрутилась, а движение
 * продолжается, и загрузка успевала влезть ровно туда (см. navHold в control.js).
 */
function requestGridPoster(idx, card) {
    if (!card) card = catalogState.cardElements[idx];
    if (!card || !card.dataset) return;
    if (card.dataset.posterRequested === '1') return;
    if (card.querySelector('img.catalog-poster-img')) return;
    if (isNaN(idx)) idx = parseInt(card.dataset.catalogIndex, 10);
    if (isNaN(idx) || !catalogState.items[idx]) return;

    card.dataset.posterRequested = '1';
    if (catalogState.posterObserver) {
        try { catalogState.posterObserver.unobserve(card); } catch (e) { }
    }

    // Всегда через отложенную очередь, даже когда навигация стоит: она отдаёт
    // постеры по POSTER_DEFERRED_PER_FRAME за кадр. Сюда приходят пачками —
    // наблюдатель сообщает о целой строке, preloadGridPostersAhead зовёт до
    // полутора десятков карточек разом, — и прямая вставка запускала столько же
    // загрузок в одной задаче (см. flushDeferredPosters). Задержка — кадр-два.
    deferPosterUntilScrollEnds(idx);
}

/**
 * Запас постеров вниз от фокуса: строка фокуса плюс GRID_POSTER_PRELOAD_ROWS
 * следующих. Наблюдатель отсчитывает свои 1200px от вьюпорта, а фокус ходит
 * быстрее прокрутки — на длинном спуске он приезжал в строку раньше, чем до неё
 * доходил наблюдатель. Зовётся из revealCatalogElement, то есть из focusEl на
 * каждое перемещение, сразу после ensureChunksAroundFocus: карточки нижних
 * строк к этому моменту уже подняты из чанков.
 *
 * Дороже это не выходит: помечённая карточка снимается с наблюдателя, а сама
 * загрузка всё так же ждёт паузы в навигации (requestGridPoster). Карточки,
 * которых ещё нет в DOM, просто пропускаются — их возьмёт следующий проход
 * или наблюдатель после разворачивания чанка.
 */
function preloadGridPostersAhead(card) {
    if (!card || !card.dataset || !catalogState.items.length) return;

    var idx = parseInt(card.dataset.catalogIndex, 10);
    if (isNaN(idx)) return;

    var cols = (typeof getColumns === 'function' && getColumns()) || 5;
    if (cols < 1) cols = 5;

    var start = Math.floor(idx / cols) * cols;
    var end = Math.min(
        start + cols * (CATALOG_CONSTANTS.GRID_POSTER_PRELOAD_ROWS + 1),
        catalogState.items.length
    );

    for (var i = start; i < end; i++) requestGridPoster(i, catalogState.cardElements[i]);
}

/**
 * Запас постеров вперёд — в паузу, а не в обработчик нажатия.
 *
 * preloadGridPostersAhead делает до полутора десятков вызовов requestGridPoster
 * на КАЖДОЕ перемещение фокуса, и всё это в том же обработчике клавиши, где
 * focusEl потом читает геометрию. Пока человек едет, толку от предзагрузки нет
 * всё равно: requestGridPoster на занятой навигации только складывает индексы
 * в posterDeferred. Ждём остановки и берём последнюю карточку — промежуточные
 * всё равно перекрыты запасом в GRID_POSTER_PRELOAD_ROWS строк.
 */
var gridPosterAheadTimer = null;
var gridPosterAheadCard = null;

function scheduleGridPosterAhead(card) {
    gridPosterAheadCard = card;
    if (gridPosterAheadTimer) return;
    gridPosterAheadTimer = setTimeout(runGridPosterAhead, CATALOG_CONSTANTS.ROW_POSTER_RETRY_MS);
}

function runGridPosterAhead() {
    gridPosterAheadTimer = null;
    var card = gridPosterAheadCard;
    if (!card || !card.isConnected) { gridPosterAheadCard = null; return; }
    if (isGridNavBusy() || isGridScrolling()) {
        gridPosterAheadTimer = setTimeout(runGridPosterAhead, CATALOG_CONSTANTS.ROW_POSTER_RETRY_MS);
        return;
    }
    gridPosterAheadCard = null;
    preloadGridPostersAhead(card);
}

/**
 * Постеры вокруг фокуса — в HTTP-кэш заранее, фоновым потоком
 * (poster-prefetch.js), И ПОСРЕДИ движения: основной поток это не трогает.
 *
 * Сама вставка постера по-прежнему ждёт паузы (requestGridPoster) — старт
 * загрузки и вставка на основном потоке, посреди твина прокрутки это рывки.
 * Но к паузе файл уже в кэше, и постер встаёт за кадр-два, а не после
 * сотен миллисекунд сети. Запас — GRID_PREFETCH_ROWS_AHEAD строк туда, куда
 * едем, и GRID_PREFETCH_ROWS_BEHIND обратно; карточек в DOM для этого не
 * нужно, адреса берутся из catalogState.items.
 */
function prefetchGridPosters(card) {
    if (!window.PosterPrefetch || !card || !card.dataset || !catalogState.items.length) return;
    var idx = parseInt(card.dataset.catalogIndex, 10);
    if (isNaN(idx)) return;
    var cols = (typeof getColumns === 'function' && getColumns()) || 5;
    if (cols < 1) cols = 5;

    var up = window.lastNavDirection === 'up';
    // Кнопку держат — фокус уезжает быстрее, чем скачиваются постеры, и
    // запаса в обычные строки к остановке не хватало
    var ahead = (window.navHold ? CATALOG_CONSTANTS.GRID_PREFETCH_ROWS_AHEAD_HOLD
        : CATALOG_CONSTANTS.GRID_PREFETCH_ROWS_AHEAD) * cols;
    var behind = CATALOG_CONSTANTS.GRID_PREFETCH_ROWS_BEHIND * cols;
    var rowStart = Math.floor(idx / cols) * cols;
    var from = Math.max(0, up ? rowStart - ahead : rowStart - behind);
    var to = Math.min(catalogState.items.length, up ? rowStart + cols + behind : rowStart + cols + ahead);

    var size = getPosterCardSize();
    var urls = [];
    // Ближние к фокусу — первыми: воркер ставит переданное в начало очереди
    // в том же порядке
    var order = [];
    for (var i = from; i < to; i++) order.push(i);
    order.sort(function (a, b) { return Math.abs(a - idx) - Math.abs(b - idx); });
    for (var k = 0; k < order.length; k++) {
        var item = catalogState.items[order[k]];
        if (item && item.poster_path) urls.push(getTmdbImageUrl(item.poster_path, size));
    }
    window.PosterPrefetch.want(urls);
}

/**
 * Кадр и логотип карточки фильма — заранее, пока фокус стоит на карточке
 * сетки. Ни одна загрузка не идёт через основной поток:
 *   • деталей в элементе каталога нет (кадра backdrop_path тоже), и их
 *     спрашивает CatalogWorker (fetchCatalogItemDetails, свой кэш в IndexedDB) —
 *     заодно открытие карточки не ждёт этот запрос;
 *   • сами картинки качает фоновый поток в HTTP-кэш (PosterPrefetch).
 * Карточка фильма потом ставит кадр (_loadBackdropDecoded) и логотип
 * (renderCinemaLogo) из кэша.
 *
 * Только когда фокус постоял DETAIL_ART_DWELL_MS и движения нет: на ходу
 * фокус проскакивает десятки карточек, а кадр — это ~150 КБ.
 */
var DETAIL_ART_DWELL_MS = 450;
var DETAIL_ART_DONE_MAX = 300;
var detailArtTimer = null;
var detailArtDone = {};
var detailArtDoneOrder = [];

function scheduleDetailArtPrefetch(card) {
    if (!window.PosterPrefetch || !card || !card.dataset) return;
    if (detailArtTimer) clearTimeout(detailArtTimer);
    detailArtTimer = setTimeout(function run() {
        detailArtTimer = null;
        if (!card.isConnected || !card.classList.contains('focused')) return;
        if (isGridNavBusy()) { detailArtTimer = setTimeout(run, DETAIL_ART_DWELL_MS); return; }
        var idx = parseInt(card.dataset.catalogIndex, 10);
        if (!isNaN(idx)) prefetchDetailArt(catalogState.items[idx]);
    }, DETAIL_ART_DWELL_MS);
}

function prefetchDetailArt(item) {
    if (!item || !item.id || !window.PosterPrefetch) return;
    var key = (item.media_type || 'movie') + ':' + item.id;
    if (detailArtDone[key]) return;
    detailArtDone[key] = true;
    detailArtDoneOrder.push(key);
    if (detailArtDoneOrder.length > DETAIL_ART_DONE_MAX) delete detailArtDone[detailArtDoneOrder.shift()];

    var send = function (src) {
        var urls = [];
        var bp = (src && src.backdrop_path) || item.backdrop_path;
        if (bp) urls.push(getTmdbImageUrl(bp, CATALOG_CONSTANTS.IMG_SIZES.BACKDROP));
        var logo = cinemaLogoUrl(item, src);
        if (logo) urls.push(logo);
        if (urls.length) window.PosterPrefetch.want(urls);
    };
    if (item.backdrop_path) { send(item); return; }
    Promise.resolve(fetchCatalogItemDetails(item)).then(send, function () {
        // Не вышло — пусть следующая задержка фокуса попробует снова
        delete detailArtDone[key];
    });
}

/** Сетка выброшена — ждущая карточка указывает в никуда */
function dropGridPosterAhead() {
    if (gridPosterAheadTimer) { clearTimeout(gridPosterAheadTimer); gridPosterAheadTimer = null; }
    gridPosterAheadCard = null;
}

function initPosterLazyLoading() {
    if (catalogState.posterObserver) catalogState.posterObserver.disconnect();
    catalogState.posterObserver = new IntersectionObserver(function (entries) {
        for (var i = 0; i < entries.length; i++) {
            if (!entries[i].isIntersecting) continue;
            var target = entries[i].target;
            requestGridPoster(parseInt(target.dataset.catalogIndex, 10), target);
        }
    }, { rootMargin: CATALOG_CONSTANTS.POSTER_OBSERVER_MARGIN_PX + 'px', threshold: 0.1 });
    var cards = document.querySelectorAll('#catalog-grid .torrent-card.catalog-card');
    for (var i = 0; i < cards.length; i++) {
        var it = catalogState.items[i];
        if (!it) continue;
        if (!cards[i].querySelector('img.catalog-poster-img') && cards[i].dataset.posterRequested !== '1') {
            catalogState.posterObserver.observe(cards[i]);
        }
    }
}

function updatePosterObservers() {
    if (!catalogState.posterObserver) return;
    var cards = document.querySelectorAll('#catalog-grid .torrent-card.catalog-card');
    for (var i = 0; i < cards.length; i++) {
        var it = catalogState.items[i];
        if (!it) continue;
        if (!cards[i].querySelector('img.catalog-poster-img') && cards[i].dataset.posterRequested !== '1') {
            try { catalogState.posterObserver.observe(cards[i]); } catch (e) { }
        }
    }
}

/**
 * Быстрый путь: у элемента уже есть poster_path, значит адрес известен сразу —
 * собираем его через то же зеркало-прокси, что и все остальные постеры
 * (getTmdbImageUrl, никаких прямых обращений к image.tmdb.org), и вставляем
 * картинку на месте, синхронно.
 *
 * Очередь, батчи и requestIdleCallback здесь не нужны: ничего асинхронного мы
 * не ждём — декодированием занимается сам браузер (img.decoding='async'), а
 * число одновременных HTTP-загрузок он же и ограничивает. Очередь остаётся для
 * медленного пути: элементов без poster_path, которым нужен запрос к Worker/TMDB.
 *
 * @returns {boolean} true — постер обработан, в очередь ставить не нужно
 */
function loadPosterDirect(idx, card) {
    if (!catalogState.currentCatalog) return false;

    var item = catalogState.items[idx];
    if (!item || !item.poster_path) return false;

    if (!card) card = catalogState.cardElements[idx];
    if (!card) return false;

    var div = card.querySelector('.torrent-poster');
    if (!div) return false;

    var url = getTmdbImageUrl(item.poster_path, getPosterCardSize());
    if (!url) return false;

    catalogState.posterCache.set(item.id + '_' + (item.media_type || 'movie'), url);
    card.dataset.posterRequested = '1';   // как в addToPosterQueue: карточка обработана
    updatePosterDOM(div, card.dataset.rating, url);
    return true;
}

function addToPosterQueue(idx) {
    var card = catalogState.cardElements[idx];
    if (card) card.dataset.posterRequested = '1';
    if (catalogState.posterLoadQueue.indexOf(idx) !== -1) return;
    catalogState.posterLoadQueue.push(idx);
    if (!catalogState.isPosterLoading) loadNextPosterBatch();
}

/**
 * Движение возобновилось — очередь ждёт следующей остановки.
 *
 * Таймер один на всю очередь: пока он взведён, повторные вызовы ничего не
 * добавляют, иначе каждая карточка, доехавшая до наблюдателя, заводила бы свой.
 */
function schedulePosterBatchRetry() {
    if (catalogState.posterBatchTimer) return;
    catalogState.posterBatchTimer = setTimeout(function () {
        catalogState.posterBatchTimer = null;
        loadNextPosterBatch();
    }, CATALOG_CONSTANTS.ROW_POSTER_RETRY_MS);
}

function loadNextPosterBatch() {
    if (catalogState.isPosterLoading || catalogState.posterLoadQueue.length === 0) return;

    // Человек снова поехал — новую пачку не начинаем. Раньше проверки здесь не
    // было вовсе: очередь пережидала только первую остановку, а стоило тронуться
    // снова — запросы, ответы и вставки шли прямо поверх прокрутки.
    if (isGridNavBusy()) { schedulePosterBatchRetry(); return; }

    catalogState.posterLoadQueue.sort(function (a, b) { return a - b; });
    var next = catalogState.posterLoadQueue.splice(0, catalogState.postersPerBatch);
    loadPosterBatch(next);
}

function loadPosterBatch(indices) {
    if (!indices || indices.length === 0) return;

    catalogState.isPosterLoading = true;

    var active = 0;
    var ptr = 0;
    var maxActive = CATALOG_CONSTANTS.MAX_POSTER_DECODES || 3;

    // requestIdleCallback без timeout браузер вправе откладывать сколько угодно,
    // пока телевизор занят скроллом или декодированием — постеры «капали».
    // Здесь остался только медленный путь (запросы к Worker/TMDB), но ждать его
    // бесконечно всё равно нельзя, поэтому задаём предельную задержку.
    function scheduleIdle(cb, timeout) {
        if (window.requestIdleCallback) window.requestIdleCallback(cb, { timeout: timeout });
        else setTimeout(cb, 16);
    }

    function next() {
        if (ptr >= indices.length && active === 0) {
            catalogState.isPosterLoading = false;

            if (catalogState.posterLoadQueue.length > 0) {
                scheduleIdle(loadNextPosterBatch, 200);
            }

            return;
        }

        // Движение возобновилось посреди пачки: уже запущенное доедет само (его
        // не остановить), а новое не начинаем. Таймер заводим только когда в
        // работе ничего не осталось — иначе повторный вызов придёт из .then()
        // завершившейся загрузки, и насосов стало бы несколько.
        if (ptr < indices.length && isGridNavBusy()) {
            if (active === 0) setTimeout(next, CATALOG_CONSTANTS.ROW_POSTER_RETRY_MS);
            return;
        }

        while (active < maxActive && ptr < indices.length) {
            active++;

            var index = indices[ptr];
            ptr++;

            loadPosterForIndex(index)
                .catch(function () {
                    // игнорируем ошибку отдельного постера
                })
                .then(function () {
                    active--;
                    scheduleIdle(next, 100);
                });
        }
    }

    next();
}

async function loadPosterForIndex(index) {
    var item = catalogState.items[index];
    if (!item) return;
    var card = catalogState.cardElements[index];
    if (!card) return;
    await loadCatalogPoster(card, getCatalogItemTitle(item), item.media_type || 'movie', item.id, index);
}

/**
 * Загружает постер для карточки с использованием LRU-кэша
 */
async function loadCatalogPoster(card, title, mt, id, index) {
    var div = card.querySelector('.torrent-poster');
    if (!div) return;
    var key = id + '_' + mt;
    // Каталог закрыли, пока постер стоял в очереди. Плашку не рисуем: надпись
    // «Каталог закрыт» доезжала до человека как ошибка на всех карточках сразу,
    // хотя это обычная гонка. Оставляем прежний placeholder — каталог, если
    // его откроют снова, соберёт сетку заново, с новыми карточками.
    if (!catalogState.currentCatalog) return;

    var item = catalogState.items[index];

    // ⚡ БЫСТРЫЙ ПУТЬ: если у item есть poster_path — сразу рендерим.
    // Обычно сюда уже не попадаем (loadPosterDirect отработал синхронно ещё в
    // колбэке observer'а), но путь оставлен для вызовов мимо очереди.
    // Размер — getPosterCardSize(), тот же, что ждёт updatePosterDOM,
    // иначе URL пересобирался бы там второй раз.
    if (item && item.poster_path) {
        var quickUrl = getTmdbImageUrl(item.poster_path, getPosterCardSize());
        if (quickUrl) {
            updatePosterDOM(div, card.dataset.rating, quickUrl);
            catalogState.posterCache.set(key, quickUrl);
            return;
        }
    }

    // Проверяем LRU-кэш
    var cached = catalogState.posterCache.get(key);
    if (cached) {
        updatePosterDOM(div, card.dataset.rating, cached);
        return;
    }

    // Проверяем TMDB-кэш
    var p = { id: id, type: mt };
    var cachedTmdb = getFromTmdbCache('poster', p);
    if (cachedTmdb && cachedTmdb.posterUrl) {
        var url = normalizePosterUrl(cachedTmdb.posterUrl);
        updatePosterDOM(div, card.dataset.rating, url);
        catalogState.posterCache.set(key, url);
        return;
    }

    // МЕДЛЕННЫЙ ПУТЬ: запросы к Worker / API
    try {
        var url = null;

        if (id && id !== 'undefined' && id !== 'null' && window.CatalogWorker) {
            try {
                var posterResult = await CatalogWorker.fetchPosterUrl(
                    id,
                    mt,
                    title,
                    getProtocolBase(),
                    getPosterCardSize()
                );

                if (posterResult && posterResult.posterUrl) {
                    url = normalizePosterUrl(posterResult.posterUrl);
                    saveToTmdbCache('poster', p, { posterUrl: url });
                }
            } catch (e) {
                console.warn('fetchPosterUrl worker error:', e);
            }
        }
        if (!url && window.tmdb && window.tmdb.searchPoster) {
            try {
                url = await window.tmdb.searchPoster(title, null, mt, true);
                if (url) saveToTmdbCache('poster', p, { posterUrl: url });
            } catch (e) {
                console.warn('searchPoster failed:', e);
            }
        }
        if (url) {
            catalogState.posterCache.set(key, url);
            updatePosterDOM(div, card.dataset.rating, url);
        } else {
            div.innerHTML = '<div class="no-poster">Нет постера</div>';
        }
    } catch (e) {
        console.warn('❌ Ошибка загрузки постера:', e.message);
        if (catalogState.currentCatalog) div.innerHTML = '<div class="no-poster">Нет постера</div>';
    }
}

function updatePosterDOM(div, rating, url) {
    if (!div || !url) {
        if (div) div.innerHTML = '<div class="no-poster">Нет постера</div>';
        return;
    }

    // URL уже собран нами под нужный размер (быстрый путь, posterCache,
    // normalizePosterUrl) — не пересобираем: это лишний разбор строки, а раньше
    // ещё и меняло зеркало, из-за чего в кэш попадал один адрес, а грузился другой.
    var size = getPosterCardSize();
    if (url.indexOf('/t/p/' + size + '/') === -1) {
        url = getTmdbImageUrl(url, size);
    }
    var sources = getTmdbImageSources(url);

    var img = new Image();
    img.className = 'catalog-poster-img';
    img.decoding = 'async';  // подсказка браузеру; настоящий декод ниже, через img.decode()
    img.alt = '';
    img.src = sources[0] || url;

    // Убираем старый контент
    var oldImg = div.querySelector('img.catalog-poster-img');
    if (oldImg) oldImg.remove();

    // Плейсхолдер-скелет НЕ снимаем здесь. Раньше снимали — и всё время, пока
    // идёт сеть (а это сотни миллисекунд), карточка стояла плоским фоном, после
    // чего постер проявлялся из пустоты. Теперь картинка лежит поверх скелета
    // (position: absolute в styles.css) и проявляется прямо на нём, а скелет
    // снимается уже после перехода — переход читается как кроссфейд.
    var placeholder = div.querySelector('.no-poster');

    // Вставляем сразу
    div.appendChild(img);

    // Само проявление ждёт паузы в навигации и своего кадра — та же очередь,
    // что у рядов. Картинку в DOM кладём сразу (её ищут проверки «постер уже
    // есть» в initPosterLazyLoading), но она прозрачна
    // и лежит поверх скелета, так что до показа ничего не стоит.
    //
    // Перед постановкой в очередь — img.decode() (Chromium 64+), как в
    // setRowPosterImg у рядов. Без него растр разворачивался в первом же кадре
    // проявления: прозрачный элемент Blink не рисует, а значит и не декодирует,
    // поэтому вся работа приходилась ровно на снятие opacity — на главный поток,
    // посреди перехода. decoding='async' тут не спасает, это только подсказка.
    // Теперь к моменту показа растр готов, и очереди остаётся дешёвая композиция.
    //
    // Ошибку декода отдаём тому же показу (как у рядов): битую картинку и так
    // перехватит onerror с переходом на следующее зеркало.
    function reveal() {
        queuePosterReveal(function () {
            if (!img.isConnected) return;
            showPosterImg(img);
            if (placeholder) dropPosterPlaceholder(placeholder);
        });
    }

    // Обработка ошибок: зеркало теперь выбирается детерминированно, поэтому
    // мёртвый хост ронял бы один и тот же набор постеров всегда — пробуем
    // остальные источники (getTmdbImageSources) и только потом сдаёмся.
    var sourceAt = 0;
    var watchdog = null;

    function stopWatchdog() {
        if (watchdog) { clearTimeout(watchdog); watchdog = null; }
    }

    // Сторож на молчащее зеркало (ни load, ни error) — сроки те же, что у рядов
    // (setRowPosterImg). Последний источник не ограничиваем: слот очереди сетка
    // не держит, а на медленной сети обрыв дал бы ложное «Нет постера».
    function armWatchdog(ms) {
        stopWatchdog();
        if (sourceAt >= sources.length - 1) return;
        watchdog = setTimeout(function () {
            watchdog = null;
            // Карточку свернули (releaseCardPoster) или картинка уже пришла
            if (!img.isConnected || (img.complete && img.naturalWidth > 0)) return;
            noteMirrorSilent(sources[sourceAt]);
            tryNextSource();
        }, ms);
    }

    function tryNextSource() {
        stopWatchdog();
        if (++sourceAt >= sources.length) return false;
        // Смена src сама обрывает прежнюю загрузку, обработчики те же
        img.src = sources[sourceAt];
        armWatchdog(CATALOG_CONSTANTS.POSTER_RETRY_TIMEOUT_MS);
        return true;
    }

    img.onload = function () {
        stopWatchdog();
        noteMirrorAlive(sources[sourceAt]);
        if (typeof img.decode === 'function') img.decode().then(reveal).catch(reveal);
        else reveal();
    };
    img.onerror = function () {
        if (tryNextSource()) return;
        if (div.isConnected && !div.querySelector('.no-poster')) {
            div.innerHTML = '<div class="no-poster">Нет постера</div>';
        }
    };
    armWatchdog(CATALOG_CONSTANTS.POSTER_FIRST_TIMEOUT_MS);
}

/**
 * Показать готовый постер: класс loaded снимает opacity: 0.
 *
 * Переходом — только если пульт молчит POSTER_FADE_QUIET_MS. Иначе постер
 * появляется сразу (poster-instant в styles.css).
 *
 * Почему: в Chrome 66 переход opacity — это анимация на композиторе, и на
 * время каждого проявления картинка поднимается в отдельный слой, а по
 * окончании опускается обратно. Оба раза браузер перестраивает дерево слоёв
 * (UpdateLayerTree) и перерисовывает карточку в новом слое. Проявления и так
 * ждут паузы в навигации (pumpPosterReveals), но пауза между нажатиями короче
 * самого перехода в 380 мс, и при листании рядов их шло по три-шесть
 * одновременно — ровно в момент следующего шага. Замер на эмуляторе Android TV
 * (20 шагов по рядам): кадров дольше 50 мс 73 → 35, длинных задач 36 → 13.
 *
 * Пока фокус движется, карточки и так едут, и плавности появления не видно;
 * когда зритель остановился, постеры снова проявляются кроссфейдом.
 */
function showPosterImg(img) {
    var quiet = Date.now() - (window.navStreakAt || 0);
    if (window.navHold || quiet < CATALOG_CONSTANTS.POSTER_FADE_QUIET_MS) {
        img.classList.add('poster-instant');
    }
    img.classList.add('loaded');
}

/**
 * Скелет под проявившимся постером. Ждём конца перехода — иначе снимать нечего
 * прятать, и кроссфейд превращается обратно во вспышку пустой карточки.
 *
 * По таймеру, а не по transitionend: событие не придёт, если карточку в этот
 * момент погасила оконная видимость (visibility: hidden переход не запускает),
 * и скелет остался бы под постером навсегда.
 */
function dropPosterPlaceholder(placeholder) {
    setTimeout(function () {
        if (placeholder && placeholder.parentNode) placeholder.remove();
    }, CATALOG_CONSTANTS.POSTER_FADE_MS + 60);
}

// ==================== ДЕТАЛЬНЫЙ ПРОСМОТР ====================
/**
 * Подготовка DOM для детального просмотра
 */
// ==================== КАРТОЧКА-«СЦЕНА» ====================
/*
 * Каталожная карточка разложена как кинотеатральная афиша: кадр стоит
 * неподвижно на весь экран, слева внизу логотип названия, строка «год ·
 * длительность · ★», плашки жанров и стран, кнопки и описание. Ниже, по
 * прокрутке пультом, — ленты «Режиссёр», «В главных ролях», «Похожие».
 * Оформление — #detail-view.catalog-detail-mode.detail-cinema в styles.css
 * (класс detail-cinema стоит в index.html постоянно, а в карточке торрента
 * без catalog-detail-mode правила не срабатывают).
 *
 * Блоки создаются один раз и живут всю сессию, как ленты актёров и похожих.
 * Ленты переезжают в общий нижний контейнер #detail-cinema-below — в какой
 * бы режим карточку ни открыли первым (ensureDetailActorsWrap в torrents.js
 * создаёт ленту актёров сразу за панелью).
 */
function ensureCinemaBlocks(panel) {
    if (!panel || !panel.parentElement) return null;
    if (!getEl('detail-cinema-head')) {
        var head = document.createElement('div');
        head.id = 'detail-cinema-head';
        head.className = 'detail-cinema-head';
        head.innerHTML =
            '<div class="detail-cinema-title">' +
            '<img id="detail-cinema-logo" class="detail-cinema-logo hidden" alt="">' +
            '<div id="detail-cinema-name" class="detail-cinema-name"></div>' +
            '</div>' +
            '<div id="detail-cinema-meta" class="detail-cinema-meta"></div>' +
            '<div id="detail-cinema-chips" class="detail-cinema-chips"></div>';
        panel.insertBefore(head, panel.firstChild);
    }
    if (!getEl('detail-cinema-score')) {
        var score = document.createElement('div');
        score.id = 'detail-cinema-score';
        score.className = 'detail-cinema-score';
        score.innerHTML =
            '<div id="detail-cinema-vote" class="detail-cinema-vote">' +
            '<div class="detail-cinema-ring">' +
            '<svg viewBox="0 0 36 36"><circle class="detail-cinema-ring-track" cx="18" cy="18" r="15.9155"></circle>' +
            '<circle id="detail-cinema-ring-bar" class="detail-cinema-ring-bar" cx="18" cy="18" r="15.9155"></circle></svg>' +
            '<span id="detail-cinema-ring-value" class="detail-cinema-ring-value"></span>' +
            '</div>' +
            '<div class="detail-cinema-vote-text">' +
            '<div class="detail-cinema-vote-label">Рейтинг<br>TMDB</div>' +
            '<div id="detail-cinema-vote-count" class="detail-cinema-vote-count"></div>' +
            '</div>' +
            '</div>' +
            '<div id="detail-cinema-ratings" class="detail-cinema-ratings"></div>' +
            '<div id="detail-cinema-badges" class="detail-cinema-badges"></div>';
        panel.parentElement.insertBefore(score, panel.nextSibling);
        watchCinemaScorePlace();
    }
    var below = getEl('detail-cinema-below');
    if (!below) {
        below = document.createElement('div');
        below.id = 'detail-cinema-below';
        below.className = 'detail-cinema-below';
        below.innerHTML =
            '<div id="catalog-detail-episodes-wrap" class="catalog-detail-episodes-wrap hidden">' +
            '<div class="catalog-detail-section-title">Серии</div>' +
            '<div id="catalog-detail-episodes" class="catalog-detail-episodes-grid"></div>' +
            '</div>' +
            '<div id="catalog-detail-crew-wrap" class="catalog-detail-crew-wrap hidden">' +
            '<div class="catalog-detail-section-title">Режиссёр</div>' +
            '<div id="catalog-detail-crew" class="catalog-detail-crew-grid"></div>' +
            '</div>' +
            '<div id="catalog-detail-collection-wrap" class="catalog-detail-collection-wrap hidden">' +
            '<div class="catalog-detail-section-title"></div>' +
            '<div id="catalog-detail-collection" class="catalog-detail-recommendations-grid"></div>' +
            '</div>';
        panel.parentElement.insertBefore(below, panel.nextSibling);
    }
    return below;
}

/** «2 ч 25 мин» / «45 мин» */
function formatCinemaRuntime(min) {
    min = Math.round(Number(min) || 0);
    if (min <= 0) return '';
    var h = Math.floor(min / 60), m = min % 60;
    if (!h) return m + ' мин';
    return h + ' ч' + (m ? ' ' + m + ' мин' : '');
}

function pluralRu(n, one, few, many) {
    var a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return many;
    if (b === 1) return one;
    if (b >= 2 && b <= 4) return few;
    return many;
}

/**
 * Логотип названия вместо текста — как на баннере главной (тот же размер
 * w500, значит, и тот же файл в HTTP-кэше). Пока он грузится, название не
 * показываем: иначе текст мелькал бы и сменялся картинкой. Не пришёл за
 * CINEMA_LOGO_WAIT_MS ни с одного зеркала — остаётся текст.
 *
 * Откуда логотип, по порядку: главная (HomeScreen.logoUrl) — она знает
 * логотипы всего, что показывала в баннере, и отдаёт адрес с того зеркала,
 * где картинка уже скачана, — файл придёт из HTTP-кэша; затем сам элемент
 * каталога (item.logo — парсер кладёт его в файл каталога, выбран по тем же
 * правилам, что и на сервере); и только если там нет — ответ /details TMDB,
 * как раньше. Своих запросов за логотипом карточка не делает.
 */
var cinemaLogoGen = 0;
var CINEMA_LOGO_WAIT_MS = 1500;

function cinemaLogoUrl(item, src) {
    var url = null;
    if (window.HomeScreen && typeof window.HomeScreen.logoUrl === 'function') {
        try { url = window.HomeScreen.logoUrl(item); } catch (e) { url = null; }
    }
    if (url) return url;
    var path = (item && item.logo && item.logo.file_path) || (src && src.logo && src.logo.file_path);
    return path ? getTmdbImageUrl(path, 'w500') : null;
}

function renderCinemaLogo(item, src) {
    var img = getEl('detail-cinema-logo'), name = getEl('detail-cinema-name');
    if (!img || !name) return;
    var mine = ++cinemaLogoGen;
    var url = cinemaLogoUrl(item, src);
    img.onload = img.onerror = null;
    img.classList.add('hidden');
    if (img.getAttribute('src')) img.removeAttribute('src');
    name.classList.remove('hidden');
    name.style.visibility = '';
    if (!url) return;

    var queue = _detailBackdropQueue(url);
    var at = 0;
    // Рамка логотипа — жёсткого размера (styles.css), поэтому место под него
    // занимаем сразу: раньше его держало невидимое название, оно ниже, и по
    // приходу картинки шапка вырастала, а кнопки и описание прыгали вниз
    img.style.visibility = 'hidden';
    img.classList.remove('hidden');
    name.classList.add('hidden');
    function showName() {
        img.classList.add('hidden');
        name.classList.remove('hidden');
    }
    var timer = setTimeout(function () {
        if (mine === cinemaLogoGen) showName();
    }, CINEMA_LOGO_WAIT_MS);
    var mirrorTimer = null;    // зеркало молчит — к следующему

    function next() {
        clearTimeout(mirrorTimer);
        if (mine !== cinemaLogoGen) return;
        if (at >= queue.length) { clearTimeout(timer); showName(); return; }
        img.src = queue[at++];
        if (at < queue.length) mirrorTimer = setTimeout(next, CATALOG_CONSTANTS.LOGO_GRACE_MS);
    }
    img.onload = function () {
        clearTimeout(mirrorTimer);
        if (mine !== cinemaLogoGen) return;
        if (!img.naturalWidth) { next(); return; }
        clearTimeout(timer);
        img.style.visibility = '';
        img.classList.remove('hidden');
        name.classList.add('hidden');
    };
    img.onerror = next;
    next();
}

/**
 * Блок справа внизу сцены, как на сайте TMDB: кругляш оценки зрителей (в
 * процентах, цвет по порогам TMDB), рейтинги Кинопоиска и IMDb (модуль
 * kinopoisk-collections с 3.4.0, догружаются после показа) и плашки —
 * возрастной рейтинг (поле certification, сервер с 1.0.58) и статус, если
 * фильм ещё не вышел или сериал закончился. На телефоне и экранах уже 16:10 блока нет (styles.css) —
 * оценка остаётся звездой в строке меты.
 */
var CINEMA_STATUS = {
    tv: {
        'Returning Series': 'Выходит', 'Ended': 'Завершён', 'Canceled': 'Отменён',
        'In Production': 'В производстве', 'Planned': 'Анонсирован', 'Pilot': 'Пилот'
    },
    movie: {
        'Post Production': 'Скоро выйдет', 'In Production': 'В производстве',
        'Planned': 'Анонсирован', 'Rumored': 'Анонсирован', 'Canceled': 'Отменён'
    }
};
/*
 * Где стоит блок оценки — на любом экране сразу за строкой меты, в одну
 * строку с ней: возраст, КП и IMDb рядом с годом и длительностью (блок
 * «Сцена: редизайн, все экраны» в styles.css). Раньше он стоял справа внизу
 * сцены, а на телефоне книжно — строкой под жанрами; узел переносим, а не
 * только перекрашиваем: в потоке шапки он должен идти за метой.
 */
function placeCinemaScore() {
    var box = getEl('detail-cinema-score'), meta = getEl('detail-cinema-meta');
    if (!box || !meta) return;
    if (box.previousSibling !== meta) meta.parentNode.insertBefore(box, meta.nextSibling);
}

function watchCinemaScorePlace() {
    placeCinemaScore();
}

function formatCinemaVotes(n) {
    // toLocaleString с группами разрядов в Chrome 66 на ТВ бывает без ru — руками
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + ' ' + pluralRu(n, 'голос', 'голоса', 'голосов');
}

// Рейтинги Кинопоиска и IMDb: «type_id» → {kp, imdb} | null (нет в Кинопоиске).
// Ответ модуль кэширует и сам, а здесь — чтобы повторное открытие карточки
// не ходило в сеть вовсе. Модуля нет (404) — больше не спрашиваем до перезагрузки
var cinemaKpRatings = {};
var cinemaKpUnavailable = false;
// Оценка TMDB открытой карточки — { key: 'movie_550', value: 8.4 } (renderCinemaScore)
var cinemaTmdbRating = { key: null, value: null };

function cinemaRatingsHtml(r) {
    var html = '';
    // TMDB — первой: оценки в одном месте, звезды в строке меты больше нет
    var box = getEl('detail-cinema-score');
    if (cinemaTmdbRating.value && box && box.getAttribute('data-key') === cinemaTmdbRating.key) {
        html += '<span class="detail-cinema-rating is-tmdb"><b>TMDB</b>' + cinemaTmdbRating.value.toFixed(1) + '</span>';
    }
    if (r && r.kp) html += '<span class="detail-cinema-rating is-kp"><b>КП</b>' + r.kp.toFixed(1) + '</span>';
    if (r && r.imdb) html += '<span class="detail-cinema-rating is-imdb"><b>IMDb</b>' + r.imdb.toFixed(1) + '</span>';
    // Оценка зрителей этого сервера — сразу за IMDb (userRatingBadgeHtml)
    html += userRatingBadgeHtml();
    return html;
}

function updateCinemaScoreVisibility() {
    var box = getEl('detail-cinema-score');
    if (!box) return;
    var vote = getEl('detail-cinema-vote'), ratings = getEl('detail-cinema-ratings'), badges = getEl('detail-cinema-badges');
    var any = (vote && vote.style.display !== 'none') || (ratings && ratings.innerHTML) || (badges && badges.innerHTML);
    box.style.display = any ? '' : 'none';
    updateCinemaHeadWrap();
}

// Телефон боком — тот же медиазапрос, что у правил cinema-head-wrapped
var CINEMA_PHONE_LANDSCAPE_MQ = '(orientation: landscape) and (max-height: 500px)';
var cinemaHeadWrapWatched = false;

/**
 * Телефон боком: блок оценок (возраст, статус, TMDB, КП, IMDb, «Зрители»)
 * перенёсся под строку сведений — лишний ряд сдвигал кнопки с подписями за
 * низ экрана. Класс cinema-head-wrapped отнимает у описания строку
 * (styles.css). CSS перенос не видит — меряем.
 */
function updateCinemaHeadWrap() {
    var dv = getEl('detail-view');
    if (!dv) return;
    if (!cinemaHeadWrapWatched) {
        cinemaHeadWrapWatched = true;
        window.addEventListener('resize', function () { updateCinemaHeadWrap(); });
    }
    var wrapped = false;
    var phone = window.matchMedia && window.matchMedia(CINEMA_PHONE_LANDSCAPE_MQ).matches;
    if (phone && dv.classList.contains('detail-cinema')) {
        var meta = getEl('detail-cinema-meta'), box = getEl('detail-cinema-score');
        if (meta && box && box.style.display !== 'none' && box.parentNode === meta.parentNode) {
            wrapped = box.getBoundingClientRect().top >= meta.getBoundingClientRect().bottom - 1;
        }
    }
    dv.classList.toggle('cinema-head-wrapped', wrapped);
}

function loadCinemaKpRating(key, type, id, imdb) {
    if (cinemaKpUnavailable) return;
    var url = '/api/kinopoisk/rating?type=' + encodeURIComponent(type) + '&id=' + encodeURIComponent(id) +
        (imdb ? '&imdb=' + encodeURIComponent(imdb) : '');
    // Через фоновый поток (BgFetch в poster-prefetch.js)
    (window.bgFetch ? window.bgFetch(url) : fetch(url)).then(function (resp) {
        if (resp.status === 404) { cinemaKpUnavailable = true; return null; }
        return resp.ok ? resp.json() : null;
    }).then(function (data) {
        if (!data || !data.success) return;
        var r = (data.kp || data.imdb) ? { kp: data.kp, imdb: data.imdb } : null;
        cinemaKpRatings[key] = r;
        // Пока ждали, могли открыть другую карточку
        var box = getEl('detail-cinema-score'), el = getEl('detail-cinema-ratings');
        if (!box || !el || box.getAttribute('data-key') !== key) return;
        el.innerHTML = cinemaRatingsHtml(r);
        updateCinemaScoreVisibility();
    })['catch'](function () { });
}

// ==================== ОЦЕНКИ ЗРИТЕЛЕЙ (модуль сервера user-ratings) ====================
//
// Строка из четырёх кнопок над кнопками действий карточки: «Огонь», «Лайк»,
// «Дизлайк», «Какашка» со счётчиками. Видят все, ставят только вошедшие в аккаунт, один
// раз на фильм (держит сервер). Иконки — встроенный SVG, а не эмодзи и не
// шрифт: на VIDAA (Chrome 66) эмодзи рисуются не везде, а нужных иконок в
// подключённом uicons-regular-rounded нет.
//
// Модуля нет (404) или сервер старый (501) — блок прячется и до перезагрузки
// больше не спрашивается. В карточке торрента блок спрятан CSS-ом.

var USER_RATING_KINDS = [
    { id: 'fire', title: 'Огонь', path: 'M12 2c.9 3.2-.9 5-2.3 6.6C8.3 10.2 7 11.9 7 14.3 7 17.5 9.2 20 12 20s5-2.5 5-5.4c0-2.1-.9-3.7-2-5-.3 1.5-1 2.5-2.1 3 .6-3.3-.1-7.2-.9-10.6z' },
    { id: 'like', title: 'Лайк', path: 'M2 21h3.5V9.5H2V21zM22 10.5c0-1.1-.9-2-2-2h-5.6l.9-4.3v-.3c0-.4-.2-.8-.4-1.1L13.8 2 7.6 8.2c-.4.4-.6.9-.6 1.4V19c0 1.1.9 2 2 2h8.2c.8 0 1.5-.5 1.8-1.2l2.8-6.6c.1-.2.2-.5.2-.7v-2z' },
    { id: 'dislike', title: 'Дизлайк', path: 'M22 3h-3.5v11.5H22V3zM2 13.5c0 1.1.9 2 2 2h5.6l-.9 4.3v.3c0 .4.2.8.4 1.1l1.1 1 6.2-6.2c.4-.4.6-.9.6-1.4V5c0-1.1-.9-2-2-2H6.8c-.8 0-1.5.5-1.8 1.2L2.2 10.8c-.1.2-.2.5-.2.7v2z' },
    { id: 'poo', title: 'Какашка', path: 'M12 2.5c.7 1.1.5 2.1-.3 2.8 2.3.1 3.9 1.3 3.9 2.9 0 .3 0 .5-.1.8 1.6.4 2.7 1.6 2.7 3 0 .4-.1.8-.3 1.1 1.9.4 3.2 1.8 3.2 3.4 0 2.1-2.1 3.8-4.6 3.8H7.5c-2.5 0-4.6-1.7-4.6-3.8 0-1.6 1.3-3 3.2-3.4-.2-.3-.3-.7-.3-1.1 0-1.4 1.1-2.6 2.7-3-.1-.3-.1-.5-.1-.8 0-1.4 1.3-2.5 3.1-2.8.5-.7.6-1.6.5-2.9z' }
];
var userRatingsUnavailable = false;   // 404 / 501: модуля нет или сервер старый
// Место под строку держим сразу, до ответа: иначе она появлялась в уже показанной
// карточке и поднимала название вверх. '0' — модуля на этом сервере нет (404)
var USER_RATINGS_SEEN_KEY = 'tsUserRatingsSeen';
var userRatingsSeen = (function () {
    try { return localStorage.getItem(USER_RATINGS_SEEN_KEY) !== '0'; } catch (e) { return true; }
})();
var userRatingsCache = {};            // «type_id» → ответ сервера
var userRatingsKey = null;            // карточка, для которой показан блок
var userRatingsBusy = false;          // голос в пути — второй клик не шлём

function userRatingTitle(id) {
    for (var i = 0; i < USER_RATING_KINDS.length; i++) if (USER_RATING_KINDS[i].id === id) return USER_RATING_KINDS[i].title;
    return id;
}

function userRatingsToast(text) {
    if (typeof window.showToast === 'function') window.showToast(text);
}

/**
 * Заголовки запросов к оценкам — с токеном входа (authToken), как у вкладки
 * «Аккаунт» (account.js). Сервер узнаёт пользователя по cookie ts_auth или по
 * Bearer, но cookie на устройстве может не быть (истекла, вход был до неё),
 * а сам Bearer config.js добавляет только в пакете Tizen. Без токена модуль
 * видел анонимный запрос — и вошедшему отвечал «оценки только для вошедших».
 */
function userRatingsHeaders(extra) {
    var h = extra || {};
    var token = typeof tsAuthToken === 'function' ? tsAuthToken() : '';
    if (token) h.Authorization = 'Bearer ' + token;
    return h;
}

/** Строка оценок прямо над строкой действий — создаётся один раз */
function ensureUserRatingsRow() {
    var row = getEl('catalog-user-ratings');
    if (row) return row;
    var actions = getEl('catalog-detail-actions');
    if (!actions || !actions.parentNode) return null;
    row = document.createElement('div');
    row.id = 'catalog-user-ratings';
    row.className = 'catalog-user-ratings hidden';
    var html = '';
    for (var i = 0; i < USER_RATING_KINDS.length; i++) {
        var k = USER_RATING_KINDS[i];
        html += '<button class="catalog-user-rating-btn is-' + k.id + '" data-rating="' + k.id + '" title="' + k.title + '" aria-label="' + k.title + '">' +
            '<svg class="catalog-user-rating-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="' + k.path + '"></path></svg>' +
            '<span class="catalog-user-rating-count">0</span></button>';
    }
    row.innerHTML = html;
    row.addEventListener('click', onUserRatingClick);
    // Вне строки действий: её кнопки (getDetailActionButtons) пульт обходит
    // как одну строку, а у оценок своя — над ней (getUserRatingButtons)
    actions.parentNode.insertBefore(row, actions);
    return row;
}

/** «Внешний вид → Убрать пользовательские оценки»: строку кнопок не показываем */
function userRatingsHiddenByUser() {
    try { return !!(window.UICustomizer && UICustomizer.getHideUserRatings && UICustomizer.getHideUserRatings()); }
    catch (e) { return false; }
}

/**
 * Галку переключили (ui-customizer.js: applySettings) — строка открытой
 * карточки прячется или возвращается сразу, без повторного открытия
 */
window.syncUserRatingsVisibility = function () {
    var row = getEl('catalog-user-ratings');
    if (!row) return;
    setUserRatingsVisible(row, !userRatingsUnavailable && !!(userRatingsKey && userRatingsCache[userRatingsKey]));
};

function setUserRatingsVisible(row, visible) {
    // Пользователь убрал оценки в настройках внешнего вида — ни кнопок, ни
    // места под них. Счётчики грузятся как прежде: плашка «Зрители» остаётся
    if (visible && userRatingsHiddenByUser()) visible = false;
    // Для вёрстки: на низком экране описание уступает строке оценок место
    // (styles.css, has-user-ratings) — :has() в Chrome 66 нет
    var dv = getEl('detail-view');
    if (dv) dv.classList.toggle('has-user-ratings', !!visible);
    if (!row || row.classList.contains('hidden') === !visible) return;
    row.classList.toggle('hidden', !visible);
    // Кнопки появились или пропали — пульт должен о них узнать
    if (typeof window.invalidateFocusCache === 'function') window.invalidateFocusCache();
}

/**
 * Оценка зрителей по 10-балльной шкале с десятыми, null — голосов нет.
 * Средний балл голоса (огонь +2, лайк +1, дизлайк −1, какашка −2, то есть
 * −2…+2) линейно в 0…10: (score / total + 2) × 2,5. Модуль с 1.0.1 отдаёт её
 * готовой (rating), для 1.0.0 считаем здесь по той же формуле.
 */
function userRatingScore(data) {
    if (!data || !data.total) return null;
    if (typeof data.rating === 'number') return data.rating;
    return Math.round((Number(data.score) / data.total + 2) * 25) / 10;
}

/** Плашка «Зрители 7.5» для открытой карточки — '' без голосов */
function userRatingBadgeHtml() {
    var data = userRatingsKey ? userRatingsCache[userRatingsKey] : null;
    var value = userRatingScore(data);
    if (value === null) return '';
    return '<span class="detail-cinema-rating is-users" title="Оценка зрителей: ' + data.total + ' ' +
        pluralRu(data.total, 'голос', 'голоса', 'голосов') + '"><b>Зрители</b>' + value.toFixed(1) + '</span>';
}

/**
 * Перерисовать плашки КП / IMDb / «Зрители» открытой карточки: оценки
 * зрителей приходят отдельно от Кинопоиска и меняются после голоса
 */
function refreshCinemaRatings() {
    var box = getEl('detail-cinema-score'), el = getEl('detail-cinema-ratings');
    if (!box || !el || !userRatingsKey || box.getAttribute('data-key') !== userRatingsKey) return;
    el.innerHTML = cinemaRatingsHtml(cinemaKpRatings.hasOwnProperty(userRatingsKey) ? cinemaKpRatings[userRatingsKey] : null);
    updateCinemaScoreVisibility();
}

function rememberUserRatingsSeen(seen) {
    if (userRatingsSeen === seen) return;
    userRatingsSeen = seen;
    try { localStorage.setItem(USER_RATINGS_SEEN_KEY, seen ? '1' : '0'); } catch (e) { }
}

/** Ответа ещё нет: строка на месте, цифры прошлой карточки не показываем */
function reserveUserRatings(row) {
    var btns = row.querySelectorAll('.catalog-user-rating-btn');
    for (var i = 0; i < btns.length; i++) {
        btns[i].querySelector('.catalog-user-rating-count').textContent = '0';
        btns[i].classList.remove('is-mine');
    }
    row.classList.remove('is-voted');
    row.classList.add('is-pending');
    setUserRatingsVisible(row, true);
}

function paintUserRatings(row, data) {
    row.classList.remove('is-pending');
    var btns = row.querySelectorAll('.catalog-user-rating-btn');
    for (var i = 0; i < btns.length; i++) {
        var id = btns[i].getAttribute('data-rating');
        var n = data.counts && data.counts[id] ? data.counts[id] : 0;
        btns[i].querySelector('.catalog-user-rating-count').textContent = String(n);
        btns[i].classList.toggle('is-mine', data.mine === id);
    }
    row.classList.toggle('is-voted', !!data.mine);
    setUserRatingsVisible(row, true);
    refreshCinemaRatings();
}

function loadUserRatings(key, type, id) {
    var url = '/api/user-ratings?type=' + encodeURIComponent(type) + '&id=' + encodeURIComponent(id);
    fetch(url, { headers: userRatingsHeaders() }).then(function (resp) {
        if (resp.status === 404 || resp.status === 501) { userRatingsUnavailable = true; rememberUserRatingsSeen(false); return null; }
        return resp.ok ? resp.json() : null;
    }).then(function (data) {
        var row = getEl('catalog-user-ratings');
        if (!row) return;
        if (!data || !data.success) {
            if (userRatingsUnavailable || (userRatingsKey === key && !userRatingsCache[key])) setUserRatingsVisible(row, false);
            return;
        }
        rememberUserRatingsSeen(true);
        userRatingsCache[key] = data;
        // Пока ждали, могли открыть другую карточку
        if (userRatingsKey === key) paintUserRatings(row, data);
    })['catch'](function () {
        // Сети нет — место под строку не держим
        var row = getEl('catalog-user-ratings');
        if (row && userRatingsKey === key && !userRatingsCache[key]) setUserRatingsVisible(row, false);
    });
}

/** Показать оценки карточки (зовёт renderCinemaScore на каждое открытие) */
function renderUserRatings(type, id) {
    var row = ensureUserRatingsRow();
    if (!row) return;
    if (userRatingsUnavailable || !id) { setUserRatingsVisible(row, false); return; }
    var key = type + '_' + id;
    if (userRatingsKey !== key) {
        userRatingsKey = key;
        row.setAttribute('data-type', type);
        row.setAttribute('data-id', String(id));
        // Из кэша — сразу, а свежие счётчики догрузятся: голосуют и другие
        if (userRatingsCache[key]) paintUserRatings(row, userRatingsCache[key]);
        else if (userRatingsSeen) reserveUserRatings(row);
        else setUserRatingsVisible(row, false);
    }
    loadUserRatings(key, type, id);
}

function onUserRatingClick(e) {
    var btn = e.target && e.target.closest ? e.target.closest('.catalog-user-rating-btn') : null;
    var row = getEl('catalog-user-ratings');
    if (!btn || !row) return;
    var rating = btn.getAttribute('data-rating');
    var key = userRatingsKey;
    var known = key ? userRatingsCache[key] : null;
    if (known && known.mine) { userRatingsToast('Вы уже оценили: ' + userRatingTitle(known.mine)); return; }
    // Вошёл ли — по ответу сервера (signedIn): он узнаёт и по cookie сессии,
    // а токена на устройстве может не быть. Ответа ещё нет — шлём голос, а
    // «не вошёл» скажет сам сервер (401)
    if (known && known.signedIn === false) {
        userRatingsToast('Оценки ставят только вошедшие в аккаунт: «Настройки → Аккаунт»');
        return;
    }
    if (userRatingsBusy) return;
    userRatingsBusy = true;
    fetch('/api/user-ratings', {
        method: 'POST',
        headers: userRatingsHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ type: row.getAttribute('data-type'), id: row.getAttribute('data-id'), rating: rating })
    }).then(function (resp) {
        return resp.json()['catch'](function () { return {}; }).then(function (data) { return { status: resp.status, data: data }; });
    }).then(function (r) {
        userRatingsBusy = false;
        var data = r.data || {};
        if (r.status === 401) { userRatingsToast('Оценки ставят только вошедшие в аккаунт: «Настройки → Аккаунт»'); return; }
        if (data.counts) {
            userRatingsCache[key] = data;
            if (userRatingsKey === key) paintUserRatings(row, data);
        }
        if (r.status === 409) { userRatingsToast('Вы уже оценили: ' + userRatingTitle(data.mine || rating)); return; }
        if (!data.success) { userRatingsToast(data.error || 'Оценка не сохранилась'); return; }
        userRatingsToast('Ваша оценка: ' + userRatingTitle(rating));
    })['catch'](function () {
        userRatingsBusy = false;
        userRatingsToast('Оценка не сохранилась: сервер не ответил');
    });
}

function renderCinemaScore(item, src) {
    var box = getEl('detail-cinema-score');
    if (!box) return;
    var type = (item.media_type || 'movie') === 'tv' ? 'tv' : 'movie';
    var id = src.id || item.id;
    var key = type + '_' + id;
    renderUserRatings(type, id);
    var ratingsEl = getEl('detail-cinema-ratings');
    box.setAttribute('data-key', key);
    // Оценка TMDB — первая плашка группы (cinemaRatingsHtml). Пишем на каждый
    // вызов: детали могут прийти позже краткой записи и уточнить её
    cinemaTmdbRating = { key: key, value: getSafeCatalogRating(src) || getSafeCatalogRating(item) };
    if (ratingsEl) {
        // TMDB и «Зрители» видны сразу, КП и IMDb добавятся с ответом модуля
        var hasKp = cinemaKpRatings.hasOwnProperty(key);
        ratingsEl.innerHTML = cinemaRatingsHtml(hasKp ? cinemaKpRatings[key] : null);
        if (!hasKp && id && ratingsEl.getAttribute('data-kp-key') !== key) {
            ratingsEl.setAttribute('data-kp-key', key);
            loadCinemaKpRating(key, type, id, src.imdb_id || '');
        }
    }
    var vote = Number(src.vote_average) || Number(item.vote_average) || 0;
    var count = Number(src.vote_count) || Number(item.vote_count) || 0;
    var pct = vote > 0 && vote <= 10 ? Math.round(vote * 10) : 0;

    var voteEl = getEl('detail-cinema-vote');
    if (voteEl) voteEl.style.display = pct ? '' : 'none';
    if (pct) {
        var bar = getEl('detail-cinema-ring-bar');
        if (bar) bar.setAttribute('stroke-dasharray', pct + ' 100');
        voteEl.className = 'detail-cinema-vote ' + (pct >= 70 ? 'is-high' : (pct >= 40 ? 'is-mid' : 'is-low'));
        var val = getEl('detail-cinema-ring-value');
        if (val) val.innerHTML = pct + '<sup>%</sup>';
        var cnt = getEl('detail-cinema-vote-count');
        if (cnt) cnt.textContent = count > 0 ? formatCinemaVotes(count) : '';
    }

    var badges = [];
    var cert = src.certification;
    if (cert && cert.value) badges.push('<span class="detail-cinema-badge is-cert">' + escapeHtml(String(cert.value)) + '</span>');
    var statuses = CINEMA_STATUS[(item.media_type || 'movie') === 'tv' ? 'tv' : 'movie'];
    var status = src.status && statuses[src.status];
    if (status) badges.push('<span class="detail-cinema-badge">' + escapeHtml(status) + '</span>');
    var badgesEl = getEl('detail-cinema-badges');
    if (badgesEl) badgesEl.innerHTML = badges.join('');
    updateCinemaScoreVisibility();
}

/** Шапка сцены: логотип или название, строка меты, плашки жанров и стран */
function renderCinemaHead(item, src) {
    if (!getEl('detail-cinema-head')) return;
    // Полные сведения открытой карточки — для расширений (IMDb, сезоны: js/extensions.js, detailMeta)
    AppState.currentDetailSource = src || null;
    var name = getEl('detail-cinema-name');
    if (name) name.textContent = getCatalogItemTitle(item);
    renderCinemaLogo(item, src);

    var parts = [];
    var year = getCatalogItemYear(src) || getCatalogItemYear(item);
    if (year) parts.push(escapeHtml(String(year)));
    if ((item.media_type || 'movie') === 'tv') {
        var ns = Number(src.number_of_seasons) || 0;
        if (ns) parts.push(ns + ' ' + pluralRu(ns, 'сезон', 'сезона', 'сезонов'));
    } else {
        var rt = formatCinemaRuntime(src.runtime);
        if (rt) parts.push(rt);
    }
    // Оценка TMDB — не звездой здесь, а первой плашкой в группе рейтингов
    // (cinemaRatingsHtml): TMDB, КП, IMDb и «Зрители» стоят вместе, а статус
    // и возраст (плашки блока оценки) — сразу за годом и длительностью
    var meta = getEl('detail-cinema-meta');
    if (meta) meta.innerHTML = parts.join('<span class="detail-cinema-dot">·</span>');

    var chips = [];
    var genres = getNormalizedCatalogGenres(src);
    for (var i = 0; i < genres.length && i < 3; i++) {
        chips.push(genres[i].charAt(0).toUpperCase() + genres[i].slice(1));
    }
    var countries = getCatalogCountries(src, 2);
    for (var j = 0; j < countries.length; j++) chips.push(countries[j]);
    var box = getEl('detail-cinema-chips');
    if (box) {
        var html = '';
        for (var k = 0; k < chips.length; k++) html += '<span class="detail-cinema-chip">' + escapeHtml(chips[k]) + '</span>';
        box.innerHTML = html;
    }
    renderCinemaScore(item, src);
}

/**
 * Режиссёр (у сериала — создатели) — широкими плитками той же разметки, что
 * у актёров. ОК открывает режиссёрскую фильмографию: id персоны с префиксом
 * «crew:» (см. parsePersonRef) — клик-обработчик актёров (setupDetailDelegation)
 * отрабатывает её без отдельной ветки.
 *
 * В «сцене» (cinemaPeopleMerged) отдельного ряда нет — ни на ТВ, ни на
 * телефоне: режиссёр — первой плиткой в ленте актёров (cinemaCrewAsActors),
 * один ряд «Режиссёр и актёры» и для глаз, и для пульта (ленты в control.js —
 * по одной на сетку).
 */
function detailCrewPeople(item, src) {
    var tv = (item.media_type || 'movie') === 'tv';
    var people = [], seen = {};
    var list = tv ? (src.created_by || []) : ((src.credits && src.credits.crew) || src.crew || []);
    for (var i = 0; i < list.length && people.length < CATALOG_CONSTANTS.MAX_CREW; i++) {
        var p = list[i];
        if (!p || !p.name || (!tv && p.job !== 'Director')) continue;
        if (seen[p.id || p.name]) continue;
        seen[p.id || p.name] = 1;
        people.push(p);
    }
    return people;
}

/** Режиссёр в ленте актёров — во всей «сцене» (блок «Сцена: редизайн, все экраны» в styles.css) */
function cinemaPeopleMerged() {
    return isCinemaCatalogDetail();
}

/** Режиссёры (создатели) в формате renderDetailActorCards — в начало ленты актёров */
function cinemaCrewAsActors(item, src) {
    var role = (item.media_type || 'movie') === 'tv' ? 'Создатель' : 'Режиссёр';
    var people = detailCrewPeople(item, src), out = [];
    for (var i = 0; i < people.length; i++) {
        out.push({
            id: people[i].id ? 'crew:' + people[i].id : '',
            name: people[i].name,
            character: role,
            profilePath: people[i].profile_path || '',
            crew: true
        });
    }
    return out;
}

function renderDetailCrew(item, src, merged) {
    var wrap = getEl('catalog-detail-crew-wrap'), grid = getEl('catalog-detail-crew');
    if (!wrap || !grid) return;
    if (merged) {
        // Режиссёр уже в ленте актёров — свой ряд гасим вместе с карточками
        if (grid._pool) for (var h = 0; h < grid._pool.length; h++) hideDetailCard(grid._pool[h]);
        wrap.classList.add('hidden');
        return;
    }
    var tv = (item.media_type || 'movie') === 'tv';
    var people = detailCrewPeople(item, src);
    var title = wrap.firstChild;
    if (title) title.textContent = tv
        ? (people.length > 1 ? 'Создатели' : 'Создатель')
        : (people.length > 1 ? 'Режиссёры' : 'Режиссёр');
    var role = tv ? 'Создатель' : 'Режиссёр';

    var pool = ensureDetailRowPool(grid, CATALOG_CONSTANTS.MAX_CREW, buildCrewCard);
    for (var j = 0; j < pool.length; j++) {
        var c = pool[j], pp = people[j];
        if (!pp) { hideDetailCard(c); continue; }
        if (pp.id) c.dataset.personId = 'crew:' + pp.id;
        c.dataset.personName = pp.name;
        c._name.textContent = pp.name;
        c._character.textContent = role;
        c._placeholder.textContent = 'Нет фото';
        setDetailCardPoster(c, pp.profile_path
            ? getTmdbImageUrl(pp.profile_path, CATALOG_CONSTANTS.IMG_SIZES.POSTER_SMALL)
            : '');
        c.classList.remove('hidden');
    }
    hideDetailRowMessage(grid);
    resetDetailRowScroll(grid);
    wrap.classList.toggle('hidden', !people.length);
}

function buildCrewCard() {
    var card = buildActorCard();
    card.className = 'catalog-actor-card catalog-crew-card';
    return card;
}

function setupDetailLayout(item, index, posterUrl) {
    catalogState.lastSelectedIndex = index;
    catalogState.lastSelectedId = item.id;
    var dv = getEl('detail-view'), mc = getEl('main-container');
    // Сохраняем и нулевую позицию: это валидное состояние, а не признак того,
    // что позиция ещё не была инициализирована.
    var savedScroll = mc ? mc.scrollTop : 0;
    AppState.backupScroll = savedScroll;
    if (AppState.currentScreen === 'catalog') {
        AppState.contentScroll = AppState.contentScroll || {};
        AppState.contentScroll.catalog = savedScroll;
    }
    var oldP = document.querySelector('.detail-progress');
    if (oldP) oldP.remove();
    var dh = document.querySelector('.detail-header');
    if (dh) dh.style.background = "rgba(255, 255, 255, 0.08)";
    var aw = getEl('catalog-detail-actors-wrap');
    var rw = getEl('catalog-detail-recommendations-wrap');
    if (!aw && getEl('catalog-detail-overview')) {
        var c = document.createElement('div');
        c.id = 'catalog-detail-actors-wrap';
        c.className = 'catalog-detail-actors-wrap';
        c.innerHTML = '<div class="catalog-detail-section-title">В главных ролях</div><div id="catalog-detail-actors" class="catalog-detail-actors-grid"></div>';
        getEl('catalog-detail-overview').parentElement.insertAdjacentElement('afterend', c);
        aw = c;
    }
    if (!rw && aw) {
        var c = document.createElement('div');
        c.id = 'catalog-detail-recommendations-wrap';
        c.className = 'catalog-detail-recommendations-wrap';
        c.innerHTML = '<div class="catalog-detail-section-title">Похожие фильмы</div><div id="catalog-detail-recommendations" class="catalog-detail-recommendations-grid"></div>';
        aw.insertAdjacentElement('afterend', c);
        rw = c;
    }
    var below = ensureCinemaBlocks(getEl('catalog-detail-overview') && getEl('catalog-detail-overview').parentElement);
    if (below) {
        if (aw && aw.parentNode !== below) below.appendChild(aw);
        if (rw && rw.parentNode !== below) below.appendChild(rw);
        var cw = getEl('catalog-detail-collection-wrap');
        if (cw && rw && cw.nextSibling !== rw) below.insertBefore(cw, rw);
    }
    var eps = getEl('catalog-detail-episodes-wrap');
    if (eps) eps.classList.add('hidden');
    var crew = getEl('catalog-detail-crew-wrap');
    if (crew) crew.classList.add('hidden');
    var coll = getEl('catalog-detail-collection-wrap');
    if (coll) coll.classList.add('hidden');
    enableDetailRowTransform(getEl('catalog-detail-episodes'));
    enableDetailRowTransform(getEl('catalog-detail-crew'));
    enableDetailRowTransform(getEl('catalog-detail-collection'));
    enableDetailRowTransform(getEl('catalog-detail-actors'));
    enableDetailRowTransform(getEl('catalog-detail-recommendations'));
    return { dv: dv, mc: mc, aw: aw, rw: rw, savedScroll: savedScroll };
}

/**
 * Ленты актёров и похожих — переходом transform на композиторе, как ряды
 * Главной (isTxScroller в control.js), а не твином scrollLeft на основном
 * потоке: лента едет ровно и тогда, когда тот занят постерами и фото актёров.
 *
 * Отдельного трека тут нет — карточки лежат прямо в ленте, поэтому трек —
 * сама лента (_txTrack = она же), а обрезает обёртка с заголовком
 * (row-tx-clip в styles.css). Пульт, колесо и палец ходят через
 * getScrollX/setScrollX и так. Обёртки и ленты живут всю сессию — включаем
 * один раз.
 */
function enableDetailRowTransform(grid) {
    if (!grid || grid._txTrack || !(window.AppState && AppState.homeRowTransform)) return;
    grid._txTrack = grid;
    grid.classList.add('row-tx-self');
    if (grid.parentNode && grid.parentNode.classList) grid.parentNode.classList.add('row-tx-clip');
}

/**
 * Рендер шапки детального просмотра (постер, заголовок, фон)
 */
function renderDetailHeader(item, posterUrl, details) {
    var pe = getEl('detail-poster');
    var te = getEl('detail-title-text');
    var se = getEl('detail-subtitle');
    var oe = getEl('catalog-detail-overview');
    var be = getEl('catalog-detail-backdrop');
    var title = getCatalogItemTitle(item);
    var mt = item.media_type || 'movie';

    te.textContent = title;

    if (se) {
        se.textContent = getCatalogItemSubtitle(item);
        se.classList.remove('hidden');
        se.style.display = 'block';
    }

    getEl('files-list').style.display = 'none';
    getEl('catalog-detail-extra').classList.remove('hidden');

    if (oe) {
        oe.textContent = 'Загрузка...';
        oe.classList.remove('hidden');
        oe.style.display = 'block';
    }

    var twInit = getEl('catalog-detail-trailers-wrap');
    var te2Init = getEl('catalog-detail-trailers');
    if (twInit) {
        twInit.classList.add('hidden');
        twInit.style.display = 'none';
    }
    if (te2Init) {
        te2Init.classList.add('hidden');
        te2Init.style.display = 'none';
    }

    //   Плейсхолдер для постера (мгновенно, без сети)
    var temp = posterUrl || catalogState.posterCache.get(item.id + '_' + mt) || '';
    pe.innerHTML = temp
        ? '<div class="catalog-poster-loading" style="width:100%;height:100%"></div>'
        : '<div class="no-poster">Нет постера</div>';

    updateCatalogWatchButton(title);

    var src = details || item || {};

    //   Постер через img.decode()
    var posterSrc = null;
    if (src.poster_path) {
        posterSrc = getTmdbImageUrl(src.poster_path, CATALOG_CONSTANTS.IMG_SIZES.POSTER_MEDIUM);
        catalogState.posterCache.set(item.id + '_' + mt, posterSrc);
    } else if (src.image && (src.image.original || src.image.medium)) {
        posterSrc = src.image.original || src.image.medium;
    } else if (temp) {
        posterSrc = temp;
    }

    if (posterSrc) {
        _loadImageDecoded(pe, posterSrc, 'poster');
    }

    if (se) {
        se.textContent = getCatalogItemSubtitle(item, src);
        se.classList.remove('hidden');
        se.style.display = 'block';
    }
    renderCinemaHead(item, src);

    if (oe) {
        oe.textContent = src.overview || item.overview || 'Описание пока недоступно';
        oe.classList.remove('hidden');
        oe.style.display = 'block';
    }

    // Backdrop через img.decode().
    // Сначала кадр из самого элемента каталога: парсер кладёт его в файл
    // каталога (backdrop_path, w1280) — тот же, что уже скачан для плитки и
    // баннера. Нет его (поиск, «похожие», старый файл каталога) — из ответа
    // /details, как раньше; ответ иногда приходит без кадра (обрезанный ответ
    // зеркала, запись из своего кэша) — тогда первый из backdrops.
    var bp = (item && item.backdrop_path) || src.backdrop_path ||
        (Array.isArray(src.backdrops) && src.backdrops[0] && src.backdrops[0].file_path);
    if (bp) {
        var bpUrl = getTmdbImageUrl(bp, CATALOG_CONSTANTS.IMG_SIZES.BACKDROP);
        _loadBackdropDecoded(be, bpUrl);
    } else {
        resetDetailBackdrop(be);
    }

    // Сброс кнопок для новой карточки
    resetDetailButtons();
}

// ==================== ФОНОВОЕ ВОСПРОИЗВЕДЕНИЕ ТРЕЙЛЕРА ====================

/**
 * Создаёт/показывает фоновое видео без звука.
 * webOnly — только <video> в странице: плеер Android ролик не открыл (cardNativeFailed)
 */
function startTrailerBackground(url, webOnly) {
    if (!url) return;
    stopTrailerBackground();

    var dv = getEl('detail-view');
    if (!dv) return;

    var nativeApi = webOnly ? null : cardNativeApi();
    if (nativeApi) {
        startCardNativeTrailer(nativeApi, url, dv);
        return;
    }

    var video = document.createElement('video');
    video.id = 'trailer-bg-video';
    video.muted = true;
    video.volume = 0;
    video.loop = true;
    video.autoplay = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    // Штатные контролы WebView не нужны совсем: на Android TV они и рисуют тот
    // самый значок «плей» во весь экран поверх пустого видео (остальное добивают
    // правила #trailer-bg-video::-webkit-media-controls* в styles.css)
    video.controls = false;
    video.removeAttribute('controls');
    video.setAttribute('disableremoteplayback', '');
    // visibility, а не только opacity: на Android TV видео живёт в отдельном слое,
    // и его собственная отрисовка прозрачность не всегда слушается. Слой снят,
    // пока не появится первый кадр (см. revealVideo ниже).
    video.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;object-fit:cover;opacity:0;visibility:hidden;pointer-events:none;transition:opacity 10s ease;';

    var backdrop = getEl('catalog-detail-backdrop');
    if (AppState) {
        AppState.trailerPlay = true;
    }

    if (backdrop && backdrop.parentNode === dv) {
        dv.insertBefore(video, backdrop);
    } else {
        dv.insertBefore(video, dv.firstChild);
    }

    // Скрываем backdrop, пока играет трейлер
    if (backdrop) backdrop.classList.add('hidden');
    dv.classList.add('hide-before');

    // ★ Плавное угасание cde / subtitle / back-btn за 10 секунд
    fadeCardTrailerChrome(false);

    rutubeTrailerState.bgVideo = video;

    // ★ Плавное нарастание громкости: 0 → 100 за 10 секунд
    var volumeStarted = false;
    function startVolumeFade() {
        if (volumeStarted) return;
        volumeStarted = true;
        video.muted = false;
        video.volume = 0;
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

    // Запуск HLS или прямого URL
    if (trailerUsesHlsJs()) {
        var hls = new Hls({
            maxBufferSize: 30 * 1024 * 1024,
            maxBufferLength: 10,
            startLevel: 2,
            enableWorker: true
        });
        hls.loadSource(wrapRutubeHls(url));
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, function () {
            video.play().catch(function () { });
        });
        video._hls = hls;
    } else {
        setTrailerVideoSrc(video, url);
        video.play().catch(function () { });
    }

    // Показ видео — только когда есть первый кадр, иначе WebView успевает
    // нарисовать поверх пустого элемента свой значок «плей»
    function revealVideo() {
        if (rutubeTrailerState.bgVideo !== video) return;
        video.style.visibility = 'visible';
        video.style.opacity = '1';
    }

    // ★ Нарастание звука — когда видео реально заиграло
    video.addEventListener('playing', function () {
        revealVideo();
        startVolumeFade();
    });
    video.addEventListener('timeupdate', function () {
        // playing на части устройств приходит раньше первого кадра
        if (video.currentTime > 0) revealVideo();
        startVolumeFade();
    });
}

/**
 * Останавливает и удаляет фоновое видео, возвращает backdrop
 */
function stopTrailerBackground() {
    var video = rutubeTrailerState.bgVideo || getEl('trailer-bg-video');
    if (AppState) {
        AppState.trailerPlay = false;
    }
    if (video && video._nativeTrailer) {
        stopCardNativeTrailer(video);
    } else if (video) {
        if (video._volumeTimer) {
            clearInterval(video._volumeTimer);
            video._volumeTimer = null;
        }
        if (video._hls) {
            video._hls.destroy();
            video._hls = null;
        }
        try { video.pause(); } catch (e) { }
        video.removeAttribute('src');
        try { video.load(); } catch (e) { }
        if (video.parentNode) video.parentNode.removeChild(video);
    }
    rutubeTrailerState.bgVideo = null;

    var backdrop = getEl('catalog-detail-backdrop');

    // ★ Плавное возвращение cde / subtitle / back-btn за 1,5 секунды
    fadeCardTrailerChrome(true);

    if (backdrop) backdrop.classList.remove('hidden');
    var dv = getEl('detail-view');
    if (dv) dv.classList.remove('hide-before');
}
window.stopTrailerBackground = stopTrailerBackground;

// ==================== ТРЕЙЛЕР КАРТОЧКИ ПЛЕЕРОМ ANDROID ====================

/**
 * В приложении Android (с 1.1.49) фоновый трейлер карточки играет тот же плеер
 * Media3 под WebView, что и трейлер баннера главной (HeroTrailer.kt, методы
 * AndroidJS.heroTrailer*): не hls.js с MSE на главном потоке страницы и не
 * перерисовка всего WebView на каждый кадр видео.
 *
 * Кадр лежит ПОД страницей, поэтому на время трейлера карточка прозрачна
 * (html.card-native-hole в styles.css), а то, что было под ней (главная,
 * каталог, поиск), скрыто — под страницей чёрная подложка приложения.
 * Прозрачностью кадра страница не управляет, поэтому проявление идёт наоборот:
 * над кадром гаснут чёрная пелена (.card-native-fade) и кадр фона карточки —
 * фон плавно затухает, ролик плавно выходит вперёд, за те же 10 секунд, что и
 * <video> в браузере. Подписи гаснут и звук нарастает, как раньше.
 *
 * Плеер в приложении один на баннер и карточку. Номера запусков у карточки —
 * от CARD_NATIVE_FIRST_ID, у баннера (home.js) — с единицы: команды и события
 * чужого номера не путаются. Событие приходит в window.onAndroidHeroTrailer —
 * его ставит home.js, мы встаём перед ним (hookCardNativeEvents).
 * Выключается вместе с баннером: localStorage.heroNativeTrailer = '0'.
 */
var CARD_NATIVE_FIRST_ID = 1000000;
var CARD_NATIVE_STOP_DELAY_MS = 120;    // как NATIVE_STOP_DELAY_MS в home.js
var CARD_TRAILER_FADE_S = 10;
var cardNative = { seq: CARD_NATIVE_FIRST_ID, video: null, syncQueued: false, listening: false };

function cardNativeApi() {
    if (!(window.AndroidJS && typeof AndroidJS.heroTrailerStart === 'function')) return null;
    try { if (localStorage.getItem('heroNativeTrailer') === '0') return null; } catch (e) { }
    return AndroidJS;
}

/** Подписи карточки (описание, подзаголовок, «Назад»): гаснут за 10 с, возвращаются за 1,5 с */
function fadeCardTrailerChrome(show) {
    var els = [getEl('catalog-detail-extra'), getEl('detail-subtitle'), getEl('back-from-detail')];
    for (var i = 0; i < els.length; i++) {
        (function (el) {
            if (!el) return;
            el.style.transition = show ? 'opacity 1.5s ease' : 'opacity ' + CARD_TRAILER_FADE_S + 's ease';
            requestAnimationFrame(function () {
                requestAnimationFrame(function () {
                    el.style.opacity = show ? '1' : '0';
                });
            });
        })(els[i]);
    }
}

function startCardNativeTrailer(api, url, dv) {
    var backdrop = getEl('catalog-detail-backdrop');
    // Место кадра — как у <video>: на весь #detail-view, прокручивается с ним
    var holder = document.createElement('div');
    holder.id = 'trailer-bg-video';
    holder._nativeTrailer = true;
    holder._url = url;
    holder.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;pointer-events:none;';
    // Чёрная пелена над кадром — то, чем был чёрный фон карточки, пока ролик не проявился
    var cover = document.createElement('div');
    cover.className = 'card-native-fade';
    holder._cover = cover;
    var anchor = backdrop && backdrop.parentNode === dv ? backdrop : dv.firstChild;
    dv.insertBefore(holder, anchor);
    dv.insertBefore(cover, anchor);   // раньше кадра фона — рисуется под ним

    if (AppState) AppState.trailerPlay = true;
    dv.classList.add('hide-before');
    fadeCardTrailerChrome(false);
    rutubeTrailerState.bgVideo = holder;

    hookCardNativeEvents();
    listenCardNativeLayout();
    holder._ntId = ++cardNative.seq;
    cardNative.video = holder;
    var a = document.createElement('a');
    a.href = wrapRutubeHls(url);
    var r = holder.getBoundingClientRect();
    var ok = false;
    try {
        ok = api.heroTrailerStart(holder._ntId, a.href, true, r.left, r.top, r.width, r.height, window.innerWidth);
    } catch (e) { ok = false; }
    if (!ok) {
        cardNativeFailed(holder);
        return;
    }
    if (typeof rutubeTrailerDiag.video === 'string') {
        var cut = rutubeTrailerDiag.video.lastIndexOf(' · ');
        rutubeTrailerDiag.video = (cut >= 0 ? rutubeTrailerDiag.video.slice(0, cut) : rutubeTrailerDiag.video) + ' · плеер Android';
    }
}

/** События плеера карточки перехватываем раньше обработчика баннера (home.js) */
function hookCardNativeEvents() {
    var prev = window.onAndroidHeroTrailer;
    if (prev && prev._card) return;
    var f = function (id, name, data) {
        var v = cardNative.video;
        if (v && v._ntId === id) {
            onCardNativeEvent(v, name, data || {});
            return;
        }
        if (id >= CARD_NATIVE_FIRST_ID) return;   // наш прошлый запуск — не баннеру
        if (typeof prev === 'function') prev(id, name, data);
    };
    f._card = true;
    window.onAndroidHeroTrailer = f;
}

function onCardNativeEvent(v, name, data) {
    if (name === 'ready') {
        // Подложка под WebView уже видна: страница может стать прозрачной. Кадр
        // фона и пелена ещё непрозрачны — на экране ничего не меняется
        document.documentElement.classList.add('card-native-hole');
    } else if (name === 'playing') {
        // С REPEAT_MODE_ONE первый кадр бывает и на каждом круге ролика
        if (v._playing) return;
        v._playing = true;
        rutubeTrailerDiag.played = true;
        revealCardNativeTrailer(v);
        startCardNativeVolume(v);
        queueCardNativeSync();
    } else if (name === 'error') {
        cardNativeFailed(v);
    }
}

/** Фон карточки и пелена гаснут над кадром — ролик проявляется, как <video> с opacity */
function revealCardNativeTrailer(v) {
    var els = [v._cover, getEl('catalog-detail-backdrop')];
    v._faded = els[1];
    for (var i = 0; i < els.length; i++) {
        var el = els[i];
        if (!el) continue;
        // !important: у кадра фона карточки opacity задана в styles.css с !important
        el.style.setProperty('transition', 'opacity ' + CARD_TRAILER_FADE_S + 's ease', 'important');
        void el.offsetWidth;
        el.style.setProperty('opacity', '0', 'important');
    }
}

/** Звук 0 → 100 % за 10 секунд, как у <video> (startVolumeFade) */
function startCardNativeVolume(v) {
    var vol = 0;
    var push = function () {
        if (!v._ntId) return;
        try { AndroidJS.heroTrailerVolume(v._ntId, vol); } catch (e) { }
    };
    push();
    v._volumeTimer = setInterval(function () {
        vol = Math.min(1, vol + 0.1);
        push();
        if (vol >= 1 && v._volumeTimer) {
            clearInterval(v._volumeTimer);
            v._volumeTimer = null;
        }
    }, 1000);
}

/**
 * Плеер Android ролик не открыл (или сломался посреди) — тот же ролик в
 * странице, как до 1.1.49: <video> умеет и запасной путь через сервер
 * (setTrailerVideoSrc). Если кнопку «Трейлер» уже покинули — просто снимаем.
 */
function cardNativeFailed(v) {
    if (rutubeTrailerState.bgVideo !== v) return;
    var url = v._url;
    console.warn('Трейлер карточки: плеер Android не открыл ролик — играет страница');
    stopTrailerBackground();
    var btn = getEl('catalog-trailer-btn');
    if (url && btn && btn.classList.contains('focused')) startTrailerBackground(url, true);
}

function stopCardNativeTrailer(v) {
    var id = v._ntId;
    v._ntId = 0;
    if (cardNative.video === v) cardNative.video = null;
    if (v._volumeTimer) {
        clearInterval(v._volumeTimer);
        v._volumeTimer = null;
    }
    // Порядок: сначала страница снова непрозрачна (фон карточки на месте сразу,
    // как при остановке <video>), плеер — следом, иначе мелькнуло бы пустое окно
    document.documentElement.classList.remove('card-native-hole');
    var backdrop = v._faded;
    if (backdrop) {
        backdrop.style.removeProperty('transition');
        backdrop.style.removeProperty('opacity');
    }
    v._faded = null;
    if (v._cover && v._cover.parentNode) v._cover.parentNode.removeChild(v._cover);
    v._cover = null;
    if (v.parentNode) v.parentNode.removeChild(v);
    if (!id) return;
    setTimeout(function () {
        try { AndroidJS.heroTrailerStop(id); } catch (e) { }
    }, CARD_NATIVE_STOP_DELAY_MS);
}

/** Окно кадра идёт за #detail-view: прокрутка карточки, смена размера окна */
function listenCardNativeLayout() {
    if (cardNative.listening) return;
    cardNative.listening = true;
    window.addEventListener('resize', queueCardNativeSync);
    document.addEventListener('scroll', function (e) {
        var v = cardNative.video;
        var t = e.target;
        if (!v) return;
        if (t !== document && !(t && t.contains && t.contains(v))) return;
        queueCardNativeSync();
    }, true);
}

function queueCardNativeSync() {
    if (!cardNative.video || cardNative.syncQueued) return;
    cardNative.syncQueued = true;
    requestAnimationFrame(function () {
        cardNative.syncQueued = false;
        var v = cardNative.video;
        if (!v || !v._ntId) return;
        var r = v.getBoundingClientRect();
        try { AndroidJS.heroTrailerRect(v._ntId, r.left, r.top, r.width, r.height, window.innerWidth); } catch (e) { }
    });
}

/**
 * Открывает трейлер RuTube в основном плеере
 */
async function openRutubeTrailerInPlayer(m3u8Url, title) {
    // Останавливаем фоновое видео
    stopTrailerBackground();

    if (window.AndroidJS) {
        var playerData = { url: m3u8Url, title: title || 'Видео', iptv: false };
        AndroidJS.openPlayer(m3u8Url, JSON.stringify(playerData));
    } else {
        var po = getEl('playback-overlay');
        if (po) {
            po.classList.add('active');
            var pt = po.querySelector('.playback-text');
            if (pt) pt.textContent = 'Загрузка трейлера: ' + title + '...';
        }

        try {
            // Сохраняем контекст для возврата
            var cd = AppState.currentDetailItem;
            var cn = catalogState.currentCatalog;
            var ci = catalogState.lastSelectedIndex;

            // Скрываем детальный просмотр
            var dv = getEl('detail-view');
            var mc = getEl('main-container');
            if (dv) { dv.style.display = 'none'; dv.style.pointerEvents = 'none'; }
            if (mc) mc.style.pointerEvents = 'none';

            // Останавливаем предыдущий поток
            var old = AppState.currentStreamId;
            if (old) fetch(SERVER_URL + '/hls/stop/' + old, { method: 'POST' }).catch(function () { });
            if (window.destroyHls) window.destroyHls();

            AppState.videoUrl = m3u8Url;
            AppState.isYoutubePlayback = true; // переиспользуем механизм возврата
            AppState.youtubeContext = { currentDetailItem: cd, catalogName: cn, itemIndex: ci };
            AppState.currentDetailItem = { title: title, hash: null, isYoutube: true, youtubeUrl: m3u8Url };

            var vp = getEl('video-player');

            if (trailerUsesHlsJs()) {
                AppState.hls = new Hls({
                    maxBufferSize: 80 * 1024 * 1024,
                    maxBufferLength: 30,
                    backBufferLength: 20,
                    startLevel: -1,
                    abrEwmaDefaultEstimate: 500000,
                    fragLoadingTimeOut: 10000,
                    manifestLoadingTimeOut: 10000,
                    enableWorker: true,
                    progressive: true
                });
                AppState.hls.loadSource(wrapRutubeHls(m3u8Url));
                AppState.hls.attachMedia(vp);

                var started = false;
                AppState.hls.on(Hls.Events.MANIFEST_PARSED, function () {
                    if (typeof window.updatePlayerTitle === 'function') window.updatePlayerTitle('Трейлер: ' + title);
                    vp.currentTime = 0;
                    vp.pause();

                    var iv = setInterval(function () {
                        if (started) return clearInterval(iv);
                        if (vp.buffered && vp.buffered.length > 0 && vp.buffered.end(vp.buffered.length - 1) - vp.currentTime >= 3) {
                            clearInterval(iv);
                            if (po) po.classList.remove('active');
                            vp.play().catch(function () {
                                vp.muted = true;
                                vp.play().catch(function () { });
                                if (typeof window.updateMuteButton === 'function') window.updateMuteButton();
                            });
                            started = true;
                            getEl('player-screen').style.display = 'block';
                            getEl('config-screen').style.display = 'none';
                            getEl('torrserver-section').style.display = 'none';
                            var focused = document.querySelectorAll('.focused');
                            for (var i = 0; i < focused.length; i++) focused[i].classList.remove('focused');
                            if (typeof window.resetMouseIdleTimer === 'function') window.resetMouseIdleTimer();
                        }
                    }, 500);
                });

                AppState.hls.on(Hls.Events.ERROR, function (ev, d) {
                    if (d.fatal) {
                        if (po) po.classList.remove('active');
                        alert('Ошибка воспроизведения трейлера');
                    }
                });
            } else if (rutubeVideoDirect() || vp.canPlayType('application/vnd.apple.mpegurl')) {
                setTrailerVideoSrc(vp, m3u8Url);
                vp.addEventListener('loadedmetadata', function () {
                    if (typeof window.updatePlayerTitle === 'function') window.updatePlayerTitle('Трейлер: ' + title);
                    if (po) po.classList.remove('active');
                    vp.play().catch(function () { });
                    getEl('player-screen').style.display = 'block';
                });
            } else {
                throw new Error('Браузер не поддерживает HLS');
            }

            AppState.currentScreen = 'player';
            // Плеер трейлера открывается мимо transitionToPlayerScreen (player.js),
            // поэтому тик буфера заводим здесь
            if (typeof window.startBufferUpdates === 'function') window.startBufferUpdates();

        } catch (e) {
            console.error('RuTube trailer player error:', e);
            if (po) po.classList.remove('active');
            alert('Ошибка: ' + e.message);
            var dv = getEl('detail-view'), mc = getEl('main-container');
            if (dv) { dv.style.display = 'block'; dv.style.pointerEvents = 'auto'; }
            if (mc) mc.style.pointerEvents = 'auto';
        }
    }
}

/**
 * Видео по прямой ссылке во встроенном веб-плеере — для расширений (источники
 * онлайн-просмотра, TS.player.play в js/extensions.js). Тем же путём, что
 * трейлер RuTube: карточка прячется, «Назад» возвращает в неё
 * (exitYoutubePlayer), только без обёрток RuTube. m3u8 — через hls.js, где
 * он работает (trailerUsesHlsJs), иначе ссылку берёт сам <video>: webOS и
 * Tizen играют HLS собой, mp4 — все.
 *
 * Вызов посреди такого же просмотра (следующая серия) карточку для возврата не
 * переписывает: AppState.currentDetailItem к этому времени — заглушка плеера.
 *
 * opts: { url, title, startAt (с), hls (true/false — подсказка типа) }.
 * Промис: true, когда пошла картинка; отказ — источник не открылся (карточка
 * тогда возвращается на экран).
 */
var URL_PLAYER_START_TIMEOUT_MS = 30000;

function openUrlInWebPlayer(opts) {
    opts = opts || {};
    var url = String(opts.url || '');
    var title = opts.title || 'Видео';
    var startAt = Number(opts.startAt) > 0 ? Number(opts.startAt) : 0;
    stopTrailerBackground();

    var po = getEl('playback-overlay');
    if (po) {
        po.classList.add('active');
        var pt = po.querySelector('.playback-text');
        if (pt) pt.textContent = 'Загрузка: ' + title + '...';
    }

    var replacing = !!(AppState.isYoutubePlayback && AppState.youtubeContext);
    var ctx = replacing ? AppState.youtubeContext : {
        currentDetailItem: AppState.currentDetailItem,
        catalogName: catalogState.currentCatalog,
        itemIndex: catalogState.lastSelectedIndex
    };
    var dv = getEl('detail-view');
    var mc = getEl('main-container');
    if (dv) { dv.style.display = 'none'; dv.style.pointerEvents = 'none'; }
    if (mc) mc.style.pointerEvents = 'none';

    // Прошлый поток прочь: серверный HLS, hls.js, прежний src
    var old = AppState.currentStreamId;
    if (old) { fetch(SERVER_URL + '/hls/stop/' + old, { method: 'POST' }).catch(function () { }); AppState.currentStreamId = null; }
    if (window.destroyHls) window.destroyHls();
    if (AppState.hls) { try { AppState.hls.destroy(); } catch (e) { } AppState.hls = null; }

    var vp = getEl('video-player');
    try { vp.pause(); } catch (e) { }
    vp.removeAttribute('src');

    AppState.videoUrl = url;
    AppState.isYoutubePlayback = true;   // механизм возврата трейлеров
    AppState.youtubeContext = ctx;
    AppState.currentDetailItem = { title: title, hash: null, isYoutube: true, youtubeUrl: url, fromExtension: true };
    AppState.currentScreen = 'player';

    var isHls = typeof opts.hls === 'boolean' ? opts.hls : /\.m3u8?($|[?#])|[\/=]m3u8?\b/i.test(url);

    return new Promise(function (resolve, reject) {
        var settled = false;
        var timer = setTimeout(function () { fail('Источник не ответил за ' + (URL_PLAYER_START_TIMEOUT_MS / 1000) + ' с'); }, URL_PLAYER_START_TIMEOUT_MS);

        function show() {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (po) po.classList.remove('active');
            if (typeof window.updatePlayerTitle === 'function') window.updatePlayerTitle(title);
            if (startAt) { try { vp.currentTime = startAt; } catch (e) { } }
            getEl('player-screen').style.display = 'block';
            getEl('config-screen').style.display = 'none';
            getEl('torrserver-section').style.display = 'none';
            var focused = document.querySelectorAll('.focused');
            for (var i = 0; i < focused.length; i++) focused[i].classList.remove('focused');
            if (typeof window.resetMouseIdleTimer === 'function') window.resetMouseIdleTimer();
            vp.play().catch(function () {
                vp.muted = true;
                vp.play().catch(function () { });
                if (typeof window.updateMuteButton === 'function') window.updateMuteButton();
            });
            resolve(true);
        }

        function fail(msg) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (po) po.classList.remove('active');
            if (AppState.hls) { try { AppState.hls.destroy(); } catch (e) { } AppState.hls = null; }
            vp.removeAttribute('src');
            try { vp.load(); } catch (e) { }
            restoreUrlPlayerCors();
            // Первый запуск не удался — назад в карточку. Следующая серия не
            // открылась — человек уже в плеере, «Назад» вернёт его сам
            if (!replacing && AppState.currentScreen === 'player') {
                AppState.isYoutubePlayback = false;
                AppState.youtubeContext = null;
                AppState.currentDetailItem = ctx.currentDetailItem;
                AppState.currentScreen = 'detail';
                getEl('player-screen').style.display = 'none';
                if (dv) { dv.style.display = 'block'; dv.style.pointerEvents = 'auto'; }
                if (mc) mc.style.pointerEvents = 'auto';
            }
            reject(new Error(msg));
        }

        if (isHls && trailerUsesHlsJs()) {
            restoreUrlPlayerCors();
            AppState.hls = new Hls({
                maxBufferSize: 80 * 1024 * 1024,
                maxBufferLength: 30,
                backBufferLength: 20,
                startLevel: -1,
                fragLoadingTimeOut: 15000,
                manifestLoadingTimeOut: 15000,
                enableWorker: true
            });
            AppState.hls.loadSource(url);
            AppState.hls.attachMedia(vp);
            AppState.hls.on(Hls.Events.MANIFEST_PARSED, show);
            AppState.hls.on(Hls.Events.ERROR, function (ev, d) {
                if (d && d.fatal) fail('Поток не открылся (' + (d.details || d.type || 'ошибка') + ')');
            });
        } else {
            var onMeta = function () { vp.removeEventListener('loadedmetadata', onMeta); vp.removeEventListener('error', onErr); show(); };
            var onErr = function () {
                // Запоздалое error от сброса прежнего src: новая загрузка его
                // ошибку уже обнулила — не наш сбой
                if (!vp.error) return;
                vp.removeEventListener('loadedmetadata', onMeta); vp.removeEventListener('error', onErr);
                fail('Видео не открылось' + (vp.error && vp.error.code ? ' (код ' + vp.error.code + ')' : ''));
            };
            vp.addEventListener('loadedmetadata', onMeta);
            vp.addEventListener('error', onErr);
            // crossorigin у плеера — для своих потоков; CDN источников CORS
            // обычно не шлют, и с ним mp4 не открывался (код 4). На время
            // просмотра снимаем, возвращает restoreUrlPlayerCors
            if (vp.hasAttribute('crossorigin')) {
                vp._urlPlayerCors = vp.getAttribute('crossorigin');
                vp.removeAttribute('crossorigin');
            }
            vp.src = url;
        }
        // Плеер открывается мимо transitionToPlayerScreen (player.js) — тик буфера здесь
        if (typeof window.startBufferUpdates === 'function') window.startBufferUpdates();
    });
}
window.openUrlInWebPlayer = openUrlInWebPlayer;

/** Вернуть плееру crossorigin, снятый openUrlInWebPlayer (выход из просмотра) */
function restoreUrlPlayerCors() {
    var vp = getEl('video-player');
    if (!vp || vp._urlPlayerCors == null) return;
    vp.setAttribute('crossorigin', vp._urlPlayerCors);
    vp._urlPlayerCors = null;
}

//   Вспомогательная: загрузка <img> с decode()
// Метка последнего запроса картинки для узла: постер детального просмотра
// грузится в один и тот же #detail-poster, и опоздавший ответ прошлой карточки
// иначе встаёт в уже открытую следующую — та же болезнь, что была у фона
var imageLoadToken = 0;

function _loadImageDecoded(container, src, alt) {
    if (!container || !container.isConnected) return;

    var token = String(++imageLoadToken);
    container.dataset.imgToken = token;

    var img = new Image();
    img.alt = alt || '';
    img.style.cssText = 'width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity 0.3s ease';

    function stale() { return container.dataset.imgToken !== token; }

    // Отпускаем картинку, которая никуда не вставится. Вызывать после успешной
    // вставки нельзя: сброс src обнулит уже показанный <img> в DOM
    function release() {
        img.onload = null;
        img.onerror = null;
        img.src = '';
    }

    var insert = function () {
        if (stale() || !container.isConnected) { release(); return; }
        // naturalWidth, а не только факт decode(): на части телевизоров decode()
        // отклоняет живые картинки, а битые, наоборот, доходят до сюда
        if (!img.naturalWidth) {
            release();
            container.innerHTML = '<div class="no-poster">Нет постера</div>';
            return;
        }
        container.innerHTML = '';
        img.style.opacity = '1';
        container.appendChild(img);
    };

    img.onerror = function () {
        var wasStale = stale();
        release();
        if (!wasStale && container.isConnected) container.innerHTML = '<div class="no-poster">Нет постера</div>';
    };
    img.src = src;

    if (typeof img.decode === 'function') {
        img.decode().then(insert).catch(insert);
    } else {
        img.onload = insert;
    }
}

//   Вспомогательная: предзагрузка backdrop с decode(), потом CSS background
//
// Поколение загрузки: открыли другую карточку — ответы прошлой цепочки (а у неё
// несколько попыток по зеркалам) должны молча уйти в никуда. Без этого кадр
// предыдущего фильма догружался поверх новой карточки, иногда через несколько
// секунд после перехода.
var detailBackdropLoad = 0;
var detailBackdropTimer = null;

function _clearDetailBackdropTimer() {
    if (detailBackdropTimer) {
        clearTimeout(detailBackdropTimer);
        detailBackdropTimer = null;
    }
}

/**
 * Убрать фон совсем. backgroundImage чистим обязательно, а не только вешаем
 * .hidden: stopTrailerBackground() безусловно снимает этот класс (и при старте
 * карточки, и когда трейлер отыграл), так что оставленный в стиле URL
 * предыдущего фильма всплывал обратно спустя десяток секунд.
 */
function resetDetailBackdrop(container) {
    var box = container || getEl('catalog-detail-backdrop');
    detailBackdropLoad++;                 // всё, что грузилось до этого, теперь чужое
    _clearDetailBackdropTimer();
    if (!box) return;
    box.classList.add('hidden');
    box.style.backgroundImage = '';
}
window.resetDetailBackdrop = resetDetailBackdrop;

/** Кандидаты на один кадр: сам URL и запасные источники того же пути */
function _detailBackdropQueue(url) {
    return getTmdbImageSources(url);
}

/**
 * Фон детального просмотра. Кадр может не отдаться (зеркало отвалилось, пришёл
 * битый файл) — тогда пробуем следующие зеркала того же пути, а если молчат и
 * они, убираем фон совсем: чёрный прямоугольник на месте кадра выглядит хуже,
 * чем его отсутствие.
 * Смотрим naturalWidth, а не только факт onload/decode: decode() на части
 * телевизоров отклоняет вполне живые картинки, а на битых, наоборот, попадали
 * в catch — раньше в обоих случаях фон ставился как есть.
 */
function _loadBackdropDecoded(container, url) {
    var queue = _detailBackdropQueue(url);
    resetDetailBackdrop(container);       // заодно поднимает поколение
    // Узел вне документа грузить незачем: картинка приедет в никуда и будет
    // держать память до сборки мусора
    if (!queue.length || !container || !container.isConnected) return;

    var mine = detailBackdropLoad;
    var at = 0;
    var shown = false;

    function tryNext() {
        _clearDetailBackdropTimer();
        if (shown || mine !== detailBackdropLoad) return;
        if (at >= queue.length) return;                // кандидаты кончились — фон уже убран

        var candidate = queue[at++];
        var img = new Image();

        // Отпускаем неудачную попытку: без сброса src декодированный кадр
        // (1280px) висит в памяти до сборки мусора, а на ТВ таких попыток
        // накапливается по нескольку на каждую открытую карточку
        function release() {
            img.onload = null;
            img.onerror = null;
            img.src = '';
        }

        function finish() {
            if (shown || mine !== detailBackdropLoad) { release(); return; }
            if (!img.naturalWidth) { release(); tryNext(); return; }   // битый файл
            if (!container.isConnected) { release(); return; }
            shown = true;
            _clearDetailBackdropTimer();
            container.style.backgroundImage = 'url(' + candidate + ')';
            // Пока играет фоновый трейлер, backdrop лежит под .hidden намеренно
            // (startTrailerBackground) — класс снимет stopTrailerBackground
            if (!rutubeTrailerState.bgVideo) container.classList.remove('hidden');
        }

        img.onerror = function () { release(); tryNext(); };
        img.onload = function () {
            // Смотрим naturalWidth, а не только факт decode(): на части
            // телевизоров decode() отклоняет вполне живые кадры, и наоборот
            if (typeof img.decode === 'function') img.decode().then(finish).catch(finish);
            else finish();
        };
        img.src = candidate;

        // Зеркало может не ответить вообще — ни load, ни error. Не ждём его
        // вечно; опоздавший ответ ещё успеет показаться, у finish() проверка на
        // shown, а не «моя ли это попытка».
        detailBackdropTimer = setTimeout(tryNext, CATALOG_CONSTANTS.DETAIL_BACKDROP_GRACE_MS);
    }

    tryNext();
}

// ==================== ПУЛ КАРТОЧЕК В РЯДАХ КАРТОЧКИ ====================
/**
 * Ряды актёров и похожих строились заново на каждое открытие карточки: около
 * 160 узлов через innerHTML — и ровно столько же уходило в мусор при следующем
 * открытии. Узлов при этом всегда не больше потолка (MAX_ACTORS,
 * MAX_RECOMMENDATIONS), поэтому создаём их один раз, при первом открытии
 * карточки, и дальше только переписываем текст и адреса картинок. Лишние гасим
 * классом .hidden: фокус их не увидит, updateFocusableElements отбирает
 * элементы по offsetParent !== null (control.js).
 *
 * Заготовку в index.html не кладём намеренно: тот, кто карточку не откроет,
 * не должен платить за неё ни разбором разметки на старте, ни памятью.
 *
 * Служебные сообщения («Загрузка актёров…», «Актёры не найдены») живут в
 * отдельном узле рядом с пулом, а не переписывают контейнер целиком — иначе
 * первое же сообщение уничтожило бы пул.
 */

/**
 * Наблюдатель за постерами карточек в рядах детального просмотра.
 *
 * До него у картинок стоял loading="lazy", которого в Chrome 66 на телевизорах
 * попросту нет: все 24 адреса (12 актёров + 12 похожих) уходили в загрузку
 * сразу при открытии карточки, включая ряд похожих далеко за нижним краем
 * экрана. Теперь адрес лежит на карточке, а src проставляется, только когда
 * карточка подъезжает к видимой области.
 *
 * root не задаём: с root === null пересечение считается с вьюпортом и с учётом
 * обрезки всеми промежуточными скроллерами, а ряды здесь — как раз
 * горизонтальные скроллеры внутри вертикально прокручиваемой карточки.
 */
var detailPosterObserver = null;

function getDetailPosterObserver() {
    if (detailPosterObserver) return detailPosterObserver;
    if (!('IntersectionObserver' in window)) return null;
    // webOS 4 (Chrome 53): наблюдатель за карточками рядов детального
    // просмотра там не срабатывает — фото актёров и постеры похожих так и
    // оставались пустыми. Карточек всего по 12 в ряду, грузим их сразу
    if (document.documentElement.className.indexOf('legacy-browser') !== -1) return null;
    detailPosterObserver = new IntersectionObserver(function (entries) {
        for (var i = 0; i < entries.length; i++) {
            if (!entries[i].isIntersecting) continue;
            var card = entries[i].target;
            detailPosterObserver.unobserve(card);
            applyDetailCardPoster(card);
        }
    }, {
        rootMargin: CATALOG_CONSTANTS.DETAIL_POSTER_MARGIN_PX + 'px',
        threshold: 0.01
    });
    return detailPosterObserver;
}

/** Карточка доехала до экрана — ставим src и ждём загрузки */
function applyDetailCardPoster(card) {
    if (!card || !card._img || !card._posterUrl) return;
    var img = card._img, url = card._posterUrl;
    if (typeof img.decode === 'function') {
        img.addEventListener('load', function onLoad() {
            img.removeEventListener('load', onLoad);
            // Карточка из пула: пока грузилось, на ней мог смениться фильм
            if (card._posterUrl === url) queueDetailDecode(card);
        });
    }
    img.src = url;
}

/**
 * Декод картинок лент — заранее, по одной, в паузах.
 *
 * Скачать файл мало: браузер декодирует картинку, только когда впервые рисует
 * её, то есть посреди первого сдвига вниз к лентам, — 25–40 картинок разом (на
 * TCL/RTD288O 20–90 мс каждая, в потоке растра). Отсюда фриз на первом
 * «вниз», а дальше всё быстро. После img.decode() кадр уже готов, и на сдвиг
 * остаётся одна отрисовка. Нажали раньше, чем очередь дошла, — остаток
 * декодируется по-старому, при показе.
 */
var DETAIL_DECODE_MAX_MS = 1500;     // decode() на части ТВ не завершается вовсе
var detailDecode = { cards: [], busy: false };

function queueDetailDecode(card) {
    detailDecode.cards.push(card);
    if (!detailDecode.busy) { detailDecode.busy = true; setTimeout(detailDecodeNext, 0); }
}

function detailDecodeNext() {
    var dv = getEl('detail-view');
    if (!dv || dv.style.display === 'none' || AppState.currentScreen !== 'detail') detailDecode.cards = [];
    if (!detailDecode.cards.length) { detailDecode.busy = false; return; }
    if (isDetailNavBusy(dv)) { setTimeout(detailDecodeNext, CATALOG_CONSTANTS.ROW_POSTER_RETRY_MS); return; }

    var img = detailDecode.cards.shift()._img, finished = false, timer = null;
    function next() {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        setTimeout(detailDecodeNext, 0);
    }
    if (!img.getAttribute('src')) { next(); return; }
    timer = setTimeout(next, DETAIL_DECODE_MAX_MS);
    img.decode().then(next, next);
}

/**
 * Назначить карточке постер (или снять его).
 *
 * Пока картинка не загрузилась, не показываем ни её, ни заглушку: под ними
 * тёмный фон .catalog-actor-photo / .catalog-recommendation-poster — ровно то
 * же, что человек видел раньше во время загрузки. Заглушка появляется, только
 * когда адреса нет или картинка не отдалась.
 */
function setDetailCardPoster(card, url) {
    if (!card || !card._img) return;
    var img = card._img;
    card._posterUrl = url || '';

    var obs = getDetailPosterObserver();
    if (obs) { try { obs.unobserve(card); } catch (e) { } }

    // Снимаем прежнюю картинку: карточка переиспользуется, и без этого на ней
    // на мгновение оставался бы постер предыдущего фильма. Заодно
    // removeAttribute обрывает незавершённую загрузку и отпускает уже
    // декодированный кадр.
    img.classList.add('hidden');
    if (img.getAttribute('src')) img.removeAttribute('src');
    card._placeholder.classList.add('hidden');

    if (!url) { card._placeholder.classList.remove('hidden'); return; }
    if (obs) { obs.observe(card); queueDetailPosterWarm(card); }
    else applyDetailCardPoster(card);       // наблюдателя нет — грузим сразу
}

/**
 * Постеры лент карточки — заранее и фоном, как у сетки каталога.
 *
 * Одного наблюдателя мало: он ставит src, когда лента подъезжает к экрану, то
 * есть ровно посреди прокрутки вниз к актёрам. Старт загрузки и показ картинок
 * ложились на твин, а сами файлы шли по сети — сотни миллисекунд на каждый.
 * Теперь так:
 *  1. адреса сразу уходят в фоновый поток (PosterPrefetch, poster-prefetch.js):
 *     основной поток это не трогает, файлы ложатся в HTTP-кэш;
 *  2. пока человек смотрит на сцену и ничего не жмёт, src проставляется
 *     порциями по DETAIL_POSTER_WARM_BATCH — начала лент первыми. Картинка
 *     приходит из кэша, и к нажатию «вниз» ленты уже с постерами.
 * Наблюдатель остаётся запасным путём: до чего не дошла очередь, поставит он.
 */
var DETAIL_LANE_GRID_IDS = ['catalog-detail-episodes', 'catalog-detail-crew', 'catalog-detail-actors', 'catalog-detail-collection', 'catalog-detail-recommendations'];
var detailPosterWarm = { cards: [], timer: null, prefetchTimer: null };

function queueDetailPosterWarm(card) {
    if (detailPosterWarm.cards.indexOf(card) === -1) detailPosterWarm.cards.push(card);
    // Ленты заполняются пачкой в одной задаче — в фоновый поток уходим одним
    // сообщением, когда пачка собрана
    if (!detailPosterWarm.prefetchTimer) detailPosterWarm.prefetchTimer = setTimeout(prefetchDetailPosters, 0);
    // Отсчёт — от последней пришедшей ленты: пока они приходят, карточка ещё строится
    if (detailPosterWarm.timer) clearTimeout(detailPosterWarm.timer);
    detailPosterWarm.timer = setTimeout(warmDetailPosters, CATALOG_CONSTANTS.DETAIL_POSTER_WARM_DELAY_MS);
}

/** Недоставленные карточки — начала лент первыми (номер в пуле = столбец) */
function pendingDetailPosterCards() {
    var out = [], list = detailPosterWarm.cards;
    for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (c._posterUrl && c._img && !c._img.getAttribute('src') && c.isConnected) out.push(c);
    }
    out.sort(function (a, b) { return (a._poolIdx || 0) - (b._poolIdx || 0); });
    detailPosterWarm.cards = out;
    return out;
}

function prefetchDetailPosters() {
    detailPosterWarm.prefetchTimer = null;
    if (!window.PosterPrefetch) return;
    var cards = pendingDetailPosterCards(), urls = [];
    for (var i = 0; i < cards.length; i++) urls.push(cards[i]._posterUrl);
    window.PosterPrefetch.want(urls);
}

/** Карточка в движении: держат кнопку, едет сцена или одна из лент */
function isDetailNavBusy(dv) {
    if (window.navHold) return true;
    if (typeof Animations === 'undefined' || typeof Animations.isScrollTweening !== 'function') return false;
    if (Animations.isScrollTweening(dv)) return true;
    for (var i = 0; i < DETAIL_LANE_GRID_IDS.length; i++) {
        var g = getEl(DETAIL_LANE_GRID_IDS[i]);
        if (g && Animations.isScrollTweening(g)) return true;
    }
    return false;
}

function warmDetailPosters() {
    detailPosterWarm.timer = null;
    var dv = getEl('detail-view');
    // Карточку закрыли — недоставленное больше не нужно: откроют снова,
    // setDetailCardPoster наберёт очередь заново
    if (!dv || dv.style.display === 'none' || dv.dataset.hiding === '1' || AppState.currentScreen !== 'detail') {
        detailPosterWarm.cards = [];
        return;
    }
    if (isDetailNavBusy(dv)) {
        detailPosterWarm.timer = setTimeout(warmDetailPosters, CATALOG_CONSTANTS.ROW_POSTER_RETRY_MS);
        return;
    }
    var cards = pendingDetailPosterCards();
    var n = Math.min(cards.length, CATALOG_CONSTANTS.DETAIL_POSTER_WARM_BATCH);
    for (var i = 0; i < n; i++) {
        if (detailPosterObserver) { try { detailPosterObserver.unobserve(cards[i]); } catch (e) { } }
        applyDetailCardPoster(cards[i]);
    }
    cards.splice(0, n);
    if (cards.length) detailPosterWarm.timer = setTimeout(warmDetailPosters, CATALOG_CONSTANTS.ROW_POSTER_RETRY_MS);
}

/** Карточка уходит из ряда: гасим и снимаем с наблюдателя, чтобы не грузить впустую */
function hideDetailCard(card) {
    if (!card) return;
    card.classList.add('hidden');
    card._posterUrl = '';
    if (detailPosterObserver) { try { detailPosterObserver.unobserve(card); } catch (e) { } }
    if (card._img && card._img.getAttribute('src')) card._img.removeAttribute('src');
    // Данные прошлого фильма на погашенной карточке никому не видны (фокус и
    // клик до display:none не доходят), но и держать их незачем: обработчики
    // здесь читают именно dataset, и пустой он — честнее чужого
    delete card.dataset.personId;
    delete card.dataset.personName;
    delete card.dataset.tmdbId;
    delete card.dataset.mediaType;
    delete card.dataset.title;
}

/**
 * Пул карточек ряда. Пересобирается, только если контейнер кто-то очистил
 * (например, старым кодом через innerHTML) — тогда узлы уже не его дети.
 */
function ensureDetailRowPool(grid, max, build) {
    if (grid._pool && grid._pool.length === max && grid._msg && grid._msg.parentNode === grid) {
        return grid._pool;
    }
    grid.innerHTML = '';
    var msg = document.createElement('div');
    msg.className = 'catalog-detail-row-msg hidden';
    grid.appendChild(msg);
    var pool = [];
    for (var i = 0; i < max; i++) {
        var card = build();
        card._poolIdx = i;                  // столбец ленты — порядок фоновой загрузки постеров
        card.classList.add('hidden');
        grid.appendChild(card);
        pool.push(card);
    }
    grid._pool = pool;
    grid._msg = msg;
    return pool;
}

function showDetailRowMessage(grid, html) {
    if (!grid || !grid._msg) return;
    grid._msg.innerHTML = html;
    grid._msg.classList.remove('hidden');
}

function hideDetailRowMessage(grid) {
    if (!grid || !grid._msg) return;
    if (grid._msg.innerHTML) grid._msg.innerHTML = '';
    grid._msg.classList.add('hidden');
}

/**
 * Пустая карточка актёра. Ссылки на внутренние узлы кладём на неё же: при
 * заполнении querySelector по каждой карточке обошёлся бы дороже самой правки.
 */
function buildActorCard() {
    var card = document.createElement('div');
    card.className = 'catalog-actor-card';

    var photo = document.createElement('div');
    photo.className = 'catalog-actor-photo';
    var img = document.createElement('img');
    img.decoding = 'async';
    img.alt = '';
    img.className = 'hidden';
    var noPhoto = document.createElement('div');
    noPhoto.className = 'catalog-actor-no-photo hidden';
    img.onload = function () { img.classList.remove('hidden'); noPhoto.classList.add('hidden'); };
    img.onerror = function () { img.classList.add('hidden'); noPhoto.classList.remove('hidden'); };
    photo.appendChild(img);
    photo.appendChild(noPhoto);

    var info = document.createElement('div');
    info.className = 'catalog-actor-info';
    var name = document.createElement('div');
    // marquee-text + span: длинное имя проезжает под фокусом (control.js)
    name.className = 'catalog-actor-name marquee-text';
    var nameText = document.createElement('span');
    name.appendChild(nameText);
    var character = document.createElement('div');
    character.className = 'catalog-actor-character';
    info.appendChild(name);
    info.appendChild(character);

    card.appendChild(photo);
    card.appendChild(info);
    card._img = img;
    card._placeholder = noPhoto;
    card._name = nameText;
    card._character = character;
    return card;
}

/**
 * Пустая карточка «похожего» — та же разметка, что у карточки сетки каталога
 * (getCardTemplate): год плашкой в углу постера, оценка в полосе внизу,
 * название одной строкой под постером. Типа («Фильм»/«Сериал») в полосе нет. Оформление и кольцо фокуса даёт класс
 * card-modern (styles.css), цвет кольца — ui-customizer.js.
 *
 * torrent-card не ставим намеренно: это общий класс карточек торрентов и
 * каталога со своей рамкой, подложкой и contain — ряду карточки фильма они не
 * нужны, а размеры постера задаёт .catalog-recommendation-poster.
 */
function buildRecommendationCard() {
    var card = document.createElement('div');
    card.className = 'catalog-recommendation-card card-modern';

    var posterBox = document.createElement('div');
    posterBox.className = 'torrent-poster catalog-recommendation-poster';
    var img = document.createElement('img');
    img.decoding = 'async';
    img.alt = '';
    img.className = 'hidden';
    var noPoster = document.createElement('div');
    noPoster.className = 'no-poster hidden';
    noPoster.textContent = 'Нет постера';
    var year = document.createElement('div');
    year.className = 'poster-year';
    // В полосе только оценка: подписи «Фильм»/«Сериал», как в сетке, здесь нет
    var bar = document.createElement('div');
    bar.className = 'poster-bar';
    var rating = document.createElement('span');
    rating.className = 'rating-badge';
    bar.appendChild(rating);
    img.onload = function () { img.classList.remove('hidden'); noPoster.classList.add('hidden'); };
    img.onerror = function () { img.classList.add('hidden'); noPoster.classList.remove('hidden'); };
    posterBox.appendChild(img);
    posterBox.appendChild(noPoster);
    posterBox.appendChild(year);
    posterBox.appendChild(bar);

    var info = document.createElement('div');
    info.className = 'torrent-info';
    var title = document.createElement('div');
    // catalog-recommendation-title — размер шрифта по экранам (styles.css)
    title.className = 'torrent-title catalog-recommendation-title marquee-text';
    var titleText = document.createElement('span');
    title.appendChild(titleText);
    info.appendChild(title);
    // «2024 · ★ 6.4» под названием — видна только в «сцене» (styles.css:
    // .catalog-rec-sub), там с постера год и оценку убирают
    var sub = document.createElement('div');
    sub.className = 'catalog-rec-sub';
    info.appendChild(sub);

    card.appendChild(posterBox);
    card.appendChild(info);
    card._img = img;
    card._placeholder = noPoster;
    card._rating = rating;
    card._bar = bar;
    card._title = titleText;
    card._year = year;
    card._sub = sub;
    return card;
}

/**
 * Заполнить ряд актёров. Общая точка для каталожной карточки и для торрентной
 * (js/torrents.js зовёт через window.renderDetailActorCards) — иначе второй
 * режим переписывал бы контейнер своим innerHTML и убивал пул первого.
 *
 * @param {HTMLElement} grid контейнер #catalog-detail-actors
 * @param {Array} actors [{id, name, character, profilePath}]
 * @param {string} noPhotoText чем заполнять плитку без фото (у режимов разное)
 * @returns {number} сколько карточек показано
 */
function renderDetailActorCards(grid, actors, noPhotoText) {
    if (!grid) return 0;
    var pool = ensureDetailRowPool(grid, CATALOG_CONSTANTS.MAX_ACTORS, buildActorCard);
    var list = actors || [];
    var shown = 0;

    for (var i = 0; i < pool.length; i++) {
        var a = list[shown];
        if (!a || !a.name) { hideDetailCard(pool[i]); continue; }

        var card = pool[i];
        if (a.id !== undefined && a.id !== null && a.id !== '') card.dataset.personId = String(a.id);
        else delete card.dataset.personId;
        card.dataset.personName = a.name;
        card._name.textContent = a.name;
        card._character.textContent = a.character || '';
        // Режиссёр в общей ленте (cinemaCrewAsActors) — роль оранжевым (styles.css)
        card.classList.toggle('is-crew', !!a.crew);
        card._placeholder.textContent = noPhotoText || 'Нет фото';
        setDetailCardPoster(card, a.profilePath
            ? getTmdbImageUrl(a.profilePath, CATALOG_CONSTANTS.IMG_SIZES.POSTER_SMALL)
            : '');
        card.classList.remove('hidden');
        shown++;
    }

    if (shown) hideDetailRowMessage(grid);
    else showDetailRowMessage(grid, '<div class="catalog-empty">Актеры не найдены</div>');
    // Заголовок ленты: с режиссёром впереди — «Режиссёр и актёры». Обёртка общая
    // с карточкой торрента, и та тоже рисует через эту функцию — заголовок
    // возвращается сам
    var head = grid.parentNode && grid.parentNode.querySelector('.catalog-detail-section-title');
    if (head) head.textContent = list.length && list[0] && list[0].crew
        ? list[0].character + ' и актёры'
        : 'В главных ролях';
    return shown;
}

/** Погасить ряд актёров, не разрушая пул (торрентный режим зовёт при сбросе) */
function clearDetailActorCards(grid) {
    if (!grid || !grid._pool) return;
    for (var i = 0; i < grid._pool.length; i++) hideDetailCard(grid._pool[i]);
    hideDetailRowMessage(grid);
}

window.renderDetailActorCards = renderDetailActorCards;
window.clearDetailActorCards = clearDetailActorCards;

/**
 * Рендер списка актёров
 * @param {object} item - элемент каталога
 * @param {HTMLElement} aw - обёртка для актёров
 * @param {Array} [preloadedActors] - если переданы, используем их без запроса
 */
async function renderDetailActors(item, aw, preloadedActors) {
    if (!aw) return;
    var ae = getEl('catalog-detail-actors');
    if (!ae) return;
    var actors = preloadedActors;

    if (!actors) {
        // Фоллбэк: грузим как раньше
        ensureDetailRowPool(ae, CATALOG_CONSTANTS.MAX_ACTORS, buildActorCard);
        clearDetailActorCards(ae);
        showDetailRowMessage(ae, '<div class="catalog-loading"><div class="loading-spinner-small"></div><span>Загрузка актеров...</span></div>');
        aw.classList.remove('hidden');
        actors = await fetchCatalogActors(item);
    }

    renderDetailActorCards(ae, actors, 'Нет фото');
    aw.classList.remove('hidden');
    resetDetailRowScroll(ae);
}

/**
 * Ряд актёров или похожих — в начало.
 *
 * Карточки этих рядов берутся из пула, а сами контейнеры не пересоздаются,
 * поэтому прокрутка прошлого фильма доставалась следующему: долистал до
 * последнего актёра, открыл рекомендацию — и её ряды уже в самом конце.
 *
 * Зовётся ПОСЛЕ показа обёртки, а не в начале showCatalogDetail: пока ряд
 * скрыт (display:none), запись scrollLeft браузер молча отбрасывает, и после
 * показа прокрутка возвращается к старой. setScrollXImmediate (control.js)
 * заодно гасит твин навигации — иначе недоигравшая анимация пульта дотянула
 * бы ряд обратно к своей цели.
 */
function resetDetailRowScroll(el) {
    if (!el) return;
    if (typeof setScrollXImmediate === 'function') setScrollXImmediate(el, 0);
    else el.scrollLeft = 0;
}

/**
 * Рендер похожих фильмов
 */
function renderDetailRecommendations(src, rw, mt) {
    if (!rw) return;
    var re = getEl('catalog-detail-recommendations');
    if (!re) return;

    var recs = (src.recommendations && src.recommendations.length)
        ? src.recommendations.slice(0, CATALOG_CONSTANTS.MAX_RECOMMENDATIONS)
        : [];

    var pool = ensureDetailRowPool(re, CATALOG_CONSTANTS.MAX_RECOMMENDATIONS, buildRecommendationCard);
    hideDetailRowMessage(re);

    if (!recs.length) {
        for (var h = 0; h < pool.length; h++) hideDetailCard(pool[h]);
        rw.classList.add('hidden');
        return;
    }

    for (var i = 0; i < pool.length; i++) {
        if (!recs[i]) { hideDetailCard(pool[i]); continue; }
        fillRecommendationCard(pool[i], recs[i], mt);
    }

    rw.classList.remove('hidden');
    resetDetailRowScroll(re);
}

/** Карточка ряда «Похожие» / «Коллекция» по элементу TMDB */
function fillRecommendationCard(card, r, mt) {
    var title = r.title || r.name || 'Без названия';
    card.dataset.tmdbId = r.id;
    card.dataset.mediaType = r.media_type || mt;
    card.dataset.title = title;
    card._title.textContent = title;

    // Пустую плашку года прячет :empty (styles.css), как в сетке каталога.
    // Полосу без оценки гасим целиком: кроме оценки в ней ничего нет
    var rating = r.vote_average ? Math.round(r.vote_average * 10) / 10 : 0;
    card._rating.textContent = rating ? rating : '';
    card._rating.style.color = rating ? getRatingColor(rating) : '';
    card._bar.classList.toggle('hidden', !rating);

    var date = r.release_date || r.first_air_date;
    var yearText = date ? String(date).substring(0, 4) : '';
    card._year.textContent = yearText;
    if (card._sub) {
        card._sub.innerHTML = escapeHtml(yearText) + (rating
            ? (yearText ? '<span class="catalog-rec-dot">·</span>' : '') +
              '<span class="catalog-rec-star">★ ' + escapeHtml(String(rating)) + '</span>'
            : '');
    }

    setDetailCardPoster(card, r.poster_path
        ? getTmdbImageUrl(r.poster_path, CATALOG_CONSTANTS.IMG_SIZES.POSTER_MEDIUM)
        : '');
    card.classList.remove('hidden');
}

/**
 * Ряд «Коллекция: …» — остальные фильмы франшизы (belongs_to_collection),
 * по порядку выхода. Состав отдаёт сервер (/api/tmdb/collection/parts, с
 * 1.0.55); старый сервер отвечает 404 — ряда просто нет. Ответ держим в
 * памяти: в соседние фильмы той же коллекции переходят часто.
 */
var detailCollectionCache = {};

/*
 * Плотность лент под сценой. С 2026-11-17 страница прокрутки — пара соседних
 * лент (cinemaLaneGeometry в control.js), поэтому важен не их счёт, а есть ли
 * подряд две ленты постеров — «Коллекция» и «Похожие». Нет коллекции —
 * класс cinema-roomy: плитки людей и постеры крупнее (иначе под парой лент на
 * ТВ пустая треть экрана). Есть — постеры обеих лент мельче, чтобы пара
 * «Коллекция + похожие» уместилась на страницу (styles.css, «две ленты на
 * страницу»). Зовётся после каждой отрисовки ленты: коллекция приходит позже.
 */
var CINEMA_LANE_WRAP_IDS = ['catalog-detail-episodes-wrap', 'catalog-detail-crew-wrap', 'catalog-detail-actors-wrap',
    'catalog-detail-collection-wrap', 'catalog-detail-recommendations-wrap'];

function updateCinemaLaneDensity(collectionPending) {
    var dv = getEl('detail-view');
    if (!dv) return;
    // collectionPending — коллекция ещё в пути: без неё карточка показалась бы
    // крупной и через мгновение сжалась бы
    var cw = getEl('catalog-detail-collection-wrap');
    var collection = !!collectionPending ||
        !!(cw && !cw.classList.contains('hidden') && cw.style.display !== 'none');
    dv.classList.toggle('cinema-roomy', !collection);
}

/** Коллекция уже загружалась и в ней только этот фильм — ленты не будет */
function collectionKnownEmpty(item, bc) {
    var d = detailCollectionCache[String(bc.id)];
    if (!d || !Array.isArray(d.items)) return false;
    for (var i = 0; i < d.items.length; i++) {
        if (String(d.items[i].id) !== String(item.id)) return false;
    }
    return true;
}

function renderDetailCollection(item, src) {
    var wrap = getEl('catalog-detail-collection-wrap'), grid = getEl('catalog-detail-collection');
    if (!wrap || !grid) return;
    wrap.classList.add('hidden');
    var bc = src && src.belongs_to_collection;
    if ((item.media_type || 'movie') !== 'movie' || !bc || !bc.id) return;

    var key = String(bc.id);
    var cached = detailCollectionCache[key];
    var p = cached ? Promise.resolve(cached)
        : safeFetch(SERVER_URL + '/api/tmdb/collection/parts?id=' + encodeURIComponent(key), { timeout: 15000 });
    p.then(function (d) {
        // Коллекции не будет (старый сервер, сбой) — плиткам вернуть крупный размер
        if (!d || !d.success || !Array.isArray(d.items)) {
            if (isDetailStillCurrent(item)) updateCinemaLaneDensity();
            return;
        }
        detailCollectionCache[key] = d;
        if (!isDetailStillCurrent(item)) return;
        var parts = [];
        for (var i = 0; i < d.items.length; i++) {
            if (String(d.items[i].id) !== String(item.id)) parts.push(d.items[i]);
        }
        // Коллекция из одного этого фильма — ленты не будет, плотность пересчитать
        if (!parts.length) { updateCinemaLaneDensity(); return; }

        // «28 дней (Коллекция)» → «Коллекция: 28 дней»
        var name = String(d.name || bc.name || '').replace(/\s*\((?:коллекция|collection)\)\s*$/i, '');
        wrap.firstChild.textContent = name ? 'Коллекция: ' + name : 'Коллекция';

        var pool = ensureDetailRowPool(grid, CATALOG_CONSTANTS.MAX_RECOMMENDATIONS, buildRecommendationCard);
        hideDetailRowMessage(grid);
        for (var j = 0; j < pool.length; j++) {
            if (!parts[j]) { hideDetailCard(pool[j]); continue; }
            fillRecommendationCard(pool[j], parts[j], 'movie');
        }
        resetDetailRowScroll(grid);
        wrap.classList.remove('hidden');
        updateCinemaLaneDensity();
        // Ряд пришёл после того, как фокус и список фокусируемого собраны
        if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
    });
}

/**
 * Делегированный обработчик кликов по деталям (рекомендации и трейлеры)
 */
function setupDetailDelegation(dv) {
    // Удаляем старый обработчик, если есть
    if (dv._detailClickHandler) {
        dv.removeEventListener('click', dv._detailClickHandler);
    }
    dv._detailClickHandler = function (e) {
        var episodeCard = e.target.closest('.catalog-episode-card');
        if (episodeCard) {
            playCardEpisode(episodeCard);
            return;
        }
        // Клик по актёру — уходим из карточки в сетку с его фильмографией
        var actorCard = e.target.closest('.catalog-actor-card');
        if (actorCard && actorCard.dataset.personId) {
            openPersonCatalog(actorCard.dataset.personId, actorCard.dataset.personName);
            return;
        }
        // Клик по рекомендации
        var recCard = e.target.closest('.catalog-recommendation-card');
        if (recCard) {
            if (window.Nav) Nav.push('detail', Nav.detailData({
                id: recCard.dataset.tmdbId, media_type: recCard.dataset.mediaType, title: recCard.dataset.title
            }));
            showCatalogDetail({
                id: recCard.dataset.tmdbId,
                media_type: recCard.dataset.mediaType,
                torrent: [{ name: recCard.dataset.title }],
                title: recCard.dataset.title,
                name: recCard.dataset.title
            }, 0, null);
            return;
        }
    };
    dv.addEventListener('click', dv._detailClickHandler);
}

/* ===== «ПРОДОЛЖИТЬ» И СЕРИИ В КАРТОЧКЕ =====
 * У того, что есть в ряду «Продолжить просмотр», в «сцене» первая кнопка —
 * «Продолжить» с той же подписью, что на баннере главной, а у сериала ниже
 * кнопок идёт лента серий раздачи, которую смотрели: кадр, название, размер и
 * полоса просмотра, как на плитках «Моих торрентов». Запускает обе
 * resumeWatching (player.js) с возвратом сюда же, в карточку.
 *
 * Лента — свои плитки, а не .file-item: те живут в #files-list и завязаны на
 * торрентную карточку (описание под фокусом, поиск по хэшу, кнопка play).
 * Плитки только прибавляются, лишние гасятся, как и в других лентах. */
var detailResume = { item: null, resume: null, hash: '', tiles: [] };

/**
 * Досмотрена последняя серия раздачи — «Следующей серии» нет, и кнопку не
 * показываем вовсе (раньше она оставалась и по нажатию давала только тост).
 * Есть ли следующий файл, знает лишь список раздачи из TorrServer, поэтому
 * кнопка сперва видна и гаснет по ответу loadResumeEpisodes; уже известный
 * конец (player.js: resumeHasNextKnown, на сеанс) гасим сразу — при возврате
 * из плеера она не мигает. Лента серий при этом остаётся.
 */
function hideDetailResumeBtn(btn) {
    var hadFocus = btn.classList.contains('focused');
    btn.classList.add('hidden');
    if (hadFocus) {
        btn.classList.remove('focused');
        focusDetailMain();
    }
    if (typeof window.invalidateFocusCache === 'function') window.invalidateFocusCache();
}

function setupDetailResume(item) {
    var btn = getEl('catalog-resume-btn');
    var r = window.HomeScreen && typeof HomeScreen.resumeFor === 'function' ? HomeScreen.resumeFor(item) : null;
    detailResume.item = item;
    detailResume.resume = r;
    if (!btn) return null;
    var finished = !!r && typeof window.isResumeFinished === 'function' && window.isResumeFinished(r);
    var knownLast = finished && typeof window.resumeHasNextKnown === 'function' && window.resumeHasNextKnown(r) === false;
    btn.classList.toggle('hidden', !r || knownLast);
    if (!r) return null;
    btn.textContent = HomeScreen.resumeLabel(item, r);
    btn.onclick = function () { playFromCard(item, r, btn); };
    if (item.media_type !== 'tv' || typeof window.loadResumeEpisodes !== 'function') return null;
    return window.loadResumeEpisodes(item, r).then(function (data) {
        // Пока шёл ответ, карточку могли сменить или место просмотра обновить
        if (finished && data && data.noNext && detailResume.item === item && detailResume.resume === r &&
            !btn.classList.contains('hidden')) {
            hideDetailResumeBtn(btn);
        }
        // Баннер главной под карточкой — его «Следующая серия» тоже уже не та
        if (window.HomeScreen && typeof HomeScreen.refreshPlayLabel === 'function') HomeScreen.refreshPlayLabel();
        return data;
    })['catch'](function () { return null; });
}

function playFromCard(item, resume, from, rewatch) {
    if (typeof window.resumeWatching !== 'function') return;
    var fail = function (text) {
        if (typeof window.showToast === 'function') window.showToast(text);
        focusDetailMain();
    };
    window.resumeWatching(item, resume, { card: from, rewatch: !!rewatch }).then(function (res) {
        if (res === 'started' || res === 'offline' || res === 'cancelled') return;
        // Кнопка «Торренты» рядом: ей раздачу и находят заново
        fail(res === 'last' ? 'Это последняя серия раздачи' : 'Раздачи больше нет в TorrServer — выберите её заново');
    }, function () {
        fail('Не удалось начать воспроизведение');
    });
}

/**
 * Серия запускается с места, где остановились; досмотренная — сначала.
 * Прогресс серий после неё стирается (prepareSeriesRewatch в player.js)
 */
function playCardEpisode(card) {
    var d = card.dataset;
    if (!d.hash || !detailResume.item) return;
    var at = Number(d.timecode) || 0, duration = Number(d.duration) || 0;
    var finished = typeof window.isResumeFinished === 'function' &&
        window.isResumeFinished({ timecode: at, duration: duration });
    playFromCard(detailResume.item, { hash: d.hash, fileId: d.fileId, timecode: finished ? 0 : at, duration: duration }, card, true);
}

function focusDetailMain() {
    var rb = getEl('catalog-resume-btn'), wb = getEl('catalog-watch-btn');
    var target = rb && !rb.classList.contains('hidden') ? rb : wb;
    if (target && typeof window.focusEl === 'function') window.focusEl(target);
}

function buildEpisodeCard() {
    var card = document.createElement('div');
    card.className = 'catalog-episode-card hidden';

    var still = document.createElement('div');
    still.className = 'catalog-episode-still';
    var img = document.createElement('img');
    img.decoding = 'async';
    img.alt = '';
    img.className = 'hidden';
    var noStill = document.createElement('div');
    noStill.className = 'catalog-episode-no-still hidden';
    img.onload = function () { img.classList.remove('hidden'); };
    img.onerror = function () { img.classList.add('hidden'); noStill.classList.remove('hidden'); };
    still.appendChild(img);
    still.appendChild(noStill);

    var play = document.createElement('div');
    play.className = 'catalog-episode-play';
    play.textContent = '▶';

    var info = document.createElement('div');
    info.className = 'catalog-episode-info';
    // marquee-text + span: длинное название проезжает под фокусом (control.js)
    var name = document.createElement('div');
    name.className = 'catalog-episode-name marquee-text';
    var nameText = document.createElement('span');
    name.appendChild(nameText);
    var size = document.createElement('div');
    size.className = 'catalog-episode-size';
    info.appendChild(name);
    info.appendChild(size);

    var bar = document.createElement('div');
    bar.className = 'catalog-episode-progress hidden';
    var fill = document.createElement('div');
    bar.appendChild(fill);

    card.appendChild(still);
    card.appendChild(play);
    card.appendChild(info);
    card.appendChild(bar);
    card._img = img;
    card._placeholder = noStill;
    card._nameBox = name;
    card._name = nameText;
    card._size = size;
    card._bar = bar;
    card._fill = fill;
    return card;
}

/**
 * @param {?Object} data ответ loadResumeEpisodes: {hash, files, progress, current}
 * @param {boolean} keepScroll вернулись из плеера: лента остаётся где была
 */
function renderDetailEpisodes(data, keepScroll) {
    var wrap = getEl('catalog-detail-episodes-wrap'), grid = getEl('catalog-detail-episodes');
    if (!wrap || !grid) return;
    var tiles = detailResume.tiles, files = (data && data.files) || [];
    while (tiles.length < files.length) {
        var fresh = buildEpisodeCard();
        fresh._poolIdx = tiles.length;      // столбец ленты — порядок загрузки кадров
        grid.appendChild(fresh);
        tiles.push(fresh);
    }
    var currentIdx = 0;
    for (var i = 0; i < tiles.length; i++) {
        var card = tiles[i], file = files[i];
        if (!file) {
            hideDetailCard(card);
            delete card.dataset.hash;
            delete card.dataset.fileId;
            continue;
        }
        var meta = typeof getTorrentEpisodeMeta === 'function' ? getTorrentEpisodeMeta(data.hash, file.id) : null;
        var label = typeof formatEpisodeLabel === 'function' ? formatEpisodeLabel(meta, i + 1) : 'Серия ' + (i + 1);
        var watched = data.progress && data.progress[String(file.id)];
        var current = String(file.id) === String(data.current);
        if (current) currentIdx = i;
        card.dataset.hash = data.hash;
        card.dataset.fileId = file.id;
        card.dataset.timecode = watched ? watched.timecode : 0;
        card.dataset.duration = watched ? watched.duration : 0;
        card._name.textContent = label;
        card._nameBox.classList.remove('marquee');
        card._size.textContent = typeof formatBytes === 'function' ? formatBytes(file.length) : '';
        var share = watched && watched.duration > 0 ? Math.min(watched.timecode / watched.duration, 1) : 0;
        card._bar.classList.toggle('hidden', !(share > 0));
        card._fill.style.width = (share * 100) + '%';
        card.classList.toggle('is-current', current);
        // Тот же кадр при возврате из плеера не снимаем — иначе он мигнул бы
        var still = meta && meta.stillPath ? buildTmdbPosterUrl(meta.stillPath, 'w300') : '';
        if (still !== card._posterUrl || !still) setDetailCardPoster(card, still);
        card.classList.remove('hidden');
    }
    wrap.classList.toggle('hidden', !files.length);
    updateCinemaLaneDensity();
    if (files.length && !keepScroll) {
        // Лента открывается на текущей серии: к сороковой пульт шёл бы долго.
        // Целым числом плиток — она встаёт по линии остальных блоков
        // По rect, а не offsetLeft: тот округляет, и на сороковой плитке набегают пиксели
        var step = files.length > 1 ? tiles[1].getBoundingClientRect().left - tiles[0].getBoundingClientRect().left : 0;
        if (typeof setScrollXImmediate === 'function') setScrollXImmediate(grid, step * currentIdx);
    }
    if (typeof window.invalidateFocusCache === 'function') window.invalidateFocusCache();
}

/**
 * Вышли из плеера, откуда бы ни запускали: перечитать историю (updateResume ждёт
 * таймкод выхода), а в открытой карточке — кнопку и плитки. Она может лежать и
 * скрытой под выдачей поиска, поэтому сверяем с detailResume, а не с
 * currentDetailItem: там на время просмотра раздача. Досмотренный фильм теряет
 * кнопку, и фокус с неё надо снять.
 */
function refreshDetailResume() {
    var item = detailResume.item;
    var update = window.HomeScreen && typeof HomeScreen.updateResume === 'function'
        ? HomeScreen.updateResume() : Promise.resolve();
    var stillHere = function () { return item && detailResume.item === item && isCinemaCatalogDetail(); };
    return update.then(function () {
        if (!stillHere()) return null;
        var episodes = setupDetailResume(item);
        var f = document.querySelector('.focused');
        if (AppState.currentScreen === 'detail' && (!f || f.offsetParent === null)) focusDetailMain();
        return episodes;
    }).then(function (data) {
        if (stillHere()) renderDetailEpisodes(data, true);
    });
}
window.refreshDetailResume = refreshDetailResume;

/**
 * Главная функция показа деталей каталога
 */
/**
 * Та же карточка сейчас открыта или пользователь успел уйти в другую?
 *
 * showCatalogDetail ждёт /details и актёров, а всё, что после await, пишет в
 * ОБЩИЙ #detail-view. Успел выйти и открыть соседний фильм — и опоздавший ответ
 * первой карточки затирал заголовок, постер, описание и фон уже открытой
 * второй. Экран специально не проверяем: из карточки можно уйти в поиск
 * торрентов, и там дорисовать её содержимое как раз нужно — вернёмся мы в неё же.
 */
function isDetailStillCurrent(item) {
    var cur = AppState.currentDetailItem;
    if (!cur || !item) return false;
    if (cur === item) return true;
    return item.id != null && String(cur.id) === String(item.id);
}

/**
 * Карточка без media_type — фильм: так её и рисуют все места ниже. Но запись в
 * историю, общий таймкод и поиск «Продолжить» берут поле как есть, и без него
 * сервер отклоняет /api/history/add. Без типа приходили зимние подборки модуля
 * halloween-collection до 1.2.1, а на телевизорах они лежат в IndexedDB до
 * конца сезона — поэтому чиним здесь, а не только в модуле.
 */
function ensureItemMediaType(item) {
    if (item && !item.media_type) item.media_type = 'movie';
}

var detailOpenToken = 0;

async function showCatalogDetail(item, index, posterUrl) {
    ensureItemMediaType(item);
    // Прямой режим через WASM (VIDAA ниже 9.5, браузер): воркер с libav.js
    // компилируется заранее, пока выбирают раздачу (wasm-playback.js: warm).
    // После анимации открытия — компиляция на ТВ занимает процессор
    if (window.WasmPlayback && WasmPlayback.warm) setTimeout(WasmPlayback.warm, 1500);
    // Переход карточка→карточка (рекомендация, актёр, «назад» по цепочке):
    // старую уводим ДО того, как тронем содержимое. Ниже setupDetailLayout и
    // resetDetailBackdrop чистят заголовок, фон и ряды — делать это на видимой
    // карточке значит показать её развалившейся, а следом ещё и моргнуть
    // чёрным. При открытии с нуля гасить нечего, и промис уже выполнен.
    if (typeof Animations !== 'undefined' && typeof Animations.beginDetailSwap === 'function') {
        var openToken = ++detailOpenToken;
        await Animations.beginDetailSwap();
        // Пока закрывалась шторка, открыли ещё одну карточку (два ОК подряд) —
        // показывает последняя
        if (openToken !== detailOpenToken) return;
    }
    // Остатки прошлой карточки (заголовок, постер, подзаголовок, метаданные,
    // блоки торрентного режима) снимаем ЗДЕСЬ, а не у вызывающей стороны:
    // к этому моменту карточка уже погасла, и разбор её на части никто не
    // видит. Раньше это делал «назад» по цепочке рекомендаций (app.js) прямо
    // на видимой карточке.
    if (typeof window.resetDetailBackground === 'function') {
        try { window.resetDetailBackground(); } catch (e) { }
    }
    var layout = setupDetailLayout(item, index, posterUrl);
    var dv = layout.dv, mc = layout.mc, aw = layout.aw, rw = layout.rw, savedScroll = layout.savedScroll;
    var title = getCatalogItemTitle(item), mt = item.media_type || 'movie';
    // Режим раскладки. Под .catalog-detail-mode в styles.css лежит вся адаптация
    // каталожной карточки под 1920 / 1280x720 / 1024 / 960x540, под
    // .torrent-detail-mode — раскладка торрентной. Класс ставит и
    // visibleItemsforDetail('showCatalogDetail'), но на ТВ может раздаваться его
    // старая сборка, поэтому дублируем здесь: без класса вернётся старая вёрстка.
    dv.classList.add('catalog-detail-mode');
    dv.classList.remove('torrent-detail-mode');
    // Ленты, спрятанные на странице прошлой карточки (markCinemaPage, control.js)
    if (typeof window.resetCinemaPage === 'function') window.resetCinemaPage(dv);
    // Фон прошлой карточки убираем сразу, а не в renderDetailHeader: тот ждёт
    // ответа fetchCatalogItemDetails, и всё это время открытая карточка стояла
    // на кадре предыдущего фильма. Вместе с кадром снимается и его цепочка
    // загрузки — догрузиться поверх новой карточки она уже не сможет.
    resetDetailBackdrop();
    AppState.currentDetailItem = item;
    AppState.currentScreen = 'detail';
    if (typeof Animations !== 'undefined') Animations.animateDetailShow();
    // При display:none браузер игнорирует запись в scrollTop. Сбрасываем
    // позицию и отменяем прежний твин после показа контейнера, до первого кадра.
    if (typeof window.resetGridScrollTransform === 'function') window.resetGridScrollTransform(dv);
    if (typeof Animations !== 'undefined' && typeof Animations.tweenScroll === 'function') {
        Animations.tweenScroll(dv, { scrollTop: 0 }, { duration: 0 });
    } else {
        dv.scrollTop = 0;
    }
    dv.style.pointerEvents = 'auto';
    if (mc) mc.style.pointerEvents = 'none';
    if (typeof window.hideCatalogDetailExtra === 'function') window.hideCatalogDetailExtra();
    if (typeof window.visibleItemsforDetail === 'function') window.visibleItemsforDetail('showCatalogDetail');
    var wb = getEl('catalog-watch-btn');
    // Звёздочка не ждёт ответа TMDB: id и media_type известны сразу из элемента
    setupFavoriteButton(item);
    // «Продолжить» — тоже: место просмотра уже есть в ряду главной. Серии
    // ходят в TorrServer и TMDB, поэтому запрос сразу, параллельно с деталями
    var episodesPromise = setupDetailResume(item);
    if (window.BestTorrents) BestTorrents.beginCard(item);
    if (aw) aw.classList.add('hidden');
    if (rw) rw.classList.add('hidden');
    if (wb) {
        var knownPoster = getCatalogKnownPosterUrl(item, posterUrl);

        wb.onclick = function () {
            AppState.currentScreen = 'search';

            // Карточку прячем ТОЛЬКО когда поиск что-то нашёл. Раньше её гасили
            // сразу, синхронно с запуском поиска, — и при пустом ответе (или
            // недоступном Jacred) человек оставался на пустом экране поиска без
            // возможности вернуться к фильму иначе как кнопкой «назад».
            // Поиск не висит бесконечно: ответа Jacred ждём JACRED_TIMEOUT_MS
            // (torrents.js), после чего промис отдаёт 0 и мы возвращаемся сюда.
            // Пока идёт поиск, карточка остаётся на месте: оверлей поиска лежит
            // выше неё (z-index 1000 против 100) и всё равно её закрывает.
            showCatalogSearch(wb.dataset.searchTitle || title, knownPoster, item)
                .then(function (found) {
                    if (found > 0) {
                        dv.style.display = 'none';
                        dv.style.pointerEvents = 'none';
                        if (mc) mc.style.pointerEvents = 'auto';
                        return;
                    }

                    // Ничего не нашли — возвращаем человека в карточку фильма.
                    // Порядок важен: сначала показываем карточку, и только
                    // потом уводим оверлей. Он непрозрачный и лежит выше, так
                    // что карточка проступает из-под него — вместо прежней
                    // резкой подмены кадра.
                    AppState.currentScreen = 'detail';
                    if (window.Nav) Nav.pop('search');
                    dv.style.display = 'block';
                    dv.style.pointerEvents = 'auto';
                    if (mc) mc.style.pointerEvents = 'none';

                    var so = getEl('search-overlay');
                    if (so) {
                        if (typeof Animations !== 'undefined' && typeof Animations.fadeOut === 'function') {
                            // Затухание начнётся с текущей прозрачности: если
                            // оверлей ещё проявлялся, оно просто развернёт его
                            // обратно, без скачка к единице
                            Animations.fadeOut(so, {
                                duration: Animations.UI_FADE.overlay,
                                display: 'none',
                                addHidden: true
                            });
                        } else {
                            so.classList.add('hidden');
                        }
                    }

                    // Свой баннер — только когда поиск действительно дошёл до
                    // Jacred и ничего не нашёл. Если Jacred не ответил (сеть,
                    // мёртвый хост, таймаут), баннер про него поиск уже
                    // показал, и «Торренты не найдены» поверх подменил бы
                    // причину: человек решил бы, что раздач нет, хотя их и не
                    // искали. Признак ставит setJacredSearchFailure
                    // (torrents.js), сбрасывается он в начале каждого поиска.
                    if (!AppState.lastSearchFailure && typeof window.showErrorBanner === 'function') {
                        window.showErrorBanner('Торренты не найдены',
                            'По запросу «' + (wb.dataset.searchTitle || title) + '» ничего нет');
                    }
                    // Фокус обратно в карточку, иначе он остаётся на сетке
                    // каталога под ней и пульт управляет не тем, что видно
                    setTimeout(function () {
                        if (window.ScreenStrategies && ScreenStrategies.detail &&
                            typeof ScreenStrategies.detail.ensureFocus === 'function') {
                            ScreenStrategies.detail.ensureFocus(true);
                        }
                    }, 80);
                });
        };
    }
    var restore = function () {
        if (mc && savedScroll > 0) setTimeout(function () { mc.scrollTop = savedScroll; }, 50);
    };

    // ==================== ПАРАЛЛЕЛЬНАЯ ЗАГРУЗКА ====================
    // Запускаем все независимые запросы одновременно
    var detailsPromise = fetchCatalogItemDetails(item);
    var actorsPromise = fetchCatalogActors(item);

    /* Шапку рисуем ТОЛЬКО по ответу сети, и это осознанно.
     *
     * Была попытка показывать её раньше — из заготовки, которую несёт плитка
     * «похожего» (там есть постер, кадр, описание, год и рейтинг). На бумаге
     * выходило мгновенно, на телевизоре — хуже прежнего: пути к картинкам это
     * ещё не картинки, их надо скачать и декодировать. Человек получал чёрную
     * карточку с кнопками и ждал ровно столько же, только теперь глядя на
     * полупустой экран вместо честного индикатора. Откатано. */

    // Ждём детали для рендера шапки (обычно самый быстрый запрос)
    var details = await detailsPromise;
    if (!isDetailStillCurrent(item)) return;   // пока ждали, открыли другую карточку
    restore();
    renderDetailHeader(item, posterUrl, details);

    // Ждём актёров (уже загружаются параллельно с деталями)
    var actors = await actorsPromise;
    if (!isDetailStillCurrent(item)) return;
    var src = details || item || {};
    // ТВ 16:9: режиссёр — первой плиткой ленты актёров, отдельного ряда нет
    var peopleMerged = cinemaPeopleMerged();
    if (peopleMerged) {
        var crewFirst = cinemaCrewAsActors(item, src);
        if (crewFirst.length) actors = crewFirst.concat(actors || []);
    }
    renderDetailActors(item, aw, actors);

    // Рекомендации — рендерим сразу из details
    renderDetailCrew(item, src, peopleMerged);
    renderDetailCollection(item, src);
    renderDetailRecommendations(src, rw, mt);
    var bc = src.belongs_to_collection;
    updateCinemaLaneDensity(mt === 'movie' && bc && bc.id && !collectionKnownEmpty(item, bc));
    if (episodesPromise) episodesPromise.then(function (data) {
        if (isDetailStillCurrent(item)) renderDetailEpisodes(data, false);
    });

    // ==================== RUTUBE ТРЕЙЛЕР (параллельно) ====================
    stopTrailerBackground();
    var trailerTitle = src.title || src.name || title;
    var trailerOriginal = src.original_title || src.original_name || '';
    var trailerDate = src.release_date || src.first_air_date || '';
    var trailerCacheKey = String(item.id || '') + '_' + mt;
    var cachedTrailer = getCachedRutubeTrailer(trailerCacheKey);
    if (cachedTrailer) {
        // Уже искали — показываем мгновенно (важно при возврате из плеера)
        rutubeTrailerState.currentUrl = cachedTrailer.url;
        rutubeTrailerState.currentTitle = cachedTrailer.title;
        showTrailerButton();
    } else {
        rutubeTrailerState.currentUrl = null;
        rutubeTrailerState.currentTitle = null;
        fetchRutubeTrailerCached({ id: item.id, type: mt }, trailerTitle, trailerOriginal, trailerDate).then(function (result) {
            if (!result || !result.url) return;
            putCachedRutubeTrailer(trailerCacheKey, result.url, result.title || trailerTitle);
            // Показываем, только если пользователь всё ещё на этой карточке
            if (AppState.currentScreen === 'detail' &&
                AppState.currentDetailItem &&
                String(AppState.currentDetailItem.id) === String(item.id)) {
                rutubeTrailerState.currentUrl = result.url;
                rutubeTrailerState.currentTitle = result.title || trailerTitle;
                showTrailerButton();
            }
        }).catch(function (e) {
            console.warn('RuTube trailer search failed:', e);
        });
    }
    // ==================== КОНЕЦ БЛОКА ====================

    // Делегирование событий
    setupDetailDelegation(dv);
    // Фокус на кнопку просмотра: «Продолжить», если она есть, иначе «Торренты»
    requestAnimationFrame(function () {
        if (typeof updateFocusableElements === 'function' && typeof setFocus === 'function') {
            updateFocusableElements();
            var idx = -1;
            var mainBtn = detailResume.resume ? 'catalog-resume-btn' : 'catalog-watch-btn';
            if (typeof focusableElements !== 'undefined') {
                for (var i = 0; i < focusableElements.length; i++) {
                    if (focusableElements[i].id === mainBtn) { idx = i; break; }
                }
            }
            setFocus(idx !== -1 ? idx : 0);
        }
        // Шапка, актёры и похожие отрисованы, фокус на месте — снимаем «Загрузка…»
        if (typeof Animations !== 'undefined' && typeof Animations.detailContentReady === 'function') {
            Animations.detailContentReady();
        }
        if (window.BestTorrents) BestTorrents.cardReady(item, (wb && wb.dataset.searchTitle) || title, details);
    });
}

/* ============ УХОД ИЗ КАРТОЧКИ В РАЗДЕЛ ЧЕРЕЗ ШАПКУ ============
 *
 * По карточкам можно ходить долго: рекомендация → карточка → актёр → его
 * фильмография → снова карточка. «Назад» разматывает этот путь по одному шагу,
 * и вернуться в каталог с глубины десятка переходов — десяток нажатий. Шапка
 * разделов (js/home.js: DetailTopbar) даёт выход сразу.
 *
 * Ключевое отличие от «назад»: мы уходим НЕ по цепочке, а из неё. Значит саму
 * цепочку надо забыть целиком — иначе она всплывёт в следующей открытой
 * карточке, и «назад» из неё поведёт по чужим рекомендациям и чужим актёрам.
 */

/**
 * Кнопки шапки делятся на две группы, и ведут себя они противоположно.
 *
 * РАЗДЕЛЫ (ниже) уводят из карточки насовсем: карточка закрывается, путь
 * возвратов забывается целиком.
 *
 * НАЛОЖЕНИЯ (настройки, донат, поиск) открываются ПОВЕРХ карточки. Карточка
 * остаётся открытой под ними и ждёт возврата, поэтому ни закрывать её, ни
 * чистить путь нельзя. Поиск лежит в body с z-index 1000 против 100 у
 * #detail-view и перекрывает её сам; настройки — нет (см. prepareOverlayOverDetail).
 */
var DETAIL_NAV_SCREENS = {
    'home-nav-home': 'home',
    'tab-catalog': 'catalog',
    'tab-favorites': 'catalog',
    'tab-torrents': 'torrents'
};

/** Единственная точка входа для шапки, поднятой над карточкой */
function detailTopbarNavigate(btnId) {
    if (DETAIL_NAV_SCREENS[btnId]) exitDetailForSectionNav(btnId);
    else prepareOverlayOverDetail(btnId);
}

/**
 * Наложение открывается поверх карточки.
 *
 * Куда из него вернуться, помнит стек переходов (nav.js): под записью
 * наложения лежит карточка. Здесь только то, что стеку не по силам: убрать
 * шапку и, для настроек, спрятать карточку на время (см. ниже).
 */
function prepareOverlayOverDetail(btnId) {
    // Шапку убираем: она поднималась только чтобы дотянуться до кнопки.
    // Карточку и путь возвратов не трогаем — мы из неё не уходим.
    if (window.DetailTopbar && typeof DetailTopbar.ensureHome === 'function') {
        DetailTopbar.ensureHome();
    }

    // #config-screen живёт внутри #main-container, а у того z-index 1 — это
    // отдельный контекст наложения, и никакой z-index самих настроек не поднимет
    // их выше карточки (100). Они открывались, но под ней. Поэтому карточку на
    // время настроек прячем visibility — display не трогаем: по нему
    // restoreDetailAfterOverlay узнаёт, что возвращаться есть куда. Видимость
    // вернёт ensureDetailVisible (оттуда же) или любое новое открытие карточки.
    // Трейлер останавливаем: он играет со звуком и продолжал бы под настройками.
    if (btnId === 'settings-btn') {
        var dv = getEl('detail-view');
        if (dv && dv.style.display && dv.style.display !== 'none') {
            stopTrailerBackground();
            dv.style.visibility = 'hidden';
            dv.style.pointerEvents = 'none';
            var mc = getEl('main-container');
            if (mc) mc.style.pointerEvents = 'auto';
        }
    }
}

/**
 * Наложение закрылось — вернуть управление карточке, которая всё это время
 * стояла под ним.
 *
 * @returns {boolean} true — карточка на месте и снова главная на экране.
 *          false — карточки нет, закрывающему наложению решать самому.
 */
function restoreDetailAfterOverlay() {
    var dv = getEl('detail-view');
    if (!dv || !dv.style.display || dv.style.display === 'none') return false;
    if (!AppState.currentDetailItem) return false;

    AppState.currentScreen = 'detail';

    dv.style.pointerEvents = 'auto';
    var mc = getEl('main-container');
    if (mc) mc.style.pointerEvents = 'none';

    // Карточка уже отрисована — показываем без затухания, но со снятием
    // недоигранного закрытия, иначе останется прозрачной
    if (typeof Animations !== 'undefined' && typeof Animations.ensureDetailVisible === 'function') {
        Animations.ensureDetailVisible();
    }

    if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
    setTimeout(function () {
        if (window.ScreenStrategies && ScreenStrategies.detail &&
            typeof ScreenStrategies.detail.ensureFocus === 'function') {
            ScreenStrategies.detail.ensureFocus(true);
        }
    }, CATALOG_CONSTANTS.FOCUS_DELAY_MS);
    return true;
}

/**
 * Забыть путь возвратов карточки целиком.
 *
 * Сам путь — это стек переходов (nav.js), его сбрасывает Nav.reset при уходе
 * в раздел. Здесь — то, что ещё живёт в AppState: какую карточку открыть при
 * возврате из плеера, из поиска и по аппаратной кнопке Android.
 */
function clearDetailReturnPath() {
    catalogState.person = null;

    AppState.currentDetailItem = null;
    AppState.androidBackCatalog = '';
}

/**
 * @param {string} [btnId] какую кнопку шапки нажали — по ней открываем раздел,
 *        если его собственный обработчик этого не сделает.
 */
function exitDetailForSectionNav(btnId) {
    if (window.Nav && DETAIL_NAV_SCREENS[btnId]) Nav.reset(DETAIL_NAV_SCREENS[btnId]);
    var dv = getEl('detail-view');
    var mc = getEl('main-container');

    // Шапку возвращаем ПЕРВОЙ. Дальше карточка гаснет, и оставленная внутри неё
    // шапка погасла бы вместе с ней — раздел остался бы без навигации.
    if (window.DetailTopbar && typeof DetailTopbar.ensureHome === 'function') {
        DetailTopbar.ensureHome();
    }

    clearDetailReturnPath();

    stopTrailerBackground();
    hideCatalogDetailView(true);

    if (typeof Animations !== 'undefined' && typeof Animations.animateDetailHide === 'function') {
        Animations.animateDetailHide(dropCatalogDetailLayout);
    } else if (dv) {
        dv.style.display = 'none';
        dropCatalogDetailLayout();
    }
    if (dv) dv.style.pointerEvents = 'none';
    if (mc) mc.style.pointerEvents = 'auto';

    var screen = DETAIL_NAV_SCREENS[btnId];
    if (!screen || screen === 'home') return;   // «Главную» открывает goHome() сам

    AppState.currentScreen = screen;

    // Кнопка своего же раздела ничего не сделает: её обработчик в app.js выходит
    // по classList.contains('active'). Раз так, показать раздел — на нас.
    var btn = getEl(btnId);
    if (!btn || !btn.classList.contains('active')) return;

    if (typeof showContentScreen === 'function') {
        var scroll = (AppState.contentScroll && AppState.contentScroll[screen]) || 0;
        showContentScreen(screen, scroll);
    }
    setTimeout(function () {
        if (window.ScreenStrategies && ScreenStrategies[screen] &&
            typeof ScreenStrategies[screen].ensureFocus === 'function') {
            ScreenStrategies[screen].ensureFocus(true);
        }
    }, CATALOG_CONSTANTS.FOCUS_DELAY_MS);
}

/**
 * Карточка перестала быть точкой возврата, пока над ней открыто наложение.
 *
 * Так бывает ровно в одном случае: свободный поиск, открытый из карточки, принял
 * запрос — дальше он возвращает на главную (см. searchTorrents в torrents.js).
 * Оставленная карточка не просто держит память: у неё z-index 100 против 1 у
 * #main-container, и на главной она осталась бы висеть поверх экрана.
 *
 * Гасим без затухания и не трогая текущий экран: карточка сейчас под наложением,
 * её никто не видит, а плавность здесь показывать некому.
 */
function dropDetailUnderOverlay() {
    var dv = getEl('detail-view');
    if (!dv) return false;

    clearDetailReturnPath();
    stopTrailerBackground();
    hideCatalogDetailView();

    dv.style.display = 'none';
    dv.style.pointerEvents = 'none';
    // Карточку прячем в обход animateDetailHide, поэтому подложку подмены
    // снимаем сами: оставшись поднятой, она закрыла бы каталог чёрным, когда
    // уйдёт оверлей поиска (animations.js: getDetailShade)
    if (typeof Animations !== 'undefined' && typeof Animations.dropDetailShade === 'function') {
        Animations.dropDetailShade();
    }
    var mc = getEl('main-container');
    if (mc) mc.style.pointerEvents = 'auto';

    if (typeof window.resetDetailBackground === 'function') {
        try { window.resetDetailBackground(); } catch (e) { }
    }
    return true;
}

window.clearDetailReturnPath = clearDetailReturnPath;
window.exitDetailForSectionNav = exitDetailForSectionNav;
window.dropDetailUnderOverlay = dropDetailUnderOverlay;
window.detailTopbarNavigate = detailTopbarNavigate;
window.restoreDetailAfterOverlay = restoreDetailAfterOverlay;

/** Снять раскладку карточки каталога — когда она уже погасла */
function dropCatalogDetailLayout() {
    var dv = getEl('detail-view');
    if (dv) dv.classList.remove('catalog-detail-mode');
}

/**
 * keepLayout — карточка ещё гаснет (animateDetailHide): раскладку снимет
 * dropCatalogDetailLayout в конце. Снятая сразу, она на пару кадров
 * превращала «сцену» в старую вёрстку, и карточка прыгала перед уходом
 */
function hideCatalogDetailView(keepLayout) {
    var dv = getEl('detail-view');
    if (!dv) return;

    stopTrailerBackground();
    if (window.BestTorrents) BestTorrents.leave();

    if (!keepLayout) dv.classList.remove('catalog-detail-mode');
    dv.style.backgroundImage = '';
    var se = getEl('detail-title-subtitle');
    if (se) se.textContent = '';
    AppState.detailMode = null;
}

function updateCatalogWatchButton(t) {
    var b = getEl('catalog-watch-btn');
    if (b) b.textContent = 'Торренты';
}

function onCatalogItemClick(item, index) {
    catalogState.lastSelectedIndex = index;
    catalogState.lastSelectedId = item.id;
    localStorage.setItem('lastCatalogCardIndex', item.num_index !== undefined ? item.num_index : index);
    // Фильмография помнит открытую карточку у себя: localStorage один на все
    // категории, и после захода в другую сетку возврат в эту вернул бы чужую
    // позицию
    if (catalogState.currentCatalog === 'person' && catalogState.person) {
        catalogState.person.lastIndex = index;
        catalogState.person.lastId = item.id;
    }
    var card = document.querySelector('#catalog-grid .torrent-card.catalog-card[data-catalog-index="' + index + '"]');
    var pu = null;
    if (card) {
        var img = card.querySelector('.torrent-poster img');
        if (img && img.src) pu = img.src;
    }
    AppState.catalogIndex = index;
    AppState.catalogPu = pu;
    AppState.androidBackCatalog = item;
    if (window.Nav) Nav.push('detail', Nav.detailData(item, index));
    showCatalogDetail(item, index, pu);
}

/**
 * Что из карточки TMDB можно подсказать Jacred при поиске торрентов.
 *
 * Набор тот же, что шлёт Lampa: title и title_original вместе, year, is_serial
 * (1 — фильм, 2 — сериал). Пара названий переключает Jacred из поиска по
 * строке Query в поиск по названиям раздачи, и это главное. Замеры по
 * jac.red и nmjc.duckdns.org: «Бегущий по лезвию 2049» строкой отдаёт 11
 * раздач, из них 9 — фильм 1982 года, а по названиям — 141, все свои;
 * «Пацаны» 322 → 367, «Во все тяжкие» 172 → 189. Меньше, чем строкой, по
 * названиям не выходило ни разу.
 *
 * Поэтому title_original идёт только вместе с title: в одиночку он режет
 * грубо и выбрасывает раздачи с чисто русским именем.
 *
 * year сериалу отдаём лишь при названиях. В поиске по строке это год первого
 * сезона, и он срезает поздние сезоны (у «Во все тяжкие» year=2008 убирал весь
 * 2–5 сезон), а в поиске по названиям сезоны с ним остаются (189 и с годом, и
 * без). Фильму год нужен в обоих режимах: «Дюна» без него — 234 раздачи
 * вперемешку с экранизацией 1984, с year=2021 — 173.
 *
 * details — ответ /api/tmdb/details (fetchTmdbDetails). Оригинальное название
 * и год берутся в первую очередь оттуда: в избранном, истории и плитках
 * «похожего» элемент урезан и original_title в нём нет, а у истории в
 * release_date вообще лежит дата просмотра (catalog-worker-patch.js).
 */
function buildJacredSearchHints(item, details) {
    if (!item) return null;
    var d = details || {};
    var mt = (item.media_type || AppState.mediaType || 'movie');
    var serial = mt === 'tv';
    var title = String(item.title || item.name || d.title || d.name || '').trim();
    var original = String(d.original_title || d.original_name ||
        item.original_title || item.original_name || '').trim();
    var year = getCatalogItemYear(d) || (item.isHistoryItem ? null : getCatalogItemYear(item));
    return {
        isSerial: serial ? 2 : 1,
        year: (serial && !title) ? null : year,
        title: title || null,
        titleOriginal: (title && original) ? original : null
    };
}

function showCatalogSearch(q, pu, item) {
    // Сюда приходят и мимо карточки — «Смотреть» в баннере главной (home.js)
    ensureItemMediaType(item);
    var st = getEl('tab-search'), tt = getEl('tab-torrents'), ct = getEl('tab-catalog'), so = getEl('search-overlay'), si = getEl('search-query');
    if (st && tt && ct && so) {
        st.classList.add('active');
        tt.classList.remove('active');
        ct.classList.remove('active');
        // Оверлей проявляется поверх карточки, а не подменяет её кадром.
        // Держим момент, когда он станет непрозрачным: только под ним можно
        // спрятать detail-view так, чтобы зритель этого не заметил (см. возврат
        // промиса ниже и обработчик кнопки «Торренты» в showCatalogDetail).
        var overlayShown = null;
        if (typeof Animations !== 'undefined' && typeof Animations.fadeIn === 'function') {
            overlayShown = new Promise(function (resolve) {
                Animations.fadeIn(so, {
                    duration: Animations.UI_FADE.overlay,
                    display: 'flex',
                    onDone: resolve
                });
            });
        } else {
            so.classList.remove('hidden');
        }
        if (si) { si.value = q; if (document.activeElement === si) si.blur(); }
        // Запрос задан карточкой — править его нельзя, иначе к найденному
        // прикрепится TMDB-контекст совсем другого фильма (см. setSearchLocked)
        if (typeof window.setSearchLocked === 'function') window.setSearchLocked(true, q);
        window.pendingCatalogPoster = pu;
        window.pendingCatalogItem = item;
        if (window.Nav) Nav.push('search', { key: 'search', label: q });
        if (item) {
            pu = getCatalogKnownPosterUrl(item, pu);

            window.pendingCatalogPoster = pu;
            window.pendingCatalogItem = item;

            AppState.pendingDetailItem = item;
            AppState.pendingDetailPoster = pu;
            AppState.pendingDetailTmdbId = item && (item.id || item.tmdbId) || null;
            AppState.pendingDetailMediaType = item && item.media_type || null;

            if (item && item.media_type) {
                AppState.mediaType = item.media_type;
            }
            AppState.pendingDetailIndex = catalogState.lastSelectedIndex;
        }
        AppState.currentScreen = 'search';

        // Год и тип для Jacred. Ставится после AppState.mediaType выше: он
        // служит запасным источником типа, когда у самого item его нет
        var cardHints = buildJacredSearchHints(item);
        AppState.jacredSearchHints = cardHints;
        // Оригинальное название и настоящий год — из деталей TMDB. Карточка
        // запросила их при открытии, так что обычно они уже в кэше или в пути;
        // ждать дольше таймаута safeFetch не придётся
        var detailsReady = (item && item.id)
            ? Promise.resolve(fetchTmdbDetails(item)).catch(function () { return null; })
            : Promise.resolve(null);

        // Другой фильм — фильтры поиска снова по умолчанию (torrents.js)
        if (typeof window.resetFiltersForCardSearch === 'function') {
            window.resetFiltersForCardSearch(item && (item.id || item.tmdbId)
                ? (item.media_type || '') + ':' + (item.id || item.tmdbId)
                : q);
        }

        // Возвращаем промис с числом найденного: вызывающая сторона (кнопка
        // «Торренты» в карточке) прячет detail-view только если искать было что.
        var searching = Promise.resolve(0);
        if (typeof window.searchTorrentsLegacy === 'function') {
            var tm = getEl('torrent-movie');
            if (tm) tm.value = 'torrentsearch';
            searching = detailsReady
                .then(function (details) {
                    // Пока ждали, из поиска могли уйти и сбросить подсказки
                    // (clearCatalogSearchContext) — тогда чужие не возвращаем
                    if (details && AppState.jacredSearchHints === cardHints) {
                        AppState.jacredSearchHints = buildJacredSearchHints(item, details);
                    }
                    return window.searchTorrentsLegacy(q);
                })
                .then(function (n) { return typeof n === 'number' ? n : 0; })
                .catch(function () { return 0; });
        }
        /* Фокус здесь БОЛЬШЕ НЕ СТАВИМ, и это не мелочь.
         *
         * Раньше оверлей поиска на этом месте только терял класс .hidden, а
         * display:none с него снимал уже showSearchResults — то есть вместе с
         * готовыми результатами. Пока он был скрыт, у всего внутри offsetParent
         * был null, фокусировать было нечего, и этот вызов вхолостую проходил
         * мимо.
         *
         * Теперь оверлей проявляется сразу (ради плавного перехода из
         * карточки), и тот же вызов через 200 мс попадает на ПУСТОЙ экран
         * поиска: результатов ещё нет, и фокус садится на строку запроса или на
         * «Фильтры». Через мгновение приезжают результаты, showSearchResults
         * ставит фокус заново — и человек видит, как фокус сначала оказывается
         * не там, а потом сам куда-то переезжает.
         *
         * Фокус ставит showSearchResults, ровно один раз и уже по готовому
         * списку. Пустая выдача тоже проходит через него, так что экран без
         * фокуса не останется. */
        /* Ответ отдаём сразу, без ожидания конца проявления оверлея.
         *
         * Здесь была попытка придержать его до непрозрачности — чтобы
         * detail-view прятался строго под готовым оверлеем. Обернулось
         * зависанием: showSearchResults зовёт fadeIn на том же оверлее второй
         * раз, а fadeIn начинается со stopFade — и onDone первого вызова уже
         * никогда не сработает. Промис не разрешался, detail-view не прятался
         * вовсе, и пульт навсегда оставался у скрытой карточки.
         *
         * Ждать и не нужно: оверлей непрозрачный и появляется мгновенно, а
         * поиск идёт заметно дольше любого перехода. */
        return searching;
    }
    return Promise.resolve(0);
}

function exitYoutubePlayer() {
    if (AppState.currentStreamId) {
        fetch(SERVER_URL + '/hls/stop/' + AppState.currentStreamId, { method: 'POST' }).catch(function () { });
        AppState.currentStreamId = null;
    }
    if (AppState.hls) { AppState.hls.destroy(); AppState.hls = null; }
    AppState.isYoutubePlayback = false;
    restoreUrlPlayerCors();
    var ctx = AppState.youtubeContext;
    if (ctx && ctx.currentDetailItem && ctx.currentDetailItem.id) {
        AppState.currentScreen = 'detail';
        getEl('player-screen').style.display = 'none';
        var dv = getEl('detail-view'), mc = getEl('main-container');
        if (dv) { dv.style.display = 'block'; dv.style.pointerEvents = 'auto'; }
        if (mc) mc.style.pointerEvents = 'auto';
        setTimeout(function () { showCatalogDetail(ctx.currentDetailItem, ctx.itemIndex || 0, null); }, 100);
        AppState.youtubeContext = null;
    } else if (catalogState && catalogState.currentCatalog) {
        if (typeof window.showCatalogList === 'function') window.showCatalogList();
    } else {
        var ts = getEl('torrserver-section');
        if (ts) ts.style.display = 'block';
        getEl('config-screen').style.display = 'none';
        if (typeof loadTorrents === 'function') loadTorrents(true);
    }
    setTimeout(function () {
        if (typeof updateFocusableElements === 'function' && typeof setFocus === 'function') {
            updateFocusableElements();
            var b = getEl('catalog-watch-btn'), i = -1;
            if (typeof focusableElements !== 'undefined') {
                for (var k = 0; k < focusableElements.length; k++) {
                    if (focusableElements[k].id === 'catalog-watch-btn') { i = k; break; }
                }
            }
            if (i !== -1) setFocus(i);
            else if (typeof window.focusFirstCatalogCard === 'function') window.focusFirstCatalogCard();
            else setFocus(0);
        }
    }, 200);
}

// ==================== СПИСОК КАТАЛОГОВ ====================
async function fetchAvailableCatalogs() {
    var d = await safeFetch(SERVER_URL + '/api/catalogs');
    return (d && d.success && d.catalogs) ? d.catalogs : [];
}

/**
 * Главный экран каталога — ряды-карусели в #catalog-rows.
 *
 * Ряды собираются один раз и остаются в DOM, пока открыта категория, поэтому
 * обычный возврат идёт по быстрому пути: ни сети, ни пересборки DOM, ни повторной
 * загрузки постеров. Полная пересборка — только при первом входе или force === true
 * (window.refreshCatalogRows).
 */
/**
 * Закрыть открытую категорию совсем: запросы, состояние и карточки сетки.
 * Раньше уход из сетки на другой раздел её сохранял — вкладка «Каталог»
 * возвращала в неё же. Вкладки больше нет, категорию открывают с главной
 * заново, а сотни скрытых карточек на слабом ТВ дороже повторной отрисовки.
 * Зовут её выход из сетки (showCatalogList) и показ главной (home.js).
 */
function releaseCatalogGrid() {
    abortCatalogRequests();
    if (typeof window.resetGridScrollTransform === 'function') window.resetGridScrollTransform();
    catalogState.currentCatalog = null;
    catalogState.items = [];
    catalogState.cardElements = {};
    catalogState.person = null;
    AppState.backCurrentCatalog = '';
    var oldGrid = getCatalogGridEl();
    if (oldGrid && (oldGrid.hasChildNodes() || oldGrid.style.display !== 'none')) {
        if (catalogFadedEl === oldGrid) catalogFadedEl = null;
        oldGrid.style.display = 'none';
        oldGrid.innerHTML = '';
        resetGridVisibilityWindow();
        resetGridChunks();
    }
}
window.releaseCatalogGrid = releaseCatalogGrid;

async function showCatalogList(force) {
    // Отдельного экрана со списком категорий больше нет: категории — ряд
    // плиток на главной (home.js, ряд «Категории»). Сюда приходят все выходы
    // из сетки — «назад» (backToCatalogList), ошибка загрузки, выход из плеера —
    // и все они ведут туда, откуда категорию открывали.
    if (window.HomeScreen && typeof HomeScreen.show === 'function') {
        releaseCatalogGrid();
        if (window.Nav) Nav.reset('home');
        HomeScreen.show({ restoreFocus: true });
        return true;
    }

    var rows = getCatalogRowsEl();
    if (!rows) return;
    abortCatalogRequests();

    catalogState.currentCatalog = null;
    catalogState.items = [];
    catalogState.cardElements = {};
    catalogState.loading = false;
    catalogState.loadedPostersCount = 0;
    catalogState.posterLoadQueue = [];
    catalogState.lastSelectedIndex = 0;
    catalogState.lastSelectedId = null;
    // lastSelectedRowKey / lastSelectedColIndex не сбрасываем: на них держится
    // restoreRowFocus(). Обнуляет их только обработчик вкладки «Каталог» (app.js),
    // чтобы обычное открытие вкладки начиналось с первой карточки.

    var catalogTab = getEl('tab-catalog');
    if (catalogTab) catalogTab.classList.add('active');
    // Ряды — это «Каталог», даже если уходим из «Избранного», открытого шапкой
    catalogState.favoritesFromTopbar = false;
    var favoritesTab = getEl('tab-favorites');
    if (favoritesTab) favoritesTab.classList.remove('active');
    var torrentsTab = getEl('tab-torrents');
    if (torrentsTab) torrentsTab.classList.remove('active');
    var searchTab = getEl('tab-search');
    if (searchTab) searchTab.classList.remove('active');

    // Быстрый путь: ряды уже в DOM — только показываем их обратно.
    //
    // Показ отложен: сначала ставим фокус и прокрутку на тот ряд, откуда ушли,
    // и только потом проявляем. Раньше порядок был обратный — ряды появлялись
    // на нулевой прокрутке, а через FOCUS_DELAY_MS уезжали на нужную строку, и
    // этот переезд был отлично виден.
    if (!force && rows.querySelector('.catalog-row') &&
        window.catalogRows && window.catalogRows.length) {
        showCatalogRowsView({ deferReveal: true });
        // abortCatalogRequests() выше отключил наблюдателя, поднимаем заново:
        // недогруженные постеры должны продолжить появляться при скролле
        resetStrandedRowPosters();
        initRowPosterLazyLoading();

        // Звёздочку могли нажимать в карточке — ряд «Избранное» пересобираем
        // здесь, один раз на возврат, а не на каждое нажатие. Ждём до
        // восстановления фокуса: иначе restoreRowFocus искал бы карточку в
        // ряду, который вот-вот заменят.
        await refreshFavoritesRow();

        var finishRowsReturn = function () {
            if (AppState.currentScreen !== 'catalog' || catalogState.currentCatalog) {
                // Ушли с каталога, пока перестраивались, — ряды всё равно
                // нельзя оставить невидимыми
                revealCatalogRowsView();
                return;
            }
            if (typeof updateFocusableElements === 'function') updateFocusableElements();
            // Прокрутка мгновенная: ряды сейчас невидимы, ехать некуда и
            // некому смотреть, а к моменту показа лента обязана уже стоять
            // на месте (control.js: withInstantScroll)
            if (typeof window.withInstantScroll === 'function') {
                window.withInstantScroll(restoreRowFocus);
            } else {
                restoreRowFocus();
            }
            revealCatalogRowsView();
        };

        // Кадр на раскладку рядов: до него геометрия ещё от прежнего состояния,
        // и restoreRowFocus увёл бы прокрутку не туда
        requestAnimationFrame(finishRowsReturn);
        return true;
    }

    window.catalogRows = [];
    window.catalogRowsData = {};

    showCatalogRowsView();
    rows.innerHTML = '<div class="catalog-rows-loading"><div class="loading-spinner" style="margin:0 auto 20px"></div><div style="font-size:16px;color:#aaa">Загрузка каталогов...</div></div>';
    if (typeof invalidateFocusCache === 'function') invalidateFocusCache();

    // Категории из CATALOG_CONFIG (в порядке объявления)
    var keys = [];
    for (var k in CATALOG_CONFIG) {
        if (CATALOG_CONFIG.hasOwnProperty(k)) keys.push(k);
    }

    // Прогрессивная загрузка рядов: каждый готовый ряд сразу уходит в DOM
    return loadCatalogRowsProgressively(rows, keys);
}

// ==================== РЯДЫ-КАРУСЕЛИ (список каталогов) ====================

/**
 * Загружает до 19 элементов для ряда категории
 */
function loadCatalogRowsProgressively(container, keys) {
    var MAX_PARALLEL_ROW_LOADS = 3;
    var results = new Array(keys.length);
    var nextToLoad = 0;
    var nextToRender = 0;
    var activeLoads = 0;
    var completedLoads = 0;
    var renderedRows = 0;
    var rowsActivated = false;
    var finished = false;

    function isCurrentCatalogList() {
        return AppState.currentScreen === 'catalog' && !catalogState.currentCatalog;
    }

    function finish(value, resolve) {
        if (finished) return;
        finished = true;
        resolve(value);
    }

    function observeRowPosters(row) {
        var fresh = false;
        if (!catalogState.rowPosterObserver) {
            // Подписывает все карточки, что уже в DOM, — эту в том числе
            initRowPosterLazyLoading();
            fresh = true;
        }

        // Сборка со всеми постерами: ряд целиком в очередь, наблюдателя не ждём.
        // Порядок постановки = порядок загрузки, а ряды приходят сверху вниз,
        // поэтому верхние картинки появляются первыми — как их и читают.
        if (CATALOG_CONSTANTS.PRELOAD_ALL_ROW_POSTERS_ON_START) {
            if (queueRowPosters(row, 0)) processRowPosterQueue();
            return;
        }

        if (fresh) return;
        var cards = row.querySelectorAll('.catalog-row-card');
        for (var i = 0; i < cards.length; i++) {
            if (cards[i].dataset.itemIndex !== undefined && cards[i].dataset.posterLoaded !== '1') {
                catalogState.rowPosterObserver.observe(cards[i]);
            }
        }
    }

    function activateRows() {
        if (rowsActivated) return;
        rowsActivated = true;
        requestAnimationFrame(function () {
            if (!isCurrentCatalogList()) return;
            if (typeof updateFocusableElements === 'function') updateFocusableElements();
            setTimeout(function () {
                if (!isCurrentCatalogList()) return;
                // Контейнер уже показан самим showCatalogList; display здесь —
                // страховка от чужого display:none, чтобы фокус нашёл карточки.
                container.style.display = '';
                restoreRowFocus();
            }, CATALOG_CONSTANTS.FOCUS_DELAY_MS);
        });
    }

    return new Promise(function (resolve) {
        function renderReadyRows() {
            if (!isCurrentCatalogList()) {
                finish(false, resolve);
                return;
            }
            var appended = 0;
            while (nextToRender < keys.length && results[nextToRender] !== undefined) {
                var result = results[nextToRender++];
                if (!result.items || result.items.length === 0) continue;
                var row = createCatalogRow(result.key, result.items);
                if (!row) continue;
                if (renderedRows === 0) {
                    container.innerHTML = '';
                    // Ряды пересобираются с нуля: наблюдатель оконной видимости
                    // держит ссылки на уже отсоединённые ряды — отпускаем его,
                    // observeRowVisibility создаст новый по первому же ряду.
                    resetRowVisibilityWindow();
                }
                container.appendChild(row);
                renderedRows++;
                appended++;
                observeRowPosters(row);
                observeRowVisibility(row);
                activateRows();
            }
            // Появились новые карточки — кэш фокуса в control.js держится на
            // счётчике поколений DOM, поэтому обязаны сказать об этом явно.
            if (appended && typeof invalidateFocusCache === 'function') invalidateFocusCache();
        }

        function scheduleLoads() {
            if (finished) return;
            if (!isCurrentCatalogList()) {
                finish(false, resolve);
                return;
            }
            if (completedLoads === keys.length) {
                if (renderedRows === 0) {
                    container.innerHTML = '<div class="catalog-rows-loading"><div style="font-size:48px;margin-bottom:20px">🎬</div><div style="font-size:18px;color:#aaa">Каталоги пусты</div></div>';
                    // Прежние ряды (если пересобирались по force) только что
                    // отсоединены — наблюдателю их держать незачем
                    resetRowVisibilityWindow();
                    if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
                }
                // Все ряды в DOM. Страховка на случай, если контейнер остался
                // погашенным (пустые каталоги, обрыв загрузки) — проявляем.
                revealCatalogGrid('', container);
                finish(true, resolve);
                return;
            }
            while (activeLoads < MAX_PARALLEL_ROW_LOADS && nextToLoad < keys.length) {
                (function (index, key) {
                    activeLoads++;
                    loadRowItems(key)
                        .then(function (items) { results[index] = { key: key, items: items || [] }; })
                        .catch(function () { results[index] = { key: key, items: [] }; })
                        .then(function () {
                            activeLoads--;
                            completedLoads++;
                            renderReadyRows();
                            scheduleLoads();
                        });
                })(nextToLoad, keys[nextToLoad]);
                nextToLoad++;
            }
        }

        scheduleLoads();
    });
}

async function loadRowItems(key) {
    var LIMIT = 10;
    if (key === 'favorites') return await loadFavoritesItems(LIMIT);
    if (key === 'history') {
        var data = await safeFetch(withClientId(SERVER_URL + '/api/history'), { timeout: 10000 });
        if (data && data.success && data.history && data.history.length) {
            window.catalogRowTotals[key] = data.history.length;
            return data.history.slice(0, LIMIT).map(function (item) {
                var pp = item.posterPath;
                if (pp && pp.indexOf('http') !== 0) pp = (pp.indexOf('/') === 0 ? pp : '/' + pp);
                return {
                    id: item.tmdbId, title: item.title, name: item.title,
                    media_type: item.mediaType, poster_path: pp,
                    vote_average: null, isHistoryItem: true, resume: item.resume || null
                };
            });
        }
        return [];
    }
    var cfg = CATALOG_CONFIG[key];
    if (!cfg || !cfg.url) return [];
    var d = await safeFetch(cfg.url + '/items?from=0&limit=' + LIMIT, { timeout: 10000 });
    if (d && d.success && d.items) return d.items.slice(0, LIMIT);
    return [];
}

/**
 * Создаёт DOM-структуру одного ряда
 */
function createCatalogRow(key, items) {
    var cfg = CATALOG_CONFIG[key];
    if (!cfg) return null;

    var row = document.createElement('section');
    row.className = 'catalog-row';
    row.dataset.catalogKey = key;

    // Заголовок ряда
    var header = document.createElement('div');
    header.className = 'catalog-row-header';
    header.innerHTML =
        '<h2 class="catalog-row-title">' + escapeHtml(cfg.name) + '</h2>' +
        '<div class="catalog-row-showall-hint">Показать все →</div>';
    header.addEventListener('click', function () {
        rememberRowEntry(key, null);
        if (key === 'history') loadHistoryCatalog();
        else if (key === 'favorites') loadFavoritesCatalog();
        else loadCatalog(key);
    });
    row.appendChild(header);

    // Карусель: вьюпорт прокручивается нативно по scrollLeft, трек — просто
    // флекс-лента с отступами. Позицию читают/пишут getScrollX / setScrollX
    // (control.js).
    //
    // Опыт с transform трека (AppState.homeRowTransform, isTxScroller в
    // control.js) сюда намеренно не распространён. Пока идёт CSS-переход
    // transform, Chrome 66 на каждом кадре делает UpdateLayerTree, и его цена
    // растёт с числом PaintLayer во всём документе: у карточек contain: paint,
    // а в каталоге 17 рядов по ~20 карточек, и скрытые visibility: hidden в
    // счёт входят. На эмуляторе ТВ это вышло на ~10% CPU основного потока
    // ДОРОЖЕ твина scrollLeft. На Главной невидимые ряды display: none, и там
    // transform выигрывает.
    var carousel = document.createElement('div');
    carousel.className = 'catalog-row-carousel';
    var viewport = document.createElement('div');
    viewport.className = 'catalog-row-viewport';
    var track = document.createElement('div');
    track.className = 'catalog-row-track';

    var rowCards = [];
    window.catalogRowsData[key] = items;

    // Карточки фильмов (до 19)
    for (var i = 0; i < items.length; i++) {
        var card = createRowCard(items[i], key, i);
        track.appendChild(card);
        rowCards.push(card);
    }

    // 20-я карточка — «Показать все»
    var showAll = createShowAllCard(key);
    track.appendChild(showAll);
    rowCards.push(showAll);

    viewport.appendChild(track);
    carousel.appendChild(viewport);
    row.appendChild(carousel);

    window.catalogRows.push(rowCards);
    return row;
}

/**
 * Карточка фильма в ряду
 */
function createRowCard(item, key, index) {
    var title = getCatalogItemTitle(item);
    var mt = item.media_type || 'movie';
    var id = item.id;
    var year = getCatalogItemYear(item);
    // Оценки на постере в рядах нет: её место — карточка сетки. Здесь это ещё
    // и лишний элемент на каждую карточку карусели.

    var card = document.createElement('div');
    card.className = 'torrent-card catalog-card catalog-row-card';
    card.dataset.catalogKey = key;
    card.dataset.itemIndex = index;
    card.dataset.itemId = id;
    card.dataset.mediaType = mt;
    card.dataset.title = title;

    card.innerHTML =
        '<div class="torrent-poster">' +
        '<div class="row-poster-img"><div class="no-poster catalog-poster-loading"></div></div>' +
        '</div>' +
        '<div class="torrent-info">' +
        '<div class="torrent-title">' + escapeHtml(title.length > 40 ? title.substring(0, 40) + '...' : title) + '</div>' +
        '<div class="torrent-meta"><span>' + (mt === 'tv' ? 'Сериал' : 'Фильм') + '</span>' +
        (year ? '<span>' + year + '</span>' : '') + '</div>' +
        '</div>';

    //loadRowPoster(card, item);
    return card;
}


/**
 * Карточка «Показать все» (20-я)
 */
function createShowAllCard(key) {
    var card = document.createElement('div');
    card.className = 'torrent-card catalog-folder-card catalog-row-card catalog-show-all';
    card.dataset.catalogKey = key;
    // Сколько всего в категории и когда она обновлялась — раньше это была
    // полоса над сеткой. Число кладёт loadRowItems (catalogRowTotals), дату
    // дописывает catalog-idb-patch.js по /api/catalogs.
    var total = window.catalogRowTotals && window.catalogRowTotals[key];
    card.innerHTML =
        '<div class="show-all-inner">' +
        '<div class="show-all-icon">→</div>' +
        '<div class="show-all-text">Показать<br>все</div>' +
        '<div class="show-all-meta">' +
        '<div class="show-all-count">' + (total ? 'Всего: ' + total : '') + '</div>' +
        '<div class="show-all-date"></div>' +
        '</div>' +
        '</div>';
    return card;
}

/**
 * Загрузка постера для карточки ряда
 */
async function loadRowPoster(card, item) {
    var imgBox = card.querySelector('.row-poster-img');
    if (!imgBox) return;
    var id = item.id;
    var mt = item.media_type || 'movie';
    var cacheKey = id + '_' + mt;

    var cached = catalogState.posterCache.get(cacheKey);
    if (cached) { await setRowPosterImg(imgBox, cached, true); return; }

    if (item.poster_path) {
        // Размер — getPosterCardSize(), как в сетке: тогда URL совпадает
        // с тем, что уже лежит в posterCache, и setRowPosterImg не пересобирает его.
        var url = getTmdbImageUrl(item.poster_path, getPosterCardSize());
        catalogState.posterCache.set(cacheKey, url);
        await setRowPosterImg(imgBox, url, true);
        return;
    }

    if (id && id !== 'undefined' && id !== 'null' && window.CatalogWorker) {
        try {
            var posterResult = await CatalogWorker.fetchPosterUrl(
                id,
                mt,
                getCatalogItemTitle(item),
                getProtocolBase(),
                getPosterCardSize()
            );

            if (posterResult && posterResult.posterUrl) {
                var url2 = normalizePosterUrl(posterResult.posterUrl);

                catalogState.posterCache.set(cacheKey, url2);

                if (card.isConnected) await setRowPosterImg(imgBox, url2, true);

                return;
            }
        } catch (e) { }
    }

    if (card.isConnected) imgBox.innerHTML = '<div class="no-poster">Нет постера</div>';
}

/**
 * Постер карточки, на которую только что встал фокус, — вне очереди и вне
 * пейсинга. Пока пользователь листает, processRowPosterQueue стоит (см. там же),
 * и без этой врезки фокус ехал бы по пустым рамкам. Один постер на нажатие
 * потянет любой телевизор, а очередь доберёт остальные, когда навигация утихнет.
 *
 * Зовётся из revealCatalogElement, то есть из focusEl (control.js) — ровно там,
 * где с карточки уже снимается оконное погашение.
 *
 * Но не сразу: сначала фокус переезжает и докручивается карусель, и только потом
 * вставляется картинка. Раньше загрузка стартовала здесь же, параллельно твину,
 * и вставка (замена содержимого бокса 260×460 внутри анимируемого слоя) попадала
 * ровно в середину анимации — те самые микрофризы на горизонтальной прокрутке.
 * Ждём по тем же условиям, что и общая очередь: твин докрутился и кнопку не держат.
 */
function ensureRowPosterNow(card) {
    if (!card || !card.classList || !card.classList.contains('catalog-row-card')) return;
    // Карточки главной тоже .catalog-row-card, но ключ у них свой (data-home-key)
    // и грузит их home.js — сюда они попадать не должны.
    if (!card.dataset.catalogKey) return;
    if (card.dataset.posterStarted === '1') return;      // загрузка уже идёт

    // Одна карточка в ожидании: ушли дальше — прежнюю доберёт очередь, она из
    // неё не вынималась. Ноль в задержке не для красоты: твин карусели запускает
    // focusEl уже ПОСЛЕ этого вызова, и без отступа проверять было бы нечего.
    catalogState.focusPosterCard = card;
    scheduleFocusRowPoster(0);
}

/**
 * Фокус вошёл в ряд — ставим в очередь ВСЕ его постеры, а не только те, что
 * попали в кадр. Наблюдатель с ROW_POSTER_MARGIN_X_PX видит от силы полторы
 * карточки за краем экрана, поэтому при движении вправо фокус упирался в пустые
 * рамки и ждал загрузку. Ряд — это максимум 19 карточек: очередь с её
 * ROW_POSTER_CONCURRENCY и паузами на время навигации разберёт их сама, не
 * складывая всё в один кадр.
 *
 * Вместе с рядом фокуса набираем и ROW_POSTER_PRELOAD_ROWS рядов ниже — к
 * моменту спуска их постеры уже на месте. Порядок постановки и есть порядок
 * загрузки: сначала ряд под фокусом, потом нижние.
 *
 * Один проход на ряд: повторный вход в тот же ряд ничего не пересобирает,
 * а при возврате в каталог метку снимает initRowPosterLazyLoading.
 */
function queueFocusedRowPosters(card) {
    if (!card.dataset.catalogKey) return;               // карточка главной — её грузит home.js

    var row = card.closest ? card.closest('.catalog-row') : null;
    if (!row || catalogState.rowPostersQueuedFor === row) return;
    catalogState.rowPostersQueuedFor = row;

    // Ряд под фокусом — от карточки под фокусом; ряды ниже — с начала: спускаясь,
    // человек попадает в них на первую карточку.
    var queued = queueRowPosters(row, parseInt(card.dataset.itemIndex, 10));

    var next = row;
    for (var i = 0; i < CATALOG_CONSTANTS.ROW_POSTER_PRELOAD_ROWS; i++) {
        next = nextCatalogRow(next);
        if (!next) break;
        queued += queueRowPosters(next, 0);
    }

    if (queued) processRowPosterQueue();
}

/** Следующий ряд-карусель за данным (между рядами могут лежать другие элементы) */
function nextCatalogRow(row) {
    var el = row.nextElementSibling;
    while (el && !el.classList.contains('catalog-row')) el = el.nextElementSibling;
    return el;
}

/**
 * Ставит в очередь все постеры одного ряда, начиная с карточки from и по кругу
 * (хвост слева уходит в конец): то, к чему человек подойдёт первым, грузится
 * первым. Ряд ниже экрана ставится с нуля — from там 0.
 *
 * @returns {number} сколько карточек добавлено в очередь
 */
function queueRowPosters(row, from) {
    var key = row.dataset.catalogKey;
    var items = key && window.catalogRowsData && window.catalogRowsData[key];
    if (!items) return 0;
    if (!catalogState.rowPosterQueue) catalogState.rowPosterQueue = [];

    var cards = row.querySelectorAll('.catalog-row-card');
    if (isNaN(from) || from < 0 || from > cards.length) from = 0;

    var order = [];
    for (var i = from; i < cards.length; i++) order.push(cards[i]);
    for (var j = 0; j < from; j++) order.push(cards[j]);

    var queued = 0;
    for (var k = 0; k < order.length; k++) {
        var c = order[k];
        if (c.dataset.posterLoaded === '1') continue;    // уже загружена или в очереди
        var idx = parseInt(c.dataset.itemIndex, 10);
        if (isNaN(idx) || !items[idx]) continue;         // «Показать все» — без постера
        c.dataset.posterLoaded = '1';
        if (catalogState.rowPosterObserver) catalogState.rowPosterObserver.unobserve(c);
        catalogState.rowPosterQueue.push({ card: c, item: items[idx] });
        queued++;
    }

    return queued;
}

function scheduleFocusRowPoster(delay) {
    if (catalogState.focusPosterTimer) clearTimeout(catalogState.focusPosterTimer);
    catalogState.focusPosterTimer = setTimeout(function () {
        catalogState.focusPosterTimer = null;
        var card = catalogState.focusPosterCard;
        if (!card) return;
        if (!card.isConnected) { catalogState.focusPosterCard = null; return; }
        if (isRowScrollAnimating() || window.navHold) {
            scheduleFocusRowPoster(CATALOG_CONSTANTS.ROW_POSTER_RETRY_MS);
            return;
        }
        catalogState.focusPosterCard = null;
        loadFocusRowPoster(card);
    }, delay);
}

function loadFocusRowPoster(card) {
    if (card.dataset.posterStarted === '1') return;
    var key = card.dataset.catalogKey;
    if (!key) return;

    var box = card.querySelector('.row-poster-img');
    if (!box || box.querySelector('img')) return;        // постер уже на месте

    var idx = parseInt(card.dataset.itemIndex, 10);
    if (isNaN(idx)) return;                              // «Показать все» — без постера
    var items = window.catalogRowsData && window.catalogRowsData[key];
    if (!items || !items[idx]) return;

    // Карточка могла уже стоять в очереди — вынимаем, иначе загрузим дважды
    var q = catalogState.rowPosterQueue;
    if (q) {
        for (var i = 0; i < q.length; i++) {
            if (q[i].card === card) { q.splice(i, 1); break; }
        }
    }
    if (card.dataset.posterLoaded !== '1') {
        card.dataset.posterLoaded = '1';
        if (catalogState.rowPosterObserver) catalogState.rowPosterObserver.unobserve(card);
    }
    card.dataset.posterStarted = '1';
    loadRowPoster(card, items[idx]).catch(function () { });
}

// ==================== ЛЕНИВАЯ ЗАГРУЗКА ПОСТЕРОВ РЯДОВ ====================
/**
 * Снимает posterLoaded с карточек, которым постер так и не достался.
 *
 * Флаг ставится в момент попадания карточки в зону видимости, ещё до самой
 * загрузки. Если очередь после этого обнулили (вход в категорию → abortCatalogRequests,
 * повторный initRowPosterLazyLoading), такая карточка остаётся с флагом, но без
 * картинки — и наблюдатель её больше не возьмёт.
 */
function resetStrandedRowPosters() {
    var cards = document.querySelectorAll('#catalog-rows .catalog-row-card');
    for (var i = 0; i < cards.length; i++) {
        if (cards[i].dataset.posterLoaded !== '1') continue;
        var box = cards[i].querySelector('.row-poster-img');
        if (box && !box.querySelector('img')) {
            cards[i].dataset.posterLoaded = '0';
            cards[i].dataset.posterStarted = '0';   // иначе ensureRowPosterNow её пропустит
        }
    }
}

/**
 * Наблюдает за карточками рядов и ставит в очередь постеры тех,
 * что попали в зону видимости.
 *
 * В очередь идут все без исключения: раньше карточки с готовым poster_path
 * вставлялись здесь же, минуя очередь, и при входе ряда в кадр браузер получал
 * весь залп декодов сразу — на телевизоре это и есть фризы навигации. Теперь
 * единственный путь — processRowPosterQueue, который знает и про предел
 * параллельности, и про то, что во время прокрутки надо помолчать.
 */
function initRowPosterLazyLoading() {
    if (catalogState.rowPosterObserver) catalogState.rowPosterObserver.disconnect();
    catalogState.rowPosterQueue = [];
    catalogState.activeRowPosterLoads = 0;
    dropPosterReveals();
    if (catalogState.rowPosterQueueTimer) {
        clearTimeout(catalogState.rowPosterQueueTimer);
        catalogState.rowPosterQueueTimer = null;
    }
    if (catalogState.focusPosterTimer) {
        clearTimeout(catalogState.focusPosterTimer);
        catalogState.focusPosterTimer = null;
    }
    catalogState.focusPosterCard = null;
    catalogState.rowPostersQueuedFor = null;   // очередь обнулена — ряд под фокусом наберём заново

    catalogState.rowPosterObserver = new IntersectionObserver(function (entries) {
        for (var i = 0; i < entries.length; i++) {
            if (!entries[i].isIntersecting) continue;
            var card = entries[i].target;
            if (card.dataset.posterLoaded === '1') continue;

            var key = card.dataset.catalogKey;
            var idx = parseInt(card.dataset.itemIndex, 10);
            if (isNaN(idx)) continue;                       // «Показать все» — без постера
            var items = window.catalogRowsData && window.catalogRowsData[key];
            if (!items || !items[idx]) continue;

            card.dataset.posterLoaded = '1';                // защита от повторной постановки
            catalogState.rowPosterObserver.unobserve(card);
            catalogState.rowPosterQueue.push({ card: card, item: items[idx] });
        }
        processRowPosterQueue();
    }, {
        rootMargin: CATALOG_CONSTANTS.POSTER_OBSERVER_MARGIN_PX + 'px ' +
            CATALOG_CONSTANTS.ROW_POSTER_MARGIN_X_PX + 'px',
        threshold: 0.1
    });

    var cards = document.querySelectorAll('#catalog-rows .catalog-row-card');
    for (var i = 0; i < cards.length; i++) {
        if (cards[i].dataset.itemIndex !== undefined && cards[i].dataset.posterLoaded !== '1') {
            // Карточку берём под наблюдение заново, значит прежняя попытка
            // загрузки не в счёт (её могли обнулить вместе с очередью —
            // см. resetStrandedRowPosters).
            cards[i].dataset.posterStarted = '0';
            catalogState.rowPosterObserver.observe(cards[i]);
        }
    }
}

// ==================== ОКОННАЯ ВИДИМОСТЬ (как в Lampa) ====================

/**
 * Строки/карточки, которые дальше VISIBILITY_WINDOW_ROWS строк от вьюпорта,
 * получают класс catalog-offscreen (visibility: hidden) и перестают
 * отрисовываться. По мере приближения класс снимается, с уходящей стороны —
 * ставится, поэтому «живыми» всегда остаются только видимые строки плюс запас.
 *
 * Почему visibility, а не display: none — бокс остаётся на месте, значит
 * scrollHeight контейнера и позиция скролла не меняются, и IntersectionObserver
 * продолжает видеть элемент (у display:none прямоугольник нулевой, класс уже
 * никогда бы не снялся). Фокус по скрытым элементам ходить может: offsetParent
 * у них не null, то есть VISIBLE() в control.js их по-прежнему считает.
 *
 * Отличие от content-visibility: auto на .torrent-card.catalog-card
 * (styles.css:3305): тот работает только с Chromium 85+ (на Vidaa OS его нет),
 * решает сам, что считать «около вьюпорта», и гасит карточку, но не ряд целиком
 * с заголовком и композиторным слоем карусели.
 *
 * Ошибка в безопасную сторону: элементы создаются видимыми, скрывает их только
 * колбэк наблюдателя. Если IntersectionObserver не сработает, мы потеряем
 * оптимизацию, но не покажем пустой экран.
 */
var OFFSCREEN_CLASS = 'catalog-offscreen';

/**
 * Запас в пикселях = высота образцового элемента × VISIBILITY_WINDOW_ROWS.
 * Считается один раз на создание наблюдателя (rootMargin потом не поменять),
 * поэтому меряем уже лежащий в DOM элемент.
 */
function measureVisibilityMargin(sample) {
    var h = sample ? sample.offsetHeight : 0;
    if (!h) return CATALOG_CONSTANTS.VISIBILITY_FALLBACK_MARGIN_PX;
    return Math.round(h * CATALOG_CONSTANTS.VISIBILITY_WINDOW_ROWS);
}

/**
 * Высота строки сетки — линейка для распорок чанковой виртуализации.
 *
 * НЕ УДАЛЯТЬ вместе с остатками content-visibility, хотя выглядит как его
 * обслуга. Появилась она действительно ради contain-intrinsic-size (резерв под
 * неотрисованной карточкой обязан был совпадать с реальной высотой ряда, иначе
 * каждый входящий в кадр ряд толкал всё, что ниже), и CSS-переменную
 * --catalog-card-h сейчас не читает никто: оба правила contain-intrinsic-size
 * закомментированы.
 *
 * Но главный потребитель теперь другой — catalogState.rowBoxH. По нему
 * dehydrateChunk считает высоту распорки, а hydrateChunk — шаг её ужимания.
 * Без замера оба откатываются на getBoundingClientRect, и разворот чанка
 * начинает сдвигать содержимое: это и есть «ступенька» при листании вверх.
 *
 * Реальную высоту знает только отрисованная сетка: она зависит от ширины окна,
 * числа колонок, шрифта и плотности (всё это задаёт ui-customizer.js).
 */
function measureCatalogCardHeight() {
    var grid = getCatalogGridEl();
    if (!grid) return;

    // Число колонок задаёт ui-customizer, поэтому берём его из вычисленных стилей
    // Без CSS Grid (Chrome 53) вычисленного шаблона нет — тогда берём число
    // колонок у навигации (control.js: getColumns, настройка ui-customizer)
    var cols = (typeof getColumns === 'function' && getColumns()) || 5;
    var tpl = window.getComputedStyle(grid).gridTemplateColumns;
    if (tpl && tpl !== 'none') cols = tpl.split(/\s+/).length;

    // Ряд растягивает карточки по самой высокой, значит максимум по первому ряду
    // и есть высота ряда (заголовок сетки занимает свой ряд: grid-column 1/-1).
    // Пропущенные рендером карточки пропускаем — они отдают старое значение
    // intrinsic-size, и замер закольцевался бы сам на себя.
    // clientHeight, а не offsetHeight: contain-intrinsic-size задаёт content box,
    // то есть без бордеров карточки (иначе резерв был бы на 2px больше реального).
    var cards = grid.querySelectorAll('.torrent-card.catalog-card');
    var h = 0;
    var boxH = 0;
    for (var i = 0; i < cards.length && i < cols; i++) {
        var poster = cards[i].querySelector('.torrent-poster');
        if (!poster || !poster.offsetHeight) continue;
        if (cards[i].clientHeight > h) h = cards[i].clientHeight;
        // Линейка для распорок — через getBoundingClientRect, а НЕ offsetHeight,
        // и дело именно в дробях.
        //
        // Оба дают внешнюю границу (бордеры включены, в отличие от
        // clientHeight), но offsetHeight округляет до целого пикселя, а высота
        // строки целой не бывает. При 960x540 и шести колонках колонка выходит
        // ровно 147px, постер при aspect-ratio 2/3 — (147-2)*1.5 = 217.5px,
        // карточка с подписью — 281.5px. offsetHeight отдаёт 282, шаг строки
        // становится 288 вместо 287.5, и каждая вставленная при развороте
        // строка сдвигает содержимое на полпикселя: 2.5px на чанк из пяти
        // строк. Этого хватает, чтобы прижатая к низу строка замерла чуть ниже
        // края — порог доводки как раз 2px.
        var boxRect = cards[i].getBoundingClientRect().height;
        if (boxRect > boxH) boxH = boxRect;
    }
    if (!(h > 0)) return;

    // Линейка для распорок чанков (dehydrateChunk). Пишем ДО раннего выхода
    // ниже: тот сторожит запись CSS-переменной, а не сам замер, и при неизменной
    // высоте линейка иначе так и не появилась бы.
    if (boxH > 0) catalogState.rowBoxH = boxH;

    // Пишем только при расхождении: замер зовут из нескольких мест, а лишняя
    // запись переменной — это инвалидация стилей всей сетки
    var prev = parseFloat(document.documentElement.style.getPropertyValue('--catalog-card-h'));
    if (!isNaN(prev) && Math.abs(prev - h) <= 1) return;

    document.documentElement.style.setProperty('--catalog-card-h', h + 'px');
}

/**
 * Держать резерв в согласии с реальной высотой карточки.
 *
 * Замер был одноразовым — через кадр после отрисовки сетки. В этот момент ещё
 * не приехал веб-шрифт: у запасного другие метрики строки, блок подписи выше,
 * и карточка меряется на ~25px больше настоящей. Завышенное число оставалось
 * навсегда, а это резерв под неотрисованные карточки (contain-intrinsic-size).
 * Каждая входящая в кадр строка ужималась на эти 25px и толкала всё, что ниже:
 * цель прокрутки, посчитанная мгновение назад, оказывалась неверной. Отсюда и
 * «то прижат, то отступ больше», и сдвиг при движении влево-вправо.
 *
 * Догонять таймерами бесполезно: шрифт, настройки внешнего вида и ширина окна
 * меняют высоту в разные моменты. Поэтому просто СЛЕДИМ за первой карточкой —
 * ResizeObserver есть с Chrome 64, то есть и на самых старых поддерживаемых
 * телевизорах. Обратной связи не возникает: наблюдаемая карточка отрисована,
 * её высоту задаёт содержимое, а не резерв.
 */
var _cardHeightObserver = null;
var _lastGridWidth = -1;

function watchCatalogCardHeight() {
    var grid = getCatalogGridEl();
    var card = grid && grid.querySelector('.torrent-card.catalog-card');
    if (!card) return;

    if (typeof ResizeObserver === 'undefined') {
        // Без ResizeObserver — хотя бы поймать приезд шрифта
        try {
            if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
                document.fonts.ready.then(function () { measureCatalogCardHeight(); });
            }
        } catch (e) { }
        setTimeout(measureCatalogCardHeight, 700);
        setTimeout(measureCatalogCardHeight, 2000);
        return;
    }

    if (_cardHeightObserver) _cardHeightObserver.disconnect();

    /* Следим за СЕТКОЙ, а не за первой карточкой.
     *
     * Карточка для этого не годится: её чанк рано или поздно сворачивается,
     * элемент уходит из DOM, и наблюдатель остаётся висеть на оторванном узле —
     * замер перестаёт реагировать на смену размера окна, а ссылка живёт до
     * следующего watch.
     *
     * Но у сетки постоянно меняется ВЫСОТА: распорки чанков ужимаются на каждой
     * порции разворота, то есть в каждом кадре. Реагировать на это нельзя —
     * получили бы принудительный пересчёт раскладки на кадр. Высота карточки
     * зависит только от ширины колонки, поэтому сверяем ширину и на изменение
     * одной высоты выходим сразу. */
    _cardHeightObserver = new ResizeObserver(function (entries) {
        var rect = entries && entries[0] && entries[0].contentRect;
        var w = rect ? Math.round(rect.width) : -1;
        if (w === _lastGridWidth) return;
        _lastGridWidth = w;
        measureCatalogCardHeight();
    });
    _cardHeightObserver.observe(grid);
}

function unwatchCatalogCardHeight() {
    if (!_cardHeightObserver) return;
    _cardHeightObserver.disconnect();
    _cardHeightObserver = null;
    _lastGridWidth = -1;
}

/**
 * Переключения оконной видимости, дождавшиеся конца навигации.
 *
 * Снятие класса возвращает в отрисовку целый ряд — семь карточек 260×460 плюс
 * заголовок. Посреди твана перехода это скачок на несколько кадров, а спешить
 * незачем: ряд, куда встал фокус, показывает сам revealCatalogElement (его
 * зовёт focusEl синхронно с перемещением фокуса), а всё остальное — запас
 * вперёд, который никто в этот момент не видит.
 */
var visibilityPending = [];
var visibilityFlushTimer = null;

function queueVisibilityToggle(el, show) {
    for (var i = 0; i < visibilityPending.length; i++) {
        // Последнее слово за свежей записью: ряд мог войти и выйти за одну пачку
        if (visibilityPending[i].el === el) { visibilityPending[i].show = show; return; }
    }
    visibilityPending.push({ el: el, show: show });
}

function flushVisibilityToggles() {
    if (!visibilityPending.length) return;

    if (window.navHold || isRowScrollAnimating()) {
        if (visibilityFlushTimer) return;
        visibilityFlushTimer = setTimeout(function () {
            visibilityFlushTimer = null;
            flushVisibilityToggles();
        }, CATALOG_CONSTANTS.ROW_POSTER_RETRY_MS);
        return;
    }

    var list = visibilityPending;
    visibilityPending = [];
    for (var i = 0; i < list.length; i++) {
        if (!list[i].el.isConnected) continue;
        if (list[i].show) list[i].el.classList.remove(OFFSCREEN_CLASS);
        else list[i].el.classList.add(OFFSCREEN_CLASS);
    }
}

/** Позиция скролла сброшена — отложенные решения посчитаны для старой и не годятся */
function dropPendingVisibilityToggles() {
    if (visibilityFlushTimer) { clearTimeout(visibilityFlushTimer); visibilityFlushTimer = null; }
    visibilityPending.length = 0;
}

/**
 * @param {Function} [expand] цель наблюдения → элементы, которые она
 *        представляет (сетка: первая карточка строки → вся строка). Без него
 *        переключается сама цель.
 */
function createVisibilityObserver(marginPx, expand) {
    return new IntersectionObserver(function (entries) {
        for (var i = 0; i < entries.length; i++) {
            var el = entries[i].target;
            // Элемент не отрисован: ушли в режим сетки (#catalog-rows скрыт),
            // сменили экран, контейнер погашен. Прямоугольник нулевой, поэтому
            // наблюдатель честно рапортует «не пересекается» — но гасить по
            // такому сообщению нельзя, иначе при возврате увидим пустой экран
            // до следующего пересчёта. Классы не трогаем.
            if (!entries[i].boundingClientRect.height) continue;
            var show = entries[i].isIntersecting;
            if (expand) {
                var group = expand(el);
                for (var g = 0; g < group.length; g++) queueVisibilityToggle(group[g], show);
            } else {
                queueVisibilityToggle(el, show);
            }
        }
        flushVisibilityToggles();
    }, {
        root: getEl('main-container'),
        rootMargin: marginPx + 'px 0px',   // запас только по вертикали
        threshold: 0
    });
}

/**
 * Снимает погашение с элемента (и с его ряда) немедленно.
 * Нужно потому, что колбэк наблюдателя приходит через кадр-два после сдвига
 * скролла, а сфокусированный элемент обязан быть видимым сразу. Рассинхрон
 * с наблюдателем самоисправляется: он всё равно пришлёт своё состояние,
 * когда элемент пересечёт границу окна.
 */
function revealCatalogElement(el) {
    if (!el || !el.classList) return;
    el.classList.remove(OFFSCREEN_CLASS);

    // Ряд и его постер есть только в режиме рядов. В сетке категории closest()
    // всё равно поднимался до корня и всегда возвращал null, а звалось это из
    // focusEl на каждое перемещение фокуса.
    if (!el.classList.contains('catalog-row-card')) {
        // Соседние чанки готовим сразу: следующий шаг стрелки обязан найти
        // карточку, а не подождать её. А вот запас постеров вперёд — чистая
        // предзагрузка, в этой задаче она не нужна; см. scheduleGridPosterAhead.
        ensureChunksAroundFocus(el);
        prefetchGridPosters(el);
        scheduleGridPosterAhead(el);
        scheduleDetailArtPrefetch(el);
        return;
    }

    var row = el.closest ? el.closest('.catalog-row') : null;
    if (row) row.classList.remove(OFFSCREEN_CLASS);
    ensureRowPosterNow(el);
    queueFocusedRowPosters(el);
}

/** Ряды-карусели: гасим ряд целиком вместе с заголовком */
function initRowVisibilityWindow() {
    if (catalogState.rowVisibilityObserver) catalogState.rowVisibilityObserver.disconnect();

    var rows = document.querySelectorAll('#catalog-rows .catalog-row');
    if (!rows.length) { catalogState.rowVisibilityObserver = null; return; }

    catalogState.rowVisibilityObserver = createVisibilityObserver(measureVisibilityMargin(rows[0]));
    for (var i = 0; i < rows.length; i++) {
        rows[i].classList.remove(OFFSCREEN_CLASS);
        catalogState.rowVisibilityObserver.observe(rows[i]);
    }
}

/** Ряды добавляются по одному, поэтому наблюдателю их отдаём тоже по одному */
function observeRowVisibility(row) {
    if (!catalogState.rowVisibilityObserver) { initRowVisibilityWindow(); return; }
    catalogState.rowVisibilityObserver.observe(row);
}

/**
 * Ряды отсоединены от DOM (пересборка каталога, заглушка «Каталоги пусты»):
 * наблюдатель держал бы их ссылками. Новый создаст observeRowVisibility.
 */
function resetRowVisibilityWindow() {
    if (!catalogState.rowVisibilityObserver) return;
    catalogState.rowVisibilityObserver.disconnect();
    catalogState.rowVisibilityObserver = null;
    dropPendingVisibilityToggles();
}

/**
 * Сетка категории: гасим отдельные карточки, строк как элементов там нет.
 *
 * Наблюдаем только первую карточку каждой строки (gridRowLeader), а решение
 * распространяем на всю строку (gridRowGroup): запас окна — только по
 * вертикали, и карточки одной строки входят в него и выходят вместе. Целей
 * у наблюдателя тогда вчетверо-впятеро меньше, а пересечения он считает на
 * каждом кадре прокрутки (на TCL/RTD288O — ~1–2 мс на кадр перехода).
 * Строку задаёт то же getColumns(), по которому нарезаны чанки.
 */
function gridVisCols() {
    var cols = (typeof getColumns === 'function' && getColumns()) || 0;
    return cols > 1 ? cols : 1;
}

function gridRowLeader(card, cols) {
    if (cols <= 1) return true;
    var idx = parseInt(card.dataset.catalogIndex, 10);
    return isNaN(idx) || idx % cols === 0;
}

function gridRowGroup(leader) {
    var cols = catalogState.gridVisCols || 1;
    var idx = parseInt(leader.dataset.catalogIndex, 10);
    if (cols <= 1 || isNaN(idx)) return [leader];
    var out = [];
    for (var k = 0; k < cols; k++) {
        var c = catalogState.cardElements[idx + k];
        if (c && c.isConnected) out.push(c);
    }
    if (!out.length) out.push(leader);
    return out;
}

function initGridVisibilityWindow() {
    if (catalogState.gridVisibilityObserver) catalogState.gridVisibilityObserver.disconnect();

    var cards = document.querySelectorAll('#catalog-grid .torrent-card.catalog-card');
    if (!cards.length) { catalogState.gridVisibilityObserver = null; return; }

    var cols = gridVisCols();
    catalogState.gridVisCols = cols;
    catalogState.gridVisibilityObserver = createVisibilityObserver(measureVisibilityMargin(cards[0]), gridRowGroup);
    for (var i = 0; i < cards.length; i++) {
        cards[i].classList.remove(OFFSCREEN_CLASS);
        if (gridRowLeader(cards[i], cols)) catalogState.gridVisibilityObserver.observe(cards[i]);
    }
}

/** Догрузка страницы: новые карточки надо взять под наблюдение */
function updateGridVisibilityWindow() {
    // Сменилось число колонок — сменились и первые карточки строк
    if (!catalogState.gridVisibilityObserver || catalogState.gridVisCols !== gridVisCols()) {
        initGridVisibilityWindow();
        return;
    }
    var cols = catalogState.gridVisCols;
    var cards = document.querySelectorAll('#catalog-grid .torrent-card.catalog-card');
    for (var i = 0; i < cards.length; i++) {
        if (!gridRowLeader(cards[i], cols)) continue;
        try { catalogState.gridVisibilityObserver.observe(cards[i]); } catch (e) { }
    }
}

/**
 * Сетка категории очищена (showCatalogRowsView): наблюдатель держал бы сотни
 * отсоединённых карточек. Новый создаст renderCatalogGrid при следующем входе.
 */
function resetGridVisibilityWindow() {
    if (!catalogState.gridVisibilityObserver) return;
    catalogState.gridVisibilityObserver.disconnect();
    catalogState.gridVisibilityObserver = null;
}

/**
 * Возврат к рядам. Пока #catalog-rows был display:none, наблюдатель геометрию
 * не видел (см. проверку height в колбэке), поэтому классы остались от той
 * позиции скролла, с которой уходили в категорию, — а showCatalogRowsView
 * сбрасывает scrollTop в 0. Показываем всё сразу, иначе первый кадр после
 * возврата будет с дырами вместо верхних рядов. Лишнее наблюдатель погасит
 * через кадр-два, уже незаметно.
 */
function revealAllCatalogRows() {
    dropPendingVisibilityToggles();     // решения от прежней позиции скролла
    var rows = document.querySelectorAll('#catalog-rows .catalog-row');
    for (var i = 0; i < rows.length; i++) rows[i].classList.remove(OFFSCREEN_CLASS);
}

window.revealCatalogElement = revealCatalogElement;
window.initRowVisibilityWindow = initRowVisibilityWindow;
window.initGridVisibilityWindow = initGridVisibilityWindow;
window.measureCatalogCardHeight = measureCatalogCardHeight;   // зовёт ui-customizer после смены настроек

/**
 * Идёт ли прокрутка, задевающая ряды. Два источника: вертикальный тван
 * scrollTop у #main-container (переход на другой ряд) и горизонтальный тван
 * scrollLeft той карусели, где сейчас фокус (движение внутри ряда). Вьюпорт
 * проверяем только у сфокусированного ряда — остальные при навигации не
 * двигаются.
 */
function isRowScrollAnimating() {
    if (isCatalogScrollAnimating()) return true;
    if (typeof Animations === 'undefined' || typeof Animations.isScrollTweening !== 'function') return false;
    var f = document.querySelector('#catalog-rows .catalog-row-card.focused');
    var vp = (f && f.closest) ? f.closest('.catalog-row-viewport') : null;
    return !!vp && Animations.isScrollTweening(vp);
}

/**
 * Обрабатывает очередь: не более ROW_POSTER_CONCURRENCY загрузок одновременно.
 * Как только одна завершается (загрузка + декод), берётся следующая.
 *
 * Пока идёт навигация, очередь стоит — тем же приёмом, что и у сетки
 * (deferPosterUntilScrollEnds): вставка постера это замена содержимого бокса и
 * перерисовка карточки 260×460, а несколько таких посреди твана ряда и есть те
 * самые фризы. Ждём двух условий: тван прокрутки докрутился и кнопку навигации
 * не держат (navHold в control.js) — иначе при зажатой кнопке пульта постеры
 * вставлялись бы в паузах между твинами. Карточку под фокусом это не
 * задерживает: её тянет ensureRowPosterNow вне очереди.
 */
function processRowPosterQueue() {
    if (!catalogState.rowPosterQueue || !catalogState.rowPosterQueue.length) return;

    if (window.navHold || isRowScrollAnimating()) {
        if (catalogState.rowPosterQueueTimer) return;        // ожидание уже заведено
        catalogState.rowPosterQueueTimer = setTimeout(function () {
            catalogState.rowPosterQueueTimer = null;
            processRowPosterQueue();
        }, CATALOG_CONSTANTS.ROW_POSTER_RETRY_MS);
        return;
    }

    while (catalogState.activeRowPosterLoads < CATALOG_CONSTANTS.ROW_POSTER_CONCURRENCY &&
        catalogState.rowPosterQueue.length > 0) {
        var task = catalogState.rowPosterQueue.shift();
        if (!task.card.isConnected) continue;               // карточку могли удалить
        if (task.card.dataset.posterStarted === '1') continue;  // уже тянет ensureRowPosterNow
        task.card.dataset.posterStarted = '1';
        catalogState.activeRowPosterLoads++;
        loadRowPoster(task.card, task.item)
            .catch(function () { })
            .then(function () {
                catalogState.activeRowPosterLoads--;
                setTimeout(processRowPosterQueue, 5);       // дать главному потоку отрисовать кадр
            });
    }
}

/**
 * Очередь ПОЯВЛЕНИЯ готовых постеров — общая для рядов и сетки категории.
 *
 * Очереди загрузки (processRowPosterQueue у рядов, posterDeferred у сетки)
 * придерживают только СТАРТ. Между стартом и готовностью картинки проходят
 * сотни миллисекунд сети, поэтому пачка, ушедшая в работу во время паузы,
 * приезжала ровно посреди следующего движения — и показывалась без всяких
 * проверок. А показ это декод и paint постера в полкарточки поверх
 * прокручивающегося контейнера, то есть тяжёлый кадр прямо во время перехода.
 * Отсюда и оставались фризы «особенно когда подгружаются постеры»: сам скролл
 * уже нативный и дешёвый, дорогой была работа поверх него.
 *
 * Поэтому готовый постер ждёт здесь двух вещей: тишины в навигации (те же
 * условия, что у очередей загрузки — твин прокрутки докрутился И кнопку не
 * держат) и своего кадра: показываем по одному с интервалом
 * POSTER_INSERT_GAP_MS, иначе десяток разом завершившихся загрузок снова
 * сложился бы в один кадр.
 *
 * Картинка к этому моменту уже скачана, так что задержка ничего не грузит
 * заново — она только выбирает момент, когда тронуть экран.
 */
var posterReveals = [];
var posterRevealTimer = null;

function queuePosterReveal(insert) {
    posterReveals.push(insert);
    if (!posterRevealTimer) pumpPosterReveals();
}

function pumpPosterReveals() {
    posterRevealTimer = null;
    if (!posterReveals.length) return;

    // isRowScrollAnimating годится и для сетки: там нет сфокусированной карточки
    // ряда, и проверка сводится к вертикальному твину #main-container — ровно
    // тому, что двигает сетку.
    //
    // Предохранителя по времени здесь больше нет, и он не нужен: оба условия
    // гаснут сами. navHold — через NAV_HOLD_IDLE_MS тишины, а у твина есть срок
    // по стенным часам (endAt в Animations), поэтому остановка кадров его не
    // «заморозит». С gsap.isTweening было иначе, и просроченную вставку
    // приходилось пропускать силой — а это давало залп постеров посреди
    // долгого удержания, ради устранения которого всё и заведено.
    var moving = window.navHold || isRowScrollAnimating();
    // Сетка на композиторе (gridPostersOnTheMove) показывает и на ходу, только
    // реже — раз в POSTER_MOVING_GAP_MS
    if (moving && !gridPostersOnTheMove()) {
        posterRevealTimer = setTimeout(pumpPosterReveals, CATALOG_CONSTANTS.ROW_POSTER_RETRY_MS);
        return;
    }

    var run = posterReveals.shift();
    try { run(); } catch (e) { }

    if (posterReveals.length) {
        posterRevealTimer = setTimeout(pumpPosterReveals,
            moving ? CATALOG_CONSTANTS.POSTER_MOVING_GAP_MS : CATALOG_CONSTANTS.POSTER_INSERT_GAP_MS);
    }
}

/** Ряды пересобраны — ждущие вставки указывают на оторванные боксы */
function dropPosterReveals() {
    if (posterRevealTimer) { clearTimeout(posterRevealTimer); posterRevealTimer = null; }
    posterReveals.length = 0;
    dropPosterRevealBatch();
}

/* ============ ПРОЯВЛЕНИЕ ПОСТЕРОВ — ПАЧКОЙ ============
 *
 * Постер проявляется CSS-переходом из opacity: 0, и чтобы переход состоялся,
 * стартовое состояние обязано быть посчитано до смены класса. Раньше это делал
 * void img.offsetWidth сразу после вставки — по одному принудительному
 * пересчёту РАСКЛАДКИ ВСЕГО ДОКУМЕНТА на каждую картинку.
 *
 * В каталоге вставки разнесены на POSTER_INSERT_GAP_MS и это стоило один
 * пересчёт за кадр. А на главной ряд грузится целиком (HOME.POSTER_CONCURRENCY
 * = 10) и без придержки: десять пересчётов ложились в один кадр — ровно тот
 * микрофриз, что заметен при переключении рядов.
 *
 * Теперь вставка и проявление разделены: картинки за такт копятся, затем один
 * setTimeout(0) делает ОДИН пересчёт на всю пачку и снимает классы всем сразу.
 * Макрозадача, а не микрозадача, намеренно: декоды резолвятся каждый своей
 * микрозадачей, и Promise-пачка разбилась бы на несколько.
 */
var posterRevealBatch = [];
var posterRevealBatchTimer = null;

function flushPosterRevealBatch() {
    posterRevealBatchTimer = null;
    var items = posterRevealBatch;
    if (!items.length) return;
    posterRevealBatch = [];

    // Прежде здесь читался offsetWidth — принудительный пересчёт раскладки
    // ВСЕГО документа, только чтобы зафиксировать стартовое состояние
    // прозрачности. На сетке это самая дорогая операция конвейера постеров
    // (до 7 мс в настольном Chrome, на телевизоре кратно больше).
    //
    // Тот же результат даёт ожидание кадра: к его началу браузер уже посчитал
    // стили вставленных картинок сам, и переход стартует с opacity: 0 так же.
    // Ждать приходится на кадр дольше, но зато не посреди навигации.
    requestAnimationFrame(function () {
        for (var i = 0; i < items.length; i++) {
            if (!items[i].img.isConnected) continue;
            showPosterImg(items[i].img);
            if (items[i].ph) dropPosterPlaceholder(items[i].ph);
        }
    });
}

function queuePosterRevealFlash(img, placeholder) {
    posterRevealBatch.push({ img: img, ph: placeholder });
    if (posterRevealBatchTimer) return;
    posterRevealBatchTimer = setTimeout(flushPosterRevealBatch, 0);
}

/** Сетка/ряды пересобраны — ждущие проявления картинки уже ничьи */
function dropPosterRevealBatch() {
    if (posterRevealBatchTimer) { clearTimeout(posterRevealBatchTimer); posterRevealBatchTimer = null; }
    posterRevealBatch.length = 0;
}

/**
 * @param {boolean} [deferDuringNav] придержать вставку до паузы в навигации.
 *        Ставят только ряды каталога: на главной постеры ряда грузятся разом при
 *        его переключении, горизонтальное движение их не задевает, и придержка
 *        там только оставила бы пустые рамки под фокусом.
 */
function setRowPosterImg(box, url, deferDuringNav) {
    return new Promise(function (resolve) {
        // URL уже собран под нужный размер (быстрый путь, posterCache) — не
        // пересобираем, как и в updatePosterDOM: лишний разбор строки, а раньше
        // это ещё и меняло зеркало.
        var size = getPosterCardSize();
        if (url && url.indexOf('/t/p/' + size + '/') === -1) {
            url = getTmdbImageUrl(url, size);
        }
        // Геометрия и переход — в styles.css (.row-poster-img > img), там же,
        // где у сетки. Инлайн тут был со своей копией правил, и одна из них
        // (opacity) ниже гасилась раньше вставки, см. insert.
        var img = new Image();
        img.decoding = 'async';
        var settled = false;
        var settle = function () {
            if (settled) return;
            settled = true;
            stopPosterWatchdog();
            resolve();
        };

        /* Сторож на молчащее зеркало.
         *
         * Адрес может не ответить ВООБЩЕ — ни load, ни error. У фона детального
         * просмотра это уже учтено (DETAIL_BACKDROP_GRACE_MS), а здесь было
         * опаснее: промис резолвится только после вставки, на нём висит счётчик
         * activeRowPosterLoads, и десяток молчащих адресов при
         * ROW_POSTER_CONCURRENCY = 10 останавливал очередь рядов насовсем —
         * постеры переставали появляться до перезахода в каталог.
         *
         * Объявлены declaration'ами, а не переменными: settle зовёт сторож
         * раньше по тексту, чем тот определён.
         */
        var posterWatchdog = null;

        function stopPosterWatchdog() {
            if (posterWatchdog) { clearTimeout(posterWatchdog); posterWatchdog = null; }
        }

        function armPosterWatchdog(ms) {
            stopPosterWatchdog();
            posterWatchdog = setTimeout(function () {
                posterWatchdog = null;
                if (settled) return;

                // Картинка на месте, а ждём мы декодирование — оно и зависло.
                // Вставляем как есть: браузер декодирует её при отрисовке сам,
                // просто не в фоновом потоке.
                if (img.complete && img.naturalWidth > 0) { insert(); return; }

                noteMirrorSilent(sources[sourceAt]);
                // Смена src сама обрывает прежнюю загрузку, обработчики те же
                if (tryNextSource()) return;
                img.onload = null;
                img.onerror = null;
                img.src = '';
                fail();
            }, ms || CATALOG_CONSTANTS.POSTER_LOAD_TIMEOUT_MS);
        }

        // Промис резолвится ПОСЛЕ вставки, а не по готовности картинки: на нём
        // висит счётчик activeRowPosterLoads, и пока вставки ждут паузы, слоты
        // очереди заняты — новых загрузок посреди движения не начнётся.
        var whenIdle = deferDuringNav ? queuePosterReveal : function (fn) { fn(); };

        var insert = function () {
            whenIdle(function () {
                // Вставить могли уже: decode() резолвится позже сторожа, и оба
                // приводят сюда. settled ставится в конце этой же функции.
                if (settled) return;
                if (box.isConnected && img.naturalWidth > 0) {
                    // Скелет остаётся под картинкой до конца проявления — тот же
                    // кроссфейд, что и в сетке (см. updatePosterDOM)
                    var placeholder = box.querySelector('.no-poster');

                    /* Заменяем, а не дописываем. Одну карточку успевают
                     * поставить в очередь дважды: home.js пропускает её, только
                     * когда картинка УЖЕ в боксе (loadRowPosters), а между
                     * постановкой в очередь и вставкой проходит и запрос, и
                     * декод. В рамке оказывались два <img> с одним и тем же
                     * адресом, второй поверх первого, и первый ещё держал
                     * декодированный кадр. Снимаем src у уходящего — иначе он
                     * доживёт в памяти до сборки мусора. */
                    var stale = box.querySelectorAll('img');
                    for (var q = 0; q < stale.length; q++) {
                        stale[q].onload = null;
                        stale[q].onerror = null;
                        if (stale[q].getAttribute('src')) stale[q].removeAttribute('src');
                        if (stale[q].parentNode) stale[q].parentNode.removeChild(stale[q]);
                    }

                    box.appendChild(img);

                    // Вставили — проявление уходит в общую пачку. Один
                    // принудительный пересчёт на всех вместо одного на каждую;
                    // именно reflow, а не requestAnimationFrame, потому что
                    // кадров может не быть вовсе (приложение свернули), и
                    // картинка осталась бы прозрачной до возвращения.
                    queuePosterRevealFlash(img, placeholder);
                }
                settle();
            });
        };
        var fail = function () {
            whenIdle(function () {
                // Симметрично insert: постер могли уже вставить, и затирать его
                // сообщением об ошибке нельзя
                if (settled) return;
                if (box.isConnected) box.innerHTML = '<div class="no-poster">Нет постера</div>';
                settle();
            });
        };

        // Как и в updatePosterDOM: зеркало детерминированное, поэтому пробуем
        // остальные источники, прежде чем показать «Нет постера».
        var sources = getTmdbImageSources(url);
        var sourceAt = 0;
        function tryNextSource() {
            if (++sourceAt >= sources.length) return false;
            // Последнему — полный срок: после него пробовать уже нечего
            armPosterWatchdog(sourceAt < sources.length - 1 ? CATALOG_CONSTANTS.POSTER_RETRY_TIMEOUT_MS : 0);
            img.src = sources[sourceAt];
            return true;
        }
        img.onerror = function () {
            stopPosterWatchdog();
            if (!tryNextSource()) fail();
        };
        img.onload = function () {
            noteMirrorAlive(sources[sourceAt]);
            // Сторож НЕ снимаем, а перевзводим на короткий срок: дальше ждём
            // декодирование, а оно способно не завершиться никогда (см.
            // POSTER_DECODE_GRACE_MS). Снимет его settle, когда картинка встанет.
            if (typeof img.decode === 'function') {
                armPosterWatchdog(CATALOG_CONSTANTS.POSTER_DECODE_GRACE_MS);
                // Декодируем в фоновом потоке (Chromium 64+), не блокируя main thread
                img.decode().then(insert).catch(insert);
            } else {
                stopPosterWatchdog();
                insert();
            }
        };
        // Источник единственный — ему сразу полный срок
        armPosterWatchdog(sources.length > 1 ? CATALOG_CONSTANTS.POSTER_FIRST_TIMEOUT_MS : 0);
        img.src = sources[0] || url;
    });
}

/**
 * Клик по карточке фильма в ряду
 */
function onRowItemClick(item, key, index) {
    catalogState.lastSelectedIndex = index;
    catalogState.lastSelectedId = item.id;
    catalogState.lastSelectedRowKey = key;
    catalogState.lastSelectedColIndex = index;
    AppState.catalogIndex = index;
    AppState.androidBackCatalog = item;
    AppState.openInRow = true;
    if (window.Nav) Nav.push('detail', Nav.detailData(item, index));
    showCatalogDetail(item, index, null);
}

// Фокус на конкретную карточку ряда + скролл карусели
function focusRowCardByElement(card) {
    if (!card) return;
    // invalidateFocusCache() здесь не нужен: перемещение фокуса DOM не меняет,
    // а сброс кэша только заставлял updateFocusableElements() обойти все карточки.
    if (typeof updateFocusableElements === 'function') updateFocusableElements();
    var idx = (typeof focusableElements !== 'undefined') ? focusableElements.indexOf(card) : -1;
    if (idx !== -1 && typeof setFocus === 'function') {
        setFocus(idx);
    } else if (typeof focusEl === 'function') {
        focusEl(card);
    }
    if (typeof scrollRowToCard === 'function') scrollRowToCard(card);
}

// Возврат фокуса на кликнутую карточку ряда
/**
 * Запоминает, из какого ряда ушли в категорию.
 *
 * Раньше lastSelectedRowKey писал только onRowItemClick — то есть клик по
 * фильму внутри ряда. Вход в саму категорию (карточка «Показать все» или
 * заголовок ряда) ничего не запоминал, и возврат всегда ставил фокус на первую
 * карточку первого ряда: ушёл в «Сериалы» — вернулся в «Фильмы».
 *
 * col = 'showall' — вернуться на ту же карточку «Показать все», а не в начало
 * ряда: карусель тогда не отматывается к первому элементу.
 */
function rememberRowEntry(key, card) {
    if (!key) return;
    if (window.Nav) Nav.push('grid', { key: 'cat:' + key, label: key });
    catalogState.lastSelectedRowKey = key;
    catalogState.lastSelectedColIndex =
        (card && card.classList && card.classList.contains('catalog-show-all')) ? 'showall' : null;
}

function restoreRowFocus() {
    var savedKey = catalogState.lastSelectedRowKey;
    var savedCol = catalogState.lastSelectedColIndex;
    catalogState.lastSelectedRowKey = 0;
    catalogState.lastSelectedColIndex = 0;

    if (savedKey != null) {
        // 0) Вернулись из категории, куда ушли по «Показать все» — на неё же
        if (savedCol === 'showall') {
            var sa = document.querySelector(
                '.catalog-show-all[data-catalog-key="' + savedKey + '"]'
            );
            if (sa && sa.offsetParent !== null) { focusRowCardByElement(sa); return; }
        }
        // 1) Точное совпадение: нужный ряд + нужная колонка
        var card = document.querySelector(
            '.catalog-row-card[data-catalog-key="' + savedKey + '"][data-item-index="' + savedCol + '"]'
        );
        if (card && card.offsetParent !== null) {
            focusRowCardByElement(card);
            return;
        }
        // 2) Ряд есть, но колонка недоступна — первая карточка этого ряда
        var firstInRow = document.querySelector(
            '.catalog-row-card[data-catalog-key="' + savedKey + '"]'
        );
        if (firstInRow && firstInRow.offsetParent !== null) {
            focusRowCardByElement(firstInRow);
            return;
        }
        // 2б) Ряда нет вовсе — избранное опустело, и refreshFavoritesRow его
        //     убрал. На соседний ряд выше, а не в самое начало каталога
        var order = Object.keys(CATALOG_CONFIG);
        for (var k = order.indexOf(savedKey) - 1; k >= 0; k--) {
            var prev = document.querySelector('.catalog-row-card[data-catalog-key="' + order[k] + '"]');
            if (prev && prev.offsetParent !== null) { focusRowCardByElement(prev); return; }
        }
    }

    // 3) Fallback — первая карточка первого ряда
    if (typeof getCatalogRows === 'function' && typeof focusRowCard === 'function') {
        var rows = getCatalogRows();
        if (rows.length) focusRowCard(0, 0, rows);
    }
}

// ==================== НАВИГАЦИЯ ПО РЯДАМ — ЖИВЁТ В control.js ====================
//
// Здесь были свои focusRowCard / findRowPosition / handleRowsNavigation /
// scrollRowToCard. Все четыре — обычные function-декларации в глобальной
// области, и control.js объявляет их же под теми же именами. Он грузится
// позже (index.html), поэтому его версии перекрывали наши: код был мёртвым,
// но при чтении выглядел работающим, а правки в нём ни на что не влияли.
// Отличие версий существенное: control.js берёт ряды из getCatalogRows() с
// кэшем по поколению DOM, здешние читали window.catalogRows.
//
// Вместе с ними убран setupCatalogRowsNavigation() — он патчил
// ScreenStrategies.catalog, но не вызывался ниоткуда. Патч и не был нужен:
// ScreenStrategies.catalog.handleNavigation сам разбирает режим рядов через
// isCatalogRowsMode(). А его ensureFocus звал focusRowCard(0, 0) без третьего
// аргумента rows — версия из control.js на !rows молча возвращает true, так что
// фокус в рядах не восстанавливался бы вовсе, если бы функция работала.
//
// window.catalogRows по-прежнему заполняется createCatalogRow() и читается
// showCatalogList() как признак «ряды уже собраны».

function createCatalogFolderCard(key, cfg) {
    var c = document.createElement('div');
    c.className = 'torrent-card catalog-folder-card';
    c.dataset.catalogKey = key;
    var src = POSTER_URLS[key] || '';

    // Плейсхолдер показывается МГНОВЕННО (CSS-градиент, без сети)
    var posterHtml = src
        ? '<div class="catalog-folder-poster-placeholder"></div>'
        : '<div class="no-poster" style="display:flex;align-items:center;justify-content:center;height:100%;font-size:64px">🎬</div>';

    c.innerHTML = '<div class="torrent-poster catalog-folder-poster">' + posterHtml +
        '</div><div class="torrent-info"><div class="torrent-title">' + cfg.name +
        '</div><div class="torrent-meta"><span></span><span class="torrent-badge catalog-badge"></span></div></div>';

    // Асинхронная загрузка и декодирование картинки ПОСЛЕ рендеринга карточки
    if (src) {
        var posterDiv = c.querySelector('.torrent-poster');
        var img = new Image();
        img.style.cssText = 'width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity 0.3s ease';

        var insertImage = function () {
            // Проверяем, не уничтожена ли карточка к этому моменту
            if (!posterDiv.isConnected) return;
            var ph = posterDiv.querySelector('.catalog-folder-poster-placeholder');
            if (ph) ph.remove();
            img.style.opacity = '1';
            posterDiv.appendChild(img);
        };

        img.onerror = function () {
            if (!posterDiv.isConnected) return;
            posterDiv.innerHTML = '<div class="no-poster">Нет постера</div>';
        };

        img.src = src;

        if (typeof img.decode === 'function') {
            // Chromium 64+: декодируем JPEG в фоновом потоке, не блокируя main thread
            img.decode().then(insertImage).catch(insertImage);
        } else {
            // Фоллбек для очень старых браузеров
            img.onload = insertImage;
        }
    }

    return c;
}

function showCatalogLoading(msg) {
    var g = getCatalogGridEl();
    ensureCatalogGridVisible();
    showCatalogGridView();
    if (g) g.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:60px 20px"><div class="loading-spinner" style="margin:0 auto 20px"></div><div style="font-size:16px;color:#aaa">' + (msg || 'Загрузка...') + '</div></div>';
}

function showCatalogError(msg) {
    var g = getCatalogGridEl();
    ensureCatalogGridVisible();
    showCatalogGridView();
    if (g) g.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:60px 20px"><div style="font-size:48px;margin-bottom:20px">⚠️</div><div style="font-size:16px;color:#ff6a6a">' + msg + '</div><button class="btn" style="margin-top:20px" onclick="window.loadCatalogList()">Попробовать снова</button></div>';
}

function hideCatalogLoading() { }

/**
 * Сетка под карточкой, в которую возвращаемся из фильмографии.
 *
 * Пока смотрели фильмографию, на экране каталога жила она, а под карточкой
 * лежит другое: категория, другая фильмография, ряды или вовсе главная. under —
 * ближайшая запись сетки в стеке (Nav.find('grid')), а не запись прямо под
 * карточкой: карточку могли открыть из рекомендаций другой карточки, и тогда
 * сетка лежит под целой цепочкой — смотреть только на соседа значило забыть
 * категорию, и последнее «назад» приходило в пустой экран. В записи сетки
 * снимок (Nav.register('grid')), сделанный, когда из неё уходили в карточку.
 * Сетку не рисуем — только выставляем состояние, по которому её поднимет
 * restoreFocusAfterNavigation (items пуст → loadCatalog заново). Сетки в стеке
 * нет — показываем ряды: так каталог не останется с осиротевшей фильмографией.
 */
function prepareGridUnderDetail(under) {
    var r = (under && under.screen === 'grid' && under.restore) || null;
    catalogState.items = [];
    catalogState.cardElements = {};
    if (r && r.person) {
        catalogState.person = r.person;
        catalogState.currentCatalog = 'person';
        AppState.backCurrentCatalog = 'person';
    } else {
        catalogState.person = null;
        catalogState.currentCatalog = null;
        AppState.backCurrentCatalog = (r && r.catalogKey) || '';
        if (r && r.extList) catalogState.extList = r.extList;
    }
    if (r) {
        catalogState.lastSelectedIndex = r.lastIndex || 0;
        catalogState.lastSelectedId = r.lastId || null;
        try {
            if (r.storedIndex === null || r.storedIndex === undefined) localStorage.removeItem('lastCatalogCardIndex');
            else localStorage.setItem('lastCatalogCardIndex', r.storedIndex);
        } catch (e) { }
    }
    if (!AppState.backCurrentCatalog && typeof showCatalogRowsView === 'function') showCatalogRowsView();
}

// Снимок сетки в момент ухода из неё в карточку — по нему prepareGridUnderDetail
// вернёт ту же категорию или фильмографию на ту же позицию
if (window.Nav) Nav.register('grid', {
    snapshot: function () {
        var stored = null;
        try { stored = localStorage.getItem('lastCatalogCardIndex'); } catch (e) { }
        var isPerson = catalogState.currentCatalog === 'person';
        return {
            person: isPerson ? catalogState.person : null,
            catalogKey: isPerson ? null : catalogState.currentCatalog,
            extList: catalogState.currentCatalog === 'extlist' ? catalogState.extList : null,
            lastIndex: catalogState.lastSelectedIndex,
            lastId: catalogState.lastSelectedId,
            storedIndex: stored,
            scrollTop: (getEl('main-container') || {}).scrollTop || 0
        };
    }
});

/**
 * Сетку собрали заново (возврат из фильмографии), а в ней только первая
 * страница. Карточка, из которой уходили, могла лежать намного глубже: без
 * догрузки её нет в DOM, и фокус с прокруткой уезжали в начало списка.
 * Догружаем страницы до неё; ensureCatalogFocus дальше найдёт её как обычно.
 */
function extendCatalogToSelected() {
    var key = catalogState.currentCatalog;
    var target = catalogState.lastSelectedIndex || 0;
    function step() {
        if (catalogState.currentCatalog !== key) return false;
        if (catalogState.items.length > target || !catalogState.hasMore) return true;
        return Promise.resolve(window.loadMoreCatalogItems()).then(function (more) {
            return more ? step() : true;
        });
    }
    // Человек ждёт возврата на свою карточку — страницы ставим целиком
    catalogState.appendAtOnce = true;
    function done(r) { catalogState.appendAtOnce = false; return r; }
    return Promise.resolve(step()).then(done, function (e) { done(); throw e; });
}
window.extendCatalogToSelected = extendCatalogToSelected;

function backToCatalogList() {
    // Назад из сетки — по стеку переходов (nav.js). Фильмографию открывали из
    // карточки: возвращаемся в неё, а сетку под ней готовим заранее, чтобы
    // следующее «назад» из карточки вернуло туда, откуда её открыли.
    var navTo = window.Nav ? Nav.pop('grid') : null;
    if (navTo && navTo.screen === 'detail' && navTo.data && navTo.data.item &&
        typeof showCatalogDetail === 'function') {
        abortCatalogRequests();
        prepareGridUnderDetail(Nav.find('grid'));
        showCatalogDetail(navTo.data.item, navTo.data.index || 0, null);
        return;
    }

    abortCatalogRequests();
    // Выход в список категорий
    catalogState.person = null;
    /* Открытой категории больше нет — забываем её ПОЛНОСТЬЮ.
     *
     * Раньше здесь стояло `if (backCurrentCatalog === 'person')`, то есть ключ
     * обычной категории переживал выход в ряды. Дальше он всплывал так:
     * зашли в «Аниме», вышли в ряды, из ряда открыли карточку, из неё — актёра.
     * openPersonCatalog снимает флаги на входе в экскурсию и, не найдя открытой
     * сетки, берёт запасной источник — этот самый backCurrentCatalog, то есть
     * «аниме». На выходе из экскурсии он возвращается обратно, ветка
     * `!AppState.backCurrentCatalog` ниже не срабатывает, ряды не показываются,
     * isCatalogRowsMode() отвечает «нет» — и «назад» из карточки уходило в
     * «Аниме» вместо рядов. Лишний экран в цепочке возврата.
     *
     * Ключ восстанавливать некому и незачем: вход в любую категорию ставит его
     * заново (loadCatalog), а в режиме рядов открытой категории нет по
     * определению — рядом стоит catalogState.currentCatalog = null. */
    AppState.backCurrentCatalog = '';
    catalogState.currentCatalog = null;
    catalogState.items = [];
    catalogState.cardElements = {};
    catalogState.totalItems = 0;
    catalogState.currentPage = 0;
    catalogState.hasMore = true;
    catalogState.isLoadingMore = false;
    catalogState.loadedItemIds = {};
    catalogState.loadedPostersCount = 0;
    catalogState.posterLoadQueue = [];
    // The LRU is already capped; retaining it keeps the catalog home screen warm.
    catalogState.lastSelectedIndex = 0;
    catalogState.lastSelectedId = null;
    localStorage.removeItem('lastCatalogCardIndex');
    // Сначала затухает сетка категории, и только потом показываются ряды —
    // иначе подмена содержимого выглядит рывком. Фокусом занимается сам
    // showCatalogList: и быстрый путь, и пересборка зовут restoreRowFocus().
    fadeOutCatalogGrid(function () {
        showCatalogList();
    });
}

// ==================== НАВИГАЦИЯ ====================
// window.loadMoreAndFocus() удалён — вызовов не было ни в одном модуле.
// Догрузку по «вниз» из последнего ряда делает ScreenStrategies.catalog
// (control.js), а по скроллу — initLoadMoreObserver ниже.

/**
 * Догрузить следующую порцию заранее, если фокус подошёл к концу загруженного
 * ближе чем на LOAD_AHEAD_ROWS рядов.
 *
 * Возвращает true, если подгрузка запущена (или уже идёт). Фокус не трогает —
 * в этом весь смысл: карточки и постеры успевают приехать до того, как
 * пользователь до них долистает.
 *
 * @param {number} focusedIndex индекс карточки под фокусом в сетке
 * @param {number} totalLoaded  сколько карточек уже в сетке
 * @param {number} cols         колонок в сетке
 */
window.prefetchCatalogIfNearEnd = function (card, cols) {
    if (!catalogState.currentCatalog || !catalogState.hasMore) return false;
    if (!card || !card.dataset) return false;

    // Считаем по ЗАГРУЖЕННЫМ элементам, а не по карточкам в DOM: сетка
    // виртуализирована, и карточки за пределами экрана из DOM убраны — по ним
    // «до конца» получалось бы всегда близко, и подгрузка шла бы без остановки.
    var index = parseInt(card.dataset.catalogIndex, 10);
    var total = catalogState.items ? catalogState.items.length : 0;
    if (isNaN(index) || total <= 0) return false;
    if (!cols || cols < 1) cols = 1;

    var rowsLeft = Math.floor((total - 1 - index) / cols);
    if (rowsLeft > CATALOG_CONSTANTS.LOAD_AHEAD_ROWS) return false;
    if (catalogState.isLoadingMore) return true;
    window.checkAndLoadMoreOnNavigation();
    return true;
};

/**
 * Достроить соседний чанк ЗАРАНЕЕ, пока до его границы ещё пара рядов.
 *
 * Чанк и так поднимается порциями по строке за кадр (hydrationStep), но если
 * человек листает быстрее, чем тот дотекает, фокус приходит в недостроенный
 * чанк — и остаток достраивается разом, прямо в обработчике нажатия
 * (finishHydrationNow). На телевизоре это и есть «фриз каждые пять рядов».
 *
 * Здесь та же работа делается на пару рядов раньше и НЕ в кадре нажатия:
 * отложенным вызовом, то есть в паузе между нажатиями. Пока кнопку держат,
 * не вмешиваемся — дёргать DOM во время автоповтора хуже, чем подождать.
 *
 * @param {HTMLElement} card карточка, на которую только что встал фокус
 * @param {number} cols колонок в сетке
 */
var _chunkAheadTimer = null;
window.prefetchChunkAhead = function (card, cols) {
    if (!card || !card.dataset || window.navHold) return false;
    var chunks = catalogState.chunks;
    if (!chunks || !chunks.length) return false;

    var idx = parseInt(card.dataset.catalogIndex, 10);
    if (isNaN(idx)) return false;
    if (!cols || cols < 1) cols = getColumns() || 5;

    var size = catalogState.chunkSize || getChunkSize();
    if (!size) return false;

    // Смотрим на два ряда вперёд и назад: направление движения нам не важно,
    // достроить нужно тот чанк, к границе которого подошли.
    var lookahead = CATALOG_CONSTANTS.PREFETCH_ROWS * cols;
    var here = Math.floor(idx / size);
    var wanted = [];
    var ahead = Math.floor((idx + lookahead) / size);
    var behind = Math.floor((idx - lookahead) / size);
    if (ahead !== here) wanted.push(ahead);
    if (behind !== here && behind >= 0) wanted.push(behind);

    var pending = null;
    for (var i = 0; i < wanted.length; i++) {
        var ch = chunks[wanted[i]];
        if (ch && (ch.spacer || ch.hydrating)) { pending = ch; break; }
    }
    if (!pending) return false;
    if (_chunkAheadTimer) return true;

    _chunkAheadTimer = setTimeout(function () {
        _chunkAheadTimer = null;
        // За время ожидания могли уехать в другой каталог или свернуть сетку
        if (!pending || window.navHold) return;
        if (!pending.spacer && !pending.hydrating) return;
        // Порциями: целиком это 20–40 карточек одной задачей посреди шага.
        // Подойдёт фокус вплотную — scheduleGridRow перестанет ждать пауз
        hydrateChunk(pending);
    }, 0);
    return true;
};

window.checkAndLoadMoreOnNavigation = function () {
    if (catalogState.currentCatalog && catalogState.hasMore && !catalogState.isLoadingMore) {
        loadMoreCatalogItems().then(function () {
            var t = getEl('load-more-trigger');
            if (t) { var s = t.querySelector('.loading-spinner-small'); if (s) s.style.display = 'none'; }
        });
    }
};

/**
 * Ставит фокус на карточку сетки по её num_index (его пишет onCatalogItemClick
 * в localStorage.lastCatalogCardIndex).
 *
 * Раньше функция считала индекс и просто возвращала его, никого не фокусируя —
 * при том, что зовут её именно ради фокуса (torrents.js, возврат в каталог из
 * поиска / деталей) и возвращённое значение там отбрасывают. Поэтому по этому
 * маршруту фокус в каталог не возвращался вовсе.
 *
 * @returns {boolean} удалось ли сфокусировать карточку
 */
window.focusCatalogCardByIndex = function (target) {
    if (AppState.currentScreen !== 'catalog') return false;

    var cards = document.querySelectorAll('#catalog-grid .torrent-card.catalog-card');
    if (!cards.length) return false;

    var idx = -1;
    if (!isNaN(target)) {
        for (var i = 0; i < cards.length; i++) {
            if (cards[i].dataset.numIndex && parseInt(cards[i].dataset.numIndex, 10) === target) { idx = i; break; }
        }
        // num_index не совпал ни с одной карточкой — пробуем как порядковый номер
        if (idx === -1 && target >= 0 && target < cards.length) idx = target;
    }
    if (idx === -1) idx = 0;

    var card = cards[idx];
    if (!card || card.offsetParent === null) return false;

    if (typeof updateFocusableElements === 'function') updateFocusableElements();
    var gi = (typeof focusableElements !== 'undefined') ? focusableElements.indexOf(card) : -1;
    if (gi !== -1 && typeof setFocus === 'function') { setFocus(gi); return true; }
    if (typeof focusEl === 'function') { focusEl(card); return true; }
    return false;
};

window.addToWatchHistory = async function (id, title, mt, pp) {
    try {
        var save = pp || null;
        if (save) {
            var tmdbPath = save.match(/\/t\/p\/[^/]+(\/[^?#]+)(?:[?#].*)?$/i);
            if (tmdbPath) save = tmdbPath[1];
        }
        var d = await safeFetch(withClientId('/api/history/add'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tmdbId: String(id), title: title, mediaType: mt, posterPath: save })
        });
        return d;
    } catch (e) {
        console.error('History save error:', e);
    }
};

function getCatalogKnownPosterUrl(item, posterUrl) {
    if (!item) return posterUrl || null;

    var mt = item.media_type || 'movie';
    var url = posterUrl || null;

    if (!url && catalogState && catalogState.posterCache) {
        url = catalogState.posterCache.get((item.id || '') + '_' + mt);
    }

    if (!url && item.poster_path) {
        url = getTmdbImageUrl(item.poster_path, CATALOG_CONSTANTS.IMG_SIZES.POSTER_MEDIUM);
    }

    return url;
}

// ==================== ИНИЦИАЛИЗАЦИЯ ====================
var tmdbCleanupIv = null;

function startTmdbCleanup() {
    if (tmdbCleanupIv) clearInterval(tmdbCleanupIv);
    tmdbCleanupIv = setInterval(cleanOldTmdbCache, TMDB_CACHE_CONFIG.cleanupInterval);
}

function stopTmdbCleanup() {
    if (tmdbCleanupIv) { clearInterval(tmdbCleanupIv); tmdbCleanupIv = null; }
}

function preloadPosterCacheFromDB() {
    if (!window.PosterDB || !window.PosterDB.getAll) return Promise.resolve();

    return PosterDB.getAll().then(function (all) {
        if (!all) return;
        var keys = Object.keys(all);
        for (var i = 0; i < keys.length; i++) {
            // Не перезаписываем, если уже есть в памяти
            if (!catalogState.posterCache.has(keys[i])) {
                catalogState.posterCache.set(keys[i], all[keys[i]]);
            }
        }
        tsLog('✅ PosterDB: загружено ' + keys.length + ' постеров в память');
    }).catch(function (e) {
        console.warn('PosterDB preload error:', e);
    });
}

var catalogInited = false;

function initCatalog() {
    // Два обработчика DOMContentLoaded: свой (внизу файла) и ещё один в
    // catalog-worker-patch.js — тот подменяет initCatalog обёрткой, но наш
    // слушатель держит ссылку на исходную функцию, поэтому тело звалось дважды
    // (лишнее чтение PosterDB на старте). CatalogWorker.init() остаётся в
    // обёртке и от этой проверки не страдает.
    if (catalogInited) return;
    catalogInited = true;

    startTmdbCleanup();
    initCatalogDetailButtons();
    preloadPosterCacheFromDB();

    // Используем другое имя для публичного API
    window.tmdbCacheAPI = {
        clear: clearTmdbCache,
        stats: getTmdbCacheStats,
        setEnabled: function (v) { TMDB_CACHE_CONFIG.enabled = v; },
        isEnabled: function () { return TMDB_CACHE_CONFIG.enabled; },
        setTtl: function (v) {
            TMDB_CACHE_CONFIG.ttl = v;
            if (tmdbCache) tmdbCache.ttl = v;
        }
    };
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initCatalog);
else initCatalog();

window.loadCatalogList = showCatalogList;
window.backToCatalogList = backToCatalogList;
// Явная пересборка рядов: обычный вход в ряды их переиспользует, поэтому обновить
// содержимое (например, ряд «История просмотра») можно только так.
window.refreshCatalogRows = function () { return showCatalogList(true); };
window.exitYoutubePlayer = exitYoutubePlayer;
window.loadMoreCatalogItems = loadMoreCatalogItems;
// Публичный фасад. Функции берутся через window В МОМЕНТ ВЫЗОВА, а не
// защёлкиваются здесь: этот файл выполняется раньше catalog-worker-patch.js и
// catalog-idb-patch.js, которые переопределяют loadCatalog и showCatalogList.
// Прямые ссылки держали исходные версии, и вход в каталог через этот фасад
// пошёл бы мимо IndexedDB — со старой постраничной загрузкой из сети.
window.catalog = {
    loadCatalog: function (key) { return window.loadCatalog(key); },
    showCatalogList: function (force) { return window.showCatalogList(force); },
    backToCatalogList: function () { return window.backToCatalogList(); },
    tmdbCache: { clear: clearTmdbCache, stats: getTmdbCacheStats }
};
window.showCatalogDetail = showCatalogDetail;
