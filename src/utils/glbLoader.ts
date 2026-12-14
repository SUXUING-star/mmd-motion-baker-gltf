// src/utils/glbLoader.ts
import * as THREE from 'three';
import { GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HUMANOID_BONES, HumanoidBoneName, resolveModelBones, StandardBone, StandardBoneKey } from '../types/boneMapping';
import { resolveExpressionTarget } from '../types/expressionMapping';
import { LandmarkData, LandmarkFrame } from '../types/types';
import { mapExternalBoneName, SmplDirectRotationData } from './pointCloudBaker';

const BLANK_IMG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORUS5CYII=';

const STANDARD_TO_HUMANOID: Partial<Record<StandardBoneKey, HumanoidBoneName>> = {
  [StandardBone.Hips]: 'hips',
  [StandardBone.Spine]: 'spine',
  [StandardBone.Chest]: 'chest',
  [StandardBone.Neck]: 'neck',
  [StandardBone.Head]: 'head',
  [StandardBone.LeftShoulder]: 'leftShoulder',
  [StandardBone.LeftUpperArm]: 'leftUpperArm',
  [StandardBone.LeftLowerArm]: 'leftLowerArm',
  [StandardBone.LeftHand]: 'leftHand',
  [StandardBone.RightShoulder]: 'rightShoulder',
  [StandardBone.RightUpperArm]: 'rightUpperArm',
  [StandardBone.RightLowerArm]: 'rightLowerArm',
  [StandardBone.RightHand]: 'rightHand',
  [StandardBone.LeftUpperLeg]: 'leftUpperLeg',
  [StandardBone.LeftLowerLeg]: 'leftLowerLeg',
  [StandardBone.LeftFoot]: 'leftFoot',
  [StandardBone.LeftToes]: 'leftToes',
  [StandardBone.RightUpperLeg]: 'rightUpperLeg',
  [StandardBone.RightLowerLeg]: 'rightLowerLeg',
  [StandardBone.RightFoot]: 'rightFoot',
  [StandardBone.RightToes]: 'rightToes',
  [StandardBone.LeftThumb0]: 'leftThumbMetacarpal',
  [StandardBone.LeftThumb1]: 'leftThumbProximal',
  [StandardBone.LeftThumb2]: 'leftThumbDistal',
  [StandardBone.LeftIndex1]: 'leftIndexProximal',
  [StandardBone.LeftIndex2]: 'leftIndexIntermediate',
  [StandardBone.LeftIndex3]: 'leftIndexDistal',
  [StandardBone.LeftMiddle1]: 'leftMiddleProximal',
  [StandardBone.LeftMiddle2]: 'leftMiddleIntermediate',
  [StandardBone.LeftMiddle3]: 'leftMiddleDistal',
  [StandardBone.LeftRing1]: 'leftRingProximal',
  [StandardBone.LeftRing2]: 'leftRingIntermediate',
  [StandardBone.LeftRing3]: 'leftRingDistal',
  [StandardBone.LeftLittle1]: 'leftLittleProximal',
  [StandardBone.LeftLittle2]: 'leftLittleIntermediate',
  [StandardBone.LeftLittle3]: 'leftLittleDistal',
  [StandardBone.RightThumb0]: 'rightThumbMetacarpal',
  [StandardBone.RightThumb1]: 'rightThumbProximal',
  [StandardBone.RightThumb2]: 'rightThumbDistal',
  [StandardBone.RightIndex1]: 'rightIndexProximal',
  [StandardBone.RightIndex2]: 'rightIndexIntermediate',
  [StandardBone.RightIndex3]: 'rightIndexDistal',
  [StandardBone.RightMiddle1]: 'rightMiddleProximal',
  [StandardBone.RightMiddle2]: 'rightMiddleIntermediate',
  [StandardBone.RightMiddle3]: 'rightMiddleDistal',
  [StandardBone.RightRing1]: 'rightRingProximal',
  [StandardBone.RightRing2]: 'rightRingIntermediate',
  [StandardBone.RightRing3]: 'rightRingDistal',
  [StandardBone.RightLittle1]: 'rightLittleProximal',
  [StandardBone.RightLittle2]: 'rightLittleIntermediate',
  [StandardBone.RightLittle3]: 'rightLittleDistal',
};

const HUMANOID_SET = new Set<string>(HUMANOID_BONES);

