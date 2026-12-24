// src/utils/pointCloud/index.ts
import { BakerRenderCallback, loadPmxMeshOnly } from '../baker';
import { parseGlbToFrames } from '../glbLoader';
import { parseBvhToFrames } from './parsers/bvhParser';
import { parseFbxToFrames } from './parsers/fbxParser';
import { parseJsonPointCloud } from './parsers/jsonParser';
import { parseNpyToFrames } from './parsers/npyParser';
import { parseUnityAnimYaml } from './parsers/unityAnimParser';
import { extractTargetPmxProfile, normalizePointCloudFrames } from './skeletonRetargeter';
import type {
    LandmarkDataWithSmpl,
    ParsedMotionFrames,
    PointCloudBakerResult,
    SourceRetargetOptions,
} from './types';

export * from './boneMappings';
export * from './skeletonRetargeter';
export * from './types';

export function normalizePointCloudFramesPublic(
  rawFrames: ParsedMotionFrames['frames'],
  rawRest?: Record<string, [number, number, number]>,
  smplDirect?: ParsedMotionFrames['smplDirectRotations'],
  options?: Partial<SourceRetargetOptions>
) {
  return normalizePointCloudFrames(rawFrames, rawRest, smplDirect, options);
}

export function isVmdFilename(input: File | File[] | string): boolean {
  if (Array.isArray(input)) {
    return input.length > 0 && input.every((f) => f.name.toLowerCase().endsWith('.vmd'));
  }
  const name = typeof input === 'string' ? input : input.name;
  return name.toLowerCase().endsWith('.vmd');
}

async function readInputBuffer(targetFile: File | string): Promise<ArrayBuffer> {
  return typeof targetFile === 'string'
    ? await (await fetch(targetFile)).arrayBuffer()
    : await targetFile.arrayBuffer();
}

async function readInputText(targetFile: File | string): Promise<string> {
  return typeof targetFile === 'string'
    ? await (await fetch(targetFile)).text()
    : await targetFile.text();
}

export async function bakePointCloudMotion(
  pmxInput: File | string,
  motionInput: File | File[] | string,
  onFrameRender?: BakerRenderCallback,
  extraFiles?: File[],
  retargetOptions?: Partial<SourceRetargetOptions>
): Promise<PointCloudBakerResult> {
  const targetFile = Array.isArray(motionInput) ? motionInput[0] : motionInput;
  if (!targetFile) {
    throw new Error('未提供有效的动作文件');
  }

  const filename = (typeof targetFile === 'string' ? targetFile : targetFile.name).toLowerCase();

  // 先加载 Target PMX 并测算目标纸片人骨架真实尺度，供源动作重定向/比例校准使用
  const mesh = await loadPmxMeshOnly(pmxInput, extraFiles);
  const targetPmxProfile = extractTargetPmxProfile(mesh);

  let parsed: ParsedMotionFrames;

  if (filename.endsWith('.fbx')) {
    parsed = await parseFbxToFrames(await readInputBuffer(targetFile));
  } else if (filename.endsWith('.npy')) {
    parsed = parseNpyToFrames(await readInputBuffer(targetFile), retargetOptions);
  } else if (filename.endsWith('.bvh')) {
    parsed = parseBvhToFrames(await readInputText(targetFile));
  } else if (filename.endsWith('.anim')) {
    parsed = parseUnityAnimYaml(await readInputText(targetFile), retargetOptions);
  } else if (filename.endsWith('.json')) {
    parsed = parseJsonPointCloud(await readInputText(targetFile));
  } else if (filename.endsWith('.glb') || filename.endsWith('.gltf') || filename.endsWith('.vrma')) {
    const glbParsed = await parseGlbToFrames(await readInputBuffer(targetFile));
    parsed = { ...glbParsed, hasIntrinsicBoneLengths: true };
  } else {
    throw new Error(`不支持的动作文件格式: ${filename}`);
  }

  const normalized = normalizePointCloudFrames(
    parsed.frames,
    parsed.restLandmarks,
    parsed.smplDirectRotations,
    retargetOptions,
    targetPmxProfile,
    parsed.hasIntrinsicBoneLengths ?? true
  );

  if (onFrameRender) {
    const step = Math.max(1, Math.floor(normalized.frames.length / 40));
    for (let i = 0; i < normalized.frames.length; i += step) {
      onFrameRender(
        mesh,
        normalized.frames[i].landmarks,
        Math.round((i / normalized.frames.length) * 100)
      );
      await new Promise((r) => setTimeout(r, 12));
    }
    onFrameRender(mesh, normalized.frames[normalized.frames.length - 1].landmarks, 100);
  }

  const totalFrames = normalized.frames.length;
  const duration = totalFrames > 0 ? normalized.frames[totalFrames - 1].time : 0;

  const landmarkData: LandmarkDataWithSmpl = {
    fps: parsed.fps,
    totalFrames,
    duration,
    frames: normalized.frames,
    restLandmarks: normalized.restLandmarks,
    availableMorphs: [],
    sourceProfile: normalized.sourceProfile,
    targetPmxProfile,
    ...(normalized.smplDirectRotations
      ? { smplDirectRotations: normalized.smplDirectRotations }
      : {}),
  };

  return {
    landmarkData,
    mesh,
    animation: undefined,
  };
}
