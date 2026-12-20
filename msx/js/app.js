// app.js - Инициализация приложения и обработчики событий
// ==================== КОНСТАНТЫ ====================
var APP_CONSTANTS = {
  DEBOUNCE_DELAY_MS: 300,
  CHECK_SERVER_TIMEOUT_MS: 500,
  FOCUS_RESTORE_DELAY_MS: 100,
  TOUCH_TAP_THRESHOLD_MS: 300,
  TOUCH_MOVE_THRESHOLD_PX: 10,
  INITIAL_CHECK_DELAY_MS: 1000,
  NAVIGATION_DELAY_MS: 300,
  DETAIL_HIDE_DELAY_MS: 250,
  FILTER_PANEL_DELAY_MS: 60,
  ZOOM_TOAST_DURATION_MS: 1500,
  JACRED_SAVE_DELAY_MS: 500
};

var CLICKABLE_SELECTORS = [
  'button', '.control-btn', '.play-btn', '.torrent-card', '.file-item',
  '.search-result-item', '.back-btn', '.settings-btn', '.view-tab',
  '#play-pause-btn', '#prev-episode-btn', '#next-episode-btn', '#rewind-btn', '#forward-btn',
  '#episodes-btn', '#tracks-btn', '#player-settings-btn', '#exit-player-btn',
  '.episode-item', '.audio-item', '.subtitle-item', '.player-menu-item', '.close-panel-btn', '.filter-select',
  '.filter-reset-btn', '.progress-continue-btn', '.detail-progress-btn',
  '#close-search', '#filter-toggle', '#search-btn',
  '#torrserver-tab-content', '#torrents-tab-content', '#player-tab-content', '#account-tab-content', '#sync-tab-content', '#other-tab-content', '#device-tab-content',
  '.menu-item', '.skip-button'
].join(', ');

// ==================== УТИЛИТЫ ====================
function debounce(fn, delay) {
  var timeoutId;
  return function () {
    var context = this, args = arguments;
    clearTimeout(timeoutId);
    timeoutId = setTimeout(function () {
      fn.apply(context, args);
    }, delay);
  };
}

function safeExecute(fn, errorMessage) {
  try {
    return fn();
  } catch (error) {
    console.error(errorMessage, error);
    return null;
  }
}

// Экраны торрентов и каталога остаются смонтированными. При переключении вкладок
// меняем только видимость и восстанавливаем позицию общего скролл-контейнера.
function showContentScreen(screen, restoreScrollTop) {
  // Страховка на случай, если шапку подняли поверх карточки (DetailTopbar в
  // home.js) и карточку закрыли мимо обычного пути. Шапка физически одна на всё
  // приложение, и оставленная внутри #detail-view она исчезла бы вместе с ним.
  if (window.DetailTopbar && typeof DetailTopbar.ensureHome === 'function') {
    DetailTopbar.ensureHome();
  }

  var torrentsScreen = getEl('content-torrents');
  var catalogScreen = getEl('content-catalog');
  var mainContainer = getEl('main-container');
  if (!torrentsScreen || !catalogScreen) return;

  if (typeof AppState !== 'undefined' && mainContainer &&
    (AppState.currentScreen === 'torrents' || AppState.currentScreen === 'catalog')) {
    AppState.contentScroll = AppState.contentScroll || {};
    AppState.contentScroll[AppState.currentScreen] = mainContainer.scrollTop;
  }

  // Уходящий экран убираем сразу: оба экрана лежат в общем потоке #main-container,
  // одновременно показать их нельзя — вторая вкладка встала бы под первой.
  // Поэтому плавно проявляем только приходящий, и только когда вкладка реально
  // сменилась (возврат из detail не должен мигать).
  var hasScreenFade = typeof Animations !== 'undefined' && typeof Animations.fadeIn === 'function';
  var incoming = screen === 'torrents' ? torrentsScreen : (screen === 'catalog' ? catalogScreen : null);
  var outgoing = incoming === torrentsScreen ? catalogScreen : torrentsScreen;
  var wasHidden = incoming ? incoming.hidden : false;

  if (hasScreenFade) Animations.resetFade(outgoing);
  outgoing.hidden = true;

  if (!incoming) {
    // Неизвестный экран — как раньше, прячем оба
    if (hasScreenFade) Animations.resetFade(torrentsScreen);
    torrentsScreen.hidden = true;
    catalogScreen.hidden = true;
  } else if (wasHidden && hasScreenFade) {
    // fadeIn сам снимает hidden и ведёт прозрачность от 0 к 1
    Animations.fadeIn(incoming, { duration: Animations.UI_FADE.screen });
  } else {
    if (hasScreenFade) Animations.resetFade(incoming);
    incoming.hidden = false;
  }

  // Шапка снова на экране: ползунок «Шапка» мог быть выставлен, пока она была
  // скрыта (панель «Внешний вид» открывают из настроек), — подгоняем по ширине
  if (typeof window.ensureTopbarFit === 'function') window.ensureTopbarFit();

  if (typeof AppState !== 'undefined') {
    AppState.currentScreen = screen;
    AppState.contentScroll = AppState.contentScroll || {};
    // При возврате из detail передаётся позиция каталога явно: detail не является
    // контентным экраном и не может обновить сохранённый scroll сам.
    if (typeof restoreScrollTop === 'number') {
      AppState.contentScroll[screen] = restoreScrollTop;
    }
  }

  requestAnimationFrame(function () {
    if (!mainContainer || typeof AppState === 'undefined' || !AppState.contentScroll) return;
    mainContainer.scrollTop = AppState.contentScroll[screen] || 0;
    if (typeof window.invalidateFocusCache === 'function') window.invalidateFocusCache();
  });
}
window.showContentScreen = showContentScreen;

// ==================== СОСТОЯНИЕ ====================
var hideClockEnabled = false;
var addToDbEnabled = true;
var transcodingOnOff = false;
var multiChannelEnabled = false;
var dvPreferred = false;
var detailView = getEl('detail-view');

// ==================== ИНИЦИАЛИЗАЦИЯ ====================
function initialServerCheck() {
  setTimeout(function () {
    var torrserverUrlInput = getEl('torrserver-url');
    if (torrserverUrlInput && torrserverUrlInput.value && torrserverUrlInput.value.trim() !== '') {
      tsLog('🔍 Автоматическая проверка сервера...');
      if (typeof checkServer === 'function') checkServer(true);
    } else {
      tsLog('ℹ️ URL сервера не задан, пробуем использовать SERVER_URL с портом 8090');
      safeExecute(function () {
        var serverUrl = SERVER_URL;
        var urlObj = new URL(serverUrl);
        urlObj.port = '8090';
        var torrserverUrl = urlObj.toString().replace(/\/$/, '');
        tsLog('🔄 Автоматически установлен URL TorrServer:', torrserverUrl);
        if (torrserverUrlInput) torrserverUrlInput.value = torrserverUrl;
        if (typeof checkServer === 'function') checkServer(true);
      }, '❌ Ошибка при парсинге SERVER_URL');
    }
  }, APP_CONSTANTS.INITIAL_CHECK_DELAY_MS);
}

async function init() {
  try {
    tsLog('🚀 Начало инициализации приложения');

    safeExecute(loadClientConfig, '❌ Ошибка загрузки конфигурации');
    checkAppVersion();

    if (!window.AndroidJS) {
      setupVideoPlayerControls();
      setupClockVisibility();
    }

    setupNavigation();
    setupSearch();
    setupFavoritesTab();
    setupSearchFilters();
    setupServerCheck();
    setupAuth();
    setupPlayerAutoHide();
    setupTouchControls(getEl('seek-slider'), getEl('volume-slider'));
    setupFullscreen();
    setupAutoFullscreen();
    setupSpeedTest();


    initialServerCheck();
    setupCheckboxes();
    initJacredUrlStorage();
    setupConfigMenu();

    if (typeof AppState !== 'undefined') {
      AppState.addToDbEnabled = addToDbEnabled;
      AppState.multiChannelEnabled = multiChannelEnabled;
      tsLog('📦 AppState.addToDbEnabled =', AppState.addToDbEnabled);
      tsLog('🎵 AppState.multiChannelEnabled =', AppState.multiChannelEnabled);
    }
    initDolbyVisionCheck();

    tsLog('✅ Инициализация приложения завершена');
  } catch (error) {
    console.error('❌ Критическая ошибка при инициализации:', error);
    showInitError();
  }
}

function setupVideoPlayerControls() {
  var requiredElements = [
    'seek-slider', 'volume-slider', 'play-pause-btn',
    'exit-player-btn', 'player-overlay', 'video-player'
  ];
  var modes = ['contain', 'fill', 'cover', 'zoom', 'none'];
  var modeIndex = 0;
  var video = getEl('video-player');

  if (!video) {
    console.error('Video player element not found');
    return;
  }

  // Режим масштаба задаётся прямоугольником самого <video>, а не object-fit. На
  // части ТВ (Hisense Vidaa) видео выводит аппаратный слой: он берёт у элемента
  // только положение и размер в пикселях, а object-fit не видит — кнопка там
  // переключала режимы вхолостую. Проверка на Vidaa тестовым видео показала:
  // object-fit не работает ни в одном режиме, а рамка нужного размера — во всех
  // четырёх. Так
  // что каждый режим — своя рамка (applyVideoBox), а object-fit: fill только
  // вписывает кадр в неё; в обычном браузере результат тот же.
  var zoomMode = 'contain';
  // «Увеличить»: кадр больше «С полосами» во столько раз, чтобы фильм 2,40:1 с
  // впечатанными в кадр 16:9 чёрными полосами заполнил экран по высоте. Где
  // кончается изображение, плеер не знает (пикселей видео на ТВ страница не
  // видит), поэтому коэффициент фиксированный: 2,40 / (16/9) = 1,35
  var ZOOM_FACTOR = 2.4 / (16 / 9);
  var FIT_CLASSES = ['video-object-fit-contain', 'video-object-fit-fill',
    'video-object-fit-cover', 'video-object-fit-none'];

  function setFitClass(fit) {
    for (var i = 0; i < FIT_CLASSES.length; i++) video.classList.remove(FIT_CLASSES[i]);
    video.classList.add('video-object-fit-' + fit);
  }

  // На весь экран развёрнут сам <video> (часть ТВ-браузеров, мобильный Chrome):
  // размер и место ему тогда задаёт браузер (стили :fullscreen с !important),
  // наша рамка не действует, и режим держится только на object-fit
  function videoItselfFullscreen() {
    return (document.fullscreenElement || document.webkitFullscreenElement) === video;
  }

  function applyVideoBox() {
    var st = video.style;
    var ps = getEl('player-screen');
    var cw = (ps && ps.clientWidth) || window.innerWidth;
    var ch = (ps && ps.clientHeight) || window.innerHeight;
    var vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh || !cw || !ch || videoItselfFullscreen()) {
      st.position = st.left = st.top = st.width = st.height = st.maxWidth = st.maxHeight = '';
      // Прямоугольник не посчитан (размер кадра ещё неизвестен) или не действует
      // (полноэкранный <video>) — режим целиком на object-fit, в том числе none
      // для «Оригинала»; у «Увеличить» своего object-fit нет — ближе всего cover
      setFitClass(zoomMode === 'zoom' ? 'cover' : zoomMode);
      return;
    }
    // Рамка уже нужного размера — кадр просто вписывается в неё. Для «С полосами»,
    // «Обрезки» и «Оригинала» у рамки пропорции кадра, и fill ничего не искажает;
    // для «Растянуть» рамка — весь экран. Заодно старые WebView (Chrome 66 на ТВ)
    // не видят object-fit: none, с которым картинка «Оригинала» сыпалась на пиксели
    setFitClass('fill');
    var w, h;
    if (zoomMode === 'fill') {
      w = cw;
      h = ch;
    } else {
      var r = zoomMode === 'cover' ? Math.max(cw / vw, ch / vh)
        : zoomMode === 'none' ? 1
        : zoomMode === 'zoom' ? Math.min(cw / vw, ch / vh) * ZOOM_FACTOR
        : Math.min(cw / vw, ch / vh);
      w = Math.round(vw * r);
      h = Math.round(vh * r);
    }
    st.position = 'absolute';
    st.maxWidth = 'none';
    st.maxHeight = 'none';
    st.width = w + 'px';
    st.height = h + 'px';
    st.left = Math.round((cw - w) / 2) + 'px';
    st.top = Math.round((ch - h) / 2) + 'px';
  }

  function setVideoObjectFit(mode) {
    zoomMode = mode;
    applyVideoBox();   // и прямоугольник, и класс object-fit
  }

  // Прямоугольник зависит от размера кадра и экрана: новый ролик или серия,
  // смена качества в потоке, поворот/resize окна, вход в полный экран
  video.addEventListener('loadedmetadata', applyVideoBox);
  video.addEventListener('resize', applyVideoBox);
  window.addEventListener('resize', applyVideoBox);
  document.addEventListener('fullscreenchange', applyVideoBox);
  document.addEventListener('webkitfullscreenchange', applyVideoBox);

  // «Запоминать масштаб» (раздел «Плеер» и шестерёнка): режим кнопки переживает
  // перезапуск приложения. На Tizen с AVPlay отдельно делать ничего не нужно:
  // его слой повторяет рамку <video> (tizen-avplay.js, syncRect/cropRect) и
  // выставляется заново после старта кадра (rectAfterStart) — Tizen 9 рамку,
  // заданную до play(), не держит. Внутри одного запуска режим и так общий
  // для всех роликов: zoomMode при новом видео не сбрасывается
  var savedZoom = getRememberedZoomMode();
  if (savedZoom) modeIndex = modes.indexOf(savedZoom);
  setVideoObjectFit(savedZoom || 'contain');
  window.getVideoZoomMode = function () { return zoomMode; };

  var zoomBtn = getEl('zoom-mode-btn');
  if (zoomBtn) {
    zoomBtn.onclick = function () {
      modeIndex = (modeIndex + 1) % modes.length;
      setVideoObjectFit(modes[modeIndex]);
      rememberZoomMode(modes[modeIndex]);
      var modeNames = {
        'contain': 'С полосами',
        'fill': 'Растянуть',
        'cover': 'Обрезка',
        'zoom': 'Увеличить',
        'none': 'Оригинал'
      };
      showToast(modeNames[modes[modeIndex]]);
    };
  }

  var missingElements = requiredElements.filter(function (el) { return !getEl(el); });
  if (missingElements.length > 0) {
    console.warn('⚠️ Отсутствуют DOM элементы:', missingElements);
  }

  var seekSlider = getEl('seek-slider');
  var volumeSlider = getEl('volume-slider');
  var playPauseBtn = getEl('play-pause-btn');
  var exitPlayerBtn = getEl('exit-player-btn');
  var overlay = getEl('player-overlay');

  if (seekSlider) {
    seekSlider.value = 0;
    seekSlider.max = 100;
    setupSeekSliderEvents(seekSlider, video);
  }
  if (volumeSlider) volumeSlider.value = 1;
  if (playPauseBtn && video) setupPlayPauseButton(playPauseBtn, video);
  if (volumeSlider && video) setupVolumeSlider(volumeSlider, video);
  if (exitPlayerBtn) setupExitButton(exitPlayerBtn);

  if (typeof setupEpisodesButton === 'function') setupEpisodesButton();
  if (typeof setupAudioButton === 'function') setupAudioButton();
  if (typeof setupSubtitlesButton === 'function') setupSubtitlesButton();
  if (typeof setupTracksButton === 'function') setupTracksButton();
  if (typeof setupPlayerSettingsButton === 'function') setupPlayerSettingsButton();
  if (typeof setupSeekButtons === 'function') setupSeekButtons();

  setupEpisodeNavigation();
  if (video) setupVideoEvents(video, volumeSlider, seekSlider);
  // Строка буфера включается в шестерёнке плеера и помнится между запусками
  try { AppState.bufferHidden = localStorage.getItem('playerBufferHidden') === 'true'; } catch (e) { }
  if (overlay) setupOverlayControls(overlay);

  var savedVolume = localStorage.getItem('playerVolume');
  if (savedVolume !== null && video) {
    video.volume = parseFloat(savedVolume);
    if (volumeSlider) volumeSlider.value = video.volume;
  }
}

// durationMs — для подсказок длиннее зума (config.js: applyServerHlsOff)
function showToast(message, durationMs) {
  var toast = document.createElement('div');
  toast.textContent = message;
  toast.style.cssText = 'position:fixed;bottom:20%;left:50%;transform:translateX(-50%);background:rgba(0,0,0,0.8);color:white;padding:8px 16px;border-radius:8px;z-index:9999;font-size:14px;pointer-events:none;';
  // В полноэкранном режиме виден только полноэкранный элемент и его потомки
  var host = (typeof window.getOverlayHost === 'function') ? window.getOverlayHost() : document.body;
  host.appendChild(toast);
  setTimeout(function () {
    if (toast && toast.remove) toast.remove();
    else if (toast && toast.parentNode) toast.parentNode.removeChild(toast);
  }, durationMs || APP_CONSTANTS.ZOOM_TOAST_DURATION_MS);
}

/**
 * Крупный баннер об ошибке — замена alert() в путях воспроизведения и поиска.
 *
 * alert() на телевизоре бесполезен: WebView либо не показывает его вовсе, либо
 * рисует системный диалог, который не виден в полноэкранном режиме и не
 * управляется пультом. Поэтому ошибки, которые пользователь ОБЯЗАН увидеть
 * (TorrServer недоступен, Jacred не отвечает), показываем своим блоком.
 *
 * showToast для этого мелковат — он про мимолётные подсказки вроде зума.
 * Здесь крупный шрифт, красная рамка и время показа подлиннее.
 *
 * Хост берём через getOverlayHost(): в полноэкранном режиме браузер рисует
 * только полноэкранный элемент и его потомков, и баннер в body был бы не виден.
 */
var ERROR_BANNER_ID = 'app-error-banner';
var ERROR_BANNER_MS = 6000;
var errorBannerTimer = null;

function showErrorBanner(message, detail) {
  if (!message) return;
  // Экран предзагрузки, оставленный до первого кадра, закрыл бы баннер
  if (typeof window.releasePreloadScreen === 'function') window.releasePreloadScreen(true);

  var host = (typeof window.getOverlayHost === 'function') ? window.getOverlayHost() : document.body;
  if (!host) return;

  // Второй баннер поверх первого не копим — заменяем текст
  var banner = document.getElementById(ERROR_BANNER_ID);
  if (banner && banner.parentNode !== host) {
    if (banner.remove) banner.remove(); else banner.parentNode.removeChild(banner);
    banner = null;
  }
  if (!banner) {
    banner = document.createElement('div');
    banner.id = ERROR_BANNER_ID;
    banner.style.cssText =
      'position:fixed;top:12%;left:50%;transform:translateX(-50%);' +
      'max-width:80%;box-sizing:border-box;' +
      'background:rgba(20,10,10,0.96);border:2px solid #ff5050;border-radius:16px;' +
      'padding:20px 32px;text-align:center;z-index:10060;pointer-events:none;' +
      'box-shadow:0 8px 40px rgba(0,0,0,0.6);';
    host.appendChild(banner);
  }

  banner.innerHTML =
    '<div style="font-size:22px;font-weight:600;color:#ff8a8a;line-height:1.3">' +
    escapeBannerText(message) + '</div>' +
    (detail ? '<div style="font-size:15px;color:#c8c8c8;margin-top:10px;line-height:1.35">' +
      escapeBannerText(detail) + '</div>' : '');

  if (errorBannerTimer) clearTimeout(errorBannerTimer);
  errorBannerTimer = setTimeout(function () {
    errorBannerTimer = null;
    var b = document.getElementById(ERROR_BANNER_ID);
    if (!b) return;
    if (b.remove) b.remove(); else if (b.parentNode) b.parentNode.removeChild(b);
  }, ERROR_BANNER_MS);
}

function escapeBannerText(s) {
  return String(s == null ? '' : s).replace(/[&<>]/g, function (m) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[m];
  });
}

window.showErrorBanner = showErrorBanner;

// ==================== ПРОВЕРКА ВЕРСИИ ====================
function checkAppVersion() {
  bgFetch('/api/version')   // через фоновый поток
    .then(function (response) { return response.json(); })
    .then(function (data) {
      var serverVersion = data.version;
      var currentVersion = AppState.currentVersion;
      if (serverVersion !== currentVersion) {
        console.warn('⚠️ Версии не совпадают: локальная ' + currentVersion + ', серверная ' + serverVersion);
        var sectionTitle = document.querySelector('.section-title-header');
        if (sectionTitle && !document.querySelector('.version-warning')) {
          var warningBlock = document.createElement('div');
          warningBlock.className = 'version-warning';
          warningBlock.style.cssText = 'color: #ff4444; font-size: 14px; margin-top: 8px; text-align: center;';
          warningBlock.textContent = 'Требуется обновить TorrStream. Версия сервера ' + serverVersion + ', версия клиента ' + currentVersion;
          sectionTitle.parentNode.insertBefore(warningBlock, sectionTitle.nextSibling);
        }
      }
    })
    .catch(function (error) { console.error('❌ Ошибка проверки версии:', error); });
}

