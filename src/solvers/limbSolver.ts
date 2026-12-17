// src/solvers/limbSolver.ts
import * as THREE from 'three';
import { StandardBone, StandardBoneKey } from '../types/boneMapping';
import { LandmarkCache, toLandmarkCache } from './landmarkCache';
import { clamp, inv, makeOrthoBasis, mul } from './mathUtils';

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function projectPerp(v: THREE.Vector3, axisUnit: THREE.Vector3): THREE.Vector3 {
  return v.clone().sub(axisUnit.clone().multiplyScalar(v.dot(axisUnit)));
}

function signedAngleAroundAxis(
  vFrom: THREE.Vector3,
  vTo: THREE.Vector3,
  axisUnit: THREE.Vector3
): number {
  const cosA = clamp(vFrom.dot(vTo), -1, 1);
  const sinA = new THREE.Vector3().crossVectors(vFrom, vTo).dot(axisUnit);
  return Math.atan2(sinA, cosA);
}

/**
 * 无极点万向锁解剖学手臂解算器。
 */
function solveAnatomicalLimb(
  P1: THREE.Vector3,
  P2: THREE.Vector3,
  P3: THREE.Vector3,
  isLeft: boolean,
  chestWorldQ: THREE.Quaternion,
  handWorldQ?: THREE.Quaternion | null
) {
  const dUpper = new THREE.Vector3().subVectors(P2, P1);
  if (dUpper.lengthSq() < 1e-6) dUpper.set(isLeft ? 1 : -1, 0, 0);
  else dUpper.normalize();

  const dLower = new THREE.Vector3().subVectors(P3, P2);
  if (dLower.lengthSq() < 1e-6) dLower.copy(dUpper);
  else dLower.normalize();

  const chestSide = new THREE.Vector3(1, 0, 0).applyQuaternion(chestWorldQ).normalize();
  const chestUp = new THREE.Vector3(0, 1, 0).applyQuaternion(chestWorldQ).normalize();
  const tPoseDir = isLeft ? chestSide : chestSide.clone().negate();

  let swingQ: THREE.Quaternion;
  if (tPoseDir.dot(dUpper) < -0.999) {
    swingQ = new THREE.Quaternion().setFromAxisAngle(chestUp, Math.PI);
  } else {
    swingQ = new THREE.Quaternion().setFromUnitVectors(tPoseDir, dUpper);
  }

  let straightY = projectPerp(chestUp.clone().applyQuaternion(swingQ), dUpper);
  if (straightY.lengthSq() < 1e-6) {
    const chestFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(chestWorldQ).normalize();
    straightY = projectPerp(chestFwd, dUpper);
  }
  straightY.normalize();

  const handUpWorld = handWorldQ
    ? new THREE.Vector3(0, 1, 0).applyQuaternion(handWorldQ).normalize()
    : null;
  if (handUpWorld) {
    const handProjOnUpper = projectPerp(handUpWorld, dUpper);
    if (handProjOnUpper.lengthSq() > 1e-4) {
      handProjOnUpper.normalize();
      if (handProjOnUpper.dot(straightY) > -0.25) {
        const ang = signedAngleAroundAxis(straightY, handProjOnUpper, dUpper);
        straightY.applyAxisAngle(dUpper, ang * 0.3).normalize();
      }
    }
  }

  const bendCross = isLeft
    ? new THREE.Vector3().crossVectors(dLower, dUpper)
    : new THREE.Vector3().crossVectors(dUpper, dLower);
  const bendLen = bendCross.length();
  const bendWeight = smoothstep(0.05, 0.22, bendLen);

  let upperY = straightY.clone();
  if (bendWeight > 1e-4 && bendLen > 1e-4) {
    const elbowY = bendCross.clone().divideScalar(bendLen);
    const angToElbow = signedAngleAroundAxis(upperY, elbowY, dUpper);
    upperY.applyAxisAngle(dUpper, angToElbow * bendWeight).normalize();
  }

  const upperX = isLeft ? dUpper.clone() : dUpper.clone().negate();
  upperY = projectPerp(upperY, upperX).normalize();
  const upperZ = new THREE.Vector3().crossVectors(upperX, upperY).normalize();
  const upperWorldQ = makeOrthoBasis(upperX, upperY, upperZ);

  const lowerX = isLeft ? dLower.clone() : dLower.clone().negate();
  let lowerY = projectPerp(upperY, lowerX);
  if (lowerY.lengthSq() < 1e-5) {
    lowerY = projectPerp(upperZ, lowerX);
  }
  if (lowerY.lengthSq() < 1e-5) {
    lowerY = projectPerp(straightY, lowerX);
  }
  lowerY.normalize();

  if (handUpWorld) {
    const handProjOnLower = projectPerp(handUpWorld, lowerX);
    if (handProjOnLower.lengthSq() > 1e-4) {
      handProjOnLower.normalize();
      const rawPronation = signedAngleAroundAxis(lowerY, handProjOnLower, lowerX);
      const maxPronation = 2.35;
      const clampedPronation = maxPronation * Math.tanh((rawPronation * 0.9) / maxPronation);
      lowerY.applyAxisAngle(lowerX, clampedPronation).normalize();
    }
  }

  const lowerZ = new THREE.Vector3().crossVectors(lowerX, lowerY).normalize();
  const lowerWorldQ = makeOrthoBasis(lowerX, lowerY, lowerZ);

  return { upperWorldQ, lowerWorldQ };
}

