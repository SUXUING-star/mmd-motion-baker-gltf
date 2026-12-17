// src/solvers/spineSolver.ts
import * as THREE from 'three';
import { StandardBone } from '../types/boneMapping';
import { LandmarkCache, toLandmarkCache } from './landmarkCache';
import { clamp, inv, makeOrthoBasis, mul } from './mathUtils';

/**
 * 依据面部关键点解算面部正交姿态。
 *
 * @param cache - 姿态缓存组件
 * @returns 头部世界朝向四元数
 */
function computeFaceBasis(cache: LandmarkCache): THREE.Quaternion | null {
  if (
    !cache.has(StandardBone.Head) ||
    !cache.has(StandardBone.LeftEye) ||
    !cache.has(StandardBone.RightEye)
  ) {
    return null;
  }

  const headSide = cache.diff(StandardBone.RightEye, StandardBone.LeftEye);
  if (headSide.lengthSq() < 1e-6) return null;
  headSide.normalize();

  const toFace = new THREE.Vector3().subVectors(cache.eyeMid, cache.get(StandardBone.Head));
  if (toFace.lengthSq() < 1e-6) return null;
  toFace.normalize();

  const headUp = new THREE.Vector3().crossVectors(toFace, headSide);
  if (headUp.lengthSq() < 1e-6) return null;
  headUp.normalize();

  const headForward = new THREE.Vector3().crossVectors(headSide, headUp).normalize();
  return makeOrthoBasis(headSide, headUp, headForward);
}

/**
 * 构建躯干正交姿态。
 *
 * @param upVec - 躯干向上向量
 * @param sideRef - 侧向参考向量
 * @param forwardFallback - 前向兜底向量
 * @returns 躯干正交姿态四元数
 */
function buildTorsoBasis(
  upVec: THREE.Vector3,
  sideRef: THREE.Vector3,
  forwardFallback: THREE.Vector3
): THREE.Quaternion {
  const up = upVec.lengthSq() < 1e-4 ? new THREE.Vector3(0, 1, 0) : upVec.clone().normalize();
  let forward = new THREE.Vector3().crossVectors(sideRef, up);
  if (forward.lengthSq() < 1e-4) {
    forward = forwardFallback.clone();
  } else {
    forward.normalize();
  }
  const side = new THREE.Vector3().crossVectors(up, forward).normalize();
  return makeOrthoBasis(side, up, forward);
}

/**
 * 求解下半脊柱与上胸腔的原始解剖世界姿态。
 *
 * @param cache - 姿态缓存组件
 * @param hipSideRef - 骨盆正交侧向轴
 * @param hipForwardFallback - 骨盆前向参考轴
 * @returns 下脊柱与上胸腔世界四元数
 */
