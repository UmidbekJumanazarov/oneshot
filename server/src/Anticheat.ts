import type { Player } from './types.js';

/** Heuristic anti-cheat. Flags suspicious accuracy/headshot/aim-snap patterns,
 *  auto-kicks after N flags. Logs warnings to console (no DB persistence yet). */
export const Anticheat = {
  /** Detect aim-snap (impossible angular velocity) on input rotation update.
   *
   *  Threshold calibration:
   *  - Normal mouse at 800 DPI, 180° flick in 100ms  ≈ 31 rad/s  → OK
   *  - Normal mouse at 1600 DPI, 180° flick in 50ms  ≈ 63 rad/s  → borderline
   *  - Aimbot instant snap (0–1 tick ≈ 25ms)         ≈ 125+ rad/s → suspicious
   *  We use 80 rad/s as the threshold to avoid false-positives on high-DPI mice.
   */
  checkAimSnap(player: Player, newRotationY: number, now: number): void {
    if (player.lastRotationAt > 0) {
      const dt = (now - player.lastRotationAt) / 1000;
      if (dt > 0 && dt < 0.5) {
        let dy = newRotationY - player.lastRotationY;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        const angularSpeed = Math.abs(dy) / dt;
        if (angularSpeed > 80) {  // 80 rad/sec — well above any human flick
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

  /** Check player stats; log warnings + auto-kick after 5 flags.
   *
   *  Threshold notes:
   *  - accuracy > 95%: requires 100+ shots (close-quarters maps make 85% trivially reachable)
   *  - HS ratio > 90% with 25+ headshots: humanly impossible at scale
   *  - aim_snaps >= 30: sustained aimbot snapping, not occasional flicks
   *  - Kick only after 5 flags (≥ 2.5 min of sustained suspicious play at 30s intervals)
   */
  checkStats(player: Player, roomId: string): void {
    if (player.isBot) return;
    if (player.team === -1) return;  // spectators don't shoot
    const now = Date.now();
    if (now - player.lastCheatLogAt < 30000) return;

    const accuracy = player.shotsFired > 0 ? player.shotsHit / player.shotsFired : 0;
    const hsRatio = player.shotsHit > 0 ? player.headshotsHit / player.shotsHit : 0;
    const flags: string[] = [];
    if (player.shotsFired >= 100) {
      if (accuracy > 0.95) flags.push(`accuracy=${(accuracy * 100).toFixed(0)}%`);
      if (hsRatio > 0.90 && player.headshotsHit >= 25) flags.push(`HS%=${(hsRatio * 100).toFixed(0)}%`);
    }
    if (player.aimSnapCount >= 30) flags.push(`aim_snaps=${player.aimSnapCount}`);
    if (flags.length === 0) return;

    console.warn(`[ANTICHEAT] Room ${roomId} - Player ${player.id} (${player.username}): ${flags.join(', ')} (${player.shotsHit}/${player.shotsFired})`);
    player.lastCheatLogAt = now;
    player.cheatFlagCount++;
    if (player.cheatFlagCount >= 5 && player.ws) {
      console.warn(`[ANTICHEAT] KICKING ${player.username} (${player.id}) - ${player.cheatFlagCount} flags`);
      try {
        player.ws.send(JSON.stringify({ type: 'kicked', reason: 'anti-cheat: suspicious behavior' }), false);
        player.ws.end(1000, 'kicked');
      } catch {}
    }
  },
};
