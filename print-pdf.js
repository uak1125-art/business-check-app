// ===== iPhone・iPad のホーム画面アプリ用の印刷 =====
// iOS 27 のホーム画面アプリでは window.print() を呼んでも何も起きない（WebKit 327504・325259・328090）。
// そこで、ホーム画面から開いたときだけ、帳票を端末の中でPDFにして、共有画面（「プリント」「ファイルに保存」）に渡す。
// Safari・Android・パソコンは、今までどおり window.print() を使う（print.html）。
// PDFは帳票を画像にしたもの。中の文字は検索・コピーできない。

(function () {
  'use strict';

  // A4横・余白6mm（app.js の @page と同じ）
  var PAGE_W = 841.89;                 // pt
  var PAGE_H = 595.28;                 // pt
  var MARGIN = 6 * 72 / 25.4;          // 6mm を pt に
  var BOX_W = PAGE_W - MARGIN * 2;     // 印刷する範囲（pt）
  var BOX_H = PAGE_H - MARGIN * 2;
  var LAYOUT_W = 1077;                 // 印刷する範囲の幅（px）。285mm を 96dpi で
  var LAYOUT_H = Math.floor(LAYOUT_W * BOX_H / BOX_W); // 1ページに入る高さ（px）
  var SCALE = 3;                       // 画質（約290dpi）

  function isIosHomeApp() {
    return window.navigator.standalone === true;
  }

  // --- 帳票を印刷と同じ幅で並べ直す（画面には出さない） ---
  function layout(source) {
    var box = document.createElement('div');
    box.style.cssText = 'position:absolute;left:-100000px;top:0;width:' + LAYOUT_W + 'px;background:#fff;';
    box.innerHTML = source.innerHTML;
    document.body.appendChild(box);
    return box;
  }

  function relRect(el, base) {
    var r = el.getBoundingClientRect();
    return { x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height };
  }

  // --- 1ページに入る範囲を決める（行の途中では切らない。2ページ目からは見出しを付ける） ---
  function pageParts(box) {
    var base = box.getBoundingClientRect();
    var total = base.height;
    if (total <= LAYOUT_H) return [[{ from: 0, to: total }]];

    var thead = box.querySelector('thead');
    var headEnd = thead ? thead.getBoundingClientRect().bottom - base.top : 0;
    var rows = Array.prototype.map.call(box.querySelectorAll('tbody tr'), function (tr) {
      var r = tr.getBoundingClientRect();
      return { top: r.top - base.top, bottom: r.bottom - base.top };
    });

    var pages = [];
    var i = 0;
    var first = true;
    while (i < rows.length) {
      var start = first ? 0 : rows[i].top;
      var room = first ? LAYOUT_H : LAYOUT_H - headEnd;
      var end = rows[i].bottom; // 1行がページより高くても、少なくとも1行は入れる
      i++;
      while (i < rows.length && rows[i].bottom - start <= room) {
        end = rows[i].bottom;
        i++;
      }
      pages.push(first ? [{ from: 0, to: end }] : [{ from: 0, to: headEnd }, { from: start, to: end }]);
      first = false;
    }
    return pages;
  }

  // --- 文字をセルの幅で折り返す（日本語なので1文字ずつ） ---
  function wrap(ctx, text, maxWidth) {
    var out = [];
    text.split('\n').forEach(function (para) {
      var line = '';
      Array.from(para).forEach(function (ch) {
        if (line && ctx.measureText(line + ch).width > maxWidth) {
          out.push(line);
          line = '';
        }
        line += ch;
      });
      out.push(line);
    });
    return out;
  }

  function isTransparent(color) {
    return !color || color === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(color);
  }

  // --- 1つの要素（見出し・セル）を描く ---
  function drawElement(ctx, el, base) {
    var s = getComputedStyle(el);
    var r = relRect(el, base);

    if (!isTransparent(s.backgroundColor)) {
      ctx.fillStyle = s.backgroundColor;
      ctx.fillRect(r.x, r.y, r.w, r.h);
    }
    var bw = parseFloat(s.borderTopWidth) || 0;
    if (bw > 0 && s.borderTopStyle !== 'none') {
      ctx.strokeStyle = s.borderTopColor;
      ctx.lineWidth = bw;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
    }

    var text = (el.innerText || '').replace(/\r/g, '');
    if (!text.trim()) return;
    var size = parseFloat(s.fontSize);
    ctx.font = s.fontStyle + ' ' + s.fontWeight + ' ' + s.fontSize + ' ' + s.fontFamily;
    ctx.fillStyle = s.color;
    ctx.textBaseline = 'middle';

    var padL = parseFloat(s.paddingLeft) || 0;
    var padR = parseFloat(s.paddingRight) || 0;
    var lines = wrap(ctx, text, Math.max(r.w - padL - padR - bw, size));
    var lh = parseFloat(s.lineHeight) || size * 1.2;
    var y = r.y + (r.h - lines.length * lh) / 2 + lh / 2;
    var align = s.textAlign;
    lines.forEach(function (line, n) {
      var x;
      if (align === 'center') {
        ctx.textAlign = 'center';
        x = r.x + r.w / 2;
      } else if (align === 'right' || align === 'end') {
        ctx.textAlign = 'right';
        x = r.x + r.w - padR;
      } else {
        ctx.textAlign = 'left';
        x = r.x + padL;
      }
      ctx.fillText(line, x, y + n * lh);
    });
  }

  // --- 1ページ分を画像にする ---
  function drawPage(box, parts) {
    var height = parts.reduce(function (sum, p) { return sum + (p.to - p.from); }, 0);
    var canvas = document.createElement('canvas');
    canvas.width = Math.ceil(LAYOUT_W * SCALE);
    canvas.height = Math.ceil(height * SCALE);
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(SCALE, SCALE);

    var base = box.getBoundingClientRect();
    var els = box.querySelectorAll('h1, .info span, th, td');
    var at = 0;
    parts.forEach(function (p) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, at, LAYOUT_W, p.to - p.from);
      ctx.clip();
      ctx.translate(0, at - p.from);
      Array.prototype.forEach.call(els, function (el) {
        var r = relRect(el, base);
        if (r.y + r.h > p.from && r.y < p.to) drawElement(ctx, el, base);
      });
      ctx.restore();
      at += p.to - p.from;
    });
    return { canvas: canvas, cssHeight: height };
  }

  function toJpeg(canvas) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (!blob) return reject(new Error('画像を作れませんでした'));
        var reader = new FileReader();
        reader.onload = function () { resolve(new Uint8Array(reader.result)); };
        reader.onerror = function () { reject(reader.error); };
        reader.readAsArrayBuffer(blob);
      }, 'image/jpeg', 0.92);
    });
  }

  // --- JPEG をページごとに貼ったPDFを組み立てる ---
  function buildPdf(pages) {
    var enc = new TextEncoder();
    var chunks = [];
    var size = 0;
    var offsets = [];
    function add(part) {
      var bytes = typeof part === 'string' ? enc.encode(part) : part;
      chunks.push(bytes);
      size += bytes.length;
    }
    function begin(n) {
      offsets[n] = size;
      add(n + ' 0 obj\n');
    }
    var f = function (v) { return v.toFixed(2); };

    add('%PDF-1.4\n%âãÏÓ\n');
    var kids = pages.map(function (_, i) { return (3 + i * 3) + ' 0 R'; }).join(' ');
    begin(1); add('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    begin(2); add('<< /Type /Pages /Kids [' + kids + '] /Count ' + pages.length + ' >>\nendobj\n');

    pages.forEach(function (p, i) {
      var pageNo = 3 + i * 3, contentNo = pageNo + 1, imageNo = pageNo + 2;
      var w = BOX_W;
      var h = p.cssHeight * (BOX_W / LAYOUT_W);
      var draw = 'q ' + f(w) + ' 0 0 ' + f(h) + ' ' + f(MARGIN) + ' ' + f(PAGE_H - MARGIN - h) + ' cm /Im0 Do Q\n';

      begin(pageNo);
      add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + f(PAGE_W) + ' ' + f(PAGE_H) + ']'
        + ' /Resources << /XObject << /Im0 ' + imageNo + ' 0 R >> >> /Contents ' + contentNo + ' 0 R >>\nendobj\n');
      begin(contentNo);
      add('<< /Length ' + enc.encode(draw).length + ' >>\nstream\n' + draw + 'endstream\nendobj\n');
      begin(imageNo);
      add('<< /Type /XObject /Subtype /Image /Width ' + p.width + ' /Height ' + p.height
        + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + p.jpeg.length + ' >>\nstream\n');
      add(p.jpeg);
      add('\nendstream\nendobj\n');
    });

    var count = 3 + pages.length * 3;
    var xref = size;
    var table = 'xref\n0 ' + count + '\n0000000000 65535 f \n';
    for (var n = 1; n < count; n++) table += ('000000000' + offsets[n]).slice(-10) + ' 00000 n \n';
    add(table + 'trailer\n<< /Size ' + count + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
    return new Blob(chunks, { type: 'application/pdf' });
  }

  // --- 帳票（#content）からPDFを作る ---
  function makePdf(source) {
    var ready = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
    return ready.then(function () {
      var box = layout(source);
      var drawn = pageParts(box).map(function (parts) { return drawPage(box, parts); });
      box.remove();
      return Promise.all(drawn.map(function (d) {
        return toJpeg(d.canvas).then(function (jpeg) {
          return { jpeg: jpeg, width: d.canvas.width, height: d.canvas.height, cssHeight: d.cssHeight };
        });
      }));
    }).then(buildPdf);
  }

  // --- 印刷ボタンを「PDFを保存・印刷」に切り替える ---
  // ホーム画面から開いたときだけ切り替えて true を返す。それ以外は何もしない（false）
  function setup(button, source, fileName) {
    if (!isIosHomeApp()) return false;

    // 前に付けたボタンの動き（window.print）を外す
    var btn = button.cloneNode(true);
    button.parentNode.replaceChild(btn, button);

    var note = document.getElementById('pdf-note');
    function showNote(text) {
      if (!note) return;
      note.textContent = text;
      note.style.display = text ? 'block' : 'none';
    }

    var file = null;
    btn.disabled = true;
    btn.textContent = 'PDFを作成中…';
    showNote('');
    makePdf(source).then(function (blob) {
      file = new File([blob], fileName, { type: 'application/pdf' });
      btn.disabled = false;
      btn.textContent = 'PDFを保存・印刷';
    }).catch(function (err) {
      btn.textContent = 'PDFを作れませんでした';
      showNote('PDFを作れませんでした（' + (err && err.message) + '）。管理者に連絡してください。');
    });

    btn.addEventListener('click', function () {
      if (!file) return;
      var data = { files: [file] };
      // 共有はタップの直後に呼ぶ（間に待ち時間を挟むと、iPhoneでは共有画面が開かない）
      if (!navigator.share || (navigator.canShare && !navigator.canShare(data))) {
        showNote('この端末では共有画面を開けません。管理者に連絡してください。');
        return;
      }
      showNote('');
      navigator.share(data).catch(function (err) {
        if (err && err.name === 'AbortError') return; // 共有画面を閉じただけ
        showNote('共有画面を開けませんでした（' + (err && err.name) + '）。管理者に連絡してください。');
      });
    });
    return true;
  }

  window.tenkoPdf = { setup: setup, makePdf: makePdf, isIosHomeApp: isIosHomeApp };
})();
