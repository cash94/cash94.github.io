// ==================== ПРЯМОЙ ФАЙЛ ЧЕРЕЗ WASM (MSE) ====================
//
// «Полностью отключить транскодирование» в обычном браузере и на VIDAA:
// <video src=файл> там либо не играет MKV вовсе, либо молчит на AC3/EAC3/
// DTS/TrueHD (Chrome на ПК не умеет Dolby). Вместо этого файл с TorrServer
// читает воркер (wasm-audio-worker.js, libav.js — ffmpeg в WASM): видео идёт
// как есть, звук — в AAC 2.0, всё собирается во фрагментированный MP4 и
// уходит в MediaSource этого же <video>. Сервер TorrStream не нужен.
//
// VIDAA 9.5+ умеет играть файл сама — туда уходим, только если WASM с файлом
// не справился (player.js: restartDirectWithoutWasm).
//
// webOS, Tizen, Apple, Android и Android TV (внешние плееры)
// играют файл сами, как раньше (eligible() = false). Воркер и сборка libav.js
// грузятся, когда условие выполнено: при открытии карточки — заранее (warm),
// иначе при запуске видео.
//
// Что умеет: перемотка (вне буфера — воркер начинает с нового места), смена
// аудиодорожки, встроенные текстовые субтитры (SRT/ASS/WebVTT) как <track>
// у <video> — их подхватывает обычный механизм прямого режима
// (refreshNativeSubtitles). MPEG-TS не поддерживается (onError('ts')).
// Прототип и замеры — tools/wasm-audio-proto.

