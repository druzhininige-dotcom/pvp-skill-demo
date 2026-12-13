/*
 * Snake-лайт — метрики навыка: длина линии и время до ошибки.
 *
 * Механика: поле из клеток, линия движется с постоянной скоростью и поворачивает
 * по команде игрока. Сбор метки даёт +1 к длине и +скорость. Столкновение со стеной
 * или с собой заканчивает раунд. Раунд 2 минуты, расположение меток задаётся СИДОМ.
 *
 * Визуальный слой — тот же, что в «Реакция-аркаде» (common/fx.js):
 *   попап «+N» в точке метки, комбо отдельным объектом, крупный счёт над головой
 *   линии, смена визуальной зоны на 60-й секунде, на экране результата одно число.
 *
 * Почему это навык: результат зависит от планирования траектории и устойчивости
 * внимания. Случайность — только место следующей метки, и она одинакова у всех.
 */
(function () {
  "use strict";

  var ROUND_MS = 120000;
  var COLS = 21;
  var ROWS = 21;
  var BASE_TICK = 165;      // мс на шаг при старте
  var MIN_TICK = 82;        // предел ускорения — иначе управление становится случаем
  var SPEEDUP_MS = 4;
  var ZONE2_AT = ROUND_MS / 2;   // 60-я секунда: смена визуальной зоны
  var SCORE_PER_FOOD = 100;      // база за метку; множитель комбо даёт сверху

  var cv = document.getElementById("cv");
  var ctx = cv.getContext("2d");
  var wrap = document.getElementById("fieldWrap");

  var el = {
    len: document.getElementById("hudLen"),
    alive: document.getElementById("hudAlive"),
    left: document.getElementById("hudLeft"),
    seed: document.getElementById("hudSeed"),
    startBox: document.getElementById("startBox"),
    endBox: document.getElementById("endBox"),
    endLen: document.getElementById("endLen"),
    endAlive: document.getElementById("endAlive"),
    endFood: document.getElementById("endFood"),
    endWhy: document.getElementById("endWhy"),
    endScore: document.getElementById("endScore"),
    logText: document.getElementById("logText"),
    logCount: document.getElementById("logCount"),
    verdict: document.getElementById("verdictLine"),
    btnStart: document.getElementById("btnStart"),
    btnAgain: document.getElementById("btnAgain"),
  };

  var seed, rnd;
  var cell = 0, offX = 0, offY = 0, W = 0, H = 0, DPR = 1;

  var snake = [];
  var dir = { x: 1, y: 0 };
  var queued = [];
  var food = null;
  var alive = true;
  var running = false;
  var tickMs = BASE_TICK;
  var startedAt = 0, endsAt = 0, eaten = 0;
  var raf = 0, timeoutId = 0;

  // --- визуальный слой: попапы, комбо, крупный счёт, смена зоны на 60-й секунде ---
  var fx = null;
  var score = 0;             // очки раунда: ТОЛЬКО очки, рублей на экране нет
  var zone2 = false;         // вторая визуальная зона включена после 60-й секунды
  var lastFrame = 0;
  var headPulse = 0;         // короткое увеличение головы после метки

  window.__snake = window.__snake || {};

  /* Палитры зон. Вторая зона — не косметика: с 60-й секунды фон уходит в тёплый
     тон, и игрок видит, что раунд перешёл во вторую половину. */
  function zonePalette(z2) {
    return z2
      ? { bg: "#221026", grid: "#3a1b3f", body: "#ffd75e", head: "#fff0b8", food: "#7ee0a8" }
      : { bg: "#0b2138", grid: "#132f4c", body: "#4c8fc0", head: "#7ee0a8", food: "#e8b93b" };
  }

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2.5);
    var r = wrap.getBoundingClientRect();
    W = Math.max(240, Math.round(r.width));
    H = Math.max(240, Math.round(r.height));
    cv.width = Math.round(W * DPR);
    cv.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

    // Клетка квадратная: поле вписываем в доступную область целиком, без обрезки.
    cell = Math.floor(Math.min(W / COLS, H / ROWS));
    offX = Math.floor((W - cell * COLS) / 2);
    offY = Math.floor((H - cell * ROWS) / 2);
    if (fx) fx.resize(W, H);
    draw();
  }

  function cellCenter(c) {
    return { x: offX + c.x * cell + cell / 2, y: offY + c.y * cell + cell / 2 };
  }

  function placeFood() {
    var head = snake[0];
    var free = [];
    for (var y = 0; y < ROWS; y++) {
      for (var x = 0; x < COLS; x++) {
        var taken = snake.some(function (s) { return s.x === x && s.y === y; });
        // Метка не появляется вплотную к голове: иначе на неё можно наехать
        // раньше, чем игрок увидит смену цели, и раунд превращается в лотерею.
        var близко = Math.abs(x - head.x) + Math.abs(y - head.y) < 6;
        if (!taken && !близко) free.push({ x: x, y: y });
      }
    }
    if (!free.length) {
      // Поле почти занято — берём любую свободную клетку.
      for (var y2 = 0; y2 < ROWS; y2++) {
        for (var x2 = 0; x2 < COLS; x2++) {
          var t2 = snake.some(function (s) { return s.x === x2 && s.y === y2; });
          if (!t2) free.push({ x: x2, y: y2 });
        }
      }
    }
    if (!free.length) return null;
    return free[Math.floor(rnd() * free.length)];
  }

  function draw() {
    var pal = zonePalette(zone2);

    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);

    // Сетка — чтобы траектория читалась и на маленьком экране телефона.
    ctx.strokeStyle = pal.grid;
    ctx.lineWidth = 1;
    for (var i = 0; i <= COLS; i++) {
      var gx = offX + i * cell;
      ctx.beginPath();
      ctx.moveTo(gx, offY);
      ctx.lineTo(gx, offY + ROWS * cell);
      ctx.stroke();
    }
    for (var j = 0; j <= ROWS; j++) {
      var gy = offY + j * cell;
      ctx.beginPath();
      ctx.moveTo(offX, gy);
      ctx.lineTo(offX + COLS * cell, gy);
      ctx.stroke();
    }

    if (food) {
      var fc = cellCenter(food);
      var pulse = 1 + 0.08 * Math.sin(performance.now() / 180);
      ctx.fillStyle = pal.food;
      ctx.beginPath();
      ctx.arc(fc.x, fc.y, cell * 0.30 * pulse, 0, Math.PI * 2);
      ctx.fill();
    }

    for (var k = snake.length - 1; k >= 0; k--) {
      var s = snake[k];
      ctx.fillStyle = k === 0 ? pal.head : pal.body;
      var pad = 2;
      var grow = k === 0 ? headPulse : 0;
      ctx.fillRect(offX + s.x * cell + pad - grow, offY + s.y * cell + pad - grow,
        cell - pad * 2 + grow * 2, cell - pad * 2 + grow * 2);
    }

    // Счёт над головой линии — главное число экрана. После финиша канва не рисует
    // ни очки, ни комбо: финальная панель показывает ровно одно крупное число.
    if (fx && running) {
      fx.drawZoneFlash();
      fx.drawCombo();
      fx.drawPops();
      if (snake.length) {
        var hc = cellCenter(snake[0]);
        fx.drawScore(hc.x, Math.max(24, hc.y - cell * 1.6), score);
      }
    }
  }

  function setHud() {
    var now = performance.now();
    el.len.textContent = snake.length;
    var sec = running ? (Math.min(now, endsAt) - startedAt) / 1000 : 0;
    el.alive.textContent = sec.toFixed(1) + " с";
    var left = running ? Math.max(0, (endsAt - now) / 1000) : 0;
    el.left.textContent = Math.ceil(left) + " с";
    el.left.className = "chip" + (left < 15 && running ? " bad" : "");
  }

  function step() {
    if (!running) return;

    if (queued.length) {
      var next = queued.shift();
      // Разворот на 180 градусов запрещён: линия не может идти в себя.
      if (next.x !== -dir.x || next.y !== -dir.y) dir = next;
    }

    var head = { x: snake[0].x + dir.x, y: snake[0].y + dir.y };

    if (head.x < 0 || head.y < 0 || head.x >= COLS || head.y >= ROWS) {
      return gameOver("wall");
    }
    for (var i = 1; i < snake.length; i++) {
      if (snake[i].x === head.x && snake[i].y === head.y) return gameOver("self");
    }

    snake.unshift(head);

    if (food && head.x === food.x && head.y === food.y) {
      eaten++;
      ServerLog.push("food", { n: eaten, len: snake.length, x: head.x, y: head.y });
      tickMs = Math.max(MIN_TICK, tickMs - SPEEDUP_MS);
      headPulse = 3;
      // Попап «+N» — в точке метки: награда читается как следствие действия.
      var fp = cellCenter(food);
      score += fx.collect(fp.x, fp.y, SCORE_PER_FOOD);
      window.__snake.score = score;
      window.__snake.eaten = eaten;
      food = placeFood();
      if (!food) return finishRound("filled");   // поле заполнено целиком
    } else {
      snake.pop();
    }

    window.__snake.snake = snake;
    window.__snake.food = food;
    window.__snake.dir = dir;
    window.__snake.queued = queued;
    setHud();
    draw();
    schedule();
  }

  function schedule() {
    if (!running) return;
    timeoutId = setTimeout(step, tickMs);
  }

  function loop() {
    if (!running) return;
    var now = performance.now();
    var dt = lastFrame ? Math.min(80, now - lastFrame) : 16;
    lastFrame = now;

    if (now >= endsAt) return finishRound("time");

    // 60-я секунда: включаем вторую визуальную зону ровно один раз.
    // Смена зоны — событие раунда, а не отдельной функции: проверяем его здесь,
    // где идёт кадр, и фиксируем фактический момент (для аудита протокола).
    if (!zone2 && now - startedAt >= ZONE2_AT) {
      zone2 = true;
      fx.switchZone();
      ServerLog.push("zone_change", { at_fraction: 0.5, at_ms: Math.round(now - startedAt) });
      window.__snake.zone2 = true;
      window.__snake.zoneAtMs = Math.round(now - startedAt);
    }
    fx.update(dt);
    if (headPulse > 0) headPulse = Math.max(0, headPulse - dt / 90);

    setHud();
    draw();
    raf = requestAnimationFrame(loop);
  }

  function gameOver(reason) {
    if (!running) return;
    alive = false;
    finishRound(reason);
  }

  function refreshLog() {
    el.logText.textContent = ServerLog.dump() || "— журнал пуст —";
    el.logCount.textContent = "(" + ServerLog.count() + ")";
  }

  function start() {
    seed = Seed.resolve();
    rnd = Seed.mulberry32(seed);

    snake = [{ x: 6, y: 10 }, { x: 5, y: 10 }, { x: 4, y: 10 }];
    dir = { x: 1, y: 0 };
    queued = [];
    eaten = 0;
    alive = true;
    running = true;
    tickMs = BASE_TICK;
    score = 0;
    zone2 = false;
    lastFrame = 0;
    headPulse = 0;
    fx.reset();

    ServerLog.reset();
    ServerLog.push("round_start", { seed: seed, game: "snake", duration_ms: ROUND_MS });
    food = placeFood();
    ServerLog.push("food_placed", { x: food ? food.x : null, y: food ? food.y : null });

    window.__snake.snake = snake;
    window.__snake.food = food;
    window.__snake.running = true;
    window.__snake.score = 0;
    window.__snake.eaten = 0;
    window.__snake.seed = seed;
    // Размер поля и курс публикуются для автопилота и приёмки: без них внешний
    // код не знает границ и не может проверить запрет разворота.
    window.__snake.cols = COLS;
    window.__snake.rows = ROWS;
    window.__snake.dir = dir;
    window.__snake.queued = queued;
    window.__snake.zone2 = false;
    window.__snake.zoneAtMs = null;

    startedAt = performance.now();
    endsAt = startedAt + ROUND_MS;

    el.startBox.classList.add("hidden");
    el.endBox.classList.add("hidden");
    el.verdict.textContent = "раунд идёт — журнал пишется";
    el.verdict.className = "verdict";
    el.seed.textContent = "сид " + seed;

    setHud();
    draw();
    refreshLog();

    clearTimeout(timeoutId);
    cancelAnimationFrame(raf);
    schedule();
    raf = requestAnimationFrame(loop);
  }

  function finishRound(reason) {
    running = false;
    window.__snake.running = false;
    clearTimeout(timeoutId);
    cancelAnimationFrame(raf);

    var seconds = Math.round((Math.min(performance.now(), endsAt) - startedAt) / 10) / 100;
    var reasons = { wall: "стена", self: "своя линия", time: "время вышло", filled: "поле заполнено" };

    ServerLog.push("round_end", {
      length: snake.length,
      seconds: seconds,
      food: eaten,
      reason: reason,
      score: score,
    });

    var verdict = ServerLog.validate({
      seed: seed,
      length: snake.length,
      seconds: seconds,
      food: eaten,
      reason: reason,
    });

    // Финальная панель: одно крупное число (очки), ниже — мелкие метрики навыка.
    el.endScore.textContent = String(score);
    el.endLen.textContent = snake.length;
    el.endAlive.textContent = seconds.toFixed(2) + " с";
    el.endFood.textContent = eaten;
    el.endWhy.textContent = reasons[reason] || reason;
    el.endBox.classList.remove("hidden");

    el.verdict.innerHTML = verdictLabel(verdict);
    refreshLog();
    draw();

    window.__lastResult = verdict;
    window.__snake.verdict = verdict.verdict;
  }

  function verdictLabel(v) {
    var cls = v.verdict === "valid" ? "ok" : "bad";
    var checks = v.checks.map(function (c) {
      return (c.ok ? "✓ " : "✗ ") + c.code + " " + c.note;
    }).join(" · ");
    return 'серверный вердикт: <span class="' + cls + '">' + v.verdict + "</span> · " +
      v.events + " событий · " + checks;
  }

  function turn(nx, ny) {
    if (!running) return;
    ServerLog.push("turn", { x: nx, y: ny, at_ms: Math.round(performance.now() - startedAt) });
    queued.push({ x: nx, y: ny });
    if (queued.length > 2) queued.shift();   // не копим команды дальше двух
  }

  // Управление: стрелки, WASD, свайп и одиночное касание по половине поля.
  window.addEventListener("keydown", function (e) {
    var k = e.key;
    if (k === "ArrowLeft" || k === "a" || k === "A" || k === "ф" || k === "Ф") turn(-1, 0);
    else if (k === "ArrowRight" || k === "d" || k === "D" || k === "в" || k === "В") turn(1, 0);
    else if (k === "ArrowUp" || k === "w" || k === "W" || k === "ц" || k === "Ц") turn(0, -1);
    else if (k === "ArrowDown" || k === "s" || k === "S" || k === "ы" || k === "Ы") turn(0, 1);
    else return;
    e.preventDefault();
  });

  var touchStart = null;
  cv.addEventListener("pointerdown", function (e) {
    touchStart = { x: e.clientX, y: e.clientY, t: performance.now() };
  });
  cv.addEventListener("pointerup", function (e) {
    if (!touchStart) return;
    var dx = e.clientX - touchStart.x;
    var dy = e.clientY - touchStart.y;
    if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
      // Короткое касание — поворот в сторону касания относительно центра поля.
      var r = cv.getBoundingClientRect();
      var cx = r.width / 2, cy = r.height / 2;
      var ox = e.clientX - r.left - cx;
      var oy = e.clientY - r.top - cy;
      if (Math.abs(ox) > Math.abs(oy)) turn(ox > 0 ? 1 : -1, 0);
      else turn(0, oy > 0 ? 1 : -1);
    } else if (Math.abs(dx) > Math.abs(dy)) {
      turn(dx > 0 ? 1 : -1, 0);
    } else {
      turn(0, dy > 0 ? 1 : -1);
    }
    touchStart = null;
  });
  // Свайп по полю не должен тянуть страницу за собой.
  cv.addEventListener("touchmove", function (e) {
    if (running) e.preventDefault();
  }, { passive: false });

  el.btnStart.addEventListener("click", start);
  el.btnAgain.addEventListener("click", start);
  window.addEventListener("resize", resize);
  window.addEventListener("orientationchange", function () { setTimeout(resize, 220); });

  fx = GameFX.create(ctx);
  resize();
  seed = Seed.resolve();
  el.seed.textContent = "сид " + seed;
  ServerLog.reset();
  refreshLog();
})();