/** 扩展更多外部引擎骨骼命名（Unreal Mannequin / DAZ / CC / Rigify / VRM / Mixamo） */
export function mapGlbBoneNameExtended(rawName: string): HumanoidBoneName | null {
  if (!rawName) return null;
  const trimmed = rawName.trim();
  if (HUMANOID_SET.has(trimmed)) return trimmed as HumanoidBoneName;

  // 先剥离常见引擎前缀（CC_Base_, DEF-, ORG-, MCH-, mixamorig:, J_Bip_C_, J_Bip_L_, J_Bip_R_）
  let pre = trimmed
    .replace(/^.*[:/|]/, '')
    .replace(/^(?:DEF|ORG|MCH|CTRL|FK|IK)[-_.\s]+/i, '')
    .replace(/^CC_Base_/i, '')
    .replace(/^mixamorig\d*/i, '');

  // 处理 VRM0 / VRoid 经典 J_Bip_C_ / J_Bip_L_ / J_Bip_R_ 命名
  const vroidMatch = pre.match(/^J_Bip_([CLR])_(.+)$/i);
  if (vroidMatch) {
    const sideCode = vroidMatch[1].toUpperCase();
    const part = vroidMatch[2];
    if (sideCode === 'L') pre = `left_${part}`;
    else if (sideCode === 'R') pre = `right_${part}`;
    else pre = part;
  }

  // 处理 DAZ Genesis 命名 (lShldrBend, rForearmBend, lThighBend, rShin, abdomenUpper)
  const dazLower = pre.toLowerCase().replace(/[^a-z0-9]/g, '');
  const dazMap: Record<string, HumanoidBoneName> = {
    pelvis: 'hips',
    abdomen: 'spine',
    abdomenlower: 'spine',
    abdomenupper: 'chest',
    abdomen2: 'chest',
    chestlower: 'chest',
    chestupper: 'upperChest',
    necklower: 'neck',
    neckupper: 'neck',
    lcollar: 'leftShoulder',
    rcollar: 'rightShoulder',
    lshldr: 'leftUpperArm',
    lshldrbend: 'leftUpperArm',
    rshldr: 'rightUpperArm',
    rshldrbend: 'rightUpperArm',
    lforearm: 'leftLowerArm',
    lforearmbend: 'leftLowerArm',
    rforearm: 'rightLowerArm',
    rforearmbend: 'rightLowerArm',
    lhand: 'leftHand',
    rhand: 'rightHand',
    lthigh: 'leftUpperLeg',
    lthighbend: 'leftUpperLeg',
    rthigh: 'rightUpperLeg',
    rthighbend: 'rightUpperLeg',
    lshin: 'leftLowerLeg',
    rshin: 'rightLowerLeg',
    lfoot: 'leftFoot',
    rfoot: 'rightFoot',
    ltoe: 'leftToes',
    rtoe: 'rightToes',
    // Unreal Mannequin
    spine01: 'spine',
    spine02: 'chest',
    spine03: 'upperChest',
    spine04: 'upperChest',
    neck01: 'neck',
    claviclel: 'leftShoulder',
    clavicler: 'rightShoulder',
    upperarml: 'leftUpperArm',
    upperarmr: 'rightUpperArm',
    lowerarml: 'leftLowerArm',
    lowerarmr: 'rightLowerArm',
    handl: 'leftHand',
    handr: 'rightHand',
    thighl: 'leftUpperLeg',
    thighr: 'rightUpperLeg',
    calfl: 'leftLowerLeg',
    calfr: 'rightLowerLeg',
    footl: 'leftFoot',
    footr: 'rightFoot',
    balll: 'leftToes',
    ballr: 'rightToes',
  };
  if (dazLower in dazMap) return dazMap[dazLower];

  // 过滤明显的扭转辅助骨 / 末端骨，防止覆盖主骨
  if (/(?:twist|roll|helper|dummy|target|pole|ik|end|nub|leaf)$/i.test(pre)) {
    return null;
  }

  const mapped = mapExternalBoneName(pre) || mapExternalBoneName(trimmed);
  if (mapped && HUMANOID_SET.has(mapped)) {
    return mapped as HumanoidBoneName;
  }
  return null;
}

/** 从二进制 GLB 中直接提取 JSON 头部，用来读取 VRMC_vrm_animation / VRM 扩展与诊断结构 */
function extractRawGltfJson(buffer: ArrayBuffer): any | null {
  try {
    const bytes = new Uint8Array(buffer);
    if (bytes.length < 20) return null;
    const view = new DataView(buffer);
    const magic = view.getUint32(0, true);
    if (magic === 0x46546c67) {
      // 'glTF' binary GLB
      const chunkLen = view.getUint32(12, true);
      const chunkType = view.getUint32(16, true);
      if (chunkType === 0x4e4f534a && 20 + chunkLen <= bytes.length) {
        const jsonStr = new TextDecoder('utf-8').decode(bytes.subarray(20, 20 + chunkLen));
        return JSON.parse(jsonStr);
      }
    } else {
      // Plain JSON .gltf
      const text = new TextDecoder('utf-8').decode(bytes);
      return JSON.parse(text);
    }
  } catch {
    return null;
  }
  return null;
}

export interface GlbMappedBoneInfo {
  rawName: string;
  humanoid: HumanoidBoneName;
  source: 'vrma' | 'vrm' | 'mmd' | 'heuristic' | 'topology';
}

export interface GlbClipSummary {
  index: number;
  name: string;
  duration: number;
  trackCount: number;
}

export interface GlbDiagnosticReport {
  fileName: string;
  fileSize: number;
  fileType: 'vrma' | 'glb' | 'gltf';
  hasVrmaExtension: boolean;
  hasVrmExtension: boolean;
  totalNodes: number;
  totalBones: number;
  totalMeshes: number;
  clips: GlbClipSummary[];
  selectedClipIndex: number;
  mappedBones: GlbMappedBoneInfo[];
  unmappedBoneNames: string[];
  nanOrInfValues: number;
  denormalizedQuats: number;
  scaleTracksCount: number;
  orphanTracksCount: number;
  nonHumanoidTracksCount: number;
  duplicateOrUnsortedTimes: number;
  unitScaleIssue: 'none' | 'centimeters_100x' | 'tiny_scale' | 'huge_scale';
  isZUp: boolean;
  expressionTracksCount: number;
  totalIssues: number;
}

