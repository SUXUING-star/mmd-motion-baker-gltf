// src/utils/handSemantic/geometry.ts
import * as THREE from 'three';
import { resolveModelBones } from '../../types/boneMapping';
import { LandmarkData, LandmarkFrame } from '../../types/types';
import {
    BONE_KEYS,
    BodyPoseWorld,
    LEFT_HAND_PREFIXES,
    OrthoBasis,
    RIGHT_HAND_PREFIXES,
    RigProps,
} from './types';

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (Math.abs(edge1 - edge0) < 1e-6) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[m - 1] + s[m]) * 0.5 : s[m];
}

export function getLmVec(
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

export function setLmAliases(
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

export function shiftHandFingerLandmarks(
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

/** 从 Target PMX 网格直接提取静止绑定姿态关键点 */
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

export function makeBasis(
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

export function worldToBasis(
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

export function basisToWorld(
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

export function measureRigProps(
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
    if (getLmVec(lm, BONE_KEYS.leftUpperArm, a) && getLmVec(lm, BONE_KEYS.leftLowerArm, b)) {
      const len = a.distanceTo(b);
      if (len > 1e-4) l1s.push(len);
    }
    if (getLmVec(lm, BONE_KEYS.rightUpperArm, a) && getLmVec(lm, BONE_KEYS.rightLowerArm, b)) {
      const len = a.distanceTo(b);
      if (len > 1e-4) l1s.push(len);
    }
    if (getLmVec(lm, BONE_KEYS.leftLowerArm, b) && getLmVec(lm, BONE_KEYS.leftHand, c)) {
      const len = b.distanceTo(c);
      if (len > 1e-4) l2s.push(len);
    }
    if (getLmVec(lm, BONE_KEYS.rightLowerArm, b) && getLmVec(lm, BONE_KEYS.rightHand, c)) {
      const len = b.distanceTo(c);
      if (len > 1e-4) l2s.push(len);
    }
    if (getLmVec(lm, BONE_KEYS.leftUpperArm, a) && getLmVec(lm, BONE_KEYS.rightUpperArm, d)) {
      const span = a.distanceTo(d);
      if (span > 1e-4) spans.push(span);

      if (getLmVec(lm, BONE_KEYS.upperChest, uc)) {
        const upRaw =
          getLmVec(lm, BONE_KEYS.head, hd) || getLmVec(lm, BONE_KEYS.neck, hd)
            ? new THREE.Vector3().subVectors(hd, uc)
            : getLmVec(lm, BONE_KEYS.hips, hp)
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

export function extractBodyPose(lm: Record<string, [number, number, number]>): BodyPoseWorld | null {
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
    !getLmVec(lm, BONE_KEYS.leftUpperArm, pLU) ||
    !getLmVec(lm, BONE_KEYS.leftLowerArm, pLL) ||
    !getLmVec(lm, BONE_KEYS.leftHand, pLH) ||
    !getLmVec(lm, BONE_KEYS.rightUpperArm, pRU) ||
    !getLmVec(lm, BONE_KEYS.rightLowerArm, pRL) ||
    !getLmVec(lm, BONE_KEYS.rightHand, pRH)
  ) {
    return null;
  }

  const hasLS = getLmVec(lm, BONE_KEYS.leftShoulder, pLS);
  const hasRS = getLmVec(lm, BONE_KEYS.rightShoulder, pRS);

  if (!getLmVec(lm, BONE_KEYS.upperChest, pAnchor)) {
    pAnchor.addVectors(pLU, pRU).multiplyScalar(0.5);
  }

  const sideRaw = new THREE.Vector3().subVectors(pLU, pRU);
  let upRaw = new THREE.Vector3(0, 1, 0);
  if (getLmVec(lm, BONE_KEYS.head, pHead) || getLmVec(lm, BONE_KEYS.neck, pHead)) {
    const c = new THREE.Vector3().subVectors(pHead, pAnchor);
    if (c.lengthSq() > 1e-5) upRaw = c;
  } else if (getLmVec(lm, BONE_KEYS.hips, pHips)) {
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

/** 按时间戳在原版参考 PMX 帧序列中线性插值采样 */
export function sampleLandmarksAtTime(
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