// ==================== ОБРАБОТЧИКИ ПЛЕЕРА ====================
function setupSeekSliderEvents(seekSlider, videoPlayer) {
  var currentTimeEl = getEl('current-time');
  var loadingOverlay = getEl('loading-player-overlay');
  var loadingTimeEl = getEl('loading-time');

  // Переменная для отслеживания начального значения ползунка при начале перетаскивания
  var seekStartValue = 0;

  seekSlider.addEventListener('mousedown', function () {
    if (typeof AppState !== 'undefined') {
      AppState.isSliderDragging = true;
      AppState.suppressTimeUpdate = true;
    }
    // Запоминаем значение в момент начала перетаскивания
    seekStartValue = parseFloat(seekSlider.value) || 0;
    if (typeof resetMouseIdleTimer === 'function') resetMouseIdleTimer();
  });

  seekSlider.addEventListener('touchstart', function () {
    if (typeof AppState !== 'undefined') {
      AppState.isSliderDragging = true;
      AppState.suppressTimeUpdate = true;
    }
    // Запоминаем значение в момент начала перетаскивания
    seekStartValue = parseFloat(seekSlider.value) || 0;
    if (typeof resetMouseIdleTimer === 'function') resetMouseIdleTimer();
  });

  seekSlider.addEventListener('input', function (e) {
    var newPreviewTime = parseFloat(e.target.value);
    if (isFinite(newPreviewTime)) {
      if (typeof AppState !== 'undefined') {
        AppState.previewTime = newPreviewTime;
      }
      if (currentTimeEl) currentTimeEl.textContent = formatTime(newPreviewTime);
      if (typeof AppState !== 'undefined' && (AppState.isSeeking || (loadingOverlay && loadingOverlay.classList.contains('active')))) {
        if (loadingTimeEl) loadingTimeEl.textContent = formatTime(newPreviewTime);
      }

      // ПОКАЗЫВАЕМ ОВЕРЛЕЙ ПЕРЕМОТКИ ПРИ ПЕРЕТАСКИВАНИИ ПОЛЗУНКА
      if (typeof window.showSeekOverlay === 'function') {
        // Определяем направление на основе сравнения с начальным значением
        var direction = newPreviewTime >= seekStartValue ? 1 : -1;
        window.showSeekOverlay(newPreviewTime, direction);
      }
    }
    if (typeof resetMouseIdleTimer === 'function') resetMouseIdleTimer();
  });

  seekSlider.addEventListener('change', async function (e) {
    var targetAbsoluteTime = parseFloat(e.target.value);
    if (typeof AppState !== 'undefined') {
      AppState.isSliderDragging = false;
      AppState.previewTime = targetAbsoluteTime;
      AppState.suppressTimeUpdate = true;
    }

    // СКРЫВАЕМ ОВЕРЛЕЙ С ЗАДЕРЖКОЙ после окончания перетаскивания
    if (typeof window.scheduleHideSeekOverlay === 'function') {
      window.scheduleHideSeekOverlay();
    }

    if (!isFinite(targetAbsoluteTime) || targetAbsoluteTime < 0) {
      if (typeof AppState !== 'undefined') {
        AppState.previewTime = null;
        AppState.suppressTimeUpdate = false;
      }
      return;
    }
    tsLog('🎚️ Seek to: ' + formatTime(targetAbsoluteTime));

    if (!AppState || !AppState.hls) {
      if (videoPlayer) {
        videoPlayer.currentTime = targetAbsoluteTime - (AppState && AppState.seekOffset || 0);
      }
      if (typeof AppState !== 'undefined') {
        AppState.previewTime = null;
        AppState.suppressTimeUpdate = false;
      }
      if (typeof updateTimeDisplay === 'function') updateTimeDisplay();
      if (typeof resetMouseIdleTimer === 'function') resetMouseIdleTimer();
      return;
    }

    if (typeof seekStream === 'function') {
      await seekStream(targetAbsoluteTime, 'slider');
    }
    if (typeof resetMouseIdleTimer === 'function') resetMouseIdleTimer();
  });

  seekSlider.addEventListener('mouseup', function () {
    // СКРЫВАЕМ ОВЕРЛЕЙ С ЗАДЕРЖКОЙ
    if (typeof window.scheduleHideSeekOverlay === 'function') {
      window.scheduleHideSeekOverlay();
    }

    setTimeout(function () {
      if (!AppState || !AppState.isSliderDragging) return;
      if (typeof AppState !== 'undefined') {
        AppState.isSliderDragging = false;
        if (!AppState.isSeeking) {
          AppState.previewTime = null;
          AppState.suppressTimeUpdate = false;
        }
      }
      if (typeof updateTimeDisplay === 'function') updateTimeDisplay();
    }, 200);
    if (typeof resetMouseIdleTimer === 'function') resetMouseIdleTimer();
  });

  seekSlider.addEventListener('touchend', function () {
    // СКРЫВАЕМ ОВЕРЛЕЙ С ЗАДЕРЖКОЙ
    if (typeof window.scheduleHideSeekOverlay === 'function') {
      window.scheduleHideSeekOverlay();
    }

    setTimeout(function () {
      if (!AppState || !AppState.isSliderDragging) return;
      if (typeof AppState !== 'undefined') {
        AppState.isSliderDragging = false;
        if (!AppState.isSeeking) {
          AppState.previewTime = null;
          AppState.suppressTimeUpdate = false;
        }
      }
      if (typeof updateTimeDisplay === 'function') updateTimeDisplay();
    }, 200);
    if (typeof resetMouseIdleTimer === 'function') resetMouseIdleTimer();
  });
}

function setupPlayPauseButton(playPauseBtn, videoPlayer) {
  playPauseBtn.addEventListener('click', function (e) {
    var loadingOverlay = getEl('loading-player-overlay');
    if (AppState && (AppState.isSeeking || (loadingOverlay && loadingOverlay.classList.contains('active')))) {
      e.preventDefault();
      return;
    }
    if (videoPlayer.paused) {
      videoPlayer.play().then(function () {
        if (typeof updatePlayPauseButton === 'function') updatePlayPauseButton();
      }).catch(function () { });
    } else {
      videoPlayer.pause();
      if (typeof updatePlayPauseButton === 'function') updatePlayPauseButton();
    }
    if (typeof resetMouseIdleTimer === 'function') resetMouseIdleTimer();
  });
}

function setupVolumeSlider(volumeSlider, videoPlayer) {
  volumeSlider.addEventListener('input', function (e) {
    var loadingOverlay = getEl('loading-player-overlay');
    if (AppState && (AppState.isSeeking || (loadingOverlay && loadingOverlay.classList.contains('active')))) return;
    var vol = parseFloat(e.target.value);
    videoPlayer.volume = vol;
    if (vol > 0 && videoPlayer.muted) {
      videoPlayer.muted = false;
    }
    if (typeof resetMouseIdleTimer === 'function') resetMouseIdleTimer();
    localStorage.setItem('playerVolume', vol);
  });
}

function setupExitButton(exitPlayerBtn) {
  exitPlayerBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    if (typeof showDetailView === 'function') showDetailView(currentTimecodeData.fileId);
    if (typeof resetMouseIdleTimer === 'function') resetMouseIdleTimer();
    if (typeof window.exitPlayer === 'function') window.exitPlayer();
  });
}

function setupEpisodeNavigation() {
  var prevEpisodeBtn = getEl('prev-episode-btn');
  var nextEpisodeBtn = getEl('next-episode-btn');

  if (prevEpisodeBtn) {
    prevEpisodeBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (typeof prevEpisode === 'function') prevEpisode();
      if (typeof resetMouseIdleTimer === 'function') resetMouseIdleTimer();
    });
  }
  if (nextEpisodeBtn) {
    nextEpisodeBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (typeof nextEpisode === 'function') nextEpisode();
      if (typeof resetMouseIdleTimer === 'function') resetMouseIdleTimer();
    });
  }
}

function setupVideoEvents(videoPlayer, volumeSlider, seekSlider) {
  var handlers = {
    volumechange: function () {
      if (volumeSlider) volumeSlider.value = videoPlayer.volume;
      if (typeof resetMouseIdleTimer === 'function') resetMouseIdleTimer();
      localStorage.setItem('playerVolume', videoPlayer.volume);
    },
    timeupdate: function () {
      if (typeof isSeekHoldActive !== 'undefined' && isSeekHoldActive) return;
      if (AppState && (AppState.isSliderDragging || AppState.suppressTimeUpdate)) return;
      var totalDuration = (AppState && (AppState.originalDuration || AppState.expectedDuration)) || videoPlayer.duration;
      if (totalDuration && isFinite(totalDuration) && totalDuration > 0) {
        if (seekSlider) seekSlider.max = totalDuration;
        var absoluteTime = videoPlayer.currentTime + (AppState && AppState.seekOffset || 0);
        if (seekSlider) seekSlider.value = Math.min(absoluteTime, totalDuration);
        if (typeof updateTimeDisplay === 'function') updateTimeDisplay();
      }
    },
    loadedmetadata: function () {
      tsLog('📊 loadedmeta', videoPlayer.duration);
      if (AppState && AppState.expectedDuration && typeof forceUpdateDuration === 'function') {
        forceUpdateDuration(AppState.expectedDuration, AppState.originalDuration, AppState.seekOffset);
      }
      if (typeof resetMouseIdleTimer === 'function') resetMouseIdleTimer();
    },
    progress: function () {
      if (typeof updateBufferDisplay === 'function') updateBufferDisplay();
    },
    ended: function () {
      tsLog('🏁 Видео закончилось');
      if (typeof resetMouseIdleTimer === 'function') resetMouseIdleTimer();
    },
    // Иконка воспроизведения/паузы — по самому <video>: его ставит на паузу и
    // запускает не только кнопка (автозапуск, смена серии, перемотка)
    play: function () {
      if (typeof updatePlayPauseButton === 'function') updatePlayPauseButton();
    },
    pause: function () {
      if (typeof updatePlayPauseButton === 'function') updatePlayPauseButton();
    }
  };

  Object.keys(handlers).forEach(function (event) {
    videoPlayer.addEventListener(event, handlers[event]);
  });
}

/**
 * Тик строки буфера и проверки «Пропустить вступление / титры».
 *
 * Живёт ровно столько, сколько открыт плеер. Раньше здесь стоял вечный
 * setInterval на 300 мс: он просыпался больше трёх раз в секунду и на главной,
 * и в каталоге, и в настройках — только чтобы посмотреть на AppState и уснуть
 * обратно. На телевизоре это заметная фоновая работа за всю сессию.
 *
 * Цепочка на setTimeout обрывается сама, как только экран перестал быть
 * плеерным, поэтому отдельная «остановка» никому не нужна: достаточно позвать
 * startBufferUpdates() там, где плеер открывается.
 *
 * Условия !bufferHidden в тике нет намеренно: на нём же висит проверка
 * вступления и титров, и со скрытой строкой буфера (жёлтая кнопка на пульте)
 * кнопка «Пропустить» переставала появляться. Саму строку updateBufferDisplay
 * при скрытом буфере всё так же не перерисовывает.
 */
var BUFFER_TICK_MS = 300;
var bufferTickTimer = null;

function bufferTick() {
  bufferTickTimer = null;
  if (typeof AppState === 'undefined' || !AppState) return;
  if (AppState.currentScreen !== 'player') return;   // ушли из плеера — цепочка кончилась
  if (!AppState.isSeeking && typeof updateBufferDisplay === 'function') updateBufferDisplay();
  bufferTickTimer = setTimeout(bufferTick, BUFFER_TICK_MS);
}

function startBufferUpdates() {
  if (bufferTickTimer) return;   // уже идёт, второй цепочки не нужно
  bufferTick();
}
window.startBufferUpdates = startBufferUpdates;

/**
 * Показать/скрыть строку буфера и статистику TorrServer. Зовут шестерёнка
 * плеера (player.js: setupPlayerSettingsButton) и жёлтая кнопка пульта.
 */
function toggleBufferVisibility() {
  AppState.bufferHidden = !AppState.bufferHidden;
  try { localStorage.setItem('playerBufferHidden', AppState.bufferHidden ? 'true' : 'false'); } catch (e) { }
  if (!AppState.bufferHidden && typeof updateBufferDisplay === 'function') {
    updateBufferDisplay();
  } else {
    var bufferStats = getEl('buffer-stats');
    if (bufferStats) bufferStats.classList.add('hidden');
    var subtitleElement = getEl('player-subtitle');
    if (subtitleElement) subtitleElement.classList.add('hidden');
  }
  // Строка статистики TorrServer появилась или пропала — опрос /cache
  // переходит на секундный или десятисекундный шаг (torrserverstats.js)
  if (typeof refreshTorrentStatsCadence === 'function') refreshTorrentStatsCadence();
  if (typeof window.updatePlayerSettingsMenu === 'function') window.updatePlayerSettingsMenu();
  if (typeof resetMouseIdleTimer === 'function') resetMouseIdleTimer();
}
window.toggleBufferVisibility = toggleBufferVisibility;

function setupOverlayControls(overlay) {
  // Панель видна по .touch-active (или :hover мыши над видео). Гасит её один
  // таймер бездействия — resetMouseIdleTimer в player.js, его продлевают и
  // мышь, и пульт. Раньше здесь был второй, свой таймер на 3 с: его заводило
  // только движение мыши, а нажатия пульта не продлевали: после одного
  // mousemove панель гасла через 3 с, сколько ни нажимай. На Tizen так и было
  // посреди листания кнопок (курсора не видно, а событие, похоже, приходит),
  // на ПК это прятал :hover мыши над видео.
  function showControls() {
    if (typeof resetMouseIdleTimer === 'function') resetMouseIdleTimer();
    else overlay.classList.add('touch-active');
  }

  overlay.addEventListener('mousemove', function () {
    // Сразу после «Назад» движение HUD не показывает (player.js: mutePlayerMouse)
    if (typeof isPlayerMouseMuted === 'function' && isPlayerMouseMuted()) return;
    showControls();
    if (typeof resetMouseIdleTimer === 'function') resetMouseIdleTimer();
  });

  // Клик или касание по самому видео (не по кнопкам): одно — пауза и снятие
  // с паузы, два подряд — полный экран и выход из него (кнопки «Полный
  // экран» в панели больше нет). Одиночное ждёт VIDEO_DOUBLE_TAP_MS: иначе
  // двойной клик успевал бы поставить паузу и тут же снять её.
  var VIDEO_DOUBLE_TAP_MS = 300;
  var tapTimer = null;
  var tapStartX = 0, tapStartY = 0, lastTouchAt = 0;

  function anyPlayerPanelOpen() {
    if (typeof PLAYER_PANELS === 'undefined' || typeof isPlayerPanelOpen !== 'function') return false;
    for (var name in PLAYER_PANELS) if (isPlayerPanelOpen(name)) return true;
    return false;
  }

  function toggleVideoPause() {
    var vp = getEl('video-player');
    if (!vp) return;
    if (vp.paused) {
      var p = vp.play();
      if (p && typeof p.catch === 'function') p.catch(function () { });
    } else {
      vp.pause();
    }
    if (typeof updatePlayPauseButton === 'function') updatePlayPauseButton();
  }

  function videoTap() {
    // Открыта панель серий/звука/субтитров — нажатие мимо неё только
    // закрывает панель (клик закроет и обработчик на document)
    if (anyPlayerPanelOpen()) {
      if (typeof closePlayerPanels === 'function') closePlayerPanels();
      return;
    }
    if (tapTimer) {
      clearTimeout(tapTimer);
      tapTimer = null;
      if (typeof window.togglePlayerFullscreen === 'function') window.togglePlayerFullscreen();
      return;
    }
    tapTimer = setTimeout(function () {
      tapTimer = null;
      toggleVideoPause();
    }, VIDEO_DOUBLE_TAP_MS);
  }

  overlay.addEventListener('touchstart', function (e) {
    showControls();
    if (typeof resetMouseIdleTimer === 'function') resetMouseIdleTimer();
    if (e.touches.length === 1) {
      e.preventDefault();
      tapStartX = e.touches[0].clientX;
      tapStartY = e.touches[0].clientY;
    }
  }, { passive: false });

  overlay.addEventListener('touchend', function (e) {
    lastTouchAt = Date.now();
    if (typeof resetMouseIdleTimer === 'function') resetMouseIdleTimer();
    // По кнопкам и ползункам — их обрабатывает делегирование касаний
    if (e.target !== overlay) return;
    var t = e.changedTouches && e.changedTouches[0];
    if (t && (Math.abs(t.clientX - tapStartX) > 20 || Math.abs(t.clientY - tapStartY) > 20)) return;
    videoTap();
  });

  overlay.addEventListener('click', function (e) {
    if (e.target !== overlay) return;
    // Следом за касанием браузер может прислать и click — его не считаем
    if (Date.now() - lastTouchAt < 800) return;
    videoTap();
  });
}

// ==================== НАВИГАЦИЯ ====================
function setupNavigation() {
  var settingsBtn = getEl('settings-btn');
  if (settingsBtn) {
    settingsBtn.addEventListener('click', function () {
      var torrserverSection = getEl('torrserver-section');
      var configScreen = getEl('config-screen');
      // Куда вернёт «назад» из настроек, помнит стек переходов (nav.js): запись
      // кладём здесь, снимает её onBack (control.js). Повторное открытие поверх
      // уже открытых (ветка «сервер недоступен», torrents.js) стек склеит сам.
      if (window.Nav) Nav.push('config', { key: 'config' });
      if (torrserverSection) torrserverSection.style.display = 'none';
      // Вкладку — до показа экрана, иначе мелькала та, с которой ушли (control.js)
      if (configScreen && window.getComputedStyle(configScreen).display === 'none') {
        if (typeof window.resetConfigScreenTab === 'function') window.resetConfigScreenTab();
      }
      if (configScreen) {
        // Проявление как у вкладок (showContentScreen); fadeIn сам выставит display
        if (typeof Animations !== 'undefined' && typeof Animations.fadeIn === 'function') {
          Animations.fadeIn(configScreen, { display: 'flex', duration: Animations.UI_FADE.screen });
        } else {
          configScreen.style.display = 'flex';
        }
      }
      if (typeof AppState !== 'undefined') AppState.currentScreen = 'config';
      setTimeout(function () {
        if (typeof updateFocusableElements === 'function') updateFocusableElements();
        if (typeof setFocus === 'function') setFocus(0);
      }, APP_CONSTANTS.NAVIGATION_DELAY_MS);
    });
  }

  var backFromDetail = getEl('back-from-detail');
  if (backFromDetail) {
    backFromDetail.addEventListener('click', function () {
      tsLog('🔙 Возврат из детального просмотра');
      // Куда возвращаться, решает стек переходов (nav.js): под записью карточки
      // лежит то, откуда её открыли, — предыдущая карточка цепочки, раздача,
      // сетка, раздел или выдача поиска.
      var navLeft = window.Nav ? Nav.top() : null;
      var navTo = (navLeft && (navLeft.screen === 'detail' || navLeft.screen === 'torrent-detail'))
        ? Nav.pop(navLeft.screen) : null;
      var mainContainer = getEl('main-container');
      // Фон карточки здесь больше не сбрасываем: подложка должна оставаться на месте,
      // пока идёт затухание. Её снимает animations.js в конце анимации закрытия
      // (finishDetailHide), а ветки ниже, которые сразу открывают другую карточку,
      // делают это сами.
      var savedScroll = typeof AppState.backupScroll === 'number' ? AppState.backupScroll : 0;

      var currentTorrentHash = AppState && AppState.currentDetailItem ? AppState.currentDetailItem.hash : null;
      tsLog('🔍 Hash для восстановления:', currentTorrentHash);
      // Карточка раздачи закрывается — раздачу останавливаем (torrents.js)
      if (typeof window.dropOpenTorrentDetail === 'function') window.dropOpenTorrentDetail();

      // Детали раздачи, открытые из выдачи «Поиска торрентов», уходят обратно в
      // выдачу (ниже, ветка поиска): она не уничтожена, оверлей только спрятан.
      // Каталожную карточку под поиском перерисует hideSearchResults, когда до
      // неё дойдёт «назад», — по записи 'detail' в стеке.
      if (navLeft && navLeft.screen === 'torrent-detail' && navTo && navTo.screen === 'search') {
        AppState.playFromHash = false;
        AppState.isCatalogSerials = false;
      }

      // Запасной путь — карточку открыли в обход стека: в раздел, где мы были
      var target = navTo ? navTo.screen : null;
      if (!target) target = (AppState.inSearch === 'catalog' || AppState.inSearch === 'home') ? AppState.inSearch : 'torrents';
      tsLog('📍 «назад» из карточки →', target);

      // Предыдущая карточка той же цепочки (рекомендации, «Открыть карточку» из
      // раздачи): закрывать нечего, новая подменит текущую через beginDetailSwap.
      // resetDetailBackground здесь не зовём — он разобрал бы карточку, которая
      // ещё на экране; чисткой занимается сам showCatalogDetail / showDetail.
      if (target === 'detail' || target === 'torrent-detail') {
        setTimeout(function () {
          if (target === 'detail') window.showCatalogDetail(navTo.data.item, navTo.data.index || 0, null);
          else if (typeof window.showDetail === 'function') window.showDetail(navTo.data.torrent);
        }, APP_CONSTANTS.DETAIL_HIDE_DELAY_MS);
        return;
      }

      // Затухание запускаем сразу по нажатию «назад»: восстановление экрана ниже
      // (скролл, фокус) идёт параллельно, под уходящей карточкой — поэтому реакция
      // мгновенная, а сам переход плавный.
      //
      // Назад в выдачу поиска: карточку не гасим и экран под поиском не
      // показываем — выдача проявится поверх карточки сама (ветка 'search' в
      // restoreFocusAfterNavigation). Иначе между карточкой и выдачей мелькал
      // экран, с которого пришли в поиск.
      var backToSearch = target === 'search';
      if (!backToSearch) hideDetailView();
      if (mainContainer) mainContainer.style.pointerEvents = 'auto';

      var torrserverSection = getEl('torrserver-section');
      if (torrserverSection && !backToSearch) torrserverSection.style.display = 'block';

      var returnTo = target === 'grid' ? 'catalog' : target;
      // Прокрутка того экрана, куда возвращаемся, — из его записи в стеке
      if (navTo && navTo.restore && typeof navTo.restore.scrollTop === 'number') savedScroll = navTo.restore.scrollTop;
      // Под карточкой не бывает настроек, доната или плеера — но если стек так
      // говорит, лучше уйти в текущий раздел, чем в никуда
      if (['home', 'catalog', 'torrents', 'search'].indexOf(returnTo) === -1) {
        returnTo = (AppState.inSearch === 'catalog' || AppState.inSearch === 'home') ? AppState.inSearch : 'torrents';
      }
      var restoreCtx = { currentTorrentHash: currentTorrentHash, savedScroll: savedScroll, navEntry: navTo };

      // Без задержки DETAIL_HIDE_DELAY_MS: она нужна, пока карточка гаснет, а
      // здесь реакцией на «назад» и служит проявление выдачи
      if (backToSearch) {
        restoreFocusAfterNavigation('search', restoreCtx);
        return;
      }

      setTimeout(function () {
        if (typeof updateFocusableElements !== 'function' || typeof setFocus !== 'function') {
          console.error('❌ Функции навигации еще не загружены');
          return;
        }

        restoreFocusAfterNavigation(returnTo, restoreCtx);

        // Страховка: если ветка выше не тронула карточку, закрываем её здесь.
        // Повторный вызов ничего не перезапускает — анимация уже идёт.
        if (typeof Animations !== 'undefined') Animations.animateDetailHide();
      }, APP_CONSTANTS.DETAIL_HIDE_DELAY_MS);
    });
    AppState.isCatalogSearch = false;
  }
}

