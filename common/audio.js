/*
 * Звук: короткие синтетические сигналы через Web Audio API.
 *
 * Почему синтез, а не файлы: ни одного внешнего ассета — страница грузится
 * мгновенно, а звук одинаков на всех устройствах. Осциллятор + огибающая
 * (attack 10 мс, decay 100 мс, sustain 0, release 200 мс).
 *
 * Браузеры не дают запустить AudioContext до первого касания — поэтому
 * контекст создаётся лениво, по первому действию игрока, и только тогда.
 * Кнопка mute в углу помнит выбор в localStorage.
 */
(function (global) {
  "use strict";

  var АТАКА = 0.01;
  var ЗАТУХАНИЕ = 0.1;
  var ХВОСТ = 0.2;

  var ctx = null;
  var выключен = false;

  try {
    выключен = localStorage.getItem("demo_sound_off") === "1";
  } catch (e) { /* приватный режим — звук по умолчанию включён */ }

  function контекст() {
    if (ctx) return ctx;
    var AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
    } catch (e) {
      return null;
    }
    return ctx;
  }

  /* Один тон: частота, длительность, форма волны, громкость. */
  function тон(частота, длительность, форма, громкость) {
    if (выключен) return;
    var c = контекст();
    if (!c) return;
    if (c.state === "suspended" && c.resume) c.resume();

    var t0 = c.currentTime;
    var осц = c.createOscillator();
    var усил = c.createGain();

    осц.type = форма || "sine";
    осц.frequency.setValueAtTime(частота, t0);
    // Лёгкое скольжение вниз: звук «падает», а не гудит ровно.
    осц.frequency.exponentialRampToValueAtTime(Math.max(40, частота * 0.72), t0 + длительность);

    усил.gain.setValueAtTime(0.0001, t0);
    усил.gain.exponentialRampToValueAtTime(Math.max(0.0002, громкость || 0.12), t0 + АТАКА);
    усил.gain.exponentialRampToValueAtTime(0.0001, t0 + ЗАТУХАНИЕ + длительность);
    // Хвост: сигнал дотягивает тишиной, без щелчка на обрыве.
    усил.gain.linearRampToValueAtTime(0, t0 + длительность + ХВОСТ);

    осц.connect(усил);
    усил.connect(c.destination);
    осц.start(t0);
    осц.stop(t0 + длительность + ХВОСТ + 0.02);
  }

  /* Два тона подряд — «успех» звучит богаче одиночного. */
  function двойной(ч1, ч2, длительность, громкость) {
    тон(ч1, длительность, "triangle", громкость);
    setTimeout(function () { тон(ч2, длительность * 0.9, "triangle", громкость * 0.85); }, 55);
  }

  var ЗВУКИ = {
    hit: function () { тон(880, 0.09, "square", 0.09); },
    // Комбо растёт — тон ползёт вверх вместе с множителем.
    combo: function (mult) {
      var ч = 660 + Math.min(8, mult) * 70;
      двойной(ч, ч * 1.35, 0.08, 0.1);
    },
    eat: function () { тон(660, 0.07, "triangle", 0.11); },
    miss: function () { тон(180, 0.12, "sawtooth", 0.07); },
    zone: function () { двойной(420, 630, 0.14, 0.09); },
    death: function () { тон(220, 0.28, "sawtooth", 0.13); },
    finish: function () { двойной(520, 780, 0.16, 0.1); },
    click: function () { тон(520, 0.05, "sine", 0.07); },
  };

  function играть(имя, аргумент) {
    var ф = ЗВУКИ[имя];
    if (!ф) return;
    try { ф(аргумент); } catch (e) { /* звук не должен ронять игру */ }
  }

  /* Кнопка mute: одна на страницу, ставится в правый верхний угол поля. */
  function кнопкаMute(родитель) {
    if (!родитель) return null;
    var b = document.createElement("button");
    b.type = "button";
    b.className = "mute";
    b.setAttribute("aria-label", "звук");
    var рисовать = function () {
      b.textContent = выключен ? "звук выкл" : "звук вкл";
      b.classList.toggle("off", выключен);
    };
    b.addEventListener("click", function (e) {
      e.stopPropagation();
      e.preventDefault();
      выключен = !выключен;
      try { localStorage.setItem("demo_sound_off", выключен ? "1" : "0"); } catch (err) {}
      if (!выключен) тон(620, 0.06, "sine", 0.08);
      рисовать();
    });
    рисовать();
    родитель.appendChild(b);
    return b;
  }

  global.Sound = {
    играть: играть,
    кнопкаMute: кнопкаMute,
    выключен: function () { return выключен; },
    // Для приёмки: звук не должен мешать, поэтому его можно погасить из теста.
    погасить: function (v) { выключен = !!v; },
  };
})(window);
