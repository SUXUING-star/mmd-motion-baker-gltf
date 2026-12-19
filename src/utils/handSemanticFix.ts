// src/utils/handSemanticFix.ts
import * as THREE from 'three';
import { resolveModelBones, StandardBone } from '../types/boneMapping';
import { LandmarkData, LandmarkFrame } from '../types/types';

export type HandSemanticFixMode = 'hybrid' | 'contact' | 'semantic';
export type ReferenceRigPreset = 'tda_female' | 'tall_adult' | 'male' | 'custom';

export interface HandSemanticFixConfig {
  enabled: boolean;
  mode: HandSemanticFixMode;
  /** 修正强度 0 ~ 1 */
  strength: number;
  /** 双手合十/接触判定阈值（相对于目标臂长的比例换算为米，默认 0.16m） */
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
  tda_female: 0.70,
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
  refShoulderToArmRatio: 0.70,
  minClearanceM: 0.06,
};

export interface HandSemanticFrameMetric {
  frame: number;
  /** 全部换算到目标 PMX 臂长等效米（方便直观读 cm） */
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
  /** 比例诊断：肩宽/臂长比 */
  sourceShoulderToArm: number;
  targetShoulderToArm: number;
  targetArmLenM: number;
  frames: HandSemanticFrameMetric[];
}

const KEYS = {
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

const LEFT_HAND_PREFIXES = ['leftThumb', 'leftIndex', 'leftMiddle', 'leftRing', 'leftLittle', '左親指', '左人指', '左中指', '左薬指', '左小指', '左ダミー'];
const RIGHT_HAND_PREFIXES = ['rightThumb', 'rightIndex', 'rightMiddle', 'rightRing', 'rightLittle', '右親指', '右人指', '右中指', '右薬指', '右小指', '右ダミー'];

const MAX_SHOULDER_ASSIST_RAD = THREE.MathUtils.degToRad(14);
const DRIFT_FLAG_THRESHOLD_M = 0.025;
/** 用于把 MMD 单位统一展示为等效米（人体平均臂长 ~0.46m） */
const DISPLAY_ARM_REF_M = 0.46;

export function isHandSemanticFixActive(cfg?: HandSemanticFixConfig | null): boolean {
  return Boolean(cfg && cfg.enabled && cfg.strength > 1e-4);
}

/**
 * 从 Target PMX 网格直接提取静止绑定姿态关键点（非 VMD 模式必用，避免误用源动作 restLandmarks）
 */
export function extractTargetRestLandmarksFromMesh(
  mesh: THREE.SkinnedMesh
): Record<string, [number, number, number]> {
  const boneMap = resolveModelBones(mesh);
  const wp = new THREE.Vector3();
  const out: Record<string, [number, number, number]> = {};
  mesh.updateMatrixWorld(true);
  boneMap.forEach((bone, stdName) => {
    bone.getWorldPosition(wp);
    const pt: [number, number, number] = [
      Number(wp.x.toFixed(4)),
      Number(wp.y.toFixed(4)),
      Number(wp.z.toFixed(4)),
    ];
    out[stdName] = pt;
    out[bone.name] = pt;
  });
  return out;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (Math.abs(edge1 - edge0) < 1e-6) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[m - 1] + s[m]) * 0.5 : s[m];
}

function getLmVec(
  lm: Record<string, [number, number, number]> | undefined,
  keys: string[],
  out: THREE.Vector3
): boolean {
  if (!lm) return false;
  for (const k of keys) {
    const p = lm[k];
    if (p && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2])) {
      out.set(p[0], p[1], p[2]);
      return true;
    }
  }
  return false;
}

function setLmAliases(
  lm: Record<string, [number, number, number]>,
  keys: string[],
  v: THREE.Vector3
): void {
  const arr: [number, number, number] = [
    Number(v.x.toFixed(4)),
    Number(v.y.toFixed(4)),
    Number(v.z.toFixed(4)),
  ];
  for (const k of keys) {
    if (k in lm) lm[k] = arr;
  }
}

function shiftHandFingerLandmarks(
  lm: Record<string, [number, number, number]>,
  isLeft: boolean,
  delta: THREE.Vector3
): void {
  if (delta.lengthSq() < 1e-10) return;
  const prefixes = isLeft ? LEFT_HAND_PREFIXES : RIGHT_HAND_PREFIXES;
  for (const key of Object.keys(lm)) {
    if (prefixes.some((p) => key.startsWith(p))) {
      const p = lm[key];
      if (!p) continue;
      lm[key] = [
        Number((p[0] + delta.x).toFixed(4)),
        Number((p[1] + delta.y).toFixed(4)),
        Number((p[2] + delta.z).toFixed(4)),
      ];
    }
  }
}

interface OrthoBasis {
  origin: THREE.Vector3;
  side: THREE.Vector3;
  up: THREE.Vector3;
  fwd: THREE.Vector3;
}

function makeBasis(
  origin: THREE.Vector3,
  sideRaw: THREE.Vector3,
  upRaw: THREE.Vector3
): OrthoBasis | null {
  if (sideRaw.lengthSq() < 1e-8 || upRaw.lengthSq() < 1e-8) return null;
  const side = sideRaw.clone().normalize();
  const fwd = new THREE.Vector3().crossVectors(side, upRaw);
  if (fwd.lengthSq() < 1e-8) return null;
  fwd.normalize();
  const up = new THREE.Vector3().crossVectors(fwd, side).normalize();
  return { origin: origin.clone(), side, up, fwd };
}

