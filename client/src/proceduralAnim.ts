import { TransformNode, Quaternion, Vector3 } from '@babylonjs/core';

function findBone(root: TransformNode, name: string): TransformNode | null {
  const all = root.getDescendants(false);
  const node = all.find(n => {
    const baseName = n.name.split('_')[0];
    return baseName === name;
  });
  return node as TransformNode | null;
}

export interface ProceduralAnimState {
  leftUpLeg: TransformNode | null;
  rightUpLeg: TransformNode | null;
  leftLeg: TransformNode | null;
  rightLeg: TransformNode | null;
  // Store rest poses
  leftUpLegRest: Quaternion;
  rightUpLegRest: Quaternion;
  leftLegRest: Quaternion;
  rightLegRest: Quaternion;
  phase: number;
}

const TMP = Quaternion.Identity();

export function setupProceduralAnim(root: TransformNode): ProceduralAnimState {
  const leftUpLeg = findBone(root, 'LeftUpLeg');
  const rightUpLeg = findBone(root, 'RightUpLeg');
  const leftLeg = findBone(root, 'LeftLeg');
  const rightLeg = findBone(root, 'RightLeg');

  return {
    leftUpLeg,
    rightUpLeg,
    leftLeg,
    rightLeg,
    leftUpLegRest: leftUpLeg?.rotationQuaternion?.clone() || Quaternion.Identity(),
    rightUpLegRest: rightUpLeg?.rotationQuaternion?.clone() || Quaternion.Identity(),
    leftLegRest: leftLeg?.rotationQuaternion?.clone() || Quaternion.Identity(),
    rightLegRest: rightLeg?.rotationQuaternion?.clone() || Quaternion.Identity(),
    phase: 0,
  };
}

export function updateProceduralAnim(state: ProceduralAnimState, anim: string, dt: number): void {
  // Only animate legs for walk/sprint
  let speed = 0;
  let amplitude = 0;

  if (anim === 'walk') { speed = 8; amplitude = 0.35; }
  else if (anim === 'sprint') { speed = 14; amplitude = 0.55; }
  else if (anim === 'crouch' || anim === 'crouch-walk') {
    // Crouch: bend both knees
    const walkSpeed = anim === 'crouch-walk' ? 6 : 0;
    state.phase += walkSpeed * dt;
    const sw = Math.sin(state.phase);
    const crouchBend = 0.8;

    if (state.leftUpLeg?.rotationQuaternion) {
      const swing = anim === 'crouch-walk' ? sw * 0.2 : 0;
      Quaternion.RotationAxisToRef(Vector3.Right(), crouchBend + swing, TMP);
      state.leftUpLegRest.multiplyToRef(TMP, state.leftUpLeg.rotationQuaternion);
    }
    if (state.rightUpLeg?.rotationQuaternion) {
      const swing = anim === 'crouch-walk' ? -sw * 0.2 : 0;
      Quaternion.RotationAxisToRef(Vector3.Right(), crouchBend + swing, TMP);
      state.rightUpLegRest.multiplyToRef(TMP, state.rightUpLeg.rotationQuaternion);
    }
    if (state.leftLeg?.rotationQuaternion) {
      Quaternion.RotationAxisToRef(Vector3.Right(), -crouchBend * 1.2, TMP);
      state.leftLegRest.multiplyToRef(TMP, state.leftLeg.rotationQuaternion);
    }
    if (state.rightLeg?.rotationQuaternion) {
      Quaternion.RotationAxisToRef(Vector3.Right(), -crouchBend * 1.2, TMP);
      state.rightLegRest.multiplyToRef(TMP, state.rightLeg.rotationQuaternion);
    }
    return;
  }
  else {
    // Reset to rest pose
    if (state.leftUpLeg?.rotationQuaternion) state.leftUpLeg.rotationQuaternion.copyFrom(state.leftUpLegRest);
    if (state.rightUpLeg?.rotationQuaternion) state.rightUpLeg.rotationQuaternion.copyFrom(state.rightUpLegRest);
    if (state.leftLeg?.rotationQuaternion) state.leftLeg.rotationQuaternion.copyFrom(state.leftLegRest);
    if (state.rightLeg?.rotationQuaternion) state.rightLeg.rotationQuaternion.copyFrom(state.rightLegRest);
    return;
  }

  state.phase += speed * dt;
  const s = Math.sin(state.phase);

  // Upper legs: swing forward/back (X rotation)
  if (state.leftUpLeg?.rotationQuaternion) {
    Quaternion.RotationAxisToRef(Vector3.Right(), s * amplitude, TMP);
    state.leftUpLegRest.multiplyToRef(TMP, state.leftUpLeg.rotationQuaternion);
  }
  if (state.rightUpLeg?.rotationQuaternion) {
    Quaternion.RotationAxisToRef(Vector3.Right(), -s * amplitude, TMP);
    state.rightUpLegRest.multiplyToRef(TMP, state.rightUpLeg.rotationQuaternion);
  }

  // Lower legs: bend knee when leg goes back
  if (state.leftLeg?.rotationQuaternion) {
    const bend = Math.max(0, -s) * amplitude * 0.8;
    Quaternion.RotationAxisToRef(Vector3.Right(), bend, TMP);
    state.leftLegRest.multiplyToRef(TMP, state.leftLeg.rotationQuaternion);
  }
  if (state.rightLeg?.rotationQuaternion) {
    const bend = Math.max(0, s) * amplitude * 0.8;
    Quaternion.RotationAxisToRef(Vector3.Right(), bend, TMP);
    state.rightLegRest.multiplyToRef(TMP, state.rightLeg.rotationQuaternion);
  }
}
