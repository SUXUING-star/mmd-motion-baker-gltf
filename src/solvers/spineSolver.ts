// src/solvers/spineSolver.ts
import * as THREE from 'three';
import { StandardBone } from '../types/boneMapping';
import { clamp, getV, hasBone, inv, makeOrthoBasis, mul } from './mathUtils';

function computeFaceBasis(
  lm: Record<string, [number, number, number]>
): THREE.Quaternion | null {
  if (
    !hasBone(lm, StandardBone.Head) ||
    !hasBone(lm, StandardBone.LeftEye) ||
    !hasBone(lm, StandardBone.RightEye)
  ) {
    return null;
  }

  const pHead = getV(lm, StandardBone.Head);
  const pLEye = getV(lm, StandardBone.LeftEye);
  const pREye = getV(lm, StandardBone.RightEye);

  const headSide = new THREE.Vector3().subVectors(pLEye, pREye);
  if (headSide.lengthSq() < 1e-6) return null;
  headSide.normalize();

  const eyeMid = new THREE.Vector3().addVectors(pLEye, pREye).multiplyScalar(0.5);
  const toFace = new THREE.Vector3().subVectors(eyeMid, pHead);
  if (toFace.lengthSq() < 1e-6) return null;
  toFace.normalize();

  const headUp = new THREE.Vector3().crossVectors(toFace, headSide);
  if (headUp.lengthSq() < 1e-6) return null;
  headUp.normalize();

  const headForward = new THREE.Vector3().crossVectors(headSide, headUp).normalize();
  return makeOrthoBasis(headSide, headUp, headForward);
}

function buildTorsoBasis(
  upVec: THREE.Vector3,
  sideRef: THREE.Vector3,
  forwardFallback: THREE.Vector3
): THREE.Quaternion {
  const up = upVec.lengthSq() < 1e-4 ? new THREE.Vector3(0, 1, 0) : upVec.clone().normalize();
  // sideRef(右->左, +X) × up(+Y) 本身已确定解剖前向 +Z；
  // 不可用 forward.dot(hipForward) < 0 强制反向，否则上身扭转 >90° 或大角度俯仰时会触发 180° 僵尸翻转
  let forward = new THREE.Vector3().crossVectors(sideRef, up);
  if (forward.lengthSq() < 1e-4) {
    forward = forwardFallback.clone();
  } else {
    forward.normalize();
  }
  const side = new THREE.Vector3().crossVectors(up, forward).normalize();
  return makeOrthoBasis(side, up, forward);
}

function computeRawTorsoBases(
  lm: Record<string, [number, number, number]>,
  hipSideRef: THREE.Vector3,
  hipForwardFallback: THREE.Vector3
) {
  const rawCenter = getV(lm, StandardBone.Root);
  const pLHip = getV(lm, StandardBone.LeftUpperLeg, rawCenter);
  const pRHip = getV(lm, StandardBone.RightUpperLeg, rawCenter);
  const hipJointCenter = new THREE.Vector3().addVectors(pLHip, pRHip).multiplyScalar(0.5);

  const pChest = getV(lm, StandardBone.Spine, hipJointCenter);
  const pUpperChest = getV(lm, StandardBone.Chest, pChest);
  const pNeck = getV(lm, StandardBone.Neck, pUpperChest);

  let chestSideRef = hipSideRef.clone();
  if (hasBone(lm, StandardBone.LeftShoulder) && hasBone(lm, StandardBone.RightShoulder)) {
    const shDiff = new THREE.Vector3().subVectors(
      getV(lm, StandardBone.LeftShoulder),
      getV(lm, StandardBone.RightShoulder)
    );
    if (shDiff.lengthSq() > 1e-4) {
      chestSideRef = shDiff.normalize();
    }
  } else if (hasBone(lm, StandardBone.LeftUpperArm) && hasBone(lm, StandardBone.RightUpperArm)) {
    // 缺失锁骨时仅轻度参考大臂连线，防止甩臂直接带偏整个胸腔
    const armDiff = new THREE.Vector3().subVectors(
      getV(lm, StandardBone.LeftUpperArm),
      getV(lm, StandardBone.RightUpperArm)
    );
    if (armDiff.lengthSq() > 1e-4) {
      chestSideRef = hipSideRef.clone().lerp(armDiff.normalize(), 0.25).normalize();
    }
  }

  let lowerUp: THREE.Vector3;
  if (hasBone(lm, StandardBone.Chest) && pUpperChest.distanceTo(hipJointCenter) > 0.35) {
    lowerUp = new THREE.Vector3().subVectors(pUpperChest, hipJointCenter);
  } else if (hasBone(lm, StandardBone.Neck) && pNeck.distanceTo(hipJointCenter) > 0.35) {
    lowerUp = new THREE.Vector3().subVectors(pNeck, hipJointCenter);
  } else {
    lowerUp = new THREE.Vector3().subVectors(pChest, hipJointCenter);
  }

  const lowerSideRef = hipSideRef.clone().lerp(chestSideRef, 0.35).normalize();
  const lowerSpineWorldQ = buildTorsoBasis(
    lowerUp.lengthSq() > 1e-4 ? lowerUp : new THREE.Vector3().subVectors(pNeck, hipJointCenter),
    lowerSideRef,
    hipForwardFallback
  );

  let upperUp = new THREE.Vector3().subVectors(pNeck, pChest);
  if (upperUp.lengthSq() < 0.12) {
    upperUp = new THREE.Vector3().subVectors(pNeck, hipJointCenter);
  }
  const upperChestWorldQ = buildTorsoBasis(upperUp, chestSideRef, hipForwardFallback);

  return { lowerSpineWorldQ, upperChestWorldQ };
}

