/*
 * Функции плавности для анимаций: count-up очков, всплытие попапов, пульсация.
 *
 * Отдельный файл нужен, чтобы обе игры считали одинаково: очки на экране
 * меняются одними и теми же кривыми, и визуально игры не разъезжаются.
 */
(function (global) {
  "use strict";

  function easeOutCubic(k) {
    k = Math.max(0, Math.min(1, k));
    return 1 - Math.pow(1 - k, 3);
  }

  function easeOutQuint(k) {
    k = Math.max(0, Math.min(1, k));
    return 1 - Math.pow(1 - k, 5);
  }

  function easeInOutQuad(k) {
    k = Math.max(0, Math.min(1, k));
    return k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
  }

  /* Переполнение с выбросом: 0 -> 1.2 -> 1. Для «пружинки» попапа. */
  function overshoot(k) {
    k = Math.max(0, Math.min(1, k));
    var c = 1.70158 + 1;
    return 1 + c * Math.pow(k - 1, 3) + 1.70158 * Math.pow(k - 1, 2);
  }

  /*
   * Плавно подводит текущее значение к цели. dt — миллисекунды кадра.
   * Возвращает новое значение. Скорость задаётся долей: 0.2 — быстро, 0.06 — мягко.
   */
  function кцели(текущее, цель, dt, скорость) {
    var s = скорость || 0.2;
    var шаг = 1 - Math.pow(1 - s, dt / 16.667);
    var v = текущее + (цель - текущее) * шаг;
    if (Math.abs(цель - v) < 0.6) return цель;
    return v;
  }

  global.Tween = {
    easeOutCubic: easeOutCubic,
    easeOutQuint: easeOutQuint,
    easeInOutQuad: easeInOutQuad,
    overshoot: overshoot,
    кцели: кцели,
  };
})(window);
