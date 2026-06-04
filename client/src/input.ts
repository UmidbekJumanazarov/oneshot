import { UniversalCamera } from '@babylonjs/core';
import { NetworkClient } from './network.js';
import {
  PacketType, PlayerInputPacket, Vec3,
  PLAYER_HEIGHT, PLAYER_CROUCH_HEIGHT,
  simulateMovement, MovementInput, MovementState,
} from 'shared';
import { playStep, playJump, playLand } from './audio.js';
import { currentMapBoxes } from './map.js';
import { TouchManager } from './touch.js';

export class InputManager {
  private keys: Record<string, boolean> = {};
  private seq = 0;
  private state: MovementState = {
    position: { x: 0, y: PLAYER_HEIGHT, z: 0 },
    velocityY: 0,
    grounded: true,
    rotationY: 0,
  };
  private stepTimer = 0;
  private sendTimer = 0;
  private wasGrounded = true;
  private history: { seq: number; input: MovementInput; dt: number; state: MovementState }[] = [];
  private readonly MAX_HISTORY = 120;
  private visualOffset: Vec3 = { x: 0, y: 0, z: 0 };
  public touch: TouchManager | null = null;

  private keyDownHandler: ((e: KeyboardEvent) => void) | null = null;
  private keyUpHandler: ((e: KeyboardEvent) => void) | null = null;
  private blurHandler: (() => void) | null = null;
  private visibilityHandler: (() => void) | null = null;
  private pointerLockHandler: (() => void) | null = null;

