// Font Match - the letters of a photo measured and compared with the fonts file (plan part 291,
// docs/designs/FONT-MATCH-WEBSITE-DESIGN.md). The same measures as tools/font-match-index/build.py: each letter's ink
// box shrunk to GRID x GRID cells (a cell with at least half ink is set), and its height, width, bottom and advance
// against the cap height. Runs in the page and in node (the tests: tools/font-match-index/test_match.js).
(function (root) {
  "use strict";
  const GRID = 24, WORDS = GRID * GRID / 32;    // the shape as 18 words of 32 bits

  // ---- the photo's letters -----------------------------------------------------------------------------------

  /** Gray (0-255) of an RGBA image. */
  function gray(rgba, w, h) {
    const g = new Uint8Array(w * h);
    for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (rgba[j] * 299 + rgba[j + 1] * 587 + rgba[j + 2] * 114) / 1000;
    return g;
  }

  /** The grays with each pixel the middle of itself and its 8 neighbours (a 3 x 3 median): the speckle and
   *  scratches of a worn sign or a scan go, the letters' edges stay (a dark scratched sign read as "IRUIILK TURD"
   *  for "TROTTER FORD" without it, and no line of lettering was found). */
  function median3(g, w, h) {
    const out = new Uint8Array(g.length), v = new Uint8Array(9);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = Math.min(h - 1, Math.max(0, y + dy));
          for (let dx = -1; dx <= 1; dx++) v[n++] = g[yy * w + Math.min(w - 1, Math.max(0, x + dx))];
        }
        // the middle of nine: a few passes of a small sort
        for (let i = 1; i < 9; i++) { const t = v[i]; let j = i - 1; while (j >= 0 && v[j] > t) { v[j + 1] = v[j]; j--; } v[j + 1] = t; }
        out[y * w + x] = v[4];
      }
    return out;
  }

  /** Otsu's threshold of the grays (only those from lo to hi when given). */
  function otsu(g, lo, hi) {
    const hist = new Float64Array(256);
    lo = lo ?? 0; hi = hi ?? 255;
    for (let i = 0; i < g.length; i++) if (g[i] >= lo && g[i] <= hi) hist[g[i]]++;
    let total = 0;
    for (let i = 0; i < 256; i++) total += hist[i];
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sB = 0, wB = 0, best = 0, t = 128;
    for (let i = 0; i < 256; i++) {
      wB += hist[i];
      if (!wB) continue;
      const wF = total - wB;
      if (!wF) break;
      sB += i * hist[i];
      const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
      if (v > best) { best = v; t = i; }
    }
    return t;
  }

  /** The ink of the boxed line: 1 where ink. The background is the side of the threshold that runs round the box's
   *  edges (light letters on a dark sign, or dark on light, however much of the box the letters fill). */
  function inkMask(g, w, h) {
    g = median3(g, w, h);
    const t = otsu(g);
    let dark = 0, n = 0;
    const edge = (x, y) => { n++; if (g[y * w + x] <= t) dark++; };
    for (let x = 0; x < w; x++) { edge(x, 0); edge(x, h - 1); }
    for (let y = 1; y < h - 1; y++) { edge(0, y); edge(w - 1, y); }
    const inkDark = dark < n / 2;     // a light edge: the letters are the dark ones
    const make = (tt, dk) => { const m = new Uint8Array(w * h); for (let i = 0; i < m.length; i++) m[i] = (g[i] <= tt) === dk ? 1 : 0; return m; };
    // when the box takes in a dark frame the edge says the wrong side is ink: the letters are seldom most of the box,
    // so ink over 60% of it is the other side
    const share = m => { let n = 0; for (let i = 0; i < m.length; i++) n += m[i]; return n / m.length; };
    let m = make(t, inkDark);
    if (share(m) > 0.6) {
      // three tones (red letters, an orange border, white): the ink side split again first, then the other side
      const t2 = inkDark ? otsu(g, 0, t) : otsu(g, t + 1, 255), m2 = make(t2, inkDark);
      m = share(m2) <= 0.6 && share(m2) > 0.01 ? m2 : make(t, !inkDark);
    }
    return m;
  }

  /** The joined pieces of ink (8 neighbours), each {x0, y0, x1, y1 (exclusive), n, id} and the label map. */
  function pieces(m, w, h) {
    const lab = new Int32Array(w * h), out = [], stack = new Int32Array(w * h);
    let id = 0;
    for (let i = 0; i < m.length; i++) {
      if (!m[i] || lab[i]) continue;
      id++;
      let sp = 0, x0 = w, y0 = h, x1 = 0, y1 = 0, n = 0;
      stack[sp++] = i; lab[i] = id;
      while (sp) {
        const p = stack[--sp], px = p % w, py = (p - px) / w;
        n++;
        if (px < x0) x0 = px; if (px >= x1) x1 = px + 1; if (py < y0) y0 = py; if (py >= y1) y1 = py + 1;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = py + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = px + dx;
            if (xx < 0 || xx >= w) continue;
            const q = yy * w + xx;
            if (m[q] && !lab[q]) { lab[q] = id; stack[sp++] = q; }
          }
        }
      }
      out.push({ x0, y0, x1, y1, n, ids: [id] });
    }
    return { list: out, lab };
  }

  /** The letters of the line, left to right: the pieces of ink with specks, the frame round the line and big
   *  patches left out, and a dot or an accent joined to the letter under or over it. */
  function letters(m, w, h) {
    const { list, lab } = pieces(m, w, h);
    const tall = list.map(p => p.y1 - p.y0).sort((a, b) => b - a);
    const big = tall.length ? tall[Math.min(tall.length - 1, Math.floor(tall.length * 0.25))] : h;
    let keep = list.filter(p => p.n > 12 && (p.y1 - p.y0) > big * 0.08 &&
      // a frame round the line: wide and hollow, or edge to edge (not letters that touch: FedEx is one piece)
      !((p.x1 - p.x0 > w * 0.9 && (p.n / ((p.x1 - p.x0) * (p.y1 - p.y0)) < 0.2 || (p.x0 <= 1 && p.x1 >= w - 1))) ||
        (p.y1 - p.y0 > h * 0.96 && p.x1 - p.x0 > (p.y1 - p.y0) * 2)));
    // the letters' height: the middle of the tall pieces' (specks and scratches don't count)
    const maxH = Math.max(0, ...keep.map(p => p.y1 - p.y0));
    const tallH = keep.map(p => p.y1 - p.y0).filter(x => x >= maxH * 0.4).sort((a, b) => a - b);
    const L = tallH.length ? tallH[tallH.length >> 1] : maxH;
    keep = keep.filter(p => {
      const pw = p.x1 - p.x0, ph = p.y1 - p.y0, edge = p.y0 <= 1 || p.y1 >= h - 1 || p.x0 <= 1 || p.x1 >= w - 1;
      if (pw > ph * 3 && ph < L * 0.5 && pw > L) return false;            // a strip of a frame, a rule under the words
      if (edge && ph < L * 0.6 && pw > L * 1.2) return false;             // a frame's edge caught by the box
      if (edge && ph > L * 1.3) return false;                             // a frame's side
      if ((p.y0 <= 1 || p.y1 >= h - 1) && ph < L * 0.5) return false;     // the cut-off top or foot of the line next to it
      if (pw < L * 0.1 && ph < L * 0.1) return false;                     // a speck
      if (pw < L * 0.06 && ph > L * 0.5) return false;                    // a hairline: the inside edge of a frame
      if (pw < L * 0.06 && ph < L * 0.3) return false;                    // a sliver (a full stop or comma is wider)
      return true;
    });
    // a piece inside a bigger one's box (a speck in a letter on a worn sign): part of that letter
    keep.sort((a, b) => (b.y1 - b.y0) * (b.x1 - b.x0) - (a.y1 - a.y0) * (a.x1 - a.x0));
    const inside = [];
    for (const p of keep) {
      const q = (p.y1 - p.y0) < L * 0.3 && (p.x1 - p.x0) < L * 0.3 &&
        inside.find(q => p.x0 >= q.x0 && p.x1 <= q.x1 && p.y0 >= q.y0 && p.y1 <= q.y1 && (q.y1 - q.y0) >= L * 0.4);
      if (q) { q.ids = q.ids.concat(p.ids); q.n += p.n; } else inside.push({ ...p, ids: p.ids.slice() });
    }
    keep = inside;
    keep.sort((a, b) => a.x0 - b.x0);
    // a small piece over or under a bigger one (i, j, accents, the dot of ! ?): joined to it (the small ones found
    // first, then each joined to the big one it overlaps most, whichever comes first from the left)
    const small = keep.filter(p => (p.y1 - p.y0) < big * 0.4), merged = keep.filter(p => (p.y1 - p.y0) >= big * 0.4).map(p => ({ ...p, ids: p.ids.slice() }));
    for (const p of small) {
      let best = null, bestOv = 0;
      for (const q of merged) {
        const ov = Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0);
        if (ov > 0.5 * Math.min(p.x1 - p.x0, q.x1 - q.x0) && ov > bestOv) { best = q; bestOv = ov; }
      }
      if (best) {
        best.x0 = Math.min(best.x0, p.x0); best.x1 = Math.max(best.x1, p.x1); best.y0 = Math.min(best.y0, p.y0); best.y1 = Math.max(best.y1, p.y1);
        best.ids = best.ids.concat(p.ids); best.n += p.n;
      } else merged.push({ ...p, ids: p.ids.slice() });     // a full stop, a hyphen: a letter of its own
    }
    merged.sort((a, b) => a.x0 - b.x0);
    return merged.map(p => {
      const bw = p.x1 - p.x0, bh = p.y1 - p.y0, mask = new Float32Array(bw * bh), set = new Set(p.ids);
      let ink = 0;
      for (let y = 0; y < bh; y++)
        for (let x = 0; x < bw; x++)
          if (set.has(lab[(p.y0 + y) * w + p.x0 + x])) { mask[y * bw + x] = 1; ink++; }
      return { x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1, bits: shrink(mask, bw, bh), ink: ink / (bw * bh) };
    });
  }

  /** A letter's ink box shrunk to GRID x GRID cells (area averages, at least half: set), as 32-bit words. */
  function shrink(mask, bw, bh) {
    const bits = new Uint32Array(WORDS);
    for (let gy = 0; gy < GRID; gy++) {
      const y0 = gy * bh / GRID, y1 = (gy + 1) * bh / GRID;
      for (let gx = 0; gx < GRID; gx++) {
        const x0 = gx * bw / GRID, x1 = (gx + 1) * bw / GRID;
        let tot = 0, area = 0;
        for (let y = Math.floor(y0); y < Math.min(bh, Math.ceil(y1)); y++) {
          const wy = Math.min(y + 1, y1) - Math.max(y, y0);
          if (wy <= 0) continue;
          for (let x = Math.floor(x0); x < Math.min(bw, Math.ceil(x1)); x++) {
            const wx = Math.min(x + 1, x1) - Math.max(x, x0);
            if (wx <= 0) continue;
            tot += wx * wy * mask[y * bw + x]; area += wx * wy;
          }
        }
        if (area > 0 && tot / area >= 0.5) { const i = gy * GRID + gx; bits[i >> 5] |= (0x80000000 >>> (i & 31)); }
      }
    }
    return bits;
  }

  /** The photo's letters paired with the words' letters (spaces left out): in order when there are as many; else
   *  null (the page asks to box the line again or fix the words). */
  function pair(found, text) {
    const chars = Array.from(text.replace(/\s+/g, ""));
    if (chars.length !== found.length || !chars.length) return null;
    return found.map((f, i) => ({ ...f, ch: chars[i] }));
  }

  // ---- the fonts file ------------------------------------------------------------------------------------------

  /** One font as drawn in the fonts file (catalog entry + its bytes): per letter {h, w, base, adv, ink, bits} or null. */
  function readFont(cat, bytes, entry) {
    const L = cat.letters, R = cat.record, start = entry.i * L.length * R, out = {};
    for (let k = 0; k < L.length; k++) {
      const o = start + k * R;
      if (!bytes[o]) { out[L[k]] = null; continue; }
      const bits = new Uint32Array(WORDS);
      for (let b = 0; b < GRID * GRID / 8; b++) bits[b >> 2] |= bytes[o + 6 + b] << (24 - 8 * (b & 3));
      out[L[k]] = { h: bytes[o + 1] / 64, w: bytes[o + 2] / 64, base: (bytes[o + 3] - 128) / 64, adv: bytes[o + 4] / 64, ink: bytes[o + 5] / 255, bits };
    }
    return out;
  }

  function pop(v) { v -= (v >>> 1) & 0x55555555; v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); return (((v + (v >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24; }

  /** How unlike two shapes are: the cells set in one only, over the cells set in either (0 the same, 1 nothing alike). */
  function shapeOff(a, b) {
    let x = 0, o = 0;
    for (let i = 0; i < WORDS; i++) { x += pop(a[i] ^ b[i]); o += pop(a[i] | b[i]); }
    return o ? x / o : 1;
  }

  /**
   * How alike the photo's letters are to a font (0 - 100). Each letter: its shape; and over the line, the letters'
   * sizes against each other (the font's heights fitted to the photo's with one scale), how wide each is for its
   * height, and how heavy. Letters the font hasn't count as unlike.
   */
  function alike(photo, font) {
    let shape = 0, n = 0, sxy = 0, sxx = 0;
    const used = [];
    for (const p of photo) {
      const f = font[p.ch];
      if (!f) { shape += 1; n++; continue; }
      shape += shapeOff(p.bits, f.bits); n++;
      const ph = p.y1 - p.y0;
      sxy += ph * f.h; sxx += f.h * f.h;
      used.push([p, f]);
    }
    if (!n) return 0;
    shape /= n;
    let size = 0, aspect = 0, weight = 0;
    if (used.length && sxx > 0) {
      const s = sxy / sxx;     // the photo's pixels per cap height in this font
      for (const [p, f] of used) {
        const ph = p.y1 - p.y0, pw = p.x1 - p.x0;
        size += Math.min(1, Math.abs(ph / s - f.h) / Math.max(0.2, f.h));
        aspect += Math.min(1, Math.abs(Math.log((pw / ph) / Math.max(0.02, f.w / Math.max(0.02, f.h)))));
        weight += Math.min(1, Math.abs(p.ink - f.ink) * 2.5);
      }
      size /= used.length; aspect /= used.length; weight /= used.length;
    } else { size = aspect = weight = 1; }
    const off = shape * 0.55 + aspect * 0.2 + size * 0.15 + weight * 0.10;
    return Math.max(0, Math.round((1 - off) * 1000) / 10);
  }

  /**
   * Fonts that are not letters (owner, 2 Dec: "WHATS WITH THIS MATCH? ODD SHAPES" - Linefont, Redacted Script, Badeen
   * Display, Bitcount, Monofett first for a sign's MAIL): left out of the matches. By name: line graphs, redaction
   * bars and scribbles, barcodes, symbols, knitting charts, and dot and pixel fonts; and any font whose letters all
   * look alike (a box, a bar, a blob for every letter: Flow, Badeen Display, Monofett), measured from the fonts file.
   */
  const NOT_LETTERS = /^(Linefont|Redacted( Script)?|Flow (Block|Circular|Rounded)|Bitcount.*|Libre Barcode.*|.* Charted|Yarndings.*|Material Symbols.*|Noto Sans Symbols.*|Coral Pixels|Rubik Pixels|Doto|DotGothic16|Raleway Dots|Edu AU VIC WA NT Dots|Silkscreen|Tiny5|Micro 5|Pixelify Sans|Sixtyfour.*|Workbench|Handjet|Jersey \d+)$/;
  const LOOK_LETTERS = "ABCDEFGHKMNORSTUXZaegmnorsx".split("");
  const letterish = new Map();
  function isLetterFont(cat, bins, e) {
    if (NOT_LETTERS.test(e.family)) return false;
    if (letterish.has(e.family)) return letterish.get(e.family);
    // how unlike its letters are to each other (0: all the same shape); real fonts 0.3 or more (Anton 0.34)
    const f = readFont(cat, bins[e.bin], e), got = LOOK_LETTERS.map(c => f[c]).filter(Boolean);
    let sum = 0, n = 0;
    for (let i = 0; i < got.length; i++) for (let j = i + 1; j < got.length; j++) { sum += shapeOff(got[i].bits, got[j].bits); n++; }
    const ok = got.length < 10 || sum / n > 0.15;
    letterish.set(e.family, ok);
    return ok;
  }

  /** The best of each family, best first: [{entry, score}] (the n best). */
  function rank(photo, cat, bins, kinds, n) {
    const best = new Map();
    for (const e of cat.fonts) {
      if (kinds && !kinds.includes(e.kind)) continue;
      const bytes = bins[e.bin];
      if (!bytes || !isLetterFont(cat, bins, e)) continue;
      const score = alike(photo, readFont(cat, bytes, e));
      const had = best.get(e.family);
      if (!had || score > had.score) best.set(e.family, { entry: e, score });
    }
    return Array.from(best.values()).sort((a, b) => b.score - a.score).slice(0, n || 10);
  }

  /**
   * Measures a font's letters drawn by the page itself (a variable font at settings between the fonts file's
   * samples): draw(ch) gives {top, bottom, width, adv, mask, mw, mh} in pixels (baseline 0, up positive) or null.
   * The same measures as build.py's draw().
   */
  function measureDrawn(chars, draw) {
    const H = draw("H"), cap = H && H.top > 0 ? H.top : 112, out = {};
    for (const ch of chars) {
      const d = draw(ch);
      if (!d) { out[ch] = null; continue; }
      let ink = 0;
      for (let i = 0; i < d.mask.length; i++) ink += d.mask[i];
      out[ch] = { h: (d.top - d.bottom) / cap, w: d.width / cap, base: d.bottom / cap, adv: d.adv / cap,
                  ink: ink / (d.mw * d.mh), bits: shrink(d.mask, d.mw, d.mh) };
    }
    return out;
  }

  /**
   * The best settings of a variable font between the samples: one setting at a time, a step each way, the step
   * halved when neither is better (a few hundred tries). scoreAt(settings) gives the alike score.
   */
  function closeIn(axes, start, scoreAt, rounds) {
    let at = { ...start }, best = scoreAt(at);
    const tags = Object.keys(axes);
    const step = {};
    for (const t of tags) step[t] = (axes[t][1] - axes[t][0]) / 8;
    for (let r = 0; r < (rounds || 6); r++) {
      let better = false;
      for (const t of tags) {
        if (!step[t]) continue;
        for (const dir of [1, -1]) {
          const v = Math.min(axes[t][1], Math.max(axes[t][0], (at[t] ?? axes[t][2]) + dir * step[t]));
          if (v === at[t]) continue;
          const tryAt = { ...at, [t]: v }, s = scoreAt(tryAt);
          if (s > best) { best = s; at = tryAt; better = true; break; }
        }
      }
      if (!better) for (const t of tags) step[t] /= 2;
    }
    return { at, score: best };
  }

  // ---- the lines of text in the whole photo (picked by a click instead of a drawn box) -------------------------

  /**
   * The lines of lettering in a photo, biggest first: [{x, y, w, h}] in the photo's pixels (g: its grays, w x h).
   * Both dark and light lettering are looked for: pieces of ink of a letter's size and fullness, side by side, of
   * about the same height and on about the same line, three or more together.
   */
  function findLines(g, w, h) {
    g = median3(g, w, h);
    // three tones are common (black letters on a gray sign with white paper round it, a scan): the dark ones split
    // again, and the light ones, as well as the whole
    const t = otsu(g), out = [], tries = [];
    for (const tt of [t, otsu(g, 0, t), otsu(g, t + 1, 255)])
      for (const inkDark of [true, false]) if (!tries.some(x => x[0] === tt && x[1] === inkDark)) tries.push([tt, inkDark]);
    for (const [tt, inkDark] of tries) {
      const m = new Uint8Array(w * h);
      for (let i = 0; i < m.length; i++) m[i] = (g[i] <= tt) === inkDark ? 1 : 0;
      const { list } = pieces(m, w, h);
      const cand = list.filter(p => {
        const pw = p.x1 - p.x0, ph = p.y1 - p.y0, fill = p.n / (pw * ph);
        // letters as tall as most of the photo too (a word filling the picture: the owner's "alamy"); not a piece
        // touching the photo's edge (the gray corners of a photo turned a little, a frame, the background)
        return ph > h * 0.012 && ph < h * 0.95 && pw < w * 0.6 && pw < ph * 4 && fill > 0.12 && fill < 0.95 && p.n > 20 &&
          p.x0 > 0 && p.y0 > 0 && p.x1 < w && p.y1 < h;
      }).sort((a, b) => a.x0 - b.x0);
      const used = new Array(cand.length).fill(false);
      for (let i = 0; i < cand.length; i++) {
        if (used[i]) continue;
        const line = [cand[i]];
        used[i] = true;
        let last = cand[i];
        for (let j = i + 1; j < cand.length; j++) {
          if (used[j]) continue;
          // the line's letter height: the middle of its pieces' (one tall piece doesn't let the next line join it)
          const q = cand[j], hs = line.map(p => p.y1 - p.y0).sort((a, b) => a - b), lh = hs[hs.length >> 1], qh = q.y1 - q.y0;
          const lcy = (last.y0 + last.y1) / 2, qcy = (q.y0 + q.y1) / 2;
          if (q.x0 - last.x1 > lh * 1.3) continue;                   // too far along
          if (Math.abs(qcy - lcy) > lh * 0.45) continue;              // another line
          if (qh < lh * 0.3 || qh > lh * 2.2) continue;               // not the same size
          // its foot on the line's foot, or its top level with a letter's (a p's top with an o's): a picture beside
          // the words (a round badge by a name) sits on neither
          const tol = Math.max(2, 0.12 * Math.min(qh, lh));
          if (!line.some(p => Math.abs(p.y1 - q.y1) < tol || Math.abs(p.y0 - q.y0) < tol)) continue;
          line.push(q); used[j] = true; last = q;
        }
        // a piece right against either end that didn't line up (a script capital's flourish): taken in, when its
        // middle is within the line's height and it is close, unlike a picture set apart from the words
        for (let more = true; more;) {
          more = false;
          const hs = line.map(p => p.y1 - p.y0).sort((a, b) => a - b), lh = hs[hs.length >> 1];
          const lx0 = Math.min(...line.map(p => p.x0)), lx1 = Math.max(...line.map(p => p.x1));
          const ly0 = Math.min(...line.map(p => p.y0)), ly1 = Math.max(...line.map(p => p.y1));
          for (let j = 0; j < cand.length; j++) {
            if (used[j]) continue;
            const q = cand[j], cy = (q.y0 + q.y1) / 2, qh = q.y1 - q.y0;
            if (cy < ly0 || cy > ly1 || qh > lh * 2.2 || qh < lh * 0.3) continue;
            if (Math.min(Math.abs(q.x1 - lx0), Math.abs(q.x0 - lx1)) > lh * 0.12 && !(q.x1 > lx0 && q.x0 < lx1)) continue;
            line.push(q); used[j] = true; more = true;
          }
        }
        // three letters or more; two will do when they are big (a two-letter name: the owner's "LG")
        if (line.length < 3 && !(line.length === 2 && Math.min(...line.map(p => p.y1 - p.y0)) > h * 0.12)) continue;
        const x0 = Math.min(...line.map(p => p.x0)), x1 = Math.max(...line.map(p => p.x1));
        const y0 = Math.min(...line.map(p => p.y0)), y1 = Math.max(...line.map(p => p.y1));
        // more room below than above: a comma's or a g's tail (cut off at the box's foot it would be left out)
        const pad = (y1 - y0) * 0.18, below = (y1 - y0) * 0.38;
        out.push({ x: x0 - pad, y: y0 - pad, w: x1 - x0 + pad * 2, h: y1 - y0 + pad + below, n: line.length, ix0: x0, ix1: x1, iy0: y0, iy1: y1 });
      }
    }
    // words of one line found as lines of their own (a script capital that broke the chain): side by side, a
    // word's space apart, at the same height - one line
    for (let joined = true; joined;) {
      joined = false;
      for (let i = 0; i < out.length && !joined; i++) for (let k = 0; k < out.length && !joined; k++) {
        const a = out[i], b = out[k];
        if (a === b || a.ix0 > b.ix0) continue;
        const ah = a.iy1 - a.iy0, bh = b.iy1 - b.iy0, ov = Math.min(a.iy1, b.iy1) - Math.max(a.iy0, b.iy0);
        if (ov < 0.6 * Math.min(ah, bh) || b.ix0 - a.ix1 > 0.9 * Math.min(ah, bh) || b.ix0 < a.ix0) continue;
        const ix0 = a.ix0, ix1 = Math.max(a.ix1, b.ix1), iy0 = Math.min(a.iy0, b.iy0), iy1 = Math.max(a.iy1, b.iy1), hh = iy1 - iy0;
        const pad = hh * 0.18, below = hh * 0.38;
        out[i] = { x: ix0 - pad, y: iy0 - pad, w: ix1 - ix0 + pad * 2, h: hh + pad + below, n: a.n + b.n, ix0, ix1, iy0, iy1 };
        out.splice(k, 1); joined = true;
      }
    }
    // the same line found twice (dark and light), or a line inside a bigger one: the one with more letters stays
    out.sort((a, b) => b.n * b.h - a.n * a.h);
    const keep = [];
    for (const r of out) {
      // by the letters themselves, not the boxes' room round them (a box's room below reaches the next line)
      const over = keep.some(k => {
        const ix = Math.max(0, Math.min(k.ix1, r.ix1) - Math.max(k.ix0, r.ix0)), iy = Math.max(0, Math.min(k.iy1, r.iy1) - Math.max(k.iy0, r.iy0));
        return ix * iy > 0.4 * Math.min((k.ix1 - k.ix0) * (k.iy1 - k.iy0), (r.ix1 - r.ix0) * (r.iy1 - r.iy0));
      });
      if (!over) keep.push(r);
    }
    // lines one over the other: their boxes meet halfway between the letters, not over the next line's (a box round
    // BURGER took in the tops of BARN under it)
    const list = keep.slice(0, 8);
    for (const a of list) for (const b of list) {
      if (a === b || a.iy1 > b.iy0) continue;                                   // a over b only
      if (Math.min(a.x + a.w, b.x + b.w) <= Math.max(a.x, b.x)) continue;     // side by side: no matter
      if (a.y + a.h <= b.y) continue;
      const mid = (a.iy1 + b.iy0) / 2;
      a.h = Math.min(a.h, mid - a.y);
      const by1 = b.y + b.h; b.y = Math.max(b.y, mid); b.h = by1 - b.y;
    }
    return list.map(r => ({ x: Math.max(0, r.x), y: Math.max(0, r.y), w: Math.min(w, r.w), h: Math.min(h, r.h) }));
  }

  /**
   * The lines of lettering in one box (m: its ink, w x h), top to bottom: [{y0, y1}] in its pixels, when there are
   * two or more (a box drawn round two lines: the owner's "BURGER KING" and "LG Life's Good"); else []. Rows with
   * ink, split where a band of rows has none; a band too thin for letters (a rule, specks) left out.
   */
  function linesInBox(m, w, h) {
    const rows = new Float64Array(h);
    for (let y = 0; y < h; y++) { let n = 0; for (let x = 0; x < w; x++) n += m[y * w + x]; rows[y] = n; }
    const bands = [];
    let y0 = -1;
    for (let y = 0; y <= h; y++) {
      const on = y < h && rows[y] > w * 0.002;
      if (on && y0 < 0) y0 = y;
      if (!on && y0 >= 0) { bands.push({ y0, y1: y }); y0 = -1; }
    }
    // bands a few rows apart are one line (a dot, an accent, a gap in a worn letter)
    const joined = [];
    for (const b of bands) {
      const last = joined[joined.length - 1];
      if (last && b.y0 - last.y1 < h * 0.03) last.y1 = b.y1; else joined.push({ ...b });
    }
    const tall = Math.max(0, ...joined.map(b => b.y1 - b.y0));
    const lines = joined.filter(b => b.y1 - b.y0 >= tall * 0.25);
    return lines.length >= 2 ? lines : [];
  }

  // ---- joined letters (script): the whole line -----------------------------------------------------------------

  const ROWS = 32;

  /** The photo's line as ROWS rows of cells (the ink's box, shrunk; a cell at least half ink is set). */
  function lineCells(m, w, h, found) {
    const x0 = Math.min(...found.map(f => f.x0)), x1 = Math.max(...found.map(f => f.x1));
    const y0 = Math.min(...found.map(f => f.y0)), y1 = Math.max(...found.map(f => f.y1));
    const bw = x1 - x0, bh = y1 - y0, cols = Math.max(4, Math.round(ROWS * bw / bh)), cells = new Uint8Array(ROWS * cols);
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < cols; c++) {
        let n = 0, t = 0;
        for (let y = Math.floor(y0 + r * bh / ROWS); y < y0 + (r + 1) * bh / ROWS; y++)
          for (let x = Math.floor(x0 + c * bw / cols); x < x0 + (c + 1) * bw / cols; x++) { t++; n += m[y * w + x]; }
        cells[r * cols + c] = t && n / t >= 0.5 ? 1 : 0;
      }
    return { cells, cols, aspect: bw / bh };
  }

  /** A font's line of these words put together from the fonts file's letters (each in its advance, its box at its
   *  height and baseline), as ROWS rows of cells over the ink's box. */
  function fontLine(font, chars) {
    let x = 0, lo = Infinity, hi = -Infinity, left = Infinity, right = -Infinity;
    const placed = [];
    for (const ch of chars) {
      const f = font[ch];
      if (!f) { x += 0.5; continue; }
      const lx = x + Math.max(0, (f.adv - f.w) / 2);
      placed.push([f, lx]);
      lo = Math.min(lo, f.base); hi = Math.max(hi, f.base + f.h); left = Math.min(left, lx); right = Math.max(right, lx + f.w);
      x += f.adv;
    }
    if (!placed.length || hi <= lo) return null;
    const bw = right - left, bh = hi - lo, cols = Math.max(4, Math.round(ROWS * bw / bh)), cells = new Uint8Array(ROWS * cols);
    for (const [f, lx] of placed) {
      const c0 = (lx - left) / bw * cols, c1 = (lx + f.w - left) / bw * cols, r0 = (hi - f.base - f.h) / bh * ROWS, r1 = (hi - f.base) / bh * ROWS;
      for (let r = Math.max(0, Math.floor(r0)); r < Math.min(ROWS, Math.ceil(r1)); r++)
        for (let c = Math.max(0, Math.floor(c0)); c < Math.min(cols, Math.ceil(c1)); c++) {
          const gy = Math.min(GRID - 1, Math.floor((r + 0.5 - r0) / (r1 - r0) * GRID)), gx = Math.min(GRID - 1, Math.floor((c + 0.5 - c0) / (c1 - c0) * GRID));
          if (gy < 0 || gx < 0) continue;
          const i = gy * GRID + gx;
          if (f.bits[i >> 5] & (0x80000000 >>> (i & 31))) cells[r * cols + c] = 1;
        }
    }
    return { cells, cols, aspect: bw / bh };
  }

  /** How alike the photo's line is to a font's line of the same words (0 - 100): the cells set in one only, over
   *  the cells set in either (the font's line stretched to the photo's width), and how much wider or narrower. */
  function alikeLine(photoLine, font, text) {
    const fl = fontLine(font, Array.from(text.replace(/\s+/g, "")));
    if (!fl) return 0;
    const pc = photoLine.cols;
    let x = 0, o = 0;
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < pc; c++) {
        const a = photoLine.cells[r * pc + c], b = fl.cells[r * fl.cols + Math.min(fl.cols - 1, Math.floor(c * fl.cols / pc))];
        if (a !== b) x++;
        if (a || b) o++;
      }
    const shape = o ? x / o : 1, width = Math.min(1, Math.abs(Math.log(photoLine.aspect / fl.aspect)));
    return Math.max(0, Math.round((1 - (shape * 0.75 + width * 0.25)) * 1000) / 10);
  }

  /** The best of each family by the whole line, best first. */
  function rankLine(photoLine, text, cat, bins, kinds, n) {
    const best = new Map();
    for (const e of cat.fonts) {
      if (kinds && !kinds.includes(e.kind)) continue;
      const bytes = bins[e.bin];
      if (!bytes || !isLetterFont(cat, bins, e)) continue;
      const score = alikeLine(photoLine, readFont(cat, bytes, e), text);
      const had = best.get(e.family);
      if (!had || score > had.score) best.set(e.family, { entry: e, score });
    }
    return Array.from(best.values()).sort((a, b) => b.score - a.score).slice(0, n || 10);
  }

  // ---- joined letters, the second look: the line drawn with the font itself -------------------------------------

  const FINE = 40;

  /** The box round the letters found: {x0, y0, x1, y1}. */
  function inkBox(found) {
    return { x0: Math.min(...found.map(f => f.x0)), y0: Math.min(...found.map(f => f.y0)),
             x1: Math.max(...found.map(f => f.x1)), y1: Math.max(...found.map(f => f.y1)) };
  }

  /** The ink (m: 1 where ink, w x h) inside box as FINE rows of cells (a cell with a third ink is set: a script's
   *  thin strokes kept). */
  function maskCells(m, w, h, box) {
    const bw = box.x1 - box.x0, bh = box.y1 - box.y0, cols = Math.max(4, Math.round(FINE * bw / bh)), cells = new Uint8Array(FINE * cols);
    for (let r = 0; r < FINE; r++) {
      const ya = box.y0 + r * bh / FINE, yb = box.y0 + (r + 1) * bh / FINE;
      for (let c = 0; c < cols; c++) {
        const xa = box.x0 + c * bw / cols, xb = box.x0 + (c + 1) * bw / cols;
        let n = 0, t = 0;
        for (let y = Math.floor(ya); y < Math.max(Math.floor(ya) + 1, Math.ceil(yb)) && y < h; y++)
          for (let x = Math.floor(xa); x < Math.max(Math.floor(xa) + 1, Math.ceil(xb)) && x < w; x++) { t++; n += m[y * w + x]; }
        cells[r * cols + c] = t && n / t >= 0.34 ? 1 : 0;
      }
    }
    return { cells, cols, rows: FINE, aspect: bw / bh };
  }

  /** Each set cell's neighbours set too (a cell's slip either way forgiven). */
  function grow(cells, cols, rows) {
    const out = new Uint8Array(cells.length);
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        if (!cells[r * cols + c]) continue;
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr, cc = c + dc;
          if (rr >= 0 && rr < rows && cc >= 0 && cc < cols) out[rr * cols + cc] = 1;
        }
      }
    return out;
  }

  /**
   * How alike two lines of ink are (maskCells of each; 0 - 100), the second stretched to the first's width: how
   * much of each one's ink is on or next to the other's (a stroke a little thinner or a cell along forgiven), how
   * much is on it exactly, and how much wider or narrower the line is.
   */
  function alikeCells(a, b) {
    const rows = a.rows, cols = a.cols, bb = new Uint8Array(rows * cols);
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) bb[r * cols + c] = b.cells[r * b.cols + Math.min(b.cols - 1, Math.floor((c + 0.5) * b.cols / cols))];
    const ga = grow(a.cells, cols, rows), gb = grow(bb, cols, rows);
    let na = 0, nb = 0, aNear = 0, bNear = 0, both = 0, either = 0;
    for (let i = 0; i < bb.length; i++) {
      const x = a.cells[i], y = bb[i];
      if (x) { na++; if (gb[i]) aNear++; }
      if (y) { nb++; if (ga[i]) bNear++; }
      if (x && y) both++;
      if (x || y) either++;
    }
    if (!na || !nb) return 0;
    const rec = aNear / na, prec = bNear / nb, f = 2 * rec * prec / Math.max(1e-6, rec + prec), iou = both / either;
    const width = Math.min(1, Math.abs(Math.log(a.aspect / b.aspect)));
    const off = (1 - f) * 0.45 + (1 - iou) * 0.35 + width * 0.2;
    return Math.max(0, Math.round((1 - off) * 1000) / 10);
  }

  root.FontMatch = { GRID, gray, median3, otsu, inkMask, letters, shrink, pair, readFont, shapeOff, alike, rank, measureDrawn, closeIn, lineCells, fontLine, alikeLine, rankLine, findLines,
                     inkBox, maskCells, alikeCells, linesInBox, isLetterFont };
  if (typeof module !== "undefined") module.exports = root.FontMatch;
})(typeof window !== "undefined" ? window : globalThis);
