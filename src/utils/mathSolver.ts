// src/utils/mathSolver.ts
import * as THREE from 'three';
import { solveFingers } from '../solvers/fingerSolver';
import { solveHips } from '../solvers/hipsSolver';
import { LandmarkCache, toLandmarkCache } from '../solvers/landmarkCache';
import { solveLimbs } from '../solvers/limbSolver';
import { SequenceSolveResult, solveHumanoidRotationLoop } from '../solvers/loopSolver';
import { ensureQuatContinuity } from '../solvers/mathUtils';
import { solveSpine } from '../solvers/spineSolver';
import { HUMANOID_BONES, HumanoidBoneName, StandardBone } from '../types/boneMapping';
import { LandmarkData, LandmarkFrame } from '../types/types';
import type { LandmarkDataWithSmpl, SmplDirectRotationData } from './pointCloudBaker';
import {
    applyRootPostProcessToSolvedHumanoid,
    LandmarkDataWithPostProcess,
    RootPostProcessConfig,
} from './rootPostProcess';

export interface SolvedHumanoidTracks {
  times: number[];
  hipsPositions: number[];
  quatTracksData: Record<HumanoidBoneName, number[]>;
}

/**
 * 稳定估算当前骨架的腿长基准：优先使用静态 Rest Pose，其次采样真实 3D 大+小腿骨链中位数，
 * 避免第 0 帧恰好处于下蹲/坐姿/腾空时造成全局尺度放大。
 */
function estimateStableMmdLegSpan(
  frames: LandmarkFrame[],
  restCache: LandmarkCache | undefined,
  f0Cache: LandmarkCache,
  ankleBaseY: number
): number {
  if (restCache && (restCache.has(StandardBone.Hips) || restCache.has(StandardBone.Root))) {
    const rPelvis = restCache.has(StandardBone.Hips)
      ? restCache.get(StandardBone.Hips)
      : restCache.get(StandardBone.Root);
    const hasL = restCache.has(StandardBone.LeftFoot);
    const hasR = restCache.has(StandardBone.RightFoot);
    if (hasL || hasR) {
      const lY = hasL ? restCache.get(StandardBone.LeftFoot).y : restCache.get(StandardBone.RightFoot).y;
      const rY = hasR ? restCache.get(StandardBone.RightFoot).y : lY;
      const span = rPelvis.y - (lY + rY) * 0.5;
      if (span > 0.5) return span;
    }
  }

  const chains: number[] = [];
  const step = Math.max(1, Math.floor(frames.length / 24));
  for (let i = 0; i < frames.length; i += step) {
    const c = new LandmarkCache(frames[i].landmarks);
    let best = 0;
    if (c.has(StandardBone.LeftUpperLeg) && c.has(StandardBone.LeftLowerLeg) && c.has(StandardBone.LeftFoot)) {
      const l =
        c.get(StandardBone.LeftUpperLeg).distanceTo(c.get(StandardBone.LeftLowerLeg)) +
        c.get(StandardBone.LeftLowerLeg).distanceTo(c.get(StandardBone.LeftFoot));
      if (l > best) best = l;
    }
    if (c.has(StandardBone.RightUpperLeg) && c.has(StandardBone.RightLowerLeg) && c.has(StandardBone.RightFoot)) {
      const r =
        c.get(StandardBone.RightUpperLeg).distanceTo(c.get(StandardBone.RightLowerLeg)) +
        c.get(StandardBone.RightLowerLeg).distanceTo(c.get(StandardBone.RightFoot));
      if (r > best) best = r;
    }
    if (best > 0.5) chains.push(best);
  }
  if (chains.length > 0) {
    chains.sort((a, b) => a - b);
    return chains[Math.floor(chains.length / 2)] * 1.05;
  }

  const pPelvis0 = f0Cache.has(StandardBone.Hips)
    ? f0Cache.get(StandardBone.Hips)
    : f0Cache.get(StandardBone.Root, new THREE.Vector3(0, 9.5, 0));
  return Math.max(0.5, pPelvis0.y - ankleBaseY);
}

