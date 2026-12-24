// src/utils/handSemantic/semanticPlanner.ts
import * as THREE from 'three';
import { LandmarkData } from '../../types/types';
import {
    basisToWorld,
    clamp,
    extractBodyPose,
    sampleLandmarksAtTime,
    smoothstep,
    worldToBasis,
} from './geometry';
import {
    DISPLAY_ARM_REF_M,
    HandSemanticFixConfig,
    REF_PRESET_SHOULDER_TO_ARM,
    RigProps,
    SemanticPair,
    TargetPlan,
} from './types';

export function resolveRefShoulderToArm(cfg: HandSemanticFixConfig): number {
  if (cfg.refPreset === 'custom') {
    return clamp(cfg.refShoulderToArmRatio, 0.45, 1.15);
  }
  return REF_PRESET_SHOULDER_TO_ARM[cfg.refPreset];
}

export function resolveRange(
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

/**
 * 构建当前帧的 Source vs Target 手腕语义配对。
 * sourceProps 预测量一次后传入，避免非 VMD 模式下逐帧重复统计引起尺度抖动。
 */
export function evaluateFrameSemanticPair(
  frameIdx: number,
  targetData: LandmarkData,
  targetProps: RigProps,
  isVmdMode: boolean,
  cfg: HandSemanticFixConfig,
  sourcePmxData?: LandmarkData | null,
  sourcePmxProps?: RigProps | null,
  nonVmdSrcProps?: RigProps | null
): SemanticPair | null {
  const tgtFrame = targetData.frames[frameIdx];
  if (!tgtFrame) return null;

  const rawPose = extractBodyPose(tgtFrame.landmarks);
  if (!rawPose) return null;

  const unitToM = DISPLAY_ARM_REF_M / Math.max(1e-4, targetProps.armLen);

  // 情况 1：VMD 模式 + 已上传原版参考 PMX（1:1 语义基准）
  if (isVmdMode && sourcePmxData && sourcePmxProps) {
    const srcLm = sampleLandmarksAtTime(sourcePmxData, tgtFrame.time);
    if (!srcLm) return null;
    const srcPose = extractBodyPose(srcLm);
    if (!srcPose) return null;

    const armRatio = targetProps.armLen / Math.max(1e-4, sourcePmxProps.armLen);
    return {
      sourceKind: 'uploaded_pmx',
      sourceShoulderToArm: sourcePmxProps.shoulderToArm,
      targetShoulderToArm: targetProps.shoulderToArm,
      srcLocalL: worldToBasis(srcPose.left.pWrist, srcPose.basis, true, new THREE.Vector3()).multiplyScalar(armRatio),
      srcLocalR: worldToBasis(srcPose.right.pWrist, srcPose.basis, true, new THREE.Vector3()).multiplyScalar(armRatio),
      tgtLocalL: worldToBasis(rawPose.left.pWrist, rawPose.basis, true, new THREE.Vector3()),
      tgtLocalR: worldToBasis(rawPose.right.pWrist, rawPose.basis, true, new THREE.Vector3()),
      targetArmLenUnit: targetProps.armLen,
      targetPose: rawPose,
      unitToM,
    };
  }

  // 情况 2：VMD 模式 + 标准参考比例估算
  if (isVmdMode) {
    const refShoulderToArm = resolveRefShoulderToArm(cfg);
    const refShoulderHalf = targetProps.armLen * refShoulderToArm * 0.5;
    const curLUpperLocal = worldToBasis(rawPose.left.pUpperArm, rawPose.basis, true, new THREE.Vector3());
    const curRUpperLocal = worldToBasis(rawPose.right.pUpperArm, rawPose.basis, true, new THREE.Vector3());

    const refLUpperLocal = new THREE.Vector3(refShoulderHalf, curLUpperLocal.y, curLUpperLocal.z);
    const refRUpperLocal = new THREE.Vector3(-refShoulderHalf, curRUpperLocal.y, curRUpperLocal.z);

    const lUpperVec = worldToBasis(new THREE.Vector3().subVectors(rawPose.left.pElbow, rawPose.left.pUpperArm), rawPose.basis, false, new THREE.Vector3());
    const lForeVec = worldToBasis(new THREE.Vector3().subVectors(rawPose.left.pWrist, rawPose.left.pElbow), rawPose.basis, false, new THREE.Vector3());
    const rUpperVec = worldToBasis(new THREE.Vector3().subVectors(rawPose.right.pElbow, rawPose.right.pUpperArm), rawPose.basis, false, new THREE.Vector3());
    const rForeVec = worldToBasis(new THREE.Vector3().subVectors(rawPose.right.pWrist, rawPose.right.pElbow), rawPose.basis, false, new THREE.Vector3());

    return {
      sourceKind: 'reference_rig',
      sourceShoulderToArm: refShoulderToArm,
      targetShoulderToArm: targetProps.shoulderToArm,
      srcLocalL: refLUpperLocal.add(lUpperVec).add(lForeVec),
      srcLocalR: refRUpperLocal.add(rUpperVec).add(rForeVec),
      tgtLocalL: worldToBasis(rawPose.left.pWrist, rawPose.basis, true, new THREE.Vector3()),
      tgtLocalR: worldToBasis(rawPose.right.pWrist, rawPose.basis, true, new THREE.Vector3()),
      targetArmLenUnit: targetProps.armLen,
      targetPose: rawPose,
      unitToM,
    };
  }

  // 情况 3：非 VMD 模式（targetData 本身是 Source，按 Target PMX 真实肩宽与臂长模拟重定向后手腕位置）
  const srcArmLen = Math.max(
    1e-4,
    nonVmdSrcProps?.armLen ??
      rawPose.left.pUpperArm.distanceTo(rawPose.left.pElbow) +
        rawPose.left.pElbow.distanceTo(rawPose.left.pWrist)
  );
  const armRatio = targetProps.armLen / srcArmLen;

  const srcLocalL = worldToBasis(rawPose.left.pWrist, rawPose.basis, true, new THREE.Vector3()).multiplyScalar(armRatio);
  const srcLocalR = worldToBasis(rawPose.right.pWrist, rawPose.basis, true, new THREE.Vector3()).multiplyScalar(armRatio);

  const lUpperDir = worldToBasis(new THREE.Vector3().subVectors(rawPose.left.pElbow, rawPose.left.pUpperArm).normalize(), rawPose.basis, false, new THREE.Vector3());
  const lForeDir = worldToBasis(new THREE.Vector3().subVectors(rawPose.left.pWrist, rawPose.left.pElbow).normalize(), rawPose.basis, false, new THREE.Vector3());
  const rUpperDir = worldToBasis(new THREE.Vector3().subVectors(rawPose.right.pElbow, rawPose.right.pUpperArm).normalize(), rawPose.basis, false, new THREE.Vector3());
  const rForeDir = worldToBasis(new THREE.Vector3().subVectors(rawPose.right.pWrist, rawPose.right.pElbow).normalize(), rawPose.basis, false, new THREE.Vector3());

  const tgtLUpperLocal = targetProps.lUpperLocal.clone();
  const tgtLElbowLocal = tgtLUpperLocal.clone().addScaledVector(lUpperDir, targetProps.l1);
  const tgtLocalL = tgtLElbowLocal.clone().addScaledVector(lForeDir, targetProps.l2);

  const tgtRUpperLocal = targetProps.rUpperLocal.clone();
  const tgtRElbowLocal = tgtRUpperLocal.clone().addScaledVector(rUpperDir, targetProps.l1);
  const tgtLocalR = tgtRElbowLocal.clone().addScaledVector(rForeDir, targetProps.l2);

  const tgtToSrc = srcArmLen / Math.max(1e-4, targetProps.armLen);
  return {
    sourceKind: 'non_vmd_source',
    sourceShoulderToArm: nonVmdSrcProps?.shoulderToArm ?? targetProps.shoulderToArm,
    targetShoulderToArm: targetProps.shoulderToArm,
    srcLocalL,
    srcLocalR,
    tgtLocalL,
    tgtLocalR,
    targetArmLenUnit: targetProps.armLen,
    targetPose: {
      basis: rawPose.basis,
      left: {
        pShoulder: rawPose.left.pShoulder,
        pUpperArm: basisToWorld(tgtLUpperLocal.multiplyScalar(tgtToSrc), rawPose.basis, true, new THREE.Vector3()),
        pElbow: basisToWorld(tgtLElbowLocal.multiplyScalar(tgtToSrc), rawPose.basis, true, new THREE.Vector3()),
        pWrist: basisToWorld(tgtLocalL.clone().multiplyScalar(tgtToSrc), rawPose.basis, true, new THREE.Vector3()),
        hasShoulder: rawPose.left.hasShoulder,
      },
      right: {
        pShoulder: rawPose.right.pShoulder,
        pUpperArm: basisToWorld(tgtRUpperLocal.multiplyScalar(tgtToSrc), rawPose.basis, true, new THREE.Vector3()),
        pElbow: basisToWorld(tgtRElbowLocal.multiplyScalar(tgtToSrc), rawPose.basis, true, new THREE.Vector3()),
        pWrist: basisToWorld(tgtLocalR.clone().multiplyScalar(tgtToSrc), rawPose.basis, true, new THREE.Vector3()),
        hasShoulder: rawPose.right.hasShoulder,
      },
    },
    unitToM,
  };
}

export function computeTargetPlan(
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

  const srcDiffLocal = new THREE.Vector3().subVectors(pair.srcLocalL, pair.srcLocalR);
  const tgtDiffLocal = new THREE.Vector3().subVectors(pair.tgtLocalL, pair.tgtLocalR);
  const sourceGapM = srcDiffLocal.length() * invUnitToDisplay;
  const targetGapM = tgtDiffLocal.length() * invUnitToDisplay;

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

  const tgtArmLenWorld = Math.max(
    1e-4,
    pair.targetPose.left.pUpperArm.distanceTo(pair.targetPose.left.pElbow) +
      pair.targetPose.left.pElbow.distanceTo(pair.targetPose.left.pWrist)
  );
  const localToTargetWorld = tgtArmLenWorld / Math.max(1e-4, pair.targetArmLenUnit);

  return {
    worldTargetL: basisToWorld(targetLocalL.multiplyScalar(localToTargetWorld), basis, true, new THREE.Vector3()),
    worldTargetR: basisToWorld(targetLocalR.multiplyScalar(localToTargetWorld), basis, true, new THREE.Vector3()),
    semanticWorldL: basisToWorld(pair.srcLocalL.clone().multiplyScalar(localToTargetWorld), basis, true, new THREE.Vector3()),
    semanticWorldR: basisToWorld(pair.srcLocalR.clone().multiplyScalar(localToTargetWorld), basis, true, new THREE.Vector3()),
    sourceGapM,
    targetGapM,
    isContact,
    isCrossing,
    weight,
  };
}
