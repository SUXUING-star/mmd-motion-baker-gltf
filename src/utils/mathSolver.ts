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
import { LandmarkDataWithSmpl } from './pointCloudBaker';
import {
    applyRootPostProcessToSolvedHumanoid,
    LandmarkDataWithPostProcess,
    RootPostProcessConfig,
} from './rootPostProcess';

/**
 * 求解单帧完整人体姿态（全解算器共享同一个 frameCache 与全局单例 restCache）。
 */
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

/**
 * 连续解算序列帧。
 */
function solveSequenceContinuous(
  seqFrames: LandmarkFrame[],
  scaleFactor: number,
  ankleBaseY: number,
  restCache?: LandmarkCache,
  initPrevQuats?: Partial<Record<HumanoidBoneName, THREE.Quaternion>>
): SequenceSolveResult {
  const hipsArr: THREE.Vector3[] = [];
  const quatsArr: Record<HumanoidBoneName, THREE.Quaternion[]> = {} as any;
  HUMANOID_BONES.forEach((k) => (quatsArr[k] = []));

  const prevQuats: Partial<Record<HumanoidBoneName, THREE.Quaternion>> = {
    ...(initPrevQuats || {}),
  };

  for (let i = 0; i < seqFrames.length; i++) {
    // 每一帧实例化一个 cache，该帧内部全部算子复用该缓存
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

/**
 * 高斯 SLERP 平滑。
 */
function applyQuaternionSlerpSmoothing(
  quatTracksData: Record<HumanoidBoneName, number[]>,
  smoothStrength?: number
): void {
  if (!smoothStrength || smoothStrength <= 0) return;

  const alpha = Math.max(0, Math.min(1, smoothStrength / 100));
  const sigma = 0.5 + alpha * 1.1;
  const radius = Math.max(1, Math.ceil(sigma * 2));
  const blend = Math.min(0.85, alpha * 0.65);

  const weights = new Float32Array(radius * 2 + 1);
  for (let d = -radius; d <= radius; d++) {
    weights[d + radius] = Math.exp(-0.5 * (d / sigma) * (d / sigma));
  }

  const qOrig = new THREE.Quaternion();
  const qAvg = new THREE.Quaternion();

  for (const boneName of HUMANOID_BONES) {
    const arr = quatTracksData[boneName];
    if (!arr || arr.length < 12) continue;
    const frameCount = Math.floor(arr.length / 4);
    const out = new Float32Array(arr.length);

    for (let i = 0; i < frameCount; i++) {
      const i4 = i * 4;
      const bx = arr[i4];
      const by = arr[i4 + 1];
      const bz = arr[i4 + 2];
      const bw = arr[i4 + 3];

      let ax = 0, ay = 0, az = 0, aw = 0;
      for (let d = -radius; d <= radius; d++) {
        const idx = Math.max(0, Math.min(frameCount - 1, i + d));
        const j4 = idx * 4;
        const w = weights[d + radius];
        const dot = arr[j4] * bx + arr[j4 + 1] * by + arr[j4 + 2] * bz + arr[j4 + 3] * bw;
        const sgn = dot < 0 ? -1 : 1;
        ax += arr[j4] * sgn * w;
        ay += arr[j4] * sgn * w;
        az += arr[j4] * sgn * w;
        aw += arr[j4] * sgn * w;
      }

      qOrig.set(bx, by, bz, bw).normalize();
      qAvg.set(ax, ay, az, aw).normalize();
      qOrig.slerp(qAvg, blend);

      out[i4] = qOrig.x;
      out[i4 + 1] = qOrig.y;
      out[i4 + 2] = qOrig.z;
      out[i4 + 3] = qOrig.w;
    }

    for (let k = 0; k < arr.length; k++) {
      arr[k] = out[k];
    }
  }
}

/**
 * 求解 52 根标准骨骼四元数主动画轨道。
 */
export function solveAllHumanoidQuaternions(
  data: LandmarkData | LandmarkDataWithPostProcess | LandmarkDataWithSmpl,
  rootPostProcessOverride?: RootPostProcessConfig
) {
  const { frames } = data;
  if (frames.length === 0) {
    return { times: [], hipsPositions: [], quatTracksData: {} as any };
  }

  const extData = data as LandmarkDataWithPostProcess & LandmarkDataWithSmpl;
  const rootPostProcess = rootPostProcessOverride ?? extData.rootPostProcess;
  const smoothStrength = extData.smoothStrength ?? 0;

  // SMPL-X 原生通道
  const smplDirect = extData.smplDirectRotations;
  if (
    smplDirect &&
    !data.loopMode &&
    smplDirect.hipsPositions.length === frames.length * 3
  ) {
    const times: number[] = frames.map((f) => f.time);
    const hipsPositions = [...smplDirect.hipsPositions];
    const quatTracksData: Record<HumanoidBoneName, number[]> = {} as any;

    HUMANOID_BONES.forEach((k) => {
      const src = smplDirect.quats[k];
      if (src && src.length === frames.length * 4) {
        const contTrack: number[] = [];
        let prevQ: THREE.Quaternion | undefined;
        for (let i = 0; i < frames.length; i++) {
          const i4 = i * 4;
          const qRaw = new THREE.Quaternion(src[i4], src[i4 + 1], src[i4 + 2], src[i4 + 3]).normalize();
          const qCont = ensureQuatContinuity(qRaw, prevQ);
          prevQ = qCont.clone();
          contTrack.push(qCont.x, qCont.y, qCont.z, qCont.w);
        }
        quatTracksData[k] = contTrack;
      } else {
        const identityTrack = new Array<number>(frames.length * 4);
        for (let i = 0; i < frames.length; i++) {
          const i4 = i * 4;
          identityTrack[i4] = 0;
          identityTrack[i4 + 1] = 0;
          identityTrack[i4 + 2] = 0;
          identityTrack[i4 + 3] = 1;
        }
        quatTracksData[k] = identityTrack;
      }
    });

    applyQuaternionSlerpSmoothing(quatTracksData, smoothStrength);
    applyRootPostProcessToSolvedHumanoid(hipsPositions, quatTracksData, rootPostProcess);

    return { times, hipsPositions, quatTracksData };
  }

  // 关键优化：绑定姿态只在此处包装成单例 restCache，后续千帧直接复用，不再重复解析！
  const restCache = data.restLandmarks ? toLandmarkCache(data.restLandmarks) : undefined;

  const f0Cache = new LandmarkCache(frames[0].landmarks);
  const pPelvis0 = f0Cache.has(StandardBone.Hips)
    ? f0Cache.get(StandardBone.Hips)
    : f0Cache.get(StandardBone.Root, new THREE.Vector3(0, 9.5, 0));
  const pPelvis0Y = pPelvis0.y;

  const pLAnkle0Y = f0Cache.get(StandardBone.LeftFoot, new THREE.Vector3(0, 1.0, 0)).y;
  const pRAnkle0Y = f0Cache.get(StandardBone.RightFoot, new THREE.Vector3(0, 1.0, 0)).y;
  const ankleBaseY = (pLAnkle0Y + pRAnkle0Y) / 2;

  const mmdLegSpan = Math.max(0.5, pPelvis0Y - ankleBaseY);
  const scaleFactor = 0.87 / mmdLegSpan;

  if (data.loopMode) {
    const loopResult = solveHumanoidRotationLoop(data, (seq, initPrev) =>
      solveSequenceContinuous(seq, scaleFactor, ankleBaseY, restCache, initPrev)
    );
    applyQuaternionSlerpSmoothing(loopResult.quatTracksData, smoothStrength);
    applyRootPostProcessToSolvedHumanoid(
      loopResult.hipsPositions,
      loopResult.quatTracksData,
      rootPostProcess
    );
    return loopResult;
  }

  const frameCount = frames.length;
  const times: number[] = frames.map((f) => f.time);
  const hipsPositions: number[] = [];
  const quatTracksData: Record<HumanoidBoneName, number[]> = {} as any;
  HUMANOID_BONES.forEach((k) => (quatTracksData[k] = []));

  const res = solveSequenceContinuous(frames, scaleFactor, ankleBaseY, restCache);
  for (let i = 0; i < frameCount; i++) {
    const hp = res.hipsArr[i];
    hipsPositions.push(hp.x, hp.y, hp.z);
    HUMANOID_BONES.forEach((k) => {
      const q = res.quatsArr[k][i];
      quatTracksData[k].push(q.x, q.y, q.z, q.w);
    });
  }

  if (frameCount > 4) {
    for (let axis = 0; axis < 3; axis++) {
      const smoothed = new Float32Array(frameCount);
      for (let i = 0; i < frameCount; i++) {
        const p0 = hipsPositions[Math.max(0, i - 1) * 3 + axis];
        const p1 = hipsPositions[i * 3 + axis];
        const p2 = hipsPositions[Math.min(frameCount - 1, i + 1) * 3 + axis];
        smoothed[i] = (p0 + p1 * 2 + p2) * 0.25;
      }
      for (let i = 0; i < frameCount; i++) {
        hipsPositions[i * 3 + axis] = smoothed[i];
      }
    }
  }

  applyQuaternionSlerpSmoothing(quatTracksData, smoothStrength);
  applyRootPostProcessToSolvedHumanoid(hipsPositions, quatTracksData, rootPostProcess);

  return { times, hipsPositions, quatTracksData };
}
