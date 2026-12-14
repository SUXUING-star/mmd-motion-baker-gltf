// src/utils/vmdSanitizer.ts
import { BONE_CANDIDATE_MAP, StandardBone, StandardBoneKey } from '../types/boneMapping';
import { resolveExpressionTarget } from '../types/expressionMapping';
import { mapExternalBoneName } from './pointCloudBaker';
import { decodeShiftJisFixed, isValidShiftJisName } from './shiftJis';
import {
    createLinearBoneInterpolation,
    createLinearCameraInterpolation,
    HUMANOID_TO_MMD_BONE,
    VmdBoneKeyframeRecord,
    VmdCameraKeyframeRecord,
    VmdMorphKeyframeRecord,
    VRM_PRESET_TO_MMD_MORPH,
    writeVmdBinary,
} from './vmdEncoder';

/** 标准可重定向 MMD 人形骨骼集合（含常用根骨/扭转辅助/指骨） */
export const STANDARD_MMD_HUMANOID_BONES = new Set<string>([
  '全ての親', 'センター', 'グルーブ', '腰', '下半身', '上半身', '上半身2', '上半身3', '首', '頭',
  '両目', '左目', '右目',
  '左肩', '左腕', '左腕捩', '左ひじ', '左手捩', '左手首',
  '右肩', '右腕', '右腕捩', '右ひじ', '右手捩', '右手首',
  '左足', '左ひざ', '左足首', '左つま先', '左足D', '左ひざD', '左足首D', '左足先EX',
  '右足', '右ひざ', '右足首', '右つま先', '右足D', '右ひざD', '右足首D', '右足先EX',
  '左親指０', '左親指１', '左親指２',
  '左人指１', '左人指２', '左人指３',
  '左中指１', '左中指２', '左中指３',
  '左薬指１', '左薬指２', '左薬指３',
  '左小指１', '左小指２', '左小指３',
  '右親指０', '右親指１', '右親指２',
  '右人指１', '右人指２', '右人指３',
  '右中指１', '右中指２', '右中指３',
  '右薬指１', '右薬指２', '右薬指３',
  '右小指１', '右小指２', '右小指３',
]);

export const STANDARD_MMD_IK_BONES = new Set<string>([
  '左足ＩＫ', '右足ＩＫ', '左つま先ＩＫ', '右つま先ＩＫ',
  '左足IK親', '右足IK親',
]);

const STANDARD_KEY_TO_MMD: Partial<Record<StandardBoneKey, string>> = {
  [StandardBone.Root]: 'センター',
  [StandardBone.Hips]: '下半身',
  [StandardBone.Spine]: '上半身',
  [StandardBone.Chest]: '上半身2',
  [StandardBone.Neck]: '首',
  [StandardBone.Head]: '頭',
  [StandardBone.LeftEye]: '左目',
  [StandardBone.RightEye]: '右目',
  [StandardBone.LeftShoulder]: '左肩',
  [StandardBone.LeftUpperArm]: '左腕',
  [StandardBone.LeftLowerArm]: '左ひじ',
  [StandardBone.LeftHand]: '左手首',
  [StandardBone.RightShoulder]: '右肩',
  [StandardBone.RightUpperArm]: '右腕',
  [StandardBone.RightLowerArm]: '右ひじ',
  [StandardBone.RightHand]: '右手首',
  [StandardBone.LeftUpperLeg]: '左足',
  [StandardBone.LeftLowerLeg]: '左ひざ',
  [StandardBone.LeftFoot]: '左足首',
  [StandardBone.LeftToes]: '左つま先',
  [StandardBone.RightUpperLeg]: '右足',
  [StandardBone.RightLowerLeg]: '右ひざ',
  [StandardBone.RightFoot]: '右足首',
  [StandardBone.RightToes]: '右つま先',
  [StandardBone.LeftThumb0]: '左親指０',
  [StandardBone.LeftThumb1]: '左親指１',
  [StandardBone.LeftThumb2]: '左親指２',
  [StandardBone.LeftIndex1]: '左人指１',
  [StandardBone.LeftIndex2]: '左人指２',
  [StandardBone.LeftIndex3]: '左人指３',
  [StandardBone.LeftMiddle1]: '左中指１',
  [StandardBone.LeftMiddle2]: '左中指２',
  [StandardBone.LeftMiddle3]: '左中指３',
  [StandardBone.LeftRing1]: '左薬指１',
  [StandardBone.LeftRing2]: '左薬指２',
  [StandardBone.LeftRing3]: '左薬指３',
  [StandardBone.LeftLittle1]: '左小指１',
  [StandardBone.LeftLittle2]: '左小指２',
  [StandardBone.LeftLittle3]: '左小指３',
  [StandardBone.RightThumb0]: '右親指０',
  [StandardBone.RightThumb1]: '右親指１',
  [StandardBone.RightThumb2]: '右親指２',
  [StandardBone.RightIndex1]: '右人指１',
  [StandardBone.RightIndex2]: '右人指２',
  [StandardBone.RightIndex3]: '右人指３',
  [StandardBone.RightMiddle1]: '右中指１',
  [StandardBone.RightMiddle2]: '右中指２',
  [StandardBone.RightMiddle3]: '右中指３',
  [StandardBone.RightRing1]: '右薬指１',
  [StandardBone.RightRing2]: '右薬指２',
  [StandardBone.RightRing3]: '右薬指３',
  [StandardBone.RightLittle1]: '右小指１',
  [StandardBone.RightLittle2]: '右小指２',
  [StandardBone.RightLittle3]: '右小指３',
};

