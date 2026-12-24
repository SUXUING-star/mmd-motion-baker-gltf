// src/utils/pointCloud/parsers/fbxParser.ts
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { LandmarkFrame } from '../../../types/types';
import { mapExternalBoneName, roundVec3 } from '../boneMappings';
import type { ParsedMotionFrames } from '../types';

export async function parseFbxToFrames(buffer: ArrayBuffer): Promise<ParsedMotionFrames> {
  const loader = new FBXLoader();
  const fbx = loader.parse(buffer, '');

  let clip: THREE.AnimationClip | undefined;
  if (fbx.animations && fbx.animations.length > 0) {
    clip = fbx.animations[0];
  } else {
    fbx.traverse((obj: any) => {
      if (!clip && obj.animations && obj.animations.length > 0) {
        clip = obj.animations[0];
      }
    });
  }

  if (!clip || clip.duration <= 0) {
    throw new Error('该 FBX 文件中未检测到有效的动画轨道 (Animation Track)');
  }

  const allBones: THREE.Bone[] = [];
  fbx.traverse((obj: THREE.Object3D) => {
    if ((obj as THREE.Bone).isBone) {
      allBones.push(obj as THREE.Bone);
    }
  });

  if (allBones.length === 0) {
    fbx.traverse((obj: THREE.Object3D) => {
      if (obj.children.length > 0 || obj.name) {
        allBones.push(obj as any);
      }
    });
  }

  const mappedBones: Array<{ bone: THREE.Bone; stdKey: string }> = [];
  const usedKeys = new Set<string>();

  for (const b of allBones) {
    const stdKey = mapExternalBoneName(b.name);
    if (stdKey && !usedKeys.has(stdKey)) {
      usedKeys.add(stdKey);
      mappedBones.push({ bone: b, stdKey });
    }
  }

  if (!usedKeys.has('hips') && !usedKeys.has('spine')) {
    throw new Error('FBX 中未能成功匹配到标准人体骨骼（未找到 Hips/Spine 节点）');
  }

  const fps = 30;
  const dt = 1 / fps;
  const totalFrames = Math.max(1, Math.floor(clip.duration * fps) + 1);

  const worldPos = new THREE.Vector3();
  const sampleSkeleton = (): Record<string, [number, number, number]> => {
    fbx.updateMatrixWorld(true);
    const lm: Record<string, [number, number, number]> = {};
    for (const { bone, stdKey } of mappedBones) {
      bone.getWorldPosition(worldPos);
      lm[stdKey] = roundVec3(worldPos.x, worldPos.y, worldPos.z);
    }
    return lm;
  };

  const restLandmarks = sampleSkeleton();

  const mixer = new THREE.AnimationMixer(fbx);
  const action = mixer.clipAction(clip);
  action.play();

  const frames: LandmarkFrame[] = [];
  for (let f = 0; f < totalFrames; f++) {
    mixer.setTime(Math.min(clip.duration, f * dt));
    frames.push({
      time: Number((f * dt).toFixed(3)),
      landmarks: sampleSkeleton(),
    });
  }

  mixer.stopAllAction();
  return { frames, restLandmarks, fps, hasIntrinsicBoneLengths: true };
}
