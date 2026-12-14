// ==================== TorrStream WASM-звук для Lampa ====================
//
// Плагин для Lampa в браузере на ПК: файл с TorrServer, у которого звук
// AC3 / E-AC3 / DTS / TrueHD (Chrome его не играет — видео идёт без звука),
// разбирает WASM-воркер TorrStream (libav.js): видео как есть, звук — в то,
// что браузер умеет, всё собирается в fMP4 и уходит в MediaSource плеера
// Lampa. Остальные файлы играют как раньше, напрямую.
//
// Подключение в Lampa: Настройки → Расширения → Добавить плагин →
//   https://cash94.github.io/lampa/wasm.js
//
// Как устроен: свой <video> для ссылок /stream/ TorrServer через
// Lampa.PlayerVideo.registerTube (так же подключён YouTube в Lampa). Ссылку,
// которую Lampa ставит в src, перехватываем: дорожки спрашиваем у TorrServer
// (/ffp/{hash}/{index}), нет ответа — ffprobe из данных раздачи, нет и его —
// играем напрямую и через 4 с показа смотрим, декодирует ли браузер звук.
// Склейка с воркером — msx/js/wasm-playback.js TorrStream без изменений;
// ей нужны несколько глобальных функций TorrStream — подставляем их здесь.

(function () {
  'use strict';

  if (window.tsLampaWasm) return;
  window.tsLampaWasm = true;

  var BASE = 'https://cash94.github.io/msx/js/';
  // звук, который Chrome на ПК не играет
  var NEED_WASM = /^(ac3|eac3|dts|dca|truehd|mlp)$/i;
  var PROBE_TIMEOUT = 10000;
  // прямой показ без разбора: столько мс играет, а звук не декодируется — WASM
  var SILENCE_MS = 4000;

  function log(msg) { console.log('TorrStream WASM', msg); }

  function supported() {
    if (!window.Lampa || !Lampa.PlayerVideo || typeof Lampa.PlayerVideo.registerTube !== 'function') return false;
    if (typeof WebAssembly !== 'object' || typeof Worker !== 'function' || typeof window.MediaSource !== 'function') return false;
    var P = Lampa.Platform;
    if (!P) return false;
    // ТВ и телефоны с приложением играют файл сами / внешним плеером
    if (P.is('android') || P.is('tizen') || P.is('webos') || P.is('orsay') || P.is('netcast') || P.is('apple') || P.is('apple_tv')) return false;
    return true;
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
    // «браузер на ПК» в терминах TorrStream
    if (!AppState.platform) AppState.platform = 'desktop';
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

  /** http://сервер/stream/имя?link=hash&index=N&play → {base, hash, index} */
  function parseStream(src) {
    if (typeof src !== 'string' || /\.m3u8/i.test(src)) return null;
    var m = /^(https?:\/\/[^?#]*?)\/stream\/[^?#]*\?(.*)$/i.exec(src);
    if (!m) return null;
    var q = m[2];
    var hash = /(?:^|&)link=([0-9a-f]{40})(?:&|$)/i.exec(q);
    var index = /(?:^|&)index=(\d+)(?:&|$)/.exec(q);
    if (!hash || !index) return null;
    return { base: m[1], hash: hash[1].toLowerCase(), index: index[1] };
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
  function probeFromPlaydata() {
    try {
      var pd = Lampa.Player.playdata();
      var f = pd && pd.ffprobe;
      if (f && f.streams) f = f.streams;
      return f && f.length ? f : null;
    } catch (e) { return null; }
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

    function begin(url) {
      stop();
      var info = parseStream(url);
      var j = { url: url, mode: 'probe', waiters: [] };
      job = j;
      if (!info) { startNative(j, false); return; }
      probeServer(info, function (streams) {
        if (job !== j) return;
        var from = 'TorrServer';
        if (!streams) { streams = probeFromPlaydata(); from = 'данных раздачи'; }
        var a = mainAudio(streams);
        if (!a) {
          log('дорожки не узнать — играю напрямую, слежу за звуком');
          startNative(j, true);
          return;
        }
        if (NEED_WASM.test(a.codec)) {
          log('звук ' + a.codec + ' (по ' + from + ') — WASM');
          startWasm(j, a.index, 0);
        } else {
          log('звук ' + a.codec + ' (по ' + from + ') — напрямую');
          startNative(j, false);
        }
      });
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
      // источника Chrome отвергает сразу; ждём заголовка потока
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
    Lampa.PlayerVideo.registerTube({
      name: 'TorrStream WASM',
      verify: function (src) {
        if (!parseStream(src)) return false;
        // выбран внешний плеер для торрентов — не мешаем
        try {
          var p = Lampa.Storage.field('player_torrent');
          if (p && p !== 'inner' && p !== 'lampa') return false;
        } catch (e) { }
        return true;
      },
      create: createVideo
    });
    log('подключён');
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
    if (!supported()) { log('не для этой платформы'); return; }
    loadPlayback();
  }

  if (window.appready) init();
  else if (window.Lampa && Lampa.Listener) {
    Lampa.Listener.follow('app', function (e) { if (e.type === 'ready') init(); });
  }
})();