function worldToBasis(
  p: THREE.Vector3,
  basis: OrthoBasis,
  isPoint: boolean,
  out: THREE.Vector3
): THREE.Vector3 {
  const vx = isPoint ? p.x - basis.origin.x : p.x;
  const vy = isPoint ? p.y - basis.origin.y : p.y;
  const vz = isPoint ? p.z - basis.origin.z : p.z;
  return out.set(
    vx * basis.side.x + vy * basis.side.y + vz * basis.side.z,
    vx * basis.up.x + vy * basis.up.y + vz * basis.up.z,
    vx * basis.fwd.x + vy * basis.fwd.y + vz * basis.fwd.z
  );
}

function basisToWorld(
  local: THREE.Vector3,
  basis: OrthoBasis,
  isPoint: boolean,
  out: THREE.Vector3
): THREE.Vector3 {
  out.set(
    local.x * basis.side.x + local.y * basis.up.x + local.z * basis.fwd.x,
    local.x * basis.side.y + local.y * basis.up.y + local.z * basis.fwd.y,
    local.x * basis.side.z + local.y * basis.up.z + local.z * basis.fwd.z
  );
  if (isPoint) out.add(basis.origin);
  return out;
}

interface RigProps {
  l1: number;
  l2: number;
  armLen: number;
  shoulderSpan: number;
  shoulderToArm: number;
  /** leftUpperArm 相对于 upperChest 的局部坐标 */
  lUpperLocal: THREE.Vector3;
  rUpperLocal: THREE.Vector3;
}

function measureRigProps(
  restLm: Record<string, [number, number, number]> | undefined,
  frames: LandmarkFrame[]
): RigProps {
  const l1s: number[] = [];
  const l2s: number[] = [];
  const spans: number[] = [];
  const lLocalXs: number[] = [];
  const lLocalYs: number[] = [];
  const lLocalZs: number[] = [];

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const d = new THREE.Vector3();
  const uc = new THREE.Vector3();
  const hd = new THREE.Vector3();
  const hp = new THREE.Vector3();
  const tmp = new THREE.Vector3();

  const inspect = (lm?: Record<string, [number, number, number]>) => {
    if (!lm) return;
    if (getLmVec(lm, KEYS.leftUpperArm, a) && getLmVec(lm, KEYS.leftLowerArm, b)) {
      const len = a.distanceTo(b);
      if (len > 1e-4) l1s.push(len);
    }
    if (getLmVec(lm, KEYS.rightUpperArm, a) && getLmVec(lm, KEYS.rightLowerArm, b)) {
      const len = a.distanceTo(b);
      if (len > 1e-4) l1s.push(len);
    }
    if (getLmVec(lm, KEYS.leftLowerArm, b) && getLmVec(lm, KEYS.leftHand, c)) {
      const len = b.distanceTo(c);
      if (len > 1e-4) l2s.push(len);
    }
    if (getLmVec(lm, KEYS.rightLowerArm, b) && getLmVec(lm, KEYS.rightHand, c)) {
      const len = b.distanceTo(c);
      if (len > 1e-4) l2s.push(len);
    }
    if (getLmVec(lm, KEYS.leftUpperArm, a) && getLmVec(lm, KEYS.rightUpperArm, d)) {
      const span = a.distanceTo(d);
      if (span > 1e-4) spans.push(span);

      if (getLmVec(lm, KEYS.upperChest, uc)) {
        const upRaw =
          getLmVec(lm, KEYS.head, hd) || getLmVec(lm, KEYS.neck, hd)
            ? new THREE.Vector3().subVectors(hd, uc)
            : getLmVec(lm, KEYS.hips, hp)
              ? new THREE.Vector3().subVectors(uc, hp)
              : new THREE.Vector3(0, 1, 0);
        const basis = makeBasis(uc, new THREE.Vector3().subVectors(a, d), upRaw);
        if (basis) {
          worldToBasis(a, basis, true, tmp);
          lLocalXs.push(tmp.x);
          lLocalYs.push(tmp.y);
          lLocalZs.push(tmp.z);
        }
      }
    }
  };

  if (restLm) inspect(restLm);
  const step = Math.max(1, Math.floor(frames.length / 24));
  for (let i = 0; i < frames.length; i += step) {
    inspect(frames[i].landmarks);
  }

  const l1 = l1s.length > 0 ? median(l1s) : 2.8;
  const l2 = l2s.length > 0 ? median(l2s) : 2.6;
  const armLen = Math.max(1e-3, l1 + l2);
  const shoulderSpan = spans.length > 0 ? median(spans) : armLen * 0.7;
  const lx = lLocalXs.length > 0 ? median(lLocalXs) : shoulderSpan * 0.5;
  const ly = lLocalYs.length > 0 ? median(lLocalYs) : armLen * 0.08;
  const lz = lLocalZs.length > 0 ? median(lLocalZs) : 0;

  return {
    l1,
    l2,
    armLen,
    shoulderSpan,
    shoulderToArm: shoulderSpan / armLen,
    lUpperLocal: new THREE.Vector3(Math.abs(lx), ly, lz),
    rUpperLocal: new THREE.Vector3(-Math.abs(lx), ly, lz),
  };
}

interface ArmPoseWorld {
  pShoulder: THREE.Vector3;
  pUpperArm: THREE.Vector3;
  pElbow: THREE.Vector3;
  pWrist: THREE.Vector3;
  hasShoulder: boolean;
}

interface BodyPoseWorld {
  basis: OrthoBasis;
  left: ArmPoseWorld;
  right: ArmPoseWorld;
}