/**
 * Прячем детальный просмотр плавно.
 *
 * display:none ставит сама анимация в конце затухания (animations.js:
 * animateDetailHide). Прямое присваивание display:none обрывало бы затухание:
 * раньше все ветки ниже прятали элемент сразу, а Animations.animateDetailHide()
 * вызывался уже по скрытому — поэтому карточка закрывалась резко.
 */
function hideDetailView(opts) {
  if (typeof Animations !== 'undefined' && typeof Animations.animateDetailHide === 'function') {
    Animations.animateDetailHide(null, opts);
    return;
  }
  if (detailView) detailView.style.display = 'none';
}

// Прокрутку раздела запоминает его запись в стеке переходов (nav.js) в момент
// ухода из него. Общему AppState.backupScroll верить нельзя: пока открыт поиск
// или плеер, раздел скрыт и #main-container прокручен в ноль, а перерисовка
// карточки по дороге обратно (setupDetailLayout) записывает этот ноль поверх.
if (window.Nav) {
  var navScrollSnapshot = {
    snapshot: function () {
      var mc = getEl('main-container');
      return { scrollTop: mc ? mc.scrollTop : 0 };
    }
  };
  Nav.register('catalog', navScrollSnapshot);
  Nav.register('torrents', navScrollSnapshot);
}

function restoreFocusAfterNavigation(returnTo, context) {
  if (returnTo === 'catalog') {
    showContentScreen('catalog', context.savedScroll);

    if (typeof isCatalogRowsMode === 'function' && isCatalogRowsMode()) {
      hideDetailView();
      // Позицию ставим мгновенно: карточка только начала таять и ещё
      // непрозрачна, так что переезд к нужному ряду проходит незаметно.
      // Плавная прокрутка здесь доезжала бы уже сквозь полупрозрачную карточку.
      if (typeof window.withInstantScroll === 'function') window.withInstantScroll(restoreRowFocus);
      else restoreRowFocus();
      return;
    }

    // Сетка «Избранное», где в карточке сняли звёздочку, — перечитать
    // (reloadFavoritesGrid, catalog.js): иначе фильм остаётся в сетке
    if (catalogState.currentCatalog === 'favorites' && catalogState.favoritesGridStale &&
      typeof window.reloadFavoritesGrid === 'function') {
      hideDetailView();
      window.reloadFavoritesGrid();
      return;
    }

    // если каталог уже загружен и сетка в DOM — НЕ перерендериваем
    var catalogGrid = getEl('catalog-grid');
    if (catalogState.currentCatalog === AppState.backCurrentCatalog &&
      catalogState.items.length > 0 && catalogGrid && catalogGrid.children.length > 0) {

      hideDetailView();

      // Восстанавливаем скролл ДО фокусировки
      var mc = getEl('main-container');
      if (mc && typeof context.savedScroll === 'number') {
        mc.scrollTop = context.savedScroll;
      }

      // Фокус на нужную карточку без перерендера
      if (typeof window.ensureCatalogFocus === 'function') {
        window.ensureCatalogFocus(true);
      }
      return;
    }

    // Возвращаться не в чего: пустой ключ loadCatalog молча пропустит, и экран
    // останется без сетки и без фокуса. Лучше домой, чем в пустоту
    if (!AppState.backCurrentCatalog && !catalogState.items.length) {
      hideDetailView();
      if (typeof window.showCatalogList === 'function') window.showCatalogList();
      return;
    }

    // Только если каталог реально нужно загрузить заново
    window.loadCatalog(AppState.backCurrentCatalog).then(function () {
      // Карточка могла быть глубже первой страницы
      return typeof window.extendCatalogToSelected === 'function' ? window.extendCatalogToSelected() : null;
    }).then(function () {
      // Восстанавливаем скролл ДО фокусировки
      var mc = getEl('main-container');
      if (mc && typeof context.savedScroll === 'number') {
        mc.scrollTop = context.savedScroll;
      }
      hideDetailView();
      if (typeof window.ensureCatalogFocus === 'function') {
        if (typeof window.withInstantScroll === 'function') {
          window.withInstantScroll(function () { window.ensureCatalogFocus(true); });
        } else {
          window.ensureCatalogFocus(true);
        }
      }
    });
    return;
  }

  // Карточку открывали с главной (раньше это перехватывал home.js по флагу
  // detailFromHome — теперь место возврата знает стек)
  if (returnTo === 'home' && window.HomeScreen && typeof window.HomeScreen.show === 'function') {
    hideDetailView();
    window.HomeScreen.show({ restoreFocus: true });
    return;
  }

  if (returnTo === 'search') {
    if (typeof window.showSearchResults === 'function') {
      // Выдачу TMDB могли подменить раздачами («Поиск торрентов» из карточки):
      // вернуть её из памяти, иначе проявится пустой или чужой список
      if (typeof window.restoreSearchEntry === 'function') window.restoreSearchEntry(context && context.navEntry);
      // restoreCard — фокус на карточку, из которой открывали фильм, а не в строку.
      // Выдача проявляется ПОВЕРХ ещё видимой карточки, и прячем карточку, только
      // когда выдача закрыла экран. Раньше карточка гасла сразу, и сквозь
      // проявляющуюся выдачу было видно экран, с которого пришли в поиск.
      // Флаг — на случай, если за время проявления успеют уйти дальше: новую
      // карточку прятать нельзя (снимает showGlobalSearchDetail), а при выходе из
      // поиска карточку надо убрать сразу (hideSearchResults в torrents.js)
      AppState.detailUnderSearch = true;
      window.showSearchResults({
        restoreCard: true,
        onShown: function () {
          if (!AppState.detailUnderSearch) return;
          AppState.detailUnderSearch = false;
          hideDetailView();
        }
      });
      return;
    }
    if (typeof window.clearSearchResults === 'function') window.clearSearchResults();
    hideDetailView();
    return;
  }

  if (returnTo === 'torrents') {
    if (typeof window.clearSearchResultsContainer === 'function') window.clearSearchResultsContainer();
    showContentScreen('torrents');

    // Скролл восстанавливаем синхронно, ДО фокусировки, как в ветке каталога:
    // showContentScreen применяет его только в requestAnimationFrame, а
    // ensureTorrentFocus проверяет видимость карточки прямо сейчас. Иначе он
    // решает, что скроллить не нужно, а кадром позже rAF уводит список наверх.
    var mcTorrents = getEl('main-container');
    var savedTorrentsScroll = AppState.contentScroll ? AppState.contentScroll.torrents : null;
    if (mcTorrents && typeof savedTorrentsScroll === 'number') {
      mcTorrents.scrollTop = savedTorrentsScroll;
    }

    if (context.currentTorrentHash) {
      window.lastSelectedTorrentHash = context.currentTorrentHash;
      tsLog('💾 Сохранен hash для восстановления:', context.currentTorrentHash);
    }

    updateFocusableElements();

    if (typeof window.ensureTorrentFocus === 'function') {
      hideDetailView();
      window.ensureTorrentFocus(true);
      tsLog('🎯 Фокус восстановлен через ensureTorrentFocus');
      return;
    }

    var targetIndex = findTorrentCardIndex(context.currentTorrentHash);
    if (targetIndex === -1 && typeof lastSelectedTorrentIndex !== 'undefined') {
      targetIndex = findTorrentCardByIndex(lastSelectedTorrentIndex);
    }
    if (targetIndex === -1) {
      targetIndex = findFirstTorrentCardIndex();
    }

    setFocus(targetIndex !== -1 ? targetIndex : 0);
    hideDetailView();
  }
}

function findTorrentCardIndex(hash) {
  if (!hash) return -1;
  tsLog('🔍 Поиск карточки с hash:', hash);
  var fLen = focusableElements.length;
  for (var i = 0; i < fLen; i++) {
    var el = focusableElements[i];
    if (el.classList && el.classList.contains('torrent-card')) {
      var cardHash = el.dataset.hash;
      if (cardHash && cardHash.toLowerCase() === hash.toLowerCase()) {
        tsLog('✅ Найдена карточка по hash, индекс:', i);
        return i;
      }
    }
  }
  return -1;
}

function findTorrentCardByIndex(savedIndex) {
  tsLog('🔍 Поиск по сохраненному индексу:', savedIndex);
  var cardIndices = [];
  var fLen = focusableElements.length;
  for (var j = 0; j < fLen; j++) {
    if (focusableElements[j].classList && focusableElements[j].classList.contains('torrent-card')) {
      cardIndices.push(j);
    }
  }
  if (savedIndex < cardIndices.length) {
    var targetIndex = cardIndices[savedIndex];
    tsLog('✅ Найдена карточка по индексу, глобальный индекс:', targetIndex);
    return targetIndex;
  }
  return -1;
}

function findFirstTorrentCardIndex() {
  var fLen = focusableElements.length;
  for (var k = 0; k < fLen; k++) {
    if (focusableElements[k].classList && focusableElements[k].classList.contains('torrent-card')) {
      tsLog('⚠️ Используем первую карточку, индекс:', k);
      return k;
    }
  }
  return -1;
}

// ==================== ПОИСК ====================
function setupSearch() {
  var searchInput = getEl('search-query');
  var searchBtn = getEl('search-btn');
  var closeSearchBtn = getEl('close-search');
  var tabTorrents = getEl('tab-torrents');
  var tabSearch = getEl('tab-search');
  var tabCatalog = getEl('tab-catalog');

  if (searchBtn && searchInput) {
    searchBtn.addEventListener('click', function () {
      // Под замком кнопка бессмысленна: запрос задан карточкой фильма и не
      // меняется, результаты уже на экране. А снять здесь замок означало бы
      // открыть ровно ту дыру, ради которой он и появился — поэтому просто
      // ничего не делаем. С пульта кнопка в этом режиме и так недостижима
      // (control.js убирает её из фокусируемых), это про мышь и тач.
      if (window.AppState && AppState.searchLocked) return;

      var query = searchInput.value.trim();
      // Свободный поиск: контекст карточки каталога больше не действует
      if (typeof window.clearCatalogSearchContext === 'function') window.clearCatalogSearchContext();
      if (typeof showSearchResults === 'function') showSearchResults();
      if (query && typeof searchTorrents === 'function') searchTorrents(query);
    });
  }

  if (searchInput) {
    searchInput.addEventListener('keypress', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        var query = searchInput.value.trim();
        if (typeof searchTorrents === 'function') searchTorrents(query);
      }
    });
  }

  if (closeSearchBtn && typeof hideSearchResults === 'function') {
    closeSearchBtn.addEventListener('click', function () {
      // Куда вернуться, в том числе в карточку под поиском, знает стек (nav.js)
      hideSearchResults();
    });
  }

  if (tabTorrents && typeof hideSearchResults === 'function' && typeof loadTorrents === 'function') {
    tabTorrents.addEventListener('click', function () {
      // Уже загруженный список сверяем с TorrServer на каждое нажатие, в том
      // числе повторное: торрент мог добавиться в обход этого экрана
      if (AppState.torrentsLoaded && typeof window.syncTorrentsList === 'function') {
        window.syncTorrentsList();
      }
      if (!tabTorrents.classList.contains('active')) {
        tsLog('📁 Переключение на вкладку "Мои торренты"');
        AppState.currentScreen = 'torrents';
        window.pendingCatalogPoster = null;
        window.pendingCatalogItem = null;
        if (typeof AppState !== 'undefined') AppState.inSearch = 'torrents';
        hideSearchResults();
        if (window.Nav) Nav.reset('torrents');
        // Ушли из сетки категории в «Мои торренты»: стек сброшен, вернуться в
        // неё можно только плиткой с главной — как и при уходе кнопкой
        // «Главная» (home.js), карточки в скрытом DOM не держим
        if (typeof catalogState !== 'undefined' && catalogState.currentCatalog &&
          typeof window.releaseCatalogGrid === 'function') {
          window.releaseCatalogGrid();
        }
        tabTorrents.classList.add('active');
        if (tabSearch) tabSearch.classList.remove('active');
        if (tabCatalog) tabCatalog.classList.remove('active');
        var tabFavoritesEl = getEl('tab-favorites');
        if (tabFavoritesEl) tabFavoritesEl.classList.remove('active');
        // Оверлей поиска прячет сам hideSearchResults — в конце затухания.
        // Ставить .hidden здесь нельзя: display:none оборвал бы переход.
        showContentScreen('torrents');
        var torrentsGrid = getEl('torrents-grid');
        if (!AppState.torrentsLoaded && !AppState.torrentsLoading) {
          if (torrentsGrid) {
          torrentsGrid.innerHTML = '<div style="grid-column: 1 / -1; text-align: center; padding: 60px 20px;"><div class="loading-spinner" style="margin: 0 auto 20px;"></div><div style="font-size: 16px; color: #aaa;">Загрузка торрентов...</div></div>';
          }
          loadTorrents(true).catch(function (error) {
            console.error('Ошибка загрузки торрентов:', error);
            if (torrentsGrid) {
              torrentsGrid.innerHTML = '<div style="grid-column: 1 / -1; text-align: center; padding: 60px 20px;"><div style="font-size: 48px; margin-bottom: 20px;">❌</div><div style="font-size: 16px; color: #ff6a6a;">Ошибка загрузки торрентов</div><button class="btn" style="margin-top: 20px;" onclick="getEl(\'tab-torrents\').click()">Попробовать снова</button></div>';
            }
          });
        }
      }
    });
  }

  if (tabSearch && typeof showSearchResults === 'function') {
    tabSearch.addEventListener('click', function () {
      // Осознанный переход к свободному поиску: снимаем замок и забываем,
      // из какой карточки пришли — иначе к найденному прикрепится чужой TMDB
      if (typeof window.setSearchLocked === 'function') window.setSearchLocked(false);
      if (typeof window.clearCatalogSearchContext === 'function') window.clearCatalogSearchContext();
      showSearchResults();
      if (searchInput && searchInput.value.trim() && typeof searchResults !== 'undefined' && searchResults.length === 0 && typeof searchTorrents === 'function') {
        searchTorrents(searchInput.value.trim());
      }
    });
  }

  if (tabCatalog && typeof window.loadCatalogList === 'function') {
    tabCatalog.addEventListener('click', function () {
      if (typeof AppState !== 'undefined') AppState.inSearch = 'catalog';
      if (!tabCatalog.classList.contains('active')) {
        window.pendingCatalogPoster = null;
        window.pendingCatalogItem = null;
        // Обычное открытие вкладки всегда начинает каталог с первой карточки.
        // Состояние lastSelected* сохраняется только для возврата из detail.
        if (typeof catalogState !== 'undefined') {
          catalogState.lastSelectedIndex = 0;
          catalogState.lastSelectedId = null;
          catalogState.lastSelectedRowKey = null;
          catalogState.lastSelectedColIndex = 0;
        }
        if (typeof AppState !== 'undefined') {
          AppState.contentScroll = AppState.contentScroll || {};
          AppState.contentScroll.catalog = 0;
        }
        localStorage.removeItem('lastCatalogCardIndex');
        if (typeof hideSearchResults === 'function') hideSearchResults();
        // .hidden на оверлее поиска ставит hideSearchResults в конце затухания
        var tabTorrentsEl = getEl('tab-torrents');
        var tabSearchEl = getEl('tab-search');
        var tabFavoritesEl = getEl('tab-favorites');
        if (tabTorrentsEl) tabTorrentsEl.classList.remove('active');
        if (tabSearchEl) tabSearchEl.classList.remove('active');
        if (tabFavoritesEl) tabFavoritesEl.classList.remove('active');
        tabCatalog.classList.add('active');
        showContentScreen('catalog');
        if (window.Nav) Nav.reset('catalog');
        // «Избранное» открывали кнопкой шапки — это был отдельный раздел, и
        // «Каталог» после него начинается с рядов, а не с той же сетки
        if (typeof catalogState !== 'undefined' && catalogState.favoritesFromTopbar) {
          catalogState.favoritesFromTopbar = false;
          window.loadCatalogList();
          return;
        }
        // Смотрим на активный вид: открыта категория — на её сетку, иначе на ряды.
        // Раньше вид был один, и проверять было нечего.
        var catalogView = (typeof catalogState !== 'undefined' && catalogState.currentCatalog)
          ? getEl('catalog-grid')
          : getEl('catalog-rows');
        if (!catalogView || !catalogView.hasChildNodes()) {
          window.loadCatalogList();
        } else {
          // DOM уже тёплый, поэтому загрузки нет; задаём первую карточку явно.
          setTimeout(function () {
            if (AppState.currentScreen === 'catalog' && typeof window.ensureCatalogFocus === 'function') {
              window.ensureCatalogFocus(true);
            }
          }, APP_CONSTANTS.FOCUS_RESTORE_DELAY_MS);
        }
      }
    });
  }

  setupVoiceSearch(searchInput);
}

/**
 * Голосовой ввод в строку поиска — микрофон слева от неё.
 *
 * Только в Android-приложении: Web Speech API в WebView нет, речь распознаёт
 * само приложение (AndroidJS.voiceSearchStart, MainActivity.startVoiceSearch)
 * и шлёт события в window.onAndroidVoiceSearch(event, text):
 *   listening — микрофон открыт;
 *   partial   — промежуточный текст, пока человек говорит;
 *   result    — итог (пустой, если ничего не разобрали);
 *   cancel    — отменили или запись так и не началась;
 *   error     — распознавание недоступно, text — что показать.
 * Старое приложение без voiceSearchStart кнопку просто не показывает.
 */
function setupVoiceSearch(searchInput) {
  var btn = getEl('voice-search-btn');
  if (!btn || !searchInput) return;
  if (!window.AndroidJS || typeof AndroidJS.voiceSearchStart !== 'function') return;

  var header = btn.parentNode;
  if (header && header.classList) header.classList.add('voice-search-on');
  var placeholder = searchInput.getAttribute('placeholder') || '';
  var listening = false;

  function setListening(on) {
    listening = on;
    btn.classList.toggle('listening', on);
    searchInput.setAttribute('placeholder', on ? 'Говорите…' : placeholder);
  }

  btn.addEventListener('click', function () {
    if (window.AppState && AppState.searchLocked) return;
    // Повторное нажатие — «хватит»: приложение отдаст то, что успело разобрать
    if (listening) {
      try { AndroidJS.voiceSearchStop(); } catch (e) { setListening(false); }
      return;
    }
    // Новый запрос диктуется с чистого листа
    if (searchInput.value) searchInput.value = '';
    if (document.activeElement === searchInput) searchInput.blur();
    setListening(true);
    try { AndroidJS.voiceSearchStart(); } catch (e) { setListening(false); }
  });

  window.onAndroidVoiceSearch = function (event, text) {
    text = text ? String(text) : '';
    if (event === 'listening') { setListening(true); return; }
    if (event === 'partial') {
      if (listening && text) searchInput.value = text;
      return;
    }
    var wasListening = listening;
    setListening(false);
    if (event === 'error') {
      if (text) showToast(text);
      return;
    }
    // Итог после ухода с экрана поиска (stopVoiceSearch) не нужен
    if (!wasListening || event !== 'result') return;
    searchInput.value = text;
    if (!text) showToast('Не удалось разобрать речь');
    // С пульта фокус переходит на «Поиск»: запрос уже в строке, одно ОК — и
    // поиск. На касание это не влияет.
    if (text && btn.classList.contains('focused') && typeof focusEl === 'function') {
      var searchBtn = getEl('search-btn');
      if (searchBtn) focusEl(searchBtn);
    }
  };

  window.stopVoiceSearch = function () {
    if (!listening) return;
    setListening(false);
    try { AndroidJS.voiceSearchStop(); } catch (e) { }
  };
}

/**
 * «Избранное» в шапке — та же категория каталога, что открывается из ряда
 * «Избранное» (loadFavoritesCatalog), но как отдельный раздел: подсвечена своя
 * кнопка, а «Каталог» после неё открывает ряды (обработчик вкладки выше).
 * «Назад» из сетки ведёт в ряды каталога — как из любой категории.
 */
