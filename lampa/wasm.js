// ==================== TorrStream WASM-звук для Lampa ====================
//
// Файл с TorrServer, звук которого устройство само не играет, разбирает
// WASM-воркер TorrStream (libav.js): видео как есть, звук — в то, что
// устройство умеет, всё собирается в fMP4 и уходит в MediaSource плеера Lampa.
// Когда включается — как в TorrStream (wasm-playback.js, player.js):
//  - браузер на ПК — звук AC3 / E-AC3 / DTS / TrueHD (Chrome их не играет);
//  - Tizen — DTS / TrueHD (Samsung с 2018 года их не декодирует), звук в
//    Dolby Digital с теми же каналами до 5.1; остальное играет плеер Lampa;
//  - webOS — так же, как Tizen, но с Dolby Vision, если телевизор его умеет;
//  - VIDAA, любая версия, — все файлы (файл пересобирается в fMP4);
//  - iPhone / iPad / Apple TV со встроенным плеером Lampa — все файлы (Safari
//    MKV не открывает);
//  - Android со встроенным плеером Lampa — как ПК; Orsay, NetCast — не вмешивается.
//
// Подключение в Lampa: Настройки → Расширения → Добавить плагин →
//   https://cash94.github.io/lampa/wasm.js
//
// Дорожки на Tizen и webOS: телевизор показывает не все (DTS, TrueHD webOS
// прячет) и без названий, поэтому список собираем по самому файлу — заголовок
// читает воркер (libav.js, тот же разбор, что у ffprobe). Дорожку, которую
// телевизор играет, переключает он сам; выбрали другую — фильм с того же места
// продолжается через WASM (toWasm). Субтитры-картинки (PGS, VobSub) воркер не
// разбирает: они есть в списке, только если их показывает сам телевизор.
//
// «Стерео 2.0» — пункт в «Настройках» плеера (localStorage, STEREO_KEY): звук,
// в котором больше двух каналов, играет WASM и сводит его в стерео, даже если
// устройство умеет его само. Только файлы TorrServer со встроенным плеером.
//
// Метка MSE рядом с разрешением — видео идёт через WASM (MediaSource).
//
// Как устроен: решение принимается до запуска плеера (событие Player
// 'create'): дорожки спрашиваем у TorrServer (/ffp/{hash}/{index}), на ТВ
// одновременно и у воркера — кто раньше; нет ответа — ffprobe из данных
// раздачи. Нужен WASM — свой <video> для этой
// ссылки через Lampa.PlayerVideo.registerTube (так же подключён YouTube в
// Lampa), иначе Lampa играет файл своим плеером, как без плагина. На ПК, если
// дорожки не узнать, — свой <video> напрямую и через 4 с показа проверка,
// декодирует ли браузер звук. Склейка с воркером — msx/js/wasm-playback.js
// TorrStream; глобальные функции TorrStream подставляем здесь.

