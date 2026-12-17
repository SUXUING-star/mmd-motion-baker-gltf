// src/solvers/hipsSolver.ts
import * as THREE from 'three';
import { StandardBone } from '../types/boneMapping';
import { LandmarkCache, toLandmarkCache } from './landmarkCache';
import { inv, makeOrthoBasis } from './mathUtils';

/**
 * 计算骨盆关键点几何中心及原始世界正交参考系。
 *
 * @param cache - 姿态缓存组件
 * @returns 包含正交姿态四元数、几何中心及各轴向量的对象
 */
function computeRawHipsBasis(cache: LandmarkCache) {
  const hipJointCenter = cache.hipJointCenter;
  let pPelvis = cache.pelvis;
  if (pPelvis.lengthSq() < 1e-4) pPelvis = cache.root;

  const torsoAnchor = cache.torsoAnchor;

  // 3. 骨盆侧向向量（右胯 -> 左胯）
  let hipSide = cache.diff(StandardBone.RightUpperLeg, StandardBone.LeftUpperLeg);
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

/**
 * 求解单帧骨盆世界姿态与全局位移。
 *
 * @param lmInput - 关键点缓存或字典
 * @param scaleFactor - 骨骼缩放系数
 * @param ankleBaseY - 初始双踝高度基准
 * @param restLmInput - 绑定姿态缓存或字典
 * @returns 骨盆世界旋转与位移信息
 */
export function solveHips(
  lmInput: LandmarkCache | Record<string, [number, number, number]>,
  scaleFactor: number,
  ankleBaseY: number,
  restLmInput?: LandmarkCache | Record<string, [number, number, number]>
) {
  const cache = toLandmarkCache(lmInput);
  const raw = computeRawHipsBasis(cache);
  let hipsWorldQ = raw.hipsWorldQ;

  // 扣除模型 Rest Pose 骨盆自带倾角
  if (restLmInput) {
    const restCache = toLandmarkCache(restLmInput);
    const restRaw = computeRawHipsBasis(restCache);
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
