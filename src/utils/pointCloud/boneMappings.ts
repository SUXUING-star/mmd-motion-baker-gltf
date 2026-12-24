// src/utils/pointCloud/boneMappings.ts
import * as THREE from 'three';
import { HumanoidBoneName } from '../../types/boneMapping';

export const STANDARD_BODY_BONES = [
  'hips',
  'spine',
  'chest',
  'upperChest',
  'neck',
  'head',
  'leftShoulder',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightShoulder',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
  'leftUpperLeg',
  'leftLowerLeg',
  'leftFoot',
  'leftToes',
  'rightUpperLeg',
  'rightLowerLeg',
  'rightFoot',
  'rightToes',
] as const;

// SMPL / HumanML3D / MotionGPT3 22关节顺序映射
export const SMPL_22_MAPPING: (string | null)[] = [
  'hips',
  'leftUpperLeg',
  'rightUpperLeg',
  'spine',
  'leftLowerLeg',
  'rightLowerLeg',
  'chest',
  'leftFoot',
  'rightFoot',
  'upperChest',
  'leftToes',
  'rightToes',
  'neck',
  'leftShoulder',
  'rightShoulder',
  'head',
  'leftUpperArm',
  'rightUpperArm',
  'leftLowerArm',
  'rightLowerArm',
  'leftHand',
  'rightHand',
];

export const SMPLX_LEFT_FINGERS = [
  'leftIndexProximal', 'leftIndexIntermediate', 'leftIndexDistal',
  'leftMiddleProximal', 'leftMiddleIntermediate', 'leftMiddleDistal',
  'leftLittleProximal', 'leftLittleIntermediate', 'leftLittleDistal',
  'leftRingProximal', 'leftRingIntermediate', 'leftRingDistal',
  'leftThumbMetacarpal', 'leftThumbProximal', 'leftThumbDistal',
];

export const SMPLX_RIGHT_FINGERS = [
  'rightIndexProximal', 'rightIndexIntermediate', 'rightIndexDistal',
  'rightMiddleProximal', 'rightMiddleIntermediate', 'rightMiddleDistal',
  'rightLittleProximal', 'rightLittleIntermediate', 'rightLittleDistal',
  'rightRingProximal', 'rightRingIntermediate', 'rightRingDistal',
  'rightThumbMetacarpal', 'rightThumbProximal', 'rightThumbDistal',
];

// 标准 SMPL-X 55 关节名称顺序
export const SMPLX_55_NAMES = [
  'pelvis', 'left_hip', 'right_hip', 'spine1', 'left_knee', 'right_knee',
  'spine2', 'left_ankle', 'right_ankle', 'spine3', 'left_foot', 'right_foot',
  'neck', 'left_collar', 'right_collar', 'head', 'left_shoulder', 'right_shoulder',
  'left_elbow', 'right_elbow', 'left_wrist', 'right_wrist',
  'jaw', 'left_eye_smplhf', 'right_eye_smplhf',
  'left_index1', 'left_index2', 'left_index3',
  'left_middle1', 'left_middle2', 'left_middle3',
  'left_pinky1', 'left_pinky2', 'left_pinky3',
  'left_ring1', 'left_ring2', 'left_ring3',
  'left_thumb1', 'left_thumb2', 'left_thumb3',
  'right_index1', 'right_index2', 'right_index3',
  'right_middle1', 'right_middle2', 'right_middle3',
  'right_pinky1', 'right_pinky2', 'right_pinky3',
  'right_ring1', 'right_ring2', 'right_ring3',
  'right_thumb1', 'right_thumb2', 'right_thumb3',
] as const;

export const SMPLX_52_NAMES = SMPLX_55_NAMES.filter(
  (n) => n !== 'jaw' && n !== 'left_eye_smplhf' && n !== 'right_eye_smplhf'
);

