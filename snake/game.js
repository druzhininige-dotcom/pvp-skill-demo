/*
 * Snake-лайт — метрики навыка: длина линии и время до ошибки.
 *
 * Механика: поле из клеток, линия движется с постоянной скоростью и поворачивает
 * по команде игрока. Сбор метки даёт +1 к длине и +скорость. Столкновение со стеной
 * или с собой заканчивает раунд. Раунд 2 минуты, расположение меток задаётся СИДОМ.
 *
 * Визуальный слой: неоновый градиент от головы к хвосту, глаза, шлейф,
 * частицы, попапы, screen shake при смерти, смена палитры на 60-й секунде.
 * Механика (сид, шаг, скорость, журнал, вердикт) — без изменений.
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
    endRank: document.getElementById("endRank"),
    endRankCap: document.getElementById("endRankCap"),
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

  // --- визуальный слой: частицы, попапы, комбо, крупный счёт, смена зоны ---
  var fx = null;
  var ps = null;
  var score = 0;             // очки раунда: ТОЛЬКО очки, рублей на экране нет
  var zone2 = false;         // вторая визуальная зона включена после 60-й секунды
  var lastFrame = 0;
  var headPulse = 0;         // короткое увеличение головы после метки
  var хвост = [];            // затухающие копии для «шлейфа» линии
  var едаПульс = 1;

  window.__snake = window.__snake || {};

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
    if (ps) ps.resize(W, H);
    draw(16);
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

  /* Метка: пульсирующая неон-точка. Растёт, когда линия подходит близко. */
  function drawFood(пал) {
    if (!food) return;
    var fc = cellCenter(food);
    var голова = snake.length ? cellCenter(snake[0]) : null;
    var дистанция = голова
      ? Math.abs(голова.x - fc.x) + Math.abs(голова.y - fc.y)
      : 999;
    // Чем ближе линия — тем крупнее метка: игрок заранее видит цель.
    var близость = Math.max(0, 1 - дистанция / (cell * 5));
    var r = cell * (0.26 + 0.06 * близость) * едаПульс;

    ctx.save();
    var glow = ctx.createRadialGradient(fc.x, fc.y, r * 0.4, fc.x, fc.y, r * 3.2);
    glow.addColorStop(0, пал.food);
    glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalAlpha = 0.5 + 0.3 * близость;
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(fc.x, fc.y, r * 3.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalAlpha = 1;
    ctx.shadowBlur = 18;
    ctx.shadowColor = пал.food;
    ctx.fillStyle = пал.food;
    ctx.beginPath();
    ctx.arc(fc.x, fc.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.beginPath();
    ctx.arc(fc.x - r * 0.25, fc.y - r * 0.25, r * 0.32, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /* Линия: градиент от головы (яркая) к хвосту (затухание), свечение, глаза. */
  function drawSnake(пал) {
    if (!snake.length) return;
    var n = snake.length;

    // Свечение всей линии — одним проходом, чтобы не гасить shadowBlur на каждой клетке.
    ctx.save();
    ctx.shadowBlur = 16;
    ctx.shadowColor = пал.bodyHead;
    for (var g = n - 1; g >= 0; g--) {
      var sg = snake[g];
      var кk = n <= 1 ? 0 : g / (n - 1);
      var цвет = Theme.смешать(пал.bodyHead, пал.bodyTail, кk);
      var pad = Math.max(1.5, cell * 0.07);
      var скруг = cell * 0.26;
      ctx.fillStyle = цвет;
      ctx.globalAlpha = 1 - кk * 0.45;
      GameFX.roundRect(ctx,
        offX + sg.x * cell + pad, offY + sg.y * cell + pad,
        cell - pad * 2, cell - pad * 2, скруг);
      ctx.fill();
    }
    ctx.restore();

    // Голова крупнее и ярче — её видно даже на маленьком экране.
    var h = snake[0];
    var hp = 1 + headPulse * 0.02;
    var hx = offX + h.x * cell + cell / 2;
    var hy = offY + h.y * cell + cell / 2;
    ctx.save();
    ctx.shadowBlur = 26;
    ctx.shadowColor = пал.bodyHead;
    ctx.fillStyle = пал.bodyHead;
    ctx.beginPath();
    ctx.arc(hx, hy, cell * 0.46 * hp, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Глаза: два белых круга со зрачками, смотрят по направлению движения.
    var гл = cell * 0.11;
    var см = cell * 0.16;
    var перп = { x: -dir.y, y: dir.x };
    for (var i = 0; i < 2; i++) {
      var знак = i === 0 ? 1 : -1;
      var ex = hx + перп.x * см * знак + dir.x * cell * 0.12;
      var ey = hy + перп.y * см * знак + dir.y * cell * 0.12;
      ctx.save();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(ex, ey, гл, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#0a0e27";
      ctx.beginPath();
      ctx.arc(ex + dir.x * гл * 0.45, ey + dir.y * гл * 0.45, гл * 0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function draw(dt) {
    var пал = fx.рисоватьФон(dt || 16);

    // Сетка — тонкая, чтобы траектория читалась и на телефоне.
    ctx.save();
    ctx.strokeStyle = пал.grid;
    ctx.lineWidth = 1;
    for (var i = 0; i <= COLS; i++) {
      var gx = offX + i * cell + 0.5;
      ctx.beginPath();
      ctx.moveTo(gx, offY);
      ctx.lineTo(gx, offY + ROWS * cell);
      ctx.stroke();
    }
    for (var j = 0; j <= ROWS; j++) {
      var gy = offY + j * cell + 0.5;
      ctx.beginPath();
      ctx.moveTo(offX, gy);
      ctx.lineTo(offX + COLS * cell, gy);
      ctx.stroke();
    }
    // Рамка поля — неоновая, отделяет сцену от фона.
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = пал.accent;
    ctx.shadowBlur = 12;
    ctx.shadowColor = пал.accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(offX, offY, COLS * cell, ROWS * cell);
    ctx.restore();

    if (running) {
      var доля = (endsAt - performance.now()) / ROUND_MS;
      fx.drawTimer(доля);
    }

    drawFood(пал);
    drawSnake(пал);

    // Частицы — между линией и текстом: искры от поедания видны, но не закрывают счёт.
    ps.draw();

    if (fx && running) {
      fx.drawPops();
      fx.drawCombo();
      fx.drawScore(W / 2, Math.max(30, offY * 0.5 + 18), Math.min(54, cell * 2.4));
    }
    fx.drawZoneFlash();
    fx.drawFlash();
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
      return gameOver("wall", head);
    }
    for (var i = 1; i < snake.length; i++) {
      if (snake[i].x === head.x && snake[i].y === head.y) return gameOver("self", head);
    }

    snake.unshift(head);

    // Шлейф: за хвостом тянутся гаснущие искры.
    if (snake.length > 1) {
      var хвостЦ = cellCenter(snake[snake.length - 1]);
      var палШ = Theme.палитра(fx.зона);
      if (Math.random() < 0.55) ps.шлейф(хвостЦ.x, хвостЦ.y, палШ.bodyTail, dir, cell * 0.4);
    }

    if (food && head.x === food.x && head.y === food.y) {
      eaten++;
      ServerLog.push("food", { n: eaten, len: snake.length, x: head.x, y: head.y });
      tickMs = Math.max(MIN_TICK, tickMs - SPEEDUP_MS);
      headPulse = 3;
      // Попап «+N» — в точке метки: награда читается как следствие действия.
      var fp = cellCenter(food);
      var до = fx.mult;
      score += fx.collect(fp.x, fp.y, SCORE_PER_FOOD);
      window.__snake.score = score;
      window.__snake.eaten = eaten;
      // Взрыв частиц в точке поедания — «съел» должно быть видно.
      ps.взрыв(fp.x, fp.y, 16, Theme.палитра(fx.зона).food, { разлёт: 3.2, life: 480 });
      if (fx.mult > до) fx.тряхнуть(4, 160);
      else Sound.играть("eat");
      едаПульс = 1.5;
      food = placeFood();
      if (!food) return finishRound("filled");
    } else {
      snake.pop();
    }

    window.__snake.snake = snake;
    window.__snake.food = food;
    window.__snake.dir = dir;
    window.__snake.queued = queued;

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
    if (едаПульс > 1) едаПульс = Math.max(1, едаПульс - dt / 300);
    else едаПульс = 1 + 0.08 * Math.sin(now / 170);

    setHud();
    draw(dt);
    raf = requestAnimationFrame(loop);
  }

  function gameOver(reason, голова) {
    if (!running) return;
    alive = false;
    // Смерть: крупный взрыв в точке удара, тряска, вспышка, звук.
    if (голова) {
      var hx = offX + Math.max(0, Math.min(COLS - 1, голова.x)) * cell + cell / 2;
      var hy = offY + Math.max(0, Math.min(ROWS - 1, голова.y)) * cell + cell / 2;
      fx.смерть(hx, hy);
    } else {
      fx.смерть(W / 2, H / 2);
    }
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
    едаПульс = 1;
    хвост.length = 0;
    fx.reset();
    ps.clear();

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
    refreshLog();

    clearTimeout(timeoutId);
    cancelAnimationFrame(raf);
    schedule();
    raf = requestAnimationFrame(loop);
  }

  /* Count-up финального числа: 0 -> значение за 1.5 с. */
  function countUp(элемент, значение, мс) {
    var начало = performance.now();
    var шаг = function () {
      var k = Math.min(1, (performance.now() - начало) / (мс || 1500));
      var v = Math.round(значение * Tween.easeOutCubic(k));
      элемент.textContent = Theme.число(v);
      if (k < 1) requestAnimationFrame(шаг);
    };
    элемент.textContent = "0";
    requestAnimationFrame(шаг);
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
    countUp(el.endScore, score);
    el.endLen.textContent = snake.length;
    el.endAlive.textContent = seconds.toFixed(2) + " с";
    el.endFood.textContent = eaten;
    el.endWhy.textContent = reasons[reason] || reason;

    var p = window.__percentile;
    var rang = GameFX.ранг(p);
    if (el.endRank) {
      el.endRank.textContent = rang.буква;
      el.endRank.style.color = rang.цвет;
    }
    if (el.endRankCap) {
      el.endRankCap.textContent = p === undefined || p === null
        ? "перцентиль появится после матчмейкинга"
        : "лучше " + Math.round(p) + "% игроков · " + rang.подпись;
    }

    el.endBox.classList.remove("hidden");
    el.verdict.innerHTML = verdictLabel(verdict);
    refreshLog();
    draw(16);
    Sound.играть("finish");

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
  ps = Particles.create(ctx);
  fx.подключитьЧастицы(ps);
  Sound.кнопкаMute(wrap);
  resize();
  seed = Seed.resolve();
  el.seed.textContent = "сид " + seed;
  ServerLog.reset();
  refreshLog();
})();
