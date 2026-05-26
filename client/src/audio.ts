const ctx = new AudioContext();

// Spatial audio listener - updated each frame from camera position/orientation
const listener = ctx.listener;

export function updateListener(
  px: number, py: number, pz: number,
  fx: number, fy: number, fz: number
): void {
  // Modern API
  if ('positionX' in listener) {
    listener.positionX.value = px;
    listener.positionY.value = py;
    listener.positionZ.value = pz;
    listener.forwardX.value = fx;
    listener.forwardY.value = fy;
    listener.forwardZ.value = fz;
    listener.upX.value = 0;
    listener.upY.value = 1;
    listener.upZ.value = 0;
  } else {
    // Legacy API fallback
    (listener as any).setPosition?.(px, py, pz);
    (listener as any).setOrientation?.(fx, fy, fz, 0, 1, 0);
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
  if ('positionX' in p) {
    p.positionX.value = x;
    p.positionY.value = y;
    p.positionZ.value = z;
  } else {
    (p as any).setPosition?.(x, y, z);
  }
  return p;
}

// Local shot - no spatial (you're holding the gun)
export function playShoot(): void {
  if (ctx.state === 'suspended') ctx.resume();
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(150, ctx.currentTime);
  osc.frequency.exponentialRampToValueAtTime(40, ctx.currentTime + 0.1);
  g.gain.setValueAtTime(0.3, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
  osc.connect(g).connect(ctx.destination);
  osc.start(); osc.stop(ctx.currentTime + 0.15);

  const n = noise(0.05, 0.4);
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.4, ctx.currentTime);
  ng.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.05);
  n.connect(ng).connect(ctx.destination);
  n.start(); n.stop(ctx.currentTime + 0.05);
}

// Spatial shot from another player at world position
export function playShootAt(x: number, y: number, z: number): void {
  if (ctx.state === 'suspended') ctx.resume();
  const panner = makePanner(x, y, z);

  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(140, ctx.currentTime);
  osc.frequency.exponentialRampToValueAtTime(35, ctx.currentTime + 0.12);
  g.gain.setValueAtTime(0.5, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
  osc.connect(g).connect(panner).connect(ctx.destination);
  osc.start(); osc.stop(ctx.currentTime + 0.18);

  const n = noise(0.06, 0.5);
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.5, ctx.currentTime);
  ng.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.06);
  n.connect(ng).connect(panner).connect(ctx.destination);
  n.start(); n.stop(ctx.currentTime + 0.06);
}

export function playHit(): void {
  if (ctx.state === 'suspended') ctx.resume();
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(800, ctx.currentTime);
  osc.frequency.exponentialRampToValueAtTime(400, ctx.currentTime + 0.08);
  g.gain.setValueAtTime(0.2, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
  osc.connect(g).connect(ctx.destination);
  osc.start(); osc.stop(ctx.currentTime + 0.08);
}

let stepPhase = false;
export function playStep(): void {
  if (ctx.state === 'suspended') ctx.resume();
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(stepPhase ? 90 : 110, ctx.currentTime);
  g.gain.setValueAtTime(0.1, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.06);
  osc.connect(g).connect(ctx.destination);
  osc.start(); osc.stop(ctx.currentTime + 0.06);
  stepPhase = !stepPhase;
}

// Spatial step (for other players' walking)
export function playStepAt(x: number, y: number, z: number): void {
  if (ctx.state === 'suspended') ctx.resume();
  const panner = makePanner(x, y, z);
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(stepPhase ? 95 : 115, ctx.currentTime);
  g.gain.setValueAtTime(0.18, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.06);
  osc.connect(g).connect(panner).connect(ctx.destination);
  osc.start(); osc.stop(ctx.currentTime + 0.06);
  stepPhase = !stepPhase;
}

// ─── Take-damage sound (you got hit) ────────────────────────
export function playTakeDamage(): void {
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
