# HEVC → H.264 на ПК

В прямом режиме на ПК воркер транскодирует HEVC в H.264, если MSE отклоняет исходный видеокодек и принимает H.264. Выход — H.264 с AAC в fMP4, до 1280×720. PQ и HLG преобразуются в SDR. Встроенные субтитры в этом режиме отсутствуют. На проверенных SDR- и HDR-раздачах кодирование в Chrome 69 отставало от воспроизведения.

## Сборка для Chrome 69

Из корня репозитория установите Babel и скачайте пакеты с совместимым ядром и Binaryen.

```sh
npm ci --prefix tools/legacy-build
npm pack @ffmpeg/core@0.12.0 binaryen@125.0.0
mkdir -p ffmpeg-core binaryen
tar -xf ffmpeg-core-0.12.0.tgz -C ffmpeg-core
tar -xf binaryen-125.0.0.tgz -C binaryen
node tools/wasm-video/build.cjs ffmpeg-core/package/dist/umd binaryen/package/bin/wasm-opt
```

Скрипт подготовит файлы в `msx/js/wasm-video/`. Для проверки через локальный сервер TorrStream передайте путь к `public/js/wasm-video/` третьим аргументом, используйте `wasm-playback.js` и `h264-worker.js` из этой версии и откройте плеер с `?local=1`.

## Исходники FFmpeg

Модуль использует FFmpeg 5.1.3 с `libx264` из `@ffmpeg/core` 0.12.0. Модификации TorrStream для старых браузеров находятся в [`build.cjs`](build.cjs). Скрипт понижает требования WASM и адаптирует передачу 64-битных аргументов между JavaScript и WASM.

- [Исходники ffmpeg.wasm версии из npm](ffmpeg-wasm-0.12.0-source.tar.gz)
- [Ревизия и рецепт компиляции ffmpeg.wasm с исходниками зависимостей](https://github.com/ffmpegwasm/ffmpeg.wasm/blob/f628661cad10d47274d05b2c71448bb843c4a473/Dockerfile)
- [Исходники FFmpeg 5.1.3](https://ffmpeg.org/releases/ffmpeg-5.1.3.tar.xz)
- [Исходники libx264 из рецепта сборки](https://github.com/ffmpegwasm/x264/tree/4-cores)
- [GNU GPL](COPYING.GPLv2)