function solveSingleFramePose(
  cache: LandmarkCache,
  scaleFactor: number,
  ankleBaseY: number,
  restCache?: LandmarkCache
): { hipsPos: THREE.Vector3; localMap: Record<HumanoidBoneName, THREE.Quaternion> } {
  const hips = solveHips(cache, scaleFactor, ankleBaseY, restCache);
  const spine = solveSpine(cache, hips.hipsWorldQ, hips.hipForward, restCache);
  const limbs = solveLimbs(
    cache,
    spine.spineWorldQ,
    hips.hipsWorldQ,
    hips.hipSideOrtho,
    spine.spineUp,
    restCache
  );
  const leftFingers = solveFingers(cache, true, limbs.leftHandWorldQ, restCache);
  const rightFingers = solveFingers(cache, false, limbs.rightHandWorldQ, restCache);

  return {
    hipsPos: hips.hipsPosition,
    localMap: {
      hips: hips.hipsWorldQ,
      ...spine.localRotations,
      ...limbs.localRotations,
      ...leftFingers,
      ...rightFingers,
    } as Record<HumanoidBoneName, THREE.Quaternion>,
  };
}

function solveSequenceContinuous(
  seqFrames: LandmarkFrame[],
  scaleFactor: number,
  ankleBaseY: number,
  restCache?: LandmarkCache,
  initPrevQuats?: Partial<Record<HumanoidBoneName, THREE.Quaternion>>
): SequenceSolveResult {
  const hipsArr: THREE.Vector3[] = [];
  const quatsArr: Record<HumanoidBoneName, THREE.Quaternion[]> = {} as Record<
    HumanoidBoneName,
    THREE.Quaternion[]
  >;
  HUMANOID_BONES.forEach((k) => (quatsArr[k] = []));

  const prevQuats: Partial<Record<HumanoidBoneName, THREE.Quaternion>> = {
    ...(initPrevQuats || {}),
  };

  for (let i = 0; i < seqFrames.length; i++) {
    const frameCache = new LandmarkCache(seqFrames[i].landmarks);
    const { hipsPos, localMap } = solveSingleFramePose(
      frameCache,
      scaleFactor,
      ankleBaseY,
      restCache
    );
    hipsArr.push(hipsPos);

    HUMANOID_BONES.forEach((k) => {
      const qRaw = localMap[k] || new THREE.Quaternion(0, 0, 0, 1);
      const qCont = ensureQuatContinuity(qRaw, prevQuats[k]);
      prevQuats[k] = qCont.clone();
      quatsArr[k].push(qCont);
    });
  }

  return { hipsArr, quatsArr, lastPrevQuats: prevQuats };
}

function solveSmplDirectTracks(
  frames: LandmarkFrame[],
  smplDirect: SmplDirectRotationData
): SolvedHumanoidTracks {
  const frameCount = frames.length;
  const times: number[] = frames.map((f) => f.time);
  const hipsPositions = [...smplDirect.hipsPositions];
  const quatTracksData: Record<HumanoidBoneName, number[]> = {} as Record<
    HumanoidBoneName,
    number[]
  >;

  HUMANOID_BONES.forEach((k) => {
    const src = smplDirect.quats[k];
    if (src && src.length === frameCount * 4) {
      const contTrack = new Array<number>(frameCount * 4);
      let prevQ: THREE.Quaternion | undefined;
      for (let i = 0; i < frameCount; i++) {
        const i4 = i * 4;
        const x = src[i4];
        const y = src[i4 + 1];
        const z = src[i4 + 2];
        const w = src[i4 + 3];
        const isValid =
          Number.isFinite(x) &&
          Number.isFinite(y) &&
          Number.isFinite(z) &&
          Number.isFinite(w) &&
          x * x + y * y + z * z + w * w > 1e-12;

        const qRaw = isValid
          ? new THREE.Quaternion(x, y, z, w).normalize()
          : new THREE.Quaternion(0, 0, 0, 1);
        const qCont = ensureQuatContinuity(qRaw, prevQ);
        prevQ = qCont.clone();

        contTrack[i4] = qCont.x;
        contTrack[i4 + 1] = qCont.y;
        contTrack[i4 + 2] = qCont.z;
        contTrack[i4 + 3] = qCont.w;
      }
      quatTracksData[k] = contTrack;
    } else {
      const identityTrack = new Array<number>(frameCount * 4);
      for (let i = 0; i < frameCount; i++) {
        const i4 = i * 4;
        identityTrack[i4] = 0;
        identityTrack[i4 + 1] = 0;
        identityTrack[i4 + 2] = 0;
        identityTrack[i4 + 3] = 1;
      }
      quatTracksData[k] = identityTrack;
    }
  });

  return { times, hipsPositions, quatTracksData };
}