/**
 * 求解锁骨局部旋转。
 */
function solveShoulderLocal(
  pShoulder: THREE.Vector3,
  pUpperArm: THREE.Vector3,
  chestWorldQ: THREE.Quaternion,
  isLeft: boolean,
  restCache?: LandmarkCache | null
): THREE.Quaternion {
  const curDirWorld = new THREE.Vector3().subVectors(pUpperArm, pShoulder);
  if (curDirWorld.lengthSq() < 1e-6) {
    return new THREE.Quaternion(0, 0, 0, 1);
  }
  curDirWorld.normalize();

  const chestInv = inv(chestWorldQ);
  const curDirLocal = curDirWorld.clone().applyQuaternion(chestInv).normalize();

  let restDirLocal = new THREE.Vector3(isLeft ? 1 : -1, 0, 0);
  const shoulderKey = isLeft ? StandardBone.LeftShoulder : StandardBone.RightShoulder;
  const armKey = isLeft ? StandardBone.LeftUpperArm : StandardBone.RightUpperArm;
  if (restCache && restCache.has(shoulderKey) && restCache.has(armKey)) {
    const rDiff = restCache.diff(shoulderKey, armKey);
    if (rDiff.lengthSq() > 1e-6) {
      restDirLocal = rDiff.normalize();
    }
  }

  const deltaQ = new THREE.Quaternion().setFromUnitVectors(restDirLocal, curDirLocal);
  if (deltaQ.w < 0) deltaQ.set(-deltaQ.x, -deltaQ.y, -deltaQ.z, -deltaQ.w);

  const angle = 2 * Math.acos(clamp(deltaQ.w, 0, 1));
  if (angle < 1e-5) {
    return new THREE.Quaternion(0, 0, 0, 1);
  }
  const maxClavicleAngle = 0.44;
  const targetAngle = maxClavicleAngle * Math.tanh((angle * 0.65) / maxClavicleAngle);
  return new THREE.Quaternion(0, 0, 0, 1).slerp(deltaQ, targetAngle / angle).normalize();
}

function computeFootBasis(
  pKnee: THREE.Vector3,
  pAnkle: THREE.Vector3,
  pToes: THREE.Vector3,
  legSide: THREE.Vector3
): THREE.Quaternion | null {
  const dFoot = new THREE.Vector3().subVectors(pToes, pAnkle);
  if (dFoot.lengthSq() < 1e-6) return null;
  dFoot.normalize();

  let footSide = legSide.clone().sub(dFoot.clone().multiplyScalar(legSide.dot(dFoot)));
  if (footSide.lengthSq() < 1e-4) {
    const shinUp = new THREE.Vector3().subVectors(pKnee, pAnkle);
    if (shinUp.lengthSq() < 1e-6) {
      shinUp.set(0, 1, 0);
    } else {
      shinUp.normalize();
    }
    footSide = new THREE.Vector3().crossVectors(shinUp, dFoot);
    if (footSide.dot(legSide) < 0) {
      footSide.negate();
    }
  }
  if (footSide.lengthSq() < 1e-5) return null;
  footSide.normalize();

  const footUp = new THREE.Vector3().crossVectors(dFoot, footSide).normalize();
  footSide = new THREE.Vector3().crossVectors(footUp, dFoot).normalize();
  return makeOrthoBasis(footSide, footUp, dFoot);
}

