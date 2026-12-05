/* Pulse — browser music visualizer
 * Sources: song search (Apple previews + full Audius songs), Audius genres, microphone, browser tab (desktop), local file.
 * Optional Spotify "now playing" (PKCE, no backend) to label mic/tab audio.
 */
(() => {
  "use strict";

  const $ = (s) => document.querySelector(s);
  const canvas = $("#viz");
  const ctx = canvas.getContext("2d");
  const body = document.body;

  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  // ---------- Audio graph ----------
  // One <audio> element for Audius + files, wired into Web Audio once.
  const el = new Audio();
  el.crossOrigin = "anonymous";
  el.preload = "auto";
  el.setAttribute("playsinline", "");
  const SILENT = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

  let audioCtx = null, analyser = null, elSource = null, streamSource = null, stream = null;
  let freq = new Uint8Array(1024), wave = new Uint8Array(2048);
  let mode = "music"; // music | mic | tab | file
  let toSpeakers = false;

  function ensureCtx() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AC();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.78;
      freq = new Uint8Array(analyser.frequencyBinCount);
      wave = new Uint8Array(analyser.fftSize);
      elSource = audioCtx.createMediaElementSource(el);
      elSource.connect(analyser);
      route(mode === "music" || mode === "file");
    }
    if (audioCtx.state !== "running") audioCtx.resume();
  }
  // Element audio must reach the speakers; mic/tab audio must not (feedback).
  function route(speakers) {
    if (!analyser || speakers === toSpeakers) return;
    toSpeakers = speakers;
    if (speakers) analyser.connect(audioCtx.destination);
    else { try { analyser.disconnect(audioCtx.destination); } catch (_) {} }
  }

  // iOS only lets audio start inside a tap. Unlock the element on the first touch.
  let unlocked = false;
  window.addEventListener("pointerdown", () => {
    ensureCtx();
    if (unlocked) return;
    unlocked = true;
    if (!el.src) {
      el.src = SILENT;
      el.play().then(() => { if (el.src === SILENT) el.pause(); }).catch(() => {});
    }
  }, { capture: true });

  const live = () => !!analyser && ((mode === "music" || mode === "file") ? !el.paused : !!stream);

  // ---------- Canvas ----------
  let W = 0, H = 0;
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.floor(W * dpr); canvas.height = Math.floor(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    clear();
  }
  // On wide screens the title sits bottom-left, so centered visuals move right.
  function center() { return W >= 900 && W > H * 1.2 ? [W * 0.66, H * 0.44] : [W / 2, H * 0.42]; }
  function clear() { ctx.globalCompositeOperation = "source-over"; ctx.fillStyle = "#120b18"; ctx.fillRect(0, 0, W, H); }
  window.addEventListener("resize", resize);
  resize();

  // ---------- Analysis ----------
  let sensitivity = Number(localStorage.getItem("pulse_sens")) || 1;
  const audio = { bass: 0, mid: 0, treble: 0, level: 0, beat: false, beatPulse: 0, bassAvg: 0, lastBeat: 0 };

  function binFor(hz) {
    const nyquist = (audioCtx?.sampleRate || 48000) / 2;
    return Math.min(freq.length - 1, Math.max(0, Math.round((hz / nyquist) * freq.length)));
  }
  function bandAvg(lo, hi) {
    const a = binFor(lo), b = Math.max(a + 1, binFor(hi));
    let s = 0; for (let i = a; i < b; i++) s += freq[i];
    return s / (b - a) / 255;
  }
  // Gentle fake signal so the screen breathes before anything plays.
  function idleSignal(now) {
    const t = now / 1000, n = freq.length;
    const kick = Math.pow(Math.max(0, Math.sin(t * Math.PI * 1.0)), 12);
    for (let i = 0; i < n; i++) {
      const x = i / n;
      const v = (0.55 * Math.pow(1 - x, 2.2) + 0.08) * (0.75 + 0.25 * Math.sin(t * 1.3 + i * 0.045)) + kick * 0.35 * Math.pow(1 - x, 8);
      freq[i] = Math.min(255, v * 210);
    }
    for (let i = 0; i < wave.length; i++) {
      wave[i] = 128 + 18 * Math.sin(i * 0.02 + t * 2) * Math.sin(t * 0.7) + 8 * Math.sin(i * 0.09 - t * 3);
    }
  }
  function analyze(now) {
    if (live()) { analyser.getByteFrequencyData(freq); analyser.getByteTimeDomainData(wave); }
    else idleSignal(now);
    const k = live() ? sensitivity : 1;
    const bass = Math.min(1, bandAvg(25, 160) * k);
    const mid = Math.min(1, bandAvg(160, 2000) * k * 1.3);
    const treble = Math.min(1, bandAvg(2000, 10000) * k * 2);
    audio.bass += (bass - audio.bass) * 0.5;
    audio.mid += (mid - audio.mid) * 0.4;
    audio.treble += (treble - audio.treble) * 0.4;
    audio.level = Math.min(1, audio.bass * 0.5 + audio.mid * 0.35 + audio.treble * 0.15);
    audio.bassAvg = audio.bassAvg * 0.94 + bass * 0.06;
    audio.beat = false;
    if (bass > audio.bassAvg * 1.25 && bass > 0.28 && now - audio.lastBeat > 230) {
      audio.beat = true; audio.lastBeat = now; audio.beatPulse = 1;
    }
    audio.beatPulse *= 0.9;
  }
  function spectrum(n, lo = 35, hi = 14000) {
    const out = new Float32Array(n), llo = Math.log(lo), lhi = Math.log(hi);
    const k = live() ? sensitivity : 1;
    for (let i = 0; i < n; i++) {
      const a = binFor(Math.exp(llo + ((lhi - llo) * i) / n));
      const b = Math.max(a + 1, binFor(Math.exp(llo + ((lhi - llo) * (i + 1)) / n)));
      let m = 0; for (let j = a; j < b; j++) m = Math.max(m, freq[j]);
      out[i] = Math.min(1, Math.pow((m / 255) * k * (1 + (i / n) * 0.6), 1.6));
    }
    return out;
  }

  // ---------- Color ----------
  const DEFAULT_PALETTE = ["#ff4f8b", "#7a5cff", "#20e3b2"].map(hexToRgb);
  let palette = DEFAULT_PALETTE.map((c) => c.slice());
  let targetPalette = DEFAULT_PALETTE.map((c) => c.slice());
  function hexToRgb(h) { h = h.replace("#", ""); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); }
  function rgba(c, a = 1) { return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`; }
  function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  function paletteAt(t) {
    t = Math.max(0, Math.min(1, t)) * 2;
    return t < 1 ? mix(palette[0], palette[1], t) : mix(palette[1], palette[2], t - 1);
  }
  function stepPalette() {
    for (let i = 0; i < 3; i++) palette[i] = mix(palette[i], targetPalette[i], 0.04);
    document.documentElement.style.setProperty("--accent", rgba(palette[0]));
  }
  function fade(a) { ctx.globalCompositeOperation = "source-over"; ctx.fillStyle = `rgba(18,11,24,${a})`; ctx.fillRect(0, 0, W, H); }

  function paletteFromImage(url) {
    if (!url) { targetPalette = DEFAULT_PALETTE.map((c) => c.slice()); return; }
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const c = document.createElement("canvas"); c.width = c.height = 40;
        const x = c.getContext("2d", { willReadFrequently: true });
        x.drawImage(img, 0, 0, 40, 40);
        const d = x.getImageData(0, 0, 40, 40).data, cands = [];
        for (let i = 0; i < d.length; i += 4) {
          const [h, s, l] = rgbToHsl(d[i], d[i + 1], d[i + 2]);
          if (l < 0.15 || l > 0.9 || s < 0.2) continue;
          cands.push({ rgb: [d[i], d[i + 1], d[i + 2]], h, score: s * (1 - Math.abs(l - 0.55)) });
        }
        cands.sort((a, b) => b.score - a.score);
        const picked = [];
        for (const cd of cands) { if (picked.every((p) => hueDist(p.h, cd.h) > 35)) picked.push(cd); if (picked.length === 3) break; }
        let i = 0; while (picked.length < 3) picked.push({ rgb: DEFAULT_PALETTE[i++] });
        targetPalette = picked.map((p) => brighten(p.rgb));
      } catch (_) { /* artwork host without CORS: keep current colors */ }
    };
    img.src = url;
  }
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
  }
  function hueDist(a, b) { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }
  function brighten(c) { const m = Math.max(...c, 1); const k = Math.min(255 / m, 1.6); return c.map((v) => Math.min(255, v * k)); }

  // ---------- Visual styles ----------
  function drawBars() {
    fade(0.35);
    const n = W < 600 ? 48 : 96, s = spectrum(n), gap = 2, bw = (W - gap * (n + 1)) / n;
    const base = H * 0.62, maxH = H * 0.5;
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < n; i++) {
      const h = Math.max(2, s[i] * maxH * (1 + audio.beatPulse * 0.15)), x = gap + i * (bw + gap), c = paletteAt(i / (n - 1));
      const g = ctx.createLinearGradient(0, base - h, 0, base);
      g.addColorStop(0, rgba(c, 0.95)); g.addColorStop(1, rgba(c, 0.25));
      ctx.fillStyle = g; roundRect(x, base - h, bw, h, Math.min(bw / 2, 6));
      ctx.fillStyle = rgba(c, 0.12); roundRect(x, base + 4, bw, h * 0.35, Math.min(bw / 2, 6));
    }
    ctx.globalCompositeOperation = "source-over";
  }

  // Radial: crisp hairline spokes, no glow, no long trails.
  let radialRot = 0;
  function drawRadial() {
    clear();
    const half = 64, n = half * 2, s = spectrum(half, 40, 12000);
    const [cx, cy] = center(), m = Math.min(W * 0.6, H);
    const R = m * 0.17 * (1 + audio.bass * 0.22 + audio.beatPulse * 0.05), L = m * 0.26;
    radialRot += 0.0012 + audio.mid * 0.004;
    ctx.lineCap = "butt";
    ctx.lineWidth = Math.max(1.5, ((2 * Math.PI * R) / n) * 0.4);
    for (let i = 0; i < n; i++) {
      const j = i < half ? i : n - 1 - i, v = s[j], a = radialRot + (i / n) * Math.PI * 2 - Math.PI / 2;
      const cos = Math.cos(a), sin = Math.sin(a), r1 = R + 6 + v * L;
      ctx.strokeStyle = rgba(paletteAt(j / half), 1);
      ctx.beginPath(); ctx.moveTo(cx + cos * (R + 4), cy + sin * (R + 4)); ctx.lineTo(cx + cos * r1, cy + sin * r1); ctx.stroke();
      if (v > 0.55) { ctx.fillStyle = rgba(paletteAt(j / half), 1); ctx.fillRect(cx + cos * (r1 + 5) - 1.25, cy + sin * (r1 + 5) - 1.25, 2.5, 2.5); }
    }
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = rgba(palette[1], 0.9);
    ctx.beginPath(); ctx.arc(cx, cy, R - 6, 0, Math.PI * 2); ctx.stroke();
    if (audio.beatPulse > 0.05) { // a ring that snaps out on each beat
      ctx.strokeStyle = rgba(palette[0], audio.beatPulse);
      ctx.beginPath(); ctx.arc(cx, cy, (R - 6) * (1.6 - audio.beatPulse * 0.6), 0, Math.PI * 2); ctx.stroke();
    }
  }

  function drawWave() {
    fade(0.18);
    const cy = H * 0.42, amp = H * 0.3;
    ctx.globalCompositeOperation = "lighter";
    for (let l = 0; l < 3; l++) {
      const c = palette[l];
      ctx.strokeStyle = rgba(c, 0.85 - l * 0.2); ctx.lineWidth = 3 - l * 0.7 + audio.beatPulse * 3;
      ctx.shadowColor = rgba(c, 1); ctx.shadowBlur = 12;
      ctx.beginPath();
      const step = Math.max(1, Math.floor(wave.length / W));
      for (let x = 0, i = 0; x <= W; x += 2, i += step * 2) {
        const v = (wave[(i + l * 40) % wave.length] - 128) / 128;
        const y = cy + v * amp * (live() ? sensitivity : 1) * (1 - l * 0.22) + (l - 1) * audio.bass * 30;
        x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.shadowBlur = 0; ctx.globalCompositeOperation = "source-over";
  }

  // Particles: sharp streaks along their direction instead of soft glowing dots.
  const particles = [];
  function drawParticles() {
    fade(0.55);
    const [cx, cy] = center(), maxN = isMobile ? 420 : 900;
    const spawn = Math.floor(2 + audio.level * 6 + (audio.beat ? 50 : 0));
    for (let i = 0; i < spawn && particles.length < maxN; i++) {
      const a = Math.random() * Math.PI * 2, sp = 1 + Math.random() * 2 + audio.bass * 6 + (audio.beat ? 4 : 0);
      particles.push({ x: cx, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, c: Math.random() });
    }
    const boost = 1 + audio.mid * 1.5;
    ctx.lineCap = "butt"; ctx.lineWidth = 1.6;
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * boost; p.y += p.vy * boost; p.vx *= 1.01; p.vy *= 1.01;
      p.life -= 0.007 + audio.treble * 0.008;
      if (p.life <= 0 || p.x < -40 || p.x > W + 40 || p.y < -40 || p.y > H + 40) { particles.splice(i, 1); continue; }
      const tail = 3 + audio.level * 5;
      ctx.strokeStyle = rgba(paletteAt(p.c), Math.min(1, p.life * 1.4));
      ctx.beginPath(); ctx.moveTo(p.x - p.vx * tail, p.y - p.vy * tail); ctx.lineTo(p.x, p.y); ctx.stroke();
    }
    const R = Math.min(W, H) * (0.035 + audio.bass * 0.05);
    ctx.lineWidth = 2; ctx.strokeStyle = rgba(palette[0], 1);
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = rgba(palette[2], 1);
    ctx.beginPath(); ctx.arc(cx, cy, 3 + audio.beatPulse * 3, 0, Math.PI * 2); ctx.fill();
  }

  let tunnelT = 0;
  function drawTunnel() {
    fade(0.25);
    const [cx, cy] = center(), rings = 22, sides = 6, s = spectrum(rings, 40, 10000);
    tunnelT += 0.004 + audio.level * 0.02;
    ctx.globalCompositeOperation = "lighter";
    for (let r = 0; r < rings; r++) {
      const z = (r / rings + tunnelT) % 1, size = Math.pow(z, 2.2) * Math.max(W, H) * 0.9 * (1 + s[r] * 0.3);
      const rot = tunnelT * 2 + z * 1.5 + audio.beatPulse * 0.2;
      ctx.strokeStyle = rgba(paletteAt(r / rings), Math.min(1, z * 1.6) * (0.4 + s[r] * 0.6));
      ctx.lineWidth = 1 + z * 4 * (0.5 + s[r]);
      ctx.beginPath();
      for (let k = 0; k <= sides; k++) {
        const a = rot + (k / sides) * Math.PI * 2;
        k === 0 ? ctx.moveTo(cx + Math.cos(a) * size, cy + Math.sin(a) * size) : ctx.lineTo(cx + Math.cos(a) * size, cy + Math.sin(a) * size);
      }
      ctx.stroke();
    }
    ctx.globalCompositeOperation = "source-over";
  }
  function roundRect(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); ctx.fill(); }

  const STYLES = [
    { name: "Bars", draw: drawBars }, { name: "Radial", draw: drawRadial }, { name: "Waveform", draw: drawWave },
    { name: "Particles", draw: drawParticles }, { name: "Tunnel", draw: drawTunnel },
  ];
  let styleIndex = Math.min(STYLES.length - 1, Number(localStorage.getItem("pulse_mode")) || 0);
  function setStyle(i) {
    styleIndex = (i + STYLES.length) % STYLES.length;
    localStorage.setItem("pulse_mode", styleIndex);
    $("#styleBtn").textContent = STYLES[styleIndex].name;
    particles.length = 0; clear();
  }
  setStyle(styleIndex);

  // ---------- Main loop ----------
  let lastAuto = 0;
  function frame(now) {
    analyze(now);
    stepPalette();
    if ($("#autoCycle").checked && live() && audio.beat && now - lastAuto > 20000) { lastAuto = now; setStyle(styleIndex + 1); }
    STYLES[styleIndex].draw();
    if (mode === "music" || mode === "file") {
      $("#progress").style.width = el.duration ? (el.currentTime / el.duration) * 100 + "%" : "0";
    } else {
      $("#progress").style.width = audio.level * 100 + "%";
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ---------- UI helpers ----------
  let toastTimer = 0;
  function toast(msg, ms = 3500) {
    const t = $("#toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), ms);
  }
  function setNow(title, artist) { $("#title").textContent = title; $("#artist").textContent = artist; }

  let openSheetEl = null;
  function openSheet(id) {
    closeSheet();
    openSheetEl = $(id); openSheetEl.classList.add("open"); $("#backdrop").classList.add("open");
    wake();
  }
  function closeSheet() {
    if (openSheetEl) openSheetEl.classList.remove("open");
    $("#backdrop").classList.remove("open"); openSheetEl = null;
  }
  $("#backdrop").addEventListener("click", closeSheet);
  window.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });

  // Controls fade out while music plays; any touch brings them back.
  let idleTimer = 0;
  function wake() {
    body.classList.remove("immersive");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (live() && !openSheetEl) body.classList.add("immersive"); }, 4500);
  }
  window.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") wake(); });

  // Tap visuals: toggle controls. Swipe sideways: change style.
  let touchX = null, touchY = null;
  canvas.addEventListener("pointerdown", (e) => { touchX = e.clientX; touchY = e.clientY; });
  canvas.addEventListener("pointerup", (e) => {
    if (touchX === null) return;
    const dx = e.clientX - touchX, dy = e.clientY - touchY; touchX = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) { setStyle(styleIndex + (dx < 0 ? 1 : -1)); wake(); return; }
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10) {
      if (body.classList.contains("immersive")) wake();
      else if (live()) { clearTimeout(idleTimer); body.classList.add("immersive"); }
    }
  });
  window.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT") return;
    if (e.key === "ArrowRight") setStyle(styleIndex + 1);
    else if (e.key === "ArrowLeft") setStyle(styleIndex - 1);
    else if (e.key === " " && (mode === "music" || mode === "file")) { e.preventDefault(); togglePlay(); }
    else return;
    wake();
  });

  // ---------- Music catalog ----------
  // Two sources, one shape: { key, title, artist, art, duration, urls[], preview, link }
  //  - Audius: full-length songs from independent artists (genre browsing + search)
  //  - Apple (iTunes Search API): 30-second previews of popular songs (search only)
  const API = "https://api.audius.co/v1", APP = "pulse-visualizer";
  const GENRES = ["Trending", "Electronic", "Hip-Hop/Rap", "House", "Lo-Fi", "Techno", "R&B/Soul", "Drum & Bass", "Dubstep", "Alternative", "Pop", "Ambient"];
  const genreLabel = (g) => g.replace("Hip-Hop/Rap", "Hip-hop").replace("R&B/Soul", "R&B");
  let queue = [], qIndex = -1, currentKey = null, browseName = "Trending", failures = 0;
  let groups = [];      // what the song list shows
  let lastQuery = "";

  const genresNav = $("#genres");
  GENRES.forEach((g) => {
    const b = document.createElement("button");
    b.textContent = genreLabel(g);
    b.dataset.genre = g;
    b.setAttribute("aria-pressed", g === browseName);
    b.addEventListener("click", () => browse(g, true));
    genresNav.appendChild(b);
  });
  function markGenre(g) { genresNav.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.genre === g)); }

  function fromAudius(t) {
    const a = t.artwork || {}, urls = [];
    if (t.stream?.url) {
      urls.push(t.stream.url);
      (t.stream.mirrors || []).forEach((m) => { try { const u = new URL(t.stream.url); urls.push(m.replace(/\/$/, "") + u.pathname + u.search); } catch (_) {} });
    }
    urls.push(`${API}/tracks/${t.id}/stream?app_name=${APP}`);
    return {
      key: "a" + t.id, title: t.title, artist: t.user?.name || "", duration: t.duration, urls, preview: false,
      art: a["480x480"] || a["150x150"] || a["1000x1000"] || "",
      link: t.permalink ? "https://audius.co" + t.permalink : "https://audius.co",
    };
  }
  function fromApple(r) {
    return {
      key: "i" + r.trackId, title: r.trackName, artist: r.artistName, duration: 30, urls: [r.previewUrl], preview: true,
      art: (r.artworkUrl100 || "").replace(/100x100bb/, "600x600bb"), link: r.trackViewUrl,
    };
  }

  async function audiusTracks({ genre, query }) {
    const p = new URLSearchParams({ app_name: APP, limit: "40" });
    let url;
    if (query) { p.set("query", query); url = `${API}/tracks/search?${p}`; }
    else { p.set("time", "week"); if (genre && genre !== "Trending") p.set("genre", genre); url = `${API}/tracks/trending?${p}`; }
    const res = await fetch(url);
    if (!res.ok) throw new Error("Audius " + res.status);
    const j = await res.json();
    return (j.data || []).filter((t) => t.is_streamable !== false && !t.is_stream_gated && t.duration > 45).map(fromAudius);
  }

  // Apple's search endpoint doesn't send CORS headers, so it's loaded as JSONP.
  function jsonp(url) {
    return new Promise((resolve, reject) => {
      const cb = "__pulse" + Math.random().toString(36).slice(2);
      const s = document.createElement("script");
      const done = () => { clearTimeout(timer); delete window[cb]; s.remove(); };
      const timer = setTimeout(() => { done(); reject(new Error("timeout")); }, 9000);
      window[cb] = (data) => { done(); resolve(data); };
      s.onerror = () => { done(); reject(new Error("load")); };
      s.src = url + "&callback=" + cb;
      document.head.appendChild(s);
    });
  }
  async function appleTracks(query) {
    const p = new URLSearchParams({ term: query, media: "music", entity: "song", limit: "25" });
    const j = await jsonp("https://itunes.apple.com/search?" + p);
    return (j.results || []).filter((r) => r.previewUrl).map(fromApple);
  }

  async function browse(genre, autoplay) {
    browseName = genre; lastQuery = ""; $("#searchInput").value = ""; markGenre(genre);
    if (autoplay && mode !== "music") await setSource("music");
    try {
      const tracks = await audiusTracks({ genre });
      if (browseName !== genre) return;
      if (!tracks.length) { toast(`No ${genreLabel(genre)} songs right now. Try another genre.`); return; }
      groups = [{ heading: genre === "Trending" ? "Trending on Audius" : `${genreLabel(genre)} on Audius`, items: tracks }];
      renderList();
      if (autoplay) { queue = tracks; playIndex(0); }
    } catch (_) {
      toast("Couldn't load songs. Check your connection, or switch to the microphone.");
    }
  }

  async function search(q) {
    lastQuery = q; markGenre(null);
    $("#trackList").innerHTML = '<li class="empty">Searching…</li>';
    const [apple, audius] = await Promise.allSettled([appleTracks(q), audiusTracks({ query: q })]);
    if (lastQuery !== q) return;
    groups = [];
    if (apple.status === "fulfilled" && apple.value.length) groups.push({ heading: "Popular songs", note: "30-second previews from Apple Music", items: apple.value });
    if (audius.status === "fulfilled" && audius.value.length) groups.push({ heading: "Full songs on Audius", items: audius.value });
    if (!groups.length) {
      const offline = apple.status === "rejected" && audius.status === "rejected";
      $("#trackList").innerHTML = `<li class="empty">${offline ? "Search isn't reachable right now. Check your connection." : `No songs found for “${escapeHtml(q)}”. Try the artist's name.`}</li>`;
      return;
    }
    renderList();
  }
  function escapeHtml(s) { return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

  let currentUrls = [], urlIndex = 0;
  function nowLine(t) { return t.preview ? `${t.artist}, 30-second preview` : t.artist; }
  function loadTrack(t) {
    currentKey = t.key;
    setNow(t.title, nowLine(t));
    paletteFromImage(t.art);
    currentUrls = t.urls; urlIndex = 0;
    el.src = currentUrls[0];
    setMediaSession(t);
  }
  function playIndex(i) {
    if (!queue.length) return;
    qIndex = (i + queue.length) % queue.length;
    loadTrack(queue[qIndex]);
    el.play().catch(() => body.classList.remove("playing"));
    renderList();
  }

  el.addEventListener("error", () => {
    if (mode !== "music" || el.src === SILENT || !el.src) return;
    if (++urlIndex < currentUrls.length) { el.src = currentUrls[urlIndex]; el.play().catch(() => {}); return; }
    if (++failures >= 3) { failures = 0; toast("These songs won't load right now. Try another search, or use the microphone."); return; }
    toast("That song wouldn't play. Skipping to the next one.");
    playIndex(qIndex + 1);
  });
  el.addEventListener("playing", () => { failures = 0; body.classList.add("playing"); wake(); });
  el.addEventListener("pause", () => { body.classList.remove("playing"); wake(); });
  el.addEventListener("ended", () => { if (mode === "music") playIndex(qIndex + 1); });

  function fmt(sec) { return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`; }
  function renderList() {
    const ol = $("#trackList"); ol.innerHTML = "";
    if (!groups.length) { ol.innerHTML = '<li class="empty">Search for a song or artist.</li>'; return; }
    groups.forEach((g) => {
      const h = document.createElement("li"); h.className = "group";
      h.innerHTML = `<h3></h3>${g.note ? "<p></p>" : ""}`;
      h.querySelector("h3").textContent = g.heading;
      if (g.note) h.querySelector("p").textContent = g.note;
      ol.appendChild(h);
      g.items.forEach((t, i) => {
        const li = document.createElement("li");
        if (t.key === currentKey) li.className = "current";
        const b = document.createElement("button");
        const img = document.createElement("img"); img.loading = "lazy"; img.alt = ""; if (t.art) img.src = t.art;
        const txt = document.createElement("span");
        const tt = document.createElement("div"); tt.className = "t"; tt.textContent = t.title;
        const aa = document.createElement("div"); aa.className = "a"; aa.textContent = t.artist;
        txt.append(tt, aa);
        const d = document.createElement("span"); d.className = "d"; d.textContent = t.preview ? "0:30" : fmt(t.duration);
        b.append(img, txt, d);
        b.addEventListener("click", async () => {
          ensureCtx();
          if (mode !== "music") await setSource("music");
          queue = g.items; playIndex(i); closeSheet();
        });
        li.appendChild(b); ol.appendChild(li);
      });
    });
  }

  function setMediaSession(t) {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title, artist: t.artist, album: "Pulse",
      artwork: t.art ? [{ src: t.art, sizes: "480x480", type: "image/jpeg" }] : [],
    });
  }
  if ("mediaSession" in navigator) {
    const ms = navigator.mediaSession;
    ms.setActionHandler("play", () => el.play());
    ms.setActionHandler("pause", () => el.pause());
    ms.setActionHandler("nexttrack", () => playIndex(qIndex + 1));
    ms.setActionHandler("previoustrack", () => playIndex(qIndex - 1));
  }

  function togglePlay() {
    ensureCtx();
    if (mode === "music" && qIndex < 0) {
      if (groups.length) { queue = groups[0].items; playIndex(0); } else browse(browseName, true);
      return;
    }
    if (el.paused) el.play().catch(() => {}); else el.pause();
  }
  $("#playBtn").addEventListener("click", togglePlay);
  $("#nextBtn").addEventListener("click", () => { if (mode === "music") playIndex(qIndex + 1); });
  $("#prevBtn").addEventListener("click", () => {
    if (mode !== "music") return;
    if (el.currentTime > 4) el.currentTime = 0; else playIndex(qIndex - 1);
  });
  function openSongs(focus) {
    renderList(); openSheet("#queueSheet");
    if (focus) $("#searchInput").focus();
  }
  $("#searchPill").addEventListener("click", () => openSongs(true));
  $("#nowBtn").addEventListener("click", () => { if (mode === "music") openSongs(false); else openSheet("#sourceSheet"); });
  $("#searchForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const q = $("#searchInput").value.trim(); if (!q) return;
    $("#searchInput").blur();
    search(q);
  });

  // Preload trending so the first tap on play starts instantly (needed on iPhone).
  browse("Trending", false);

  // ---------- Sources ----------
  const RAW_AUDIO = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
  const SOURCE_LABEL = { music: "Songs", mic: "Microphone", tab: "Browser tab", file: "This device" };

  function stopStream() {
    if (streamSource) { try { streamSource.disconnect(); } catch (_) {} streamSource = null; }
    if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  }

  async function setSource(next, file) {
    ensureCtx();
    try {
      if (next === "mic" || next === "tab") {
        let s;
        if (next === "mic") {
          if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't use the microphone here.");
          s = await navigator.mediaDevices.getUserMedia({ audio: RAW_AUDIO, video: false });
        } else {
          s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: RAW_AUDIO, systemAudio: "include", selfBrowserSurface: "exclude" });
          const a = s.getAudioTracks();
          if (!a.length) { s.getTracks().forEach((t) => t.stop()); throw new Error("No sound was shared. Choose a tab and turn on “Share tab audio”."); }
          s.getVideoTracks().forEach((t) => t.stop());
          s = new MediaStream(a);
          a[0].addEventListener("ended", () => setSource("music"));
        }
        el.pause(); stopStream(); route(false);
        stream = s; streamSource = audioCtx.createMediaStreamSource(s); streamSource.connect(analyser);
        mode = next;
        setNow(next === "mic" ? "Listening" : "Tab audio", next === "mic" ? "Play something nearby: Spotify, YouTube, a speaker" : "Visualizing the tab you shared");
        targetPalette = DEFAULT_PALETTE.map((c) => c.slice());
        pollNowPlaying();
      } else if (next === "file") {
        stopStream(); route(true); mode = "file";
        el.src = URL.createObjectURL(file);
        el.play().catch(() => {});
        setNow(file.name.replace(/\.[^.]+$/, ""), "From this device");
        targetPalette = DEFAULT_PALETTE.map((c) => c.slice());
      } else {
        stopStream(); route(true);
        const wasOther = mode !== "music";
        mode = "music";
        if (wasOther) {
          el.pause(); el.removeAttribute("src");
          if (qIndex >= 0) loadTrack(queue[qIndex]);
          else setNow("Pick a song", "Search for any song, or tap a genre");
        }
      }
    } catch (err) {
      if (err?.name === "NotAllowedError") toast("Access was blocked. Allow it in your browser's site settings, then try again.", 5000);
      else if (err?.name === "NotFoundError") toast("No microphone found on this device.");
      else toast(err?.message || String(err), 5000);
      return;
    }
    $("#sourceBtn").textContent = SOURCE_LABEL[mode];
    $("#transport").hidden = mode === "mic" || mode === "tab";
    genresNav.hidden = mode !== "music";
    $("#searchPill").hidden = mode !== "music";
    document.querySelectorAll(".opt").forEach((o) => o.setAttribute("aria-current", o.dataset.source === mode));
    requestWakeLock();
    wake();
  }

  $("#sourceBtn").addEventListener("click", () => openSheet("#sourceSheet"));
  document.querySelectorAll(".opt[data-source]").forEach((o) => {
    if (o.dataset.source === "file") return;
    o.addEventListener("click", () => { closeSheet(); setSource(o.dataset.source); });
  });
  $("#fileInput").addEventListener("change", (e) => {
    const f = e.target.files[0]; e.target.value = "";
    if (f) { closeSheet(); setSource("file", f); }
  });
  if (!navigator.mediaDevices?.getDisplayMedia || isMobile) $("#tabOpt").hidden = true;
  document.querySelector('.opt[data-source="music"]').setAttribute("aria-current", "true");

  // ---------- Settings ----------
  $("#moreBtn").addEventListener("click", () => openSheet("#moreSheet"));
  $("#styleBtn").addEventListener("click", () => setStyle(styleIndex + 1));
  $("#sens").value = sensitivity;
  $("#sens").addEventListener("input", (e) => { sensitivity = Number(e.target.value); localStorage.setItem("pulse_sens", sensitivity); });
  $("#autoCycle").checked = localStorage.getItem("pulse_auto") === "1";
  $("#autoCycle").addEventListener("change", (e) => localStorage.setItem("pulse_auto", e.target.checked ? "1" : "0"));

  const root = document.documentElement;
  const canFS = !!(root.requestFullscreen || root.webkitRequestFullscreen);
  if (!canFS) { $("#fsBtn").hidden = true; if (isIOS && !navigator.standalone) $("#iosTip").hidden = false; }
  $("#fsBtn").addEventListener("click", () => {
    closeSheet();
    if (document.fullscreenElement || document.webkitFullscreenElement) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else { const p = (root.requestFullscreen || root.webkitRequestFullscreen).call(root); p?.catch?.(() => {}); }
  });

  let wakeLock = null;
  async function requestWakeLock() { try { if ("wakeLock" in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request("screen"); wakeLock.addEventListener("release", () => (wakeLock = null)); } } catch (_) {} }
  el.addEventListener("playing", requestWakeLock);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { if (live()) requestWakeLock(); if (audioCtx) audioCtx.resume(); } });

  // ---------- Spotify now playing (labels mic/tab audio) ----------
  const SP_SCOPES = "user-read-currently-playing user-read-playback-state";
  const redirectUri = (location.origin + location.pathname).replace(/index\.html$/, "");
  $("#redirectUri").textContent = redirectUri;
  const cfgId = window.PULSE_CONFIG?.spotifyClientId || "";
  const idInput = $("#spClientId");
  idInput.value = cfgId || localStorage.getItem("sp_client_id") || "";
  if (cfgId) $("#spSetup").hidden = true;
  idInput.addEventListener("change", () => localStorage.setItem("sp_client_id", idInput.value.trim()));
  const clientId = () => cfgId || idInput.value.trim() || localStorage.getItem("sp_client_id") || "";

  const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const randomString = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"[x % 62]).join("");

  async function spotifyLogin() {
    if (!clientId()) { $("#spSetup").open = true; idInput.focus(); $("#spStatus").textContent = "Add your Spotify Client ID first."; return; }
    localStorage.setItem("sp_client_id", clientId());
    const verifier = randomString(64), state = randomString(16);
    localStorage.setItem("sp_verifier", verifier); localStorage.setItem("sp_state", state);
    const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
    location.href = "https://accounts.spotify.com/authorize?" + new URLSearchParams({
      client_id: clientId(), response_type: "code", redirect_uri: redirectUri,
      code_challenge_method: "S256", code_challenge: challenge, scope: SP_SCOPES, state,
    });
  }
  async function tokenRequest(params) {
    const res = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params),
    });
    if (!res.ok) throw new Error("Spotify sign-in failed (" + res.status + ").");
    const j = await res.json();
    localStorage.setItem("sp_access", j.access_token);
    if (j.refresh_token) localStorage.setItem("sp_refresh", j.refresh_token);
    localStorage.setItem("sp_expires", String(Date.now() + (j.expires_in - 60) * 1000));
  }
  async function handleRedirect() {
    const q = new URLSearchParams(location.search);
    if (!q.has("code") && !q.has("error")) return false;
    history.replaceState(null, "", redirectUri);
    if (q.get("error") || q.get("state") !== localStorage.getItem("sp_state")) { toast("Spotify sign-in didn't finish. Try again."); return false; }
    try {
      await tokenRequest({ client_id: clientId(), grant_type: "authorization_code", code: q.get("code"), redirect_uri: redirectUri, code_verifier: localStorage.getItem("sp_verifier") });
      localStorage.removeItem("sp_verifier"); localStorage.removeItem("sp_state");
      return true;
    } catch (e) { toast(e.message); return false; }
  }
  async function accessToken() {
    if (!localStorage.getItem("sp_access")) return null;
    if (Date.now() > Number(localStorage.getItem("sp_expires") || 0)) {
      const rt = localStorage.getItem("sp_refresh"); if (!rt) return null;
      try { await tokenRequest({ grant_type: "refresh_token", refresh_token: rt, client_id: clientId() }); } catch (_) { spotifyLogout(); return null; }
    }
    return localStorage.getItem("sp_access");
  }
  function spotifyLogout() { ["sp_access", "sp_refresh", "sp_expires"].forEach((k) => localStorage.removeItem(k)); updateSpUi(); }
  function updateSpUi() {
    const on = !!localStorage.getItem("sp_access");
    $("#spLogin").textContent = on ? "Spotify connected" : "Connect Spotify";
    $("#spLogin").classList.toggle("connected", on);
    $("#spLogout").hidden = !on;
  }
  let pollTimer = 0, lastSpTrack = null;
  async function pollNowPlaying() {
    clearTimeout(pollTimer);
    if (mode !== "mic" && mode !== "tab") return;
    const tok = await accessToken();
    if (!tok) return;
    try {
      const res = await fetch("https://api.spotify.com/v1/me/player/currently-playing?additional_types=episode", { headers: { Authorization: "Bearer " + tok } });
      if (res.status === 401) localStorage.setItem("sp_expires", "0");
      else if (res.ok && res.status !== 204) {
        const j = await res.json(), it = j.item;
        if (it && j.is_playing && (mode === "mic" || mode === "tab")) {
          setNow(it.name, it.artists ? it.artists.map((a) => a.name).join(", ") : it.show?.name || "");
          const imgs = it.album?.images || it.images || [];
          if (it.id !== lastSpTrack) { lastSpTrack = it.id; paletteFromImage((imgs[1] || imgs[0] || {}).url); }
        }
      }
    } catch (_) {}
    pollTimer = setTimeout(pollNowPlaying, document.hidden ? 15000 : 5000);
  }
  $("#spLogin").addEventListener("click", () => { if (!localStorage.getItem("sp_access")) spotifyLogin(); });
  $("#spLogout").addEventListener("click", spotifyLogout);
  handleRedirect().then((ok) => { updateSpUi(); if (ok) { toast("Spotify connected. Turn on the microphone to see what's playing."); openSheet("#sourceSheet"); } });
})();
