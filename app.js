/* Pulse — browser music visualizer
 * Audio sources: microphone, browser-tab capture (desktop), local file.
 * Optional Spotify "now playing" via PKCE (no backend, works on GitHub Pages).
 */
(() => {
  "use strict";

  const $ = (s) => document.querySelector(s);
  const canvas = $("#viz");
  const ctx = canvas.getContext("2d");

  // ---------- State ----------
  let audioCtx = null, analyser = null, source = null, stream = null, mediaEl = null;
  let freq = new Uint8Array(1024), wave = new Uint8Array(2048);
  let running = false;
  let W = 0, H = 0, DPR = 1;
  let sensitivity = 1;
  const DEFAULT_PALETTE = ["#ff3d7f", "#7a5cff", "#20e3b2"];
  let palette = DEFAULT_PALETTE.map(hexToRgb);
  let targetPalette = palette.map((c) => c.slice());

  const audio = { bass: 0, mid: 0, treble: 0, level: 0, beat: false, beatPulse: 0, bassAvg: 0, lastBeat: 0 };

  const MODES = [
    { name: "Bars", draw: drawBars },
    { name: "Radial", draw: drawRadial },
    { name: "Waveform", draw: drawWave },
    { name: "Particles", draw: drawParticles },
    { name: "Tunnel", draw: drawTunnel },
  ];
  let modeIndex = Number(localStorage.getItem("pulse_mode")) || 0;
  if (modeIndex >= MODES.length) modeIndex = 0;

  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  // ---------- Canvas sizing ----------
  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.floor(W * DPR); canvas.height = Math.floor(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = "#0a0814"; ctx.fillRect(0, 0, W, H);
  }
  window.addEventListener("resize", resize);
  resize();

  // ---------- Audio setup ----------
  function ensureCtx() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AC();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.78;
      freq = new Uint8Array(analyser.frequencyBinCount);
      wave = new Uint8Array(analyser.fftSize);
    }
    if (audioCtx.state === "suspended") audioCtx.resume();
  }

  function stopSource() {
    if (source) { try { source.disconnect(); } catch (_) {} source = null; }
    if (analyser) { try { analyser.disconnect(); } catch (_) {} }
    if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
    if (mediaEl) { mediaEl.pause(); URL.revokeObjectURL(mediaEl.src); mediaEl = null; }
  }

  const RAW_AUDIO = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

  async function useMic() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't access the microphone. The page must be served over HTTPS (GitHub Pages is).");
    stopSource();
    stream = await navigator.mediaDevices.getUserMedia({ audio: RAW_AUDIO, video: false });
    source = audioCtx.createMediaStreamSource(stream);
    source.connect(analyser);
    return "Microphone";
  }

  async function useTab() {
    if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("Tab audio capture isn't supported here. Use the microphone instead.");
    stopSource();
    const s = await navigator.mediaDevices.getDisplayMedia({
      video: true, audio: RAW_AUDIO, systemAudio: "include", selfBrowserSurface: "exclude", preferCurrentTab: false,
    });
    const tracks = s.getAudioTracks();
    if (!tracks.length) {
      s.getTracks().forEach((t) => t.stop());
      throw new Error("No audio was shared. Pick a browser tab and turn on “Share tab audio” in the picker.");
    }
    s.getVideoTracks().forEach((t) => t.stop()); // we only need audio
    stream = new MediaStream(tracks);
    tracks[0].addEventListener("ended", () => showStart("Tab sharing stopped."));
    source = audioCtx.createMediaStreamSource(stream);
    source.connect(analyser);
    return "Tab audio";
  }

  async function useFile(file) {
    stopSource();
    mediaEl = new Audio();
    mediaEl.src = URL.createObjectURL(file);
    mediaEl.crossOrigin = "anonymous";
    source = audioCtx.createMediaElementSource(mediaEl);
    source.connect(analyser);
    analyser.connect(audioCtx.destination); // file must be audible; mic/tab must not (feedback)
    mediaEl.addEventListener("play", () => ($("#playPause").textContent = "❚❚"));
    mediaEl.addEventListener("pause", () => ($("#playPause").textContent = "▶"));
    try { await mediaEl.play(); } catch (_) { $("#playPause").textContent = "▶"; }
    return file.name;
  }

  // ---------- Analysis ----------
  function binFor(hz) {
    const nyquist = (audioCtx?.sampleRate || 48000) / 2;
    return Math.min(freq.length - 1, Math.max(0, Math.round((hz / nyquist) * freq.length)));
  }
  function bandAvg(lo, hi) {
    const a = binFor(lo), b = Math.max(a + 1, binFor(hi));
    let sum = 0;
    for (let i = a; i < b; i++) sum += freq[i];
    return sum / (b - a) / 255;
  }

  function analyze(now) {
    analyser.getByteFrequencyData(freq);
    analyser.getByteTimeDomainData(wave);
    const k = sensitivity;
    const bass = Math.min(1, bandAvg(25, 160) * k);
    const mid = Math.min(1, bandAvg(160, 2000) * k * 1.3);
    const treble = Math.min(1, bandAvg(2000, 10000) * k * 2);
    audio.bass += (bass - audio.bass) * 0.5;
    audio.mid += (mid - audio.mid) * 0.4;
    audio.treble += (treble - audio.treble) * 0.4;
    audio.level = Math.min(1, (audio.bass * 0.5 + audio.mid * 0.35 + audio.treble * 0.15));

    // Simple onset detection on the bass band.
    audio.bassAvg = audio.bassAvg * 0.94 + bass * 0.06;
    audio.beat = false;
    if (bass > audio.bassAvg * 1.25 && bass > 0.28 && now - audio.lastBeat > 230) {
      audio.beat = true; audio.lastBeat = now; audio.beatPulse = 1;
    }
    audio.beatPulse *= 0.9;
  }

  // Log-spaced spectrum, n values in 0..1
  function spectrum(n, lo = 35, hi = 14000) {
    const out = new Float32Array(n);
    const llo = Math.log(lo), lhi = Math.log(hi);
    for (let i = 0; i < n; i++) {
      const f0 = Math.exp(llo + ((lhi - llo) * i) / n);
      const f1 = Math.exp(llo + ((lhi - llo) * (i + 1)) / n);
      const a = binFor(f0), b = Math.max(a + 1, binFor(f1));
      let m = 0;
      for (let j = a; j < b; j++) m = Math.max(m, freq[j]);
      // treble tilt so high bands aren't flat
      const tilt = 1 + (i / n) * 0.6;
      out[i] = Math.min(1, Math.pow((m / 255) * sensitivity * tilt, 1.6));
    }
    return out;
  }

  // ---------- Color helpers ----------
  function hexToRgb(h) { h = h.replace("#", ""); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); }
  function rgba(c, a = 1) { return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`; }
  function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  function paletteAt(t) { // t in 0..1 across the 3 palette colors
    t = Math.max(0, Math.min(1, t)) * 2;
    return t < 1 ? mix(palette[0], palette[1], t) : mix(palette[1], palette[2], t - 1);
  }
  function stepPalette() {
    for (let i = 0; i < 3; i++) palette[i] = mix(palette[i], targetPalette[i], 0.03);
    const root = document.documentElement.style;
    root.setProperty("--c1", rgba(palette[0])); root.setProperty("--c2", rgba(palette[1])); root.setProperty("--c3", rgba(palette[2]));
  }

  function fade(alpha) {
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = `rgba(10,8,20,${alpha})`;
    ctx.fillRect(0, 0, W, H);
  }

  // ---------- Visual modes ----------
  function drawBars() {
    fade(0.35);
    const n = W < 600 ? 48 : 96;
    const s = spectrum(n);
    const gap = 2, bw = (W - gap * (n + 1)) / n;
    const base = H * 0.72, maxH = H * 0.6;
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < n; i++) {
      const h = Math.max(2, s[i] * maxH * (1 + audio.beatPulse * 0.15));
      const x = gap + i * (bw + gap);
      const c = paletteAt(i / (n - 1));
      const g = ctx.createLinearGradient(0, base - h, 0, base);
      g.addColorStop(0, rgba(c, 0.95)); g.addColorStop(1, rgba(c, 0.25));
      ctx.fillStyle = g;
      roundRect(x, base - h, bw, h, Math.min(bw / 2, 6));
      // reflection
      ctx.fillStyle = rgba(c, 0.12);
      roundRect(x, base + 4, bw, h * 0.35, Math.min(bw / 2, 6));
    }
    ctx.globalCompositeOperation = "source-over";
  }

  let radialRot = 0;
  function drawRadial() {
    fade(0.22);
    const n = 128, s = spectrum(n / 2, 40, 12000);
    const cx = W / 2, cy = H / 2, R = Math.min(W, H) * (0.18 + audio.bass * 0.08 + audio.beatPulse * 0.03);
    const L = Math.min(W, H) * 0.3;
    radialRot += 0.002 + audio.mid * 0.01;
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(2, (2 * Math.PI * R) / n * 0.55);
    for (let i = 0; i < n; i++) {
      const v = s[i < n / 2 ? i : n - 1 - i]; // mirror for symmetry
      const a = radialRot + (i / n) * Math.PI * 2;
      const c = paletteAt(i < n / 2 ? (i / (n / 2)) : (n - i) / (n / 2));
      ctx.strokeStyle = rgba(c, 0.9);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
      ctx.lineTo(cx + Math.cos(a) * (R + 4 + v * L), cy + Math.sin(a) * (R + 4 + v * L));
      ctx.stroke();
    }
    // core glow
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.95);
    g.addColorStop(0, rgba(palette[1], 0.25 + audio.beatPulse * 0.4));
    g.addColorStop(1, rgba(palette[1], 0));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, R * 0.95, 0, Math.PI * 2); ctx.fill();
    ctx.globalCompositeOperation = "source-over";
  }

  function drawWave() {
    fade(0.18);
    const layers = 3, cy = H / 2, amp = H * 0.38;
    ctx.globalCompositeOperation = "lighter";
    for (let l = 0; l < layers; l++) {
      const c = palette[l];
      ctx.strokeStyle = rgba(c, 0.85 - l * 0.2);
      ctx.lineWidth = 3 - l * 0.7 + audio.beatPulse * 3;
      ctx.shadowColor = rgba(c, 1); ctx.shadowBlur = 12;
      ctx.beginPath();
      const step = Math.max(1, Math.floor(wave.length / W));
      const offset = l * 40;
      for (let x = 0, i = 0; x <= W; x += 2, i += step * 2) {
        const v = (wave[(i + offset) % wave.length] - 128) / 128;
        const y = cy + v * amp * sensitivity * (1 - l * 0.22) + (l - 1) * audio.bass * 30;
        x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.shadowBlur = 0;
    ctx.globalCompositeOperation = "source-over";
  }

  const particles = [];
  function drawParticles() {
    fade(0.2);
    const cx = W / 2, cy = H / 2, maxN = isMobile ? 350 : 800;
    const spawn = Math.floor(2 + audio.level * 6 + (audio.beat ? 60 : 0));
    for (let i = 0; i < spawn && particles.length < maxN; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 0.5 + Math.random() * 2 + audio.bass * 6 + (audio.beat ? 4 : 0);
      particles.push({ x: cx, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, c: Math.random(), r: 1 + Math.random() * 2.5 });
    }
    ctx.globalCompositeOperation = "lighter";
    const boost = 1 + audio.mid * 1.5;
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * boost; p.y += p.vy * boost; p.life -= 0.008 + audio.treble * 0.01;
      if (p.life <= 0 || p.x < -20 || p.x > W + 20 || p.y < -20 || p.y > H + 20) { particles.splice(i, 1); continue; }
      ctx.fillStyle = rgba(paletteAt(p.c), p.life);
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (1 + audio.beatPulse), 0, Math.PI * 2); ctx.fill();
    }
    const R = Math.min(W, H) * (0.05 + audio.bass * 0.1);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 3);
    g.addColorStop(0, rgba(palette[0], 0.9)); g.addColorStop(0.3, rgba(palette[1], 0.35)); g.addColorStop(1, rgba(palette[2], 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R * 3, 0, Math.PI * 2); ctx.fill();
    ctx.globalCompositeOperation = "source-over";
  }

  let tunnelT = 0;
  function drawTunnel() {
    fade(0.25);
    const cx = W / 2, cy = H / 2, rings = 22, sides = 6;
    tunnelT += 0.004 + audio.level * 0.02;
    const s = spectrum(rings, 40, 10000);
    ctx.globalCompositeOperation = "lighter";
    for (let r = 0; r < rings; r++) {
      const z = ((r / rings + tunnelT) % 1);
      const size = Math.pow(z, 2.2) * Math.max(W, H) * 0.9 * (1 + s[r] * 0.3);
      const rot = tunnelT * 2 + z * 1.5 + audio.beatPulse * 0.2;
      ctx.strokeStyle = rgba(paletteAt(r / rings), Math.min(1, z * 1.6) * (0.4 + s[r] * 0.6));
      ctx.lineWidth = 1 + z * 4 * (0.5 + s[r]);
      ctx.beginPath();
      for (let k = 0; k <= sides; k++) {
        const a = rot + (k / sides) * Math.PI * 2;
        const x = cx + Math.cos(a) * size, y = cy + Math.sin(a) * size;
        k === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.globalCompositeOperation = "source-over";
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
    ctx.fill();
  }

  // ---------- Main loop ----------
  let lastAuto = 0;
  function frame(now) {
    if (!running) return;
    analyze(now);
    stepPalette();
    if ($("#autoCycle").checked && now - lastAuto > 20000 && audio.beat) { lastAuto = now; setMode(modeIndex + 1); }
    MODES[modeIndex].draw();
    $("#level i").style.width = (audio.level * 100).toFixed(0) + "%";
    requestAnimationFrame(frame);
  }

  function setMode(i) {
    modeIndex = (i + MODES.length) % MODES.length;
    localStorage.setItem("pulse_mode", modeIndex);
    $("#modeName").textContent = MODES[modeIndex].name;
    particles.length = 0;
    ctx.fillStyle = "#0a0814"; ctx.fillRect(0, 0, W, H);
  }

  // ---------- UI flow ----------
  function showError(msg) { const e = $("#error"); e.textContent = msg; e.classList.remove("hidden"); }

  function showStart(msg) {
    running = false;
    stopSource();
    releaseWakeLock();
    $("#start").classList.remove("hidden");
    $("#hud").classList.add("hidden");
    $("#error").classList.add("hidden");
    if (msg) showError(msg);
  }

  async function begin(kind, file) {
    ensureCtx(); // must run inside the tap for iOS/Safari
    $("#error").classList.add("hidden");
    try {
      if (kind === "mic") await useMic();
      else if (kind === "tab") await useTab();
      else if (kind === "file") await useFile(file);
    } catch (err) {
      const name = err && err.name;
      if (name === "NotAllowedError") showError("Permission was denied. Allow microphone/screen access in your browser's site settings and try again.");
      else if (name === "NotFoundError") showError("No microphone was found.");
      else showError(err.message || String(err));
      return;
    }
    $("#playPause").classList.toggle("hidden", kind !== "file");
    $("#start").classList.add("hidden");
    $("#hud").classList.remove("hidden");
    if (!localStorage.getItem("pulse_hinted")) { $("#hint").classList.remove("hidden"); localStorage.setItem("pulse_hinted", "1"); }
    setMode(modeIndex);
    poke();
    requestWakeLock();
    if (!running) { running = true; requestAnimationFrame(frame); }
  }

  document.querySelectorAll(".src[data-source]").forEach((el) => {
    el.addEventListener("pointerdown", ensureCtx);
    if (el.dataset.source !== "file") el.addEventListener("click", () => begin(el.dataset.source));
  });
  $("#fileInput").addEventListener("change", (e) => {
    const f = e.target.files[0];
    if (f) begin("file", f);
    e.target.value = "";
  });
  if (!navigator.mediaDevices?.getDisplayMedia || isMobile) $("#tabBtn").classList.add("hidden");

  $("#backBtn").addEventListener("click", () => showStart());
  $("#prevMode").addEventListener("click", () => setMode(modeIndex - 1));
  $("#nextMode").addEventListener("click", () => setMode(modeIndex + 1));
  $("#sens").addEventListener("input", (e) => { sensitivity = Number(e.target.value); localStorage.setItem("pulse_sens", sensitivity); });
  const savedSens = Number(localStorage.getItem("pulse_sens"));
  if (savedSens) { sensitivity = savedSens; $("#sens").value = savedSens; }
  $("#playPause").addEventListener("click", () => { if (!mediaEl) return; mediaEl.paused ? mediaEl.play() : mediaEl.pause(); });

  // Tap canvas = next style
  canvas.addEventListener("click", () => {
    if (!running) return;
    const hud = $("#hud");
    if (hud.classList.contains("idle")) { poke(); return; } // first tap just reveals controls
    setMode(modeIndex + 1); poke();
  });

  // Keyboard
  window.addEventListener("keydown", (e) => {
    if (!running) return;
    if (e.key === "ArrowRight" || e.key === " ") { setMode(modeIndex + 1); e.preventDefault(); }
    else if (e.key === "ArrowLeft") setMode(modeIndex - 1);
    else if (e.key === "f") toggleFullscreen();
    poke();
  });

  // Auto-hide HUD
  let idleTimer = 0;
  function poke() {
    $("#hud").classList.remove("idle");
    document.body.style.cursor = "";
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { $("#hud").classList.add("idle"); document.body.style.cursor = "none"; }, 3500);
  }
  window.addEventListener("pointermove", (e) => { if (running && e.pointerType === "mouse") poke(); });
  $("#hud").addEventListener("pointerdown", poke);

  // Fullscreen (not available on iPhone Safari — use Add to Home Screen instead)
  const fsEl = document.documentElement;
  const canFS = !!(fsEl.requestFullscreen || fsEl.webkitRequestFullscreen);
  if (!canFS) $("#fsBtn").classList.add("hidden");
  function toggleFullscreen() {
    const inFS = document.fullscreenElement || document.webkitFullscreenElement;
    if (inFS) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else (fsEl.requestFullscreen || fsEl.webkitRequestFullscreen).call(fsEl).catch?.(() => {});
  }
  $("#fsBtn").addEventListener("click", toggleFullscreen);

  // Keep the screen awake while visualizing
  let wakeLock = null;
  async function requestWakeLock() {
    try { if ("wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen"); } catch (_) {}
  }
  function releaseWakeLock() { try { wakeLock?.release(); } catch (_) {} wakeLock = null; }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && running) { requestWakeLock(); ensureCtx(); }
  });

  // ---------- Spotify (optional, PKCE, no backend) ----------
  const SP_SCOPES = "user-read-currently-playing user-read-playback-state";
  const redirectUri = (location.origin + location.pathname).replace(/index\.html$/, "");
  $("#redirectUri").textContent = redirectUri;

  const cfgId = (window.PULSE_CONFIG && window.PULSE_CONFIG.spotifyClientId) || "";
  const idInput = $("#spClientId");
  idInput.value = cfgId || localStorage.getItem("sp_client_id") || "";
  if (cfgId) idInput.classList.add("hidden");
  idInput.addEventListener("change", () => localStorage.setItem("sp_client_id", idInput.value.trim()));
  const clientId = () => cfgId || idInput.value.trim();

  const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  function randomString(len) {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    return Array.from(crypto.getRandomValues(new Uint8Array(len)), (x) => chars[x % chars.length]).join("");
  }

  async function spotifyLogin() {
    if (!clientId()) { $("#spSetup").open = true; idInput.focus(); setSpStatus("Paste your Spotify Client ID first (see setup)."); return; }
    if (!crypto.subtle) { setSpStatus("Spotify login needs HTTPS."); return; }
    localStorage.setItem("sp_client_id", clientId());
    const verifier = randomString(64);
    const state = randomString(16);
    localStorage.setItem("sp_verifier", verifier);
    localStorage.setItem("sp_state", state);
    const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
    const params = new URLSearchParams({
      client_id: clientId(), response_type: "code", redirect_uri: redirectUri,
      code_challenge_method: "S256", code_challenge: challenge, scope: SP_SCOPES, state,
    });
    location.href = "https://accounts.spotify.com/authorize?" + params;
  }

  async function tokenRequest(body) {
    const res = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body),
    });
    if (!res.ok) throw new Error("Spotify token error " + res.status);
    const j = await res.json();
    localStorage.setItem("sp_access", j.access_token);
    if (j.refresh_token) localStorage.setItem("sp_refresh", j.refresh_token);
    localStorage.setItem("sp_expires", String(Date.now() + (j.expires_in - 60) * 1000));
  }

  async function handleRedirect() {
    const q = new URLSearchParams(location.search);
    if (!q.has("code") && !q.has("error")) return;
    history.replaceState(null, "", redirectUri);
    if (q.get("error")) { setSpStatus("Spotify login was cancelled."); return; }
    if (q.get("state") !== localStorage.getItem("sp_state")) { setSpStatus("Spotify login failed (state mismatch). Try again."); return; }
    try {
      await tokenRequest({
        client_id: localStorage.getItem("sp_client_id") || clientId(), grant_type: "authorization_code",
        code: q.get("code"), redirect_uri: redirectUri, code_verifier: localStorage.getItem("sp_verifier"),
      });
    } catch (e) { setSpStatus(e.message); }
    localStorage.removeItem("sp_verifier"); localStorage.removeItem("sp_state");
  }

  async function accessToken() {
    if (!localStorage.getItem("sp_access")) return null;
    if (Date.now() > Number(localStorage.getItem("sp_expires") || 0)) {
      const rt = localStorage.getItem("sp_refresh");
      if (!rt) return null;
      try { await tokenRequest({ grant_type: "refresh_token", refresh_token: rt, client_id: localStorage.getItem("sp_client_id") || clientId() }); }
      catch (_) { spotifyLogout(); return null; }
    }
    return localStorage.getItem("sp_access");
  }

  function spotifyLogout() {
    ["sp_access", "sp_refresh", "sp_expires"].forEach((k) => localStorage.removeItem(k));
    $("#nowPlaying").classList.add("hidden");
    targetPalette = DEFAULT_PALETTE.map(hexToRgb);
    updateSpUi();
  }

  function setSpStatus(t) { $("#spStatus").textContent = t; }
  function updateSpUi() {
    const on = !!localStorage.getItem("sp_access");
    const b = $("#spLogin");
    b.textContent = on ? "✓ Spotify connected" : "Connect Spotify";
    b.classList.toggle("connected", on);
    $("#spLogout").classList.toggle("hidden", !on);
    if (on) setSpStatus("Track info and album colors will show while music plays. Audio still comes from the mic or tab.");
  }

  let lastTrackId = null, pollTimer = 0;
  async function pollNowPlaying() {
    clearTimeout(pollTimer);
    const tok = await accessToken();
    if (!tok) { updateSpUi(); return; }
    try {
      const res = await fetch("https://api.spotify.com/v1/me/player/currently-playing?additional_types=episode", {
        headers: { Authorization: "Bearer " + tok },
      });
      if (res.status === 401) { localStorage.setItem("sp_expires", "0"); }
      else if (res.status === 204 || !res.ok) { $("#nowPlaying").classList.add("hidden"); }
      else {
        const j = await res.json();
        const item = j.item;
        if (item) {
          const title = item.name;
          const artist = item.artists ? item.artists.map((a) => a.name).join(", ") : (item.show?.name || "");
          const imgs = item.album?.images || item.images || [];
          const art = (imgs[1] || imgs[0] || {}).url;
          $("#npTitle").textContent = title; $("#npArtist").textContent = artist;
          if (art) $("#npArt").src = art;
          $("#nowPlaying").classList.toggle("hidden", !j.is_playing);
          if (item.id !== lastTrackId && art) { lastTrackId = item.id; paletteFromImage(art); }
        }
      }
    } catch (_) { /* network blip; try again next poll */ }
    pollTimer = setTimeout(pollNowPlaying, document.hidden ? 15000 : 5000);
  }

  // Pull 3 vivid, distinct colors out of the album art
  function paletteFromImage(url) {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const c = document.createElement("canvas"); c.width = c.height = 40;
        const x = c.getContext("2d", { willReadFrequently: true });
        x.drawImage(img, 0, 0, 40, 40);
        const d = x.getImageData(0, 0, 40, 40).data;
        const cands = [];
        for (let i = 0; i < d.length; i += 4) {
          const [h, s, l] = rgbToHsl(d[i], d[i + 1], d[i + 2]);
          if (l < 0.15 || l > 0.9) continue;
          cands.push({ rgb: [d[i], d[i + 1], d[i + 2]], h, score: s * (1 - Math.abs(l - 0.55)) });
        }
        cands.sort((a, b) => b.score - a.score);
        const picked = [];
        for (const cnd of cands) {
          if (picked.every((p) => hueDist(p.h, cnd.h) > 35)) picked.push(cnd);
          if (picked.length === 3) break;
        }
        while (picked.length < 3) picked.push({ rgb: hexToRgb(DEFAULT_PALETTE[picked.length]) });
        // brighten so colors glow on dark bg
        targetPalette = picked.map((p) => brighten(p.rgb));
      } catch (_) { /* CORS-tainted canvas: keep current palette */ }
    };
    img.src = url;
  }
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
  }
  function hueDist(a, b) { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }
  function brighten(c) { const m = Math.max(...c, 1); const k = Math.min(255 / m, 1.6); return c.map((v) => Math.min(255, v * k)); }

  $("#spLogin").addEventListener("click", () => { if (!localStorage.getItem("sp_access")) spotifyLogin(); });
  $("#spLogout").addEventListener("click", spotifyLogout);

  (async () => {
    await handleRedirect();
    updateSpUi();
    pollNowPlaying();
  })();
})();