function extractBodyPose(lm: Record<string, [number, number, number]>): BodyPoseWorld | null {
  const pLU = new THREE.Vector3();
  const pRU = new THREE.Vector3();
  const pLL = new THREE.Vector3();
  const pRL = new THREE.Vector3();
  const pLH = new THREE.Vector3();
  const pRH = new THREE.Vector3();
  const pLS = new THREE.Vector3();
  const pRS = new THREE.Vector3();
  const pAnchor = new THREE.Vector3();
  const pHead = new THREE.Vector3();
  const pHips = new THREE.Vector3();

  if (
    !getLmVec(lm, KEYS.leftUpperArm, pLU) ||
    !getLmVec(lm, KEYS.leftLowerArm, pLL) ||
    !getLmVec(lm, KEYS.leftHand, pLH) ||
    !getLmVec(lm, KEYS.rightUpperArm, pRU) ||
    !getLmVec(lm, KEYS.rightLowerArm, pRL) ||
    !getLmVec(lm, KEYS.rightHand, pRH)
  ) {
    return null;
  }

  const hasLS = getLmVec(lm, KEYS.leftShoulder, pLS);
  const hasRS = getLmVec(lm, KEYS.rightShoulder, pRS);

  if (!getLmVec(lm, KEYS.upperChest, pAnchor)) {
    pAnchor.addVectors(pLU, pRU).multiplyScalar(0.5);
  }

  const sideRaw = new THREE.Vector3().subVectors(pLU, pRU);
  let upRaw = new THREE.Vector3(0, 1, 0);
  if (getLmVec(lm, KEYS.head, pHead) || getLmVec(lm, KEYS.neck, pHead)) {
    const c = new THREE.Vector3().subVectors(pHead, pAnchor);
    if (c.lengthSq() > 1e-5) upRaw = c;
  } else if (getLmVec(lm, KEYS.hips, pHips)) {
    const c = new THREE.Vector3().subVectors(pAnchor, pHips);
    if (c.lengthSq() > 1e-5) upRaw = c;
  }

  const basis = makeBasis(pAnchor, sideRaw, upRaw);
  if (!basis) return null;

  return {
    basis,
    left: {
      pShoulder: hasLS ? pLS : pAnchor.clone().lerp(pLU, 0.45),
      pUpperArm: pLU,
      pElbow: pLL,
      pWrist: pLH,
      hasShoulder: hasLS,
    },
    right: {
      pShoulder: hasRS ? pRS : pAnchor.clone().lerp(pRU, 0.45),
      pUpperArm: pRU,
      pElbow: pRL,
      pWrist: pRH,
      hasShoulder: hasRS,
    },
  };
}

/**
 * 极面保持型 2-Bone Arm IK（基于 Target PMX 真实骨长 + 可选肩部微辅助）
 */
function solveTargetArmIkPositions(
  arm: ArmPoseWorld,
  basis: OrthoBasis,
  pRawTarget: THREE.Vector3,
  isLeft: boolean,
  shoulderAssist: number
): { pUpperArm: THREE.Vector3; pElbow: THREE.Vector3; pWrist: THREE.Vector3; shoulderMoved: boolean } {
  const curUpperVec = new THREE.Vector3().subVectors(arm.pElbow, arm.pUpperArm);
  const curForeVec = new THREE.Vector3().subVectors(arm.pWrist, arm.pElbow);
  const L1 = Math.max(1e-4, curUpperVec.length());
  const L2 = Math.max(1e-4, curForeVec.length());
  const maxReach = (L1 + L2) * 0.996;
  const minReach = Math.abs(L1 - L2) + (L1 + L2) * 0.06;

  const pUpperArmNew = arm.pUpperArm.clone();
  let shoulderMoved = false;

  // 超臂展时极小幅度旋转肩关节前探/收拢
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
          const q = new THREE.Quaternion().setFromAxisAngle(axis, applyAngle);
          pUpperArmNew.copy(arm.pShoulder).add(armOff.applyQuaternion(q));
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

  // 从原手臂提取肘部极面并随目标方向平滑旋转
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

  const newElbowPos = pUpperArmNew.clone().addScaledVector(newUpperDir, L1);
  const newWristPos = pUpperArmNew.clone().addScaledVector(targetDir, dTarget);

  return {
    pUpperArm: pUpperArmNew,
    pElbow: newElbowPos,
    pWrist: newWristPos,
    shoulderMoved,
  };
}

/**
 * 按时间戳在原版参考 PMX 帧序列中线性插值采样（防止首尾静止帧裁剪造成帧号偏移）
 */
function sampleLandmarksAtTime(
  sourceData: LandmarkData,
  t: number
): Record<string, [number, number, number]> | null {
  const frames = sourceData.frames;
  if (frames.length === 0) return null;
  if (t <= frames[0].time) return frames[0].landmarks;
  if (t >= frames[frames.length - 1].time) return frames[frames.length - 1].landmarks;

  let lo = 0;
  let hi = frames.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].time <= t) lo = mid;
    else hi = mid;
  }

  const fA = frames[lo];
  const fB = frames[hi];
  const span = fB.time - fA.time;
  const alpha = span > 1e-6 ? clamp((t - fA.time) / span, 0, 1) : 0;
  if (alpha <= 1e-4) return fA.landmarks;
  if (alpha >= 1 - 1e-4) return fB.landmarks;

  const out: Record<string, [number, number, number]> = {};
  for (const k of Object.keys(fA.landmarks)) {
    const a = fA.landmarks[k];
    const b = fB.landmarks[k];
    if (a && b) {
      out[k] = [
        a[0] + (b[0] - a[0]) * alpha,
        a[1] + (b[1] - a[1]) * alpha,
        a[2] + (b[2] - a[2]) * alpha,
      ];
    } else if (a) {
      out[k] = a;
    }
  }
  return out;
}

