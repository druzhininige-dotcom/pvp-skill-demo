/*
 * Палитра и базовые утилиты визуального слоя.
 *
 * Зачем отдельный файл: обе игры должны выглядеть как один продукт, а не как
 * два разных демо. Палитра, шрифт, форматирование чисел и отрисовка неонового
 * текста живут в одном месте — правка здесь меняет обе игры разом.
 *
 * Зоны: с середины раунда палитра плавно (500 мс) уходит из cyan-набора
 * в pink-набор. Переход делает этот модуль, игры только спрашивают цвет.
 */
(function (global) {
  "use strict";

  var FONT = "'Orbitron', 'Russo One', 'Segoe UI', system-ui, sans-serif";

  // Наборы зон. Первая — холодная (cyan/green), вторая — тёплая (pink/gold).
  var ЗОНЫ = [
    {
      имя: "cyan",
      bg1: "#0a0e27", bg2: "#2d1b4e",
      cyan: "#00f0ff", pink: "#ff00aa", green: "#00ff88",
      accent: "#00f0ff", accent2: "#00ff88",
      grid: "rgba(0,240,255,0.10)",
      star: "#00f0ff",
      bodyHead: "#eafcff", bodyTail: "#00b8c8",
      food: "#00ff88",
      btn: "#00f0ff",
      rankS: "#ffd700",
    },
    {
      имя: "pink",
      bg1: "#1a0b2e", bg2: "#3d1440",
      cyan: "#00f0ff", pink: "#ff00aa", green: "#00ff88",
      accent: "#ff00aa", accent2: "#ffd700",
      grid: "rgba(255,0,170,0.10)",
      star: "#ff00aa",
      bodyHead: "#ffe9fb", bodyTail: "#c8008a",
      food: "#ffd700",
      btn: "#ff00aa",
      rankS: "#ffd700",
    },
  ];

  /* Смешение двух цветов #rrggbb с коэффициентом k (0 — a, 1 — b). */
  function смешать(a, b, k) {
    var pa = hex(a), pb = hex(b);
    k = Math.max(0, Math.min(1, k));
    var r = Math.round(pa[0] + (pb[0] - pa[0]) * k);
    var g = Math.round(pa[1] + (pb[1] - pa[1]) * k);
    var bl = Math.round(pa[2] + (pb[2] - pa[2]) * k);
    return "rgb(" + r + "," + g + "," + bl + ")";
  }

  function hex(h) {
    if (h.charAt(0) === "r") {
      var m = h.match(/\d+/g);
      return [+m[0], +m[1], +m[2]];
    }
    var s = h.replace("#", "");
    return [
      parseInt(s.substr(0, 2), 16),
      parseInt(s.substr(2, 2), 16),
      parseInt(s.substr(4, 2), 16),
    ];
  }

  /* Палитра для момента t: 0 — первая зона, 1 — вторая. */
  function палитра(t) {
    var a = ЗОНЫ[0], b = ЗОНЫ[1];
    if (!t || t <= 0) return a;
    if (t >= 1) return b;
    var out = {};
    for (var k in a) {
      if (k === "имя") continue;
      out[k] = смешать(a[k], b[k], t);
    }
    out.имя = t < 0.5 ? a.имя : b.имя;
    return out;
  }

  /* Неоновый текст: свечение + заливка. shadowBlur выключаем после — иначе
   * следующие элементы получают чужое свечение. */
  function неон(текст, ctx, x, y, opts) {
    opts = opts || {};
    ctx.save();
    ctx.font = opts.font || ("800 32px " + FONT);
    ctx.textAlign = opts.align || "center";
    ctx.textBaseline = opts.baseline || "middle";
    ctx.globalAlpha = opts.alpha === undefined ? 1 : opts.alpha;
    if (opts.stroke) {
      ctx.lineWidth = opts.strokeWidth || 5;
      ctx.strokeStyle = "rgba(6,8,28,0.85)";
      ctx.strokeText(текст, x, y);
    }
    ctx.shadowBlur = opts.glow === undefined ? 20 : opts.glow;
    ctx.shadowColor = opts.color || "#00f0ff";
    ctx.fillStyle = opts.color || "#00f0ff";
    ctx.fillText(текст, x, y);
    // Второй проход без тени: буква читается чётко, свечение остаётся вокруг.
    ctx.shadowBlur = 0;
    if (opts.core !== false) {
      ctx.fillStyle = opts.core || "#ffffff";
      ctx.globalAlpha = (opts.alpha === undefined ? 1 : opts.alpha) * 0.55;
      ctx.fillText(текст, x, y);
    }
    ctx.restore();
  }

  /* Число с неразрывным пробелом в тысячах: 15400 -> «15 400». */
  function число(n) {
    var s = String(Math.round(n || 0));
    return s.replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");
  }

  global.Theme = {
    FONT: FONT,
    ЗОНЫ: ЗОНЫ,
    палитра: палитра,
    смешать: смешать,
    неон: неон,
    число: число,
  };
})(window);
