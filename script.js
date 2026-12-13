import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

/* ============ 1. CONFIG: edit this part ============ */
const CONFIG = {
  name: "",
  welcomeMessage: "Something small has been prepared for you.",
  songFile: "assets/audio/audio-1.mp3",
  cakeModel: "assets/models/birthday-cake.glb",
  balloonModels: ["assets/models/blue-balloon.glb", "assets/models/red-balloon.glb"],
  // Candle positions measured from YOUR cake model (x, z in model units) and the height of the wick tips.
  // If you ever swap the cake model, these 3 values must be re-measured.
  cakeCandles: [[-0.015, -0.05], [0.015, 0.05], [-0.05, -0.011], [0.05, 0.011], [-0.035, 0.038], [0.035, -0.038]],
  cakeFlameY: 0.158,
  cakeDiameter: 2.6, // how big the cake is in the 3D scene
  countdownMs: 5000, // wait after the LAST photo has appeared
  noteFile: "note.md", // your final message lives in note.md (blank line = new paragraph)
  memories: [        // one balloon per entry; use FORWARD slashes (/) in paths
    { src: "assets/image-k2/image1.jpeg", caption: "Caption 1" },
    { src: "assets/image-k2/image2.jpeg", caption: "Caption 2" },
    { src: "assets/image-k2/image3.jpeg", caption: "Caption 3" },
    { src: "assets/image-k2/image4.jpeg", caption: "Caption 4" },
    { src: "assets/image-k2/image6.jpeg", caption: "Caption 6" },
    { src: "assets/image-k2/image7.jpeg", caption: "Caption 7" },
    { src: "assets/image-k2/image8.jpeg", caption: "Caption 8" },
    { src: "assets/image-k2/image9.jpeg", caption: "Caption 9" },
    { src: "assets/image-k2/image10.jpeg", caption: "Caption 10" },
  ],
  note: [ // default text; used only if note.md cannot be loaded
    "Some memories become a part of us, and some people make ordinary days extraordinary.",
    "I hope this year brings you happiness, beautiful experiences and everything you wish for.",
    "Happy Birthday!",
  ],
};
// Blow detection tuning. If it is too sensitive/insensitive, change `level`.
// Add ?debug to the URL to see live numbers.
const BLOW = { lowHz: [100, 1500], level: 100, broadness: 0.6, seconds: 1.4, decay: 3 };
const DEBUG = location.search.includes("debug");

/* ============ 2. STATE MACHINE ============ */
const STATES = ["WELCOME","CAKE_ENLARGEMENT","CANDLE_BLOWING","BALLOON_CELEBRATION","MEMORY_REVEAL","FINAL_NOTE"];
let state = "WELCOME";
function goTo(next) { // only the very next stage is allowed
  if (STATES.indexOf(next) !== STATES.indexOf(state) + 1) return false;
  state = next; return true;
}

/* ============ 3. HELPERS ============ */
const $ = (s) => document.querySelector(s);
const container = $("#cake-container"), statusEl = $("#status"), promptEl = $("#prompt"), musicBtn = $("#music-btn");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const say = (t) => { statusEl.textContent = t; };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const timers = [];
const later = (fn, ms) => { const id = setTimeout(fn, ms); timers.push(id); return id; };

/* ============ 4. THREE.JS CAKE ============ */
let renderer, scene, camera, cake, rafId = null, lastT = 0, ro;
const flames = [];
const blow = { p: 0 };      // 0 = flames full, 1 = all out
let listening = false, extinguishing = false;

function buildFallbackCake() { // used only if the .glb cannot load
 
  const g = new THREE.Group();
  const mat = (c, r = 0.6) => new THREE.MeshStandardMaterial({ color: c, roughness: r });
  const bottom = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 0.8, 64), mat(0xf3eadf)); bottom.position.y = 0.4;
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 0.7, 64), mat(0xa66f70)); top.position.y = 1.15;
  const ring = (r, y) => { const m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.05, 16, 64), mat(0xc8a66a, 0.3)); m.rotation.x = Math.PI / 2; m.position.y = y; return m; };
  g.add(bottom, top, ring(1.3, 0.8), ring(0.9, 1.5));
  g.userData.candles = []; g.userData.flameY = 2.2; g.userData.flameK = 1;
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2, x = Math.cos(a) * 0.5, z = Math.sin(a) * 0.5;
    const c = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.5, 16), mat(0xf3eadf, 0.5));
    c.position.set(x, 1.75, z); g.add(c);
    g.userData.candles.push(new THREE.Vector3(x, 0, z));
  }
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}

