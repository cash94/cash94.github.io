// module.js — сезонные подборки (halloween-collection)
//
// Сезонная подборка: всё, что на TMDB помечено ключевым словом «halloween»
// (id 3335). Отдельной праздничной подборки у TMDB нет: коллекция
// «Хэллоуин» (91361) — это франшиза про Майкла Майерса, а не тематика.
//
// Зимние подборки собраны заранее из TMDB: по 100 разных фильмов и
// мультфильмов на Новый год, Рождество и новогодние каникулы.
// Отдаёт два вида данных для каждой подборки:
//   /api/halloween/collection — ряд главной, 20 карточек, формат как у
//     /api/tmdb/collection (routes/tmdb.js), с логотипами названий;
//   /api/halloween, /api/halloween/items — категория каталога целиком, формат
//     как у /api/rus (модуль rus-catalog) и /api/catalog/:name/items.
//
// Когда показывать, решает фронт (SEASONS в public/js/config.js): ряд и
// категория появляются только в сезон. Модуль отвечает всегда — так конец
// сезона не зависит от того, обновился ли модуль на конкретном сервере.
// Сам модуль в межсезонье только не прогревает подборку.
//
// Торрента у карточек нет (в отличие от каталогов парсера): детальный
// просмотр ищет раздачи по названию, как у рядов Кинопоиска на главной.

var TMDB_KEYWORD = 3335;

// Порог голосов отсекает безвестные фильмы, у которых ключевое слово есть, а
// зрителей нет. Для каталога он мягче (там «всё»), для ряда главной — строже:
// двадцать карточек на виду должны быть узнаваемыми. У сериалов порог выше:
// с меньшим числом голосов там одни спецвыпуски ситкомов.
var CATALOG_MIN_VOTES_MOVIE = 50;
var CATALOG_MIN_VOTES_TV = 100;
var HOME_MIN_VOTES = 200;
var HOME_LIMIT = 20;
// Популярность сериалов у TMDB раздута относительно фильмов: при общей
// сортировке первые страницы каталога были бы сплошь сериалами, вплоть до
// «Семейки монстров» 1964 года. Поэтому в каталоге они вставлены через
// равные промежутки — один на столько фильмов.
var CATALOG_MOVIES_PER_TV = 4;
// TMDB отдаёт discover страницами по 20; ~450 фильмов — это 23 страницы.
// Предел — страховка, если тег вдруг расползётся.
var MAX_PAGES = 40;

