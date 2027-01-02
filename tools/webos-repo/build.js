// Репозиторий Homebrew Channel (webOS): webos/apps.json и манифесты пакетов.
//
//   node tools/webos-repo/build.js
//
// ipkUrl ведёт на releases/latest/download/<файл>, но Homebrew Channel сверяет
// sha256 скачанного ipk с ipkHash и без совпадения не ставит. Поэтому версию,
// хеш и размер берём из последнего релиза (GitHub API, поле digest ассета) и
// переписываем json. Запускает .github/workflows/webos-repo.yml по расписанию.
//
// Релиз не прочитался — код выхода 1, файлы не трогаем.

'use strict';

var fs = require('fs');
var path = require('path');
var crypto = require('crypto');

var DIR = path.join(__dirname, '..', '..', 'webos');

var PACKAGES = [
    { id: 'com.torrstream.app', repo: 'cash94/TorrStream-webOS', asset: 'TorrStream-webOS.ipk', manifest: 'manifest.json' },
    { id: 'online.torrstream.monoserver', repo: 'cash94/MonoServer', asset: 'MonoServer-webOS.ipk', manifest: 'monoserver.manifest.json' }
];

function apiHeaders() {
    var h = { 'Accept': 'application/vnd.github+json', 'User-Agent': 'webos-repo-build' };
    if (process.env.GITHUB_TOKEN) h.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN;
    return h;
}

// Хеш из digest («sha256:…»); его нет у старых ассетов — тогда качаем и считаем сами
function assetSha256(asset) {
    var d = asset.digest || '';
    if (d.indexOf('sha256:') === 0) return Promise.resolve(d.slice(7));
    return fetch(asset.browser_download_url).then(function (r) {
        if (!r.ok) throw new Error(asset.browser_download_url + ': HTTP ' + r.status);
        return r.arrayBuffer();
    }).then(function (buf) {
        return crypto.createHash('sha256').update(Buffer.from(buf)).digest('hex');
    });
}

function latest(pkg) {
    return fetch('https://api.github.com/repos/' + pkg.repo + '/releases/latest', { headers: apiHeaders() }).then(function (r) {
        if (!r.ok) throw new Error(pkg.repo + ': HTTP ' + r.status);
        return r.json();
    }).then(function (rel) {
        var asset = null;
        for (var i = 0; i < rel.assets.length; i++) {
            if (rel.assets[i].name === pkg.asset) asset = rel.assets[i];
        }
        if (!asset) throw new Error(pkg.repo + ' ' + rel.tag_name + ': нет ' + pkg.asset);
        return assetSha256(asset).then(function (sha) {
            return {
                version: String(rel.tag_name).replace(/^v/, ''),
                ipkUrl: 'https://github.com/' + pkg.repo + '/releases/latest/download/' + pkg.asset,
                sha256: sha,
                size: asset.size
            };
        });
    });
}

function apply(manifest, info) {
    manifest.version = info.version;
    manifest.ipkUrl = info.ipkUrl;
    manifest.ipkHash = { sha256: info.sha256 };
    manifest.ipkSize = info.size;
}

function readJson(name) {
    return JSON.parse(fs.readFileSync(path.join(DIR, name), 'utf8'));
}

function writeJson(name, data) {
    var file = path.join(DIR, name);
    var text = JSON.stringify(data, null, 2) + '\n';
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return;
    fs.writeFileSync(file, text);
    console.log('обновлён webos/' + name);
}

Promise.all(PACKAGES.map(latest)).then(function (infos) {
    var repo = readJson('apps.json');
    PACKAGES.forEach(function (pkg, i) {
        var info = infos[i];
        console.log(pkg.id + ' ' + info.version + ' ' + info.sha256 + ' ' + info.size);
        var entry = null;
        for (var j = 0; j < repo.packages.length; j++) {
            if (repo.packages[j].id === pkg.id) entry = repo.packages[j];
        }
        if (!entry) throw new Error('в apps.json нет ' + pkg.id);
        apply(entry.manifest, info);
        var manifest = readJson(pkg.manifest);
        apply(manifest, info);
        writeJson(pkg.manifest, manifest);
    });
    writeJson('apps.json', repo);
}).catch(function (e) {
    console.error(e.message || e);
    process.exit(1);
});
