import { Engine, UniversalCamera } from '@babylonjs/core';
import { NetworkClient } from './network.js';
import { playHit } from './audio.js';

export class HUD {
  private hudEl: HTMLElement;
  private hitMarker: HTMLElement;
  private killFeed: HTMLElement;
  private dmgIndicator: HTMLElement;
  private scoreboard: HTMLElement;
  private teamScore: HTMLElement;
  private roundEndOverlay: HTMLElement;
  private hitTimeout = 0;
  private dmgTimeout = 0;
  private camera: UniversalCamera | null = null;
  private scoreboardVisible = false;

  constructor(private network: NetworkClient) {
    this.hudEl = document.getElementById('hud')!;

    this.hitMarker = document.createElement('div');
    this.hitMarker.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);color:#ff0;font:bold 24px monospace;pointer-events:none;z-index:20;opacity:0;';
    this.hitMarker.textContent = '✕';
    document.body.appendChild(this.hitMarker);

    this.killFeed = document.createElement('div');
    this.killFeed.style.cssText = 'position:fixed;top:60px;right:20px;color:white;font:14px monospace;pointer-events:none;z-index:20;text-align:right;';
    document.body.appendChild(this.killFeed);

    this.dmgIndicator = document.createElement('div');
    this.dmgIndicator.style.cssText = 'position:fixed;top:50%;left:50%;width:80px;height:80px;transform:translate(-50%,-50%);pointer-events:none;z-index:15;opacity:0;transition:opacity 0.3s;';
    this.dmgIndicator.innerHTML = '<div style="position:absolute;top:0;left:50%;transform:translateX(-50%);width:6px;height:30px;background:rgba(255,0,0,0.8);border-radius:3px;"></div>';
    document.body.appendChild(this.dmgIndicator);

    // Team score (top center)
    this.teamScore = document.createElement('div');
    this.teamScore.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);color:white;font:bold 24px monospace;pointer-events:none;z-index:20;background:rgba(0,0,0,0.5);padding:6px 16px;border-radius:8px;';
    this.teamScore.innerHTML = '<span style="color:#4080ff">0</span> : <span style="color:#ff4040">0</span>';
    document.body.appendChild(this.teamScore);

    // Scoreboard (Tab to show)
    this.scoreboard = document.createElement('div');
    this.scoreboard.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);background:rgba(0,0,0,0.85);color:white;font:14px monospace;padding:20px;border-radius:8px;display:none;z-index:30;min-width:500px;';
    document.body.appendChild(this.scoreboard);

    // Round end overlay
    this.roundEndOverlay = document.createElement('div');
    this.roundEndOverlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);display:none;align-items:center;justify-content:center;z-index:40;color:white;font-family:monospace;text-align:center;';
    document.body.appendChild(this.roundEndOverlay);

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        this.scoreboardVisible = true;
        this.scoreboard.style.display = 'block';
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        this.scoreboardVisible = false;
        this.scoreboard.style.display = 'none';
      }
    });
  }

  setCamera(camera: UniversalCamera): void {
    this.camera = camera;
  }

  showRoundEnd(winnerTeam: number, blue: number, red: number): void {
    const myTeam = this.network.getMyTeam();
    const won = myTeam === winnerTeam;
    const teamName = winnerTeam === 0 ? 'BLUE' : 'RED';
    const teamColor = winnerTeam === 0 ? '#4080ff' : '#ff4040';
    const resultText = won ? 'VICTORY' : 'DEFEAT';
    const resultColor = won ? '#4dff4d' : '#ff4040';
    this.roundEndOverlay.innerHTML = `
      <div>
        <h1 style="font-size:80px;color:${resultColor};margin:0;letter-spacing:6px;">${resultText}</h1>
        <h2 style="margin:20px 0;font-size:32px;color:${teamColor};">${teamName} TEAM WINS</h2>
        <div style="font-size:24px;margin:20px 0;">
          <span style="color:#4080ff">BLUE: ${blue}</span> &nbsp; vs &nbsp; <span style="color:#ff4040">RED: ${red}</span>
        </div>
        <div style="margin-top:30px;color:#aaa;">Next round in 8 seconds...</div>
      </div>
    `;
    this.roundEndOverlay.style.display = 'flex';
  }

  hideRoundEnd(): void {
    this.roundEndOverlay.style.display = 'none';
  }

  showHitMarker(): void {
    playHit();
    this.hitMarker.style.opacity = '1';
    clearTimeout(this.hitTimeout);
    this.hitTimeout = window.setTimeout(() => { this.hitMarker.style.opacity = '0'; }, 200);
  }

  showDamageIndicator(fromX: number, fromZ: number): void {
    if (!this.camera) return;
    const dx = fromX - this.camera.position.x;
    const dz = fromZ - this.camera.position.z;
    const attackAngle = Math.atan2(dx, dz);
    const cameraAngle = this.camera.rotation.y;
    const relAngle = attackAngle - cameraAngle;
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

  private renderScoreboard(): void {
    const players = Array.from(this.network.players.values());
    // Add self
    if (this.network.myId) {
      const self = { id: this.network.myId, team: this.network.myTeam ?? 0, hp: this.network.myHp, kills: 0, deaths: 0, ping: this.network.ping } as any;
      // try to get from players map first
      const self2 = this.network.players.get(this.network.myId);
      players.push(self2 || self);
    }

    let blueScore = 0, redScore = 0;
    for (const p of players) {
      if (p.team === 0) blueScore += p.kills || 0;
      else redScore += p.kills || 0;
    }
    this.teamScore.innerHTML = `<span style="color:#4080ff">${blueScore}</span> : <span style="color:#ff4040">${redScore}</span>`;

    if (!this.scoreboardVisible) return;

    const sortedPlayers = [...players].sort((a, b) => (b.kills || 0) - (a.kills || 0));
    const rows = sortedPlayers.map(p => {
      const color = p.team === 0 ? '#4080ff' : '#ff4040';
      const isMe = p.id === this.network.myId ? '★ ' : '';
      return `<tr style="color:${color}"><td>${isMe}${p.username || 'Player ' + p.id}</td><td style="text-align:center">${p.kills || 0}</td><td style="text-align:center">${p.deaths || 0}</td><td style="text-align:center">${p.ping || 0}ms</td></tr>`;
    }).join('');

    this.scoreboard.innerHTML = `
      <h2 style="text-align:center;margin:0 0 12px 0;">SCOREBOARD</h2>
      <div style="text-align:center;font-size:18px;margin-bottom:12px;">
        <span style="color:#4080ff">BLUE: ${blueScore}</span>  vs  <span style="color:#ff4040">RED: ${redScore}</span>
      </div>
      <table style="width:100%;border-collapse:collapse;">
        <thead><tr style="border-bottom:1px solid #555"><th style="text-align:left">Player</th><th>Kills</th><th>Deaths</th><th>Ping</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div style="text-align:center;margin-top:12px;font-size:11px;color:#aaa">Hold TAB to show</div>
    `;
  }

  update(engine: Engine): void {
    const fps = engine.getFps().toFixed(0);
    this.hudEl.textContent = `HP: ${this.network.myHp} | FPS: ${fps} | Ping: ${this.network.ping}ms`;
    this.renderScoreboard();
  }
}