// Хэллоуин меняется медленно, и пересобирать его чаще раза в сутки незачем
var TTL_MS = 24 * 60 * 60 * 1000;
var TMDB_CONCURRENCY = 6;
var FETCH_TIMEOUT_MS = 15000;
// Прогрев после старта, чтобы первый заход на Главную не ждал сборку в
// запросе (клиент ждёт ряд 10 с). Задержка — не мешать каталогам сервера.
var WARMUP_DELAY_MS = 20000;
// Прогреваем только около сезона (месяц 0–11, день): с 1 октября по 10 ноября
var WARMUP_FROM = [9, 1];
var WARMUP_TO = [10, 10];
// Зимние темы используют отдельные кэши: запрос одной категории не собирает остальные.
var WINTER_COLLECTIONS = {
    newyear: { name: 'Новый год' },
    christmas: { name: 'Рождество' },
    holiday_classics: { name: 'Новогодняя классика' }
};
// Фиксированный сезонный состав: 100 карточек в каждой теме, ID не повторяются.
var WINTER_ITEMS = {"newyear":[{"id":274167,"title":"Здравствуй, папа, Новый год!","poster_path":"/aB7eWGAvM9zkf4r2vmBVA8Rbd1e.jpg","backdrop_path":"/4kui3QA55M2ZOmBgoRlrYj5MSlK.jpg","vote_count":3568,"vote_average":6.295,"popularity":8.8006,"release_date":"2015-12-25","genre_ids":[35],"media_type":"movie"},{"id":419680,"title":"Здравствуй, папа, Новый год! 2","poster_path":"/ajV4HSox5Eyh9uO9jJzCmkQ4xc4.jpg","backdrop_path":"/wGQZepzZbZpzZW7a4aTZyAu8huy.jpg","vote_count":2835,"vote_average":6.302,"popularity":7.8777,"release_date":"2017-11-09","genre_ids":[35],"media_type":"movie"},{"id":384682,"title":"Новогодний корпоратив","poster_path":"/Be3cJSkUbD6WOaZfLuThH5MguC.jpg","backdrop_path":"/1uDvPjKthACQKeQBvkiJ3aSvtdh.jpg","vote_count":2300,"vote_average":5.726,"popularity":4.8407,"release_date":"2016-11-25","genre_ids":[35],"media_type":"movie"},{"id":62838,"title":"Старый Новый год","poster_path":"/8O283JVYfUY9rtZ3LaZqmMtd6E.jpg","backdrop_path":"/ryci9wQygdRfeElrSEbYxkHHget.jpg","vote_count":2264,"vote_average":5.88,"popularity":5.6728,"release_date":"2011-12-08","genre_ids":[35,10749],"media_type":"movie"},{"id":14645,"title":"Дед Мороз - отморозок","poster_path":"/xkTLoFbNpBPt5SyTPqllw9F97YM.jpg","backdrop_path":"/wqDy23S6NJaPbUyVecv1WyCuMmy.jpg","vote_count":1096,"vote_average":7.313,"popularity":2.5648,"release_date":"1982-08-25","genre_ids":[35],"media_type":"movie"},{"id":13394,"title":"Шрэк Мороз, Зелёный Нос","poster_path":"/9YLQGpmtHwssK9MIjPOa9JKaQHS.jpg","backdrop_path":"/5lUaKCo9ypmXbuVeZqKQ9gm8zk4.jpg","vote_count":959,"vote_average":6.376,"popularity":6.4386,"release_date":"2007-11-28","genre_ids":[12,16,35,14,10751],"media_type":"movie"},{"id":741074,"title":"Жил-был Снеговик","poster_path":"/azpkmw10TD5VNls6GMuEsha5vfZ.jpg","backdrop_path":"/hparEwMD2lW1P9JjnnxswaqP5fb.jpg","vote_count":584,"vote_average":6.924,"popularity":3.4412,"release_date":"2020-10-23","genre_ids":[12,16,35,10751,14],"media_type":"movie"},{"id":13675,"title":"Приключения Снеговика Фрости","poster_path":"/gw7ie4W3iW8nefnZ4kuw8dgYNM2.jpg","backdrop_path":"/69HEmEIgFCo6Te8ShHcFB1ERPeF.jpg","vote_count":417,"vote_average":6.927,"popularity":3.88,"release_date":"1969-12-07","genre_ids":[10751,16,10770],"media_type":"movie"},{"id":10258,"title":"Пингвины из Мадагаскара в рождественских приключениях","poster_path":"/gOVdfrRfzQjYwezOxIap13j05d8.jpg","backdrop_path":"/gdJ6j1hmt6dQgObWxDJAHUb58o6.jpg","vote_count":412,"vote_average":6.9,"popularity":3.1394,"release_date":"2005-09-23","genre_ids":[16,35,10751],"media_type":"movie"},{"id":13396,"title":"Снеговик","poster_path":"/b3CMolkeXrPaVvd5vTsssMKfZZo.jpg","backdrop_path":"/aNCGvBqqrc9L6JKgujYkc2EKbXH.jpg","vote_count":376,"vote_average":7.585,"popularity":2.1222,"release_date":"1982-12-26","genre_ids":[12,16,10751,14],"media_type":"movie"},{"id":25472,"title":"Новогодний Мадагаскар","poster_path":"/yFNHylwk2NKjnxK0wqWSETs6dRB.jpg","backdrop_path":"/h0hgSBPF5vKOg9tSkKovljeAwre.jpg","vote_count":333,"vote_average":6.5,"popularity":3.5211,"release_date":"2009-11-16","genre_ids":[16,10751],"media_type":"movie"},{"id":613335,"title":"Семейка с приветом 4: Новогодние разборки","poster_path":"/fJf7AntefueauTVN3m5HYpmhpvp.jpg","backdrop_path":"/ep1K1EZcFxDb38aBvt3iSeaav8b.jpg","vote_count":285,"vote_average":5.1,"popularity":1.1614,"release_date":"2021-12-08","genre_ids":[35],"media_type":"movie"},{"id":164372,"title":"Снежная королева","poster_path":"/qECDLSkB8JVFrZxVJRFh9vzhkld.jpg","backdrop_path":"/gvCnzzk9QELPQNkR27p4W9uFFGV.jpg","vote_count":200,"vote_average":5.9,"popularity":2.8777,"release_date":"2012-10-11","genre_ids":[16,14,10751],"media_type":"movie"},{"id":292014,"title":"Снежная королева 2: Перезаморозка","poster_path":"/bNF5hV9hx5A5GG3743ijCnLhXeH.jpg","backdrop_path":"/wwW1jZSTSPW7HCcPFXgjcRVaeHM.jpg","vote_count":115,"vote_average":6.187,"popularity":1.6437,"release_date":"2014-12-12","genre_ids":[16,14,10751,12],"media_type":"movie"},{"id":362058,"title":"Снежная королева 3. Огонь и лед","poster_path":"/hnw0V14FzGPVWeD0hwJYrrstSmk.jpg","backdrop_path":"/zfpmUM0h0KuhAJ0yz8LF7o21O06.jpg","vote_count":94,"vote_average":7,"popularity":1.4187,"release_date":"2016-12-29","genre_ids":[10751,16,14,35],"media_type":"movie"},{"id":564145,"title":"Снежная Королева: Зазеркалье","poster_path":"/1Ilrj2p5GG63nxvtPcVYLoTzBdJ.jpg","backdrop_path":"/tVVnTrEnFpMHO2B94KSJK5rQDhm.jpg","vote_count":99,"vote_average":7.6,"popularity":1.9891,"release_date":"2018-12-21","genre_ids":[16,10751,12,35,14],"media_type":"movie"},{"id":762469,"title":"Дед Мороз вернулся","poster_path":"/mI6mFCO3lrJ4ovzwfmoLs58uhlK.jpg","backdrop_path":"/h3RUnNeAsH0gYlEDhH5bVvwoJNQ.jpg","vote_count":179,"vote_average":4.606,"popularity":1.9757,"release_date":"2021-11-07","genre_ids":[35,10751],"media_type":"movie"},{"id":305455,"title":"Мой друг Дед Мороз","poster_path":"/yVaBahJQT7YhNxXueWJqcgDekxw.jpg","backdrop_path":"/lv6Y3Y6LdBc1fFynMIJpBKRpmuW.jpg","vote_count":178,"vote_average":6.7,"popularity":1.675,"release_date":"2014-12-04","genre_ids":[35],"media_type":"movie"},{"id":61080,"title":"Микки Маус: Новогодняя ёлка Плуто","poster_path":"/vPyRZYQWLqfQIiOzgvtxg6IEunS.jpg","backdrop_path":"/rfBCK5GBU6NIb0eXqcbfRq8ByWr.jpg","vote_count":165,"vote_average":7.137,"popularity":2.215,"release_date":"1952-11-21","genre_ids":[16,35],"media_type":"movie"},{"id":821661,"title":"Счастливого Нового года!","poster_path":"/f99PUPjtqMGEylIhRm0H8pv9DFy.jpg","backdrop_path":"/uWVPczYtEEusktsVLHK82Nvpgto.jpg","vote_count":159,"vote_average":7.211,"popularity":1.6897,"release_date":"2021-12-29","genre_ids":[35,10749],"media_type":"movie"},{"id":57809,"title":"Ёлки","poster_path":"/3e3lGXn5nvJ42IN5CxXDdCh8AJa.jpg","backdrop_path":"/iTV9vaIehH1XHsxit1AmBWFWOTk.jpg","vote_count":125,"vote_average":6.432,"popularity":1.5187,"release_date":"2010-12-12","genre_ids":[35],"media_type":"movie"},{"id":85317,"title":"Ёлки 2","poster_path":"/GaTjRzfITdgkK2ARIQkE4mtoKo.jpg","backdrop_path":"/kJ2fIU3SPwZYSKMOkV6HjsVh9JD.jpg","vote_count":99,"vote_average":6.576,"popularity":0.9981,"release_date":"2011-12-15","genre_ids":[35,10749],"media_type":"movie"},{"id":248747,"title":"Ёлки 3","poster_path":"/xatqXlZWysUgTpX9lZhc06oYxmp.jpg","backdrop_path":"/qL2BxmjUpg3McE2vXiwxFC1bD8Q.jpg","vote_count":73,"vote_average":6.205,"popularity":1.0194,"release_date":"2013-12-26","genre_ids":[35],"media_type":"movie"},{"id":313556,"title":"Ёлки 1914","poster_path":"/kwRNp6Pl6GaFi1X6wzSD151tWVb.jpg","backdrop_path":"/tk138deA9ciXdmzjZfumKEIm8h2.jpg","vote_count":49,"vote_average":5.633,"popularity":0.6952,"release_date":"2014-12-25","genre_ids":[35,18],"media_type":"movie"},{"id":322075,"title":"Ёлки лохматые","poster_path":"/xMavyLgOzrZkuvnJzTo2oHhwcXp.jpg","backdrop_path":"/xS82biqjD9N24kv3tbRkvqJurzX.jpg","vote_count":45,"vote_average":6.1,"popularity":0.8182,"release_date":"2015-01-29","genre_ids":[10751,35],"media_type":"movie"},{"id":430413,"title":"Ёлки 5","poster_path":"/dzZQXEO22v1yP0C7q6V7AK0vivd.jpg","backdrop_path":"/yCawYCcZr45WyEWWid9mno9QAtm.jpg","vote_count":50,"vote_average":4.89,"popularity":0.6019,"release_date":"2016-12-22","genre_ids":[35],"media_type":"movie"},{"id":489648,"title":"Ёлки новые","poster_path":"/rzp3Mtf9xRrud97aLCrZgjFnZTb.jpg","backdrop_path":"/rlWzjJ9IeHQ2fl1R596zgw2PE6b.jpg","vote_count":42,"vote_average":5.19,"popularity":0.6843,"release_date":"2017-12-21","genre_ids":[35],"media_type":"movie"},{"id":72214,"title":"Снежная королева","poster_path":"/xVmUlQm0lc37LG3s10oF7SSJgAB.jpg","backdrop_path":"/b7g3wiSml2NoyGhfTf66Rvv1Dlh.jpg","vote_count":120,"vote_average":6.788,"popularity":2.2244,"release_date":"1957-10-22","genre_ids":[16,10751,14],"media_type":"movie"},{"id":185025,"title":"Снеговик и снежный пёс","poster_path":"/bwQyPZKkr14UWwXTSkSA3XiuKif.jpg","backdrop_path":"/w4sj87qBNpDxTzyzlgPgcICNM6i.jpg","vote_count":89,"vote_average":6.787,"popularity":1.4018,"release_date":"2012-12-24","genre_ids":[16,10751,14,10770],"media_type":"movie"},{"id":16174,"title":"Снежная королева","poster_path":"/qufo7G0OTQs1hMtO7B5axnCdm4E.jpg","backdrop_path":"/cHSWE4nW0VyoTDHGgTEwFIDuEUq.jpg","vote_count":79,"vote_average":6.1,"popularity":3.0709,"release_date":"2002-12-07","genre_ids":[12,10751,14,878,10770],"media_type":"movie"},{"id":51940,"title":"С Новым годом, Чарли Браун","poster_path":"/4BxTefpCHnxSpq3RqE3bxSxGHtf.jpg","backdrop_path":"/gmujbMGy9G6OTzjcjZegyGId10W.jpg","vote_count":72,"vote_average":6.5,"popularity":1.6143,"release_date":"1986-01-01","genre_ids":[10751,16,35,10770],"media_type":"movie"},{"id":465501,"title":"Новогоднее лекарство","poster_path":"/q5lRVUm0qFUUP4Ffo7z6kAHflBL.jpg","backdrop_path":"/jj5PFvnd5Y2QyqtBDZGrlgsUM0E.jpg","vote_count":59,"vote_average":5.9,"popularity":1.3966,"release_date":"2017-07-15","genre_ids":[10770,10749,18],"media_type":"movie"},{"id":497863,"title":"С Новым годом, Колин Берстед","poster_path":"/l1RtxOgL3AKb6NY61nWlewmyqpP.jpg","backdrop_path":"/bDpMfZ6wf4bBYr0btnCwgeFCVPr.jpg","vote_count":56,"vote_average":6.4,"popularity":1.3291,"release_date":"2018-10-11","genre_ids":[35,18],"media_type":"movie"},{"id":1018403,"title":"Том и Джерри: Страна снеговиков","poster_path":"/c8VZDpxfrcAtdQ9bxb4qsLSkFN4.jpg","backdrop_path":"/hgKkCRQT9HhHJ9NKPQKnF1N5eGL.jpg","vote_count":53,"vote_average":6.8,"popularity":2.945,"release_date":"2022-09-06","genre_ids":[16,10751,35,12],"media_type":"movie"},{"id":5255,"title":"Полярный Экспресс","poster_path":"/g4f3rVaFgVjFTSSng6FgkqBNwmM.jpg","backdrop_path":"/jtOvTVlkF8TlaOq94oNXRc9u2yp.jpg","vote_count":7177,"vote_average":6.727,"popularity":18.0621,"release_date":"2004-11-10","genre_ids":[12,16,10751,14],"media_type":"movie"},{"id":14059,"title":"Снежная пятёрка","poster_path":"/uiyPb6jNQcLtu5Y8RoNuDtB8YiD.jpg","backdrop_path":"/AhlZZscvXIRigOtaSLCw9vSKH7J.jpg","vote_count":304,"vote_average":6.077,"popularity":2.6716,"release_date":"2008-02-05","genre_ids":[10751,12],"media_type":"movie"},{"id":14220,"title":"Снежный человек","poster_path":"/6tamhOw4dSgn4lonjZyhEhIt9Wm.jpg","backdrop_path":"/k7z6Yig0XHge7BdcKLcfGPwjdrF.jpg","vote_count":258,"vote_average":4.86,"popularity":2.0675,"release_date":"2008-02-01","genre_ids":[35,12],"media_type":"movie"},{"id":15489,"title":"Снежный день","poster_path":"/pBkDmvRssYNTkOvbeW6dwpxxE7E.jpg","backdrop_path":"/mnHPVOgNfzyfsXFClVi1NCeQvCy.jpg","vote_count":232,"vote_average":5.123,"popularity":3.0238,"release_date":"2000-02-11","genre_ids":[35,10751,12],"media_type":"movie"},{"id":435107,"title":"Королевская зима","poster_path":"/qhflgkO1GHPKneXxbTSGEXgqGig.jpg","backdrop_path":"/pfeIlAUwLZANIt5GSJwUT6SYN6Y.jpg","vote_count":202,"vote_average":7.111,"popularity":2.6251,"release_date":"2017-01-14","genre_ids":[10770,10749],"media_type":"movie"},{"id":313,"title":"Снежный пирог","poster_path":"/kZKAXP8hn6w9BDOlPqC9fdP1Pkh.jpg","backdrop_path":"/eiLI1rnWhTPzvIv38UacTLeXaa4.jpg","vote_count":201,"vote_average":7.129,"popularity":1.6289,"release_date":"2006-09-08","genre_ids":[10749,18],"media_type":"movie"},{"id":10241,"title":"Зимняя сказка","poster_path":"/3WnBqixVgvgmJWmxoSWhsZ3NzSf.jpg","backdrop_path":"/jMsRRkJGyrXz80fm1fkwryNQpPL.jpg","vote_count":189,"vote_average":7,"popularity":1.6035,"release_date":"1992-01-29","genre_ids":[18,10749],"media_type":"movie"},{"id":42443,"title":"Рождественские каникулы — 90","poster_path":"/q50poFetDr92a2HdQ4TIia0IIFh.jpg","backdrop_path":"/9UDYwr232lOdkFwSqwKcvoL9pif.jpg","vote_count":177,"vote_average":5.2,"popularity":0.8883,"release_date":"1990-12-12","genre_ids":[35,10749],"media_type":"movie"},{"id":42444,"title":"Рождественские каникулы '91","poster_path":"/6ebdWxVHgU1SzBriebeXb2tB9Mr.jpg","backdrop_path":"/tBDu5rekXhm4VQ7EZ0GVZWYvPAs.jpg","vote_count":172,"vote_average":5,"popularity":1.1795,"release_date":"1991-12-20","genre_ids":[35],"media_type":"movie"},{"id":11155,"title":"Рождественские каникулы 2: Приключения кузена Эдди на необитаемом острове","poster_path":"/wTtEMlMul5Xpg4L2lOrj6Kp0R4I.jpg","backdrop_path":"/6ZA6O0q48rEpvqnm5SA5a5Cu4IC.jpg","vote_count":105,"vote_average":4,"popularity":2.7481,"release_date":"2003-12-20","genre_ids":[35],"media_type":"movie"},{"id":1365044,"title":"Снежная сестрёнка","poster_path":"/xreT6WRclmAL647P61jS8THxBh5.jpg","backdrop_path":"/A2g1tlceVs7liy765ozaJ27aH0M.jpg","vote_count":122,"vote_average":6.877,"popularity":1.2713,"release_date":"2024-11-28","genre_ids":[14,10751,12,18],"media_type":"movie"},{"id":77762,"title":"Зима в Простоквашино","poster_path":"/pgi6rkXMfy1VHt719rLu45j7QgF.jpg","backdrop_path":"/tSFzbtykmAGOK0qjBF3sxaZfiMh.jpg","vote_count":105,"vote_average":7.667,"popularity":0.7389,"release_date":"1984-06-06","genre_ids":[16],"media_type":"movie"},{"id":235662,"title":"Снежная невеста","poster_path":"/QiRWSeBSY2LJxpTXfN5QeyJoLX.jpg","backdrop_path":"/mhf4JUcIzn4kEJUFxJzm4qiYgQY.jpg","vote_count":102,"vote_average":6.3,"popularity":1.3211,"release_date":"2013-11-09","genre_ids":[10749,35,10751,10770],"media_type":"movie"},{"id":145760,"title":"Падал прошлогодний снег","poster_path":"/xEpK6mFiqpWl7zf5SeFBEd8A8ne.jpg","backdrop_path":"/4rQeru1zh0KPAhESYRy7g1VC610.jpg","vote_count":101,"vote_average":7.356,"popularity":0.5515,"release_date":"1983-12-31","genre_ids":[16,35,10751,14],"media_type":"movie"},{"id":339543,"title":"Северный полюс: Открыт на Рождество","poster_path":"/7hbdsTv0hoV3ScEbqmqi16xRp2B.jpg","backdrop_path":"/bN1WWrY0s3ZDhGTnqdlaH0utdK8.jpg","vote_count":100,"vote_average":5.8,"popularity":2.0195,"release_date":"2015-11-21","genre_ids":[10770,10751,14],"media_type":"movie"},{"id":366656,"title":"Снежная битва","poster_path":"/h6NUn8MgVMSChXZpvX5unCAfnK4.jpg","backdrop_path":"/61n9PN5Puj4uYfa6Zb5O9WHcPNd.jpg","vote_count":80,"vote_average":6.1,"popularity":1.9444,"release_date":"2015-11-12","genre_ids":[16,10751,35],"media_type":"movie"},{"id":68591,"title":"Снежный шар","poster_path":"/WdiRTyLHUlDLC0ei7WAhnNDPXc.jpg","backdrop_path":"/xi9AzSV14o9Xx70IISFgvr6ppf0.jpg","vote_count":75,"vote_average":5.987,"popularity":2.0929,"release_date":"2007-12-15","genre_ids":[10770,10751,14,878],"media_type":"movie"},{"id":343144,"title":"Рождественская ночь в Барселоне","poster_path":"/8x1RadmDuIEuymqrifCHL13Mj0n.jpg","backdrop_path":"/f0u7oOAmGC5sHyKMxAY3ARb9WFx.jpg","vote_count":75,"vote_average":6.3,"popularity":1.3194,"release_date":"2015-12-04","genre_ids":[10749,35,18],"media_type":"movie"},{"id":42647,"title":"Двенадцать месяцев","poster_path":"/uK4C2aGBg4789JXG61Ehn8x7AmW.jpg","backdrop_path":"/3R0vFuDfEAXm9j68L222Zb4RcAp.jpg","vote_count":62,"vote_average":6.4,"popularity":1.4684,"release_date":"1956-12-31","genre_ids":[14,16,10751,12],"media_type":"movie"},{"id":1581,"title":"Отпуск по обмену","poster_path":"/s8nco4vYuVwWFvxXR3vyGmS5K7F.jpg","backdrop_path":"/9Ebn8atCcGk5OZrx4xmoTobAxoh.jpg","vote_count":5877,"vote_average":7.099,"popularity":15.4204,"release_date":"2006-12-05","genre_ids":[35,10749],"media_type":"movie"},{"id":295151,"title":"Пусть идёт снег","poster_path":"/1Wakzc09OYr7GWfq2Eq1peA2JdS.jpg","backdrop_path":"/zAWXavwU4pdTkOU3DSrgM3xGjBn.jpg","vote_count":1243,"vote_average":6.072,"popularity":3.1205,"release_date":"2019-11-08","genre_ids":[10749,35],"media_type":"movie"},{"id":11888,"title":"Снежные псы","poster_path":"/sIRuoslQUCMcmxP4e9zOue3fee1.jpg","backdrop_path":"/gfwMVCtYjn4VjAQyIZ5bOj6KSu0.jpg","vote_count":817,"vote_average":5.599,"popularity":3.8447,"release_date":"2002-01-18","genre_ids":[35,10751,12],"media_type":"movie"},{"id":50393,"title":"Кунг-фу Панда: Праздничный выпуск","poster_path":"/pha8mEnGejdVFV3WMLyv41SWkP9.jpg","backdrop_path":"/cMR6Mpo8N6JVKbEuxet6N0p1NMA.jpg","vote_count":402,"vote_average":7.015,"popularity":3.0995,"release_date":"2010-11-26","genre_ids":[16,10751,10770,35,14],"media_type":"movie"},{"id":774752,"title":"Стражи Галактики: Праздничный Спецвыпуск","poster_path":"/rsAa8nGfFHEB4B2GVqPs2ZCUOex.jpg","backdrop_path":"/rfnmMYuZ6EKOBvQLp2wqP21v7sI.jpg","vote_count":2553,"vote_average":7.072,"popularity":6.808,"release_date":"2022-11-24","genre_ids":[35,878,12],"media_type":"movie"},{"id":484510,"title":"Праздник Троллей","poster_path":"/lJV03Etqdv9mJSixgIVn7dstoNc.jpg","backdrop_path":"/wACAzDetLg6HRaL98SJQ1sk4HTf.jpg","vote_count":522,"vote_average":6.66,"popularity":3.0159,"release_date":"2017-11-01","genre_ids":[12,16,10751,14],"media_type":"movie"},{"id":81332,"title":"Рождественский поцелуй","poster_path":"/ecgrk0VsqzMMTUg5VsfqJADgaeM.jpg","backdrop_path":"/frmY45LSk48dehy2F6s5Y1UmKcX.jpg","vote_count":198,"vote_average":6.1,"popularity":1.7932,"release_date":"2011-11-12","genre_ids":[10770,10749,10751,18],"media_type":"movie"},{"id":785545,"title":"Барашек Шон: Рождественские приключения","poster_path":"/4xpSDiDzf4XcGPCRDClV2y2OktB.jpg","backdrop_path":"/inxcSsT0zEmeRtAFvSLFo1kDGHR.jpg","vote_count":194,"vote_average":7,"popularity":3.3181,"release_date":"2021-12-03","genre_ids":[16,35,10751],"media_type":"movie"},{"id":33719,"title":"Олененок Рудольф","poster_path":"/pNwHtfMVcqmWat1MfMJ9XSVBBXR.jpg","backdrop_path":"/up2T2KP54vxu89IbVKZUB28fWdj.jpg","vote_count":190,"vote_average":6.093,"popularity":2.7811,"release_date":"1998-10-16","genre_ids":[16,10751],"media_type":"movie"},{"id":43575,"title":"Олененок Рудольф 2: Остров потерянных игрушек","poster_path":"/sZEfq7g2LUNxI0axgWm0cwQ41gl.jpg","backdrop_path":"/2Swst7KHx3T476cksAjRDqY9cf5.jpg","vote_count":98,"vote_average":5.9,"popularity":2.2506,"release_date":"2001-10-30","genre_ids":[16,10751],"media_type":"movie"},{"id":13669,"title":"Рождество в Коннектикуте","poster_path":"/oH1hM9wOZZflPZ5smKqWXvLXcyX.jpg","backdrop_path":"/2TBfuHBQtPjWf3DxJ4Lj8S6xbDJ.jpg","vote_count":189,"vote_average":6.976,"popularity":2.8471,"release_date":"1945-07-27","genre_ids":[35,10749],"media_type":"movie"},{"id":52060,"title":"Рождественский Купидон","poster_path":"/ldW5GWiktjjakPa8yZWnCK8Z0Dz.jpg","backdrop_path":"/5xN3McEMUVJredTSr9Jc8pXKJO1.jpg","vote_count":182,"vote_average":5.8,"popularity":1.6831,"release_date":"2010-12-12","genre_ids":[10749,35,14,10770],"media_type":"movie"},{"id":929340,"title":"Рождественская история: Рождество","poster_path":"/5QeoDiiIFY9VF87Rm79WpCFZbwf.jpg","backdrop_path":"/txIt41UgDBJsZ7W33bhXjdqUIv8.jpg","vote_count":181,"vote_average":6.304,"popularity":3.0862,"release_date":"2022-12-08","genre_ids":[35,10751],"media_type":"movie"},{"id":8892,"title":"Рождественская сказка","poster_path":"/1dNGVTsmDM84wPAmHgZioVDrwX.jpg","backdrop_path":"/6xcYwujkCd555HfeHCIvIqxubZ8.jpg","vote_count":180,"vote_average":6.783,"popularity":2.1132,"release_date":"2008-05-21","genre_ids":[35,18],"media_type":"movie"},{"id":1088548,"title":"Горькое Рождество","poster_path":"/zXGUGxx57zS11pOfmPMpqNhV02w.jpg","backdrop_path":"/vkaujALtN1SZGr4M54selGTImVY.jpg","vote_count":169,"vote_average":6.2,"popularity":6.0237,"release_date":"2026-03-20","genre_ids":[18,35],"media_type":"movie"},{"id":78080,"title":"Рождественское приключение Бетховена","poster_path":"/5XWeh1C1CSOl9r9VAjLx3Avingw.jpg","backdrop_path":"/62LEJEDTkzNLP1Qswl9FrAfhx7C.jpg","vote_count":166,"vote_average":5.955,"popularity":3.1931,"release_date":"2011-10-04","genre_ids":[10751,35,14],"media_type":"movie"},{"id":48874,"title":"A Flintstones Christmas Carol","poster_path":"/e0KbZdRvxuki9nrXqRtpkgcj3Vt.jpg","backdrop_path":"/9g5lQwq6VN4TGPBXEW2nvWLK4b4.jpg","vote_count":162,"vote_average":6.886,"popularity":2.4369,"release_date":"1994-11-24","genre_ids":[16,35,10751,10770],"media_type":"movie"},{"id":25842,"title":"Рождественский гимн","poster_path":"/cvr7x3CjBMsHv2GptR0tcFddMSa.jpg","backdrop_path":"/1e3nb2OYeLIXQ9yYdLb9NZVQmyv.jpg","vote_count":161,"vote_average":6.981,"popularity":3.4465,"release_date":"1938-12-16","genre_ids":[18,14,10751],"media_type":"movie"},{"id":961769,"title":"Рождественское меню","poster_path":"/eWMHdm5AmtVJlSYvZi4X2iFdJfe.jpg","backdrop_path":"/zcAp3HYUCUdjMhulJagyOuKF3pg.jpg","vote_count":157,"vote_average":6.279,"popularity":2.2558,"release_date":"2022-10-29","genre_ids":[10770,35,10749],"media_type":"movie"},{"id":250535,"title":"Достать Санту","poster_path":"/gW4FX4DFRnKlGINzB4UdZJnSdgE.jpg","backdrop_path":"/51Rslb4Lg3Y3NjDUEoqWfwHljUY.jpg","vote_count":155,"vote_average":6.1,"popularity":2.0094,"release_date":"2014-12-05","genre_ids":[35,10751],"media_type":"movie"},{"id":480623,"title":"Рождественский отпуск","poster_path":"/ohBJhAI7YJrlYmnr4czCvZj1FW7.jpg","backdrop_path":"/sKoEKXA2OFdw8oDY6sv5wGygC0N.jpg","vote_count":154,"vote_average":7,"popularity":2.3848,"release_date":"2017-12-23","genre_ids":[10749,10770],"media_type":"movie"},{"id":15250,"title":"Рождество","poster_path":"/qgN83golEqIFcFiCTkG1QYdAoNB.jpg","backdrop_path":"/qUTY0w0ZQ15siNdu3Nfa88T5gqV.jpg","vote_count":148,"vote_average":6.6,"popularity":2.6012,"release_date":"2007-11-27","genre_ids":[35,18,10749],"media_type":"movie"},{"id":1206617,"title":"Лучшее рождественское представление на свете","poster_path":"/in6RQ6BYdzGeKFGa37k7XIIvALR.jpg","backdrop_path":"/1AIwhOIMktmgesIqNcwUsQWYLl5.jpg","vote_count":146,"vote_average":6.8,"popularity":4.1097,"release_date":"2024-11-07","genre_ids":[35,18,10751],"media_type":"movie"},{"id":32307,"title":"Санта Клаус завоевывает марсиан","poster_path":"/f8lxrcMx98AuvlLSb2hPkz0CuH0.jpg","backdrop_path":"/5f1Li4gdAa16VEwTePZIQ29kPrg.jpg","vote_count":145,"vote_average":3.155,"popularity":1.5404,"release_date":"1964-11-14","genre_ids":[35,14,878],"media_type":"movie"},{"id":550023,"title":"Рождество во дворце","poster_path":"/lD6xv3dz6AStcYsrDk6sqHKMgxD.jpg","backdrop_path":"/7v8axUqFZIsbvzDWY4acQ5uXCf8.jpg","vote_count":132,"vote_average":6.4,"popularity":2.9511,"release_date":"2018-11-22","genre_ids":[10749,10770],"media_type":"movie"},{"id":474982,"title":"Рождественский поезд","poster_path":"/4HNkp0zCLTeQuPR5xARkZM1KFVB.jpg","backdrop_path":"/yVs8AUOIQ2ymKcbmEbVaSqg5793.jpg","vote_count":131,"vote_average":6.4,"popularity":2.1292,"release_date":"2017-11-25","genre_ids":[10751,10770,18,10749],"media_type":"movie"},{"id":13380,"title":"Волшебное Рождество","poster_path":"/dQDpfauVok8movmKdOhWE5KQo9w.jpg","backdrop_path":"/pmhYWaMg11hgDKHhInlHtozStlo.jpg","vote_count":125,"vote_average":5.9,"popularity":2.0944,"release_date":"1985-11-22","genre_ids":[10751,14],"media_type":"movie"},{"id":630916,"title":"Рождество в \"Плазе\"","poster_path":"/qR7u96cUlmZ7B9jB8Yyv0teszrm.jpg","backdrop_path":"/A4NuuRScGc4WmtBMOQpP5eap5HW.jpg","vote_count":125,"vote_average":6.412,"popularity":1.7382,"release_date":"2019-11-28","genre_ids":[10749,10770],"media_type":"movie"},{"id":310972,"title":"Рождественская тайна","poster_path":"/tCaU7Hl9d7Ey3X9OokZoPsq7WfO.jpg","backdrop_path":"/85UNzqnXTw3MgIo3urCGb2bHCfa.jpg","vote_count":122,"vote_average":6.8,"popularity":1.9285,"release_date":"2014-11-23","genre_ids":[10749,18,10751,10770],"media_type":"movie"},{"id":881500,"title":"Рождественское чудо для Дэйзи","poster_path":"/iatxP43TMVqSFpCFM4JybepGg0I.jpg","backdrop_path":"/xwzNxuKqYKJ8fCqErn40x3YAs9T.jpg","vote_count":121,"vote_average":5.905,"popularity":1.7061,"release_date":"2021-12-11","genre_ids":[10749,35,10751,10770],"media_type":"movie"},{"id":752455,"title":"Рождественское желание Анджелы","poster_path":"/8ftutOnMM5JHl69mvkNbs8f1AUR.jpg","backdrop_path":"/eo6pahstCYRUm0Lk4MORmfCs2SH.jpg","vote_count":118,"vote_average":6.428,"popularity":1.6159,"release_date":"2020-12-01","genre_ids":[16,10751],"media_type":"movie"},{"id":139380,"title":"Божественное рождение 2","poster_path":"/6FkBNdHWsRdt45HYMex7QYJOdN8.jpg","backdrop_path":"/8ordwFmmfEEtzyXWFF1VtepDJgq.jpg","vote_count":114,"vote_average":5.548,"popularity":2.3168,"release_date":"2012-11-23","genre_ids":[35,10751],"media_type":"movie"},{"id":30059,"title":"Rudolph's Shiny New Year","poster_path":"/v4T0lazUxH5yBjzG5jL90RjXJGB.jpg","backdrop_path":"/jw0waVQ4wpP4u1CLBiW8q5SIY10.jpg","vote_count":114,"vote_average":6.4,"popularity":1.8178,"release_date":"1976-12-10","genre_ids":[16,14,10751,10770,35],"media_type":"movie"},{"id":238302,"title":"Спасти Санту","poster_path":"/cC7LPBogNxFkQfoIjoAZLT1rTcd.jpg","backdrop_path":"/qQvojaZWnRgepiPd5ohLRPDs4Vq.jpg","vote_count":113,"vote_average":5.252,"popularity":3.115,"release_date":"2013-11-05","genre_ids":[16,35,10751],"media_type":"movie"},{"id":51985,"title":"Все собаки празднуют Рождество","poster_path":"/kcs7k98AXenK3aJnyDayuUEa5Ku.jpg","backdrop_path":"/1Tuy9DTLarq5lCPqcFAghDeCAIo.jpg","vote_count":113,"vote_average":6.142,"popularity":1.8539,"release_date":"1998-11-17","genre_ids":[16,10751,35],"media_type":"movie"},{"id":474977,"title":"Рождество в Эвергрине","poster_path":"/eLeWrVjdFmgwUtPBGHmv2w8YfjO.jpg","backdrop_path":"/n1GsAmWrqtZ8MauON4z0wPo1JMz.jpg","vote_count":113,"vote_average":6.4,"popularity":1.9321,"release_date":"2017-12-02","genre_ids":[10749,10770,18],"media_type":"movie"},{"id":566039,"title":"Рождество с принцем","poster_path":"/f36niI1QKbUUN7hh6lbeIEUIv4P.jpg","backdrop_path":"/4PqktwV3aQr9fadJIljF9OFwdYq.jpg","vote_count":112,"vote_average":5.598,"popularity":2.082,"release_date":"2018-11-09","genre_ids":[18,10749,10770,35],"media_type":"movie"},{"id":369057,"title":"A Prince for Christmas","poster_path":"/hyMRbk3aVjc8E5eXZLtvAhRLDQ0.jpg","backdrop_path":"/5FLUof5buaisMbRU8DGMGYOma2h.jpg","vote_count":107,"vote_average":5.9,"popularity":1.6951,"release_date":"2015-10-28","genre_ids":[10749,10770],"media_type":"movie"},{"id":149786,"title":"Рождество с Холли","poster_path":"/bGbvMw4pkSHLFAYVjvOZsR0WwPZ.jpg","backdrop_path":"/taCpUDYeSBKFZqwNW8JHP46gBzC.jpg","vote_count":102,"vote_average":6.3,"popularity":1.2973,"release_date":"2012-12-09","genre_ids":[18,10751,10770,10749],"media_type":"movie"},{"id":145312,"title":"Дорогой Санта","poster_path":"/1UDzXg6R7K26aBjMpxk9WbQTrpm.jpg","backdrop_path":"/mAbDuA5s5fTkc8JltJGWYFkj6ml.jpg","vote_count":101,"vote_average":6.282,"popularity":1.392,"release_date":"2011-08-11","genre_ids":[10751,35,18,10749,10770],"media_type":"movie"},{"id":1355755,"title":"Почти Рождественская история","poster_path":"/mQC3nIJ9DQ74t9vFzUjqP8eohgX.jpg","backdrop_path":"/eN0YLaleECRJLIqsTRyETH4Ahnj.jpg","vote_count":101,"vote_average":7,"popularity":2.6397,"release_date":"2024-10-14","genre_ids":[16,12,14,10751],"media_type":"movie"},{"id":474985,"title":"В поисках Санты","poster_path":"/c6t3RJK3jJi6S6tvuYyZcuMamsT.jpg","backdrop_path":"/oA3dhPYFCQ6G0XsNplYa8DgC3Lb.jpg","vote_count":98,"vote_average":6.7,"popularity":1.0814,"release_date":"2017-11-24","genre_ids":[10770,10749],"media_type":"movie"},{"id":1358820,"title":"Рождественская чепуха с Сабриной Карпентер","poster_path":"/w6gBjvivsWwTbvz0bBAIxszOnWL.jpg","backdrop_path":"/5pecIVfEC1Zvz2pdGPwegu1hggH.jpg","vote_count":97,"vote_average":6.8,"popularity":2.2766,"release_date":"2024-12-05","genre_ids":[10402,35],"media_type":"movie"},{"id":1570488,"title":"Идеальное Рождество для собаки","poster_path":"/a80Mg04hjQh4l0MRvv7RB0qc17S.jpg","backdrop_path":"/hhQT0TySg3LXCE8BEPpfPJ5zJA2.jpg","vote_count":95,"vote_average":6.989,"popularity":46.6095,"release_date":"2026-11-04","genre_ids":[35,18],"media_type":"movie"},{"id":410315,"title":"Рождественское обещание","poster_path":"/lyWtlPVrL5vuSfTNqwOXhHHSh8k.jpg","backdrop_path":"/ehyeBgEu4wV2aVOmLDRGLBu7KhW.jpg","vote_count":95,"vote_average":6.3,"popularity":1.3911,"release_date":"2016-11-05","genre_ids":[10770,10749,35],"media_type":"movie"},{"id":421758,"title":"Рождественское путешествие","poster_path":"/5N6QVpPHkNhc1ba6HAaNRwi8B2M.jpg","backdrop_path":"/1XOWMTVaeW4N4AXMEKfP2imMiSA.jpg","vote_count":95,"vote_average":6.5,"popularity":1.499,"release_date":"2016-11-27","genre_ids":[18,10751,10770],"media_type":"movie"},{"id":14094,"title":"Миллион на рождество","poster_path":"/qbOM3irjvqpOM72YN1gUyKfBz1A.jpg","backdrop_path":"/a9rqJFzPrZAlYi0FWQrPWprrmaV.jpg","vote_count":95,"vote_average":5.408,"popularity":1.5784,"release_date":"2007-12-27","genre_ids":[35],"media_type":"movie"}],"christmas":[{"id":9479,"title":"Кошмар перед Рождеством","poster_path":"/xvqFn90FxKTJflG4n0spZY7vySu.jpg","backdrop_path":"/dSfrsjhqC6lYe7LYDYnzWeXZmEl.jpg","vote_count":10984,"vote_average":7.861,"popularity":20.1258,"release_date":"1993-10-09","genre_ids":[14,16,10751],"media_type":"movie"},{"id":8871,"title":"Гринч - Похититель Рождества","poster_path":"/kBwYWREL3MNw1tnB4akrfUFgxXh.jpg","backdrop_path":"/sy0vo1cmpKqwPRiMUiJ45jyLsX7.jpg","vote_count":8626,"vote_average":6.782,"popularity":35.9603,"release_date":"2000-11-17","genre_ids":[10751,35,14],"media_type":"movie"},{"id":17979,"title":"Рождественская История","poster_path":"/rgPEBq7GXtBJ3CB1ExbFgipiX4k.jpg","backdrop_path":"/uocpNfrP0Vvnf2UxykXuIR1HNUd.jpg","vote_count":5073,"vote_average":6.916,"popularity":16.6722,"release_date":"2009-11-04","genre_ids":[16,10751,14,18],"media_type":"movie"},{"id":10719,"title":"Эльф","poster_path":"/13xe656nxTO8P6Vu9Q8NvZr0oLW.jpg","backdrop_path":"/5nhp41gx49vXjwXuDXJwQrRFsng.jpg","vote_count":4812,"vote_average":6.674,"popularity":16.6087,"release_date":"2003-11-07","genre_ids":[35,10751,14],"media_type":"movie"},{"id":360920,"title":"Гринч","poster_path":"/t1f5cF0QHTxT4I9PZmjCUF8EPSs.jpg","backdrop_path":"/5lWIYxYEqWi8j3ZloxXntw3ImBo.jpg","vote_count":4603,"vote_average":6.866,"popularity":27.814,"release_date":"2018-11-08","genre_ids":[16,35,10751,14],"media_type":"movie"},{"id":9279,"title":"Подарок на Рождество","poster_path":"/pvtBqCJTfrAgGk6GY1InurtsUiX.jpg","backdrop_path":"/rnn6sGMGPpM8VfVmCMFxsjKvz7q.jpg","vote_count":3119,"vote_average":6.083,"popularity":10.5694,"release_date":"1996-11-21","genre_ids":[10751,12,35],"media_type":"movie"},{"id":5825,"title":"Рождественские каникулы","poster_path":"/pbCj0ASDSB7rhWmK4n4HLYCPZA2.jpg","backdrop_path":"/klH8ti8LUaEhktnjdHb1RW8Yq6w.jpg","vote_count":2865,"vote_average":7.226,"popularity":19.7393,"release_date":"1989-11-30","genre_ids":[35],"media_type":"movie"},{"id":549053,"title":"Рождество на двоих","poster_path":"/roKNRGo1yBh9JIGRorA950VZWOB.jpg","backdrop_path":"/qIjyBgsMDbpeEO3CJx7vxVn4KO8.jpg","vote_count":2726,"vote_average":7.179,"popularity":6.4398,"release_date":"2019-11-07","genre_ids":[35,18,10749],"media_type":"movie"},{"id":527435,"title":"Рождественские Хроники","poster_path":"/vsuaNfpWHM3dCJy3wLqJp2Xkyce.jpg","backdrop_path":"/zQVsXIPXU040BnFtBmzoOfYGcDu.jpg","vote_count":2482,"vote_average":7.152,"popularity":12.8364,"release_date":"2018-11-22","genre_ids":[35,12,10751,14],"media_type":"movie"},{"id":654028,"title":"Рождественские Хроники 2","poster_path":"/iWa1b8gHSnA7CK9lp7ebnpmK3Kc.jpg","backdrop_path":"/mxVpkHclXPgWxo62SJ0a0YcUzgC.jpg","vote_count":1222,"vote_average":6.495,"popularity":7.233,"release_date":"2020-11-18","genre_ids":[10751,14,12,35],"media_type":"movie"},{"id":11395,"title":"Санта-Клаус","poster_path":"/lRHFHQzHoK1xl17Vy1cl4i81B50.jpg","backdrop_path":"/p89QeYRc2u0rX0eKKU4TLJStwHO.jpg","vote_count":2416,"vote_average":6.539,"popularity":10.9603,"release_date":"1994-11-11","genre_ids":[14,18,35,10751],"media_type":"movie"},{"id":9021,"title":"Санта Клаус 2","poster_path":"/hU46ksMDlWtiBdpIHFcAxepwYZ0.jpg","backdrop_path":"/ycQyXPqcTOgBNVDCTBTHBqsAbOk.jpg","vote_count":1492,"vote_average":6.005,"popularity":6.9768,"release_date":"2002-09-29","genre_ids":[14,35,10751],"media_type":"movie"},{"id":13767,"title":"Санта Клаус 3","poster_path":"/kgKeOh55hnXGIS8lMfluueHFZAL.jpg","backdrop_path":"/dKOAAR2DY2zS7rQY2Qo7QO4IN4r.jpg","vote_count":1213,"vote_average":5.587,"popularity":6.5623,"release_date":"2006-11-02","genre_ids":[35,10751,12],"media_type":"movie"},{"id":431530,"title":"Очень плохие мамочки 2","poster_path":"/49yzRpbe7V7BB3rMEh0WiuYsI7a.jpg","backdrop_path":"/aIF2xRhE7iGxQd6ITGNrwYdGB9e.jpg","vote_count":2260,"vote_average":6.311,"popularity":6.0984,"release_date":"2017-08-04","genre_ids":[35],"media_type":"movie"},{"id":296100,"title":"Рождество","poster_path":"/83UynOXdUkHyj9CZBa9GUPeViPb.jpg","backdrop_path":"/eSZSS4TJ5W67OQp77AEx3T00DYn.jpg","vote_count":1910,"vote_average":6.089,"popularity":4.3248,"release_date":"2015-11-20","genre_ids":[35,12,14],"media_type":"movie"},{"id":9647,"title":"Новая рождественская сказка","poster_path":"/ycefWZUfTU76YE1SnbnskBmFHk4.jpg","backdrop_path":"/6Cld2xtKYfWnWK3w3gfJRRA82vd.jpg","vote_count":1800,"vote_average":6.779,"popularity":8.7223,"release_date":"1988-11-22","genre_ids":[14,35,18],"media_type":"movie"},{"id":51052,"title":"Секретная Служба Санта-Клауса","poster_path":"/bHMGBqaYrdXgzVRfxn9ukN2PpN8.jpg","backdrop_path":"/hwtYE4Gs0IsBnrJ0nTZItOXlz19.jpg","vote_count":1719,"vote_average":6.784,"popularity":10.4368,"release_date":"2011-11-10","genre_ids":[18,16,10751,35],"media_type":"movie"},{"id":850,"title":"Рождественская история","poster_path":"/leZzGHoFsAd62VJlNnsgomdDewj.jpg","backdrop_path":"/feCcRTZNGUop3LnWBLTToYhd03S.jpg","vote_count":1501,"vote_average":7.233,"popularity":7.4237,"release_date":"1983-11-18","genre_ids":[35,10751],"media_type":"movie"},{"id":483104,"title":"Принц на Рождество","poster_path":"/x0IGQsMzVbsF7noj5cCfEk1GU7s.jpg","backdrop_path":"/mNjoA9jDNbxPJqeYmeETLStpYZF.jpg","vote_count":1498,"vote_average":6.586,"popularity":2.3054,"release_date":"2017-11-17","genre_ids":[10749,10770],"media_type":"movie"},{"id":525041,"title":"Принц на Рождество: Королевская свадьба","poster_path":"/2bLQTbFWrsunSVQsvOWZAAGACbf.jpg","backdrop_path":"/8oybDLEOvFdUprK8BkFLN2ZwBC1.jpg","vote_count":976,"vote_average":6.367,"popularity":2.7302,"release_date":"2018-11-30","genre_ids":[10749,35,10770],"media_type":"movie"},{"id":587693,"title":"Принц на Рождество: Королевское дитя","poster_path":"/4RErLw0APt8qQiee0d8VCKasWwl.jpg","backdrop_path":"/uuCj46exjP6UOo976MAWACWFv1X.jpg","vote_count":578,"vote_average":6.261,"popularity":2.7052,"release_date":"2019-12-05","genre_ids":[10749,10751,10770],"media_type":"movie"},{"id":13673,"title":"Рождество с неудачниками","poster_path":"/A9QyxBcSy2vDTCedwqcEsX9gfzY.jpg","backdrop_path":"/lcFar2tdF9Lir12R0K3Dvw6uABu.jpg","vote_count":1369,"vote_average":6.176,"popularity":9.9006,"release_date":"2004-11-24","genre_ids":[35,10751],"media_type":"movie"},{"id":10437,"title":"Рождественская сказка Маппетов","poster_path":"/kXEFaMwsK7fotYaf71DEu5Vt7qO.jpg","backdrop_path":"/vB72692xGSputU8Dv4pvZNrdUf5.jpg","vote_count":1242,"vote_average":7.463,"popularity":7.7587,"release_date":"1992-12-11","genre_ids":[10402,35,10751,14,18],"media_type":"movie"},{"id":611207,"title":"Рыцарь перед Рождеством","poster_path":"/ivymBQYzYqZoLhvgYg77gSzXKsA.jpg","backdrop_path":"/YZMpzCAQ8Ljnq2XOWkWOasexsw.jpg","vote_count":1192,"vote_average":6.349,"popularity":3.3712,"release_date":"2019-11-21","genre_ids":[35,10749],"media_type":"movie"},{"id":13377,"title":"Как Гринч Украл Рождество!","poster_path":"/tiAznE0jy2I8vzueWuNlVxNpPV3.jpg","backdrop_path":"/1Q5b34cge5nClCpamxf3HkU18W1.jpg","vote_count":1185,"vote_average":7.531,"popularity":6.0977,"release_date":"1966-12-18","genre_ids":[16,10751,35],"media_type":"movie"},{"id":13313,"title":"Красавица и Чудовище: Чудесное Рождество","poster_path":"/afJhfRcAVpOpBa177tHlV5TJxzn.jpg","backdrop_path":"/cJb3cXT8Zx3VdXTKDyR3O5SbVKv.jpg","vote_count":1136,"vote_average":6.2,"popularity":6.0459,"release_date":"1997-11-11","genre_ids":[16,14,10751,10749],"media_type":"movie"},{"id":14813,"title":"Рождественская история Микки","poster_path":"/akLLeQsXWvC6FRoyRdo8JL9oUnS.jpg","backdrop_path":"/41ocXijKgjMS17QXydzKdwCaTsU.jpg","vote_count":1028,"vote_average":7.671,"popularity":7.2062,"release_date":"1983-10-19","genre_ids":[10751,16],"media_type":"movie"},{"id":11661,"title":"Счастливого Рождества","poster_path":"/4zErDdNvc8n4bHwdlqP3EerSVeb.jpg","backdrop_path":"/5ChBhGXIX7RgOMSjIlXgBp6UjMf.jpg","vote_count":976,"vote_average":7.332,"popularity":4.772,"release_date":"2005-11-09","genre_ids":[18,10752,10749,36],"media_type":"movie"},{"id":833097,"title":"Незабываемое Рождество","poster_path":"/z7NyO0G82hVq0UoW2ODGM5s3MOW.jpg","backdrop_path":"/iVtpnbPE91vmi3LmcOXycEblwPA.jpg","vote_count":916,"vote_average":6.191,"popularity":4.1664,"release_date":"2022-11-10","genre_ids":[10749,35,10751],"media_type":"movie"},{"id":450322,"title":"Необыкновенная история на Рождество","poster_path":"/mei0kT2dmRpMpHtLh5bNSEibpNy.jpg","backdrop_path":"/hm8Gux0946IfeJ1PZwztOo6lVHH.jpg","vote_count":898,"vote_average":6.852,"popularity":4.7646,"release_date":"2017-10-12","genre_ids":[18,36,35,10751],"media_type":"movie"},{"id":449755,"title":"Рождественское наследие","poster_path":"/sqdbF40nBzS2IZVAGPxJT7loxoM.jpg","backdrop_path":"/n1daj6hS4yf858HgPfe7kGyjISp.jpg","vote_count":868,"vote_average":6.264,"popularity":2.6808,"release_date":"2017-12-15","genre_ids":[10749,35],"media_type":"movie"},{"id":615666,"title":"Мальчик по имени Рождество","poster_path":"/pWJGYDmPzrGXZFnCw5OX59JEP8C.jpg","backdrop_path":"/7CBGl97hbCHsXlP0HyawszajJQo.jpg","vote_count":847,"vote_average":7.272,"popularity":4.6848,"release_date":"2021-11-24","genre_ids":[10751,12,14],"media_type":"movie"},{"id":13187,"title":"Рождество Чарли Брауна","poster_path":"/6fDmxNVFGSYlVR01zbYSZ4M0lU0.jpg","backdrop_path":"/ucWnzjWWWd6CmRal8J3tWz6m1A7.jpg","vote_count":832,"vote_average":7.684,"popularity":6.0371,"release_date":"1965-12-09","genre_ids":[16,10751,35,10770],"media_type":"movie"},{"id":79218,"title":"Ледниковый период: Гигантское Рождество","poster_path":"/dcpDXgmkqVoDtsXgQTpEqeR8Rms.jpg","backdrop_path":"/fHGrJK08XuVlfiCaUkWYOn3L7QA.jpg","vote_count":746,"vote_average":6.479,"popularity":6.5672,"release_date":"2011-11-24","genre_ids":[16,10751,10770],"media_type":"movie"},{"id":606117,"title":"История Золушки: Рождественское желание","poster_path":"/ozBX0u5caaJFli9AssqJmARb5R.jpg","backdrop_path":"/9O79JFP9C2DY8eQ653A2gDcrwkx.jpg","vote_count":742,"vote_average":6.424,"popularity":3.4952,"release_date":"2019-10-15","genre_ids":[10749,10402,35,14],"media_type":"movie"},{"id":451500,"title":"Санта и компания","poster_path":"/ikD5Sssbw19su9sbJx6mcJQrjGV.jpg","backdrop_path":"/uc369Ws3HHY4NXCgs2hwb5pjrGN.jpg","vote_count":690,"vote_average":6.272,"popularity":2.0845,"release_date":"2017-12-06","genre_ids":[35,14,10751],"media_type":"movie"},{"id":13382,"title":"Приключения олененка Рудольфа","poster_path":"/xjAElUhXuc7zFJPj3qUHjcySNsE.jpg","backdrop_path":"/zd3p7GKopxH4rIjGoDQ1ugalUtx.jpg","vote_count":687,"vote_average":7.434,"popularity":5.0039,"release_date":"1964-12-06","genre_ids":[16,10751,12,14],"media_type":"movie"},{"id":15566,"title":"Пережить Рождество","poster_path":"/74vfGP2dVHIvewa8qRboXDiSGUP.jpg","backdrop_path":"/7aRm8GSxrPhJK671kVADYgmJy7w.jpg","vote_count":615,"vote_average":5.7,"popularity":4.0672,"release_date":"2004-09-21","genre_ids":[35,10749],"media_type":"movie"},{"id":13368,"title":"Светлое Рождество","poster_path":"/A5kBQsHKbIptxJyELEpHQJROCRj.jpg","backdrop_path":"/uChOlEWqFwxwJ3eZP9eQj2yqczd.jpg","vote_count":614,"vote_average":7.166,"popularity":7.0511,"release_date":"1954-11-15","genre_ids":[35,10402,10749],"media_type":"movie"},{"id":13459,"title":"Барби: Рождественская история","poster_path":"/4fXt5FLOyB4HfMdxC884BVxe5XQ.jpg","backdrop_path":"/vYjZEw6g76pDXSoXTwtypr42Iyz.jpg","vote_count":606,"vote_average":7.188,"popularity":4.4307,"release_date":"2008-11-03","genre_ids":[16,10751],"media_type":"movie"},{"id":1097870,"title":"Дорогой Санта","poster_path":"/v4LzYnQ1VGb0Q191Eb0NDSxdEKy.jpg","backdrop_path":"/yYQDu8yX2zZaCa1hUWD24jq3JRu.jpg","vote_count":550,"vote_average":6.1,"popularity":5.8028,"release_date":"2024-11-24","genre_ids":[35,14],"media_type":"movie"},{"id":1022964,"title":"Рождественский конкурс","poster_path":"/1tx0juoVbLgrU5xWu12VjFD7eyq.jpg","backdrop_path":"/sp6egj5NHHRGmCMdIoTNdbLwACR.jpg","vote_count":534,"vote_average":5.981,"popularity":5.9561,"release_date":"2023-11-29","genre_ids":[35,14,10751],"media_type":"movie"},{"id":1001865,"title":"Скрудж: Рождественская Песнь","poster_path":"/wcAr89DyI5J26C5TgeUAY4Yhyse.jpg","backdrop_path":"/wMNY6tU9WOUeAMRfqbCYwceOl9u.jpg","vote_count":501,"vote_average":6.794,"popularity":5.1286,"release_date":"2022-11-18","genre_ids":[16,10751,14],"media_type":"movie"},{"id":645757,"title":"То Рождество","poster_path":"/zW6r9Zwgn1wWcQAWaLRuJDXW8QG.jpg","backdrop_path":"/1rpyQcniNIJgsE0wKLOqPk2n7b7.jpg","vote_count":468,"vote_average":7.152,"popularity":6.6012,"release_date":"2024-11-27","genre_ids":[16,35,10751,14,12],"media_type":"movie"},{"id":13189,"title":"Рождественская история","poster_path":"/m3T3iLdE6J5PrqvvP0XNHBvM2bm.jpg","backdrop_path":"/1WQ4bHXzS7DpGppkS2PcpFvpY7T.jpg","vote_count":449,"vote_average":7.474,"popularity":5.5947,"release_date":"1984-10-09","genre_ids":[18,14,10770,10751],"media_type":"movie"},{"id":488113,"title":"Christmas Wedding Planner","poster_path":"/6AvDenAws6MmF4Y6ZahRINYLbud.jpg","backdrop_path":"/nKNz75zZrdYorWxrOq5E9O19rvB.jpg","vote_count":430,"vote_average":5.437,"popularity":1.5201,"release_date":"2017-12-14","genre_ids":[10749,10751,10770],"media_type":"movie"},{"id":736918,"title":"Дневник Ноэль","poster_path":"/fgcfb4Dt0LWSxUIIdq2uvlqbBo8.jpg","backdrop_path":"/kP5k4gA6yJiQCeN5FNcGwRtGDuq.jpg","vote_count":417,"vote_average":6.284,"popularity":2.6399,"release_date":"2022-11-24","genre_ids":[10749,35,18],"media_type":"movie"},{"id":79113,"title":"Принцесса на Рождество","poster_path":"/qv7fx4gW2bNU3eUiwtaxh829Imq.jpg","backdrop_path":"/ocyOdgL8pGS5KRpRfS69SsS2GMa.jpg","vote_count":417,"vote_average":7.026,"popularity":3.4206,"release_date":"2011-12-03","genre_ids":[35,10751,10770,10749,18],"media_type":"movie"},{"id":13188,"title":"Рождественский гимн","poster_path":"/sxLRt2u5xgUgkrIAPyE0KiiSVnX.jpg","backdrop_path":"/bW9fKeoIbq4bDclZ4h9D5BqSqmX.jpg","vote_count":390,"vote_average":7.442,"popularity":5.5032,"release_date":"1951-11-30","genre_ids":[14,18],"media_type":"movie"},{"id":42446,"title":"Рождественские каникулы 2000","poster_path":"/kmbJ3894zEHEYKVygDLKMZj35gK.jpg","backdrop_path":"/ad0n8V9w28K7ZZNcbDjT6PCet3F.jpg","vote_count":363,"vote_average":5.3,"popularity":1.1074,"release_date":"1999-12-17","genre_ids":[35],"media_type":"movie"},{"id":550385,"title":"Цели на Рождество","poster_path":"/jzDSyPq80DPRzTryh9qBOiJQI8o.jpg","backdrop_path":"/h7u2zCHb4QW59Jbk5xuiUOuQyyJ.jpg","vote_count":330,"vote_average":5.838,"popularity":1.9523,"release_date":"2018-11-01","genre_ids":[10770,10749,10751],"media_type":"movie"},{"id":1045944,"title":"Босс-молокосос: рождественский бонус","poster_path":"/iMmMxF6f2OonUrXrHKBLSYAhXly.jpg","backdrop_path":"/nITzFbM1JS7WEvFjjGL0kCb2yPr.jpg","vote_count":325,"vote_average":6.7,"popularity":3.7871,"release_date":"2022-12-06","genre_ids":[16,10751,12],"media_type":"movie"},{"id":13764,"title":"Санта Клаус","poster_path":"/tZvGQF2623FD0MZgvOy18J5d7x5.jpg","backdrop_path":"/aMy9dAcWcSVhXaHYUBYN8JONQZB.jpg","vote_count":303,"vote_average":6.375,"popularity":4.2661,"release_date":"1985-10-29","genre_ids":[10751,14,12],"media_type":"movie"},{"id":43557,"title":"Merry Christmas","poster_path":"/5FXCu1MZaVtt5akz9ZWyaTnO58h.jpg","backdrop_path":"/c8wI18BP6jYPceEKMTgmTBIN37X.jpg","vote_count":297,"vote_average":5.6,"popularity":0.7105,"release_date":"2001-12-21","genre_ids":[35],"media_type":"movie"},{"id":42442,"title":"Рождественские каникулы","poster_path":"/gk7NPFDuWt3aiXBqu7CdAibSHxX.jpg","backdrop_path":"/odiJW3FWhnPZpffe4tP7mkYEuN4.jpg","vote_count":295,"vote_average":6.158,"popularity":0.8853,"release_date":"1983-12-22","genre_ids":[35],"media_type":"movie"},{"id":79443,"title":"Смурфики: Рождественская история","poster_path":"/s1TNISTnbp6KG3PyIQTmzxVNpIl.jpg","backdrop_path":"/yFm1YSF33dvDDb9qPKwgFSAMPgx.jpg","vote_count":281,"vote_average":6.7,"popularity":2.7446,"release_date":"2011-12-02","genre_ids":[16,35,10751,14],"media_type":"movie"},{"id":13400,"title":"В город приехал Санта-Клаус!","poster_path":"/8BYZEKB0BQkbniS1WRzPaU38cmp.jpg","backdrop_path":"/4byysN0CjC1vabe8bSGzPZWGU8Y.jpg","vote_count":273,"vote_average":7.159,"popularity":3.5944,"release_date":"1970-12-13","genre_ids":[16,10751,14,10770],"media_type":"movie"},{"id":286532,"title":"Это, блин, рождественское чудо","poster_path":"/uHoP2hK98S8dBxSOBPtdkAE5RCP.jpg","backdrop_path":"/39pBk3APJjE1AQuUNgk90d01F5m.jpg","vote_count":269,"vote_average":5.4,"popularity":3.6913,"release_date":"2014-11-07","genre_ids":[35],"media_type":"movie"},{"id":24833,"title":"Рождественская пятерка","poster_path":"/wBVnmRTaMDeSF6N8SLrm0XLqTBP.jpg","backdrop_path":"/2vJqaom2DH1nTO2sZ0A5qipG1NG.jpg","vote_count":256,"vote_average":5.9,"popularity":2.8333,"release_date":"2009-10-22","genre_ids":[10751,12,14],"media_type":"movie"},{"id":936960,"title":"Рождество с тобой","poster_path":"/igFcCzRUVvvQgRsVDiI3jwuwDTu.jpg","backdrop_path":"/1ZnbzMbxgSqKuCh9aOQCvv1mAyN.jpg","vote_count":254,"vote_average":5.848,"popularity":1.9832,"release_date":"2022-11-17","genre_ids":[10749,35],"media_type":"movie"},{"id":33871,"title":"Merry Christmas, Drake & Josh","poster_path":"/59GoXODSKpd3yMXgM4xXlNmf7jq.jpg","backdrop_path":"/1f0G7KtLFHwDMFVsvx48WfPVoA9.jpg","vote_count":245,"vote_average":7.328,"popularity":2.4091,"release_date":"2008-12-05","genre_ids":[35,10751,10770],"media_type":"movie"},{"id":16716,"title":"Духи Рождества","poster_path":"/2TsBfmXz3XcFQlMPUZWGM1UvsUK.jpg","backdrop_path":"/mgnY0zuFeYXllJ7qr6zDMCe7hA0.jpg","vote_count":242,"vote_average":6.988,"popularity":5.8719,"release_date":"1999-12-05","genre_ids":[18,14],"media_type":"movie"},{"id":49522,"title":"Лучшее рождество!","poster_path":"/2APY35DdgOmQIJlVpnjI7Kanjyb.jpg","backdrop_path":"/sUhsqltHTgcKQ5z8dx61ECbCfJW.jpg","vote_count":239,"vote_average":6.3,"popularity":3.081,"release_date":"2009-11-27","genre_ids":[35,10751],"media_type":"movie"},{"id":408355,"title":"Трон эльфов","poster_path":"/2NnUpNrvW8JSAYh0TllrQ9uQRTp.jpg","backdrop_path":"/1KRfupPMh0Gq31ZImuTi3ibSa0q.jpg","vote_count":227,"vote_average":7.645,"popularity":1.7662,"release_date":"2016-07-31","genre_ids":[14,16,10751],"media_type":"movie"},{"id":42445,"title":"Рождественские каникулы '95","poster_path":"/nO6xSa7GUJp6pFI1alFuqTCRhIW.jpg","backdrop_path":"/5tDQoAi8h3180dwwPB9P8aKwhd5.jpg","vote_count":226,"vote_average":5.4,"popularity":0.7852,"release_date":"1995-12-14","genre_ids":[35],"media_type":"movie"},{"id":13397,"title":"Год без Санты","poster_path":"/gc5vz1sZXk1DilIzkQLZ2ujuiWQ.jpg","backdrop_path":"/bFC1fipYNfp8s1FIVMRNPcdiesF.jpg","vote_count":226,"vote_average":7.164,"popularity":3.0612,"release_date":"1974-12-10","genre_ids":[16,10751,10770,14],"media_type":"movie"},{"id":13706,"title":"Винни Пух: Рождественский Пух","poster_path":"/7JfO2jpvJt2u378Fh1r1KgUH4Up.jpg","backdrop_path":"/s0boUVTZ4mTDuLlITizK6Ps1tS5.jpg","vote_count":224,"vote_average":6.996,"popularity":2.5954,"release_date":"2002-11-12","genre_ids":[16,10751],"media_type":"movie"},{"id":656968,"title":"Рождественская песнь","poster_path":"/y0QEACnrLxWeiz7wosd2EfVps2D.jpg","backdrop_path":"/ubLsCmv36zUUt2zxhFSowYFe5uF.jpg","vote_count":223,"vote_average":7.256,"popularity":3.329,"release_date":"2019-12-19","genre_ids":[18,14],"media_type":"movie"},{"id":13383,"title":"Santa Claus","poster_path":"/go1lGUq9KTQPvNvk7AgyaZFASCx.jpg","backdrop_path":"/eQQ0JokxpSbEN0QDeeishIYYM5k.jpg","vote_count":213,"vote_average":6.8,"popularity":1.2272,"release_date":"1959-11-26","genre_ids":[10751,14,35],"media_type":"movie"},{"id":1441563,"title":"My Secret Santa","poster_path":"/vE47lC39XjGHUsrms8atTTglEXG.jpg","backdrop_path":"/bXZcSDQoyXlzzUw9qxjZjiUSYov.jpg","vote_count":207,"vote_average":6.167,"popularity":3.5223,"release_date":"2025-12-02","genre_ids":[35,10749],"media_type":"movie"},{"id":421620,"title":"Рождество в Хоумстед","poster_path":"/f8kzIaRuMHrDuFzjbpIgPhbecNi.jpg","backdrop_path":"/nDYbkkn3j2YYrYODdgCwyzTSjZA.jpg","vote_count":92,"vote_average":6.1,"popularity":1.4961,"release_date":"2016-11-24","genre_ids":[10749,10770],"media_type":"movie"},{"id":744925,"title":"Рождество на льду","poster_path":"/wEAwlUkXWmYdivcYlEYDyDPtOhz.jpg","backdrop_path":"/xGBFhNxvN7hpYt4iE1txmCJyEZj.jpg","vote_count":91,"vote_average":6.9,"popularity":0.7511,"release_date":"2020-10-23","genre_ids":[10770,10749],"media_type":"movie"},{"id":238749,"title":"Рождественская путаница","poster_path":"/7WwGwKE9yMB90EsXduuPTX3iBbL.jpg","backdrop_path":"/6ic1CVzOFrnlWp1g6tPgAXUAjVb.jpg","vote_count":90,"vote_average":6,"popularity":1.8131,"release_date":"2013-11-10","genre_ids":[10770,10749,35,18],"media_type":"movie"},{"id":938030,"title":"Я Эльф","poster_path":"/zM9qQrY9PsparIpFg4UlUS3YmMe.jpg","backdrop_path":"/kx3xEq2BKFmsVzCPn3wSRMeIvJo.jpg","vote_count":90,"vote_average":5.839,"popularity":1.1916,"release_date":"2023-11-24","genre_ids":[10751,35,14,12],"media_type":"movie"},{"id":555457,"title":"Сэм: Песочный эльф","poster_path":"/x2ZssbuDsHlxjiBDINbOygYbVH4.jpg","backdrop_path":"/92PtZ3pxqTNWOcvi9HdDto142vy.jpg","vote_count":90,"vote_average":6.239,"popularity":2.7858,"release_date":"2020-04-03","genre_ids":[10751,14],"media_type":"movie"},{"id":42332,"title":"Каникулы Санта Клауса","poster_path":"/jFlZLxT0fxggaY1phZHH9UvI2Uf.jpg","backdrop_path":"/ArbsS6ycHOyCBb5MZdQrhx3wF3w.jpg","vote_count":89,"vote_average":5.534,"popularity":1.3365,"release_date":"2000-12-03","genre_ids":[35,14],"media_type":"movie"},{"id":340816,"title":"Канун Рождества","poster_path":"/vViH6PCa56kvCTm58gF45uucZWi.jpg","backdrop_path":"/kZ5bZw3z3xOrK28pnv0zoXKZHTx.jpg","vote_count":88,"vote_average":5.5,"popularity":1.6183,"release_date":"2015-12-04","genre_ids":[10751,35,10749],"media_type":"movie"},{"id":1757174,"title":"Рождественский обмен","poster_path":"/l6xV0nnhK2KgoZzFh4gPopBsVcY.jpg","backdrop_path":"/tiwSeVdbQSEb1FgjQbZvIGrYvLo.jpg","vote_count":88,"vote_average":6.523,"popularity":12.5308,"release_date":"2026-11-12","genre_ids":[10749,35],"media_type":"movie"},{"id":47257,"title":"A Christmas Carol","poster_path":"/s0dYgcUTxX1GmJ0AZwGBrViGo1D.jpg","backdrop_path":"/aHtF8OmxDE2JKFbRTs5rL9dDNJm.jpg","vote_count":87,"vote_average":6.5,"popularity":1.528,"release_date":"1997-11-04","genre_ids":[16,10751,14,18],"media_type":"movie"},{"id":299578,"title":"Рождественское печенье","poster_path":"/2RxFyWQqExYSyWsKrHqrOojIEm6.jpg","backdrop_path":"/qqkAHTXdjUuMELepCq3jr0Ygpr1.jpg","vote_count":84,"vote_average":6.077,"popularity":1.3098,"release_date":"2014-11-09","genre_ids":[10770,35,10749],"media_type":"movie"},{"id":415959,"title":"Вернуть Рождество","poster_path":"/sIJNhvGQ7eOygi0Gp7vPRYDL5Cy.jpg","backdrop_path":"/au9aD23QOEIxS5zeSYgGB8BUYE5.jpg","vote_count":82,"vote_average":5.25,"popularity":1.7784,"release_date":"2016-11-12","genre_ids":[10770,18,35,10749],"media_type":"movie"},{"id":125504,"title":"A Christmas Story 2","poster_path":"/eBm9Yi8YRxdcIg7mbOiKTdX0G28.jpg","backdrop_path":"/1fiFKpVvwnzQ1FWZvoyJkTp2XQM.jpg","vote_count":81,"vote_average":5.327,"popularity":2.1804,"release_date":"2012-09-06","genre_ids":[35],"media_type":"movie"},{"id":1032591,"title":"A Brush with Christmas","poster_path":"/yAX42kvKyEpKHK1unTdWpPz3y9I.jpg","backdrop_path":"/hdsdQADn3omGt33sG26LTieBkG8.jpg","vote_count":81,"vote_average":5.784,"popularity":1.7637,"release_date":"2022-12-18","genre_ids":[10749,35,18,10770],"media_type":"movie"},{"id":35257,"title":"Рождественская сказка","poster_path":"/uBPbEmGZNHvEtyoKF6WdRmJoOO1.jpg","backdrop_path":"/4MVi016R3TQ1uNXMWkx2XEN5kCX.jpg","vote_count":79,"vote_average":5.2,"popularity":2.2138,"release_date":"2001-12-07","genre_ids":[16,10751,18],"media_type":"movie"},{"id":535809,"title":"Рождественские туфельки","poster_path":"/wErOa3Y5jljGS1h13yN753wG3kp.jpg","backdrop_path":"/rToVdkhRishbanfsw0QbTMAyA3T.jpg","vote_count":79,"vote_average":6.2,"popularity":2.3115,"release_date":"2018-11-25","genre_ids":[10749,18,10770,14],"media_type":"movie"},{"id":7088,"title":"Роман по переписке","poster_path":"/vHFimSnA24yn6uVsEgsil6ojp3n.jpg","backdrop_path":"/bPpHu2NmgmqeZDaNk2xFJehL0CB.jpg","vote_count":76,"vote_average":5.704,"popularity":1.1904,"release_date":"2005-12-14","genre_ids":[10770,35,18,10749],"media_type":"movie"},{"id":76706,"title":"Рождественские письма","poster_path":"/dumR7pD3PxK200RzJNycAZlMmIC.jpg","backdrop_path":"/cSDUAkc3PwZ8qjrdfOhbQNP8Opv.jpg","vote_count":74,"vote_average":5.23,"popularity":1.5765,"release_date":"2010-12-04","genre_ids":[35,10751,10770],"media_type":"movie"},{"id":550020,"title":"Christmas in Love","poster_path":"/iDK96L8yN092QuRbfVqFUmT2FnS.jpg","backdrop_path":"/opvymPgWyoOvwL2YXdGryKYSagn.jpg","vote_count":72,"vote_average":6.035,"popularity":1.4471,"release_date":"2018-12-23","genre_ids":[10770,10749,10751,35],"media_type":"movie"},{"id":92645,"title":"Белоснежка и принц эльфов","poster_path":"/6QTA9ekUmBqRqRsZV8QWMaB89Zj.jpg","backdrop_path":"/snohB6SbZB9SRW1qdPIPJuvHrBD.jpg","vote_count":71,"vote_average":5.5,"popularity":1.3534,"release_date":"2012-03-13","genre_ids":[14],"media_type":"movie"},{"id":1150521,"title":"Рождество на мельнице","poster_path":"/bRDWHhiVLllPWBU2ADV61acyqT7.jpg","backdrop_path":"/vKjcGYGONld7jXAWACgYDMYzygi.jpg","vote_count":68,"vote_average":5.9,"popularity":1.8651,"release_date":"2023-12-02","genre_ids":[10749,35,10770],"media_type":"movie"},{"id":480632,"title":"Рождественское чудо Мэгги","poster_path":"/1q171RMGfBIq36kGRwPznaxoKM2.jpg","backdrop_path":"/hZt1JgbUO3fhe5F7swo9KFIZD9j.jpg","vote_count":68,"vote_average":6.6,"popularity":1.7615,"release_date":"2017-12-10","genre_ids":[10749,18,10770],"media_type":"movie"},{"id":105168,"title":"Santa Claus","poster_path":"/3E1xok3s8Q8A7l5TWV3LcMCijjM.jpg","backdrop_path":"/zvhQqdU1QllMN49lfA46kE0inVR.jpg","vote_count":67,"vote_average":6.172,"popularity":0.2007,"release_date":"1898-09-01","genre_ids":[10751,14],"media_type":"movie"},{"id":474987,"title":"Жениться на Рождество","poster_path":"/zIFyWym3XnQt7rQjLhrz9n7BA67.jpg","backdrop_path":"/1nMWPC9DEW7fTnakxhHoDAwGsvi.jpg","vote_count":67,"vote_average":6.4,"popularity":1.5601,"release_date":"2017-10-28","genre_ids":[10749,10770],"media_type":"movie"},{"id":1038627,"title":"Christmas on Mistletoe Farm","poster_path":"/irTVO3JOgtKrmSFkMXBmmdQOHo5.jpg","backdrop_path":"/5cimjM66UN2ARoIkA0zKSkqKeXB.jpg","vote_count":67,"vote_average":5.2,"popularity":1.9784,"release_date":"2022-11-23","genre_ids":[10751,35],"media_type":"movie"},{"id":744952,"title":"Рождественский выбор","poster_path":"/e7QD0hOSQuvsZFRyu9LsvNkiYmF.jpg","backdrop_path":"/JiWdosr3iCo64KmqzUqxUo5aCo.jpg","vote_count":66,"vote_average":6.265,"popularity":1.6281,"release_date":"2020-12-12","genre_ids":[10770,18,10749],"media_type":"movie"},{"id":894958,"title":"Рождество не по плану","poster_path":"/aVjPMOPsfis6VrmHmtS9Zt5z3UM.jpg","backdrop_path":"/feCTuV79Q0cJAl56Szz7TE6zPrp.jpg","vote_count":65,"vote_average":5.4,"popularity":0.7163,"release_date":"2023-12-06","genre_ids":[35],"media_type":"movie"},{"id":363479,"title":"Merry Matrimony","poster_path":"/7Dmk4OGItpe40ef2WrNlneHko4E.jpg","backdrop_path":"/d9w9xuwx563jVvCx9HZorcJQUeo.jpg","vote_count":63,"vote_average":5.8,"popularity":1.0094,"release_date":"2015-11-22","genre_ids":[10749,10770],"media_type":"movie"},{"id":550024,"title":"Christmas at Grand Valley","poster_path":"/R8O6BlBD2J8N0Z5EI6fjuWQTDS.jpg","backdrop_path":"/xlRj6Bitk7eInieVAjyHgYD1iMT.jpg","vote_count":63,"vote_average":6.349,"popularity":1.6852,"release_date":"2018-12-22","genre_ids":[10770,10751,10749],"media_type":"movie"},{"id":480626,"title":"Рождественский коттедж","poster_path":"/qx2FnjqJGlw8BgIYRGVyid7rJ18.jpg","backdrop_path":"/gmHF0Ye4XMkUp2kVp5NJsDFsD3S.jpg","vote_count":62,"vote_average":6.234,"popularity":1.3848,"release_date":"2017-12-09","genre_ids":[10749,10770],"media_type":"movie"},{"id":566494,"title":"Рождественское ограбление","poster_path":"/qZmPodMlyRNOHrVPYLTGehM2s3q.jpg","backdrop_path":"/7K7NYB5ipD2FV0j80er4U0jqLLw.jpg","vote_count":62,"vote_average":5.7,"popularity":1.6388,"release_date":"2018-12-27","genre_ids":[10751],"media_type":"movie"}],"holiday_classics":[{"id":771,"title":"Один дома","poster_path":"/e6TQfEJbaFqueq1CIvqfpse4yNF.jpg","backdrop_path":"/ih2xVgeMS8R5WUetYE8Mr9hVTlB.jpg","vote_count":13156,"vote_average":7.474,"popularity":77.3943,"release_date":"1990-11-16","genre_ids":[35,10751],"media_type":"movie"},{"id":772,"title":"Один дома 2: Затерянный в Нью-Йорке","poster_path":"/tOpSeLYsZLL4h1N9tHcqRm1Y5t2.jpg","backdrop_path":"/8fnYJPoXxwAN4valDLgz2whMGTH.jpg","vote_count":11106,"vote_average":6.801,"popularity":37.6988,"release_date":"1992-11-15","genre_ids":[35,10751,12],"media_type":"movie"},{"id":9714,"title":"Один дома 3","poster_path":"/pkejadStkq8fMaZtKb3EqBWOJz.jpg","backdrop_path":"/oHsiqHajO9v8YTuonvcMCkxtpSq.jpg","vote_count":3433,"vote_average":5.28,"popularity":15.8306,"release_date":"1997-12-12","genre_ids":[35,10751],"media_type":"movie"},{"id":12536,"title":"Один дома 4","poster_path":"/t5qYSUiF0mlRc7LXBNbCoY7lsJO.jpg","backdrop_path":"/171wf8HVXZAIScPf9zJyrXpxgRB.jpg","vote_count":1430,"vote_average":4.481,"popularity":8.6972,"release_date":"2002-11-03","genre_ids":[35,10751,10770],"media_type":"movie"},{"id":134375,"title":"Один дома 5: Праздничное ограбление","poster_path":"/aP6NPJeiv30d82lZF1baZ3qRBcZ.jpg","backdrop_path":"/4ydw24y7Wd0UJZOrd2FuRFqkfs.jpg","vote_count":521,"vote_average":5.105,"popularity":5.3318,"release_date":"2012-12-03","genre_ids":[35,10751,10770],"media_type":"movie"},{"id":654974,"title":"Один дома (2021)","poster_path":"/nkXZwR8k46VDdjdcOctVgZC3MJ5.jpg","backdrop_path":"/a8tH0jl37366bLVyPB08dncgqqd.jpg","vote_count":733,"vote_average":4.806,"popularity":9.1719,"release_date":"2021-11-11","genre_ids":[10751,35],"media_type":"movie"},{"id":671,"title":"Гарри Поттер и философский камень","poster_path":"/Z2CbhtMtbVaBEvhqBKMNB0p0ko.jpg","backdrop_path":"/lvOLivVeX3DVVcwfVkxKf0R22D8.jpg","vote_count":30720,"vote_average":7.904,"popularity":44.7995,"release_date":"2001-11-16","genre_ids":[12,14],"media_type":"movie"},{"id":672,"title":"Гарри Поттер и Тайная комната","poster_path":"/33Wj3LSyoAqtqkeh7YXcVMvTQzc.jpg","backdrop_path":"/zuYEvft5fuzBDOeq4ClYpiu9LlO.jpg","vote_count":24480,"vote_average":7.7,"popularity":31.4879,"release_date":"2002-11-13","genre_ids":[12,14],"media_type":"movie"},{"id":673,"title":"Гарри Поттер и узник Азкабана","poster_path":"/mncDize7FLO9RBovXKZ7LefUkbu.jpg","backdrop_path":"/htmYEfH7TQgzsXHCnNXxmoYKQtL.jpg","vote_count":24064,"vote_average":8,"popularity":30.7202,"release_date":"2004-05-31","genre_ids":[12,14],"media_type":"movie"},{"id":674,"title":"Гарри Поттер и Кубок огня","poster_path":"/wWlSRexsjrdTWBYY84s671dYde5.jpg","backdrop_path":"/8f9dnOtpArDrOMEylpSN9Sc6fuz.jpg","vote_count":23015,"vote_average":7.804,"popularity":34.1985,"release_date":"2005-11-16","genre_ids":[12,14],"media_type":"movie"},{"id":675,"title":"Гарри Поттер и Орден Феникса","poster_path":"/lBuFOlXNY3YYIkXInGqcd7aJoAY.jpg","backdrop_path":"/9svsJni0pNROt53QBEj9JqZMuEK.jpg","vote_count":21556,"vote_average":7.672,"popularity":33.3539,"release_date":"2007-07-08","genre_ids":[12,14],"media_type":"movie"},{"id":767,"title":"Гарри Поттер и Принц-полукровка","poster_path":"/1dCPYU0yRYiEMcPTOL5wczBv5gA.jpg","backdrop_path":"/mITJS77BV4TSqdFB5FPGBc7JKXj.jpg","vote_count":21516,"vote_average":7.7,"popularity":24.737,"release_date":"2009-07-15","genre_ids":[12,14],"media_type":"movie"},{"id":12444,"title":"Гарри Поттер и Дары Смерти: Часть I","poster_path":"/nUJc0DOO0lh8pjLkmMtPObA2NKf.jpg","backdrop_path":"/slW0M2G9txC0aUbftCTm1nYX1K8.jpg","vote_count":21119,"vote_average":7.7,"popularity":28.1512,"release_date":"2010-11-17","genre_ids":[12,14],"media_type":"movie"},{"id":12445,"title":"Гарри Поттер и Дары Смерти: Часть II","poster_path":"/cSxvq15AOeJ2jNdVRXJvAoZU8T6.jpg","backdrop_path":"/eKUk4oN4ucwnLJml7wRnjuB9AQH.jpg","vote_count":22820,"vote_average":8.1,"popularity":23.2815,"release_date":"2011-07-12","genre_ids":[12,14],"media_type":"movie"},{"id":120,"title":"Властелин колец: Братство кольца","poster_path":"/dfoCSXJIamlzlpDCRxXVY5R9GSX.jpg","backdrop_path":"/oiwc338EoBgS4sEI2ixAny4KQKg.jpg","vote_count":28995,"vote_average":8.453,"popularity":42.5401,"release_date":"2001-12-18","genre_ids":[12,14,28],"media_type":"movie"},{"id":121,"title":"Властелин колец: Две крепости","poster_path":"/fl7QZlAoZ4MLcxvgOaBjeUxlpQt.jpg","backdrop_path":"/6G73mNyooWAEQTpckPSnFxFoNmc.jpg","vote_count":25090,"vote_average":8.435,"popularity":28.4494,"release_date":"2002-12-18","genre_ids":[12,14,28],"media_type":"movie"},{"id":122,"title":"Властелин колец: Возвращение короля","poster_path":"/60q19ii6RRIWHzVREeLtXUEM42B.jpg","backdrop_path":"/ctiw6FZK4N36LmkjSklWEbuvlq9.jpg","vote_count":27940,"vote_average":8.509,"popularity":35.7945,"release_date":"2003-12-17","genre_ids":[12,14,28],"media_type":"movie"},{"id":150540,"title":"Головоломка","poster_path":"/8wukxopBFO2Vrf50jlLpbrfj4OB.jpg","backdrop_path":"/jJKZaTBNenlFclQyjrnvzkRmvWE.jpg","vote_count":24236,"vote_average":7.906,"popularity":25.0863,"release_date":"2015-06-17","genre_ids":[16,10751,12,18,35],"media_type":"movie"},{"id":1022789,"title":"Головоломка 2","poster_path":"/5fXrqBIvatwSuph7nTuSETBQYxm.jpg","backdrop_path":"/p5ozvmdgsmbWe0H8Xk7Rc8SCwAB.jpg","vote_count":7206,"vote_average":7.537,"popularity":21.9314,"release_date":"2024-06-11","genre_ids":[16,12,35,10751],"media_type":"movie"},{"id":22,"title":"Пираты Карибского моря: Проклятие Чёрной жемчужины","poster_path":"/70xRYK8orGWA7NfxvzhtkjpZAD6.jpg","backdrop_path":"/uRNgkJSkNBFbbn9fPsEjDIy8Sh3.jpg","vote_count":23084,"vote_average":7.838,"popularity":24.5526,"release_date":"2003-07-09","genre_ids":[12,14,28],"media_type":"movie"},{"id":58,"title":"Пираты Карибского моря: Сундук мертвеца","poster_path":"/guSoA2bedeYB2xGTBKYLx0biENV.jpg","backdrop_path":"/vr6n6ZFUZvedvIlhfYcbCWcaKyW.jpg","vote_count":17840,"vote_average":7.392,"popularity":18.5072,"release_date":"2006-07-06","genre_ids":[12,14,28],"media_type":"movie"},{"id":285,"title":"Пираты Карибского моря: На краю света","poster_path":"/e69Ov9pCwR6OYQLcrvsodrCBWlc.jpg","backdrop_path":"/1jHxkVXMI5s3vRiyiZooUy1shB5.jpg","vote_count":16051,"vote_average":7.28,"popularity":18.0239,"release_date":"2007-05-19","genre_ids":[12,14,28],"media_type":"movie"},{"id":1865,"title":"Пираты Карибского моря: На странных берегах","poster_path":"/mPWUHDeVulOQfpcNzLpzm7VfIsm.jpg","backdrop_path":"/uzIGtyS6bbnJzGsPL93WCF1FWm8.jpg","vote_count":15432,"vote_average":6.575,"popularity":16.8688,"release_date":"2011-05-15","genre_ids":[12,28,14],"media_type":"movie"},{"id":166426,"title":"Пираты Карибского моря: Мертвецы не рассказывают сказки","poster_path":"/nMUmhDhouHf76MQE1sS5eCSCRzb.jpg","backdrop_path":"/7C921eWK06n12c1miRXnYoEu5Yv.jpg","vote_count":13221,"vote_average":6.666,"popularity":13.4278,"release_date":"2017-05-23","genre_ids":[12,28,14],"media_type":"movie"},{"id":14160,"title":"Вверх","poster_path":"/47DEnHvvLCOPLPG7QpM8mXLCJG5.jpg","backdrop_path":"/hGGC9gKo7CFE3fW07RA587e5kol.jpg","vote_count":22472,"vote_average":7.96,"popularity":21.0846,"release_date":"2009-05-28","genre_ids":[16,35,10751,12],"media_type":"movie"},{"id":354912,"title":"Тайна Коко","poster_path":"/jvYsGaUqN8ymH696kRfVJjJ3GIl.jpg","backdrop_path":"/g7CHF8gTLGooTbP4GznIGwaqAGL.jpg","vote_count":21956,"vote_average":8.207,"popularity":30.9611,"release_date":"2017-10-27","genre_ids":[10751,16,10402,12],"media_type":"movie"},{"id":12,"title":"В поисках Немо","poster_path":"/wwUYKw29xtFLk5PIZV9iDAs6zlW.jpg","backdrop_path":"/eCynaAOgYYiw5yN5lBwz3IxqvaW.jpg","vote_count":21288,"vote_average":7.823,"popularity":25.9315,"release_date":"2003-05-30","genre_ids":[16,10751,12],"media_type":"movie"},{"id":862,"title":"История игрушек","poster_path":"/gRLk7XpdRyNa697taDKtFx3l6qV.jpg","backdrop_path":"/8AqWECiUHnz1Crj69uB9vhiK9Le.jpg","vote_count":20904,"vote_average":7.99,"popularity":31.5604,"release_date":"1995-11-22","genre_ids":[10751,35,16,12],"media_type":"movie"},{"id":863,"title":"История игрушек 2","poster_path":"/descLErszABnAy79SDTzupmPD7e.jpg","backdrop_path":"/nsfVr4QbbunUrHINN9N7JdVAMTf.jpg","vote_count":15636,"vote_average":7.624,"popularity":22.0203,"release_date":"1999-10-30","genre_ids":[16,35,10751],"media_type":"movie"},{"id":10193,"title":"История игрушек 3: Большой побег","poster_path":"/2IWIk34c9fMv7xJQ5ur4Z3O1Hh9.jpg","backdrop_path":"/wE5JGzujfvDPMIfFjJyrhXFjZLc.jpg","vote_count":16500,"vote_average":7.819,"popularity":16.0015,"release_date":"2010-06-16","genre_ids":[16,10751,35],"media_type":"movie"},{"id":301528,"title":"История игрушек 4","poster_path":"/flLgw8DJKbjSblWnZvTvvYL2pRr.jpg","backdrop_path":"/q62bpQ67qaXY0u6b2wFEnQYIbPd.jpg","vote_count":11196,"vote_average":7.459,"popularity":17.1015,"release_date":"2019-06-19","genre_ids":[10751,35,16,12],"media_type":"movie"},{"id":585,"title":"Корпорация монстров","poster_path":"/pPKeBydksLVIyJSNYnVDLV23kSJ.jpg","backdrop_path":"/c7VbRPlev1bRfKvTxr98erw5T7B.jpg","vote_count":20590,"vote_average":7.86,"popularity":24.5354,"release_date":"2001-11-01","genre_ids":[16,35,10751,14],"media_type":"movie"},{"id":62211,"title":"Университет монстров","poster_path":"/5G0b7u8m7nDY0bRd9v1RbDNJdL6.jpg","backdrop_path":"/mIpCxBWNz6SHCQBe2K2PFr5MB7f.jpg","vote_count":11704,"vote_average":7.06,"popularity":11.5737,"release_date":"2013-06-19","genre_ids":[16,10751,35,14],"media_type":"movie"},{"id":8587,"title":"Король Лев","poster_path":"/4pnTGyQqccNYmjmr8aAS8lvDvBy.jpg","backdrop_path":"/wXsQvli6tWqja51pYxXNG1LFIGV.jpg","vote_count":20483,"vote_average":8.2,"popularity":28.9565,"release_date":"1994-06-15","genre_ids":[16,10751,18],"media_type":"movie"},{"id":9732,"title":"Король Лев 2: Гордость Симбы","poster_path":"/1Q0juLckjyydMglTpsokxL3lafF.jpg","backdrop_path":"/vyOFlV1afDHb9MMwJVyON4qXbvC.jpg","vote_count":4814,"vote_average":6.938,"popularity":10.6675,"release_date":"1998-10-24","genre_ids":[12,16,18,10751,10749],"media_type":"movie"},{"id":49051,"title":"Хоббит: Нежданное путешествие","poster_path":"/zTnup9V8UJEG4jWULQQpyKB6Tq0.jpg","backdrop_path":"/xyXmtuvsoM5J3yNad0nvcetpBdY.jpg","vote_count":20411,"vote_average":7.39,"popularity":33.2954,"release_date":"2012-12-12","genre_ids":[12,14,28],"media_type":"movie"},{"id":57158,"title":"Хоббит: Пустошь Смауга","poster_path":"/ccbf6gnYwB2tMaU9EAgxCi88NEe.jpg","backdrop_path":"/5ZYxL6k4ZHrEmrFvmY4HZVzerxG.jpg","vote_count":14874,"vote_average":7.58,"popularity":17.048,"release_date":"2013-12-11","genre_ids":[14,12,28],"media_type":"movie"},{"id":122917,"title":"Хоббит: Битва пяти воинств","poster_path":"/19fnHQ9g3Sy87rHKtw3wqhkBGOh.jpg","backdrop_path":"/3UbaCMmqOd7mca4Y5DOzY2ZVTyX.jpg","vote_count":16050,"vote_average":7.3,"popularity":25.0042,"release_date":"2014-12-10","genre_ids":[28,12,14],"media_type":"movie"},{"id":808,"title":"Шрек","poster_path":"/oQh2HpAXRIr2ZCSmYuH8NIMRxyP.jpg","backdrop_path":"/2Biv1mSzaaxWOqvcnDZn4GcYEAb.jpg","vote_count":19656,"vote_average":7.782,"popularity":27.0142,"release_date":"2001-05-18","genre_ids":[16,35,14,12,10751],"media_type":"movie"},{"id":809,"title":"Шрек 2","poster_path":"/vALSn7rJEuX742gWKcmCVLquw5J.jpg","backdrop_path":"/b33E34IywGC4NWYY3G1ck7uehNF.jpg","vote_count":14017,"vote_average":7.334,"popularity":17.5211,"release_date":"2004-05-19","genre_ids":[16,35,10751,14,10749],"media_type":"movie"},{"id":810,"title":"Шрэк Третий","poster_path":"/o2uojIx8bgL7Bxs4PGXbKStMz2o.jpg","backdrop_path":"/wvXxKpFGXvQJRB0nvvfURhRD3C0.jpg","vote_count":10163,"vote_average":6.316,"popularity":14.8521,"release_date":"2007-05-17","genre_ids":[14,12,16,35,10751],"media_type":"movie"},{"id":10192,"title":"Шрэк навсегда","poster_path":"/6n740zxR80xTNCHK3Uo3Mzj5CED.jpg","backdrop_path":"/uzzTystB8lL0mRDII5Sfs5HxgkI.jpg","vote_count":8254,"vote_average":6.416,"popularity":14.9118,"release_date":"2010-05-16","genre_ids":[35,12,14,16,10751],"media_type":"movie"},{"id":9806,"title":"Суперсемейка","poster_path":"/nVJGGWCs8CQ41G4fzJoTttfCgpQ.jpg","backdrop_path":"/lxwzY9vNwjDgxWKt3zZ6zcU6rEJ.jpg","vote_count":19597,"vote_average":7.73,"popularity":17.3244,"release_date":"2004-10-27","genre_ids":[28,12,16,10751],"media_type":"movie"},{"id":260513,"title":"Суперсемейка 2","poster_path":"/vwer36JvbZxeZ6ZRBvzrsUm6tYt.jpg","backdrop_path":"/mabuNsGJgRuCTuGqjFkWe1xdu19.jpg","vote_count":14126,"vote_average":7.45,"popularity":13.1519,"release_date":"2018-06-14","genre_ids":[28,12,16,10751],"media_type":"movie"},{"id":2062,"title":"Рататуй","poster_path":"/ojJnDAWLy656Lx9ksj6nP7ubQjq.jpg","backdrop_path":"/zeoaHdXRDd5IoUiMVsNhwTZm78B.jpg","vote_count":19284,"vote_average":7.9,"popularity":24.6451,"release_date":"2007-06-28","genre_ids":[16,35,10751,14],"media_type":"movie"},{"id":269149,"title":"Зверополис","poster_path":"/5qcww3ZqlpCqPrUessuFkdwsDL2.jpg","backdrop_path":"/9tOkjBEiiGcaClgJFtwocStZvIT.jpg","vote_count":18804,"vote_average":7.765,"popularity":25.0279,"release_date":"2016-02-11","genre_ids":[16,12,10751,35],"media_type":"movie"},{"id":1084242,"title":"Зверополис 2","poster_path":"/j29hoRvpGshWDaOBVIogkRpi6JS.jpg","backdrop_path":"/lgotja3xMoJZbynwHfcQcJAEMWH.jpg","vote_count":3729,"vote_average":7.7,"popularity":32.5949,"release_date":"2025-11-26","genre_ids":[12,16,35,9648,10751],"media_type":"movie"},{"id":109445,"title":"Холодное сердце","poster_path":"/5LYjyQT4IP7oM5ibawHXyDzT2Pp.jpg","backdrop_path":"/rj58WQ9ImI0mYDptXdM7euX1Wjt.jpg","vote_count":18130,"vote_average":7.25,"popularity":24.7504,"release_date":"2013-11-20","genre_ids":[16,10751,12,14],"media_type":"movie"},{"id":330457,"title":"Холодное сердце 2","poster_path":"/4NIQcsmtyBOoJKI3c1Rg5sFFaUj.jpg","backdrop_path":"/AoSZyb37ljMAxw0RdeQEBHKtgcc.jpg","vote_count":10602,"vote_average":7.217,"popularity":20.5274,"release_date":"2019-11-20","genre_ids":[10751,16,12,35,14],"media_type":"movie"},{"id":118,"title":"Чарли и шоколадная фабрика","poster_path":"/3HyLn6UaWJRY26njQ8CHubo7Aiy.jpg","backdrop_path":"/atoIgfAk2Ig2HFJLD0VUnjiPWEz.jpg","vote_count":16625,"vote_average":7.037,"popularity":17.6815,"release_date":"2005-07-13","genre_ids":[12,35,10751,14],"media_type":"movie"},{"id":321612,"title":"Красавица и чудовище","poster_path":"/bETMkjKVKXgXn591UZ9pFqAKQ6z.jpg","backdrop_path":"/uU1Mt4JWhDvl4vKb3AfxNsorkoM.jpg","vote_count":16357,"vote_average":7,"popularity":16.8293,"release_date":"2017-03-16","genre_ids":[10751,14,10749],"media_type":"movie"},{"id":920,"title":"Тачки","poster_path":"/wnnv9vLO4jBhXF1Vw2Ss8uhjJPC.jpg","backdrop_path":"/sd4xN5xi8tKRPrJOWwNiZEile7f.jpg","vote_count":15782,"vote_average":7.066,"popularity":15.6884,"release_date":"2006-06-08","genre_ids":[16,12,35,10751],"media_type":"movie"},{"id":49013,"title":"Тачки 2","poster_path":"/80uLnj9HHLBWEvGAc4MKM0HWb5z.jpg","backdrop_path":"/robYRZk9LxJTwD7GlZCginji5k.jpg","vote_count":8874,"vote_average":6.202,"popularity":17.4429,"release_date":"2011-06-11","genre_ids":[16,10751,12,35],"media_type":"movie"},{"id":260514,"title":"Тачки 3","poster_path":"/st2lgtUpbZThfy1sgtAvFPvkWeO.jpg","backdrop_path":"/wvBO5vBrFQtQpJPWx83JYuysr4f.jpg","vote_count":6717,"vote_average":6.865,"popularity":13.6574,"release_date":"2017-06-15","genre_ids":[16,18,10751,12,35],"media_type":"movie"},{"id":10191,"title":"Как приручить дракона","poster_path":"/cMUmeDM2QRlSOAK9onB8PhXtdZJ.jpg","backdrop_path":"/59vDC1BuEQvti24OMr0ZvtAK6R1.jpg","vote_count":14977,"vote_average":7.867,"popularity":21.0004,"release_date":"2010-03-18","genre_ids":[14,12,16,10751],"media_type":"movie"},{"id":82702,"title":"Как приручить дракона 2","poster_path":"/1o0MBGNfvL0doZR7kWJdqVBXs7r.jpg","backdrop_path":"/8AAuJtCzaibYkbE0QVHc8EBsELB.jpg","vote_count":10838,"vote_average":7.684,"popularity":19.4458,"release_date":"2014-06-05","genre_ids":[14,28,12,16,10751],"media_type":"movie"},{"id":166428,"title":"Как приручить дракона 3","poster_path":"/AdIhqttutOdkKUttw8ofld870Dx.jpg","backdrop_path":"/h3KN24PrOheHVYs9ypuOIdFBEpX.jpg","vote_count":7399,"vote_average":7.747,"popularity":16.0827,"release_date":"2019-01-03","genre_ids":[16,10751,12],"media_type":"movie"},{"id":8844,"title":"Джуманджи","poster_path":"/s5jCx2gd29X8JyFqjCsdQVJhIj2.jpg","backdrop_path":"/qSxeCfWUUyht9hZgaaYmtPtTkw2.jpg","vote_count":11753,"vote_average":7.25,"popularity":4.2186,"release_date":"1995-12-15","genre_ids":[12,14,10751],"media_type":"movie"},{"id":353486,"title":"Джуманджи: Зов Джунглей","poster_path":"/8x54Dct05F1mIGKmmswasHFVumt.jpg","backdrop_path":"/zZKmEmRDc7ZjFucPm2UGNgDRlDc.jpg","vote_count":14977,"vote_average":6.823,"popularity":12.6353,"release_date":"2017-12-20","genre_ids":[12,35,14],"media_type":"movie"},{"id":512200,"title":"Джуманджи: Новый уровень","poster_path":"/eEjh9ljWHGLg8jrvgzNJxRrqQVK.jpg","backdrop_path":"/qgch2rFskIxDMgwrD5lWTaB4nBl.jpg","vote_count":9751,"vote_average":6.862,"popularity":17.2261,"release_date":"2019-12-04","genre_ids":[12,35,14],"media_type":"movie"},{"id":425,"title":"Ледниковый период","poster_path":"/8aIfrY4k8TpchETMMblRZpBgPKo.jpg","backdrop_path":"/tyVAGH1vw9JDgxPyTUQPn91nIYc.jpg","vote_count":14871,"vote_average":7.4,"popularity":19.9251,"release_date":"2002-03-14","genre_ids":[16,35,10751,12],"media_type":"movie"},{"id":950,"title":"Ледниковый период 2: Глобальное потепление","poster_path":"/fWYoDDMEV107ue6QWUc10RbEF0R.jpg","backdrop_path":"/o1jr0UqVjxIZ1JnFzuVLN4ulWey.jpg","vote_count":10708,"vote_average":6.732,"popularity":14.8044,"release_date":"2006-03-29","genre_ids":[16,10751,35,12],"media_type":"movie"},{"id":8355,"title":"Ледниковый период 3: Эра динозавров","poster_path":"/d9mrt80EbMSaWoaZ6Ytfmuq7cJv.jpg","backdrop_path":"/6Ybbh8TrO8bkEfQXDedekLwVDfA.jpg","vote_count":9215,"vote_average":6.783,"popularity":18.0622,"release_date":"2009-06-26","genre_ids":[16,35,10751,12],"media_type":"movie"},{"id":57800,"title":"Ледниковый период 4: Континентальный дрейф","poster_path":"/bZRHz4bV5WHVlpLjmYbrkOAQhyT.jpg","backdrop_path":"/scLQDnf1m2AqEEQSjAEdMRD6K9I.jpg","vote_count":8403,"vote_average":6.396,"popularity":16.0425,"release_date":"2012-06-27","genre_ids":[16,35,12,10751],"media_type":"movie"},{"id":278154,"title":"Ледниковый период 5: Столкновение неизбежно","poster_path":"/5NIR6w6xQqivhZFqoPczm6oR9qJ.jpg","backdrop_path":"/rBEH34dgPMy1WuqZ0AFXR2ThmNo.jpg","vote_count":5059,"vote_average":6.119,"popularity":14.0073,"release_date":"2016-06-23","genre_ids":[12,16,10751,35,878],"media_type":"movie"},{"id":277834,"title":"Моана","poster_path":"/drbVlDdeqRLoxylGpym4dECh5ai.jpg","backdrop_path":"/qLVNZFHYUR6Li64He67SWl6BHQe.jpg","vote_count":14211,"vote_average":7.565,"popularity":4.6521,"release_date":"2016-10-13","genre_ids":[12,35,10751,16],"media_type":"movie"},{"id":1241982,"title":"Моана 2","poster_path":"/wrg0C7sw1T1ogXvS8P4kiawY9xv.jpg","backdrop_path":"/vYqt6kb4lcF8wwqsMMaULkP9OEn.jpg","vote_count":3386,"vote_average":7,"popularity":17.5708,"release_date":"2024-11-21","genre_ids":[12,16,35,10751,14],"media_type":"movie"},{"id":9502,"title":"Кунг-фу Панда","poster_path":"/dWteA8uhU6SWyawy5f4l7BnYQCm.jpg","backdrop_path":"/qdthf9WrRDSaIkGVQGhhJ9pz1hn.jpg","vote_count":13245,"vote_average":7.347,"popularity":17.9897,"release_date":"2008-06-04","genre_ids":[28,16,35,10751],"media_type":"movie"},{"id":49444,"title":"Кунг-фу Панда 2","poster_path":"/cJj5uI2WrSKn1u7gfPAddeESAy4.jpg","backdrop_path":"/iBUIS2duNa9aDfLgRr8thsUPRs0.jpg","vote_count":8326,"vote_average":7.094,"popularity":12.7454,"release_date":"2011-05-25","genre_ids":[16,10751,35,28],"media_type":"movie"},{"id":140300,"title":"Кунг-фу Панда 3","poster_path":"/usLvCu3kF40Im3yutgqUAweXwjo.jpg","backdrop_path":"/s3FiHTdpQVpqIqdBxLLiy40wGut.jpg","vote_count":6921,"vote_average":6.943,"popularity":10.8808,"release_date":"2016-01-23","genre_ids":[16,28,12,35,10751],"media_type":"movie"},{"id":1011985,"title":"Кунг-фу Панда 4","poster_path":"/7RK9GHFArnQusZERwYwIaMZwRll.jpg","backdrop_path":"/3ffPx9jqg0yj9y1KWeagT7D20CB.jpg","vote_count":3772,"vote_average":6.974,"popularity":14.4958,"release_date":"2024-03-02","genre_ids":[16,35,12,28,10751],"media_type":"movie"},{"id":38757,"title":"Рапунцель: Запутанная история","poster_path":"/i6hhWWRMglTJR2Oi5xsN0JV6tNq.jpg","backdrop_path":"/cWczNud8Y8i8ab0Z4bxos4myWYO.jpg","vote_count":12924,"vote_average":7.617,"popularity":19.3291,"release_date":"2010-11-24","genre_ids":[16,10751,12],"media_type":"movie"},{"id":812,"title":"Аладдин","poster_path":"/92GjkHUHMn9HIZqihuradZNZNLb.jpg","backdrop_path":"/nenJjvfe2Eq8uBMXFJnWj5mw4bi.jpg","vote_count":12441,"vote_average":7.658,"popularity":14.5808,"release_date":"1992-11-25","genre_ids":[16,10751,12,14,10749],"media_type":"movie"},{"id":15969,"title":"Возвращение Джафара","poster_path":"/yW8wI3SnjmuqsFHVFQepKL1e9T.jpg","backdrop_path":"/mOOJm3tamy9iHg2mOEA77CM6ufZ.jpg","vote_count":3515,"vote_average":6.229,"popularity":6.8235,"release_date":"1994-12-15","genre_ids":[10751,12,16,10749],"media_type":"movie"},{"id":420817,"title":"Аладдин","poster_path":"/t7D1Q4qQ4LjlaUXUqB7ny3xdIAy.jpg","backdrop_path":"/rVqY0Bo4Npf6EIONUROxjYAJfmD.jpg","vote_count":10944,"vote_average":7.073,"popularity":11.2844,"release_date":"2019-05-22","genre_ids":[12,14,10749,10751],"media_type":"movie"},{"id":93456,"title":"Гадкий я 2","poster_path":"/onACDW8RBbHhhuLCasaeK0sLKT0.jpg","backdrop_path":"/uD267eSiACfWLxp47t3gYymOQRj.jpg","vote_count":12408,"vote_average":6.951,"popularity":20.2809,"release_date":"2013-06-26","genre_ids":[16,35,10751,878],"media_type":"movie"},{"id":324852,"title":"Гадкий я 3","poster_path":"/wlSfRcfo2mkHwegiXCoeiQnQ874.jpg","backdrop_path":"/ftRkFtAGuHngHnLiOxktq0aCVMF.jpg","vote_count":7902,"vote_average":6.466,"popularity":10.2336,"release_date":"2017-06-15","genre_ids":[28,16,35,10751,12],"media_type":"movie"},{"id":519182,"title":"Гадкий я 4","poster_path":"/tHqeQqruCLFA0CO7gzyyHoZlZgo.jpg","backdrop_path":"/twsxsfao6ZOVvT8LfudH603MMi6.jpg","vote_count":3473,"vote_average":6.95,"popularity":15.52,"release_date":"2024-06-20","genre_ids":[16,35,28,878,10751],"media_type":"movie"},{"id":211672,"title":"Миньоны","poster_path":"/l2RkNtUBhIYDqRUzTx71fzH2O3g.jpg","backdrop_path":"/wKrxeY6lbu7KFBsWVcMH6M8avwr.jpg","vote_count":11459,"vote_average":6.429,"popularity":8.4714,"release_date":"2015-06-17","genre_ids":[10751,16,12,35],"media_type":"movie"},{"id":953,"title":"Мадагаскар","poster_path":"/vwPFZT7tS8b9zDSN0PdvOzeGlfW.jpg","backdrop_path":"/tPaurpIUskVji5vwV0dhy9pq4Vs.jpg","vote_count":12205,"vote_average":6.935,"popularity":16.1759,"release_date":"2005-05-25","genre_ids":[12,16,35,10751],"media_type":"movie"},{"id":10527,"title":"Мадагаскар 2","poster_path":"/rfwloSBRAZCrWwsJcXd1iveI59n.jpg","backdrop_path":"/3yXLkSTrVhG66MIAr3X6C4gjccw.jpg","vote_count":7730,"vote_average":6.54,"popularity":12.9608,"release_date":"2008-10-30","genre_ids":[12,16,35,10751],"media_type":"movie"},{"id":80321,"title":"Мадагаскар 3","poster_path":"/aOKn2A1Ve0rKd6u8nTS1kXYSR65.jpg","backdrop_path":"/uDR9UjSuykTL8g3N3bh3siZ4n3C.jpg","vote_count":6842,"vote_average":6.656,"popularity":11.7875,"release_date":"2012-06-06","genre_ids":[16,10751,35,12],"media_type":"movie"},{"id":270946,"title":"Пингвины Мадагаскара","poster_path":"/uovMwhOMMF31sO9TxGvqjIGvdm8.jpg","backdrop_path":"/msnknPOg9dx86b0YozXOFP8PgBI.jpg","vote_count":4676,"vote_average":6.6,"popularity":13.127,"release_date":"2014-11-22","genre_ids":[10751,16,12,35],"media_type":"movie"},{"id":411,"title":"Хроники Нарнии: Лев, Колдунья и Волшебный Шкаф","poster_path":"/2XVYzz5n5UzAKfkvekP72SgpJ3B.jpg","backdrop_path":"/tuDhEdza074bA497bO9WFEPs6O6.jpg","vote_count":11970,"vote_average":7.145,"popularity":24.1923,"release_date":"2005-12-07","genre_ids":[12,10751,14],"media_type":"movie"},{"id":2454,"title":"Хроники Нарнии: Принц Каспиан","poster_path":"/n43CryBQ330tXklFURAjh7iwtn1.jpg","backdrop_path":"/9pBv1BOSloAUgAkF0meJWdnbV4Q.jpg","vote_count":7033,"vote_average":6.64,"popularity":8.5317,"release_date":"2008-05-15","genre_ids":[12,10751,14],"media_type":"movie"},{"id":10140,"title":"Хроники Нарнии: Покоритель Зари","poster_path":"/u3dV7HsWEEYNcjZVJ4JJdhBLsSE.jpg","backdrop_path":"/oc3be3waruLd0PB9h4bomN7Le3v.jpg","vote_count":6102,"vote_average":6.444,"popularity":10.2204,"release_date":"2010-12-02","genre_ids":[12,10751,14],"media_type":"movie"},{"id":10020,"title":"Красавица и Чудовище","poster_path":"/A9AtXMWX0V4IZ2ygBi9Cr85tQD1.jpg","backdrop_path":"/fW4ZCoEZRBqLAJGFQ2g5AdAfPQR.jpg","vote_count":11081,"vote_average":7.726,"popularity":20.6015,"release_date":"1991-10-22","genre_ids":[10749,10751,16,14],"media_type":"movie"},{"id":568124,"title":"Энканто","poster_path":"/B4Ed3yS78GaQIbJAFWmdKPbcT4.jpg","backdrop_path":"/3G1Q5xF40HkUBJXxt2DQgQzKTp5.jpg","vote_count":10524,"vote_average":7.561,"popularity":14.9656,"release_date":"2021-11-24","genre_ids":[16,35,10751,14],"media_type":"movie"},{"id":76492,"title":"Монстры на каникулах","poster_path":"/zhKxTKFotN2WJKapbGYePqHPmlU.jpg","backdrop_path":"/5rARlA8beRAVXPYzSaF2NoS8Ry5.jpg","vote_count":9524,"vote_average":6.975,"popularity":14.9496,"release_date":"2012-09-20","genre_ids":[16,35,10751,14],"media_type":"movie"},{"id":159824,"title":"Монстры на каникулах 2","poster_path":"/75lGCEnBRD26y2fZq45k4tgwWTQ.jpg","backdrop_path":"/mfnkxXWuh2Br097Qteq8ieqKfev.jpg","vote_count":6366,"vote_average":6.768,"popularity":9.3066,"release_date":"2015-09-21","genre_ids":[16,35,10751,14],"media_type":"movie"},{"id":400155,"title":"Монстры на каникулах 3: Море зовёт","poster_path":"/p4on3LYdFXgMefXLpUlIyNoEb4P.jpg","backdrop_path":"/gvUYIHWzq7r3KuzAaKvly2h0SjM.jpg","vote_count":4892,"vote_average":6.842,"popularity":12.7708,"release_date":"2018-06-28","genre_ids":[16,35,10751,14],"media_type":"movie"},{"id":508943,"title":"Лука","poster_path":"/z5LGHPbf8s5KtFqTykaOMraSPZj.jpg","backdrop_path":"/620hnMVLu6RSZW6a5rwO8gqpt0t.jpg","vote_count":9266,"vote_average":7.765,"popularity":11.3678,"release_date":"2021-06-17","genre_ids":[16,10751,14,18,35],"media_type":"movie"},{"id":328111,"title":"Тайная жизнь домашних животных 1","poster_path":"/qmfuTRM3vQkXty85zqY7xfdQQjQ.jpg","backdrop_path":"/c1Ywtvlqls6tPBZ3BqbPtBwHyng.jpg","vote_count":8765,"vote_average":6.329,"popularity":6.3216,"release_date":"2016-06-18","genre_ids":[16,35,10751,12],"media_type":"movie"},{"id":412117,"title":"Тайная жизнь домашних животных 2","poster_path":"/8k4heBxuvX8ec2B7vAuhe2L9DaW.jpg","backdrop_path":"/zDIievPXqjfjLogXFqnnopU0OkK.jpg","vote_count":3477,"vote_average":6.945,"popularity":9.3952,"release_date":"2019-05-24","genre_ids":[16,35,10751,12],"media_type":"movie"},{"id":11224,"title":"Золушка","poster_path":"/143EQbsPUU2gyf5Oy4ReMuAqzPI.jpg","backdrop_path":"/puJKgNcWaGgMk5VHanSSomUTpmw.jpg","vote_count":7377,"vote_average":7.058,"popularity":14.7906,"release_date":"1950-02-22","genre_ids":[10751,14,16,10749],"media_type":"movie"},{"id":433,"title":"Мэри Поппинс","poster_path":"/pqSzkzy5ok3iq7en9NZipZHPsWI.jpg","backdrop_path":"/nMXLizoHhVTeh3GjFyUOfNx3b7i.jpg","vote_count":5189,"vote_average":7.548,"popularity":11.4054,"release_date":"1964-12-17","genre_ids":[35,10751,14],"media_type":"movie"},{"id":400650,"title":"Мэри Поппинс возвращается","poster_path":"/uUm76WfwQXWhHH2T2ZGLa03tVsZ.jpg","backdrop_path":"/oGzToOBTRdXVOrHj8r0VgK3d2sU.jpg","vote_count":3569,"vote_average":6.507,"popularity":11.4487,"release_date":"2018-12-13","genre_ids":[14,10751,35],"media_type":"movie"},{"id":10830,"title":"Матильда","poster_path":"/l1pT8FGpQNe0Ma2pDHkrBnY9k1J.jpg","backdrop_path":"/t3HVA7XdVnQneMjI5hYjEhXmHY3.jpg","vote_count":5050,"vote_average":7.196,"popularity":9.809,"release_date":"1996-08-02","genre_ids":[35,10751,14],"media_type":"movie"},{"id":116149,"title":"Приключения Паддингтона","poster_path":"/xZEDpdOpLnohrIe6dQ87jTZLTCq.jpg","backdrop_path":"/kfofK4GzJsJZhCShqZY438c8Y4Y.jpg","vote_count":4471,"vote_average":7.128,"popularity":9.4472,"release_date":"2014-11-23","genre_ids":[35,12,10751],"media_type":"movie"},{"id":41513,"title":"Смурфики","poster_path":"/2Fqo8sDLfNYv8ofqAXCo8AZYoSo.jpg","backdrop_path":"/iYLimHUF0C0R61v1ofg79SUIja9.jpg","vote_count":4142,"vote_average":5.753,"popularity":8.1003,"release_date":"2011-07-29","genre_ids":[16,10751,12,35,14],"media_type":"movie"}]};
var winterCache = {};
var winterInflight = {};

