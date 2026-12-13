/*
 * Snake-лайт — метрики навыка: длина линии и время до ошибки.
 *
 * Механика: поле из клеток, линия движется с постоянной скоростью и поворачивает
 * по команде игрока. Сбор метки даёт +1 к длине и +скорость. Столкновение со стеной
 * или с собой заканчивает раунд. Раунд 2 минуты, расположение меток задаётся СИДОМ.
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
  var startedAt = 0, endsAt = 0, lastStep = 0, eaten = 0;
  var raf = 0, timeoutId = 0;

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
    draw();
  }

  function placeFood() {
    var free = [];
    for (var y = 0; y < ROWS; y++) {
      for (var x = 0; x < COLS; x++) {
        var taken = snake.some(function (s) { return s.x === x && s.y === y; });
        if (!taken) free.push({ x: x, y: y });
      }
    }
    if (!free.length) return null;
    return free[Math.floor(rnd() * free.length)];
  }

  function draw() {
    ctx.fillStyle = "#0b2138";
    ctx.fillRect(0, 0, W, H);

    // Сетка — чтобы траектория читалась и на маленьком экране телефона.
    ctx.strokeStyle = "#132f4c";
    ctx.lineWidth = 1;
    for (var i = 0; i <= COLS; i++) {
      var x = offX + i * cell;
      ctx.beginPath();
      ctx.moveTo(x, offY);
      ctx.lineTo(x, offY + ROWS * cell);
      ctx.stroke();
    }
    for (var j = 0; j <= ROWS; j++) {
      var y = offY + j * cell;
      ctx.beginPath();
      ctx.moveTo(offX, y);
      ctx.lineTo(offX + COLS * cell, y);
      ctx.stroke();
    }

    if (food) {
      ctx.fillStyle = "#e8b93b";
      ctx.beginPath();
      ctx.arc(offX + food.x * cell + cell / 2, offY + food.y * cell + cell / 2,
        cell * 0.30, 0, Math.PI * 2);
      ctx.fill();
    }

    for (var k = snake.length - 1; k >= 0; k--) {
      var s = snake[k];
      ctx.fillStyle = k === 0 ? "#7ee0a8" : "#4c8fc0";
      var pad = k === 0 ? 1 : 2;
      ctx.fillRect(offX + s.x * cell + pad, offY + s.y * cell + pad,
        cell - pad * 2, cell - pad * 2);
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
      food = placeFood();
      if (!food) return finishRound("filled");   // поле заполнено целиком
    } else {
      snake.pop();
    }

    window.__snake.snake = snake;
    window.__snake.food = food;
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
    if (performance.now() >= endsAt) return finishRound("time");
    setHud();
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

    ServerLog.reset();
    ServerLog.push("round_start", { seed: seed, game: "snake", duration_ms: ROUND_MS });
    food = placeFood();
    ServerLog.push("food_placed", { x: food ? food.x : null, y: food ? food.y : null });

    window.__snake.snake = snake;
    window.__snake.food = food;
    window.__snake.running = true;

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
    });

    var verdict = ServerLog.validate({
      seed: seed,
      length: snake.length,
      seconds: seconds,
      food: eaten,
      reason: reason,
    });

    el.endLen.textContent = snake.length;
    el.endLen.className = "big " + (snake.length >= 8 ? "green" : "red");
    el.endAlive.textContent = seconds.toFixed(2) + " с";
    el.endFood.textContent = eaten;
    el.endWhy.textContent = reasons[reason] || reason;
    el.endBox.classList.remove("hidden");

    el.verdict.innerHTML = verdictLabel(verdict);
    refreshLog();
    draw();

    window.__lastResult = verdict;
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

  el.btnStart.addEventListener("click", start);
  el.btnAgain.addEventListener("click", start);
  window.addEventListener("resize", resize);
  window.addEventListener("orientationchange", function () { setTimeout(resize, 220); });

  resize();
  window.__snake = window.__snake || {};
  seed = Seed.resolve();
  el.seed.textContent = "сид " + seed;
  ServerLog.reset();
  refreshLog();
})();