// SMPL / SMPL-X 关节名 -> VRM Humanoid 52 骨骼精确映射
export const SMPL_JOINT_NAME_TO_HUMANOID: Record<string, HumanoidBoneName> = {
  pelvis: 'hips',
  left_hip: 'leftUpperLeg',
  right_hip: 'rightUpperLeg',
  spine1: 'spine',
  left_knee: 'leftLowerLeg',
  right_knee: 'rightLowerLeg',
  spine2: 'chest',
  left_ankle: 'leftFoot',
  right_ankle: 'rightFoot',
  spine3: 'upperChest',
  left_foot: 'leftToes',
  right_foot: 'rightToes',
  neck: 'neck',
  left_collar: 'leftShoulder',
  right_collar: 'rightShoulder',
  head: 'head',
  left_shoulder: 'leftUpperArm',
  right_shoulder: 'rightUpperArm',
  left_elbow: 'leftLowerArm',
  right_elbow: 'rightLowerArm',
  left_wrist: 'leftHand',
  right_wrist: 'rightHand',
  left_index1: 'leftIndexProximal',
  left_index2: 'leftIndexIntermediate',
  left_index3: 'leftIndexDistal',
  left_middle1: 'leftMiddleProximal',
  left_middle2: 'leftMiddleIntermediate',
  left_middle3: 'leftMiddleDistal',
  left_pinky1: 'leftLittleProximal',
  left_pinky2: 'leftLittleIntermediate',
  left_pinky3: 'leftLittleDistal',
  left_ring1: 'leftRingProximal',
  left_ring2: 'leftRingIntermediate',
  left_ring3: 'leftRingDistal',
  left_thumb1: 'leftThumbMetacarpal',
  left_thumb2: 'leftThumbProximal',
  left_thumb3: 'leftThumbDistal',
  right_index1: 'rightIndexProximal',
  right_index2: 'rightIndexIntermediate',
  right_index3: 'rightIndexDistal',
  right_middle1: 'rightMiddleProximal',
  right_middle2: 'rightMiddleIntermediate',
  right_middle3: 'rightMiddleDistal',
  right_pinky1: 'rightLittleProximal',
  right_pinky2: 'rightLittleIntermediate',
  right_pinky3: 'rightLittleDistal',
  right_ring1: 'rightRingProximal',
  right_ring2: 'rightRingIntermediate',
  right_ring3: 'rightRingDistal',
  right_thumb1: 'rightThumbMetacarpal',
  right_thumb2: 'rightThumbProximal',
  right_thumb3: 'rightThumbDistal',
};

export const KIT_21_MAPPING: (string | null)[] = [
  'hips',
  'spine',
  'chest',
  'neck',
  'head',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
  'leftUpperLeg',
  'leftLowerLeg',
  'leftFoot',
  'leftToes',
  'rightUpperLeg',
  'rightLowerLeg',
  'rightFoot',
  'rightToes',
  'leftHand',
  'rightHand',
];

export function roundVec3(x: number, y: number, z: number): [number, number, number] {
  return [Number(x.toFixed(4)), Number(y.toFixed(4)), Number(z.toFixed(4))];
}

export function axisAngleToQuat(ax: number, ay: number, az: number): THREE.Quaternion {
  const angle = Math.hypot(ax, ay, az);
  if (angle < 1e-8) return new THREE.Quaternion(0, 0, 0, 1);
  const half = angle * 0.5;
  const s = Math.sin(half) / angle;
  return new THREE.Quaternion(ax * s, ay * s, az * s, Math.cos(half)).normalize();
}

export function isLandmarkFrameValid(lm: Record<string, [number, number, number]>): boolean {
  const pts = Object.values(lm);
  if (pts.length < 3) return false;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const [x, y, z] of pts) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  const span = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ);
  return Number.isFinite(span) && span > 1e-3;
}

export function measureFrameLegSpan(lm: Record<string, [number, number, number]>): number {
  const dist = (a?: [number, number, number], b?: [number, number, number]) =>
    a && b ? Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) : 0;

  const lChain = dist(lm.leftUpperLeg, lm.leftLowerLeg) + dist(lm.leftLowerLeg, lm.leftFoot);
  const rChain = dist(lm.rightUpperLeg, lm.rightLowerLeg) + dist(lm.rightLowerLeg, lm.rightFoot);
  const chainLen = Math.max(lChain, rChain);
  if (chainLen > 0.05) return chainLen;

  const hips = lm.hips || lm.spine;
  const lFoot = lm.leftFoot || lm.leftLowerLeg;
  const rFoot = lm.rightFoot || lm.rightLowerLeg;
  if (hips && (lFoot || rFoot)) {
    return Math.max(dist(hips, lFoot), dist(hips, rFoot));
  }
  return 0;
}

