// src/utils/pointCloud/parsers/jsonParser.ts
import * as THREE from 'three';
import { HUMANOID_BONES, HumanoidBoneName } from '../../../types/boneMapping';
import { LandmarkFrame } from '../../../types/types';
import {
    axisAngleToQuat,
    KIT_21_MAPPING,
    mapExternalBoneName,
    roundVec3,
    SMPL_22_MAPPING,
    SMPL_JOINT_NAME_TO_HUMANOID,
} from '../boneMappings';
import type { ParsedMotionFrames } from '../types';

export function parseJsonPointCloud(text: string): ParsedMotionFrames {
  const json = JSON.parse(text);

  if (
    json &&
    Array.isArray(json.frames) &&
    json.frames.length > 0 &&
    json.frames[0]?.joints &&
    typeof json.frames[0].joints === 'object'
  ) {
    const fps = Number(json.fps) || 30;
    const rawFrames = json.frames as Array<{
      frame?: number;
      time?: number;
      root_translation?: number[];
      joints: Record<
        string,
        {
          world_pos?: number[];
          quat_xyzw?: number[];
          axis_angle?: number[];
        }
      >;
    }>;

    const quats: Record<HumanoidBoneName, number[]> = {} as any;
    HUMANOID_BONES.forEach((b) => (quats[b] = []));
    const hipsPositions: number[] = [];
    let hasDirectQuats = false;

    const frames: LandmarkFrame[] = rawFrames.map((fItem, fIdx) => {
      const lm: Record<string, [number, number, number]> = {};
      const frameQuatMap = new Map<HumanoidBoneName, THREE.Quaternion>();

      for (const [rawJointName, jData] of Object.entries(fItem.joints)) {
        if (!jData) continue;
        const stdKey =
          SMPL_JOINT_NAME_TO_HUMANOID[rawJointName] ||
          SMPL_JOINT_NAME_TO_HUMANOID[rawJointName.toLowerCase()] ||
          mapExternalBoneName(rawJointName);

        if (!stdKey) continue;

        if (Array.isArray(jData.world_pos) && jData.world_pos.length >= 3) {
          lm[stdKey] = roundVec3(
            Number(jData.world_pos[0]) || 0,
            Number(jData.world_pos[1]) || 0,
            Number(jData.world_pos[2]) || 0
          );
        }

        if (HUMANOID_BONES.includes(stdKey as HumanoidBoneName)) {
          const hKey = stdKey as HumanoidBoneName;
          if (Array.isArray(jData.quat_xyzw) && jData.quat_xyzw.length >= 4) {
            hasDirectQuats = true;
            frameQuatMap.set(
              hKey,
              new THREE.Quaternion(
                Number(jData.quat_xyzw[0]) || 0,
                Number(jData.quat_xyzw[1]) || 0,
                Number(jData.quat_xyzw[2]) || 0,
                Number(jData.quat_xyzw[3]) ?? 1
              ).normalize()
            );
          } else if (Array.isArray(jData.axis_angle) && jData.axis_angle.length >= 3) {
            hasDirectQuats = true;
            frameQuatMap.set(
              hKey,
              axisAngleToQuat(
                Number(jData.axis_angle[0]) || 0,
                Number(jData.axis_angle[1]) || 0,
                Number(jData.axis_angle[2]) || 0
              )
            );
          }
        }
      }

      const rootPos =
        (Array.isArray(fItem.root_translation) && fItem.root_translation.length >= 3
          ? fItem.root_translation
          : lm.hips) || [0, 0.92, 0];

      hipsPositions.push(Number(rootPos[0]) || 0, Number(rootPos[1]) || 0, Number(rootPos[2]) || 0);

      HUMANOID_BONES.forEach((b) => {
        const q = frameQuatMap.get(b) || new THREE.Quaternion(0, 0, 0, 1);
        quats[b].push(q.x, q.y, q.z, q.w);
      });

      const t = typeof fItem.time === 'number' ? fItem.time : Number((fIdx / fps).toFixed(4));
      return { time: t, landmarks: lm };
    });

    return {
      frames,
      fps,
      smplDirectRotations: hasDirectQuats ? { quats, hipsPositions } : undefined,
      hasIntrinsicBoneLengths: true,
    };
  }

  if (json && Array.isArray(json.frames) && json.frames[0]?.landmarks) {
    return {
      frames: json.frames,
      restLandmarks: json.restLandmarks,
      fps: Number(json.fps) || 30,
      hasIntrinsicBoneLengths: true,
    };
  }

  const seq = Array.isArray(json) ? json : Array.isArray(json?.joints) ? json.joints : null;
  if (seq && Array.isArray(seq[0]) && Array.isArray(seq[0][0])) {
    const fps = Number(json?.fps) || 20;
    const mapping = seq[0].length === 21 ? KIT_21_MAPPING : SMPL_22_MAPPING;
    const frames: LandmarkFrame[] = seq.map((framePts: number[][], fIdx: number) => {
      const lm: Record<string, [number, number, number]> = {};
      framePts.forEach((pt, jIdx) => {
        const key = mapping[jIdx];
        if (key && pt.length >= 3) lm[key] = roundVec3(pt[0], pt[1], pt[2]);
      });
      return { time: Number((fIdx / fps).toFixed(3)), landmarks: lm };
    });
    return { frames, fps, hasIntrinsicBoneLengths: true };
  }

  throw new Error('无法识别的 JSON 动作/点云结构');
}
