// src/utils/pointCloud/types.ts
import * as THREE from 'three';
import { HumanoidBoneName } from '../../types/boneMapping';
import { LandmarkData } from '../../types/types';

export interface SmplDirectRotationData {
  quats: Record<HumanoidBoneName, number[]>;
  hipsPositions: number[];
}

export type SourceHeightMode = 'auto' | 'custom';
export type SourceBodyPreset = 'auto' | 'smpl_human' | 'western_tall' | 'anime';

export interface SourceRetargetOptions {
  sourceHeightMode: SourceHeightMode;
  sourceBodyPreset: SourceBodyPreset;
  /** 手动或预设指定源人物身高（米），仅在 sourceHeightMode === 'custom' 或非 auto 预设时生效 */
  sourceHeightMeters: number;
  /** 是否自动对齐到目标 PMX 骨架腿长/身高（关闭则回退 8.7 标准 MMD 腿长） */
  retargetScaleToPmx: boolean;
}

export const DEFAULT_SOURCE_RETARGET_OPTIONS: SourceRetargetOptions = {
  sourceHeightMode: 'auto',
  sourceBodyPreset: 'auto',
  sourceHeightMeters: 1.72,
  retargetScaleToPmx: true,
};

export const SOURCE_BODY_PRESET_HEIGHTS: Record<Exclude<SourceBodyPreset, 'auto'>, number> = {
  smpl_human: 1.72,
  western_tall: 1.85,
  anime: 1.55,
};

export interface SourceSkeletonProfile {
  heightMeters: number;
  inferredUnit: 'meters' | 'centimeters' | 'mmd' | 'arbitrary';
  rawLegSpan: number;
  legSpanMeters: number;
  shoulderSpanMeters: number;
  armLenMeters: number;
  shoulderToArm: number;
  torsoLenMeters: number;
  isInferredFromData: boolean;
}

export interface TargetPmxProfile {
  heightMmd: number;
  legSpanMmd: number;
  hipsHeightMmd: number;
  shoulderSpanMmd: number;
  armLenMmd: number;
  shoulderToArm: number;
  aPoseDeg: number;
}

export type LandmarkDataWithSmpl = LandmarkData & {
  smplDirectRotations?: SmplDirectRotationData;
  sourceProfile?: SourceSkeletonProfile;
  targetPmxProfile?: TargetPmxProfile;
};

export interface PointCloudBakerResult {
  landmarkData: LandmarkDataWithSmpl;
  mesh: THREE.SkinnedMesh;
  animation?: THREE.AnimationClip;
}

export interface ParsedMotionFrames {
  frames: LandmarkData['frames'];
  restLandmarks?: Record<string, [number, number, number]>;
  fps: number;
  smplDirectRotations?: SmplDirectRotationData;
  /** 为 false 表示纯旋转格式（如 SMPL-X 轴角 .npy / Unity Muscle .anim），其点云尺寸由源身高构造 */
  hasIntrinsicBoneLengths?: boolean;
}
