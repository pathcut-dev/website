// Font Match - the page (plan part 291, docs/designs/FONT-MATCH-WEBSITE-DESIGN.md). The matching is match.js.
(function () {
  "use strict";
  const FUNCTION_URL = "https://dpqjcqdjounlocyptqht.supabase.co/functions/v1/sdc-admin";
  const PUBLISHABLE_KEY = "sb_publishable_YYXUO6A3nue2sZSuePGHbg_PeLb9g0R";     // (the same as the phone license page's: a publishable key only)
  const FM = window.FontMatch;
  const $ = id => document.getElementById(id);
  // ?data=folder (a test run on a PC: the fonts file from that folder, no sign-in; on the website there is none)
  // (only on this PC itself: on the website ?data= is ignored, so it can't skip the sign-in)
  const ON_THIS_PC = location.protocol === "file:" || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const LOCAL = ON_THIS_PC ? new URLSearchParams(location.search).get("data") : null;

  // the box being drawn (rect, angle, slant, quad) and the lines being matched (jobs: one for the boxed line, or one
  // for each line found when every line is matched at once; owner, 1 Dec: "scan both blocks of text at the same
  // time, and have two lists of matches"). A job: {rect, angle, slant, quad, line, mask, found, conf, words, photo,
  // whole, photoLine, chars, score, results, shown}.
  const state = { img: null, quad: null, angle: 0, slant: false, catalog: null, bins: {}, binsUrl: {}, jobs: [], cur: 0,
                  fonts: new Map(), pick: null, at: {}, foundAt: {}, reached: 1, boxes: [], sel: -1 };
  const J = () => state.jobs[state.cur];

  // ---- steps -----------------------------------------------------------------------------------------------------

  function show(id) {
    for (const s of ["signin", "s1", "s2", "s3", "s4", "s5"]) $(s).classList.toggle("hide", s !== id);
    const n = { s1: 1, s2: 2, s3: 3, s4: 4, s5: 4 }[id] || 0;
    $("steps").classList.toggle("hide", id === "signin");
    if (n) state.reached = Math.max(n, id === "s1" ? 1 : state.reached);
    for (const el of document.querySelectorAll(".st")) {
      const k = +el.dataset.step;
      el.classList.toggle("on", k === n);
      el.classList.toggle("done", k < n);
      // a step already reached can be clicked to go back to it (owner, 1 Dec)
      el.classList.toggle("go", k !== n && k <= state.reached);
      el.querySelector("b").innerHTML = k < n ? "&#10003;" : k;
    }
    $("again").classList.toggle("hide", id === "signin" || id === "s1");
    window.scrollTo(0, 0);
  }

  /** A step at the top clicked: back (or on) to a step already reached. */
  function goStep(k) {
    if (k > state.reached || $("signin").classList.contains("hide") === false) return;
    if (k === 1) show("s1");
    else if (k === 2 && state.img) { show("s2"); drawBox(); }
    else if (k === 3 && state.jobs.length) { show("s3"); showJob(state.cur); }
    else if (k === 4 && state.jobs.some(j => j.results)) show("s4");
  }

  /** Start again (owner, 1 Dec: "You have to click the back button three times"): back to step 1, the photo gone. */
  function startAgain() {
    if (!$("signin").classList.contains("hide")) return;
    state.img = null; state.jobs = []; state.cur = 0; state.pick = null; state.reached = 1;
    $("list").innerHTML = "";
    show("s1");
  }

  // ---- signing in and the fonts file -----------------------------------------------------------------------------

  async function call(action, body) {
    let r;
    try {
      r = await fetch(FUNCTION_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: PUBLISHABLE_KEY },
        body: JSON.stringify({ action, ...body }),
      });
    } catch (_) {
      return { ok: false, unreachable: true, message: "The server could not be reached. Check the internet connection and try again." };
    }
    return r.json().catch(() => ({ ok: false, message: "The server's answer was not understood (" + r.status + ")." }));
  }

  async function signIn() {
    $("signinMsg").textContent = "";
    $("signinBtn").disabled = true;
    try {
      const r = await call("fm_signin", { password: $("password").value });
      if (!r.ok) { $("signinMsg").textContent = r.message || "Not signed in."; return; }
      try { sessionStorage.setItem("fm_pass", r.pass); } catch (_) { /* private window: signed in for this page only */ }
      state.pass = r.pass;
      await startFonts();
    } catch (e) {
      $("signinMsg").textContent = "Something went wrong: " + (e && e.message);
    } finally { $("signinBtn").disabled = false; }
  }

  /** The fonts file's addresses (handed out for a short time to a signed-in visitor), and its list of fonts. */
  async function startFonts() {
    if (LOCAL) {
      state.catalogUrl = LOCAL.replace(/\/?$/, "/") + "catalog.json";
      for (const k of ["sans-serif", "serif", "display", "handwriting", "monospace"]) state.binsUrl[k] = LOCAL.replace(/\/?$/, "/") + k + ".bin";
    } else {
      const r = await call("fontmatch", { pass: state.pass });
      if (!r.ok) {
        // signed out (or the server can't be reached: the pass is kept, to try again without the password)
        if (!r.unreachable) try { sessionStorage.removeItem("fm_pass"); } catch (_) { }
        show("signin");
        $("signinMsg").textContent = r.message || "Please type the password again.";
        return;
      }
      state.catalogUrl = r.catalog;
      state.binsUrl = r.bins;
    }
    show("s1");
    $("fontsBusy").textContent = "Getting the list of fonts...";
    try {
      const r = await fetch(state.catalogUrl);
      if (!r.ok) throw new Error("(" + r.status + ")");
      state.catalog = await r.json();
    } catch (e) {
      $("fontsBusy").textContent = "The list of fonts could not be downloaded " + ((e && e.message) || "") + ". Reload the page to try again.";
      return;
    }
    const families = new Set(state.catalog.fonts.map(f => f.family)).size;
    $("fontsBusy").textContent = families.toLocaleString() + " Google fonts ready.";
    state.families = families;
    $("fromN").textContent = "from " + families.toLocaleString() + " Google fonts, best first";
    // the fonts file's parts, in the background (kept by the browser after the first visit)
    for (const k of Object.keys(state.binsUrl)) loadBin(k);
  }

  /** A part of the fonts file, kept by the browser after the first visit (the addresses change at every visit, so
   *  it is kept under its own name and the fonts file's date). */
  function loadBin(kind) {
    if (state.bins[kind]) return Promise.resolve(state.bins[kind]);
    const p = state.bins[kind] = (async () => {
      const key = "https://font-match.local/" + (state.catalog && state.catalog.made || "") + "/" + kind + ".bin";
      let cache = null;
      try { cache = await caches.open("font-match"); } catch (_) { /* no cache here (a private window): downloaded each time */ }
      if (cache) {
        const had = await cache.match(key);
        if (had) return new Uint8Array(await had.arrayBuffer());
      }
      const r = await fetch(state.binsUrl[kind]);
      if (!r.ok) throw new Error("The fonts file could not be downloaded (" + r.status + ").");
      const b = await r.arrayBuffer();
      if (cache) {
        try {
          await cache.put(key, new Response(b));
          // older dates of the fonts file go
          // (only when the fonts file has a date: without one every part kept would go, the others' too)
          const made = state.catalog && state.catalog.made;
          if (made) for (const req of await cache.keys()) if (!req.url.includes("/" + made + "/")) await cache.delete(req);
        } catch (_) { /* not kept: downloaded again next time */ }
      }
      return new Uint8Array(b);
    })();
    // a download that failed is tried again next time, not kept as failed until the page is reloaded
    p.catch(() => { if (state.bins[kind] === p) delete state.bins[kind]; });
    return p;
  }

  // ---- 1: the photo ----------------------------------------------------------------------------------------------

  function takeFile(f, then) {
    if (!f) return;
    const url = URL.createObjectURL(f);
    const im = new Image();
    im.onload = () => {
      // kept at most 2400 pixels across (enough for lettering, and quick); a small picture (a logo off a web page,
      // 200 pixels) enlarged to 1200, smoothly, so its letters are big enough to read and to see on the screen
      const big = Math.max(im.width, im.height), k = big > 2400 ? 2400 / big : big < 1200 ? 1200 / big : 1;
      const c = document.createElement("canvas");
      c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
      const cg = c.getContext("2d");
      cg.imageSmoothingEnabled = true; cg.imageSmoothingQuality = "high";
      cg.drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      state.orig = c;
      state.bright = 0; $("bright").value = 0; $("brightTxt").textContent = "0";
      state.img = levels(c, 0);
      state.jobs = []; state.cur = 0; state.reached = 1;
      const w = c.width, h = c.height;
      state.angle = 0; state.slant = false;
      state.rect = { x: w * 0.02, y: h * 0.02, w: w * 0.96, h: h * 0.96 };     // round it all until a line is found
      state.quad = null; state.boxes = []; state.sel = -1;
      $("angle").value = 0;
      angleText();
      findTheLines();
      show("s2");
      if (then) then();
      drawBox();
    };
    im.onerror = () => { URL.revokeObjectURL(url); alert("That file could not be read as a picture."); };
    im.src = url;
  }

  /**
   * The photo with its levels set by themselves (owner, 1 Dec: "adjust the levels or brightness, or should be done
   * automatically"): a dull or faded photo spread out (its darkest 1% made black and its lightest 1% white), then
   * the Brightness slider (-50 to 50) as a curve that lightens or darkens the middle tones only.
   */
  function levels(src, bright) {
    const w = src.width, h = src.height, c = document.createElement("canvas");
    c.width = w; c.height = h;
    const g = c.getContext("2d");
    g.drawImage(src, 0, 0);
    const id = g.getImageData(0, 0, w, h), d = id.data, hist = new Float64Array(256);
    for (let i = 0; i < d.length; i += 4) hist[(d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0]++;
    const n = w * h;
    let lo = 0, hi = 255, acc = 0;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * 0.01) { lo = v; break; } }
    acc = 0;
    for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= n * 0.01) { hi = v; break; } }
    // only a dull or faded photo is spread out: one that already runs from dark to light is left as it is (spread,
    // a red sign's orange border was taken for ink); one tone all over is left too
    if (hi - lo < 20 || hi - lo > 170) { lo = 0; hi = 255; }
    const gamma = Math.pow(2, -bright / 50), map = new Uint8Array(256);
    for (let v = 0; v < 256; v++) map[v] = Math.round(255 * Math.pow(Math.min(1, Math.max(0, (v - lo) / (hi - lo))), gamma));
    for (let i = 0; i < d.length; i += 4) { d[i] = map[d[i]]; d[i + 1] = map[d[i + 1]]; d[i + 2] = map[d[i + 2]]; }
    g.putImageData(id, 0, 0);
    return c;
  }

  /** The built-in samples (samples/samples.json): signs made with known fonts, each with its box. */
  async function showSamples() {
    let list = [];
    try { list = await (await fetch("samples/samples.json")).json(); } catch (_) { return; }
    const box = $("samples");
    for (const s of list) {
      const d = document.createElement("div");
      d.className = "sample";
      d.innerHTML = '<img alt=""><div><b></b><br><span style="color:#6b7486"></span></div>';
      d.querySelector("img").src = "samples/" + s.file;
      d.querySelector("b").textContent = s.title;
      // a real sign or logo (near): not made with a Google font - the closest ones found
      d.querySelector("span").textContent = s.font ? (s.near ? "Closest Google fonts: " : "Made with ") + s.font.replace(/ and /g, ", ") : "";
      d.addEventListener("click", async () => {
        const blob = await (await fetch("samples/" + s.file)).blob();
        takeFile(blob, () => {
          // a sample's own boxes, one for each line (a logo whose lines can't all be found by themselves: FedEx's two
          // colors, YouTube's You and Tube, the USPS eagle beside its words), drawn on the picture as made
          if (s.boxes) {
            const k = state.img.width / (s.w || state.img.width);
            state.boxes = s.boxes.map(r => ({ rect: { x: r.x * k, y: r.y * k, w: r.w * k, h: r.h * k }, angle: 0, slant: false, quad: null }));
            state.sel = -1; select(0); boxNote();
            return;
          }
          if (state.boxes.length) return;          // the lines found by themselves; else the sample's own box
          const k = state.img.width / (s.w || state.img.width);
          state.boxes = [{ rect: { x: s.rect.x * k, y: s.rect.y * k, w: s.rect.w * k, h: s.rect.h * k }, angle: s.angle || 0, slant: false, quad: null }];
          select(0);
        });
      });
      box.appendChild(d);
    }
  }

  // ---- 2: the box ------------------------------------------------------------------------------------------------

  /** The lines of lettering in the photo (found on a copy at most 900 pixels across), the box on the biggest. */
  function findTheLines() {
    const im = state.img, k = Math.min(1, 900 / Math.max(im.width, im.height));
    const c = document.createElement("canvas");
    c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
    c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
    const g = FM.gray(c.getContext("2d").getImageData(0, 0, c.width, c.height).data, c.width, c.height);
    state.lines = FM.findLines(g, c.width, c.height).map(r => ({ x: r.x / k, y: r.y / k, w: r.w / k, h: r.h / k }));
    // a box for every line found, top to bottom, each straightened by itself (owner, 1 Dec: "It should always match
    // all the lines"); none found: one box round the whole picture
    state.boxes = state.lines.slice().sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2)).map(r => {
      state.slant = false; state.quad = null; state.angle = 0; state.rect = { ...r };
      return { rect: { ...r }, angle: findAngle(), slant: false, quad: null };
    });
    state.sel = -1;
    if (state.boxes.length) select(0);
    else { state.rect = { x: im.width * 0.02, y: im.height * 0.02, w: im.width * 0.96, h: im.height * 0.96 }; state.angle = 0; state.slant = false; state.quad = null; }
    boxNote();
  }

  function boxNote() {
    const n = state.boxes.length;
    $("linesNote").textContent = n ? n + (n === 1 ? " line" : " lines") + " of lettering to match." : "No lettering found by itself: drag a box round it.";
    $("readBtn").disabled = !n && !state.rect;
  }

  /** The box being changed put back in its place in the list. */
  function keepBox() {
    if (state.sel >= 0 && state.boxes[state.sel])
      state.boxes[state.sel] = { rect: { ...state.rect }, angle: state.angle, slant: state.slant, quad: state.quad && state.quad.map(v => v.slice()) };
  }

  /** A box picked to change: its straighten and slant shown. */
  function select(i) {
    keepBox();
    state.sel = i;
    const b = state.boxes[i];
    state.rect = { ...b.rect }; state.angle = b.angle; state.slant = b.slant; state.quad = b.quad && b.quad.map(v => v.slice());
    $("angle").value = b.angle; angleText();
    $("angleNote").textContent = b.angle ? (b.angle > 0 ? "+" : "") + b.angle + "\u00b0 (found by itself)" : "";
    $("slantBtn").textContent = b.slant ? "Back to a plain box" : "Take out the slant (4 corners)";
    state.autoDone = true;
    drawBox();
  }

  /** A box taken away (owner, 1 Dec: "need a way to delete a ... rectangle"): a line found that isn't lettering. */
  function deleteBox(i) {
    keepBox();
    state.boxes.splice(i, 1);
    state.sel = -1;
    if (state.boxes.length) select(Math.min(i, state.boxes.length - 1));
    else { state.rect = null; drawBox(); }
    boxNote();
  }

  /** A new box, in the middle of the photo (or where it was dragged), to be moved onto a line not found. */
  function addBox(r) {
    keepBox();
    const im = state.img;
    state.boxes.push({ rect: r || { x: im.width * 0.2, y: im.height * 0.4, w: im.width * 0.6, h: im.height * 0.2 }, angle: 0, slant: false, quad: null });
    state.sel = -1;
    select(state.boxes.length - 1);
    state.autoDone = false;      // straightened by itself once it is moved onto the words
    boxNote();
  }

  /** Where a box's x is drawn: just outside its top right corner. */
  function crossAt(b) {
    const q = corners(b), shown = $("boxCanvas").getBoundingClientRect().width || 900, k = 900 / shown;
    const rr = 12 * k / (state.view || 1);
    return { x: q[1][0] + rr * 0.3, y: q[1][1] - rr * 1.2, r: rr };
  }

  /** The box's four corners in the photo (top left, top right, bottom right, bottom left). */
  function corners(b) {
    b = b || state;
    if (b.slant && b.quad) return b.quad;
    const r = b.rect, cx = r.x + r.w / 2, cy = r.y + r.h / 2, a = b.angle * Math.PI / 180;
    const pts = [[-r.w / 2, -r.h / 2], [r.w / 2, -r.h / 2], [r.w / 2, r.h / 2], [-r.w / 2, r.h / 2]];
    return pts.map(([x, y]) => [cx + x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)]);
  }

  function drawBox() {
    const c = $("boxCanvas"), im = state.img;
    const scale = Math.min(1, 900 / im.width);
    c.width = Math.round(im.width * scale); c.height = Math.round(im.height * scale);
    state.view = scale;
    const g = c.getContext("2d");
    g.drawImage(im, 0, 0, c.width, c.height);
    keepBox();
    const shownW = c.getBoundingClientRect().width || c.width, px = c.width / shownW;
    state.boxes.forEach((b, i) => {
      const sel = i === state.sel, q = corners(b).map(([x, y]) => [x * scale, y * scale]);
      if (!sel) {
        g.strokeStyle = "#2ecc71"; g.lineWidth = 2 * px; g.setLineDash([5 * px, 4 * px]);
        g.beginPath(); q.forEach(([x, y], k) => k ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.stroke();
        g.setLineDash([]);
      }
      // its number, and its x to take it away
      g.fillStyle = sel ? "#2f8cff" : "#2ecc71"; g.fillRect(q[0][0], q[0][1] - 18 * px, 20 * px, 18 * px);
      g.fillStyle = "#fff"; g.font = "bold " + Math.round(14 * px) + "px system-ui"; g.fillText(String(i + 1), q[0][0] + 5 * px, q[0][1] - 4 * px);
      const x = crossAt(b);
      g.fillStyle = "#d93025"; g.beginPath(); g.arc(x.x * scale, x.y * scale, x.r * scale, 0, 7); g.fill();
      g.strokeStyle = "#fff"; g.lineWidth = 2.2 * px; const d = x.r * scale * 0.45;
      g.beginPath(); g.moveTo(x.x * scale - d, x.y * scale - d); g.lineTo(x.x * scale + d, x.y * scale + d);
      g.moveTo(x.x * scale + d, x.y * scale - d); g.lineTo(x.x * scale - d, x.y * scale + d); g.stroke();
      // every box's corners can be dragged at once (owner, 2 Dec: "show the handles of both boxes at the same time")
      if (!sel) {
        const hs = Math.max(5, 7 * px);
        g.strokeStyle = "#2ecc71"; g.lineWidth = 2 * px;
        for (const [hx, hy] of q) { g.fillStyle = "#fff"; g.fillRect(hx - hs, hy - hs, hs * 2, hs * 2); g.strokeRect(hx - hs, hy - hs, hs * 2, hs * 2); }
      }
    });
    if (state.sel < 0 || !state.rect) return;
    const q = corners().map(([x, y]) => [x * scale, y * scale]);
    g.fillStyle = "#2f8cff22"; g.strokeStyle = "#2f8cff"; g.lineWidth = 2; g.setLineDash([7, 5]);
    g.beginPath(); q.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.fill(); g.stroke();
    g.setLineDash([]);
    // the handles the same size on the screen however big the photo is shown (a finger on a phone)
    const shown = c.getBoundingClientRect().width || c.width, hs = Math.max(6, 9 * c.width / shown);
    for (const [x, y] of q) { g.fillStyle = "#fff"; g.fillRect(x - hs, y - hs, hs * 2, hs * 2); g.strokeRect(x - hs, y - hs, hs * 2, hs * 2); }
  }

  function boxDrag() {
    const c = $("boxCanvas");
    let drag = null;
    const at = e => {
      const r = c.getBoundingClientRect(), k = c.width / r.width;
      return [(e.clientX - r.left) * k / state.view, (e.clientY - r.top) * k / state.view];
    };
    const inside = (qq, p) => { let ins = false; for (let a = 0, b = 3; a < 4; b = a++) { const [xa, ya] = qq[a], [xb, yb] = qq[b]; if ((ya > p[1]) !== (yb > p[1]) && p[0] < (xb - xa) * (p[1] - ya) / (yb - ya) + xa) ins = !ins; } return ins; };
    c.addEventListener("pointerdown", e => {
      keepBox();
      const r = c.getBoundingClientRect(), p = at(e), near = 22 * (c.width / (r.width || c.width)) / state.view;
      const xi = state.boxes.findIndex(b => { const x = crossAt(b); return Math.hypot(x.x - p[0], x.y - p[1]) < x.r * 1.3; });
      if (xi >= 0) { deleteBox(xi); return; }
      const has = state.sel >= 0 && state.rect;
      let i = has ? corners().findIndex(([x, y]) => Math.hypot(x - p[0], y - p[1]) < near * 1.5) : -1;
      if (i < 0) {
        // another box's corner: that box picked and its corner dragged
        for (let bi = 0; bi < state.boxes.length && i < 0; bi++) {
          if (bi === state.sel) continue;
          const ci = corners(state.boxes[bi]).findIndex(([x, y]) => Math.hypot(x - p[0], y - p[1]) < near * 1.5);
          if (ci >= 0) { select(bi); i = ci; }
        }
      }
      if (i >= 0) drag = { corner: i, from: p };
      else if (has && inside(corners(), p)) drag = { move: true, from: p, rect: { ...state.rect }, quad: state.quad && state.quad.map(v => v.slice()) };
      else {
        const bi = state.boxes.findIndex(b => inside(corners(b), p));
        if (bi >= 0) { select(bi); drag = { move: true, from: p, rect: { ...state.rect }, quad: null }; }
        else drag = { draw: true, from: p };      // dragged on the photo: a new box
      }
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener("pointermove", e => {
      if (!drag) return;
      const p = at(e), dx = p[0] - drag.from[0], dy = p[1] - drag.from[1];
      if (drag.draw) {
        if (Math.abs(dx) < 8 / state.view && Math.abs(dy) < 8 / state.view) return;
        const rr = { x: Math.min(p[0], drag.from[0]), y: Math.min(p[1], drag.from[1]), w: Math.abs(dx), h: Math.abs(dy) };
        if (!drag.made) { addBox(rr); drag.made = true; } else state.rect = rr;
      } else if (drag.move) {
        if (state.slant) state.quad = drag.quad.map(([x, y]) => [x + dx, y + dy]);
        else state.rect = { ...drag.rect, x: drag.rect.x + dx, y: drag.rect.y + dy };
      } else if (state.slant) {
        state.quad[drag.corner] = p;
      } else {
        // a corner: the opposite one stays (the box in its own turned frame)
        const q = corners(), o = q[(drag.corner + 2) % 4], a = state.angle * Math.PI / 180;
        const ux = Math.cos(a), uy = Math.sin(a), vx = -Math.sin(a), vy = Math.cos(a);
        const ddx = p[0] - o[0], ddy = p[1] - o[1];
        const w = Math.abs(ddx * ux + ddy * uy), h = Math.abs(ddx * vx + ddy * vy);
        const cx = (p[0] + o[0]) / 2, cy = (p[1] + o[1]) / 2;
        state.rect = { x: cx - w / 2, y: cy - h / 2, w: Math.max(10, w), h: Math.max(6, h) };
      }
      drawBox();
    });
    c.addEventListener("pointerup", () => { drag = null; keepBox(); });
  }

  function angleText() { $("angleTxt").textContent = (+state.angle).toFixed(1).replace(".0", "") + "°"; }

  /** The boxed line taken out of the photo, straight: each pixel from the four corners (bilinear), about 200
   *  pixels high. */
  let pixels = null;     // {img, data}: the pixels of state.img (a new photo, brightness or turn makes a new canvas)
  function takeLine(b) {
    const q = corners(b), im = state.img;
    const top = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]), left = Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]);
    const H = Math.max(40, Math.min(240, Math.round(left))), W = Math.max(40, Math.min(3000, Math.round(top * H / left)));
    // the photo's pixels read once for each photo (findAngle takes the line 61 times: reading the whole photo each
    // time froze the page for seconds on a phone's photo)
    if (!pixels || pixels.img !== im) pixels = { img: im, data: im.getContext("2d").getImageData(0, 0, im.width, im.height).data };
    const src = pixels.data, sw = im.width, sh = im.height;
    const out = new ImageData(W, H);
    for (let y = 0; y < H; y++) {
      const v = (y + 0.5) / H;
      for (let x = 0; x < W; x++) {
        const u = (x + 0.5) / W;
        const px = (1 - v) * ((1 - u) * q[0][0] + u * q[1][0]) + v * ((1 - u) * q[3][0] + u * q[2][0]);
        const py = (1 - v) * ((1 - u) * q[0][1] + u * q[1][1]) + v * ((1 - u) * q[3][1] + u * q[2][1]);
        const ix = Math.max(0, Math.min(sw - 1, Math.round(px))), iy = Math.max(0, Math.min(sh - 1, Math.round(py)));
        const s = (iy * sw + ix) * 4, d = (y * W + x) * 4;
        out.data[d] = src[s]; out.data[d + 1] = src[s + 1]; out.data[d + 2] = src[s + 2]; out.data[d + 3] = 255;
      }
    }
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    c.getContext("2d").putImageData(out, 0, 0);
    return c;
  }

  /** How level the box's letters are at this turn: how uneven its rows of ink are (letters' tops and bottoms line up). */
  function levelAt(a) {
    const keep = state.angle;
    state.angle = a;
    const c = takeLine(), g = FM.gray(c.getContext("2d").getImageData(0, 0, c.width, c.height).data, c.width, c.height);
    state.angle = keep;
    const m = FM.inkMask(g, c.width, c.height);
    let mean = 0;
    const rows = new Float64Array(c.height);
    for (let y = 0; y < c.height; y++) { let s = 0; for (let x = 0; x < c.width; x++) s += m[y * c.width + x]; rows[y] = s; mean += s; }
    mean /= c.height;
    let v = 0;
    for (const r of rows) v += (r - mean) * (r - mean);
    return v;
  }

  /** The turn that makes the boxed letters most level, from -15 to 15 degrees: every 1.5 degrees, then each half
   *  degree round the best (25 tries, not 61: each try reads the line and finds its ink, which made a photo with
   *  several lines slow on a phone). every: each half degree (the tests compare the two). */
  function findAngle(every) {
    let best = 0, bestV = -1;
    const tried = new Set();
    const consider = a => {
      if (tried.has(a)) return;
      tried.add(a);
      const v = levelAt(a);
      if (v > bestV) { bestV = v; best = a; }
    };
    if (every === true) { for (let a = -15; a <= 15; a += 0.5) consider(a); return best; }
    for (let a = -15; a <= 15; a += 1.5) consider(a);
    const coarse = best;
    for (const d of [-1, -0.5, 0.5, 1]) { const a = coarse + d; if (a >= -15 && a <= 15) consider(a); }
    return best;
  }

  // ---- 3: the letters --------------------------------------------------------------------------------------------

  let worker = null;
  async function reader() {
    if (!worker) {
      worker = await Tesseract.createWorker("eng", 1, {
        workerPath: "vendor/worker.min.js", corePath: "vendor/", langPath: "vendor/", gzip: true,
      });
      await worker.setParameters({ tessedit_pageseg_mode: "7" });     // one line of text
    }
    return worker;
  }

  /** A job of the box as it is now (its own copy: the box can then be moved for another line). */
  function jobOfBox() {
    return { rect: { ...state.rect }, angle: state.angle, slant: state.slant, quad: state.quad && state.quad.map(v => v.slice()) };
  }

  /** Next: every box (owner, 1 Dec: "It should always match all the lines"), top to bottom. */
  function readBoxes() {
    keepBox();
    const list = state.boxes.length ? state.boxes : state.rect ? [jobOfBox()] : [];
    if (!list.length) return;
    const jobs = [];
    for (const b of list) jobs.push(...splitBox({ rect: { ...b.rect }, angle: b.angle, slant: b.slant, quad: b.quad && b.quad.map(v => v.slice()) }));
    readJobs(jobs);
  }

  /** The box being changed alone (the tests). */
  function readBoxed() { readJobs(splitBox(jobOfBox())); }

  /** A box round two or more lines split into them, each matched by itself. */
  function splitBox(box) {
    const c = takeLine(box);
    const g = FM.gray(c.getContext("2d").getImageData(0, 0, c.width, c.height).data, c.width, c.height);
    const bands = box.slant ? [] : FM.linesInBox(FM.inkMask(g, c.width, c.height), c.width, c.height);
    if (!bands.length) return [box];
    // each line its own box: the same width and turn, its rows of the box (and a little round them)
    const r = box.rect, k = r.h / c.height, a = box.angle * Math.PI / 180, cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    return bands.map(b => {
      const pad = (b.y1 - b.y0) * 0.15, y0 = Math.max(0, b.y0 - pad), y1 = Math.min(c.height, b.y1 + pad);
      const dy = ((y0 + y1) / 2 - c.height / 2) * k, hh = (y1 - y0) * k;
      const ncx = cx - dy * Math.sin(a), ncy = cy + dy * Math.cos(a);
      return { rect: { x: ncx - r.w / 2, y: ncy - hh / 2, w: r.w, h: hh }, angle: box.angle, slant: false, quad: null };
    });
  }

  /** The line's picture made ready for the reader: the ink black on white, with a margin, the letters px pixels
   *  high (the reader misses both small and very big letters, and reads some sizes better than others). raw: the
   *  photo's own grays instead of the ink (for another try). */
  function forReader(j, raw, px) {
    const c = j.line, ib = FM.inkBox(j.found), k = j.found.length ? px / Math.max(8, ib.y1 - ib.y0) : 1, m = 24;
    const out = document.createElement("canvas");
    out.width = Math.round(c.width * k) + 2 * m; out.height = Math.round(c.height * k) + 2 * m;
    const g = out.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, out.width, out.height);
    const ink = document.createElement("canvas");
    ink.width = c.width; ink.height = c.height;
    const ig = ink.getContext("2d"), id = c.getContext("2d").getImageData(0, 0, c.width, c.height);
    if (raw) {
      // the grays, dark letters on light (turned over when the letters are the light ones)
      const gr = FM.gray(id.data, c.width, c.height);
      let inkSum = 0, bgSum = 0, ni = 0;
      for (let i = 0; i < gr.length; i++) if (j.mask[i]) { inkSum += gr[i]; ni++; } else bgSum += gr[i];
      const flip = ni && inkSum / ni > bgSum / Math.max(1, gr.length - ni);
      for (let i = 0; i < gr.length; i++) { const v = flip ? 255 - gr[i] : gr[i]; id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = v; id.data[i * 4 + 3] = 255; }
    } else {
      for (let i = 0; i < j.mask.length; i++) { const v = j.mask[i] ? 0 : 255; id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = v; id.data[i * 4 + 3] = 255; }
    }
    ig.putImageData(id, 0, 0);
    g.imageSmoothingQuality = "high";
    g.drawImage(ink, m, m, out.width - 2 * m, out.height - 2 * m);
    return out;
  }

  /** The words of a line read, at three sizes (and the photo's grays), the reading found most often kept. */
  async function readJob(j) {
    const w = await reader(), want = j.found.length;
    const one = async (raw, px) => {
      try {
        const r = await w.recognize(forReader(j, raw, px));
        // where each letter read sits, back in the line's own pixels (the picture was the line at k times, with a
        // margin of 24): a piece with no letter read over it is a mark, not a letter
        const ib = FM.inkBox(j.found), k = j.found.length ? px / Math.max(8, ib.y1 - ib.y0) : 1;
        // only letters, figures and a few marks: what the reader makes of a frame or a scratch (~ | _) goes
        const syms = (r.data.symbols || []).filter(s => /^[A-Za-z0-9&.,'!?-]$/.test(s.text));
        const text = (r.data.text || "").replace(/[^A-Za-z0-9&.,'!?\-\s]/g, "").replace(/\s+/g, " ").trim(), conf = syms.map(s => s.confidence);
        const n = text.replace(/\s+/g, "").length, mean = conf.length ? conf.reduce((a, b) => a + b, 0) / conf.length : 0;
        const spans = syms.filter(s => /[A-Za-z0-9&]/.test(s.text) && s.bbox).map(s => [(s.bbox.x0 - 24) / k, (s.bbox.x1 - 24) / k]);
        return { text, conf, fits: n === want && n > 0, mean, spans };
      } catch (_) { return { text: "", conf: [], fits: false, mean: 0 }; }
    };
    // the ink read with the letters at three sizes (one size alone reads some letters wrong: "Happy Bothday" at
    // 100 pixels, "Happy Birthday" at 45 and 70), and the photo's own grays too when none gives a letter for every
    // piece; the words read most often win, those with a letter for every piece first, then the surest
    const tries = [];
    for (const px of [70, 45, 100]) tries.push(await one(false, px));
    if (!tries.some(t => t.fits) && want) tries.push(await one(true, 80));
    // nothing read as a line: read as one word (the reader returned nothing for a big condensed "DAREX" as a line)
    if (!tries.some(t => t.text)) {
      await w.setParameters({ tessedit_pageseg_mode: "8" });
      for (const px of [70, 100, 45]) tries.push(await one(false, px));
      await w.setParameters({ tessedit_pageseg_mode: "7" });
    }
    const votes = new Map();
    for (const t of tries) {
      if (!t.text) continue;
      const v = votes.get(t.text) || { t, n: 0, mean: 0 };
      v.n++; v.mean = Math.max(v.mean, t.mean); if (t.mean >= v.t.mean) v.t = t;
      votes.set(t.text, v);
    }
    // a letter for every piece first; then the surest, a reading found at more sizes counting a little ("SCANS" twice
    // at 96-97 against "sears" once at 99: sears; "Bothday" once at 97 against "Birthday" twice at 99: Birthday)
    const best = Array.from(votes.values()).sort((a, b) => (b.t.fits - a.t.fits) || ((b.mean + 1.5 * (b.n - 1)) - (a.mean + 1.5 * (a.n - 1))))[0];
    if (!best) { j.words = ""; j.conf = []; return; }
    j.words = best.t.text; j.conf = best.t.conf; j.spans = best.t.spans || [];
    // more pieces than letters: the everyday fonts' letters wanted (the fonts file is usually in by now)
    if (j.found.length > j.words.replace(/\s+/g, "").length && !refCache && state.catalog)
      // (a help only: if the fonts file can't be had just now, the letters are read without it)
      for (const k of ["sans-serif", "serif", "display"]) if (state.binsUrl[k]) { try { state.bins[k] = await loadBin(k); } catch (_) { } }
    dropMarks(j);
    smallLetters(j);
  }

  /** A capital read where the photo's letter is only as tall as the small letters beside it (s, c, o, v, w, x, z, u
   *  look the same both ways but for their size: the reader made "sears" "Sears"): made small. */
  function smallLetters(j) {
    const chars = Array.from(j.words), idx = [];
    chars.forEach((c, i) => { if (!/\s/.test(c)) idx.push(i); });
    if (idx.length !== j.found.length) return;
    const small = idx.filter(i => /[acemnorsuvwxz]/.test(chars[i])).map(i => j.found[idx.indexOf(i)]);
    if (!small.length) return;
    const xh = small.map(p => p.y1 - p.y0).sort((a, b) => a - b)[small.length >> 1];
    idx.forEach((ci, k) => {
      const p = j.found[k];
      if (/[COSUVWXZ]/.test(chars[ci]) && Math.abs((p.y1 - p.y0) - xh) < xh * 0.12) chars[ci] = chars[ci].toLowerCase();
    });
    j.words = chars.join("");
  }

  let refCache = null;
  /** A few everyday fonts' letters from the fonts file (for telling a letter from a mark), once the file is in. */
  function refFonts() {
    if (refCache) return refCache;
    if (!state.catalog) return [];
    const names = ["Roboto", "Open Sans", "Montserrat", "Lato", "Oswald", "Merriweather", "Playfair Display", "Poppins", "Anton", "Archivo", "Noto Serif", "Bebas Neue"];
    const out = [];
    for (const e of state.catalog.fonts) {
      const bytes = state.bins[e.bin];
      if (!names.includes(e.family) || !(bytes instanceof Uint8Array)) continue;
      out.push(FM.readFont(state.catalog, bytes, e));
    }
    if (out.length >= 6) refCache = out;
    return out;
  }

  /** Pieces at either end of the line standing well apart from the letters, when there are more pieces than letters
   *  read: a star, a bullet, a (R) (owner, 2 Dec: the stars either side of a sign's MAIL were read as X and x) - left
   *  out of the letters and of the words. */
  function dropMarks(j) {
    const tidy = t => t.replace(/^[^A-Za-z0-9&]+|[^A-Za-z0-9&.!?]+$/g, "");
    const want = () => tidy(j.words).replace(/\s+/g, "").length;
    j.words = tidy(j.words);
    // a small mark up high at the end (a (R) or TM, read as "." or "&" or not at all): out, and its letter too
    for (let more = j.found.length >= 3; more;) {
      more = false;
      const f = j.found, last = f[f.length - 1], hs = f.map(p => p.y1 - p.y0).sort((a, b) => a - b), L = hs[hs.length >> 1];
      const foot = f.slice(0, -1).map(p => p.y1).sort((a, b) => a - b)[(f.length - 1) >> 1];
      const lh = last.y1 - last.y0, endCh = j.words.trim().slice(-1);
      // up high and small, or read as a full stop too big for one, or as an & too small for one
      if ((lh < L * 0.55 && last.y1 < foot - L * 0.35) || (/[.,]/.test(endCh) && lh > L * 0.3 && lh < L * 0.7) ||
          (endCh === "&" && lh < L * 0.6)) {
        f.pop(); j.conf.splice(f.length, 1);
        const chars = j.words.replace(/\s+/g, "");
        if (chars.length > f.length && /[^A-Za-z0-9]$/.test(j.words)) j.words = j.words.slice(0, -1).trim();
        more = f.length >= 3;
      }
    }
    // a piece no letter read is over (a star either side of MAIL, a badge): out, while there are more pieces than
    // letters read
    if (j.found.length > want() && j.spans && j.spans.length >= want() && want() > 0) {
      const over = f => j.spans.some(([a, b]) => Math.min(b, f.x1) - Math.max(a, f.x0) > 0.3 * Math.min(b - a, f.x1 - f.x0));
      const keep = j.found.map(over);
      if (keep.filter(Boolean).length >= want()) {
        j.conf = j.conf.filter((_, i) => keep[i] !== false || i >= keep.length);
        j.found = j.found.filter((_, i) => keep[i]);
      }
    }
    // a lone character at either end that its piece looks nothing like (a star read as x or X): the piece and the
    // character go (a real letter is within about 0.35 of the same letter in one of the everyday fonts)
    const refs0 = refFonts();
    for (let more = refs0.length > 0; more;) {
      more = false;
      const parts = j.words.trim().split(/\s+/), f = j.found;
      if (parts.length < 2 || f.length !== parts.join("").length) break;
      for (const end of ["first", "last"]) {
        const tok = end === "first" ? parts[0] : parts[parts.length - 1];
        if (tok.length !== 1 || !/[A-Za-z]/.test(tok)) continue;
        const p = end === "first" ? f[0] : f[f.length - 1];
        let best = 1;
        for (const r of refs0) for (const c of [tok, tok.toUpperCase(), tok.toLowerCase()]) if (r[c]) best = Math.min(best, FM.shapeOff(p.bits, r[c].bits));
        if (window.FM_DEBUG) console.log("LONE", tok, best.toFixed(3));
        if (best > 0.45) {
          if (end === "first") { f.shift(); j.conf.shift(); parts.shift(); } else { f.pop(); j.conf.pop(); parts.pop(); }
          j.words = parts.join(" ");
          more = true;
          break;
        }
      }
    }
    // still more pieces than letters: an end piece goes, the one that looks less like the letter read there (the
    // same letter in a few everyday fonts: a star is like no L)
    const refs = refFonts();
    while (j.found.length > want() && j.found.length >= 3 && refs.length) {
      const chars = Array.from(j.words.replace(/\s+/g, "")), f = j.found;
      const unlike = list => {
        let sum = 0, n = 0;
        list.forEach((p, i) => { const ch = chars[i]; if (!ch) return; let best = 1;
          for (const r of refs) if (r[ch]) best = Math.min(best, FM.shapeOff(p.bits, r[ch].bits));
          sum += best; n++; });
        return n ? sum / n : 1;
      };
      const dropFirst = unlike(f.slice(1, 1 + chars.length)), dropLast = unlike(f.slice(0, chars.length));
      if (dropFirst <= dropLast) { f.shift(); j.conf.shift(); } else { f.pop(); j.conf.pop(); }
    }
    while (j.found.length > want() && j.found.length >= 3) {
      const f = j.found, gaps = [];
      for (let i = 1; i < f.length; i++) gaps.push(f[i].x0 - f[i - 1].x1);
      const sorted = gaps.slice().sort((a, b) => a - b), mid = Math.max(1, sorted[sorted.length >> 1]);
      const first = gaps[0], last = gaps[gaps.length - 1];
      if (Math.max(first, last) < mid * 2.2) break;
      if (first >= last) { f.shift(); j.conf.shift(); } else { f.pop(); j.conf.pop(); }
      // the reader's guess for the mark (X, x, *) goes from the words too, when there was one
      const w = j.words.trim();
      if (w.replace(/\s+/g, "").length > f.length) {
        const parts = w.split(/\s+/);
        if (first >= last && parts.length > 1 && parts[0].length === 1) parts.shift();
        else if (first < last && parts.length > 1 && parts[parts.length - 1].length === 1) parts.pop();
        j.words = parts.join(" ");
      }
    }
  }

  async function readJobs(jobs) {
    state.picked = null;
    $("letterEdit").classList.add("hide");
    for (const j of jobs) {
      j.line = takeLine(j);
      const c = j.line, g = FM.gray(c.getContext("2d").getImageData(0, 0, c.width, c.height).data, c.width, c.height);
      j.mask = FM.inkMask(g, c.width, c.height);
      j.found = FM.letters(j.mask, c.width, c.height);
      j.words = ""; j.conf = []; j.results = null;
    }
    state.jobs = jobs; state.cur = 0; state.reached = 3;
    show("s3");
    buildLines();
    $("findBtn").disabled = true;
    for (let i = 0; i < jobs.length; i++) {
      $("readBusy").textContent = jobs.length > 1 ? "Reading line " + (i + 1) + " of " + jobs.length + "..." : "Reading the letters...";
      try {
        await readJob(jobs[i]);
      } catch (e) {
        // the reader couldn't start or failed: the words can still be typed
        console.warn("reading", e && e.message);
        if (state.jobs === jobs) $("readBusy").textContent = "The letters could not be read by themselves: type the words in the box.";
        countLetters();
        return;
      }
      if (state.jobs !== jobs) return;     // boxed again meanwhile: a newer reading has these lines
      jobs[i].el.words.value = jobs[i].words;
      countLetters();
    }
    $("readBusy").textContent = "";
    countLetters();
  }

  /** Is a line ready to match: a letter for every piece; else (joined letters, a piece more or less) the whole line
   *  is compared, so Find the fonts is never shut off while there are words and ink (owner, 1 Dec: "Why is font find
   *  button not clickable now?"). */
  function readyOf(j) {
    const want = (j.words || "").replace(/\s+/g, "").length, n = j.found.length;
    return { ok: want === n && n > 0, joined: n > 0 && want > 0 && n !== want, script: n > 0 && n < want, want, n };
  }

  /** Every line, one under the next (owner, 2 Dec: "show all the lines, one below the next, so you don't have to
   *  switch between them"): its picture with a box on each letter, its words and how many letters were found. */
  function buildLines() {
    const box = $("lines");
    box.innerHTML = "";
    $("letterEdit").classList.add("hide");
    box.parentNode.insertBefore($("letterEdit"), box.nextSibling);
    state.jobs.forEach((j, i) => {
      const d = document.createElement("div");
      d.className = "line3";
      d.innerHTML = '<div class="lh"></div><canvas></canvas><div class="wr"><label style="margin:0">Words:</label><input><span class="ct"></span></div>';
      d.querySelector(".lh").textContent = "Line " + (i + 1);
      d.querySelector(".lh").classList.toggle("hide", state.jobs.length < 2);
      j.el = { block: d, canvas: d.querySelector("canvas"), words: d.querySelector("input"), count: d.querySelector(".ct") };
      j.el.words.value = j.words || "";
      j.el.canvas.addEventListener("click", e => { if (state.cur !== i) { state.cur = i; state.picked = null; } letterAt(e); });
      j.el.words.addEventListener("input", () => { state.cur = i; countLetters(); });
      box.appendChild(d);
    });
    countLetters();
  }

  function showJob(i) {
    state.cur = i; state.picked = null;
    $("letterEdit").classList.add("hide");
    countLetters();
  }

  /** A letter's box clicked: its letter can be changed, or the piece left out (a speck, a line, a mark). */
  function letterAt(e) {
    const c = J().el.canvas, r = c.getBoundingClientRect(), k = c.width / r.width;
    const x = (e.clientX - r.left) * k, y = (e.clientY - r.top) * k;
    const i = J().found.findIndex(f => x >= f.x0 - 2 && x <= f.x1 + 2 && y >= f.y0 - 2 && y <= f.y1 + 2);
    state.picked = i >= 0 ? i : null;
    $("letterEdit").classList.toggle("hide", i < 0);
    J().el.block.appendChild($("letterEdit"));      // under the line clicked
    if (i < 0) { countLetters(); return; }
    const chars = Array.from(J().el.words.value.replace(/\s+/g, ""));
    $("letterNo").textContent = "Letter " + (i + 1) + ":";
    $("letterCh").value = chars[i] || "";
    $("letterCh").focus(); $("letterCh").select();
    countLetters();
  }

  /** The words with the letter at i (spaces not counted) set to ch. */
  function setLetter(i, ch) {
    const w = Array.from(J().el.words.value);
    let n = -1;
    for (let k = 0; k < w.length; k++) if (!/\s/.test(w[k]) && ++n === i) { w[k] = ch; break; }
    if (n < i) w.push(ch);
    J().el.words.value = w.join("");
  }

  function drawLine(j, unsure) {
    const src = j.line, c = j.el.canvas;
    c.width = src.width; c.height = src.height;
    const g = c.getContext("2d");
    g.drawImage(src, 0, 0);
    g.lineWidth = Math.max(2, src.height / 90);
    j.found.forEach((f, i) => {
      g.strokeStyle = i === state.picked && j === J() ? "#ffd23f" : unsure.includes(i) ? "#ff5a5a" : "#3ca0ff";
      g.strokeRect(f.x0 - 1, f.y0 - 1, f.x1 - f.x0 + 2, f.y1 - f.y0 + 2);
    });
  }

  function countLetters() {
    for (const j of state.jobs) if (j.el) countLine(j);
    const ready = state.jobs.filter(x => { const r = readyOf(x); return r.ok || r.joined; }).length;
    $("findBtn").disabled = !ready;
    $("findBtn").textContent = state.jobs.length > 1 ? "Find the fonts (" + ready + " of " + state.jobs.length + " lines)" : "Find the fonts";
  }

  function countLine(j) {
    j.words = j.el.words.value;
    const unsure = [];
    j.conf.forEach((cf, i) => { if (cf < 60 && i < j.found.length) unsure.push(i); });
    drawLine(j, unsure);
    const { ok, joined, script, want, n } = readyOf(j);
    j.el.count.innerHTML = ok ? '<span class="good">&#10003; ' + n + " letters found</span>"
      : script ? '<span class="good">&#10003; joined letters (script): the whole line is compared</span>'
      : joined ? '<span class="warn">' + n + " pieces in the photo, " + want + " letters in the words: the whole line is compared (rougher). " +
                 "Leave out a piece that isn't a letter, or fix the words, for a letter-by-letter match.</span>"
      : '<span class="warn">No letters yet: type the words, or box the line again</span>';
  }

  // ---- 4: the closest fonts --------------------------------------------------------------------------------------

  /** A line's words made ready to compare: its letters paired with the words', or the whole line (script). */
  function prepare(j) {
    const text = j.words;
    j.text = text;
    j.photo = FM.pair(j.found, text);
    j.chars = Array.from(new Set(Array.from(text.replace(/\s+/g, "")).concat(["H"])));
    j.whole = !j.photo;
    if (j.whole) {
      j.photoLine = FM.lineCells(j.mask, j.line.width, j.line.height, j.found);
      j.photoFine = FM.maskCells(j.mask, j.line.width, j.line.height, FM.inkBox(j.found));
    }
    // how alike the photo is to a font at some settings: letter by letter, or the whole line drawn with the font
    // itself (its letters joined as the font joins them)
    j.score = (font, at) => j.whole ? lineAlike(j, font, at) : FM.alike(j.photo, drawnLetters(font, at, j.chars));
  }

  /** The whole line of words drawn with the font itself at these settings, compared with the photo's line. */
  function lineAlike(j, font, at) {
    const cells = drawnLine(font, at, j.text);
    return cells ? FM.alikeCells(j.photoFine, cells) : 0;
  }

  /** Find the fonts: a newer run (Find clicked again, or Only changed while it works) takes over from an older one,
   *  which stops; a failure (the fonts file not to be had) is said, not left at "Comparing...". */
  async function findFonts() {
    const run = state.findRun = (state.findRun || 0) + 1;
    try {
      await findFontsRun(() => run !== state.findRun);
    } catch (e) {
      if (run !== state.findRun) return;
      console.warn("find", e);
      $("rankBusy").textContent = "The fonts could not be compared: " + ((e && e.message) || "something went wrong") + " Check the internet connection and click Find the fonts again.";
    }
  }

  async function findFontsRun(stale) {
    if (!state.catalog) { show("s4"); $("list").innerHTML = ""; throw new Error("the list of fonts didn't download (reload the page)."); }
    const jobs = state.jobs.filter(j => { const r = readyOf(j); return r.ok || r.joined; });
    if (!jobs.length) return;
    jobs.forEach(prepare);
    state.reached = 4;
    // this photo's line shown at once, not the last photo's until the match is made (owner, 1 Dec)
    $("photoSide").classList.toggle("hide", jobs.length > 1);
    if (jobs.length === 1) drawSmall(jobs[0]);
    show("s4");
    $("list").innerHTML = "";
    const fonts = (state.families || 0).toLocaleString();
    $("rankBusy").innerHTML = "Comparing with " + (state.families ? fonts + " Google fonts" : "the Google fonts") +
      '...<div class="bar"><div id="rankBar"></div></div>';
    const bar = f => { const b = $("rankBar"); if (b) b.style.width = Math.round(f * 100) + "%"; };
    const kind = $("kind").value;
    const kinds = kind ? [kind] : state.catalog.kinds;
    for (let i = 0; i < kinds.length; i++) {
      state.bins[kinds[i]] = await loadBin(kinds[i]);
      if (stale()) return;
      bar((i + 1) / kinds.length * 0.3);
    }
    const bins = {};
    for (const k of kinds) bins[k] = await state.bins[k];
    if (stale()) return;
    for (let ji = 0; ji < jobs.length; ji++) {
      const j = jobs[ji], part = f => bar(0.3 + (ji + f) / jobs.length * 0.7);
      if (jobs.length > 1) $("rankBusy").firstChild.textContent = "Comparing line " + (ji + 1) + " of " + jobs.length + " with " + fonts + " Google fonts...";
      await new Promise(r => setTimeout(r, 20));
      if (stale()) return;
      let res;
      if (j.whole) {
        // joined script: a first look with the fonts file's letters put side by side (rough), then the closest 40
        // drawn with the font itself, their letters joined as the font joins them, and compared again
        res = FM.rankLine(j.photoLine, j.text, state.catalog, bins, kinds, 40);
        for (let i = 0; i < res.length; i++) {
          part(i / res.length * 0.6);
          try {
            const font = await fontOf(res[i].entry);
            if (stale()) return;
            res[i].score = j.score(font, res[i].entry.at || {});
          } catch (e) { res[i].score = 0; }
        }
        res.sort((a, b) => b.score - a.score);
        res = res.slice(0, 14);
      } else res = FM.rank(j.photo, state.catalog, bins, kinds, 14);
      // the variable fonts among the best: their best settings between the samples, with the font itself
      for (let i = 0; i < res.length; i++) {
        part((j.whole ? 0.6 : 0) + (i + 1) / res.length * (j.whole ? 0.4 : 1));
        const r = res[i];
        if (!r.entry.axes) continue;
        try {
          const font = await fontOf(r.entry);
          const axes = usableAxes(font);
          const best = FM.closeIn(axes, { ...(r.entry.at || {}) }, at => j.score(font, at), j.whole ? 3 : 5);
          r.at = best.at; r.score = Math.max(r.score, best.score);
        } catch (e) { console.warn("settings", r.entry.family, e && e.message); /* the sample's settings stay */ }
        await new Promise(r => setTimeout(r, 0));
        if (stale()) return;
      }
      res.sort((a, b) => b.score - a.score);
      // one of a family made again for other languages (Baloo 2, Baloo Bhai 2, Baloo Bhaijaan 2 ...; Noto Sans HK, JP
      // ...): the same first word and as alike - the others would fill the list with one design
      const kept = [];
      for (const r of res) {
        const w = r.entry.family.split(" ")[0];
        if (kept.some(k => k.entry.family.split(" ")[0] === w && Math.abs(k.score - r.score) < 0.6)) continue;
        kept.push(r);
      }
      j.results = kept.slice(0, 10);
      j.cands = kept.slice(0, 12);
    }
    state.together = null; state.togetherShown = 7;
    if (jobs.length > 1) {
      if ($("rankBusy").firstChild) $("rankBusy").firstChild.textContent = "Trying the closest fonts on all the lines together...";
      const both = await together(jobs);
      if (stale()) return;   // an older search's list never replaces a newer one's
      state.together = both;
    }
    $("rankBusy").innerHTML = "";
    await showAll();
  }

  /**
   * All the lines in one font (owner, 2 Dec: "an option for guess initially that all boxes use the same font"; and
   * "Nunito is a better match for BURGER, as it has bigger G, as shown in the KING match"): each line's closest fonts
   * tried on every line, a variable font's settings closed in on for all of them together, ranked by the lines'
   * average: the best 10, which findFonts keeps in state.together; shown while "All lines in one font" is ticked.
   */
  async function together(jobs) {
    const seen = new Map();
    for (const j of jobs) for (const r of j.cands || []) if (!seen.has(r.entry.family)) seen.set(r.entry.family, r);
    const out = [];
    for (const r of seen.values()) {
      try {
        const font = await fontOf(r.entry), start = { ...(r.at || r.entry.at || {}) };
        const avg = at => jobs.reduce((a, j) => a + j.score(font, at), 0) / jobs.length;
        let at = start, score = avg(start);
        if (r.entry.axes) { const best = FM.closeIn(usableAxes(font), start, avg, 3); at = best.at; score = best.score; }
        out.push({ entry: r.entry, at, score, each: jobs.map(j => j.score(font, at)) });
      } catch (e) { /* a font that can't be read: left out */ }
      await new Promise(res => setTimeout(res, 0));
    }
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, 10);
  }

  /** A font file, read once (fontkit reads WOFF2 and every setting of a variable font). */
  async function fontOf(entry) {
    if (!state.fonts.has(entry.url)) {
      // unpacked to TrueType first (Google's own WOFF2 decoder): fontkit gives a WOFF2 font at other settings
      // without its character table, a TrueType one properly
      const p = fetch(entry.url).then(r => {
        if (!r.ok) throw new Error("the font could not be downloaded (" + r.status + ")");
        return r.arrayBuffer();
      }).then(async b => {
        let u8 = new Uint8Array(b);
        if (u8[0] === 0x77 && u8[1] === 0x4F && u8[2] === 0x46 && u8[3] === 0x32) u8 = new Uint8Array(await woff2Decompress(u8));
        const font = fontkit.create(u8);
        font._ttf = u8;      // the TrueType bytes, for Download the font
        return font;
      });
      // a font that failed to come (no internet for a moment) is tried again next time
      p.catch(() => { if (state.fonts.get(entry.url) === p) state.fonts.delete(entry.url); });
      state.fonts.set(entry.url, p);
    }
    return state.fonts.get(entry.url);
  }

  /** A variable font's settings: tag -> [min, max, default]. */
  function usableAxes(font) {
    const out = {}, va = font.variationAxes || {};
    for (const t of Object.keys(va)) if (va[t].min !== va[t].max) out[t] = [va[t].min, va[t].max, va[t].default];
    return out;
  }

  const atFont = (font, at) => at && Object.keys(at).length ? font.getVariation(at) : font;

  const drawCache = new Map();
  /** These letters drawn in this font at these settings, measured as the fonts file measures them. */
  function drawnLetters(font, at, chars) {
    const key = font.postscriptName + JSON.stringify(at) + chars.join("");
    if (drawCache.has(key)) return drawCache.get(key);
    const f = atFont(font, at);
    const EM = 160, c = document.createElement("canvas");
    c.width = EM * 3; c.height = EM * 3;
    const g = c.getContext("2d", { willReadFrequently: true });
    const m = FM.measureDrawn(chars, ch => {
      const gl = f.glyphForCodePoint(ch.codePointAt(0));
      if (!gl || !gl.id) return null;
      const s = EM / f.unitsPerEm;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, c.width, c.height);
      g.setTransform(s, 0, 0, -s, EM, EM * 2);
      g.beginPath();
      gl.path.toFunction()(g);
      g.fillStyle = "#000"; g.fill("nonzero");
      g.setTransform(1, 0, 0, 1, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
      for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 0) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      if (x1 < 0) return null;
      const mw = x1 - x0 + 1, mh = y1 - y0 + 1, mask = new Float32Array(mw * mh);
      for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) mask[y * mw + x] = d[((y0 + y) * c.width + x0 + x) * 4 + 3] / 255;
      return { top: EM * 2 - y0, bottom: EM * 2 - y1 - 1, width: mw, adv: gl.advanceWidth * s, mask, mw, mh };
    });
    drawCache.set(key, m);
    return m;
  }

  const lineCache = new Map();
  let lineCanvas = null;
  /** The words drawn as one line in this font at these settings (laid out by the font: its joins and kerning), as
   *  FM.maskCells' cells over the ink's box; null when the font has none of the letters. */
  function drawnLine(font, at, text) {
    const key = font.postscriptName + JSON.stringify(at) + "|" + text;
    if (lineCache.has(key)) return lineCache.get(key);
    const f = atFont(font, at), run = f.layout(text);
    let out = null;
    if (run.glyphs.some(g => g.id)) {
      const H = 64, s = H / f.unitsPerEm, bb = run.bbox;
      const W = Math.min(4000, Math.ceil((bb.maxX - bb.minX) * s) + 8), HH = Math.ceil((bb.maxY - bb.minY) * s) + 8;
      if (!lineCanvas) lineCanvas = document.createElement("canvas");
      const c = lineCanvas;
      c.width = Math.max(8, W); c.height = Math.max(8, HH);
      const g = c.getContext("2d", { willReadFrequently: true });
      g.clearRect(0, 0, c.width, c.height);
      g.fillStyle = "#000";
      let x = 0;
      run.glyphs.forEach((gl, i) => {
        const p = run.positions[i];
        g.setTransform(s, 0, 0, -s, 4 + (x + p.xOffset - bb.minX) * s, 4 + (bb.maxY - p.yOffset) * s);
        g.beginPath(); gl.path.toFunction()(g); g.fill("nonzero");
        x += p.xAdvance;
      });
      g.setTransform(1, 0, 0, 1, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data, m = new Uint8Array(c.width * c.height);
      let x0 = c.width, y0 = c.height, x1 = 0, y1 = 0;
      for (let i = 0; i < m.length; i++) if (d[i * 4 + 3] >= 128) {
        m[i] = 1;
        const px = i % c.width, py = (i - px) / c.width;
        if (px < x0) x0 = px; if (px >= x1) x1 = px + 1; if (py < y0) y0 = py; if (py >= y1) y1 = py + 1;
      }
      if (x1 > x0 && y1 > y0) out = FM.maskCells(m, c.width, c.height, { x0, y0, x1, y1 });
    }
    if (lineCache.size > 4000) lineCache.clear();
    lineCache.set(key, out);
    return out;
  }

  function settingsText(r) {
    if (!r.entry.axes) return r.entry.weight ? "not variable" + (r.entry.weight !== 400 ? ", weight " + r.entry.weight : "") + (r.entry.style === "italic" ? ", italic" : "") : "not variable";
    const names = { wght: "Weight", wdth: "Width", opsz: "Size", slnt: "Slant", GRAD: "Grade" };
    const at = r.at || r.entry.at || {};
    const parts = Object.keys(at).filter(t => names[t]).map(t => names[t] + " " + Math.round(at[t]));
    return parts.length ? parts.join(", ") : "variable";
  }

  /** Every line's list: one under the other, each with its line of the photo over it. */
  async function showAll() {
    const list = $("list"), gen = state.showGen = (state.showGen || 0) + 1;
    const stale = () => gen !== state.showGen;     // (the list drawn again meanwhile: this drawing stops)
    list.innerHTML = "";
    const jobs = state.jobs.filter(j => j.results);
    $("photoSide").classList.toggle("hide", jobs.length > 1);
    if (jobs.length === 1) drawSmall(jobs[0]);
    $("togetherBox").classList.toggle("hide", jobs.length < 2 || !state.together);
    if (jobs.length > 1 && state.together && $("together").checked) {
      // one list: each font over every line, the lines' average first, each line's own under its name
      const block = document.createElement("div");
      block.className = "lineblock";
      list.appendChild(block);
      for (let i = 0; i < Math.min(state.together.length, state.togetherShown || 7); i++) {
        const r = state.together[i], d = document.createElement("div");
        d.className = "res" + (i === 0 ? " sel" : "");
        d.innerHTML = '<div class="n">' + (i + 1) + '</div><div class="nm"><b></b><span style="color:#5b6477"></span><br><span class="' +
          (r.score >= 85 ? "good" : "warn") + '">' + r.score.toFixed(0) + '% alike</span><br><span style="font-size:12px;color:#6b7486"></span></div><div class="stack" style="display:flex;flex-direction:column;gap:6px;flex:1;min-width:0"></div>';
        d.querySelector("b").textContent = r.entry.family;
        d.querySelector("span").textContent = settingsText(r);
        d.querySelectorAll("span")[2].textContent = "Lines: " + r.each.map(x => x.toFixed(0) + "%").join(", ");
        d.addEventListener("click", () => pickLines(jobs.map(j => ({ j, r })), true));
        block.appendChild(d);
        for (const j of jobs) {
          const c = document.createElement("canvas");
          d.querySelector(".stack").appendChild(c);
          try { await drawOver(c, r, j); } catch (e) { console.warn("overlay", r.entry.family, e && e.message); }
          if (stale()) return;
        }
      }
      const more = document.createElement("a");
      more.href = "#"; more.className = "more"; more.textContent = "Show 3 more...";
      more.classList.toggle("hide", (state.togetherShown || 7) >= state.together.length);
      more.addEventListener("click", e => { e.preventDefault(); state.togetherShown = 10; showAll(); });
      block.appendChild(more);
      return;
    }
    if (jobs.length > 1) {
      // a font for each line (owner's list on 1.4.9, item 4: "select a font per line ... see it overlay there over the
      // original ... download a file that has both fonts"): each list's font picked shown over its line, all together
      const sign = document.createElement("div");
      sign.className = "lineblock signblock";
      sign.innerHTML = '<div style="font-size:15px;font-weight:700;margin-bottom:4px">Your sign with the fonts picked</div>' +
        '<div style="font-size:13px;color:#6b7486;margin-bottom:8px">Click a font in a line\'s list below to use it for that line; each is drawn over its line of the photo.</div>' +
        '<div class="signlines"></div><button id="linesBtn" style="margin-top:10px">Next: make the file with these fonts</button>';
      list.appendChild(sign);
      sign.querySelector("#linesBtn").addEventListener("click", () => pickLines(jobs.map(j => ({ j, r: chosenOf(j) }))));
      await drawSign(jobs);
      if (stale()) return;
    }
    for (const j of jobs) {
      const block = document.createElement("div");
      block.className = "lineblock";
      if (jobs.length > 1) {
        const head = document.createElement("div");
        head.className = "linehead";
        head.innerHTML = '<b></b><canvas></canvas>';
        head.querySelector("b").textContent = "Line " + (state.jobs.indexOf(j) + 1) + ": " + j.words;
        const c = head.querySelector("canvas");
        c.width = j.line.width; c.height = j.line.height;
        c.getContext("2d").drawImage(j.line, 0, 0);
        block.appendChild(head);
      }
      const inner = document.createElement("div"), more = document.createElement("a");
      more.href = "#"; more.className = "more"; more.textContent = "Show 3 more...";
      more.addEventListener("click", e => { e.preventDefault(); showResults(j, 10); });
      block.appendChild(inner); block.appendChild(more);
      list.appendChild(block);
      j.box = inner; j.more = more;
      await showResults(j, j.shown || (jobs.length > 1 ? 5 : 7));
      if (stale()) return;
    }
  }

  async function showResults(j, n) {
    const box = j.box;
    box.innerHTML = "";
    j.shown = n;
    const res = j.results.slice(0, n);
    for (let i = 0; i < res.length; i++) {
      const r = res[i];
      const d = document.createElement("div");
      d.className = "res" + (r === chosenOf(j) ? " sel" : "");
      d.innerHTML = '<div class="n">' + (i + 1) + '</div><div class="nm"><b></b><span style="color:#5b6477"></span><br><span class="' +
        (r.score >= 85 ? "good" : "warn") + '">' + r.score.toFixed(0) + "% alike</span></div><canvas></canvas>";
      d.querySelector("b").textContent = r.entry.family;
      d.querySelector("span").textContent = settingsText(r);
      // several lines: the font picked for this line (the sign above follows); one line: on to the file
      d.addEventListener("click", () => {
        if (state.jobs.filter(x => x.results).length < 2) { pickLines([{ j, r }]); return; }
        j.chosen = r;
        for (const x of box.querySelectorAll(".res")) x.classList.toggle("sel", x === d);
        drawSign(state.jobs.filter(x => x.results));
      });
      box.appendChild(d);
      try { await drawOver(d.querySelector("canvas"), r, j); } catch (e) { console.warn("overlay", r.entry.family, e && e.message); }
    }
    j.more.classList.toggle("hide", n >= j.results.length);
  }

  /** The font picked for a line (to start with: its closest). */
  function chosenOf(j) { return j.chosen && j.results.includes(j.chosen) ? j.chosen : j.results[0]; }

  /** Every line of the photo with the font picked for it drawn over it, one under the next. */
  async function drawSign(jobs) {
    const box = document.querySelector(".signlines");
    if (!box) return;
    const n = (state.signDraws = (state.signDraws || 0) + 1);
    const cs = [];
    for (const j of jobs) {
      const c = document.createElement("canvas");
      try { await drawOver(c, chosenOf(j), j); } catch (e) { console.warn("overlay", e && e.message); }
      if (n !== state.signDraws) return;          // (another font clicked meanwhile: that drawing wins)
      c.style.height = "80px"; c.style.width = Math.round(80 * c.width / Math.max(1, c.height)) + "px"; c.style.maxWidth = "100%";
      c.style.display = "block"; c.style.marginBottom = "6px";
      const row = document.createElement("div");
      row.style.cssText = "display:flex;align-items:center;gap:12px";
      const nm = document.createElement("div");
      nm.style.cssText = "width:170px;font-size:13px";
      nm.innerHTML = "<b></b><br><span style='color:#6b7486'></span>";
      nm.querySelector("b").textContent = "Line " + (state.jobs.indexOf(j) + 1) + ": " + chosenOf(j).entry.family;
      nm.querySelector("span").textContent = j.words;
      row.appendChild(nm); row.appendChild(c);
      cs.push(row);
    }
    box.innerHTML = "";
    for (const r of cs) box.appendChild(r);
  }

  function drawSmall(j) {
    const s = j.line, c = $("photoSmall");
    c.width = s.width; c.height = s.height;
    c.getContext("2d").drawImage(s, 0, 0);
  }

  /** The font's words drawn over the photo's ink (pink), at the photo's letter height and baseline; or the visitor's
   *  own words in the font (Show: In my own words). */
  async function drawOver(c, r, j) {
    const font = await fontOf(r.entry), at = r.at || r.entry.at || {};
    const f = atFont(font, at);
    const own = document.querySelector('input[name=showWords]:checked').value === "own" && $("ownWords").value.trim();
    if (own) {
      const run = f.layout($("ownWords").value.trim()), bb = run.bbox, H = 120, s = (H * 0.8) / Math.max(1, bb.maxY - bb.minY);
      c.height = H; c.width = Math.max(40, Math.round((bb.maxX - bb.minX) * s + H * 0.2));
      c.style.flex = "none"; c.style.height = "60px"; c.style.width = Math.round(60 * c.width / c.height) + "px"; c.style.maxWidth = "100%";
      const g = c.getContext("2d");
      g.fillStyle = "#1d2433";
      let x = 0;
      run.glyphs.forEach((gl, i) => {
        g.setTransform(s, 0, 0, -s, H * 0.1 + (x - bb.minX) * s, H * 0.9 + bb.minY * s);
        g.beginPath(); gl.path.toFunction()(g); g.fill("nonzero");
        x += run.positions[i].xAdvance;
      });
      g.setTransform(1, 0, 0, 1, 0, 0);
      return;
    }
    const line = j.line, mask = j.mask, W = line.width, H = line.height;
    // only the part with the letters (and a little round it)
    const pad = Math.round(H * 0.05), ib = FM.inkBox(j.found);
    let lx0 = Math.max(0, ib.x0 - pad), lx1 = Math.min(W, ib.x1 + pad), ly0 = Math.max(0, ib.y0 - pad), ly1 = Math.min(H, ib.y1 + pad);
    // the font's letters, each over its own letter of the photo (scaled by the line's cap height); worked out first,
    // so the picture is wide and tall enough for a font whose letters are bigger than the photo's (owner, 1 Dec:
    // "Right edge clipped")
    let place = [], letters = null, s = 1;
    if (!j.whole) {
      letters = drawnLetters(font, at, j.chars);
      let sxy = 0, sxx = 0;
      for (const p of j.photo) { const m = letters[p.ch]; if (m) { sxy += (p.y1 - p.y0) * m.h; sxx += m.h * m.h; } }
      const capPx = sxx ? sxy / sxx : H * 0.7;
      const H0 = f.glyphForCodePoint(72), cap = (H0 && H0.id && H0.path.bbox.maxY) || f.capHeight || f.unitsPerEm * 0.7;
      s = capPx / cap;
      for (const p of j.photo) {
        const gl = f.glyphForCodePoint(p.ch.codePointAt(0));
        if (!gl || !gl.id || !letters[p.ch]) continue;
        const bb = gl.path.bbox;
        // the letter's bottom on the photo letter's bottom, its left on the photo letter's left
        const x = p.x0 - bb.minX * s, y = p.y1 + bb.minY * s;
        place.push([gl, x, y]);
        lx0 = Math.min(lx0, p.x0 - pad); lx1 = Math.max(lx1, p.x0 + (bb.maxX - bb.minX) * s + pad);
        ly0 = Math.min(ly0, p.y1 - (bb.maxY - bb.minY) * s - pad); ly1 = Math.max(ly1, p.y1 + pad);
      }
    }
    lx0 = Math.floor(lx0); ly0 = Math.floor(ly0); lx1 = Math.ceil(lx1); ly1 = Math.ceil(ly1);
    c.width = lx1 - lx0; c.height = ly1 - ly0;
    c.style.flex = "none"; c.style.height = "60px"; c.style.width = Math.round(60 * c.width / c.height) + "px"; c.style.maxWidth = "100%";
    const g = c.getContext("2d");
    g.translate(-lx0, -ly0);
    const pink = g.createImageData(W, H);
    for (let i = 0; i < mask.length; i++) if (mask[i]) { pink.data[i * 4] = 255; pink.data[i * 4 + 1] = 179; pink.data[i * 4 + 2] = 179; pink.data[i * 4 + 3] = 255; }
    const pc = document.createElement("canvas");
    pc.width = W; pc.height = H; pc.getContext("2d").putImageData(pink, 0, 0);
    g.drawImage(pc, 0, 0);
    if (j.whole) {
      // the font's line laid over the photo's ink box: the same height and the same width, as it was compared
      const run = f.layout(j.text), bb = run.bbox;
      const sy = (ib.y1 - ib.y0) / Math.max(1, bb.maxY - bb.minY), sx = (ib.x1 - ib.x0) / Math.max(1, bb.maxX - bb.minX);
      g.fillStyle = "rgba(29,36,51,0.92)";
      let x = 0;
      run.glyphs.forEach((gl, i) => {
        const p = run.positions[i];
        g.setTransform(sx, 0, 0, -sy, ib.x0 - lx0 + (x + p.xOffset - bb.minX) * sx, ib.y0 - ly0 + (bb.maxY - p.yOffset) * sy);
        g.beginPath(); gl.path.toFunction()(g); g.fill("nonzero");
        x += p.xAdvance;
      });
      g.setTransform(1, 0, 0, 1, 0, 0);
      return;
    }
    g.fillStyle = "rgba(29,36,51,0.92)";
    for (const [gl, x, y] of place) {
      g.setTransform(s, 0, 0, -s, x - lx0, y - ly0);
      g.beginPath(); gl.path.toFunction()(g); g.fill("nonzero");
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
  }

  // ---- the picked font and the PDF -------------------------------------------------------------------------------

  /** One font for one line (or all lines in one font: all - its lines). */
  async function pick(r, j, all) {
    return pickLines(all ? all.map(x => ({ j: x, r })) : [{ j, r }], !!all);
  }

  /**
   * The file made from these lines, each {j: its line, r: its font}: one line, or a font for each line (owner's list
   * on 1.4.9, item 4), laid out as on the photo, each line as big as it is there. same: all lines in one font (its
   * settings moved for all of them together).
   */
  async function pickLines(list, same) {
    const at0 = { ...(list[0].r.at || list[0].r.entry.at || {}) }, shared = same ? { ...at0 } : null;
    const make = [];
    try {
      for (const { j, r } of list) {
        const foundAt = same ? at0 : { ...(r.at || r.entry.at || {}) };
        make.push({ j, r, font: await fontOf(r.entry), foundAt, at: same ? shared : { ...foundAt }, words: j.words });
      }
    } catch (e) {
      // (a font that can't be downloaded just now: said, not a click that does nothing)
      alert("That font could not be downloaded just now: " + ((e && e.message) || "") + ". Check the internet connection and try again.");
      return;
    }
    state.make = make;
    state.same = !!same;
    const tabs = $("lineTabs");
    tabs.innerHTML = "";
    tabs.classList.toggle("hide", state.make.length < 2);
    state.make.forEach((e, i) => {
      const b = document.createElement("button");
      b.className = "g linetab";
      b.textContent = "Line " + (i + 1) + ": " + e.words;
      b.addEventListener("click", () => setLine(i));
      tabs.appendChild(b);
    });
    $("heightLabel").textContent = state.make.length > 1 ? "Letter height (the biggest line)" : "Letter height";
    setLine(0);
    show("s5");
  }

  /** The line whose font, settings and words are shown to change (the others keep theirs). */
  function setLine(i) {
    const e = state.make[i];
    state.makeAt = i;
    state.pick = e.r; state.pickJob = e.j; state.font = e.font; state.foundAt = e.foundAt; state.at = e.at;
    $("pickName").textContent = e.r.entry.family;
    $("pickScore").textContent = e.r.score.toFixed(0) + "% alike";
    $("pickLink").href = "https://fonts.google.com/specimen/" + encodeURIComponent(e.r.entry.family).replace(/%20/g, "+");
    $("make").value = e.words;
    $("pickHead").textContent = state.make.length < 2 ? "Font picked" : state.same ? "Font picked (every line)" : "Font picked for line " + (i + 1);
    Array.from($("lineTabs").children).forEach((b, k) => b.classList.toggle("on", k === i));
    makeSliders();
    preview();
  }

  const AXIS_NAMES = { wght: "Weight", wdth: "Width", opsz: "Optical size", slnt: "Slant", ital: "Italic", GRAD: "Grade",
                       XOPQ: "Thick strokes", YOPQ: "Thin strokes", XTRA: "Counter width", YTUC: "Capitals' height",
                       YTLC: "Small letters' height", YTAS: "Ascenders", YTDE: "Descenders", YTFI: "Figures' height",
                       CASL: "Casual", CRSV: "Cursive", MONO: "Monospace", SOFT: "Softness", WONK: "Wonky" };

  function makeSliders() {
    const box = $("sliders"), axes = usableAxes(state.font);
    box.innerHTML = "";
    $("axesBox").classList.toggle("hide", !Object.keys(axes).length);
    for (const t of Object.keys(axes)) {
      const [lo, hi, de] = axes[t];
      const v = state.at[t] ?? de;
      const row = document.createElement("div");
      row.className = "slider";
      row.innerHTML = "<span></span><input type=range><span></span>";
      row.children[0].textContent = AXIS_NAMES[t] || t;
      const inp = row.children[1];
      inp.min = lo; inp.max = hi; inp.step = (hi - lo) > 20 ? 1 : 0.1; inp.value = v;
      row.children[2].textContent = Math.round(v * 10) / 10;
      inp.addEventListener("input", () => {
        state.at[t] = +inp.value;
        row.children[2].textContent = Math.round(+inp.value * 10) / 10;
        preview();
      });
      box.appendChild(row);
    }
  }

  /** The letter height typed ("2 in", "50 mm", "2"), in points. */
  function heightPt() {
    const t = $("height").value.trim().toLowerCase(), v = parseFloat(t.replace(",", "."));
    if (!(v > 0)) return 144;
    if (/mm/.test(t)) return v / 25.4 * 72;
    if (/cm/.test(t)) return v / 2.54 * 72;
    if (/pt/.test(t)) return v;
    return v * 72;
  }

  /** The words as outlines, each letter's overlapping pieces joined: [{d (SVG path in points, y down), ...}], and
   *  the box round them (points). */
  function outlines() {
    const make = state.make || [];
    if (make.length < 2) return lineOutlines(state.font, state.at, $("make").value || " ", heightPt(), true);
    // a font for each line: each line as big as it is on the photo against the biggest (that one the height typed),
    // where it is on the photo (its middle), level
    const caps = make.map(photoCap), K = heightPt() / Math.max(1e-6, Math.max(...caps));
    const out = [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    make.forEach((e, i) => {
      const first = lineOutlines(e.font, e.at, e.words || " ", caps[i] * K, false);
      if (!first.items.length) return;
      const r = e.j.rect, b = first.box;
      const dx = (r.x + r.w / 2) * K - (b.minX + b.maxX) / 2, dy = (r.y + r.h / 2) * K - (b.minY + b.maxY) / 2;
      for (const it of first.items) {
        it.translate(new window._paper.Point(dx, dy));
        out.push(it.pathData);
      }
      minX = Math.min(minX, b.minX + dx); maxX = Math.max(maxX, b.maxX + dx); minY = Math.min(minY, b.minY + dy); maxY = Math.max(maxY, b.maxY + dy);
    });
    if (!out.length) return { paths: [], box: { minX: 0, minY: 0, maxX: 72, maxY: 72 } };
    return { paths: out, box: { minX, minY, maxX, maxY } };
  }

  /** A line's capital height on the photo (its pixels): the font's capital fitted to the photo's letters, as drawn
   *  over the photo (drawOver); a line compared whole: its ink as tall as the font's line. */
  function photoCap(e) {
    const j = e.j, f = atFont(e.font, e.at);
    const H0 = f.glyphForCodePoint(72), cap = (H0 && H0.id && H0.path.bbox.maxY) || f.capHeight || f.unitsPerEm * 0.7;
    const toPhoto = j.rect && j.line ? j.rect.h / j.line.height : 1, ib = FM.inkBox(j.found);
    let capPx = 0;
    if (!j.whole) {
      const letters = drawnLetters(e.font, e.at, j.chars);
      let sxy = 0, sxx = 0;
      for (const p of j.photo) { const m = letters[p.ch]; if (m) { sxy += (p.y1 - p.y0) * m.h; sxx += m.h * m.h; } }
      if (sxx) capPx = sxy / sxx;     // (as drawOver fits it: the capital's height in the line's pixels)
    }
    if (!capPx) {
      const run = f.layout(j.text || j.words || "H"), bb = run.bbox;
      capPx = (ib.y1 - ib.y0) * cap / Math.max(1, bb.maxY - bb.minY);
    }
    return Math.max(1, capPx) * toPhoto;
  }

  /**
   * A letter's pieces joined into one outline, its holes kept: each hole cut out of the ink piece round it (a Q's
   * counter out of its ring, not out of its tail), then the ink pieces joined one at a time. (Paper's resolveCrossings
   * alone left Manrope's e with a box where its bar lies along the bowl's edge: owner's list on 1.4.9, item 5.) The
   * biggest piece's turning is the ink's; a piece turning the other way is a hole.
   */
  function joinPieces(P, item) {
    const kids = (item.children ? item.children : [item]).map(k => new P.Path({ segments: k.segments, closed: true, insert: false }));
    if (kids.length < 2) { const r = item.resolveCrossings(); r.reorient(true, true); return r; }
    let big = kids[0];
    for (const k of kids) if (Math.abs(k.area) > Math.abs(big.area)) big = k;
    const sign = Math.sign(big.area), fills = kids.filter(k => Math.sign(k.area) === sign), holes = kids.filter(k => Math.sign(k.area) !== sign);
    let ink = null;
    for (let f of fills) {
      for (const h of holes) if (f.bounds.contains(h.bounds) && f.contains(h.interiorPoint)) f = f.subtract(h, { insert: false });
      ink = ink ? ink.unite(f, { insert: false }) : f;
    }
    return ink;
  }

  /** One line's words as outlines at a capital height of hPt points, its baseline at y 0 (y down), its first letter
   *  at x 0. paths: true for the SVG path data, else the joined paper items. */
  function lineOutlines(font, at, text, hPt, paths) {
    const f = atFont(font, at);
    const H0 = f.glyphForCodePoint(72), cap = (H0 && H0.id && H0.path.bbox.maxY) || f.capHeight || f.unitsPerEm * 0.7;
    const s = hPt / cap, run = f.layout(text), extra = +$("spacing").value * f.unitsPerEm;
    if (!window._paper) { window._paper = new paper.PaperScope(); window._paper.setup(new paper.Size(10, 10)); }
    const P = window._paper;
    let x = 0;
    const out = [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    run.glyphs.forEach((gl, i) => {
      const pos = run.positions[i];
      const svg = gl.path.toSVG();
      if (svg) {
        // the letter's pieces joined into one outline (holes kept): crossings resolved, then each part's direction
        // set by the nonzero rule (a variable font's R is its bowl and its leg overlapping)
        let item = new P.CompoundPath({ pathData: svg, fillRule: "nonzero", insert: false });
        try { item = joinPieces(P, item); } catch (e) {
          try { item = item.resolveCrossings(); item.reorient(true, true); } catch (e2) { /* kept as it is */ }
        }
        item.transform(new P.Matrix(s, 0, 0, -s, (x + pos.xOffset) * s, 0));
        const b = item.bounds;
        if (b.width > 0) {
          minX = Math.min(minX, b.left); maxX = Math.max(maxX, b.right); minY = Math.min(minY, b.top); maxY = Math.max(maxY, b.bottom);
          out.push(paths ? item.pathData : item);
        }
      }
      x += pos.xAdvance + extra;
    });
    if (!out.length) return { paths: [], items: [], box: { minX: 0, minY: 0, maxX: 72, maxY: 72 } };
    return paths ? { paths: out, box: { minX, minY, maxX, maxY } } : { items: out, box: { minX, minY, maxX, maxY } };
  }

  function preview() {
    const o = outlines(), b = o.box, c = $("pdfCanvas");
    const wPt = b.maxX - b.minX, hPt = b.maxY - b.minY;
    $("pdfSize").textContent = "The PDF (" + (wPt / 72).toFixed(1) + " x " + (hPt / 72).toFixed(1) + " in)";
    $("pdfNote").textContent = "The words as outlines, " + $("height").value + " high" + ($("pdfPhoto").checked ? ", and the photo below them (a picture: a cutter's program leaves it)." : ": nothing else on the page.");
    const k = Math.min(1100 / Math.max(1, wPt), 360 / Math.max(1, hPt)), pad = 16;
    c.width = Math.round(wPt * k + pad * 2); c.height = Math.round(hPt * k + pad * 2);
    const g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    g.setTransform(k, 0, 0, k, pad - b.minX * k, pad - b.minY * k);
    g.strokeStyle = "#111"; g.lineWidth = 1.2 / k;
    for (const d of o.paths) g.stroke(new Path2D(d));
    g.setTransform(1, 0, 0, 1, 0, 0);
    // how alike the photo is at these settings
    if (state.pick && state.pick.entry.axes) {
      const s = state.pickJob.score(state.font, state.at);
      $("pickScore").textContent = s.toFixed(0) + "% alike";
    }
  }

  /** The picked font as a .ttf to install (owner, 1 Dec: "allow you to download the font"): the file the page
   *  compared with, its Latin letters (a variable font keeps all its settings: pick the weight in the program). */
  function downloadFont() {
    const f = state.font, name = state.pick.entry.family;
    if (!f || !f._ttf) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([f._ttf], { type: "font/ttf" }));
    a.download = name.replace(/[^\w -]+/g, "").trim() + ".ttf";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  /** The photo as a JPEG of at most 1600 pixels: {bytes, w, h}, for the PDF and the SVG. */
  async function photoJpeg() {
    const src = state.orig, k = Math.min(1, 1600 / Math.max(src.width, src.height)), c = document.createElement("canvas");
    c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
    c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
    const jpg = await new Promise(r => c.toBlob(r, "image/jpeg", 0.85));
    return { bytes: new Uint8Array(await jpg.arrayBuffer()), w: c.width, h: c.height };
  }

  /** The words made (every line's) and their fonts, for the file's name and title. */
  function madeWords() { return (state.make && state.make.length > 1 ? state.make.map(e => e.words).join(" ") : $("make").value) || "words"; }
  function madeFonts() {
    const names = state.make && state.make.length > 1 ? state.make.map(e => e.r.entry.family) : [state.pick.entry.family];
    return names.filter((n, i) => names.indexOf(n) === i).join(", ");
  }

  function fileName(ext) {
    return madeWords().replace(/[^\w -]+/g, "").trim().slice(0, 60) + " - " + madeFonts() + "." + ext;
  }

  function save(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  /** The words as an SVG (owner, 1 Dec: "Svg output would be good option too"): the same outlines as the PDF, at the
   *  letter height typed (the page in inches, drawn in points), each letter one path; the photo below if ticked. */
  async function makeSvg() {
    const o = outlines(), b = o.box, margin = 18, wPt = b.maxX - b.minX, hPt = b.maxY - b.minY;
    let img = "", phW = 0, phH = 0;
    if ($("pdfPhoto").checked && state.orig) {
      const ph = await photoJpeg();
      phW = Math.max(wPt, 144); phH = phW * ph.h / ph.w;
      let bin = ""; for (let i = 0; i < ph.bytes.length; i += 32768) bin += String.fromCharCode.apply(null, ph.bytes.subarray(i, i + 32768));
      img = '<image id="photo" x="0" y="0" width="' + phW.toFixed(2) + '" height="' + phH.toFixed(2) + '" href="data:image/jpeg;base64,' + btoa(bin) + '"/>';
    }
    const gap = img ? Math.max(18, hPt * 0.3) : 0, W = Math.max(wPt, phW) + margin * 2, H = hPt + gap + phH + margin * 2;
    const esc = t => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
    const svg = '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="' + (W / 72).toFixed(3) + 'in" height="' + (H / 72).toFixed(3) +
      'in" viewBox="0 0 ' + W.toFixed(2) + " " + H.toFixed(2) + '">\n<title>' + esc(madeWords()) + " - " + esc(madeFonts()) + "</title>\n" +
      '<g id="words" transform="translate(' + (margin - b.minX).toFixed(2) + " " + (margin - b.minY).toFixed(2) + ')" fill="#000">\n' +
      o.paths.map(d => '<path d="' + d + '"/>').join("\n") + "\n</g>\n" +
      (img ? '<g transform="translate(' + margin + " " + (margin + hPt + gap).toFixed(2) + ')">' + img + "</g>\n" : "") + "</svg>\n";
    save(new Blob([svg], { type: "image/svg+xml" }), fileName("svg"));
  }

  async function makePdf() {
    const o = outlines(), b = o.box, margin = 18;
    const doc = await PDFLib.PDFDocument.create();
    doc.setTitle(madeWords());
    doc.setCreator("Sign Design and Cut - Font Match");
    doc.setSubject(state.make && state.make.length > 1 ? state.make.map(e => e.r.entry.family + (Object.keys(e.at).length ? " (" + settingsText({ entry: e.r.entry, at: e.at }) + ")" : "")).join("; ")
                   : state.pick.entry.family + (Object.keys(state.at).length ? " (" + settingsText({ entry: state.pick.entry, at: state.at }) + ")" : ""));
    const wPt = b.maxX - b.minX, hPt = b.maxY - b.minY;
    // the photo below the words, as wide as they are (owner, 1 Dec: "should include the original bitmap below"), a
    // picture only: a cutter's program cuts the outlines and leaves it
    let photo = null, phW = 0, phH = 0;
    if ($("pdfPhoto").checked && state.orig) {
      const ph = await photoJpeg();
      photo = await doc.embedJpg(ph.bytes);
      phW = Math.max(wPt, 144); phH = phW * ph.h / ph.w;
    }
    const gap = photo ? Math.max(18, hPt * 0.3) : 0, pageW = Math.max(wPt, phW) + margin * 2;
    const page = doc.addPage([pageW, hPt + gap + phH + margin * 2]);
    // drawSvgPath's y goes down from its start, as the outlines' do
    for (const d of o.paths) page.drawSvgPath(d, { x: margin - b.minX, y: page.getHeight() - margin + b.minY, color: PDFLib.rgb(0, 0, 0) });
    if (photo) page.drawImage(photo, { x: margin, y: margin, width: phW, height: phH });
    save(new Blob([await doc.save()], { type: "application/pdf" }), fileName("pdf"));
  }

  // ---- wiring ----------------------------------------------------------------------------------------------------

  $("signinBtn").addEventListener("click", signIn);
  $("password").addEventListener("keydown", e => { if (e.key === "Enter") signIn(); });
  $("chooseBtn").addEventListener("click", () => $("file").click());
  // one button: a phone offers its camera, its photos and its files from it (owner, 1 Dec: "I think the iPhone
  // automatically lets you choose a photo")
  // (the box emptied once the photo is taken: the same photo chosen again after Start again is taken again too)
  $("file").addEventListener("change", e => { const f = e.target.files[0]; e.target.value = ""; takeFile(f); });
  const drop = $("drop");
  drop.addEventListener("dragover", e => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", e => { e.preventDefault(); drop.classList.remove("over"); takeFile(e.dataTransfer.files[0]); });
  $("angle").addEventListener("input", e => { if (!state.rect) return; state.angle = +e.target.value; $("angleNote").textContent = ""; angleText(); drawBox(); });
  $("bright").addEventListener("input", e => {
    state.bright = +e.target.value; $("brightTxt").textContent = (state.bright > 0 ? "+" : "") + state.bright;
    state.img = levels(state.orig, state.bright); drawBox();
  });
  $("addBox").addEventListener("click", () => addBox());
  $("slantBtn").addEventListener("click", () => {
    if (!state.rect || state.sel < 0) return;
    state.slant = !state.slant;
    if (state.slant) state.quad = corners().map(v => v.slice()); else state.quad = null;
    $("slantBtn").textContent = state.slant ? "Back to a plain box" : "Take out the slant (4 corners)";
    drawBox();
  });
  $("rotateBtn").addEventListener("click", () => {
    const turn = im => { const c = document.createElement("canvas"); c.width = im.height; c.height = im.width;
      const g = c.getContext("2d"); g.translate(c.width, 0); g.rotate(Math.PI / 2); g.drawImage(im, 0, 0); return c; };
    state.orig = turn(state.orig); state.img = levels(state.orig, state.bright);
    state.angle = 0; $("angle").value = 0; angleText();
    findTheLines();
    drawBox();
  });
  $("readBtn").addEventListener("click", readBoxes);
  $("letterCh").addEventListener("input", () => {
    if (state.picked == null || !$("letterCh").value) return;
    setLetter(state.picked, $("letterCh").value);
    countLetters();
  });
  $("letterOut").addEventListener("click", () => {
    if (state.picked == null) return;
    const i = state.picked;
    J().found.splice(i, 1);
    // its letter goes from the words too when the words had one for every piece
    const chars = Array.from(J().el.words.value.replace(/\s+/g, ""));
    if (chars.length === J().found.length + 1) {
      const w = Array.from(J().el.words.value); let n = -1;
      for (let k = 0; k < w.length; k++) if (!/\s/.test(w[k]) && ++n === i) { w.splice(k, 1); break; }
      J().el.words.value = w.join("");
    }
    J().conf.splice(i, 1);
    state.picked = null;
    $("letterEdit").classList.add("hide");
    countLetters();
  });
  $("findBtn").addEventListener("click", findFonts);
  $("kind").addEventListener("change", findFonts);
  $("together").addEventListener("change", () => { state.togetherShown = 7; showAll(); });
  let ownTimer = null;
  for (const r of document.querySelectorAll("input[name=showWords]")) r.addEventListener("change", () => {
    const own = r.value === "own" && r.checked;
    $("ownWords").classList.toggle("hide", !own);
    if (own && !$("ownWords").value) $("ownWords").value = (state.jobs[0] && state.jobs[0].words) || "";
    if (own) $("ownWords").focus();
    showAll();
  });
  $("ownWords").addEventListener("input", () => { clearTimeout(ownTimer); ownTimer = setTimeout(showAll, 300); });
  $("resetAxes").addEventListener("click", e => {
    e.preventDefault();
    for (const k of Object.keys(state.at)) delete state.at[k];     // (the same settings object: all lines in one font share it)
    Object.assign(state.at, state.foundAt);
    makeSliders(); preview();
  });
  $("make").addEventListener("input", () => {
    const e = state.make && state.make[state.makeAt];
    if (e) { e.words = $("make").value; if (state.make.length > 1) $("lineTabs").children[state.makeAt].textContent = "Line " + (state.makeAt + 1) + ": " + e.words; }
    preview();
  });
  for (const id of ["height", "spacing"]) $(id).addEventListener("input", preview);
  $("pdfBtn").addEventListener("click", makePdf);
  $("fontBtn").addEventListener("click", downloadFont);
  $("svgBtn").addEventListener("click", makeSvg);
  $("pdfPhoto").addEventListener("change", preview);
  $("back1").addEventListener("click", () => show("s1"));
  $("back2").addEventListener("click", () => { show("s2"); drawBox(); });
  $("back3").addEventListener("click", () => { show("s3"); showJob(state.cur); });
  $("back4").addEventListener("click", () => show("s4"));
  for (const el of document.querySelectorAll(".st")) el.addEventListener("click", () => goStep(+el.dataset.step));
  $("home").addEventListener("click", startAgain);
  $("again").addEventListener("click", startAgain);
  // a picture pasted (owner, 1 Dec: "I should also be able to paste an image"): Ctrl+V anywhere, or the button
  document.addEventListener("paste", e => {
    if (!$("signin").classList.contains("hide")) return;
    const f = Array.from((e.clipboardData && e.clipboardData.items) || []).find(it => it.kind === "file" && it.type.startsWith("image/"));
    if (f) { e.preventDefault(); takeFile(f.getAsFile()); }
  });
  $("pasteBtn").addEventListener("click", async () => {
    try {
      for (const it of await navigator.clipboard.read()) {
        const t = it.types.find(x => x.startsWith("image/"));
        if (t) { takeFile(await it.getType(t)); return; }
      }
      alert("There is no picture to paste: copy one first.");
    } catch (_) { alert("The browser didn't let the page paste: press Ctrl+V (Command+V on a Mac) instead."); }
  });
  boxDrag();
  // straighten by itself once the box has been moved onto the words (after the first drag)
  $("boxCanvas").addEventListener("pointerup", () => {
    if (state.slant || state.autoDone || !state.rect) return;
    state.autoDone = true;
    const a = findAngle();
    if (a) { state.angle = a; $("angle").value = a; angleText(); $("angleNote").textContent = (a > 0 ? "+" : "") + a + "° (found by itself)"; keepBox(); drawBox(); }
  });

  // for the tests: the page's parts
  window.FontMatchPage = { state, findAngle, pickLines, setLine, chosenOf, makeSvg, takeLine, readBoxed, readBoxes, readJobs, select, deleteBox, addBox, levels, jobOfBox, findFonts, pick, outlines, makePdf, show, corners, drawBox, fontOf, goStep, startAgain };

  showSamples();
  try { state.pass = sessionStorage.getItem("fm_pass"); } catch (_) { }
  if (LOCAL || state.pass) startFonts().catch(e => { show("signin"); $("signinMsg").textContent = "Something went wrong: " + (e && e.message); });
  else show("signin");
})();