async function loadCake() {
  try {
    const gltf = await new GLTFLoader().loadAsync(CONFIG.cakeModel);
    const model = gltf.scene;
    const box = new THREE.Box3().setFromObject(model), size = box.getSize(new THREE.Vector3());
    const S = CONFIG.cakeDiameter / Math.max(size.x, size.z); // scale model to a sensible size
    model.scale.setScalar(S);
    model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = o.receiveShadow = true;
      if (/flame/i.test(o.material?.name || "")) o.visible = false; // we draw our own animated flames
    });
    const root = new THREE.Group(); root.add(model);
    root.userData.candles = CONFIG.cakeCandles.map(([x, z]) => new THREE.Vector3(x * S, 0, z * S));
    root.userData.flameY = CONFIG.cakeFlameY * S + 0.06;
    root.userData.flameK = 0.75;
    return root;
  } catch (err) {
    console.warn("Cake model failed, using built-in cake:", err);
    say("Cake model not found, showing a simple cake.");
    return buildFallbackCake();
  }
}

function glowTexture() { // soft orange blob drawn with the canvas API
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const x = c.getContext("2d"), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, "rgba(255,245,200,1)"); gr.addColorStop(0.3, "rgba(255,170,60,.9)"); gr.addColorStop(1, "rgba(255,120,20,0)");
  x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function addFlames() {
  const tex = glowTexture();
  cake.userData.candles.forEach((p, i) => {
    const mk = (op) => new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false }));
    const sprite = mk(1), glow = mk(0.35), light = new THREE.PointLight(0xffb060, 0, 3);
    [sprite, glow, light].forEach((o) => { o.position.set(p.x, cake.userData.flameY, p.z); cake.add(o); });
    flames.push({ i, sprite, glow, light, on: 0, phase: Math.random() * 6, k: cake.userData.flameK });
  });
}

function updateFlames(t) { // flicker + shrink as blow.p rises
  for (const f of flames) {
    const level = f.on * clamp(1 - blow.p * (1 + f.i * 0.15), 0, 1);
    const flick = 1 + 0.12 * Math.sin(t * 14 + f.phase) + 0.08 * Math.sin(t * 23 + f.phase * 2);
    f.sprite.visible = f.glow.visible = level > 0.01;
    f.sprite.scale.set(0.18 * f.k * level * flick, 0.36 * f.k * level * flick, 1);
    f.glow.scale.set(0.9 * f.k * level, 0.9 * f.k * level, 1);
    f.light.intensity = level * flick * 0.9 * f.k;
  }
}

