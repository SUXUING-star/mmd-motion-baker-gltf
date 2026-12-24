// src/utils/handSemantic/armIkSolver.ts
import * as THREE from 'three';
import { HumanoidBoneName } from '../../types/boneMapping';
import { createHumanoidBoneHierarchy } from '../motionExporter';
import type { SmplDirectRotationData } from '../pointCloudBaker';
import { clamp, getLmVec, setLmAliases, shiftHandFingerLandmarks } from './geometry';
import {
    ArmPoseWorld,
    BONE_KEYS,
    MAX_SHOULDER_ASSIST_RAD,
    OrthoBasis,
} from './types';

export interface ArmIkResult {
  pUpperArm: THREE.Vector3;
  pElbow: THREE.Vector3;
  pWrist: THREE.Vector3;
  shoulderMoved: boolean;
  u1: THREE.Vector3;
  u2: THREE.Vector3;
  shoulderAlign?: THREE.Quaternion;
}

export const SMPL_ARM_TRACK_KEYS: HumanoidBoneName[] = [
  'leftShoulder',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightShoulder',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
];

/** 极面保持型 2-Bone Arm IK（基于 Target PMX 真实骨长 + 可选肩部微辅助） */
export function solveTargetArmIkPositions(
  arm: ArmPoseWorld,
  basis: OrthoBasis,
  pRawTarget: THREE.Vector3,
  isLeft: boolean,
  shoulderAssist: number
): ArmIkResult {
  const curUpperVec = new THREE.Vector3().subVectors(arm.pElbow, arm.pUpperArm);
  const curForeVec = new THREE.Vector3().subVectors(arm.pWrist, arm.pElbow);
  const L1 = Math.max(1e-4, curUpperVec.length());
  const L2 = Math.max(1e-4, curForeVec.length());
  const maxReach = (L1 + L2) * 0.996;
  const minReach = Math.abs(L1 - L2) + (L1 + L2) * 0.06;

  const pUpperArmNew = arm.pUpperArm.clone();
  let shoulderMoved = false;
  let shoulderAlign: THREE.Quaternion | undefined;

  const rawDist = pUpperArmNew.distanceTo(pRawTarget);
  if (rawDist > maxReach && shoulderAssist > 1e-4) {
    const excess = rawDist - maxReach;
    const armOff = new THREE.Vector3().subVectors(arm.pUpperArm, arm.pShoulder);
    const toTarget = new THREE.Vector3().subVectors(pRawTarget, arm.pShoulder);
    if (armOff.lengthSq() > 1e-6 && toTarget.lengthSq() > 1e-6) {
      const armOffDir = armOff.clone().normalize();
      const targetDirFromS = toTarget.clone().normalize();
      const fullAngle = Math.acos(clamp(armOffDir.dot(targetDirFromS), -1, 1));
      const ratio = clamp(excess / Math.max(armOff.length() * 0.6, 1e-4), 0, 1);
      const applyAngle = Math.min(fullAngle * ratio * 0.85, MAX_SHOULDER_ASSIST_RAD * clamp(shoulderAssist, 0, 1));
      if (applyAngle > 1e-4 && fullAngle > 1e-4) {
        const axis = new THREE.Vector3().crossVectors(armOffDir, targetDirFromS);
        if (axis.lengthSq() > 1e-8) {
          axis.normalize();
          shoulderAlign = new THREE.Quaternion().setFromAxisAngle(axis, applyAngle);
          pUpperArmNew.copy(arm.pShoulder).add(armOff.applyQuaternion(shoulderAlign));
          shoulderMoved = true;
        }
      }
    }
  }

  const curRootToWrist = new THREE.Vector3().subVectors(arm.pWrist, arm.pUpperArm);
  const dCur = Math.max(1e-5, curRootToWrist.length());
  const curRootDir = curRootToWrist.clone().multiplyScalar(1 / dCur);

  const targetVec = new THREE.Vector3().subVectors(pRawTarget, pUpperArmNew);
  const dRaw = targetVec.length();
  const dTarget = clamp(dRaw, minReach, maxReach);
  const targetDir = dRaw > 1e-6 ? targetVec.clone().multiplyScalar(1 / dRaw) : curRootDir.clone();

  let poleVec = curUpperVec.clone().addScaledVector(curRootDir, -curUpperVec.dot(curRootDir));
  if (poleVec.lengthSq() < 1e-6) {
    poleVec = basis.side
      .clone()
      .multiplyScalar(isLeft ? 0.3 : -0.3)
      .addScaledVector(basis.up, -0.7)
      .addScaledVector(basis.fwd, -0.6);
    poleVec.addScaledVector(curRootDir, -poleVec.dot(curRootDir));
  }
  poleVec.normalize();

  const qAlign = new THREE.Quaternion().setFromUnitVectors(curRootDir, targetDir);
  const rotatedPole = poleVec.clone().applyQuaternion(qAlign);
  rotatedPole.addScaledVector(targetDir, -rotatedPole.dot(targetDir));
  if (rotatedPole.lengthSq() < 1e-8) {
    rotatedPole.copy(basis.up).negate().addScaledVector(targetDir, basis.up.dot(targetDir));
  }
  rotatedPole.normalize();

  const cosAlpha = clamp((L1 * L1 + dTarget * dTarget - L2 * L2) / (2 * L1 * dTarget), -1, 1);
  const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));
  const newUpperDir = targetDir
    .clone()
    .multiplyScalar(cosAlpha)
    .addScaledVector(rotatedPole, sinAlpha)
    .normalize();

  const pElbow = pUpperArmNew.clone().addScaledVector(newUpperDir, L1);
  const pWrist = pUpperArmNew.clone().addScaledVector(targetDir, dTarget);
  const u2 = new THREE.Vector3().subVectors(pWrist, pElbow);
  if (u2.lengthSq() > 1e-10) u2.normalize();
  else u2.copy(newUpperDir);

  return {
    pUpperArm: pUpperArmNew,
    pElbow,
    pWrist,
    shoulderMoved,
    u1: newUpperDir,
    u2,
    shoulderAlign,
  };
}