// Зеркала TMDB на случай сервера без ctx.tmdbGet — тот же apiproxy.json,
// откуда их читает сервер (services/api-proxy.js) и kinopoisk-collections
var APIPROXY_URL = 'https://cash94.github.io/apiproxy.json';
var DEFAULT_TMDB_KEY = '064ea5b59beec7eccb3fe99059d58a50';
var DEFAULT_TMDB_MIRRORS = [
    { api: 'http://tsapi.torrstream.online', key: DEFAULT_TMDB_KEY },
    { api: 'http://nmapi.duckdns.org', key: DEFAULT_TMDB_KEY }
];
var mirrorList = null;
var serverTmdbGet = null;

// { ts, catalog: [...], home: [...] }
var cache = null;
var inflight = null;
var timers = [];
var destroyed = false;

// ==================== УТИЛИТЫ ====================

function later(fn, ms) {
    if (destroyed) return;
    var t = setTimeout(function () {
        var i = timers.indexOf(t);
        if (i !== -1) timers.splice(i, 1);
        if (!destroyed) fn();
    }, ms);
    timers.push(t);
}

function fetchJson(url) {
    return new Promise(function (resolve, reject) {
        var done = false;
        var timer = setTimeout(function () {
            if (done) return;
            done = true;
            reject(new Error('timeout'));
        }, FETCH_TIMEOUT_MS);
        fetch(url).then(function (res) {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (!res.ok) return reject(new Error('HTTP ' + res.status));
            res.json().then(resolve, reject);
        }, function (err) {
            if (done) return;
            done = true;
            clearTimeout(timer);
            reject(err);
        });
    });
}

