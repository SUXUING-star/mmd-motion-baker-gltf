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
import { LandmarkDataWithSmpl, SmplDirectRotationData } from './pointCloudBaker';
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
 * 求解单帧完整人体姿态（骨盆平移 + 52 根标准 Humanoid 骨骼局部四元数）。
 * 全解算器共享当前帧的 LandmarkCache 与静态单例 restCache，不做任何平滑或滤波篡改。
 *
 * @param cache - 当前帧关键点缓存组件
 * @param scaleFactor - 骨骼尺度归一化缩放系数
 * @param ankleBaseY - 初始帧双踝基准高度
 * @param restCache - 绑定姿态关键点缓存组件（可选）
 * @returns 骨盆世界坐标与 52 根骨骼局部四元数映射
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
 * 连续解算动作序列，并在时间轴上保证四元数双重覆盖符号连续化（q 与 -q 对齐同一半球）。
 *
 * @param seqFrames - 连续关键点帧序列
 * @param scaleFactor - 尺度缩放系数
 * @param ankleBaseY - 双踝基准高度
 * @param restCache - 绑定姿态缓存
 * @param initPrevQuats - 初始前驱四元数状态（用于多段序列拼接）
 * @returns 序列骨盆位移、52 根骨骼连续四元数轨迹及末帧状态
 */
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

/**
 * 构建 SMPL / SMPL-X 原生局部四元数直通轨道（含有限值校验与符号连续化）。
 *
 * @param frames - 关键点帧序列（仅取时间戳与帧数）
 * @param smplDirect - SMPL 原生局部旋转与骨盆位移数据
 * @returns 标准化后的时间轴、骨盆位移与 52 根骨骼四元数轨道
 */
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

/**
 * 纯数学解算主入口：将点云数据（或 SMPL 原生数据）解算为 52 根标准 Humanoid 骨骼动画轨道。
 * 职责严格限定为“几何/运动学解算 + 符号连续化 + 循环闭环 + Root 空间后处理”，
 * 不包含任何时域平滑或滤波操作（平滑统一由 motionSmoother 预处理完成）。
 *
 * @param data - 点云帧数据（兼容 SMPL 扩展与 Root 后处理配置）
 * @param rootPostProcessOverride - 外部覆盖的根骨骼后处理配置
 * @returns 时间轴 times、骨盆位移 hipsPositions 与 52 根骨骼四元数轨道 quatTracksData
 */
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

  const pPelvis0 = f0Cache.has(StandardBone.Hips)
    ? f0Cache.get(StandardBone.Hips)
    : f0Cache.get(StandardBone.Root, new THREE.Vector3(0, 9.5, 0));
  const pLAnkle0Y = f0Cache.get(StandardBone.LeftFoot, new THREE.Vector3(0, 1.0, 0)).y;
  const pRAnkle0Y = f0Cache.get(StandardBone.RightFoot, new THREE.Vector3(0, 1.0, 0)).y;
  const ankleBaseY = (pLAnkle0Y + pRAnkle0Y) * 0.5;

  const mmdLegSpan = Math.max(0.5, pPelvis0.y - ankleBaseY);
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

  // 4. 常规序列纯解算通道（零平滑篡改）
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
