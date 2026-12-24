// src/utils/vmdEncoder.ts
import * as THREE from 'three';
import { CameraAnimationData } from '../solvers/cameraSolver';
import { HUMANOID_BONES, HumanoidBoneName, StandardBone } from '../types/boneMapping';
import { LandmarkData } from '../types/types';
import { solveAllHumanoidQuaternions } from './mathSolver';
import { createHumanoidBoneHierarchy } from './motionExporter';
import { encodeShiftJisFixed } from './shiftJis';

export type VmdLegMode = 'fk_ik' | 'fk_only';

export interface VmdExportOptions {
  modelName?: string;
  /** 手臂 A-Pose 补偿角度（度）：'auto' 根据 restLandmarks 自动探测或默认 38°，0 表示 T-Pose */
  aPoseAngleDeg?: number | 'auto';
  /** 腿部输出模式：'fk_ik' 同时写入 FK 腿骨与左/右足IK（通用兼容）；'fk_only' 写入纯 FK 并关闭 IK */
  legMode?: VmdLegMode;
  includeExpressions?: boolean;
  includeFingers?: boolean;
  /** 剔除相邻静止冗余帧以减小体积 */
  optimizeKeyframes?: boolean;
}

export interface VmdBoneKeyframeRecord {
  boneName: string;
  frame: number;
  position: [number, number, number];
  quaternion: [number, number, number, number];
  interpolation?: Uint8Array;
}

export interface VmdMorphKeyframeRecord {
  morphName: string;
  frame: number;
  weight: number;
}

export interface VmdCameraKeyframeRecord {
  frame: number;
  distance: number;
  position: [number, number, number];
  rotation: [number, number, number];
  interpolation?: Uint8Array;
  fov: number;
  perspective: number;
}

export interface VmdIkStateRecord {
  frame: number;
  show: boolean;
  ikStates: Array<{ boneName: string; enabled: boolean }>;
}

/** 52 根 VRM Humanoid -> 标准 MMD 日文骨骼名映射 */
export const HUMANOID_TO_MMD_BONE: Partial<Record<HumanoidBoneName, string>> = {
  hips: '下半身',
  spine: '上半身',
  upperChest: '上半身2',
  neck: '首',
  head: '頭',
  leftShoulder: '左肩',
  leftUpperArm: '左腕',
  leftLowerArm: '左ひじ',
  leftHand: '左手首',
  rightShoulder: '右肩',
  rightUpperArm: '右腕',
  rightLowerArm: '右ひじ',
  rightHand: '右手首',
  leftUpperLeg: '左足',
  leftLowerLeg: '左ひざ',
  leftFoot: '左足首',
  leftToes: '左つま先',
  rightUpperLeg: '右足',
  rightLowerLeg: '右ひざ',
  rightFoot: '右足首',
  rightToes: '右つま先',
  leftThumbMetacarpal: '左親指０',
  leftThumbProximal: '左親指１',
  leftThumbDistal: '左親指２',
  leftIndexProximal: '左人指１',
  leftIndexIntermediate: '左人指２',
  leftIndexDistal: '左人指３',
  leftMiddleProximal: '左中指１',
  leftMiddleIntermediate: '左中指２',
  leftMiddleDistal: '左中指３',
  leftRingProximal: '左薬指１',
  leftRingIntermediate: '左薬指２',
  leftRingDistal: '左薬指３',
  leftLittleProximal: '左小指１',
  leftLittleIntermediate: '左小指２',
  leftLittleDistal: '左小指３',
  rightThumbMetacarpal: '右親指０',
  rightThumbProximal: '右親指１',
  rightThumbDistal: '右親指２',
  rightIndexProximal: '右人指１',
  rightIndexIntermediate: '右人指２',
  rightIndexDistal: '右人指３',
  rightMiddleProximal: '右中指１',
  rightMiddleIntermediate: '右中指２',
  rightMiddleDistal: '右中指３',
  rightRingProximal: '右薬指１',
  rightRingIntermediate: '右薬指２',
  rightRingDistal: '右薬指３',
  rightLittleProximal: '右小指１',
  rightLittleIntermediate: '右小指２',
  rightLittleDistal: '右小指３',
};

/** VRM 14 预设表情 -> MMD 标准日文 Morph 名 */
export const VRM_PRESET_TO_MMD_MORPH: Record<string, string> = {
  aa: 'あ',
  ih: 'い',
  ou: 'う',
  ee: 'え',
  oh: 'お',
  blink: 'まばたき',
  blinkLeft: 'ウィンク',
  blinkRight: 'ウィンク右',
  happy: '笑い',
  angry: '怒り',
  sad: '悲しい',
  relaxed: 'なごみ',
  surprised: 'びっくり',
  neutral: '通常',
};

const LEFT_ARM_CHAIN = new Set<HumanoidBoneName>([
  'leftUpperArm', 'leftLowerArm', 'leftHand',
  'leftThumbMetacarpal', 'leftThumbProximal', 'leftThumbDistal',
  'leftIndexProximal', 'leftIndexIntermediate', 'leftIndexDistal',
  'leftMiddleProximal', 'leftMiddleIntermediate', 'leftMiddleDistal',
  'leftRingProximal', 'leftRingIntermediate', 'leftRingDistal',
  'leftLittleProximal', 'leftLittleIntermediate', 'leftLittleDistal',
]);

const RIGHT_ARM_CHAIN = new Set<HumanoidBoneName>([
  'rightUpperArm', 'rightLowerArm', 'rightHand',
  'rightThumbMetacarpal', 'rightThumbProximal', 'rightThumbDistal',
  'rightIndexProximal', 'rightIndexIntermediate', 'rightIndexDistal',
  'rightMiddleProximal', 'rightMiddleIntermediate', 'rightMiddleDistal',
  'rightRingProximal', 'rightRingIntermediate', 'rightRingDistal',
  'rightLittleProximal', 'rightLittleIntermediate', 'rightLittleDistal',
]);