/** Прогон списка с ограничением параллельности; сбой элемента → null */
function mapLimit(list, limit, worker) {
    return new Promise(function (resolve) {
        var results = new Array(list.length);
        var next = 0, active = 0, finished = 0;
        if (!list.length) return resolve(results);
        function launch() {
            while (active < limit && next < list.length) {
                (function (i) {
                    active++;
                    next++;
                    Promise.resolve()
                        .then(function () { return worker(list[i], i); })
                        .then(function (v) { results[i] = v; }, function () { results[i] = null; })
                        .then(function () {
                            active--;
                            finished++;
                            if (finished === list.length) resolve(results);
                            else launch();
                        });
                })(next);
            }
        }
        launch();
    });
}

function inWarmupWindow() {
    var d = new Date();
    var md = d.getMonth() * 100 + d.getDate();
    return md >= WARMUP_FROM[0] * 100 + WARMUP_FROM[1] && md <= WARMUP_TO[0] * 100 + WARMUP_TO[1];
}

function inWinterWarmupWindow() {
    var d = new Date();
    var md = (d.getMonth() + 1) * 100 + d.getDate();
    return md >= 1201 || md <= 131;
}

// ==================== TMDB ====================

function tmdbJson(pathAndQuery) {
    if (serverTmdbGet) {
        return Promise.resolve(serverTmdbGet(pathAndQuery)).then(function (r) {
            if (!r || !r.ok) throw new Error('HTTP ' + (r ? r.status : '?'));
            return r.json();
        }).catch(function () {
            if (destroyed) throw new Error('модуль остановлен');
            return tmdbJsonOwn(pathAndQuery);
        });
    }
    return tmdbJsonOwn(pathAndQuery);
}

