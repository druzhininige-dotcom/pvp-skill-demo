/*
 * Система частиц: взрывы при событиях, шлейф за движущимся объектом,
 * фоновые звёзды с parallax.
 *
 * Требования, которым этот файл подчиняется:
 *   — частица круглая, 3–8 px, гаснет по alpha за 400–800 мс;
 *   — гравитация 0.1–0.3 px/кадр², считается от кадра 60 FPS;
 *   — одновременно на экране не больше заданного лимита: на телефоне
 *     тысяча частиц роняет FPS, а «сочность» от них не растёт;
 *   — фоновые звёзды живут отдельным слоем и двигаются медленнее игровых
 *     (parallax): два слоя дают глубину.
 */
(function (global) {
  "use strict";

  var МАКС = 420;          // жёсткий предел активных частиц
  var СКОРОСТЬ_КАДРА = 16.667;

  function Particle(x, y, vx, vy, size, color, life, grav) {
    this.x = x;
    this.y = y;
    this.vx = vx;
    this.vy = vy;
    this.size = size;
    this.color = color;
    this.alpha = 1;
    this.life = life;      // мс до полного исчезновения
    this.age = 0;
    this.grav = grav === undefined ? 0.18 : grav;
  }

  Particle.prototype.update = function (dt) {
    var к = dt / СКОРОСТЬ_КАДРА;
    this.age += dt;
    this.x += this.vx * к;
    this.y += this.vy * к;
    this.vy += this.grav * к;
    this.vx *= Math.pow(0.985, к);   // воздух: частица не летит вечно
    this.alpha = Math.max(0, 1 - this.age / this.life);
  };

  Particle.prototype.draw = function (ctx) {
    if (this.alpha <= 0.02) return;
    ctx.globalAlpha = this.alpha;
    ctx.fillStyle = this.color;
    ctx.beginPath();
    ctx.arc(this.x, this.y, this.size * (0.35 + 0.65 * this.alpha), 0, Math.PI * 2);
    ctx.fill();
  };

  function ParticleSystem(ctx) {
    this.ctx = ctx;
    this.list = [];
    this.звёзды = [];
    this.W = 0;
    this.H = 0;
  }

  ParticleSystem.prototype.resize = function (w, h) {
    var было = this.W;
    this.W = w;
    this.H = h;
    if (было !== w || !this.звёзды.length) this.создатьЗвёзды();
  };

  /* Фоновые звёзды: 40 точек в двух слоях. Слой 1 — дальний (мельче, медленнее). */
  ParticleSystem.prototype.создатьЗвёзды = function () {
    this.звёзды.length = 0;
    var n = 42;
    for (var i = 0; i < n; i++) {
      var слой = i % 3 === 0 ? 1 : 2;
      this.звёзды.push({
        x: Math.random() * this.W,
        y: Math.random() * this.H,
        r: слой === 1 ? 0.8 + Math.random() * 0.7 : 1.4 + Math.random() * 1.4,
        слой: слой,
        alpha: 0.25 + Math.random() * 0.5,
        фаза: Math.random() * Math.PI * 2,
        скорость: слой === 1 ? 0.05 : 0.14,
      });
    }
  };

  /* Взрыв: n частиц разлетаются в случайные стороны. */
  ParticleSystem.prototype.взрыв = function (x, y, n, color, opts) {
    opts = opts || {};
    n = n || 18;
    var разлёт = opts.разлёт || 3.6;
    var жить = opts.life || 520 + Math.random() * 260;
    for (var i = 0; i < n; i++) {
      if (this.list.length >= МАКС) break;
      var a = Math.random() * Math.PI * 2;
      var v = разлёт * (0.35 + Math.random() * 0.9);
      this.list.push(new Particle(
        x, y,
        Math.cos(a) * v, Math.sin(a) * v,
        opts.малый ? 1.5 + Math.random() * 2 : 3 + Math.random() * 5,
        color,
        жить * (0.7 + Math.random() * 0.6),
        opts.grav === undefined ? 0.18 : opts.grav
      ));
    }
  };

  /* Направленный вылет: частица летит в заданную сторону (шлейф, искры). */
  ParticleSystem.prototype.искра = function (x, y, vx, vy, color, size, life) {
    if (this.list.length >= МАКС) return;
    this.list.push(new Particle(x, y, vx, vy, size || 3, color, life || 380, 0.05));
  };

  /* Шлейф: полупрозрачные копии за движущимся объектом. */
  ParticleSystem.prototype.шлейф = function (x, y, color, dir, size) {
    if (this.list.length >= МАКС) return;
    var назад = -0.9;
    var р = 0.6 + Math.random() * 0.8;
    this.list.push(new Particle(
      x + (Math.random() - 0.5) * size * 0.6,
      y + (Math.random() - 0.5) * size * 0.6,
      (dir ? dir.x : 0) * назад * р + (Math.random() - 0.5) * 0.5,
      (dir ? dir.y : 0) * назад * р + (Math.random() - 0.5) * 0.5,
      2 + Math.random() * 2.5,
      color,
      300 + Math.random() * 220,
      0
    ));
  };

  ParticleSystem.prototype.update = function (dt) {
    var i;
    for (i = this.list.length - 1; i >= 0; i--) {
      this.list[i].update(dt);
      if (this.list[i].alpha <= 0.02) this.list.splice(i, 1);
    }
    // Звёзды дрейфуют вверх и чуть вправо, каждый слой со своей скоростью.
    for (i = 0; i < this.звёзды.length; i++) {
      var z = this.звёзды[i];
      z.y -= z.скорость * dt / СКОРОСТЬ_КАДРА;
      z.x += z.скорость * 0.25 * dt / СКОРОСТЬ_КАДРА;
      if (z.y < -4) { z.y = this.H + 4; z.x = Math.random() * this.W; }
      if (z.x > this.W + 4) z.x = -4;
      z.фаза += dt / 700;
    }
  };

  /* Слой фона рисуется ПЕРВЫМ, до игровых объектов. */
  ParticleSystem.prototype.drawФон = function (color) {
    var ctx = this.ctx;
    ctx.save();
    for (var i = 0; i < this.звёзды.length; i++) {
      var z = this.звёзды[i];
      var мерцание = 0.65 + 0.35 * Math.sin(z.фаза);
      ctx.globalAlpha = z.alpha * мерцание * (z.слой === 1 ? 0.7 : 1);
      ctx.fillStyle = color || "#00f0ff";
      ctx.beginPath();
      ctx.arc(z.x, z.y, z.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  /* Игровые частицы рисуются ПОСЛЕ объектов, со свечением. */
  ParticleSystem.prototype.draw = function (glow) {
    var ctx = this.ctx;
    ctx.save();
    if (glow !== false) {
      ctx.shadowBlur = 12;
      ctx.shadowColor = "#00f0ff";
    }
    for (var i = 0; i < this.list.length; i++) this.list[i].draw(ctx);
    ctx.restore();
  };

  ParticleSystem.prototype.clear = function () {
    this.list.length = 0;
  };

  ParticleSystem.prototype.штук = function () {
    return this.list.length;
  };

  global.Particles = {
    create: function (ctx) { return new ParticleSystem(ctx); },
    Particle: Particle,
    МАКС: МАКС,
  };
})(window);