function setupFavoritesTab() {
  var tabFavorites = getEl('tab-favorites');
  if (!tabFavorites || typeof window.loadFavoritesCatalog !== 'function') return;
  tabFavorites.addEventListener('click', function () {
    // Как у остальных вкладок: свой открытый раздел повторно не открываем
    if (tabFavorites.classList.contains('active')) return;
    AppState.inSearch = 'catalog';
    window.pendingCatalogPoster = null;
    window.pendingCatalogItem = null;
    if (typeof hideSearchResults === 'function') hideSearchResults();
    ['tab-torrents', 'tab-search', 'tab-catalog'].forEach(function (id) {
      var t = getEl(id);
      if (t) t.classList.remove('active');
    });
    tabFavorites.classList.add('active');
    showContentScreen('catalog');
    if (window.Nav) Nav.reset('catalog');
    if (typeof catalogState !== 'undefined') catalogState.favoritesFromTopbar = true;
    // Раздел начинается с первой карточки, как и вкладка «Каталог»
    localStorage.removeItem('lastCatalogCardIndex');
    Promise.resolve(window.loadFavoritesCatalog()).then(function () {
      setTimeout(function () {
        if (AppState.currentScreen !== 'catalog' || !tabFavorites.classList.contains('active')) return;
        // Фокус остался на спрятанной главной; в пустом избранном карточек нет —
        // ставим его на саму кнопку, иначе пульт «теряется»
        if (typeof window.ensureCatalogFocus === 'function' && window.ensureCatalogFocus(true)) return;
        if (typeof updateFocusableElements === 'function') updateFocusableElements();
        if (typeof focusEl === 'function') focusEl(tabFavorites);
      }, APP_CONSTANTS.FOCUS_RESTORE_DELAY_MS);
    });
  });
}

// ==================== ФИЛЬТРЫ ПОИСКА ====================
// Фильтры раздач Jacred — в глобальном поиске (TMDB) они скрыты
var TORRENT_ONLY_FILTERS = ['sort-by', 'filter-quality', 'filter-tracker', 'filter-year',
  'filter-season', 'filter-voice', 'filter-videotype'];
// Фильтры глобального поиска — в режиме «Торренты» скрыты (torrents.js)
var GLOBAL_SEARCH_FILTERS = [
  { id: 'global-filter-year', label: 'Год', options: [['all', 'Все']] },
  { id: 'global-filter-type', label: 'Тип', options: [['all', 'Все'], ['movie', 'Фильмы'], ['tv', 'Сериалы']] }
];

/**
 * Разметить пункты панели по режимам и добавить пункты глобального поиска.
 * Создаются здесь, а не в index.html: index.html из пакета сервера бывает
 * старым, а js приходит свежий. Видимость по режиму — syncSearchFilterScope.
 */
function ensureSearchFilterScopes() {
  var panel = getEl('search-filters-panel'); if (!panel) return;
  for (var i = 0; i < TORRENT_ONLY_FILTERS.length; i++) {
    var ti = panel.querySelector('.filter-item[data-filter="' + TORRENT_ONLY_FILTERS[i] + '"]');
    if (ti) ti.setAttribute('data-scope', 'torrents');
  }
  var modeItem = panel.querySelector('.filter-item[data-filter="torrent-movie"]');
  var list = panel.querySelector('.filter-list');
  if (!list) return;
  var after = modeItem;
  var selectHost = getEl('filter-videotype');
  for (var g = 0; g < GLOBAL_SEARCH_FILTERS.length; g++) {
    var def = GLOBAL_SEARCH_FILTERS[g];
    if (!getEl(def.id)) {
      var sel = document.createElement('select');
      sel.id = def.id; sel.style.display = 'none';
      sel.innerHTML = def.options.map(function (o) { return '<option value="' + o[0] + '">' + o[1] + '</option>'; }).join('');
      if (selectHost && selectHost.parentNode) selectHost.parentNode.insertBefore(sel, selectHost.nextSibling);
      else document.body.appendChild(sel);
      selectHost = sel;
    }
    var item = panel.querySelector('.filter-item[data-filter="' + def.id + '"]');
    if (!item) {
      item = document.createElement('button');
      item.className = 'filter-item hidden';
      item.setAttribute('data-filter', def.id);
      item.innerHTML = '<span class="filter-item-label">' + def.label + '</span>' +
        '<span class="filter-item-value" id="filter-value-' + def.id + '">Все</span>' +
        '<i class="fi fi-rr-angle-right"></i>';
      list.insertBefore(item, after ? after.nextSibling : list.firstChild);
    }
    item.setAttribute('data-scope', 'global');
    after = item;
  }
  if (typeof window.syncSearchFilterScope === 'function') window.syncSearchFilterScope();
}

function createFilterHandler(setter) {
  return function (e) {
    setter(e.target.value);
    if (typeof applyFiltersAndSort === 'function') applyFiltersAndSort();
  };
}

function setupSearchFilters() {
  var filterToggleBtn = getEl('filter-toggle');
  var torrentmovie = getEl('torrent-movie');
  var sortBy = getEl('sort-by');
  var filterQuality = getEl('filter-quality');
  var filterTracker = getEl('filter-tracker');
  var filterYear = getEl('filter-year');
  var resetFiltersBtn = getEl('reset-filters');
  var filterSeason = getEl('filter-season');
  var filterVoice = getEl('filter-voice');
  ensureSearchFilterScopes();
  var filtervideotype = getEl('filter-videotype');

  // ==================== ОТКРЫТИЕ ПАНЕЛИ ФИЛЬТРОВ ====================
  if (filterToggleBtn) {
    filterToggleBtn.addEventListener('click', function () {
      tsLog('🔘 filter-toggle нажат');
      var opened = false;
      if (typeof toggleSearchFiltersPanel === 'function') {
        opened = toggleSearchFiltersPanel();
        tsLog('Панель открыта:', opened);
      } else {
        console.warn('toggleSearchFiltersPanel не определена');
        var panel = getEl('search-filters-panel');
        if (panel) {
          if (panel.classList.contains('collapsed')) {
            panel.classList.remove('collapsed');
            panel.classList.add('active');
            filterToggleBtn.classList.add('active');
            opened = true;
          } else {
            panel.classList.add('collapsed');
            panel.classList.remove('active');
            filterToggleBtn.classList.remove('active');
            opened = false;
          }
        }
      }
      if (opened && typeof updateFocusableElements === 'function' && typeof setFocus === 'function') {
        setTimeout(function () {
          if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
          updateFocusableElements();
          var panel = getEl('search-filters-panel');
          if (panel && panel.classList.contains('active')) {
            var closeBtn = getEl('filter-close-btn');
            if (closeBtn && closeBtn.offsetParent !== null) {
              focusEl(closeBtn);
            } else {
              var firstItem = panel.querySelector('.filter-item:not(.hidden)');
              if (firstItem) focusEl(firstItem);
            }
          }
        }, APP_CONSTANTS.FILTER_PANEL_DELAY_MS);
      }
    });
  }

  // ==================== ОБРАБОТЧИКИ SELECT'ов (для совместимости) ====================
  var filterConfigs = [
    { el: sortBy, setter: function (v) { if (typeof currentSort !== 'undefined') currentSort = v; } },
    { el: filterQuality, setter: function (v) { if (typeof currentQualityFilter !== 'undefined') currentQualityFilter = v; } },
    { el: filterTracker, setter: function (v) { if (typeof currentTrackerFilter !== 'undefined') currentTrackerFilter = v; } },
    { el: filterYear, setter: function (v) { if (typeof currentYearFilter !== 'undefined') currentYearFilter = (v === 'all') ? '' : v; } },
    { el: filterSeason, setter: function (v) { if (typeof currentSeasonFilter !== 'undefined') currentSeasonFilter = v; } },
    { el: filterVoice, setter: function (v) { if (typeof currentVoiceFilter !== 'undefined') currentVoiceFilter = v; } },
    { el: filtervideotype, setter: function (v) { if (typeof currentvideotypeFilter !== 'undefined') currentvideotypeFilter = v; } }
  ];

  filterConfigs.forEach(function (config) {
    if (config.el) {
      config.el.addEventListener('change', createFilterHandler(config.setter));
    }
  });

  // Смена режима поиска: свой набор фильтров и своя выдача (torrents.js)
  if (torrentmovie) {
    torrentmovie.addEventListener('change', function (e) {
      if (typeof onSearchModeChanged === 'function') onSearchModeChanged();
      else {
        if (typeof currentSearchMode !== 'undefined') currentSearchMode = e.target.value;
        if (typeof applyFiltersAndSort === 'function') applyFiltersAndSort();
      }
    });
  }

  if (resetFiltersBtn && typeof resetFilters === 'function') {
    resetFiltersBtn.addEventListener('click', function () {
      resetFilters();
      setTimeout(function () {
        updateFilterValueDisplays();
        if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
        if (typeof updateFocusableElements === 'function') updateFocusableElements();
      }, 100);
    });
  }

  // ==================== DRILL-DOWN ПАНЕЛЬ ФИЛЬТРОВ ====================
  var filterPanel = getEl('search-filters-panel');
  if (filterPanel) {
    var filterMainScreen = filterPanel.querySelector('.filter-main-screen');
    var filterValuesScreen = filterPanel.querySelector('.filter-values-screen');
    var filterValuesList = filterPanel.querySelector('#filter-values-list');
    var filterBackBtn = getEl('filter-back-btn');
    var filterCloseBtn = getEl('filter-close-btn');
    var currentFilterId = null;
    var filterPanelTitle = filterPanel.querySelector('.filter-panel-title');
    // Подпись над значениями — только у «Качества», где можно отметить несколько.
    // Создаётся здесь: index.html из пакета сервера бывает старым
    var filterValuesCaption = null;
    if (filterValuesScreen && filterValuesList) {
      filterValuesCaption = document.createElement('div');
      filterValuesCaption.className = 'filter-values-caption hidden';
      filterValuesCaption.textContent = 'Можно отметить несколько';
      filterValuesScreen.insertBefore(filterValuesCaption, filterValuesList);
    }

    // Показать главный экран
    function showFilterMainScreen() {
      if (filterMainScreen) filterMainScreen.style.display = 'block';
      if (filterValuesScreen) filterValuesScreen.style.display = 'none';
      if (filterBackBtn) filterBackBtn.style.display = 'none';
      if (filterPanelTitle) filterPanelTitle.textContent = 'Фильтры';
      currentFilterId = null;
      updateFilterValueDisplays();
    }

    // Показать экран значений фильтра
    function showFilterValuesScreen(filterId) {
      var filterSelect = getEl(filterId);
      if (!filterSelect || !filterValuesList) return;

      currentFilterId = filterId;
      if (filterMainScreen) filterMainScreen.style.display = 'none';
      if (filterValuesScreen) filterValuesScreen.style.display = 'block';
      if (filterBackBtn) filterBackBtn.style.display = 'flex';
      // В заголовке — имя фильтра: «Фильтры» над списком значений не говорили,
      // что именно выбирается
      var filterLabel = filterPanel.querySelector('.filter-item[data-filter="' + filterId + '"] .filter-item-label');
      if (filterPanelTitle) filterPanelTitle.textContent = filterLabel ? filterLabel.textContent : 'Фильтры';

      filterValuesList.innerHTML = '';
      var currentValue = filterSelect.value;
      var options = filterSelect.querySelectorAll('option');
      // Качество выбирается набором: OK ставит и снимает галочку, экран не
      // закрывается. Отмеченные значения — из currentQualityFilter, select
      // держит только одно значение и здесь не источник правды.
      var multi = filterId === 'filter-quality' && typeof window.parseQualityFilter === 'function';
      var multiSelected = multi ? window.parseQualityFilter(currentQualityFilter) : null;
      if (filterValuesCaption) filterValuesCaption.classList.toggle('hidden', !multi);

      for (var i = 0; i < options.length; i++) {
        var option = options[i];
        var item = document.createElement('button');
        item.className = 'filter-value-item';
        var isSelected = multi
          ? (option.value === 'all' ? !multiSelected.length : multiSelected.indexOf(option.value) !== -1)
          : option.value === currentValue;
        if (isSelected) {
          item.classList.add('selected');
        }

        var label = document.createElement('span');
        label.className = 'filter-value-label';
        label.textContent = option.textContent;
        item.appendChild(label);
        item.dataset.value = option.value;
        item.dataset.label = option.textContent;
        item.dataset.filterId = filterId;

        item.addEventListener('click', (function (fid, val, lbl) {
          return function () {
            if (fid === 'filter-quality' && typeof window.toggleQualityFilterValue === 'function') {
              toggleQualityValue(val);
              return;
            }
            applyFilterValue(fid, val, lbl);
          };
        })(filterId, option.value, option.textContent));

        filterValuesList.appendChild(item);
      }

      // Фокус на текущем выбранном значении
      setTimeout(function () {
        if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
        if (typeof updateFocusableElements === 'function') updateFocusableElements();
        var selectedItem = filterValuesList.querySelector('.filter-value-item.selected');
        if (selectedItem && selectedItem.offsetParent !== null) {
          focusEl(selectedItem);
        } else {
          var firstItem = filterValuesList.querySelector('.filter-value-item');
          if (firstItem) focusEl(firstItem);
        }
      }, 50);
    }

    // Качество: переключить одно значение и остаться на экране значений —
    // чтобы отметить 1080 и 720, не заходя в фильтр дважды
    function toggleQualityValue(value) {
      currentQualityFilter = window.toggleQualityFilterValue(currentQualityFilter, value);
      var selected = window.parseQualityFilter(currentQualityFilter);
      var items = filterValuesList.querySelectorAll('.filter-value-item');
      for (var i = 0; i < items.length; i++) {
        var v = items[i].dataset.value;
        var on = (v === 'all') ? !selected.length : selected.indexOf(v) !== -1;
        items[i].classList.toggle('selected', on);
      }
      if (typeof applyFiltersAndSort === 'function') applyFiltersAndSort();
      updateFilterValueDisplays();
    }

    // Применить значение фильтра
    function applyFilterValue(filterId, value, label) {
      var filterSelect = getEl(filterId);
      if (filterSelect) {
        filterSelect.value = value;

        // Обновляем переменные фильтров напрямую
        switch (filterId) {
          case 'torrent-movie':
            if (typeof currentSearchMode !== 'undefined') {
              currentSearchMode = value;
              if (typeof getCurrentSearchMode === 'function') getCurrentSearchMode();
            }
            break;
          case 'sort-by':
            if (typeof currentSort !== 'undefined') currentSort = value;
            break;
          case 'filter-quality':
            if (typeof currentQualityFilter !== 'undefined') currentQualityFilter = value;
            break;
          case 'filter-tracker':
            if (typeof currentTrackerFilter !== 'undefined') currentTrackerFilter = value;
            break;
          case 'filter-year':
            if (typeof currentYearFilter !== 'undefined') currentYearFilter = (value === 'all') ? '' : value;
            break;
          case 'filter-season':
            if (typeof currentSeasonFilter !== 'undefined') currentSeasonFilter = value;
            break;
          case 'filter-voice':
            if (typeof currentVoiceFilter !== 'undefined') currentVoiceFilter = value;
            break;
          case 'filter-videotype':
            if (typeof currentvideotypeFilter !== 'undefined') currentvideotypeFilter = value;
            break;
          case 'global-filter-year':
          case 'global-filter-type':
            if (typeof window.setGlobalSearchFilter === 'function') window.setGlobalSearchFilter(filterId, value);
            break;
        }

        // Dispatch change event для совместимости (у torrent-movie на нём
        // висит смена режима — onSearchModeChanged сама перерисует выдачу)
        try {
          var event = new Event('change', { bubbles: true });
          filterSelect.dispatchEvent(event);
        } catch (e) { }

        // Применяем фильтры раздач — только для них: выдачу TMDB фильтры
        // глобального поиска перерисовали сами, а режим — его обработчик
        var ownRender = filterId === 'torrent-movie' || filterId.indexOf('global-filter-') === 0;
        if (!ownRender && typeof applyFiltersAndSort === 'function') {
          applyFiltersAndSort();
        }
      }

      // Возврат на главный экран
      showFilterMainScreen();

      // Фокус на filter-item который редактировали
      setTimeout(function () {
        if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
        if (typeof updateFocusableElements === 'function') updateFocusableElements();
        var targetItem = filterPanel.querySelector('.filter-item[data-filter="' + filterId + '"]');
        if (targetItem) {
          focusEl(targetItem);
        }
      }, 50);
    }

    // Обновить отображаемые значения на главном экране
    function updateFilterValueDisplays() {
      // Какие пункты показать — по текущему режиму поиска
      if (typeof window.syncSearchFilterScope === 'function') window.syncSearchFilterScope();
      var filterIds = [
        'torrent-movie', 'sort-by', 'filter-quality', 'filter-tracker',
        'filter-year', 'filter-season', 'filter-voice', 'filter-videotype',
        'global-filter-year', 'global-filter-type'
      ];
      for (var i = 0; i < filterIds.length; i++) {
        var fid = filterIds[i];
        var sel = getEl(fid);
        var display = getEl('filter-value-' + fid);
        if (fid === 'filter-quality' && display && typeof window.qualityFilterLabel === 'function') {
          // Несколько значений select не выразит — подпись собираем сами
          display.textContent = window.qualityFilterLabel(currentQualityFilter);
          if (display.parentNode && display.parentNode.classList) {
            display.parentNode.classList.toggle('filter-item-set',
              window.parseQualityFilter(currentQualityFilter).length > 0);
          }
          continue;
        }
        if (sel && display) {
          var selectedOption = sel.options[sel.selectedIndex];
          display.textContent = selectedOption ? selectedOption.textContent : 'Все';

          // Подсвечиваем фильтры, уведённые со значения по умолчанию: у всех этих
          // select'ов первый option и есть дефолт («Все», «Глобальный поиск»,
          // «Сначала новые»). Класс красит чип со значением в синий (styles.css),
          // чтобы сразу было видно, какие фильтры реально сужают выдачу.
          var item = display.parentNode;
          if (item && item.classList) {
            if (sel.selectedIndex > 0) item.classList.add('filter-item-set');
            else item.classList.remove('filter-item-set');
          }
        }
      }
    }

    // Подписи надо обновлять и тогда, когда значения меняют не из панели:
    // syncSearchFilterButtons (torrents.js) выставляет select'ам значения по
    // умолчанию без события change, и панель показывала «Все» при HDR и «Сиды ↓»
    window.updateFilterValueDisplays = updateFilterValueDisplays;

    // Обработчики кликов на filter-item (открытие экрана значений)
    var filterItems = filterPanel.querySelectorAll('.filter-item');
    for (var fi = 0; fi < filterItems.length; fi++) {
      filterItems[fi].addEventListener('click', (function (item) {
        return function () {
          var filterId = item.dataset.filter;
          if (filterId) {
            showFilterValuesScreen(filterId);
          }
        };
      })(filterItems[fi]));
    }

    // Обработчик кнопки "Назад"
    if (filterBackBtn) {
      filterBackBtn.addEventListener('click', function () {
        // Возвращаемся на строку того фильтра, из которого вышли: из качества
        // (множественный выбор) выходят именно «назад», а не выбором значения
        var fromId = currentFilterId;
        showFilterMainScreen();
        setTimeout(function () {
          if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
          if (typeof updateFocusableElements === 'function') updateFocusableElements();
          var target = (fromId && filterPanel.querySelector('.filter-item[data-filter="' + fromId + '"]')) ||
            filterPanel.querySelector('.filter-item:not(.hidden)');
          if (target) focusEl(target);
        }, 50);
      });
    }

    // Обработчик кнопки "Закрыть"
    if (filterCloseBtn) {
      filterCloseBtn.addEventListener('click', function () {
        if (typeof closeFilterPanel === 'function') closeFilterPanel();
      });
    }

    // Обработчик кнопки "Сбросить" (новая, внутри панели)
    var resetBtnNew = filterPanel.querySelector('.filter-reset-btn-new');
    if (resetBtnNew) {
      resetBtnNew.addEventListener('click', function () {
        if (typeof resetFilters === 'function') resetFilters();
        setTimeout(function () {
          updateFilterValueDisplays();
          if (typeof invalidateFocusCache === 'function') invalidateFocusCache();
          if (typeof updateFocusableElements === 'function') updateFocusableElements();
          var firstItem = filterPanel.querySelector('.filter-item:not(.hidden)');
          if (firstItem) focusEl(firstItem);
        }, 100);
      });
    }

    // Инициализация отображаемых значений
    updateFilterValueDisplays();

    // Наблюдатель за изменениями select'ов (для синхронизации при внешних изменениях)
    var observeIds = ['torrent-movie', 'sort-by', 'filter-quality', 'filter-tracker',
      'filter-year', 'filter-season', 'filter-voice', 'filter-videotype',
      'global-filter-year', 'global-filter-type'];
    for (var oi = 0; oi < observeIds.length; oi++) {
      var obsSel = getEl(observeIds[oi]);
      if (obsSel) {
        obsSel.addEventListener('change', updateFilterValueDisplays);
      }
    }
  }
}

// ==================== ПРОВЕРКА СЕРВЕРА ====================
function setupServerCheck() {
  var torrserverUrl = getEl('torrserver-url');
  if (torrserverUrl) {
    var debouncedCheck = debounce(function () {
      if (typeof checkServer === 'function') checkServer(true);
    }, APP_CONSTANTS.DEBOUNCE_DELAY_MS);
    torrserverUrl.addEventListener('input', debouncedCheck);
  }
}

// ==================== АВТОРИЗАЦИЯ ====================
function setupAuth() {
  var authCheckbox = getEl('auth-checkbox');
  var authLogin = getEl('auth-login');
  var authPassword = getEl('auth-password');

  var debouncedCheckAuth = debounce(function () {
    if (typeof checkServer === 'function') checkServer(true);
  }, APP_CONSTANTS.DEBOUNCE_DELAY_MS);

  if (authCheckbox) {
    authCheckbox.addEventListener('change', function (e) {
      if (typeof AppState !== 'undefined') AppState.authEnabled = e.target.checked;
      var authFields = getEl('auth-fields');
      if (authFields) {
        if (AppState && AppState.authEnabled) authFields.classList.add('visible');
        else authFields.classList.remove('visible');
      }
      setTimeout(debouncedCheckAuth, APP_CONSTANTS.CHECK_SERVER_TIMEOUT_MS);
    });
  }

  if (authLogin) authLogin.addEventListener('input', debouncedCheckAuth);
  if (authPassword) authPassword.addEventListener('input', debouncedCheckAuth);
}