function getMirrors() {
    if (mirrorList) return Promise.resolve(mirrorList);
    return fetchJson(APIPROXY_URL + '?t=' + Date.now()).then(function (cfg) {
        var list = [];
        var raw = (cfg && Array.isArray(cfg.tmdb)) ? cfg.tmdb : [];
        for (var i = 0; i < raw.length; i++) {
            if (raw[i] && typeof raw[i].api === 'string' && raw[i].api) {
                list.push({ api: raw[i].api.replace(/\/+$/, ''), key: raw[i].key || DEFAULT_TMDB_KEY });
            }
        }
        mirrorList = list.length ? list : DEFAULT_TMDB_MIRRORS;
        return mirrorList;
    }, function () {
        mirrorList = DEFAULT_TMDB_MIRRORS;
        return mirrorList;
    });
}

function tmdbJsonOwn(pathAndQuery) {
    return getMirrors().then(function (mirrors) {
        function attempt(i) {
            var m = mirrors[i];
            var sep = pathAndQuery.indexOf('?') === -1 ? '?' : '&';
            return fetchJson(m.api + '/' + pathAndQuery + sep + 'api_key=' + encodeURIComponent(m.key))
                .catch(function (e) {
                    if (destroyed || i + 1 >= mirrors.length) throw e;
                    return attempt(i + 1);
                });
        }
        return attempt(0);
    });
}

