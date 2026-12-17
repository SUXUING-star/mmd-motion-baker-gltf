// src/solvers/mathUtils.ts
import * as THREE from 'three';
import { BONE_CANDIDATE_MAP, StandardBoneKey } from '../types/boneMapping';

/**
 * 单位四元数求逆（等价于其共轭四元数）。
 * 数学公式：q^-1 = q* / |q|^2 = (-x, -y, -z, w)
 * 在层级骨骼解算中，用于消除父骨骼旋转对子骨骼的影响。
 *
 * @param q - 待求逆的目标单位四元数
 * @returns 求逆后的新四元数实例
 */
export const inv = (q: THREE.Quaternion) => q.clone().invert();

/**
 * 求解子骨骼相对于父骨骼的局部旋转增量四元数。
 * 运动学链原理：q_child_world = q_parent_world * q_local
 * 求解推导：q_local = q_parent_world^-1 * q_child_world
 *
 * @param pInv - 父骨骼世界旋转四元数的逆
 * @param childWorld - 子骨骼世界旋转四元数
 * @returns 归一化后的局部相对旋转四元数
 */
export const mul = (pInv: THREE.Quaternion, childWorld: THREE.Quaternion) =>
  pInv.clone().multiply(childWorld).normalize();

/**
 * 标量范围截断函数。
 * 防止浮点精度舍入误差超出 [-1, 1] 从而引发反三角函数（如 acos）计算出现 NaN 异常。
 *
 * @param val - 输入数值
 * @param min - 下界阈值
 * @param max - 上界阈值
 * @returns 截断到范围内的数值
 */
export const clamp = (val: number, min: number, max: number): number =>
  Math.max(Math.min(val, max), min);

/**
 * 健壮获取骨骼的世界三维坐标向量。
 * 优先按标准语义键直接索引，若不存在则遍历候选别名字典（覆盖 MMD、VRM、Mixamo、MediaPipe 等命名规范）。
 *
 * @param lm - 关键点位置字典，格式为 [x, y, z]
 * @param name - 标准骨骼名称或其别名变体
 * @param fallback - 均未匹配时的保底向量（默认为零向量）
 * @returns 提取出的三维坐标向量克隆
 */
export const getV = (
  lm: Record<string, [number, number, number]>,
  name: StandardBoneKey | string,
  fallback = new THREE.Vector3()
): THREE.Vector3 => {
  // 1. 直查
  if (lm[name]) {
    return new THREE.Vector3(lm[name][0], lm[name][1], lm[name][2]);
  }

  // 2. 若是标准键，查候选字典别名
  const candidates = BONE_CANDIDATE_MAP[name as StandardBoneKey];
  if (candidates) {
    for (const cand of candidates) {
      if (lm[cand]) {
        return new THREE.Vector3(lm[cand][0], lm[cand][1], lm[cand][2]);
      }
    }
  }

  return fallback.clone();
};

/**
 * 检查关键点集合中是否存在指定的骨骼（包括其在别名库中的任一匹配项）。
 *
 * @param lm - 关键点位置字典
 * @param name - 待检测的骨骼标准语义名或别名
 * @returns 是否存在有效骨骼数据
 */
export const hasBone = (
  lm: Record<string, [number, number, number]>,
  name: StandardBoneKey | string
): boolean => {
  if (lm[name]) return true;
  const candidates = BONE_CANDIDATE_MAP[name as StandardBoneKey];
  if (candidates) {
    return candidates.some((cand) => !!lm[cand]);
  }
  return false;
};

/**
 * 基于三维正交基底向量构建世界朝向四元数。
 * 算法原理：
 * 1. 分别对 X（侧向/骨轴）、Y（向上/屈伸法向）、Z（前向）向量执行单位化；
 * 2. 检验模长有效性以防止出现退化或奇异变换矩阵；
 * 3. 构造右手系正交旋转矩阵 R = [X, Y, Z]；
 * 4. 从旋转矩阵提取并归一化姿态四元数。
 *
 * @param axisX - 局部 X 轴方向（通常为人体右侧到左侧或骨骼轴向）
 * @param axisY - 局部 Y 轴方向（通常为垂直向上或关节屈伸法向）
 * @param axisZ - 局部 Z 轴方向（通常为人体朝前方向）
 * @returns 构建出的单位四元数，退化时返回单位旋转 (0, 0, 0, 1)
 */
export function makeOrthoBasis(
  axisX: THREE.Vector3,
  axisY: THREE.Vector3,
  axisZ: THREE.Vector3
): THREE.Quaternion {
  const x = axisX.clone().normalize();
  const y = axisY.clone().normalize();
  const z = axisZ.clone().normalize();

  if (x.lengthSq() < 1e-4 || y.lengthSq() < 1e-4 || z.lengthSq() < 1e-4) {
    return new THREE.Quaternion(0, 0, 0, 1);
  }

  const m = new THREE.Matrix4();
  m.makeBasis(x, y, z);
  const q = new THREE.Quaternion().setFromRotationMatrix(m);
  return isNaN(q.x) || isNaN(q.y) || isNaN(q.z) || isNaN(q.w)
    ? new THREE.Quaternion(0, 0, 0, 1)
    : q.normalize();
}

/**
 * 跨帧四元数符号连续化（消除 4D 超球面双重覆盖对拓点跳变）。
 * 数学背景：四元数 q 与 -q 代表 3D 旋转空间 SO(3) 中的同一个物理姿态。
 * 若相邻两帧点积 dot(q_curr, q_prev) < 0，在插值或曲线平滑时会导致角速度突变为 360° 自旋跳跃。
 * 处理方案：当点积小于 0 时，全分量取反强制对齐到同一个半球面。
 *
 * @param target - 当前帧待检测修正的目标四元数（原地修改并返回）
 * @param prev - 上一帧连续四元数基准
 * @returns 符号连续化后的四元数
 */
export function ensureQuatContinuity(
  target: THREE.Quaternion,
  prev: THREE.Quaternion | undefined
): THREE.Quaternion {
  if (!prev) return target.clone();
  if (target.dot(prev) < 0) {
    target.x = -target.x;
    target.y = -target.y;
    target.z = -target.z;
    target.w = -target.w;
  }
  return target;
}