/**
 * 求解单侧下肢与足部。
 */
function solveLegAndFoot(
  cache: LandmarkCache,
  hipKey: StandardBoneKey,
  kneeKey: StandardBoneKey,
  ankleKey: StandardBoneKey,
  toesKey: StandardBoneKey,
  hipSideOrtho: THREE.Vector3,
  restCache?: LandmarkCache | null
) {
  const pHip = cache.get(hipKey);
  const pKnee = cache.get(kneeKey);
  const pAnkle = cache.get(ankleKey);

  const dUpper = new THREE.Vector3().subVectors(pKnee, pHip);
  if (dUpper.lengthSq() < 1e-6) dUpper.set(0, -1, 0);
  else dUpper.normalize();

  const dLower = new THREE.Vector3().subVectors(pAnkle, pKnee);
  if (dLower.lengthSq() < 1e-6) dLower.set(0, -1, 0);
  else dLower.normalize();

  const bendCross = new THREE.Vector3().crossVectors(dUpper, dLower);
  const bendLen = bendCross.length();
  const bendWeight = clamp((bendLen - 0.03) / 0.12, 0, 1);

  let legSide = hipSideOrtho.clone();
  if (bendLen > 1e-4) {
    const bendSide = bendCross.clone().divideScalar(bendLen);
    if (bendSide.dot(hipSideOrtho) >= -0.45) {
      legSide.lerp(bendSide, bendWeight).normalize();
    }
  }

  const upperY = dUpper.clone().negate();
  let upperX = new THREE.Vector3().subVectors(
    legSide,
    upperY.clone().multiplyScalar(legSide.dot(upperY))
  );
  if (upperX.lengthSq() < 1e-6) upperX = hipSideOrtho.clone();
  else upperX.normalize();
  const upperZ = new THREE.Vector3().crossVectors(upperX, upperY).normalize();
  const upperWorldQ = makeOrthoBasis(upperX, upperY, upperZ);

  const lowerY = dLower.clone().negate();
  let lowerX = new THREE.Vector3().subVectors(
    legSide,
    lowerY.clone().multiplyScalar(legSide.dot(lowerY))
  );
  if (lowerX.lengthSq() < 1e-6) lowerX = upperX.clone();
  else lowerX.normalize();
  const lowerZ = new THREE.Vector3().crossVectors(lowerX, lowerY).normalize();
  const lowerWorldQ = makeOrthoBasis(lowerX, lowerY, lowerZ);

  let footWorldQ: THREE.Quaternion | null = null;
  if (cache.has(toesKey)) {
    const pToes = cache.get(toesKey);
    const rawFootQ = computeFootBasis(pKnee, pAnkle, pToes, legSide);
    if (rawFootQ) {
      if (restCache && restCache.has(toesKey) && restCache.has(ankleKey) && restCache.has(kneeKey)) {
        const rKnee = restCache.get(kneeKey);
        const rAnkle = restCache.get(ankleKey);
        const rToes = restCache.get(toesKey);
        const restFootQ = computeFootBasis(rKnee, rAnkle, rToes, new THREE.Vector3(1, 0, 0));
        if (restFootQ) {
          footWorldQ = rawFootQ.clone().multiply(inv(restFootQ)).normalize();
        } else {
          footWorldQ = rawFootQ;
        }
      } else {
        footWorldQ = rawFootQ;
      }
    }
  }

  let footLocal = footWorldQ ? mul(inv(lowerWorldQ), footWorldQ) : new THREE.Quaternion(0, 0, 0, 1);

  const localFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(footLocal);
  const pitch = Math.atan2(-localFwd.y, localFwd.z);
  const dorsiStart = -0.31;
  const dorsiMax = -0.49;
  if (pitch < dorsiStart) {
    const excess = dorsiStart - pitch;
    const range = dorsiStart - dorsiMax;
    const clampedPitch = dorsiStart - range * Math.tanh(excess / range);
    const corrQ = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      clampedPitch - pitch
    );
    footLocal = corrQ.multiply(footLocal).normalize();
    footWorldQ = lowerWorldQ.clone().multiply(footLocal).normalize();
  }

  return {
    upperWorldQ,
    lowerWorldQ,
    footWorldQ: footWorldQ || lowerWorldQ.clone(),
  };
}