const FINGER_BONES = new Set<HumanoidBoneName>(
  HUMANOID_BONES.filter(
    (b) =>
      b.includes('Thumb') ||
      b.includes('Index') ||
      b.includes('Middle') ||
      b.includes('Ring') ||
      b.includes('Little')
  )
);

/** 构造标准 MMD 64 字节线性骨骼插值表 (x1=20, y1=20, x2=107, y2=107) */
export function createLinearBoneInterpolation(): Uint8Array {
  const arr = new Uint8Array(64);
  // 标准 MMD 4x4x4 交错线性曲线：X/Y/Z/R 四通道均为 (20, 20) -> (107, 107)
  const base16 = [
    20, 20, 20, 20,
    20, 20, 20, 20,
    107, 107, 107, 107,
    107, 107, 107, 107,
  ];
  for (let row = 0; row < 4; row++) {
    for (let i = 0; i < 16; i++) {
      arr[row * 16 + i] = base16[(i + row) % 16];
    }
  }
  return arr;
}

/** 构造标准 MMD 24 字节线性镜头插值表 (6 通道: X, Y, Z, Rot, Dist, FOV) */
export function createLinearCameraInterpolation(): Uint8Array {
  const arr = new Uint8Array(24);
  for (let c = 0; c < 6; c++) {
    arr[c * 4 + 0] = 20;  // x1
    arr[c * 4 + 1] = 107; // x2
    arr[c * 4 + 2] = 20;  // y1
    arr[c * 4 + 3] = 107; // y2
  }
  return arr;
}

const LINEAR_BONE_INTERP = createLinearBoneInterpolation();
const LINEAR_CAMERA_INTERP = createLinearCameraInterpolation();

/**
 * 通用标准 VMD 0002 二进制写出器（供回编与清洗模块复用）
 */
export function writeVmdBinary(params: {
  modelName?: string;
  bones?: VmdBoneKeyframeRecord[];
  morphs?: VmdMorphKeyframeRecord[];
  cameras?: VmdCameraKeyframeRecord[];
  ikRecords?: VmdIkStateRecord[];
}): ArrayBuffer {
  const bones = params.bones ?? [];
  const morphs = params.morphs ?? [];
  const cameras = params.cameras ?? [];
  const ikRecords = params.ikRecords ?? [];

  let ikByteSize = 4; // uint32 ikCount
  for (const rec of ikRecords) {
    ikByteSize += 4 + 1 + 4 + rec.ikStates.length * 21;
  }

  const totalSize =
    30 + // magic
    20 + // modelName
    4 + bones.length * 111 +
    4 + morphs.length * 23 +
    4 + cameras.length * 61 +
    4 + // lightCount = 0
    4 + // selfShadowCount = 0
    ikByteSize;

  const buffer = new ArrayBuffer(totalSize);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  // 1. Header (30 bytes) + Model Name (20 bytes)
  bytes.set(encodeShiftJisFixed('Vocaloid Motion Data 0002', 30), 0);
  bytes.set(encodeShiftJisFixed(params.modelName || 'Model', 20), 30);

  let offset = 50;

  // 2. Bone keyframes (111 bytes each)
  view.setUint32(offset, bones.length, true);
  offset += 4;
  const boneNameCache = new Map<string, Uint8Array>();

  for (let i = 0; i < bones.length; i++) {
    const b = bones[i];
    let nameBytes = boneNameCache.get(b.boneName);
    if (!nameBytes) {
      nameBytes = encodeShiftJisFixed(b.boneName, 15);
      boneNameCache.set(b.boneName, nameBytes);
    }
    bytes.set(nameBytes, offset);
    view.setUint32(offset + 15, Math.max(0, Math.round(b.frame)), true);
    view.setFloat32(offset + 19, Number.isFinite(b.position[0]) ? b.position[0] : 0, true);
    view.setFloat32(offset + 23, Number.isFinite(b.position[1]) ? b.position[1] : 0, true);
    view.setFloat32(offset + 27, Number.isFinite(b.position[2]) ? b.position[2] : 0, true);
    view.setFloat32(offset + 31, Number.isFinite(b.quaternion[0]) ? b.quaternion[0] : 0, true);
    view.setFloat32(offset + 35, Number.isFinite(b.quaternion[1]) ? b.quaternion[1] : 0, true);
    view.setFloat32(offset + 39, Number.isFinite(b.quaternion[2]) ? b.quaternion[2] : 0, true);
    view.setFloat32(offset + 43, Number.isFinite(b.quaternion[3]) ? b.quaternion[3] : 1, true);
    bytes.set(b.interpolation && b.interpolation.length === 64 ? b.interpolation : LINEAR_BONE_INTERP, offset + 47);
    offset += 111;
  }

  // 3. Morph keyframes (23 bytes each)
  view.setUint32(offset, morphs.length, true);
  offset += 4;
  const morphNameCache = new Map<string, Uint8Array>();

  for (let i = 0; i < morphs.length; i++) {
    const m = morphs[i];
    let nameBytes = morphNameCache.get(m.morphName);
    if (!nameBytes) {
      nameBytes = encodeShiftJisFixed(m.morphName, 15);
      morphNameCache.set(m.morphName, nameBytes);
    }
    bytes.set(nameBytes, offset);
    view.setUint32(offset + 15, Math.max(0, Math.round(m.frame)), true);
    const w = Number.isFinite(m.weight) ? Math.max(0, Math.min(1, m.weight)) : 0;
    view.setFloat32(offset + 19, w, true);
    offset += 23;
  }

  // 4. Camera keyframes (61 bytes each)
  view.setUint32(offset, cameras.length, true);
  offset += 4;
  for (let i = 0; i < cameras.length; i++) {
    const c = cameras[i];
    view.setUint32(offset, Math.max(0, Math.round(c.frame)), true);
    view.setFloat32(offset + 4, Number.isFinite(c.distance) ? c.distance : -20, true);
    view.setFloat32(offset + 8, Number.isFinite(c.position[0]) ? c.position[0] : 0, true);
    view.setFloat32(offset + 12, Number.isFinite(c.position[1]) ? c.position[1] : 10, true);
    view.setFloat32(offset + 16, Number.isFinite(c.position[2]) ? c.position[2] : 0, true);
    view.setFloat32(offset + 20, Number.isFinite(c.rotation[0]) ? c.rotation[0] : 0, true);
    view.setFloat32(offset + 24, Number.isFinite(c.rotation[1]) ? c.rotation[1] : 0, true);
    view.setFloat32(offset + 28, Number.isFinite(c.rotation[2]) ? c.rotation[2] : 0, true);
    bytes.set(
      c.interpolation && c.interpolation.length === 24 ? c.interpolation : LINEAR_CAMERA_INTERP,
      offset + 32
    );
    view.setUint32(offset + 56, Math.max(1, Math.min(135, Math.round(c.fov || 45))), true);
    view.setUint8(offset + 60, c.perspective ? 1 : 0);
    offset += 61;
  }

  // 5. Lights (0) & Self-shadows (0)
  view.setUint32(offset, 0, true);
  offset += 4;
  view.setUint32(offset, 0, true);
  offset += 4;

  // 6. Show / IK toggle records
  view.setUint32(offset, ikRecords.length, true);
  offset += 4;
  for (const rec of ikRecords) {
    view.setUint32(offset, Math.max(0, Math.round(rec.frame)), true);
    offset += 4;
    view.setUint8(offset, rec.show ? 1 : 0);
    offset += 1;
    view.setUint32(offset, rec.ikStates.length, true);
    offset += 4;
    for (const st of rec.ikStates) {
      bytes.set(encodeShiftJisFixed(st.boneName, 20), offset);
      offset += 20;
      view.setUint8(offset, st.enabled ? 1 : 0);
      offset += 1;
    }
  }

  return buffer;
}