/** 常见半角/异体 IK 与辅助骨别名 */
const EXTRA_MMD_BONE_ALIASES: Record<string, string> = {
  '左足ik': '左足ＩＫ',
  '右足ik': '右足ＩＫ',
  '左つま先ik': '左つま先ＩＫ',
  '右つま先ik': '右つま先ＩＫ',
  'leftlegik': '左足ＩＫ',
  'rightlegik': '右足ＩＫ',
  'leftfootik': '左足ＩＫ',
  'rightfootik': '右足ＩＫ',
  'lefttoeik': '左つま先ＩＫ',
  'righttoeik': '右つま先ＩＫ',
  'center': 'センター',
  'groove': 'グルーブ',
  'mother': '全ての親',
  'master': '全ての親',
  'waist': '腰',
  'lowerbody': '下半身',
  'upperbody': '上半身',
  'upperbody2': '上半身2',
  '上半身２': '上半身2',
  'eyes': '両目',
};

function normName(s: string): string {
  return s
    .trim()
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .toLowerCase()
    .replace(/[_\s.\-:/\\]/g, '');
}

// 预构建别名 -> 标准 MMD 骨名映射表
const ALIAS_TO_STANDARD_MMD = new Map<string, string>();
for (const [stdKey, candidates] of Object.entries(BONE_CANDIDATE_MAP) as Array<[StandardBoneKey, string[]]>) {
  const canonical = STANDARD_KEY_TO_MMD[stdKey];
  if (!canonical) continue;
  for (const cand of candidates) {
    const n = normName(cand);
    if (n && !ALIAS_TO_STANDARD_MMD.has(n)) {
      ALIAS_TO_STANDARD_MMD.set(n, canonical);
    }
  }
}
for (const [k, v] of Object.entries(EXTRA_MMD_BONE_ALIASES)) {
  ALIAS_TO_STANDARD_MMD.set(normName(k), v);
}

/** 尝试将任意非标准/英文/半角/异体骨骼名映射到标准 MMD 日文骨骼名 */
export function mapAnyBoneNameToStandardMmd(rawName: string): string | null {
  const trimmed = rawName.trim();
  if (!trimmed) return null;
  if (STANDARD_MMD_HUMANOID_BONES.has(trimmed) || STANDARD_MMD_IK_BONES.has(trimmed)) {
    return trimmed;
  }

  const normalized = normName(trimmed);
  if (ALIAS_TO_STANDARD_MMD.has(normalized)) {
    return ALIAS_TO_STANDARD_MMD.get(normalized)!;
  }

  const ext = mapExternalBoneName(trimmed);
  if (ext && ext in HUMANOID_TO_MMD_BONE) {
    return HUMANOID_TO_MMD_BONE[ext as keyof typeof HUMANOID_TO_MMD_BONE] ?? null;
  }

  return null;
}

export interface VmdBoneIssueEntry {
  name: string;
  mappedTo?: string;
  frames: number;
}

export interface VmdDiagnosticReport {
  fileName: string;
  fileSize: number;
  version: 'v1' | 'v2' | 'corrupted';
  modelName: string;
  truncated: boolean;
  rawBoneFrames: number;
  rawMorphFrames: number;
  rawCameraFrames: number;
  uniqueBoneCount: number;
  uniqueMorphCount: number;
  minFrame: number;
  maxFrame: number;
  durationSec: number;
  nanOrInfCount: number;
  extremeOutlierCount: number;
  denormalizedQuatCount: number;
  duplicateFrameCount: number;
  unsortedFrameCount: number;
  corruptFrameNumCount: number;
  badInterpCount: number;
  mojibakeBoneCount: number;
  invalidMorphWeightCount: number;
  remappableBones: VmdBoneIssueEntry[];
  nonHumanoidBones: VmdBoneIssueEntry[];
  ikBoneNames: string[];
  remappableMorphs: Array<{ from: string; to: string; frames: number }>;
  hasExtraSections: boolean;
  totalIssues: number;
}

