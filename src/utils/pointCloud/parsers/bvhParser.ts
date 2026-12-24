// src/utils/pointCloud/parsers/bvhParser.ts
import * as THREE from 'three';
import { BVHLoader } from 'three/examples/jsm/loaders/BVHLoader.js';
import { LandmarkFrame } from '../../../types/types';
import { mapExternalBoneName, roundVec3 } from '../boneMappings';
import type { ParsedMotionFrames } from '../types';

export function parseBvhToFrames(text: string): ParsedMotionFrames {
  const loader = new BVHLoader();
  const { skeleton, clip } = loader.parse(text);
  if (!skeleton.bones.length || clip.duration <= 0) {
    throw new Error('BVH 文件解析失败：未发现有效骨骼或运动帧');
  }

  const ftMatch = text.match(/Frame Time:\s*([0-9.eE+-]+)/i);
  const rawFrameTime = ftMatch ? Number(ftMatch[1]) : 1 / 30;
  const rawFps = rawFrameTime > 0 ? Math.round(1 / rawFrameTime) : 30;
  const fps = rawFps > 60 ? 30 : Math.max(10, rawFps);
  const dt = 1 / fps;
  const totalFrames = Math.max(1, Math.floor(clip.duration * fps) + 1);

  const rootBone = skeleton.bones[0];
  const mappedBones: Array<{ bone: THREE.Bone; stdKey: string }> = [];
  const usedKeys = new Set<string>();

  for (const b of skeleton.bones) {
    const stdKey = mapExternalBoneName(b.name);
    if (stdKey && !usedKeys.has(stdKey)) {
      usedKeys.add(stdKey);
      mappedBones.push({ bone: b, stdKey });
    }
  }

  const worldPos = new THREE.Vector3();
  const sampleCurrentSkeleton = (): Record<string, [number, number, number]> => {
    rootBone.updateMatrixWorld(true);
    const lm: Record<string, [number, number, number]> = {};
    for (const { bone, stdKey } of mappedBones) {
      bone.getWorldPosition(worldPos);
      lm[stdKey] = roundVec3(worldPos.x, worldPos.y, worldPos.z);
    }
    return lm;
  };

  const restLandmarks = sampleCurrentSkeleton();
  const mixer = new THREE.AnimationMixer(rootBone);
  const action = mixer.clipAction(clip);
  action.play();

  const frames: LandmarkFrame[] = [];
  for (let f = 0; f < totalFrames; f++) {
    mixer.setTime(Math.min(clip.duration, f * dt));
    frames.push({
      time: Number((f * dt).toFixed(3)),
      landmarks: sampleCurrentSkeleton(),
    });
  }

  mixer.stopAllAction();
  return { frames, restLandmarks, fps, hasIntrinsicBoneLengths: true };
}
