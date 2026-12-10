// src/solvers/hipsSolver.ts
import * as THREE from 'three';
import { StandardBone } from '../types/boneMapping';
import { getV, hasBone, inv, makeOrthoBasis } from './mathUtils';

function computeRawHipsBasis(lm: Record<string, [number, number, number]>) {
  const rawCenter = getV(lm, StandardBone.Root);
  const pLHip = getV(lm, StandardBone.LeftUpperLeg, rawCenter);
  const pRHip = getV(lm, StandardBone.RightUpperLeg, rawCenter);

  // 1. 骨盆对称几何中心
  const hipJointCenter = new THREE.Vector3().addVectors(pLHip, pRHip).multiplyScalar(0.5);

  let pPelvis = hasBone(lm, StandardBone.Hips)
    ? getV(lm, StandardBone.Hips)
    : hipJointCenter;
  if (pPelvis.lengthSq() < 1e-4) pPelvis = rawCenter;

  // 2. 躯干垂直向上参考：优先取脊柱中段（UpperChest / Neck），仅少量混合双肩中点，避免甩臂耸肩带歪骨盆
  const pChest = getV(lm, StandardBone.Spine, pPelvis);
  const pUpperChest = getV(lm, StandardBone.Chest, pChest);
  const pNeck = getV(lm, StandardBone.Neck, pUpperChest);
  const pLShoulder = getV(
    lm,
    StandardBone.LeftShoulder,
    getV(lm, StandardBone.LeftUpperArm, pUpperChest)
  );
  const pRShoulder = getV(
    lm,
    StandardBone.RightShoulder,
    getV(lm, StandardBone.RightUpperArm, pUpperChest)
  );
  const shoulderMid = new THREE.Vector3().addVectors(pLShoulder, pRShoulder).multiplyScalar(0.5);

  let torsoAnchor = shoulderMid;
  if (hasBone(lm, StandardBone.Chest) && pUpperChest.distanceTo(hipJointCenter) > 0.35) {
    torsoAnchor = pUpperChest.clone().lerp(shoulderMid, 0.25);
  } else if (hasBone(lm, StandardBone.Neck) && pNeck.distanceTo(hipJointCenter) > 0.35) {
    torsoAnchor = pNeck.clone().lerp(shoulderMid, 0.25);
  }

  // 3. 骨盆侧向向量（右胯 -> 左胯）
  let hipSide = new THREE.Vector3().subVectors(pLHip, pRHip);
  if (hipSide.lengthSq() < 1e-4) {
    hipSide = new THREE.Vector3(1, 0, 0);
  } else {
    hipSide.normalize();
  }

  // 4. 躯干垂直向上向量
  let torsoUp = new THREE.Vector3().subVectors(torsoAnchor, hipJointCenter);
  if (torsoUp.lengthSq() < 1e-4) {
    torsoUp = new THREE.Vector3(0, 1, 0);
  } else {
    torsoUp.normalize();
  }

  // 5. 正交基构建
  let hipForward = new THREE.Vector3().crossVectors(hipSide, torsoUp);
  if (hipForward.lengthSq() < 1e-4) {
    hipForward = new THREE.Vector3(0, 0, 1);
  } else {
    hipForward.normalize();
  }

  const hipUp = new THREE.Vector3().crossVectors(hipForward, hipSide).normalize();
  const hipSideOrtho = new THREE.Vector3().crossVectors(hipUp, hipForward).normalize();
  const hipsWorldQ = makeOrthoBasis(hipSideOrtho, hipUp, hipForward);

  return { hipsWorldQ, hipJointCenter, pPelvis, hipUp, hipForward, hipSideOrtho };
}

export function solveHips(
  lm: Record<string, [number, number, number]>,
  scaleFactor: number,
  ankleBaseY: number,
  restLm?: Record<string, [number, number, number]>
) {
  const raw = computeRawHipsBasis(lm);
  let hipsWorldQ = raw.hipsWorldQ;

  // 扣除模型 Rest Pose 骨盆自带倾角
  if (restLm) {
    const restRaw = computeRawHipsBasis(restLm);
    hipsWorldQ = hipsWorldQ.clone().multiply(inv(restRaw.hipsWorldQ)).normalize();
  }

  const hipSideOrtho = new THREE.Vector3(1, 0, 0).applyQuaternion(hipsWorldQ).normalize();
  const hipUp = new THREE.Vector3(0, 1, 0).applyQuaternion(hipsWorldQ).normalize();
  const hipForward = new THREE.Vector3(0, 0, 1).applyQuaternion(hipsWorldQ).normalize();

  // 6. 全局位移计算
  const hipsY = 0.08 + Math.max(0, raw.pPelvis.y - ankleBaseY) * scaleFactor;
  const hipsPosition = new THREE.Vector3(
    raw.hipJointCenter.x * scaleFactor,
    hipsY,
    raw.hipJointCenter.z * scaleFactor
  );

  return { hipsWorldQ, hipsPosition, hipUp, hipForward, hipSideOrtho };
}