export interface VmdCleanOptions {
  fixNaNAndOutliers: boolean;
  normalizeQuaternions: boolean;
  deduplicateAndSortFrames: boolean;
  repairInterpolation: boolean;
  remapBoneNames: boolean;
  stripNonHumanoidBones: boolean;
  keepIkBones: boolean;
  cleanMorphs: boolean;
  remapMorphNamesToMmd: boolean;
  stripMixedCamera: boolean;
  rebaseStartToZero: boolean;
  optimizeRedundantFrames: boolean;
}

export const DEFAULT_VMD_CLEAN_OPTIONS: VmdCleanOptions = {
  fixNaNAndOutliers: true,
  normalizeQuaternions: true,
  deduplicateAndSortFrames: true,
  repairInterpolation: true,
  remapBoneNames: true,
  stripNonHumanoidBones: true,
  keepIkBones: true,
  cleanMorphs: true,
  remapMorphNamesToMmd: true,
  stripMixedCamera: true,
  rebaseStartToZero: false,
  optimizeRedundantFrames: true,
};

export interface VmdCleanSummary {
  file: File;
  beforeBoneFrames: number;
  afterBoneFrames: number;
  beforeMorphFrames: number;
  afterMorphFrames: number;
  beforeCameraFrames: number;
  afterCameraFrames: number;
  bonesKept: number;
  bonesRenamed: number;
  bonesDropped: number;
  issuesFixed: number;
}

interface RawBoneRec {
  rawName: string;
  validSjis: boolean;
  frame: number;
  pos: [number, number, number];
  quat: [number, number, number, number];
  interp: Uint8Array;
}

interface RawMorphRec {
  rawName: string;
  validSjis: boolean;
  frame: number;
  weight: number;
}

interface RawCameraRec {
  frame: number;
  distance: number;
  pos: [number, number, number];
  rot: [number, number, number];
  interp: Uint8Array;
  fov: number;
  perspective: number;
}

interface TolerantVmdParseResult {
  version: 'v1' | 'v2' | 'corrupted';
  modelName: string;
  truncated: boolean;
  bones: RawBoneRec[];
  morphs: RawMorphRec[];
  cameras: RawCameraRec[];
  hasExtraSections: boolean;
}

const MAX_REASONABLE_FRAME = 180000; // 100 minutes at 30fps
const MAX_REASONABLE_POS = 5000;

function isInterpCorrupt(interp: Uint8Array): boolean {
  let allZero = true;
  for (let i = 0; i < interp.length; i++) {
    const v = interp[i];
    if (v > 127) return true;
    if (v !== 0) allZero = false;
  }
  return allZero;
}

