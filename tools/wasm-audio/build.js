/*
 * Прямой файл через WASM (msx/js/wasm-playback.js): воркер и сборка libav.js
 * под старые браузеры.
 *
 *   worker.src.js → msx/js-src/wasm-audio-worker.js
 *     Исходник на async/await. Воркеры правило зеркала (tools/legacy-build)
 *     не пересобирает и требует от них ES2016 — Babel под Chrome 53 переводит
 *     async в генераторы.
 *
 *   libav-<ver>-torrstream.wasm.src.js → msx/js/wasm-audio/libav-<ver>-torrstream.wasm.js
 *     Фабрика Emscripten (ES2022). Свежий Emscripten не берёт
 *     MIN_CHROME_VERSION ниже 85, а WASM есть с Chrome 57 (VIDAA ниже 9.5) —
 *     синтаксис опускает Babel под Chrome 57, globalThis (Chrome 71) — заглушка.
 *
 * Остальное в msx/js/wasm-audio/ — как вышло из сборки: фронтенд
 * libav-<ver>-torrstream.js (ES2015) и сам .wasm.wasm.
 *
 * Откуда сборка libav.js: VPS 95.85.235.3 /home/monotest/wasm-build (сборка
 *   от monotest, nice -n 19 make -j2 — там живой сервер) и копия на ПК
 *   разработчика ~/wasm-build — emsdk 7.0.1 + libav.js
 * v6.11.9.0.2 (ffmpeg 9.0.2), конфиг torrstream:
 *   cd libav.js/configs && node mkconfig.js torrstream '["avformat","avcodec",
 *   "zlib","demuxer-webm","demuxer-mp4","demuxer-mpegts","demuxer-avi","muxer-mp4",
 *   "parser-h264","parser-hevc","parser-av1","parser-vp9","parser-mpeg4video",
 *   "parser-ac3","parser-aac","parser-aac_latm","parser-dca","parser-mlp",
 *   "parser-mpegaudio","parser-flac","parser-opus","parser-vorbis",
 *   "decoder-h264","decoder-hevc","decoder-ac3","decoder-eac3","decoder-dca",
 *   "decoder-truehd","decoder-mlp","decoder-aac","decoder-aac_latm","decoder-mp3",
 *   "decoder-mp2","decoder-flac","decoder-opus","decoder-vorbis","decoder-alac",
 *   "decoder-pcm_s16le","decoder-pcm_s24le","decoder-pcm_s16be","decoder-pcm_s24be",
 *   "decoder-pcm_bluray","decoder-pcm_dvd","decoder-pcm_f32le","encoder-aac","encoder-ac3",
 *   "bsf-aac_adtstoasc","bsf-extract_extradata","encoder-flac","encoder-libopus"]'
 * encoder-libopus — свой фрагмент (в libav.js есть только decoder-libopus):
 *   configs/fragments/encoder-libopus/ = deps.txt, libs.txt, license.js из
 *   decoder-libopus + ffmpeg-config.txt «--enable-libopus --enable-encoder=libopus».
 *   Родной декодер opus ffmpeg без swresample отключает (WARNING в configure) —
 *   так было и раньше.
 *   cd .. && make -j2 OPTFLAGS=-O3 dist/libav-6.11.9.0.2-torrstream.js dist/libav-6.11.9.0.2-torrstream.wasm.js
 * OPTFLAGS=-O3 обязательно (по умолчанию в libav.js -Oz): кодер AAC быстрее
 * на 20–30 %, .wasm 3,8 → 5,3 МБ. При смене флагов удалить
 * build/ffmpeg-<ver>/build-base-torrstream — иначе ffmpeg не пересоберётся.
 * Сборка -O3 — VPS ~/wasm-build/libav.js-o3 (с 2026-12-10).
 * (только эти цели: build-<вариант> собирает ещё thr/asm/dbg). h264/hevc —
 * демуксеру для DTS при B-кадрах, видео не перекодируется (без них DTS при
 * B-кадрах неверные, у HEVC кадры с флагом discard — проверено 2026-12-11).
 *
 * Две сборки, воркер берёт одну (loadWasm в worker.src.js):
 *   libav-…-torrstream.wasm.wasm — быстрая, -O3, как вышла из make (bulk
 *     memory — memory.copy/fill и секция DataCount, Chrome 75+), фабрика
 *     libav-…-torrstream.wasm.js;
 *   libav-…-torrstream.mvp.wasm — совместимая, только базовый WebAssembly
 *     (Chrome 57–74): Chrome 68 (VIDAA ниже 9.5) быструю не открывал — «Wasm
 *     decoding failed: unexpected section: Code». С 2026-12-11 — отдельная
 *     сборка -Oz (VPS ~/wasm-build/libav.js-oz, make без OPTFLAGS): Chrome 66
 *     компилирует её на ~2 с быстрее -O3, а тяжёлого кодера AAC у ТВ почти не
 *     осталось (AC3). Своя фабрика libav-…-torrstream.mvp.js (из dist/
 *     …torrstream.wasm.js сборки -Oz). У неё к списку выше добавлены
 *     parser-vc1 и bsf-mpeg4_unpack_bframes (задел под AVI/VC-1). Отладка на
 *     ПК: ?wasm=mvp у страницы.
 *     С 2026-12-21 горячие файлы звука в ней — с -O3 (build-mvp.sh): целиком
 *     -Oz кодировала AAC на ~25 % медленнее, .wasm больше на ~2 %.
 * Лёгкая сборка без звуковых кодеков (2026-12-11, проба) не пошла: с нужными
 * декодерами h264/hevc — 2,6 МБ и в Chrome 66 лишь ~1 с быстрее полной, а
 * прогретый заранее воркер (wasm-playback.js: warm) убирает задержку целиком.
 * Совместимая собирается целиком одной командой (≈3 мин), папку libav.js
 * давать копией — её сборка ffmpeg переделывается:
 *   bash tools/wasm-audio/build-mvp.sh ~/wasm-build/emsdk <копия libav.js> <выход>
 * Из <выход>: .mvp.wasm → msx/js/wasm-audio/, .mvp.src.js → tools/wasm-audio/.
 * Секций должно быть 1–7, 9–11, без 12 (DataCount). Цена — ~16 % скорости
 * воркера на ПК (×7,4 вместо ×8,8 на 1080p 40 Мбит/с), запас всё равно большой.
 *
 * Запуск: node tools/wasm-audio/build.js --dsp, потом tools/legacy-build (js/, ASSET_V).
 * Для рабочего public/ из этой копии зеркала — --local --dsp.
 * --dsp требует Rust с wasm32v1-none (или TORRSTREAM_RUST_TARGET=wasm32-unknown-unknown
 * — ядра свои, из std ничего не берут). Что в модуле только базовый
 * WebAssembly, проверяет wasm-opt media-dsp.wasm --mvp-features -o /dev/null. Компилятор можно задать через TORRSTREAM_RUSTC.
 */
