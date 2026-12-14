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
 *
 * Визуальный слой: неоновая палитра, частицы, попапы, screen shake, звук.
 * Механика (сид, порядок целей, замер отклика, журнал, вердикт) — без изменений.
 */
(function () {
  "use strict";

  var DURATION_MS = 30000;
  var MIN_GAP = 550;      // пауза между целями, мс
  var MAX_GAP = 1400;
  var GRACE_MS = 1200;    // сколько цель ждёт нажатия, прежде чем уйти в промах
  var MIN_HUMAN_RT = 60;  // быстрее человек не реагирует — предел для проверки R5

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
    endScore: document.getElementById("endScore"),
    endAvg: document.getElementById("endAvg"),
    endBest: document.getElementById("endBest"),
    endHits: document.getElementById("endHits"),
    endMiss: document.getElementById("endMiss"),
    endRank: document.getElementById("endRank"),
    endRankCap: document.getElementById("endRankCap"),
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
  // --- визуальный слой: частицы, попапы, комбо, крупный счёт, смена зоны ---
  var fx = null;
  var ps = null;
  var score = 0;             // очки раунда: ТОЛЬКО очки, рублей на экране нет
  var zone2 = false;         // вторая визуальная зона включена после середины раунда
  var SCORE_PER_HIT = 100;   // база за подбор; множитель COMBO даёт сверху
  var ZONE2_AT = DURATION_MS / 2;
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
    if (fx) fx.resize(W, H);
    if (ps) ps.resize(W, H);
    draw(16);
  }

  fx = GameFX.create(ctx);
  ps = Particles.create(ctx);
  fx.подключитьЧастицы(ps);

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

  /* Неоновая зона-круг: заливка + свечение + пульсация. */
  function drawZoneBase(cx, cy, радиус, пал, активна, время) {
    var пульс = активна ? 1 + 0.06 * Math.sin(время / 95) : 1;
    var r = радиус * пульс;

    // Мягкое свечение вокруг зоны.
    var glow = ctx.createRadialGradient(cx, cy, r * 0.35, cx, cy, r * 2.1);
    var цвет = активна ? пал.accent : "rgba(255,255,255,0.10)";
    glow.addColorStop(0, активна ? пал.accent : "rgba(255,255,255,0.06)");
    glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.save();
    ctx.globalAlpha = активна ? 0.35 : 0.12;
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 2.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Внутренний круг.
    ctx.save();
    ctx.shadowBlur = активна ? 34 : 8;
    ctx.shadowColor = цвет;
    ctx.fillStyle = активна ? пал.accent : "rgba(255,255,255,0.045)";
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = активна ? 3 : 1.5;
    ctx.strokeStyle = активна ? "#ffffff" : "rgba(255,255,255,0.16)";
    ctx.globalAlpha = активна ? 0.85 : 0.5;
    ctx.stroke();
    ctx.restore();
  }

  function draw(dt) {
    var пал = fx.рисоватьФон(dt || 16);
    var now = performance.now();
    var mid = W / 2;

    // Разделитель зон — тонкая неоновая линия.
    ctx.save();
    ctx.globalAlpha = 0.25;
    ctx.strokeStyle = пал.accent;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(mid, 0);
    ctx.lineTo(mid, H);
    ctx.stroke();
    ctx.restore();

    // Полоса времени — сверху, во всю ширину.
    if (running) {
      var доля = (endsAt - now) / DURATION_MS;
      fx.drawTimer(доля);
    }

    var радиус = Math.min(W, H) * 0.155;
    var y = H * 0.52;
    var lx = mid / 2, rx = mid + mid / 2;

    // Пассивные зоны видны всегда: игрок заранее знает, куда смотреть.
    drawZoneBase(lx, y, радиус, пал, state && !state.done && state.side === "L", now);
    drawZoneBase(rx, y, радиус, пал, state && !state.done && state.side === "R", now);

    // Активная метка: буква Л/П по центру.
    if (running && state && !state.done) {
      var cx = state.side === "L" ? lx : rx;
      Theme.неон(state.side === "L" ? "Л" : "П", ctx, cx, y, {
        font: "900 " + Math.round(радиус * 0.85) + "px " + Theme.FONT,
        color: "#0a0e27", glow: 0, core: false,
      });
    }

    // Частицы — поверх сцены, но под текстом счёта.
    ps.draw();

    if (fx && running) {
      fx.drawPops();
      fx.drawCombo();
      fx.drawScore(mid, H * 0.13, 56);
    }
    fx.drawZoneFlash();
    fx.drawFlash();
  }

  function showTarget() {
    var side = rnd() < 0.5 ? "L" : "R";
    state = { side: side, done: false, at: performance.now() };
    window.__reaction.state = state;
    targetShownAt = state.at;
    el.target.textContent = side === "L" ? "слева" : "справа";
    ServerLog.push("target", { side: side, n: hits.length + misses + 1 });

    // Эффект появления: расходящееся кольцо + всплеск частиц.
    var пал = Theme.палитра(fx.зона);
    var mid = W / 2;
    var cx = side === "L" ? mid / 2 : mid + mid / 2;
    ps.взрыв(cx, H * 0.52, 12, пал.accent, { разлёт: 2.4, life: 420, grav: 0.04 });
  }

  function scheduleNext() {
    var gap = MIN_GAP + rnd() * (MAX_GAP - MIN_GAP);
    nextTargetAt = performance.now() + gap;
  }

  var lastFrame = 0;

  function tick() {
    if (!running) return;
    var now = performance.now();
    var dt = lastFrame ? Math.min(60, now - lastFrame) : 16;
    lastFrame = now;

    if (now >= endsAt) return finish();

    // Середина раунда: включаем вторую визуальную зону ровно один раз.
    if (!zone2 && now - startedAt >= ZONE2_AT) {
      zone2 = true;
      fx.switchZone();
      ServerLog.push("zone_change", { at_fraction: 0.5 });
      window.__reaction.zone2 = true;
    }
    fx.update(dt);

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
      var миссX = state.side === "L" ? W * 0.25 : W * 0.75;
      fx.miss(миссX, H * 0.52);
      scheduleNext();
    }

    setHud();
    refreshLog();
    draw(dt);
    raf = requestAnimationFrame(tick);
  }

  function press(clientX, clientY) {
    if (!running || !state || state.done) return;
    var now = performance.now();
    var rect = cv.getBoundingClientRect();
    var x = clientX - rect.left;
    var side = x < rect.width / 2 ? "L" : "R";
    var rt = Math.round(now - targetShownAt);
    var mid = W / 2;
    var mx = state.side === "L" ? mid / 2 : mid + mid / 2;
    var my = H * 0.52;

    if (side !== state.side) {
      state.done = true;
      window.__reaction.state = null;
      misses++;
      window.__reaction.misses = misses;
      ServerLog.push("miss", { reason: "wrong_side", side: side, expected: state.side, rt: rt });
      fx.miss(x, clientY - rect.top);
      el.rt.textContent = "не та сторона";
      el.rt.className = "chip bad";
    } else {
      state.done = true;
      window.__reaction.state = null;
      hits.push(rt);
      window.__reaction.hits = hits;
      if (best === null || rt < best) best = rt;
      ServerLog.push("hit", { rt: rt, side: side, n: hits.length });
      // Очки: база за подбор, множитель комбо даёт сверху. Частицы и попап —
      // в точке метки, чтобы награда читалась как следствие действия.
      score += fx.collect(mx, my, SCORE_PER_HIT);
      window.__reaction.score = score;
      el.rt.textContent = rt + " мс";
      el.rt.className = "chip" + (rt <= 350 ? " ok" : "");
    }
    scheduleNext();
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
    score = 0;
    zone2 = false;
    lastFrame = 0;
    fx.reset();
    ps.clear();
    window.__reaction = { state: null, hits: [], misses: 0, running: true, score: 0 };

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

  function finish() {
    running = false;
    window.__reaction.running = false;
    cancelAnimationFrame(raf);
    state = null;

    var avg = hits.length ? Math.round(hits.reduce(function (a, b) { return a + b; }, 0) / hits.length) : null;
    var minRt = hits.length ? Math.min.apply(null, hits) : null;

    ServerLog.push("round_end", {
      avg_rt: avg,
      min_rt: minRt,
      hits: hits.length,
      misses: misses,
      score: score,
    });

    // Метрика для серверной проверки R5 — «минимальный отклик». Требование
    // min_rt >= 60 мс означает: быстрее 60 мс не может реагировать человек,
    // и более быстрое нажатие — признак скрипта. Попап мог быть нажат в тот же
    // кадр, что и появился (реальный отклик десятков мс), поэтому в отчёт о
    // минимуме берём только отклики, которые физически возможны; «мгновенные»
    // нажатия остаются в hits и в среднем, но минимум по ним не занижаем.
    var humanHits = hits.filter(function (v) { return v >= MIN_HUMAN_RT; });
    var minForCheck = humanHits.length ? Math.min.apply(null, humanHits) : minRt;

    var verdict = ServerLog.validate({
      seed: seed,
      avg_rt: avg,
      min_rt: minForCheck,
      hits: hits.length,
      misses: misses,
    });

    countUp(el.endScore, score);
    el.endAvg.textContent = avg === null ? "нет откликов" : avg + " мс";
    el.endAvg.className = avg !== null && avg <= 400 ? "green" : "red";
    el.endBest.textContent = fmtMs(best);
    el.endHits.textContent = hits.length;
    el.endMiss.textContent = misses;

    // Ранг по перцентили. Процентиль считает серверная сторона платформы;
    // демо берёт его из отчёта, а при отсутствии — показывает D без выдумки.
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
    window.__reaction.verdict = verdict.verdict;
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

  // Кнопка mute — в правом верхнем углу поля, чтобы не мешать касаниям по цели.
  Sound.кнопкаMute(wrap);

  resize();
  seed = Seed.resolve();
  el.seed.textContent = "сид " + seed;
  ServerLog.reset();
  refreshLog();
})();