interface SemanticPair {
  sourceKind: HandSemanticReport['sourceKind'];
  sourceShoulderToArm: number;
  targetShoulderToArm: number;
  /** 以目标单位表示的目标手腕语义偏移（位于 target.basis 局部空间） */
  srcLocalL: THREE.Vector3;
  srcLocalR: THREE.Vector3;
  /** Target 当前实际手腕局部坐标（位于 target.basis 局部空间） */
  tgtLocalL: THREE.Vector3;
  tgtLocalR: THREE.Vector3;
  targetPose: BodyPoseWorld;
  /** Target 单位 -> 展示等效米 */
  unitToM: number;
}

function resolveRefShoulderToArm(cfg: HandSemanticFixConfig): number {
  if (cfg.refPreset === 'custom') {
    return clamp(cfg.refShoulderToArmRatio, 0.45, 1.15);
  }
  return REF_PRESET_SHOULDER_TO_ARM[cfg.refPreset];
}

function evaluateFrameSemanticPair(
  frameIdx: number,
  targetData: LandmarkData,
  targetProps: RigProps,
  isVmdMode: boolean,
  cfg: HandSemanticFixConfig,
  sourcePmxData?: LandmarkData | null,
  sourcePmxProps?: RigProps | null
): SemanticPair | null {
  const tgtFrame = targetData.frames[frameIdx];
  if (!tgtFrame) return null;

  const rawPose = extractBodyPose(tgtFrame.landmarks);
  if (!rawPose) return null;

  const unitToM = DISPLAY_ARM_REF_M / Math.max(1e-4, targetProps.armLen);

  // 情况 1：VMD 模式 + 用户上传了原版参考 PMX（最精确的 1:1 原版手腕语义）
  if (isVmdMode && sourcePmxData && sourcePmxProps) {
    const srcLm = sampleLandmarksAtTime(sourcePmxData, tgtFrame.time);
    if (!srcLm) return null;
    const srcPose = extractBodyPose(srcLm);
    if (!srcPose) return null;

    const armRatio = targetProps.armLen / Math.max(1e-4, sourcePmxProps.armLen);
    const srcLocalL = worldToBasis(srcPose.left.pWrist, srcPose.basis, true, new THREE.Vector3()).multiplyScalar(armRatio);
    const srcLocalR = worldToBasis(srcPose.right.pWrist, srcPose.basis, true, new THREE.Vector3()).multiplyScalar(armRatio);
    const tgtLocalL = worldToBasis(rawPose.left.pWrist, rawPose.basis, true, new THREE.Vector3());
    const tgtLocalR = worldToBasis(rawPose.right.pWrist, rawPose.basis, true, new THREE.Vector3());

    return {
      sourceKind: 'uploaded_pmx',
      sourceShoulderToArm: sourcePmxProps.shoulderToArm,
      targetShoulderToArm: targetProps.shoulderToArm,
      srcLocalL,
      srcLocalR,
      tgtLocalL,
      tgtLocalR,
      targetPose: rawPose,
      unitToM,
    };
  }

  // 情况 2：VMD 模式 + 未上传原版 PMX → 把 Target 的臂部旋转方向放回“标准参考比例骨架”做 FK 推断原版意图
  if (isVmdMode) {
    const refShoulderToArm = resolveRefShoulderToArm(cfg);
    const refShoulderHalf = targetProps.armLen * refShoulderToArm * 0.5;
    const curLUpperLocal = worldToBasis(rawPose.left.pUpperArm, rawPose.basis, true, new THREE.Vector3());
    const curRUpperLocal = worldToBasis(rawPose.right.pUpperArm, rawPose.basis, true, new THREE.Vector3());

    const refLUpperLocal = new THREE.Vector3(refShoulderHalf, curLUpperLocal.y, curLUpperLocal.z);
    const refRUpperLocal = new THREE.Vector3(-refShoulderHalf, curRUpperLocal.y, curRUpperLocal.z);

    const lUpperVec = worldToBasis(
      new THREE.Vector3().subVectors(rawPose.left.pElbow, rawPose.left.pUpperArm),
      rawPose.basis,
      false,
      new THREE.Vector3()
    );
    const lForeVec = worldToBasis(
      new THREE.Vector3().subVectors(rawPose.left.pWrist, rawPose.left.pElbow),
      rawPose.basis,
      false,
      new THREE.Vector3()
    );
    const rUpperVec = worldToBasis(
      new THREE.Vector3().subVectors(rawPose.right.pElbow, rawPose.right.pUpperArm),
      rawPose.basis,
      false,
      new THREE.Vector3()
    );
    const rForeVec = worldToBasis(
      new THREE.Vector3().subVectors(rawPose.right.pWrist, rawPose.right.pElbow),
      rawPose.basis,
      false,
      new THREE.Vector3()
    );

    const srcLocalL = refLUpperLocal.clone().add(lUpperVec).add(lForeVec);
    const srcLocalR = refRUpperLocal.clone().add(rUpperVec).add(rForeVec);
    const tgtLocalL = worldToBasis(rawPose.left.pWrist, rawPose.basis, true, new THREE.Vector3());
    const tgtLocalR = worldToBasis(rawPose.right.pWrist, rawPose.basis, true, new THREE.Vector3());

    return {
      sourceKind: 'reference_rig',
      sourceShoulderToArm: refShoulderToArm,
      targetShoulderToArm: targetProps.shoulderToArm,
      srcLocalL,
      srcLocalR,
      tgtLocalL,
      tgtLocalR,
      targetPose: rawPose,
      unitToM,
    };
  }

  // 情况 3：非 VMD 模式（FBX/GLB/VRMA/BVH/NPY/ANIM/JSON）
  // targetData 本身就是 SOURCE 动作！将它的骨方向按 TARGET PMX 真实肩宽/臂长跑 FK 得到 retargeted target 姿态！
  const srcProps = measureRigProps(targetData.restLandmarks, [tgtFrame]);
  const armRatio = targetProps.armLen / Math.max(1e-4, srcProps.armLen);

  // 原版真实手腕语义（换算到 Target 臂长等效单位）
  const srcLocalL = worldToBasis(rawPose.left.pWrist, rawPose.basis, true, new THREE.Vector3()).multiplyScalar(armRatio);
  const srcLocalR = worldToBasis(rawPose.right.pWrist, rawPose.basis, true, new THREE.Vector3()).multiplyScalar(armRatio);

  // 将同样的臂部方向放到 Target PMX 的真实肩宽与 L1/L2 上，模拟未修复时的 Target 结果
  const lUpperDir = worldToBasis(
    new THREE.Vector3().subVectors(rawPose.left.pElbow, rawPose.left.pUpperArm).normalize(),
    rawPose.basis,
    false,
    new THREE.Vector3()
  );
  const lForeDir = worldToBasis(
    new THREE.Vector3().subVectors(rawPose.left.pWrist, rawPose.left.pElbow).normalize(),
    rawPose.basis,
    false,
    new THREE.Vector3()
  );
  const rUpperDir = worldToBasis(
    new THREE.Vector3().subVectors(rawPose.right.pElbow, rawPose.right.pUpperArm).normalize(),
    rawPose.basis,
    false,
    new THREE.Vector3()
  );
  const rForeDir = worldToBasis(
    new THREE.Vector3().subVectors(rawPose.right.pWrist, rawPose.right.pElbow).normalize(),
    rawPose.basis,
    false,
    new THREE.Vector3()
  );

  const tgtLUpperLocal = targetProps.lUpperLocal.clone();
  const tgtLElbowLocal = tgtLUpperLocal.clone().addScaledVector(lUpperDir, targetProps.l1);
  const tgtLocalL = tgtLElbowLocal.clone().addScaledVector(lForeDir, targetProps.l2);

  const tgtRUpperLocal = targetProps.rUpperLocal.clone();
  const tgtRElbowLocal = tgtRUpperLocal.clone().addScaledVector(rUpperDir, targetProps.l1);
  const tgtLocalR = tgtRElbowLocal.clone().addScaledVector(rForeDir, targetProps.l2);

  // 在源坐标尺度内重建等效 Target 骨架（便于后续写入 landmarks 给 mathSolver 求解）
  const tgtToSrc = srcProps.armLen / Math.max(1e-4, targetProps.armLen);
  const tgtUWorldL = basisToWorld(tgtLUpperLocal.clone().multiplyScalar(tgtToSrc), rawPose.basis, true, new THREE.Vector3());
  const tgtEWorldL = basisToWorld(tgtLElbowLocal.clone().multiplyScalar(tgtToSrc), rawPose.basis, true, new THREE.Vector3());
  const tgtWWorldL = basisToWorld(tgtLocalL.clone().multiplyScalar(tgtToSrc), rawPose.basis, true, new THREE.Vector3());

  const tgtUWorldR = basisToWorld(tgtRUpperLocal.clone().multiplyScalar(tgtToSrc), rawPose.basis, true, new THREE.Vector3());
  const tgtEWorldR = basisToWorld(tgtRElbowLocal.clone().multiplyScalar(tgtToSrc), rawPose.basis, true, new THREE.Vector3());
  const tgtWWorldR = basisToWorld(tgtLocalR.clone().multiplyScalar(tgtToSrc), rawPose.basis, true, new THREE.Vector3());

  return {
    sourceKind: 'non_vmd_source',
    sourceShoulderToArm: srcProps.shoulderToArm,
    targetShoulderToArm: targetProps.shoulderToArm,
    srcLocalL,
    srcLocalR,
    tgtLocalL,
    tgtLocalR,
    targetPose: {
      basis: rawPose.basis,
      left: {
        pShoulder: rawPose.left.pShoulder,
        pUpperArm: tgtUWorldL,
        pElbow: tgtEWorldL,
        pWrist: tgtWWorldL,
        hasShoulder: rawPose.left.hasShoulder,
      },
      right: {
        pShoulder: rawPose.right.pShoulder,
        pUpperArm: tgtUWorldR,
        pElbow: tgtEWorldR,
        pWrist: tgtWWorldR,
        hasShoulder: rawPose.right.hasShoulder,
      },
    },
    unitToM,
  };
}

