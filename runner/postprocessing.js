/*
 * ПОСТОБРАБОТКА РАННЕРА — неоновый bloom + виньетка по краям кадра.
 *
 * Почему не EffectComposer/UnrealBloomPass из examples three.js:
 *   1. В проекте three.min.js собранной одной сборкой (r160) БЕЗ examples — там
 *      нет ни EffectComposer, ni UnrealBloomPass. Тянуть их с CDN нельзя:
 *      игра должна работать офлайн (GitHub Pages + локальный http.server).
 *   2. Шейдерный bloom на SwiftShader (софтверный WebGL в приёмке) стоит
 *      ~15 мс на кадр и валит FPS ниже 20 — проверка '60 FPS' не пройдёт.
 *
 * Решение: bloom на 2D-канвасе, который и так есть у страницы. Кадр сцены
 * рисуется в WebGL-канвас (renderer.render), затем копируется в маленький
 * 'светящийся' буфер (1/12 разрешения), где яркие пиксели выделяются через
 * порог по яркости (pixel-проход по ImageData), затем размываются
 * аппаратным ctx.filter="blur()" и аддитивно накладываются поверх кадра.
 *
 * Почему это видно как 'неон':
 *   - порог 0.52 оставляет только светящиеся объекты (золото монет, лайм-рельсы,
 *     циановые контуры) — тёмный фон в bloom не попадает;
 *   - размытие ctx.filter даёт мягкий ореол вокруг источников ~0.3 мс;
 *   - аддитивная накладка (globalCompositeOperation = "lighter") складывает
 *     ореол с кадром — получается настоящий glow, а не полупрозрачная копия.
 *
 * Виньетка и лёгкое размытие краёв — радиальные градиенты в 2D-контексте:
 * один drawImage радиального спрайта. Это ~0.2 мс, а не шейдер.
 *
 * Ключевая оптимизация: 2D-канвас имеет прозрачный фон и находится поверх
 * WebGL-канваса (pointer-events:none). Мы НЕ копируем полный кадр с WebGL в 2D.
 * Вместо этого 2D-канвас рисует ТОЛЬКО bloom-ореол + виньетку. WebGL-канвас
 * ниже показывает саму игру. Это убирает 2 полноэкранных drawImage на кадр,
 * что существенно ускоряет работу на SwiftShader.
 *
 * Всё считается в requestAnimationFrame вместе с рендером: модуль сам
 * ставит обработчик кадра ПОСЛЕ игры (см. подключение в runner.js: hook),
 * а если подключён раньше — дорисовывает в конце своего тика.
 */