export interface GlbCleanOptions {
  clipIndex?: number;
  stripScaleTracks: boolean;
  fixNaNAndQuats: boolean;
  stripOrphanAndJunkTracks: boolean;
  fixTimestamps: boolean;
  normalizeScaleAndAxes: boolean;
  extractExpressions: boolean;
  targetFps: number;
}

export const DEFAULT_GLB_CLEAN_OPTIONS: GlbCleanOptions = {
  clipIndex: 0,
  stripScaleTracks: true,
  fixNaNAndQuats: true,
  stripOrphanAndJunkTracks: true,
  fixTimestamps: true,
  normalizeScaleAndAxes: true,
  extractExpressions: true,
  targetFps: 30,
};

async function loadGltfFromBuffer(buffer: ArrayBuffer): Promise<GLTF> {
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url: string) => {
    if (url.startsWith('data:') || url.startsWith('blob:')) return url;
    if (/\.(png|jpe?g|webp|bmp|tga|ktx2|dds)$/i.test(url)) return BLANK_IMG_DATA_URL;
    return url;
  });
  const loader = new GLTFLoader(manager);
  return new Promise<GLTF>((resolve, reject) => {
    loader.parse(
      buffer,
      '',
      (gltf) => resolve(gltf),
      (err) => reject(err instanceof Error ? err : new Error(String(err)))
    );
  });
}

function resolveGltfHumanoidNodes(
  gltf: GLTF,
  rawJson: any | null
): {
  nodeMap: Map<HumanoidBoneName, THREE.Object3D>;
  mappedInfo: GlbMappedBoneInfo[];
  unmappedNames: string[];
  expressionNodes: Array<{ node: THREE.Object3D; exprName: string }>;
  totalNodes: number;
  totalBones: number;
  totalMeshes: number;
} {
  const nodeMap = new Map<HumanoidBoneName, THREE.Object3D>();
  const mappedInfo: GlbMappedBoneInfo[] = [];
  const usedObjects = new Set<THREE.Object3D>();
  const expressionNodes: Array<{ node: THREE.Object3D; exprName: string }> = [];

  const allNodes: THREE.Object3D[] = [];
  const boneNodes: THREE.Object3D[] = [];
  let totalMeshes = 0;

  gltf.scene.traverse((obj) => {
    allNodes.push(obj);
    if ((obj as THREE.Bone).isBone) boneNodes.push(obj);
    if ((obj as THREE.Mesh).isMesh) totalMeshes++;
  });

  // 按 glTF 节点名建索引，兼容 GLTFLoader 名称净化规则
  const byName = new Map<string, THREE.Object3D>();
  const bySanitized = new Map<string, THREE.Object3D>();
  for (const obj of allNodes) {
    if (obj.name) {
      if (!byName.has(obj.name)) byName.set(obj.name, obj);
      const san = THREE.PropertyBinding.sanitizeNodeName(obj.name);
      if (!bySanitized.has(san)) bySanitized.set(san, obj);
    }
  }

  const findNodeByIndex = (nodeIdx: number): THREE.Object3D | null => {
    const rawNode = rawJson?.nodes?.[nodeIdx];
    if (!rawNode?.name) return null;
    return (
      byName.get(rawNode.name) ||
      bySanitized.get(THREE.PropertyBinding.sanitizeNodeName(rawNode.name)) ||
      null
    );
  };

  const assignBone = (
    hName: HumanoidBoneName,
    obj: THREE.Object3D,
    source: GlbMappedBoneInfo['source']
  ) => {
    if (nodeMap.has(hName) || usedObjects.has(obj)) return;
    nodeMap.set(hName, obj);
    usedObjects.add(obj);
    mappedInfo.push({ rawName: obj.name || '(unnamed)', humanoid: hName, source });
  };

  // Tier 1a: VRMC_vrm_animation 1.0 扩展
  const vrmaExt = rawJson?.extensions?.VRMC_vrm_animation;
  if (vrmaExt?.humanoid?.humanBones) {
    for (const [hName, info] of Object.entries<any>(vrmaExt.humanoid.humanBones)) {
      if (HUMANOID_SET.has(hName) && typeof info?.node === 'number') {
        const obj = findNodeByIndex(info.node);
        if (obj) assignBone(hName as HumanoidBoneName, obj, 'vrma');
      }
    }
  }
  if (vrmaExt?.expressions) {
    const preset = vrmaExt.expressions.preset || {};
    for (const [eName, info] of Object.entries<any>(preset)) {
      if (typeof info?.node === 'number') {
        const obj = findNodeByIndex(info.node);
        if (obj) expressionNodes.push({ node: obj, exprName: eName });
      }
    }
    const custom = vrmaExt.expressions.custom || {};
    for (const [eName, info] of Object.entries<any>(custom)) {
      if (typeof info?.node === 'number') {
        const obj = findNodeByIndex(info.node);
        if (obj) expressionNodes.push({ node: obj, exprName: eName });
      }
    }
  }

  // Tier 1b: VRM 1.0 (VRMC_vrm) 或 VRM 0.x (VRM)
  const vrm1Bones = rawJson?.extensions?.VRMC_vrm?.humanoid?.humanBones;
  if (vrm1Bones) {
    for (const [hName, info] of Object.entries<any>(vrm1Bones)) {
      if (HUMANOID_SET.has(hName) && typeof info?.node === 'number') {
        const obj = findNodeByIndex(info.node);
        if (obj) assignBone(hName as HumanoidBoneName, obj, 'vrm');
      }
    }
  }
  const vrm0Bones = rawJson?.extensions?.VRM?.humanoid?.humanBones;
  if (Array.isArray(vrm0Bones)) {
    for (const item of vrm0Bones) {
      if (item?.bone && HUMANOID_SET.has(item.bone) && typeof item.node === 'number') {
        const obj = findNodeByIndex(item.node);
        if (obj) assignBone(item.bone as HumanoidBoneName, obj, 'vrm');
      }
    }
  }

  // Tier 2: MMD 日文及标准多语言候选词库
  const mmdResolved = resolveModelBones(gltf.scene);
  mmdResolved.forEach((bone, stdKey) => {
    const hName = STANDARD_TO_HUMANOID[stdKey];
    if (hName) assignBone(hName, bone, 'mmd');
  });

  // Tier 3: 强力外部命名匹配（优先遍历骨骼节点，再遍历全部节点以兼容非 Bone 关节导出）
  const searchPool = boneNodes.length >= 6 ? [...boneNodes, ...allNodes] : allNodes;
  for (const obj of searchPool) {
    if (!obj.name || usedObjects.has(obj)) continue;
    const hName = mapGlbBoneNameExtended(obj.name);
    if (hName) assignBone(hName, obj, 'heuristic');
  }

  // 统计未映射骨骼
  const unmappedSource = boneNodes.length > 0 ? boneNodes : allNodes.filter((n) => n.children.length > 0 && n !== gltf.scene);
  const unmappedNames = unmappedSource
    .filter((b) => !usedObjects.has(b) && b.name)
    .map((b) => b.name);

  return {
    nodeMap,
    mappedInfo,
    unmappedNames,
    expressionNodes,
    totalNodes: allNodes.length,
    totalBones: boneNodes.length,
    totalMeshes,
  };
}

