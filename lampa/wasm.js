// ==================== TorrStream WASM-звук для Lampa ====================
//
// Файл с TorrServer, звук которого устройство само не играет, разбирает
// WASM-воркер TorrStream (libav.js): видео как есть, звук — в то, что
// устройство умеет, всё собирается в fMP4 и уходит в MediaSource плеера Lampa.
// Когда включается — как в TorrStream (wasm-playback.js, player.js):
//  - браузер на ПК — звук AC3 / E-AC3 / DTS / TrueHD (Chrome их не играет);
//  - Tizen — DTS / TrueHD (Samsung с 2018 года их не декодирует), звук в
//    Dolby Digital с теми же каналами до 5.1; остальное играет плеер Lampa;
//  - webOS — так же, как Tizen;
//  - VIDAA ниже 9.5 — все файлы (MKV телевизор сам не открывает или молчит);
//    VIDAA 9.5+ играет файл сама — плагин не вмешивается;
//  - iPhone / iPad / Apple TV со встроенным плеером Lampa — все файлы (Safari
//    MKV не открывает);
//  - Android со встроенным плеером Lampa — как ПК; Orsay, NetCast — не вмешивается.
//
// Подключение в Lampa: Настройки → Расширения → Добавить плагин →
//   https://cash94.github.io/lampa/wasm.js
//
// Как устроен: решение принимается до запуска плеера (событие Player
// 'create'): дорожки спрашиваем у TorrServer (/ffp/{hash}/{index}), нет
// ответа — ffprobe из данных раздачи. Нужен WASM — свой <video> для этой
// ссылки через Lampa.PlayerVideo.registerTube (так же подключён YouTube в
// Lampa), иначе Lampa играет файл своим плеером, как без плагина. На ПК, если
// дорожки не узнать, — свой <video> напрямую и через 4 с показа проверка,
// декодирует ли браузер звук. Склейка с воркером — msx/js/wasm-playback.js
// TorrStream без изменений; глобальные функции TorrStream подставляем здесь.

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
  // VIDAA OS, начиная с которой <video> сам играет файл с TorrServer
  var VIDAA_DIRECT_PLAY_MIN = 9.5;

  // звук, который браузер на ПК не играет
  var PC_AUDIO = /^(ac3|eac3|dts|dca|truehd|mlp)$/i;
  // звук, который Samsung / LG не декодируют (WASM_ONLY_AUDIO в player.js)
  var TV_AUDIO = /^(dts|dca|truehd|mlp)$/i;

  var rule = null;       // правило платформы (detectRule)
  var decisions = {};    // 'hash:index' → { mode: 'wasm' | 'native' | 'watch', audio, at, guess }
  var probing = {};      // 'hash:index' → [колбэки] — запрос дорожек уже идёт

  function log(msg) { console.log('TorrStream WASM', msg); }

  function hasMse() {
    return (typeof window.MediaSource === 'function') || (typeof window.ManagedMediaSource === 'function');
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
   * играет плеер внутри Lampa; state — AppState для wasm-playback.js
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
    if (P.is('tizen')) return { name: 'Tizen', audio: TV_AUDIO, players: ['inner', 'tizen'], state: { platform: 'tizen' } };
    // webOS — как Tizen (DTS в Dolby Digital): в wasm-playback.js это ветка 'tizen'.
    // «WebOS» в настройках — внешнее приложение телевизора, его не подменяем
    if (P.is('webos')) return { name: 'webOS', audio: TV_AUDIO, players: ['inner'], state: { platform: 'tizen' } };
    if (P.is('apple')) return { name: 'Apple', always: true, players: ['inner'], state: { platform: 'ios', applePlatform: 'apple' } };
    if (isVidaa()) {
      var v = vidaaVersion();
      if (v >= VIDAA_DIRECT_PLAY_MIN) { log('VIDAA ' + v + ' играет файл сама'); return null; }
      return { name: 'VIDAA ' + (v || '?'), always: true, players: ['inner'], state: { platform: 'vidaa', vidaaDirectPlay: false } };
    }
    return { name: 'ПК', audio: PC_AUDIO, watch: true, players: ['inner', 'lampa'], state: { platform: 'desktop' } };
  }

  /** «Плеер для торрентов» — плеер внутри Lampa, а не внешнее приложение */
  function innerPlayer() {
    var p = '';
    try { p = Lampa.Storage.field('player_torrent'); } catch (e) { }
    return !p || rule.players.indexOf(p) !== -1;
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

  /** http://сервер/stream/имя?link=hash&index=N&play → {base, hash, index, key} */
  function parseStream(src) {
    if (typeof src !== 'string' || /\.m3u8/i.test(src)) return null;
    var m = /^(https?:\/\/[^?#]*?)\/stream\/[^?#]*\?(.*)$/i.exec(src);
    if (!m) return null;
    var q = m[2];
    var hash = /(?:^|&)link=([0-9a-f]{40})(?:&|$)/i.exec(q);
    var index = /(?:^|&)index=(\d+)(?:&|$)/.exec(q);
    if (!hash || !index) return null;
    var h = hash[1].toLowerCase();
    return { base: m[1], hash: h, index: index[1], key: h + ':' + index[1] };
  }

  /** Номер основной аудиодорожки (default, иначе первая) и её кодек */
  function mainAudio(streams) {
    if (!streams || !streams.length) return null;
    var audio = [];
    for (var i = 0; i < streams.length; i++) {
      if (streams[i] && streams[i].codec_type === 'audio') audio.push(streams[i]);
    }
    if (!audio.length) return null;
    var pick = 0;
    for (var j = 0; j < audio.length; j++) {
      if (audio[j].disposition && audio[j].disposition['default']) { pick = j; break; }
    }
    return { index: pick, codec: String(audio[pick].codec_name || '') };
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

  function lookup(key) {
    var d = decisions[key];
    if (d && d.guess && Date.now() - d.at > GUESS_TTL) { delete decisions[key]; d = null; }
    return d || null;
  }

  /** Решить, как играть файл: done({ mode, audio }) */
  function decide(info, data, done) {
    var d = lookup(info.key);
    if (d) { done(d); return; }
    if (rule.always) {
      d = decisions[info.key] = { mode: 'wasm', audio: 0, at: Date.now() };
      done(d);
      return;
    }
    if (probing[info.key]) { probing[info.key].push(done); return; }
    probing[info.key] = [done];
    probeServer(info, function (streams) {
      var from = 'TorrServer';
      if (!streams) { streams = probeFromData(data); from = 'данных раздачи'; }
      var a = mainAudio(streams);
      if (!a) {
        d = { mode: rule.watch ? 'watch' : 'native', audio: 0, at: Date.now(), guess: true };
        log('дорожки не узнать — ' + (rule.watch ? 'напрямую, слежу за звуком' : 'плеер Lampa'));
      } else {
        d = { mode: rule.audio.test(a.codec) ? 'wasm' : 'native', audio: a.index, at: Date.now() };
        log('звук ' + a.codec + ' (по ' + from + ') — ' + (d.mode === 'wasm' ? 'WASM' : 'плеер Lampa'));
      }
      decisions[info.key] = d;
      var cbs = probing[info.key] || [];
      delete probing[info.key];
      for (var i = 0; i < cbs.length; i++) cbs[i](d);
    });
  }

  /**
   * Запуск плеера: пока не знаем, нужен ли WASM, — откладываем (abort) и
   * спрашиваем дорожки, потом запускаем те же данные снова. Серии плейлиста
   * Lampa переключает без 'create' — их спрашиваем заранее
   */
  function onPlayerCreate(e) {
    var data = e && e.data;
    if (!data || data.tsWasmChecked || data.iptv || !innerPlayer()) return;
    var info = parseStream(data.url);
    if (!info) return;
    if (data.playlist && data.playlist.length) {
      for (var i = 0; i < data.playlist.length; i++) {
        var pi = parseStream(data.playlist[i] && data.playlist[i].url);
        if (pi && pi.key !== info.key) decide(pi, data, function () { });
      }
    }
    if (rule.always || lookup(info.key)) { decide(info, data, function () { }); return; }
    e.abort();
    data.tsWasmChecked = true;
    var cancelled = false;
    try { Lampa.Loading.start(function () { cancelled = true; Lampa.Loading.stop(); }); } catch (x) { }
    decide(info, data, function () {
      try { Lampa.Loading.stop(); } catch (x) { }
      if (cancelled) return;
      Lampa.Player.play(data);
    });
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

    function startNative(j, watch) {
      if (job !== j) return;
      j.mode = 'native';
      nativeSrc(j.url);
      proto.load.call(video);
      if (watch) video.addEventListener('playing', armSilence);
      resolvePlays(realPlay());
    }

    function startWasm(j, audioIndex, time, resume) {
      if (job !== j || typeof WasmPlayback === 'undefined') { startNative(j, false); return; }
      j.mode = 'wasm';
      // шёл прямой показ — снять его, иначе play() сработает на старом
      // источнике, а MediaSource потом снова поставит <video> на паузу
      if (video.getAttribute('src')) {
        video.removeAttribute('src');
        proto.load.call(video);
      }
      var tracks = [];
      var current = audioIndex;
      WasmPlayback.attach(video, j.url, {
        audio: audioIndex,
        time: time > 0 ? time : 0,
        onInfo: function (info) {
          if (job !== j) return;
          current = info.audio >= 0 ? info.audio : current;
          if (tracks.length) {
            for (var k = 0; k < tracks.length; k++) tracks[k].selected = k === current;
            return;
          }
          tracks = buildTracks(info, function () { return current; }, function (i) {
            if (job !== j || i === current) return;
            current = i;
            WasmPlayback.switchAudio(i);
          });
          // Lampa берёт аудиодорожки из video.audioTracks (на loadeddata)
          Object.defineProperty(video, 'audioTracks', { value: tracks, configurable: true, writable: true });
        },
        onError: function (code, msg) {
          if (job !== j) return;
          log('WASM не справился (' + (code || '') + ' ' + msg + ') — играю напрямую');
          try { Lampa.Noty.show('WASM: ' + msg); } catch (e) { }
          var t = video.currentTime;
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
      try { delete video.audioTracks; } catch (e) { }
      if (typeof WasmPlayback !== 'undefined' && WasmPlayback.active()) WasmPlayback.detach();
    }

    function apply(j, d) {
      if (job !== j) return;
      if (d.mode === 'wasm') startWasm(j, d.audio, 0);
      else startNative(j, d.mode === 'watch');
    }

    function begin(url) {
      stop();
      var info = parseStream(url);
      var j = { url: url, mode: 'probe', waiters: [] };
      job = j;
      if (!info) { startNative(j, false); return; }
      // обычно решено ещё при запуске плеера (onPlayerCreate); нет — серия
      // плейлиста, которую не успели спросить
      decide(info, null, function (d) { apply(j, d); });
    }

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
  function buildTracks(info, getCurrent, select) {
    var tagged = (info.streams || []).filter(function (x) { return x.type === 'audio'; });
    return (info.audioTracks || []).map(function (a, i) {
      var x = tagged[i] || {};
      var t = {
        language: x.lang && x.lang !== 'und' ? x.lang : '',
        label: x.title || '',
        extra: { channels: a.channels || '', fourCC: String(a.codec || '').toUpperCase() },
        selected: i === getCurrent()
      };
      // меню Lampa: всем enabled = false, выбранной — true; восстановление
      // дорожки прошлой серии — тоже через enabled = true
      Object.defineProperty(t, 'enabled', {
        configurable: true,
        get: function () { return i === getCurrent(); },
        set: function (on) { if (on) select(i); }
      });
      return t;
    });
  }

  // ---------- запуск ----------

  function register() {
    installShims();
    if (Lampa.Player && Lampa.Player.listener) Lampa.Player.listener.follow('create', onPlayerCreate);
    Lampa.PlayerVideo.registerTube({
      name: 'TorrStream WASM',
      verify: function (src) {
        var info = parseStream(src);
        if (!info || !innerPlayer()) return false;
        var d = lookup(info.key);
        if (d) return d.mode !== 'native';
        if (rule.always) return true;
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