(function () {
  'use strict';

  if (window.tsLampaWasm) return;
  window.tsLampaWasm = true;

  var BASE = 'https://cash94.github.io/msx/js/';
  var PROBE_TIMEOUT = 10000;
  // прямой показ без разбора (ПК): столько мс играет, а звук не декодируется — WASM
  var SILENCE_MS = 4000;
  // решение по файлу, дорожки которого не узнали, держим недолго
  var GUESS_TTL = 60000;
  // ТВ: сколько запуск ждёт дорожки; воркер потом дочитывает заголовок в фоне
  var DECIDE_TIMEOUT = 12000;
  var WASM_PROBE_TIMEOUT = 60000;
  // VIDAA OS, на которой Dolby Vision через MSE оставляем, если браузер его берёт
  var VIDAA_DV_MIN = 9.5;
  // настройка «Стерео 2.0» в localStorage
  var STEREO_KEY = 'ts_wasm_stereo';

  // звук, который браузер на ПК не играет
  var PC_AUDIO = /^(ac3|eac3|dts|dca|truehd|mlp)$/i;
  // звук, который Samsung / LG не декодируют (WASM_ONLY_AUDIO в player.js)
  var TV_AUDIO = /^(dts|dca|truehd|mlp)$/i;

  var rule = null;       // правило платформы (detectRule)
  var media = {};        // 'hash:index' → { from, audio: [...], subs: [...] } — дорожки файла
  var guesses = {};      // 'hash:index' → { d, till } — решение без дорожек
  var probing = {};      // 'hash:index' → [колбэки] — запрос дорожек уже идёт
  // только ТВ (rule.tv), до закрытия плеера
  var chosen = {};       // hash → номер аудиодорожки, которую выбрали (и для следующей серии)
  var forced = {};       // 'hash:index' → через WASM, хотя телевизор файл играет
  var broken = {};       // 'hash:index' → WASM с этим файлом не справился
  var startAt = null;    // { key, time } — откуда продолжить после смены плеера
  var view = null;       // что играет сейчас (onPlayerStart)

  function log(msg) { console.log('TorrStream WASM', msg); }

  function hasMse() {
    return (typeof window.MediaSource === 'function') || (typeof window.ManagedMediaSource === 'function');
  }

  function mseTakes(codec) {
    try { return (window.MediaSource || window.ManagedMediaSource).isTypeSupported('video/mp4; codecs="' + codec + '"'); } catch (e) { return false; }
  }

  /** Версия VIDAA OS: «U09.50» → 9.5; 0 — не узнали (как старый телевизор) */
  function vidaaVersion() {
    var os = '';
    try { if (typeof window.Hisense_GetOSVersion === 'function') os = String(window.Hisense_GetOSVersion() || ''); } catch (e) { }
    var m = os.match(/(\d+)\.(\d+)/);
    return m ? parseInt(m[1], 10) + parseFloat('0.' + m[2]) : 0;
  }

  function isVidaa() {
    return navigator.userAgent.toLowerCase().indexOf('vidaa') !== -1 || typeof window.Hisense_GetOSVersion === 'function';
  }

  /**
   * Что делать на этой платформе. audio — звук, ради которого включаем WASM;
   * always — WASM для всех файлов; watch — проверка звука при прямом показе;
   * players — значения «Плеер для торрентов» (player_torrent), при которых
   * играет плеер внутри Lampa; state — AppState для wasm-playback.js; tv —
   * файл обычно играет сам телевизор, а список дорожек дополняем мы
   */
  function detectRule() {
    if (!window.Lampa || !Lampa.PlayerVideo || typeof Lampa.PlayerVideo.registerTube !== 'function' || !Lampa.Platform) return null;
    if (typeof WebAssembly !== 'object' || typeof Worker !== 'function' || !hasMse()) return null;
    var P = Lampa.Platform;
    if (P.is('orsay') || P.is('netcast')) return null;
    // Android (приложение Lampa) — как ПК, только со встроенным плеером Lampa:
    // внешний плеер «Android» играет файл сам. 'android' в wasm-playback.js —
    // без дежурного воркера (память ТВ-приставок)
    if (P.is('android')) return { name: 'Android', audio: PC_AUDIO, watch: true, players: ['inner'], state: { platform: 'android' } };
    // Apple TV — как iPhone, только с плеером Lampa («Встроенный»), не tvOS/VLC/Infuse
    if (P.is('apple_tv')) return { name: 'Apple TV', always: true, players: ['inner'], state: { platform: 'ios', applePlatform: 'apple' } };
    if (P.is('tizen')) return { name: 'Tizen', tv: true, audio: TV_AUDIO, players: ['inner', 'tizen'], state: { platform: 'tizen' } };
    // webOS — как Tizen (DTS в Dolby Digital): в wasm-playback.js это ветка 'tizen'.
    // «WebOS» в настройках — внешнее приложение телевизора, его не подменяем
    if (P.is('webos')) return { name: 'webOS', tv: true, audio: TV_AUDIO, players: ['inner'], state: { platform: 'tizen' } };
    if (P.is('apple')) return { name: 'Apple', always: true, players: ['inner'], state: { platform: 'ios', applePlatform: 'apple' } };
    if (isVidaa()) {
      var v = vidaaVersion();
      // vidaaDirectPlay: false и на 9.5+ — иначе wasm-playback.js не включит AC3
      return { name: 'VIDAA ' + (v || '?'), always: true, players: ['inner'],
        state: { platform: 'vidaa', vidaaDirectPlay: false, dvPreferred: v >= VIDAA_DV_MIN && mseTakes('dvh1.08.06') } };
    }
    return { name: 'ПК', audio: PC_AUDIO, watch: true, players: ['inner', 'lampa'], state: { platform: 'desktop' } };
  }

  /** «Плеер для торрентов» — плеер внутри Lampa, а не внешнее приложение */
  function innerPlayer() {
    var p = '';
    try { p = Lampa.Storage.field('player_torrent'); } catch (e) { }
    return !p || rule.players.indexOf(p) !== -1;
  }

  // ---------- Dolby Vision на webOS ----------

  /**
   * LG с Dolby Vision — слой DV в гибридах (профиль 8) оставляем, иначе WASM
   * отдаёт HDR10. Телевизор говорит об этом сам (webOSTV.js из Lampa), а
   * isTypeSupported на LG про профиль 8 может и молчать. Не примет поток —
   * wasm-playback.js продолжит в HDR10 (dvFallback). У Samsung DV нет
   */
  function askDolbyVision() {
    if (rule.name !== 'webOS') return;
    function yes(why) {
      if (AppState.dvPreferred) return;
      AppState.dvPreferred = rule.state.dvPreferred = true;
      log('Dolby Vision: телевизор умеет (' + why + ')');
    }
    if (mseTakes('dvh1.08.06') || mseTakes('dvhe.08.06') || mseTakes('dvh1.05.06') || mseTakes('dvhe.05.06')) yes('MSE');
    try { window.webOS.deviceInfo(function (d) { if (d && d.dolbyVision) yes('deviceInfo'); }); } catch (e) { }
  }

  // ---------- «Стерео 2.0» ----------

  function stereoOn() {
    try { return localStorage.getItem(STEREO_KEY) === 'true'; } catch (e) { return false; }
  }

  /** Дорожку надо сводить: каналов больше двух, а настройка включена */
  function wantsStereo(t) { return !!t && t.channels > 2 && stereoOn(); }

  /** Дорожка — для WASM: устройство её не играет или нужно стерео */
  function needsWasm(t) { return rule.audio.test(t.codec) || wantsStereo(t); }

  /** Файл, который сейчас открыт, если это наш случай (TorrServer, плеер Lampa) */
  function playingFile() {
    try {
      var data = Lampa.Player.playdata();
      return data && !data.iptv && innerPlayer() ? parseStream(data.url) : null;
    } catch (e) { return null; }
  }

  function setStereo(value) {
    try { localStorage.setItem(STEREO_KEY, value ? 'true' : 'false'); } catch (e) { }
    log('стерео 2.0 — ' + (value ? 'включено' : 'выключено'));
    guesses = {};
    // уже через WASM: воркер заново с того же места. Выключили — файл остаётся
    // в WASM до конца, следующий решается заново
    if (WasmPlayback.active()) { WasmPlayback.setStereo(value); return; }
    var info = playingFile();
    if (!info || !value) return;
    if (rule.tv) { if (view && view.audio && media[info.key]) leaveSurround(media[info.key]); return; }
    // ПК, Android: играет плеер Lampa (или наш <video> напрямую)
    function go() {
      var now = playingFile(), m = media[info.key];
      if (!now || now.key !== info.key || !stereoOn() || WasmPlayback.active()) return;
      if (!m || !m.audio.length || !wantsStereo(m.audio[mainAudio(m)])) return;
      var v = Lampa.PlayerVideo.video();
      startAt = { key: info.key, time: v && v.currentTime > 0 ? v.currentTime : 0 };
      reopen('wasm', {});
    }
    if (media[info.key]) go();
    else probeWasm(info, function (m) { if (m) { remember(info.key, m); go(); } });
  }

  /** Телевизор играет многоканальную дорожку, а нужно стерео — продолжить через WASM */
  function leaveSurround(m) {
    if (!view || view.mode !== 'native' || !view.audio || broken[view.info.key]) return false;
    var cur = selectedIn(view.audio.list), i = cur ? view.audio.list.indexOf(cur) : -1;
    if (!wantsStereo(m.audio[i])) return false;
    toWasm(i);
    return true;
  }

  /** Пункт в «Настройках» плеера: в списке Lampa рядом «Размер» и «Скорость» */
  function onSelectOpen(e) {
    var items = e && e.active && e.active.items, at = -1, size = false;
    if (!items || !playingFile()) return;
    for (var i = 0; i < items.length; i++) {
      if (items[i].method === 'ts_stereo') return;
      if (items[i].method === 'size') size = true;
      if (items[i].method === 'speed') at = i;
    }
    if (!size || at < 0) return;
    items.splice(at + 1, 0, {
      title: Lampa.Lang.translate('ts_wasm_stereo'),
      subtitle: Lampa.Lang.translate('ts_wasm_stereo_descr'),
      method: 'ts_stereo',
      checkbox: true,
      checked: stereoOn(),
      onCheck: function (a) { setStereo(!!a.checked); }
    });
  }

  function addStereoSetting() {
    if (!Lampa.Select || !Lampa.Select.listener || !Lampa.Lang) return;
    Lampa.Lang.add({
      ts_wasm_stereo: { ru: 'Стерео 2.0', uk: 'Стерео 2.0', be: 'Стэрэа 2.0', en: 'Stereo 2.0' },
      ts_wasm_stereo_descr: { ru: 'Любой звук — в два канала', uk: 'Будь-який звук — у два канали', be: 'Любы гук — у два каналы', en: 'Downmix any audio to two channels' }
    });
    Lampa.Select.listener.follow('preshow', onSelectOpen);
  }

  // ---------- то, что wasm-playback.js берёт из TorrStream ----------

  function serverAuth() {
    try {
      if (!Lampa.Storage.field('torrserver_auth')) return '';
      return 'Basic ' + btoa(unescape(encodeURIComponent(Lampa.Storage.get('torrserver_login') + ':' + Lampa.Storage.get('torrserver_password'))));
    } catch (e) { return ''; }
  }

  var workerUrl = '';

  function installShims() {
    if (typeof window.AppState === 'undefined') window.AppState = {};
    for (var k in rule.state) AppState[k] = rule.state[k];
    // прямой режим TorrStream: WASM работает только в нём
    AppState.transcodingFullOnOff = true;
    if (typeof window.tsLog !== 'function') window.tsLog = function (msg) { log(msg); };
    if (typeof window.getAuthHeaders !== 'function') {
      window.getAuthHeaders = function () {
        var a = serverAuth();
        return a ? { Authorization: a } : {};
      };
    }
    // классический воркер с чужого адреса нельзя — Blob с importScripts
    if (typeof window.tsWorkerUrl !== 'function') {
      window.tsWorkerUrl = function (name) {
        if (!workerUrl) {
          var blob = new Blob(['importScripts(' + JSON.stringify(BASE + name) + ');'], { type: 'application/javascript' });
          workerUrl = URL.createObjectURL(blob);
        }
        return workerUrl;
      };
    }
  }

  // ---------- ссылка TorrServer и дорожки файла ----------

  /** http://сервер/stream/имя?link=hash&index=N&play → {url, base, hash, index, key} */
  function parseStream(src) {
    if (typeof src !== 'string' || /\.m3u8/i.test(src)) return null;
    var m = /^(https?:\/\/[^?#]*?)\/stream\/[^?#]*\?(.*)$/i.exec(src);
    if (!m) return null;
    var q = m[2];
    var hash = /(?:^|&)link=([0-9a-f]{40})(?:&|$)/i.exec(q);
    var index = /(?:^|&)index=(\d+)(?:&|$)/.exec(q);
    if (!hash || !index) return null;
    var h = hash[1].toLowerCase();
    return { url: src, base: m[1], hash: h, index: index[1], key: h + ':' + index[1] };
  }

  var TEXT_SUBS = /^(subrip|srt|ass|ssa|webvtt|mov_text|text)$/i;
  var CODEC_NAMES = { dts: 'DTS', dca: 'DTS', truehd: 'TrueHD', mlp: 'MLP', ac3: 'AC3', eac3: 'E-AC3', aac: 'AAC', flac: 'FLAC',
    opus: 'Opus', vorbis: 'Vorbis', mp3: 'MP3', mp2: 'MP2', alac: 'ALAC' };

  function codecName(c) {
    c = String(c || '').toLowerCase();
    return CODEC_NAMES[c] || (/^pcm/.test(c) ? 'PCM' : c.toUpperCase());
  }

  function cleanLang(l) { return l && !/^(und|unknown|\(null\))$/i.test(l) ? String(l) : ''; }

  /** Дорожки из сообщения 'info' воркера (заголовок файла, разобранный libav.js) */
  function fromWorker(info) {
    var m = { from: 'WASM', audio: [], subs: [] };
    (info.streams || []).forEach(function (x) {
      var t = { codec: x.codec || '', channels: x.channels || 0, lang: cleanLang(x.lang), title: x.title || '', text: !!x.text, def: false };
      if (x.type === 'audio') m.audio.push(t);
      else if (x.type === 'subtitle') m.subs.push(t);
    });
    return m;
  }

  /** Дорожки из ответа ffprobe (TorrServer /ffp или данные раздачи) */
  function fromFfprobe(streams, from) {
    var m = { from: from, audio: [], subs: [] };
    (streams || []).forEach(function (x) {
      if (!x || (x.codec_type !== 'audio' && x.codec_type !== 'subtitle')) return;
      var tags = x.tags || {}, handler = tags.handler_name || '';
      var t = { codec: String(x.codec_name || ''), channels: x.channels || 0, lang: cleanLang(tags.language || tags.LANGUAGE),
        // handler_name у MP4 — обычно «SoundHandler», это не название
        title: tags.title || tags.TITLE || (/handler$/i.test(handler) ? '' : handler),
        text: TEXT_SUBS.test(x.codec_name || ''), def: !!(x.disposition && x.disposition['default']) };
      (x.codec_type === 'audio' ? m.audio : m.subs).push(t);
    });
    return m;
  }

  /** Запомнить дорожки файла. Разбор воркера главнее; «по умолчанию» знает только ffprobe */
  function remember(key, m) {
    var old = media[key];
    if (!m.audio.length && !m.subs.length) return;
    if (old && old.audio.length === m.audio.length) {
      var src = m.from === 'WASM' ? old : m, dst = m.from === 'WASM' ? m : old;
      for (var i = 0; i < src.audio.length; i++) dst.audio[i].def = src.audio[i].def;
    }
    if (old && old.from === 'WASM' && m.from !== 'WASM') return;
    media[key] = m;
    if (view && view.info.key === key) mergeLists();
  }

  /** Номер основной аудиодорожки: default, иначе первая */
  function mainAudio(m) {
    for (var i = 0; i < m.audio.length; i++) if (m.audio[i].def) return i;
    return 0;
  }

  function probeServer(info, done) {
    var xhr = new XMLHttpRequest();
    var finished = false;
    function end(streams) {
      if (finished) return;
      finished = true;
      done(streams);
    }
    try {
      xhr.open('GET', info.base + '/ffp/' + info.hash + '/' + info.index, true);
      xhr.timeout = PROBE_TIMEOUT;
      var auth = serverAuth();
      if (auth) xhr.setRequestHeader('Authorization', auth);
      xhr.onload = function () {
        var data = null;
        try { data = JSON.parse(xhr.responseText); } catch (e) { }
        end(xhr.status === 200 && data && data.streams ? data.streams : null);
      };
      xhr.onerror = function () { end(null); };
      xhr.ontimeout = function () { end(null); };
      xhr.send();
    } catch (e) { end(null); }
  }

  /** ffprobe из данных раздачи (парсер) — запасной вариант */
  function probeFromData(data) {
    try {
      var f = (data || Lampa.Player.playdata() || {}).ffprobe;
      if (f && f.streams) f = f.streams;
      return f && f.length ? f : null;
    } catch (e) { return null; }
  }

  function playUrl(url) { return String(url).replace('&preload', '&play'); }

  // Заголовок файла читает такой же воркер, как при показе: на 'open' он
  // первым делом присылает 'info' с дорожками, дальше он не нужен. Один за раз
  var prober = null;   // { key, worker, timer, cbs }

  function stopProbe(m) {
    var p = prober;
    if (!p) return;
    prober = null;
    clearTimeout(p.timer);
    try { p.worker.terminate(); } catch (e) { }
    for (var i = 0; i < p.cbs.length; i++) p.cbs[i](m || null);
  }

  function probeWasm(info, done) {
    if (media[info.key] && media[info.key].from === 'WASM') { done(media[info.key]); return; }
    if (prober && prober.key === info.key) { prober.cbs.push(done); return; }
    stopProbe();
    var p = { key: info.key, worker: null, timer: null, cbs: [done] }, t0 = Date.now();
    try { p.worker = new Worker(tsWorkerUrl('wasm-audio-worker.js')); } catch (e) { done(null); return; }
    prober = p;
    p.timer = setTimeout(function () { if (prober === p) { log('воркер не прочитал дорожки за ' + WASM_PROBE_TIMEOUT / 1000 + ' с'); stopProbe(); } }, WASM_PROBE_TIMEOUT);
    p.worker.onmessage = function (ev) {
      if (prober !== p) return;
      if (ev.data.type === 'info') {
        var m = fromWorker(ev.data);
        log('дорожки из файла за ' + (Date.now() - t0) + ' мс: звук ' + m.audio.length + ', субтитры ' + m.subs.length);
        stopProbe(m);
      } else if (ev.data.type === 'error') { log('дорожки воркером не прочитать: ' + ev.data.msg); stopProbe(); }
    };
    p.worker.onerror = function (e) { if (prober === p) { log('воркер дорожек: ' + (e && e.message || 'ошибка')); stopProbe(); } };
    // native — чтобы воркер не заводил декодер звука, до показа дело не дойдёт
    p.worker.postMessage({ type: 'open', url: playUrl(info.url), base: BASE + 'wasm-audio', audio: 0, time: 0, encode: 'aac', lowMem: true, dspOff: true,
      native: { dts: 'dts', dca: 'dts', truehd: 'mlpa', mlp: 'mlpa', ac3: 'ac-3', eac3: 'ec-3', flac: 'flac', opus: 'opus' }, auth: serverAuth() });
  }

  /** Решение по файлу, если его уже можно принять: { mode: 'wasm' | 'native' | 'watch', audio } */
  function lookup(info) {
    if (rule.always) return { mode: 'wasm', audio: 0 };
    var m = media[info.key];
    if (m && m.audio.length) {
      var i = chosen[info.hash] < m.audio.length ? chosen[info.hash] : mainAudio(m);
      var wasm = !broken[info.key] && (forced[info.key] || needsWasm(m.audio[i]));
      return { mode: wasm ? 'wasm' : 'native', audio: i };
    }
    var g = guesses[info.key];
    if (g && Date.now() < g.till) return g.d;
    return null;
  }

  /** Решить, как играть файл: done({ mode, audio }). light — серия плейлиста заранее, без воркера */
  function decide(info, data, light, done) {
    var d = lookup(info);
    if (d) { done(d); return; }
    var pk = info.key + (light ? ' light' : '');
    if (probing[pk]) { probing[pk].push(done); return; }
    probing[pk] = [done];
    var waiting = 1, timer = null;
    function finish() {
      var cbs = probing[pk];
      if (!cbs) return;
      delete probing[pk];
      clearTimeout(timer);
      var d = lookup(info), m = media[info.key];
      if (!d && rule.tv && light) d = { mode: 'native', audio: 0 };   // не запоминаем: при запуске серии спросим и воркер
      else if (!d) {
        m = fromFfprobe(probeFromData(data), 'данным раздачи');
        if (m.audio.length) {
          var i = mainAudio(m);
          d = { mode: needsWasm(m.audio[i]) ? 'wasm' : 'native', audio: i };
          guesses[info.key] = { d: d, till: Infinity };
        } else {
          d = { mode: rule.watch ? 'watch' : 'native', audio: 0 };
          guesses[info.key] = { d: d, till: Date.now() + GUESS_TTL };
        }
      }
      if (m && m.audio.length) log('звук ' + m.audio[d.audio].codec + ' (по ' + m.from + ') — ' + (d.mode === 'wasm' ? 'WASM' : 'плеер Lampa'));
      else if (!light) log('дорожки не узнать — ' + (rule.watch ? 'напрямую, слежу за звуком' : 'плеер Lampa'));
      for (var k = 0; k < cbs.length; k++) cbs[k](d);
    }
    function got(m) {
      waiting--;
      if (m) remember(info.key, m);
      if (waiting <= 0 || (m && m.audio.length)) finish();
    }
    // для стерео число каналов нужно знать точно — и на ПК спрашиваем воркер
    if ((rule.tv || stereoOn()) && !light) {
      waiting++;
      timer = setTimeout(finish, DECIDE_TIMEOUT);
      probeWasm(info, got);
    }
    probeServer(info, function (streams) { got(streams ? fromFfprobe(streams, 'TorrServer') : null); });
  }

  /**
   * Запуск плеера: пока не знаем, нужен ли WASM, — откладываем (abort) и
   * спрашиваем дорожки, потом запускаем те же данные снова. Серии плейлиста
   * Lampa переключает без 'create' — их спрашиваем заранее
   */
  function onPlayerCreate(e) {
    var data = e && e.data;
    if (!data || data.iptv || !innerPlayer()) return;
    if (data.tsWasmChecked) { delete data.tsWasmChecked; return; }   // запустили сами, ниже
    var info = parseStream(data.url);
    if (!info) return;
    if (data.playlist && data.playlist.length) {
      for (var i = 0; i < data.playlist.length; i++) {
        var pi = parseStream(data.playlist[i] && data.playlist[i].url);
        if (pi && pi.key !== info.key) decide(pi, data, true, function () { });
      }
    }
    if (lookup(info)) return;
    e.abort();
    data.tsWasmChecked = true;
    var cancelled = false;
    try { Lampa.Loading.start(function () { cancelled = true; Lampa.Loading.stop(); }); } catch (x) { }
    decide(info, data, false, function () {
      try { Lampa.Loading.stop(); } catch (x) { }
      if (cancelled) return;
      Lampa.Player.play(data);
    });
  }

  // ---------- списки дорожек, когда играет сам телевизор (Tizen, webOS) ----------
  //
  // Lampa показывает дорожки, которые назвал телевизор: событие 'tracks' /
  // 'subs' (Tizen) или 'webos_tracks' / 'webos_subs' (webOS). Тот же массив
  // заполняем заново по файлу — все места Lampa, где он уже лежит, видят новый.

  /** Язык для сравнения: у плеера «ru», в файле «rus» — одно и то же */
  var LANG2 = { rus: 'ru', eng: 'en', ukr: 'uk', ua: 'uk', bel: 'be', kaz: 'kk', jpn: 'ja', kor: 'ko', chi: 'zh', zho: 'zh', ger: 'de', deu: 'de',
    fre: 'fr', fra: 'fr', spa: 'es', ita: 'it', por: 'pt', pol: 'pl', cze: 'cs', ces: 'cs', tur: 'tr', heb: 'he', ara: 'ar', bul: 'bg', dut: 'nl', nld: 'nl',
    swe: 'sv', nor: 'no', dan: 'da', fin: 'fi', gre: 'el', ell: 'el', hun: 'hu', rum: 'ro', ron: 'ro', est: 'et', lav: 'lv', lit: 'lt', geo: 'ka', kat: 'ka',
    arm: 'hy', hye: 'hy', hin: 'hi', tha: 'th', vie: 'vi', srp: 'sr', hrv: 'hr', slv: 'sl', slo: 'sk', slk: 'sk' };
  function langKey(l) {
    l = cleanLang(String(l || '').toLowerCase().replace(/^\s+|\s+$/g, '')).split(/[-_]/)[0];
    return LANG2[l] || l;
  }

  /**
   * Какой дорожке файла какая дорожка телевизора: { map: { номер в файле:
   * дорожка }, rest: [не нашли пару] }. Телевизор прячет то, чего не умеет
   * (hidden), порядок остальных сохраняет: число совпало → без скрытых → по языку
   */
  function align(tracks, file, hidden) {
    var all = [], visible = [], i;
    for (i = 0; i < file.length; i++) { all.push(i); if (!hidden(file[i])) visible.push(i); }
    function pairs(ids) {
      if (ids.length !== tracks.length) return null;
      var map = {};
      for (var k = 0; k < ids.length; k++) {
        var a = langKey(tracks[k].language), b = langKey(file[ids[k]].lang);
        if (a && b && a !== b) return null;
        map[ids[k]] = tracks[k];
      }
      return { map: map, rest: [] };
    }
    var res = pairs(all) || pairs(visible);
    if (res) return res;
    res = { map: {}, rest: [] };
    function take(ids, want, t) {
      for (var k = 0; k < ids.length; k++) {
        if (res.map[ids[k]] || (want && langKey(file[ids[k]].lang) !== want)) continue;
        res.map[ids[k]] = t;
        return true;
      }
      return false;
    }
    for (i = 0; i < tracks.length; i++) {
      var want = langKey(tracks[i].language);
      if (!take(visible, want, tracks[i]) && !(want && take(all, want, tracks[i]))) res.rest.push(tracks[i]);
    }
    return res;
  }

  function refill(list, items) {
    list.length = 0;
    for (var i = 0; i < items.length; i++) list.push(items[i]);
    list.tsMerged = true;
  }

  function audioItem(s, selected) {
    return { language: s.lang, label: s.title, extra: { channels: s.channels || '', fourCC: codecName(s.codec) }, selected: selected,
      ignore_translate: true };   // названия уже из файла — не подменять данными раздачи
  }

  /** Меню Lampa включает дорожку через enabled = true, субтитры — через mode = 'showing' */
  function onSet(item, prop, get, set) { Object.defineProperty(item, prop, { configurable: true, get: get, set: set }); return item; }

  function mergeAudio(m) {
    var a = view.audio, sel = -1;
    var res = align(a.tracks, m.audio, function (s) { return rule.audio.test(s.codec); });
    var items = m.audio.map(function (s, i) {
      var t = rule.audio.test(s.codec) ? null : res.map[i];
      // телевизор дорожек не назвал — играет, скорее всего, первая, которую он умеет
      if (!a.tracks.length && sel < 0 && !rule.audio.test(s.codec)) { sel = i; t = { selected: true }; }
      if (!t) return onSet(audioItem(s, false), 'enabled', function () { return false; }, function (on) { if (on) toWasm(i); });
      return onSet(audioItem(s, t.selected === true || t.enabled === true), 'enabled', function () { return t.enabled; }, function (on) {
        // многоканальная при «Стерео 2.0» — через WASM, если он с файлом справляется
        if (on && wantsStereo(s) && !broken[view.info.key]) toWasm(i);
        else t.enabled = on;
      });
    });
    refill(a.list, items.concat(res.rest));
  }

  function mergeSubs(m) {
    var b = view.subs, off = b.list[0] && b.list[0].index === -1 ? [b.list[0]] : [];
    var res = align(b.tracks, m.subs, function (s) { return !s.text; });
    var items = [];
    m.subs.forEach(function (s, i) {
      var t = res.map[i];
      if (!t && !s.text) return;   // картинки, которых телевизор не показывает, не покажет и воркер
      var item = { index: items.length, language: s.lang, label: s.title, selected: !!t && t.selected === true, tsSub: s.text ? textIndex(m, i) : -1 };
      onSet(item, 'mode', function () { return t ? t.mode : 'disabled'; }, function (v) {
        if (t) t.mode = v;
        else if (v === 'showing') askSub(item.tsSub);
      });
      items.push(item);
    });
    res.rest.forEach(function (t) {
      items.push(onSet({ index: items.length, language: t.language, label: t.label, selected: t.selected === true, tsSub: -1 }, 'mode',
        function () { return t.mode; }, function (v) { t.mode = v; }));
    });
    refill(b.list, off.concat(items));
  }

  /** Номер субтитров среди текстовых: при показе через WASM в списке только они */
  function textIndex(m, i) {
    var n = 0;
    for (var k = 0; k < i; k++) if (m.subs[k].text) n++;
    return n;
  }

  // Субтитры, ради которых надо перейти на WASM, — только по выбору в меню
  // (за ним сразу идёт 'subsview' панели), а не автовыбором Lampa при запуске
  var askedSub = -1;
  function askSub(n) {
    askedSub = n;
    setTimeout(function () { askedSub = -1; }, 0);
  }
  function onSubsView(e) { if (askedSub >= 0 && e && e.status) toWasm(-1, askedSub); }

  function customSubs() { var v = Lampa.PlayerVideo.video(); return v && v.customSubs && v.customSubs.length ? v.customSubs : null; }

  /** Собрать списки по файлу и отдать Lampa; зовётся на каждую новость — от телевизора и от воркера */
  function mergeLists() {
    var m = media[view.info.key];
    if (!m || view.mode !== 'native') return;
    // запускали, не зная дорожек, а телевизору в файле играть нечего. Не раньше
    // ответа телевизора: Lampa на webOS падает, если плеер закрыть до него
    if ((view.audio || view.loaded) && m.audio.length && !broken[view.info.key] && m.audio.every(function (s) { return rule.audio.test(s.codec); })) { toWasm(mainAudio(m)); return; }
    if (!view.audio && view.loaded) view.audio = { list: [], tracks: [] };
    if (!view.subs && view.loaded) view.subs = { list: [], tracks: [] };
    if (view.audio && m.audio.length) mergeAudio(m);
    if (leaveSurround(m)) return;   // запускали, не зная каналов
    if (view.subs && m.subs.length) mergeSubs(m);
    clearTimeout(view.timer);
    var now = view;
    view.timer = setTimeout(function () {
      if (view !== now || view.mode !== 'native') return;
      if (view.audio && view.audio.list.tsMerged) Lampa.PlayerVideo.listener.send('tracks', { tracks: view.audio.list });
      if (view.subs && view.subs.list.tsMerged && !customSubs()) Lampa.PlayerPanel.setSubs(view.subs.list);
    }, 0);
  }

  function onTvTracks(e) {
    if (!view || view.mode !== 'native' || !e.tracks || e.tracks.tsMerged || typeof e.tracks.push !== 'function') return;
    view.audio = { list: e.tracks, tracks: e.tracks.slice() };
    mergeLists();
  }

  function onTvSubs(e) {
    if (!view || view.mode !== 'native' || !e.subs || e.subs.tsMerged || typeof e.subs.push !== 'function' || e.subs === customSubs()) return;
    view.subs = { list: e.subs, tracks: e.subs.filter(function (s) { return s.index !== -1; }) };
    mergeLists();
  }

  /** Телевизор открыл файл; не назвал ни одной дорожки — показать хотя бы те, что в файле */
  function onTvLoaded() {
    var now = view;
    if (!now || now.mode !== 'native') return;
    setTimeout(function () {
      if (view !== now || now.loaded) return;
      now.loaded = true;
      if (!now.audio || !now.subs) mergeLists();
    }, 2000);
  }

  /** Телевизор файл не открыл — дорожек от него уже не будет */
  function onTvError(e) {
    if (!view || view.mode !== 'native' || view.loaded || !e.fatal) return;
    view.loaded = true;
    mergeLists();
  }

  function onPlayerStart(data) {
    dropView();
    var info = data && !data.iptv ? parseStream(data.url) : null;
    if (!info) return;
    var d = lookup(info);
    view = { info: info, mode: d && d.mode === 'wasm' ? 'wasm' : 'native', audio: null, subs: null, loaded: false, timer: null, back: null };
    if (view.mode === 'native') probeWasm(info, function (m) { if (m) remember(info.key, m); });
  }

  function dropView() {
    if (view) clearTimeout(view.timer);
    view = null;
    stopProbe();
  }

  function selectedIn(list) {
    for (var i = 0; list && i < list.length; i++) if (list[i].selected === true) return list[i];
    return null;
  }

  /** Тот же файл с того же места другим плеером — как смена качества в Lampa */
  function reopen(mode, params) {
    var PV = Lampa.PlayerVideo, data = Lampa.Player.playdata(), subs = customSubs();
    if (!data || !data.url) return;
    if (view) {   // только ТВ
      view.mode = mode;
      view.audio = view.subs = null;
      view.loaded = false;
    }
    PV.destroy(true);
    PV.setParams(params);
    PV.url(playUrl(data.url), true);
    if (subs) PV.video().customSubs = subs;
    try { PV.size(Lampa.Storage.get('player_size', 'default')); } catch (e) { }
  }

  /**
   * Телевизор играл файл сам — продолжить через WASM: выбрали дорожку, которой
   * у него нет (audio), или субтитры (sub — номер среди текстовых). -1 — оставить как было
   */
  function toWasm(audio, sub) {
    var now = view;
    if (!now || now.mode !== 'native' || now.leaving) return;
    now.leaving = true;
    // меню Lampa ещё не закончило выбор
    setTimeout(function () {
      if (view !== now) return;
      now.leaving = false;
      var v = Lampa.PlayerVideo.video(), m = media[now.info.key], own = customSubs();
      var time = v && v.currentTime > 0 ? v.currentTime : 0;
      if (!(audio >= 0)) {
        var cur = now.audio && selectedIn(now.audio.list);
        audio = cur ? Math.max(0, now.audio.list.indexOf(cur)) : -1;
        for (var i = 0; audio < 0 && i < m.audio.length; i++) if (!rule.audio.test(m.audio[i].codec)) audio = i;
      }
      var params = { track: audio }, s = own ? selectedIn(own) : now.subs && selectedIn(now.subs.list);
      if (own) { if (s) params.sub = s.index; }
      else if (sub >= 0) params.sub = sub;
      else if (s && s.tsSub >= 0) params.sub = s.tsSub;
      chosen[now.info.hash] = audio;
      forced[now.info.key] = true;
      delete broken[now.info.key];
      startAt = { key: now.info.key, time: time };
      log('дорожка ' + (audio + 1) + ' (' + (m.audio[audio] || {}).codec + ') — через WASM с ' + time.toFixed(1) + ' с');
      reopen('wasm', params);
    }, 0);
  }

  /** WASM не справился — файл снова у телевизора, с того же места */
  function backToTv(key, hash, time) {
    broken[key] = true;
    delete forced[key];
    delete chosen[hash];
    var now = view;
    setTimeout(function () {
      if (view !== now || !now || now.info.key !== key) return;
      now.back = time > 10 ? { time: time, tries: 3, video: null } : null;
      reopen('native', {});
    }, 0);
  }

  /** После backToTv — вернуть позицию; webOS создаёт <video> дважды, поэтому по разу на каждый */
  function onTvTime(e) {
    var b = view && view.mode === 'native' && view.back;
    if (!b || !(e.duration > 0)) return;
    var v = Lampa.PlayerVideo.video();
    if (b.video === v) return;
    b.video = v;
    if (e.current < b.time - 5) Lampa.PlayerVideo.to(b.time);
    if (--b.tries <= 0) view.back = null;
  }

  // ---------- метка MSE ----------

  /** Метка рядом с разрешением в шапке плеера: видео идёт через WASM в MediaSource */
  function badge(on) {
    try {
      var box = Lampa.PlayerInfo.render(), el = box.find('.value--mse');
      if (!el.length) {
        if (!on) return;
        el = $('<div class="value--mse"><span>MSE</span></div>');
        box.find('.value--size').after(el);
      }
      el.toggleClass('hide', !on);
    } catch (e) { }
  }

  function badgeStyle() {
    var st = document.createElement('style');
    st.textContent = '.player-info__values > .value--mse span{display:inline-block;padding:0 .4em;border:.12em solid #fff;border-radius:.3em;' +
      'font-weight:700;letter-spacing:.06em;line-height:1.35}';
    document.head.appendChild(st);
  }

  // ---------- свой <video> для Lampa ----------

  var proto = HTMLMediaElement.prototype;
  var srcDesc = Object.getOwnPropertyDescriptor(proto, 'src');

  function createVideo(setVideo) {
    var video = document.createElement('video');
    video.className = 'player-video__video';
    video.setAttribute('crossorigin', 'anonymous');
    video.setAttribute('playsinline', 'true');

    // job: что играет сейчас. mode: probe (решаем) | native | wasm
    var job = null;
    var silenceTimer = null;

    function nativeSrc(v) { srcDesc.set.call(video, v); }

    function resolvePlays(p) {
      if (!job) return;
      var w = job.waiters;
      job.waiters = [];
      for (var i = 0; i < w.length; i++) {
        if (p && p.then) p.then(w[i][0], w[i][1]);
        else w[i][0]();
      }
    }

    function realPlay() {
      var p;
      try { p = proto.play.call(video); } catch (e) { p = null; }
      if (p && p['catch']) p['catch'](function () { });
      return p;
    }

    function stopSilenceWatch() {
      clearTimeout(silenceTimer);
      silenceTimer = null;
      video.removeEventListener('playing', armSilence);
    }

    // Прямой показ, когда дорожки узнать не удалось: Chrome не декодирует
    // AC3/DTS из MKV молча — видео идёт, а webkitAudioDecodedByteCount стоит на 0
    function armSilence() {
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(function () {
        if (!job || job.mode !== 'native' || video.paused) return;
        if (typeof video.webkitAudioDecodedByteCount !== 'number') return;
        if (video.webkitAudioDecodedByteCount > 0 || video.webkitVideoDecodedByteCount === 0) return;
        log('звук не декодируется — перехожу на WASM с ' + video.currentTime.toFixed(1) + ' c');
        stopSilenceWatch();
        // новый источник ставит <video> на паузу — продолжаем сами
        startWasm(job, 0, video.currentTime, true);
      }, SILENCE_MS);
    }

    /** Списки дорожек WASM и метка — только пока он играет */
    function clearLists() {
      try { delete video.audioTracks; } catch (e) { }
      try { delete video.textTracks; } catch (e) { }
      badge(false);
    }

    function startNative(j, watch) {
      if (job !== j) return;
      j.mode = 'native';
      clearLists();
      nativeSrc(j.url);
      proto.load.call(video);
      if (watch) video.addEventListener('playing', armSilence);
      resolvePlays(realPlay());
    }

    function startWasm(j, audioIndex, time, resume) {
      if (job !== j || typeof WasmPlayback === 'undefined') { startNative(j, false); return; }
      j.mode = 'wasm';
      j.pos = time > 0 ? time : 0;
      stopProbe();   // дорожки пришлёт воркер показа
      // шёл прямой показ — снять его, иначе play() сработает на старом
      // источнике, а MediaSource потом снова поставит <video> на паузу
      if (video.getAttribute('src')) {
        video.removeAttribute('src');
        proto.load.call(video);
      }
      var tracks = null, subs = j.subs = [];
      var current = audioIndex;
      WasmPlayback.attach(video, j.url, {
        audio: audioIndex,
        stereo: stereoOn(),
        dvFallback: rule.name === 'webOS',
        time: time > 0 ? time : 0,
        onInfo: function (info) {
          if (job !== j) return;
          var m = fromWorker(info);
          current = info.audio >= 0 ? info.audio : current;
          bindSubs(video, m, subs);
          if (tracks) {
            for (var k = 0; k < tracks.length; k++) tracks[k].selected = k === current;
            // воркер перезапущен, Lampa на loadeddata ещё раз включит дорожки из
            // своих params — пусть это будут выбранные сейчас, а не стартовые
            var on = selectedIn(subs);
            Lampa.PlayerVideo.setParams(on ? { track: current, sub: on.index } : { track: current });
            return;
          }
          if (j.info) remember(j.info.key, m);
          tracks = buildTracks(m, function () { return current; }, function (i) {
            if (job !== j || i === current) return;
            current = i;
            if (rule.tv && j.info) chosen[j.info.hash] = i;
            WasmPlayback.switchAudio(i);
          });
          // субтитры — с названиями из файла (у <track> они «Субтитры N»)
          // Каждый раз копия: в полученный массив Lampa вставляет пункт «Отключено»
          Object.defineProperty(video, 'textTracks', { configurable: true, get: function () { return subs.slice(); } });
          // Lampa берёт аудиодорожки из video.audioTracks (на loadeddata)
          Object.defineProperty(video, 'audioTracks', { value: tracks, configurable: true, writable: true });
        },
        onError: function (code, msg) {
          if (job !== j) return;
          log('WASM не справился (' + (code || '') + ' ' + msg + ') — играю напрямую');
          try { Lampa.Noty.show('WASM: ' + msg); } catch (e) { }
          var t = j.pos;   // <video> уже сброшен, currentTime — 0
          // Tizen, webOS: у плеера Lampa есть дорожки телевизора — открываем им
          if (rule.tv && j.info && view && view.info.key === j.info.key) { clearLists(); backToTv(j.info.key, j.info.hash, t); return; }
          startNative(j, false);
          if (t > 1) video.currentTime = t;
        }
      });
      // play() от Lampa, пришедшие, пока решали, — теперь ждут данных MSE
      var w = j.waiters;
      j.waiters = [];
      for (var i = 0; i < w.length; i++) video.play().then(w[i][0], w[i][1]);
      if (resume) video.play()['catch'](function () { });
    }

    function stop() {
      stopSilenceWatch();
      if (job) resolvePlays(null);
      job = null;
      clearLists();
      if (typeof WasmPlayback !== 'undefined' && WasmPlayback.active()) WasmPlayback.detach();
    }

    function apply(j, d) {
      if (job !== j) return;
      var from = startAt && j.info && startAt.key === j.info.key ? startAt.time : 0;
      startAt = null;
      if (d.mode === 'wasm') startWasm(j, d.audio, from);
      else startNative(j, d.mode === 'watch');
    }

    function begin(url) {
      stop();
      var info = parseStream(url);
      var j = { url: url, info: info, mode: 'probe', waiters: [], pos: 0, subs: [] };
      job = j;
      if (!info) { startNative(j, false); return; }
      // обычно решено ещё при запуске плеера (onPlayerCreate); нет — серия
      // плейлиста, которую не успели спросить
      decide(info, null, false, function (d) { apply(j, d); });
    }

    video.addEventListener('timeupdate', function () { if (job && job.mode === 'wasm' && video.currentTime > 0) job.pos = video.currentTime; });
    video.addEventListener('loadeddata', function () { if (job && job.mode === 'wasm') badge(true); });
    // Новым <track> (перезапуск воркера) Chrome сам включает субтитры на языке
    // системы и гасит выбранные — возвращаем, как выбрано в меню Lampa
    video.textTracks.addEventListener('change', function () {
      if (!job || job.mode !== 'wasm') return;
      for (var i = 0; i < job.subs.length; i++) if (job.subs[i].el.track.mode !== job.subs[i].on) job.subs[i].el.track.mode = job.subs[i].on;
    });

    Object.defineProperty(video, 'src', {
      configurable: true,
      get: function () { return srcDesc.get.call(video); },
      set: function (v) {
        // MediaSource от wasm-playback.js и сброс — как обычно
        if (!v || /^blob:/i.test(String(v))) { nativeSrc(v); return; }
        begin(String(v));
      }
    });

    // Lampa после src зовёт load() и play(): пока решаем — ждём
    video.load = function () {
      if (job && job.mode === 'probe') return;
      if (job && job.mode === 'wasm' && WasmPlayback.active()) return;
      proto.load.call(video);
    };
    video.play = function () {
      var j = job;
      if (j && j.mode === 'probe') {
        return new Promise(function (resolve, reject) { j.waiters.push([resolve, reject]); });
      }
      // MediaSource ещё не открыт (запуск, перезапуск воркера) — play() без
      // источника браузер отвергает сразу; ждём заголовка потока
      if (j && j.mode === 'wasm' && video.readyState < 1) {
        return new Promise(function (resolve, reject) {
          function ready() {
            video.removeEventListener('loadedmetadata', ready);
            if (job !== j) { resolve(); return; }
            proto.play.call(video).then(resolve, reject);
          }
          video.addEventListener('loadedmetadata', ready);
        });
      }
      return proto.play.call(video);
    };
    // Lampa.PlayerVideo.destroy: есть video.destroy — зовёт его вместо removeAttribute/load
    video.destroy = function () {
      stop();
      video.removeAttribute('src');
      try { proto.load.call(video); } catch (e) { }
    };

    setVideo(video);
    return video;
  }

  /** Аудиодорожки для меню Lampa: название, язык, каналы, кодек */
  function buildTracks(m, getCurrent, select) {
    return m.audio.map(function (s, i) {
      // меню Lampa: всем enabled = false, выбранной — true; восстановление
      // дорожки прошлой серии — тоже через enabled = true
      return onSet(audioItem(s, i === getCurrent()), 'enabled', function () { return i === getCurrent(); }, function (on) { if (on) select(i); });
    });
  }

  /**
   * Субтитры для меню Lampa. Реплики и показ — у <track>, которые
   * wasm-playback.js добавляет в <video> по порядку файла (при перезапуске
   * воркера — ещё раз, старые убираем). Картинки (PGS) он не разбирает — их нет
   */
  function bindSubs(video, m, subs) {
    var els = Array.prototype.slice.call(video.querySelectorAll('track'));
    var fresh = els.slice(els.length - m.subs.length), n = 0;
    els.slice(0, els.length - m.subs.length).forEach(function (el) { video.removeChild(el); });
    m.subs.forEach(function (s, i) {
      var el = fresh[i];
      if (!el) return;
      if (!s.text) { video.removeChild(el); return; }
      var item = subs[n];
      if (!item) {
        item = subs[n] = { index: n, language: s.lang, label: s.title, selected: false, el: el, on: 'disabled' };
        onSet(item, 'mode', function () { return this.on; }, function (v) { this.on = v; this.el.track.mode = v; });
      }
      item.el = el;
      item.mode = item.on;
      n++;
    });
  }

  // ---------- запуск ----------

  function register() {
    installShims();
    askDolbyVision();
    badgeStyle();
    addStereoSetting();
    if (Lampa.Player && Lampa.Player.listener) Lampa.Player.listener.follow('create', onPlayerCreate);
    if (rule.tv) {
      Lampa.Player.listener.follow('start', onPlayerStart);
      Lampa.Player.listener.follow('destroy', dropView);
      Lampa.Player.listener.follow('close', function () { chosen = {}; forced = {}; broken = {}; });
      var pv = Lampa.PlayerVideo.listener;
      pv.follow('tracks,webos_tracks', onTvTracks);
      pv.follow('subs,webos_subs', onTvSubs);
      pv.follow('loadeddata', onTvLoaded);
      pv.follow('error', onTvError);
      pv.follow('timeupdate', onTvTime);
      Lampa.PlayerPanel.listener.follow('subsview', onSubsView);
    }
    Lampa.PlayerVideo.registerTube({
      name: 'TorrStream WASM',
      verify: function (src) {
        var info = parseStream(src);
        if (!info || !innerPlayer()) return false;
        // пока файл открыт, плеер меняем только сами (webOS открывает <video> дважды)
        if (view && view.info.key === info.key) return view.mode === 'wasm';
        var d = lookup(info);
        if (d) return d.mode !== 'native';
        // не решено (серия плейлиста без предзапроса): на ПК решим в своём
        // <video>, на ТВ — плеер Lampa, как без плагина
        return !!rule.watch;
      },
      create: createVideo
    });
    log('подключён: ' + rule.name);
  }

  function loadPlayback() {
    if (typeof window.WasmPlayback !== 'undefined') { register(); return; }
    var s = document.createElement('script');
    s.src = BASE + 'wasm-playback.js';
    s.onload = function () { if (typeof window.WasmPlayback !== 'undefined') register(); };
    s.onerror = function () { log('не загрузился ' + s.src); };
    document.head.appendChild(s);
  }

  function init() {
    rule = detectRule();
    if (!rule) { log('не для этой платформы'); return; }
    loadPlayback();
  }

  if (window.appready) init();
  else if (window.Lampa && Lampa.Listener) {
    Lampa.Listener.follow('app', function (e) { if (e.type === 'ready') init(); });
  }
})();