interface SanitizedClipResult {
  clip: THREE.AnimationClip;
  nanOrInfValues: number;
  denormalizedQuats: number;
  scaleTracksCount: number;
  orphanTracksCount: number;
  nonHumanoidTracksCount: number;
  duplicateOrUnsortedTimes: number;
}

function auditAndSanitizeClip(
  rawClip: THREE.AnimationClip,
  scene: THREE.Object3D,
  humanoidNodeNames: Set<string>,
  exprNodeNames: Set<string>,
  applyClean: {
    stripScaleTracks: boolean;
    fixNaNAndQuats: boolean;
    stripOrphanAndJunkTracks: boolean;
    fixTimestamps: boolean;
  }
): SanitizedClipResult {
  const sceneNodeNames = new Set<string>();
  scene.traverse((obj) => {
    if (obj.name) {
      sceneNodeNames.add(obj.name);
      sceneNodeNames.add(THREE.PropertyBinding.sanitizeNodeName(obj.name));
    }
  });

  let nanOrInfValues = 0;
  let denormalizedQuats = 0;
  let scaleTracksCount = 0;
  let orphanTracksCount = 0;
  let nonHumanoidTracksCount = 0;
  let duplicateOrUnsortedTimes = 0;

  const cleanedTracks: THREE.KeyframeTrack[] = [];
  let minStartTime = Infinity;

  for (const track of rawClip.tracks) {
    const parsed = THREE.PropertyBinding.parseTrackName(track.name);
    const nodeName = parsed.nodeName || '';
    const propName = parsed.propertyName || '';

    const isScaleTrack = propName === 'scale';
    if (isScaleTrack) {
      scaleTracksCount++;
      if (applyClean.stripScaleTracks) continue;
    }

    const isMorphTrack = propName === 'morphTargetInfluences';
    const nodeExists = !nodeName || sceneNodeNames.has(nodeName);
    if (!nodeExists) {
      orphanTracksCount++;
      if (applyClean.stripOrphanAndJunkTracks) continue;
    }

    const isHumanoidNode = humanoidNodeNames.has(nodeName);
    const isExprNode = exprNodeNames.has(nodeName);
    if (!isHumanoidNode && !isExprNode && !isMorphTrack && humanoidNodeNames.size >= 5) {
      nonHumanoidTracksCount++;
      if (applyClean.stripOrphanAndJunkTracks) continue;
    }

    const stride = track.getValueSize();
    const rawTimes = track.times;
    const rawValues = track.values;
    const keyCount = Math.min(rawTimes.length, Math.floor(rawValues.length / stride));
    if (keyCount === 0) continue;

    // 审计并修复时间戳
    const pairs: Array<{ t: number; vals: number[] }> = [];
    let prevT = -Infinity;
    for (let i = 0; i < keyCount; i++) {
      let t = rawTimes[i];
      if (!Number.isFinite(t)) {
        nanOrInfValues++;
        t = prevT > -Infinity ? prevT + 1 / 30 : 0;
      }
      if (t < prevT || (i > 0 && Math.abs(t - prevT) < 1e-6)) {
        duplicateOrUnsortedTimes++;
      }
      prevT = t;

      const vals: number[] = new Array(stride);
      let hasNaN = false;
      for (let k = 0; k < stride; k++) {
        const v = rawValues[i * stride + k];
        if (!Number.isFinite(v)) {
          nanOrInfValues++;
          hasNaN = true;
          vals[k] = stride === 4 && k === 3 ? 1 : 0;
        } else {
          vals[k] = v;
        }
      }

      // 四元数归一化检查
      if (propName === 'quaternion' && stride === 4) {
        const len = Math.hypot(vals[0], vals[1], vals[2], vals[3]);
        if (len < 1e-4 || Math.abs(len - 1) > 0.015) {
          denormalizedQuats++;
          if (applyClean.fixNaNAndQuats) {
            if (len < 1e-4) {
              vals[0] = 0; vals[1] = 0; vals[2] = 0; vals[3] = 1;
            } else {
              vals[0] /= len; vals[1] /= len; vals[2] /= len; vals[3] /= len;
            }
          }
        }
      }

      if (hasNaN && applyClean.fixNaNAndQuats && pairs.length > 0) {
        // 用前一有效帧替代 NaN 帧
        pairs.push({ t, vals: [...pairs[pairs.length - 1].vals] });
      } else {
        pairs.push({ t, vals });
      }
    }

    if (applyClean.fixTimestamps) {
      pairs.sort((a, b) => a.t - b.t);
      const deduped: typeof pairs = [];
      for (const p of pairs) {
        if (deduped.length > 0 && Math.abs(p.t - deduped[deduped.length - 1].t) < 1e-5) {
          deduped[deduped.length - 1] = p;
        } else {
          deduped.push(p);
        }
      }
      pairs.length = 0;
      pairs.push(...deduped);
    }

    if (pairs.length === 0) continue;
    if (pairs[0].t < minStartTime) minStartTime = pairs[0].t;

    const outTimes = new Float32Array(pairs.length);
    const outValues = new Float32Array(pairs.length * stride);
    for (let i = 0; i < pairs.length; i++) {
      outTimes[i] = pairs[i].t;
      for (let k = 0; k < stride; k++) {
        outValues[i * stride + k] = pairs[i].vals[k];
      }
    }

    // 保证四元数轨道相邻同半球，避免 slerp 抖动
    if (propName === 'quaternion' && stride === 4 && applyClean.fixNaNAndQuats) {
      for (let i = 1; i < pairs.length; i++) {
        const p4 = (i - 1) * 4;
        const c4 = i * 4;
        const dot =
          outValues[p4] * outValues[c4] +
          outValues[p4 + 1] * outValues[c4 + 1] +
          outValues[p4 + 2] * outValues[c4 + 2] +
          outValues[p4 + 3] * outValues[c4 + 3];
        if (dot < 0) {
          outValues[c4] = -outValues[c4];
          outValues[c4 + 1] = -outValues[c4 + 1];
          outValues[c4 + 2] = -outValues[c4 + 2];
          outValues[c4 + 3] = -outValues[c4 + 3];
        }
      }
    }

    let clonedTrack: THREE.KeyframeTrack;
    if (track instanceof THREE.QuaternionKeyframeTrack || propName === 'quaternion') {
      clonedTrack = new THREE.QuaternionKeyframeTrack(track.name, outTimes, outValues);
    } else if (track instanceof THREE.VectorKeyframeTrack || stride === 3) {
      clonedTrack = new THREE.VectorKeyframeTrack(track.name, outTimes, outValues);
    } else {
      clonedTrack = new THREE.NumberKeyframeTrack(track.name, outTimes, outValues);
    }
    cleanedTracks.push(clonedTrack);
  }

  // 时间起点归零修正（防止开头负时间或延迟几百秒）
  if (applyClean.fixTimestamps && Number.isFinite(minStartTime) && Math.abs(minStartTime) > 1e-4) {
    for (const tr of cleanedTracks) {
      for (let i = 0; i < tr.times.length; i++) {
        tr.times[i] = Math.max(0, tr.times[i] - minStartTime);
      }
    }
  }

  const clip = new THREE.AnimationClip(rawClip.name || 'CleanedClip', -1, cleanedTracks);
  return {
    clip,
    nanOrInfValues,
    denormalizedQuats,
    scaleTracksCount,
    orphanTracksCount,
    nonHumanoidTracksCount,
    duplicateOrUnsortedTimes,
  };
}

