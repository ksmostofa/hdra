/*
 * hdra intro worker — grows the coral on an OffscreenCanvas so the animation stays smooth
 * while the main thread is busy booting the 3D engine (JS parse, shader compile, geometry).
 */
'use strict';
var ctx = null;
var field = null;
var out = null;
var W = 0;
var H = 0;
var GROW = 1.1;
var t0 = 0;

function easeOut(x) {
  return 1 - Math.pow(1 - x, 2.2);
}

function render(front) {
  var soft = 0.06;
  var d = out.data;
  for (var i = 0, p = 0; i < W * H; i++, p += 4) {
    var cov = field[p + 1];
    if (cov === 0) {
      d[p + 3] = 0;
      continue;
    }
    var a = (front - field[p] / 255) / soft;
    a = a < 0 ? 0 : a > 1 ? 1 : a;
    d[p + 3] = cov * a * a * (3 - 2 * a);
  }
  ctx.putImageData(out, 0, 0);
}

var tick = typeof requestAnimationFrame === 'function'
  ? function (fn) { requestAnimationFrame(fn); }
  : function (fn) { setTimeout(fn, 16); };

function frame() {
  var p = Math.min(1, (performance.now() - t0) / 1000 / GROW);
  render(easeOut(p) * 1.08);
  if (p < 1) tick(frame);
  else postMessage({ type: 'grown' });
}

onmessage = function (e) {
  var m = e.data;
  if (m.type !== 'start') return;
  ctx = m.canvas.getContext('2d');
  t0 = performance.now() - (m.elapsed || 0);
  if (m.reduce) GROW = 0.001;
  fetch(m.src)
    .then(function (r) { return r.blob(); })
    .then(function (b) { return createImageBitmap(b); })
    .then(function (bmp) {
      W = bmp.width;
      H = bmp.height;
      m.canvas.width = W;
      m.canvas.height = H;
      var off = new OffscreenCanvas(W, H);
      var o = off.getContext('2d', { willReadFrequently: true });
      o.drawImage(bmp, 0, 0);
      field = o.getImageData(0, 0, W, H).data;
      out = ctx.createImageData(W, H);
      for (var i = 0; i < W * H; i++) {
        out.data[i * 4] = 255;
        out.data[i * 4 + 1] = 255;
        out.data[i * 4 + 2] = 255;
      }
      frame();
    })
    .catch(function () {
      postMessage({ type: 'failed' });
    });
};