'use strict';
var fs = require('fs');
var path = require('path');
var ROOT = path.resolve(__dirname, '../..');
var VER = '6.11.9.0.2';
var local = process.argv.indexOf('--local') !== -1;
var output = local ? path.resolve(ROOT, '../public') : path.join(ROOT, 'msx');
var dependencies = path.join(ROOT, 'tools/legacy-build/node_modules/@babel');
if (local && !fs.existsSync(path.join(dependencies, 'core'))) {
  dependencies = path.resolve(ROOT, '../tools/legacy-build/node_modules/@babel');
}
var babel = require(path.join(dependencies, 'core'));
var presetEnv = path.join(dependencies, 'preset-env');

function buildDsp() {
  var compiler = process.env.TORRSTREAM_RUSTC || 'rustc';
  var target = path.join(output, 'js/wasm-audio/media-dsp.wasm');
  var temporary = target + '.tmp';
  require('node:child_process').execFileSync(compiler, [
    '--edition=2024', '--crate-type=cdylib', '--target=' + (process.env.TORRSTREAM_RUST_TARGET || 'wasm32v1-none'), '-Copt-level=3',
    '-Ctarget-cpu=mvp',   // Chrome 57–74: без bulk memory, sign-ext и trunc_sat
    '-Cpanic=abort', '-Cstrip=symbols', '-Clto=fat', '-Ccodegen-units=1',
    '-Clink-arg=--import-memory', '-Clink-arg=-zstack-size=0', '-o', temporary,
    path.join(__dirname, 'media-dsp.rs')
  ], { stdio: 'inherit' });
  var wasm = fs.readFileSync(temporary);
  var imports = WebAssembly.Module.imports(new WebAssembly.Module(wasm));
  if (imports.length !== 1 || imports[0].module !== 'env' || imports[0].name !== 'memory' || imports[0].kind !== 'memory') {
    throw new Error('PCM должен использовать только импортированную память LibAV');
  }
  for (var i = 8; i < wasm.length;) {
    var section = wasm[i++];
    // Rust не должен инициализировать чужую память или заводить в ней свой стек.
    if (section === 6 || section === 8 || section === 11) throw new Error('PCM содержит секцию общей памяти ' + section);
    var length = 0, shift = 0, b;
    do { b = wasm[i++]; length += (b & 127) * Math.pow(2, shift); shift += 7; } while (b & 128);
    i += length;
  }
  fs.renameSync(temporary, target);
  console.log(path.relative(ROOT, target) + ': ' + wasm.length + ' байт');
}