function computeFallbackHeadBasis(
  lm: Record<string, [number, number, number]>,
  spineSide: THREE.Vector3,
  spineUp: THREE.Vector3,
  spineForward: THREE.Vector3
): THREE.Quaternion {
  const pUpperChest = getV(lm, StandardBone.Chest, getV(lm, StandardBone.Spine));
  const pNeck = getV(lm, StandardBone.Neck, pUpperChest);
  const pHead = getV(lm, StandardBone.Head, pNeck);

  let headUp = new THREE.Vector3().subVectors(pHead, pNeck);
  if (headUp.lengthSq() < 1e-4) {
    headUp = spineUp.clone();
  } else {
    headUp.normalize();
  }

  // 同理不做 dot<0 反转，避免大仰俯角时头部反向折断
  let headForward = new THREE.Vector3().crossVectors(spineSide, headUp);
  if (headForward.lengthSq() < 1e-4) {
    headForward = spineForward.clone();
  } else {
    headForward.normalize();
  }

  const headSide = new THREE.Vector3().crossVectors(headUp, headForward).normalize();
  return makeOrthoBasis(headSide, headUp, headForward);
}

function softClampQuatAngle(
  q: THREE.Quaternion,
  softStart: number,
  softMax: number
): THREE.Quaternion {
  const nq = q.clone().normalize();
  if (nq.w < 0) nq.set(-nq.x, -nq.y, -nq.z, -nq.w);

  const half = Math.acos(clamp(nq.w, 0, 1));
  const angle = 2 * half;
  if (angle <= softStart || half < 1e-5) return nq;

  const range = softMax - softStart;
  const clampedAngle = softStart + range * Math.tanh((angle - softStart) / range);
  const scale = Math.sin(clampedAngle * 0.5) / Math.sin(half);
  return new THREE.Quaternion(
    nq.x * scale,
    nq.y * scale,
    nq.z * scale,
    Math.cos(clampedAngle * 0.5)
  ).normalize();
}