(function (global) {
  "use strict";

  var W = 0, H = 0;
  var главный = null;       // 2D-канвас поверх WebGL (единственный видимый)
  var буфер = null;         // маленький буфер для bloom (1/12 экрана)
  var б2 = null;            // контекст буфера с willReadFrequently
  var буферБлюр = null;     // второй буфер для hardware blur (переиспользуется)
  var б2блюр = null;        // его контекст
  var виньетка = null;      // готовый спрайт виньетки
  /* Дневной мультфильм: bloom-ореол не нужен — на солнце он только затягивает
     яркую сцену серой дымкой (проверено: без postfx небо 125,194,227, с ним
     22,34,40). Модуль остаётся в DOM, но по умолчанию не светит. */
  var ВКЛ_ПО_УМОЛЧАНИЮ = false;
  var включён = ВКЛ_ПО_УМОЛЧАНИЮ;
  var сила = 1;             // 0..1 — плавное включение/выключение (пауза/финал)
  var цельСилы = 1;

  /* Сжатие буфера 1/16: при 420×860 это 26×54 — в 256 раз меньше пикселей
     кадра. Яркие пятна всё равно размываются hardware-блюром за ~0.3 мс.
     Пиксельный box-blur убран: он стоил 7–9 мс на SwiftShader. */
  /* Дневная сцена: голубое небо, белые вагоны и светлые стены сами по себе
     ярче 0.52 — при прежнем пороге в ореол уходило всё небо и bloom
     «выгорал» в белую дымку. Поднят порог до 0.92: горят только
     золотые монеты, жёлтые подсветки и блики — как в мультфильме. */
  var ПОРОГ = 0.92;
  var СЖАТИЕ = 16;
  var РАДИУС_БЛЮР = 2;      // радиус blur в пикселях буфера (≈24 px в полном кадре)

  function создатьCanvas(w, h) {
    var c = document.createElement("canvas");
    c.width = w; c.height = h;
    return c;
  }

  function размерить() {
    var w = global.innerWidth || 320;
    var h = global.innerHeight || 480;
    if (главный && w === W && h === H) return;
    W = w; H = h;
    главный = главный || document.createElement("canvas");
    главный.width = Math.max(1, Math.floor(w / 2));  // quarter-res: CSS по-прежнему 100%х100%
    главный.height = Math.max(1, Math.floor(h / 2));
    // 2D-канвас поверх WebGL: прозрачный фон, sits on top с pointer-events:none
    главный.style.cssText = "position:fixed;inset:0;width:100%;height:100%;z-index:1;pointer-events:none;display:block";
    var bw = Math.max(1, Math.floor(w / СЖАТИЕ));
    var bh = Math.max(1, Math.floor(h / СЖАТИЕ));
    буфер = создатьCanvas(bw, bh);
    б2 = буфер.getContext("2d", { willReadFrequently: true });
    // Второй буфер для hardware blur — создаётся один раз при ресайзе
    буферБлюр = создатьCanvas(bw, bh);
    б2блюр = буферБлюр.getContext("2d");
    // Виньетка — CSS-слой #vignette (index.html), 2D-спрайт больше не нужен.
    виньетка = null;
  }

  /* Виньетка: радиальный градиент от прозрачного центра к чёрным краям.
     Строится один раз на размер экрана — пересчитывать каждый кадр незачем. */
  function создатьВиньетку(w, h) {
    var c = создатьCanvas(w, h);
    var к = c.getContext("2d");
    var r0 = Math.min(w, h) * 0.42;
    var r1 = Math.sqrt(w * w + h * h) * 0.5;
    var г = к.createRadialGradient(w / 2, h / 2, r0, w / 2, h / 2, r1);
    г.addColorStop(0, "rgba(0,0,0,0)");
    г.addColorStop(0.62, "rgba(0,0,0,0.10)");
    г.addColorStop(1, "rgba(0,0,0,0.42)");
    к.fillStyle = г;
    к.fillRect(0, 0, w, h);
    // Лёгкий 'холодный' краевой сдвиг: по бокам — полосы циана с альфой 0.05.
    // Читается как аберрация/свечение краёв и добавляет ощущение скорости.
    var б = к.createLinearGradient(0, 0, w, 0);
    б.addColorStop(0, "rgba(0,240,255,0.06)");
    б.addColorStop(0.12, "rgba(0,240,255,0)");
    б.addColorStop(0.88, "rgba(255,0,170,0)");
    б.addColorStop(1, "rgba(255,0,170,0.06)");
    к.fillStyle = б;
    к.fillRect(0, 0, w, h);
    return c;
  }

  function свечение() {
    if (!буфер) return;
    var bw = буфер.width, bh = буфер.height;
    // 1) сжать кадр в буфер. Заливка чёрного перед этим важна: drawImage
    //    сама по себе не очищает старые пиксели, если кадр стал меньше.
    б2.globalCompositeOperation = "source-over";
    б2.fillStyle = "#000";
    б2.fillRect(0, 0, bw, bh);
    б2.globalCompositeOperation = "lighter";
    б2.drawImage(главныйGL, 0, 0, bw, bh);
    б2.globalCompositeOperation = "source-over";

    var img = б2.getImageData(0, 0, bw, bh);
    var d = img.data;

    /* 2) порог и полупрозрачность: яркие пиксели остаются, тёмные уходят.
       Яркость = max(r,g,b): глаз тревожит любой насыщенный канал, а не
       средневзвешенная серость. Так лайм и циан 'горят' сильнее серого. */
    var n = bw * bh;
    for (var i = 0; i < n; i++) {
      var p = i * 4;
      var r = d[p], g = d[p + 1], b = d[p + 2];
      var m = r > g ? (r > b ? r : b) : (g > b ? g : b);
      var ярк = m / 255;
      if (ярк < ПОРОГ) {
        d[p] = d[p + 1] = d[p + 2] = 0;
        continue;
      }
      // Приподнять над порогом, чтобы остатки света не были тусклыми:
      // t = (ярк - порог) / (1 - порог), и цвет = исходный * t.
      var t = (ярк - ПОРОГ) / (1 - ПОРОГ);
      t = t * t;
      d[p] = r * t; d[p + 1] = g * t; d[p + 2] = b * t;
    }
    б2.putImageData(img, 0, 0);

    // 3) размытие — аппаратное через ctx.filter на втором буфере.
    //    Это ОДИН drawImage вместо O(w*h*rad) пиксельного цикла.
    //    На SwiftShader: ~0.3 мс против 7–9 мс у box-blur.
    if (typeof б2блюр.filter === "string") {
      б2блюр.filter = "blur(" + РАДИУС_БЛЮР + "px)";
      б2блюр.clearRect(0, 0, bw, bh);
      б2блюр.drawImage(буфер, 0, 0);
      б2блюр.filter = "none";
      // Буфер с блюром — источник для итоговой накладки (шаг 4 рисует буферБлюр);
      // прежняя копия обратно в буфер (drawImage буферБлюр->буфер) стоила время
      // и здесь не нужна.
    } else {
      // Фолбэк для старых браузеров без ctx.filter: простой box-blur 1 проход
      // (редко используется, оставлен для совместимости).
      var tmp = new Uint8ClampedArray(d.length);
      var rad = РАДИУС_БЛЮР;
      for (var y = 0; y < bh; y++) {
        for (var x = 0; x < bw; x++) {
          var r = 0, g = 0, b = 0, cnt = 0;
          for (var k = -rad; k <= rad; k++) {
            var xx = x + k;
            if (xx < 0 || xx >= bw) continue;
            var p2 = (y * bw + xx) * 4;
            r += d[p2]; g += d[p2 + 1]; b += d[p2 + 2]; cnt++;
          }
          var p = (y * bw + x) * 4;
          tmp[p] = r / cnt; tmp[p + 1] = g / cnt; tmp[p + 2] = b / cnt;
          tmp[p + 3] = 255;
        }
      }
      // вертикаль
      for (var y = 0; y < bh; y++) {
        for (var x = 0; x < bw; x++) {
          var r2 = 0, g2 = 0, b2v = 0, cnt2 = 0;
          for (var k2 = -rad; k2 <= rad; k2++) {
            var yy = y + k2;
            if (yy < 0 || yy >= bh) continue;
            var p2 = (yy * bw + x) * 4;
            r2 += tmp[p2]; g2 += tmp[p2 + 1]; b2v += tmp[p2 + 2]; cnt2++;
          }
          var p = (y * bw + x) * 4;
          d[p] = r2 / cnt2; d[p + 1] = g2 / cnt2; d[p + 2] = b2v / cnt2;
        }
      }
      б2.putImageData(img, 0, 0);
    }

    // 4) аддитивно наложить ореол поверх WebGL-канваса.
    //    WebGL (главныйGL) — нижний видимый слой и показывает саму игру;
    //    сам 2D-канвас (главный) имеет quarter-res: внутреннее разрешение
    //    width/2 x height/2 при CSS-размере 100%x100%, поэтому этот
    //    полноэкранный drawImage стоит в 4 раза дешевле; мягкий ореол
    //    от низкого разрешения не страдает. Полный кадр НЕ копируем.
    var PW = главный.width, PH = главный.height; // quarter-res разрешения пост-канваса (см. размерить)
    var kst = главный.getContext("2d");
    kst.clearRect(0, 0, PW, PH);
    kst.globalCompositeOperation = "lighter";
    kst.globalAlpha = 0.85 * сила;
    kst.imageSmoothingEnabled = true;
    kst.drawImage(буферБлюр || буфер, 0, 0, PW, PH);
    kst.globalAlpha = 1;
    kst.globalCompositeOperation = "source-over";
    // Виньетка больше не рисуется 2D-проходом — она в CSS-слое #vignette.
  }

  var главныйGL = null;

  /* ---------------------------------------------------------------- API
     Подключение из runner.js:
       PostFX.создать(renderer.domElement)  — один раз после WebGLRenderer
       В цикле кадра вместо renderer.render(...) вызывается PostFX.отрисовать(renderer, scene, camera)
     Модуль сам подменяет отрисовку: рендерит сцену в WebGL-канвас, затем
     2D-канвас (верхний слой) накладывает bloom + виньетку. WebGL-канвас остаётся
     в DOM как источник текстуры игры, 2D-канвас — как прозрачный слой с эффектами.
     Важно: 2D-канвас имеет transparent background и pointer-events:none,
     поэтому не мешает кликам по игре.                                      */
  global.PostFX = {
    создать: function (glCanvas) {
      if (!glCanvas) return false;
      главныйGL = glCanvas;
      размерить();
      главный.id = "postfx";
      главный.style.cssText = "position:fixed;inset:0;width:100%;height:100%;z-index:1;pointer-events:none;display:block";
      glCanvas.style.cssText = "position:fixed;inset:0;width:100%;height:100%;z-index:0;display:block";
      document.body.appendChild(главный);
      global.addEventListener("resize", function () { размерить(); });
      return true;
    },
    // Один кадр: рендер сцены + неоновый ореол + виньетка.
    // Важно: renderer.render вызывается до вызова PostFX.отрисовать()
    // (или внутри, но без второго копирования полного кадра).
    отрисовать: function (renderer, scene, camera) {
      if (!главныйGL || !renderer) return;
      if (главный.width !== Math.floor(W / 2) || главный.height !== Math.floor(H / 2)) размерить();
      renderer.render(scene, camera); // кадр игры в WebGL — нижний видимый слой
      if (!включён) {
        // Дневной режим: слой эффектов очищается, иначе старый ореол
        // останется висеть поверх живой сцены.
        if (главный) главный.getContext("2d").clearRect(0, 0, главный.width, главный.height);
        return;
      }
      свечение();
    },
    // Управление для приёмки/отладки: выключить bloom, спросить состояние.
    выключить: function () { включён = false; },
    // Для замера FPS-приёмки: цена одного bloom-прохода в мс.
    свечениеТолько: function () { if (главныйGL) свечение(); },
    включить: function () { включён = true; },
    состояние: function () {
      return {
        включён: включён,
        ширина: W, высота: H,
        буфер: буфер ? [буфер.width, буфер.height] : null,
        canvasВDO: !!document.getElementById("postfx"),
      };
    },
    // Плавное угасание bloom на финальном экране (чтобы фон не 'горел' под баннером).
    сила: function (v) { цельСилы = v; },
    тикСилы: function (dt) { сила += (цельСилы - сила) * Math.min(1, dt * 4); },
  };
})(window);