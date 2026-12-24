// src/utils/handSemantic/index.ts
import * as THREE from 'three';
import { LandmarkData, LandmarkFrame } from '../../types/types';
import type { LandmarkDataWithSmpl } from '../pointCloudBaker';
import {
    applyRetargetedArmFix,
    applyVmdArmFix,
    cloneSmplDirectForArmFix,
    solveTargetArmIkPositions,
    syncSmplDirectArmFrame,
} from './armIkSolver';
import { measureRigProps } from './geometry';
import { computeTargetPlan, evaluateFrameSemanticPair, resolveRange } from './semanticPlanner';
import {
    DEFAULT_HAND_SEMANTIC_FIX,
    DISPLAY_ARM_REF_M,
    DRIFT_FLAG_THRESHOLD_M,
    HandSemanticAnalysisParams,
    HandSemanticFixConfig,
    HandSemanticFrameMetric,
    HandSemanticReport,
    isHandSemanticFixActive,
} from './types';

export { extractTargetRestLandmarksFromMesh } from './geometry';
export * from './types';

/** 分析指定时间轴内 Source 与 Target PMX 的手腕末端语义差异与交叉穿模帧 */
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
  const nonVmdSrcProps = !isVmdMode
    ? measureRigProps(targetData.restLandmarks, targetData.frames)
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
      sourceShoulderToArm: nonVmdSrcProps?.shoulderToArm ?? targetProps.shoulderToArm,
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
      sourcePmxProps,
      nonVmdSrcProps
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

    const totalErrBeforeM =
      (pair.targetPose.left.pWrist.distanceTo(plan.semanticWorldL) +
        pair.targetPose.right.pWrist.distanceTo(plan.semanticWorldR)) *
      0.5 *
      dispScale;
    const gapErrBeforeM = Math.abs(plan.targetGapM - plan.sourceGapM);

    let fixedL = pair.targetPose.left.pWrist;
    let fixedR = pair.targetPose.right.pWrist;
    if (plan.weight > 1e-5) {
      const bTargetL = new THREE.Vector3().lerpVectors(pair.targetPose.left.pWrist, plan.worldTargetL, plan.weight);
      const bTargetR = new THREE.Vector3().lerpVectors(pair.targetPose.right.pWrist, plan.worldTargetR, plan.weight);
      fixedL = solveTargetArmIkPositions(pair.targetPose.left, pair.targetPose.basis, bTargetL, true, simCfg.shoulderAssist).pWrist;
      fixedR = solveTargetArmIkPositions(pair.targetPose.right, pair.targetPose.basis, bTargetR, false, simCfg.shoulderAssist).pWrist;
    }

    const fixedGapM = fixedL.distanceTo(fixedR) * dispScale;
    const totalErrAfterM =
      (fixedL.distanceTo(plan.semanticWorldL) + fixedR.distanceTo(plan.semanticWorldR)) *
      0.5 *
      dispScale;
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

/** 生成修正后的 LandmarkData（非破坏性拷贝；同步更新手指与 smplDirectRotations） */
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
  const nonVmdSrcProps = !isVmdMode
    ? measureRigProps(targetData.restLandmarks, targetData.frames)
    : null;

  const [rangeStart, rangeEnd] = resolveRange(frameCount, config);
  const nextFrames: LandmarkFrame[] = targetData.frames.slice();

  const extData = targetData as LandmarkDataWithSmpl;
  const smplClone = cloneSmplDirectForArmFix(extData.smplDirectRotations, frameCount);

  for (let i = rangeStart; i <= rangeEnd; i++) {
    const pair = evaluateFrameSemanticPair(
      i,
      targetData,
      targetProps,
      isVmdMode,
      config,
      sourcePmxData,
      sourcePmxProps,
      nonVmdSrcProps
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

    if (isVmdMode) {
      applyVmdArmFix(srcFrame.landmarks, lm, ikL, ikR);
    } else {
      applyRetargetedArmFix(srcFrame.landmarks, lm, ikL, true);
      applyRetargetedArmFix(srcFrame.landmarks, lm, ikR, false);
    }

    if (smplClone) {
      syncSmplDirectArmFrame(smplClone.bones, smplClone.data.quats, smplClone.data.hipsPositions, i, ikL, ikR);
    }

    nextFrames[i] = { ...srcFrame, landmarks: lm };
  }

  return {
    ...targetData,
    frames: nextFrames,
    ...(smplClone ? { smplDirectRotations: smplClone.data } : {}),
  } as LandmarkDataWithSmpl;
}
