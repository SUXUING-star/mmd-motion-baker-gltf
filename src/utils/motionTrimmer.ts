// src/utils/motionTrimmer.ts
import {
    buildLoopedLandmarkData,
    findBestLoopEndFrameInSolver,
    findLoopCandidatesInSolver,
} from '../solvers/loopSolver';
import { HUMANOID_BONES, HumanoidBoneName } from '../types/boneMapping';
import { LandmarkData, LandmarkFrame } from '../types/types';
import { LandmarkDataWithSmpl, SmplDirectRotationData } from './pointCloudBaker';

export interface LoopCandidate {
  startFrame: number;
  endFrame: number;
  duration: number;
  score: number;
  distance: number;
}

export interface LoopRegionConfig {
  startFrame: number;
  endFrame: number;
  blendDuration: number;
  inPlace: boolean;
}

export function findLoopCandidates(
  landmarkData: LandmarkData,
  minGapFrames = 24,
  maxCandidates = 4
): LoopCandidate[] {
  return findLoopCandidatesInSolver(landmarkData, minGapFrames, maxCandidates);
}

export function findBestLoopEndFrame(
  landmarkData: LandmarkData,
  startFrameIndex = 0,
  minGapFrames = 24
): { bestFrameIndex: number; bestTime: number; minDistance: number } {
  return findBestLoopEndFrameInSolver(landmarkData, startFrameIndex, minGapFrames);
}

export function applyLoopSegmentToLandmarkData(
  landmarkData: LandmarkData,
  startFrameIndex: number,
  endFrameIndex: number,
  blendDuration: number,
  inPlace = true
): LandmarkData {
  return buildLoopedLandmarkData(
    landmarkData,
    startFrameIndex,
    endFrameIndex,
    blendDuration,
    inPlace
  );
}

function sliceSmplDirectRotations(
  smplDirect: SmplDirectRotationData | undefined,
  rawTotal: number,
  safeStart: number,
  safeEnd: number
): SmplDirectRotationData | undefined {
  if (!smplDirect || smplDirect.hipsPositions.length !== rawTotal * 3) {
    return undefined;
  }

  const slicedHips = smplDirect.hipsPositions.slice(safeStart * 3, (safeEnd + 1) * 3);
  const slicedQuats: Record<HumanoidBoneName, number[]> = {} as any;
  const expectedCount = safeEnd - safeStart + 1;

  for (const bone of HUMANOID_BONES) {
    const src = smplDirect.quats[bone];
    if (src && src.length === rawTotal * 4) {
      slicedQuats[bone] = src.slice(safeStart * 4, (safeEnd + 1) * 4);
    } else {
      const identity = new Array<number>(expectedCount * 4);
      for (let i = 0; i < expectedCount; i++) {
        const i4 = i * 4;
        identity[i4] = 0;
        identity[i4 + 1] = 0;
        identity[i4 + 2] = 0;
        identity[i4 + 3] = 1;
      }
      slicedQuats[bone] = identity;
    }
  }

  return {
    hipsPositions: slicedHips,
    quats: slicedQuats,
  };
}

export function trimLandmarkData(
  landmarkData: LandmarkData,
  startFrameIndex: number,
  endFrameIndex: number
): LandmarkData {
  const rawTotal = landmarkData.frames.length;
  const safeStart = Math.max(0, Math.min(startFrameIndex, rawTotal - 1));
  const safeEnd = Math.max(safeStart, Math.min(endFrameIndex, rawTotal - 1));

  const slicedFrames = landmarkData.frames.slice(safeStart, safeEnd + 1);
  const fps = landmarkData.fps || 30;

  const normalizedFrames: LandmarkFrame[] = slicedFrames.map((f, idx) => ({
    ...f,
    time: idx / fps,
    previewTime: f.previewTime ?? f.time,
  }));

  const totalFrames = normalizedFrames.length;
  const duration = totalFrames > 0 ? normalizedFrames[totalFrames - 1].time : 0;

  const extData = landmarkData as LandmarkDataWithSmpl;
  const slicedSmplDirect = sliceSmplDirectRotations(
    extData.smplDirectRotations,
    rawTotal,
    safeStart,
    safeEnd
  );

  const existingLoopStart = landmarkData.loopStartFrame ?? 0;
  const keepLoopMetadata =
    !!landmarkData.loopMode &&
    safeEnd === rawTotal - 1 &&
    safeStart <= existingLoopStart;

  if (keepLoopMetadata) {
    const out: LandmarkDataWithSmpl = {
      ...landmarkData,
      totalFrames,
      duration,
      frames: normalizedFrames,
      loopStartFrame: existingLoopStart - safeStart,
      ...(slicedSmplDirect ? { smplDirectRotations: slicedSmplDirect } : { smplDirectRotations: undefined }),
    };
    return out;
  }

  const out: LandmarkDataWithSmpl = {
    ...landmarkData,
    totalFrames,
    duration,
    frames: normalizedFrames,
    loopMode: undefined,
    loopStartFrame: undefined,
    loopBridgeFrames: 0,
    bridgeContinuation: undefined,
    bridgeLeadIn: undefined,
    ...(slicedSmplDirect ? { smplDirectRotations: slicedSmplDirect } : { smplDirectRotations: undefined }),
  };
  return out;
}