async function initScene() {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  container.appendChild(renderer.domElement);
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(35, 1, 0.1, 60);
  scene.add(new THREE.HemisphereLight(0xf3eadf, 0x292624, 0.8));
  const key = new THREE.DirectionalLight(0xffe2b8, 2); key.position.set(3, 6, 4); key.castShadow = true; scene.add(key);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.ShadowMaterial({ opacity: 0.35 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  cake = await loadCake(); cake.scale.setScalar(0.6); scene.add(cake); // starts small
  addFlames();
  ro = new ResizeObserver(resize); ro.observe(container); resize();
}

function resize() {
  const w = container.clientWidth, h = container.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  const d = Math.max(7, 5.4 / camera.aspect); // pull back on narrow phones so the cake fits
  camera.position.set(0, 1 + 2.2 * d / 7, d); camera.lookAt(0, 1, 0);
}

function animate(t) { // the ONE loop (also runs mic detection)
  rafId = requestAnimationFrame(animate);
  const dt = Math.min((t - lastT) / 1000, 0.1); lastT = t;
  if (!reducedMotion && state === "WELCOME") cake.rotation.y += dt * 0.25;
  if (listening) detectBlowing(dt);
  updateFlames(t / 1000);
  renderer.render(scene, camera);
}

document.addEventListener("visibilitychange", () => {
  if (!renderer) return;
  if (document.hidden) { cancelAnimationFrame(rafId); rafId = null; }
  else if (!rafId) rafId = requestAnimationFrame(animate);
});

function disposeScene() { // free GPU memory once the cake is gone
  cancelAnimationFrame(rafId); rafId = null; ro.disconnect();
  scene.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
  renderer.dispose(); renderer.domElement.remove(); renderer = null;
}

/* ============ 5. STAGE 1 -> 2: tap the cake ============ */
let cakeClicked = false;
function onCakePointer(e) {
  if (state !== "WELCOME" || cakeClicked) return;
  const r = renderer.domElement.getBoundingClientRect();
  const ptr = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  const ray = new THREE.Raycaster(); ray.setFromCamera(ptr, camera);
  if (!ray.intersectObject(cake, true).length) return;
  cakeClicked = true; startCakeAnimation();
}

function startCakeAnimation() {
  if (!goTo("CAKE_ENLARGEMENT")) return;
  unlockAudio(); // lets the song play later, even on iPhone
  const tl = gsap.timeline({ onComplete: () => { if (goTo("CANDLE_BLOWING")) showBlowPrompt(); } });
  tl.to("#hint", { opacity: 0, duration: 0.4 })
    .to("#intro", { opacity: 0, height: 0, duration: 1.2, ease: "power2.inOut" }, 0)
    .to(cake.scale, { x: 1.15, y: 1.15, z: 1.15, duration: 1.8, ease: "power3.inOut" }, 0.2)
    .to(flames, { on: 1, duration: 1.2, stagger: 0.2 }, "-=0.4");
  if (reducedMotion) tl.progress(1);
}

/* ============ 6. STAGE 3: microphone + candles ============ */
let micStream, audioCtx, analyser, freqData;

function showBlowPrompt() {
  $("#hint").hidden = true; promptEl.hidden = false;
  gsap.from(promptEl, { opacity: 0, y: 12, duration: 0.8 });
  if (!navigator.mediaDevices?.getUserMedia || !isSecureContext) {
    $("#mic-btn").hidden = true;
    say("Microphone needs HTTPS. Use the button instead.");
  }
}

async function startMicrophone() { // runs from a button tap = allowed user interaction
  if (micStream || state !== "CANDLE_BLOWING") return;
  unlockAudio();
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    await audioCtx.resume();
    analyser = audioCtx.createAnalyser(); analyser.fftSize = 1024; analyser.smoothingTimeConstant = 0.5;
    analyser.minDecibels = -90; analyser.maxDecibels = -10;
    audioCtx.createMediaStreamSource(micStream).connect(analyser);
    freqData = new Uint8Array(analyser.frequencyBinCount);
    listening = true;
    $("#mic-btn").disabled = true; $("#mic-btn").textContent = "Listening... blow!";
    say("");
  } catch (err) {
    console.warn(err);
    $("#mic-btn").hidden = true;
    say("Microphone unavailable. Use the 'Blow out candles' button.");
  }
}

function detectBlowing(dt) { // blowing = loud, broad, low-frequency noise
  analyser.getByteFrequencyData(freqData);
  const hz = audioCtx.sampleRate / analyser.fftSize;
  const a = Math.floor(BLOW.lowHz[0] / hz), b = Math.ceil(BLOW.lowHz[1] / hz), n = b - a + 1;
  let sum = 0; for (let k = a; k <= b; k++) sum += freqData[k];
  const avg = sum / n;
  let wide = 0; for (let k = a; k <= b; k++) if (freqData[k] > avg * 0.5) wide++;
  const blowing = avg > BLOW.level && wide / n > BLOW.broadness; // speech is "peaky", wind is flat
  blow.p = clamp(blow.p + (blowing ? dt / BLOW.seconds : -dt / BLOW.decay), 0, 1); // lets you retry
  if (DEBUG) say(`level ${avg.toFixed(0)} / ${BLOW.level}  broad ${(wide / n).toFixed(2)}  progress ${blow.p.toFixed(2)}`);
  if (blow.p >= 1) extinguishCandles();
}

function stopMicrophone() {
  listening = false;
  micStream?.getTracks().forEach((t) => t.stop()); micStream = null;
  audioCtx?.close(); audioCtx = null;
}

function extinguishCandles() {
  if (state !== "CANDLE_BLOWING" || extinguishing) return;
  extinguishing = true; stopMicrophone();
  gsap.to(promptEl, { opacity: 0, duration: 0.5 });
  gsap.to(blow, { p: 1, duration: 0.8, ease: "power1.in", onComplete: () => {
    promptEl.hidden = true; say("");
    playBirthdaySong();
    later(transitionToBalloons, 2500);
  } });
}

/* ============ 7. MUSIC ============ */
const song = new Audio(CONFIG.songFile);
song.loop = false; song.preload = "auto";
let songStarted = false;
song.addEventListener("error", () => say("Birthday song not found. Add " + CONFIG.songFile));
song.addEventListener("play", () => { musicBtn.textContent = "Pause music"; });
song.addEventListener("pause", () => { musicBtn.textContent = "Play music"; });

function unlockAudio() { // play-and-pause silently during a tap so later playback is allowed
  song.muted = true;
  song.play().then(() => { song.pause(); song.currentTime = 0; song.muted = false; }).catch(() => { song.muted = false; });
}
function playBirthdaySong() {
  if (songStarted) return; songStarted = true; // never auto-repeat
  musicBtn.hidden = false;
  song.play().catch((e) => say(e.name === "NotSupportedError"
    ? "Song file not found or unsupported: " + CONFIG.songFile
    : "Tap 'Play music' to hear the song."));
}
musicBtn.addEventListener("click", () => {
  if (!song.paused) { song.pause(); return; }
  song.play().then(() => say("")).catch(() => say("Song file not found: " + CONFIG.songFile));
});

/* ============ 8. STAGE 4: balloons ============ */
const BALLOON_COLORS = ["#A66F70", "#C8A66A", "#B89B89", "#F3EADF", "#8c5557", "#d6bb8a"];
const slots = []; // slots[i] = polaroid for balloon i
const popped = new Set();
let revealed = 0, countdownStarted = false;

function transitionToBalloons() {
  gsap.to("#welcome", { opacity: 0, y: -30, duration: 1.2, onComplete: () => {
    $("#welcome").hidden = true; disposeScene(); createBalloons();
  } });
}

// Photograph each 3D balloon model once and use the pictures as clickable balloons (cheap on phones).
async function bakeBalloons() {
  try {
    const loader = new GLTFLoader();
    const models = await Promise.all(CONFIG.balloonModels.map((u) => loader.loadAsync(u)));
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    r.setPixelRatio(1); r.setSize(260, 500); r.setClearColor(0x000000, 0);
    const sc = new THREE.Scene(), pm = new THREE.PMREMGenerator(r);
    sc.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    const light = new THREE.DirectionalLight(0xffffff, 1.5); light.position.set(1, 2, 3); sc.add(light, new THREE.HemisphereLight(0xffffff, 0x888888, 0.6));
    const cam = new THREE.OrthographicCamera(-0.52, 0.52, 0.98, -0.98, 0.1, 10); cam.position.z = 4;
    const urls = models.map((g) => {
      sc.add(g.scene); r.render(sc, cam);
      const url = r.domElement.toDataURL("image/png"); sc.remove(g.scene); return url;
    });
    pm.dispose(); r.dispose();
    return urls;
  } catch (err) {
    console.warn("Balloon models failed, using simple balloons:", err);
    return null;
  }
}

async function createBalloons() {
  if (!goTo("BALLOON_CELEBRATION")) return;
  buildCollageSlots();
  const images = await bakeBalloons();
  const layer = $("#balloons"), W = innerWidth, H = innerHeight, count = CONFIG.memories.length;
  const cols = Math.min(count, W < 600 ? 3 : 5), rows = Math.ceil(count / cols);
  const cellW = W / cols, cellH = (H * 0.42) / rows, top = H * 0.05;
  const colors = images ? ["#3f6fd1", "#d1403a"] : BALLOON_COLORS;
  let ready = 0;
  CONFIG.memories.forEach((m, i) => {
    const w = Math.max(44, Math.min(cellW * 0.55, cellH / 2.1, 72) * (0.85 + Math.random() * 0.3));
    const h = images ? w * 1.92 : w * 1.2;
    const cx = ((i % cols) + 0.5) * cellW + (Math.random() - 0.5) * cellW * 0.2;
    const cy = top + (Math.floor(i / cols) + 0.5) * cellH + (Math.random() - 0.5) * cellH * 0.15;
    const el = document.createElement("button");
    el.className = "balloon" + (images ? "" : " flat"); el.setAttribute("aria-label", "Balloon " + (i + 1));
    el.style.cssText = `--c:${colors[i % colors.length]};width:${w}px;height:${h}px;left:${cx - w / 2}px;top:${cy - h * 0.4}px`;
    if (images) el.style.backgroundImage = `url(${images[i % images.length]})`;
    el.addEventListener("click", () => popBalloon(i, el));
    layer.appendChild(el);
    gsap.fromTo(el, { y: H - cy + 260 }, {
      y: 0, duration: reducedMotion ? 0.1 : 2.4 + Math.random() * 1.6, delay: reducedMotion ? 0 : i * 0.25 + Math.random() * 0.4, ease: "power1.out",
      onComplete: () => {
        if (!reducedMotion) gsap.to(el, { y: -8 - Math.random() * 8, x: (Math.random() - 0.5) * 14, duration: 2 + Math.random() * 1.5, yoyo: true, repeat: -1, ease: "sine.inOut" });
        if (++ready === count) goTo("MEMORY_REVEAL"); // balloons become clickable now
      },
    });
  });
}

/* ============ 9. STAGE 5: pop + reveal ============ */
function buildCollageSlots() { // every photo gets a hidden spot now, so layout never jumps
  const collage = $("#collage"), n = CONFIG.memories.length;
  const side = Math.sqrt((innerWidth * innerHeight * 0.5 * 0.6) / n) / 1.15;
  collage.style.setProperty("--pw", clamp(side, 70, 170) + "px");
  CONFIG.memories.forEach((m, i) => {
    const fig = document.createElement("figure"); fig.className = "polaroid";
    const img = new Image(); img.alt = m.caption || "Memory " + (i + 1); img.src = encodeURI(m.src); // encodeURI makes spaces in folder names safe
    img.onerror = () => { // missing photo: show a labelled placeholder, never a random picture
      const d = document.createElement("div"); d.className = "missing"; d.textContent = "Add " + m.src.split("/").pop();
      img.replaceWith(d);
    };
    fig.appendChild(img);
    if (m.caption) { const c = document.createElement("figcaption"); c.textContent = m.caption; fig.appendChild(c); }
    collage.appendChild(fig);
    slots.push({ fig, rot: (Math.random() - 0.5) * 12 });
  });
}

function popBalloon(i, el) {
  if (state !== "MEMORY_REVEAL" || popped.has(i)) return; // one pop per balloon
  popped.add(i); el.disabled = true; gsap.killTweensOf(el);
  const r = el.getBoundingClientRect();
  burst(r, getComputedStyle(el).getPropertyValue("--c"));
  gsap.to(el, { scale: 1.4, opacity: 0, duration: 0.18, onComplete: () => el.remove() });
  revealPhotograph(i, r);
}

function burst(r, color) {
  for (let k = 0; k < 12; k++) {
    const d = document.createElement("div"); d.className = "confetti"; d.style.background = color;
    d.style.left = r.left + r.width / 2 + "px"; d.style.top = r.top + r.height / 2 + "px";
    document.body.appendChild(d);
    const a = Math.random() * Math.PI * 2, dist = 40 + Math.random() * 50;
    gsap.to(d, { x: Math.cos(a) * dist, y: Math.sin(a) * dist, opacity: 0, duration: 0.6, ease: "power2.out", onComplete: () => d.remove() });
  }
}

function revealPhotograph(i, from) {
  const { fig, rot } = slots[i];
  fig.style.visibility = "visible";
  const to = fig.getBoundingClientRect();
  gsap.fromTo(fig,
    { x: from.left + from.width / 2 - (to.left + to.width / 2), y: from.top + from.height / 2 - (to.top + to.height / 2), scale: 0.2, opacity: 0, rotation: 0 },
    { x: 0, y: 0, scale: 1, opacity: 1, rotation: rot, duration: 1.1, ease: "back.out(1.4)",
      onComplete: () => { revealed++; checkAllPhotographs(); } });
}

function checkAllPhotographs() { // timer starts only when the LAST reveal animation has finished
  if (revealed === CONFIG.memories.length && !countdownStarted) {
    countdownStarted = true;
    later(showFinalNote, CONFIG.countdownMs);
  }
}

/* ============ 10. STAGE 6: note ============ */
// Builds the note card. Pictures can be written as ![caption](path/photo.jpg) or <img src="path/photo.jpg">,
// on their own line or inside a sentence. Everything else is shown as text.
function renderNote(noteEl, blocks) {
  const IMG = /!\[([^\]]*)\]\(\s*<?([^)>]+?)>?(?:\s+"[^"]*")?\s*\)|<img[^>]*?src=["']([^"']+)["'][^>]*>/gi;
  blocks.forEach((block) => {
    const p = document.createElement("p");
    block.split(/\r?\n/).forEach((line, idx) => {
      if (idx > 0) p.appendChild(document.createElement("br"));
      let last = 0, m;
      IMG.lastIndex = 0;
      while ((m = IMG.exec(line))) {
        if (m.index > last) p.appendChild(document.createTextNode(line.slice(last, m.index)));
        const src = (m[2] || m[3]).trim();
        const img = new Image(); img.alt = m[1] || ""; img.src = src;
        img.onerror = () => img.replaceWith(document.createTextNode("(image not found: " + src + ")"));
        p.appendChild(img);
        last = m.index + m[0].length;
      }
      if (last < line.length) p.appendChild(document.createTextNode(line.slice(last)));
    });
    noteEl.appendChild(p);
  });
}

