// src/solvers/landmarkCache.ts
import * as THREE from 'three';
import { BONE_CANDIDATE_MAP, StandardBone, StandardBoneKey } from '../types/boneMapping';

/**
 * 人体姿态关键点上下文与语义化缓存组件。
 *
 * 核心特性：
 * 1. 记忆化存储：避免每帧成百上千次重复检索候选别名字典与 new THREE.Vector3() 堆内存分配；
 * 2. 语义化空间查询：提供骨盆几何中心、双肩中点、关节连线向量等即取即用的语义接口；
 * 3. 跨算法共享：同一帧的 Hips、Spine、Limbs、Fingers 解算器共享同一份缓存实例。
 */
export class LandmarkCache {
  private readonly lm: Record<string, [number, number, number]>;
  private readonly vecMap = new Map<string, THREE.Vector3 | null>();
  private readonly hasMap = new Map<string, boolean>();

  // 语义化空间派生属性缓存
  private _hipJointCenter: THREE.Vector3 | null = null;
  private _shoulderMid: THREE.Vector3 | null = null;
  private _eyeMid: THREE.Vector3 | null = null;
  private _torsoAnchor: THREE.Vector3 | null = null;

  constructor(lm: Record<string, [number, number, number]>) {
    this.lm = lm;
  }

  /**
   * 检查关键点是否存在（带缓存）
   *
   * @param name - 标准骨骼语义键或别名
   * @returns 关键点是否存在
   */
  has(name: StandardBoneKey | string): boolean {
    const cached = this.hasMap.get(name);
    if (cached !== undefined) return cached;

    let exists = !!this.lm[name];
    if (!exists) {
      const candidates = BONE_CANDIDATE_MAP[name as StandardBoneKey];
      if (candidates) {
        exists = candidates.some((cand) => !!this.lm[cand]);
      }
    }

    this.hasMap.set(name, exists);
    return exists;
  }

  /**
   * 语义化获取骨骼世界坐标向量（带缓存）
   *
   * @param name - 标准骨骼语义键或别名
   * @param fallback - 骨骼缺失时的回退向量
   * @returns 骨骼世界坐标向量引用
   */
   get(name: StandardBoneKey | string, fallback?: THREE.Vector3): THREE.Vector3 {
    if (this.vecMap.has(name)) {
      const cached = this.vecMap.get(name);
      return cached ?? (fallback ? fallback.clone() : new THREE.Vector3());
    }

    let vec: THREE.Vector3 | null = null;
    if (this.lm[name]) {
      const p = this.lm[name];
      vec = new THREE.Vector3(p[0], p[1], p[2]);
    } else {
      const candidates = BONE_CANDIDATE_MAP[name as StandardBoneKey];
      if (candidates) {
        for (let i = 0; i < candidates.length; i++) {
          const cand = candidates[i];
          if (this.lm[cand]) {
            const p = this.lm[cand];
            vec = new THREE.Vector3(p[0], p[1], p[2]);
            break;
          }
        }
      }
    }

    this.vecMap.set(name, vec);
    return vec ?? (fallback ? fallback.clone() : new THREE.Vector3());
  }

  /**
   * 求解两骨骼连线向量（to - from）
   *
   * @param from - 起始骨骼
   * @param to - 目标骨骼
   * @returns 方向差值向量
   */
  diff(from: StandardBoneKey | string, to: StandardBoneKey | string): THREE.Vector3 {
    return new THREE.Vector3().subVectors(this.get(to), this.get(from));
  }

  /**
   * 求解两骨骼几何中点
   *
   * @param boneA - 骨骼 A
   * @param boneB - 骨骼 B
   * @returns 中点坐标向量
   */
  midpoint(boneA: StandardBoneKey | string, boneB: StandardBoneKey | string): THREE.Vector3 {
    return new THREE.Vector3().addVectors(this.get(boneA), this.get(boneB)).multiplyScalar(0.5);
  }

  /**
   * 求解两骨骼欧氏距离
   *
   * @param boneA - 骨骼 A
   * @param boneB - 骨骼 B
   * @returns 欧几里得距离
   */
  distance(boneA: StandardBoneKey | string, boneB: StandardBoneKey | string): number {
    return this.get(boneA).distanceTo(this.get(boneB));
  }

  // ==========================================================================
  // 高频解剖学语义属性（Getter 单例缓存，解算器直接调用，0重复运算）
  // ==========================================================================

  /** 原点/根节点坐标 */
  get root(): THREE.Vector3 {
    return this.get(StandardBone.Root);
  }

  /** 骨盆定义点 */
  get pelvis(): THREE.Vector3 {
    return this.has(StandardBone.Hips) ? this.get(StandardBone.Hips) : this.hipJointCenter;
  }

  /** 左右髋关节运动旋转中心点（双大腿根节点中点） */
  get hipJointCenter(): THREE.Vector3 {
    if (!this._hipJointCenter) {
      const pL = this.get(StandardBone.LeftUpperLeg, this.root);
      const pR = this.get(StandardBone.RightUpperLeg, this.root);
      this._hipJointCenter = new THREE.Vector3().addVectors(pL, pR).multiplyScalar(0.5);
    }
    return this._hipJointCenter;
  }

  /** 双肩连线中点 */
  get shoulderMid(): THREE.Vector3 {
    if (!this._shoulderMid) {
      const pLShoulder = this.get(
        StandardBone.LeftShoulder,
        this.get(StandardBone.LeftUpperArm, this.get(StandardBone.Chest, this.get(StandardBone.Spine)))
      );
      const pRShoulder = this.get(
        StandardBone.RightShoulder,
        this.get(StandardBone.RightUpperArm, this.get(StandardBone.Chest, this.get(StandardBone.Spine)))
      );
      this._shoulderMid = new THREE.Vector3().addVectors(pLShoulder, pRShoulder).multiplyScalar(0.5);
    }
    return this._shoulderMid;
  }

  /** 双眼连线中点 */
  get eyeMid(): THREE.Vector3 {
    if (!this._eyeMid) {
      this._eyeMid = this.midpoint(StandardBone.LeftEye, StandardBone.RightEye);
    }
    return this._eyeMid;
  }

  /**
   * 躯干向上抗拉扯基准锚点（结合胸椎与双肩，防止大幅甩臂带歪下半身）
   */
  get torsoAnchor(): THREE.Vector3 {
    if (!this._torsoAnchor) {
      const pChest = this.get(StandardBone.Spine, this.pelvis);
      const pUpperChest = this.get(StandardBone.Chest, pChest);
      const pNeck = this.get(StandardBone.Neck, pUpperChest);
      const shoulderMid = this.shoulderMid;

      let anchor = shoulderMid;
      const hjc = this.hipJointCenter;
      if (this.has(StandardBone.Chest) && pUpperChest.distanceTo(hjc) > 0.35) {
        anchor = pUpperChest.clone().lerp(shoulderMid, 0.25);
      } else if (this.has(StandardBone.Neck) && pNeck.distanceTo(hjc) > 0.35) {
        anchor = pNeck.clone().lerp(shoulderMid, 0.25);
      }
      this._torsoAnchor = anchor;
    }
    return this._torsoAnchor;
  }
}

/**
 * 包装或返回 LandmarkCache 实例
 *
 * @param input - 缓存对象或关键点字典
 * @returns 规范化的 LandmarkCache
 */
export function toLandmarkCache(
  input: LandmarkCache | Record<string, [number, number, number]>
): LandmarkCache {
  return input instanceof LandmarkCache ? input : new LandmarkCache(input);
}
