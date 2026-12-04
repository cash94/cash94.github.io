'use strict';

(function (scope) {
  var CORE = 'ffmpeg-core-0.12.0-mvp';
  var VIDEO_CODEC = 'avc1.42C028';
  var AUDIO_CODEC = 'mp4a.40.2';
  var RANGE_SIZE = 1 << 20;

  function rangeReader(url, size, auth) {
    var cache = [];
    return function (out, offset, length, position) {
      var copied = 0;
      while (copied < length) {
        var start = Math.floor(position / RANGE_SIZE) * RANGE_SIZE;
        var i, entry = null;
        for (i = 0; i < cache.length; i++) if (cache[i].start === start) { entry = cache.splice(i, 1)[0]; break; }
        if (!entry) {
          var end = Math.min(start + RANGE_SIZE, size) - 1;
          var xhr = new XMLHttpRequest();
          xhr.open('GET', url, false);
          xhr.responseType = 'arraybuffer';
          xhr.timeout = 15000;
          xhr.setRequestHeader('Range', 'bytes=' + start + '-' + end);
          if (auth) xhr.setRequestHeader('Authorization', auth);
          xhr.send();
          if (xhr.status !== 206 || !xhr.response || xhr.response.byteLength !== end - start + 1) {
            throw new Error('TorrServer не отдал диапазон (HTTP ' + xhr.status + ')');
          }
          entry = { start: start, bytes: new Uint8Array(xhr.response) };
        }
        cache.push(entry);
        if (cache.length > 8) cache.shift();
        var at = position - start;
        var count = Math.min(length - copied, entry.bytes.length - at);
        out.set(entry.bytes.subarray(at, at + count), offset + copied);
        position += count;
        copied += count;
      }
      return copied;
    };
  }

  function loadCore(factory, binary) {
    return factory({ wasmBinary: binary });
  }

  function hdrLut(transfer) {
    var size = 17;
    var rows = ['LUT_3D_SIZE ' + size];
    var linear = [];
    for (var i = 0; i < size; i++) {
      var value = i / (size - 1);
      if (transfer === 'HLG') {
        linear.push(value <= 0.5 ? value * value / 3 : (Math.exp((value - 0.55991073) / 0.17883277) + 0.28466892) / 12);
      } else {
        // SMPTE ST 2084 EOTF, expressed in cd/m².
        var power = Math.pow(value, 32 / 2523);
        linear.push(10000 * Math.pow(Math.max(0, power - 3424 / 4096) / (2413 / 128 - 2392 / 128 * power), 16384 / 2610));
      }
    }
    function bt709(value) {
      value = Math.max(0, Math.min(1, value));
      return (value < 0.018 ? 4.5 * value : 1.099 * Math.pow(value, 0.45) - 0.099).toFixed(6);
    }
    for (var b = 0; b < size; b++) {
      for (var g = 0; g < size; g++) {
        for (var r = 0; r < size; r++) {
          var red = linear[r], green = linear[g], blue = linear[b];
          var luminance = 0.2627 * red + 0.6780 * green + 0.0593 * blue;
          var gain = transfer === 'HLG' ? 1000 * Math.pow(luminance, 0.2) : 1;
          luminance *= gain;
          var excess = Math.max(0, luminance - 75);
          gain *= (excess ? (75 + 25 * excess / (25 + excess)) / luminance : 1) / 100;
          rows.push(bt709(gain * (1.660491 * red - 0.587641 * green - 0.072850 * blue)) + ' ' +
            bt709(gain * (-0.124550 * red + 1.1329 * green - 0.008349 * blue)) + ' ' +
            bt709(gain * (-0.018151 * red - 0.100579 * green + 1.118730 * blue)));
        }
      }
    }
    return rows.join('\n') + '\n';
  }

  function makeEncoder(core, size, read, profile) {
    var input = core.FS.create('/video-input', 292);
    input.usedBytes = size;
    input.stream_ops = Object.create(input.stream_ops);
    input.stream_ops.read = function (stream, buffer, offset, length, position) {
      var available = Math.min(length, size - position);
      return available > 0 ? read(buffer, offset, available, position) : 0;
    };
    var parts, bytes, errors;
    var stdout = core.FS.getStream(1);
    stdout.stream_ops = Object.create(stdout.stream_ops);
    stdout.stream_ops.write = function (stream, buffer, offset, length) {
      parts.push(new Uint8Array(buffer.subarray(offset, offset + length)));
      bytes += length;
      return length;
    };
    core.setLogger(function (message) {
      if (message.type !== 'stderr') return;
      errors.push(message.message);
      if (errors.length > 6) errors.shift();
    });
    var scale = "scale=w='min(iw," + profile.width + ")':h='min(ih," + profile.height + ")':" +
      'force_original_aspect_ratio=decrease:force_divisible_by=2:flags=fast_bilinear';
    var filter = 'fps=24,' + scale;
    if (profile.hdr) {
      core.FS.writeFile('/hdr.cube', hdrLut(profile.hdr));
      filter += ':in_color_matrix=bt2020:out_range=full,format=gbrp16le,' +
        'lut3d=file=/hdr.cube:interp=trilinear,scale=out_color_matrix=bt709:out_range=limited';
    }
    filter += ',format=yuv420p';

    return function (time, duration, audio) {
      parts = []; bytes = 0; errors = [];
      var args = ['-hide_banner', '-loglevel', 'error', '-threads', '1', '-filter_threads', '1',
        '-probesize', '1048576', '-analyzeduration', '500000', '-skip_loop_filter', 'all',
        '-ss', time.toFixed(3), '-i', '/video-input',
        '-t', duration.toFixed(3), '-map', profile.videoStream === undefined ? '0:v:0' : '0:' + profile.videoStream, '-vf', filter,
        '-c:v', 'libx264', '-threads', '1', '-preset', 'ultrafast', '-tune', 'zerolatency',
        '-profile:v', 'baseline', '-level:v', '4.0', '-crf', '25', '-g', '48', '-video_track_timescale', '90000'];
      if (profile.hdr) args.push('-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv');
      if (audio >= 0) {
        args.push('-map', '0:a:' + audio, '-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', '160k', '-aac_coder', 'fast');
      }
      args.push('-movflags', '+frag_keyframe+empty_moov+default_base_moof', '-flush_packets', '1', '-f', 'mp4', 'pipe:1');
      var start = performance.now();
      var status;
      try { status = core.exec.apply(core, args); } finally { core.reset(); }
      if (status !== 0 || !bytes) throw new Error('FFmpeg WASM ' + status + ': ' + errors.join(' · '));
      var output = new Uint8Array(bytes), at = 0;
      parts.forEach(function (part) { output.set(part, at); at += part.length; });
      parts = null;
      return { bytes: output, ms: performance.now() - start };
    };
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { makeEncoder: makeEncoder, loadCore: loadCore };
    return;
  }

  var encode, options, cursor, playhead, audio, gen = 0, queued = false, paused = false, first = true, ended = false;

  function fail(error) {
    encode = null;
    scope.postMessage({ type: 'error', code: 'video', msg: 'HEVC → H.264: ' + (error.message || error) });
  }

  function produce() {
    queued = false;
    if (!encode || paused) return;
    var remaining = options.info.duration - cursor;
    if (remaining <= 0.02) {
      ended = true;
      scope.postMessage({ type: 'eof', gen: gen });
      return;
    }
    var duration = Math.min(remaining, first ? 2 : 4);
    var start = cursor;
    try {
      var result = encode(start, duration, audio);
      cursor += duration;
      first = false;
      scope.postMessage({ type: 'data', gen: gen, bytes: result.bytes, start: start, t: cursor }, [result.bytes.buffer]);
      scope.postMessage({ type: 'log', msg: 'HEVC → H.264 ×' + (duration * 1000 / result.ms).toFixed(2) });
    } catch (error) { fail(error); return; }
    schedule();
  }

  function schedule() {
    if (!queued && encode && !paused && !ended && (first || cursor - playhead < 10)) {
      queued = true;
      setTimeout(produce, 0);
    }
  }

  function position(m) {
    cursor = playhead = m.time || 0;
    gen = m.gen || 0;
    first = true;
    ended = false;
    if (m.audio !== undefined || m.type === 'audio') {
      var index = m.type === 'audio' ? m.index : m.audio;
      var tracks = options.info.audioTracks.length;
      audio = !tracks ? -1 : (index >= 0 && index < tracks ? index : 0);
    }
  }

  function open(m) {
    options = m;
    position(m);
    var profile = { width: m.width, height: m.height, hdr: m.info.hdr === 'PQ' || m.info.hdr === 'HLG' ? m.info.hdr : null };
    for (var i = 0; i < m.info.streams.length; i++) {
      var stream = m.info.streams[i];
      if (stream.type === 'video' && stream.codec === 'hevc') { profile.videoStream = stream.index; break; }
    }
    scope.importScripts(m.base + '/' + CORE + '.js');
    return scope.fetch(m.base + '/' + CORE + '.wasm').then(function (response) {
      if (!response.ok) throw new Error('Не удалось загрузить кодер (HTTP ' + response.status + ')');
      return response.arrayBuffer();
    }).then(function (binary) {
      return loadCore(scope.createFFmpegCore, binary);
    }).then(function (core) {
      encode = makeEncoder(core, m.info.size, rangeReader(m.url, m.info.size, m.auth), profile);
      var info = m.info;
      info.type = 'info'; info.rev = 'hevc-h264'; info.split = false; info.offset = 0;
      info.vCodec = VIDEO_CODEC; info.aCodec = audio >= 0 ? AUDIO_CODEC : '';
      info.audio = audio;
      info.dv = null; info.hdr = 'SDR';
      info.streams = info.streams.filter(function (stream) { return !stream.text; });
      scope.postMessage(info);
      reportAudio();
      schedule();
    });
  }

  function reportAudio() {
    var track = options.info.audioTracks[audio];
    if (track) scope.postMessage({ type: 'audio', from: track.codec, inCh: track.channels, to: 'aac', outCh: 2, codec: AUDIO_CODEC });
  }

  scope.onmessage = function (ev) {
    var m = ev.data;
    if (m.type === 'open') { Promise.resolve().then(function () { return open(m); }).catch(fail); return; }
    if (m.type === 'tick') playhead = m.time;
    else if (m.type === 'buffer') paused = m.paused;
    else if (m.type === 'seek' || m.type === 'audio') { position(m); if (m.type === 'audio') reportAudio(); }
    schedule();
  };
})(typeof self === 'object' ? self : null);