function computeRawTorsoBases(
  cache: LandmarkCache,
  hipSideRef: THREE.Vector3,
  hipForwardFallback: THREE.Vector3
) {
  const hipJointCenter = cache.hipJointCenter;
  const pChest = cache.get(StandardBone.Spine, hipJointCenter);
  const pUpperChest = cache.get(StandardBone.Chest, pChest);
  const pNeck = cache.get(StandardBone.Neck, pUpperChest);

  let chestSideRef = hipSideRef.clone();
  if (cache.has(StandardBone.LeftShoulder) && cache.has(StandardBone.RightShoulder)) {
    const shDiff = cache.diff(StandardBone.RightShoulder, StandardBone.LeftShoulder);
    if (shDiff.lengthSq() > 1e-4) {
      chestSideRef = shDiff.normalize();
    }
  } else if (cache.has(StandardBone.LeftUpperArm) && cache.has(StandardBone.RightUpperArm)) {
    const armDiff = cache.diff(StandardBone.RightUpperArm, StandardBone.LeftUpperArm);
    if (armDiff.lengthSq() > 1e-4) {
      chestSideRef = hipSideRef.clone().lerp(armDiff.normalize(), 0.25).normalize();
    }
  }

  let lowerUp: THREE.Vector3;
  if (cache.has(StandardBone.Chest) && pUpperChest.distanceTo(hipJointCenter) > 0.35) {
    lowerUp = new THREE.Vector3().subVectors(pUpperChest, hipJointCenter);
  } else if (cache.has(StandardBone.Neck) && pNeck.distanceTo(hipJointCenter) > 0.35) {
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

/**
 * 面部点缺失时的头部姿态保底计算。
 *
 * @param cache - 姿态缓存组件
 * @param spineSide - 脊柱侧向
 * @param spineUp - 脊柱向上
 * @param spineForward - 脊柱前向
 * @returns 头部世界四元数
 */
function computeFallbackHeadBasis(
  cache: LandmarkCache,
  spineSide: THREE.Vector3,
  spineUp: THREE.Vector3,
  spineForward: THREE.Vector3
): THREE.Quaternion {
  const pUpperChest = cache.get(StandardBone.Chest, cache.get(StandardBone.Spine));
  const pNeck = cache.get(StandardBone.Neck, pUpperChest);
  const pHead = cache.get(StandardBone.Head, pNeck);

  let headUp = new THREE.Vector3().subVectors(pHead, pNeck);
  if (headUp.lengthSq() < 1e-4) {
    headUp = spineUp.clone();
  } else {
    headUp.normalize();
  }

  let headForward = new THREE.Vector3().crossVectors(spineSide, headUp);
  if (headForward.lengthSq() < 1e-4) {
    headForward = spineForward.clone();
  } else {
    headForward.normalize();
  }

  const headSide = new THREE.Vector3().crossVectors(headUp, headForward).normalize();
  return makeOrthoBasis(headSide, headUp, headForward);
}

/**
 * 旋转角软限位。
 *
 * @param q - 相对四元数
 * @param softStart - 介入阈值
 * @param softMax - 极限阈值
 * @returns 限位后的四元数
 */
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

/**
 * 求解完整脊柱层级局部四元数。
 *
 * @param lmInput - 关键点缓存或字典
 * @param hipsWorldQ - 骨盆世界四元数
 * @param hipForward - 骨盆前向向量
 * @param restLmInput - 绑定姿态缓存或字典
 * @returns 脊柱世界朝向及各脊椎节点局部四元数
 */
export function solveSpine(
  lmInput: LandmarkCache | Record<string, [number, number, number]>,
  hipsWorldQ: THREE.Quaternion,
  hipForward: THREE.Vector3,
  restLmInput?: LandmarkCache | Record<string, [number, number, number]>
) {
  const cache = toLandmarkCache(lmInput);
  const restCache = restLmInput ? toLandmarkCache(restLmInput) : null;

  const hipSide = new THREE.Vector3(1, 0, 0).applyQuaternion(hipsWorldQ).normalize();
  const rawTorso = computeRawTorsoBases(cache, hipSide, hipForward);

  let lowerSpineWorldQ = rawTorso.lowerSpineWorldQ;
  let upperChestWorldQ = rawTorso.upperChestWorldQ;

  let restTorso: ReturnType<typeof computeRawTorsoBases> | null = null;
  if (restCache) {
    let restHipSide = restCache.diff(StandardBone.RightUpperLeg, StandardBone.LeftUpperLeg);
    if (restHipSide.lengthSq() < 1e-4) restHipSide.set(1, 0, 0);
    else restHipSide.normalize();

    restTorso = computeRawTorsoBases(restCache, restHipSide, new THREE.Vector3(0, 0, 1));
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

  // 4. 头颈基底
  let headWorldQ = computeFaceBasis(cache);
  if (headWorldQ) {
    const restHeadQ = restCache ? computeFaceBasis(restCache) : null;
    if (restHeadQ) {
      headWorldQ = headWorldQ.clone().multiply(inv(restHeadQ)).normalize();
    }
  } else {
    headWorldQ = computeFallbackHeadBasis(cache, spineSide, spineUp, spineForward);
    if (restCache && restTorso) {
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
        restCache,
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

  const spineLocal = mul(hInv, lowerSpineWorldQ);
  const midTotalLocal = mul(lowerInv, upperChestWorldQ);
  const chestLocal = identityQ.clone().slerp(midTotalLocal, 0.5).normalize();
  const upperChestLocal = mul(inv(chestLocal), midTotalLocal);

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
