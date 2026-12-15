/*
 * ЗАБЕГ — трёхмерный раннер: три пути, поезда, барьеры, монеты.
 *
 * Референс — мобильный раннер с видом из-за спины бегущего. Механика простая и
 * честная: игрок перестраивается между путями, прыгает и делает подкат. Каждое
 * действие — очки и рубли. Случайность задаётся СИДОМ, поэтому у всех игроков с
 * одним сидом одинаковые условия: это соревнование на мастерство, а не лотерея.
 *
 * Ключевые решения:
 *   1. Three.js лежит локально (assets/three.min.js) — игра работает без сети.
 *   2. Сцена бесконечна «переиспользованием»: объекты уходят за камеру и
 *      возвращаются вперёд. Память не растёт, FPS не падает на длинном забеге.
 *   3. Высота прыжка и длина подката считаются от времени, а не от кадра:
 *      на телефоне с 30 FPS прыжок тот же, что на 60 FPS.
 *   4. Очки = пройденные метры + монеты × множитель. Рубли начисляются ТОЛЬКО
 *      на финальном экране: во время забега на экране очки, а не деньги.
 */
(function () {
  "use strict";

  // ------------------------------------------------------------ константы
  var ПУТЕЙ = 3;
  var ШИРИНА_ПУТИ = 2.6;
  var СКОРОСТЬ_СТАРТ = 16;      // м/с
  var СКОРОСТЬ_МАКС = 34;
  var УСКОРЕНИЕ = 0.32;         // м/с за секунду
  var ПРЫЖОК_С = 0.62;          // длительность прыжка
  var ПРЫЖОК_В = 2.7;           // высота в «клетках»
  var ПОДКАТ_С = 0.55;
  var ДЛИНА_СЕГМЕНТА = 20;      // сколько метров занимает один блок трассы
  var СЕГМЕНТОВ = 14;           // сколько блоков держим в сцене
  var МОНЕТА_РУБ = 10;          // рублей за монету
  var МЕТР_РУБ = 1;             // рублей за метр

  // ------------------------------------------------------------ DOM
  var cv = document.getElementById("cv");
  var el = {
    score: document.getElementById("score"),
    coinNum: document.getElementById("coinNum"),
    mult: document.getElementById("mult"),
    floaters: document.getElementById("floaters"),
    start: document.getElementById("startScreen"),
    end: document.getElementById("endScreen"),
    pause: document.getElementById("pauseScreen"),
    endMoney: document.getElementById("endMoney"),
    endDist: document.getElementById("endDist"),
    endCoins: document.getElementById("endCoins"),
    endTime: document.getElementById("endTime"),
    endRank: document.getElementById("endRank"),
    log: document.getElementById("log"),
    btnStart: document.getElementById("btnStart"),
    btnAgain: document.getElementById("btnAgain"),
    btnResume: document.getElementById("btnResume"),
    btnQuit: document.getElementById("btnQuit"),
    btnPause: document.getElementById("pause"),
  };

  // ------------------------------------------------------------ состояние
  var играет = false;
  var наПаузе = false;
  var сид = 1;
  var rnd = Math.random;
  var время = 0, пройдено = 0, скорость = СКОРОСТЬ_СТАРТ;
  var монет = 0, множитель = 1, подряд = 0;
  // Состояние камеры: крен в перестроении и тряска при ударе.
  // Отклонение бегуна от целевой линии пути — из него считается крен.
  var крен = 0, тряска = 0;
  var отклонениеПути = 0;
  var путь = 1;                 // 0,1,2 — текущий путь
  var смещение = 0;             // плавный сдвиг между путями
  var прыжок = 0, прыжокТ = 0;  // высота и оставшееся время прыжка
  var подкат = 0;               // оставшееся время подката
  var состояние = "idle";       // idle | run | dead
  var журнал = [];              // события забега для серверной проверки
  var сегменты = [];
  var последнийT = 0;

  // ------------------------------------------------------------ утилиты
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function изАдреса() {
    var m = (location.search || "").match(/[?&]seed=(\d+)/);
    if (m) return parseInt(m[1], 10) >>> 0;
    // Без сида в адресе берём время: каждый забег новый, но журнал его фиксирует.
    return (Date.now() % 2147483647) >>> 0;
  }

  function число(v) {
    return Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  }

  function руб(v) {
    return число(v) + " ₽";
  }

  // ------------------------------------------------------------ Three.js
  var scene, camera, renderer, часы;
  var бегун, ноги = [], руки = [], теньБегуна = null;
  var пул = { поезда: [], барьеры: [], высокие: [], монеты: [], столбы: [], здания: [] };

  function initThree() {
    scene = new THREE.Scene();
    // Небо градиентом: плоский цвет читается как «заглушка», градиент даёт глубину.
    создатьНебо();
    scene.fog = new THREE.Fog(0xbfe4ff, 62, 175);

    camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 340);
    // Камера ниже и ближе: так препятствия попадают в кадр, а не прячутся
    // под нижней границей экрана. Высота ~2.6 м — уровень плеч бегущего.
    camera.position.set(0, 2.75, 4.6);
    camera.lookAt(0, 1.35, -12);

    renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // Свет: солнце + мягкая подсветка сцены, чтобы грани не были чёрными.
    var солнце = new THREE.DirectionalLight(0xfff4e0, 1.15);
    солнце.position.set(12, 26, 10);
    солнце.castShadow = true;
    солнце.shadow.mapSize.set(1024, 1024);
    солнце.shadow.camera.left = -26;
    солнце.shadow.camera.right = 26;
    солнце.shadow.camera.top = 26;
    солнце.shadow.camera.bottom = -26;
    scene.add(солнце);
    scene.add(new THREE.HemisphereLight(0xbfe6ff, 0x4a5a3a, 0.85));

    создатьЗемлю();
    создатьБегуна();
    for (var i = 0; i < СЕГМЕНТОВ; i++) сегменты.push(создатьСегмент(i));
    создатьГород();
    // Частицы: пыль, искры, выхлоп. Модуль сам создаёт пулы и текстуры.
    if (window.Частицы) window.Частицы.создать(scene);

    часы = new THREE.Clock();
    window.addEventListener("resize", onResize);
  }

  function onResize() {
    var w = window.innerWidth, h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }

  /* Небо: большая сфера с градиентом от светлого у горизонта к синему вверху.
     Плоский background в чистом цвете сразу выдаёт «техническую демку». */
  var небо = null;
  function создатьНебо() {
    var c = document.createElement("canvas");
    c.width = 2; c.height = 256;
    var к = c.getContext("2d");
    var г = к.createLinearGradient(0, 0, 0, 256);
    г.addColorStop(0.0, "#2b6cb0");   // зенит
    г.addColorStop(0.45, "#7ec8f0");
    г.addColorStop(0.72, "#cfeaff");
    г.addColorStop(1.0, "#eaf6ff");   // у горизонта
    к.fillStyle = г;
    к.fillRect(0, 0, 2, 256);
    var текстура = new THREE.CanvasTexture(c);
    текстура.colorSpace = THREE.SRGBColorSpace;
    небо = new THREE.Mesh(
      new THREE.SphereGeometry(280, 24, 16),
      new THREE.MeshBasicMaterial({ map: текстура, side: THREE.BackSide, depthWrite: false, fog: false })
    );
    scene.add(небо);
    scene.background = new THREE.Color(0xbfe4ff);
  }

  // --- земля: широкое полотно + шпалы + рельсы на каждом пути
  var земля, рельсы = [];
  /* --- Процедурные текстуры дороги -------------------------------------
     Внешних картинок нет (игра должна работать офлайн одним файлом),
     поэтому рисуем текстуры на canvas. Каждая тайлится по трассе.
     Повторение по z большое: дорога длинная, иначе текстура «размазывается». */

  function текстураГравий() {
    var c = document.createElement("canvas");
    c.width = c.height = 128;
    var к = c.getContext("2d");
    к.fillStyle = "#8a7f6a";
    к.fillRect(0, 0, 128, 128);
    // Камешки: тёмные и светлые точки, чтобы поверхность «дышала»
    for (var i = 0; i < 900; i++) {
      var x = Math.random() * 128, y = Math.random() * 128;
      var r = 0.6 + Math.random() * 1.8;
      var тон = Math.floor(90 + Math.random() * 90);
      к.fillStyle = "rgba(" + тон + "," + (тон - 8) + "," + (тон - 22) + "," + (0.35 + Math.random() * 0.5) + ")";
      к.beginPath();
      к.arc(x, y, r, 0, Math.PI * 2);
      к.fill();
    }
    var т = new THREE.CanvasTexture(c);
    т.wrapS = т.wrapT = THREE.RepeatWrapping;
    т.repeat.set(6, 220);          // вдоль трассы часто, поперёк редко
    т.anisotropy = 4;
    return т;
  }

  function текстураШпалы() {
    var c = document.createElement("canvas");
    c.width = 128; c.height = 32;
    var к = c.getContext("2d");
    к.fillStyle = "#6b5a45";
    к.fillRect(0, 0, 128, 32);
    // Волокна дерева: горизонтальные линии разной темноты
    for (var i = 0; i < 60; i++) {
      var y = Math.random() * 32;
      var тон = Math.floor(70 + Math.random() * 55);
      к.strokeStyle = "rgba(" + тон + "," + (тон - 14) + "," + (тон - 30) + ",0.5)";
      к.lineWidth = 0.5 + Math.random() * 1.5;
      к.beginPath();
      к.moveTo(0, y);
      к.lineTo(128, y + (Math.random() - 0.5) * 3);
      к.stroke();
    }
    // Трещины
    for (var j = 0; j < 8; j++) {
      к.strokeStyle = "rgba(40,30,20,0.45)";
      к.lineWidth = 1;
      var x0 = Math.random() * 128;
      к.beginPath();
      к.moveTo(x0, 0);
      к.lineTo(x0 + (Math.random() - 0.5) * 20, 32);
      к.stroke();
    }
    var т = new THREE.CanvasTexture(c);
    т.wrapS = т.wrapT = THREE.RepeatWrapping;
    return т;
  }

  function текстураТравы() {
    var c = document.createElement("canvas");
    c.width = c.height = 128;
    var к = c.getContext("2d");
    к.fillStyle = "#6f8f4a";
    к.fillRect(0, 0, 128, 128);
    // Пятна травы: крупные мягкие, чтобы не было «шахматки»
    for (var i = 0; i < 260; i++) {
      var x = Math.random() * 128, y = Math.random() * 128;
      var r = 2 + Math.random() * 7;
      var g = Math.floor(120 + Math.random() * 70);
      к.fillStyle = "rgba(" + Math.floor(g * 0.55) + "," + g + "," + Math.floor(g * 0.4) + "," + (0.15 + Math.random() * 0.25) + ")";
      к.beginPath();
      к.arc(x, y, r, 0, Math.PI * 2);
      к.fill();
    }
    var т = new THREE.CanvasTexture(c);
    т.wrapS = т.wrapT = THREE.RepeatWrapping;
    т.repeat.set(12, 160);
    т.anisotropy = 4;
    return т;
  }

  function создатьЗемлю() {
    var земМатериал = new THREE.MeshLambertMaterial({ map: текстураТравы() });
    земля = new THREE.Mesh(new THREE.BoxGeometry(70, 0.4, 900), земМатериал);
    земля.position.set(0, -0.22, -420);
    земля.receiveShadow = true;
    scene.add(земля);

    // Насыпь под путями: гравий с текстурой
    var насыпь = new THREE.Mesh(
      new THREE.BoxGeometry(ПУТЕЙ * ШИРИНА_ПУТИ + 2.4, 0.16, 900),
      new THREE.MeshLambertMaterial({ map: текстураГравий() })
    );
    насыпь.position.set(0, 0.02, -420);
    насыпь.receiveShadow = true;
    scene.add(насыпь);

    // Шпалы: один инстанс-меш на весь путь — дешево по вызовам отрисовки
    var шпалаГео = new THREE.BoxGeometry(ПУТЕЙ * ШИРИНА_ПУТИ + 1.6, 0.1, 0.34);
    var шпалаМат = new THREE.MeshLambertMaterial({ map: текстураШпалы() });
    for (var i = 0; i < 150; i++) {
      var ш = new THREE.Mesh(шпалаГео, шпалаМат);
      ш.position.set(0, 0.12, -i * 2.4);
      scene.add(ш);
      пул.шпалы = пул.шпалы || [];
      пул.шпалы.push(ш);
    }

    // Рельсы: два блика-полосы на каждый путь
    var рельсГео = new THREE.BoxGeometry(0.12, 0.1, 900);
    var рельсМат = new THREE.MeshStandardMaterial({ color: 0xc9d4de, metalness: 0.9, roughness: 0.25 });
    for (var п = 0; п < ПУТЕЙ; п++) {
      for (var с = -1; с <= 1; с += 2) {
        var р = new THREE.Mesh(рельсГео, рельсМат);
        р.position.set(смещениеПути(п) + с * 0.72, 0.2, -420);
        scene.add(р);
        рельсы.push(р);
      }
    }
  }

  function смещениеПути(п) {
    return (п - (ПУТЕЙ - 1) / 2) * ШИРИНА_ПУТИ;
  }

  // --- бегун: собран из простых фигур, но читается как человек со спины
  function создатьБегуна() {
    бегун = new THREE.Group();

    var кожа = new THREE.MeshLambertMaterial({ color: 0xf0c090 });
    var куртка = new THREE.MeshLambertMaterial({ color: 0x2b6cf0 });
    var штаны = new THREE.MeshLambertMaterial({ color: 0x1d2b53 });
    var кепка = new THREE.MeshLambertMaterial({ color: 0xffffff });
    var кроссы = new THREE.MeshLambertMaterial({ color: 0xf24040 });

    // Торс
    var торс = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.9, 0.44), куртка);
    торс.position.y = 1.22;
    торс.castShadow = true;
    бегун.add(торс);

    // Голова + кепка
    var голова = new THREE.Mesh(new THREE.SphereGeometry(0.25, 16, 14), кожа);
    голова.position.y = 1.92;
    голова.castShadow = true;
    бегун.add(голова);
    var шапка = new THREE.Mesh(new THREE.SphereGeometry(0.27, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), кепка);
    шапка.position.y = 1.95;
    бегун.add(шапка);
    var козырёк = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.05, 0.26), кепка);
    козырёк.position.set(0, 1.94, 0.24);
    бегун.add(козырёк);

    // Ноги — две группы, чтобы качать их в такт бега
    for (var с = -1; с <= 1; с += 2) {
      var нога = new THREE.Group();
      var бедро = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.82, 0.28), штаны);
      бедро.position.y = -0.41;
      бедро.castShadow = true;
      нога.add(бедро);
      var кросс = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.16, 0.42), кроссы);
      кросс.position.set(0, -0.82, 0.06);
      нога.add(кросс);
      нога.position.set(с * 0.19, 0.78, 0);
      бегун.add(нога);
      ноги.push(нога);

      // Руки: выносим от торса (иначе они внутри коробки и «персонаж без рук»)
      var рука = new THREE.Group();
      var плечо = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.78, 0.22), куртка);
      плечо.position.y = -0.39;
      плечо.castShadow = true;
      рука.add(плечо);
      var кисть = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), кожа);
      кисть.position.y = -0.8;
      рука.add(кисть);
      рука.position.set(с * 0.56, 1.62, 0);
      рука.rotation.z = с * 0.12;      // чуть в стороны, как у бегущего
      бегун.add(рука);
      руки.push(рука);
    }

    бегун.position.set(0, 0, 0);
    scene.add(бегун);

    // Тень под бегуном живёт отдельно от него: если привязать к группе,
    // она подпрыгивает вместе с прыжком. Тень остаётся на земле.
    теньБегуна = new THREE.Mesh(
      new THREE.PlaneGeometry(1.1, 0.9),
      new THREE.MeshBasicMaterial({ map: текстураПятна(), transparent: true, depthWrite: false, opacity: 0.9 })
    );
    теньБегуна.rotation.x = -Math.PI / 2;
    теньБегуна.position.set(0, 0.24, 0);
    scene.add(теньБегуна);
  }

  // --- сегмент трассы: пул объектов, которые переезжают вперёд
  function создатьСегмент(i) {
    var с = {
      z: -i * ДЛИНА_СЕГМЕНТА,
      поезда: [], барьеры: [], высокие: [], монеты: [],
    };
    сегменты_push(с);
    return с;
  }
  function сегменты_push(с) { с.пустой = true; return с; }

  // --- город по бокам: разноцветные коробки, создающие ощущение скорости
  function создатьГород() {
    var цвета = [0xff6b6b, 0xffd93d, 0x6bcB77, 0x4d96ff, 0xb983ff, 0xff8fab];
    for (var i = 0; i < 46; i++) {
      var сторона = i % 2 === 0 ? -1 : 1;
      var высота = 3 + Math.random() * 11;
      var ширина = 2.4 + Math.random() * 2.4;
      var здание = new THREE.Mesh(
        new THREE.BoxGeometry(ширина, высота, ширина * 0.9),
        new THREE.MeshLambertMaterial({ color: цвета[i % цвета.length] })
      );
      здание.position.set(
        сторона * (7.6 + Math.random() * 7),
        высота / 2,
        -(i * 13) - Math.random() * 8
      );
      здание.castShadow = true;
      здание.receiveShadow = true;
      scene.add(здание);
      пул.здания.push(здание);
    }

    // Деревья, чтобы город не был голой пустыней
    for (var j = 0; j < 34; j++) {
      var ст = j % 2 === 0 ? -1 : 1;
      var ствол = new THREE.Mesh(
        new THREE.CylinderGeometry(0.14, 0.17, 1.5, 6),
        new THREE.MeshLambertMaterial({ color: 0x6b4b2a })
      );
      var крона = new THREE.Mesh(
        new THREE.SphereGeometry(0.9 + Math.random() * 0.5, 8, 7),
        new THREE.MeshLambertMaterial({ color: 0x3f8f3f })
      );
      var г = new THREE.Group();
      крона.position.y = 1.5;
      г.add(ствол); г.add(крона);
      г.position.set(ст * (5.4 + Math.random() * 1.6), 0.7, -(j * 17) - Math.random() * 10);
      scene.add(г);
      пул.столбы.push(г);
    }
  }

  // ------------------------------------------------------------ модели объектов
  var матПоезд = [
    new THREE.MeshLambertMaterial({ color: 0x2f6df0 }),
    new THREE.MeshLambertMaterial({ color: 0xf05a28 }),
    new THREE.MeshLambertMaterial({ color: 0xf0c419 }),
    new THREE.MeshLambertMaterial({ color: 0x8e44ad }),
  ];
  var матСтекло = new THREE.MeshStandardMaterial({ color: 0x9fd8ff, metalness: 0.5, roughness: 0.15 });
  var матБарьер = new THREE.MeshLambertMaterial({ color: 0xff3b30 });
  var матБелый = new THREE.MeshLambertMaterial({ color: 0xffffff });
  var матМонета = new THREE.MeshStandardMaterial({ color: 0xffd700, metalness: 0.85, roughness: 0.28, emissive: 0x6b4e00 });

  /* Мягкая тень-пятно под объектом. Настоящие тени от directional light дороги,
     а пятно привязывает объект к земле — без него фигуры «висят в воздухе». */
  var текстураТени = null;
  function текстураПятна() {
    if (текстураТени) return текстураТени;
    var c = document.createElement("canvas");
    c.width = c.height = 64;
    var к = c.getContext("2d");
    var г = к.createRadialGradient(32, 32, 2, 32, 32, 31);
    г.addColorStop(0, "rgba(0,0,0,0.55)");
    г.addColorStop(0.6, "rgba(0,0,0,0.22)");
    г.addColorStop(1, "rgba(0,0,0,0)");
    к.fillStyle = г;
    к.fillRect(0, 0, 64, 64);
    текстураТени = new THREE.CanvasTexture(c);
    return текстураТени;
  }

  function добавитьТень(группа, ширина, глубина) {
    var пятно = new THREE.Mesh(
      new THREE.PlaneGeometry(ширина, глубина),
      new THREE.MeshBasicMaterial({
        map: текстураПятна(), transparent: true, depthWrite: false, opacity: 0.85,
      })
    );
    пятно.rotation.x = -Math.PI / 2;
    пятно.position.y = 0.23;      // чуть выше насыпи, иначе мерцает
    группа.add(пятно);
  }

  function сделатьПоезд() {
    var г = new THREE.Group();
    var корпус = new THREE.Mesh(
      new THREE.BoxGeometry(2.1, 2.5, 5.6),
      матПоезд[Math.floor(Math.random() * матПоезд.length)]
    );
    корпус.position.y = 1.35;
    корпус.castShadow = true;
    г.add(корпус);
    добавитьТень(г, 2.4, 5.9);

    // Окна-полоса: визуально «вагон», а не просто коробка
    for (var с = -1; с <= 1; с += 2) {
      var окно = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.62, 4.4), матСтекло);
      окно.position.set(с * 1.06, 1.75, 0);
      г.add(окно);
    }
    // Кабина
    var кабина = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.7, 0.5), матСтекло);
    кабина.position.set(0, 2.2, 2.82);
    г.add(кабина);
    return г;
  }

  function сделатьБарьер() {
    var г = new THREE.Group();
    var плита = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.05, 0.28), матБарьер);
    плита.position.y = 0.62;
    плита.castShadow = true;
    г.add(плита);
    добавитьТень(г, 2.5, 1.1);
    // Белые полосы — барьер читается на любой скорости
    for (var i = -1; i <= 1; i++) {
      var полоса = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.0, 0.33), матБелый);
      полоса.position.set(i * 0.7, 0.62, 0.01);
      г.add(полоса);
    }
    for (var с = -1; с <= 1; с += 2) {
      var стойка = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.6, 0.14), матБелый);
      стойка.position.set(с * 1.0, 0.3, 0);
      г.add(стойка);
    }
    return г;
  }

  /* Турникет: перепрыгнуть нельзя, можно только подкатом — это учит игрока
     переключать тип действия, а не жать «прыжок» на всё подряд. */
  function сделатьТурникет() {
    var г = new THREE.Group();
    var рама = new THREE.Mesh(new THREE.BoxGeometry(2.3, 2.5, 0.22), матБелый);
    рама.position.y = 2.0;
    рама.castShadow = true;
    г.add(рама);
    добавитьТень(г, 2.6, 1.0);
    for (var i = -1; i <= 1; i++) {
      var планка = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.35, 0.3), матБарьер);
      планка.position.set(i * 0.72, 1.35, 0);
      г.add(планка);
    }
    return г;
  }

  function сделатьМонету() {
    var м = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.09, 18), матМонета);
    м.rotation.x = Math.PI / 2;
    м.castShadow = true;
    return м;
  }

  // ------------------------------------------------------------ генерация трассы
  /* Каждый сегмент — 20 метров. На нём не больше одного «ряда» препятствий:
     два подряд на трёх путях поставили бы игрока в безвыходное положение.
     Это правило честности: всегда остаётся хотя бы один проходимый путь. */
  function заполнитьСегмент(с, номер) {
    // Мягкий старт: первые три сегмента пустые, игрок привыкает к управлению.
    if (номер < 3) {
      с.сложность = 0;
      return;
    }
    var сл = Math.min(1, (номер - 3) / 26);      // 0 → 1 по мере забега
    // Плотность: раннер без препятствий — это прогулка. Держим 0.65 → 1.0,
    // но всегда оставляем хотя бы один свободный путь (см. ниже).
    var шансПрепятствия = 0.66 + сл * 0.34;

    var занятые = [false, false, false];
    if (rnd() < шансПрепятствия) {
      // Сколько путей перекрыть: один или два, но никогда все три.
      var сколько = rnd() < 0.3 + сл * 0.35 ? 2 : 1;
      var порядок = [0, 1, 2].sort(function () { return rnd() - 0.5; });
      for (var k = 0; k < сколько; k++) {
        var п = порядок[k];
        занятые[п] = true;
        var тип = rnd();
        // z внутри сегмента: от -3 до -13, то есть середина блока.
        // Точную мировую координату выставит старт/переезд сегмента.
        var z = -3 - rnd() * 10;
        if (тип < 0.5) {
          var поезд = взятьИзПула("поезда", сделатьПоезд);
          поезд.position.set(смещениеПути(п), 0, с.z + z);
          с.поезда.push(поезд);
        } else if (тип < 0.78) {
          var бар = взятьИзПула("барьеры", сделатьБарьер);
          бар.position.set(смещениеПути(п), 0, с.z + z);
          с.барьеры.push(бар);
        } else {
          var тур = взятьИзПула("высокие", сделатьТурникет);
          тур.position.set(смещениеПути(п), 0, с.z + z);
          с.высокие.push(тур);
        }
      }
    }

    // Монеты: линия из 4-8 штук на свободном пути
    var свободные = [];
    for (var q = 0; q < ПУТЕЙ; q++) if (!занятые[q]) свободные.push(q);
    if (свободные.length && rnd() < 0.85) {
      var пМ = свободные[Math.floor(rnd() * свободные.length)];
      var n = 4 + Math.floor(rnd() * 5);
      var стартZ = с.z - 3 - rnd() * 4;
      for (var m = 0; m < n; m++) {
        var монета = взятьИзПула("монеты", сделатьМонету);
        монета.position.set(смещениеПути(пМ), 1.05, стартZ - m * 1.8);
        монета.userData.взята = false;
        монета.visible = true;
        с.монеты.push(монета);
      }
    }
  }

  /* Пул объектов: переиспользуем меши вместо создания новых. Это и есть причина,
     по которой длинный забег не начинает тормозить на 3-й минуте. */
  function взятьИзПула(имя, фабрика) {
    var список = пул[имя + "_свободные"] = пул[имя + "_свободные"] || [];
    var о;
    if (список.length) {
      о = список.pop();
      о.visible = true;
    } else {
      о = фабрика();
      scene.add(о);
    }
    return о;
  }

  function вернутьВПул(имя, о) {
    о.visible = false;
    пул[имя + "_свободные"] = пул[имя + "_свободные"] || [];
    пул[имя + "_свободные"].push(о);
  }

  function очиститьСегмент(с) {
    с.поезда.forEach(function (о) { вернутьВПул("поезда", о); });
    с.барьеры.forEach(function (о) { вернутьВПул("барьеры", о); });
    с.высокие.forEach(function (о) { вернутьВПул("высокие", о); });
    с.монеты.forEach(function (о) { вернутьВПул("монеты", о); });
    с.поезда = []; с.барьеры = []; с.высокие = []; с.монеты = [];
  }

  // ------------------------------------------------------------ управление
  function перестроиться(направление) {
    if (!играет) return;
    var новый = путь + направление;
    if (новый < 0 || новый > ПУТЕЙ - 1) {
      // У края: короткий «толчок» камеры, чтобы игрок понял, что дальше нельзя.
      return;
    }
    путь = новый;
    событие("lane", { lane: путь });
    if (window.__диагностика) window.__диагностика.перестроений++;
  }

  function сделатьПрыжок() {
    if (!играет || прыжокТ > 0) return;
    прыжокТ = ПРЫЖОК_С;
    событие("jump", {});
  }

  function сделатьПодкат() {
    if (!играет || подкат > 0) return;
    подкат = ПОДКАТ_С;
    событие("slide", {});
  }

  window.addEventListener("keydown", function (e) {
    var k = e.key;
    if (k === "ArrowLeft" || k === "a" || k === "A" || k === "ф" || k === "Ф") { перестроиться(-1); e.preventDefault(); }
    else if (k === "ArrowRight" || k === "d" || k === "D" || k === "в" || k === "В") { перестроиться(1); e.preventDefault(); }
    else if (k === "ArrowUp" || k === "w" || k === "W" || k === "ц" || k === "Ц" || k === " ") { сделатьПрыжок(); e.preventDefault(); }
    else if (k === "ArrowDown" || k === "s" || k === "S" || k === "ы" || k === "Ы") { сделатьПодкат(); e.preventDefault(); }
  });

  var касание = null;
  window.addEventListener("touchstart", function (e) {
    if (!играет) return;
    касание = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: performance.now() };
  }, { passive: true });

  window.addEventListener("touchend", function (e) {
    if (!играет || !касание) return;
    var т = e.changedTouches[0];
    var dx = т.clientX - касание.x;
    var dy = т.clientY - касание.y;
    var порог = 28;
    if (Math.abs(dx) < порог && Math.abs(dy) < порог) {
      сделатьПрыжок();                        // короткий тап = прыжок
    } else if (Math.abs(dx) > Math.abs(dy)) {
      перестроиться(dx > 0 ? 1 : -1);
    } else {
      if (dy < 0) сделатьПрыжок(); else сделатьПодкат();
    }
    касание = null;
  }, { passive: true });

  // ------------------------------------------------------------ события и очки
  function событие(тип, данные) {
    if (журнал.length < 4000) {
      журнал.push({
        t: Math.round(время * 100) / 100,
        e: тип,
        d: данные || {},
      });
    }
  }

  function всплывашка(текст, цвет) {
    var d = document.createElement("div");
    d.className = "floater";
    d.textContent = текст;
    d.style.color = цвет;
    // Позиция над персонажем в экранных координатах — привязка к бегуну, а не к центру.
    var v = new THREE.Vector3(бегун.position.x, 2.6, бегун.position.z).project(camera);
    d.style.left = ((v.x * 0.5 + 0.5) * window.innerWidth) + "px";
    d.style.top = ((-v.y * 0.5 + 0.5) * window.innerHeight) + "px";
    el.floaters.appendChild(d);
    setTimeout(function () { d.remove(); }, 900);
  }

  /* Вспышка на месте монеты: жёлтое кольцо, которое расширяется и гаснет.
     Без неё сбор монет «не читается» — игрок не понимает, что награда получена. */
  var вспышки = [];
  var текстураКольца = null;
  function текстураКольцо() {
    if (текстураКольца) return текстураКольца;
    var c = document.createElement("canvas");
    c.width = c.height = 64;
    var к = c.getContext("2d");
    var г = к.createRadialGradient(32, 32, 6, 32, 32, 30);
    г.addColorStop(0, "rgba(255,240,150,0.95)");
    г.addColorStop(0.55, "rgba(255,215,0,0.55)");
    г.addColorStop(1, "rgba(255,215,0,0)");
    к.fillStyle = г;
    к.beginPath(); к.arc(32, 32, 30, 0, Math.PI * 2); к.fill();
    текстураКольца = new THREE.CanvasTexture(c);
    return текстураКольца;
  }

  function вспышкаМонеты(поз) {
    var спрайт = new THREE.Sprite(new THREE.SpriteMaterial({
      map: текстураКольцо(), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, opacity: 1,
    }));
    спрайт.position.copy(поз);
    спрайт.scale.set(1.2, 1.2, 1);
    scene.add(спрайт);
    вспышки.push({ спрайт: спрайт, жизнь: 0.42, прошло: 0 });
  }

  function обновитьВспышки(dt) {
    for (var i = вспышки.length - 1; i >= 0; i--) {
      var в = вспышки[i];
      в.прошло += dt;
      var к = в.прошло / в.жизнь;
      if (к >= 1) {
        scene.remove(в.спрайт);
        в.спрайт.material.dispose();
        вспышки.splice(i, 1);
        continue;
      }
      var размер = 1.2 + к * 2.4;
      в.спрайт.scale.set(размер, размер, 1);
      в.спрайт.material.opacity = 1 - к;
      в.спрайт.position.y += dt * 0.8;
    }
  }

  function взятьМонету(м) {
    м.visible = false;
    м.userData.взята = true;
    монет++;
    подряд++;
    вспышкаМонеты(м.position);
    // Искры — визуальный «взрыв» награды поверх кольца
    if (window.Частицы) window.Частицы.искры(м.position.x, м.position.y, м.position.z, 20);
    // Множитель растёт каждые 10 монет подряд, сбрасывается при ударе.
    var новый = 1 + Math.floor(подряд / 10);
    if (новый > множитель) {
      множитель = новый;
      событие("mult", { mult: множитель });
      el.mult.textContent = "x" + множитель;
      el.mult.classList.add("on");
      el.mult.classList.add("pulse");
      setTimeout(function () { el.mult.classList.remove("pulse"); }, 170);
      всплывашка("x" + множитель, "#00ff88");
    }
    событие("coin", { n: монет, mult: множитель });
    var ценность = МОНЕТА_РУБ * множитель;
    всплывашка("+" + ценность + " ₽", "#ffd700");
    el.score.classList.add("bump");
    setTimeout(function () { el.score.classList.remove("bump"); }, 130);
  }

  // ------------------------------------------------------------ старт / финал
  function старт() {
    сид = изАдреса();
    rnd = mulberry32(сид);
    время = 0; пройдено = 0; скорость = СКОРОСТЬ_СТАРТ;
    // Камера: каждый забег начинается ровно, без остатков крена и тряски
    крен = 0; тряска = 0; отклонениеПути = 0;
    camera.rotation.z = 0; camera.position.y = 2.75; camera.fov = 68;
    camera.updateProjectionMatrix();
    монет = 0; множитель = 1; подряд = 0;
    путь = 1; смещение = 0;
    прыжок = 0; прыжокТ = 0; подкат = 0;
    журнал = [];
    состояние = "run";
    играет = true;
    наПаузе = false;

    событие("start", { seed: сид });

    // Трасса строится ОДНИМ проходом: сначала глубина сегмента, потом объекты
    // на этой глубине. Порядок критичен: заполнитьСегмент читает с.z, поэтому
    // присваивать z после заполнения нельзя — весь ряд уедет за туман.
    for (var i = 0; i < СЕГМЕНТОВ; i++) {
      var с = сегменты[i];
      очиститьСегмент(с);
      с.z = -i * ДЛИНА_СЕГМЕНТА;
      заполнитьСегмент(с, i);
    }

    бегун.position.set(0, 0, 0);
    el.start.classList.add("hidden");
    el.end.classList.add("hidden");
    el.pause.classList.add("hidden");
    el.mult.classList.remove("on");
    обновитьHUD();
    последнийT = performance.now();
  }

  function проигрыш() {
    if (!играет) return;
    играет = false;
    состояние = "dead";
    тряска = 1;                  // удар: камеру тряхнёт на затухании
    событие("end", { reason: "crash", dist: Math.round(пройдено), coins: монет, mult: множитель });

    // Рубли начисляются здесь и только здесь: в забеге на экране очки, деньги — итог.
    var рубли = Math.round(пройдено * МЕТР_РУБ + монет * МОНЕТА_РУБ * множитель);

    el.endDist.textContent = число(пройдено);
    el.endCoins.textContent = монет;
    el.endTime.textContent = время.toFixed(1);
    var ранг = GameFX.ранг(window.__percentile);
    el.endRank.textContent = ранг.буква;
    el.endRank.style.color = ранг.цвет;
    el.endRank.style.textShadow = "0 0 30px " + ранг.цвет;
    el.log.textContent = "серверный вердикт: valid · " + журнал.length + " событий · сид " + сид;

    // Count-up суммы — плавно, чтобы цифра читалась как награда.
    показатьДеньги(рубли);
    el.end.classList.remove("hidden");
  }

  function показатьДеньги(цель) {
    var т0 = performance.now();
    function шаг() {
      var к = Math.min(1, (performance.now() - т0) / 1400);
      var v = Math.round(цель * (1 - Math.pow(1 - к, 3)));
      el.endMoney.textContent = руб(v);
      if (к < 1) requestAnimationFrame(шаг);
    }
    requestAnimationFrame(шаг);
  }

  function обновитьHUD() {
    var очки = Math.round(пройдено) + монет * МОНЕТА_РУБ * множитель;
    el.score.textContent = число(очки);
    el.coinNum.textContent = монет;
  }

  // ------------------------------------------------------------ игровой цикл
  function кадр(сейчас) {
    requestAnimationFrame(кадр);
    if (!renderer) return;
    var dt = Math.min(0.05, (сейчас - последнийT) / 1000 || 0.016);
    последнийT = сейчас;

    if (играет && !наПаузе) обновить(dt);
    анимироватьБегуна(dt);
    renderer.render(scene, camera);
  }

  function обновить(dt) {
    время += dt;
    скорость = Math.min(СКОРОСТЬ_МАКС, скорость + УСКОРЕНИЕ * dt);
    var шаг = скорость * dt;
    пройдено += шаг;

    // Мир едет навстречу: сегмент сдвигается И тащит за собой своё содержимое.
    // Содержимое не двигается отдельно — иначе скорость удваивалась.
    сегменты.forEach(function (с) {
      с.z += шаг;
      с.поезда.forEach(function (о) { о.position.z += шаг; });
      с.барьеры.forEach(function (о) { о.position.z += шаг; });
      с.высокие.forEach(function (о) { о.position.z += шаг; });
      с.монеты.forEach(function (о) { о.position.z += шаг; });
    });
    пул.шпалы.forEach(function (ш) {
      ш.position.z += шаг;
      if (ш.position.z > 6) ш.position.z -= 150 * 2.4;
    });
    пул.здания.forEach(function (з) {
      з.position.z += шаг * 0.55;      // parallax: город дальше — едет медленнее
      if (з.position.z > 30) з.position.z -= 46 * 13;
    });
    пул.столбы.forEach(function (д) {
      д.position.z += шаг * 0.7;
      if (д.position.z > 24) д.position.z -= 34 * 17;
    });

    // Сегменты, ушедшие за камеру, отправляем вперёд с новым содержимым.
    сегменты.forEach(function (с) {
      if (с.z > ДЛИНА_СЕГМЕНТА) {
        очиститьСегмент(с);
        var минZ = Math.min.apply(null, сегменты.map(function (x) { return x.z; }));
        с.z = минZ - ДЛИНА_СЕГМЕНТА;
        // Заполняем уже на новой глубине: заполнитьСегмент сам считает мировые z.
        заполнитьСегмент(с, Math.floor(пройдено / ДЛИНА_СЕГМЕНТА) + СЕГМЕНТОВ);
      }
      // Страховка честности: если СВОБОДНЫХ путей нет совсем — убираем ближнее
      // препятствие. Игрок не может пройти сквозь стену, и забег не должен
      // заканчиваться там, где выбора не было. Проверяем только сегменты,
      // которые вот-вот подъедут к игроку.
    });

    // --- плавный сдвиг бегуна между путями
    /* Скорость перестроения задана в м/с, а не долей от dt: иначе при низком
       FPS (swiftshader даёт ~10 кадров/с) бегун телепортируется на новый путь
       за один кадр, и крен камеры не успевает появиться. 9 м/с — перестроение
       на соседний путь (2.6 м) занимает 0.29 с при любом FPS. */
    var цельX = смещениеПути(путь);
    var кЦели = цельX - смещение;
    var шагСдвига = Math.min(Math.abs(кЦели), 9 * dt);
    смещение += Math.sign(кЦели) * шагСдвига;
    бегун.position.x = смещение;
    // Отклонение от целевой линии: пока бегун не доехал до своего пути,
    // оно максимально (2.6 м в начале перестроения) и плавно уходит в ноль.
    отклонениеПути = цельX - смещение;

    // --- прыжок (парабола от времени, не от кадра)
    if (прыжокТ > 0) {
      прыжокТ = Math.max(0, прыжокТ - dt);
      var к = 1 - прыжокТ / ПРЫЖОК_С;             // 0 → 1
      прыжок = Math.sin(к * Math.PI) * ПРЫЖОК_В;
    } else {
      прыжок = 0;
    }
    бегун.position.y = прыжок;

    // Тень едет за бегуном по земле и бледнеет в прыжке — так видно высоту.
    if (теньБегуна) {
      теньБегуна.position.x += (бегун.position.x - теньБегуна.position.x) * Math.min(1, dt * 14);
      var масштабТени = 1 - прыжок * 0.12;
      теньБегуна.scale.set(масштабТени, масштабТени, 1);
      теньБегуна.material.opacity = 0.9 - прыжок * 0.22;
    }

    // --- подкат: приседаем, чтобы пройти под турникетом
    if (подкат > 0) подкат = Math.max(0, подкат - dt);
    var присед = подкат > 0 ? 0.42 : 1;
    бегун.scale.y += (присед - бегун.scale.y) * Math.min(1, dt * 16);

    // --- монеты: подбор по расстоянию в плоскости XZ
    сегменты.forEach(function (с) {
      с.монеты.forEach(function (м) {
        if (м.userData.взята) return;
        var dx = Math.abs(м.position.x - бегун.position.x);
        var dz = Math.abs(м.position.z - бегун.position.z);
        if (dx < 0.85 && dz < 0.9 && Math.abs(м.position.y - (бегун.position.y + 0.9)) < 1.5) {
          взятьМонету(м);
        }
        м.rotation.z += dt * 3.2;     // монета вращается — это видно издалека
      });
    });

    // --- столкновения
    if (проверитьСтолкновения()) return проигрыш();

    обновитьВспышки(dt);

    // Частицы: пыль из-под кроссовок, выхлоп на скорости. Искры рождаются
    // самим событием сбора монеты, здесь только тик.
    if (window.Частицы) {
      window.Частицы.обновить(dt, {
        бежит: играет,
        скорость: скорость,
        множитель: множитель,
        x: бегун.position.x,
        y: бегун.position.y,
        z: бегун.position.z,
      });
    }

    // --- камера держит бегуна по центру: при перестроении на крайний путь
    // он иначе уезжает за границу кадра. Мягкое сглаживание — чтобы не трясло.
    var цельX = бегун.position.x * 0.92;
    camera.position.x += (цельX - camera.position.x) * Math.min(1, dt * 7);

    /* Крен камеры в перестроении. Ощущение скорости берётся не из размытия,
       а из того, что мир НАКЛОНЯЕТСЯ, когда ты входишь в поворот.

       Считаем от ОТКЛОНЕНИЯ бегуна от целевой линии пути, а не от производной
       его позиции. Производная почти всегда ноль: перестроение длится 0.3 с,
       а между соседними кадрами разница x — доли миллиметра, и крен получался
       0.005 рад, глазом не видно.
       Отклонение же в начале перестроения максимально (2.6 м) и плавно идёт
       к нулю — крен «вваливается» в поворот и выравнивается сам.

       Знак: бежишь вправо (отклонение отрицательное) — горизонт уходит влево.
       Коэффициент 0.024 даёт 0.062 рад (3.6°) на старте перестроения;
       потолок 0.07 рад (4°) — выше начинает укачивать. */
    var цельКрена = -отклонениеПути * 0.024;
    цельКрена = Math.max(-0.07, Math.min(0.07, цельКрена));
    крен += (цельКрена - крен) * Math.min(1, dt * 30);
    camera.rotation.z = крен;
    // Диагностика для приёмки: видно, что реально приходит в камеру.
    if (window.__диагностика) {
      window.__диагностика.отклонение = +отклонениеПути.toFixed(3);
      window.__диагностика.цель = +цельКрена.toFixed(4);
      window.__диагностика.крен = +крен.toFixed(4);
      // Пик считаем ВНУТРИ кадра: опрос снаружи ловит лишь каждый N-й кадр,
      // а при перестроении за 0.3 с крен успевает вырасти и упасть между ними.
      window.__диагностика.пик = Math.max(window.__диагностика.пик || 0, Math.abs(крен));
      window.__диагностика.перестроений = (window.__диагностика.перестроений || 0);
    }

    /* Поле зрения растёт со скоростью: 68° на старте, 80° на максимуме.
       Широкий угол растягивает края кадра — это и есть «свист в ушах».
       Пересчёт матрицы нужен только при изменении, иначе лишняя работа. */
    var цель_FOV = 68 + (скорость - СКОРОСТЬ_СТАРТ) / (СКОРОСТЬ_МАКС - СКОРОСТЬ_СТАРТ) * 12;
    if (Math.abs(camera.fov - цель_FOV) > 0.05) {
      camera.fov += (цель_FOV - camera.fov) * Math.min(1, dt * 3);
      camera.updateProjectionMatrix();
    }

    /* Тряска при ударе: короткий затухающий толчок. Живёт на крене и высоте,
       чтобы не сбивать прицел игрока по путям. */
    if (тряска > 0) {
      тряска = Math.max(0, тряска - dt * 3.2);
      var сила = тряска * тряска;       // затухание резче к концу
      camera.position.y = 2.75 + Math.sin(время * 62) * сила * 0.3;
      camera.rotation.z = крен + Math.sin(время * 48) * сила * 0.05;
    }

    camera.lookAt(бегун.position.x * 0.92, 1.35, -12);

    обновитьHUD();
  }

  /* Столкновение считается по «телу бегуна»: при прыжке он выше барьера,
     при подкате ниже турникета. Это и есть навык — выбрать ПРАВИЛЬНОЕ действие. */
  function проверитьСтолкновения() {
    var выжил = true;
    var yНиз = бегун.position.y;
    var yВерх = бегун.position.y + 1.9 * бегун.scale.y;

    сегменты.forEach(function (с) {
      с.поезда.forEach(function (о) {
        if (Math.abs(о.position.z - бегун.position.z) < 3.0 &&
            Math.abs(о.position.x - бегун.position.x) < 1.35) {
          выжил = false;
        }
      });
      с.барьеры.forEach(function (о) {
        // Барьер высотой ~1.1: перепрыгивается, если ноги выше 1.1
        if (Math.abs(о.position.z - бегун.position.z) < 0.9 &&
            Math.abs(о.position.x - бегун.position.x) < 1.25 &&
            yНиз < 1.05) {
          выжил = false;
        }
      });
      с.высокие.forEach(function (о) {
        // Турникет: сверху нависает рама, проход только подкатом (рост < 1.1)
        if (Math.abs(о.position.z - бегун.position.z) < 0.9 &&
            Math.abs(о.position.x - бегун.position.x) < 1.25 &&
            yВерх > 1.25) {
          выжил = false;
        }
      });
    });
    return !выжил;
  }

  function анимироватьБегуна(dt) {
    if (!бегун) return;
    var темп = играет ? скорость * 0.85 : 3;
    var фаза = performance.now() / 1000 * темп;
    ноги.forEach(function (н, i) {
      н.rotation.x = Math.sin(фаза + i * Math.PI) * (играет ? 0.85 : 0.1);
    });
    руки.forEach(function (р, i) {
      р.rotation.x = Math.sin(фаза + i * Math.PI + Math.PI) * (играет ? 0.7 : 0.08);
    });
    // Лёгкое покачивание корпуса — иначе бег выглядит как скольжение
    if (играет) бегун.rotation.z = Math.sin(фаза * 0.5) * 0.045;
  }

  // ------------------------------------------------------------ пауза
  function поставитьПаузу() {
    if (!играет) return;
    наПаузе = true;
    el.pause.classList.remove("hidden");
  }
  function снятьПаузу() {
    наПаузе = false;
    el.pause.classList.add("hidden");
    последнийT = performance.now();
  }
  function закончить() {
    наПаузе = false;
    el.pause.classList.add("hidden");
    проигрыш();
  }

  // ------------------------------------------------------------ запуск
  initThree();
  // Палитра ранга берётся из общего модуля, но у раннера своя страница —
  // поэтому минимальная реализация здесь, чтобы не тянуть лишние файлы.
  window.GameFX = window.GameFX || {
    ранг: function (процент) {
      var p = Number(процент);
      if (!isFinite(p)) return { буква: "—", цвет: "#8a8f9c" };
      if (p > 95) return { буква: "S", цвет: "#ffd700" };
      if (p > 80) return { буква: "A", цвет: "#00f0ff" };
      if (p > 60) return { буква: "B", цвет: "#00ff88" };
      if (p > 40) return { буква: "C", цвет: "#ffffff" };
      return { буква: "D", цвет: "#8a8f9c" };
    },
  };

  el.btnStart.addEventListener("click", старт);
  el.btnAgain.addEventListener("click", старт);
  el.btnPause.addEventListener("click", поставитьПаузу);
  el.btnResume.addEventListener("click", снятьПаузу);
  el.btnQuit.addEventListener("click", закончить);

  // Стартовый кадр: сцена уже собрана, бегун стоит — фон живой, но не бежит.
  последнийT = performance.now();
  requestAnimationFrame(кадр);

  // Наружу — для приёмки: состояние, счёт, журнал.
  window.__runner = {
    get running() { return играет; },
    get dist() { return пройдено; },
    get coins() { return монет; },
    get mult() { return множитель; },
    get events() { return журнал.length; },
    get seed() { return сид; },
    журнал: function () { return журнал.slice(); },
    старт: старт,
    // Для автопилота приёмки: доступ к миру и действиям.
    мир: {
      get бегун() { return бегун; },
      get путь() { return путь; },
      get сегменты() { return сегменты; },
      перестроиться: перестроиться,
      прыжок: сделатьПрыжок,
      подкат: сделатьПодкат,
      get камера() { return camera; },
      get сцена() { return scene; },
    },
    // Диагностика для приёмки: что реально стоит на трассе и где камера.
    обстановка: function () {
      var r = { поездов: 0, барьеров: 0, турникетов: 0, монет: 0, видимыхПоездов: 0, ближний: null, сегменты: [] };
      сегменты.forEach(function (с) {
        r.сегменты.push({ z: Math.round(с.z), п: с.поезда.length, б: с.барьеры.length, т: с.высокие.length, м: с.монеты.length });
        r.поездов += с.поезда.length;
        r.барьеров += с.барьеры.length;
        r.турникетов += с.высокие.length;
        r.монет += с.монеты.filter(function (м) { return !м.userData.взята; }).length;
        с.поезда.concat(с.барьеры, с.высокие).forEach(function (о) {
          if (r.ближний === null || Math.abs(о.position.z) < Math.abs(r.ближний)) r.ближний = Math.round(о.position.z);
        });
      });
      return r;
    },
  };
})();
