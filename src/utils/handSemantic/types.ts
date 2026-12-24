// src/utils/handSemantic/types.ts
import * as THREE from 'three';
import { StandardBone } from '../../types/boneMapping';
import { LandmarkData } from '../../types/types';

export type HandSemanticFixMode = 'hybrid' | 'contact' | 'semantic';
export type ReferenceRigPreset = 'tda_female' | 'tall_adult' | 'male' | 'custom';

export interface HandSemanticFixConfig {
  enabled: boolean;
  mode: HandSemanticFixMode;
  /** 修正强度 0 ~ 1 */
  strength: number;
  /** 双手合十/接触判定阈值（相对目标臂长换算为米，默认 0.16m） */
  contactThreshold: number;
  /** 躯干相对语义牵引权重 0 ~ 1 */
  anchorWeight: number;
  /** 超臂展时的轻微肩/锁骨辅助 0 ~ 1 */
  shoulderAssist: number;
  /** 区间边界缓入缓出帧数 */
  featherFrames: number;
  /** 锁定修复起始帧（null = 随时间轴裁剪起点） */
  startFrame: number | null;
  /** 锁定修复结束帧（null = 随时间轴裁剪终点） */
  endFrame: number | null;
  /** 未上传原版参考 PMX 时使用的参考骨架预设（仅 VMD 模式） */
  refPreset: ReferenceRigPreset;
  /** 自定义参考骨架的 肩宽/臂长 比例（refPreset='custom' 时生效） */
  refShoulderToArmRatio: number;
  /** 防穿模最小手腕中心间距（米，目标臂长=0.46m 等效尺度） */
  minClearanceM: number;
}

export const REF_PRESET_SHOULDER_TO_ARM: Record<Exclude<ReferenceRigPreset, 'custom'>, number> = {
  tda_female: 0.7,
  tall_adult: 0.76,
  male: 0.86,
};

export const DEFAULT_HAND_SEMANTIC_FIX: HandSemanticFixConfig = {
  enabled: false,
  mode: 'hybrid',
  strength: 0.85,
  contactThreshold: 0.16,
  anchorWeight: 0.45,
  shoulderAssist: 0.35,
  featherFrames: 6,
  startFrame: null,
  endFrame: null,
  refPreset: 'tda_female',
  refShoulderToArmRatio: 0.7,
  minClearanceM: 0.06,
};

export interface HandSemanticFrameMetric {
  frame: number;
  sourceGapM: number;
  targetGapM: number;
  fixedGapM: number;
  isContact: boolean;
  isCrossing: boolean;
  gapErrBeforeM: number;
  gapErrAfterM: number;
  totalErrBeforeM: number;
  totalErrAfterM: number;
  weight: number;
}

export interface HandSemanticReport {
  analyzedStart: number;
  analyzedEnd: number;
  frameCount: number;
  sourceKind: 'uploaded_pmx' | 'reference_rig' | 'non_vmd_source';
  contactFrames: number;
  crossingFrames: number;
  driftFrames: number;
  improvedFrames: number;
  worstFrame: number;
  worstGapErrorM: number;
  avgGapErrorBeforeM: number;
  avgGapErrorAfterM: number;
  avgTotalErrorBeforeM: number;
  avgTotalErrorAfterM: number;
  sourceShoulderToArm: number;
  targetShoulderToArm: number;
  targetArmLenM: number;
  frames: HandSemanticFrameMetric[];
}

export interface HandSemanticAnalysisParams {
  targetData: LandmarkData;
  targetRestLandmarks?: Record<string, [number, number, number]>;
  isVmdMode: boolean;
  config: HandSemanticFixConfig;
  sourcePmxData?: LandmarkData | null;
  overrideStart?: number;
  overrideEnd?: number;
}

export interface OrthoBasis {
  origin: THREE.Vector3;
  side: THREE.Vector3;
  up: THREE.Vector3;
  fwd: THREE.Vector3;
}

export interface RigProps {
  l1: number;
  l2: number;
  armLen: number;
  shoulderSpan: number;
  shoulderToArm: number;
  /** leftUpperArm 相对于 upperChest 的局部坐标 */
  lUpperLocal: THREE.Vector3;
  rUpperLocal: THREE.Vector3;
}

export interface ArmPoseWorld {
  pShoulder: THREE.Vector3;
  pUpperArm: THREE.Vector3;
  pElbow: THREE.Vector3;
  pWrist: THREE.Vector3;
  hasShoulder: boolean;
}

export interface BodyPoseWorld {
  basis: OrthoBasis;
  left: ArmPoseWorld;
  right: ArmPoseWorld;
}

export interface SemanticPair {
  sourceKind: HandSemanticReport['sourceKind'];
  sourceShoulderToArm: number;
  targetShoulderToArm: number;
  /** 目标单位空间下 Source 期望手腕坐标（target.basis 局部系） */
  srcLocalL: THREE.Vector3;
  srcLocalR: THREE.Vector3;
  /** 目标单位空间下 Target 当前手腕坐标（target.basis 局部系） */
  tgtLocalL: THREE.Vector3;
  tgtLocalR: THREE.Vector3;
  targetArmLenUnit: number;
  targetPose: BodyPoseWorld;
  /** Target 单位 -> 展示等效米 */
  unitToM: number;
}

export interface TargetPlan {
  worldTargetL: THREE.Vector3;
  worldTargetR: THREE.Vector3;
  semanticWorldL: THREE.Vector3;
  semanticWorldR: THREE.Vector3;
  sourceGapM: number;
  targetGapM: number;
  isContact: boolean;
  isCrossing: boolean;
  weight: number;
}

export const BONE_KEYS = {
  hips: [StandardBone.Hips, 'hips', StandardBone.Root, 'root', 'センター', '下半身'],
  upperChest: ['upperChest', '上半身2', 'chest', 'spine', '上半身'],
  neck: ['neck', '首'],
  head: ['head', '頭'],
  leftShoulder: ['leftShoulder', '左肩'],
  leftUpperArm: ['leftUpperArm', '左腕'],
  leftLowerArm: ['leftLowerArm', '左ひじ'],
  leftHand: ['leftHand', '左手首'],
  rightShoulder: ['rightShoulder', '右肩'],
  rightUpperArm: ['rightUpperArm', '右腕'],
  rightLowerArm: ['rightLowerArm', '右ひじ'],
  rightHand: ['rightHand', '右手首'],
};

export const LEFT_HAND_PREFIXES = [
  'leftThumb', 'leftIndex', 'leftMiddle', 'leftRing', 'leftLittle',
  '左親指', '左人指', '左中指', '左薬指', '左小指', '左ダミー',
];

export const RIGHT_HAND_PREFIXES = [
  'rightThumb', 'rightIndex', 'rightMiddle', 'rightRing', 'rightLittle',
  '右親指', '右人指', '右中指', '右薬指', '右小指', '右ダミー',
];

export const MAX_SHOULDER_ASSIST_RAD = THREE.MathUtils.degToRad(14);
export const DRIFT_FLAG_THRESHOLD_M = 0.025;
/** 统一展示等效米基准（人体平均臂长 ~0.46m） */
export const DISPLAY_ARM_REF_M = 0.46;

export function isHandSemanticFixActive(cfg?: HandSemanticFixConfig | null): boolean {
  return Boolean(cfg && cfg.enabled && cfg.strength > 1e-4);
}
