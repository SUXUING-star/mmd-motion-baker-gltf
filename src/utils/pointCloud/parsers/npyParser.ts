// src/utils/pointCloud/parsers/npyParser.ts
import * as THREE from 'three';
import { HUMANOID_BONES, HumanoidBoneName } from '../../../types/boneMapping';
import { LandmarkFrame } from '../../../types/types';
import {
    axisAngleToQuat,
    KIT_21_MAPPING,
    roundVec3,
    SMPL_22_MAPPING,
    SMPL_JOINT_NAME_TO_HUMANOID,
    SMPLX_52_NAMES,
    SMPLX_55_NAMES,
    SMPLX_LEFT_FINGERS,
    SMPLX_RIGHT_FINGERS,
    STANDARD_BODY_BONES,
} from '../boneMappings';
import {
    buildScaledSourceHierarchy,
    inferStandingPelvisHeightFromTrans,
    resolveTargetSourceHeightMeters,
} from '../skeletonRetargeter';
import type { ParsedMotionFrames, SourceRetargetOptions } from '../types';

function float16ToFloat32(h: number): number {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7c00) >> 10;
  const f = h & 0x03ff;
  if (e === 0) return (s ? -1 : 1) * Math.pow(2, -14) * (f / Math.pow(2, 10));
  if (e === 0x1f) return f ? NaN : (s ? -1 : 1) * Infinity;
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / Math.pow(2, 10));
}

function parseNpyBuffer(buffer: ArrayBuffer): { shape: number[]; data: Float32Array } {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  if (
    bytes.length < 10 ||
    bytes[0] !== 0x93 || bytes[1] !== 0x4e || bytes[2] !== 0x55 ||
    bytes[3] !== 0x4d || bytes[4] !== 0x50 || bytes[5] !== 0x59
  ) {
    throw new Error('无效的 .npy 文件：缺少 NUMPY 文件头');
  }

  const major = bytes[6];
  const headerLen = major === 1 ? view.getUint16(8, true) : view.getUint32(8, true);
  const offset = major === 1 ? 10 : 12;
  const headerStr = new TextDecoder('latin1').decode(bytes.subarray(offset, offset + headerLen));
  const dataOffset = offset + headerLen;

  const descr = headerStr.match(/'descr'\s*:\s*'([^']+)'/)?.[1];
  const shape = headerStr
    .match(/'shape'\s*:\s*\(([^)]*)\)/)?.[1]
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((n) => Number(n)) || [];

  if (!descr) throw new Error(`无法解析 .npy header: ${headerStr}`);

  const totalCount = shape.reduce((a, b) => a * b, 1);
  const littleEndian = descr[0] !== '>';
  const dtype = descr.slice(1);

  const flat = new Float32Array(totalCount);
  for (let i = 0; i < totalCount; i++) {
    switch (dtype) {
      case 'f4': flat[i] = view.getFloat32(dataOffset + i * 4, littleEndian); break;
      case 'f8': flat[i] = view.getFloat64(dataOffset + i * 8, littleEndian); break;
      case 'f2': flat[i] = float16ToFloat32(view.getUint16(dataOffset + i * 2, littleEndian)); break;
      case 'i4': flat[i] = view.getInt32(dataOffset + i * 4, littleEndian); break;
      case 'i2': flat[i] = view.getInt16(dataOffset + i * 2, littleEndian); break;
      case 'u1': flat[i] = bytes[dataOffset + i]; break;
      default: throw new Error(`不支持的 .npy 数据类型: ${descr}`);
    }
  }

  return { shape, data: flat };
}

function recoverFromRic263(data: Float32Array, numFrames: number, jointsNum = 22): Float32Array {
  const out = new Float32Array(numFrames * jointsNum * 3);
  const featDim = 263;

  let accAng = 0;
  let accX = 0;
  let accZ = 0;

  const qInv = new THREE.Quaternion();
  const v = new THREE.Vector3();

  for (let t = 0; t < numFrames; t++) {
    const base = t * featDim;
    const prevBase = (t - 1) * featDim;

    if (t > 0) accAng += data[prevBase + 0];
    qInv.set(0, -Math.sin(accAng), 0, Math.cos(accAng)).normalize();

    if (t > 0) {
      v.set(data[prevBase + 1], 0, data[prevBase + 2]).applyQuaternion(qInv);
      accX += v.x;
      accZ += v.z;
    }
    const rootY = data[base + 3];

    const outBase = t * jointsNum * 3;
    out[outBase + 0] = accX;
    out[outBase + 1] = rootY;
    out[outBase + 2] = accZ;

    for (let j = 1; j < jointsNum; j++) {
      const ricIdx = base + 4 + (j - 1) * 3;
      v.set(data[ricIdx], data[ricIdx + 1], data[ricIdx + 2]).applyQuaternion(qInv);
      out[outBase + j * 3 + 0] = v.x + accX;
      out[outBase + j * 3 + 1] = v.y;
      out[outBase + j * 3 + 2] = v.z + accZ;
    }
  }

  return out;
}

