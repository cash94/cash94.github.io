/* Сборка для старых браузеров (Chrome 53) из js-src/speedtest.js — tools/legacy-build/build.js. Руками не править. */
function asyncGeneratorStep(n, t, e, r, o, a, c) { try { var i = n[a](c), u = i.value; } catch (n) { return void e(n); } i.done ? t(u) : Promise.resolve(u).then(r, o); }
function _asyncToGenerator(n) { return function () { var t = this, e = arguments; return new Promise(function (r, o) { var a = n.apply(t, e); function _next(n) { asyncGeneratorStep(a, r, o, _next, _throw, "next", n); } function _throw(n) { asyncGeneratorStep(a, r, o, _next, _throw, "throw", n); } _next(void 0); }); }; }
var SpeedTest = function () {
  'use strict';

  var TIMEOUT_MS = 20000;
  var isRunning = false;
  var runningDirect = false;
  var abortController = null;
  function formatSpeed(bytesPerSecond) {
    var mbps = bytesPerSecond * 8 / (1024 * 1024);
    return mbps.toFixed(2) + ' Mbps';
  }
  function formatTime(ms) {
    return ms.toFixed(0) + ' мс';
  }
  function getAuthHeaders() {
    if (typeof window.getAuthHeaders === 'function') {
      return window.getAuthHeaders();
    }
    return {};
  }
  function measureTorrServerToServer(_x) {
    return _measureTorrServerToServer.apply(this, arguments);
  }
  function _measureTorrServerToServer() {
    _measureTorrServerToServer = _asyncToGenerator(function* (torrServerUrl) {
      var url = '/api/speedtest/measure-torrserver?url=' + encodeURIComponent(torrServerUrl);
      tsLog('📡 Запрос серверного замера:', url);
      var authHeaders = getAuthHeaders();
      updateSpeedtestStatus('torrserver', '0%');
      var simulated = 0;
      var progressInterval = setInterval(function () {
        if (simulated >= 90) return;
        simulated += 10;
        updateSpeedtestStatus('torrserver', simulated + '%');
      }, 2000);
      abortController = new AbortController();
      try {
        var response = yield fetch(url, {
          method: 'GET',
          headers: authHeaders,
          signal: abortController ? abortController.signal : null
        });
        clearInterval(progressInterval);
        if (!response.ok) {
          if (response.status === 401) {
            throw new Error('Ошибка авторизации TorrServer. Проверьте логин и пароль.');
          }
          var errorData = yield response.json();
          throw new Error(errorData.error || 'HTTP ' + response.status);
        }
        var result = yield response.json();
        updateSpeedtestStatus('torrserver', '100%');
        return {
          speedMbps: result.speedMbps,
          speedBytesPerSec: result.speedBytesPerSec,
          durationMs: result.durationMs,
          bytesReceived: result.bytesReceived,
          testCompleted: result.testCompleted,
          timeoutReached: result.timeoutReached
        };
      } catch (error) {
        clearInterval(progressInterval);
        if (error.name === 'AbortError') {
          throw new Error('Тест прерван');
        }
        throw error;
      }
    });
    return _measureTorrServerToServer.apply(this, arguments);
  }
  function isDirectMode() {
    if (window.AndroidJS) return true;
    var s = window.AppState;
    return !!(s && (s.transcodingOnOff || s.transcodingFullOnOff));
  }
  function measureServerToClient() {
    var testId = Date.now() + '_' + Math.random().toString(36).substr(2, 9);
    return measureDownload('/api/speedtest/download/' + testId, {}, 'client');
  }
  function measureTorrServerToClient(_x2) {
    return _measureTorrServerToClient.apply(this, arguments);
  }
  function _measureTorrServerToClient() {
    _measureTorrServerToClient = _asyncToGenerator(function* (torrServerUrl) {
      var headers = getAuthHeaders();
      headers['accept'] = 'application/octet-stream';
      try {
        return yield measureDownload(torrServerUrl + '/download/200', headers, 'direct');
      } catch (error) {
        if (error && error.status === 401) {
          throw new Error('Ошибка авторизации TorrServer. Проверьте логин и пароль.');
        }
        if (error && error.name === 'TypeError') {
          throw new Error('TorrServer недоступен с этого устройства напрямую');
        }
        throw error;
      }
    });
    return _measureTorrServerToClient.apply(this, arguments);
  }
  function measureDownload(_x3, _x4, _x5) {
    return _measureDownload.apply(this, arguments);
  }
  function _measureDownload() {
    _measureDownload = _asyncToGenerator(function* (url, headers, statusType) {
      var startTime = performance.now();
      var receivedLength = 0;
      abortController = new AbortController();
      var timeoutId = setTimeout(function () {
        if (abortController) {
          abortController.abort();
        }
        tsLog('⏱️ Таймаут 20 секунд, получено ' + (receivedLength / (1024 * 1024)).toFixed(0) + ' MB');
      }, TIMEOUT_MS);
      try {
        tsLog('📡 Замер скорости:', url);
        var response = yield fetch(url, {
          signal: abortController.signal,
          method: 'GET',
          headers: headers || {}
        });
        if (!response.ok) {
          var httpError = new Error('HTTP ' + response.status);
          httpError.status = response.status;
          throw httpError;
        }
        var reader = response.body.getReader();
        var lastProgress = 0;
        var TEST_FILE_SIZE = 200 * 1024 * 1024;
        while (true) {
          var result = yield reader.read();
          if (result.done) break;
          receivedLength += result.value.length;
          var progress = receivedLength / TEST_FILE_SIZE * 100;
          if (progress - lastProgress >= 10) {
            lastProgress = progress;
            updateSpeedtestStatus(statusType, Math.floor(progress) + '%');
          }
          if (receivedLength >= TEST_FILE_SIZE) {
            tsLog('✅ Получено 200 MB, останавливаемся');
            break;
          }
        }
        clearTimeout(timeoutId);
        var endTime = performance.now();
        var durationSec = (endTime - startTime) / 1000;
        if (durationSec <= 0) {
          throw new Error('Ошибка замера: время не определено');
        }
        if (receivedLength === 0) {
          throw new Error('Не удалось загрузить тестовый файл');
        }
        var speedBps = receivedLength / durationSec;
        return {
          speedMbps: formatSpeed(speedBps),
          speedBytesPerSec: speedBps,
          durationMs: endTime - startTime,
          bytesReceived: receivedLength,
          testCompleted: receivedLength >= TEST_FILE_SIZE,
          timeoutReached: false
        };
      } catch (error) {
        clearTimeout(timeoutId);
        if (error.name === 'AbortError') {
          var endTime = performance.now();
          var durationSec = (endTime - startTime) / 1000;
          var speedBps = receivedLength / durationSec;
          return {
            speedMbps: formatSpeed(speedBps),
            speedBytesPerSec: speedBps,
            durationMs: endTime - startTime,
            bytesReceived: receivedLength,
            testCompleted: false,
            timeoutReached: true
          };
        }
        throw error;
      } finally {
        abortController = null;
      }
    });
    return _measureDownload.apply(this, arguments);
  }
  var dialog = null;
  var dialogActs = [];
  var dialogFocus = 0;
  var dialogOpenedAt = 0;
  var cancelled = false;
  var lastUrl = '';
  function dlgEl(cls) {
    return dialog ? dialog.querySelector('.' + cls) : null;
  }
  function ensureDialog() {
    if (dialog) return dialog;
    dialog = document.createElement('div');
    dialog.id = 'speedtest-dialog';
    dialog.className = 'custom-filter-menu clock-zone-dialog speedtest-dialog hidden';
    dialog.innerHTML = '<div class="custom-filter-menu-backdrop"></div>' + '<div class="custom-filter-menu-panel" role="dialog" aria-label="Скорость соединения">' + '<div class="custom-filter-menu-title">Скорость соединения</div>' + '<div class="speedtest-lines">' + '<div class="speedtest-line speedtest-line-1"><span class="speedtest-name"></span><span class="speedtest-val"></span></div>' + '<div class="speedtest-line speedtest-line-2"><span class="speedtest-name">TorrStream → Клиент</span><span class="speedtest-val"></span></div>' + '</div>' + '<div class="speedtest-note"></div>' + '<div class="speedtest-actions"></div>' + '<button type="button" class="clock-zone-dialog-close" aria-label="Закрыть">×</button>' + '</div>';
    document.body.appendChild(dialog);
    dialog.addEventListener('click', function (e) {
      var t = e.target;
      if (t.classList.contains('custom-filter-menu-backdrop') || t.classList.contains('clock-zone-dialog-close')) {
        closeDialog();
        return;
      }
      var b = t.closest ? t.closest('.speedtest-act') : null;
      if (b) runAct(b.getAttribute('data-act'));
    });
    window.addEventListener('keydown', onDialogKey, true);
    return dialog;
  }
  function isDialogOpen() {
    return !!(dialog && !dialog.classList.contains('hidden'));
  }
  function key(name, kc) {
    return typeof isKeyPressed === 'function' && isKeyPressed(name, kc);
  }
  function onDialogKey(e) {
    if (!isDialogOpen()) return;
    var kc = e.keyCode || e.which;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (kc === 27 || key('BACK', kc) || key('EXIT', kc)) {
      closeDialog();
      return;
    }
    if (kc === 13 || key('OK', kc)) {
      if (e.repeat || Date.now() - dialogOpenedAt < 400) return;
      if (dialogActs[dialogFocus]) runAct(dialogActs[dialogFocus]);
      return;
    }
    var d = kc === 37 || key('LEFT', kc) ? -1 : kc === 39 || key('RIGHT', kc) ? 1 : 0;
    if (d && dialogActs[dialogFocus + d]) {
      dialogFocus += d;
      renderActs();
    }
  }
  function runAct(act) {
    if (act === 'again') runSpeedTest(lastUrl);else closeDialog();
  }
  function setActs(acts) {
    dialogActs = acts;
    dialogFocus = 0;
    renderActs();
  }
  function renderActs() {
    var box = dlgEl('speedtest-actions');
    if (!box) return;
    var names = {
      again: 'Повторить',
      close: 'Закрыть',
      cancel: 'Отменить'
    };
    var html = '';
    for (var i = 0; i < dialogActs.length; i++) {
      html += '<button type="button" class="speedtest-act' + (i === dialogFocus ? ' active' : '') + '" data-act="' + dialogActs[i] + '">' + names[dialogActs[i]] + '</button>';
    }
    box.innerHTML = html;
  }
  function openDialog() {
    ensureDialog().classList.remove('hidden');
    dialogOpenedAt = Date.now();
  }
  function closeDialog() {
    if (dialog) dialog.classList.add('hidden');
    if (isRunning) {
      cancelled = true;
      if (abortController) abortController.abort();
    }
  }
  function setLine(n, name, value) {
    var line = dlgEl('speedtest-line-' + n);
    if (!line) return;
    if (name !== null) line.querySelector('.speedtest-name').textContent = name;
    line.querySelector('.speedtest-val').textContent = value;
  }
  function setNote(text, isError) {
    var note = dlgEl('speedtest-note');
    if (!note) return;
    note.textContent = text;
    note.classList.toggle('is-error', !!isError);
  }
  function setClientLineVisible(visible) {
    var line = dlgEl('speedtest-line-2');
    if (line) line.style.display = visible ? '' : 'none';
  }
  function updateSpeedtestStatus(type, status) {
    if (type === 'client') setLine(2, null, status);else setLine(1, null, status);
    if (isRunning) setNote(type === 'client' ? 'Этап 2 из 2' : type === 'torrserver' ? 'Этап 1 из 2' : 'Идёт замер');
  }
  function showDirectResult(result, totalTime) {
    setLine(1, 'TorrServer → Клиент', result.speedMbps);
    var mb = (result.bytesReceived / (1024 * 1024)).toFixed(0);
    setNote('Общее время: ' + formatTime(totalTime) + ' · получено ' + mb + ' из 200 MB' + (result.timeoutReached ? ' (остановлено по таймауту 20 с)' : ''));
  }
  function showResults(torrResult, clientResult, totalTime) {
    setLine(1, 'TorrServer → TorrStream', torrResult.speedMbps);
    setLine(2, null, clientResult.speedMbps);
    setNote('Общее время: ' + formatTime(totalTime) + ' · тест 200 MB');
  }
  function showError(error) {
    setClientLineVisible(!runningDirect);
    setLine(1, null, '—');
    setLine(2, null, '—');
    setNote(error.message, true);
  }
  function runSpeedTest(_x6) {
    return _runSpeedTest.apply(this, arguments);
  }
  function _runSpeedTest() {
    _runSpeedTest = _asyncToGenerator(function* (torrServerUrl) {
      if (isRunning) {
        tsLog('Тест уже выполняется');
        return false;
      }
      lastUrl = torrServerUrl || '';
      cancelled = false;
      runningDirect = isDirectMode();
      openDialog();
      setClientLineVisible(!runningDirect);
      setLine(1, runningDirect ? 'TorrServer → Клиент' : 'TorrServer → TorrStream', '—');
      setLine(2, null, '—');
      if (!torrServerUrl || torrServerUrl.trim() === '') {
        showError(new Error('Укажите адрес TorrServer'));
        setActs(['close']);
        return false;
      }
      torrServerUrl = torrServerUrl.trim().replace(/\/$/, '');
      isRunning = true;
      var startTotalTime = performance.now();
      setActs(['cancel']);
      updateSpeedtestStatus(runningDirect ? 'direct' : 'torrserver', '0%');
      try {
        if (runningDirect) {
          var directResult = yield measureTorrServerToClient(torrServerUrl);
          if (cancelled) throw new Error('Тест прерван');
          var directTime = performance.now() - startTotalTime;
          if (!(directResult.bytesReceived > 0)) throw new Error('Не удалось загрузить тестовый файл');
          showDirectResult(directResult, directTime);
          tsLog('SpeedTest (напрямую) завершен:', {
            torrServerToClient: directResult.speedMbps,
            bytes: directResult.bytesReceived,
            totalTime: directTime.toFixed(0) + 'ms'
          });
          return true;
        }
        var torrResult = yield measureTorrServerToServer(torrServerUrl);
        if (cancelled) {
          throw new Error('Тест прерван');
        }
        setLine(1, null, torrResult.speedMbps);
        updateSpeedtestStatus('client', '0%');
        var clientResult = yield measureServerToClient();
        if (cancelled) throw new Error('Тест прерван');
        var totalTime = performance.now() - startTotalTime;
        showResults(torrResult, clientResult, totalTime);
        tsLog('SpeedTest завершен:', {
          torrServerToServer: torrResult.speedMbps,
          serverToClient: clientResult.speedMbps,
          totalTime: totalTime.toFixed(0) + 'ms'
        });
        return true;
      } catch (error) {
        if (cancelled) {
          tsLog('SpeedTest прерван');
          return false;
        }
        console.error('❌ SpeedTest ошибка:', error);
        showError(error);
        return false;
      } finally {
        isRunning = false;
        abortController = null;
        setActs(['again', 'close']);
      }
    });
    return _runSpeedTest.apply(this, arguments);
  }
  return {
    run: runSpeedTest
  };
}();
window.SpeedTest = SpeedTest;
