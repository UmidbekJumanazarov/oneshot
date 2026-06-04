import { Scene, UniversalCamera, Vector3, Engine } from '@babylonjs/core';

/**
 * Free-fly spectator camera. WASD + mouse-look + Space (up) + Ctrl (down).
 * No physics, no collision — pure observational mode.
 *
 * The associated UniversalCamera is the active camera in the scene
 * during spectator mode. Switch back to the FPS camera (created in
 * camera.ts) when the player picks a team.
 */
export class SpectatorCamera {
  public camera: UniversalCamera;
  private moveSpeed = 12;       // m/s base
  private boostMultiplier = 2;  // shift = 2x speed
  private input = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    up: false,
    down: false,
    boost: false,
  };
  private mouseLockHandler: ((e: MouseEvent) => void) | null = null;
  private keyDownHandler: ((e: KeyboardEvent) => void) | null = null;
  private keyUpHandler: ((e: KeyboardEvent) => void) | null = null;
  private mouseSensitivity = 0.002;
  private canvas: HTMLCanvasElement;

  constructor(scene: Scene, canvas: HTMLCanvasElement, startPos: Vector3) {
    this.canvas = canvas;
    this.camera = new UniversalCamera('spectator', startPos.clone(), scene);
    this.camera.minZ = 0.1;
    this.camera.fov = 1.0;

    // Mouse-look (only when pointer is locked)
    this.mouseLockHandler = (e: MouseEvent) => {
      if (document.pointerLockElement !== canvas) return;
      this.camera.rotation.y += e.movementX * this.mouseSensitivity;
      this.camera.rotation.x += e.movementY * this.mouseSensitivity;
      this.camera.rotation.x = Math.max(-1.4, Math.min(1.4, this.camera.rotation.x));
    };
    canvas.addEventListener('mousemove', this.mouseLockHandler);

    this.keyDownHandler = (e: KeyboardEvent) => this.handleKey(e, true);
    this.keyUpHandler = (e: KeyboardEvent) => this.handleKey(e, false);
    window.addEventListener('keydown', this.keyDownHandler);
    window.addEventListener('keyup', this.keyUpHandler);
  }

  private handleKey(e: KeyboardEvent, down: boolean): void {
    switch (e.code) {
      case 'KeyW': this.input.forward = down; break;
      case 'KeyS': this.input.backward = down; break;
      case 'KeyA': this.input.left = down; break;
      case 'KeyD': this.input.right = down; break;
      case 'Space': this.input.up = down; break;
      case 'ShiftLeft': case 'ShiftRight': this.input.boost = down; break;
      case 'ControlLeft': case 'ControlRight': this.input.down = down; break;
    }
  }

  /** Per-frame update — call from render loop. */
  update(engine: Engine): void {
    const dtMs = engine.getDeltaTime();
    const dt = Math.min(0.1, dtMs / 1000);
    const speed = this.moveSpeed * (this.input.boost ? this.boostMultiplier : 1);

    // World-space forward/right based on yaw + pitch
    const yaw = this.camera.rotation.y;
    const pitch = this.camera.rotation.x;
    const sinY = Math.sin(yaw), cosY = Math.cos(yaw);
    const cosX = Math.cos(pitch), sinX = Math.sin(pitch);

    // Forward vector (from camera looking direction including pitch)
    const fx = sinY * cosX, fy = -sinX, fz = cosY * cosX;
    // Right vector (perpendicular to forward, on world Y plane)
    const rx = cosY, rz = -sinY;

    let dx = 0, dy = 0, dz = 0;
    if (this.input.forward) { dx += fx; dy += fy; dz += fz; }
    if (this.input.backward) { dx -= fx; dy -= fy; dz -= fz; }
    if (this.input.left) { dx -= rx; dz -= rz; }
    if (this.input.right) { dx += rx; dz += rz; }
    if (this.input.up) dy += 1;
    if (this.input.down) dy -= 1;

    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len > 0) {
      const f = (speed * dt) / len;
      this.camera.position.x += dx * f;
      this.camera.position.y += dy * f;
      this.camera.position.z += dz * f;
    }
  }

  dispose(): void {
    if (this.mouseLockHandler) {
      this.canvas.removeEventListener('mousemove', this.mouseLockHandler);
    }
    if (this.keyDownHandler) window.removeEventListener('keydown', this.keyDownHandler);
    if (this.keyUpHandler) window.removeEventListener('keyup', this.keyUpHandler);
    this.camera.dispose();
  }
}
