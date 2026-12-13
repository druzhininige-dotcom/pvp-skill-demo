/*
 * Визуальный слой демо: попапы «+N», комбо-множитель, вспышка смены визуальной зоны.
 *
 * Правила, которым этот файл подчиняется (ТЗ, визуальный стандарт по референсу):
 *   1. Попап появляется В ТОЧКЕ подбора и улетает вверх — игрок видит связь действия
 *      и награды, а не «где-то в углу появилась цифра».
 *   2. Комбо-множитель — отдельный объект, а не текст в счётчике: растёт при подряд
 *      идущих подборах, сбрасывается на промахе.
 *   3. На экране во время раунда — ТОЛЬКО очки. Ни рублей, ни призовых.
 *      Деньги появляются исключительно на экране результата и только формулировкой
 *      «приз за занятое место из фонда взносов».
 *
 * Модуль не знает про механику игр: он рисует то, что ему передали.
 */
(function (global) {
  "use strict";

  var COMBO_WINDOW_MS = 6000;   // без подбора дольше — комбо сбрасывается
  var COMBO_STEP = 3;           // каждые 3 подбора подряд — следующий множитель

  function FX(ctx, opts) {
    this.ctx = ctx;
    this.W = 0;
    this.H = 0;
    this.pops = [];        // активные попапы «+N»
    this.combo = 0;        // подборов подряд
    this.mult = 1;         // текущий множитель
    this.lastGainAt = 0;
    this.zoneFlash = 0;    // 0..1, затухание вспышки смены зоны
    this.zone2 = false;    // включена ли вторая визуальная зона
    this.opts = opts || {};
  }

  FX.prototype.resize = function (w, h) {
    this.W = w;
    this.H = h;
  };

  FX.prototype.reset = function () {
    this.pops.length = 0;
    this.combo = 0;
    this.mult = 1;
    this.lastGainAt = 0;
    this.zoneFlash = 0;
    this.zone2 = false;
  };

  /* Подбор награды. x, y — точка подбора в координатах canvas. */
  FX.prototype.collect = function (x, y, base) {
    var now = performance.now();
    if (this.lastGainAt && now - this.lastGainAt > COMBO_WINDOW_MS) {
      this.combo = 0;
      this.mult = 1;
    }
    this.lastGainAt = now;
    this.combo += 1;
    this.mult = 1 + Math.floor(this.combo / COMBO_STEP);

    var value = Math.round(base * this.mult);
    this.pops.push({
      x: x, y: y, t0: now, life: 900,
      text: "+" + value,
      mult: this.mult,
      size: this.mult > 1 ? 1.35 : 1,
    });
    // Не копим бесконечную стопку: на экране одновременно не больше 12 попапов.
    if (this.pops.length > 12) this.pops.shift();
    return value;
  };

  /* Промах: комбо сбрасывается, множитель возвращается к 1. */
  FX.prototype.miss = function () {
    this.combo = 0;
    this.mult = 1;
    this.lastGainAt = 0;
  };

  /* Смена визуальной зоны: вызывается ровно на середине раунда. */
  FX.prototype.switchZone = function () {
    this.zone2 = true;
    this.zoneFlash = 1;
  };

  FX.prototype.update = function (dt) {
    var now = performance.now();
    for (var i = this.pops.length - 1; i >= 0; i--) {
      if (now - this.pops[i].t0 > this.pops[i].life) this.pops.splice(i, 1);
    }
    if (this.zoneFlash > 0) this.zoneFlash = Math.max(0, this.zoneFlash - dt / 700);
    if (this.combo > 0 && now - this.lastGainAt > COMBO_WINDOW_MS) {
      this.combo = 0;
      this.mult = 1;
    }
  };

  /* Попапы «+N» — в точке подбора, улетают вверх и растворяются. */
  FX.prototype.drawPops = function () {
    var ctx = this.ctx, now = performance.now();
    for (var i = 0; i < this.pops.length; i++) {
      var p = this.pops[i];
      var k = (now - p.t0) / p.life;
      if (k < 0 || k > 1) continue;
      var alpha = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
      var y = p.y - 46 * k;
      var size = Math.round(26 * p.size * (1 + 0.1 * Math.sin(k * Math.PI)));
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.font = "800 " + size + "px 'Segoe UI', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 5;
      ctx.strokeStyle = "rgba(8,24,42,0.9)";
      ctx.strokeText(p.text, p.x, y);
      ctx.fillStyle = p.mult > 1 ? "#ffd75e" : "#b8ffd0";
      ctx.fillText(p.text, p.x, y);
      ctx.restore();
    }
  };

  /* Комбо-множитель — отдельный объект в верхнем правом углу поля. */
  FX.prototype.drawCombo = function () {
    if (this.mult <= 1) return;
    var ctx = this.ctx;
    var w = 104, h = 46, x = this.W - w - 14, y = 14;
    var pulse = 1 + 0.06 * Math.sin(performance.now() / 140);
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    ctx.scale(pulse, pulse);
    ctx.translate(-(x + w / 2), -(y + h / 2));
    ctx.fillStyle = "rgba(255,215,94,0.16)";
    roundRect(ctx, x, y, w, h, 14);
    ctx.fill();
    ctx.strokeStyle = "#ffd75e";
    ctx.lineWidth = 2;
    roundRect(ctx, x, y, w, h, 14);
    ctx.stroke();
    ctx.fillStyle = "#ffd75e";
    ctx.font = "800 26px 'Segoe UI', system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("x" + this.mult, x + w / 2, y + h / 2 + 1);
    ctx.restore();
  };

  /* Крупный счётчик над персонажем — главное число экрана. */
  FX.prototype.drawScore = function (cx, cy, score) {
    var ctx = this.ctx;
    ctx.save();
    ctx.font = "800 44px 'Segoe UI', system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 7;
    ctx.strokeStyle = "rgba(8,24,42,0.92)";
    ctx.strokeText(String(score), cx, cy);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(String(score), cx, cy);
    ctx.restore();
  };

  /* Вспышка при смене визуальной зоны. */
  FX.prototype.drawZoneFlash = function () {
    if (this.zoneFlash <= 0) return;
    var ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = this.zoneFlash * 0.55;
    var g = ctx.createLinearGradient(0, 0, 0, this.H);
    g.addColorStop(0, "rgba(255,215,94,0.9)");
    g.addColorStop(1, "rgba(255,215,94,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.W, this.H);
    ctx.restore();
  };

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
    create: function (ctx, opts) { return new FX(ctx, opts); },
    roundRect: roundRect,
    COMBO_WINDOW_MS: COMBO_WINDOW_MS,
  };
})(window);