function discoverPath(mediaType, minVotes, page, keyword) {
    return 'discover/' + mediaType + '?with_keywords=' + (keyword || TMDB_KEYWORD) +
        '&sort_by=popularity.desc&vote_count.gte=' + minVotes +
        '&language=ru-RU&page=' + page;
}

/** Все страницы discover одного типа: первая говорит, сколько их всего */
function fetchAllPages(mediaType, minVotes, keyword) {
    return tmdbJson(discoverPath(mediaType, minVotes, 1, keyword)).then(function (first) {
        var results = (first && Array.isArray(first.results)) ? first.results.slice() : [];
        var total = Math.min((first && first.total_pages) || 1, MAX_PAGES);
        var pages = [];
        for (var p = 2; p <= total; p++) pages.push(p);
        return mapLimit(pages, TMDB_CONCURRENCY, function (p) {
            return tmdbJson(discoverPath(mediaType, minVotes, p, keyword));
        }).then(function (rest) {
            for (var i = 0; i < rest.length; i++) {
                if (rest[i] && Array.isArray(rest[i].results)) {
                    results = results.concat(rest[i].results);
                }
            }
            for (var j = 0; j < results.length; j++) {
                if (results[j]) results[j]._media = mediaType;
            }
            return results;
        });
    });
}

