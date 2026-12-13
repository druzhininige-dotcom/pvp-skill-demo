/*
 * Детерминированный генератор псевдослучайных чисел — имитация серверного сида.
 *
 * Идея демо: в настоящей платформе сервер выдаёт каждому соревнованию SEED (32-битное
 * число), и вся последовательность задач у обоих игроков строится от него. Тогда оба
 * игрока проходят одинаковые условия, а клиент не может подменить сценарий.
 *
 * Здесь SEED берётся из адресной строки (?seed=12345) — чтобы на демонстрации можно
 * было показать: с одним и тем же сидом порядок целей совпадает у всех устройств.
 *
 * Алгоритм — mulberry32: 32-битное состояние, быстрый, полностью детерминированный.
 */
(function (root) {
  "use strict";

  function mulberry32(a) {
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function seedFromUrl() {
    var p = new URLSearchParams(window.location.search);
    var raw = p.get("seed");
    if (raw === null || raw === "") return null;
    var n = parseInt(raw, 10);
    return isFinite(n) ? (n >>> 0) : null;
  }

  function newSeed() {
    // «Серверный» сид: 32 бита от системного источника случайности.
    var buf = new Uint32Array(1);
    (window.crypto || window.msCrypto).getRandomValues(buf);
    return buf[0] >>> 0;
  }

  root.Seed = {
    mulberry32: mulberry32,
    fromUrl: seedFromUrl,
    fresh: newSeed,
    /** seed из URL, иначе новый — и он же показывается в интерфейсе */
    resolve: function () {
      var s = seedFromUrl();
      return s === null ? newSeed() : s;
    },
  };
})(window);