/**
 * 解析 SMPL / SMPL-X 原始 .npy: [trans(3), poses_axis_angle(J*3)]
 * 支持 J = 55 (dim=168), 52 (dim=159), 24 (dim=75), 22 (dim=69)
 */
function parseSmplAxisAngleNpy(
  rawData: Float32Array,
  numFrames: number,
  featDim: number,
  options?: Partial<SourceRetargetOptions>
): ParsedMotionFrames {
  const fps = 30;
  const numJoints = (featDim - 3) / 3;
  const jointNames = numJoints === 55 ? SMPLX_55_NAMES : SMPLX_52_NAMES.slice(0, numJoints);

  const data = new Float32Array(rawData);
  const rowValid = new Array<boolean>(numFrames).fill(false);
  for (let t = 0; t < numFrames; t++) {
    const off = t * featDim;
    let sumAbs = 0;
    for (let k = 0; k < featDim; k++) {
      sumAbs += Math.abs(data[off + k]);
    }
    rowValid[t] = sumAbs > 1e-5;
  }
  const firstValidRow = rowValid.findIndex(Boolean);
  if (firstValidRow > 0) {
    for (let t = 0; t < firstValidRow; t++) {
      data.set(data.subarray(firstValidRow * featDim, (firstValidRow + 1) * featDim), t * featDim);
      rowValid[t] = true;
    }
  }
  if (firstValidRow !== -1) {
    for (let t = firstValidRow + 1; t < numFrames; t++) {
      if (!rowValid[t]) {
        data.set(data.subarray((t - 1) * featDim, t * featDim), t * featDim);
        rowValid[t] = true;
      }
    }
  }

  // 从 trans Y/Z 和膝关节屈曲角自动推断 SMPL 受试者的站立骨盆高度 -> 身高
  const transYArr: number[] = [];
  const transZArr: number[] = [];
  const kneeAngleArr: number[] = [];
  for (let t = 0; t < numFrames; t++) {
    const rowOff = t * featDim;
    transYArr.push(data[rowOff + 1]);
    transZArr.push(data[rowOff + 2]);
    // joint 4=left_knee, 5=right_knee
    const lkOff = rowOff + 3 + 4 * 3;
    const rkOff = rowOff + 3 + 5 * 3;
    const lkAng = Math.hypot(data[lkOff] || 0, data[lkOff + 1] || 0, data[lkOff + 2] || 0);
    const rkAng = Math.hypot(data[rkOff] || 0, data[rkOff + 1] || 0, data[rkOff + 2] || 0);
    kneeAngleArr.push(Math.max(lkAng, rkAng));
  }

  const pelvisY = inferStandingPelvisHeightFromTrans(transYArr, kneeAngleArr);
  const pelvisZ = inferStandingPelvisHeightFromTrans(transZArr, kneeAngleArr);
  const inferredPelvisH = pelvisY ?? pelvisZ;
  const inferredHeightM = inferredPelvisH ? inferredPelvisH / 0.535 : 1.72;
  const sourceHeightM = resolveTargetSourceHeightMeters(options, inferredHeightM);

  const canonicalBones = buildScaledSourceHierarchy(sourceHeightM, 0.72);
  const restPosMap: Record<HumanoidBoneName, THREE.Vector3> = {} as any;
  HUMANOID_BONES.forEach((b) => {
    restPosMap[b] = canonicalBones[b].position.clone();
  });

  const quats: Record<HumanoidBoneName, number[]> = {} as any;
  HUMANOID_BONES.forEach((b) => (quats[b] = []));
  const hipsPositions: number[] = [];
  const frames: LandmarkFrame[] = [];
  const wp = new THREE.Vector3();

  canonicalBones.hips.updateMatrixWorld(true);
  const restLandmarks: Record<string, [number, number, number]> = {};
  STANDARD_BODY_BONES.forEach((bName) => {
    canonicalBones[bName].getWorldPosition(wp);
    restLandmarks[bName] = roundVec3(wp.x, wp.y, wp.z);
  });

  for (let t = 0; t < numFrames; t++) {
    const rowOff = t * featDim;
    const tx = data[rowOff + 0];
    const ty = data[rowOff + 1];
    const tz = data[rowOff + 2];

    hipsPositions.push(tx, ty, tz);

    const frameQuats = new Map<HumanoidBoneName, THREE.Quaternion>();
    for (let j = 0; j < numJoints; j++) {
      const jName = jointNames[j];
      const hName = jName ? SMPL_JOINT_NAME_TO_HUMANOID[jName] : undefined;
      if (!hName) continue;
      const pOff = rowOff + 3 + j * 3;
      const q = axisAngleToQuat(data[pOff + 0], data[pOff + 1], data[pOff + 2]);
      frameQuats.set(hName, q);
    }

    HUMANOID_BONES.forEach((b) => {
      canonicalBones[b].position.copy(restPosMap[b]);
      const q = frameQuats.get(b) || new THREE.Quaternion(0, 0, 0, 1);
      canonicalBones[b].quaternion.copy(q);
      quats[b].push(q.x, q.y, q.z, q.w);
    });
    canonicalBones.hips.position.set(tx, ty, tz);
    canonicalBones.hips.updateMatrixWorld(true);

    const lm: Record<string, [number, number, number]> = {};
    STANDARD_BODY_BONES.forEach((bName) => {
      canonicalBones[bName].getWorldPosition(wp);
      lm[bName] = roundVec3(wp.x, wp.y, wp.z);
    });

    frames.push({
      time: Number((t / fps).toFixed(3)),
      landmarks: lm,
    });
  }

  return {
    frames,
    restLandmarks,
    fps,
    smplDirectRotations: { quats, hipsPositions },
    hasIntrinsicBoneLengths: false,
  };
}

