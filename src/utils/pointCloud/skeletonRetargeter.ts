// src/utils/pointCloud/skeletonRetargeter.ts
import * as THREE from 'three';
import { HUMANOID_BONES, HumanoidBoneName, resolveModelBones, StandardBone } from '../../types/boneMapping';
import { LandmarkFrame } from '../../types/types';
import { createHumanoidBoneHierarchy } from '../motionExporter';
import { isLandmarkFrameValid, measureFrameLegSpan, roundVec3 } from './boneMappings';
import {
    DEFAULT_SOURCE_RETARGET_OPTIONS,
    SmplDirectRotationData,
    SOURCE_BODY_PRESET_HEIGHTS,
    SourceRetargetOptions,
    SourceSkeletonProfile,
    TargetPmxProfile,
} from './types';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[m - 1] + s[m]) * 0.5 : s[m];
}

function dist3(a?: [number, number, number], b?: [number, number, number]): number {
  if (!a || !b) return 0;
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function resolveTargetSourceHeightMeters(
  options?: Partial<SourceRetargetOptions>,
  inferredFallbackMeters = 1.72
): number {
  const opts = { ...DEFAULT_SOURCE_RETARGET_OPTIONS, ...options };
  if (opts.sourceBodyPreset !== 'auto') {
    return SOURCE_BODY_PRESET_HEIGHTS[opts.sourceBodyPreset];
  }
  if (opts.sourceHeightMode === 'custom') {
    return clamp(Number.isFinite(opts.sourceHeightMeters) ? opts.sourceHeightMeters : 1.72, 1.0, 2.4);
  }
  return clamp(inferredFallbackMeters, 1.0, 2.4);
}

/**
 * 从 SMPL-X 原始 trans + poses 推断站立状态下的源人物骨盆高度（进而推算源人物身高）
 */
export function inferStandingPelvisHeightFromTrans(
  transY: number[],
  kneeAnglesRad?: number[]
): number | null {
  const candidates: number[] = [];
  for (let i = 0; i < transY.length; i++) {
    const y = transY[i];
    if (!Number.isFinite(y) || y < 0.62 || y > 1.38) continue;
    if (kneeAnglesRad && kneeAnglesRad[i] !== undefined && kneeAnglesRad[i] > 0.35) continue;
    candidates.push(y);
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a - b);
  // 取偏高站姿分位（75%），避免部分弯腰帧拉低骨盆高度
  const idx = Math.min(candidates.length - 1, Math.floor(candidates.length * 0.75));
  return candidates[idx];
}

/**
 * 按真实源身高与肩臂比例构造标准 T-Pose 骨架（替代写死的成人固定骨长）
 * 默认基准骨架 (createHumanoidBoneHierarchy) 站姿身高约 1.70m，腿长 0.87m，肩/臂=0.87；
 * 这里同步支持按源人物真实身高 (如 1.85m 欧美/SMPL-X) 与肩/臂比 (SMPL-X 默认 ~0.72) 动态生成。
 */
export function buildScaledSourceHierarchy(
  heightMeters = 1.72,
  shoulderToArmRatio = 0.74
): Record<HumanoidBoneName, THREE.Bone> {
  const bones = createHumanoidBoneHierarchy();
  const safeH = clamp(heightMeters, 1.0, 2.4);
  const hScale = safeH / 1.70;

  HUMANOID_BONES.forEach((b) => {
    bones[b].position.multiplyScalar(hScale);
  });

  // 调整肩宽以匹配真实人体 / SMPL-X 比例（canonical 默认 0.40/0.46 = 0.87 过宽）
  const armLen = Math.max(1e-4, bones.leftLowerArm.position.x + bones.leftHand.position.x);
  const targetHalfShoulder = armLen * clamp(shoulderToArmRatio, 0.45, 1.05) * 0.5;
  const curHalfShoulder = bones.leftShoulder.position.x + bones.leftUpperArm.position.x;
  if (curHalfShoulder > 1e-4) {
    const ratio = targetHalfShoulder / curHalfShoulder;
    bones.leftShoulder.position.x *= ratio;
    bones.leftUpperArm.position.x *= ratio;
    bones.rightShoulder.position.x *= ratio;
    bones.rightUpperArm.position.x *= ratio;
  }

  return bones;
}

export function buildCanonicalTPoseRest(
  legSpanTarget: number,
  shoulderToArmRatio = 0.74
): Record<string, [number, number, number]> {
  const heightMeters = (legSpanTarget / 0.87) * 1.70;
  const bones = buildScaledSourceHierarchy(heightMeters, shoulderToArmRatio);
  bones.hips.updateMatrixWorld(true);
  const res: Record<string, [number, number, number]> = {};
  const v = new THREE.Vector3();
  Object.entries(bones).forEach(([name, bone]) => {
    bone.getWorldPosition(v);
    res[name] = roundVec3(v.x, v.y, v.z);
  });
  return res;
}

/**
 * 测量目标 PMX 网格的真实骨骼尺度（身高、腿长、骨盆高度、肩宽、臂长、A-Pose 角）
 */
export function extractTargetPmxProfile(mesh: THREE.SkinnedMesh): TargetPmxProfile {
  const boneMap = resolveModelBones(mesh);
  mesh.updateMatrixWorld(true);

  const getWp = (key: string): THREE.Vector3 | null => {
    const b = boneMap.get(key as any);
    if (!b) return null;
    const v = new THREE.Vector3();
    b.getWorldPosition(v);
    return v;
  };

  const hips = getWp(StandardBone.Hips) || getWp(StandardBone.Root);
  const head = getWp(StandardBone.Head) || getWp(StandardBone.Neck);
  const lHip = getWp(StandardBone.LeftUpperLeg);
  const lKnee = getWp(StandardBone.LeftLowerLeg);
  const lFoot = getWp(StandardBone.LeftFoot);
  const rHip = getWp(StandardBone.RightUpperLeg);
  const rKnee = getWp(StandardBone.RightLowerLeg);
  const rFoot = getWp(StandardBone.RightFoot);

  const lUA = getWp(StandardBone.LeftUpperArm);
  const lLA = getWp(StandardBone.LeftLowerArm);
  const lHand = getWp(StandardBone.LeftHand);
  const rUA = getWp(StandardBone.RightUpperArm);
  const rLA = getWp(StandardBone.RightLowerArm);
  const rHand = getWp(StandardBone.RightHand);

  const minFootY =
    lFoot && rFoot ? Math.min(lFoot.y, rFoot.y) : (lFoot?.y ?? rFoot?.y ?? 0);

  const legLens: number[] = [];
  if (lHip && lKnee && lFoot) legLens.push(lHip.distanceTo(lKnee) + lKnee.distanceTo(lFoot));
  if (rHip && rKnee && rFoot) legLens.push(rHip.distanceTo(rKnee) + rKnee.distanceTo(rFoot));

  const hipsHeightMmd = hips ? Math.max(1.0, hips.y - minFootY) : 8.7;
  const legSpanMmd =
    legLens.length > 0
      ? legLens.reduce((a, b) => a + b, 0) / legLens.length
      : hipsHeightMmd;

  const heightMmd = head
    ? Math.max(2.0, (head.y - minFootY) * 1.13)
    : hipsHeightMmd * 1.88;

  const shoulderSpanMmd =
    lUA && rUA ? Math.max(0.5, lUA.distanceTo(rUA)) : legSpanMmd * 0.34;

  const armLens: number[] = [];
  if (lUA && lLA && lHand) armLens.push(lUA.distanceTo(lLA) + lLA.distanceTo(lHand));
  if (rUA && rLA && rHand) armLens.push(rUA.distanceTo(rLA) + rLA.distanceTo(rHand));
  const armLenMmd =
    armLens.length > 0
      ? armLens.reduce((a, b) => a + b, 0) / armLens.length
      : legSpanMmd * 0.54;

  const aPoseAngles: number[] = [];
  if (lUA && lLA) {
    const dx = Math.abs(lLA.x - lUA.x);
    const dy = lUA.y - lLA.y;
    if (dx > 1e-4 && dy > 0) aPoseAngles.push((Math.atan2(dy, dx) * 180) / Math.PI);
  }
  if (rUA && rLA) {
    const dx = Math.abs(rUA.x - rLA.x);
    const dy = rUA.y - rLA.y;
    if (dx > 1e-4 && dy > 0) aPoseAngles.push((Math.atan2(dy, dx) * 180) / Math.PI);
  }

  return {
    heightMmd: Number(heightMmd.toFixed(2)),
    legSpanMmd: Number(legSpanMmd.toFixed(2)),
    hipsHeightMmd: Number(hipsHeightMmd.toFixed(2)),
    shoulderSpanMmd: Number(shoulderSpanMmd.toFixed(2)),
    armLenMmd: Number(armLenMmd.toFixed(2)),
    shoulderToArm: Number((shoulderSpanMmd / Math.max(1e-4, armLenMmd)).toFixed(3)),
    aPoseDeg:
      aPoseAngles.length > 0
        ? Number((aPoseAngles.reduce((a, b) => a + b, 0) / aPoseAngles.length).toFixed(1))
        : 38,
  };
}

/**
 * 自动推断源动作骨架的身高、单位体系与肩/臂/躯干比例
 */
export function inferSourceSkeletonProfile(
  frames: LandmarkFrame[],
  restLm?: Record<string, [number, number, number]>,
  options?: Partial<SourceRetargetOptions>,
  hasIntrinsicBoneLengths = true
): SourceSkeletonProfile {
  const legSpans: number[] = [];
  const armLens: number[] = [];
  const shoulderSpans: number[] = [];
  const torsoLens: number[] = [];
  const headFootHeights: number[] = [];

  const inspectLm = (lm?: Record<string, [number, number, number]>) => {
    if (!lm) return;
    const leg = measureFrameLegSpan(lm);
    if (leg > 0.05) legSpans.push(leg);

    const lArm = dist3(lm.leftUpperArm, lm.leftLowerArm) + dist3(lm.leftLowerArm, lm.leftHand);
    const rArm = dist3(lm.rightUpperArm, lm.rightLowerArm) + dist3(lm.rightLowerArm, lm.rightHand);
    if (lArm > 0.03) armLens.push(lArm);
    if (rArm > 0.03) armLens.push(rArm);

    const sh = dist3(lm.leftUpperArm, lm.rightUpperArm);
    if (sh > 0.03) shoulderSpans.push(sh);

    const torsoTop = lm.head || lm.neck || lm.upperChest || lm.chest;
    if (lm.hips && torsoTop) {
      const tl = dist3(lm.hips, torsoTop);
      if (tl > 0.03) torsoLens.push(tl);
    }

    if (lm.head) {
      const footY = Math.min(
        lm.leftFoot?.[1] ?? lm.leftLowerLeg?.[1] ?? Infinity,
        lm.rightFoot?.[1] ?? lm.rightLowerLeg?.[1] ?? Infinity
      );
      if (Number.isFinite(footY) && lm.head[1] > footY) {
        headFootHeights.push(lm.head[1] - footY);
      }
    }
  };

  if (restLm) inspectLm(restLm);
  const step = Math.max(1, Math.floor(frames.length / 30));
  for (let i = 0; i < frames.length; i += step) {
    inspectLm(frames[i].landmarks);
  }

  const rawLegSpan = legSpans.length > 0 ? median(legSpans) : 0.87;
  const rawArmLen = armLens.length > 0 ? median(armLens) : rawLegSpan * 0.56;
  const rawShoulderSpan = shoulderSpans.length > 0 ? median(shoulderSpans) : rawArmLen * 0.74;
  const rawTorsoLen = torsoLens.length > 0 ? median(torsoLens) : rawLegSpan * 0.65;

  let inferredUnit: SourceSkeletonProfile['inferredUnit'] = 'meters';
  let unitToMeters = 1.0;

  if (rawLegSpan >= 0.35 && rawLegSpan <= 1.65) {
    inferredUnit = 'meters';
    unitToMeters = 1.0;
  } else if (rawLegSpan >= 35 && rawLegSpan <= 165) {
    inferredUnit = 'centimeters';
    unitToMeters = 0.01;
  } else if (rawLegSpan >= 4.2 && rawLegSpan <= 20.0) {
    inferredUnit = 'mmd';
    unitToMeters = 0.87 / rawLegSpan;
  } else {
    inferredUnit = 'arbitrary';
    unitToMeters = 0.87 / Math.max(1e-4, rawLegSpan);
  }

  let inferredHeightM = 1.72;
  if (inferredUnit === 'meters' || inferredUnit === 'centimeters') {
    if (headFootHeights.length > 0) {
      const sortedH = [...headFootHeights].sort((a, b) => a - b);
      const standingHeadY = sortedH[Math.floor(sortedH.length * 0.85)];
      inferredHeightM = clamp(standingHeadY * unitToMeters * 1.12, 0.9, 2.4);
    } else {
      inferredHeightM = clamp((rawLegSpan * unitToMeters) / 0.51, 0.9, 2.4);
    }
  }

  const effectiveHeightM = resolveTargetSourceHeightMeters(options, inferredHeightM);
  const heightOverrideScale =
    !hasIntrinsicBoneLengths || inferredUnit === 'arbitrary' || inferredUnit === 'mmd'
      ? effectiveHeightM / Math.max(1e-4, inferredHeightM)
      : effectiveHeightM / Math.max(1e-4, inferredHeightM);

  const legSpanMeters = rawLegSpan * unitToMeters * heightOverrideScale;
  const shoulderSpanMeters = rawShoulderSpan * unitToMeters * heightOverrideScale;
  const armLenMeters = rawArmLen * unitToMeters * heightOverrideScale;
  const torsoLenMeters = rawTorsoLen * unitToMeters * heightOverrideScale;

  const opts = { ...DEFAULT_SOURCE_RETARGET_OPTIONS, ...options };
  const isUserOverridden =
    opts.sourceBodyPreset !== 'auto' || opts.sourceHeightMode === 'custom';

  return {
    heightMeters: Number(effectiveHeightM.toFixed(2)),
    inferredUnit,
    rawLegSpan: Number(rawLegSpan.toFixed(4)),
    legSpanMeters: Number(legSpanMeters.toFixed(3)),
    shoulderSpanMeters: Number(shoulderSpanMeters.toFixed(3)),
    armLenMeters: Number(armLenMeters.toFixed(3)),
    shoulderToArm: Number((rawShoulderSpan / Math.max(1e-4, rawArmLen)).toFixed(3)),
    torsoLenMeters: Number(torsoLenMeters.toFixed(3)),
    isInferredFromData: !isUserOverridden && (inferredUnit === 'meters' || inferredUnit === 'centimeters'),
  };
}

/**
 * 统一归一化 & 目标 PMX 尺度校准：
 * 0. 回填片头/中间的全 0 无效帧（同步 smplDirectRotations）
 * 1. 补全缺失脊椎/颈部点位
 * 2. Z-up 自动转 Y-up
 * 3. 根坐标去绝对漂移，脚底对齐 Y=0
 * 4. 推断源骨架身高与比例，并严格对齐到 Target PMX 的真实 legSpan（彻底移除旧版 2~30 盲区和写死 8.7）
 * 5. 同步归一化 smplDirectRotations.hipsPositions 到标准 VRM 米空间 (0.87m 腿长基准)
 */
export function normalizePointCloudFrames(
  rawFrames: LandmarkFrame[],
  rawRest?: Record<string, [number, number, number]>,
  smplDirect?: SmplDirectRotationData,
  options?: Partial<SourceRetargetOptions>,
  targetPmxProfile?: TargetPmxProfile,
  hasIntrinsicBoneLengths = true
): {
  frames: LandmarkFrame[];
  restLandmarks: Record<string, [number, number, number]>;
  smplDirectRotations?: SmplDirectRotationData;
  sourceProfile: SourceSkeletonProfile;
  targetPmxProfile?: TargetPmxProfile;
} {
  if (rawFrames.length === 0) {
    throw new Error('动作帧数为 0，无法解算');
  }

  const validFlags = rawFrames.map((f) => isLandmarkFrameValid(f.landmarks));
  const firstValidIdx = validFlags.findIndex(Boolean);
  if (firstValidIdx === -1) {
    throw new Error('动作文件中所有帧均为全 0 或无效坐标，无法解算');
  }

  const copyLandmarks = (lm: Record<string, [number, number, number]>) => {
    const out: Record<string, [number, number, number]> = {};
    for (const [k, [x, y, z]] of Object.entries(lm)) {
      out[k] = [x, y, z];
    }
    return out;
  };

  const workingFrames: LandmarkFrame[] = rawFrames.map((f) => ({
    ...f,
    landmarks: copyLandmarks(f.landmarks),
  }));

  let workingSmplDirect: SmplDirectRotationData | undefined;
  if (smplDirect) {
    const copiedQuats: Record<HumanoidBoneName, number[]> = {} as any;
    HUMANOID_BONES.forEach((b) => {
      copiedQuats[b] = [...(smplDirect.quats[b] || [])];
    });
    workingSmplDirect = {
      hipsPositions: [...smplDirect.hipsPositions],
      quats: copiedQuats,
    };
  }

  const copyFrameFrom = (dstIdx: number, srcIdx: number) => {
    workingFrames[dstIdx].landmarks = copyLandmarks(workingFrames[srcIdx].landmarks);
    if (workingSmplDirect) {
      workingSmplDirect.hipsPositions[dstIdx * 3 + 0] = workingSmplDirect.hipsPositions[srcIdx * 3 + 0] ?? 0;
      workingSmplDirect.hipsPositions[dstIdx * 3 + 1] = workingSmplDirect.hipsPositions[srcIdx * 3 + 1] ?? 0.92;
      workingSmplDirect.hipsPositions[dstIdx * 3 + 2] = workingSmplDirect.hipsPositions[srcIdx * 3 + 2] ?? 0;
      HUMANOID_BONES.forEach((b) => {
        const qArr = workingSmplDirect!.quats[b];
        if (qArr && qArr.length >= (srcIdx + 1) * 4) {
          qArr[dstIdx * 4 + 0] = qArr[srcIdx * 4 + 0];
          qArr[dstIdx * 4 + 1] = qArr[srcIdx * 4 + 1];
          qArr[dstIdx * 4 + 2] = qArr[srcIdx * 4 + 2];
          qArr[dstIdx * 4 + 3] = qArr[srcIdx * 4 + 3];
        }
      });
    }
    validFlags[dstIdx] = true;
  };

  for (let i = 0; i < firstValidIdx; i++) {
    copyFrameFrom(i, firstValidIdx);
  }
  for (let i = firstValidIdx + 1; i < workingFrames.length; i++) {
    if (!validFlags[i]) {
      copyFrameFrom(i, i - 1);
    }
  }

  const fillMissing = (lm: Record<string, [number, number, number]>) => {
    const out: Record<string, [number, number, number]> = { ...lm };
    if (!out.spine && out.hips && (out.chest || out.neck)) {
      const top = out.chest || out.neck;
      out.spine = roundVec3(
        out.hips[0] * 0.65 + top[0] * 0.35,
        out.hips[1] * 0.65 + top[1] * 0.35,
        out.hips[2] * 0.65 + top[2] * 0.35
      );
    }
    if (!out.chest && out.spine && (out.upperChest || out.neck)) {
      const top = out.upperChest || out.neck;
      out.chest = roundVec3(
        (out.spine[0] + top[0]) * 0.5,
        (out.spine[1] + top[1]) * 0.5,
        (out.spine[2] + top[2]) * 0.5
      );
    }
    if (!out.upperChest && out.chest && out.neck) {
      const top = out.upperChest || out.neck;
      out.upperChest = roundVec3(
        out.chest[0] * 0.5 + top[0] * 0.5,
        out.chest[1] * 0.5 + top[1] * 0.5,
        out.chest[2] * 0.5 + top[2] * 0.5
      );
    }
    if (!out.neck && (out.upperChest || out.chest) && out.head) {
      const base = out.upperChest || out.chest;
      out.neck = roundVec3(
        base[0] * 0.4 + out.head[0] * 0.6,
        base[1] * 0.4 + out.head[1] * 0.6,
        base[2] * 0.4 + out.head[2] * 0.6
      );
    }
    return out;
  };

  let frames = workingFrames.map((f) => ({ ...f, landmarks: fillMissing(f.landmarks) }));
  let rest = rawRest && isLandmarkFrameValid(rawRest) ? fillMissing(rawRest) : undefined;

  // 1. Z-up 自动转为 Y-up
  const probe = frames[firstValidIdx].landmarks;
  const pHips = probe.hips || probe.spine;
  const pHead = probe.head || probe.neck || probe.chest;
  let wasZUp = false;
  if (pHips && pHead) {
    const dy = Math.abs(pHead[1] - pHips[1]);
    const dz = Math.abs(pHead[2] - pHips[2]);
    if (dz > dy * 1.3 && dz > 0.1) {
      wasZUp = true;
      const rotZUp = (lm: Record<string, [number, number, number]>) => {
        const next: Record<string, [number, number, number]> = {};
        for (const [k, [x, y, z]] of Object.entries(lm)) {
          next[k] = roundVec3(x, z, -y);
        }
        return next;
      };
      frames = frames.map((f) => ({ ...f, landmarks: rotZUp(f.landmarks) }));
      if (rest) rest = rotZUp(rest);
    }
  }

  // 2. 根位移去绝对偏移 + 地面 Y=0 对齐
  const fRef = frames[firstValidIdx].landmarks;
  const refHips = fRef.hips || fRef.spine || [0, 0, 0];
  const offsetX = refHips[0];
  const offsetZ = refHips[2];

  let minFootY = Infinity;
  const sampleEnd = Math.min(frames.length, firstValidIdx + 60);
  for (let i = firstValidIdx; i < sampleEnd; i++) {
    const flm = frames[i].landmarks;
    const ly = (flm.leftFoot || flm.leftLowerLeg || flm.hips)?.[1] ?? Infinity;
    const ry = (flm.rightFoot || flm.rightLowerLeg || flm.hips)?.[1] ?? Infinity;
    const low = Math.min(ly, ry);
    if (low < minFootY) minFootY = low;
  }
  const offsetY = minFootY !== Infinity ? minFootY : 0;

  const centerLm = (lm: Record<string, [number, number, number]>) => {
    const next: Record<string, [number, number, number]> = {};
    for (const [k, [x, y, z]] of Object.entries(lm)) {
      next[k] = roundVec3(x - offsetX, y - offsetY, z - offsetZ);
    }
    return next;
  };

  frames = frames.map((f) => ({ ...f, landmarks: centerLm(f.landmarks) }));
  if (rest) rest = centerLm(rest);

  // 3. 推断源骨架身高与比例（在缩放到 Target PMX 之前保留真实比例测量）
  const sourceProfile = inferSourceSkeletonProfile(frames, rest, options, hasIntrinsicBoneLengths);

  // 4. 缩放到目标 PMX 的真实 legSpanMmd（未开启或无目标 PMX 时回退 8.7）
  const retargetToPmx = options?.retargetScaleToPmx ?? true;
  const desiredLegSpanMmd =
    retargetToPmx && targetPmxProfile && targetPmxProfile.legSpanMmd > 0.5
      ? targetPmxProfile.legSpanMmd
      : 8.7;

  const rawLegSpan = Math.max(0.05, sourceProfile.rawLegSpan || 8.7);
  const scaleFactor = desiredLegSpanMmd / rawLegSpan;

  if (Math.abs(scaleFactor - 1.0) > 1e-4) {
    const scaleLm = (lm: Record<string, [number, number, number]>) => {
      const next: Record<string, [number, number, number]> = {};
      for (const [k, [x, y, z]] of Object.entries(lm)) {
        next[k] = roundVec3(x * scaleFactor, y * scaleFactor, z * scaleFactor);
      }
      return next;
    };
    frames = frames.map((f) => ({ ...f, landmarks: scaleLm(f.landmarks) }));
    if (rest) rest = scaleLm(rest);
  }

  // 5. 同步归一化 SMPL 直通骨盆位移至标准 VRM 0.87m 腿长米空间
  let normalizedSmplDirect: SmplDirectRotationData | undefined;
  if (workingSmplDirect) {
    const qZToY = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
    const qTmp = new THREE.Quaternion();
    const newHipsPos = [...workingSmplDirect.hipsPositions];
    const newQuats: Record<HumanoidBoneName, number[]> = {} as any;
    HUMANOID_BONES.forEach((b) => {
      newQuats[b] = [...(workingSmplDirect!.quats[b] || [])];
    });

    // 将源位移（可能来自 1.88m 欧美成人或 cm 尺度）换算至 VRM 0.87m 腿长基准
    const vrmMeterScale = 0.87 / Math.max(0.1, rawLegSpan);

    for (let i = 0; i < frames.length; i++) {
      const hx = newHipsPos[i * 3 + 0] ?? 0;
      let hy = newHipsPos[i * 3 + 1] ?? 0.92;
      let hz = newHipsPos[i * 3 + 2] ?? 0;

      if (wasZUp) {
        const ny = hz;
        const nz = -hy;
        hy = ny;
        hz = nz;
        qTmp.set(
          newQuats.hips[i * 4 + 0],
          newQuats.hips[i * 4 + 1],
          newQuats.hips[i * 4 + 2],
          newQuats.hips[i * 4 + 3]
        );
        qTmp.premultiply(qZToY).normalize();
        newQuats.hips[i * 4 + 0] = qTmp.x;
        newQuats.hips[i * 4 + 1] = qTmp.y;
        newQuats.hips[i * 4 + 2] = qTmp.z;
        newQuats.hips[i * 4 + 3] = qTmp.w;
      }

      newHipsPos[i * 3 + 0] = (hx - offsetX) * vrmMeterScale;
      newHipsPos[i * 3 + 1] = (hy - offsetY) * vrmMeterScale;
      newHipsPos[i * 3 + 2] = (hz - offsetZ) * vrmMeterScale;
    }

    normalizedSmplDirect = {
      hipsPositions: newHipsPos,
      quats: newQuats,
    };
  }

  const finalRest = rest || buildCanonicalTPoseRest(desiredLegSpanMmd, sourceProfile.shoulderToArm);

  return {
    frames,
    restLandmarks: finalRest,
    smplDirectRotations: normalizedSmplDirect,
    sourceProfile,
    targetPmxProfile,
  };
}