function showFinalNote() {
  if (!goTo("FINAL_NOTE")) return;
  const note = $("#note");
  note.innerHTML = "";
  renderNote(note, CONFIG.note);
  note.hidden = false;
  gsap.fromTo(note, { opacity: 0, y: 30, xPercent: -50, yPercent: -50, rotation: -1.5 }, { opacity: 1, y: 0, duration: 2, ease: "power2.out" });
}

/* ============ 11. START ============ */
// Reads note.md and turns each blank-line-separated block into one paragraph of the final card.
// If note.md is missing, the default text in CONFIG.note is used.
async function loadNote() {
  try {
    const res = await fetch(CONFIG.noteFile);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const paragraphs = (await res.text()).split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean);
    if (paragraphs.length) CONFIG.note = paragraphs;
  } catch (err) {
    console.warn("note.md not loaded, using default note:", err);
  }
}

async function initializeWebsite() {
  loadNote(); // runs in the background; finished long before the final stage
  $("#title").textContent = CONFIG.name ? `Happy Birthday, ${CONFIG.name}` : "Happy Birthday";
  $("#message").textContent = CONFIG.welcomeMessage;
  if (!window.gsap) { say("Animation library failed to load. Check your internet connection."); return; }
  try { await initScene(); } catch (e) { console.error(e); say("Your browser could not start 3D graphics."); return; }
  renderer.domElement.addEventListener("pointerdown", onCakePointer);
  $("#mic-btn").addEventListener("click", startMicrophone);
  $("#blow-btn").addEventListener("click", extinguishCandles);
  rafId = requestAnimationFrame(animate);
  if (!reducedMotion) gsap.from(["#title", "#message", "#cake-container", "#hint"], { opacity: 0, y: 24, duration: 1.2, stagger: 0.35, ease: "power2.out" });
}
addEventListener("pagehide", () => { stopMicrophone(); timers.forEach(clearTimeout); });
initializeWebsite();
