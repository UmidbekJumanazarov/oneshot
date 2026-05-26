import { UniversalCamera } from '@babylonjs/core';
import { NetworkClient } from './network.js';
import { PacketType, PlayerInputPacket, Vec3, PLAYER_SPEED, PLAYER_SPRINT_SPEED, PLAYER_CROUCH_SPEED, PLAYER_SLIDE_SPEED, PLAYER_SLIDE_DURATION, PLAYER_JUMP_FORCE, GRAVITY, PLAYER_HEIGHT, PLAYER_CROUCH_HEIGHT, TICK_MS, resolveCollisions } from 'shared';
import { playStep } from './audio.js';
import { currentMapBoxes } from './map.js';

export class InputManager {
  private keys: Record<string, boolean> = {};
  private seq = 0;
  private velocityY = 0;
  private grounded = true;
  private stepTimer = 0;
  private sendTimer = 0;
  private crouching = false;
  private sliding = false;
  private slideTimer = 0;
  private slideDir = { x: 0, z: 0 };

  constructor(private camera: UniversalCamera, private network: NetworkClient) {
    window.addEventListener('keydown', (e) => {
      this.keys[e.code] = true;
      if (['Space', 'KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => { this.keys[e.code] = false; });
  }

  update(): void {
    const dt = this.camera.getScene().getEngine().getDeltaTime() / 1000;

    const forward = this.keys['KeyW'] || false;
    const backward = this.keys['KeyS'] || false;
    const left = this.keys['KeyA'] || false;
    const right = this.keys['KeyD'] || false;
    const jump = this.keys['Space'] || false;
    const sprint = this.keys['ShiftLeft'] || false;
    const crouch = this.keys['KeyC'] || this.keys['ControlLeft'] || false;

    // Crouch / slide logic
    const wasSliding = this.sliding;
    if (crouch && sprint && this.grounded && !this.sliding && (forward || backward || left || right)) {
      // Initiate slide
      this.sliding = true;
      this.slideTimer = PLAYER_SLIDE_DURATION;
      const sinY = Math.sin(this.camera.rotation.y);
      const cosY = Math.cos(this.camera.rotation.y);
      let sdx = 0, sdz = 0;
      if (forward) { sdx += sinY; sdz += cosY; }
      if (backward) { sdx -= sinY; sdz -= cosY; }
      if (left) { sdx -= cosY; sdz += sinY; }
      if (right) { sdx += cosY; sdz -= sinY; }
      const slen = Math.sqrt(sdx * sdx + sdz * sdz);
      if (slen > 0) { this.slideDir = { x: sdx / slen, z: sdz / slen }; }
    }

    if (this.sliding) {
      this.slideTimer -= dt;
      if (this.slideTimer <= 0 || jump) { this.sliding = false; }
    }

    this.crouching = crouch && !this.sliding;

    // Target camera height
    const targetHeight = (this.crouching || this.sliding) ? PLAYER_CROUCH_HEIGHT : PLAYER_HEIGHT;
    const heightDiff = targetHeight - this.camera.position.y;
    if (this.grounded) {
      this.camera.position.y += heightDiff * Math.min(1, dt * 12);
    }

    // Speed
    let speed: number;
    if (this.sliding) {
      speed = PLAYER_SLIDE_SPEED * (this.slideTimer / PLAYER_SLIDE_DURATION);
    } else if (this.crouching) {
      speed = PLAYER_CROUCH_SPEED;
    } else if (sprint) {
      speed = PLAYER_SPRINT_SPEED;
    } else {
      speed = PLAYER_SPEED;
    }

    const rotY = this.camera.rotation.y;
    const sinY = Math.sin(rotY);
    const cosY = Math.cos(rotY);

    let dx = 0, dz = 0;
    if (this.sliding) {
      dx = this.slideDir.x;
      dz = this.slideDir.z;
    } else {
      if (forward) { dx += sinY; dz += cosY; }
      if (backward) { dx -= sinY; dz -= cosY; }
      if (left) { dx -= cosY; dz += sinY; }
      if (right) { dx += cosY; dz -= sinY; }
      const len = Math.sqrt(dx * dx + dz * dz);
      if (len > 0) { dx /= len; dz /= len; }
    }

    // Apply movement
    this.camera.position.x += dx * speed * dt;
    this.camera.position.z += dz * speed * dt;

    // Jump / gravity
    if (jump && this.grounded) {
      this.velocityY = PLAYER_JUMP_FORCE;
      this.grounded = false;
    }
    this.velocityY += GRAVITY * dt;
    this.camera.position.y += this.velocityY * dt;

    // Find highest box top under player feet (within radius)
    const px = this.camera.position.x;
    const pz = this.camera.position.z;
    const py = this.camera.position.y;
    const feetY = py - targetHeight;
    let groundY = 0; // floor

    for (const box of currentMapBoxes) {
      // Check XZ overlap (with small radius)
      const r = 0.4;
      if (px + r < box.minX || px - r > box.maxX) continue;
      if (pz + r < box.minZ || pz - r > box.maxZ) continue;
      // Box top must be at or below feet (or slightly above to allow landing)
      if (box.maxY > groundY && box.maxY <= feetY + 0.1) {
        groundY = box.maxY;
      }
    }

    const minHeadY = groundY + targetHeight;
    if (this.camera.position.y <= minHeadY) {
      this.camera.position.y = minHeadY;
      if (this.velocityY < 0) {
        this.velocityY = 0;
        this.grounded = true;
      }
    }

    // Collisions
    const pos: Vec3 = { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z };
    resolveCollisions(pos, currentMapBoxes);
    this.camera.position.x = pos.x;
    this.camera.position.z = pos.z;

    // Footstep sounds
    const moving = forward || backward || left || right;
    if (moving && this.grounded) {
      this.stepTimer += dt;
      if (this.stepTimer >= (sprint ? 0.3 : 0.45)) { playStep(); this.stepTimer = 0; }
    } else {
      this.stepTimer = 0;
    }

    // Send input to server at tick rate
    this.sendTimer += dt;
    if (this.sendTimer >= TICK_MS / 1000) {
      this.sendTimer -= TICK_MS / 1000;
      this.seq++;
      const packet: PlayerInputPacket = {
        type: PacketType.PlayerInput,
        seq: this.seq,
        forward, backward, left, right, jump, sprint, crouch,
        rotationY: rotY,
      };
      this.network.send(packet);
    }
  }

  // Server correction — only if significantly off (anti-cheat)
  reconcile(serverPos: Vec3): void {
    const dx = this.camera.position.x - serverPos.x;
    const dz = this.camera.position.z - serverPos.z;
    const dist = Math.sqrt(dx * dx + dz * dz);

    // Only correct if server says we're way off (cheating or major desync)
    if (dist > 1.5) {
      this.camera.position.x = serverPos.x;
      this.camera.position.y = serverPos.y;
      this.camera.position.z = serverPos.z;
      this.velocityY = 0;
      this.grounded = serverPos.y <= PLAYER_HEIGHT + 0.1;
    }
  }
}
