/*
 * Визуальный слой игр: фон, неоновые попапы, комбо, screen shake, ранг.
 *
 * Правила, которым этот файл подчиняется (визуальный стандарт по референсу):
 *   1. Попап появляется В ТОЧКЕ события и улетает вверх — игрок видит связь
 *      действия и награды, а не «где-то в углу появилась цифра».
 *   2. Комбо-множитель — отдельный объект, а не текст в счётчике: растёт при
 *      подряд идущих подборах, сбрасывается по бездействию.
 *   3. На экране во время раунда — ТОЛЬКО очки. Ни рублей, ни призовых.
 *      Деньги появляются исключительно на экране результата и только формулировкой
 *      «приз за занятое место из фонда взносов».
 *   4. Механика здесь не живёт. Модуль рисует то, что ему передали, и умеет
 *      ровно три ответа: collect / miss / switchZone.
 */
(function (global) {
  "use strict";

  var COMBO_WINDOW_MS = 6000;    // без подбора дольше — комбо сбрасывается
  var COMBO_STEP = 3;            // каждые 3 подбора подряд — следующий множитель
  var ZONE_FADE_MS = 500;        // плавный переход палитры, по ТЗ

  function FX(ctx) {
    this.ctx = ctx;
    this.W = 0;
    this.H = 0;
    this.частицы = null;
    this.попапы = [];
    this.combo = 0;
    this.mult = 1;
    this.lastGainAt = 0;
    this.зона = 0;               // 0..1, текущее положение палитры
    this.зонаЦель = 0;           // 0 или 1
    this.зонаВспышка = 0;
    this.тряска = 0;
    this.тряскаСила = 0;
    this.вспышка = 0;
    this.вспышкаЦвет = "#ffffff";
    this.вспышкаЗатухание = 220;
    this.показанное = 0;         // счёт для count-up
    this.цельСчёта = 0;
    this.комбоBump = 0;
    this.время = 0;
  }

  FX.prototype.resize = function (w, h) {
    this.W = w;
    this.H = h;
    if (this.частицы) this.частицы.resize(w, h);
  };

  FX.prototype.подключитьЧастицы = function (ps) {
    this.частицы = ps;
    if (this.W && this.H) ps.resize(this.W, this.H);
  };

  FX.prototype.reset = function () {
    this.попапы.length = 0;
    this.combo = 0;
    this.mult = 1;
    this.lastGainAt = 0;
    this.зона = 0;
    this.зонаЦель = 0;
    this.зонаВспышка = 0;
    this.тряска = 0;
    this.вспышка = 0;
    this.показанное = 0;
    this.цельСчёта = 0;
    this.комбоBump = 0;
    if (this.частицы) this.частицы.clear();
  };

  /* ---------------- фон ---------------- */

  /* Анимированный градиент + звёзды. Вызывается первым в каждом кадре. */
  FX.prototype.рисоватьФон = function (dt) {
    var ctx = this.ctx;
    this.время += dt || 16;
    var пал = Theme.палитра(this.зона);
    var t = this.время / 1000;

    var g = ctx.createLinearGradient(
      0, 0,
      this.W * (0.6 + 0.15 * Math.sin(t * 0.25)),
      this.H * (0.8 + 0.1 * Math.cos(t * 0.19))
    );
    g.addColorStop(0, пал.bg1);
    g.addColorStop(0.55, Theme.смешать(пал.bg1, пал.bg2, 0.55));
    g.addColorStop(1, пал.bg2);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.W, this.H);

    if (this.частицы) this.частицы.drawФон(пал.star);
    return пал;
  };

  /* ---------------- события ---------------- */

  /* Подбор награды: частицы, попап «+N», тряска на комбо, звук. */
  FX.prototype.collect = function (x, y, base) {
    var now = performance.now();
    if (this.lastGainAt && now - this.lastGainAt > COMBO_WINDOW_MS) {
      this.combo = 0;
      this.mult = 1;
    }
    this.lastGainAt = now;
    this.combo += 1;
    var новый = 1 + Math.floor(this.combo / COMBO_STEP);
    var вырос = новый > this.mult;
    this.mult = новый;
    if (вырос) this.комбоBump = 1;

    var value = Math.round(base * this.mult);
    this.цельСчёта += value;

    var пал = Theme.палитра(this.зона);
    var цвет = this.mult > 1 ? пал.accent2 : пал.accent;
    this.попап(x, y, "+" + Theme.число(value), цвет, this.mult > 1 ? 1.25 : 1);
    if (this.частицы) {
      this.частицы.взрыв(x, y, вырос ? 24 : 18, цвет, { разлёт: 3.8 });
    }
    this.тряхнуть(вырос ? 4 : 2.5, 150);
    Sound.играть(вырос ? "combo" : "hit", this.mult);

    if (this.попапы.length > 12) this.попапы.shift();
    return value;
  };

  /* Промах: комбо сбрасывается, множитель к 1, короткий «минус» звуком. */
  FX.prototype.miss = function (x, y) {
    this.combo = 0;
    this.mult = 1;
    this.lastGainAt = 0;
    var пал = Theme.палитра(this.зона);
    if (x !== undefined && y !== undefined) {
      this.попап(x, y, "промах", пал.pink, 1);
      if (this.частицы) this.частицы.взрыв(x, y, 10, пал.pink, { разлёт: 2.4, grav: 0.3 });
    }
    Sound.играть("miss");
  };

  /* Смерть в Snake: крупный взрыв, тряска, красная вспышка. */
  FX.prototype.смерть = function (x, y) {
    var пал = Theme.палитра(this.зона);
    if (this.частицы) {
      this.частицы.взрыв(x, y, 40, пал.pink, { разлёт: 5.5, grav: 0.22 });
      this.частицы.взрыв(x, y, 18, "#ffffff", { разлёт: 3, life: 320 });
    }
    this.тряхнуть(8, 300);
    this.вспыхнуть("#ff0044", 0.3, 260);
    Sound.играть("death");
  };

  /* Смена визуальной зоны: палитра уезжает за 500 мс, плюс волна частиц. */
  FX.prototype.switchZone = function () {
    this.зонаЦель = 1;
    this.зонаВспышка = 1;
    Sound.играть("zone");
    if (this.частицы) {
      // Вторая зона = розово-золотой набор; цвет берём у конечной палитры,
      // а не у «сырого» массива — иначе волна повторит палитру первой зоны.
      var конечная = Theme.палитра(1);
      for (var i = 0; i < 6; i++) {
        this.частицы.взрыв(
          Math.random() * this.W,
          Math.random() * this.H,
          6, конечная.pink, { разлёт: 1.6, life: 700, grav: 0.02 }
        );
      }
    }
  };

  /* Тряска экрана: сила в пикселях, длительность в миллисекундах. */
  FX.prototype.тряхнуть = function (сила, мс) {
    this.тряскаСила = Math.max(this.тряскаСила, сила);
    this.тряска = Math.max(this.тряска, мс);
  };

  FX.prototype.вспыхнуть = function (цвет, альфа, мс) {
    this.вспышкаЦвет = цвет;
    this.вспышка = Math.max(this.вспышка, альфа);
    this.вспышкаЗатухание = мс || 220;
  };

  FX.prototype.попап = function (x, y, текст, цвет, масштаб) {
    this.попапы.push({
      x: x, y: y, t0: performance.now(), life: 800,
      text: текст, color: цвет, scale: масштаб || 1,
    });
  };

  /* ---------------- обновление ---------------- */

  FX.prototype.update = function (dt) {
    var now = performance.now();
    for (var i = this.попапы.length - 1; i >= 0; i--) {
      if (now - this.попапы[i].t0 > this.попапы[i].life) this.попапы.splice(i, 1);
    }
    // Палитра подъезжает к цели за 500 мс — плавно, без щелчка.
    if (this.зона !== this.зонаЦель) {
      var шаг = dt / ZONE_FADE_MS;
      this.зона = this.зонаЦель > this.зона
        ? Math.min(this.зонаЦель, this.зона + шаг)
        : Math.max(this.зонаЦель, this.зона - шаг);
    }
    if (this.зонаВспышка > 0) this.зонаВспышка = Math.max(0, this.зонаВспышка - dt / 700);
    if (this.тряска > 0) this.тряска = Math.max(0, this.тряска - dt);
    if (this.вспышка > 0) this.вспышка = Math.max(0, this.вспышка - dt / (this.вспышкаЗатухание || 220));
    if (this.комбоBump > 0) this.комбоBump = Math.max(0, this.комбоBump - dt / 260);

    // Счёт «догоняет» цель: число на экране растёт плавно, а не прыгает.
    if (this.показанное !== this.цельСчёта) {
      this.показанное = Tween.кцели(this.показанное, this.цельСчёта, dt, 0.22);
      if (Math.abs(this.показанное - this.цельСчёта) < 1) this.показанное = this.цельСчёта;
    }

    if (this.combo > 0 && now - this.lastGainAt > COMBO_WINDOW_MS) {
      this.combo = 0;
      this.mult = 1;
    }
    if (this.частицы) this.частицы.update(dt);
  };

  /* Тряска: вызывается вокруг отрисовки игрового слоя. */
  FX.prototype.начатьКадрСцены = function () {
    this.ctx.save();
    if (this.тряска > 0) {
      var к = this.тряска / 200;
      var с = this.тряскаСила * Math.min(1, к);
      this.ctx.translate(
        (Math.random() - 0.5) * 2 * с,
        (Math.random() - 0.5) * 2 * с
      );
    }
  };

  FX.prototype.закончитьКадрСцены = function () {
    this.ctx.restore();
  };

  /* ---------------- отрисовка ---------------- */

  /* Попапы «+N»: scale 0.5→1.2→1, подъём на 80 px, затухание. */
  FX.prototype.drawPops = function () {
    var ctx = this.ctx, now = performance.now();
    for (var i = 0; i < this.попапы.length; i++) {
      var p = this.попапы[i];
      var k = (now - p.t0) / p.life;
      if (k < 0 || k > 1) continue;
      var альфа = k < 0.65 ? 1 : 1 - (k - 0.65) / 0.35;
      var y = p.y - 80 * Tween.easeOutCubic(k);
      var масштаб = p.scale * (k < 0.22 ? 0.5 + 2.5 * k : Tween.overshoot((k - 0.22) / 0.3));
      var размер = Math.round(38 * масштаб);
      Theme.неон(p.text, ctx, p.x, y, {
        font: "900 " + размер + "px " + Theme.FONT,
        color: p.color, glow: 22, alpha: Math.max(0, альфа),
      });
    }
  };

  /* Комбо-множитель: отдельный объект справа, пульсирует при росте. */
  FX.prototype.drawCombo = function () {
    if (this.mult <= 1) return;
    var ctx = this.ctx;
    var пал = Theme.палитра(this.зона);
    var w = 116, h = 52;
    var x = this.W - w - 16, y = 16;
    var пульс = 1 + 0.06 * Math.sin(performance.now() / 160) + 0.22 * this.комбоBump;

    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    ctx.scale(пульс, пульс);
    ctx.translate(-(x + w / 2), -(y + h / 2));
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = "rgba(10,14,39,0.55)";
    GameFX.roundRect(ctx, x, y, w, h, 16);
    ctx.fill();
    ctx.shadowBlur = 18;
    ctx.shadowColor = пал.accent2;
    ctx.strokeStyle = пал.accent2;
    ctx.lineWidth = 2;
    GameFX.roundRect(ctx, x, y, w, h, 16);
    ctx.stroke();
    ctx.restore();

    Theme.неон("x" + this.mult, ctx, x + w / 2, y + h / 2 + 1, {
      font: "900 28px " + Theme.FONT,
      color: пал.accent2, glow: 18,
    });
  };

  /* Крупный счёт — главное число экрана. Значение анимируется count-up. */
  FX.prototype.drawScore = function (cx, cy, размер) {
    var пал = Theme.палитра(this.зона);
    var r = размер || 52;
    Theme.неон(Theme.число(this.показанное), this.ctx, cx, cy, {
      font: "900 " + r + "px " + Theme.FONT,
      color: пал.accent, glow: 24,
    });
  };

  /* Доля времени раунда — полоса прогресса сверху. */
  FX.prototype.drawTimer = function (доля) {
    var ctx = this.ctx;
    var пал = Theme.палитра(this.зона);
    var h = 5;
    ctx.save();
    ctx.fillStyle = "rgba(255,255,255,0.10)";
    ctx.fillRect(0, 0, this.W, h);
    ctx.shadowBlur = 14;
    ctx.shadowColor = доля < 0.2 ? пал.pink : пал.accent;
    ctx.fillStyle = доля < 0.2 ? пал.pink : пал.accent;
    ctx.fillRect(0, 0, this.W * Math.max(0, Math.min(1, доля)), h);
    ctx.restore();
  };

  /* Вспышка смены зоны — поверх сцены. */
  FX.prototype.drawZoneFlash = function () {
    if (this.зонаВспышка <= 0) return;
    var ctx = this.ctx;
    var пал = Theme.палитра(1);
    ctx.save();
    ctx.globalAlpha = this.зонаВспышка * 0.45;
    var g = ctx.createLinearGradient(0, 0, 0, this.H);
    g.addColorStop(0, пал.pink);
    g.addColorStop(1, "rgba(255,0,170,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.W, this.H);
    ctx.restore();
  };

  /* Белая/цветная вспышка поверх всего — критическое событие. */
  FX.prototype.drawFlash = function () {
    if (this.вспышка <= 0) return;
    var ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = this.вспышка;
    ctx.fillStyle = this.вспышкаЦвет;
    ctx.fillRect(0, 0, this.W, this.H);
    ctx.restore();
  };

  /* Ранг по перцентилю: S > 95, A > 80, B > 60, C > 40, D — остальное. */
  function ранг(процент) {
    var p = Number(процент);
    if (!isFinite(p)) return { буква: "D", цвет: "#8a8f9c", подпись: "новичок" };
    if (p > 95) return { буква: "S", цвет: "#ffd700", подпись: "легенда" };
    if (p > 80) return { буква: "A", цвет: "#00f0ff", подпись: "мастер" };
    if (p > 60) return { буква: "B", цвет: "#00ff88", подпись: "уверенно" };
    if (p > 40) return { буква: "C", цвет: "#ffffff", подпись: "средне" };
    return { буква: "D", цвет: "#8a8f9c", подпись: "новичок" };
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  global.GameFX = {
    create: function (ctx) { return new FX(ctx); },
    roundRect: roundRect,
    ранг: ранг,
    COMBO_WINDOW_MS: COMBO_WINDOW_MS,
  };
})(window);