function detectSkeletonScaleAndAxis(nodeMap: Map<HumanoidBoneName, THREE.Object3D>, scene: THREE.Object3D): {
  unitScaleIssue: GlbDiagnosticReport['unitScaleIssue'];
  isZUp: boolean;
} {
  scene.updateMatrixWorld(true);
  const hips = nodeMap.get('hips') || nodeMap.get('spine');
  const head = nodeMap.get('head') || nodeMap.get('neck') || nodeMap.get('chest');
  const lFoot = nodeMap.get('leftFoot') || nodeMap.get('leftLowerLeg');
  const rFoot = nodeMap.get('rightFoot') || nodeMap.get('rightLowerLeg');

  let isZUp = false;
  let unitScaleIssue: GlbDiagnosticReport['unitScaleIssue'] = 'none';

  const pHips = new THREE.Vector3();
  const pHead = new THREE.Vector3();
  const pFoot = new THREE.Vector3();

  if (hips && head) {
    hips.getWorldPosition(pHips);
    head.getWorldPosition(pHead);
    const dy = Math.abs(pHead.y - pHips.y);
    const dz = Math.abs(pHead.z - pHips.z);
    if (dz > dy * 1.3 && dz > 0.05) {
      isZUp = true;
    }
  }

  if (hips && (lFoot || rFoot)) {
    hips.getWorldPosition(pHips);
    (lFoot || rFoot)!.getWorldPosition(pFoot);
    const legLen = pHips.distanceTo(pFoot);
    if (legLen > 30 && legLen < 250) unitScaleIssue = 'centimeters_100x';
    else if (legLen >= 250) unitScaleIssue = 'huge_scale';
    else if (legLen > 1e-5 && legLen < 0.25) unitScaleIssue = 'tiny_scale';
  }

  return { unitScaleIssue, isZUp };
}