// ==================== АВТОСКРЫТИЕ ПЛЕЕРА ====================
function setupPlayerAutoHide() {
  var playerScreen = getEl('player-screen');
  if (!playerScreen || typeof resetMouseIdleTimer !== 'function') return;
  // Хватает трёх слушателей на самом экране. Раньше те же два вешались ещё и на
  // каждую кнопку управления (около двух десятков лишних подписок): все они
  // лежат внутри #player-screen, и любое движение мыши над ними всё равно
  // приходит сюда через mousemove.
  // Движение — через onPlayerMouseMove: сразу после «Назад» оно HUD не
  // показывает (дрожание аэромыши webOS), нажатие кнопки мыши — всегда
  var onMove = typeof onPlayerMouseMove === 'function' ? onPlayerMouseMove : resetMouseIdleTimer;
  playerScreen.addEventListener('mousemove', onMove);
  playerScreen.addEventListener('mousedown', resetMouseIdleTimer);
  playerScreen.addEventListener('mouseenter', onMove);
}

// ==================== СЕНСОРНОЕ УПРАВЛЕНИЕ ====================
function setupTouchControls(seekSlider, volumeSlider) {
  var touchTarget = null;
  var touchStartX = 0;
  var touchStartY = 0;
  var touchStartTime = 0;
  var touchMoved = false;

  // ============ ОБРАБОТЧИКИ (логика без изменений) ============
  function handleTouchStart(e) {
    var target = e.target;

    // Пропускаем элементы в search-overlay (кроме кнопок)
    var isInSearchOverlay = target.closest && target.closest('#search-overlay');
    var isCloseBtn = target.id === 'close-search' || (target.closest && target.closest('#close-search'));
    var isFilterBtn = target.id === 'filter-toggle' || (target.closest && target.closest('#filter-toggle'));
    if ((isCloseBtn || isFilterBtn) && isInSearchOverlay) return;

    touchTarget = target;
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
    touchStartTime = Date.now();
    touchMoved = false;

    if (touchTarget.closest('button') || touchTarget.closest('.control-btn')) {
      touchTarget.classList.add('touch-active');
    }
  }

  // Запасной пояс к preventDefault: часть WebView всё равно досылает настоящий
  // click (иногда — уже после возврата из внешнего плеера, вместе с resume).
  // Такой click узнаём по isTrusted и по тому же элементу, и глушим один раз.
  var syntheticClickTarget = null;
  var syntheticClickTime = 0;
  function suppressNextRealClick(el) {
    syntheticClickTarget = el;
    syntheticClickTime = Date.now();
  }
  document.addEventListener('click', function (e) {
    if (!syntheticClickTarget || !e.isTrusted) return;
    if (Date.now() - syntheticClickTime > 1500) { syntheticClickTarget = null; return; }
    if (e.target !== syntheticClickTarget && !syntheticClickTarget.contains(e.target)) return;
    syntheticClickTarget = null;
    e.stopImmediatePropagation();
    e.preventDefault();
  }, true);

  function handleTouchEnd(e) {
    if (!touchStartX) return;

    var deltaX = e.changedTouches[0].clientX - touchStartX;
    var deltaY = e.changedTouches[0].clientY - touchStartY;
    var deltaTime = Date.now() - touchStartTime;

    if (touchTarget) touchTarget.classList.remove('touch-active');

    var elementAtTouch = document.elementFromPoint(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
    var clickableElement = null;
    if (elementAtTouch) {
      clickableElement = elementAtTouch.closest(CLICKABLE_SELECTORS);
    }

    // Тап (не свайп, не долгое нажатие)
    if (!touchMoved && deltaTime < APP_CONSTANTS.TOUCH_TAP_THRESHOLD_MS &&
      Math.abs(deltaX) < APP_CONSTANTS.TOUCH_MOVE_THRESHOLD_PX &&
      Math.abs(deltaY) < APP_CONSTANTS.TOUCH_MOVE_THRESHOLD_PX) {

      // Список сознательно уже, чем CLICKABLE_SELECTORS: подсветку тапа мы
      // даём всему кликабельному, а синтетический click досылаем только тому,
      // у кого он действительно что-то делает.
      //
      // .skip-button сюда не входила, хотя в CLICKABLE_SELECTORS была: тап по
      // «Пропустить» подсвечивал кнопку и на этом заканчивался — она отвечала
      // только на OK с пульта. Это <div>, а не <button>, поэтому ни одна из
      // проверок ниже её не ловила.
      var targetToClick = clickableElement || touchTarget;
      if (targetToClick && (
        targetToClick.closest('button') ||
        targetToClick.closest('.control-btn') ||
        targetToClick.closest('.play-btn') ||
        targetToClick.closest('.torrent-card') ||
        targetToClick.closest('.file-item') ||
        targetToClick.closest('.search-result-item') ||
        targetToClick.closest('.episode-item') ||
        targetToClick.closest('.audio-item') ||
        targetToClick.closest('.subtitle-item') ||
        targetToClick.closest('.skip-button') ||
        targetToClick.id === 'close-search' ||
        targetToClick.id === 'filter-toggle' ||
        targetToClick.id === 'search-btn'
      )) {
        e.stopPropagation();
        // preventDefault гасит «совместимостные» mouse/click, которые WebView
        // шлёт следом за touchend. Без него каждый тап приходил дважды: сначала
        // наш синтетический click, потом настоящий — и AndroidJS.openPlayer
        // запускал две копии плеера подряд (вторая всплывала при выходе).
        if (e.cancelable) e.preventDefault();
        suppressNextRealClick(targetToClick);
        targetToClick.click();
      }
    }

    touchStartX = 0;
    touchStartY = 0;
  }

  function handleTouchCancel(e) {
    if (touchTarget) touchTarget.classList.remove('touch-active');
    touchStartX = 0;
    touchStartY = 0;
  }

  // ============ ДЕЛЕГИРОВАНИЕ: один listener на document ============
  // Работает с ЛЮБЫМИ динамически добавленными элементами.
  // Не нужен MutationObserver. Не нужен setupTouchButtons.
  document.addEventListener('touchstart', function (e) {
    var el = e.target.closest ? e.target.closest(CLICKABLE_SELECTORS) : null;
    if (el) handleTouchStart.call(el, e);
  }, { passive: true });

  // touchend — НЕ passive: внутри нужен preventDefault против дубля клика.
  // На скролл это не влияет (его определяют touchstart/touchmove).
  document.addEventListener('touchend', function (e) {
    var el = e.target.closest ? e.target.closest(CLICKABLE_SELECTORS) : null;
    if (el) handleTouchEnd.call(el, e);
  }, { passive: false });

  document.addEventListener('touchcancel', function (e) {
    var el = e.target.closest ? e.target.closest(CLICKABLE_SELECTORS) : null;
    if (el) handleTouchCancel.call(el, e);
  }, { passive: true });

  // ============ СЛАЙДЕРЫ (без изменений) ============
  if (seekSlider) {
    seekSlider.addEventListener('touchstart', function (e) {
      e.stopPropagation();
      if (typeof AppState !== 'undefined') {
        AppState.isSliderDragging = true;
        AppState.suppressTimeUpdate = true;
      }
    }, { passive: true });
    seekSlider.addEventListener('touchmove', function (e) { e.stopPropagation(); }, { passive: true });
    seekSlider.addEventListener('touchend', function (e) {
      e.stopPropagation();
      if (typeof AppState !== 'undefined') AppState.isSliderDragging = false;
      setTimeout(function () {
        if (typeof AppState !== 'undefined') AppState.suppressTimeUpdate = false;
      }, 100);
    }, { passive: true });
  }

  if (volumeSlider) {
    volumeSlider.addEventListener('touchstart', function (e) { e.stopPropagation(); }, { passive: true });
    volumeSlider.addEventListener('touchmove', function (e) { e.stopPropagation(); }, { passive: true });
    volumeSlider.addEventListener('touchend', function (e) { e.stopPropagation(); }, { passive: true });
  }

  // ============ MutationObserver и setupTouchButtons УДАЛЕНЫ ============
  // Больше не нужны: делегирование обрабатывает все элементы автоматически.
}

// ==================== ПОЛНОЭКРАННЫЙ РЕЖИМ ====================
function setupFullscreen() {
  var fullscreenBtn = getEl('fullscreen-btn');
  if (!fullscreenBtn) return;

  function toggleFullscreen() {
    var isFullscreen = document.fullscreenElement || document.webkitFullscreenElement;
    if (!isFullscreen) {
      // Именно documentElement, а не #player-screen. В полноэкранном режиме
      // браузер рисует только полноэкранный элемент и его потомков, а
      // #playback-overlay («Переключение на серию…»), #loading-overlay и кнопка
      // пропуска лежат в <body> рядом с плеером — с #player-screen их не было
      // видно вообще. То же самое делает setupAutoFullscreen ниже.
      var element = document.documentElement;
      if (element.requestFullscreen) element.requestFullscreen();
      else if (element.webkitRequestFullscreen) element.webkitRequestFullscreen();
      else if (element.mozRequestFullScreen) element.mozRequestFullScreen();
      else if (element.msRequestFullscreen) element.msRequestFullscreen();
      fullscreenBtn.innerHTML = '<i class="fi fi-rr-compress"></i>';
      fullscreenBtn.title = 'Выйти из полноэкранного режима';
    } else {
      if (document.exitFullscreen) document.exitFullscreen();
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      else if (document.mozCancelFullScreen) document.mozCancelFullScreen();
      else if (document.msExitFullscreen) document.msExitFullscreen();
      fullscreenBtn.innerHTML = '<i class="fi fi-rr-expand"></i>';
      fullscreenBtn.title = 'Полный экран';
    }
  }

  function updateFullscreenIcon() {
    var isFullscreen = !!(document.fullscreenElement || document.webkitFullscreenElement);
    fullscreenBtn.innerHTML = isFullscreen ? '<i class="fi fi-rr-compress"></i>' : '<i class="fi fi-rr-expand"></i>';
    fullscreenBtn.title = isFullscreen ? 'Выйти из полноэкранного режима' : 'Полный экран';
    // Если полноэкранным стал не документ (часть ТВ-браузеров разворачивает
    // сам <video>), player.js перенесёт оверлеи внутрь него
    if (typeof window.syncFullscreenOverlays === 'function') window.syncFullscreenOverlays();
  }

  // Двойной клик/касание по видео (setupOverlayControls) — кнопку
  // «Полный экран» из панели убрали, переключаем отсюда же
  window.togglePlayerFullscreen = toggleFullscreen;

  fullscreenBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    toggleFullscreen();
    if (typeof resetMouseIdleTimer === 'function') resetMouseIdleTimer();
  });

  document.addEventListener('fullscreenchange', updateFullscreenIcon);
  document.addEventListener('webkitfullscreenchange', updateFullscreenIcon);
}

