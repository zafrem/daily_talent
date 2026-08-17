/**
 * whiteboard.js — Canvas drawing surface (§5.5, §6.4).
 * Pointer Events (mouse/touch/stylus, FR-504), pen/eraser, 8 colors, 3 widths,
 * up to 20 undo steps (FR-505), export to ≤1280×960 PNG under 300KB (FR-508).
 */
window.DT = window.DT || {};

DT.whiteboard = function (canvas) {
  var ctx = canvas.getContext('2d', { willReadFrequently: true });
  var ratio = Math.max(1, Math.min(window.devicePixelRatio || 1, 3));
  var dirty = false, drawing = false;
  var tool = 'pen', color = '#1a1f2e', width = 6;
  var history = [];      // ImageData snapshots (max 20)
  var last = null;

  function cssSize() {
    var rect = canvas.getBoundingClientRect();
    return { w: rect.width, h: rect.height };
  }

  function resize() {
    var s = cssSize();
    // Preserve current drawing across resizes.
    var prev = canvas.width ? canvas.toDataURL() : null;
    canvas.width = Math.round(s.w * ratio);
    canvas.height = Math.round(s.h * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    fillWhite();
    if (prev) {
      var img = new Image();
      img.onload = function () { ctx.drawImage(img, 0, 0, s.w, s.h); };
      img.src = prev;
    }
  }

  function fillWhite() {
    var s = cssSize();
    ctx.save();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, s.w, s.h);
    ctx.restore();
  }

  function snapshot() {
    try {
      history.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
      if (history.length > 20) history.shift();
    } catch (e) { /* tainted canvas — ignore */ }
  }

  function pos(e) {
    var rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function start(e) {
    e.preventDefault();
    snapshot();
    drawing = true;
    last = pos(e);
    canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId);
    stroke(last, last); // dot
  }
  function move(e) {
    if (!drawing) return;
    e.preventDefault();
    var p = pos(e);
    stroke(last, p);
    last = p;
  }
  function end() {
    if (drawing) dirty = true;
    drawing = false; last = null;
  }

  function stroke(a, b) {
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = (tool === 'eraser') ? '#ffffff' : color;
    ctx.lineWidth = (tool === 'eraser') ? width * 3 : width;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }

  canvas.addEventListener('pointerdown', start);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('pointerleave', end);
  window.addEventListener('resize', function () { requestAnimationFrame(resize); });

  function undo() {
    if (!history.length) return;
    ctx.putImageData(history.pop(), 0, 0);
    dirty = history.length > 0 || dirty;
  }
  function clear() {
    snapshot();
    fillWhite();
    dirty = false;
  }

  /** Export to a ≤1280×960 PNG. Throws 'PAYLOAD_TOO_LARGE' if over 300KB. */
  function exportPng() {
    // The canvas is kept at a 4:3 ratio by CSS, so clamping each edge to the
    // 1280×960 box preserves the aspect ratio.
    var target = document.createElement('canvas');
    target.width = Math.min(1280, canvas.width);
    target.height = Math.min(960, canvas.height);
    var tctx = target.getContext('2d');
    tctx.fillStyle = '#ffffff';
    tctx.fillRect(0, 0, target.width, target.height);
    tctx.drawImage(canvas, 0, 0, canvas.width, canvas.height, 0, 0, target.width, target.height);
    var dataUrl = target.toDataURL('image/png');
    var base64 = dataUrl.split(',')[1];
    var bytes = Math.floor(base64.length * 3 / 4);
    if (bytes > 300 * 1024) { var err = new Error('TOO_LARGE'); err.code = 'PAYLOAD_TOO_LARGE'; throw err; }
    return { dataUrl: dataUrl, base64: base64, bytes: bytes };
  }

  // Public setters
  return {
    resize: resize,
    setTool: function (t) { tool = t; },
    setColor: function (c) { color = c; tool = 'pen'; },
    setWidth: function (w) { width = w; },
    undo: undo,
    clear: clear,
    exportPng: exportPng,
    isDirty: function () { return dirty; },
    reset: function () { history = []; fillWhite(); dirty = false; },
    getTool: function () { return tool; }
  };
};
