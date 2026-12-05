/* ToneCraft — client-side ringtone maker. No uploads; everything runs on the device. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);

  let audioCtx = null;
  let buffer = null;      // decoded full song
  let dur = 0;
  let start = 0, len = 30, fadeIn = 0, fadeOut = 0, boost = 1.0;
  let previewSrc = null;
  let ffmpeg = null, ffmpegBusy = false;

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  // ---------- song pick ----------
  $("pickBtn").addEventListener("click", () => $("fileInput").click());
  const dz = $("dropZone");
  dz.addEventListener("click", () => $("fileInput").click());
  ["dragover", "dragenter"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add("over"); }));
  ["dragleave", "drop"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove("over"); }));
  dz.addEventListener("drop", (e) => { const f = e.dataTransfer.files && e.dataTransfer.files[0]; if (f) loadFile(f); });
  $("fileInput").addEventListener("change", () => { const f = $("fileInput").files[0]; if (f) loadFile(f); });

  async function loadFile(file) {
    $("loadStatus").textContent = "Loading your song…";
    $("loadStatus").className = "feedback";
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const arr = await file.arrayBuffer();
      const decoded = await audioCtx.decodeAudioData(arr);
      if (decoded.duration < 2) throw new Error("That audio is too short to make a ringtone.");
      buffer = decoded;
      dur = decoded.duration;
      len = clamp(Math.min(30, Math.floor(dur)), 1, 40);
      start = 0;
      fadeIn = 0; fadeOut = 0; boost = 1.0;
      $("songName").textContent = file.name.replace(/\.[^.]+$/, "") || "Your song";
      $("songMeta").textContent = `${Math.round(dur)}s · ${decoded.numberOfChannels === 1 ? "mono" : "stereo"} · ${decoded.sampleRate}Hz`;
      syncUI();
      drawWave();
      $("pickStep").classList.add("hidden");
      $("editStep").classList.remove("hidden");
      $("exportDone").classList.add("hidden");
      $("exportStatus").textContent = "";
    } catch (e) {
      $("loadStatus").textContent = "Couldn't load that file: " + e.message;
      $("loadStatus").className = "feedback bad";
    }
  }
  $("changeBtn").addEventListener("click", () => { stopPreview(); $("editStep").classList.add("hidden"); $("pickStep").classList.remove("hidden"); $("fileInput").value = ""; });

  // ---------- waveform ----------
  const cv = $("wave"), cctx = cv.getContext("2d");
  function peaks() {
    const w = cv.clientWidth || 600;
    const ch = buffer.getChannelData(0);
    const step = Math.max(1, Math.floor(ch.length / w));
    const out = new Float32Array(w);
    for (let x = 0; x < w; x++) {
      let max = 0;
      const from = x * step;
      for (let i = 0; i < step; i += 8) {
        const v = Math.abs(ch[from + i] || 0);
        if (v > max) max = v;
      }
      out[x] = max;
    }
    return out;
  }
  function drawWave() {
    if (!buffer) return;
    const w = cv.clientWidth || 600, h = cv.height;
    cctx.clearRect(0, 0, w, h);
    const p = peaks();
    const mid = h / 2;
    cctx.fillStyle = "rgba(212,175,55,0.45)";
    for (let x = 0; x < w; x++) {
      const a = Math.min(1, p[x]) * (h / 2 - 4);
      cctx.fillRect(x, mid - a, 1, a * 2 || 1);
    }
    updateRegion();
  }
  function updateRegion() {
    const w = cv.clientWidth || 600;
    const left = (start / dur) * w;
    const width = (len / dur) * w;
    const r = $("region");
    r.style.left = left + "px";
    r.style.width = width + "px";
  }
  window.addEventListener("resize", () => { drawWave(); });

  // drag the region on the canvas
  let dragging = false;
  cv.addEventListener("pointerdown", (e) => {
    dragging = true;
    cv.setPointerCapture(e.pointerId);
    moveStart(e);
  });
  cv.addEventListener("pointermove", (e) => { if (dragging) moveStart(e); });
  cv.addEventListener("pointerup", () => { dragging = false; });
  function moveStart(e) {
    const rect = cv.getBoundingClientRect();
    const frac = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    start = clamp(frac * dur, 0, Math.max(0, dur - len));
    syncUI();
  }

  // ---------- controls ----------
  function syncUI() {
    $("start").max = String(Math.max(0, Math.floor((dur - len) * 10)) || 0);
    $("start").value = String(Math.round(start * 10));
    $("startVal").textContent = start.toFixed(1) + "s";
    $("len").value = String(len);
    $("lenVal").textContent = len + "s";
    $("fadeIn").value = String(fadeIn * 10);
    $("fadeInVal").textContent = fadeIn.toFixed(1) + "s";
    $("fadeOut").value = String(fadeOut * 10);
    $("fadeOutVal").textContent = fadeOut.toFixed(1) + "s";
    $("boost").value = String(Math.round(boost * 100));
    $("boostVal").textContent = Math.round(boost * 100) + "%";
    updateRegion();
  }
  $("start").addEventListener("input", () => { start = Number($("start").value) / 10; syncUI(); });
  $("len").addEventListener("input", () => {
    len = clamp(Number($("len").value), 1, 40);
    start = clamp(start, 0, Math.max(0, dur - len));
    syncUI();
  });
  $("fadeIn").addEventListener("input", () => { fadeIn = Number($("fadeIn").value) / 10; syncUI(); });
  $("fadeOut").addEventListener("input", () => { fadeOut = Number($("fadeOut").value) / 10; syncUI(); });
  $("boost").addEventListener("input", () => { boost = Number($("boost").value) / 100; syncUI(); });

  // ---------- preview ----------
  function envelope(gain, ctx, t0) {
    const L = len;
    const fi = Math.min(fadeIn, L * 0.5);
    const fo = Math.min(fadeOut, L * 0.5);
    gain.gain.setValueAtTime(0.0001, t0);
    if (fi > 0.01) {
      gain.gain.linearRampToValueAtTime(boost, t0 + fi);
    } else {
      gain.gain.setValueAtTime(boost, t0);
    }
    if (fo > 0.01) {
      gain.gain.setValueAtTime(boost, t0 + L - fo);
      gain.gain.linearRampToValueAtTime(0.0001, t0 + L);
    }
  }
  function stopPreview() {
    if (previewSrc) { try { previewSrc.stop(); } catch (e) {} previewSrc = null; }
    $("playBtn").textContent = "▶ Preview";
    $("stopBtn").classList.add("hidden");
  }
  $("playBtn").addEventListener("click", () => {
    if (!buffer) return;
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    stopPreview();
    const src = audioCtx.createBufferSource();
    src.buffer = buffer;
    const gain = audioCtx.createGain();
    envelope(gain, audioCtx, audioCtx.currentTime);
    src.connect(gain).connect(audioCtx.destination);
    src.start(0, start, len);
    src.onended = () => { if (previewSrc === src) { previewSrc = null; $("playBtn").textContent = "▶ Preview"; $("stopBtn").classList.add("hidden"); } };
    previewSrc = src;
    $("playBtn").textContent = "Playing…";
    $("stopBtn").classList.remove("hidden");
  });
  $("stopBtn").addEventListener("click", stopPreview);

  // ---------- export ----------
  function wavEncode(ab) {
    const ch = ab.numberOfChannels, sr = ab.sampleRate, frames = ab.length;
    const bytes = 44 + frames * ch * 2;
    const out = new DataView(new ArrayBuffer(bytes));
    const ws = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
    ws(0, "RIFF"); out.setUint32(4, bytes - 8, true); ws(8, "WAVE"); ws(12, "fmt ");
    out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
    out.setUint32(24, sr, true); out.setUint32(28, sr * ch * 2, true);
    out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true);
    ws(36, "data"); out.setUint32(40, frames * ch * 2, true);
    const channels = [];
    for (let c = 0; c < ch; c++) channels.push(ab.getChannelData(c));
    let o = 44;
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < ch; c++) {
        const s = clamp(channels[c][i], -1, 1);
        out.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        o += 2;
      }
    }
    return new Uint8Array(out.buffer);
  }

  async function ensureFFmpeg() {
    if (ffmpeg) return ffmpeg;
    $("exportStatus").textContent = "Loading the encoder (one time, ~30MB)…";
    await new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = "vendor/ffmpeg.min.js"; // self-hosted so the worker chunk is same-origin
      s.onload = res; s.onerror = () => rej(new Error("Couldn't reach the encoder CDN. Check your connection."));
      document.head.appendChild(s);
    });
    const FFmpeg = window.FFmpegWASM.FFmpeg;
    ffmpeg = new FFmpeg();
    await ffmpeg.load({
      coreURL: "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.js",
      wasmURL: "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.wasm",
    });
    return ffmpeg;
  }

  $("exportBtn").addEventListener("click", async () => {
    if (!buffer || ffmpegBusy) return;
    ffmpegBusy = true;
    $("exportBtn").disabled = true;
    $("exportDone").classList.add("hidden");
    try {
      // 1) render the exact clip with fades + boost
      $("exportStatus").textContent = "Rendering your clip…";
      $("exportStatus").className = "feedback";
      const sr = Math.min(buffer.sampleRate, 48000);
      const frames = Math.round(len * sr);
      const off = new OfflineAudioContext(buffer.numberOfChannels, frames, sr);
      const src = off.createBufferSource();
      src.buffer = buffer;
      const gain = off.createGain();
      envelope(gain, off, 0);
      src.connect(gain).connect(off.destination);
      src.start(0, start, len);
      const rendered = await off.startRendering();

      // 2) encode WAV
      const wavBytes = wavEncode(rendered);

      // 3) ffmpeg -> AAC 256k in m4a container
      const ff = await ensureFFmpeg();
      $("exportStatus").textContent = "Encoding high-quality AAC…";
      await ff.writeFile("in.wav", wavBytes);
      await ff.exec(["-i", "in.wav", "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", "out.m4a"]);
      const m4a = await ff.readFile("out.m4a");
      await ff.deleteFile("in.wav");
      await ff.deleteFile("out.m4a");

      // 4) download
      const blob = new Blob([m4a.buffer], { type: "audio/mp4" });
      const url = URL.createObjectURL(blob);
      const link = $("downloadLink");
      link.href = url;
      const name = ($("songName").textContent || "my-ringtone").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "my-ringtone";
      link.download = name + ".m4r";
      $("exportStatus").textContent = "";
      $("exportDone").classList.remove("hidden");
    } catch (e) {
      $("exportStatus").textContent = "Export failed: " + e.message;
      $("exportStatus").className = "feedback bad";
    } finally {
      ffmpegBusy = false;
      $("exportBtn").disabled = false;
    }
  });

  // ---------- guide + install ----------
  $("howBtn").addEventListener("click", () => $("guide").classList.remove("hidden"));
  $("guideClose").addEventListener("click", () => $("guide").classList.add("hidden"));
  $("guide").addEventListener("click", (e) => { if (e.target === $("guide")) $("guide").classList.add("hidden"); });

  // ---------- PWA ----------
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
})();