function setupAutoFullscreen() {
  var autoFullscreenCheckbox = getEl('auto-fullscreen');
  if (!autoFullscreenCheckbox) return;

  var savedAutoFullscreen = localStorage.getItem('autoFullscreen') === 'true';
  autoFullscreenCheckbox.checked = savedAutoFullscreen;

  autoFullscreenCheckbox.addEventListener('change', function (e) {
    localStorage.setItem('autoFullscreen', e.target.checked);
    if (e.target.checked) {
      var element = document.documentElement;
      if (element.requestFullscreen) element.requestFullscreen();
      else if (element.webkitRequestFullscreen) element.webkitRequestFullscreen();
      else if (element.mozRequestFullScreen) element.mozRequestFullScreen();
      else if (element.msRequestFullscreen) element.msRequestFullscreen();
    }
  });

  function enterFullscreenIfEnabled() {
    var autoFullscreen = localStorage.getItem('autoFullscreen') === 'true';
    if (autoFullscreen) {
      setTimeout(function () {
        var element = document.documentElement;
        if (element.requestFullscreen) element.requestFullscreen();
        else if (element.webkitRequestFullscreen) element.webkitRequestFullscreen();
        else if (element.mozRequestFullScreen) element.mozRequestFullScreen();
        else if (element.msRequestFullscreen) element.msRequestFullscreen();
      }, 500);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', enterFullscreenIfEnabled);
  } else {
    enterFullscreenIfEnabled();
  }
}

// ==================== ФИЛЬТРЫ ПОИСКА ПО УМОЛЧАНИЮ ====================
/**
 * «Прочее»: фильтры поиска по умолчанию — три строки выбора, как «Часовой
 * пояс» (setupChoiceRow): сортировка, качество (можно несколько — select
 * multiple, как языки онлайн-субтитров), тип видео. Списки значений — те же,
 * что у панели фильтров (torrents.js), чтобы настройка не разошлась с самими
 * фильтрами.
 *
 * Новое значение по умолчанию сразу становится и текущим фильтром: иначе,
 * выбрав здесь «1080p», человек увидел бы в поиске всё подряд до первого
 * нажатия «Сбросить».
 */
function setupSearchFilterDefaults() {
  if (typeof window.getSearchFilterDefaults !== 'function') return;

  var groups = [
    { key: 'sort', options: window.SORT_OPTIONS },
    { key: 'quality', options: window.QUALITY_OPTIONS },
    { key: 'videotype', options: window.VIDEOTYPE_OPTIONS }
  ];
  var rows = [];

  function render() {
    var d = window.getSearchFilterDefaults();
    var qualityList = window.parseQualityFilter(d.quality);
    for (var r = 0; r < rows.length; r++) {
      var key = rows[r].key, select = rows[r].select, label = '';
      for (var i = 0; i < select.options.length; i++) {
        var o = select.options[i], on;
        if (key === 'quality') on = (o.value === 'all') ? !qualityList.length : qualityList.indexOf(o.value) !== -1;
        else on = d[key] === o.value;
        o.selected = on;
        if (on && key !== 'quality') label = o.textContent;
      }
      if (key === 'quality') label = window.qualityFilterLabel(d.quality);
      if (rows[r].value) rows[r].value.textContent = label;
    }
  }

  // Какое значение качества переключили: окно (control.js:
  // toggleCustomFilterMenuOption) меняет одну галочку и шлёт change.
  // Считаем через toggleQualityFilterValue — «Все» снимает остальные, все
  // качества разом становятся «Все»; render() возвращает галочки как надо
  function toggledQuality(select, d) {
    var list = window.parseQualityFilter(d.quality);
    for (var i = 0; i < select.options.length; i++) {
      var o = select.options[i];
      var was = (o.value === 'all') ? !list.length : list.indexOf(o.value) !== -1;
      if (was !== o.selected) return o.value;
    }
    return null;
  }

  groups.forEach(function (grp) {
    var btn = getEl('search-default-' + grp.key + '-btn');
    var select = getEl('search-default-' + grp.key + '-select');
    if (!btn || !select || !grp.options) return;
    grp.options.forEach(function (o) {
      var opt = document.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      select.appendChild(opt);
    });
    rows.push({ key: grp.key, select: select, value: getEl('search-default-' + grp.key + '-value') });
    select.addEventListener('change', function () {
      var d = window.getSearchFilterDefaults();
      if (grp.key === 'quality') {
        var v = toggledQuality(select, d);
        if (v === null) return;
        d.quality = window.toggleQualityFilterValue(d.quality, v);
      } else {
        d[grp.key] = select.value;
      }
      window.saveSearchFilterDefaults(d);
      window.applySearchFilterDefaults(grp.key);
      if (typeof syncSearchFilterButtons === 'function') syncSearchFilterButtons();
      render();
    });
    setupChoiceRow(btn, select);
  });

  render();
}

// ==================== ЧЕКБОКСЫ ====================
function setupCheckboxWithStorage(elementId, storageKey, stateKey, onChange) {
  var checkbox = getEl(elementId);
  if (!checkbox) return;

  var saved = localStorage.getItem(storageKey) === 'true';
  if (stateKey && typeof AppState !== 'undefined') AppState[stateKey] = saved;
  checkbox.checked = saved;

  checkbox.addEventListener('change', function (e) {
    var value = e.target.checked;
    localStorage.setItem(storageKey, value);
    if (stateKey && typeof AppState !== 'undefined') AppState[stateKey] = value;
    if (onChange) onChange(value);
  });

  return saved;
}

/**
 * «Обработка файла в браузере (WASM)». Видна только там, где WASM-путь возможен
 * (браузер, VIDAA ниже 9.5 — WasmPlayback.available). Включена по умолчанию;
 * выключили — при «Полностью отключить транскодирование» файл идёт прямо в
 * <video>, как до WASM. Хранится наоборот («выключен»), чтобы по умолчанию
 * — без записи — было включено; читает её WasmPlayback.eligible
 */
function setupWasmSetting() {
  var box = getEl('wasm-playback');
  if (!box || !window.WasmPlayback || !WasmPlayback.available()) return;
  var row = box.closest('.checkbox-container');
  if (row) row.hidden = false;
  var off = false;
  try { off = localStorage.getItem('wasmPlaybackOff') === 'true'; } catch (e) { }
  box.checked = !off;
  box.addEventListener('change', function (e) {
    try { localStorage.setItem('wasmPlaybackOff', e.target.checked ? 'false' : 'true'); } catch (x) { }
    tsLog('🧩 WASM: ' + (e.target.checked ? 'включён' : 'выключен — прямой файл в <video>'));
  });
}

/**
 * «Преобразовать DTS в Dolby Digital, сохраняя количество каналов» — для
 * VIDAA с WASM и Tizen. На Tizen также применяется к TrueHD.
 * Включена по умолчанию, хранится как «выключена»; читает WasmPlayback.ac3Wanted
 */
function setupDtsAc3Setting() {
  var box = getEl('dts-to-ac3');
  if (!box || !window.WasmPlayback || !WasmPlayback.ac3Available || !WasmPlayback.ac3Available()) return;
  var row = box.closest('.checkbox-container');
  if (row) row.hidden = false;
  var off = false;
  try { off = localStorage.getItem('dtsToAc3Off') === 'true'; } catch (e) { }
  box.checked = !off;
  box.addEventListener('change', function (e) {
    try { localStorage.setItem('dtsToAc3Off', e.target.checked ? 'false' : 'true'); } catch (x) { }
    tsLog('🧩 WASM: DTS → ' + (e.target.checked ? 'Dolby Digital (AC3), каналы как есть' : 'AAC 2.0'));
  });
}

/**
 * «Читать файл двумя запросами» (проба) — WASM: следующий кусок файла качается
 * внахлёст с текущим, двумя соединениями к TorrServer. Видна там же, где WASM
 * (браузер, VIDAA ниже 9.5, Tizen ради DTS/TrueHD). Выключена по умолчанию;
 * читает WasmPlayback (parallelWanted) при запуске файла
 */
function setupWasmParallelSetting() {
  var box = getEl('wasm-parallel');
  if (!box || !window.WasmPlayback) return;
  var can = (WasmPlayback.available && WasmPlayback.available()) || (WasmPlayback.ac3Available && WasmPlayback.ac3Available());
  if (!can) return;
  var row = box.closest('.checkbox-container');
  if (row) row.hidden = false;
  try { box.checked = localStorage.getItem('wasmParallel') === 'true'; } catch (e) { }
  box.addEventListener('change', function (e) {
    try { localStorage.setItem('wasmParallel', e.target.checked ? 'true' : 'false'); } catch (x) { }
    tsLog('🧩 WASM: чтение файла ' + (e.target.checked ? 'двумя запросами внахлёст' : 'одним запросом'));
  });
}

/**
 * «Кадры при перемотке» — WASM: над полосой перемотки кадр из того места
 * фильма (wasm-playback.js: thumbAt). Видна, где WASM возможен и браузер
 * умеет WebCodecs (Chrome 94+); включена по умолчанию. Выключить — если на
 * каком-то ТВ (VIDAA и др.) превью мешает: показ фильма от неё не зависит
 */
function setupSeekThumbsSetting() {
  var box = getEl('wasm-seek-thumbs');
  if (!box || !window.WasmPlayback || !WasmPlayback.thumbsCan || !WasmPlayback.thumbsCan()) return;
  var can = (WasmPlayback.available && WasmPlayback.available()) || (WasmPlayback.ac3Available && WasmPlayback.ac3Available());
  if (!can) return;
  var row = box.closest('.checkbox-container');
  if (row) row.hidden = false;
  try { box.checked = localStorage.getItem('wasmSeekThumbs') !== 'false'; } catch (e) { box.checked = true; }
  box.addEventListener('change', function (e) {
    try { localStorage.setItem('wasmSeekThumbs', e.target.checked ? 'true' : 'false'); } catch (x) { }
    tsLog('🧩 WASM: кадры при перемотке ' + (e.target.checked ? 'включены' : 'выключены'));
  });
}

function setupCheckboxes() {
  // 1. Внешний плеер
  setupExternalPlayerCheckbox();
  var container = '';

  // Автопропуск заставки и титров. В Android-приложении его выполняет
  // встроенный плеер (auto_skip в openAndroidPlayer, с 1.1.31) — галку не
  // прячем; переключённый в шестерёнке плеера, он возвращается сюда через
  // setAutoSkip из MainActivity.
  var autoSkipCheckbox = getEl('auto-skip-intro');
  if (autoSkipCheckbox) {
    AppState.autoSkipIntro = localStorage.getItem('autoSkipIntro') === 'true';
    autoSkipCheckbox.checked = AppState.autoSkipIntro;
    autoSkipCheckbox.addEventListener('change', function (e) {
      setAutoSkip(e.target.checked);
    });
  }

  // Скринсейвер целиком (раздел «Прочее», screensaver.js). Читаем до галки
  // плеера: от него зависит, видна ли она (updatePlayerScreensaverRow).
  var screensaverAllCheckbox = getEl('screensaver-enabled');
  if (screensaverAllCheckbox) {
    AppState.screensaver = localStorage.getItem('screensaver') !== 'false';
    screensaverAllCheckbox.checked = AppState.screensaver;
    screensaverAllCheckbox.addEventListener('change', function (e) {
      setScreensaver(e.target.checked);
    });
  }

  // Скринсейвер в плеере (пелена и заставка на паузе, screensaver.js).
  var screensaverCheckbox = getEl('player-screensaver');
  if (screensaverCheckbox) {
    updatePlayerScreensaverRow();
    AppState.playerScreensaver = localStorage.getItem('playerScreensaver') !== 'false';
    screensaverCheckbox.checked = AppState.playerScreensaver;
    screensaverCheckbox.addEventListener('change', function (e) {
      setPlayerScreensaver(e.target.checked);
    });
  }

  // Ручное скрытие интерфейса плеера. В Android-приложении панель рисует
  // нативный плеер — галка там ни на что бы не влияла, прячем.
  var manualHideCheckbox = getEl('player-manual-hide');
  if (manualHideCheckbox) {
    if (window.AndroidJS) {
      var manualHideContainer = manualHideCheckbox.closest('.checkbox-container');
      if (manualHideContainer) manualHideContainer.classList.add('hidden');
    }
    AppState.playerManualHide = localStorage.getItem('playerManualHide') === 'true';
    manualHideCheckbox.checked = AppState.playerManualHide;
    manualHideCheckbox.addEventListener('change', function (e) {
      setPlayerManualHide(e.target.checked);
    });
  }

  // Запоминать масштаб видео (кнопка масштаба в плеере). В Android-приложении
  // фильм идёт в нативном плеере со своим масштабом — галку прячем.
  var rememberZoomCheckbox = getEl('player-remember-zoom');
  if (rememberZoomCheckbox) {
    if (window.AndroidJS) {
      var rememberZoomContainer = rememberZoomCheckbox.closest('.checkbox-container');
      if (rememberZoomContainer) rememberZoomContainer.classList.add('hidden');
    }
    AppState.playerRememberZoom = isRememberZoomOn();
    rememberZoomCheckbox.checked = AppState.playerRememberZoom;
    rememberZoomCheckbox.addEventListener('change', function (e) {
      setPlayerRememberZoom(e.target.checked);
    });
  }

  // Встроенная экранная клавиатура (раздел «Прочее»). Сама клавиатура — в
  // js/osk.js, флаг она читает из AppState на каждом открытии поля.
  var builtinKeyboardCheckbox = getEl('builtin-keyboard');
  if (builtinKeyboardCheckbox) {
    AppState.builtinKeyboard = localStorage.getItem('builtinKeyboard') === 'true';
    builtinKeyboardCheckbox.checked = AppState.builtinKeyboard;
    builtinKeyboardCheckbox.addEventListener('change', function (e) {
      AppState.builtinKeyboard = e.target.checked;
      localStorage.setItem('builtinKeyboard', AppState.builtinKeyboard);
      if (window.OSK && typeof window.OSK.applySetting === 'function') window.OSK.applySetting();
      tsLog('⌨️ Встроенная клавиатура:', AppState.builtinKeyboard ? 'включена' : 'выключена');
    });
  }

  // «Отключить добавление в избранное по удержанию» (раздел «Прочее»). Флаг
  // читает control.js на каждом нажатии ОК на карточке фильма
  var noFavoriteHoldCheckbox = getEl('no-favorite-hold');
  if (noFavoriteHoldCheckbox) {
    AppState.noFavoriteHold = localStorage.getItem('noFavoriteHold') === 'true';
    noFavoriteHoldCheckbox.checked = AppState.noFavoriteHold;
    noFavoriteHoldCheckbox.addEventListener('change', function (e) {
      AppState.noFavoriteHold = e.target.checked;
      localStorage.setItem('noFavoriteHold', AppState.noFavoriteHold);
    });
  }

  setupSearchFilterDefaults();

  // 2. Скрытие часов
  var hideClockCheckbox = getEl('hide-clock');
  if (window.AndroidJS) {
    container = hideClockCheckbox.closest('.checkbox-container');
    if (container) container.classList.add('hidden');
  }
  if (hideClockCheckbox) {
    var savedHideClock = localStorage.getItem('hideClockEnabled') === 'true';
    hideClockEnabled = savedHideClock;
    hideClockCheckbox.checked = savedHideClock;
    // init() уже вызвал setupClockVisibility(), но до чтения сохранённого значения —
    // без повторного вызова после перезагрузки часы снова видны в плеере
    setupClockVisibility();
    hideClockCheckbox.addEventListener('change', function (e) {
      hideClockEnabled = e.target.checked;
      localStorage.setItem('hideClockEnabled', hideClockEnabled);
      setupClockVisibility();
      tsLog('🕐 Скрытие часов:', hideClockEnabled ? 'включено' : 'выключено');
    });
  }


  // 3. Добавление в базу
  var addToDbCheckbox = getEl('add-to-db');
  if (addToDbCheckbox) {
    // По умолчанию включено: выключено — только если пользователь снял галочку
    var savedAddToDb = localStorage.getItem('addToDbEnabled') !== 'false';
    addToDbEnabled = savedAddToDb;
    addToDbCheckbox.checked = savedAddToDb;
    if (typeof AppState !== 'undefined') {
      AppState.addToDbEnabled = addToDbEnabled;
    }
    addToDbCheckbox.addEventListener('change', function (e) {
      addToDbEnabled = e.target.checked;
      localStorage.setItem('addToDbEnabled', addToDbEnabled);
      if (typeof AppState !== 'undefined') {
        AppState.addToDbEnabled = addToDbEnabled;
      }
      tsLog('💾 Добавление в базу:', addToDbEnabled ? 'включено' : 'выключено');
    });
  }

  // Предзагрузка перед воспроизведением. Флаг читает startHLSPlayback
  // (player.js) на каждом запуске, само окно — в torrserverstats.js.
  var preloadCheckbox = getEl('preload-before-play');
  if (preloadCheckbox) {
    // По умолчанию включена: выключена — только если пользователь снял галочку
    AppState.preloadBeforePlay = localStorage.getItem('preloadBeforePlay') !== 'false';
    preloadCheckbox.checked = AppState.preloadBeforePlay;
    preloadCheckbox.addEventListener('change', function (e) {
      AppState.preloadBeforePlay = e.target.checked;
      localStorage.setItem('preloadBeforePlay', AppState.preloadBeforePlay);
      tsLog('⏳ Предзагрузка:', AppState.preloadBeforePlay ? 'включена' : 'выключена');
    });
  }

  // 4. Транскодирование
  // Приложения для ТВ — Android и webOS (TorrStream-webOS) — одинаковы во всём,
  // кроме плеера: Android отдаёт поток внешнему плееру, webOS играет файл
  // <video> напрямую с TorrServer. Серверное транскодирование не нужно обоим,
  // и его настройки (здесь, многоканальный звук, полное отключение) скрыты
  // Apple TV, iPhone, iPad — так же: файл напрямую с TorrServer во встроенном
  // плеере или ссылка внешнему (Infuse, VLC…), поток через сервер не нужен.
  // Hisense на VIDAA 9.5+ (config.js: detectVidaaInfo) — как webOS: <video>
  // сам играет файл с TorrServer, раньше этот режим включали вручную
  // Samsung Tizen в приложении TorrStream-Tizen (config.js: detectTizenApp) —
  // как webOS: аппаратный плеер телевизора открывает файл с TorrServer сам
  var appleDevice = AppState.applePlatform === 'apple_tv' || AppState.applePlatform === 'apple';
  var directPlay = AppState.platform === 'webos' || AppState.tizenApp || appleDevice || AppState.vidaaDirectPlay;
  var tvApp = !!window.AndroidJS || directPlay;
  var transcodingCheckbox = getEl('transcoding-off');
  if (directPlay && transcodingCheckbox) {
    transcodingCheckbox.checked = false;
    AppState.transcodingOnOff = false;
  }
  if (tvApp) {
    container = transcodingCheckbox.closest('.checkbox-container');
    if (container) container.classList.add('hidden');
  }
  if (transcodingCheckbox && !directPlay) {
    var savedTranscoding = localStorage.getItem('transcodingOnOff') === 'true';
    transcodingOnOff = savedTranscoding;
    transcodingCheckbox.checked = savedTranscoding;
    if (typeof AppState !== 'undefined') {
      AppState.transcodingOnOff = transcodingOnOff;
    }
    transcodingCheckbox.addEventListener('change', function (e) {
      transcodingOnOff = e.target.checked;
      localStorage.setItem('transcodingOnOff', transcodingOnOff);
      if (typeof AppState !== 'undefined') {
        AppState.transcodingOnOff = transcodingOnOff;
      }
      tsLog('🎬 Транскодирование:', transcodingOnOff ? 'включено' : 'выключено');
    });
  }

  // 5. Многоканальный звук
  var multiChannelCheckbox = getEl('multi-channel-audio');
  if (tvApp) {
    container = multiChannelCheckbox.closest('.checkbox-container');
    if (container) container.classList.add('hidden');
  }
  if (multiChannelCheckbox) {
    var savedMultiChannel = localStorage.getItem('multiChannelEnabled') === 'true';
    multiChannelEnabled = savedMultiChannel;
    multiChannelCheckbox.checked = savedMultiChannel;
    if (typeof AppState !== 'undefined') {
      AppState.multiChannelEnabled = multiChannelEnabled;
    }
    multiChannelCheckbox.addEventListener('change', function (e) {
      multiChannelEnabled = e.target.checked;
      localStorage.setItem('multiChannelEnabled', multiChannelEnabled);
      if (typeof AppState !== 'undefined') {
        AppState.multiChannelEnabled = multiChannelEnabled;
      }
      tsLog('🎵 Многоканальный звук:', multiChannelEnabled ? 'включен' : 'выключен');
      if (multiChannelEnabled) {
        var hint = getEl('player-hint');
        if (hint) {
          var originalText = hint.textContent;
          hint.textContent = 'Многоканальный звук включен. Новые потоки будут использовать оригинальные аудиодорожки (AC3/E-AC3/AAC)';
          hint.style.opacity = '1';
          setTimeout(function () {
            hint.textContent = originalText;
            hint.style.opacity = '0';
          }, 3000);
        }
      }
    });
  }

  // Прямой файл через WASM (wasm-playback.js) — переключатель только там, где
  // он вообще возможен
  setupWasmSetting();
  setupDtsAc3Setting();
  setupWasmParallelSetting();
  setupSeekThumbsSetting();

  // 6. Включить или отключить полностью транскодинг
  var transcodingCheckboxOnOff = getEl('transcoding-on-off');
  if (tvApp) {
    container = transcodingCheckboxOnOff.closest('.checkbox-container');
    if (container) container.classList.add('hidden');
  }
  // webOS (LG) и VIDAA 9.5+ (Hisense): видео играет аппаратный плеер телевизора
  // прямо с TorrServer — <video> там сам открывает MKV, HEVC, многоканальный
  // звук, без ffmpeg и серверного HLS. Apple TV, iPhone, iPad — по просьбе пользователей так же,
  // как Android: напрямую, минуя обработку потока на сервере. Прямой режим
  // включаем всегда и в localStorage не пишем: переключатель скрыт выше
  if (transcodingCheckboxOnOff && directPlay) {
    transcodingFullOnOff = true;
    AppState.transcodingFullOnOff = true;
    transcodingCheckboxOnOff.checked = true;
    transcodingCheckboxOnOff = null;   // обработчик ниже не вешаем
  }
  if (transcodingCheckboxOnOff) {
    var savedTranscodingFull = localStorage.getItem('transcodingFullOnOff') === 'true';
    transcodingFullOnOff = savedTranscodingFull;
    transcodingCheckboxOnOff.checked = savedTranscodingFull;
    if (typeof AppState !== 'undefined') {
      AppState.transcodingFullOnOff = transcodingFullOnOff;
    }
    // Сервер уже ответил, что HLS отключён (config.js: loadHlsOffStatus), —
    // сохранённый выбор его не перебивает
    if (AppState.serverHlsOff && window.applyServerHlsOff) applyServerHlsOff();
    transcodingCheckboxOnOff.addEventListener('change', function (e) {
      transcodingFullOnOff = e.target.checked;
      localStorage.setItem('transcodingFullOnOff', transcodingFullOnOff);
      if (typeof AppState !== 'undefined') {
        AppState.transcodingFullOnOff = transcodingFullOnOff;
      }
      tsLog('🎬 Транскодирование:', transcodingFullOnOff ? 'включено' : 'выключено');
    });
  }

  // Автопереключение серий — для всех. В браузере до появления настройки серии
  // переключались всегда, поэтому там без сохранённого значения она включена;
  // в Android-приложении по умолчанию выключена, как и была
  if (!window.AndroidJS && localStorage.getItem('autoSwitchEpisodes') === null) {
    localStorage.setItem('autoSwitchEpisodes', 'true');
  }
  setupCheckboxWithStorage('auto-switch-episodes', 'autoSwitchEpisodes', 'autoSwitchEpisodes');

  // Устройства Apple — выбор внешнего плеера (Infuse, VLC, плееры tvOS…)
  setupApplePlayerChoice();

  // Размер субтитров — для всех, кроме Android
  setupSubtitleSizeSetting();
  setupOnlineSubsLangSetting();
  // Android-приложение — выход по «Назад» и меню приложения («Прочее»)
  setupAndroidAppSettings();

  if (window.AndroidJS) {
    // 7. Плеер по умолчанию — только в Android-приложении,
    // т.к. воспроизведение там всегда идёт через внешний плеер (AndroidJS.openPlayer).
    var choosePlayerContainer = getEl('choose-player-container');
    if (choosePlayerContainer) choosePlayerContainer.hidden = false;
    var choosePlayerBtn = getEl('choose-player-btn');
    if (choosePlayerBtn) {
      choosePlayerBtn.addEventListener('click', function () {
        if (typeof AndroidJS.choosePlayer === 'function') AndroidJS.choosePlayer();
      });
    }
  } else {
    // 7. Инициализация проверки Dolby Vision (безопасный вызов)
    if (typeof initDolbyVisionCheck === 'function') {
      try {
        initDolbyVisionCheck();
      } catch (e) {
        console.warn('⚠️ Ошибка инициализации Dolby Vision check:', e);
      }
    } else {
      tsLog('ℹ️ initDolbyVisionCheck не найдена, пропускаем');
    }
  }
}

/**
 * Настройки → Плеер → «Плеер для видео» на устройствах Apple: одна кнопка с именем
 * выбранного плеера, по ней — список плееров этого устройства. Список и запуск —
 * player.js (APPLE_PLAYERS, openAppleExternalPlayer).
 * В Android-приложении выбор свой (AndroidJS.choosePlayer), там раздел не нужен.
 */
function setupApplePlayerChoice() {
  var section = getEl('apple-player-section');
  var btn = getEl('apple-player-btn');
  var list = (!window.AndroidJS && typeof getApplePlayers === 'function') ? getApplePlayers() : null;
  if (!section || !btn || !list) return;
  section.hidden = false;
  // Apple TV, iPhone, iPad: в «Плеере» только выбор плеера и автопереключение
  // серий — остальное про серверный поток (styles.css: .apple-device-player)
  if (AppState.applePlatform === 'apple_tv' || AppState.applePlatform === 'apple') {
    var tab = getEl('player-tab-content');
    if (tab) tab.classList.add('apple-device-player');
  }

  function label() {
    var current = getApplePlayer();
    btn.textContent = 'Плеер: ' + (current ? current.name : '—');
  }

  // Список — то же меню выбора, что у фильтров поиска (control.js:
  // customFilterMenuState): стрелки, ОК, «Назад», мышь и палец. Меню пишет
  // выбор в select и шлёт change — select отдельный, в разметку не вставлен
  var select = document.createElement('select');
  list.forEach(function (p) {
    var o = document.createElement('option');
    o.value = p.id;
    o.textContent = p.name;
    select.appendChild(o);
  });
  select.addEventListener('change', function () {
    var picked = null;
    for (var i = 0; i < list.length; i++) if (list[i].id === select.value) picked = list[i];
    if (!picked) return;
    setApplePlayer(picked.id);
    label();
    showToast('Плеер: ' + picked.name);
    // Меню после выбора ставит фокус на select — возвращаем его на кнопку
    setTimeout(function () { if (typeof focusEl === 'function') focusEl(btn); }, 0);
  });

  btn.addEventListener('click', function () {
    if (typeof ensureCustomFilterMenu !== 'function' || typeof renderCustomFilterMenu !== 'function') return;
    var current = getApplePlayer();
    var index = 0;
    var options = list.map(function (p, i) {
      if (current && p.id === current.id) index = i;
      return { value: p.id, label: p.name };
    });
    select.value = current ? current.id : list[0].id;
    customFilterMenuState = { selectEl: select, title: 'Плеер для видео', options: options, index: index, value: select.value };
    ensureCustomFilterMenu().classList.remove('hidden');
    renderCustomFilterMenu();
  });

  label();
  if (typeof window.invalidateFocusCache === 'function') window.invalidateFocusCache();
}

/**
 * «Язык онлайн-субтитров» в разделе «Плеер»: окно как у часового пояса, но с
 * несколькими галочками (select multiple — control.js сам не закрывает окно по
 * OK). Языки хранит player.js (getOnlineSubsLangs/setOnlineSubsLangs), Android
 * получает их в online_subs — строку не прячем.
 */
function setupOnlineSubsLangSetting() {
  var row = getEl('online-subs-lang-container');
  var btn = getEl('online-subs-lang-btn');
  var select = getEl('online-subs-lang-select');
  var value = getEl('online-subs-lang-value');
  var langs = window.ONLINE_SUBS_LANGS;
  if (!row || !btn || !select) return;
  if (!langs || typeof window.setOnlineSubsLangs !== 'function') { row.hidden = true; return; }

  function label() {
    var chosen = window.getOnlineSubsLangs();
    var codes = chosen.map(function (l) { return l.code; });
    for (var i = 0; i < select.options.length; i++) select.options[i].selected = codes.indexOf(select.options[i].value) !== -1;
    if (value) value.textContent = chosen.map(function (l) { return l.label; }).join(', ');
  }

  langs.forEach(function (l) {
    var o = document.createElement('option');
    o.value = l.code;
    o.textContent = l.label;
    select.appendChild(o);
  });
  select.addEventListener('change', function () {
    var codes = [];
    for (var i = 0; i < select.options.length; i++) if (select.options[i].selected) codes.push(select.options[i].value);
    window.setOnlineSubsLangs(codes);
    label();
  });
  setupChoiceRow(btn, select);
  label();
}

/**
 * Строка выбора в настройках — как «Часовой пояс» (home.js): кнопка на всю
 * строку открывает окно со списком скрытого select (control.js:
 * openNativeSearchControl), заголовок окна — data-menu-title кнопки.
 */
function setupChoiceRow(btn, select) {
  btn.addEventListener('focus', function () { if (typeof focusEl === 'function') focusEl(btn); });
  btn.addEventListener('click', function () {
    if (typeof openNativeSearchControl !== 'function') return;
    if (typeof focusEl === 'function') focusEl(btn);
    openNativeSearchControl(select, btn);
  });
}

/**
 * «Размер субтитров» в разделе «Плеер». Список — то же меню выбора, что у
 * плеера Apple выше (customFilterMenuState); размеры и применение — в
 * player.js (SUBTITLE_SIZES, setSubtitleSize), там же пункт в шестерёнке плеера.
 * Android: субтитры рисует нативный плеер приложения — строку прячем.
 */
function setupSubtitleSizeSetting() {
  var row = getEl('subtitle-size-container');
  var btn = getEl('subtitle-size-btn');
  var select = getEl('subtitle-size-select');
  var value = getEl('subtitle-size-value');
  var sizes = window.SUBTITLE_SIZES;
  if (!row || !btn || !select) return;
  if (window.AndroidJS || !sizes || typeof window.setSubtitleSize !== 'function') { row.hidden = true; return; }

  function label() {
    var i = window.getSubtitleSize();
    select.value = String(i);
    if (value) value.textContent = sizes[i].label;
  }
  // Пункт шестерёнки плеера меняет тот же размер — подпись обновит он
  window.updateSubtitleSizeSetting = label;

  sizes.forEach(function (s, i) {
    var o = document.createElement('option');
    o.value = String(i);
    o.textContent = s.label;
    select.appendChild(o);
  });
  select.addEventListener('change', function () {
    window.setSubtitleSize(select.value);
    label();
  });
  setupChoiceRow(btn, select);
  label();
}

function setupExternalPlayerCheckbox() {
  var externalPlayerCheckbox = getEl('out-player');
  if (!externalPlayerCheckbox) return;

  var savedExternalPlayer = localStorage.getItem('externalPlayerEnabled') === 'true';
  window.externalPlayerEnabled = savedExternalPlayer;
  externalPlayerCheckbox.checked = savedExternalPlayer;

  if (typeof AppState !== 'undefined') AppState.externalPlayerEnabled = window.externalPlayerEnabled;
  tsLog('📱 Внешний плеер:', window.externalPlayerEnabled ? 'включен' : 'выключен');

  externalPlayerCheckbox.addEventListener('change', function (e) {
    window.externalPlayerEnabled = e.target.checked;
    localStorage.setItem('externalPlayerEnabled', window.externalPlayerEnabled);
    if (typeof AppState !== 'undefined') AppState.externalPlayerEnabled = window.externalPlayerEnabled;
    tsLog('📱 Внешний плеер:', window.externalPlayerEnabled ? 'включен' : 'выключен');
    if (window.externalPlayerEnabled && typeof showPlayerHint === 'function') {
      showPlayerHint('Внешний плеер включен. При воспроизведении будет открыт выбор приложений.');
    } else if (!window.externalPlayerEnabled && typeof showPlayerHint === 'function') {
      showPlayerHint('Внешний плеер выключен. Используется встроенный плеер.');
    }
  });
}

/**
 * Скрыть/показать часы в плеере. Одна настройка на два места: галочка «Скрыть
 * часы» в настройках (раздел «Плеер») и переключатель в шестерёнке плеера —
 * поэтому синхронизируем и галочку.
 */
function setClockHidden(hidden) {
  hideClockEnabled = !!hidden;
  try { localStorage.setItem('hideClockEnabled', hideClockEnabled); } catch (e) { }
  var cb = getEl('hide-clock');
  if (cb) cb.checked = hideClockEnabled;
  setupClockVisibility();
}
window.setClockHidden = setClockHidden;

/** Автопропуск заставки и титров: галка в разделе «Плеер» и пункт в шестерёнке */
function setAutoSkip(on) {
  AppState.autoSkipIntro = !!on;
  try { localStorage.setItem('autoSkipIntro', AppState.autoSkipIntro); } catch (e) { }
  var cb = getEl('auto-skip-intro');
  if (cb) cb.checked = AppState.autoSkipIntro;
  if (typeof window.syncAutoSkipCountdown === 'function') window.syncAutoSkipCountdown();
  tsLog('⏩ Автопропуск заставки и титров:', AppState.autoSkipIntro ? 'включён' : 'выключен');
}
window.setAutoSkip = setAutoSkip;

/** Ручное скрытие интерфейса плеера: галка в разделе «Плеер» и пункт в шестерёнке */
function setPlayerManualHide(on) {
  AppState.playerManualHide = !!on;
  try { localStorage.setItem('playerManualHide', AppState.playerManualHide); } catch (e) { }
  var cb = getEl('player-manual-hide');
  if (cb) cb.checked = AppState.playerManualHide;
  // Таймер бездействия перезапускаем по новому правилу: включили — он
  // снимается, выключили — HUD снова погаснет сам через IDLE_TIMEOUT
  if (AppState.currentScreen === 'player' && typeof window.resetMouseIdleTimer === 'function') {
    window.resetMouseIdleTimer();
  }
}
window.setPlayerManualHide = setPlayerManualHide;

/**
 * «Запоминать масштаб видео»: галка в разделе «Плеер» и пункт в шестерёнке.
 * Включена — последний режим кнопки масштаба (playerZoomMode) ставится при
 * следующем запуске приложения; выключена — каждый запуск «С полосами».
 * Флаг читаем прямо из localStorage: setupVideoPlayerControls идёт раньше,
 * чем галки раздела «Плеер» заполняют AppState.
 */
function isRememberZoomOn() {
  try { return localStorage.getItem('playerRememberZoom') === 'true'; } catch (e) { return false; }
}

function getRememberedZoomMode() {
  if (!isRememberZoomOn()) return null;
  var m = null;
  try { m = localStorage.getItem('playerZoomMode'); } catch (e) { }
  return /^(contain|fill|cover|zoom|none)$/.test(m || '') ? m : null;
}

function rememberZoomMode(mode) {
  if (!isRememberZoomOn()) return;
  try { localStorage.setItem('playerZoomMode', mode); } catch (e) { }
}

function setPlayerRememberZoom(on) {
  AppState.playerRememberZoom = !!on;
  try {
    localStorage.setItem('playerRememberZoom', AppState.playerRememberZoom);
    // Включили — запоминаем режим, что сейчас на экране (его и выбрали);
    // выключили — забываем, следующий запуск начнётся «С полосами»
    if (!AppState.playerRememberZoom) localStorage.removeItem('playerZoomMode');
    else if (typeof window.getVideoZoomMode === 'function') rememberZoomMode(window.getVideoZoomMode());
  } catch (e) { }
  var cb = getEl('player-remember-zoom');
  if (cb) cb.checked = AppState.playerRememberZoom;
  if (typeof window.updatePlayerSettingsMenu === 'function') window.updatePlayerSettingsMenu();
}
window.setPlayerRememberZoom = setPlayerRememberZoom;

/**
 * Галка скринсейвера в разделе «Плеер». В Android-приложении фильм идёт в
 * нативном плеере — там она не нужна. При снятом общем «Скринсейвере» она ни на
 * что не влияла бы, поэтому тоже прячем; своё значение она при этом хранит.
 */
function updatePlayerScreensaverRow() {
  var cb = getEl('player-screensaver');
  var row = cb && cb.closest('.checkbox-container');
  if (row) row.classList.toggle('hidden', !!window.AndroidJS || AppState.screensaver === false);
}

/** Скринсейвер целиком: галка в разделе «Прочее» */
function setScreensaver(on) {
  AppState.screensaver = !!on;
  try { localStorage.setItem('screensaver', AppState.screensaver); } catch (e) { }
  updatePlayerScreensaverRow();
  // Заставку и пелену, если уже вышли, снимет ближайший тик screensaver.js
}
window.setScreensaver = setScreensaver;

/** Скринсейвер в плеере: галка в разделе «Плеер» и пункт в шестерёнке */
function setPlayerScreensaver(on) {
  AppState.playerScreensaver = !!on;
  try { localStorage.setItem('playerScreensaver', AppState.playerScreensaver); } catch (e) { }
  var cb = getEl('player-screensaver');
  if (cb) cb.checked = AppState.playerScreensaver;
  // Пелену и заставку, если уже вышли, снимет ближайший тик screensaver.js:
  // плеер для него перестаёт считаться «на паузе»
}
window.setPlayerScreensaver = setPlayerScreensaver;

/**
 * «Скрыть часы»: часы не висят на экране постоянно, но показываются на своём
 * месте вместе с ХУДом и гаснут с ним (styles.css, .clock-hud-only). Раньше
 * они пропадали совсем — и с открытой панелью время было не узнать.
 */
function setupClockVisibility() {
  var clockDisplay = getEl('clock-display');
  if (clockDisplay) {
    clockDisplay.style.display = '';
    clockDisplay.classList.toggle('clock-hud-only', !!hideClockEnabled);
  }
}

// ==================== ОБ УСТРОЙСТВЕ ====================
// Раздел настроек «Об устройстве»: в каком приложении открыт TorrStream,
// что за платформа и каким плеером пойдёт видео. Нужен, чтобы человек (и
// поддержка в группе) сразу видел, по какой ветке работает его устройство.
var PLATFORM_NAMES = {
  vidaa: 'Hisense Vidaa',
  androidtv: 'Android TV',
  webos: 'LG webOS',
  tizen: 'Samsung Tizen',
  smarttv: 'Smart TV',
  ios: 'iOS',
  android: 'Android',
  desktop: 'Компьютер'
};

var APPLE_PLATFORM_NAMES = { apple_tv: 'Apple TV', apple: 'iPhone / iPad', macos: 'Mac' };

function deviceAppName() {
  if (window.AndroidJS) return 'Android-приложение TorrStream';
  if (AppState.platform === 'webos') return 'Приложение TorrStream для webOS';
  if (AppState.tizenApp) return 'Приложение TorrStream для Tizen';
  if (AppState.vidaaApp) return 'Приложение TorrStream для VIDAA';
  return 'Браузер (web)';
}

function devicePlayerName() {
  if (window.AndroidJS) return 'Внешний плеер Android';
  var apple = (typeof getApplePlayer === 'function') ? getApplePlayer() : null;
  if (apple && apple.template) return 'Внешний: ' + apple.name;
  if (AppState.transcodingFullOnOff && window.TizenAVPlay && TizenAVPlay.enabled()) return 'Встроенный (AVPlay Samsung), файл напрямую с TorrServer';
  if (AppState.transcodingFullOnOff) return 'Встроенный, файл напрямую с TorrServer';
  if (AppState.transcodingOnOff) return 'Встроенный, транскодирование TorrServer (HLS)';
  return 'Встроенный, поток через сервер TorrStream (HLS)';
}

/**
 * Браузер и его версия по userAgent. Порядок важен: Edge, Opera, Яндекс и
 * Samsung пишут в userAgent ещё и «Chrome/…», а Chrome — «Safari/…».
 * На телевизорах и в Android-приложении это встроенный Chromium — по его
 * версии и видно, что умеет страница.
 */
function browserVersionName() {
  var ua = navigator.userAgent || '';
  var known = [
    ['Edge', /Edg(?:e|A|iOS)?\/([\d.]+)/],
    ['Opera', /OPR\/([\d.]+)/],
    ['Яндекс Браузер', /YaBrowser\/([\d.]+)/],
    ['Samsung Internet', /SamsungBrowser\/([\d.]+)/],
    ['Firefox', /Firefox\/([\d.]+)/],
    ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/],
    // Samsung Tizen пишет версию движка без «Chrome/»: «… like Gecko) 69.0.3497.106/5.5 TV Safari/…»
    ['Chrome', /\) (\d+\.[\d.]+)\/[\d.]+ TV Safari/],
    ['Safari', /Version\/([\d.]+).*Safari/]
  ];
  for (var i = 0; i < known.length; i++) {
    var m = ua.match(known[i][1]);
    if (m) {
      // Android System WebView помечает себя «; wv)»
      var wv = known[i][0] === 'Chrome' && /; wv\)/.test(ua) ? 'WebView ' : '';
      return wv + known[i][0] + ' ' + m[1];
    }
  }
  return '—';
}