function parseVmdTolerantly(buffer: ArrayBuffer): TolerantVmdParseResult {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  if (bytes.length < 40) {
    return {
      version: 'corrupted',
      modelName: '',
      truncated: true,
      bones: [],
      morphs: [],
      cameras: [],
      hasExtraSections: false,
    };
  }

  const magic = decodeShiftJisFixed(bytes.subarray(0, 30));
  let version: 'v1' | 'v2' | 'corrupted' = 'corrupted';
  let modelNameLen = 20;
  if (magic.startsWith('Vocaloid Motion Data 0002')) {
    version = 'v2';
    modelNameLen = 20;
  } else if (magic.startsWith('Vocaloid Motion Data file')) {
    version = 'v1';
    modelNameLen = 10;
  }

  const modelName = decodeShiftJisFixed(bytes.subarray(30, Math.min(bytes.length, 30 + modelNameLen)));
  let offset = 30 + modelNameLen;
  let truncated = false;

  const bones: RawBoneRec[] = [];
  const morphs: RawMorphRec[] = [];
  const cameras: RawCameraRec[] = [];
  let hasExtraSections = false;

  // 1. Bones
  if (offset + 4 <= bytes.length) {
    const declaredBoneCount = view.getUint32(offset, true);
    offset += 4;
    const maxPossible = Math.floor((bytes.length - offset) / 111);
    const boneCount = Math.min(declaredBoneCount, maxPossible);
    if (declaredBoneCount > maxPossible) truncated = true;

    for (let i = 0; i < boneCount; i++) {
      const nameBytes = bytes.subarray(offset, offset + 15);
      const rawName = decodeShiftJisFixed(nameBytes);
      const validSjis = isValidShiftJisName(nameBytes);
      const frame = view.getUint32(offset + 15, true);
      const px = view.getFloat32(offset + 19, true);
      const py = view.getFloat32(offset + 23, true);
      const pz = view.getFloat32(offset + 27, true);
      const qx = view.getFloat32(offset + 31, true);
      const qy = view.getFloat32(offset + 35, true);
      const qz = view.getFloat32(offset + 39, true);
      const qw = view.getFloat32(offset + 43, true);
      const interp = bytes.slice(offset + 47, offset + 111);
      bones.push({
        rawName,
        validSjis,
        frame,
        pos: [px, py, pz],
        quat: [qx, qy, qz, qw],
        interp,
      });
      offset += 111;
    }
  }

  // 2. Morphs
  if (offset + 4 <= bytes.length) {
    const declaredMorphCount = view.getUint32(offset, true);
    offset += 4;
    const maxPossible = Math.floor((bytes.length - offset) / 23);
    const morphCount = Math.min(declaredMorphCount, maxPossible);
    if (declaredMorphCount > maxPossible) truncated = true;

    for (let i = 0; i < morphCount; i++) {
      const nameBytes = bytes.subarray(offset, offset + 15);
      const rawName = decodeShiftJisFixed(nameBytes);
      const validSjis = isValidShiftJisName(nameBytes);
      const frame = view.getUint32(offset + 15, true);
      const weight = view.getFloat32(offset + 19, true);
      morphs.push({ rawName, validSjis, frame, weight });
      offset += 23;
    }
  }

  // 3. Cameras
  if (offset + 4 <= bytes.length) {
    const declaredCamCount = view.getUint32(offset, true);
    offset += 4;
    const maxPossible = Math.floor((bytes.length - offset) / 61);
    const camCount = Math.min(declaredCamCount, maxPossible);
    if (declaredCamCount > maxPossible) truncated = true;

    for (let i = 0; i < camCount; i++) {
      const frame = view.getUint32(offset, true);
      const distance = view.getFloat32(offset + 4, true);
      const px = view.getFloat32(offset + 8, true);
      const py = view.getFloat32(offset + 12, true);
      const pz = view.getFloat32(offset + 16, true);
      const rx = view.getFloat32(offset + 20, true);
      const ry = view.getFloat32(offset + 24, true);
      const rz = view.getFloat32(offset + 28, true);
      const interp = bytes.slice(offset + 32, offset + 56);
      const fov = view.getUint32(offset + 56, true);
      const perspective = view.getUint8(offset + 60);
      cameras.push({
        frame,
        distance,
        pos: [px, py, pz],
        rot: [rx, ry, rz],
        interp,
        fov,
        perspective,
      });
      offset += 61;
    }
  }

  // 检查是否包含灯光/阴影/IK 附加段
  if (offset + 4 <= bytes.length) {
    const lightCount = view.getUint32(offset, true);
    if (lightCount > 0) hasExtraSections = true;
    offset += 4 + lightCount * 28;
  }
  if (offset + 4 <= bytes.length) {
    const shadowCount = view.getUint32(offset, true);
    if (shadowCount > 0) hasExtraSections = true;
    offset += 4 + shadowCount * 9;
  }
  if (offset + 4 <= bytes.length) {
    const ikCount = view.getUint32(offset, true);
    if (ikCount > 0) hasExtraSections = true;
  }

  return { version, modelName, truncated, bones, morphs, cameras, hasExtraSections };
}

/**
 * 深度体检任意 VMD 文件，定位导致无法重定向/报错/抽搐的脏数据
 */