/** 根据 restLandmarks 自动估算 PMX 模型手臂下垂 A-Pose 角度（度） */
function detectAPoseAngleDeg(restLm?: Record<string, [number, number, number]>): number {
  const DEFAULT_MMD_APOSE_DEG = 38;
  if (!restLm) return DEFAULT_MMD_APOSE_DEG;

  const lArm = restLm[StandardBone.LeftUpperArm] || restLm.leftUpperArm || restLm['左腕'];
  const lElbow = restLm[StandardBone.LeftLowerArm] || restLm.leftLowerArm || restLm['左ひじ'];
  const rArm = restLm[StandardBone.RightUpperArm] || restLm.rightUpperArm || restLm['右腕'];
  const rElbow = restLm[StandardBone.RightLowerArm] || restLm.rightLowerArm || restLm['右ひじ'];

  const angles: number[] = [];
  if (lArm && lElbow) {
    const dx = Math.abs(lElbow[0] - lArm[0]);
    const dy = lArm[1] - lElbow[1]; // 下垂为正
    if (dx > 1e-4 && dy > 0) {
      angles.push((Math.atan2(dy, dx) * 180) / Math.PI);
    }
  }
  if (rArm && rElbow) {
    const dx = Math.abs(rArm[0] - rElbow[0]);
    const dy = rArm[1] - rElbow[1];
    if (dx > 1e-4 && dy > 0) {
      angles.push((Math.atan2(dy, dx) * 180) / Math.PI);
    }
  }

  if (angles.length === 0) return DEFAULT_MMD_APOSE_DEG;
  const avg = angles.reduce((a, b) => a + b, 0) / angles.length;
  // 仅当源模型本身是标准 MMD A-Pose（20°~46°）时沿用该角度；T-Pose 或极端下垂的 GLB/FBX 默认补偿标准 MMD 38°
  if (avg < 20 || avg > 46) return DEFAULT_MMD_APOSE_DEG;
  return avg;
}

function getLmVec3(
  lm: Record<string, [number, number, number]> | undefined,
  keys: string[]
): THREE.Vector3 | null {
  if (!lm) return null;
  for (const k of keys) {
    const v = lm[k];
    if (v && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])) {
      return new THREE.Vector3(v[0], v[1], v[2]);
    }
  }
  return null;
}

/**
 * 提取纯 X 轴膝盖铰链弯曲四元数（Y=0, Z=0，严格限制在 [0.015, π-0.015]），
 * 与 PMX 模型的左/右ひざ单轴 IK 限位完全一致，避免在 MMD / CCDIK 中出现膝盖内扣或翻转。
 */
function extractKneeHingeX(q: THREE.Quaternion, out: THREE.Quaternion): THREE.Quaternion {
  const euler = new THREE.Euler().setFromQuaternion(q, 'XYZ');
  const clampedX = Math.max(0.015, Math.min(Math.PI - 0.015, euler.x));
  return out.setFromAxisAngle(_xAxis, clampedX);
}

const _xAxis = new THREE.Vector3(1, 0, 0);

function sampleSegmentAtTime(times: number[], targetT: number): { i0: number; i1: number; alpha: number } {
  const n = times.length;
  if (n <= 1 || targetT <= times[0]) return { i0: 0, i1: 0, alpha: 0 };
  if (targetT >= times[n - 1]) return { i0: n - 1, i1: n - 1, alpha: 0 };

  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= targetT) lo = mid;
    else hi = mid;
  }
  const span = times[hi] - times[lo];
  const alpha = span > 1e-7 ? Math.max(0, Math.min(1, (targetT - times[lo]) / span)) : 0;
  return { i0: lo, i1: hi, alpha };
}