// Логотип названия для баннера главной — выбор тот же, что у сервера
// (pickLogo в services/tmdb.js): русский, английский, без языка; PNG раньше SVG
var LOGO_LANGS = ['ru', 'en', null];

function pickLogo(logos) {
    if (!Array.isArray(logos) || !logos.length) return null;
    for (var li = 0; li < LOGO_LANGS.length; li++) {
        var lang = LOGO_LANGS[li];
        var list = logos.filter(function (l) { return l && l.file_path && (l.iso_639_1 || null) === lang; });
        if (!list.length) continue;
        list.sort(function (a, b) {
            var svgA = /\.svg$/i.test(a.file_path) ? 1 : 0;
            var svgB = /\.svg$/i.test(b.file_path) ? 1 : 0;
            if (svgA !== svgB) return svgA - svgB;
            return (b.vote_average || 0) - (a.vote_average || 0) || (b.width || 0) - (a.width || 0);
        });
        return { file_path: list[0].file_path, aspect_ratio: list[0].aspect_ratio || null, lang: lang || '' };
    }
    return null;
}

/** item.logo: объект или null. Сбой запроса — поля нет, телевизор спросит /api/tmdb/logo сам */
function attachLogo(item) {
    var path = (item.media_type === 'tv' ? 'tv/' : 'movie/') + item.id +
        '/images?include_image_language=ru,en,null';
    return tmdbJson(path).then(function (data) {
        item.logo = pickLogo(data && data.logos);
        return item;
    }, function () { return item; });
}

