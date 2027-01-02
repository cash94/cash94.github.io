/*
 * Студии: ряд плиток Netflix, Apple TV+, HBO, Prime Video, Disney+, Hulu,
 * Paramount+, Syfy и «Познавательное» под «Категориями» на главной. ОК на
 * плитке — сетка из подборок студии (TMDB discover): новинки, хиты, жанры.
 *
 * Подборки — по плагину Studios Master для Lampa (автор Syvyj).
 * Нужны TorrStream с TS.home (признак home-row) и сервер 1.0.73+.
 * Сервер 1.0.75+ собирает подборки сам раз в сутки и отдаёт готовый список
 * (list); STUDIOS[].sources — для серверов постарше, править вместе с
 * services/studios-list.js сервера.
 * 'today' в фильтре дат приложение меняет на сегодняшнюю дату.
 */
TS.register({
  name: 'Студии',
  version: '1.1',
  description: 'Ряд студий под «Категориями»: Netflix, HBO, Disney+ и другие — новинки и хиты каждой.'
});

function movie(params) { return { type: 'movie', params: params }; }
function tv(params) { return { type: 'tv', params: params }; }

// Новинки: только вышедшее и хоть с какими-то оценками
function newMovies(extra) {
  var p = { sort_by: 'primary_release_date.desc', 'primary_release_date.lte': 'today', 'vote_count.gte': '5' };
  for (var k in extra) p[k] = extra[k];
  return movie(p);
}
function newSeries(extra) {
  var p = { sort_by: 'first_air_date.desc', 'first_air_date.lte': 'today', 'vote_count.gte': '5' };
  for (var k in extra) p[k] = extra[k];
  return tv(p);
}