export function parseNpyToFrames(
  buffer: ArrayBuffer,
  options?: Partial<SourceRetargetOptions>
): ParsedMotionFrames {
  const { shape, data } = parseNpyBuffer(buffer);
  const fps = 20;

  let numFrames = 0;
  let numJoints = 0;
  let jointsData: Float32Array;

  const s = shape.length >= 3 && shape[0] === 1 ? shape.slice(1) : shape;

  if (s.length === 2 && (s[1] === 168 || s[1] === 159 || s[1] === 75 || s[1] === 69)) {
    return parseSmplAxisAngleNpy(data, s[0], s[1], options);
  }

  if (s.length === 2 && s[1] === 263) {
    numFrames = s[0];
    numJoints = 22;
    jointsData = recoverFromRic263(data, numFrames, 22);
  } else if (s.length === 2 && (s[1] === 66 || s[1] === 72)) {
    numFrames = s[0];
    numJoints = s[1] / 3;
    jointsData = data;
  } else if (s.length === 3 && s[2] === 3) {
    numFrames = s[0];
    numJoints = s[1];
    jointsData = data;
  } else {
    throw new Error(
      `暂不支持的 .npy 数组形状 [${shape.join(', ')}]，支持 SMPL/SMPL-X (T, 159)/(T, 168)/(T, 69)/(T, 75) 及点云 (T, 22, 3)/(T, 263)/(T, 52, 3)`
    );
  }

  const mapping = numJoints === 21 ? KIT_21_MAPPING : SMPL_22_MAPPING;
  const frames: LandmarkFrame[] = [];

  for (let f = 0; f < numFrames; f++) {
    const landmarks: Record<string, [number, number, number]> = {};
    const fOff = f * numJoints * 3;

    const bodyLimit = Math.min(numJoints, mapping.length);
    for (let j = 0; j < bodyLimit; j++) {
      const key = mapping[j];
      if (!key) continue;
      landmarks[key] = roundVec3(
        jointsData[fOff + j * 3 + 0],
        jointsData[fOff + j * 3 + 1],
        jointsData[fOff + j * 3 + 2]
      );
    }

    if (numJoints === 52 || numJoints === 55) {
      const lStart = numJoints === 55 ? 25 : 22;
      const rStart = lStart + 15;
      SMPLX_LEFT_FINGERS.forEach((fName, idx) => {
        const j = lStart + idx;
        landmarks[fName] = roundVec3(
          jointsData[fOff + j * 3 + 0],
          jointsData[fOff + j * 3 + 1],
          jointsData[fOff + j * 3 + 2]
        );
      });
      SMPLX_RIGHT_FINGERS.forEach((fName, idx) => {
        const j = rStart + idx;
        landmarks[fName] = roundVec3(
          jointsData[fOff + j * 3 + 0],
          jointsData[fOff + j * 3 + 1],
          jointsData[fOff + j * 3 + 2]
        );
      });
    }

    frames.push({ time: Number((f / fps).toFixed(3)), landmarks });
  }

  return { frames, fps, hasIntrinsicBoneLengths: true };
}