function sampleVec3(arr: number[], i0: number, i1: number, alpha: number, out: THREE.Vector3): THREE.Vector3 {
  const a0 = i0 * 3;
  const a1 = i1 * 3;
  if (i0 === i1 || alpha <= 1e-6) {
    return out.set(arr[a0] ?? 0, arr[a0 + 1] ?? 0, arr[a0 + 2] ?? 0);
  }
  return out.set(
    arr[a0] + (arr[a1] - arr[a0]) * alpha,
    arr[a0 + 1] + (arr[a1 + 1] - arr[a0 + 1]) * alpha,
    arr[a0 + 2] + (arr[a1 + 2] - arr[a0 + 2]) * alpha
  );
}

const _qSampleA = new THREE.Quaternion();
const _qSampleB = new THREE.Quaternion();

function sampleQuat(arr: number[], i0: number, i1: number, alpha: number, out: THREE.Quaternion): THREE.Quaternion {
  const a0 = i0 * 4;
  const a1 = i1 * 4;
  _qSampleA.set(arr[a0] ?? 0, arr[a0 + 1] ?? 0, arr[a0 + 2] ?? 0, arr[a0 + 3] ?? 1).normalize();
  if (i0 === i1 || alpha <= 1e-6) {
    return out.copy(_qSampleA);
  }
  _qSampleB.set(arr[a1] ?? 0, arr[a1 + 1] ?? 0, arr[a1 + 2] ?? 0, arr[a1 + 3] ?? 1).normalize();
  return out.copy(_qSampleA).slerp(_qSampleB, alpha).normalize();
}

/** Three.js 右手系位置 -> MMD 左手系位置 */
function rhPosToMmd(x: number, y: number, z: number): [number, number, number] {
  return [x, y, -z];
}

/** Three.js 右手系四元数 -> MMD 左手系四元数（与 mmd-parser leftToRightQuaternion 严格互逆） */
function rhQuatToMmd(q: THREE.Quaternion): [number, number, number, number] {
  return [-q.x, -q.y, q.z, q.w];
}

function optimizeBoneTrack(records: VmdBoneKeyframeRecord[]): VmdBoneKeyframeRecord[] {
  if (records.length <= 2) return records;
  const kept: VmdBoneKeyframeRecord[] = [records[0]];

  const isClose = (a: VmdBoneKeyframeRecord, b: VmdBoneKeyframeRecord): boolean => {
    const dp =
      Math.abs(a.position[0] - b.position[0]) +
      Math.abs(a.position[1] - b.position[1]) +
      Math.abs(a.position[2] - b.position[2]);
    if (dp > 2e-3) return false;
    const dot = Math.abs(
      a.quaternion[0] * b.quaternion[0] +
      a.quaternion[1] * b.quaternion[1] +
      a.quaternion[2] * b.quaternion[2] +
      a.quaternion[3] * b.quaternion[3]
    );
    return dot > 0.999995; // ~0.36 deg
  };

  for (let i = 1; i < records.length - 1; i++) {
    const prev = kept[kept.length - 1];
    const cur = records[i];
    const next = records[i + 1];
    if (!isClose(prev, cur) || !isClose(cur, next)) {
      kept.push(cur);
    }
  }
  kept.push(records[records.length - 1]);
  return kept;
}

function optimizeMorphTrack(records: VmdMorphKeyframeRecord[]): VmdMorphKeyframeRecord[] {
  if (records.length <= 2) return records;
  const kept: VmdMorphKeyframeRecord[] = [records[0]];
  for (let i = 1; i < records.length - 1; i++) {
    const prev = kept[kept.length - 1];
    const cur = records[i];
    const next = records[i + 1];
    if (Math.abs(cur.weight - prev.weight) > 1e-3 || Math.abs(next.weight - cur.weight) > 1e-3) {
      kept.push(cur);
    }
  }
  kept.push(records[records.length - 1]);
  return kept;
}

/**
 * 将已解算/剪辑/平滑/贴地/编辑表情后的 LandmarkData 回编为标准 MMD .vmd 二进制 Blob
 */