var WasmPlayback = (function () {
  var MIRROR_BASE = 'https://cash94.github.io/msx/js/';
  var TICK_MS = 500;
  // Позади держим до ~30 МБ: лимит MSE в Chrome около 150 МБ на видео
  var BEHIND_BYTES = 30e6;

  var s = null;   // текущее воспроизведение (attach … detach)

  /**
   * Нужен ли WASM сейчас: прямой режим, устройство подходит и не выключен в
   * настройках. opts.audioUnsupported — у выбранной дорожки звук, который
   * телевизор сам не играет (Tizen: DTS, TrueHD)
   */
  function eligible(opts) {
    if (!AppState.transcodingFullOnOff) return false;
    // «Обработка файла в браузере (WASM)» в настройках плеера (app.js: setupWasmSetting)
    try { if (localStorage.getItem('wasmPlaybackOff') === 'true') return false; } catch (e) { }
    return available(opts);
  }

  /**
   * MediaSource этого браузера. iPhone (iOS 17.1+) знает только
   * ManagedMediaSource: тот же API, но система сама решает, когда ему качать, и
   * может выбросить буфер (это ловит recoverGap)
   */
  function mediaSourceCtor() {
    if (typeof window.MediaSource === 'function' && typeof MediaSource.isTypeSupported === 'function') return window.MediaSource;
    if (typeof window.ManagedMediaSource === 'function' && typeof ManagedMediaSource.isTypeSupported === 'function') return window.ManagedMediaSource;
    return null;
  }

  /** iPhone/iPad: в «Плеер для видео» выбран «Встроенный TorrStream», а не внешнее приложение */
  function appleBuiltIn() {
    var ap = typeof getApplePlayer === 'function' ? getApplePlayer() : null;
    return !ap || !ap.template;
  }

  /**
   * Возможен ли WASM-путь на этом устройстве вообще (без учёта настроек).
   *  - iPhone/iPad — со встроенным плеером: Safari сам MKV не открывает;
   *  - Tizen — только для звука, которого Samsung не декодирует (DTS, TrueHD):
   *    остальное AVPlay играет сам, со всеми каналами;
   *  - webOS, Apple TV, Android — файл играет сам телевизор или внешний плеер.
   */
  function available(opts) {
    return !unavailableWhy(opts);
  }

  /** Почему WASM-путь на этом устройстве невозможен ('' — возможен) */
  function unavailableWhy(opts) {
    if (window.AndroidJS) return 'приложение Android — файл играет свой плеер';
    if (typeof WebAssembly !== 'object') return 'браузер без WebAssembly';
    if (typeof Worker !== 'function') return 'браузер без Web Worker';
    if (!mediaSourceCtor()) return 'браузер без MediaSource (MSE)';
    var p = AppState.platform, apple = AppState.applePlatform;
    if (apple === 'apple_tv') return 'Apple TV — внешний плеер';
    if (apple === 'apple') return appleBuiltIn() ? '' : 'выбран внешний плеер';
    if (p === 'tizen' || AppState.tizenApp) return opts && opts.audioUnsupported ? '' : 'Tizen — только для звука DTS/TrueHD, остальное играет AVPlay';
    if (p === 'webos') return 'webOS играет файл сам';
    if (p === 'ios' || p === 'android' || p === 'androidtv') return 'внешний плеер';
    return '';
  }

  /** Почему WASM сейчас не включится ('' — включится) */
  function whyNot(opts) {
    if (!AppState.transcodingFullOnOff) return 'включено перекодирование — WASM работает только в прямом режиме';
    try { if (localStorage.getItem('wasmPlaybackOff') === 'true') return 'выключен в настройках плеера'; } catch (e) { }
    return unavailableWhy(opts);
  }

  function managed() { return mediaSourceCtor() !== window.MediaSource; }

  /**
   * Мало памяти: VIDAA (32-битный браузер ТВ). На фильмах 50+ ГБ через
   * 30–40 мин падал «нехватка памяти» — запас в MSE как на iPhone, куски
   * Range и фрагменты MP4 из пулов воркера (фрагмент после appendBuffer
   * возвращаем — сообщение 'recycle')
   */
  function lowMem() { return AppState.platform === 'vidaa'; }

  function isLocal() { return location.search.indexOf('local=1') !== -1; }

  /**
   * Звук, который браузер принимает в MSE сам: { кодек ffmpeg: строка MSE }.
   * Только VIDAA — телевизор декодирует Dolby сам, кодировать в AAC незачем
   * (кодер AAC — почти вся работа воркера, на ТВ он не успевал за 4K), и
   * многоканальный звук остаётся многоканальным. DTS (без HD) — как есть, если
   * телевизор его берёт (mov пишет DTS как mp4a с типом 0xA9 → «mp4a.a9»);
   * остальное (TrueHD, DTS-HD, неподдержанные DTS/E-AC3…) — в AC3 с каналами,
   * а без AC3 в MSE — в AAC 2.0. В браузерах на ПК — FLAC → Opus → AAC
   * (pcAudio). drop — строки, которые телевизор как есть уже не взял (dropNative).
   * Отладка на ПК: ?wasm=native — как на VIDAA, без проверки поддержки (DTS —
   * только с ?wasm=dtsnative, вместе с ?wasm=dump)
   */
  var nativeLogged = false;
  function nativeAudio(drop) {
    var force = location.search.indexOf('wasm=native') !== -1;
    if (AppState.platform !== 'vidaa' && !force) return {};
    // Проверяем связку с H.264, а не один звук: VIDAA U06 (Opera 46) на
    // «audio/mp4; ac-3» отвечает «да», а на «video/mp4; avc1…,ac-3» — «нет», и
    // плеер падал «Браузер не поддерживает видео avc1.640028». С другим видео
    // (HEVC…) связку ещё раз проверит onInfo и при отказе откатит на AAC
    var cand = { ac3: 'ac-3', eac3: 'ec-3', aac: 'mp4a.40.2', dts: 'mp4a.a9' }, out = {}, seen = [];
    for (var k in cand) {
      var ok = k === 'dts' ? location.search.indexOf('wasm=dtsnative') !== -1 : force;
      ok = ok || typeOk('video/mp4; codecs="avc1.640028,' + cand[k] + '"');
      if (ok && !(drop && drop[cand[k]])) out[k] = cand[k];
      seen.push(cand[k] + (ok ? ' да' : ' нет') + (ok && drop && drop[cand[k]] ? ' (не взял — в AC3)' : ''));
    }
    if (out.dts) out.dca = out.dts;
    var line = seen.join(', ');
    if (nativeLogged !== line) { nativeLogged = line; tsLog('🧩 WASM: звук как есть (MSE, связка с H.264): ' + line); }
    return out;
  }

  /**
   * VIDAA: звук как есть (E-AC3, DTS, AAC) телевизор объявил, а не взял —
   * тот же файл с того же места, этот звук в AC3 с каналами (а не в AAC 2.0).
   * AC3 как есть не взял — AC3 из кодера тоже не возьмёт: false, дальше AAC
   */
  function dropNative(codec, restartFn) {
    if (!s.dtsToAc3 || s.nativeOff || !copiedAudio() || !codec || codec === 'ac-3') return false;
    var drop = {}, k;
    for (k in s.nativeDrop || {}) drop[k] = 1;
    if (drop[codec]) return false;
    drop[codec] = 1;
    console.warn('🧩 WASM: звук ' + codec + ' как есть телевизор не взял — перекодирую в AC3');
    restartFn({ nativeDrop: drop, forceSplit: false });
    return true;
  }

  /**
   * Перекодировать звук в AC3 (Dolby Digital), сохраняя каналы (до 5.1), а
   * не в AAC 2.0. На Tizen — для DTS/TrueHD, на VIDAA в режиме WASM — для
   * всего, что телевизор сам не играет (TrueHD, DTS-HD, DTS, E-AC3…).
   * AC3 телевизор декодирует сам или отдаёт саундбару битстримом. Настройка
   * «Преобразовать DTS в Dolby Digital…» (app.js: setupDtsAc3Setting),
   * включена по умолчанию — хранится как «выключена». Связку видео + ac-3
   * в одном SourceBuffer Tizen 5.0 не берёт — тогда видео и звук идут в два
   * буфера (splitWanted); не взял и так — onInfo перезапустит с AAC.
   * Отладка на ПК: ?wasm=ac3 — без проверки поддержки (вместе с ?wasm=dump)
   */
  function ac3Available() {
    return AppState.platform === 'tizen' || !!AppState.tizenApp || AppState.platform === 'vidaa';
  }

  function ac3Wanted() { return !ac3Why(); }

  /** Почему звук пойдёт не в AC3 ('' — пойдёт в AC3) — для диагностики */
  function ac3Why() {
    if (location.search.indexOf('wasm=ac3') !== -1) return '';
    if (!ac3Available()) return 'нет режима AC3 для устройства';
    try { if (localStorage.getItem('dtsToAc3Off') === 'true') return 'выключено в настройках плеера'; } catch (e) { }
    return typeOk('audio/mp4; codecs="ac-3"') ? '' : 'MSE не берёт ac-3';
  }

  var AUDIO_NAMES = { dts: 'DTS', dca: 'DTS', truehd: 'TrueHD', mlp: 'MLP', eac3: 'E-AC3', ac3: 'AC3', aac: 'AAC',
    flac: 'FLAC', opus: 'Opus', mp3: 'MP3', mp2: 'MP2', vorbis: 'Vorbis', alac: 'ALAC' };
  var CH_NAMES = { 1: '1.0', 2: '2.0', 3: '2.1', 5: '5.0', 6: '5.1', 7: '6.1', 8: '7.1' };

  function audioName(c) { return AUDIO_NAMES[c] || (/^pcm/.test(c || '') ? 'PCM' : String(c || '?').toUpperCase()); }
  function chName(n) { return n > 0 ? (CH_NAMES[n] || n + ' кан.') : ''; }

  /**
   * Строка «звук» для диагностики: что в файле → что идёт в плеер, и почему
   * не AC3, если на Tizen ждали его. Воркер без версии (rev) — старый, его
   * отдал сервер из кэша или из своей установки: про AC3 он не знает
   */
  function audioLine(st) {
    var a = st.audio;
    if (!a) return '';
    var from = audioName(a.from) + (a.inCh ? ' ' + chName(a.inCh) : '');
    var line;
    if (a.to === 'copy') line = from + ' как есть';
    else line = from + ' → ' + (a.to === 'ac3' ? 'AC3 (Dolby Digital)' : audioName(a.to)) + (a.outCh ? ' ' + chName(a.outCh) : '');
    if (a.coreOnly) line += ', только ядро DTS';
    if (/^(ac3|flac|opus)$/.test(st.encode) && a.to !== st.encode && a.to !== 'copy')
      line += ' (' + (st.encode === 'ac3' ? 'AC3' : audioName(st.encode)) + ' просили' + ')';
    // VIDAA / ПК: звук как есть MSE не взял — откат в перекодирование (onInfo / addSourceBuffer)
    else if (a.to !== 'copy' && st.nativeOff && !ac3Available())
      line += ' (не как есть: ' + (st.splitFailed ? 'MSE не открыл буфер: ' + st.splitFailed : 'связку видео + ' + (st.nativeCodec || 'звук') + ' MSE не взял') + ')';
    // ПК: FLAC → Opus → AAC — чем не взяли более дешёвый кодек
    else if (a.to !== 'copy' && a.to !== 'flac' && st.pcWhy) line += ' (' + st.pcWhy + ')';
    else if (a.to === 'aac' && ac3Available()) line += ' (не AC3: ' + (st.nativeOff ? (st.splitFailed ? 'MSE не взял ac-3 ни в связке, ни отдельным буфером: ' + st.splitFailed
      : 'связку видео + ac-3 MSE не взял') : st.encodeWhy || '?') + ')';
    if (st.info && st.info.split) line += ' · видео и звук — раздельные буферы MSE';
    return line;
  }

  /** Папка со сборкой libav.js: зеркало или локальный public/ при ?local=1 */
  function assetBase() {
    return (isLocal() ? location.origin + '/js/' : MIRROR_BASE) + 'wasm-audio';
  }

  /**
   * Воркер — как остальные, через маршрут сервера (routes/proxy.js:
   * /wasm-audio-worker.js). Сервер старше этого маршрута ответит 404 —
   * тогда Blob с importScripts с зеркала: классическому воркеру чужой адрес
   * скрипта можно, а сам Blob считается своим адресом страницы
   */
  function createWorker(useBlob) {
    if (!useBlob) return new Worker(tsWorkerUrl('wasm-audio-worker.js'));
    var src = (isLocal() ? location.origin + '/js/' : MIRROR_BASE) + 'wasm-audio-worker.js';
    var blob = new Blob(['importScripts(' + JSON.stringify(src) + ');'], { type: 'application/javascript' });
    return new Worker(URL.createObjectURL(blob));
  }

  // ---------- диагностика для «Об устройстве» ----------
  //
  // Что было при последнем запуске: взялся ли WASM (и если нет — почему), до
  // какого этапа дошёл, что за поток, ошибки воркера, сети и <video>. Хранится
  // в localStorage: после ошибки на телевизоре приложение часто закрывают, а
  // «Об устройстве» открывают уже потом (app.js: renderDeviceInfo)
  var LAST_KEY = 'wasmLastRun';
  var last = null;
  try { last = JSON.parse(localStorage.getItem(LAST_KEY) || 'null'); } catch (e) { last = null; }

  function saveLast() {
    try { localStorage.setItem(LAST_KEY, JSON.stringify(last)); } catch (e) { }
  }

  function note(fields, save) {
    if (!last) last = {};
    for (var k in fields) last[k] = fields[k];
    if (save !== false) saveLast();
  }

  function nowText() {
    var d = new Date();
    function two(n) { return (n < 10 ? '0' : '') + n; }
    return two(d.getDate()) + '.' + two(d.getMonth() + 1) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes());
  }

  function fileFromUrl(url) {
    var m = /\/stream\/([^?]+)/.exec(url || '');
    if (!m) return 'без имени';
    try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
  }

  /** Плеер решил не брать WASM (или файл ему не подходит) — запоминаем почему */
  function noteSkip(reason, fileName) {
    last = { at: nowText(), file: fileName || 'без имени', used: false, why: reason || whyNot() || '?' };
    saveLast();
  }

  /** Понимает ли WebAssembly браузера memory.copy (как wasmBulkMemory в воркере) */
  function bulkMemory() {
    var bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 5, 3, 1, 0, 1,
      10, 14, 1, 12, 0, 65, 0, 65, 0, 65, 0, 252, 10, 0, 0, 11]);
    try { return WebAssembly.validate(bytes); } catch (e) { return false; }
  }

  function mediaQuery(q) {
    if (!window.matchMedia) return null;
    try {
      var mq = window.matchMedia(q);
      // Запрос, которого браузер не знает, превращается в «not all»
      if (!mq || mq.media === 'not all') return null;
      return mq.matches;
    } catch (e) { return null; }
  }

  /** Что умеет этот браузер для WASM-пути: сборка, MSE по кодекам, экран */
  function support() {
    if (typeof WebAssembly !== 'object') return 'WebAssembly нет';
    var parts = ['сборка ' + (bulkMemory() ? 'быстрая' : 'совместимая (без bulk memory)')];
    var MS = mediaSourceCtor();
    if (!MS) { parts.push('MediaSource нет'); return parts.join(' · '); }
    if (MS !== window.MediaSource) parts.push('ManagedMediaSource');
    var list = [
      ['H.264', 'video/mp4; codecs="avc1.640028"'],
      ['HEVC', 'video/mp4; codecs="hvc1.1.6.L150.B0"'],
      ['HEVC 10 бит', 'video/mp4; codecs="hvc1.2.4.L153.B0"'],
      ['DV P5', 'video/mp4; codecs="dvh1.05.06"'],
      ['DV P8', 'video/mp4; codecs="dvh1.08.06"'],
      // AVI (DivX/XviD) и VC-1 — пока не играем: проба, берёт ли их MSE телевизора
      ['MPEG-4 ASP', 'video/mp4; codecs="mp4v.20.240"'],
      ['VC-1', 'video/mp4; codecs="vc-1"'],
      ['AAC', 'audio/mp4; codecs="mp4a.40.2"'],
      ['AC3', 'audio/mp4; codecs="ac-3"'],
      ['E-AC3', 'audio/mp4; codecs="ec-3"'],
      ['DTS', 'audio/mp4; codecs="mp4a.a9"']
    ];
    var mse = [];
    for (var i = 0; i < list.length; i++) mse.push(list[i][0] + ' ' + (typeOk(list[i][1]) ? 'да' : 'нет'));
    parts.push('MSE: ' + mse.join(', '));
    var hdr = mediaQuery('(dynamic-range: high)'), p3 = mediaQuery('(color-gamut: p3)');
    parts.push('экран: HDR ' + (hdr === null ? 'не сообщает' : hdr ? 'да' : 'нет') + ', P3 ' + (p3 === null ? 'не сообщает' : p3 ? 'да' : 'нет'));
    return parts.join(' · ');
  }

  /** Строка «последний запуск» для «Об устройстве» */
  function lastRunText() {
    var r = last;
    if (!r || !r.at) return 'ещё не запускали';
    var parts = [r.at, r.file || 'без имени'];
    if (!r.used) {
      parts.push('без WASM: ' + (r.why || '?'));
      return parts.join(' · ');
    }
    if (r.stream) parts.push(r.stream);
    if (r.worker) parts.push('воркер ' + r.worker);
    if (r.audio) parts.push('звук ' + r.audio.replace(/ — воркер старый, [^)]+(?=\))/, ''));
    if (r.build) parts.push('сборка ' + r.build);
    if (r.xcode) parts.push(r.xcode);
    parts.push('дошёл до: ' + (r.stage || 'запуск воркера'));
    if (r.error) parts.push('ошибка: ' + r.error);
    if (r.videoError) parts.push('ошибка <video>: ' + r.videoError);
    if (r.net) parts.push('сеть: ' + r.net);
    if (r.end) parts.push(r.end);
    if (r.perf) parts.push(r.perf);
    if (r.mem) parts.push(r.mem);
    return parts.join(' · ');
  }

  /** Снимок состояния <video> и MSE на конец воспроизведения или ошибку */
  function snapshot(st) {
    var v = st.video, ms = st.ms;
    var b = v.buffered, buf = [];
    for (var i = 0; i < b.length; i++) buf.push(b.start(i).toFixed(1) + '–' + b.end(i).toFixed(1));
    return 'передано ' + (Math.round(st.appended / 104857.6) / 10) + ' МБ, буфер ' + (buf.join(', ') || 'пуст') +
      ', позиция ' + (v.currentTime || 0).toFixed(1) + ' с, readyState ' + v.readyState + ', networkState ' + v.networkState +
      (ms ? ', MediaSource ' + ms.readyState : '') + (v.videoWidth ? ', кадр ' + v.videoWidth + '×' + v.videoHeight : ', кадров нет');
  }

  // ---------- запуск ----------

  /**
   * Открыть файл в <video>. opts: time — с какой секунды, audio — номер
   * аудиодорожки (по порядку в файле) или -1, onInfo(info) — дорожки файла,
   * onError(code, msg, at) — at: где стоял показ, секунды; 'ts' | 'video' | 'codec' | 'net' | ''
   */
  function attach(video, url, opts) {
    detach();
    s = {
      video: video, url: url, opts: opts || {}, worker: null, usedBlob: false, ms: null, bufs: [],
      pendingData: [], gen: 0, info: null, ended: false, needClear: false, selfSeek: false,
      startTime: (opts && opts.time > 0) ? opts.time : 0, tickTimer: null, objectUrl: null,
      subs: {}, listeners: [], appended: 0, firstAppendAt: 0, played: false,
      stock: /[?&]wasmstock=1(?:&|$)/.test(location.search), backpressure: false,
      dvOff: !!(opts && opts.dvFallback && dvRefused),
      mse: { ms: 0, n: 0, t0: 0 }, msePrev: { ms: 0, n: 0 }, perfLine: '', perfVerdict: '', perfLogAt: 0
    };
    last = { at: nowText(), file: fileFromUrl(url), used: true, stage: 'запуск воркера' };
    saveLast();
    on(video, 'seeking', onSeeking);
    on(video, 'loadedmetadata', onLoadedMetadata);
    on(video, 'playing', function () {
      if (!s) return;
      if (!s.played) note({ stage: 'показ пошёл' });
      s.played = true;
      s.wantsPlay = true;
    });
    on(video, 'pause', function () { if (s && s.ms && !video.error) s.wantsPlay = false; });
    on(video, 'error', onVideoError, true);
    s.startPending = s.startTime > 0;
    s.tickTimer = setInterval(function () {
      if (!s || !s.worker) return;
      if (s.backpressure) pump();
      if (!s) return;
      checkStall();
      if (!s) return;
      recoverGap();
      watchFreeze();
      if (!s) return;
      // Старт с таймкода: пока <video> не встал на стартовую позицию (это
      // случится только после первого сегмента), он стоит на 0 — и воркер,
      // решив, что собрал далеко вперёд, засыпал, не отдав даже заголовок
      var t = s.startPending ? s.startTime : s.video.currentTime;
      s.worker.postMessage({ type: 'tick', time: t });
    }, TICK_MS);
    startWorker(false);
  }

  // ---------- дежурный воркер ----------
  //
  // В старом Chrome (VIDAA ниже 9.5, Chrome 66–68) компиляция libav.wasm —
  // несколько секунд на КАЖДЫЙ запуск: кэша скомпилированного модуля там нет
  // (WebAssembly.Module не кладётся ни в IndexedDB, ни в postMessage). Поэтому
  // воркер готовим заранее — при открытии карточки (warm), запуск его забирает.
  // Не дождался запуска за WARM_TTL — убираем: память на ТВ дорогая.
  // Только где WASM — основной путь (VIDAA, браузер): на Android, webOS и
  // Tizen не грузится (unavailableWhy без opts)
  var WARM_TTL = 180000;
  var standby = null;   // { worker, key, failed, timer }

  /** Параметры сборки libav.js: дежурный годится, только если они те же */
  function warmKey() {
    return assetBase() + '|' + (location.search.indexOf('wasm=mvp') !== -1) + '|' + (location.search.indexOf('wasm=nodsp') !== -1);
  }

  function warmMessage() {
    return { type: 'warm', base: assetBase(), mvp: location.search.indexOf('wasm=mvp') !== -1,
      dspOff: location.search.indexOf('wasm=nodsp') !== -1, debug: typeof TS_DEBUG !== 'undefined' && TS_DEBUG };
  }

  function dropStandby() {
    if (!standby) return;
    clearTimeout(standby.timer);
    try { standby.worker.terminate(); } catch (e) { }
    standby = null;
  }

  function warm() {
    if (s || !eligible()) return;
    var key = warmKey();
    if (standby && standby.key === key && !standby.failed) {
      clearTimeout(standby.timer);
      standby.timer = setTimeout(dropStandby, WARM_TTL);
      return;
    }
    dropStandby();
    var sb = { worker: null, key: key, failed: false, timer: 0, usedBlob: false, t0: Date.now() };
    function start(useBlob) {
      try { sb.worker = createWorker(useBlob); } catch (e) { sb.failed = true; return; }
      sb.usedBlob = useBlob;
      sb.worker.onmessage = function (ev) {
        var m = ev.data;
        if (m.type === 'warm') {
          if (!m.ok) sb.failed = true;
          tsLog('🧩 WASM: дежурный воркер ' + (m.ok ? 'готов за ' + m.ms + ' мс' + (m.fast ? '' : ' (совместимая сборка)') : 'не прогрелся: ' + m.msg));
        }
      };
      // старый сервер без маршрута воркера — как startWorker, через Blob
      sb.worker.onerror = function () {
        if (standby !== sb) return;
        try { sb.worker.terminate(); } catch (x) { }
        if (!useBlob) start(true); else sb.failed = true;
      };
      sb.worker.postMessage(warmMessage());
    }
    standby = sb;
    start(false);
    sb.timer = setTimeout(dropStandby, WARM_TTL);
  }

  /** Дежурный воркер для этого запуска (или null) — забираем его себе */
  function takeStandby(st) {
    var sb = standby;
    if (!sb) return null;
    standby = null;
    clearTimeout(sb.timer);
    if (sb.failed || st.stock || sb.key !== warmKey()) {
      try { sb.worker.terminate(); } catch (e) { }
      return null;
    }
    sb.worker.onmessage = null; sb.worker.onerror = null;
    return sb;
  }

  function startWorker(useBlob) {
    var st = s;
    var sb = takeStandby(st);
    if (sb) { st.worker = sb.worker; useBlob = sb.usedBlob; note({ standby: 'прогрет ' + Math.round((Date.now() - sb.t0) / 1000) + ' с назад' }, false); }
    else {
      try { st.worker = createWorker(useBlob); }
      catch (e) { fail('', 'Не удалось запустить воркер: ' + e.message, true); return; }
    }
    var worker = st.worker;
    st.usedBlob = useBlob;
    note({ worker: useBlob ? 'с зеркала (Blob)' : 'с сервера' });
    var gotMessage = false;
    st.worker.onmessage = function (ev) {
      if (s !== st || st.worker !== worker) return;
      if (!gotMessage && !st.info) note({ stage: 'воркер ответил' });
      gotMessage = true;
      onWorker(ev.data);
    };
    st.worker.onerror = function (e) {
      if (s !== st || st.worker !== worker) return;
      // Маршрута на сервере ещё нет (старый сервер) — пробуем через Blob
      if (!gotMessage && !st.usedBlob) {
        try { st.worker.terminate(); } catch (x) { }
        startWorker(true);
        return;
      }
      fail('', 'Ошибка воркера: ' + (e && e.message || ''), true);
    };
    st.encodeWhy = st.nativeOff ? '' : ac3Why();
    st.encode = !st.nativeOff && !st.encodeWhy ? 'ac3' : 'aac';
    if (st.encode === 'aac') pcAudio(st);
    st.dtsToAc3 = st.encode === 'ac3' && AppState.platform === 'vidaa';
    st.split = splitWanted(st);
    // ?wasm=mvp — отладка: совместимая сборка libav.js, как у браузеров до Chrome 75
    // Файл воркер читает только напрямую с TorrServer/MonoServer — не через сервер TorrStream
    st.worker.postMessage({ type: 'open', url: st.url, base: assetBase(), audio: st.opts.audio >= 0 ? st.opts.audio : 0, time: st.startTime,
      mvp: location.search.indexOf('wasm=mvp') !== -1, native: st.nativeOff ? {} : (pcMode() ? pcNative(st) : nativeAudio(st.nativeDrop)),
      // ПК: как есть — только то, что проверил pcNative (без «стерео — как есть»)
      nativeOnly: pcMode(),
      // VIDAA (dtsToAc3): что ТВ играет сам — как есть, остальное — в AC3 с каналами
      encode: st.encode, opusLevel: st.opusLevel, dtsToAc3: st.dtsToAc3,
      // не больше двух каналов на выходе (setStereo; TorrStream не включает)
      stereo: !!st.opts.stereo,
      // видео и звук отдельными потоками — в два SourceBuffer (см. splitWanted)
      split: st.split,
      // настройка «Читать файл двумя запросами» (проба): следующий кусок внахлёст
      parallel: parallelWanted(),
      // ровный темп сборки при запасе 10+ с (?wasm=nopace — отладка: заходами, как раньше)
      pace: location.search.indexOf('wasm=nopace') === -1,
      // ?wasm=nodsp — отладка: звук и вырезка Dolby Vision на JS, без Rust (media-dsp.wasm)
      dspOff: location.search.indexOf('wasm=nodsp') !== -1,
      // ПК: HEVC, который MSE не берёт, — в H.264 (воркер + WebCodecs)
      xcodeHevc: xcodeHevc(),
      // журнал ffmpeg внутри воркера — только при отладке (config.js: TS_DEBUG)
      debug: typeof TS_DEBUG !== 'undefined' && TS_DEBUG,
      auth: torrServerAuth(), dv: !!AppState.dvPreferred && !st.dvOff,
      // размер файла из списка раздачи: старый Chrome не читает Content-Range
      size: st.opts.size > 0 ? st.opts.size : 0,
      // iPhone: памяти под MediaSource меньше — запас впереди скромнее
      // и на VIDAA (lowMem): падала «нехватка памяти» на тяжёлых фильмах
      maxAhead: managed() || lowMem() ? 40e6 : 0,
      lowMem: lowMem(),
      // ?wasm=libavmux — отладка: фрагменты fMP4 собирает libav, как до 1.0.68
      libavMux: location.search.indexOf('wasm=libavmux') !== -1,
      stock: st.stock });
  }

  /**
   * Звук в браузере на ПК (и Safari): FLAC → Opus → AAC 2.0 — первый, чью
   * связку с видео MSE берёт. Кодер AAC — почти вся работа воркера
   * (×9 реального времени на ПК), Opus — ×60, FLAC (сжатие 0) — ×250; все
   * три стерео. FLAC без потерь, но ~1 Мбит/с: при запасе впереди до 25 с
   * в лимит MSE на звук (Chrome — 12 МБ) укладывается с большим запасом.
   * Tizen (AC3 / AVPlay) и VIDAA — как раньше, сюда не попадают.
   * Видео ещё не знаем — связку проверяем с H.264, а onInfo — с настоящим
   * видео: не взял — тот же файл со следующим кодеком (audioRejected:
   * { кодек: почему }; так же — если кодера нет в закэшированной .wasm).
   * Отладка: ?wasm=aac / ?wasm=flac / ?wasm=opus (opus0…opus10 — сложность
   * кодера, по умолчанию 5) — только этот кодек, без проверки MSE
   */
  /** Браузер на ПК / Safari — не Tizen и не VIDAA (у них свои правила звука) */
  /**
   * HEVC → H.264 на ПК: воркер перекодирует HEVC до 1080p, если MSE браузера
   * его не берёт (Chrome без аппаратного HEVC, Firefox). Здесь — что из HEVC
   * браузер играет сам; ?wasm=hevc — отладка: перекодировать и тогда
   */
  function xcodeHevc() {
    if (!pcMode() || typeof window.VideoEncoder !== 'function') return null;
    return { main: typeOk('video/mp4; codecs="hvc1.1.6.L120.B0"'), main10: typeOk('video/mp4; codecs="hvc1.2.4.L120.B0"'),
      force: location.search.indexOf('wasm=hevc') !== -1 };
  }

  function pcMode() {
    return !(AppState.platform === 'vidaa' || AppState.platform === 'tizen' || AppState.tizenApp);
  }

  /**
   * ПК: какой звук браузер играет сам — его не перекодируем, каналы как в
   * файле (AAC 5.1, Opus, FLAC, MP3; в Safari и Edge — ещё AC3/E-AC3).
   * Проверяем связку с видео (с H.264, пока настоящего не знаем); не взял с
   * настоящим — onInfo / addSourceBuffer перезапустят с перекодированием
   * (nativeOff). ?wasm=aac|flac|opus — отладка кодера: как есть ничего
   */
  var PC_NATIVE = { aac: 'mp4a.40.2', mp3: 'mp4a.6B', flac: 'flac', opus: 'opus', ac3: 'ac-3', eac3: 'ec-3' };
  var pcNativeLogged = '';
  function pcNative(st) {
    if (/[?&]wasm=(aac|flac|opus)/.test(location.search)) return {};
    if (location.search.indexOf('wasm=native') !== -1) return nativeAudio();
    var video = st.vCodecSeen || 'avc1.640028', out = {}, seen = [];
    for (var k in PC_NATIVE) {
      var ok = typeOk('video/mp4; codecs="' + video + ',' + PC_NATIVE[k] + '"');
      if (ok) out[k] = PC_NATIVE[k];
      seen.push(PC_NATIVE[k] + (ok ? ' да' : ' нет'));
    }
    var line = seen.join(', ');
    if (pcNativeLogged !== line) { pcNativeLogged = line; tsLog('🧩 WASM: звук как есть (MSE, связка с ' + video.split('.')[0] + '): ' + line); }
    return out;
  }

  function pcAudio(st) {
    st.pcWhy = '';
    if (!pcMode()) return;
    var force = /[?&]wasm=(aac|flac|opus)(\d*)/.exec(location.search);
    if (force) {
      st.encode = force[1];
      st.opusLevel = force[2] ? +force[2] : -1;
      st.pcWhy = 'выбран в адресе ?wasm=' + force[1] + force[2];
      return;
    }
    var rejected = st.audioRejected || {}, why = [];
    var video = st.vCodecSeen || 'avc1.640028';
    var order = ['flac', 'opus'];
    for (var i = 0; i < order.length; i++) {
      var c = order[i];
      if (rejected[c]) { why.push(audioName(c) + ' — ' + rejected[c]); continue; }
      if (!typeOk('video/mp4; codecs="' + video + ',' + c + '"')) { why.push(audioName(c) + ' — MSE не берёт'); continue; }
      st.encode = c;
      break;
    }
    st.pcWhy = why.length ? 'не ' + why.join(', не ') : '';
  }

  /**
   * Раздельные буферы MSE (видео / звук), если связку с ac-3 в одном буфере
   * браузер не берёт, а ac-3 отдельно — берёт. Так на Tizen 5.0: «audio/mp4;
   * ac-3» да, «video/mp4; avc1…,ac-3» нет. Видео ещё не знаем — пробуем H.264;
   * с другим видео onInfo проверит связку снова и при отказе запросит раздельный.
   * Только Tizen: на других ТВ два буфера с AC3 не проверены.
   * ?wasm=split — отладка на ПК
   */
  /** «Читать файл двумя запросами» (app.js: setupWasmParallelSetting); ?wasm=par2 — отладка */
  function parallelWanted() {
    if (location.search.indexOf('wasm=par2') !== -1) return true;
    try { return localStorage.getItem('wasmParallel') === 'true'; } catch (e) { return false; }
  }

  function splitWanted(st) {
    if (location.search.indexOf('wasm=split') !== -1) return true;
    if (st.forceSplit) return true;
    if (st.encode !== 'ac3' || !ac3Available()) return false;
    return !typeOk('video/mp4; codecs="avc1.640028,ac-3"') && typeOk('audio/mp4; codecs="ac-3"');
  }

  /** Вход TorrServer (Basic) из настроек — воркер шлёт его сам */
  function torrServerAuth() {
    try { return (typeof getAuthHeaders === 'function' && getAuthHeaders().Authorization) || ''; } catch (e) { return ''; }
  }

  /** Снять всё: воркер, MediaSource, дорожки субтитров, слушатели */
  function detach() {
    if (!s) return;
    var st = s; s = null;
    if (last && last.used) {
      try { last.end = snapshot(st); } catch (e) { }
      if (st.perfLine) last.perf = st.perfLine + ' → ' + st.perfVerdict;
      saveLast();
    }
    clearInterval(st.tickTimer);
    try { if (st.worker) st.worker.terminate(); } catch (e) { }
    if (st.thumbs) { thumbsFree(st.thumbs); st.thumbs.off = true; }
    if (thumbEl) thumbEl.classList.remove('visible');
    for (var i = 0; i < st.listeners.length; i++) {
      var l = st.listeners[i];
      l[0].removeEventListener(l[1], l[2], l[3]);
    }
    for (var k in st.subs) {
      if (st.subs[k].el && st.subs[k].el.parentNode) st.subs[k].el.parentNode.removeChild(st.subs[k].el);
    }
    if (st.ms && st.ms.readyState === 'open') { try { st.ms.endOfStream(); } catch (e) { } }
    if (st.objectUrl) {
      // <video> ещё смотрит на MediaSource — отвязываем, иначе он держит буфер
      if (st.video.src === st.objectUrl) { st.video.removeAttribute('src'); try { st.video.load(); } catch (e) { } }
      try { URL.revokeObjectURL(st.objectUrl); } catch (e) { }
    }
    if (st.remoteOff) st.video.disableRemotePlayback = false;
    // закрыли плеер — обычно назад в карточку, к следующей серии: свежий
    // дежурный (старый воркер не берём — куча после фильма не сжимается)
    if (st.played) setTimeout(function () { if (!s) warm(); }, 2000);
  }

  function on(el, type, fn, capture) { el.addEventListener(type, fn, !!capture); s.listeners.push([el, type, fn, !!capture]); }

  function fail(code, msg, tryStock) {
    var st = s;
    if (!st) return;
    if (tryStock && retryTvPlayback(msg)) return;
    note({ error: (code ? code + ': ' : '') + msg }, false);
    console.warn('🧩 WASM: ' + (code ? code + ': ' : '') + msg);
    // detach отвяжет <video>, и позиция пропадёт; до первого кадра она — в startTime
    var at = (st.startPending ? st.startTime : st.video.currentTime) || 0;
    detach();
    if (st.opts.onError) st.opts.onError(code, msg, at);
  }

  // ---------- сообщения воркера ----------

  function onWorker(m) {
    if (m.type === 'info') onInfo(m);
    else if (m.type === 'data') {
      if (m.gen !== s.gen) return;
      if (m.t) s.outT = m.t;
      if (s.dump) { s.dump.push(m); return; }
      s.pendingData.push(m); pump();
    }
    else if (m.type === 'eof') { if (m.gen === s.gen) { s.ended = true; pump(); } }
    else if (m.type === 'stats') s.workMs = m.workMs;   // время работы воркера — для фризов (watchFreeze)
    else if (m.type === 'cues') addCues(m.cues);
    else if (m.type === 'audio') {
      if (m.codec && s.aCodecCur && m.codec !== s.aCodecCur && audioCodecChange(m.codec)) return;
      s.audio = m;
      var al = audioLine(s);
      tsLog('🧩 WASM: звук ' + al);
      note({ audio: al });
    }
    else if (m.type === 'perf') { if (last && !last.build) note({ build: m.fast ? 'быстрая' : 'совместимая' }, false); noteMem(m); s.xcPerf = m.xc; onPerf(m.w, m.fast); }
    else if (m.type === 'xcode') {
      var xl = m.ok ? 'HEVC → H.264 (WebCodecs, ' + m.workers + ' потока' + (m.hdr && m.hdr !== 'SDR' ? ', ' + m.hdr + ' → SDR' : '') + ')' : 'HEVC → H.264 нельзя: ' + m.why;
      tsLog('🧩 WASM: ' + xl);
      note({ xcode: xl });
      s.xcodeWhy = m.ok ? '' : m.why;   // для текста ошибки в onInfo (4K HEVC без аппаратного декодера)
    }
    else if (m.type === 'error') {
      if (m.code === 'encoder' && s.info && audioFallback(s.info, m.msg, 'нет кодера в сборке libav.js (старая в кэше?)')) return;
      fail(m.code || '', m.msg, !/^(?:net|cors|ts)$/.test(m.code || ''));
    }
    else if (m.type === 'net') {
      if (!m.ok) note({ net: m.error + ' (попытка ' + m.attempt + ')' });
      if (!m.ok) console.warn('🧩 WASM: TorrServer — ' + m.error + ', повтор ' + m.attempt + ' через ' + (m.delay / 1000) + ' с');
    } else if (m.type === 'log') tsLog('🧩 WASM: ' + m.msg);
  }

  function typeOk(t) { try { return mediaSourceCtor().isTypeSupported(t); } catch (e) { return false; } }

  /**
   * Тот же файл с того же места другим воркером (иной звук / раздельные
   * буферы). MediaSource ещё не открыт или сносится вместе с <video>.src
   */
  function restartWorker(flags) {
    for (var k in flags) s[k] = flags[k];
    s.info = null; s.audio = null; s.aCodecCur = ''; s.pendingType = '';
    // новый воркер считает поколения с 0 (перезапуск на ходу — после смены
    // дорожки или перемотки у страницы уже не 0, и все фрагменты отбрасывались)
    s.gen = 0; s.needClear = false; s.ended = false; s.outT = 0;
    s.backpressure = false; s.played = false; s.appended = 0; s.firstAppendAt = 0;
    s.fz = null; s.gapSince = 0; s.selfSeek = false; s.sourceAt = 0;
    try { s.worker.terminate(); } catch (e) { }
    s.worker = null; s.ms = null;
    if (s.objectUrl) {
      if (s.video.src === s.objectUrl) { s.video.removeAttribute('src'); try { s.video.load(); } catch (e) { } }
      try { URL.revokeObjectURL(s.objectUrl); } catch (e) { }
      s.objectUrl = null;
    }
    s.bufs = []; s.pendingData = [];
    startWorker(s.usedBlob);
  }

  function restartAtPosition(flags) {
    var t = s.video.currentTime;
    if (!s.startPending || t > 0) s.startTime = t;
    s.startPending = s.startTime > 0;
    s.resumePlay = s.resumePlay || s.wantsPlay || !s.video.paused;
    restartWorker(flags);
  }

  /**
   * webOS (плагин Lampa, opts.dvFallback): поток с Dolby Vision телевизор не
   * принял — тот же файл с того же места в HDR10. Не начал играть вовсе —
   * следующие файлы до перезапуска страницы сразу в HDR10
   */
  var dvRefused = false;
  function dropDv(reason) {
    if (!s.opts.dvFallback || s.dvOff || !s.info || !s.info.dv || !s.info.dv.kept || s.info.dv.compat === 0) return false;
    console.warn('🧩 WASM: ' + reason + ' — без Dolby Vision, HDR10 с той же позиции');
    if (!s.played) dvRefused = true;
    restartAtPosition({ dvOff: true });
    return true;
  }

  function retryTvPlayback(reason) {
    if (dropDv(reason)) return true;
    if (!ac3Available()) return false;
    // VIDAA: звук шёл как есть (DTS, E-AC3…) — сначала он же в AC3
    if (s.info && dropNative(s.info.aCodec, restartAtPosition)) return true;
    if (!s.stock) {
      console.warn('🧩 WASM: ' + reason + ' — старый тракт с той же позиции');
      restartAtPosition({ stock: true });
      return true;
    }
    if (s.encode === 'ac3' && (!s.info || s.info.aCodec === 'ac-3') && !s.nativeOff) {
      console.warn('🧩 WASM: ' + reason + ' — AAC с той же позиции');
      restartAtPosition({ nativeOff: true, forceSplit: false, nativeCodec: 'ac-3' });
      return true;
    }
    return false;
  }

  function pad2(n) { return ('0' + n).slice(-2); }

  /**
   * Смена дорожки, а строка кодека другая (AAC как есть → DTS в FLAC…):
   * SourceBuffer заведён под старую. changeType (Chrome 70+, Safari 13.1+) —
   * в pump перед первым фрагментом новой дорожки; нет его или MSE не берёт
   * новую связку — весь плеер заново с того же места. true — сообщение
   * 'audio' от этого воркера больше не нужно (перезапуск)
   */
  function audioCodecChange(codec) {
    var vMime = 'video/mp4; codecs="' + s.info.vCodec + ',' + codec + '"';
    var can = s.bufs.length && s.bufs.every(function (bf) { return typeof bf.sb.changeType === 'function'; }) &&
      typeOk(s.info.split ? 'audio/mp4; codecs="' + codec + '"' : vMime);
    if (can) {
      tsLog('🧩 WASM: звук дорожки — ' + codec + ' вместо ' + s.aCodecCur + ', меняю тип буфера (changeType)');
      s.pendingType = codec;
      return false;
    }
    console.warn('🧩 WASM: звук дорожки — ' + codec + ' вместо ' + s.aCodecCur + ', changeType нет — плеер заново с того же места');
    s.startTime = s.video.currentTime; s.startPending = true; s.resumePlay = !s.video.paused;
    restartWorker({});
    return true;
  }

  /**
   * FLAC/Opus (pcAudio) не прошёл с настоящим видео — тот же файл с того же
   * места со следующим кодеком (FLAC → Opus → AAC). false — откатываться некуда
   */
  /** Звук этой дорожки воркер пропускает как есть (сообщение 'audio' приходит до 'info') */
  function copiedAudio() { return !!(s.audio && s.audio.to === 'copy'); }

  function audioFallback(m, why, short) {
    if (!/^(flac|opus)$/.test(s.encode) || m.aCodec !== s.encode || copiedAudio() || /[?&]wasm=(flac|opus)/.test(location.search)) return false;
    console.warn('🧩 WASM: ' + why + ' — звук не в ' + audioName(s.encode) + ', пробую следующий');
    var rej = {}, k;
    for (k in s.audioRejected || {}) rej[k] = s.audioRejected[k];
    rej[s.encode] = short;
    restartWorker({ audioRejected: rej, vCodecSeen: m.vCodec });
    return true;
  }

  function retrySplit(m) {
    if (m.split || s.forceSplit || s.nativeOff || m.aCodec !== 'ac-3' || s.encode !== 'ac3' || !ac3Available()) return false;
    if (!typeOk('video/mp4; codecs="' + m.vCodec + '"') || !typeOk('audio/mp4; codecs="ac-3"')) return false;
    tsLog('🧩 WASM: пробую AC3 в отдельном буфере');
    restartAtPosition({ forceSplit: true });
    return true;
  }

  function onInfo(m) {
    s.info = m;
    // Старый воркер (без rev) сообщения 'audio' не шлёт — строку «звук»
    // собираем из info, чтобы было видно, что AC3 он не умеет
    if (!m.rev && m.audioTracks && m.audio >= 0 && m.audioTracks[m.audio]) {
      var t = m.audioTracks[m.audio], aac = m.aCodec === 'mp4a.40.2';
      s.audio = { from: t.codec, inCh: t.channels, to: aac ? 'aac' : 'copy', outCh: aac ? 2 : t.channels };
      note({ audio: audioLine(s) }, false);
    }
    // Dolby Vision P8 (с базовым HDR10), если в настройках выбран DV: воркер
    // оставляет тег hvc1, но кладёт рядом dvvC. Браузер с поддержкой DV (VIDAA
    // U6: в MSE «dvh1.08 да») по dvvC считает дорожку Dolby Vision, а
    // SourceBuffer заведён под HEVC — и отвергает уже заголовок: «Append:
    // stream parsing failed. Data size=1372». Такому браузеру отдаём строку
    // dvh1.PP.LL; браузер без DV (Chrome на ПК) dvvC пропускает — ему hvc1
    if (m.dv && m.dv.kept && /^hvc1\./.test(m.vCodec || '')) {
      var dvCodec = 'dvh1.' + pad2(m.dv.profile) + '.' + pad2(m.dv.level || 6);
      // раздельные буферы (webOS) — у видео своя строка, без звука
      var dvAlone = m.split && s.opts.dvFallback;
      if (typeOk('video/mp4; codecs="' + dvCodec + (m.aCodec && !dvAlone ? ',' + m.aCodec : '') + '"')) {
        tsLog('🧩 WASM: Dolby Vision P' + m.dv.profile + '.' + m.dv.compat + ' — браузер его знает, MSE как ' + dvCodec + ' (а не ' + m.vCodec + ')');
        m.vCodec = dvCodec;
      }
      // dvh1 берёт, но не вместе с ac-3 — раздельными буферами: с hvc1 и dvvC
      // рядом такой браузер может отвергнуть заголовок
      else if (s.opts.dvFallback && typeOk('video/mp4; codecs="' + dvCodec + '"') && retrySplit(m)) return;
    }
    var mime ='video/mp4; codecs="' + m.vCodec + (m.aCodec ? ',' + m.aCodec : '') + '"';
    // Раздельный выход воркера: два буфера — видео и звук отдельно
    var mimes = m.split ? ['video/mp4; codecs="' + m.vCodec + '"', 'audio/mp4; codecs="' + m.aCodec + '"'] : [mime];
    var mimesOk = mimes.every(typeOk);
    note({ stage: 'файл разобран', rev: m.rev || 'старый (без версии)', stream: describe() + ' → ' + m.vCodec + (m.aCodec ? ',' + m.aCodec : '') +
      (m.split ? ' раздельно' : '') + ' (MSE ' + (mimesOk ? 'берёт' : 'не берёт') + ')' });
    tsLog('🧩 WASM: ' + m.streams.map(function (x) { return x.codec + (x.channels ? ' ' + x.channels + 'ch' : ''); }).join(', ') + ' → ' + mime +
      (m.dv || (m.hdr && m.hdr !== 'SDR') ? ' · ' + describe() : '') +
      ' · запрос до ' + Math.round((m.chunkMax || 0) / 1048576) + ' МБ');
    if (!mimesOk && location.search.indexOf('wasm=dump') === -1) {
      var vOnly = typeOk('video/mp4; codecs="' + m.vCodec + '"');
      var aOnly = m.aCodec ? typeOk('audio/mp4; codecs="' + m.aCodec + '"') : true;
      console.warn('🧩 WASM: MSE не берёт ' + mime + ' — видео отдельно: ' + (vOnly ? 'да' : 'нет') + (m.aCodec ? ', звук отдельно: ' + (aOnly ? 'да' : 'нет') : ''));
      // AC3 (Tizen): связку в одном буфере ТВ не берёт, а звук отдельно
      // берёт — тот же файл раздельными буферами (видео не H.264, и
      // splitWanted не угадал)
      if (vOnly && aOnly && retrySplit(m)) return;
      // ПК: связку с этим видео MSE не берёт для FLAC/Opus — следующий кодек
      if (vOnly && audioFallback(m, 'связку ' + mime + ' MSE не берёт', 'MSE не берёт с ' + m.vCodec.split('.')[0])) return;
      // Звук шёл как есть (VIDAA, ПК) или в AC3 (Tizen), а связку не берёт —
      // тот же файл с перекодированием звука, без ошибки и с того же места
      if (vOnly && dropNative(m.aCodec, function (f) { f.vCodecSeen = m.vCodec; restartWorker(f); })) return;
      if (vOnly && (/^(ac-3|ec-3)$/.test(m.aCodec || '') || copiedAudio()) && !s.nativeOff) {
        console.warn('🧩 WASM: звук ' + m.aCodec + ' не в связке с видео — перекодирую');
        restartWorker({ nativeOff: true, forceSplit: false, nativeCodec: m.aCodec, vCodecSeen: m.vCodec });
        return;
      }
      // ПК без HEVC: почему не перекодировали в H.264 (больше 1080p, нет WebCodecs)
      var xcWhy = s.xcodeWhy || (pcMode() && /^(hvc1|hev1|dvh1)\./.test(m.vCodec || '') && typeof window.VideoEncoder !== 'function' ? 'браузер без WebCodecs' : '');
      fail('video', vOnly ? 'Браузер не поддерживает связку видео и звука ' + m.vCodec + ' + ' + m.aCodec
        : 'Браузер не поддерживает видео ' + m.vCodec + (m.dv ? ' (Dolby Vision P' + m.dv.profile + ')' : m.hdr && m.hdr !== 'SDR' ? ' (HDR ' + m.hdr + ')' : '') +
          (xcWhy ? '; перекодировать HEVC в H.264 в браузере нельзя: ' + xcWhy : ''));
      return;
    }
    s.aCodecCur = m.aCodec || '';
    createSubTracks(m.streams);
    if (s.opts.onInfo) s.opts.onInfo(m);
    // ?wasm=dump — отладка: fMP4 не в MSE, а в WasmPlayback.dump() (ffprobe на ПК)
    if (location.search.indexOf('wasm=dump') !== -1) { s.dump = []; tsLog('🧩 WASM: дамп вместо MSE, ' + mime); return; }
    var MS = mediaSourceCtor(), st = s;
    var ms;
    try { ms = new MS(); } catch (e) { fail('video', 'MediaSource: ' + e.message, true); return; }
    s.ms = ms;
    s.sourceAt = Date.now();
    // ManagedMediaSource (iPhone) не откроется, пока у <video> разрешён
    // AirPlay, — второго источника для AirPlay у нас нет
    if (managed() && !s.video.disableRemotePlayback) { s.video.disableRemotePlayback = true; s.remoteOff = true; }
    s.objectUrl = URL.createObjectURL(ms);
    ms.addEventListener('sourceopen', function () {
      if (s !== st || st.ms !== ms) return;
      var tracks = m.split ? ['v', 'a'] : [''];
      try {
        if (m.duration > 0) ms.duration = m.duration;
        for (var i = 0; i < mimes.length; i++) st.bufs.push({ track: tracks[i], sb: ms.addSourceBuffer(mimes[i]), q: [], t0: 0 });
      } catch (e) {
        // буфер под dvh1 не открылся; у hvc1 строка без DV та же — дело в звуке
        if (/^dvh1\./.test(m.vCodec) && dropDv('addSourceBuffer: ' + e.message)) return;
        if (retrySplit(m)) return;
        if (!m.split && audioFallback(m, 'addSourceBuffer: ' + e.message, 'MSE не открыл буфер: ' + e.message)) return;
        // Раздельно с AC3 не взял — последний шанс: AAC 2.0 в одном буфере.
        // VIDAA: Dolby как есть — isTypeSupported сказал «да», а буфер не
        // открылся (как U06 со связкой) — тоже в AAC 2.0
        if (!m.split && st === s && dropNative(m.aCodec, function (f) { f.vCodecSeen = m.vCodec; restartWorker(f); })) return;
        if ((m.split || /^(ac-3|ec-3)$/.test(m.aCodec || '') || copiedAudio()) && !st.nativeOff) {
          console.warn('🧩 WASM: ' + (m.split ? 'раздельные буферы' : 'буфер ' + m.aCodec) + ' — ' + e.message + ', перекодирую звук');
          restartWorker({ nativeOff: true, forceSplit: false, splitFailed: e.message, nativeCodec: m.aCodec, vCodecSeen: m.vCodec });
          return;
        }
        fail('video', 'MediaSource: ' + e.message, true); return;
      }
      note({ stage: 'MediaSource открыт' + (m.split ? ' (видео и звук раздельно)' : '') });
      st.bufs.forEach(function (bf) {
        bf.sb.mode = 'segments';
        // воркер сдвигает все метки на +offset (fMP4 не любит отрицательные DTS)
        bf.sb.timestampOffset = -(m.offset || 0);
        bf.sb.addEventListener('updateend', function () {
          if (s !== st || st.ms !== ms) return;
          if (bf.t0) { st.mse.ms += performance.now() - bf.t0; st.mse.n++; bf.t0 = 0; }
          pump();
          if (s === st && st.ms === ms) jumpStartGap();
        });
        bf.sb.addEventListener('error', function () {
          if (s === st && st.ms === ms) fail('video', 'MediaSource отклонил фрагмент', true);
        });
      });
      pump();
    });
    s.video.src = s.objectUrl;
  }

  // ---------- MediaSource ----------

  /** Данные воркера — в очередь своего буфера (раздельный выход: track 'v' / 'a') */
  function route() {
    if (!s.bufs.length) return;
    while (s.pendingData.length) {
      var m = s.pendingData.shift(), bf = s.bufs[0];
      for (var i = 0; i < s.bufs.length; i++) if (s.bufs[i].track === (m.track || '')) bf = s.bufs[i];
      bf.q.push(m.bytes);
    }
  }

  function queued() {
    var n = s.pendingData.length;
    for (var i = 0; i < s.bufs.length; i++) n += s.bufs[i].q.length;
    return n;
  }

  var QUOTA_RETRY_MS = 500;
  var QUOTA_TIMEOUT_MS = 8000;

  function setBackpressure(paused) {
    if (s.backpressure === paused) return;
    s.backpressure = paused;
    s.worker.postMessage({ type: 'buffer', paused: paused });
  }

  function makeSpace(bf, time) {
    var now = Date.now();
    var q = bf.quota || (bf.quota = { since: now, removed: Object.create(null) });
    setBackpressure(true);
    bf.t0 = 0;
    q.retryAt = now + QUOTA_RETRY_MS;
    var b = bf.sb.buffered, cutoff = time - 3;
    for (var i = 0; i < b.length; i++) {
      var start = b.start(i), end = Math.min(b.end(i), cutoff);
      if (end <= start || end <= q.removed[start]) continue;
      bf.sb.remove(start, end);
      q.removed[start] = end;
      q.retryAt = 0;   // updateend сообщит, когда удаление закончится
      break;
    }
  }

  function pump() {
    if (!s || !s.bufs.length) return;
    route();
    if (s.needClear) {
      // после перемотки: сначала убрать старое, потом добавлять новое — во
      // всех буферах сразу, иначе в один уйдёт новое, пока другой занят
      if (s.bufs.some(function (bf) { return bf.sb.updating; })) return;
      s.needClear = false;
      s.bufs.forEach(function (bf) {
        try { bf.sb.abort(); } catch (e) { }
        bf.sb.timestampOffset = -(s.info.offset || 0);
        if (bf.sb.buffered.length) bf.sb.remove(0, Infinity);
      });
      if (s.bufs.some(function (bf) { return bf.sb.updating; })) return;
    }
    if (s.pendingType) {
      if (s.bufs.some(function (bf) { return bf.sb.updating; })) return;
      var codec = s.pendingType;
      s.pendingType = '';
      try {
        s.bufs.forEach(function (bf) {
          if (bf.track === 'v') return;
          bf.sb.changeType(bf.track === 'a' ? 'audio/mp4; codecs="' + codec + '"' : 'video/mp4; codecs="' + s.info.vCodec + ',' + codec + '"');
        });
        s.aCodecCur = codec;
      } catch (e) {
        console.warn('🧩 WASM: changeType — ' + e.message + ' — плеер заново с того же места');
        s.startTime = s.video.currentTime; s.startPending = true; s.resumePlay = !s.video.paused;
        restartWorker({});
        return;
      }
    }
    var t = s.video.currentTime;
    var bps = s.info.duration ? s.info.size / s.info.duration : 1e6;
    var keep = Math.max(3, Math.min(20, (managed() || lowMem() ? BEHIND_BYTES / 2 : BEHIND_BYTES) / bps));
    var idle = true;
    for (var i = 0; i < s.bufs.length; i++) {
      var bf = s.bufs[i], sb = bf.sb;
      if (sb.updating) { idle = false; continue; }
      var b = sb.buffered;
      if (!bf.quota && b.length && t - b.start(0) > keep * 2) { sb.remove(b.start(0), Math.min(t - keep, b.end(0))); idle = false; continue; }
      if (!bf.q.length) continue;
      idle = false;
      if (bf.quota) {
        var now = Date.now();
        if (s.played && s.video.paused) { bf.quota.since = now; continue; }
        if (now - bf.quota.since >= QUOTA_TIMEOUT_MS) { fail('video', 'MediaSource не освободил место в буфере', true); return; }
        if (now < bf.quota.retryAt) continue;
      }
      var chunk = bf.q.shift();
      try {
        bf.t0 = performance.now(); sb.appendBuffer(chunk);
        // appendBuffer уже скопировал данные — буфер обратно в пул воркера
        if (lowMem()) s.worker.postMessage({ type: 'recycle', buf: chunk.buffer }, [chunk.buffer]);
        if (bf.quota) {
          bf.quota = null;
          setBackpressure(s.bufs.some(function (buf) { return !!buf.quota; }));
        }
        s.appended += chunk.byteLength;
        if (!s.firstAppendAt) { s.firstAppendAt = Date.now(); note({ stage: 'фрагменты идут в <video>' }); }
      }
      catch (e) {
        if (e.name === 'QuotaExceededError') {
          bf.q.unshift(chunk);
          try { makeSpace(bf, t); } catch (x) { fail('video', 'MediaSource.remove: ' + x.message, true); return; }
        } else { fail('video', 'appendBuffer: ' + e.message, true); return; }
      }
    }
    if (idle && s.ended && s.ms.readyState === 'open') { try { s.ms.endOfStream(); } catch (e) { } }
  }

  // ---------- поток собран, а показа нет ----------
  //
  // На VIDAA HDR/Dolby Vision через MSE висел на «Буферизации», а потом
  // выпадал с общим «выберите другую раздачу» — по нему не понять, где стоит.
  // Если фрагменты в <video> ушли (впереди больше 2 с или 20+ МБ), а кадров
  // нет STALL_MS — говорим прямо: декодер устройства этот поток не показывает
  var STALL_MS = 25000;

  function describe() {
    var i = s.info || {};
    var d = (i.vCodec || '?') + (i.aCodec ? ' + ' + i.aCodec : '');
    if (i.dv) d += ', Dolby Vision P' + i.dv.profile + '.' + i.dv.compat + (i.dv.kept ? '' : ' как HDR10');
    else if (i.hdr && i.hdr !== 'SDR') d += ', HDR ' + i.hdr;
    return d;
  }

  function checkStall() {
    if (s.sourceAt && !s.bufs.length && s.pendingData.length && Date.now() - s.sourceAt >= STALL_MS) {
      fail('stall', 'MediaSource не открылся', true); return;
    }
    if (!s.info || s.played || !s.firstAppendAt || s.video.readyState >= 3) return;
    if (Date.now() - s.firstAppendAt < STALL_MS) return;
    if (aheadSeconds() < 2 && s.appended < 20e6) return;   // данных ещё нет — это сеть, не декодер
    var v = s.video;
    console.warn('🧩 WASM: показ не начался за ' + (STALL_MS / 1000) + ' с: readyState ' + v.readyState + ', networkState ' + v.networkState +
      ', буфер ' + bufferedText() + ', передано ' + Math.round(s.appended / 1048576) + ' МБ, ' + describe());
    var hdr = s.info.dv || (s.info.hdr && s.info.hdr !== 'SDR');
    fail('stall', 'Устройство приняло поток, но не показывает его (' + describe() + ')' +
      (hdr ? '. Похоже, HDR через браузер этот телевизор не воспроизводит' : ''), true);
  }

  // ---------- дыра в буфере под плеером ----------
  //
  // ManagedMediaSource (iPhone) может сам выбросить собранное впереди, когда
  // системе не хватает памяти, а воркер думает, что запас набран, и спит —
  // видео встало бы навсегда. Плеер стоит GAP_MS там, где буфера нет, хотя не
  // перематывается и не на паузе, — собираем заново с этого места
  var GAP_MS = 3000;

  function recoverGap() {
    var v = s.video;
    // Воркер уже отдал данные дальше этого места, а в буфере их нет — их
    // выбросили. Просто медленная сеть (воркер ещё не дошёл) — не дыра
    if (!s.info || !s.played || v.paused || v.seeking || v.ended || v.readyState >= 3 || inBuffer(v.currentTime) ||
      queued() || !(s.outT > v.currentTime + 2)) { s.gapSince = 0; return; }
    if (!s.gapSince) { s.gapSince = Date.now(); return; }
    if (Date.now() - s.gapSince < GAP_MS) return;
    s.gapSince = 0;
    console.warn('🧩 WASM: под плеером нет данных (' + v.currentTime.toFixed(1) + ' c, буфер ' + bufferedText() + ') — собираю заново');
    restart({ type: 'seek' }, v.currentTime);
  }

  function bufferedText() {
    var b = s.video.buffered, out = [];
    for (var i = 0; i < b.length; i++) out.push(b.start(i).toFixed(1) + '–' + b.end(i).toFixed(1));
    return out.join(', ') || 'пуст';
  }

  // Перехватываем ошибку раньше общего обработчика прямого файла в player.js.
  function onVideoError(event) {
    var e = s.video.error;
    if (!e) return;
    event.stopImmediatePropagation();
    var detail = 'код ' + e.code + (e.message ? ' — ' + e.message : '');
    note({ videoError: detail, end: snapshot(s) });
    fail('video', 'Ошибка <video>: ' + detail + ', ' + describe(), true);
  }

  function inBuffer(t) {
    var b = s.video.buffered;
    for (var i = 0; i < b.length; i++) if (t >= b.start(i) && t < b.end(i) - 0.3) return true;
    return false;
  }

  // Время в файле может начинаться не с нуля — небольшую дыру перед буфером
  // перепрыгиваем, иначе <video> ждёт данных, которых не будет
  function jumpStartGap() {
    var v = s.video, b = v.buffered;
    if (!b.length || v.seeking) return;
    var t = v.currentTime;
    for (var i = 0; i < b.length; i++) {
      if (t >= b.start(i) && t < b.end(i)) return;
      if (b.start(i) > t && b.start(i) - t < 10) { s.selfSeek = true; v.currentTime = b.start(i) + 0.01; return; }
    }
  }

  // Старт с таймкода: воркер начал с нужного места, ставим туда и <video>
  function onLoadedMetadata() {
    if (s.startTime > 0 && s.video.currentTime < s.startTime - 1) {
      s.selfSeek = true;
      s.video.currentTime = s.startTime;
    }
    s.startPending = false;
    // перезапуск на ходу (смена дорожки без changeType) — играло, играем дальше
    if (s.resumePlay) { s.resumePlay = false; var pp = s.video.play(); if (pp && pp.catch) pp.catch(function () { }); }
  }

  // Перемотка за пределы собранного — воркер начинает с нового места
  function onSeeking() {
    if (s.selfSeek) { s.selfSeek = false; return; }
    if (!s.info || inBuffer(s.video.currentTime)) return;
    restart({ type: 'seek' }, s.video.currentTime);
  }

  function restart(msg, time) {
    s.gen++;
    s.pendingData = []; s.bufs.forEach(function (bf) { bf.q = []; bf.quota = null; }); s.ended = false; s.outT = 0;
    msg.time = time; msg.gen = s.gen;
    s.worker.postMessage(msg);
    setBackpressure(false);
    s.needClear = true;
    pump();
  }

  /**
   * Сменить аудиодорожку (номер по порядку в файле). Через перемотку на то же
   * место: если стереть буфер под играющим видео без seek, звуковой рендерер
   * Chrome не сбрасывается, и звук с каждой сменой отстаёт ещё на 15–25 мс
   */
  function switchAudio(index) {
    if (!s || !s.worker) return false;
    var t = s.video.currentTime;
    s.opts.audio = index;   // перезапуск плеера целиком (audioCodecChange) — с этой дорожкой
    if (s.dtsToAc3) { restartAtPosition({ forceSplit: false }); return true; }
    restart({ type: 'audio', index: index }, t);
    s.selfSeek = true;
    s.video.currentTime = t;
    return true;
  }

  /**
   * «Стерео 2.0» плагина Lampa (opts.stereo): включить или выключить на ходу.
   * Кодек звука может смениться (AC3 5.1 как есть → AC3 2.0, AAC → FLAC) —
   * воркер заново с того же места, как смена дорожки на VIDAA
   */
  function setStereo(value) {
    if (!s || !s.worker) return false;
    if (!!s.opts.stereo === !!value) return true;
    s.opts.stereo = !!value;
    restartAtPosition({ forceSplit: false });
    return true;
  }

  // ---------- фризы картинки ----------
  //
  // На Tizen 5.0 картинка замирала на секунду при буфере 20+ с — данных
  // хватало, похоже на нехватку процессора. Ловим: идёт воспроизведение,
  // впереди есть буфер, а за тик (TICK_MS) не прибавилось ни времени, ни
  // кадров. Когда пошло снова — запись в журнал «Диагностики» с долей времени
  // фриза, которую работал воркер (stats.workMs): совпадают фризы с его
  // работой — дело в процессоре
  var FREEZE_MS = 700;

  function frameCount(v) {
    try { if (v.getVideoPlaybackQuality) return v.getVideoPlaybackQuality().totalVideoFrames; } catch (e) { }
    return v.webkitDecodedFrameCount || 0;
  }

  function watchFreeze() {
    var v = s.video, now = Date.now(), frames = frameCount(v), fz = s.fz;
    var playing = s.played && !v.paused && !v.seeking && !v.ended && v.readyState >= 3 && aheadSeconds() > 1;
    var moved = !fz || (v.currentTime - fz.t > 0.05 && (!frames || frames !== fz.frames));   // стоит время или кадры
    if (playing && !moved && fz.since && now - fz.since >= 12000 && retryTvPlayback('показ замер при заполненном буфере')) return;
    if (fz && fz.since && (moved || !playing)) {
      var ms = now - fz.since;
      if (ms >= FREEZE_MS && playing) {
        var busy = Math.max(0, Math.min(ms, (s.workMs || 0) - fz.work0));
        s.freezes = s.freezes || { n: 0, ms: 0, busy: 0 };
        s.freezes.n++; s.freezes.ms += ms; s.freezes.busy += busy;
        var text = 'фриз ' + (ms / 1000).toFixed(1) + ' с, воркер работал ' + pct(busy / ms);
        console.warn('🧩 WASM: ' + text + ', впереди ' + Math.round(aheadSeconds()) + ' с');
        if (window.PlayerDiag && PlayerDiag.event) PlayerDiag.event(text);
      }
    }
    if (!playing || moved) s.fz = { t: v.currentTime, frames: frames, at: now, work: s.workMs || 0, since: 0, work0: 0 };
    else if (!fz.since) { fz.since = fz.at; fz.work0 = fz.work; }
  }

  // ---------- замеры: где теряется время ----------
  //
  // Окно замеров от воркера (за ~2 с) + время appendBuffer в MSE. Сводка —
  // в консоль раз в 5 с и строкой в «Диагностику» плеера (player-diag.js):
  // сеть (скорость TorrServer → браузер и доля простоя разбора в ожидании
  // данных), обработка (во сколько раз быстрее реального времени собирается
  // поток и что ест процессор), плеер (MSE, запас впереди).
  var PERF_LOG_MS = 5000;

  function pct(x) { return Math.round(Math.max(0, Math.min(1, x || 0)) * 100) + ' %'; }

  function aheadSeconds() {
    var v = s.video, b = v.buffered, t = v.currentTime;
    for (var i = 0; i < b.length; i++) if (t >= b.start(i) - 0.3 && t < b.end(i)) return b.end(i) - t;
    return 0;
  }

  function onPerf(w, fast) {
    // паузы ровного темпа (paceMs) — не работа: «итого» показывает, сколько воркер может
    var active = w.wallMs - w.sleepMs - (w.paceMs || 0);
    var pcmMs = w.pcmMs || 0;
    var cpu = w.readMs + w.decMs + pcmMs + w.encMs + w.muxMs;
    var net = w.netBusyMs > 50 ? w.netBytes * 8 / w.netBusyMs / 1000 : null;   // Мбит/с
    var need = s.info && s.info.duration ? s.info.size * 8 / s.info.duration / 1e6 : null;
    var mseN = s.mse.n - s.msePrev.n, mseMs = s.mse.ms - s.msePrev.ms;
    s.msePrev = { ms: s.mse.ms, n: s.mse.n };
    var parts = [];
    // «2 запроса» — настройка «Читать файл двумя запросами» (сравнить «сеть» с ней и без)
    var netName = 'сеть' + (s.info && s.info.parallel ? ' в 2 запроса' : '');
    parts.push((w.netBytes < 65536 ? netName + ' простаивает' : netName + ' ' + (net !== null ? net.toFixed(1) + ' Мбит/с' : '—')) + (need ? ' (файлу нужно ' + need.toFixed(1) + ')' : '') +
      ', разбор ждал данных ' + pct(active > 0 ? w.waitMs / active : 0));
    if (cpu > 50 && w.mediaSec > 0) {
      parts.push('обработка ×' + (w.mediaSec / (cpu / 1000)).toFixed(1) + ' (разбор ' + pct(w.readMs / cpu) +
        ', декодер звука ' + pct(w.decMs / cpu) + (pcmMs ? ', PCM ' + pct(pcmMs / cpu) : '') +
        ', кодер ' + ({ 'ac-3': 'AC3', flac: 'FLAC', opus: 'Opus' }[s.aCodecCur || (s.info && s.info.aCodec)] || 'AAC') + ' ' + pct(w.encMs / cpu) + ', MP4 ' + pct(w.muxMs / cpu) + ')');
    }
    if (active > 200 && w.mediaSec > 0) parts.push('итого ×' + (w.mediaSec / (active / 1000)).toFixed(1));
    var xc = s.xcPerf;
    if (xc) {
      var xcPrev = s.xcPrev || { frames: 0 };
      s.xcPrev = xc;
      if (w.wallMs > 0) parts.push('HEVC → H.264 ' + Math.round((xc.frames - xcPrev.frames) / (w.wallMs / 1000)) + ' кадров/с (' + xc.workers + ' потока)');
    }
    if (mseN) parts.push('MSE ' + Math.round(mseMs / mseN) + ' мс/фрагмент');
    parts.push('впереди ' + Math.round(aheadSeconds()) + ' с');
    if (w.sleepMs > 0) parts.push('воркер спал ' + pct(w.sleepMs / w.wallMs));
    if (w.paceMs > 0) parts.push('ровный темп: паузы ' + pct(w.paceMs / w.wallMs));
    if (s.freezes) parts.push('фризов ' + s.freezes.n + ' (воркер в них работал ' + pct(s.freezes.busy / s.freezes.ms) + ')');
    if (!fast) parts.push('совместимая сборка');
    s.perfLine = parts.join(' · ');

    // Вывод: кто тормозит
    var v;
    // HEVC → H.264: главный воркер спит, пока декодеры заняты, — это не «запас набран»
    if (xc && aheadSeconds() < 3) v = 'узкое место — перекодирование HEVC → H.264: процессор не успевает за видео';
    else if (w.sleepMs / w.wallMs > 0.5) v = 'запас набран — воркер ждёт, пока плеер его проиграет';
    else if ((w.sleepMs + (w.paceMs || 0)) / w.wallMs > 0.4) v = 'запас набран — воркер собирает ровно, с паузами';
    else if (active > 0 && w.waitMs / active > 0.4) v = 'узкое место — сеть / TorrServer: данные приходят медленнее, чем разбираются';
    else if (cpu > 50 && w.mediaSec > 0 && w.mediaSec / (cpu / 1000) < 1.5) v = 'узкое место — процессор: WASM едва успевает за видео';
    else if (mseN && mseMs / mseN > 300) v = 'узкое место — плеер: MSE долго принимает фрагменты';
    else v = 'поток собирается быстрее, чем играет';
    s.perfVerdict = v;

    var now = Date.now();
    if (now - s.perfLogAt >= PERF_LOG_MS) {
      s.perfLogAt = now;
      tsLog('🧩 WASM: ' + s.perfLine + ' → ' + v);
    }
  }

  /**
   * Память воркера в «WASM, последний запуск»: после вылета на ТВ «нехватка
   * памяти» по ней видно, росла ли куча libav и сколько минут шёл фильм.
   * В localStorage — раз в минуту (вылет страницу не спрашивает)
   */
  function noteMem(m) {
    if (!m.heapMB) return;
    var now = Date.now();
    if (!s.memSince) s.memSince = now;
    var text = 'куча WASM ' + m.heapMB + ' МБ' + (m.heapGrows ? ' (росла ' + m.heapGrows + ' раз)' : '') +
      ', ' + Math.round((now - s.memSince) / 60000) + ' мин' + (lowMem() ? ', экономия памяти' : '');
    var save = !s.memSavedAt || now - s.memSavedAt >= 60000;
    if (save) s.memSavedAt = now;
    note({ mem: text }, save);
  }

  // ---------- субтитры ----------
  //
  // На каждую дорожку субтитров файла — <track> в порядке потоков: тогда
  // список совпадает с ffprobe/CUB по номеру, и подписи, сохранённый выбор и
  // включение работают как у прямого файла (refreshNativeSubtitles).
  // <track>, а не addTextTrack: его можно убрать при смене серии.
  // Реплики браузер стирает, когда дорожку впервые включают (она «грузится»),
  // поэтому храним их у себя и переносим в дорожку по событию load.
  // Картинки (PGS, VobSub) — пустые дорожки: их воркер не разбирает.

  function createSubTracks(list) {
    for (var i = 0; i < list.length; i++) {
      var x = list[i];
      if (x.type !== 'subtitle') continue;
      var el = document.createElement('track');
      el.kind = 'subtitles';
      el.label = 'Субтитры ' + (Object.keys(s.subs).length + 1) + (x.text ? '' : ' (' + x.codec + ')');
      // язык из тега файла — по нему player.js сопоставляет подписи (alignProbeStreams)
      if (x.lang && x.lang !== 'und') el.srclang = x.lang;
      el.src = 'data:text/vtt,WEBVTT%0A';
      var sub = { el: el, cues: [], seen: {}, loaded: false };
      el.addEventListener('load', flushCues.bind(null, sub));
      s.subs[x.index] = sub;
      s.video.appendChild(el);
    }
  }

  function flushCues(sub) {
    sub.loaded = true;
    for (var i = 0; i < sub.cues.length; i++) {
      try { sub.el.track.addCue(sub.cues[i]); } catch (e) { }
    }
  }

  function addCues(cues) {
    for (var i = 0; i < cues.length; i++) {
      var c = cues[i], sub = s.subs[c.s];
      if (!sub) continue;
      // после перемоток воркер читает те же места ещё раз
      var key = c.a.toFixed(3) + '|' + c.t;
      if (sub.seen[key]) continue;
      sub.seen[key] = 1;
      var cue;
      try { cue = new VTTCue(c.a, c.b, c.t); } catch (e) { continue; }
      sub.cues.push(cue);
      if (sub.loaded) { try { sub.el.track.addCue(cue); } catch (e) { } }
    }
  }

  // ---------- превью кадров над полосой перемотки ----------
  //
  // Как в Android-клиенте (SeekPreview.kt): пока листают полосу — ключевой
  // кадр не позже точки ползунка в окне над ним. Кадр достаёт второй
  // экземпляр воркера (thumb-open / thumb: свой libav, демуксер и короткие
  // Range-запросы — показ фильма не трогает), картинку декодирует WebCodecs.
  // Второго <video> нет: на ТВ он мог бы отнять аппаратный декодер у фильма.
  // На ТВ и декодер WebCodecs — только программный (prefer-software); где
  // WebCodecs нет (Chrome до 94: VIDAA ниже 9.5, Tizen до 7) — превью нет.
  // Запрос всегда один, следующим идёт последняя точка ползунка; кэш — по
  // 5-секундным отрезкам; 3 сбоя подряд — для этого файла выключено.
  // Настройка «Кадры при перемотке» (app.js: setupSeekThumbsSetting);
  // ?wasm=nothumbs — отладка
  var THUMB_SLOT = 5, THUMB_W = 384, THUMB_MAX_H = 216, THUMB_FAILS = 3, THUMB_CACHE = 60, THUMB_TIMEOUT = 15000;
  var thumbEl = null;

  /** Умеет ли браузер превью: WebCodecs и ImageBitmap из VideoFrame (Chrome 94+) */
  function thumbsCan() {
    return typeof window.VideoDecoder === 'function' && typeof window.EncodedVideoChunk === 'function' &&
      typeof window.createImageBitmap === 'function';
  }

  function thumbsWanted() {
    if (location.search.indexOf('wasm=nothumbs') !== -1) return false;
    try { if (localStorage.getItem('wasmSeekThumbs') === 'false') return false; } catch (e) { }
    return thumbsCan();
  }

  function thumbBox() {
    if (thumbEl && thumbEl.parentNode) return thumbEl;
    var host = document.getElementById('player-screen');
    if (!host) return null;
    thumbEl = document.createElement('div');
    thumbEl.className = 'seek-thumb';
    thumbEl.innerHTML = '<canvas class="seek-thumb-img" width="' + THUMB_W + '" height="' + THUMB_MAX_H + '"></canvas><div class="seek-thumb-time"></div>';
    host.appendChild(thumbEl);
    return thumbEl;
  }

  function thumbsStart(st) {
    var th = st.thumbs = { worker: null, ready: false, off: false, fails: 0, cache: {}, order: [], busy: null, next: null,
      slot: -1, id: 0, decoder: null, cfg: null, onFrame: null, shown: false, drawn: false };
    try { th.worker = createWorker(st.usedBlob); }
    catch (e) { thumbsOff(st, 'воркер: ' + e.message); return; }
    th.worker.onmessage = function (ev) { if (s === st && st.thumbs === th) thumbMsg(st, th, ev.data); };
    th.worker.onerror = function (e) { if (s === st && st.thumbs === th) thumbsOff(st, 'ошибка воркера ' + (e && e.message || '')); };
    th.worker.postMessage({ type: 'thumb-open', url: st.url, base: assetBase(), auth: torrServerAuth(),
      size: (st.info && st.info.size) || (st.opts.size > 0 ? st.opts.size : 0),
      mvp: location.search.indexOf('wasm=mvp') !== -1, debug: typeof TS_DEBUG !== 'undefined' && TS_DEBUG });
  }

  function thumbMsg(st, th, m) {
    if (m.type === 'thumb-ready') {
      if (!m.ok) { thumbsOff(st, m.msg); return; }
      var cfg = { codec: m.codec };
      if (m.w > 0 && m.h > 0) { cfg.codedWidth = m.w; cfg.codedHeight = m.h; }
      if (m.desc) cfg.description = m.desc;
      // ТВ: только программный декодер — аппаратный остаётся фильму
      if (!pcMode()) cfg.hardwareAcceleration = 'prefer-software';
      VideoDecoder.isConfigSupported(cfg).then(function (r) {
        if (st.thumbs !== th || th.off) return;
        if (!r || !r.supported) { thumbsOff(st, 'WebCodecs не декодирует ' + m.codec + (cfg.hardwareAcceleration ? ' программно' : '')); return; }
        th.cfg = cfg; th.ready = true;
        tsLog('🧩 WASM: превью кадров — ' + m.codec + ', воркер готов за ' + m.ms + ' мс');
        thumbPump(st, th);
      }, function (e) { if (st.thumbs === th) thumbsOff(st, 'WebCodecs: ' + (e && e.message || e)); });
    }
    else if (m.type === 'thumb') thumbDecode(st, th, m);
    else if (m.type === 'thumb-fail') {
      if (!th.busy || th.busy.id !== m.id) return;   // опоздал после тайм-аута
      clearTimeout(th.busy.timer); th.busy = null;
      thumbFailed(st, th, m.msg);
      thumbPump(st, th);
    }
    else if (m.type === 'log') tsLog('🧩 WASM превью: ' + m.msg);
    else if (m.type === 'error') thumbsOff(st, m.msg);
  }

  /** Следующий запрос — последняя точка ползунка, если её кадра ещё нет */
  function thumbPump(st, th) {
    if (!th.ready || th.off || th.busy || !th.next) return;
    var req = th.next; th.next = null;
    if (th.cache[req.slot]) { if (th.slot === req.slot) thumbDraw(th, req.slot); return; }
    req.id = ++th.id;
    th.busy = req;
    req.timer = setTimeout(function () {
      if (th.busy !== req) return;
      th.busy = null;
      thumbFailed(st, th, 'нет ответа ' + THUMB_TIMEOUT / 1000 + ' с');
      thumbPump(st, th);
    }, THUMB_TIMEOUT);
    th.worker.postMessage({ type: 'thumb', time: req.time, id: req.id });
  }

  function thumbDecode(st, th, m) {
    var req = th.busy;
    if (!req || req.id !== m.id) return;   // опоздал после тайм-аута
    var finished = false, got = null;
    function done(bmp, err) {
      if (finished) { if (bmp) bmp.close(); return; }
      finished = true;
      if (st.thumbs !== th || th.off) { if (bmp) bmp.close(); return; }
      clearTimeout(req.timer); th.busy = null;
      if (!bmp) thumbFailed(st, th, err);
      else {
        th.fails = 0;
        thumbStore(th, req.slot, bmp);
        if (th.slot === req.slot && th.shown) thumbDraw(th, req.slot);
      }
      thumbPump(st, th);
    }
    try {
      if (!th.decoder || th.decoder.state === 'closed') {
        th.decErr = '';
        th.decoder = new VideoDecoder({
          output: function (f) { var cb = th.onFrame; th.onFrame = null; if (cb) cb(f); else f.close(); },
          error: function (e) { th.decErr = String(e && e.message || e); }
        });
        th.decoder.configure(th.cfg);
      }
      th.onFrame = function (f) { got = f; };
      th.decoder.decode(new EncodedVideoChunk({ type: 'key', timestamp: Math.round(m.t * 1e6), data: m.data }));
      th.decoder.flush().then(function () {
        th.onFrame = null;
        if (!got) { done(null, 'декодер не отдал кадр'); return; }
        var fw = got.displayWidth || got.codedWidth, fh = got.displayHeight || got.codedHeight;
        var w = THUMB_W, h = Math.round(w * fh / fw);
        if (h > THUMB_MAX_H) { h = THUMB_MAX_H; w = Math.round(h * fw / fh); }
        var frame = got; got = null;
        return createImageBitmap(frame, { resizeWidth: w, resizeHeight: h, resizeQuality: 'medium' })
          .then(function (b) { frame.close(); done(b); }, function (e) { frame.close(); done(null, 'кадр: ' + (e && e.message || e)); });
      }, function (e) {
        th.onFrame = null;
        if (got) { got.close(); got = null; }
        done(null, 'WebCodecs: ' + (th.decErr || (e && e.message) || e));
      });
    } catch (e) {
      th.onFrame = null;
      if (got) got.close();
      done(null, 'WebCodecs: ' + (e && e.message || e));
    }
  }

  function thumbStore(th, slot, bmp) {
    if (th.cache[slot]) th.cache[slot].close();
    else th.order.push(slot);
    th.cache[slot] = bmp;
    while (th.order.length > THUMB_CACHE) {
      var old = th.order.shift();
      if (th.cache[old]) { th.cache[old].close(); delete th.cache[old]; }
    }
  }

  function thumbDraw(th, slot) {
    var box = thumbBox(), bmp = th.cache[slot];
    if (!box || !bmp) return;
    var cv = box.firstChild;
    if (cv.width !== bmp.width || cv.height !== bmp.height) { cv.width = bmp.width; cv.height = bmp.height; }
    cv.getContext('2d').drawImage(bmp, 0, 0);
    box.classList.remove('loading');
    th.drawn = true;
    thumbPlace(box, th.time);
    box.classList.add('visible');
  }

  /** Окно — над точкой ползунка; панель плеера скрыта — по центру внизу */
  function thumbPlace(box, time) {
    var host = box.parentNode, slider = document.getElementById('seek-slider');
    var overlay = document.getElementById('player-overlay');
    var hr = host.getBoundingClientRect(), bw = box.offsetWidth;
    var sr = slider && overlay && overlay.classList.contains('active') ? slider.getBoundingClientRect() : null;
    var x, bottom;
    if (sr && sr.width > 0) {
      var max = parseFloat(slider.max) || 0;
      var frac = max > 0 ? Math.max(0, Math.min(1, time / max)) : 0;
      x = sr.left - hr.left + frac * sr.width - bw / 2;
      bottom = hr.bottom - sr.top + 12;
    } else {
      x = (hr.width - bw) / 2;
      bottom = hr.height * 0.12;
    }
    x = Math.max(8, Math.min(hr.width - bw - 8, x));
    box.style.left = Math.round(x) + 'px';
    box.style.bottom = Math.round(bottom) + 'px';
  }

  function thumbFailed(st, th, msg) {
    th.fails++;
    tsLog('🧩 WASM: превью кадра не вышло (' + th.fails + '/' + THUMB_FAILS + '): ' + msg);
    if (th.fails >= THUMB_FAILS) thumbsOff(st, THUMB_FAILS + ' сбоя подряд, последний: ' + msg);
  }

  function thumbsOff(st, why) {
    var th = st.thumbs;
    if (!th || th.off) return;
    th.off = true;
    tsLog('🧩 WASM: превью кадров для этого файла выключено — ' + why);
    if (s === st) note({ thumbs: 'выключено: ' + why }, false);
    thumbsFree(th);
    thumbHide();
  }

  function thumbsFree(th) {
    if (!th) return;
    if (th.busy) clearTimeout(th.busy.timer);
    th.busy = null; th.next = null; th.ready = false;
    try { if (th.worker) th.worker.terminate(); } catch (e) { }
    try { if (th.decoder && th.decoder.state !== 'closed') th.decoder.close(); } catch (e) { }
    th.worker = null; th.decoder = null;
    for (var k in th.cache) { try { th.cache[k].close(); } catch (e) { } }
    th.cache = {}; th.order = [];
  }

  /**
   * Листают полосу (control.js: showSeekOverlay — ползунок, пульт, ±10 с):
   * time — абсолютное время точки ползунка
   */
  function thumbAt(time) {
    var st = s;
    if (!st || !st.info || !isFinite(time)) return;
    if (!thumbsWanted()) { thumbHide(); return; }
    if (!st.thumbs) thumbsStart(st);
    var th = st.thumbs;
    if (!th || th.off) return;
    var slot = Math.floor(Math.max(0, time) / THUMB_SLOT);
    th.slot = slot; th.time = time; th.shown = true;
    var box = thumbBox();
    if (!box) return;
    box.lastChild.textContent = formatTime(time);
    if (th.cache[slot]) { thumbDraw(th, slot); return; }
    // кадра ещё нет: прежний — притушенным (если был), запрос — последней точкой
    box.classList.add('loading');
    if (th.drawn) { thumbPlace(box, time); box.classList.add('visible'); }
    th.next = { slot: slot, time: time };
    thumbPump(st, th);
  }

  /** Перемотка кончилась — окно прячется вместе с оверлеем перемотки */
  function thumbHide() {
    if (thumbEl) thumbEl.classList.remove('visible');
    if (s && s.thumbs) { s.thumbs.shown = false; s.thumbs.next = null; }
  }

  return {
    eligible: eligible,
    // превью кадров над полосой перемотки (control.js: show/hideSeekOverlay)
    thumbAt: thumbAt,
    thumbHide: thumbHide,
    thumbsCan: thumbsCan,
    ac3Available: ac3Available,
    ac3Wanted: ac3Wanted,
    available: available,
    // «Об устройстве» (app.js: renderDeviceInfo): почему не включится, что
    // умеет браузер и чем кончился последний запуск
    whyNot: whyNot,
    support: support,
    lastRunText: lastRunText,
    noteSkip: noteSkip,
    attach: attach,
    detach: detach,
    // открыта карточка (catalog.js, torrents.js) — воркер с libav.js заранее
    warm: warm,
    switchAudio: switchAudio,
    setStereo: setStereo,
    active: function () { return !!s; },
    // ?wasm=dump: собранный fMP4 одним массивом (раздельный выход — track 'v' / 'a')
    dump: function (track) {
      if (!s || !s.dump) return null;
      var list = s.dump.filter(function (m) { return !track || m.track === track; });
      var n = 0, i; for (i = 0; i < list.length; i++) n += list[i].bytes.length;
      var all = new Uint8Array(n), off = 0;
      for (i = 0; i < list.length; i++) { all.set(list[i].bytes, off); off += list[i].bytes.length; }
      return all;
    },
    // Строка для «Диагностики» плеера: замеры за последние ~2 с и вывод
    statsLine: function () {
      if (!s || !s.perfLine) return null;
      var extra = s.info && (s.info.dv || s.info.hdr !== 'SDR') ? ' · ' + describe() : '';
      var al = audioLine(s);
      return { line: (al ? 'звук ' + al + ' · ' : '') + s.perfLine + extra, verdict: s.perfVerdict };
    },
    // Отладка из консоли: WasmPlayback.report().then(console.log) — что
    // держит воркер (кучи WASM, кэш Range), запросы к TorrServer, позиция
    report: function () {
      return new Promise(function (resolve) {
        if (!s || !s.worker) { resolve(null); return; }
        var w = s.worker;
        var t = setTimeout(function () { resolve(null); }, 3000);
        w.addEventListener('message', function once(ev) {
          if (ev.data && ev.data.type === 'mem') { clearTimeout(t); w.removeEventListener('message', once); resolve(ev.data.mem); }
        });
        w.postMessage({ type: 'mem' });
      });
    }
  };
})();
