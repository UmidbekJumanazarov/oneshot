// Lazy AudioContext: don't construct until the first user gesture
// (Chrome warns about pre-gesture AudioContext creation). The Proxy
// forwards all property/method access to a real AudioContext that's
// instantiated on demand. Function returns are bound to the real ctx
// so internal `this` references work.
let _ctx: AudioContext | null = null;
function realCtx(): AudioContext {
  if (!_ctx) _ctx = new AudioContext();
  return _ctx;
}
const ctx = new Proxy({} as AudioContext, {
  get(_, prop) {
    const c = realCtx();
    const v = (c as any)[prop];
    return typeof v === 'function' ? v.bind(c) : v;
  },
  set(_, prop, value) {
    (realCtx() as any)[prop] = value;
    return true;
  },
});

// Browsers suspend AudioContext until a user gesture. Resume on the first
// pointer/key/touch interaction so all later sounds play without warnings.
function unlockAudio() {
  // Force-create + resume the real AudioContext now (we're inside a
  // user gesture, so the construction won't trigger the Chrome warning).
  const c = realCtx();
  if (c.state === 'suspended') c.resume();
  // Play a near-silent blip to fully unlock on iOS Safari
  try {
    const b = c.createBufferSource();
    b.buffer = c.createBuffer(1, 1, c.sampleRate);
    b.connect(c.destination);
    b.start(0);
  } catch {}
  // Preload common samples now that AudioContext is alive (deferred from
  // module load to avoid the pre-gesture Chrome warning).
  const SHOT_FILES = ['/sounds/ak47_1.mp3', '/sounds/ak47_2.mp3', '/sounds/ak47_3.mp3'];
  const M4_FILES = ['/sounds/m4_1.mp3', '/sounds/m4_2.mp3', '/sounds/m4_3.mp3'];
  const STEP_FILES = ['/sounds/fs1.mp3', '/sounds/fs2.mp3', '/sounds/fs3.mp3', '/sounds/fs4.mp3'];
  SHOT_FILES.forEach(loadSample);
  M4_FILES.forEach(loadSample);
  STEP_FILES.forEach(loadSample);
  loadSample('/sounds/reload.mp3');
  loadSample('/sounds/hit.mp3');
  loadSample('/sounds/take_dmg.mp3');
  window.removeEventListener('pointerdown', unlockAudio);
  window.removeEventListener('keydown', unlockAudio);
  window.removeEventListener('touchstart', unlockAudio);
  window.removeEventListener('click', unlockAudio);
}
window.addEventListener('pointerdown', unlockAudio);
window.addEventListener('keydown', unlockAudio);
window.addEventListener('touchstart', unlockAudio);
window.addEventListener('click', unlockAudio);