export async function exportMotionToVMD(
  json: LandmarkData,
  options?: VmdExportOptions
): Promise<Blob> {
  const { times, hipsPositions, quatTracksData } = solveAllHumanoidQuaternions(json);
  if (times.length === 0) {
    throw new Error('没有可回编为 VMD 的有效动作帧');
  }

  const legMode: VmdLegMode = options?.legMode ?? 'fk_ik';
  const includeExpressions = options?.includeExpressions ?? true;
  const includeFingers = options?.includeFingers ?? true;
  const optimizeKeyframes = options?.optimizeKeyframes ?? true;

  const aPoseDeg =
    options?.aPoseAngleDeg === undefined || options.aPoseAngleDeg === 'auto'
      ? detectAPoseAngleDeg(json.restLandmarks)
      : Math.max(0, Math.min(55, options.aPoseAngleDeg));
  const aPoseRad = THREE.MathUtils.degToRad(aPoseDeg);

  // A-Pose -> T-Pose 旋转补偿四元数 (左臂绕 +Z 抬起 +rad，右臂绕 +Z 抬起 -rad)
  const qAToTL = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), aPoseRad);
  const qAToTLInv = qAToTL.clone().invert();
  const qAToTR = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -aPoseRad);
  const qAToTRInv = qAToTR.clone().invert();

  // 标准 VMD 固定为 30fps 整数帧号
  const startTime = times[0];
  const duration = Math.max(0, times[times.length - 1] - startTime);
  const totalVmdFrames = Math.max(1, Math.round(duration * 30) + 1);

  // 校准 MMD 尺度 (mmdUnitsPerMeter) 与 Rest 骨盆/双足基准，确保 センター 与 左/右足ＩＫ 几何 1:1 咬合、不漂浮不跛脚
  const extData = json as LandmarkData & {
    smplDirectRotations?: unknown;
    rootPostProcess?: {
      centerMode?: string;
      autoGround?: boolean;
      clampFloor?: boolean;
      offsetX?: number;
      offsetY?: number;
      offsetZ?: number;
    };
  };
  const hasRootPostProcess = Boolean(
    extData.rootPostProcess &&
      (extData.rootPostProcess.centerMode !== 'none' ||
        extData.rootPostProcess.autoGround ||
        extData.rootPostProcess.clampFloor ||
        Math.abs(extData.rootPostProcess.offsetX ?? 0) > 1e-5 ||
        Math.abs(extData.rootPostProcess.offsetY ?? 0) > 1e-5 ||
        Math.abs(extData.rootPostProcess.offsetZ ?? 0) > 1e-5)
  );
  const usedSmplDirect = Boolean(extData.smplDirectRotations && !json.loopMode);

  const fkBones = createHumanoidBoneHierarchy();
  const DEFAULT_MMD_SCALE = 12.2;
  let mmdUnitsPerMeter = DEFAULT_MMD_SCALE;
  const restHipsSolved = new THREE.Vector3(0, 0.95, 0);
  const restLeftFootWorld = new THREE.Vector3();
  const restRightFootWorld = new THREE.Vector3();
  let hasExactRestFeet = false;

  if (!usedSmplDirect && json.frames.length > 0) {
    const f0 = json.frames[0].landmarks;
    const pPelvis0 =
      getLmVec3(f0, [StandardBone.Hips, 'hips', StandardBone.Root, 'root', 'センター']) ??
      new THREE.Vector3(0, 9.5, 0);
    const pLAnkle0Y = getLmVec3(f0, [StandardBone.LeftFoot, 'leftFoot', '左足首'])?.y ?? 1.0;
    const pRAnkle0Y = getLmVec3(f0, [StandardBone.RightFoot, 'rightFoot', '右足首'])?.y ?? 1.0;
    const ankleBaseY = (pLAnkle0Y + pRAnkle0Y) * 0.5;

    const rLm = json.restLandmarks;
    const rPelvis = getLmVec3(rLm, [StandardBone.Hips, 'hips', StandardBone.Root, 'root']);
    const rLHip = getLmVec3(rLm, [StandardBone.LeftUpperLeg, 'leftUpperLeg', '左足']);
    const rLKnee = getLmVec3(rLm, [StandardBone.LeftLowerLeg, 'leftLowerLeg', '左ひざ']);
    const rLFoot = getLmVec3(rLm, [StandardBone.LeftFoot, 'leftFoot', '左足首']);
    const rRHip = getLmVec3(rLm, [StandardBone.RightUpperLeg, 'rightUpperLeg', '右足']);
    const rRKnee = getLmVec3(rLm, [StandardBone.RightLowerLeg, 'rightLowerLeg', '右ひざ']);
    const rRFoot = getLmVec3(rLm, [StandardBone.RightFoot, 'rightFoot', '右足首']);

    const restSpan =
      rPelvis && (rLFoot || rRFoot)
        ? rPelvis.y - ((rLFoot?.y ?? rRFoot!.y) + (rRFoot?.y ?? rLFoot!.y)) * 0.5
        : 0;
    const mmdLegSpan = restSpan > 0.5 ? restSpan : Math.max(0.5, pPelvis0.y - ankleBaseY);
    const solverScaleFactor = 0.87 / mmdLegSpan;

    if (rPelvis && rLHip && rLKnee && rLFoot && rRHip && rRKnee && rRFoot) {
      const restHipCenter = new THREE.Vector3().addVectors(rLHip, rRHip).multiplyScalar(0.5);
      const restLegHeight = rPelvis.y - (rLFoot.y + rRFoot.y) * 0.5;

      // 若源模型本身是标准 MMD 尺度（骨盆到脚踝 9.5~16 MMD 单位），精确使用 1/solverScaleFactor 还原 1:1 步幅；
      // 若是归一化点云（~8.7）或米制 GLB/FBX，使用标准 MMD 尺度 12.2 匹配通用 MMD 模型腿长
      if (restLegHeight >= 9.5 && restLegHeight <= 16.5) {
        mmdUnitsPerMeter = 1 / solverScaleFactor;
      }

      // 将 FK 腿骨链长度对齐源骨架比例（竖直 T-Pose 段，与 solveLegAndFoot 输出完全一致）
      const lThighLen = Math.max(0.2, rLHip.distanceTo(rLKnee) * solverScaleFactor);
      const lShinLen = Math.max(0.2, rLKnee.distanceTo(rLFoot) * solverScaleFactor);
      const rThighLen = Math.max(0.2, rRHip.distanceTo(rRKnee) * solverScaleFactor);
      const rShinLen = Math.max(0.2, rRKnee.distanceTo(rRFoot) * solverScaleFactor);

      fkBones.leftUpperLeg.position.set(
        (rLHip.x - restHipCenter.x) * solverScaleFactor,
        (rLHip.y - rPelvis.y) * solverScaleFactor,
        (rLHip.z - restHipCenter.z) * solverScaleFactor
      );
      fkBones.leftLowerLeg.position.set(0, -lThighLen, 0);
      fkBones.leftFoot.position.set(0, -lShinLen, 0);

      fkBones.rightUpperLeg.position.set(
        (rRHip.x - restHipCenter.x) * solverScaleFactor,
        (rRHip.y - rPelvis.y) * solverScaleFactor,
        (rRHip.z - restHipCenter.z) * solverScaleFactor
      );
      fkBones.rightLowerLeg.position.set(0, -rThighLen, 0);
      fkBones.rightFoot.position.set(0, -rShinLen, 0);

      if (!hasRootPostProcess) {
        // 未启用后处理坐标平移时，严格扣除 PMX Rest Pose 自身的骨盆与脚踝基准偏移，避免整体前移或悬空
        restHipsSolved.set(
          restHipCenter.x * solverScaleFactor,
          0.08 + Math.max(0, rPelvis.y - ankleBaseY) * solverScaleFactor,
          restHipCenter.z * solverScaleFactor
        );
        restLeftFootWorld.set(
          rLFoot.x * solverScaleFactor,
          0.08 + (rLFoot.y - ankleBaseY) * solverScaleFactor,
          rLFoot.z * solverScaleFactor
        );
        restRightFootWorld.set(
          rRFoot.x * solverScaleFactor,
          0.08 + (rRFoot.y - ankleBaseY) * solverScaleFactor,
          rRFoot.z * solverScaleFactor
        );
        hasExactRestFeet = true;
      }
    }
  }

  if (!hasExactRestFeet) {
    fkBones.hips.position.copy(restHipsSolved);
    fkBones.hips.quaternion.set(0, 0, 0, 1);
    fkBones.leftUpperLeg.quaternion.set(0, 0, 0, 1);
    fkBones.leftLowerLeg.quaternion.set(0, 0, 0, 1);
    fkBones.leftFoot.quaternion.set(0, 0, 0, 1);
    fkBones.rightUpperLeg.quaternion.set(0, 0, 0, 1);
    fkBones.rightLowerLeg.quaternion.set(0, 0, 0, 1);
    fkBones.rightFoot.quaternion.set(0, 0, 0, 1);
    fkBones.hips.updateMatrixWorld(true);
    fkBones.leftFoot.getWorldPosition(restLeftFootWorld);
    fkBones.rightFoot.getWorldPosition(restRightFootWorld);

    // VRMA / SMPL 直通模式下 normalizePointCloudFrames 会将脚踝最低点对齐到 Y=0，
    // 同步平移 restHipsSolved 与 restFootWorld 的 Y 基准（保持骨盆-脚踝间距不变）避免整体下沉
    if (usedSmplDirect && !hasRootPostProcess && times.length > 0) {
      let minAnkleY = Infinity;
      const sampleStep = Math.max(1, Math.floor(times.length / 60));
      const tmpPos = new THREE.Vector3();
      const qLUpper = quatTracksData.leftUpperLeg;
      const qLLower = quatTracksData.leftLowerLeg;
      const qLFoot = quatTracksData.leftFoot;
      const qRUpper = quatTracksData.rightUpperLeg;
      const qRLower = quatTracksData.rightLowerLeg;
      const qRFoot = quatTracksData.rightFoot;
      const qHips = quatTracksData.hips;

      for (let i = 0; i < times.length; i += sampleStep) {
        sampleVec3(hipsPositions, i, i, 0, fkBones.hips.position);
        if (qHips && qHips.length >= 4) sampleQuat(qHips, i, i, 0, fkBones.hips.quaternion);
        if (qLUpper && qLUpper.length >= 4) sampleQuat(qLUpper, i, i, 0, fkBones.leftUpperLeg.quaternion);
        if (qLLower && qLLower.length >= 4) sampleQuat(qLLower, i, i, 0, fkBones.leftLowerLeg.quaternion);
        if (qLFoot && qLFoot.length >= 4) sampleQuat(qLFoot, i, i, 0, fkBones.leftFoot.quaternion);
        if (qRUpper && qRUpper.length >= 4) sampleQuat(qRUpper, i, i, 0, fkBones.rightUpperLeg.quaternion);
        if (qRLower && qRLower.length >= 4) sampleQuat(qRLower, i, i, 0, fkBones.rightLowerLeg.quaternion);
        if (qRFoot && qRFoot.length >= 4) sampleQuat(qRFoot, i, i, 0, fkBones.rightFoot.quaternion);
        fkBones.hips.updateMatrixWorld(true);
        fkBones.leftFoot.getWorldPosition(tmpPos);
        if (tmpPos.y < minAnkleY) minAnkleY = tmpPos.y;
        fkBones.rightFoot.getWorldPosition(tmpPos);
        if (tmpPos.y < minAnkleY) minAnkleY = tmpPos.y;
      }

      const restFootY = (restLeftFootWorld.y + restRightFootWorld.y) * 0.5;
      const deltaY = minAnkleY - restFootY;
      if (Number.isFinite(deltaY) && Math.abs(deltaY) > 0.015 && Math.abs(deltaY) < 0.45) {
        restHipsSolved.y += deltaY;
        restLeftFootWorld.y += deltaY;
        restRightFootWorld.y += deltaY;
      }
    }
  }

  const trackByBone = new Map<string, VmdBoneKeyframeRecord[]>();
  const prevMmdQuatByBone = new Map<string, THREE.Quaternion>();

  const pushBoneFrame = (
    mmdBoneName: string,
    frame: number,
    posMmd: [number, number, number],
    qRh: THREE.Quaternion
  ) => {
    const qMmd = new THREE.Quaternion(...rhQuatToMmd(qRh)).normalize();
    const prev = prevMmdQuatByBone.get(mmdBoneName);
    if (prev && prev.dot(qMmd) < 0) {
      qMmd.set(-qMmd.x, -qMmd.y, -qMmd.z, -qMmd.w);
    }
    prevMmdQuatByBone.set(mmdBoneName, qMmd.clone());

    let list = trackByBone.get(mmdBoneName);
    if (!list) {
      list = [];
      trackByBone.set(mmdBoneName, list);
    }
    list.push({
      boneName: mmdBoneName,
      frame,
      position: posMmd,
      quaternion: [qMmd.x, qMmd.y, qMmd.z, qMmd.w],
    });
  };

  const zeroPos: [number, number, number] = [0, 0, 0];
  const identityQ = new THREE.Quaternion(0, 0, 0, 1);

  const hipsPos = new THREE.Vector3();
  const frameQuats: Record<HumanoidBoneName, THREE.Quaternion> = {} as Record<HumanoidBoneName, THREE.Quaternion>;
  HUMANOID_BONES.forEach((b) => {
    frameQuats[b] = new THREE.Quaternion();
  });

  const qSpineCombined = new THREE.Quaternion();
  const qChestCombined = new THREE.Quaternion();
  const qConjugated = new THREE.Quaternion();
  const qKneeHinge = new THREE.Quaternion();
  const wPos = new THREE.Vector3();
  const wQuat = new THREE.Quaternion();

  // 收集活跃表情名称
  const activeExprNames = new Set<string>();
  if (includeExpressions) {
    for (const f of json.frames) {
      if (!f.expressions) continue;
      for (const [k, v] of Object.entries(f.expressions)) {
        if (Math.abs(v) > 1e-4) activeExprNames.add(k);
      }
    }
  }
  const morphTrackMap = new Map<string, VmdMorphKeyframeRecord[]>();

  for (let f = 0; f < totalVmdFrames; f++) {
    const t = startTime + f / 30;
    const { i0, i1, alpha } = sampleSegmentAtTime(times, t);

    sampleVec3(hipsPositions, i0, i1, alpha, hipsPos);
    for (const bName of HUMANOID_BONES) {
      const arr = quatTracksData[bName];
      if (arr && arr.length >= 4) {
        sampleQuat(arr, i0, i1, alpha, frameQuats[bName]);
      } else {
        frameQuats[bName].set(0, 0, 0, 1);
      }
    }

    // 1. センター (Center): 骨盆相对 Rest Pose 的精确平移
    const centerPosMmd = rhPosToMmd(
      (hipsPos.x - restHipsSolved.x) * mmdUnitsPerMeter,
      (hipsPos.y - restHipsSolved.y) * mmdUnitsPerMeter,
      (hipsPos.z - restHipsSolved.z) * mmdUnitsPerMeter
    );
    pushBoneFrame('センター', f, centerPosMmd, identityQ);

    // 2. 下半身 (Hips 旋转)
    pushBoneFrame('下半身', f, zeroPos, frameQuats.hips);

    // 3. 上半身 (MMD 中上半身与下半身同为センター/腰子骨，需乘以 Q_hips)
    qSpineCombined.copy(frameQuats.hips).multiply(frameQuats.spine).normalize();
    pushBoneFrame('上半身', f, zeroPos, qSpineCombined);

    // 4. 上半身2 (合并 chest * upperChest)
    qChestCombined.copy(frameQuats.chest).multiply(frameQuats.upperChest).normalize();
    pushBoneFrame('上半身2', f, zeroPos, qChestCombined);

    // 5. 其余骨骼（含手臂 A-Pose 共轭补偿 + 双腿 FK/IK 分流）
    for (const bName of HUMANOID_BONES) {
      if (bName === 'hips' || bName === 'spine' || bName === 'chest' || bName === 'upperChest') {
        continue;
      }
      if (!includeFingers && FINGER_BONES.has(bName)) continue;
      const mmdName = HUMANOID_TO_MMD_BONE[bName];
      if (!mmdName) continue;

      // 在 FK+IK 模式下：
      // - 左/右足 保留 FK 旋转作为膝盖极向量引导（防止深蹲/旋转时膝盖内扣或反转）
      // - 左/右ひざ 仅输出严格 X 轴单自由度铰链角（杜绝 MMD 膝关节扭曲）
      // - 左/右足首 与 左/右つま先 由 左/右足ＩＫ 的旋转通过其子骨 左/右つま先ＩＫ 统一驱动，不叠加双重脚踝旋转
      if (legMode === 'fk_ik') {
        if (bName === 'leftFoot' || bName === 'rightFoot' || bName === 'leftToes' || bName === 'rightToes') {
          continue;
        }
        if (bName === 'leftLowerLeg' || bName === 'rightLowerLeg') {
          pushBoneFrame(mmdName, f, zeroPos, extractKneeHingeX(frameQuats[bName], qKneeHinge));
          continue;
        }
      }

      let qOut = frameQuats[bName];
      if (aPoseRad > 1e-4) {
        if (bName === 'leftUpperArm') {
          // 父骨左肩无 A-Pose 偏移，左腕自身需把 A-Pose 抬升至 T-Pose
          qConjugated.copy(qOut).multiply(qAToTL).normalize();
          qOut = qConjugated;
        } else if (LEFT_ARM_CHAIN.has(bName)) {
          qConjugated.copy(qAToTLInv).multiply(qOut).multiply(qAToTL).normalize();
          qOut = qConjugated;
        } else if (bName === 'rightUpperArm') {
          qConjugated.copy(qOut).multiply(qAToTR).normalize();
          qOut = qConjugated;
        } else if (RIGHT_ARM_CHAIN.has(bName)) {
          qConjugated.copy(qAToTRInv).multiply(qOut).multiply(qAToTR).normalize();
          qOut = qConjugated;
        }
      }

      pushBoneFrame(mmdName, f, zeroPos, qOut);
    }

    // 6. 双足 IK 同步：
    //    - 左/右足ＩＫ 写入精确脚踝世界位移 + 脚部世界朝向旋转
    //    - 注意：PMX 中 左/右つま先ＩＫ 是 左/右足ＩＫ 的子骨！严禁再写入世界位移（否则会产生双重平移导致脚踝反折），
    //      保持其局部 [0,0,0] 随 左/右足ＩＫ 刚性旋转即可让脚尖 IK 精确还原脚掌朝向。
    if (legMode === 'fk_ik') {
      fkBones.hips.position.copy(hipsPos);
      fkBones.hips.quaternion.copy(frameQuats.hips);
      fkBones.leftUpperLeg.quaternion.copy(frameQuats.leftUpperLeg);
      fkBones.leftLowerLeg.quaternion.copy(frameQuats.leftLowerLeg);
      fkBones.leftFoot.quaternion.copy(frameQuats.leftFoot);
      fkBones.rightUpperLeg.quaternion.copy(frameQuats.rightUpperLeg);
      fkBones.rightLowerLeg.quaternion.copy(frameQuats.rightLowerLeg);
      fkBones.rightFoot.quaternion.copy(frameQuats.rightFoot);
      fkBones.hips.updateMatrixWorld(true);

      fkBones.leftFoot.getWorldPosition(wPos);
      fkBones.leftFoot.getWorldQuaternion(wQuat);
      pushBoneFrame(
        '左足ＩＫ',
        f,
        rhPosToMmd(
          (wPos.x - restLeftFootWorld.x) * mmdUnitsPerMeter,
          (wPos.y - restLeftFootWorld.y) * mmdUnitsPerMeter,
          (wPos.z - restLeftFootWorld.z) * mmdUnitsPerMeter
        ),
        wQuat
      );

      fkBones.rightFoot.getWorldPosition(wPos);
      fkBones.rightFoot.getWorldQuaternion(wQuat);
      pushBoneFrame(
        '右足ＩＫ',
        f,
        rhPosToMmd(
          (wPos.x - restRightFootWorld.x) * mmdUnitsPerMeter,
          (wPos.y - restRightFootWorld.y) * mmdUnitsPerMeter,
          (wPos.z - restRightFootWorld.z) * mmdUnitsPerMeter
        ),
        wQuat
      );
    }

    // 7. 表情 Morph 轨回编（自动将 VRM 预设转为标准 MMD 日文 Morph 名）
    if (includeExpressions && activeExprNames.size > 0) {
      const expr0 = json.frames[i0]?.expressions;
      const expr1 = json.frames[i1]?.expressions;
      activeExprNames.forEach((exprKey) => {
        const w0 = expr0?.[exprKey] ?? 0;
        const w1 = expr1?.[exprKey] ?? 0;
        const w = Math.max(0, Math.min(1, w0 + (w1 - w0) * alpha));
        const mmdMorphName = VRM_PRESET_TO_MMD_MORPH[exprKey] || exprKey;
        let list = morphTrackMap.get(mmdMorphName);
        if (!list) {
          list = [];
          morphTrackMap.set(mmdMorphName, list);
        }
        list.push({ morphName: mmdMorphName, frame: f, weight: w });
      });
    }
  }

  const finalBones: VmdBoneKeyframeRecord[] = [];
  trackByBone.forEach((records) => {
    const processed = optimizeKeyframes ? optimizeBoneTrack(records) : records;
    for (let i = 0; i < processed.length; i++) finalBones.push(processed[i]);
  });

  const finalMorphs: VmdMorphKeyframeRecord[] = [];
  morphTrackMap.forEach((records) => {
    const processed = optimizeKeyframes ? optimizeMorphTrack(records) : records;
    for (let i = 0; i < processed.length; i++) finalMorphs.push(processed[i]);
  });

  const ikEnabled = legMode === 'fk_ik';
  const ikRecords: VmdIkStateRecord[] = [
    {
      frame: 0,
      show: true,
      ikStates: [
        { boneName: '左足ＩＫ', enabled: ikEnabled },
        { boneName: '右足ＩＫ', enabled: ikEnabled },
        { boneName: '左つま先ＩＫ', enabled: ikEnabled },
        { boneName: '右つま先ＩＫ', enabled: ikEnabled },
      ],
    },
  ];

  const buffer = writeVmdBinary({
    modelName: options?.modelName || 'RetargetedModel',
    bones: finalBones,
    morphs: finalMorphs,
    ikRecords,
  });

  return new Blob([buffer], { type: 'application/octet-stream' });
}