/**
 * Android-приложение, «Прочее» → «Выход из приложения»: выкл (удержание
 * «Назад» — меню приложения, как было), удержанием «Назад» или двойным
 * нажатием «Назад» на главной (config.js: rootBackPress). Одним выбором из
 * трёх — удержание и двойное нажатие взаимоисключающие. Режим хранит само
 * приложение (AndroidJS.getBackExitMode), подпись и меню берут его оттуда же.
 * В APK без этих методов (до 1.1.42) блок скрыт —
 * веб можно выложить раньше приложения. Кнопка «Меню приложения» — чтобы меню
 * оставалось доступным, когда удержание занято выходом, а кнопки «Меню» на
 * пульте нет.
 */
var BACK_EXIT_MODES = [
  { value: 'off', label: 'Выключен', title: 'выключен' },
  { value: 'hold', label: 'Удержанием «Назад»', title: 'удержанием «Назад»' },
  { value: 'double', label: 'Двойным нажатием «Назад»', title: 'двойным нажатием «Назад»' }
];

function getAndroidBackExitMode() {
  var bridge = window.AndroidJS;
  if (!bridge || typeof bridge.getBackExitMode !== 'function') return 'off';
  try { return String(bridge.getBackExitMode() || 'off'); } catch (e) { return 'off'; }
}
window.getAndroidBackExitMode = getAndroidBackExitMode;

var androidAppSettingsReady = false;

function setupAndroidAppSettings() {
  var block = getEl('android-app-settings');
  var btn = getEl('android-back-exit-btn');
  var bridge = window.AndroidJS;
  if (!block || !btn || !bridge || typeof bridge.getBackExitMode !== 'function' ||
      typeof bridge.setBackExitMode !== 'function') return;
  block.hidden = false;

  function modeIndex() {
    var mode = getAndroidBackExitMode();
    for (var i = 0; i < BACK_EXIT_MODES.length; i++) if (BACK_EXIT_MODES[i].value === mode) return i;
    return 0;
  }
  function label() {
    btn.textContent = 'Выход из приложения: ' + BACK_EXIT_MODES[modeIndex()].title;
  }
  label();
  if (androidAppSettingsReady) return;
  androidAppSettingsReady = true;

  // Список — то же меню выбора, что у размера субтитров (customFilterMenuState)
  var select = document.createElement('select');
  BACK_EXIT_MODES.forEach(function (m) {
    var o = document.createElement('option');
    o.value = m.value;
    o.textContent = m.label;
    select.appendChild(o);
  });
  select.addEventListener('change', function () {
    try { bridge.setBackExitMode(select.value); } catch (e) { }
    label();
    showToast('Выход из приложения: ' + BACK_EXIT_MODES[modeIndex()].title);
    // Меню после выбора ставит фокус на select — возвращаем его на кнопку
    setTimeout(function () { if (typeof focusEl === 'function') focusEl(btn); }, 0);
  });
  btn.addEventListener('click', function () {
    if (typeof ensureCustomFilterMenu !== 'function' || typeof renderCustomFilterMenu !== 'function') return;
    var index = modeIndex();
    select.value = BACK_EXIT_MODES[index].value;
    customFilterMenuState = {
      selectEl: select, title: 'Выход из приложения', index: index, value: select.value,
      options: BACK_EXIT_MODES.map(function (m) { return { value: m.value, label: m.label }; })
    };
    ensureCustomFilterMenu().classList.remove('hidden');
    renderCustomFilterMenu();
  });

  var menuRow = getEl('android-app-menu-row');
  var menuBtn = getEl('android-app-menu-btn');
  if (menuRow && menuBtn && typeof bridge.openAppMenu === 'function') {
    menuRow.hidden = false;
    menuBtn.onclick = function () {
      try { bridge.openAppMenu(); } catch (e) { }
    };
  }
  if (typeof window.invalidateFocusCache === 'function') window.invalidateFocusCache();
}

