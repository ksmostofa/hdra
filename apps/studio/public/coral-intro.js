/*
 * hdra intro — the coral mark grows from its base, branch by branch, white on black.
 * coral-growth.png: R = precomputed growth time (geodesic distance from the trunk base minus
 * a fraction of edge distance, so each branch tip grows as a rounded lobe), G = coverage.
 * Growth runs in a Worker on an OffscreenCanvas so it stays smooth while the 3D engine boots;
 * falls back to the main thread where OffscreenCanvas is unavailable.
 */
(function () {
  'use strict';
  var root = document.getElementById('hydra-intro');
  var canvas = document.getElementById('hi-canvas');
  if (!root || !canvas) return;

  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var GROW = 1.1;
  var SRC = '/coral-growth.png';
  var start = performance.now();
  var grown = false;
  var wantDismiss = false;
  var done = false;
  var alive = true;
  var swayRaf = 0;

  function onGrown() {
    if (grown) return;
    grown = true;
    // once grown, a slow living sway of the whole mark (compositor-only transform)
    var s0 = performance.now();
    (function sway(now) {
      if (!alive) return;
      var a = Math.sin((now - s0) / 1000 * 0.9) * 0.6;
      canvas.style.transform = 'rotate(' + a.toFixed(3) + 'deg)';
      swayRaf = requestAnimationFrame(sway);
    })(s0);
    if (wantDismiss) leave();
  }

  // Preferred path: grow off the main thread
  var usedWorker = false;
  if (!reduce && canvas.transferControlToOffscreen && typeof Worker === 'function') {
    try {
      var off = canvas.transferControlToOffscreen();
      var worker = new Worker('/coral-intro-worker.js');
      worker.onmessage = function (e) {
        if (e.data.type === 'grown' || e.data.type === 'failed') onGrown();
      };
      worker.postMessage({ type: 'start', canvas: off, src: SRC, elapsed: 0, reduce: reduce }, [off]);
      usedWorker = true;
    } catch (err) {
      usedWorker = false;
    }
  }

  // Fallback: main-thread growth
  if (!usedWorker) {
    var ctx = canvas.getContext('2d');
    var img = new Image();
    img.onload = function () {
      var W = img.naturalWidth, H = img.naturalHeight;
      canvas.width = W;
      canvas.height = H;
      var o = document.createElement('canvas');
      o.width = W;
      o.height = H;
      var oc = o.getContext('2d', { willReadFrequently: true });
      oc.drawImage(img, 0, 0);
      var field = oc.getImageData(0, 0, W, H).data;
      var out = ctx.createImageData(W, H);
      for (var i = 0; i < W * H; i++) {
        out.data[i * 4] = out.data[i * 4 + 1] = out.data[i * 4 + 2] = 255;
      }
      var t0 = performance.now();
      (function frame(now) {
        var p = reduce ? 1 : Math.min(1, (now - t0) / 1000 / GROW);
        var front = (1 - Math.pow(1 - p, 2.2)) * 1.08;
        var d = out.data;
        for (var j = 0, q = 0; j < W * H; j++, q += 4) {
          var cov = field[q + 1];
          if (cov === 0) { d[q + 3] = 0; continue; }
          var a = (front - field[q] / 255) / 0.06;
          a = a < 0 ? 0 : a > 1 ? 1 : a;
          d[q + 3] = cov * a * a * (3 - 2 * a);
        }
        ctx.putImageData(out, 0, 0);
        if (p < 1) requestAnimationFrame(frame);
        else onGrown();
      })(t0);
    };
    img.onerror = onGrown;
    img.src = SRC;
  }

  function leave() {
    if (done) return;
    done = true;
    root.classList.add('hi-out');
    setTimeout(function () {
      alive = false;
      cancelAnimationFrame(swayRaf);
      root.remove();
    }, 650);
  }

  // Called by the app once the specimen is built; waits for the coral to finish growing
  window.hydraIntroDismiss = function () {
    wantDismiss = true;
    var minWait = Math.max(0, (reduce ? 400 : GROW * 1000 + 120) - (performance.now() - start));
    setTimeout(function () {
      if (grown) leave();
    }, minWait);
  };
  // Never trap the visitor behind the intro
  setTimeout(function () {
    grown = true;
    leave();
  }, 20000);
})();