export function solveAllHumanoidQuaternions(
  data: LandmarkData | LandmarkDataWithPostProcess | LandmarkDataWithSmpl,
  rootPostProcessOverride?: RootPostProcessConfig
): SolvedHumanoidTracks {
  const { frames } = data;
  if (frames.length === 0) {
    return {
      times: [],
      hipsPositions: [],
      quatTracksData: {} as Record<HumanoidBoneName, number[]>,
    };
  }

  const extData = data as LandmarkDataWithPostProcess & LandmarkDataWithSmpl;
  const rootPostProcess = rootPostProcessOverride ?? extData.rootPostProcess;

  // 1. SMPL / SMPL-X 原生局部旋转直通通道
  const smplDirect = extData.smplDirectRotations;
  if (
    smplDirect &&
    !data.loopMode &&
    smplDirect.hipsPositions.length === frames.length * 3
  ) {
    const result = solveSmplDirectTracks(frames, smplDirect);
    applyRootPostProcessToSolvedHumanoid(
      result.hipsPositions,
      result.quatTracksData,
      rootPostProcess
    );
    return result;
  }

  // 2. 构建静态绑定姿态单例缓存与全局人体尺度基准
  const restCache = data.restLandmarks ? toLandmarkCache(data.restLandmarks) : undefined;
  const f0Cache = new LandmarkCache(frames[0].landmarks);

  const pLAnkle0Y = f0Cache.get(StandardBone.LeftFoot, new THREE.Vector3(0, 1.0, 0)).y;
  const pRAnkle0Y = f0Cache.get(StandardBone.RightFoot, new THREE.Vector3(0, 1.0, 0)).y;
  const ankleBaseY = (pLAnkle0Y + pRAnkle0Y) * 0.5;

  const mmdLegSpan = estimateStableMmdLegSpan(frames, restCache, f0Cache, ankleBaseY);
  const scaleFactor = 0.87 / mmdLegSpan;

  // 3. 循环闭环解算通道
  if (data.loopMode) {
    const loopResult = solveHumanoidRotationLoop(data, (seq, initPrev) =>
      solveSequenceContinuous(seq, scaleFactor, ankleBaseY, restCache, initPrev)
    );
    applyRootPostProcessToSolvedHumanoid(
      loopResult.hipsPositions,
      loopResult.quatTracksData,
      rootPostProcess
    );
    return loopResult;
  }

  // 4. 常规序列纯解算通道
  const frameCount = frames.length;
  const times: number[] = frames.map((f) => f.time);
  const hipsPositions = new Array<number>(frameCount * 3);
  const quatTracksData: Record<HumanoidBoneName, number[]> = {} as Record<
    HumanoidBoneName,
    number[]
  >;
  HUMANOID_BONES.forEach((k) => {
    quatTracksData[k] = new Array<number>(frameCount * 4);
  });

  const res = solveSequenceContinuous(frames, scaleFactor, ankleBaseY, restCache);
  for (let i = 0; i < frameCount; i++) {
    const i3 = i * 3;
    const i4 = i * 4;
    const hp = res.hipsArr[i];
    hipsPositions[i3] = hp.x;
    hipsPositions[i3 + 1] = hp.y;
    hipsPositions[i3 + 2] = hp.z;

    for (let b = 0; b < HUMANOID_BONES.length; b++) {
      const k = HUMANOID_BONES[b];
      const q = res.quatsArr[k][i];
      const track = quatTracksData[k];
      track[i4] = q.x;
      track[i4 + 1] = q.y;
      track[i4 + 2] = q.z;
      track[i4 + 3] = q.w;
    }
  }

  applyRootPostProcessToSolvedHumanoid(hipsPositions, quatTracksData, rootPostProcess);

  return { times, hipsPositions, quatTracksData };
}