/**
 * 深度体检 GLB / glTF / VRMA 文件，检测无法重定向的所有结构/动画问题
 */
export async function inspectGlbFile(file: File, clipIndex = 0): Promise<GlbDiagnosticReport> {
  const buffer = await file.arrayBuffer();
  const rawJson = extractRawGltfJson(buffer);
  const gltf = await loadGltfFromBuffer(buffer);

  const lowerName = file.name.toLowerCase();
  const hasVrmaExtension = Boolean(rawJson?.extensions?.VRMC_vrm_animation);
  const hasVrmExtension = Boolean(rawJson?.extensions?.VRMC_vrm || rawJson?.extensions?.VRM);
  const fileType: GlbDiagnosticReport['fileType'] = lowerName.endsWith('.vrma') || hasVrmaExtension
    ? 'vrma'
    : lowerName.endsWith('.gltf')
    ? 'gltf'
    : 'glb';

  const resolved = resolveGltfHumanoidNodes(gltf, rawJson);
  const { unitScaleIssue, isZUp } = detectSkeletonScaleAndAxis(resolved.nodeMap, gltf.scene);

  const clips: GlbClipSummary[] = (gltf.animations || []).map((c, idx) => ({
    index: idx,
    name: c.name || `Clip_${idx}`,
    duration: Number((c.duration || 0).toFixed(2)),
    trackCount: c.tracks.length,
  }));

  const safeIdx = Math.max(0, Math.min(clipIndex, Math.max(0, clips.length - 1)));
  const targetClip = gltf.animations?.[safeIdx];

  const humanoidNames = new Set<string>();
  resolved.nodeMap.forEach((node) => {
    if (node.name) {
      humanoidNames.add(node.name);
      humanoidNames.add(THREE.PropertyBinding.sanitizeNodeName(node.name));
    }
  });
  const exprNames = new Set<string>();
  resolved.expressionNodes.forEach(({ node }) => {
    if (node.name) {
      exprNames.add(node.name);
      exprNames.add(THREE.PropertyBinding.sanitizeNodeName(node.name));
    }
  });

  let audit = {
    nanOrInfValues: 0,
    denormalizedQuats: 0,
    scaleTracksCount: 0,
    orphanTracksCount: 0,
    nonHumanoidTracksCount: 0,
    duplicateOrUnsortedTimes: 0,
  };

  let morphTrackCount = 0;
  if (targetClip) {
    audit = auditAndSanitizeClip(targetClip, gltf.scene, humanoidNames, exprNames, {
      stripScaleTracks: false,
      fixNaNAndQuats: false,
      stripOrphanAndJunkTracks: false,
      fixTimestamps: false,
    });
    for (const tr of targetClip.tracks) {
      if (tr.name.includes('morphTargetInfluences')) morphTrackCount++;
    }
  }

  const expressionTracksCount = resolved.expressionNodes.length + morphTrackCount;
  const totalIssues =
    (!hasVrmaExtension ? 1 : 0) +
    (clips.length === 0 ? 1 : 0) +
    (resolved.nodeMap.size < 8 ? 1 : 0) +
    audit.nanOrInfValues +
    audit.denormalizedQuats +
    audit.scaleTracksCount +
    audit.orphanTracksCount +
    audit.nonHumanoidTracksCount +
    audit.duplicateOrUnsortedTimes +
    (unitScaleIssue !== 'none' ? 1 : 0) +
    (isZUp ? 1 : 0);

  return {
    fileName: file.name,
    fileSize: file.size,
    fileType,
    hasVrmaExtension,
    hasVrmExtension,
    totalNodes: resolved.totalNodes,
    totalBones: resolved.totalBones,
    totalMeshes: resolved.totalMeshes,
    clips,
    selectedClipIndex: safeIdx,
    mappedBones: resolved.mappedInfo,
    unmappedBoneNames: resolved.unmappedNames,
    nanOrInfValues: audit.nanOrInfValues,
    denormalizedQuats: audit.denormalizedQuats,
    scaleTracksCount: audit.scaleTracksCount,
    orphanTracksCount: audit.orphanTracksCount,
    nonHumanoidTracksCount: audit.nonHumanoidTracksCount,
    duplicateOrUnsortedTimes: audit.duplicateOrUnsortedTimes,
    unitScaleIssue,
    isZUp,
    expressionTracksCount,
    totalIssues,
  };
}