/**
 * 将解算后的相机数据回编为标准 MMD 镜头 .vmd 二进制 Blob
 */
export async function exportCameraToVMD(
  cameraData: CameraAnimationData,
  startFrame = 0,
  endFrame?: number
): Promise<Blob> {
  const eFrame =
    endFrame !== undefined
      ? Math.min(endFrame, cameraData.frames.length - 1)
      : cameraData.frames.length - 1;
  const sFrame = Math.max(0, Math.min(startFrame, eFrame));
  const subFrames = cameraData.frames.slice(sFrame, eFrame + 1);

  if (subFrames.length === 0) {
    throw new Error('没有可导出的相机帧数据');
  }

  const startTime = subFrames[0].time;
  const duration = Math.max(0, subFrames[subFrames.length - 1].time - startTime);
  const totalVmdFrames = Math.max(1, Math.round(duration * 30) + 1);
  const srcTimes = subFrames.map((f) => f.time - startTime);

  const cameras: VmdCameraKeyframeRecord[] = [];
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const forward = new THREE.Vector3();
  const target = new THREE.Vector3();
  const euler = new THREE.Euler(0, 0, 0, 'XYZ');

  const VIRTUAL_DISTANCE = 20;

  for (let f = 0; f < totalVmdFrames; f++) {
    const t = f / 30;
    const { i0, i1, alpha } = sampleSegmentAtTime(srcTimes, t);
    const f0 = subFrames[i0];
    const f1 = subFrames[i1];

    pos.copy(f0.position).lerp(f1.position, alpha);
    quat.copy(f0.quaternion).slerp(f1.quaternion, alpha).normalize();
    const fov = f0.fov + (f1.fov - f0.fov) * alpha;

    // 相机沿本地 -Z 观察；设焦距距离 -20，计算注视点 target = pos + forward * 20
    forward.set(0, 0, -1).applyQuaternion(quat).normalize();
    target.copy(pos).addScaledVector(forward, VIRTUAL_DISTANCE);

    // 与 mmd-parser leftToRightEuler + MMDLoader.buildCameraAnimation 严格互逆
    euler.setFromQuaternion(quat, 'XYZ');
    const vmdRot: [number, number, number] = [euler.x, euler.y, -euler.z];
    const vmdTarget: [number, number, number] = [target.x, target.y, -target.z];

    cameras.push({
      frame: f,
      distance: -VIRTUAL_DISTANCE,
      position: vmdTarget,
      rotation: vmdRot,
      fov: Math.round(Math.max(1, Math.min(135, fov || 45))),
      perspective: 0,
    });
  }

  const buffer = writeVmdBinary({
    modelName: 'カメラ・照明',
    cameras,
  });

  return new Blob([buffer], { type: 'application/octet-stream' });
}