// ─── Sample loader: caches decoded AudioBuffers from /sounds/*.ogg ────────
const sampleCache = new Map<string, AudioBuffer>();
const samplePromises = new Map<string, Promise<AudioBuffer | null>>();
function loadSample(url: string): Promise<AudioBuffer | null> {
  const cached = sampleCache.get(url);
  if (cached) return Promise.resolve(cached);
  const inFlight = samplePromises.get(url);
  if (inFlight) return inFlight;
  const p = fetch(url)
    .then(r => r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`)))
    .then(buf => ctx.decodeAudioData(buf))
    .then(decoded => { sampleCache.set(url, decoded); return decoded; })
    .catch(err => { console.warn('[audio] failed to load', url, err); return null; });
  samplePromises.set(url, p);
  return p;
}

// Pre-load common samples in background so first shot doesn't lag
const SHOT_FILES = ['/sounds/ak47_1.mp3', '/sounds/ak47_2.mp3', '/sounds/ak47_3.mp3'];
const M4_FILES = ['/sounds/m4_1.mp3', '/sounds/m4_2.mp3', '/sounds/m4_3.mp3'];
const STEP_FILES = ['/sounds/fs1.mp3', '/sounds/fs2.mp3', '/sounds/fs3.mp3', '/sounds/fs4.mp3'];
const RELOAD_FILE = '/sounds/reload.mp3';
const HIT_FILE = '/sounds/hit.mp3';
const TAKE_DAMAGE_FILE = '/sounds/take_dmg.mp3';
// Note: sample preload is deferred to unlockAudio() — calling loadSample()
// at module load would invoke ctx.decodeAudioData(), forcing AudioContext
// construction before any user gesture (Chrome warning).

function playSample(url: string, volume: number, panner?: PannerNode): boolean {
  const buffer = sampleCache.get(url);
  if (!buffer) {
    // Trigger load for next time but skip this play
    loadSample(url);
    return false;
  }
  if (ctx.state === 'suspended') ctx.resume();
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  // Slight pitch variation for naturalness
  src.playbackRate.value = 0.92 + Math.random() * 0.16;
  const g = ctx.createGain();
  g.gain.value = volume;
  if (panner) {
    src.connect(g).connect(panner).connect(ctx.destination);
  } else {
    src.connect(g).connect(ctx.destination);
  }
  src.start();
  return true;
}

// Track last local shot to prevent excessive overlap on full-auto
let lastLocalShot: AudioBufferSourceNode | null = null;
function playSampleLocalShot(url: string, volume: number): boolean {
  const buffer = sampleCache.get(url);
  if (!buffer) {
    loadSample(url);
    return false;
  }
  if (ctx.state === 'suspended') ctx.resume();
  // Stop previous shot if still playing (prevents 5-7 layer pile-up on auto-fire)
  if (lastLocalShot) {
    try { lastLocalShot.stop(); } catch {}
    lastLocalShot = null;
  }
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = 0.92 + Math.random() * 0.16;
  const g = ctx.createGain();
  g.gain.value = volume;
  src.connect(g).connect(ctx.destination);
  src.start();
  src.onended = () => { if (lastLocalShot === src) lastLocalShot = null; };
  lastLocalShot = src;
  return true;
}

// Spatial audio listener — accessed lazily so we don't trigger
// AudioContext construction at module load.
function getListener(): AudioListener {
  return ctx.listener;
}

export function updateListener(
  px: number, py: number, pz: number,
  fx: number, fy: number, fz: number
): void {
  // Babylon uses left-handed coords (Z+ = into screen / forward).
  // WebAudio uses right-handed (Z+ = toward viewer / backward).
  // Flip Z to match: listener Z and forward Z both negated.
  const apz = -pz;
  const afz = -fz;
  // Bail if AudioContext hasn't been created yet (no user gesture)
  if (!_ctx) return;
  const listener = getListener();
  if ('positionX' in listener) {
    listener.positionX.value = px;
    listener.positionY.value = py;
    listener.positionZ.value = apz;
    listener.forwardX.value = fx;
    listener.forwardY.value = fy;
    listener.forwardZ.value = afz;
    listener.upX.value = 0;
    listener.upY.value = 1;
    listener.upZ.value = 0;
  } else {
    (listener as any).setPosition?.(px, py, apz);
    (listener as any).setOrientation?.(fx, fy, afz, 0, 1, 0);
  }
}

function noise(duration: number, gain: number): AudioBufferSourceNode {
  const buf = ctx.createBuffer(1, ctx.sampleRate * duration, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * gain;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  return src;
}

function makePanner(x: number, y: number, z: number): PannerNode {
  const p = ctx.createPanner();
  p.panningModel = 'HRTF';
  p.distanceModel = 'inverse';
  p.refDistance = 4;
  p.maxDistance = 60;
  p.rolloffFactor = 1.5;
  // Flip Z: Babylon LH -> WebAudio RH
  const az = -z;
  if ('positionX' in p) {
    p.positionX.value = x;
    p.positionY.value = y;
    p.positionZ.value = az;
  } else {
    (p as any).setPosition?.(x, y, az);
  }
  return p;
}

// Local shot - uses real CC0 gunshot sample with synth fallback
// Build a procedural M4-style shot (sharper, higher pitch, shorter than AK).
// Used for blue team. Connects to dest (or panner).
function buildM4Shot(dest: AudioNode, vol: number): void {
  if (ctx.state === 'suspended') ctx.resume();
  const now = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.value = vol;
  master.connect(dest);
  // Very sharp transient click
  const click = noise(0.008, 1.0);
  const clickHP = ctx.createBiquadFilter();
  clickHP.type = 'highpass';
  clickHP.frequency.value = 4000;
  const clickG = ctx.createGain();
  clickG.gain.setValueAtTime(1.0, now);
  clickG.gain.exponentialRampToValueAtTime(0.001, now + 0.01);
  click.connect(clickHP).connect(clickG).connect(master);
  click.start(now); click.stop(now + 0.012);
  // Higher-pitched body, shorter tail (M4 = supersonic crack)
  const body = noise(0.10, 0.9);
  const bodyBP = ctx.createBiquadFilter();
  bodyBP.type = 'bandpass';
  bodyBP.frequency.setValueAtTime(2200, now);
  bodyBP.frequency.exponentialRampToValueAtTime(800, now + 0.09);
  bodyBP.Q.value = 3;
  const bodyG = ctx.createGain();
  bodyG.gain.setValueAtTime(0.0, now);
  bodyG.gain.linearRampToValueAtTime(0.6, now + 0.003);
  bodyG.gain.exponentialRampToValueAtTime(0.001, now + 0.10);
  body.connect(bodyBP).connect(bodyG).connect(master);
  body.start(now); body.stop(now + 0.11);
  // Smaller sub thump (less bass than AK)
  const sub = ctx.createOscillator();
  sub.type = 'sine';
  sub.frequency.setValueAtTime(180, now);
  sub.frequency.exponentialRampToValueAtTime(80, now + 0.06);
  const subG = ctx.createGain();
  subG.gain.setValueAtTime(0.0, now);
  subG.gain.linearRampToValueAtTime(0.25, now + 0.003);
  subG.gain.exponentialRampToValueAtTime(0.001, now + 0.10);
  sub.connect(subG).connect(master);
  sub.start(now); sub.stop(now + 0.11);
}

export function playShoot(team: number = 1): void {
  // Blue team (0) = M4 mp3 sample, Red team (1) = AK mp3 samples
  if (team === 0) {
    const f = M4_FILES[Math.floor(Math.random() * M4_FILES.length)];
    if (playSampleLocalShot(f, 0.55)) return;
    // Fallback: synth
    buildM4Shot(ctx.destination, 0.65);
    return;
  }
  const file = SHOT_FILES[Math.floor(Math.random() * SHOT_FILES.length)];
  if (playSampleLocalShot(file, 0.55)) return;
  // Fallback to synth if sample not loaded yet
  if (ctx.state === 'suspended') ctx.resume();
  const now = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.value = 0.85;
  master.connect(ctx.destination);
  const click = noise(0.012, 1.0);
  const clickHP = ctx.createBiquadFilter();
  clickHP.type = 'highpass';
  clickHP.frequency.value = 2500;
  const clickG = ctx.createGain();
  clickG.gain.setValueAtTime(0.7, now);
  clickG.gain.exponentialRampToValueAtTime(0.001, now + 0.012);
  click.connect(clickHP).connect(clickG).connect(master);
  click.start(now); click.stop(now + 0.015);
  const body = noise(0.18, 0.9);
  const bodyLP = ctx.createBiquadFilter();
  bodyLP.type = 'lowpass';
  bodyLP.frequency.setValueAtTime(4000, now);
  bodyLP.frequency.exponentialRampToValueAtTime(280, now + 0.16);
  bodyLP.Q.value = 2;
  const bodyG = ctx.createGain();
  bodyG.gain.setValueAtTime(0.0, now);
  bodyG.gain.linearRampToValueAtTime(0.7, now + 0.005);
  bodyG.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
  body.connect(bodyLP).connect(bodyG).connect(master);
  body.start(now); body.stop(now + 0.2);
  const sub = ctx.createOscillator();
  sub.type = 'sine';
  sub.frequency.setValueAtTime(120, now);
  sub.frequency.exponentialRampToValueAtTime(40, now + 0.12);
  const subG = ctx.createGain();
  subG.gain.setValueAtTime(0.0, now);
  subG.gain.linearRampToValueAtTime(0.45, now + 0.005);
  subG.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
  sub.connect(subG).connect(master);
  sub.start(now); sub.stop(now + 0.2);
}

// Spatial shot from another player
export function playShootAt(x: number, y: number, z: number, team: number = 1): void {
  const panner = makePanner(x, y, z);
  if (team === 0) {
    const f = M4_FILES[Math.floor(Math.random() * M4_FILES.length)];
    if (playSample(f, 0.85, panner)) return;
    buildM4Shot(panner, 0.85);
    return;
  }
  const file = SHOT_FILES[Math.floor(Math.random() * SHOT_FILES.length)];
  if (playSample(file, 0.85, panner)) return;
  // Synth fallback
  if (ctx.state === 'suspended') ctx.resume();
  const now = ctx.currentTime;
  const out = ctx.createGain();
  out.gain.value = 1.0;
  out.connect(panner).connect(ctx.destination);
  const click = noise(0.012, 1.0);
  const clickHP = ctx.createBiquadFilter();
  clickHP.type = 'highpass';
  clickHP.frequency.value = 2200;
  const clickG = ctx.createGain();
  clickG.gain.setValueAtTime(0.6, now);
  clickG.gain.exponentialRampToValueAtTime(0.001, now + 0.014);
  click.connect(clickHP).connect(clickG).connect(out);
  click.start(now); click.stop(now + 0.018);
  const body = noise(0.2, 0.9);
  const bodyLP = ctx.createBiquadFilter();
  bodyLP.type = 'lowpass';
  bodyLP.frequency.setValueAtTime(3200, now);
  bodyLP.frequency.exponentialRampToValueAtTime(220, now + 0.18);
  bodyLP.Q.value = 1.8;
  const bodyG = ctx.createGain();
  bodyG.gain.setValueAtTime(0.0, now);
  bodyG.gain.linearRampToValueAtTime(0.75, now + 0.006);
  bodyG.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
  body.connect(bodyLP).connect(bodyG).connect(out);
  body.start(now); body.stop(now + 0.22);
  const sub = ctx.createOscillator();
  sub.type = 'sine';
  sub.frequency.setValueAtTime(110, now);
  sub.frequency.exponentialRampToValueAtTime(38, now + 0.13);
  const subG = ctx.createGain();
  subG.gain.setValueAtTime(0.0, now);
  subG.gain.linearRampToValueAtTime(0.5, now + 0.006);
  subG.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
  sub.connect(subG).connect(out);
  sub.start(now); sub.stop(now + 0.22);
}

export function playHit(): void {
  if (playSample(HIT_FILE, 0.4)) return;
  // Fallback synth
  if (ctx.state === 'suspended') ctx.resume();
  const now = ctx.currentTime;
  const o1 = ctx.createOscillator();
  o1.type = 'triangle';
  o1.frequency.setValueAtTime(1400, now);
  o1.frequency.exponentialRampToValueAtTime(900, now + 0.06);
  const g1 = ctx.createGain();
  g1.gain.setValueAtTime(0.0, now);
  g1.gain.linearRampToValueAtTime(0.18, now + 0.003);
  g1.gain.exponentialRampToValueAtTime(0.001, now + 0.10);
  o1.connect(g1).connect(ctx.destination);
  o1.start(now); o1.stop(now + 0.12);
  const n = noise(0.025, 0.5);
  const nf = ctx.createBiquadFilter();
  nf.type = 'highpass';
  nf.frequency.value = 1800;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.2, now);
  ng.gain.exponentialRampToValueAtTime(0.001, now + 0.025);
  n.connect(nf).connect(ng).connect(ctx.destination);
  n.start(now); n.stop(now + 0.03);
}

let stepPhase = false;
// Realistic footstep: filtered brown noise burst with slight pitch variation
function buildFootstep(panner: PannerNode | null, vol: number): void {
  if (ctx.state === 'suspended') ctx.resume();
  const now = ctx.currentTime;
  // Slight randomness on each step
  const variation = 0.85 + Math.random() * 0.3;
  const cutoff = 600 * variation;

  // 1) Mid-band thump (filtered noise burst)
  const n = noise(0.08, 0.7);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = cutoff;
  lp.Q.value = 1.4;
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 60;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.0, now);
  ng.gain.linearRampToValueAtTime(vol * 0.55, now + 0.005);
  ng.gain.exponentialRampToValueAtTime(0.001, now + 0.07);

  // 2) Sub-thump
  const sub = ctx.createOscillator();
  sub.type = 'sine';
  sub.frequency.setValueAtTime(stepPhase ? 80 : 95, now);
  sub.frequency.exponentialRampToValueAtTime(stepPhase ? 50 : 60, now + 0.06);
  const subG = ctx.createGain();
  subG.gain.setValueAtTime(0.0, now);
  subG.gain.linearRampToValueAtTime(vol * 0.35, now + 0.005);
  subG.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

  if (panner) {
    n.connect(hp).connect(lp).connect(ng).connect(panner).connect(ctx.destination);
    sub.connect(subG).connect(panner);
  } else {
    n.connect(hp).connect(lp).connect(ng).connect(ctx.destination);
    sub.connect(subG).connect(ctx.destination);
  }
  n.start(now); n.stop(now + 0.1);
  sub.start(now); sub.stop(now + 0.1);
  stepPhase = !stepPhase;
}

export function playStep(): void {
  const file = STEP_FILES[Math.floor(Math.random() * STEP_FILES.length)];
  if (playSample(file, 0.55)) return;
  buildFootstep(null, 0.45);
}

export function playStepAt(x: number, y: number, z: number): void {
  const panner = makePanner(x, y, z);
  const file = STEP_FILES[Math.floor(Math.random() * STEP_FILES.length)];
  if (playSample(file, 0.55, panner)) return;
  buildFootstep(panner, 0.55);
}

// ─── Jump grunt: short higher-pitched whoosh ────────────────────
export function playJump(): void {
  if (ctx.state === 'suspended') ctx.resume();
  const now = ctx.currentTime;
  // Short upward whoosh - filtered noise with rising pitch
  const n = noise(0.12, 0.35);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(800, now);
  bp.frequency.exponentialRampToValueAtTime(1800, now + 0.10);
  bp.Q.value = 4;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0, now);
  g.gain.linearRampToValueAtTime(0.4, now + 0.01);
  g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
  n.connect(bp).connect(g).connect(ctx.destination);
}

// ─── Landing thump: low frequency thud ──────────────────────────
export function playLand(): void {
  if (ctx.state === 'suspended') ctx.resume();
  const now = ctx.currentTime;
  // Low thud
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(80, now);
  osc.frequency.exponentialRampToValueAtTime(40, now + 0.10);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.5, now);
  g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
  osc.connect(g).connect(ctx.destination);
  osc.start(now); osc.stop(now + 0.16);
  // Plus footstep sample for crunch
  const file = STEP_FILES[Math.floor(Math.random() * STEP_FILES.length)];
  playSample(file, 0.65);
}

// ─── Spatial reload (heard from other players) ─────────────────
export function playReloadAt(x: number, y: number, z: number): void {
  const panner = makePanner(x, y, z);
  if (playSample(RELOAD_FILE, 0.7, panner)) return;
  // Fallback synth not implemented for spatial - just attenuated sample is fine
}

// ─── Reload sound: real AK-47 mag eject + insert sample ─────────
export function playReload(): void {
  if (playSample(RELOAD_FILE, 0.5)) return;
  // Fallback synth
  if (ctx.state === 'suspended') ctx.resume();
  const now = ctx.currentTime;

  // 1) Mag eject (low click + short rumble)
  const eject = ctx.createOscillator();
  eject.type = 'square';
  eject.frequency.value = 380;
  const ejectG = ctx.createGain();
  ejectG.gain.setValueAtTime(0.15, now);
  ejectG.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
  eject.connect(ejectG).connect(ctx.destination);
  eject.start(now); eject.stop(now + 0.05);

  // Mag eject noise sweep
  const ej2 = noise(0.06, 0.4);
  const ej2lp = ctx.createBiquadFilter();
  ej2lp.type = 'lowpass';
  ej2lp.frequency.setValueAtTime(1500, now);
  ej2lp.frequency.exponentialRampToValueAtTime(400, now + 0.06);
  const ej2g = ctx.createGain();
  ej2g.gain.setValueAtTime(0.18, now);
  ej2g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
  ej2.connect(ej2lp).connect(ej2g).connect(ctx.destination);
  ej2.start(now); ej2.stop(now + 0.07);

  // 2) Mag insert click (300ms later)
  const t2 = now + 0.45;
  const insert = ctx.createOscillator();
  insert.type = 'triangle';
  insert.frequency.setValueAtTime(180, t2);
  insert.frequency.exponentialRampToValueAtTime(60, t2 + 0.05);
  const insertG = ctx.createGain();
  insertG.gain.setValueAtTime(0.0, t2);
  insertG.gain.linearRampToValueAtTime(0.25, t2 + 0.005);
  insertG.gain.exponentialRampToValueAtTime(0.001, t2 + 0.08);
  insert.connect(insertG).connect(ctx.destination);
  insert.start(t2); insert.stop(t2 + 0.1);

  // 3) Slide racking click (700ms later)
  const t3 = now + 0.95;
  const rack = noise(0.05, 0.6);
  const rackHP = ctx.createBiquadFilter();
  rackHP.type = 'highpass';
  rackHP.frequency.value = 800;
  const rackG = ctx.createGain();
  rackG.gain.setValueAtTime(0.0, t3);
  rackG.gain.linearRampToValueAtTime(0.3, t3 + 0.005);
  rackG.gain.exponentialRampToValueAtTime(0.001, t3 + 0.05);
  rack.connect(rackHP).connect(rackG).connect(ctx.destination);
  rack.start(t3); rack.stop(t3 + 0.06);
}

// ─── Take-damage sound (you got hit) ────────────────────────
export function playTakeDamage(): void {
  if (playSample(TAKE_DAMAGE_FILE, 0.5)) return;
  // Fallback synth
  if (ctx.state === 'suspended') ctx.resume();
  // Sharp grunt + thud noise burst
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'square';
  osc.frequency.setValueAtTime(180, ctx.currentTime);
  osc.frequency.exponentialRampToValueAtTime(60, ctx.currentTime + 0.2);
  g.gain.setValueAtTime(0.3, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
  osc.connect(g).connect(ctx.destination);
  osc.start(); osc.stop(ctx.currentTime + 0.25);

  // Noise impact
  const n = noise(0.08, 0.6);
  const ng = ctx.createBiquadFilter();
  ng.type = 'lowpass';
  ng.frequency.value = 800;
  const ngain = ctx.createGain();
  ngain.gain.setValueAtTime(0.5, ctx.currentTime);
  ngain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.1);
  n.connect(ng).connect(ngain).connect(ctx.destination);
  n.start(); n.stop(ctx.currentTime + 0.1);
}

// ─── UI sound effects ────────────────────────────────────────
export function uiHover(): void {
  if (ctx.state === 'suspended') ctx.resume();
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(880, ctx.currentTime);
  g.gain.setValueAtTime(0.04, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.05);
  osc.connect(g).connect(ctx.destination);
  osc.start(); osc.stop(ctx.currentTime + 0.05);
}

export function uiClick(): void {
  if (ctx.state === 'suspended') ctx.resume();
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'square';
  osc.frequency.setValueAtTime(1200, ctx.currentTime);
  osc.frequency.exponentialRampToValueAtTime(800, ctx.currentTime + 0.05);
  g.gain.setValueAtTime(0.08, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.07);
  osc.connect(g).connect(ctx.destination);
  osc.start(); osc.stop(ctx.currentTime + 0.07);
}

export function uiError(): void {
  if (ctx.state === 'suspended') ctx.resume();
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(220, ctx.currentTime);
  osc.frequency.exponentialRampToValueAtTime(110, ctx.currentTime + 0.15);
  g.gain.setValueAtTime(0.15, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
  osc.connect(g).connect(ctx.destination);
  osc.start(); osc.stop(ctx.currentTime + 0.15);
}