export function applyVmdArmFix(
  srcLm: Record<string, [number, number, number]>,
  dstLm: Record<string, [number, number, number]>,
  ikL: ArmIkResult,
  ikR: ArmIkResult
): void {
  const oldLH = new THREE.Vector3();
  const oldRH = new THREE.Vector3();
  if (getLmVec(srcLm, BONE_KEYS.leftHand, oldLH)) {
    shiftHandFingerLandmarks(dstLm, true, new THREE.Vector3().subVectors(ikL.pWrist, oldLH));
  }
  if (getLmVec(srcLm, BONE_KEYS.rightHand, oldRH)) {
    shiftHandFingerLandmarks(dstLm, false, new THREE.Vector3().subVectors(ikR.pWrist, oldRH));
  }

  if (ikL.shoulderMoved) setLmAliases(dstLm, BONE_KEYS.leftUpperArm, ikL.pUpperArm);
  setLmAliases(dstLm, BONE_KEYS.leftLowerArm, ikL.pElbow);
  setLmAliases(dstLm, BONE_KEYS.leftHand, ikL.pWrist);

  if (ikR.shoulderMoved) setLmAliases(dstLm, BONE_KEYS.rightUpperArm, ikR.pUpperArm);
  setLmAliases(dstLm, BONE_KEYS.rightLowerArm, ikR.pElbow);
  setLmAliases(dstLm, BONE_KEYS.rightHand, ikR.pWrist);
}

/** 非 VMD 模式：锚定源肩窝（不瞬移 leftUpperArm 破坏锁骨），将 Target IK 方向投影回源骨链 */
export function applyRetargetedArmFix(
  srcLm: Record<string, [number, number, number]>,
  dstLm: Record<string, [number, number, number]>,
  ik: ArmIkResult,
  isLeft: boolean
): void {
  const keysU = isLeft ? BONE_KEYS.leftUpperArm : BONE_KEYS.rightUpperArm;
  const keysE = isLeft ? BONE_KEYS.leftLowerArm : BONE_KEYS.rightLowerArm;
  const keysH = isLeft ? BONE_KEYS.leftHand : BONE_KEYS.rightHand;
  const keysS = isLeft ? BONE_KEYS.leftShoulder : BONE_KEYS.rightShoulder;

  const rawU = new THREE.Vector3();
  const rawE = new THREE.Vector3();
  const rawH = new THREE.Vector3();
  const rawS = new THREE.Vector3();
  if (!getLmVec(srcLm, keysU, rawU) || !getLmVec(srcLm, keysE, rawE) || !getLmVec(srcLm, keysH, rawH)) {
    return;
  }

  const l1Src = Math.max(1e-4, rawU.distanceTo(rawE));
  const l2Src = Math.max(1e-4, rawE.distanceTo(rawH));
  const newU = rawU.clone();
  if (ik.shoulderAlign && getLmVec(srcLm, keysS, rawS)) {
    newU.copy(rawS).add(new THREE.Vector3().subVectors(rawU, rawS).applyQuaternion(ik.shoulderAlign));
    setLmAliases(dstLm, keysU, newU);
  }
  const newE = newU.clone().addScaledVector(ik.u1, l1Src);
  const newH = newE.clone().addScaledVector(ik.u2, l2Src);
  shiftHandFingerLandmarks(dstLm, isLeft, new THREE.Vector3().subVectors(newH, rawH));
  setLmAliases(dstLm, keysE, newE);
  setLmAliases(dstLm, keysH, newH);
}