export async function inspectVmdForCleaning(file: File): Promise<VmdDiagnosticReport> {
  const buf = await file.arrayBuffer();
  const parsed = parseVmdTolerantly(buf);

  let nanOrInfCount = 0;
  let extremeOutlierCount = 0;
  let denormalizedQuatCount = 0;
  let duplicateFrameCount = 0;
  let unsortedFrameCount = 0;
  let corruptFrameNumCount = 0;
  let badInterpCount = 0;
  let mojibakeBoneCount = 0;
  let invalidMorphWeightCount = 0;

  let minFrame = Infinity;
  let maxFrame = 0;

  const boneFrameCounts = new Map<string, number>();
  const boneLastFrame = new Map<string, number>();
  const boneSeenKeys = new Set<string>();
  const mojibakeSet = new Set<string>();
  const ikBoneSet = new Set<string>();

  for (const b of parsed.bones) {
    const nameKey = b.rawName || '<empty>';
    boneFrameCounts.set(nameKey, (boneFrameCounts.get(nameKey) ?? 0) + 1);
    if (!b.validSjis) mojibakeSet.add(nameKey);

    if (b.frame > MAX_REASONABLE_FRAME) {
      corruptFrameNumCount++;
    } else {
      if (b.frame < minFrame) minFrame = b.frame;
      if (b.frame > maxFrame) maxFrame = b.frame;
    }

    const prevFrame = boneLastFrame.get(nameKey);
    if (prevFrame !== undefined && b.frame < prevFrame) {
      unsortedFrameCount++;
    }
    boneLastFrame.set(nameKey, b.frame);

    const dupKey = `${nameKey}#${b.frame}`;
    if (boneSeenKeys.has(dupKey)) {
      duplicateFrameCount++;
    } else {
      boneSeenKeys.add(dupKey);
    }

    const allNums = [...b.pos, ...b.quat];
    if (allNums.some((v) => !Number.isFinite(v))) {
      nanOrInfCount++;
    } else {
      if (b.pos.some((v) => Math.abs(v) > MAX_REASONABLE_POS)) {
        extremeOutlierCount++;
      }
      const qLen = Math.hypot(b.quat[0], b.quat[1], b.quat[2], b.quat[3]);
      if (qLen < 1e-4 || Math.abs(qLen - 1) > 0.015) {
        denormalizedQuatCount++;
      }
    }

    if (isInterpCorrupt(b.interp)) {
      badInterpCount++;
    }
  }

  mojibakeBoneCount = mojibakeSet.size;

  const remappableBones: VmdBoneIssueEntry[] = [];
  const nonHumanoidBones: VmdBoneIssueEntry[] = [];

  for (const [name, frames] of boneFrameCounts.entries()) {
    if (STANDARD_MMD_IK_BONES.has(name)) {
      ikBoneSet.add(name);
      continue;
    }
    if (STANDARD_MMD_HUMANOID_BONES.has(name)) {
      continue;
    }
    const mapped = mapAnyBoneNameToStandardMmd(name);
    if (mapped) {
      if (STANDARD_MMD_IK_BONES.has(mapped)) ikBoneSet.add(mapped);
      remappableBones.push({ name, mappedTo: mapped, frames });
    } else {
      nonHumanoidBones.push({ name, frames });
    }
  }

  // Morph 体检
  const morphCounts = new Map<string, number>();
  const morphSeenKeys = new Set<string>();
  const remappableMorphMap = new Map<string, { to: string; frames: number }>();

  for (const m of parsed.morphs) {
    const nameKey = m.rawName || '<empty>';
    morphCounts.set(nameKey, (morphCounts.get(nameKey) ?? 0) + 1);

    if (m.frame > MAX_REASONABLE_FRAME) {
      corruptFrameNumCount++;
    } else {
      if (m.frame < minFrame) minFrame = m.frame;
      if (m.frame > maxFrame) maxFrame = m.frame;
    }

    const dupKey = `${nameKey}#${m.frame}`;
    if (morphSeenKeys.has(dupKey)) duplicateFrameCount++;
    else morphSeenKeys.add(dupKey);

    if (!Number.isFinite(m.weight)) {
      nanOrInfCount++;
      invalidMorphWeightCount++;
    } else if (m.weight < -1e-4 || m.weight > 1.0001) {
      invalidMorphWeightCount++;
    }

    if (m.rawName) {
      const { key, isPreset } = resolveExpressionTarget(m.rawName);
      const canonicalMmd = isPreset ? VRM_PRESET_TO_MMD_MORPH[key] : undefined;
      if (canonicalMmd && canonicalMmd !== m.rawName && /^[a-zA-Z0-9_.\- ]+$/.test(m.rawName)) {
        const entry = remappableMorphMap.get(m.rawName);
        if (entry) entry.frames++;
        else remappableMorphMap.set(m.rawName, { to: canonicalMmd, frames: 1 });
      }
    }
  }

  // Camera 体检
  for (const c of parsed.cameras) {
    if (c.frame > MAX_REASONABLE_FRAME) corruptFrameNumCount++;
    else {
      if (c.frame < minFrame) minFrame = c.frame;
      if (c.frame > maxFrame) maxFrame = c.frame;
    }
    if (!Number.isFinite(c.distance) || c.pos.some((v) => !Number.isFinite(v)) || c.rot.some((v) => !Number.isFinite(v))) {
      nanOrInfCount++;
    }
    if (isInterpCorrupt(c.interp)) badInterpCount++;
  }

  if (!Number.isFinite(minFrame)) minFrame = 0;

  const totalIssues =
    (parsed.version !== 'v2' ? 1 : 0) +
    (parsed.truncated ? 1 : 0) +
    nanOrInfCount +
    extremeOutlierCount +
    denormalizedQuatCount +
    duplicateFrameCount +
    unsortedFrameCount +
    corruptFrameNumCount +
    badInterpCount +
    mojibakeBoneCount +
    invalidMorphWeightCount +
    remappableBones.length +
    nonHumanoidBones.length +
    (parsed.bones.length > 0 && parsed.cameras.length > 0 ? 1 : 0);

  return {
    fileName: file.name,
    fileSize: file.size,
    version: parsed.version,
    modelName: parsed.modelName,
    truncated: parsed.truncated,
    rawBoneFrames: parsed.bones.length,
    rawMorphFrames: parsed.morphs.length,
    rawCameraFrames: parsed.cameras.length,
    uniqueBoneCount: boneFrameCounts.size,
    uniqueMorphCount: morphCounts.size,
    minFrame,
    maxFrame,
    durationSec: Number((maxFrame / 30).toFixed(2)),
    nanOrInfCount,
    extremeOutlierCount,
    denormalizedQuatCount,
    duplicateFrameCount,
    unsortedFrameCount,
    corruptFrameNumCount,
    badInterpCount,
    mojibakeBoneCount,
    invalidMorphWeightCount,
    remappableBones: remappableBones.sort((a, b) => b.frames - a.frames),
    nonHumanoidBones: nonHumanoidBones.sort((a, b) => b.frames - a.frames),
    ikBoneNames: Array.from(ikBoneSet),
    remappableMorphs: Array.from(remappableMorphMap.entries()).map(([from, info]) => ({
      from,
      to: info.to,
      frames: info.frames,
    })),
    hasExtraSections: parsed.hasExtraSections || (parsed.bones.length > 0 && parsed.cameras.length > 0),
    totalIssues,
  };
}

