'use strict';

var fs = require('node:fs');
var path = require('node:path');
var cp = require('node:child_process');

if (!process.argv[2] || !process.argv[3]) {
  console.error('Usage: node tools/wasm-video/build.cjs <@ffmpeg/core dist/umd> <Binaryen bin/wasm-opt> [output directory]');
  process.exit(1);
}

var input = path.resolve(process.argv[2]);
var wasmOpt = path.resolve(process.argv[3]);
var output = path.resolve(process.argv[4] || path.join(__dirname, '../../msx/js/wasm-video'));
var target = path.join(output, 'ffmpeg-core-0.12.0-mvp');
var babelPaths = { paths: [path.resolve(__dirname, '../legacy-build')] };
var babel = require(require.resolve('@babel/core', babelPaths));
var wasm = path.join(input, 'ffmpeg-core.wasm');
if (fs.readFileSync(wasm).includes(Buffer.from('--enable-nonfree'))) {
  throw new Error('Expected the redistributable @ffmpeg/core 0.12.0 build');
}
var script = fs.readFileSync(path.join(input, 'ffmpeg-core.js'), 'utf8');

// Chrome 69 has BigInt in JavaScript. WASM imports need i32 pairs on its ABI.
function replaceGlue(search, replacement) {
  if (script.indexOf(search) < 0) throw new Error('Unexpected FFmpeg 0.12.0 glue: ' + search);
  script = script.replace(search, replacement);
}
replaceGlue('function is_timeout(diff) {',
  'function is_timeout(low, high) { var diff = high * 4294967296 + (low >>> 0);');
replaceGlue('function _fd_seek(fd, offset, whence, newOffset) {',
  'function _fd_seek(fd, low, high, whence, newOffset) { var offset = BigInt(high) * BigInt(4294967296) + BigInt(low >>> 0);');
replaceGlue('function invoke_iiiijj(index,a1,a2,a3,a4,a5) {\n  var sp = stackSave();\n  try {\n    return getWasmTableEntry(index)(a1,a2,a3,a4,a5);',
  'function invoke_iiiijj(index,a1,a2,a3,a4Low,a4High,a5Low,a5High) {\n  var sp = stackSave();\n  try {\n    return Module.asm.dynCall_iiiijj(index,a1,a2,a3,a4Low,a4High,a5Low,a5High);');
replaceGlue('function invoke_iij(index,a1,a2) {\n  var sp = stackSave();\n  try {\n    return getWasmTableEntry(index)(a1,a2);',
  'function invoke_iij(index,a1,a2Low,a2High) {\n  var sp = stackSave();\n  try {\n    return Module.asm.dynCall_iij(index,a1,a2Low,a2High);');
replaceGlue('"is_timeout": is_timeout,', '"setTempRet0": function (value) { Module.tempRet0 = value; },\n  "is_timeout": is_timeout,');
var result = babel.transformSync(script, {
  babelrc: false, configFile: false, sourceType: 'script', comments: false, compact: true,
  presets: [[require.resolve('@babel/preset-env', babelPaths), { targets: { chrome: '68' }, modules: false, bugfixes: true, useBuiltIns: false }]]
});

fs.mkdirSync(output, { recursive: true });
cp.execFileSync(process.execPath, [wasmOpt, wasm,
  '--enable-bulk-memory', '--enable-sign-ext', '--enable-mutable-globals', '--enable-nontrapping-float-to-int', '--enable-threads',
  '--llvm-memory-copy-fill-lowering', '--signext-lowering', '--llvm-nontrapping-fptoint-lowering',
  '--generate-i64-dyncalls', '--legalize-js-interface',
  '--strip-debug', '--strip-producers', '-o', target + '.wasm'], { stdio: 'inherit' });
fs.writeFileSync(target + '.js', '/* @ffmpeg/core 0.12.0, FFmpeg with libx264 (GPL). See tools/wasm-video/README.md. */\n' + result.code + '\n');
