(function (root) {
  'use strict';

  const TESSERACT_CDN = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
  const CACHE_KEY = 'studyroom-ocr-layouts-v2';
  const MAX_CACHE = 1200;

  let tesseractPromise = null;
  let schedulerPromise = null;
  let layoutCache = {};

  try {
    localStorage.removeItem('studyroom-ocr-layouts-v1');
    layoutCache = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}') || {};
  } catch {
    layoutCache = {};
  }

  function saveCache() {
    try {
      const keys = Object.keys(layoutCache);
      if (keys.length > MAX_CACHE) {
        keys.sort((a, b) => (layoutCache[a]?.t || 0) - (layoutCache[b]?.t || 0));
        for (const k of keys.slice(0, keys.length - MAX_CACHE)) delete layoutCache[k];
      }
      localStorage.setItem(CACHE_KEY, JSON.stringify(layoutCache));
    } catch {}
  }

  function loadTesseract() {
    if (root.Tesseract) return Promise.resolve(root.Tesseract);
    if (tesseractPromise) return tesseractPromise;
    tesseractPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = TESSERACT_CDN;
      s.async = true;
      s.onload = () => (root.Tesseract ? resolve(root.Tesseract) : reject(new Error('Không khởi tạo được Tesseract.js')));
      s.onerror = () => {
        tesseractPromise = null;
        reject(new Error('Không tải được thư viện OCR cục bộ (kiểm tra kết nối mạng lần đầu).'));
      };
      document.head.appendChild(s);
    });
    return tesseractPromise;
  }

  async function getScheduler() {
    if (schedulerPromise) return schedulerPromise;
    schedulerPromise = (async () => {
      const T = await loadTesseract();
      const scheduler = T.createScheduler();
      const cores = Number(navigator.hardwareConcurrency) || 4;
      const count = Math.max(2, Math.min(4, Math.floor(cores / 2) || 2));
      const workers = await Promise.all(Array.from({ length: count }, () => T.createWorker('eng')));
      for (const w of workers) scheduler.addWorker(w);
      return scheduler;
    })().catch((err) => {
      schedulerPromise = null;
      throw err;
    });
    return schedulerPromise;
  }

  function loadImgFromBlob(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Không đọc được ảnh để OCR.'));
      };
      img.src = url;
    });
  }

  /**
   * Detect option strips (A, B, C, D...) from Tesseract OCR line/word bounding boxes.
   */
  function detectOptionLayout(ocrData, imgW, imgH) {
    const lines = Array.isArray(ocrData?.lines) ? ocrData.lines : [];
    if (!lines.length) return null;

    // Normalize lines with valid bboxes
    const normLines = [];
    for (const ln of lines) {
      const text = String(ln.text || '').trim();
      const bbox = ln.bbox;
      if (!text || !bbox || bbox.y1 <= bbox.y0) continue;
      const words = (Array.isArray(ln.words) ? ln.words : [])
        .filter((w) => w && String(w.text || '').trim() && w.bbox)
        .sort((a, b) => a.bbox.x0 - b.bbox.x0);
      if (!words.length) continue;
      normLines.push({ text, bbox, words });
    }
    normLines.sort((a, b) => a.bbox.y0 - b.bbox.y0);

    // Find candidate option start markers.
    // Scan words within each line so layouts with a left-side radio column (e.g. FU Exam)
    // still detect the real "A. / B. / C. / D." column inside the question body.
    const punctuatedCandidates = [];
    const bareCandidates = [];

    for (let li = 0; li < normLines.length; li++) {
      const ln = normLines[li];
      // Skip very top header area (top 8% of image)
      if (ln.bbox.y0 < imgH * 0.08) continue;

      for (let wi = 0; wi < ln.words.length; wi++) {
        const w = ln.words[wi];
        const t = String(w.text || '').trim();
        if (w.bbox.x0 > imgW * 0.5) break;

        // Require actual option text right after this marker (within 7% of image width)
        const nextWord = ln.words[wi + 1];
        const gapToNext = nextWord ? nextWord.bbox.x0 - w.bbox.x1 : -1;

        // Case 1 (highest priority): explicit punctuation "A.", "B)", "C:" or "A.Text"
        const m1 = t.match(/^([A-F])([\.\)\:])$/);
        if (m1 && nextWord && gapToNext >= 0 && gapToNext <= imgW * 0.07) {
          punctuatedCandidates.push({
            lineIdx: li,
            letter: m1[1],
            suffix: m1[2],
            x0: w.bbox.x0,
            y0: w.bbox.y0,
            x1: w.bbox.x1,
            y1: w.bbox.y1,
            lineY0: ln.bbox.y0,
            lineY1: ln.bbox.y1
          });
          continue;
        }
        const m2 = t.match(/^([A-F])([\.\)])\S+/);
        if (m2) {
          const frac = Math.min(0.45, 2 / Math.max(2, t.length));
          punctuatedCandidates.push({
            lineIdx: li,
            letter: m2[1],
            suffix: m2[2],
            x0: w.bbox.x0,
            y0: w.bbox.y0,
            x1: Math.round(w.bbox.x0 + (w.bbox.x1 - w.bbox.x0) * frac),
            y1: w.bbox.y1,
            lineY0: ln.bbox.y0,
            lineY1: ln.bbox.y1
          });
          continue;
        }

        // Case 2 (fallback only for Quizlet-style boxed "[A]  Option text"):
        // Must be first word on the line AND have tight gap to option text (not a distant left radio column).
        if (wi === 0 && /^[A-F]$/.test(t) && nextWord && gapToNext >= 4 && gapToNext <= imgW * 0.055) {
          bareCandidates.push({
            lineIdx: li,
            letter: t,
            suffix: '',
            x0: w.bbox.x0,
            y0: w.bbox.y0,
            x1: w.bbox.x1,
            y1: w.bbox.y1,
            lineY0: ln.bbox.y0,
            lineY1: ln.bbox.y1
          });
        }
      }
    }

    const ORDER = ['A', 'B', 'C', 'D', 'E', 'F'];
    const xTol = Math.max(36, imgW * 0.045);

    function pickBestSequence(list) {
      if (list.length < 2) return null;
      let best = null;
      for (const startCand of list) {
        if (startCand.letter !== 'A') continue;
        const seq = [startCand];
        let nextIdx = 1;
        for (const c of list) {
          if (c.lineIdx <= seq[seq.length - 1].lineIdx) continue;
          if (c.letter !== ORDER[nextIdx]) continue;
          if (c.lineY0 <= seq[seq.length - 1].lineY0 + 6) continue;
          if (Math.abs(c.x0 - startCand.x0) > xTol) continue;
          seq.push(c);
          nextIdx++;
          if (nextIdx >= ORDER.length) break;
        }
        if (seq.length >= 2 && (!best || seq.length > best.length || (seq.length === best.length && startCand.y0 > best[0].y0))) {
          best = seq;
        }
      }
      return best;
    }

    // Always prefer punctuated "A. / B. / C. / D." over bare letters so left-side radio buttons are never mistaken for options.
    const bestSeq = pickBestSequence(punctuatedCandidates) || pickBestSequence(bareCandidates);
    if (!bestSeq || bestSeq.length < 2) return null;

    // Check that options are truly stacked vertically (not overlapping Y)
    for (let i = 1; i < bestSeq.length; i++) {
      if (bestSeq[i].lineY0 < bestSeq[i - 1].lineY1 - 4) return null;
    }

    // Compute top and bottom boundaries of each option strip
    const avgLabelH = bestSeq.reduce((s, c) => s + (c.y1 - c.y0), 0) / bestSeq.length;
    const pad = Math.max(6, Math.round(avgLabelH * 0.45));

    // Find footer line (e.g. "Nguồn:", "Source:") after the last option
    const lastOptLineIdx = bestSeq[bestSeq.length - 1].lineIdx;
    let footerY = imgH;
    let lastContentY1 = bestSeq[bestSeq.length - 1].lineY1;

    for (let li = lastOptLineIdx + 1; li < normLines.length; li++) {
      const ln = normLines[li];
      const low = ln.text.toLowerCase();
      const isFooter = /nguồn|nguon|fuoverflow|studyroom|quizlet|eosloader|source\s*:/i.test(low);
      const bigGap = ln.bbox.y0 - lastContentY1 > Math.max(48, avgLabelH * 2.4);
      if (isFooter || bigGap) {
        footerY = Math.min(footerY, ln.bbox.y0 - pad);
        break;
      }
      lastContentY1 = Math.max(lastContentY1, ln.bbox.y1);
    }

    const strips = [];
    for (let i = 0; i < bestSeq.length; i++) {
      const cur = bestSeq[i];
      let top;
      if (i === 0) {
        // Don't cut into the question line right above A
        const prevLine = cur.lineIdx > 0 ? normLines[cur.lineIdx - 1] : null;
        const idealTop = cur.lineY0 - pad;
        top = prevLine && prevLine.bbox.y1 < cur.lineY0
          ? Math.max(Math.floor((prevLine.bbox.y1 + cur.lineY0) / 2), idealTop)
          : Math.max(0, idealTop);
      } else {
        // Midpoint between last line of previous option and first line of current option
        let prevEndY1 = bestSeq[i - 1].lineY1;
        for (let li = bestSeq[i - 1].lineIdx + 1; li < cur.lineIdx; li++) {
          prevEndY1 = Math.max(prevEndY1, normLines[li].bbox.y1);
        }
        top = Math.floor((prevEndY1 + cur.lineY0) / 2);
      }

      let bottom;
      if (i < bestSeq.length - 1) {
        const next = bestSeq[i + 1];
        let curEndY1 = cur.lineY1;
        for (let li = cur.lineIdx + 1; li < next.lineIdx; li++) {
          curEndY1 = Math.max(curEndY1, normLines[li].bbox.y1);
        }
        bottom = Math.floor((curEndY1 + next.lineY0) / 2);
      } else {
        bottom = Math.min(footerY, lastContentY1 + pad);
        bottom = Math.min(imgH, Math.max(bottom, cur.lineY1 + pad));
      }

      if (bottom <= top + 8) return null;

      strips.push({
        letter: cur.letter,
        suffix: cur.suffix,
        top,
        bottom,
        lx0: cur.x0,
        ly0: cur.y0,
        lx1: cur.x1,
        ly1: cur.y1
      });
    }

    return {
      ok: true,
      w: imgW,
      h: imgH,
      letters: strips.map((s) => s.letter),
      strips,
      t: Date.now()
    };
  }

  async function analyzeBlob(cacheKey, blob) {
    if (cacheKey && layoutCache[cacheKey]) {
      return layoutCache[cacheKey];
    }
    const img = await loadImgFromBlob(blob);
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;

    const scheduler = await getScheduler();
    if (cacheKey && layoutCache[cacheKey]) return layoutCache[cacheKey];
    const { data } = await scheduler.addJob('recognize', blob);
    const layout = detectOptionLayout(data, w, h) || { ok: false, t: Date.now() };
    if (cacheKey) {
      layoutCache[cacheKey] = layout;
      saveCache();
    }
    return layout;
  }

  function sampleBgAndFg(ctx, x0, y0, x1, y1, W, H) {
    // Sample background color right outside the label box (left/top margin)
    const sx = Math.max(0, Math.floor(x0 - 6));
    const sy = Math.max(0, Math.floor(y0));
    const sw = Math.min(W - sx, Math.max(4, Math.ceil(x1 - x0 + 12)));
    const sh = Math.min(H - sy, Math.max(4, Math.ceil(y1 - y0 + 4)));
    const data = ctx.getImageData(sx, sy, sw, sh).data;

    let bgR = 255, bgG = 255, bgB = 255;
    let bestLum = -1;
    let fgR = 20, fgG = 24, fgB = 32;
    let minLum = 999;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum > bestLum) {
        bestLum = lum;
        bgR = r; bgG = g; bgB = b;
      }
      if (lum < minLum) {
        minLum = lum;
        fgR = r; fgG = g; fgB = b;
      }
    }
    // Keep foreground dark enough for readability
    if (minLum > 140) {
      fgR = 24; fgG = 28; fgB = 36;
    }
    return {
      bg: `rgb(${bgR},${bgG},${bgB})`,
      fg: `rgb(${fgR},${fgG},${fgB})`
    };
  }

  /**
   * Recompose question image with option strips reordered according to `perm`
   * (e.g., perm = ['C', 'A', 'D', 'B'] means position 0 displays old option C labeled as 'A').
   */
  async function composeShuffledBlob(blob, layout, perm) {
    if (!layout || !layout.ok || !Array.isArray(perm) || perm.length !== layout.strips.length) {
      return null;
    }
    const img = await loadImgFromBlob(blob);
    const W = img.naturalWidth || img.width;
    const H = img.naturalHeight || img.height;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    // Draw full original image first (preserves stem, diagrams, header, footer)
    ctx.drawImage(img, 0, 0, W, H);

    const firstTop = layout.strips[0].top;
    const lastBottom = layout.strips[layout.strips.length - 1].bottom;
    const stripByLetter = Object.fromEntries(layout.strips.map((s) => [s.letter, s]));

    // Sample main background color from left margin beside first option
    const marginSample = sampleBgAndFg(ctx, Math.max(0, layout.strips[0].lx0 - 14), firstTop, layout.strips[0].lx0 - 2, firstTop + 12, W, H);

    // Clear the option band before redrawing strips in new order
    ctx.fillStyle = marginSample.bg;
    ctx.fillRect(0, firstTop, W, lastBottom - firstTop);

    let curY = firstTop;
    for (let i = 0; i < perm.length; i++) {
      const origLetter = perm[i];
      const newLetter = layout.letters[i];
      const srcStrip = stripByLetter[origLetter];
      if (!srcStrip) continue;

      const sh = srcStrip.bottom - srcStrip.top;
      ctx.drawImage(img, 0, srcStrip.top, W, sh, 0, curY, W, sh);

      // Compute label position in the new strip location
      const relY0 = srcStrip.ly0 - srcStrip.top;
      const relY1 = srcStrip.ly1 - srcStrip.top;
      const newLy0 = curY + relY0;
      const newLy1 = curY + relY1;
      const lw = Math.max(8, srcStrip.lx1 - srcStrip.lx0);
      const lh = Math.max(10, relY1 - relY0);

      const colors = sampleBgAndFg(ctx, srcStrip.lx0, newLy0, srcStrip.lx1, newLy1, W, H);

      // Erase old letter cleanly (use smaller padding when inside a badge box so box border stays intact)
      const padX = srcStrip.suffix === '' ? 1 : 3;
      const padY = srcStrip.suffix === '' ? 1 : 3;
      ctx.fillStyle = colors.bg;
      ctx.fillRect(srcStrip.lx0 - padX, newLy0 - padY, lw + padX * 2 + (srcStrip.suffix ? 4 : 0), lh + padY * 2);

      // Draw new letter
      const fontSize = Math.max(12, Math.round(lh * 1.18));
      const weight = srcStrip.suffix === '' ? '700' : '600';
      ctx.fillStyle = colors.fg;
      ctx.font = `${weight} ${fontSize}px "Segoe UI", Arial, sans-serif`;
      ctx.textBaseline = 'middle';
      if (srcStrip.suffix === '') {
        ctx.textAlign = 'center';
        ctx.fillText(newLetter, srcStrip.lx0 + lw / 2, newLy0 + lh / 2 + 1);
      } else {
        ctx.textAlign = 'left';
        ctx.fillText(newLetter + srcStrip.suffix, srcStrip.lx0, newLy0 + lh / 2 + 1);
      }

      curY += sh;
    }

    return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  }

  function makeShuffledPermutation(letters, avoidPerm = null) {
    const a = [...letters];
    if (a.length <= 1) return a;
    const sameAs = (x, y) => Array.isArray(y) && y.length === x.length && x.every((v, i) => v === y[i]);
    let tries = 0;
    do {
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      tries++;
    } while (tries < 12 && (sameAs(a, letters) || (a.length >= 3 && sameAs(a, avoidPerm))));
    return a;
  }

  root.LocalOptionShuffler = {
    loadTesseract,
    analyzeBlob,
    composeShuffledBlob,
    makeShuffledPermutation,
    getCachedLayout: (key) => (key ? layoutCache[key] || null : null)
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