export function cloneSmplDirectForArmFix(
  src: SmplDirectRotationData | undefined,
  frameCount: number
): { data: SmplDirectRotationData; bones: Record<HumanoidBoneName, THREE.Bone> } | null {
  if (!src || src.hipsPositions.length !== frameCount * 3) return null;
  const clonedQuats: Record<HumanoidBoneName, number[]> = { ...src.quats };
  for (const k of SMPL_ARM_TRACK_KEYS) {
    if (clonedQuats[k]) clonedQuats[k] = [...clonedQuats[k]];
  }
  return {
    data: { hipsPositions: src.hipsPositions, quats: clonedQuats },
    bones: createHumanoidBoneHierarchy(),
  };
}

function readQuatAt(arr: number[] | undefined, frameIdx: number, out: THREE.Quaternion): THREE.Quaternion {
  if (!arr || frameIdx * 4 + 3 >= arr.length) return out.set(0, 0, 0, 1);
  const i4 = frameIdx * 4;
  return out.set(arr[i4], arr[i4 + 1], arr[i4 + 2], arr[i4 + 3]).normalize();
}

function writeQuatAt(arr: number[], frameIdx: number, q: THREE.Quaternion): void {
  const i4 = frameIdx * 4;
  if (i4 + 3 >= arr.length) return;
  arr[i4] = q.x;
  arr[i4 + 1] = q.y;
  arr[i4 + 2] = q.z;
  arr[i4 + 3] = q.w;
}

/** 将 IK 修正后的左右臂方向同步写回 smplDirectRotations（保留掌心朝向与全部 30 根手指局部动画） */
export function syncSmplDirectArmFrame(
  bones: Record<HumanoidBoneName, THREE.Bone>,
  quats: Record<HumanoidBoneName, number[]>,
  hipsPos: number[],
  frameIdx: number,
  ikL: ArmIkResult,
  ikR: ArmIkResult
): void {
  const qTmp = new THREE.Quaternion();
  const i3 = frameIdx * 3;
  bones.hips.position.set(hipsPos[i3] ?? 0, hipsPos[i3 + 1] ?? 0.92, hipsPos[i3 + 2] ?? 0);

  const chain: HumanoidBoneName[] = [
    'hips', 'spine', 'chest', 'upperChest',
    'leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand',
    'rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand',
  ];
  for (const b of chain) {
    bones[b].quaternion.copy(readQuatAt(quats[b], frameIdx, qTmp));
  }
  bones.hips.updateMatrixWorld(true);

  const qUpperChestW = new THREE.Quaternion();
  bones.upperChest.getWorldQuaternion(qUpperChestW);

  const applySide = (isLeft: boolean, ik: ArmIkResult) => {
    const shName: HumanoidBoneName = isLeft ? 'leftShoulder' : 'rightShoulder';
    const upName: HumanoidBoneName = isLeft ? 'leftUpperArm' : 'rightUpperArm';
    const loName: HumanoidBoneName = isLeft ? 'leftLowerArm' : 'rightLowerArm';
    const hdName: HumanoidBoneName = isLeft ? 'leftHand' : 'rightHand';

    const qShW = new THREE.Quaternion();
    const qUpW = new THREE.Quaternion();
    const qLoW = new THREE.Quaternion();
    const qHdW = new THREE.Quaternion();
    bones[shName].getWorldQuaternion(qShW);
    bones[upName].getWorldQuaternion(qUpW);
    bones[loName].getWorldQuaternion(qLoW);
    bones[hdName].getWorldQuaternion(qHdW);

    const restDir = new THREE.Vector3(isLeft ? 1 : -1, 0, 0);
    const oldUpDir = restDir.clone().applyQuaternion(qUpW).normalize();
    const oldLoDir = restDir.clone().applyQuaternion(qLoW).normalize();

    const qShWNew = ik.shoulderAlign ? ik.shoulderAlign.clone().multiply(qShW).normalize() : qShW.clone();
    const qUpWNew = new THREE.Quaternion().setFromUnitVectors(oldUpDir, ik.u1).multiply(qUpW).normalize();
    const qLoWNew = new THREE.Quaternion().setFromUnitVectors(oldLoDir, ik.u2).multiply(qLoW).normalize();

    writeQuatAt(quats[shName], frameIdx, qUpperChestW.clone().invert().multiply(qShWNew).normalize());
    writeQuatAt(quats[upName], frameIdx, qShWNew.clone().invert().multiply(qUpWNew).normalize());
    writeQuatAt(quats[loName], frameIdx, qUpWNew.clone().invert().multiply(qLoWNew).normalize());
    writeQuatAt(quats[hdName], frameIdx, qLoWNew.clone().invert().multiply(qHdW).normalize());
  };

  applySide(true, ikL);
  applySide(false, ikR);
}