/** 强力外部骨骼命名映射：解决 Unity/FBX/Biped/Mixamo/Rigify/SMPL 的各种命名 */
export function mapExternalBoneName(rawName: string): string | null {
  if (!rawName) return null;

  const lowerRaw = rawName.trim().toLowerCase();
  if (lowerRaw in SMPL_JOINT_NAME_TO_HUMANOID) {
    return SMPL_JOINT_NAME_TO_HUMANOID[lowerRaw];
  }

  const clean = rawName
    .split('/')
    .pop()!
    .replace(/^.*:/, '')
    .replace(/^bip\d+[-_ ]*/i, '')
    .replace(/^valvebiped[-_ ]*/i, '')
    .replace(/^char_[-_ ]*/i, '')
    .replace(/^character\d*[-_ ]*/i, '')
    .replace(/^rig[-_ ]*/i, '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase();

  if (['hips', 'pelvis', 'hip', 'root', 'waist', 'bip01pelvis'].includes(clean)) return 'hips';
  if (['spine', 'spine1', 'spine01', 'lowerback', 'torso', 'abdomen', 'bip01spine'].includes(clean)) return 'spine';
  if (['chest', 'spine2', 'spine02', 'thorax', 'upperback', 'bip01spine1'].includes(clean)) return 'chest';
  if (['upperchest', 'chest1', 'spine3', 'spine03', 'bip01spine2'].includes(clean)) return 'upperChest';
  if (['neck', 'neck1', 'bip01neck'].includes(clean)) return 'neck';
  if (['head', 'bip01head'].includes(clean)) return 'head';

  const isLeft =
    clean.startsWith('left') ||
    (clean.startsWith('l') && (clean.length === 2 || /^[a-z]+$/.test(clean))) ||
    clean.endsWith('l') ||
    clean.includes('left');

  const isRight =
    clean.startsWith('right') ||
    (clean.startsWith('r') && (clean.length === 2 || /^[a-z]+$/.test(clean))) ||
    clean.endsWith('r') ||
    clean.includes('right');

  const side = isLeft && !isRight ? 'left' : isRight && !isLeft ? 'right' : null;

  if (side) {
    const s = clean
      .replace(/left|right/g, '')
      .replace(/(^l|^r|_l|_r|\.l|\.r)$/g, '')
      .replace(/^l_|^r_|^l|^r/, '');

    if (['shoulder', 'clavicle', 'collar'].includes(s)) return `${side}Shoulder`;
    if (['arm', 'uparm', 'upperarm', 'bicep', 'bicept'].includes(s)) return `${side}UpperArm`;
    if (['forearm', 'lowarm', 'lowerarm', 'elbow', 'armbottom'].includes(s)) return `${side}LowerArm`;
    if (['hand', 'wrist', 'palm'].includes(s)) return `${side}Hand`;

    if (['thigh', 'upback', 'upperleg', 'upleg', 'hip'].includes(s)) return `${side}UpperLeg`;
    if (['leg', 'lowleg', 'lowerleg', 'shin', 'calf', 'knee'].includes(s)) return `${side}LowerLeg`;
    if (['foot', 'ankle'].includes(s)) return `${side}Foot`;
    if (['toe', 'toes', 'toebase', 'ball'].includes(s)) return `${side}Toes`;

    if (s.includes('thumb')) {
      if (s.includes('1') || s.includes('prox') || s.includes('meta')) return `${side}ThumbMetacarpal`;
      if (s.includes('2') || s.includes('inter')) return `${side}ThumbProximal`;
      return `${side}ThumbDistal`;
    }
    if (s.includes('index')) {
      if (s.includes('1') || s.includes('prox')) return `${side}IndexProximal`;
      if (s.includes('2') || s.includes('inter')) return `${side}IndexIntermediate`;
      return `${side}IndexDistal`;
    }
    if (s.includes('middle')) {
      if (s.includes('1') || s.includes('prox')) return `${side}MiddleProximal`;
      if (s.includes('2') || s.includes('inter')) return `${side}MiddleIntermediate`;
      return `${side}MiddleDistal`;
    }
    if (s.includes('ring')) {
      if (s.includes('1') || s.includes('prox')) return `${side}RingProximal`;
      if (s.includes('2') || s.includes('inter')) return `${side}RingIntermediate`;
      return `${side}RingDistal`;
    }
    if (s.includes('little') || s.includes('pinky')) {
      if (s.includes('1') || s.includes('prox')) return `${side}LittleProximal`;
      if (s.includes('2') || s.includes('inter')) return `${side}LittleIntermediate`;
      return `${side}LittleDistal`;
    }
  }

  return null;
}