/**
 * 清洗损坏/非标准/无法重定向的 VMD 文件，输出干净标准的 Vocaloid Motion Data 0002 文件
 */
export async function sanitizeVmdFile(
  file: File,
  options: Partial<VmdCleanOptions> = {}
): Promise<VmdCleanSummary> {
  const opts: VmdCleanOptions = { ...DEFAULT_VMD_CLEAN_OPTIONS, ...options };
  const buf = await file.arrayBuffer();
  const parsed = parseVmdTolerantly(buf);
  const linearBoneInterp = createLinearBoneInterpolation();
  const linearCamInterp = createLinearCameraInterpolation();

  let issuesFixed = 0;
  if (parsed.version !== 'v2') issuesFixed++;

  const renamedBonesSet = new Set<string>();
  const droppedBonesSet = new Set<string>();
  const keptBonesSet = new Set<string>();

  // 1. 清洗骨骼帧
  const boneTracks = new Map<string, Map<number, VmdBoneKeyframeRecord>>();

  for (const b of parsed.bones) {
    if (!b.rawName || (!b.validSjis && opts.stripNonHumanoidBones)) {
      droppedBonesSet.add(b.rawName || '<empty>');
      issuesFixed++;
      continue;
    }

    if (b.frame > MAX_REASONABLE_FRAME) {
      issuesFixed++;
      continue;
    }

    let targetName = b.rawName;
    const isStdHumanoid = STANDARD_MMD_HUMANOID_BONES.has(targetName);
    const isStdIk = STANDARD_MMD_IK_BONES.has(targetName);

    if (!isStdHumanoid && !isStdIk) {
      const mapped = opts.remapBoneNames ? mapAnyBoneNameToStandardMmd(targetName) : null;
      if (mapped) {
        if (mapped !== targetName) {
          renamedBonesSet.add(`${targetName}->${mapped}`);
          issuesFixed++;
        }
        targetName = mapped;
      } else if (opts.stripNonHumanoidBones) {
        droppedBonesSet.add(targetName);
        issuesFixed++;
        continue;
      }
    }

    if (STANDARD_MMD_IK_BONES.has(targetName) && !opts.keepIkBones) {
      droppedBonesSet.add(targetName);
      issuesFixed++;
      continue;
    }

    keptBonesSet.add(targetName);

    // 清洗位置
    const pos: [number, number, number] = [b.pos[0], b.pos[1], b.pos[2]];
    if (opts.fixNaNAndOutliers) {
      for (let i = 0; i < 3; i++) {
        if (!Number.isFinite(pos[i])) {
          pos[i] = 0;
          issuesFixed++;
        } else if (Math.abs(pos[i]) > MAX_REASONABLE_POS) {
          pos[i] = Math.sign(pos[i]) * MAX_REASONABLE_POS;
          issuesFixed++;
        }
      }
    }

    // 清洗四元数
    let [qx, qy, qz, qw] = b.quat;
    if (opts.fixNaNAndOutliers && (!Number.isFinite(qx) || !Number.isFinite(qy) || !Number.isFinite(qz) || !Number.isFinite(qw))) {
      qx = 0; qy = 0; qz = 0; qw = 1;
      issuesFixed++;
    }
    if (opts.normalizeQuaternions) {
      const len = Math.hypot(qx, qy, qz, qw);
      if (len < 1e-5) {
        qx = 0; qy = 0; qz = 0; qw = 1;
        issuesFixed++;
      } else if (Math.abs(len - 1) > 1e-4) {
        qx /= len; qy /= len; qz /= len; qw /= len;
        issuesFixed++;
      }
    }

    // 清洗插值曲线
    let interp = b.interp;
    if (opts.repairInterpolation && isInterpCorrupt(interp)) {
      interp = linearBoneInterp;
      issuesFixed++;
    }

    let frameMap = boneTracks.get(targetName);
    if (!frameMap) {
      frameMap = new Map();
      boneTracks.set(targetName, frameMap);
    }
    if (frameMap.has(b.frame)) {
      issuesFixed++;
    }
    frameMap.set(b.frame, {
      boneName: targetName,
      frame: b.frame,
      position: pos,
      quaternion: [qx, qy, qz, qw],
      interpolation: interp,
    });
  }

  // 2. 清洗表情 Morph 帧
  const morphTracks = new Map<string, Map<number, VmdMorphKeyframeRecord>>();
  for (const m of parsed.morphs) {
    if (!m.rawName || (!m.validSjis && opts.cleanMorphs)) {
      issuesFixed++;
      continue;
    }
    if (m.frame > MAX_REASONABLE_FRAME) {
      issuesFixed++;
      continue;
    }

    let targetName = m.rawName;
    if (opts.remapMorphNamesToMmd && /^[a-zA-Z0-9_.\- ]+$/.test(targetName)) {
      const { key, isPreset } = resolveExpressionTarget(targetName);
      if (isPreset && VRM_PRESET_TO_MMD_MORPH[key]) {
        targetName = VRM_PRESET_TO_MMD_MORPH[key];
        issuesFixed++;
      }
    }

    let w = m.weight;
    if (opts.cleanMorphs) {
      if (!Number.isFinite(w)) {
        w = 0;
        issuesFixed++;
      } else if (w < 0 || w > 1) {
        w = Math.max(0, Math.min(1, w));
        issuesFixed++;
      }
    }

    let frameMap = morphTracks.get(targetName);
    if (!frameMap) {
      frameMap = new Map();
      morphTracks.set(targetName, frameMap);
    }
    if (frameMap.has(m.frame)) issuesFixed++;
    frameMap.set(m.frame, { morphName: targetName, frame: m.frame, weight: w });
  }

  // 3. 镜头帧（纯镜头文件保留；动作文件中可选剔除混杂镜头）
  const keepCameras = !(opts.stripMixedCamera && (parsed.bones.length > 0 || parsed.morphs.length > 0));
  const cameraMap = new Map<number, VmdCameraKeyframeRecord>();
  if (keepCameras) {
    for (const c of parsed.cameras) {
      if (c.frame > MAX_REASONABLE_FRAME) {
        issuesFixed++;
        continue;
      }
      const pos: [number, number, number] = [
        Number.isFinite(c.pos[0]) ? c.pos[0] : 0,
        Number.isFinite(c.pos[1]) ? c.pos[1] : 10,
        Number.isFinite(c.pos[2]) ? c.pos[2] : 0,
      ];
      const rot: [number, number, number] = [
        Number.isFinite(c.rot[0]) ? c.rot[0] : 0,
        Number.isFinite(c.rot[1]) ? c.rot[1] : 0,
        Number.isFinite(c.rot[2]) ? c.rot[2] : 0,
      ];
      const dist = Number.isFinite(c.distance) ? c.distance : -20;
      const interp = opts.repairInterpolation && isInterpCorrupt(c.interp) ? linearCamInterp : c.interp;
      cameraMap.set(c.frame, {
        frame: c.frame,
        distance: dist,
        position: pos,
        rotation: rot,
        interpolation: interp,
        fov: Math.max(1, Math.min(135, c.fov || 45)),
        perspective: c.perspective ? 1 : 0,
      });
    }
  } else if (parsed.cameras.length > 0) {
    issuesFixed += parsed.cameras.length;
  }

  // 计算起始帧偏移 (rebaseStartToZero)
  let minFrame = Infinity;
  if (opts.rebaseStartToZero) {
    boneTracks.forEach((fm) => fm.forEach((_, f) => { if (f < minFrame) minFrame = f; }));
    morphTracks.forEach((fm) => fm.forEach((_, f) => { if (f < minFrame) minFrame = f; }));
    cameraMap.forEach((_, f) => { if (f < minFrame) minFrame = f; });
  }
  const frameShift = opts.rebaseStartToZero && Number.isFinite(minFrame) && minFrame > 0 ? minFrame : 0;
  if (frameShift > 0) issuesFixed++;

  // 排序、保证四元数同半球连续性、可选冗余帧压缩
  const finalBones: VmdBoneKeyframeRecord[] = [];
  boneTracks.forEach((frameMap) => {
    const sorted = Array.from(frameMap.values()).sort((a, b) => a.frame - b.frame);
    // 同半球连续性，避免 SLERP 绕远路抽搐
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1].quaternion;
      const cur = sorted[i].quaternion;
      const dot = prev[0] * cur[0] + prev[1] * cur[1] + prev[2] * cur[2] + prev[3] * cur[3];
      if (dot < 0) {
        cur[0] = -cur[0];
        cur[1] = -cur[1];
        cur[2] = -cur[2];
        cur[3] = -cur[3];
      }
    }

    const rebased = frameShift > 0 ? sorted.map((r) => ({ ...r, frame: r.frame - frameShift })) : sorted;

    if (opts.optimizeRedundantFrames && rebased.length > 2) {
      const kept: VmdBoneKeyframeRecord[] = [rebased[0]];
      const isSame = (a: VmdBoneKeyframeRecord, b: VmdBoneKeyframeRecord) => {
        const dp =
          Math.abs(a.position[0] - b.position[0]) +
          Math.abs(a.position[1] - b.position[1]) +
          Math.abs(a.position[2] - b.position[2]);
        if (dp > 1e-4) return false;
        const dot = Math.abs(
          a.quaternion[0] * b.quaternion[0] +
          a.quaternion[1] * b.quaternion[1] +
          a.quaternion[2] * b.quaternion[2] +
          a.quaternion[3] * b.quaternion[3]
        );
        return dot > 0.999998;
      };
      for (let i = 1; i < rebased.length - 1; i++) {
        if (!isSame(kept[kept.length - 1], rebased[i]) || !isSame(rebased[i], rebased[i + 1])) {
          kept.push(rebased[i]);
        }
      }
      kept.push(rebased[rebased.length - 1]);
      finalBones.push(...kept);
    } else {
      finalBones.push(...rebased);
    }
  });

  const finalMorphs: VmdMorphKeyframeRecord[] = [];
  morphTracks.forEach((frameMap) => {
    const sorted = Array.from(frameMap.values()).sort((a, b) => a.frame - b.frame);
    const rebased = frameShift > 0 ? sorted.map((r) => ({ ...r, frame: r.frame - frameShift })) : sorted;
    if (opts.optimizeRedundantFrames && rebased.length > 2) {
      const kept: VmdMorphKeyframeRecord[] = [rebased[0]];
      for (let i = 1; i < rebased.length - 1; i++) {
        if (
          Math.abs(rebased[i].weight - kept[kept.length - 1].weight) > 1e-4 ||
          Math.abs(rebased[i + 1].weight - rebased[i].weight) > 1e-4
        ) {
          kept.push(rebased[i]);
        }
      }
      kept.push(rebased[rebased.length - 1]);
      finalMorphs.push(...kept);
    } else {
      finalMorphs.push(...rebased);
    }
  });

  const finalCameras = Array.from(cameraMap.values())
    .sort((a, b) => a.frame - b.frame)
    .map((c) => (frameShift > 0 ? { ...c, frame: c.frame - frameShift } : c));

  const outBuf = writeVmdBinary({
    modelName: parsed.modelName || 'CleanedModel',
    bones: finalBones,
    morphs: finalMorphs,
    cameras: finalCameras,
  });

  const baseName = file.name.replace(/\.vmd$/i, '');
  const cleanedFile = new File([outBuf], `${baseName}_cleaned.vmd`, {
    type: 'application/octet-stream',
  });

  return {
    file: cleanedFile,
    beforeBoneFrames: parsed.bones.length,
    afterBoneFrames: finalBones.length,
    beforeMorphFrames: parsed.morphs.length,
    afterMorphFrames: finalMorphs.length,
    beforeCameraFrames: parsed.cameras.length,
    afterCameraFrames: finalCameras.length,
    bonesKept: keptBonesSet.size,
    bonesRenamed: renamedBonesSet.size,
    bonesDropped: droppedBonesSet.size,
    issuesFixed,
  };
}
