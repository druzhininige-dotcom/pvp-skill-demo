/*
 * «Серверный протокол» — имитация валидации результата.
 *
 * В настоящей платформе клиент не сообщает результат, а присылает поток событий с
 * таймстампами; сервер пересчитывает их и решает, засчитывать раунд или нет. Здесь
 * тот же принцип, но сервер — этот файл: он хранит журнал, проверяет инварианты и
 * выносит вердикт.
 *
 * Инварианты, которые проверяются:
 *   R1  первый и последний таймстамп различаются не меньше чем на 1 мс;
 *   R2  нет событий «из будущего» (таймстамп позже текущего момента);
 *   R3  шаг между соседними событиями не отрицательный;
 *   R4  число откликов не меньше числа промахов (иначе журнал неполный);
 *   R5  результат не превосходит физический предел (мс на отклик > 60 мс).
 *
 * Вердикт: valid / suspicious / invalid. Он не влияет на игру — только на вывод,
 * ровно как на реальной платформе, где вердикт выносит сервер, а не клиент.
 */
(function (root) {
  "use strict";

  var started = 0;
  var events = [];

  function now() {
    return performance.timeOrigin + performance.now();
  }

  function reset() {
    started = now();
    events = [];
  }

  function push(type, data) {
    var t = now();
    events.push({
      t: t,
      dt: events.length ? Math.round(t - events[events.length - 1].t) : 0,
      type: type,
      data: data || null,
    });
    return events[events.length - 1];
  }

  function validate(summary) {
    var checks = [];
    function check(code, ok, note) {
      checks.push({ code: code, ok: !!ok, note: note });
    }

    var first = events.length ? events[0].t : 0;
    var last = events.length ? events[events.length - 1].t : 0;

    check("R1", events.length >= 3 && last - first >= 1,
      "длительность журнала " + Math.round(last - first) + " мс");

    var future = events.filter(function (e) { return e.t > now() + 50; }).length;
    check("R2", future === 0, "событий из будущего: " + future);

    var backwards = events.filter(function (e) { return e.dt < 0; }).length;
    check("R3", backwards === 0, "обратный ход времени: " + backwards);

    var hits = events.filter(function (e) { return e.type === "hit"; }).length;
    var misses = events.filter(function (e) { return e.type === "miss"; }).length;
    check("R4", hits >= misses, "откликов " + hits + ", промахов " + misses);

    var ok5 = true;
    if (summary && typeof summary.min_rt === "number") {
      ok5 = summary.min_rt >= 60;
    }
    check("R5", ok5, summary && summary.min_rt ? "минимальный отклик " + summary.min_rt + " мс" : "метрика не передана");

    var failed = checks.filter(function (c) { return !c.ok; });
    var verdict = failed.length === 0 ? "valid" : (failed.length === 1 ? "suspicious" : "invalid");
    return {
      verdict: verdict,
      checks: checks,
      events: events.length,
      seed: summary ? summary.seed : null,
      summary: summary || null,
    };
  }

  /** Журнал как текст — его показываем в интерфейсе и копируем инвестору. */
  function dump() {
    return events.map(function (e, i) {
      var d = e.data ? " " + JSON.stringify(e.data) : "";
      return (
        String(i + 1).padStart(3, "0") +
        "  +" + String(e.dt).padStart(5, " ") + " мс  " +
        e.type.padEnd(8, " ") + d
      );
    }).join("\n");
  }

  root.ServerLog = {
    reset: reset,
    push: push,
    validate: validate,
    dump: dump,
    elapsed: function () { return Math.round(now() - started); },
    count: function () { return events.length; },
  };
})(window);