// ==================== ПРОЕКЦИИ ====================

// «2009-02-05» → «05.02.2009»: так дата лежит во всех каталогах парсера
function ruDate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
    return m ? m[3] + '.' + m[2] + '.' + m[1] : null;
}

// _media ставит discover (fetchAllPages), в зимних списках тип лежит в media_type.
// Без типа клиент не может записать просмотр в историю — сервер его требует
function mediaTypeOf(raw) {
    return (raw._media || raw.media_type) === 'tv' ? 'tv' : 'movie';
}

/** Элемент каталога — те же поля, что у /api/catalog/:name/items */
function toCatalogItem(raw, index) {
    return {
        num_index: index,
        id: raw.id,
        media_type: mediaTypeOf(raw),
        title: raw.title || raw.name || '',
        original_title: raw.original_title || raw.original_name || '',
        genre_ids: Array.isArray(raw.genre_ids) ? raw.genre_ids : [],
        vote_average: typeof raw.vote_average === 'number' ? raw.vote_average : null,
        vote_count: raw.vote_count || 0,
        release_date: ruDate(raw.release_date || raw.first_air_date),
        poster_path: 'http://image.tmdb.org/t/p/w342' + raw.poster_path,
        backdrop_path: raw.backdrop_path || null,
        overview: raw.overview || ''
    };
}

/** Карточка ряда главной — проекция /api/tmdb/collection */
function toHomeItem(raw) {
    return {
        id: raw.id,
        media_type: mediaTypeOf(raw),
        title: raw.title || raw.name || '',
        poster_path: raw.poster_path,
        vote_average: typeof raw.vote_average === 'number' ? raw.vote_average : null,
        release_date: raw.release_date || raw.first_air_date || null,
        backdrop_path: raw.backdrop_path || null,
        overview: raw.overview || '',
        genre_ids: Array.isArray(raw.genre_ids) ? raw.genre_ids.slice(0, 4) : []
    };
}

// ==================== СБОРКА ====================

/** Без постера карточка пустая; страницы discover на стыке могут повторяться */
function cleanList(list) {
    var seen = {};
    var out = [];
    for (var i = 0; i < list.length; i++) {
        var r = list[i];
        if (!r || !r.id || !r.poster_path || seen[r.id]) continue;
        seen[r.id] = true;
        out.push(r);
    }
    return out;
}

/** Фильмы подряд, и после каждых CATALOG_MOVIES_PER_TV — один сериал */
function interleave(movies, shows) {
    var out = [];
    var m = 0, t = 0;
    while (m < movies.length || t < shows.length) {
        for (var k = 0; k < CATALOG_MOVIES_PER_TV && m < movies.length; k++) out.push(movies[m++]);
        if (t < shows.length) out.push(shows[t++]);
    }
    return out;
}

function build(log) {
    if (inflight) return inflight;

    inflight = Promise.all([
        fetchAllPages('movie', CATALOG_MIN_VOTES_MOVIE),
        fetchAllPages('tv', CATALOG_MIN_VOTES_TV)
    ]).then(function (parts) {
        var movies = cleanList(parts[0]);
        var shows = cleanList(parts[1]);
        if (!movies.length && !shows.length) throw new Error('пустой ответ TMDB');

        var catalog = interleave(movies, shows).map(toCatalogItem);
        // На главной только фильмы: двадцать самых популярных из узнаваемых
        var homeRaw = movies.filter(function (r) { return (r.vote_count || 0) >= HOME_MIN_VOTES; })
            .slice(0, HOME_LIMIT);

        return mapLimit(homeRaw.map(toHomeItem), TMDB_CONCURRENCY, attachLogo).then(function (home) {
            cache = {
                ts: Date.now(),
                catalog: catalog,
                home: home.filter(Boolean)
            };
            log.log('Подборка собрана: каталог ' + catalog.length + ', главная ' + cache.home.length);
            return cache;
        });
    }).catch(function (e) {
        log.warn('Подборка не собралась: ' + e.message);
        // Протухший кэш лучше пустого
        if (cache) return cache;
        return { ts: 0, catalog: [], home: [] };
    }).then(function (res) {
        inflight = null;
        return res;
    });

    return inflight;
}

function getData(log) {
    if (cache && (Date.now() - cache.ts) < TTL_MS) return Promise.resolve(cache);
    return build(log);
}

function getWinterData(key, log) {
    var old = winterCache[key];
    if (old) return Promise.resolve(old);
    if (winterInflight[key]) return winterInflight[key];
    winterInflight[key] = Promise.resolve().then(function () {
        var movies = WINTER_ITEMS[key];
        var catalog = movies.map(toCatalogItem);
        var homeRaw = movies.slice(0, HOME_LIMIT);
        return mapLimit(homeRaw.map(toHomeItem), TMDB_CONCURRENCY, attachLogo).then(function (home) {
            var result = { ts: Date.now(), catalog: catalog, home: home.filter(Boolean) };
            winterCache[key] = result;
            log.log('Подборка «' + WINTER_COLLECTIONS[key].name + '»: ' + catalog.length + ' карточек');
            return result;
        });
    }).catch(function (e) {
        log.warn('Подборка «' + WINTER_COLLECTIONS[key].name + '» не собралась: ' + e.message);
        return winterCache[key] || { ts: 0, catalog: [], home: [] };
    }).then(function (result) {
        delete winterInflight[key];
        return result;
    });
    return winterInflight[key];
}

function registerWinterRoutes(app, key, log) {
    var cfg = WINTER_COLLECTIONS[key];
    var base = '/api/' + key;
    app.get(base + '/collection', function (req, res) {
        getWinterData(key, log).then(function (data) {
            res.json({ success: true, preset: key, name: cfg.name, items: data.home, age: 0 });
        });
    });
    app.get(base, function (req, res) {
        getWinterData(key, log).then(function (data) {
            res.json({ success: true, name: key, displayName: cfg.name,
                itemsCount: data.catalog.length, lastModified: data.ts,
                lastModifiedISO: data.ts ? new Date(data.ts).toISOString() : null });
        });
    });
    app.get(base + '/items', function (req, res) {
        var from = Math.max(0, parseInt(req.query.from, 10) || 0);
        var limit = Math.max(1, Math.min(1000, parseInt(req.query.limit, 10) || 50));
        getWinterData(key, log).then(function (data) {
            var slice = data.catalog.slice(from, from + limit);
            res.json({ success: true, items: slice, pagination: {
                from: from, limit: limit, returned: slice.length, total: data.catalog.length,
                hasMore: from + slice.length < data.catalog.length
            } });
        });
    });
    app.post(base + '/update', function (req, res) {
        delete winterCache[key];
        getWinterData(key, log).then(function (data) {
            res.json({ success: true, catalog: data.catalog.length, home: data.home.length });
        });
    });
}

// ==================== МОДУЛЬ ====================

module.exports = {
    name: 'halloween-collection',
    version: '1.2.1',

    init: function (app, ctx) {
        var log = ctx.log;
        destroyed = false;
        mirrorList = null;
        serverTmdbGet = typeof ctx.tmdbGet === 'function' ? ctx.tmdbGet : null;

        // Ряд главной (HOME_ROWS в public/js/home.js)
        app.get('/api/halloween/collection', function (req, res) {
            getData(log).then(function (data) {
                var out = { success: true, preset: 'halloween', name: 'Хэллоуин', items: data.home };
                // age — мс с последней сборки: главная отсчитывает свои сутки
                // от него; протухший кэш (сборка не удалась) — stale
                if (data.ts) {
                    out.age = Date.now() - data.ts;
                    if (out.age >= TTL_MS) out.stale = true;
                }
                res.json(out);
            });
        });

        // Метаданные категории каталога — как /api/rus
        app.get('/api/halloween', function (req, res) {
            getData(log).then(function (data) {
                res.json({
                    success: true,
                    name: 'halloween',
                    displayName: 'Хэллоуин',
                    itemsCount: data.catalog.length,
                    lastModified: data.ts,
                    lastModifiedISO: data.ts ? new Date(data.ts).toISOString() : null
                });
            });
        });

        // Элементы категории с пагинацией — формат /api/catalog/:name/items
        app.get('/api/halloween/items', function (req, res) {
            var from = Math.max(0, parseInt(req.query.from, 10) || 0);
            var limit = Math.max(1, Math.min(1000, parseInt(req.query.limit, 10) || 50));
            getData(log).then(function (data) {
                var slice = data.catalog.slice(from, from + limit);
                res.json({
                    success: true,
                    items: slice,
                    pagination: {
                        from: from,
                        limit: limit,
                        returned: slice.length,
                        total: data.catalog.length,
                        hasMore: from + slice.length < data.catalog.length
                    }
                });
            });
        });

        // Принудительная пересборка
        app.post('/api/halloween/update', function (req, res) {
            cache = null;
            build(log).then(function (data) {
                res.json({ success: true, catalog: data.catalog.length, home: data.home.length });
            });
        });

        for (var winterKey in WINTER_COLLECTIONS) {
            if (WINTER_COLLECTIONS.hasOwnProperty(winterKey)) registerWinterRoutes(app, winterKey, log);
        }

        if (inWarmupWindow()) {
            later(function () { getData(log); }, WARMUP_DELAY_MS);
        }
        if (inWinterWarmupWindow()) {
            later(function () {
                for (var key in WINTER_COLLECTIONS) {
                    if (WINTER_COLLECTIONS.hasOwnProperty(key)) getWinterData(key, log);
                }
            }, WARMUP_DELAY_MS);
        }

        ctx.onDestroy(function () {
            destroyed = true;
            for (var i = 0; i < timers.length; i++) clearTimeout(timers[i]);
            timers = [];
        });

        log.log('Подборка «Хэллоуин» зарегистрирована');
        return { ready: true };
    },

    destroy: function () {
        destroyed = true;
        serverTmdbGet = null;
        for (var i = 0; i < timers.length; i++) clearTimeout(timers[i]);
        timers = [];
        cache = null;
        inflight = null;
        winterCache = {};
        winterInflight = {};
        console.log('[halloween-collection] Уничтожение...');
    }
};