export function solveSpine(
  lm: Record<string, [number, number, number]>,
  hipsWorldQ: THREE.Quaternion,
  hipForward: THREE.Vector3,
  restLm?: Record<string, [number, number, number]>
) {
  const hipSide = new THREE.Vector3(1, 0, 0).applyQuaternion(hipsWorldQ).normalize();
  const rawTorso = computeRawTorsoBases(lm, hipSide, hipForward);

  let lowerSpineWorldQ = rawTorso.lowerSpineWorldQ;
  let upperChestWorldQ = rawTorso.upperChestWorldQ;

  // 统一扣除 Rest Pose 下段脊柱与上胸腔的初始生理倾角，与头部分支对齐
  let restTorso: ReturnType<typeof computeRawTorsoBases> | null = null;
  if (restLm) {
    const restRoot = getV(restLm, StandardBone.Root);
    const restLHip = getV(restLm, StandardBone.LeftUpperLeg, restRoot);
    const restRHip = getV(restLm, StandardBone.RightUpperLeg, restRoot);
    let restHipSide = new THREE.Vector3().subVectors(restLHip, restRHip);
    if (restHipSide.lengthSq() < 1e-4) restHipSide.set(1, 0, 0);
    else restHipSide.normalize();

    restTorso = computeRawTorsoBases(restLm, restHipSide, new THREE.Vector3(0, 0, 1));
    lowerSpineWorldQ = lowerSpineWorldQ
      .clone()
      .multiply(inv(restTorso.lowerSpineWorldQ))
      .normalize();
    upperChestWorldQ = upperChestWorldQ
      .clone()
      .multiply(inv(restTorso.upperChestWorldQ))
      .normalize();
  }

  const spineUp = new THREE.Vector3(0, 1, 0).applyQuaternion(upperChestWorldQ).normalize();
  const spineForward = new THREE.Vector3(0, 0, 1).applyQuaternion(upperChestWorldQ).normalize();
  const spineSide = new THREE.Vector3(1, 0, 0).applyQuaternion(upperChestWorldQ).normalize();

  // 4. 头颈基底：优先用双目+头骨精准定面部朝向并扣除 Rest Pose 偏角；无眼骨时同步扣除 Rest Pose
  let headWorldQ = computeFaceBasis(lm);
  if (headWorldQ) {
    const restHeadQ = restLm ? computeFaceBasis(restLm) : null;
    if (restHeadQ) {
      headWorldQ = headWorldQ.clone().multiply(inv(restHeadQ)).normalize();
    }
  } else {
    headWorldQ = computeFallbackHeadBasis(lm, spineSide, spineUp, spineForward);
    if (restLm && restTorso) {
      const restSpineUp = new THREE.Vector3(0, 1, 0)
        .applyQuaternion(restTorso.upperChestWorldQ)
        .normalize();
      const restSpineForward = new THREE.Vector3(0, 0, 1)
        .applyQuaternion(restTorso.upperChestWorldQ)
        .normalize();
      const restSpineSide = new THREE.Vector3(1, 0, 0)
        .applyQuaternion(restTorso.upperChestWorldQ)
        .normalize();
      const restFallbackHeadQ = computeFallbackHeadBasis(
        restLm,
        restSpineSide,
        restSpineUp,
        restSpineForward
      );
      headWorldQ = headWorldQ.clone().multiply(inv(restFallbackHeadQ)).normalize();
    }
  }

  const hInv = inv(hipsWorldQ);
  const lowerInv = inv(lowerSpineWorldQ);
  const upperInv = inv(upperChestWorldQ);
  const identityQ = new THREE.Quaternion(0, 0, 0, 1);

  // 分段分配：spine -> lowerSpine, chest & upperChest 平分下段到上段的增量
  const spineLocal = mul(hInv, lowerSpineWorldQ);
  const midTotalLocal = mul(lowerInv, upperChestWorldQ);
  const chestLocal = identityQ.clone().slerp(midTotalLocal, 0.5).normalize();
  const upperChestLocal = mul(inv(chestLocal), midTotalLocal);

  // 将头部总旋转自然分配给 neck (35%) 与 head (65%)，并对极端异常角度做软限位
  const totalHeadLocal = softClampQuatAngle(mul(upperInv, headWorldQ), 1.45, 1.85);
  const neckLocal = identityQ.clone().slerp(totalHeadLocal, 0.35).normalize();
  const headLocal = mul(inv(neckLocal), totalHeadLocal);

  return {
    spineWorldQ: upperChestWorldQ,
    spineUp,
    localRotations: {
      spine: spineLocal,
      chest: chestLocal,
      upperChest: upperChestLocal,
      neck: neckLocal,
      head: headLocal,
    },
  };
}
