import type { Player } from './types.js';

/** Heuristic anti-cheat. Flags suspicious accuracy/headshot/aim-snap patterns,
 *  auto-kicks after N flags. Logs warnings to console (no DB persistence yet). */
export const Anticheat = {
  /** Detect aim-snap (impossible angular velocity) on input rotation update. */
  checkAimSnap(player: Player, newRotationY: number, now: number): void {
    if (player.lastRotationAt > 0) {
      const dt = (now - player.lastRotationAt) / 1000;
      if (dt > 0 && dt < 0.5) {
        let dy = newRotationY - player.lastRotationY;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        const angularSpeed = Math.abs(dy) / dt;
        if (angularSpeed > 25) {  // 25 rad/sec = inhuman flick
          player.aimSnapCount++;
        }
      }
    }
    player.lastRotationY = newRotationY;
    player.lastRotationAt = now;
  },

  /** Yaw consistency: shoot direction must align with player's facing. */
  isYawConsistent(rotationY: number, dx: number, dz: number): boolean {
    const dHorizLen = Math.sqrt(dx * dx + dz * dz);
    if (dHorizLen <= 0.01) return true;
    const dxNorm = dx / dHorizLen;
    const dzNorm = dz / dHorizLen;
    const expectedX = Math.sin(rotationY);
    const expectedZ = Math.cos(rotationY);
    const dot = dxNorm * expectedX + dzNorm * expectedZ;
    return dot >= 0.866;  // ~30deg tolerance
  },

  /** Check player stats; log warnings + auto-kick after 3 flags. */
  checkStats(player: Player, roomId: string): void {
    if (player.isBot) return;
    if (player.team === -1) return;  // spectators don't shoot
    const now = Date.now();
    if (now - player.lastCheatLogAt < 30000) return;

    const accuracy = player.shotsFired > 0 ? player.shotsHit / player.shotsFired : 0;
    const hsRatio = player.shotsHit > 0 ? player.headshotsHit / player.shotsHit : 0;
    const flags: string[] = [];
    if (player.shotsFired >= 50) {
      if (accuracy > 0.85) flags.push(`accuracy=${(accuracy * 100).toFixed(0)}%`);
      if (hsRatio > 0.70 && player.headshotsHit >= 15) flags.push(`HS%=${(hsRatio * 100).toFixed(0)}%`);
    }
    if (player.aimSnapCount >= 10) flags.push(`aim_snaps=${player.aimSnapCount}`);
    if (flags.length === 0) return;

    console.warn(`[ANTICHEAT] Room ${roomId} - Player ${player.id} (${player.username}): ${flags.join(', ')} (${player.shotsHit}/${player.shotsFired})`);
    player.lastCheatLogAt = now;
    player.cheatFlagCount++;
    if (player.cheatFlagCount >= 3 && player.ws) {
      console.warn(`[ANTICHEAT] KICKING ${player.username} (${player.id}) - ${player.cheatFlagCount} flags`);
      try {
        player.ws.send(JSON.stringify({ type: 'kicked', reason: 'anti-cheat: suspicious behavior' }), false);
        player.ws.end(1000, 'kicked');
      } catch {}
    }
  },
};