var STUDIOS = [
  {
    id: 'netflix', title: 'Netflix', text: 'NETFLIX', color: '#e50914', color2: '#2a0306',
    subtitle: 'Новинки, хиты, K-dramas, аниме и выбор критиков',
    sources: [
      newMovies({ with_watch_providers: '8', watch_region: 'UA' }),
      newSeries({ with_networks: '213' }),
      tv({ with_networks: '213', sort_by: 'popularity.desc' }),
      movie({ with_companies: '213', with_genres: '28,12', sort_by: 'popularity.desc' }),
      tv({ with_networks: '213', with_genres: '10765', sort_by: 'vote_average.desc', 'vote_count.gte': '200' }),
      tv({ with_networks: '213', with_genres: '10764', sort_by: 'popularity.desc' }),
      tv({ with_networks: '213', with_genres: '80', sort_by: 'popularity.desc' }),
      tv({ with_networks: '213', with_original_language: 'ko', sort_by: 'popularity.desc' }),
      tv({ with_networks: '213', with_genres: '16', with_keywords: '210024', sort_by: 'popularity.desc' }),
      movie({ with_companies: '213', with_genres: '99', sort_by: 'release_date.desc' }),
      movie({ with_companies: '213', 'vote_average.gte': '7.5', 'vote_count.gte': '300', sort_by: 'vote_average.desc' })
    ]
  },
  {
    id: 'apple', title: 'Apple TV+', text: 'tv+', color: '#8e8e93', color2: '#111114',
    subtitle: 'Новинки, хиты, фантастика и комедии Apple',
    sources: [
      newMovies({ with_watch_providers: '350', watch_region: 'UA' }),
      newSeries({ with_watch_providers: '350', watch_region: 'UA' }),
      tv({ with_watch_providers: '350', watch_region: 'UA', sort_by: 'popularity.desc' }),
      movie({ with_watch_providers: '350', watch_region: 'UA', sort_by: 'release_date.desc', 'vote_count.gte': '10' }),
      tv({ with_watch_providers: '350', watch_region: 'UA', with_genres: '10765', sort_by: 'vote_average.desc', 'vote_count.gte': '200' }),
      tv({ with_watch_providers: '350', watch_region: 'UA', with_genres: '35', sort_by: 'popularity.desc' }),
      tv({ with_watch_providers: '350', watch_region: 'UA', with_genres: '9648,80', sort_by: 'popularity.desc' })
    ]
  },
  {
    id: 'hbo', title: 'HBO', text: 'HBO', color: '#7b2ff7', color2: '#160534',
    subtitle: 'HBO, Max и Warner Bros.: хиты, фэнтези, DC',
    sources: [
      newMovies({ with_companies: '174|49', 'vote_count.gte': '10' }),
      newSeries({ with_networks: '49|3186' }),
      tv({ with_networks: '49', sort_by: 'popularity.desc' }),
      tv({ with_networks: '3186', sort_by: 'popularity.desc' }),
      movie({ with_companies: '174', sort_by: 'revenue.desc', 'vote_count.gte': '1000' }),
      tv({ with_networks: '49', sort_by: 'vote_average.desc', 'vote_count.gte': '500', 'vote_average.gte': '8.0' }),
      tv({ with_networks: '49|3186', with_genres: '10765', sort_by: 'popularity.desc' }),
      tv({ with_networks: '49', with_genres: '18', without_genres: '10765', sort_by: 'popularity.desc' }),
      tv({ with_networks: '3186|80', with_genres: '16', sort_by: 'popularity.desc' }),
      movie({ with_companies: '174', with_keywords: '9715', sort_by: 'release_date.desc' })
    ]
  },
  {
    id: 'prime', title: 'Prime Video', text: 'prime', color: '#00a8e1', color2: '#021b2b',
    subtitle: 'Amazon и MGM: в тренде, новинки, экшн',
    sources: [
      tv({ with_networks: '1024', sort_by: 'popularity.desc' }),
      newMovies({ with_watch_providers: '119', watch_region: 'UA' }),
      newSeries({ with_networks: '1024' }),
      tv({ with_networks: '1024', with_genres: '10765,10759', sort_by: 'popularity.desc' }),
      movie({ with_companies: '1024|21', sort_by: 'revenue.desc' }),
      tv({ with_networks: '1024', with_genres: '35', sort_by: 'vote_average.desc' }),
      tv({ with_networks: '1024', 'vote_average.gte': '8.0', 'vote_count.gte': '500', sort_by: 'vote_average.desc' })
    ]
  },
  {
    id: 'disney', title: 'Disney+', text: 'Disney+', color: '#1f4fd6', color2: '#06102e',
    subtitle: 'Marvel, «Звёздные войны», Pixar, классика Disney и FX',
    sources: [
      newMovies({ with_watch_providers: '337', watch_region: 'UA' }),
      newSeries({ with_watch_providers: '337', watch_region: 'UA' }),
      movie({ with_companies: '420', sort_by: 'release_date.desc', 'vote_count.gte': '200' }),
      tv({ with_companies: '420', with_networks: '2739', sort_by: 'first_air_date.desc' }),
      movie({ with_companies: '1', sort_by: 'release_date.asc' }),
      tv({ with_companies: '1', with_keywords: '1930', sort_by: 'popularity.desc' }),
      movie({ with_companies: '6125', sort_by: 'popularity.desc' }),
      movie({ with_companies: '3', sort_by: 'popularity.desc' }),
      tv({ with_networks: '88', sort_by: 'popularity.desc' }),
      tv({ with_networks: '19', with_genres: '16', sort_by: 'popularity.desc' })
    ]
  },
  {
    id: 'hulu', title: 'Hulu', text: 'hulu', color: '#1ce783', color2: '#03261a',
    subtitle: 'Hulu Originals, драмы, комедии и мини-сериалы',
    sources: [
      tv({ with_networks: '453', sort_by: 'popularity.desc' }),
      tv({ with_networks: '453', with_genres: '18,9648', sort_by: 'vote_average.desc' }),
      tv({ with_networks: '453', with_genres: '35,16', sort_by: 'popularity.desc' }),
      tv({ with_networks: '453', with_keywords: '158718', sort_by: 'first_air_date.desc' })
    ]
  },
  {
    id: 'paramount', title: 'Paramount+', text: 'Paramount+', color: '#0064ff', color2: '#001433',
    subtitle: 'Блокбастеры Paramount, «Йеллоустоун», Star Trek, Nickelodeon',
    sources: [
      movie({ with_companies: '4', sort_by: 'revenue.desc' }),
      tv({ with_networks: '4330', sort_by: 'popularity.desc' }),
      tv({ with_networks: '318|4330', with_genres: '37,18', sort_by: 'popularity.desc' }),
      tv({ with_networks: '4330', with_keywords: '159223', sort_by: 'first_air_date.desc' }),
      tv({ with_networks: '13', sort_by: 'popularity.desc' })
    ]
  },
  {
    id: 'syfy', title: 'Syfy', text: 'SYFY', color: '#6a1b9a', color2: '#16031f',
    subtitle: 'Космос, фантастика, мистика и ужасы',
    sources: [
      tv({ with_networks: '77', sort_by: 'popularity.desc' }),
      tv({ with_networks: '77', with_genres: '10765', with_keywords: '3801', sort_by: 'vote_average.desc' }),
      tv({ with_networks: '77', with_genres: '9648,10765', without_keywords: '3801', sort_by: 'popularity.desc' })
    ]
  },
  {
    id: 'docs', title: 'Познавательное', icon: 'graduation-cap', color: '#ff9800', color2: '#2e1a00',
    subtitle: 'Discovery, NatGeo, BBC Earth, кулинария, шоу талантов, true crime',
    sources: [
      newSeries({ with_networks: '64|91|43|2696|4|65', 'vote_count.gte': '0' }),
      tv({ with_networks: '64', sort_by: 'popularity.desc' }),
      tv({ with_networks: '43', sort_by: 'popularity.desc' }),
      tv({ with_networks: '91', sort_by: 'popularity.desc' }),
      tv({ with_networks: '4', with_genres: '99', sort_by: 'vote_average.desc', 'vote_count.gte': '50' }),
      tv({ with_genres: '10764', with_keywords: '222083', without_keywords: '10636,5481', sort_by: 'popularity.desc' }),
      tv({ with_genres: '10764', with_keywords: '4542|4568|2643', without_keywords: '5481,9714', sort_by: 'popularity.desc' }),
      tv({ with_genres: '10764', with_keywords: '5481|10348', sort_by: 'popularity.desc' }),
      tv({ with_genres: '99', with_keywords: '12554|4924', sort_by: 'popularity.desc' }),
      tv({ with_genres: '99,10764', with_keywords: '9714', sort_by: 'vote_average.desc', 'vote_count.gte': '20' }),
      tv({ with_genres: '99', with_keywords: '10714|9840', sort_by: 'popularity.desc' })
    ]
  }
];

var features = TS.info().features || [];
if (features.indexOf('server-list') !== -1) {
  STUDIOS.forEach(function (s) { s.list = 'studios/' + s.id; });
}
if (features.indexOf('home-row') === -1) {
  TS.toast('«Студии»: обновите TorrStream — эта версия не умеет ряды расширений');
} else {
  TS.home.addRow({ id: 'studios', title: 'Студии', after: 'categories', tiles: STUDIOS })
    .then(null, function (err) { TS.toast('«Студии»: ' + err.message); });
}