function build(src, out, chrome, banner, prefix, transform) {
  var code = fs.readFileSync(src, 'utf8').replace(/\r\n/g, '\n');
  if (transform) code = transform(code);
  var res = babel.transformSync(code, {
    filename: path.basename(src), babelrc: false, configFile: false, sourceType: 'script', compact: false,
    presets: [[presetEnv, { targets: { chrome: String(chrome) }, modules: false, bugfixes: true, useBuiltIns: false }]]
  });
  fs.writeFileSync(out, banner + (prefix || '') + res.code + '\n');
  console.log(path.relative(ROOT, out) + ': ' + Math.round(res.code.length / 1024) + ' КБ (Chrome ' + chrome + ')');
}

if (process.argv.indexOf('--dsp') !== -1) buildDsp();

build(path.join(__dirname, 'worker.src.js'), path.join(output, local ? 'js/wasm-audio-worker.js' : 'js-src/wasm-audio-worker.js'), 53,
  '/* Сборка из tools/wasm-audio/worker.src.js (tools/wasm-audio/build.js) — руками не править. */\n');

// Фабрики двух сборок: быстрая (-O3) и совместимая (-Oz). Имя экспорта памяти
// у каждой сборки своё
['torrstream.wasm', 'torrstream.mvp'].forEach(function (name) {
  build(path.join(__dirname, 'libav-' + VER + '-' + name + '.src.js'),
    path.join(output, 'js/wasm-audio/libav-' + VER + '-' + name + '.js'), 57,
    '/* libav.js ' + VER + ' (' + name + '), фабрика Emscripten под Chrome 57 — tools/wasm-audio/build.js. */\n',
    'if (typeof globalThis === "undefined") self.globalThis = self;\n', function (code) {
      var memory = /wasmMemory=wasmExports\["\w+"\];/.exec(code);
      var read = 'return Promise.all([]).then(step)})}()}Module.ff_read_frame_multi=';
      if (!memory || code.indexOf(read) < 0) throw new Error('Изменилась сборка LibAV (' + name + ')');
      return code.replace(memory[0], memory[0] + 'Module["torrstreamMemory"]=wasmMemory;').replace(read,
        'return Promise.all([]).then(step)})}().catch(function(e){' +
        'if(opts.copyoutPacket==="ptr")Object.keys(outPackets).forEach(function(k){outPackets[k].forEach(av_packet_free_js)});' +
        'av_packet_unref(pkt);throw e})}Module.ff_read_frame_multi=');
    });
});
