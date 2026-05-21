import { Engine, UniversalCamera } from '@babylonjs/core';
import { NetworkClient } from './network.js';
import { playHit } from './audio.js';

export class HUD {
  private hudEl: HTMLElement;
  private hitMarker: HTMLElement;
  private killFeed: HTMLElement;
  private dmgIndicator: HTMLElement;
  private hitTimeout = 0;
  private dmgTimeout = 0;
  private camera: UniversalCamera | null = null;

  constructor(private network: NetworkClient) {
    this.hudEl = document.getElementById('hud')!;

    this.hitMarker = document.createElement('div');
    this.hitMarker.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);color:#ff0;font:bold 24px monospace;pointer-events:none;z-index:20;opacity:0;';
    this.hitMarker.textContent = '✕';
    document.body.appendChild(this.hitMarker);

    this.killFeed = document.createElement('div');
    this.killFeed.style.cssText = 'position:fixed;top:20px;right:20px;color:white;font:14px monospace;pointer-events:none;z-index:20;text-align:right;';
    document.body.appendChild(this.killFeed);

    // Damage indicator — red arc showing direction of damage
    this.dmgIndicator = document.createElement('div');
    this.dmgIndicator.style.cssText = 'position:fixed;top:50%;left:50%;width:80px;height:80px;transform:translate(-50%,-50%);pointer-events:none;z-index:15;opacity:0;transition:opacity 0.3s;';
    this.dmgIndicator.innerHTML = '<div style="position:absolute;top:0;left:50%;transform:translateX(-50%);width:6px;height:30px;background:rgba(255,0,0,0.8);border-radius:3px;"></div>';
    document.body.appendChild(this.dmgIndicator);
  }

  setCamera(camera: UniversalCamera): void {
    this.camera = camera;
  }

  showHitMarker(): void {
    playHit();
    this.hitMarker.style.opacity = '1';
    clearTimeout(this.hitTimeout);
    this.hitTimeout = window.setTimeout(() => { this.hitMarker.style.opacity = '0'; }, 200);
  }

  showDamageIndicator(fromX: number, fromZ: number): void {
    if (!this.camera) return;
    // Calculate angle from player to attacker relative to camera facing
    const dx = fromX - this.camera.position.x;
    const dz = fromZ - this.camera.position.z;
    const attackAngle = Math.atan2(dx, dz);
    const cameraAngle = this.camera.rotation.y;
    const relAngle = attackAngle - cameraAngle;

    // Rotate the indicator
    this.dmgIndicator.style.transform = `translate(-50%,-50%) rotate(${relAngle}rad)`;
    this.dmgIndicator.style.opacity = '1';
    clearTimeout(this.dmgTimeout);
    this.dmgTimeout = window.setTimeout(() => { this.dmgIndicator.style.opacity = '0'; }, 800);
  }

  addKill(killerId: string, victimId: string): void {
    const line = document.createElement('div');
    line.textContent = `${killerId} → ${victimId}`;
    line.style.marginBottom = '4px';
    this.killFeed.prepend(line);
    setTimeout(() => line.remove(), 5000);
  }

  update(engine: Engine): void {
    const fps = engine.getFps().toFixed(0);
    this.hudEl.textContent = `HP: ${this.network.myHp} | FPS: ${fps} | Ping: ${this.network.ping}ms`;
  }
}