function tryComputeHandWorldQ(
  pWrist: THREE.Vector3,
  pIndex1: THREE.Vector3,
  pPinky1: THREE.Vector3,
  pMiddle1: THREE.Vector3,
  isLeft: boolean
): THREE.Quaternion | null {
  const dir = new THREE.Vector3().subVectors(pMiddle1, pWrist);
  if (dir.lengthSq() < 1e-4) return null;
  const boneDir = dir.normalize();
  const axisX = isLeft ? boneDir.clone() : boneDir.clone().negate();

  const sideVecDiff = new THREE.Vector3().subVectors(pIndex1, pPinky1);
  if (sideVecDiff.lengthSq() < 1e-4) return null;
  const sideVec = sideVecDiff.normalize();

  const axisY = isLeft
    ? new THREE.Vector3().crossVectors(sideVec, boneDir).normalize()
    : new THREE.Vector3().crossVectors(boneDir, sideVec).normalize();

  if (axisY.lengthSq() < 1e-4 || isNaN(axisY.x)) return null;

  const axisZ = new THREE.Vector3().crossVectors(axisX, axisY).normalize();
  return makeOrthoBasis(axisX, axisY, axisZ);
}

function clampHandLocal(q: THREE.Quaternion): THREE.Quaternion {
  const nq = q.clone().normalize();
  if (nq.w < 0) nq.set(-nq.x, -nq.y, -nq.z, -nq.w);

  const twistLen = Math.hypot(nq.x, nq.w);
  const qTwist =
    twistLen > 1e-6
      ? new THREE.Quaternion(nq.x / twistLen, 0, 0, nq.w / twistLen)
      : new THREE.Quaternion(0, 0, 0, 1);

  const qSwing = nq.clone().multiply(inv(qTwist)).normalize();

  const rawTwist = 2 * Math.atan2(qTwist.x, qTwist.w);
  const maxWristTwist = 0.35;
  const clampedTwist = maxWristTwist * Math.tanh(rawTwist / maxWristTwist);
  const qTwistOut = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    clampedTwist
  );

  const halfSwing = Math.acos(clamp(Math.abs(qSwing.w), 0, 1));
  const rawSwing = 2 * halfSwing;
  let qSwingOut = qSwing;
  const softStart = 1.18;
  const softMax = 1.48;
  if (rawSwing > softStart && halfSwing > 1e-5) {
    const range = softMax - softStart;
    const clampedSwing = softStart + range * Math.tanh((rawSwing - softStart) / range);
    const scale = Math.sin(clampedSwing * 0.5) / Math.sin(halfSwing);
    qSwingOut = new THREE.Quaternion(
      qSwing.x * scale,
      qSwing.y * scale,
      qSwing.z * scale,
      Math.cos(clampedSwing * 0.5)
    ).normalize();
  }

  return qSwingOut.multiply(qTwistOut).normalize();
}

/**
 * 求解完整四肢。
 *
 * @param lmInput - 关键点缓存或字典
 * @param spineWorldQ - 上胸腔世界四元数
 * @param hipsWorldQ - 骨盆世界四元数
 * @param hipSideOrtho - 骨盆正交侧向轴
 * @param _chestUp - 胸腔向上
 * @param restLmInput - 绑定姿态缓存或字典
 * @returns 左右手世界姿态及四肢全部 16 根骨骼局部四元数
 */