// Службы на Tizen — по IP телевизора или 127.0.0.1 (player.js: tizenServiceGet):
// 8096 — разбор заголовка MKV/MP4 (внутри TorrStream-Tizen.wgt), 8095 — ffprobe
// (отдельный TorrStream-ffprobe.wgt), 8099 и 8090 — TorrServer (checkTizenTorrServer). Ответы запоминаем на сеанс и
// перерисовываем «Об устройстве»
var tizenServiceStatus = {};
function checkTizenService(port, missing) {
  if (checkTizenService['busy' + port] || typeof window.tizenServiceGet !== 'function') return;
  checkTizenService['busy' + port] = true;
  var finish = function (text) { checkTizenService['busy' + port] = false; tizenServiceStatus[port] = text; renderDeviceInfo(); };
  tizenServiceGet(port, '/version', 10000, function (err, x, base) {
    if (err) { finish(err === 'нет ответа' ? 'не отвечает за 10 с' : missing); return; }
    (function () {
      var d = null;
      try { d = JSON.parse(x.responseText); } catch (e) { }
      if (!d) { finish('ответ не разобран (HTTP ' + x.status + ')'); return; }
      var head = 'служба ' + (d.service || '?') + ' (' + base.replace(/^http:\/\//, '') + ') · ';
      // Служба проверяет ffprobe в фоне при старте — спросим ещё раз через 3 с
      if (d.checking) {
        finish(head + 'проверяю ffprobe…');
        setTimeout(function () { tizenServiceStatus[port] = ''; renderDeviceInfo(); }, 3000);
        return;
      }
      // exec — чем служба читает файл: «файл» или «память» (запуск ffprobe),
      // «разбор» (заголовок MKV/MP4 на C# — ffprobe нет или запускать нельзя)
      if (d.ffprobe) {
        finish(head + d.ffprobe + (d.exec === 'память' ? ' · запуск из памяти' + (d.fileError ? ' (файл: ' + d.fileError + ')' : '') : '') +
          (d.exec === 'разбор' && d.note ? ' (' + d.note + ')' : ''));
      } else {
        finish(head + 'ffprobe не запускается' + (d.error ? ': ' + d.error : '') +
          (d.fileError ? ' · файл: ' + d.fileError : '') + (d.memoryError ? ' · из памяти: ' + d.memoryError : ''));
      }
    })();
  });
}

// TorrServer на телевизоре (MonoServer с 2.0.6 — 8099, прежние и обычный TorrServer — 8090): наша служба MonoServer-Tizen.wgt (до 1.0.18 — TorrServer-Tizen) отвечает
// на /version подробностями (движок, .NET, кэш), чужой TorrServer — только /echo
function checkTizenTorrServer(port) {
  port = port || 8099;
  if (port === 8099 && checkTizenService.busyTs || typeof window.tizenServiceGet !== 'function') return;
  checkTizenService.busyTs = true;
  var finish = function (text) { checkTizenService.busyTs = false; tizenServiceStatus.ts = text; renderDeviceInfo(); };
  tizenServiceGet(port, '/version', port === 8099 ? 4000 : 10000, function (err, x, base) {
    if (err && port === 8099) { checkTizenTorrServer(8090); return; }
    if (err) { finish(err === 'нет ответа' ? 'не отвечает за 10 с' : 'не установлен (на Tizen 5.5 — MonoServer-Tizen.wgt)'); return; }
    var d = null;
    try { d = JSON.parse(x.responseText); } catch (e) { }
    var where = ' (' + base.replace(/^http:\/\//, '') + ')';
    if (d && (d.name === 'MonoServer' || d.name === 'TorrStream TorrServer')) {
      finish('служба ' + d.service + where + ' · ' + d.engine + ' · ' + d.runtime + ' · кэш ' + d.cache_mb + ' МБ, занято ' + d.memory_mb +
        ' МБ · торрентов ' + d.torrents + ', открыто ' + d.active + (d.evict ? '' : ' · вытеснение кусков не работает') +
        (d.error ? ' · ошибка: ' + d.error : ''));
      return;
    }
    tizenServiceGet(port, '/echo', 5000, function (err2, x2) {
      finish(!err2 && x2 && x2.status === 200 ? 'TorrServer ' + String(x2.responseText || '').trim().slice(0, 60) + where : 'порт ' + port + ' занят, но это не TorrServer');
    });
  });
}

// Окно с системной клавиатурой (config.js: kbdViewportInfo) — ужимает ли она
// окно и до скольких. Пусто, пока клавиатура окно не уменьшала.
function deviceKeyboardViewport() {
  var k = window.kbdViewportInfo && window.kbdViewportInfo.keyboard;
  return k ? ' · с клавиатурой ' + k.w + '×' + k.h : '';
}

function renderDeviceInfo() {
  var box = getEl('device-info');
  if (!box) return;
  // Разрешение интерфейса в Android (index.html: uiViewport): страница
  // уменьшена масштабом — показываем настоящий множитель и исходную ширину
  var vp = window.uiViewport;
  var dpr = (window.devicePixelRatio || 1) * (vp ? vp.native / vp.width : 1);
  var vpNote = vp && vp.width !== vp.native ? ' · у системы ' + vp.native + '×' + (vp.height || screen.height) : '';
  var rows = [
    ['Приложение', deviceAppName()],
    ['Платформа', APPLE_PLATFORM_NAMES[AppState.applePlatform] || PLATFORM_NAMES[AppState.platform] || AppState.platform || '—'],
    ['Плеер', devicePlayerName()],
    ['Версия', AppState.currentVersion || '—'],
    ['Браузер', browserVersionName()],
    ['User-Agent', navigator.userAgent || '—'],
    ['Экран', window.innerWidth + '×' + window.innerHeight + (dpr !== 1 ? ' (×' + (Math.round(dpr * 100) / 100) + ')' : '') + vpNote + deviceKeyboardViewport()]
  ];
  // Hisense: прошивка и VIDAA OS (config.js: detectVidaaInfo) — от версии
  // VIDAA зависит, играет ли плеер файл напрямую
  if (AppState.vidaaOsVersion || AppState.vidaaFirmware) {
    rows.splice(2, 0,
      ['Прошивка', AppState.vidaaFirmware || '—'],
      ['VIDAA OS', (AppState.vidaaOsVersion || '—') + (AppState.vidaaDirectPlay ? ' · видео напрямую с TorrServer' : '')]);
  }
  // webOS: как прошёл поиск субтитров у медиасервиса при последнем запуске
  // видео (player.js: webosSubsStart) — чтобы по отчёту было видно, где обрыв
  if (AppState.platform === 'webos') {
    var d = window.webosSubsDiag;
    var subs;
    if (!d || !d.bridge) subs = 'видео ещё не запускали';
    else if (d.bridge === 'нет') subs = 'нет доступа к Luna (PalmServiceBridge)';
    else {
      subs = d.bridge + ' · mediaId: ' + (d.mediaId || ('нет за ' + Math.round(d.waitedMs / 1000) + ' с')) +
        ' · ответов: ' + d.responses +
        ' · sourceInfo: ' + (d.sourceInfo ? 'да' : 'нет') +
        (d.tracks !== null ? ' · дорожек: ' + d.tracks : '') +
        (d.audio !== null && d.audio !== undefined ? ' · звук: ' + d.audio : '') +
        (d.probe ? ' · ffprobe: ' + d.probe : '') +
        (d.keys ? ' · поля: ' + d.keys : '') +
        (d.error ? ' · ошибка: ' + d.error : '');
    }
    rows.push(['Субтитры webOS', subs]);
  }
  // Tizen: доступен ли этой странице Device API (выход «Назад», медиаклавиши).
  // Открытой с сервера странице прошивка может его не дать — тогда приложение
  // узнаётся по метке запускалки, а медиаклавиши регистрирует сама запускалка
  if (AppState.platform === 'tizen') {
    rows.splice(2, 0, ['Tizen', (AppState.tizenVersion || '—') + (AppState.tizenModel ? ' · ' + AppState.tizenModel : '')]);
  }
  if (AppState.tizenApp) {
    rows.push(['Tizen API', window.tizen ? 'есть' : 'нет (только метка запускалки)']);
  }
  // Прямой файл (без перекодирования): что отдал <video> при последнем запуске
  // и ответил ли сервис названий дорожек (player.js: initTranscodingOffPlayback)
  var dp = window.directPlaybackDiag;
  if (dp && dp.file) {
    rows.push(['Прямой файл', dp.file +
      ' · звук: ' + (dp.audio === null ? '—' : dp.audio) +
      ' · субтитры: ' + (dp.text === null ? '—' : dp.text) + (dp.kinds ? ' (' + dp.kinds + ')' : '') +
      (dp.probe ? ' · названия: ' + dp.probe : '')]);
    if (dp.subs) rows.push(['Выбор субтитров', dp.subs]);
  }
  // Tizen: свои службы названий дорожек — работают ли
  if (AppState.tizenApp) {
    var tracksPort = window.TIZEN_TRACKS_PORT || 8096, ffprobePort = window.TIZEN_FFPROBE_PORT || 8095;
    // Итог служб по последнему файлу (player.js: directProbeStart) — даже если
    // названия первым прислал CUB
    var lastLocal = window.directPlaybackDiag && directPlaybackDiag.local;
    rows.push(['Дорожки на ТВ', (tizenServiceStatus[tracksPort] || 'проверка…') + (lastLocal ? ' · последний файл: ' + lastLocal : '')]);
    rows.push(['ffprobe на ТВ', tizenServiceStatus[ffprobePort] || 'проверка…']);
    rows.push(['TorrServer на ТВ', tizenServiceStatus.ts || 'проверка…']);
    // Карточки Smart Hub Preview (js/tizen-preview.js): что ответил Smart Hub
    rows.push(['Smart Hub', window.TizenPreview ? TizenPreview.statusText() : 'не загружено (нет Device API)']);
    if (!tizenServiceStatus.ts) checkTizenTorrServer();
    if (!tizenServiceStatus[tracksPort]) checkTizenService(tracksPort, 'не запущена (нужен TorrStream-Tizen 1.1.4+)');
    if (!tizenServiceStatus[ffprobePort]) checkTizenService(ffprobePort, 'не установлена (TorrStream-ffprobe.wgt, Tizen 6+)');
  }
  // Прямой файл через WASM (wasm-playback.js): включится ли и почему нет, что
  // умеет MSE этого браузера (HEVC, 10 бит, Dolby Vision) и до какого этапа
  // дошёл последний запуск — он хранится и после перезапуска приложения
  if (window.WasmPlayback && WasmPlayback.whyNot) {
    var wasmWhy = WasmPlayback.whyNot();
    rows.push(['WASM', (wasmWhy ? 'не включится: ' + wasmWhy : 'включится в прямом режиме') + ' · ' + WasmPlayback.support()]);
    rows.push(['WASM, последний запуск', WasmPlayback.lastRunText()]);
  }
  // Последний трейлер RuTube (catalog.js: rutubeTrailerDiagText): видео напрямую
  // с RuTube или через сервер, поиск — службой на ТВ или через сервер и почему
  rows.push(['Трейлеры RuTube', typeof window.rutubeTrailerDiagText === 'function' ? rutubeTrailerDiagText() : '—']);
  // Tizen: дорожки, как их видит AVPlay (js/tizen-avplay.js), — сырые extra_info
  if (window.tizenAvplayDiag) rows.push(['Дорожки AVPlay', window.tizenAvplayDiag]);
  // Выбранная / игравшая дорожка на последней сверке (tizen-avplay.js: enforceTracks)
  if (window.tizenAvplayTrackDiag) rows.push(['Выбор дорожек AVPlay', window.tizenAvplayTrackDiag]);
  // Есть ли у AVPlay setVideoRoi — без него «Обрезка» и «Увеличить» как «С полосами»
  if (window.tizenAvplayRoi) rows.push(['Обрезка кадра AVPlay', window.tizenAvplayRoi]);
  var html = '';
  for (var i = 0; i < rows.length; i++) {
    html += '<div class="device-info-row"><span class="device-info-label">' + escapeHtml(rows[i][0]) +
      '</span><span class="device-info-value">' + escapeHtml(String(rows[i][1])) + '</span></div>';
  }
  box.innerHTML = html;
}
window.renderDeviceInfo = renderDeviceInfo;

// ==================== МЕНЮ КОНФИГУРАЦИИ ====================
function setupConfigMenu() {
  if (!Element.prototype.closest) {
    Element.prototype.closest = function (selector) {
      var element = this;
      while (element && element.nodeType === 1) {
        if (element.matches(selector)) return element;
        element = element.parentNode;
      }
      return null;
    };
  }

  var menuItems = document.querySelectorAll('.menu-item');
  for (var i = 0; i < menuItems.length; i++) {
    var menuItem = menuItems[i];
    menuItem.removeEventListener('click', menuItem._configClickHandler);

    var clickHandler = function (event) {
      if (event.stopPropagation) event.stopPropagation();
      var tabId = this.getAttribute('data-tab') || this.id;
      var isActive = this.classList.contains('active');
      tsLog('🔘 Нажато меню:', tabId, 'Активно:', isActive);

      if (isActive) {
        var content = getEl(tabId + '-content');
        if (content) content.style.display = 'none';
        this.classList.remove('active');
        if (this.blur) this.blur();
      } else {
        if (typeof switchConfigTab === 'function') switchConfigTab(tabId);
        if (typeof setConfigMenuActive === 'function') setConfigMenuActive(this.id);
        if (this.focus) this.focus();
      }
      // Рамка пульта (.focused) — туда же, куда нажали мышью или пальцем: иначе
      // она оставалась на прежнем разделе (по умолчанию «TorrServer»), и пульт
      // продолжал бы от него
      if (typeof focusEl === 'function') focusEl(this);
    };

    menuItem._configClickHandler = clickHandler;
    menuItem.addEventListener('click', clickHandler);
  }
  tsLog('✅ Настройки меню инициализированы, элементов:', menuItems.length);
}

// ==================== ОШИБКИ ====================
function showInitError() {
  var errorDiv = document.createElement('div');
  errorDiv.style.cssText = 'position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%); background: rgba(0,0,0,0.9); color: #ff6a6a; padding: 20px; border-radius: 12px; text-align: center; z-index: 10000; border: 1px solid #ff6a6a;';
  errorDiv.innerHTML = '<div style="font-size: 48px; margin-bottom: 10px;">⚠️</div>' +
    '<div style="margin-bottom: 10px;">Ошибка инициализации приложения</div>' +
    '<div style="font-size: 12px; color: #aaa;">Попробуйте обновить страницу</div>' +
    '<button onclick="location.reload()" style="margin-top: 15px; padding: 8px 20px; background: #4a9eff; border: none; border-radius: 6px; color: white; cursor: pointer;">Обновить</button>';
  document.body.appendChild(errorDiv);
}

// ==================== МЫШЬ И ИНТЕРФЕЙС ====================
// showPlayerHint — в player.js. Здесь была вторая, упрощённая копия: app.js
// грузится позже и перекрывала ту, поэтому «Нажмите Назад ещё раз» при
// скрытом HUD не было видно.

// ==================== ТЕСТ СКОРОСТИ ====================
function setupSpeedTest() {
  var speedtestBtn = getEl('speedtest-btn');
  if (!speedtestBtn) return;

  speedtestBtn.addEventListener('click', async function () {
    tsLog('📡 Запуск замера скорости...');
    var torrserverUrlInput = getEl('torrserver-url');
    // С протоколом, даже если его не ввели (torrents.js: normalizeTorrServerUrl)
    var torrServerUrl = typeof window.torrServerUrlFromField === 'function'
      ? window.torrServerUrlFromField()
      : (torrserverUrlInput ? torrserverUrlInput.value.trim() : '');

    // Окно замера (speedtest.js) показывает и пустой адрес, и ошибки
    if (typeof SpeedTest !== 'undefined' && SpeedTest.run) {
      await SpeedTest.run(torrServerUrl);
    } else {
      console.error('❌ Модуль SpeedTest не загружен');
    }
  });
}

// ==================== JACRED URL ====================
function initJacredUrlStorage() {
  bindJacredField('jacred-url', 'jacred URL');
  // В приложении Tizen поиска по умолчанию нет (torrents.js: getJacredHost),
  // и подсказка «jac.red» в пустом поле читалась бы как значение по умолчанию
  var jacredInput = getEl('jacred-url');
  if (jacredInput && AppState.tizenApp) jacredInput.placeholder = 'Адрес вашего Jacred или Jackett';
  // API ключ — поле рядом с адресом; в запрос уходит как &apikey=
  // (torrents.js: buildJacredSearchUrl). Значение в лог не пишем.
  bindJacredField('jacred-apikey', null);
}

function bindJacredField(id, logName) {
  var input = getEl(id);
  if (!input) return;

  var saved = localStorage.getItem(id);
  if (saved) {
    input.value = saved;
    if (logName) tsLog('📦 Загружен ' + logName + ':', saved);
  }

  var debouncedSave = debounce(function () {
    var value = input.value.trim();
    localStorage.setItem(id, value);
    if (logName) tsLog('💾 Сохранён ' + logName + ':', value);
  }, APP_CONSTANTS.JACRED_SAVE_DELAY_MS);

  input.addEventListener('input', debouncedSave);
  input.addEventListener('blur', function () {
    localStorage.setItem(id, input.value.trim());
  });
}
// ==================== ПРОВЕРКА DOLBY VISION ====================
// Поддержка кодека: MSE (hls.js), ManagedMediaSource (Safari/iOS 17+) и
// нативный <video>. Прежде проверялся только MediaSource с dvh1.08.06, и
// устройства, умеющие лишь dvhe (часть webOS/Tizen/Vidaa), считались «без DV».
function isCodecSupportedAnywhere(type) {
  try {
    if (typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported && MediaSource.isTypeSupported(type)) return true;
  } catch (e) { }
  try {
    if (typeof ManagedMediaSource !== 'undefined' && ManagedMediaSource.isTypeSupported && ManagedMediaSource.isTypeSupported(type)) return true;
  } catch (e) { }
  try {
    var v = document.createElement('video');
    if (v.canPlayType && v.canPlayType(type) === 'probably') return true;
  } catch (e) { }
  return false;
}

function checkDolbyVisionSupport() {
  var tests = [
    { name: 'HEVC Main 10', codec: 'video/mp4; codecs="hvc1.2.4.L150.B0"' },
    { name: 'H.264 (AVC)', codec: 'video/mp4; codecs="avc1.640028"' },
    { name: 'Dolby Vision Profile 8 (dvh1)', codec: 'video/mp4; codecs="dvh1.08.06"', dv: 'p8' },
    { name: 'Dolby Vision Profile 8 (dvhe)', codec: 'video/mp4; codecs="dvhe.08.06"', dv: 'p8' },
    { name: 'Dolby Vision Profile 5 (dvh1)', codec: 'video/mp4; codecs="dvh1.05.06"', dv: 'p5' },
    { name: 'Dolby Vision Profile 5 (dvhe)', codec: 'video/mp4; codecs="dvhe.05.06"', dv: 'p5' },
    { name: 'Dolby Vision AV1 (dav1)', codec: 'video/mp4; codecs="dav1.10.06"', dv: 'av1' },
    { name: 'AV1 Main', codec: 'video/mp4; codecs="av01.0.08M.08"' }
  ];

  var results = [];
  var variants = { p8: false, p5: false, av1: false };

  tsLog('🔍 Проверка поддержки кодеков:');
  for (var i = 0; i < tests.length; i++) {
    var test = tests[i];
    var supported = isCodecSupportedAnywhere(test.codec);
    results.push({ name: test.name, codec: test.codec, supported: supported });
    tsLog('   ' + (supported ? '✅' : '❌') + ' ' + test.name);
    if (supported && test.dv) variants[test.dv] = true;
  }

  return {
    supported: variants.p8 || variants.av1,
    variants: variants,
    codecs: results
  };
}

function updateDolbyVisionUI(result) {
  var statusIcon = getEl('dv-status-icon');
  var statusText = getEl('dv-status-text');
  var codecsList = getEl('dv-codecs-list');

  if (!statusIcon || !statusText) return;

  if (result.supported) {
    statusIcon.textContent = '✅';
    statusIcon.style.color = '#4caf50';
    statusText.innerHTML = '<span style="color: #4caf50; font-weight: 600;">Dolby Vision поддерживается</span>';
    statusText.innerHTML += '<div style="font-size: 12px; color: #aaa; margin-top: 4px;">Ваше устройство может воспроизводить контент в Dolby Vision</div>';
  } else {
    statusIcon.textContent = '❌';
    statusIcon.style.color = '#ff6a6a';
    statusText.innerHTML = '<span style="color: #ff6a6a; font-weight: 600;">Dolby Vision НЕ поддерживается</span>';
    statusText.innerHTML += '<div style="font-size: 12px; color: #aaa; margin-top: 4px;">Будет использоваться стандартное HDR или SDR</div>';
  }

  if (codecsList && result.codecs && result.codecs.length > 0) {
    var html = '<div style="color: #888; margin-bottom: 8px;">Поддержка кодеков:</div>';
    for (var i = 0; i < result.codecs.length; i++) {
      var codec = result.codecs[i];
      var icon = codec.supported ? '✅' : '❌';
      var color = codec.supported ? '#4caf50' : '#ff6a6a';
      html += '<div style="margin: 4px 0; color: ' + color + ';">';
      html += icon + ' ' + codec.name;
      html += '</div>';
    }
    codecsList.innerHTML = html;
    codecsList.style.display = 'block';
  }

  if (typeof AppState !== 'undefined') {
    AppState.dolbyVisionSupported = result.supported;
    AppState.supportedCodecs = result.codecs;
  }

  try {
    localStorage.setItem('dolbyVisionSupported', result.supported ? 'true' : 'false');
    localStorage.setItem('supportedCodecs', JSON.stringify(result.codecs));
    // Результат привязан к браузеру: после обновления прошивки/браузера
    // старое «не поддерживается» не должно залипать навсегда
    localStorage.setItem('dolbyVisionCheckUA', navigator.userAgent);
  } catch (e) {
    console.warn('Не удалось сохранить результаты проверки DV:', e);
  }
}

function initDolbyVisionCheck() {
  var checkBtn = getEl('dv-check-btn');

  // Блок «Поддержка Dolby Vision» (статус и список кодеков) не показываем:
  // с крупными настройками он уходил под прокрутку, а нужен был лишь ради
  // переключателя «Предпочитать Dolby Vision». Итог проверки теперь — подпись
  // под этим переключателем (index.html), а сам он виден только при
  // поддержке (ниже). Проверка и её результаты в localStorage работают как
  // раньше — блок остаётся в разметке скрытым.
  var dvSection = getEl('dv-support-section');
  if (dvSection) dvSection.hidden = true;

  // ИСПРАВЛЕНО: убран Optional Chaining (?.)
  var dvOnOffEl = getEl('dvOnOff');
  var dvCheckboxContainer = dvOnOffEl ? dvOnOffEl.closest('.checkbox-container') : null;
  var dvCheckbox = dvOnOffEl;

  var dvSupported = false;
  try {
    var savedSupported = localStorage.getItem('dolbyVisionSupported');
    var savedCodecs = localStorage.getItem('supportedCodecs');
    var savedUA = localStorage.getItem('dolbyVisionCheckUA');
    if (savedSupported !== null && savedCodecs && savedUA === navigator.userAgent) {
      var result = {
        supported: savedSupported === 'true',
        codecs: JSON.parse(savedCodecs)
      };
      updateDolbyVisionUI(result);
      dvSupported = result.supported;
    }
  } catch (e) {
    console.warn('Не удалось загрузить сохранённые результаты DV:', e);
  }

  if (dvCheckboxContainer) {
    if (dvSupported) {
      dvCheckboxContainer.classList.remove('hidden');
      tsLog('✅ Dolby Vision поддерживается - чекбокс предпочтения виден');
    } else {
      dvCheckboxContainer.classList.add('hidden');
      tsLog('❌ Dolby Vision не поддерживается - чекбокс предпочтения скрыт');
    }
  }

  if (dvCheckbox) {
    // Пока пользователь сам не выбирал, DV включён там, где он поддерживается
    var rawDvPreferred = localStorage.getItem('dvPreferred');
    var savedDvPreferred = rawDvPreferred === null ? dvSupported : rawDvPreferred === 'true';
    dvPreferred = savedDvPreferred;
    dvCheckbox.checked = savedDvPreferred;

    if (typeof AppState !== 'undefined') {
      AppState.dvPreferred = dvPreferred;
    }
    tsLog('🎬 Предпочтение Dolby Vision:', dvPreferred ? 'включено' : 'выключено');

    dvCheckbox.addEventListener('change', function (e) {
      dvPreferred = e.target.checked;
      try {
        localStorage.setItem('dvPreferred', dvPreferred);
      } catch (err) {
        console.warn('Не удалось сохранить предпочтение DV:', err);
      }

      if (typeof AppState !== 'undefined') {
        AppState.dvPreferred = dvPreferred;
      }

      tsLog('🎬 Предпочтение Dolby Vision:', dvPreferred ? 'включено' : 'выключено');

      if (typeof showPlayerHint === 'function') {
        var msg = dvPreferred
          ? '🎬 Dolby Vision будет предпочитаться при наличии'
          : '🎬 Стандартное HDR будет использоваться по умолчанию';
        showPlayerHint(msg);
      }
    });
  }

  if (checkBtn) {
    checkBtn.addEventListener('click', function () {
      checkBtn.disabled = true;
      checkBtn.textContent = 'Проверка...';

      setTimeout(function () {
        try {
          var result = checkDolbyVisionSupport();
          updateDolbyVisionUI(result);

          if (dvCheckboxContainer) {
            if (result.supported) {
              dvCheckboxContainer.classList.remove('hidden');
            } else {
              dvCheckboxContainer.classList.add('hidden');
            }
          }

          if (typeof showPlayerHint === 'function') {
            var msg = result.supported
              ? '✅ Dolby Vision поддерживается на вашем устройстве'
              : '❌ Dolby Vision не поддерживается, будет использоваться HDR/SDR';
            showPlayerHint(msg);
          }
        } catch (e) {
          console.error('Ошибка проверки DV:', e);
          alert('Ошибка при проверке: ' + e.message);
        }
        checkBtn.disabled = false;
        checkBtn.textContent = 'Проверить снова';
      }, 100);
    });
  }
}

// Автоматическая проверка при загрузке (один раз)
(function () {
  function runAutoCheck() {
    try {
      // Сохранённый положительный результат для этого же браузера — не
      // перепроверяем. Отрицательный перепроверяем: проверка дешёвая, а
      // список кодеков расширялся.
      if (localStorage.getItem('dolbyVisionSupported') === 'true' &&
        localStorage.getItem('dolbyVisionCheckUA') === navigator.userAgent) {
        return;
      }
    } catch (e) {
      // localStorage недоступен
    }

    setTimeout(function () {
      try {
        var result = checkDolbyVisionSupport();
        updateDolbyVisionUI(result);

        // ИСПРАВЛЕНО: убран Optional Chaining
        var dvOnOffEl = getEl('dvOnOff');
        var dvCheckboxContainer = dvOnOffEl ? dvOnOffEl.closest('.checkbox-container') : null;

        if (dvCheckboxContainer) {
          if (result.supported) {
            dvCheckboxContainer.classList.remove('hidden');
          } else {
            dvCheckboxContainer.classList.add('hidden');
          }
        }

        // Первое обнаружение поддержки: включаем DV, если пользователь
        // ещё не выбирал сам
        var rawPref = null;
        try { rawPref = localStorage.getItem('dvPreferred'); } catch (e) { }
        if (rawPref === null) {
          dvPreferred = !!result.supported;
          if (typeof AppState !== 'undefined') AppState.dvPreferred = dvPreferred;
          if (dvOnOffEl) dvOnOffEl.checked = dvPreferred;
        }
      } catch (e) {
        console.warn('Ошибка автоматической проверки DV:', e);
      }
    }, 1000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', runAutoCheck);
  } else {
    runAutoCheck();
  }
})();

window.checkDolbyVisionSupport = checkDolbyVisionSupport;


// ==================== ЭКСПОРТ ====================
window.setupSpeedTest = setupSpeedTest;
window.showPlayerHint = showPlayerHint;
window.updateTimeDisplay = updateTimeDisplay;
window.updatePlayPauseButton = updatePlayPauseButton;
window.updateBufferDisplay = updateBufferDisplay;
window.forceUpdateDuration = forceUpdateDuration;
window.destroyHls = destroyHls;
window.seekStream = seekStream;
window.checkPlaylistExists = checkPlaylistExists;
window.reloadHlsPlaylist = reloadHlsPlaylist;
window.getFileNameByHash = getFileNameByHash;
window.syncPlayerTitleVisibility = syncPlayerTitleVisibility;
window.updatePlayerTitle = updatePlayerTitle;
window.updateEpisodeButtons = updateEpisodeButtons;
window.showPlayerLoading = showPlayerLoading;
window.hidePlayerLoading = hidePlayerLoading;
window.startTimecodeSaving = startTimecodeSaving;
window.stopTimecodeSaving = stopTimecodeSaving;
window.saveTimecodeToServer = saveTimecodeToServer;
window.loadTimecodeFromServer = loadTimecodeFromServer;
window.clearTimecodeData = clearTimecodeData;
window.startNearEndCheck = startNearEndCheck;
window.exitPlayer = exitPlayer;
window.switchToEpisode = switchToEpisode;
window.toggleEpisodesPanel = toggleEpisodesPanel;
window.renderEpisodesList = renderEpisodesList;
window.toggleAudioPanel = toggleAudioPanel;
window.switchAudioTrack = switchAudioTrack;
window.renderAudioTracks = renderAudioTracks;
window.loadFileInfo = loadFileInfo;
window.saveAudioPreference = saveAudioPreference;
window.loadAudioPreference = loadAudioPreference;

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', function () {
    init();
  });
} else {
  // DOM уже готов (скрипт загружен асинхронно) — запускаем сразу
  init();
}

// Измеритель длинных кадров по ?perf=1 (public/js/perf-probe.js).
//
// Подключается отсюда, а не из index.html: главную страницу сервер отдаёт с
// зеркала (routes/proxy.js), поэтому строка в локальном index.html заработает
// только после выкладки, а модули под ?local=1 подменяются сразу. Зонд сам
// проверяет флаг и не грузится дважды.
if (location.search.indexOf('perf=1') !== -1 && !window.__perfProbe) {
  (function () {
    var s = document.createElement('script');
    s.src = 'js/perf-probe.js?v=' + Date.now();
    document.head.appendChild(s);
  })();
}