function round3(x: number, y: number, z: number): [number, number, number] {
  return [Number(x.toFixed(4)), Number(y.toFixed(4)), Number(z.toFixed(4))];
}

/**
 * 解析并清洗任意 GLB / glTF / VRMA 动画文件为标准 LandmarkFrame 序列
 * 同时供主动作烘焙管线 (pointCloudBaker) 与独立资产清洗器调用
 */
export async function parseGlbToFrames(
  buffer: ArrayBuffer,
  options?: Partial<GlbCleanOptions>
): Promise<{
  frames: LandmarkFrame[];
  restLandmarks: Record<string, [number, number, number]>;
  fps: number;
  smplDirectRotations?: SmplDirectRotationData;
}> {
  const opts: GlbCleanOptions = { ...DEFAULT_GLB_CLEAN_OPTIONS, ...options };
  const rawJson = extractRawGltfJson(buffer);
  const gltf = await loadGltfFromBuffer(buffer);

  if (!gltf.animations || gltf.animations.length === 0) {
    throw new Error('该 GLB/VRMA 文件中未包含任何骨骼动画轨道 (AnimationClip)');
  }

  const clipIdx = Math.max(0, Math.min(opts.clipIndex ?? 0, gltf.animations.length - 1));
  const rawClip = gltf.animations[clipIdx];

  const resolved = resolveGltfHumanoidNodes(gltf, rawJson);
  if (!resolved.nodeMap.has('hips') && !resolved.nodeMap.has('spine')) {
    throw new Error(
      `未能从 GLB 中识别出人体核心骨骼 (Hips/Spine)。检测到的节点数: ${resolved.totalNodes}，骨骼数: ${resolved.totalBones}`
    );
  }

  const humanoidNames = new Set<string>();
  resolved.nodeMap.forEach((node) => {
    if (node.name) {
      humanoidNames.add(node.name);
      humanoidNames.add(THREE.PropertyBinding.sanitizeNodeName(node.name));
    }
  });
  const exprNames = new Set<string>();
  resolved.expressionNodes.forEach(({ node }) => {
    if (node.name) {
      exprNames.add(node.name);
      exprNames.add(THREE.PropertyBinding.sanitizeNodeName(node.name));
    }
  });

  const { clip } = auditAndSanitizeClip(rawClip, gltf.scene, humanoidNames, exprNames, {
    stripScaleTracks: opts.stripScaleTracks,
    fixNaNAndQuats: opts.fixNaNAndQuats,
    stripOrphanAndJunkTracks: opts.stripOrphanAndJunkTracks,
    fixTimestamps: opts.fixTimestamps,
  });

  if (clip.duration <= 0 && clip.tracks.length === 0) {
    throw new Error('清洗后未发现有效的动画关键帧');
  }

  // 采样 Rest Pose 世界坐标
  gltf.scene.updateMatrixWorld(true);
  const wp = new THREE.Vector3();
  const restLandmarks: Record<string, [number, number, number]> = {};
  resolved.nodeMap.forEach((node, hName) => {
    node.getWorldPosition(wp);
    restLandmarks[hName] = round3(wp.x, wp.y, wp.z);
  });

  // 收集带 morphTargetInfluences 的网格以提取面部表情
  const morphMeshes: Array<{ mesh: THREE.Mesh; bindings: Array<{ idx: number; key: string }> }> = [];
  if (opts.extractExpressions) {
    gltf.scene.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.isMesh && m.morphTargetDictionary && m.morphTargetInfluences) {
        const bindings: Array<{ idx: number; key: string }> = [];
        for (const [mName, idx] of Object.entries(m.morphTargetDictionary)) {
          const { key } = resolveExpressionTarget(mName);
          bindings.push({ idx, key });
        }
        if (bindings.length > 0) morphMeshes.push({ mesh: m, bindings });
      }
    });
  }

  // 仅当标准 VRMA 1.0 所有核心躯干/四肢节点的 rest quaternion 均为单位阵且处于标准 T-Pose 时才启用直通四元数，
  // 否则统一走 3D 关节点解算器，防止非标准 A-Pose/旋转 Rest Pose 的 VRMA 导致四肢扭曲
  const isVrma = Boolean(rawJson?.extensions?.VRMC_vrm_animation);
  let canUseDirectVrmaQuats = isVrma && resolved.nodeMap.has('hips');
  if (canUseDirectVrmaQuats) {
    const coreCheck: HumanoidBoneName[] = [
      'hips', 'spine', 'leftUpperArm', 'leftLowerArm', 'rightUpperArm', 'rightLowerArm',
      'leftUpperLeg', 'leftLowerLeg', 'rightUpperLeg', 'rightLowerLeg',
    ];
    for (const key of coreCheck) {
      const node = resolved.nodeMap.get(key);
      if (node && Math.abs(node.quaternion.w) < 0.995) {
        canUseDirectVrmaQuats = false;
        break;
      }
    }
    const rLA = restLandmarks.leftUpperArm;
    const rLE = restLandmarks.leftLowerArm;
    if (canUseDirectVrmaQuats && rLA && rLE) {
      const dx = rLE[0] - rLA[0];
      const dy = Math.abs(rLE[1] - rLA[1]);
      // 必须左臂沿 +X 水平展开（偏差 < 10°）才属于标准 T-Pose
      if (dx <= 1e-4 || dy / dx > 0.18) {
        canUseDirectVrmaQuats = false;
      }
    }
  }

  const fps = Math.max(15, Math.min(120, opts.targetFps || 30));
  const dt = 1 / fps;
  const duration = Math.max(dt, clip.duration || 0);
  const totalFrames = Math.max(1, Math.floor(duration * fps) + 1);

  const mixer = new THREE.AnimationMixer(gltf.scene);
  const action = mixer.clipAction(clip);
  action.play();

  const frames: LandmarkFrame[] = [];
  const directQuats: Record<HumanoidBoneName, number[]> = {} as Record<HumanoidBoneName, number[]>;
  const directHipsPos: number[] = [];
  if (canUseDirectVrmaQuats) {
    HUMANOID_BONES.forEach((b) => {
      directQuats[b] = [];
    });
  }

  for (let f = 0; f < totalFrames; f++) {
    const t = Math.min(duration, f * dt);
    mixer.setTime(t);
    gltf.scene.updateMatrixWorld(true);

    const lm: Record<string, [number, number, number]> = {};
    resolved.nodeMap.forEach((node, hName) => {
      node.getWorldPosition(wp);
      lm[hName] = round3(wp.x, wp.y, wp.z);
    });

    if (canUseDirectVrmaQuats) {
      const hipsNode = resolved.nodeMap.get('hips')!;
      directHipsPos.push(hipsNode.position.x, hipsNode.position.y, hipsNode.position.z);
      HUMANOID_BONES.forEach((b) => {
        const node = resolved.nodeMap.get(b);
        if (node) {
          const q = node.quaternion.clone().normalize();
          directQuats[b].push(q.x, q.y, q.z, q.w);
        } else {
          directQuats[b].push(0, 0, 0, 1);
        }
      });
    }

    // 采样表情权重（VRMA 表达节点 + Mesh MorphTargets）
    let expressions: Record<string, number> | undefined;
    if (opts.extractExpressions) {
      const expr: Record<string, number> = {};
      for (const { node, exprName } of resolved.expressionNodes) {
        const w = Math.max(0, Math.min(1, Number.isFinite(node.position.x) ? node.position.x : 0));
        if (w > 1e-4) expr[exprName] = Number(w.toFixed(4));
      }
      for (const { mesh, bindings } of morphMeshes) {
        const inf = mesh.morphTargetInfluences!;
        for (const { idx, key } of bindings) {
          const w = Math.max(0, Math.min(1, Number.isFinite(inf[idx]) ? inf[idx] : 0));
          if (w > 1e-4) {
            expr[key] = Number(Math.min(1, (expr[key] ?? 0) + w).toFixed(4));
          }
        }
      }
      if (Object.keys(expr).length > 0) expressions = expr;
    }

    frames.push({
      time: Number((f * dt).toFixed(3)),
      landmarks: lm,
      ...(expressions ? { expressions } : {}),
    });
  }

  mixer.stopAllAction();

  return {
    frames,
    restLandmarks,
    fps,
    ...(canUseDirectVrmaQuats
      ? { smplDirectRotations: { quats: directQuats, hipsPositions: directHipsPos } }
      : {}),
  };
}

/**
 * 辅助封装：直接从 GLB/VRMA File 清洗生成标准化 LandmarkData（供清洗器一键导出 VRMA / GLB / VMD）
 */
export async function buildCleanedLandmarkDataFromGlb(
  file: File,
  options?: Partial<GlbCleanOptions>
): Promise<LandmarkData> {
  const buf = await file.arrayBuffer();
  const parsed = await parseGlbToFrames(buf, options);
  const { normalizePointCloudFramesPublic } = await import('./pointCloudBaker');
  const normalized = normalizePointCloudFramesPublic(
    parsed.frames,
    parsed.restLandmarks,
    parsed.smplDirectRotations
  );
  const totalFrames = normalized.frames.length;
  const duration = totalFrames > 0 ? normalized.frames[totalFrames - 1].time : 0;
  return {
    fps: parsed.fps,
    totalFrames,
    duration,
    frames: normalized.frames,
    restLandmarks: normalized.restLandmarks,
    availableMorphs: [],
    ...(normalized.smplDirectRotations ? { smplDirectRotations: normalized.smplDirectRotations } : {}),
  } as LandmarkData;
}
