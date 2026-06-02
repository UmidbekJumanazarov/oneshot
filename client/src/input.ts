import { UniversalCamera } from '@babylonjs/core';
import { NetworkClient } from './network.js';
import {
  PacketType, PlayerInputPacket, Vec3,
  PLAYER_HEIGHT, PLAYER_CROUCH_HEIGHT, TICK_MS,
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
  public touch: TouchManager | null = null;

  private keyDownHandler: ((e: KeyboardEvent) => void) | null = null;
  private keyUpHandler: ((e: KeyboardEvent) => void) | null = null;
  private blurHandler: (() => void) | null = null;
  private visibilityHandler: (() => void) | null = null;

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

    window.addEventListener('keydown', this.keyDownHandler);
    window.addEventListener('keyup', this.keyUpHandler);
    window.addEventListener('blur', this.blurHandler);
    document.addEventListener('visibilitychange', this.visibilityHandler);
  }

  update(): void {
    const dt = this.camera.getScene().getEngine().getDeltaTime() / 1000;

    // Dead - no input, no movement
    if (this.network.myHp <= 0) {
      void dt;
      return;
    }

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

    // Sync state with camera (input drives camera, camera position is source of truth for visuals)
    this.state.position.x = this.camera.position.x;
    this.state.position.y = this.camera.position.y;
    this.state.position.z = this.camera.position.z;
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

    // Smooth crouch height transition (visual only)
    const targetHeight = input.crouch ? PLAYER_CROUCH_HEIGHT : PLAYER_HEIGHT;
    const currentHeight = this.state.grounded
      ? targetHeight + (this.camera.position.y - targetHeight) * Math.max(0, 1 - dt * 12)
      : this.camera.position.y;

    this.camera.position.x = this.state.position.x;
    this.camera.position.y = this.state.grounded ? this.state.position.y : this.state.position.y;
    this.camera.position.z = this.state.position.z;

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
    if (this.sendTimer >= TICK_MS / 1000) {
      this.sendTimer -= TICK_MS / 1000;
      this.seq++;
      const packet: PlayerInputPacket = {
        type: PacketType.PlayerInput,
        seq: this.seq,
        ...input,
        rotationY: this.state.rotationY,
      };
      this.network.send(packet);
    }

    // Suppress unused warning
    void currentHeight;
  }

  // Server correction — only if significantly off
  reconcile(serverPos: Vec3): void {
    const dx = this.camera.position.x - serverPos.x;
    const dz = this.camera.position.z - serverPos.z;
    const dist = Math.sqrt(dx * dx + dz * dz);

    if (dist > 1.5) {
      this.camera.position.x = serverPos.x;
      this.camera.position.y = serverPos.y;
      this.camera.position.z = serverPos.z;
      this.state.position.x = serverPos.x;
      this.state.position.y = serverPos.y;
      this.state.position.z = serverPos.z;
      this.state.velocityY = 0;
      // grounded recomputed next frame from box check
    }
  }

  dispose(): void {
    if (this.keyDownHandler) window.removeEventListener('keydown', this.keyDownHandler);
    if (this.keyUpHandler) window.removeEventListener('keyup', this.keyUpHandler);
    if (this.blurHandler) window.removeEventListener('blur', this.blurHandler);
    if (this.visibilityHandler) document.removeEventListener('visibilitychange', this.visibilityHandler);
    this.keys = {};
  }
}
