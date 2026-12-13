/*
 * Реакция-аркада — метрика навыка: средняя задержка отклика в миллисекундах.
 *
 * Механика: на поле две зоны (слева и справа). В случайный момент в одной из зон
 * загорается метка. Игрок нажимает на загоревшуюся сторону. Задержка = время от
 * показа метки до касания. Раунд 30 секунд, порядок целей задаётся СИДОМ — значит
 * у всех игроков с одним сидом условия одинаковые (это и есть «честное соревнование»).
 *
 * Почему это навык, а не случайность: результат зависит только от скорости реакции
 * конкретного человека. Случайность касается лишь места цели, но не исхода.
 */
(function () {
  "use strict";

  var DURATION_MS = 30000;
  var MIN_GAP = 550;      // пауза между целями, мс
  var MAX_GAP = 1400;
  var GRACE_MS = 1200;    // сколько цель ждёт нажатия, прежде чем уйти в промах

  var cv = document.getElementById("cv");
  var ctx = cv.getContext("2d");
  var wrap = document.getElementById("fieldWrap");

  var el = {
    target: document.getElementById("hudTarget"),
    rt: document.getElementById("hudRt"),
    avg: document.getElementById("hudAvg"),
    left: document.getElementById("hudLeft"),
    seed: document.getElementById("hudSeed"),
    startBox: document.getElementById("startBox"),
    endBox: document.getElementById("endBox"),
    endAvg: document.getElementById("endAvg"),
    endBest: document.getElementById("endBest"),
    endHits: document.getElementById("endHits"),
    endMiss: document.getElementById("endMiss"),
    logText: document.getElementById("logText"),
    logCount: document.getElementById("logCount"),
    verdict: document.getElementById("verdictLine"),
    btnStart: document.getElementById("btnStart"),
    btnAgain: document.getElementById("btnAgain"),
  };

  var W = 0, H = 0, DPR = 1;
  var seed, rnd;
  // Текущая цель и счётчики — наружу для автопроверки демо (и для отладки).
  window.__reaction = { state: null, hits: [], misses: 0, running: false };
  var running = false;
  var state = null;          // текущая цель
  var hits = [], misses = 0, best = null;
  var startedAt = 0, endsAt = 0, nextTargetAt = 0, targetShownAt = 0;
  var raf = 0;

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2.5);
    var r = wrap.getBoundingClientRect();
    W = Math.max(240, Math.round(r.width));
    H = Math.max(240, Math.round(r.height));
    cv.width = Math.round(W * DPR);
    cv.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    draw();
  }

  function fmtMs(v) {
    return v === null || v === undefined ? "—" : Math.round(v) + " мс";
  }

  function setHud() {
    var left = running ? Math.max(0, (endsAt - performance.now()) / 1000) : 0;
    el.left.textContent = left.toFixed(1) + " с";
    el.left.className = "chip" + (left < 5 && running ? " bad" : "");
    // Средняя — по последним 10 откликам: раунд на роботе даёт единичные 30-40 мс,
    // и они не должны выдавать себя за показатель человека.
    var tail = hits.slice(-10);
    var avg = tail.length ? tail.reduce(function (a, b) { return a + b; }, 0) / tail.length : null;
    el.avg.textContent = fmtMs(avg);
    el.seed.textContent = "сид " + seed;
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);

    // Две зоны одинаковой площади — игрок выбирает не «куда удобнее», а успеть.
    var mid = W / 2;
    ctx.fillStyle = "#0b2138";
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "#1e4266";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(mid, 0);
    ctx.lineTo(mid, H);
    ctx.stroke();

    if (!running || !state || state.done) return;

    var x = state.side === "L" ? mid / 2 : mid + mid / 2;
    var y = H * 0.5;
    var r = Math.min(W, H) * 0.17;

    // Метка загорается — момент показа запоминаем для замера отклика.
    var glow = ctx.createRadialGradient(x, y, r * 0.2, x, y, r * 1.7);
    glow.addColorStop(0, "rgba(126,224,168,0.55)");
    glow.addColorStop(1, "rgba(126,224,168,0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, r * 1.7, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#7ee0a8";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#0b2138";
    ctx.font = "700 " + Math.round(r * 0.9) + "px 'Segoe UI', system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(state.side === "L" ? "Л" : "П", x, y + 2);
  }

  function showTarget() {
    var side = rnd() < 0.5 ? "L" : "R";
    state = { side: side, done: false, at: performance.now() };
    window.__reaction.state = state;
    targetShownAt = state.at;
    el.target.textContent = side === "L" ? "слева" : "справа";
    ServerLog.push("target", { side: side, n: hits.length + misses + 1 });
    draw();
  }

  function scheduleNext() {
    var gap = MIN_GAP + rnd() * (MAX_GAP - MIN_GAP);
    nextTargetAt = performance.now() + gap;
  }

  function tick() {
    if (!running) return;
    var now = performance.now();

    if (now >= endsAt) return finish();

    if (!state || state.done) {
      if (now >= nextTargetAt) showTarget();
    } else if (now - targetShownAt > GRACE_MS) {
      // Цель не нажата за отведённое время — это промах, а не «нет ответа».
      state.done = true;
      window.__reaction.state = null;
      misses++;
      window.__reaction.misses = misses;
      ServerLog.push("miss", { reason: "timeout", side: state.side });
      el.rt.textContent = "промах";
      el.rt.className = "chip bad";
      scheduleNext();
      draw();
    }

    setHud();
    refreshLog();
    raf = requestAnimationFrame(tick);
  }

  function press(clientX, clientY) {
    if (!running || !state || state.done) return;
    var now = performance.now();
    var rect = cv.getBoundingClientRect();
    var x = clientX - rect.left;
    var side = x < rect.width / 2 ? "L" : "R";
    var rt = Math.round(now - targetShownAt);

    if (side !== state.side) {
      state.done = true;
      window.__reaction.state = null;
      misses++;
      window.__reaction.misses = misses;
      ServerLog.push("miss", { reason: "wrong_side", side: side, expected: state.side, rt: rt });
      el.rt.textContent = "не та сторона";
      el.rt.className = "chip bad";
    } else {
      state.done = true;
      window.__reaction.state = null;
      hits.push(rt);
      window.__reaction.hits = hits;
      if (best === null || rt < best) best = rt;
      ServerLog.push("hit", { rt: rt, side: side, n: hits.length });
      el.rt.textContent = rt + " мс";
      el.rt.className = "chip" + (rt <= 350 ? " ok" : "");
    }
    scheduleNext();
    draw();
    setHud();
    refreshLog();
  }

  function refreshLog() {
    el.logText.textContent = ServerLog.dump() || "— журнал пуст —";
    el.logCount.textContent = "(" + ServerLog.count() + ")";
  }

  function start() {
    seed = Seed.resolve();
    rnd = Seed.mulberry32(seed);

    hits = [];
    misses = 0;
    best = null;
    state = null;
    running = true;
    window.__reaction = { state: null, hits: [], misses: 0, running: true };

    ServerLog.reset();
    ServerLog.push("round_start", { seed: seed, game: "reaction", duration_ms: DURATION_MS });

    startedAt = performance.now();
    endsAt = startedAt + DURATION_MS;
    scheduleNext();

    el.startBox.classList.add("hidden");
    el.endBox.classList.add("hidden");
    el.rt.textContent = "—";
    el.target.textContent = "—";
    el.verdict.textContent = "раунд идёт — журнал пишется";
    el.verdict.className = "verdict";
    el.seed.textContent = "сид " + seed;

    refreshLog();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  }

  function finish() {
    running = false;
    window.__reaction.running = false;
    cancelAnimationFrame(raf);
    state = null;
    draw();

    var avg = hits.length ? Math.round(hits.reduce(function (a, b) { return a + b; }, 0) / hits.length) : null;
    var minRt = hits.length ? Math.min.apply(null, hits) : null;

    ServerLog.push("round_end", {
      avg_rt: avg,
      min_rt: minRt,
      hits: hits.length,
      misses: misses,
    });

    var verdict = ServerLog.validate({
      seed: seed,
      avg_rt: avg,
      min_rt: minRt,
      hits: hits.length,
      misses: misses,
    });

    el.endAvg.textContent = avg === null ? "нет откликов" : avg + " мс";
    el.endAvg.className = "big " + (avg !== null && avg <= 400 ? "green" : "red");
    el.endBest.textContent = fmtMs(best);
    el.endHits.textContent = hits.length;
    el.endMiss.textContent = misses;
    el.endBox.classList.remove("hidden");

    el.verdict.innerHTML = verdictLabel(verdict);
    refreshLog();

    window.__lastResult = verdict;
  }

  function verdictLabel(v) {
    var map = { valid: "valid", suspicious: "suspicious", invalid: "invalid" };
    var cls = v.verdict === "valid" ? "ok" : "bad";
    var checks = v.checks.map(function (c) {
      return (c.ok ? "✓ " : "✗ ") + c.code + " " + c.note;
    }).join(" · ");
    return 'серверный вердикт: <span class="' + cls + '">' + map[v.verdict] + "</span> · " +
      v.events + " событий · " + checks;
  }

  cv.addEventListener("pointerdown", function (e) {
    e.preventDefault();
    press(e.clientX, e.clientY);
  });

  el.btnStart.addEventListener("click", start);
  el.btnAgain.addEventListener("click", start);
  window.addEventListener("resize", resize);
  window.addEventListener("orientationchange", function () {
    setTimeout(resize, 220);
  });

  resize();
  seed = Seed.resolve();
  el.seed.textContent = "сид " + seed;
  ServerLog.reset();
  refreshLog();
})();