export function solveLimbs(
  lmInput: LandmarkCache | Record<string, [number, number, number]>,
  spineWorldQ: THREE.Quaternion,
  hipsWorldQ: THREE.Quaternion,
  hipSideOrtho: THREE.Vector3,
  _chestUp: THREE.Vector3,
  restLmInput?: LandmarkCache | Record<string, [number, number, number]>
) {
  const cache = toLandmarkCache(lmInput);
  const restCache = restLmInput ? toLandmarkCache(restLmInput) : null;

  const pUpperChest = cache.get(StandardBone.Chest, cache.get(StandardBone.Spine));

  const pLShoulder = cache.get(StandardBone.LeftShoulder, pUpperChest);
  const pLArm = cache.get(StandardBone.LeftUpperArm, pLShoulder);
  const pLElbow = cache.get(StandardBone.LeftLowerArm);
  const pLWrist = cache.get(StandardBone.LeftHand);

  const pRShoulder = cache.get(StandardBone.RightShoulder, pUpperChest);
  const pRArm = cache.get(StandardBone.RightUpperArm, pRShoulder);
  const pRElbow = cache.get(StandardBone.RightLowerArm);
  const pRWrist = cache.get(StandardBone.RightHand);

  // 手背世界朝向
  const pLIndex1 = cache.get(StandardBone.LeftIndex1, pLWrist);
  const pLPinky1 = cache.get(StandardBone.LeftLittle1, pLWrist);
  const pLMiddle1 = cache.has(StandardBone.LeftMiddle1)
    ? cache.get(StandardBone.LeftMiddle1)
    : new THREE.Vector3().addVectors(pLIndex1, pLPinky1).multiplyScalar(0.5);
  const leftHandRaw = tryComputeHandWorldQ(pLWrist, pLIndex1, pLPinky1, pLMiddle1, true);

  const pRIndex1 = cache.get(StandardBone.RightIndex1, pRWrist);
  const pRPinky1 = cache.get(StandardBone.RightLittle1, pRWrist);
  const pRMiddle1 = cache.has(StandardBone.RightMiddle1)
    ? cache.get(StandardBone.RightMiddle1)
    : new THREE.Vector3().addVectors(pRIndex1, pRPinky1).multiplyScalar(0.5);
  const rightHandRaw = tryComputeHandWorldQ(pRWrist, pRIndex1, pRPinky1, pRMiddle1, false);

  const leftShoulderLocal = solveShoulderLocal(pLShoulder, pLArm, spineWorldQ, true, restCache);
  const rightShoulderLocal = solveShoulderLocal(pRShoulder, pRArm, spineWorldQ, false, restCache);

  const leftShoulderWorldQ = spineWorldQ.clone().multiply(leftShoulderLocal).normalize();
  const rightShoulderWorldQ = spineWorldQ.clone().multiply(rightShoulderLocal).normalize();

  const leftArm = solveAnatomicalLimb(pLArm, pLElbow, pLWrist, true, spineWorldQ, leftHandRaw);
  const rightArm = solveAnatomicalLimb(pRArm, pRElbow, pRWrist, false, spineWorldQ, rightHandRaw);

  const leftHandWorldQ = leftHandRaw || leftArm.lowerWorldQ.clone();
  const rightHandWorldQ = rightHandRaw || rightArm.lowerWorldQ.clone();

  const leftHandLocal = clampHandLocal(mul(inv(leftArm.lowerWorldQ), leftHandWorldQ));
  const rightHandLocal = clampHandLocal(mul(inv(rightArm.lowerWorldQ), rightHandWorldQ));

  const leftLeg = solveLegAndFoot(
    cache,
    StandardBone.LeftUpperLeg,
    StandardBone.LeftLowerLeg,
    StandardBone.LeftFoot,
    StandardBone.LeftToes,
    hipSideOrtho,
    restCache
  );
  const rightLeg = solveLegAndFoot(
    cache,
    StandardBone.RightUpperLeg,
    StandardBone.RightLowerLeg,
    StandardBone.RightFoot,
    StandardBone.RightToes,
    hipSideOrtho,
    restCache
  );

  const hInv = inv(hipsWorldQ);

  return {
    leftHandWorldQ,
    rightHandWorldQ,
    localRotations: {
      leftShoulder: leftShoulderLocal,
      leftUpperArm: mul(inv(leftShoulderWorldQ), leftArm.upperWorldQ),
      leftLowerArm: mul(inv(leftArm.upperWorldQ), leftArm.lowerWorldQ),
      leftHand: leftHandLocal,

      rightShoulder: rightShoulderLocal,
      rightUpperArm: mul(inv(rightShoulderWorldQ), rightArm.upperWorldQ),
      rightLowerArm: mul(inv(rightArm.upperWorldQ), rightArm.lowerWorldQ),
      rightHand: rightHandLocal,

      leftUpperLeg: mul(hInv, leftLeg.upperWorldQ),
      leftLowerLeg: mul(inv(leftLeg.upperWorldQ), leftLeg.lowerWorldQ),
      leftFoot: mul(inv(leftLeg.lowerWorldQ), leftLeg.footWorldQ),
      leftToes: new THREE.Quaternion(0, 0, 0, 1),

      rightUpperLeg: mul(hInv, rightLeg.upperWorldQ),
      rightLowerLeg: mul(inv(rightLeg.upperWorldQ), rightLeg.lowerWorldQ),
      rightFoot: mul(inv(rightLeg.lowerWorldQ), rightLeg.footWorldQ),
      rightToes: new THREE.Quaternion(0, 0, 0, 1),
    },
  };
}
