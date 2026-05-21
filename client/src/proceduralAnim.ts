import { TransformNode, Quaternion } from '@babylonjs/core';

// Find bone node by name in descendants
function findBone(root: TransformNode, name: string): TransformNode | null {
  const all = root.getDescendants(false);
  const node = all.find(n => n.name.includes(name) && !n.name.includes('_end') && !n.name.includes('Ctrl') && !n.name.includes('IK'));
  return node as TransformNode | null;
}

export interface ProceduralAnimState {
  leftUpLeg: TransformNode | null;
  rightUpLeg: TransformNode | null;
  leftLeg: TransformNode | null;
  rightLeg: TransformNode | null;
  leftArm: TransformNode | null;
  rightArm: TransformNode | null;
  spine: TransformNode | null;
  hips: TransformNode | null;
  phase: number;
}

export function setupProceduralAnim(root: TransformNode): ProceduralAnimState {
  return {
    leftUpLeg: findBone(root, 'LeftUpLeg'),
    rightUpLeg: findBone(root, 'RightUpLeg'),
    leftLeg: findBone(root, 'LeftLeg'),
    rightLeg: findBone(root, 'RightLeg'),
    leftArm: findBone(root, 'LeftArm'),
    rightArm: findBone(root, 'RightArm'),
    spine: findBone(root, 'Spine'),
    hips: findBone(root, 'Hips'),
    phase: 0,
  };
}

export function updateProceduralAnim(state: ProceduralAnimState, anim: string, dt: number): void {
  if (anim === 'die') {
    // Fall forward
    if (state.spine) {
      Quaternion.RotationYawPitchRollToRef(0, 1.2, 0, state.spine.rotationQuaternion!);
    }
    return;
  }

  // Speed based on animation
  let speed = 0;
  let amplitude = 0;
  if (anim === 'walk') { speed = 8; amplitude = 0.4; }
  else if (anim === 'sprint') { speed = 14; amplitude = 0.7; }
  else if (anim === 'holding-both-shoot') { speed = 0; amplitude = 0; }
  else { speed = 0; amplitude = 0; } // idle

  // Advance phase
  state.phase += speed * dt;
  const s = Math.sin(state.phase);
  const c = Math.cos(state.phase);

  // Legs swing forward/back (rotation around X axis relative to rest pose)
  if (state.leftUpLeg) {
    const swing = s * amplitude;
    Quaternion.RotationYawPitchRollToRef(0, 0, swing, state.leftUpLeg.rotationQuaternion!);
  }
  if (state.rightUpLeg) {
    const swing = -s * amplitude;
    Quaternion.RotationYawPitchRollToRef(0, 0, swing, state.rightUpLeg.rotationQuaternion!);
  }

  // Knee bend (only when leg is back)
  if (state.leftLeg) {
    const bend = Math.max(0, -s) * amplitude * 0.6;
    Quaternion.RotationYawPitchRollToRef(0, 0, bend, state.leftLeg.rotationQuaternion!);
  }
  if (state.rightLeg) {
    const bend = Math.max(0, s) * amplitude * 0.6;
    Quaternion.RotationYawPitchRollToRef(0, 0, bend, state.rightLeg.rotationQuaternion!);
  }

  // Arms swing opposite to legs
  if (state.leftArm) {
    const swing = -s * amplitude * 0.5;
    Quaternion.RotationYawPitchRollToRef(0, 0, swing, state.leftArm.rotationQuaternion!);
  }
  if (state.rightArm) {
    const swing = s * amplitude * 0.5;
    Quaternion.RotationYawPitchRollToRef(0, 0, swing, state.rightArm.rotationQuaternion!);
  }

  // Slight body bob
  if (state.hips && speed > 0) {
    const bob = Math.abs(c) * 0.01;
    state.hips.position.y += bob;
  }
}