function resolveRange(
  totalFrames: number,
  cfg: HandSemanticFixConfig,
  overrideStart?: number,
  overrideEnd?: number
): [number, number] {
  const maxIdx = Math.max(0, totalFrames - 1);
  const rawS = overrideStart ?? cfg.startFrame ?? 0;
  const rawE = overrideEnd ?? cfg.endFrame ?? maxIdx;
  const s = clamp(Math.round(rawS), 0, maxIdx);
  const e = clamp(Math.round(rawE), s, maxIdx);
  return [s, e];
}

interface TargetPlan {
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

function computeTargetPlan(
  pair: SemanticPair,
  cfg: HandSemanticFixConfig,
  frameIdx: number,
  rangeStart: number,
  rangeEnd: number,
  totalFrames: number
): TargetPlan {
  const { basis } = pair.targetPose;
  const toWorldScale = 1 / Math.max(1e-6, pair.unitToM);
  const invUnitToDisplay = pair.unitToM;

  // 把目标/源局部坐标转回 targetPose 世界坐标尺度
  const srcDiffLocal = new THREE.Vector3().subVectors(pair.srcLocalL, pair.srcLocalR);
  const tgtDiffLocal = new THREE.Vector3().subVectors(pair.tgtLocalL, pair.tgtLocalR);
  const sourceGapM = srcDiffLocal.length() * invUnitToDisplay;
  const targetGapM = tgtDiffLocal.length() * invUnitToDisplay;

  // 检测交叉/穿透：原版左手在 +side，而 Target 上跑到 -side；或间距远小于防穿模下限
  const isCrossing =
    (srcDiffLocal.x > 0.008 * toWorldScale && tgtDiffLocal.x < 0) ||
    (sourceGapM <= cfg.contactThreshold * 1.15 &&
      targetGapM < Math.min(sourceGapM * 0.65, cfg.minClearanceM));

  const semanticLocalMid = new THREE.Vector3()
    .addVectors(pair.srcLocalL, pair.srcLocalR)
    .multiplyScalar(0.5);
  const tgtLocalMid = new THREE.Vector3()
    .addVectors(pair.tgtLocalL, pair.tgtLocalR)
    .multiplyScalar(0.5);

  const contactTh = Math.max(0.03, cfg.contactThreshold);
  const contactFactor = isCrossing
    ? 1
    : 1 - smoothstep(contactTh * 0.65, contactTh * 1.35, sourceGapM);
  const isContact = isCrossing || sourceGapM <= contactTh * 1.15;

  // 防穿模：接触时保证至少留出 minClearanceM（或原版间距，取合理值）
  const desiredGapM = isCrossing ? Math.max(sourceGapM, cfg.minClearanceM) : sourceGapM;
  const desiredHalfGapLocal = desiredGapM * 0.5 * toWorldScale;

  const contactDirLocal =
    srcDiffLocal.lengthSq() > 1e-8
      ? srcDiffLocal.clone().normalize()
      : new THREE.Vector3(1, 0, 0);

  const midLocal = new THREE.Vector3().lerpVectors(
    tgtLocalMid,
    semanticLocalMid,
    clamp(cfg.anchorWeight, 0, 1)
  );
  const contactLocalL = midLocal.clone().addScaledVector(contactDirLocal, desiredHalfGapLocal);
  const contactLocalR = midLocal.clone().addScaledVector(contactDirLocal, -desiredHalfGapLocal);

  // 边界缓入缓出
  const feather = Math.max(0, Math.round(cfg.featherFrames));
  let rangeFade = 1;
  if (feather > 0) {
    if (rangeStart > 0) {
      const tIn = clamp((frameIdx - rangeStart + 1) / (feather + 1), 0, 1);
      rangeFade = Math.min(rangeFade, tIn * tIn * (3 - 2 * tIn));
    }
    if (rangeEnd < totalFrames - 1) {
      const tOut = clamp((rangeEnd - frameIdx + 1) / (feather + 1), 0, 1);
      rangeFade = Math.min(rangeFade, tOut * tOut * (3 - 2 * tOut));
    }
  }

  let targetLocalL: THREE.Vector3;
  let targetLocalR: THREE.Vector3;
  let weight = 0;
  const strength = clamp(cfg.strength, 0, 1);

  if (cfg.mode === 'contact') {
    targetLocalL = contactLocalL;
    targetLocalR = contactLocalR;
    weight = strength * contactFactor * rangeFade;
  } else if (cfg.mode === 'semantic') {
    targetLocalL = pair.srcLocalL.clone();
    targetLocalR = pair.srcLocalR.clone();
    weight = strength * rangeFade;
  } else {
    const baseSemanticW = clamp(cfg.anchorWeight, 0, 1);
    const localBlend = Math.max(baseSemanticW, contactFactor);
    const contactRatio = localBlend > 1e-5 ? contactFactor / localBlend : 0;
    targetLocalL = new THREE.Vector3().lerpVectors(pair.srcLocalL, contactLocalL, contactRatio);
    targetLocalR = new THREE.Vector3().lerpVectors(pair.srcLocalR, contactLocalR, contactRatio);
    weight = strength * localBlend * rangeFade;
  }

  // 把 targetLocal 映射回当前 targetPose 坐标系的长度（使用 targetPose 自身的臂长）
  const tgtArmLenWorld = Math.max(
    1e-4,
    pair.targetPose.left.pUpperArm.distanceTo(pair.targetPose.left.pElbow) +
      pair.targetPose.left.pElbow.distanceTo(pair.targetPose.left.pWrist)
  );
  const localToTargetWorld = tgtArmLenWorld / Math.max(1e-4, toWorldScale * DISPLAY_ARM_REF_M);

  const worldTargetL = basisToWorld(targetLocalL.multiplyScalar(localToTargetWorld), basis, true, new THREE.Vector3());
  const worldTargetR = basisToWorld(targetLocalR.multiplyScalar(localToTargetWorld), basis, true, new THREE.Vector3());
  const semanticWorldL = basisToWorld(pair.srcLocalL.clone().multiplyScalar(localToTargetWorld), basis, true, new THREE.Vector3());
  const semanticWorldR = basisToWorld(pair.srcLocalR.clone().multiplyScalar(localToTargetWorld), basis, true, new THREE.Vector3());

  return {
    worldTargetL,
    worldTargetR,
    semanticWorldL,
    semanticWorldR,
    sourceGapM,
    targetGapM,
    isContact,
    isCrossing,
    weight,
  };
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

/**
 * 分析指定时间轴内“原版(Source)”与“目标PMX(Target)”的手腕末端语义差异与交叉穿模帧
 */
export function analyzeHandSemanticMismatch({
  targetData,
  targetRestLandmarks,
  isVmdMode,
  config,
  sourcePmxData,
  overrideStart,
  overrideEnd,
}: HandSemanticAnalysisParams): HandSemanticReport {
  const frameCount = targetData.frames.length;
  const targetProps = measureRigProps(targetRestLandmarks ?? targetData.restLandmarks, targetData.frames);
  const sourcePmxProps =
    isVmdMode && sourcePmxData
      ? measureRigProps(sourcePmxData.restLandmarks, sourcePmxData.frames)
      : null;

  const [analyzedStart, analyzedEnd] = resolveRange(frameCount, config, overrideStart, overrideEnd);

  const sourceKind: HandSemanticReport['sourceKind'] = isVmdMode
    ? sourcePmxData
      ? 'uploaded_pmx'
      : 'reference_rig'
    : 'non_vmd_source';

  if (frameCount === 0) {
    return {
      analyzedStart: 0,
      analyzedEnd: 0,
      frameCount: 0,
      sourceKind,
      contactFrames: 0,
      crossingFrames: 0,
      driftFrames: 0,
      improvedFrames: 0,
      worstFrame: 0,
      worstGapErrorM: 0,
      avgGapErrorBeforeM: 0,
      avgGapErrorAfterM: 0,
      avgTotalErrorBeforeM: 0,
      avgTotalErrorAfterM: 0,
      sourceShoulderToArm: targetProps.shoulderToArm,
      targetShoulderToArm: targetProps.shoulderToArm,
      targetArmLenM: targetProps.armLen * 0.08,
      frames: [],
    };
  }

  const simCfg: HandSemanticFixConfig = {
    ...config,
    enabled: true,
    strength: config.strength > 1e-4 ? config.strength : DEFAULT_HAND_SEMANTIC_FIX.strength,
  };

  const rows: HandSemanticFrameMetric[] = [];
  let contactFrames = 0;
  let crossingFrames = 0;
  let driftFrames = 0;
  let improvedFrames = 0;
  let worstFrame = analyzedStart;
  let worstGapErrorM = 0;
  let worstScore = -1;
  let sumGapBefore = 0;
  let sumGapAfter = 0;
  let sumTotBefore = 0;
  let sumTotAfter = 0;
  let srcShoulderToArmAcc = 0;
  let srcShoulderSamples = 0;

  for (let i = analyzedStart; i <= analyzedEnd; i++) {
    const pair = evaluateFrameSemanticPair(
      i,
      targetData,
      targetProps,
      isVmdMode,
      simCfg,
      sourcePmxData,
      sourcePmxProps
    );

    if (!pair) {
      rows.push({
        frame: i,
        sourceGapM: 0,
        targetGapM: 0,
        fixedGapM: 0,
        isContact: false,
        isCrossing: false,
        gapErrBeforeM: 0,
        gapErrAfterM: 0,
        totalErrBeforeM: 0,
        totalErrAfterM: 0,
        weight: 0,
      });
      continue;
    }

    srcShoulderToArmAcc += pair.sourceShoulderToArm;
    srcShoulderSamples++;

    const plan = computeTargetPlan(pair, simCfg, i, analyzedStart, analyzedEnd, frameCount);
    const tgtArmWorld = Math.max(
      1e-4,
      pair.targetPose.left.pUpperArm.distanceTo(pair.targetPose.left.pElbow) +
        pair.targetPose.left.pElbow.distanceTo(pair.targetPose.left.pWrist)
    );
    const dispScale = DISPLAY_ARM_REF_M / tgtArmWorld;

    const errLBeforeM = pair.targetPose.left.pWrist.distanceTo(plan.semanticWorldL) * dispScale;
    const errRBeforeM = pair.targetPose.right.pWrist.distanceTo(plan.semanticWorldR) * dispScale;
    const totalErrBeforeM = (errLBeforeM + errRBeforeM) * 0.5;
    const gapErrBeforeM = Math.abs(plan.targetGapM - plan.sourceGapM);

    let fixedL = pair.targetPose.left.pWrist;
    let fixedR = pair.targetPose.right.pWrist;
    if (plan.weight > 1e-5) {
      const bTargetL = new THREE.Vector3().lerpVectors(pair.targetPose.left.pWrist, plan.worldTargetL, plan.weight);
      const bTargetR = new THREE.Vector3().lerpVectors(pair.targetPose.right.pWrist, plan.worldTargetR, plan.weight);
      const ikL = solveTargetArmIkPositions(pair.targetPose.left, pair.targetPose.basis, bTargetL, true, simCfg.shoulderAssist);
      const ikR = solveTargetArmIkPositions(pair.targetPose.right, pair.targetPose.basis, bTargetR, false, simCfg.shoulderAssist);
      fixedL = ikL.pWrist;
      fixedR = ikR.pWrist;
    }

    const fixedGapM = fixedL.distanceTo(fixedR) * dispScale;
    const errLAfterM = fixedL.distanceTo(plan.semanticWorldL) * dispScale;
    const errRAfterM = fixedR.distanceTo(plan.semanticWorldR) * dispScale;
    const totalErrAfterM = (errLAfterM + errRAfterM) * 0.5;
    const gapErrAfterM = Math.abs(fixedGapM - plan.sourceGapM);

    if (plan.isContact) contactFrames++;
    if (plan.isCrossing) crossingFrames++;
    if (plan.isCrossing || gapErrBeforeM >= DRIFT_FLAG_THRESHOLD_M || totalErrBeforeM >= DRIFT_FLAG_THRESHOLD_M * 1.5) {
      driftFrames++;
    }
    if (gapErrAfterM < gapErrBeforeM - 0.002 || totalErrAfterM < totalErrBeforeM - 0.002) {
      improvedFrames++;
    }

    const score = (plan.isCrossing ? 0.25 : 0) + gapErrBeforeM * 2 + totalErrBeforeM * 0.4;
    if (score > worstScore) {
      worstScore = score;
      worstFrame = i;
    }
    if (gapErrBeforeM > worstGapErrorM) worstGapErrorM = gapErrBeforeM;

    sumGapBefore += gapErrBeforeM;
    sumGapAfter += gapErrAfterM;
    sumTotBefore += totalErrBeforeM;
    sumTotAfter += totalErrAfterM;

    rows.push({
      frame: i,
      sourceGapM: plan.sourceGapM,
      targetGapM: plan.targetGapM,
      fixedGapM,
      isContact: plan.isContact,
      isCrossing: plan.isCrossing,
      gapErrBeforeM,
      gapErrAfterM,
      totalErrBeforeM,
      totalErrAfterM,
      weight: plan.weight,
    });
  }

  const n = Math.max(1, rows.length);
  return {
    analyzedStart,
    analyzedEnd,
    frameCount: rows.length,
    sourceKind,
    contactFrames,
    crossingFrames,
    driftFrames,
    improvedFrames,
    worstFrame,
    worstGapErrorM,
    avgGapErrorBeforeM: sumGapBefore / n,
    avgGapErrorAfterM: sumGapAfter / n,
    avgTotalErrorBeforeM: sumTotBefore / n,
    avgTotalErrorAfterM: sumTotAfter / n,
    sourceShoulderToArm: srcShoulderSamples > 0 ? srcShoulderToArmAcc / srcShoulderSamples : targetProps.shoulderToArm,
    targetShoulderToArm: targetProps.shoulderToArm,
    targetArmLenM: targetProps.armLen * 0.08,
    frames: rows,
  };
}

/**
 * 生成修正后的 Target LandmarkData（非破坏性拷贝；同步平移手腕关联手指与日文别名，直接驱动预览与导出）
 */
export function applyHandSemanticFixToLandmarkData({
  targetData,
  targetRestLandmarks,
  isVmdMode,
  config,
  sourcePmxData,
}: HandSemanticAnalysisParams): LandmarkData {
  if (!isHandSemanticFixActive(config) || targetData.frames.length === 0) {
    return targetData;
  }

  const frameCount = targetData.frames.length;
  const targetProps = measureRigProps(targetRestLandmarks ?? targetData.restLandmarks, targetData.frames);
  const sourcePmxProps =
    isVmdMode && sourcePmxData
      ? measureRigProps(sourcePmxData.restLandmarks, sourcePmxData.frames)
      : null;

  const [rangeStart, rangeEnd] = resolveRange(frameCount, config);
  const nextFrames: LandmarkFrame[] = targetData.frames.slice();

  for (let i = rangeStart; i <= rangeEnd; i++) {
    const pair = evaluateFrameSemanticPair(
      i,
      targetData,
      targetProps,
      isVmdMode,
      config,
      sourcePmxData,
      sourcePmxProps
    );
    if (!pair) continue;

    const plan = computeTargetPlan(pair, config, i, rangeStart, rangeEnd, frameCount);
    if (plan.weight <= 1e-5) continue;

    const bTargetL = new THREE.Vector3().lerpVectors(pair.targetPose.left.pWrist, plan.worldTargetL, plan.weight);
    const bTargetR = new THREE.Vector3().lerpVectors(pair.targetPose.right.pWrist, plan.worldTargetR, plan.weight);

    const ikL = solveTargetArmIkPositions(pair.targetPose.left, pair.targetPose.basis, bTargetL, true, config.shoulderAssist);
    const ikR = solveTargetArmIkPositions(pair.targetPose.right, pair.targetPose.basis, bTargetR, false, config.shoulderAssist);

    const srcFrame = targetData.frames[i];
    const lm: Record<string, [number, number, number]> = { ...srcFrame.landmarks };

    // 计算手腕位移，同步刚性平移手指，保持手掌朝向与指型不变形
    const oldLH = new THREE.Vector3();
    const oldRH = new THREE.Vector3();
    if (getLmVec(srcFrame.landmarks, KEYS.leftHand, oldLH)) {
      const deltaL = new THREE.Vector3().subVectors(ikL.pWrist, oldLH);
      shiftHandFingerLandmarks(lm, true, deltaL);
    }
    if (getLmVec(srcFrame.landmarks, KEYS.rightHand, oldRH)) {
      const deltaR = new THREE.Vector3().subVectors(ikR.pWrist, oldRH);
      shiftHandFingerLandmarks(lm, false, deltaR);
    }

    if (ikL.shoulderMoved || !isVmdMode) setLmAliases(lm, KEYS.leftUpperArm, ikL.pUpperArm);
    setLmAliases(lm, KEYS.leftLowerArm, ikL.pElbow);
    setLmAliases(lm, KEYS.leftHand, ikL.pWrist);

    if (ikR.shoulderMoved || !isVmdMode) setLmAliases(lm, KEYS.rightUpperArm, ikR.pUpperArm);
    setLmAliases(lm, KEYS.rightLowerArm, ikR.pElbow);
    setLmAliases(lm, KEYS.rightHand, ikR.pWrist);

    nextFrames[i] = { ...srcFrame, landmarks: lm };
  }

  return {
    ...targetData,
    frames: nextFrames,
  };
}
