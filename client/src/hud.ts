import { Engine } from '@babylonjs/core';
import { NetworkClient } from './network.js';
import { playHit } from './audio.js';

export class HUD {
  private hudEl: HTMLElement;
  private hitMarker: HTMLElement;
  private killFeed: HTMLElement;
  private hitTimeout = 0;

  constructor(private network: NetworkClient) {
    this.hudEl = document.getElementById('hud')!;

    // Hit marker
    this.hitMarker = document.createElement('div');
    this.hitMarker.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);color:#ff0;font:bold 24px monospace;pointer-events:none;z-index:20;opacity:0;';
    this.hitMarker.textContent = '✕';
    document.body.appendChild(this.hitMarker);

    // Kill feed
    this.killFeed = document.createElement('div');
    this.killFeed.style.cssText = 'position:fixed;top:20px;right:20px;color:white;font:14px monospace;pointer-events:none;z-index:20;text-align:right;';
    document.body.appendChild(this.killFeed);
  }

  showHitMarker(): void {
    playHit();
    this.hitMarker.style.opacity = '1';
    clearTimeout(this.hitTimeout);
    this.hitTimeout = window.setTimeout(() => { this.hitMarker.style.opacity = '0'; }, 200);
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
    this.hudEl.textContent = `HP: ${this.network.myHp} | FPS: ${fps}`;
  }
}