  constructor(private camera: UniversalCamera, private network: NetworkClient) {
    this.keyDownHandler = (e) => {
      // Intercept game-conflicting browser shortcuts first.
      // Ctrl+W closes the tab; Ctrl+S saves the page — both must be suppressed in-game.
      if (e.ctrlKey && (e.code === 'KeyW' || e.code === 'KeyS')) {
        e.preventDefault();
      }
      this.keys[e.code] = true;
      if (['Space', 'KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) e.preventDefault();
    };
    this.keyUpHandler = (e) => { this.keys[e.code] = false; };

    // Reset all keys when the window loses focus to prevent stuck keys.
    // keyup events are not fired when the user Alt+Tabs, clicks outside, etc.
    this.blurHandler = () => { this.keys = {}; };
    this.visibilityHandler = () => { if (document.hidden) this.keys = {}; };
    this.pointerLockHandler = () => { 
      if (!document.pointerLockElement) this.keys = {}; 
    };

    window.addEventListener('keydown', this.keyDownHandler);
    window.addEventListener('keyup', this.keyUpHandler);
    window.addEventListener('blur', this.blurHandler);
    document.addEventListener('visibilitychange', this.visibilityHandler);
    document.addEventListener('pointerlockchange', this.pointerLockHandler);
  }

  update(): void {
    const dt = this.camera.getScene().getEngine().getDeltaTime() / 1000;

    // Dead - no input, no movement
    if (this.network.myHp <= 0) {
      void dt;
      return;
    }

    // Decay visual offset using frame-rate independent exponential decay (blends position corrections smoothly over ~100ms)
    const decay = Math.exp(-10 * dt);
    this.visualOffset.x *= decay;
    this.visualOffset.y *= decay;
    this.visualOffset.z *= decay;
    if (Math.abs(this.visualOffset.x) < 0.0001) this.visualOffset.x = 0;
    if (Math.abs(this.visualOffset.y) < 0.0001) this.visualOffset.y = 0;
    if (Math.abs(this.visualOffset.z) < 0.0001) this.visualOffset.z = 0;

    const touchMove = this.touch?.getMoveInput();
    const input: MovementInput = {
      forward: !!this.keys['KeyW'] || !!touchMove?.forward,
      backward: !!this.keys['KeyS'] || !!touchMove?.backward,
      left: !!this.keys['KeyA'] || !!touchMove?.left,
      right: !!this.keys['KeyD'] || !!touchMove?.right,
      jump: !!this.keys['Space'] || !!this.touch?.isJumping(),
      sprint: !!this.keys['ShiftLeft'],
      crouch: !!this.keys['KeyC'] || !!this.keys['ControlLeft'] || !!this.touch?.isCrouching(),
    };

    // Only copy rotation from camera (camera rotation is driven by mouse-look).
    // Do NOT copy position back since this.state.position is the authorative physics position.
    this.state.rotationY = this.camera.rotation.y;

    // Run shared simulation
    simulateMovement(this.state, input, dt, currentMapBoxes);

    // Jump / land detection
    if (this.wasGrounded && !this.state.grounded && this.state.velocityY > 0) {
      // Just jumped (was on ground, now airborne with upward velocity)
      playJump();
    } else if (!this.wasGrounded && this.state.grounded) {
      // Just landed
      playLand();
    }
    this.wasGrounded = this.state.grounded;

    // Apply visual camera position (physics position + offset)
    this.camera.position.x = this.state.position.x + this.visualOffset.x;
    this.camera.position.y = this.state.position.y + this.visualOffset.y;
    this.camera.position.z = this.state.position.z + this.visualOffset.z;

    // Footsteps - play when moving on ground (use velocityY check too in case grounded flag is stale)
    // Crouch = silent (stealth)
    const moving = input.forward || input.backward || input.left || input.right;
    const onGround = this.state.grounded || Math.abs(this.state.velocityY) < 0.5;
    if (moving && onGround && !input.crouch) {
      this.stepTimer += dt;
      const interval = input.sprint ? 0.30 : 0.40;
      if (this.stepTimer >= interval) { playStep(); this.stepTimer = 0; }
    } else {
      this.stepTimer = 0;
    }

    // Send input at fixed tick rate
    this.sendTimer += dt;
    const intervalSec = this.network.tickMs / 1000;
    if (this.sendTimer >= intervalSec) {
      this.sendTimer -= intervalSec;
      this.seq++;
      const packet: PlayerInputPacket = {
        type: PacketType.PlayerInput,
        seq: this.seq,
        ...input,
        rotationY: this.state.rotationY,
      };
      this.network.send(packet);
    }

    // Push the state resulting from this frame into history buffer
    this.history.push({
      seq: this.seq,
      input: { ...input },
      dt: dt,
      state: {
        position: { x: this.state.position.x, y: this.state.position.y, z: this.state.position.z },
        velocityY: this.state.velocityY,
        grounded: this.state.grounded,
        rotationY: this.state.rotationY,
        velocityX: this.state.velocityX,
        velocityZ: this.state.velocityZ,
        crouchActive: this.state.crouchActive,
      }
    });

    if (this.history.length > this.MAX_HISTORY) {
      this.history.shift();
    }
  }

  // Server correction with input replay (Server Reconciliation)
  reconcile(serverPos: Vec3, lastSeq: number): void {
    let matchIdx = -1;
    for (let i = this.history.length - 1; i >= 0; i--) {
      if (this.history[i].seq === lastSeq) {
        matchIdx = i;
        break;
      }
    }

    if (matchIdx === -1) {
      // If sequence number is not found, do a simple distance check
      const dx = this.state.position.x - serverPos.x;
      const dz = this.state.position.z - serverPos.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist > 1.5) {
        this.resetPosition(serverPos, this.state.rotationY);
      }
      return;
    }

    // Compare server position with the predicted position at that sequence number
    const historicalPos = this.history[matchIdx].state.position;
    const dx = historicalPos.x - serverPos.x;
    const dz = historicalPos.z - serverPos.z;
    const dist = Math.sqrt(dx * dx + dz * dz);

    // If the prediction error is significant, correct and replay
    if (dist > 0.05) {
      const oldX = this.state.position.x;
      const oldY = this.state.position.y;
      const oldZ = this.state.position.z;

      // Apply server state to start of replay
      this.state.position.x = serverPos.x;
      this.state.position.y = serverPos.y;
      this.state.position.z = serverPos.z;
      this.state.velocityY = this.history[matchIdx].state.velocityY;
      this.state.grounded = this.history[matchIdx].state.grounded;
      if (this.history[matchIdx].state.velocityX !== undefined) this.state.velocityX = this.history[matchIdx].state.velocityX;
      if (this.history[matchIdx].state.velocityZ !== undefined) this.state.velocityZ = this.history[matchIdx].state.velocityZ;
      this.state.crouchActive = this.history[matchIdx].state.crouchActive;

      // Replay all subsequent inputs
      for (let i = matchIdx + 1; i < this.history.length; i++) {
        const entry = this.history[i];
        simulateMovement(this.state, entry.input, entry.dt, currentMapBoxes);
        
        // Update the history entry with the newly replayed state
        entry.state.position.x = this.state.position.x;
        entry.state.position.y = this.state.position.y;
        entry.state.position.z = this.state.position.z;
        entry.state.velocityY = this.state.velocityY;
        entry.state.grounded = this.state.grounded;
        entry.state.velocityX = this.state.velocityX;
        entry.state.velocityZ = this.state.velocityZ;
        entry.state.crouchActive = this.state.crouchActive;
      }

      // Add to visual offset to prevent visual snap
      this.visualOffset.x += oldX - this.state.position.x;
      this.visualOffset.y += oldY - this.state.position.y;
      this.visualOffset.z += oldZ - this.state.position.z;

      // Clamp visual offset to avoid offset explosion
      const offsetLen = Math.sqrt(this.visualOffset.x ** 2 + this.visualOffset.y ** 2 + this.visualOffset.z ** 2);
      if (offsetLen > 5) {
        const factor = 5 / offsetLen;
        this.visualOffset.x *= factor;
        this.visualOffset.y *= factor;
        this.visualOffset.z *= factor;
      }

      // Update camera position immediately
      this.camera.position.x = this.state.position.x + this.visualOffset.x;
      this.camera.position.y = this.state.position.y + this.visualOffset.y;
      this.camera.position.z = this.state.position.z + this.visualOffset.z;
    }

    // Prune history
    this.history.splice(0, matchIdx);
  }

  resetPosition(pos: Vec3, rotationY: number): void {
    this.state.position.x = pos.x;
    this.state.position.y = pos.y;
    this.state.position.z = pos.z;
    this.state.rotationY = rotationY;
    this.state.velocityY = 0;
    this.state.velocityX = 0;
    this.state.velocityZ = 0;
    this.state.grounded = true;
    this.visualOffset = { x: 0, y: 0, z: 0 };
    this.history = [];
  }

  dispose(): void {
    if (this.keyDownHandler) window.removeEventListener('keydown', this.keyDownHandler);
    if (this.keyUpHandler) window.removeEventListener('keyup', this.keyUpHandler);
    if (this.blurHandler) window.removeEventListener('blur', this.blurHandler);
    if (this.visibilityHandler) document.removeEventListener('visibilitychange', this.visibilityHandler);
    if (this.pointerLockHandler) document.removeEventListener('pointerlockchange', this.pointerLockHandler);
    this.keys = {};
  }
}
