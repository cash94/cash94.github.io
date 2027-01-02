// ==================== TMDB Proxy для Lampa ====================
//
// API TMDB — через Cors-Bridge (api.cors.syrins.tech).
// Картинки — через Cors-Bridge и wsrv.nl вместе: каждая картинка закреплена за
// одним из них (по имени файла, чтобы работал кэш браузера), поэтому нагрузка
// делится поровну. Не отдал один — та же картинка сразу берётся у другого.
//
// Подключение в Lampa: Настройки → Расширения → Добавить плагин →
//   https://cash94.github.io/lampa/tmdb.js
//
// Штатный прокси Lampa (настройка «Проксировать TMDB») при этом не участвует:
// подменяются те же функции Lampa.TMDB. Почту аккаунта, которую он дописывает
// к каждому адресу, чужим сервисам не отправляем.
//
// Оба сервиса чужие и без гарантий. Сервис, у которого подряд одни ошибки,
// отдыхает REST_MS: картинки целиком берёт второй, а запросы API идут
// в TMDB напрямую.

(function () {
  'use strict';

  if (window.tsLampaTmdb) return;
  window.tsLampaTmdb = true;

  var KEY = '4ef0d7355d9ffb5151e987764708ce96';
  var BRIDGE = 'api.cors.syrins.tech/?url=https://';
  var WSRV = 'wsrv.nl/?output=webp&url=';
  var API_HOST = 'api.themoviedb.org/3/';
  var IMG_HOST = 'image.tmdb.org/';

  var REST_MS = 5 * 60 * 1000;
  // Столько ошибок подряд, без единой удачи, — сервис отдыхает
  var IMG_ERRORS = 6;
  var API_ERRORS = 2;
  // Сколько файлов с ошибкой помним
  var FAILED_MAX = 500;

  function protocol() {
    return Lampa.Utils.protocol();
  }

  // Lampa склеивает «t/p/w200/» и «/файл.jpg» — убираем двойные слеши
  function clean(url) {
    var parts = String(url).split('?');
    parts[0] = parts[0].replace(/\/{2,}/g, '/').replace(/^\//, '');
    return parts.join('?');
  }

  // ==================== КАРТИНКИ ====================

  var services = [
    { name: 'wsrv.nl', prefix: WSRV, errors: 0, restUntil: 0 },
    { name: 'Cors-Bridge', prefix: BRIDGE, errors: 0, restUntil: 0 }
  ];

  // путь → [не отдал первый, не отдал второй]
  var failed = {};
  var failedCount = 0;

  function resting(i) {
    return services[i].restUntil > Date.now();
  }

  /** Номер сервиса, за которым закреплён файл: от размера картинки не зависит */
  function homeService(path) {
    var file = path.split('?')[0].split('/').pop();
    var h = 0;
    for (var i = 0; i < file.length; i++) h = ((h << 5) - h + file.charCodeAt(i)) | 0;
    return Math.abs(h) % 2;
  }

  function buildImage(i, path) {
    return protocol() + services[i].prefix + IMG_HOST + path;
  }

  function imageUrl(url) {
    var path = clean(url);
    var i = homeService(path);
    var other = 1 - i;
    var bad = failed[path];

    if (bad && bad[i] && !bad[other]) i = other;
    else if (!bad && resting(i) && !resting(other)) i = other;

    return buildImage(i, path);
  }

  /** Адрес картинки → {i: номер сервиса, path}, не наш адрес → null */
  function parseImage(src) {
    src = String(src || '');
    for (var i = 0; i < services.length; i++) {
      var at = src.indexOf('://' + services[i].prefix + IMG_HOST);
      if (at === 4 || at === 5) return { i: i, path: src.slice(at + 3 + (services[i].prefix + IMG_HOST).length) };
    }
    return null;
  }

  function imageFailed(img) {
    if (!failed[img.path]) {
      if (failedCount >= FAILED_MAX) { failed = {}; failedCount = 0; }
      failed[img.path] = [false, false];
      failedCount++;
    }
    failed[img.path][img.i] = true;

    var s = services[img.i];
    s.errors++;
    if (s.errors >= IMG_ERRORS && !resting(img.i)) {
      s.errors = 0;
      s.restUntil = Date.now() + REST_MS;
      console.log('TMDB-Bridge', s.name, 'не отдаёт картинки, отдыхает');
    }
  }

  // Ошибку ловим на погружении, раньше обработчика самой Lampa: карточка ждёт
  // 2 секунды перед повтором, а кадры и логотипы не повторяют вовсе. Событие
  // дальше не пускаем, пока есть второй сервис; не отдал и он — решает Lampa.
  // Картинки вне страницы (new Image) сюда не попадают: им помогает только то,
  // что отказавший сервис отдыхает.
  document.addEventListener('error', function (e) {
    var el = e.target;
    if (!el || el.tagName !== 'IMG') return;
    var img = parseImage(el.src);
    if (!img) return;

    imageFailed(img);
    var other = 1 - img.i;
    if (failed[img.path][other]) return;

    e.stopImmediatePropagation();
    el.src = buildImage(other, img.path);
  }, true);

  document.addEventListener('load', function (e) {
    var el = e.target;
    if (!el || el.tagName !== 'IMG') return;
    var img = parseImage(el.src);
    if (img) services[img.i].errors = 0;
  }, true);

  // ==================== API ====================

  var apiErrors = 0;
  var apiRestUntil = 0;

  function apiUrl(url) {
    var host = apiRestUntil > Date.now() ? '' : BRIDGE;
    return protocol() + host + API_HOST + clean(url);
  }

  // Запрос через Cors-Bridge не прошёл — Lampa повторяет его сама (attempts), а
  // мы на повторе меняем адрес на прямой. tsTmdb: 1 — через мост, 2 — напрямую.
  function onRequest(e) {
    var p = e && e.params;
    if (!p || typeof p.url !== 'string' || p.url.indexOf('://' + BRIDGE + API_HOST) === -1) return;

    if (p.tsTmdb === 1) {
      p.tsTmdb = 2;
      p.url = p.url.replace(BRIDGE, '');
    } else {
      p.tsTmdb = 1;
      if (!p.attempts) p.attempts = 1;
    }
  }

  // Виноват мост, только если напрямую тот же запрос прошёл: 404 от TMDB
  // («такого сезона нет») повторится и там
  function onSuccess(e) {
    var p = e && e.params;
    if (!p || !p.tsTmdb) return;

    if (p.tsTmdb === 1) apiErrors = 0;
    else if (++apiErrors >= API_ERRORS) {
      apiErrors = 0;
      apiRestUntil = Date.now() + REST_MS;
      console.log('TMDB-Bridge', 'Cors-Bridge не отвечает, API напрямую');
    }
    p.tsTmdb = 0;
  }

  // ==================== ПОДКЛЮЧЕНИЕ ====================

  function install() {
    Lampa.TMDB.image = imageUrl;
    Lampa.TMDB.api = apiUrl;
    Lampa.TMDB.key = function () { return KEY; };
    // Карточка зовёт его и при ошибке, и когда картинка молчит 15 секунд
    Lampa.TMDB.broken = function (url) {
      var img = parseImage(url);
      if (img) imageFailed(img);
    };
  }

  install();
  Lampa.Listener.follow('request_before', onRequest);
  Lampa.Listener.follow('request_secuses', onSuccess);

  // Штатный прокси мог подключиться позже плагина — ставим себя ещё раз
  if (!window.appready) {
    Lampa.Listener.follow('app', function (e) {
      if (e.type === 'ready') install();
    });
  }

  console.log('TMDB-Bridge', 'подключён');
})();
