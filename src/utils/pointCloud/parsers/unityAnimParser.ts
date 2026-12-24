// src/utils/pointCloud/parsers/unityAnimParser.ts
import * as THREE from 'three';
import { LandmarkFrame } from '../../../types/types';
import { mapExternalBoneName, roundVec3, STANDARD_BODY_BONES } from '../boneMappings';
import { buildScaledSourceHierarchy, resolveTargetSourceHeightMeters } from '../skeletonRetargeter';
import type { ParsedMotionFrames, SourceRetargetOptions } from '../types';

interface UnityKeyframe {
  time: number;
  values: Record<string, number>;
}

interface UnityCurve {
  kind: 'pos' | 'rot' | 'euler' | 'float';
  path: string;
  attribute: string;
  keyframes: UnityKeyframe[];
}

function parseBracedNumbers(str: string): Record<string, number> {
  const res: Record<string, number> = {};
  const inner = str.replace(/[{}]/g, '');
  inner.split(',').forEach((part) => {
    const [k, v] = part.split(':').map((s) => s.trim());
    if (k && v !== undefined && !isNaN(Number(v))) {
      res[k] = Number(v);
    }
  });
  return res;
}

function sampleUnityCurve(kfs: UnityKeyframe[], t: number, keys: string[]): number[] {
  if (kfs.length === 0) return keys.map(() => 0);
  if (t <= kfs[0].time) return keys.map((k) => kfs[0].values[k] ?? 0);
  if (t >= kfs[kfs.length - 1].time) return keys.map((k) => kfs[kfs.length - 1].values[k] ?? 0);

  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    if (t >= a.time && t <= b.time) {
      const span = b.time - a.time;
      const alpha = span > 1e-6 ? (t - a.time) / span : 0;
      return keys.map((k) => {
        const va = a.values[k] ?? 0;
        const vb = b.values[k] ?? 0;
        return va + (vb - va) * alpha;
      });
    }
  }
  return keys.map((k) => kfs[0].values[k] ?? 0);
}

export function parseUnityAnimYaml(
  text: string,
  options?: Partial<SourceRetargetOptions>
): ParsedMotionFrames {
  if (!text.includes('AnimationClip:') && !text.includes('m_RotationCurves:') && !text.includes('m_FloatCurves:')) {
    throw new Error('仅支持文本格式的 Unity .anim (YAML)；如为二进制请在 Unity Editor 开启 Force Text 重新导出');
  }

  const lines = text.split(/\r?\n/);
  const curves: UnityCurve[] = [];
  let section: UnityCurve['kind'] | null = null;
  let currentCurve: UnityCurve | null = null;
  let currentKf: UnityKeyframe | null = null;
  let maxTime = 0;

  const flushKf = () => {
    if (currentCurve && currentKf) {
      currentCurve.keyframes.push(currentKf);
      if (currentKf.time > maxTime) maxTime = currentKf.time;
      currentKf = null;
    }
  };
  const flushCurve = () => {
    flushKf();
    if (currentCurve && currentCurve.keyframes.length > 0) {
      curves.push(currentCurve);
    }
    currentCurve = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith('m_RotationCurves:')) {
      flushCurve();
      section = 'rot';
    } else if (line.startsWith('m_PositionCurves:')) {
      flushCurve();
      section = 'pos';
    } else if (line.startsWith('m_EulerCurves:')) {
      flushCurve();
      section = 'euler';
    } else if (line.startsWith('m_FloatCurves:')) {
      flushCurve();
      section = 'float';
    } else if (/^m_[A-Za-z]+:/.test(line) && !line.startsWith('m_Curve:') && !line.startsWith('m_PreInfinity') && !line.startsWith('m_PostInfinity')) {
      if (line.startsWith('m_ClipBindingConstant:') || line.startsWith('m_Events:')) {
        flushCurve();
        section = null;
      }
    }

    if (!section) continue;

    if (line.startsWith('- curve:')) {
      flushCurve();
      currentCurve = { kind: section, path: '', attribute: '', keyframes: [] };
      continue;
    }
    if (!currentCurve) continue;

    if (line.startsWith('time:')) {
      flushKf();
      currentKf = { time: Number(line.slice(5).trim()) || 0, values: {} };
    } else if (line.startsWith('value:') && currentKf) {
      const valStr = line.slice(6).trim();
      if (valStr.startsWith('{')) {
        currentKf.values = parseBracedNumbers(valStr);
      } else {
        currentKf.values = { v: Number(valStr) || 0 };
      }
    } else if (line.startsWith('path:')) {
      currentCurve.path = line.slice(5).trim();
    } else if (line.startsWith('attribute:')) {
      currentCurve.attribute = line.slice(10).trim();
    }
  }
  flushCurve();

  const fps = 30;
  const dt = 1 / fps;
  const totalFrames = Math.max(1, Math.floor(maxTime * fps) + 1);

  const sourceHeightM = resolveTargetSourceHeightMeters(options, 1.72);
  const canonicalBones = buildScaledSourceHierarchy(sourceHeightM, 0.72);

  const isHumanoidMuscle = curves.some(
    (c) => c.kind === 'float' && (c.attribute.startsWith('RootT.') || c.attribute.includes('Front-Back'))
  );

  if (isHumanoidMuscle) {
    const attrMap = new Map<string, UnityKeyframe[]>();
    curves.forEach((c) => {
      if (c.kind === 'float' && c.attribute) attrMap.set(c.attribute, c.keyframes);
    });
    const evalAttr = (name: string, t: number) => {
      const kfs = attrMap.get(name);
      return kfs ? sampleUnityCurve(kfs, t, ['v'])[0] : 0;
    };

    const restQuats = new Map<string, THREE.Quaternion>();
    Object.entries(canonicalBones).forEach(([k, b]) => restQuats.set(k, b.quaternion.clone()));
    const deg = THREE.MathUtils.degToRad;
    const frames: LandmarkFrame[] = [];
    const wp = new THREE.Vector3();

    for (let f = 0; f < totalFrames; f++) {
      const t = f * dt;
      Object.entries(canonicalBones).forEach(([k, b]) => b.quaternion.copy(restQuats.get(k)!));

      const rx = evalAttr('RootT.x', t);
      const ry = evalAttr('RootT.y', t) || (sourceHeightM * 0.54);
      const rz = evalAttr('RootT.z', t);
      canonicalBones.hips.position.set(-rx, ry, rz);

      const qx = evalAttr('RootQ.x', t);
      const qy = evalAttr('RootQ.y', t);
      const qz = evalAttr('RootQ.z', t);
      const qw = evalAttr('RootQ.w', t) || 1;
      canonicalBones.hips.quaternion.set(-qx, qy, -qz, qw).normalize();

      canonicalBones.spine.rotation.set(deg(evalAttr('Spine Front-Back', t) * 40), deg(-evalAttr('Spine Twist Left-Right', t) * 40), deg(-evalAttr('Spine Left-Right', t) * 40));
      canonicalBones.chest.rotation.set(deg(evalAttr('Chest Front-Back', t) * 40), deg(-evalAttr('Chest Twist Left-Right', t) * 40), deg(-evalAttr('Chest Left-Right', t) * 40));
      canonicalBones.upperChest.rotation.set(deg(evalAttr('UpperChest Front-Back', t) * 25), deg(-evalAttr('UpperChest Twist Left-Right', t) * 25), deg(-evalAttr('UpperChest Left-Right', t) * 25));
      canonicalBones.neck.rotation.set(deg(evalAttr('Neck Nod Down-Up', t) * 35), deg(-evalAttr('Neck Turn Left-Right', t) * 35), deg(-evalAttr('Neck Tilt Left-Right', t) * 35));
      canonicalBones.head.rotation.set(deg(evalAttr('Head Nod Down-Up', t) * 35), deg(-evalAttr('Head Turn Left-Right', t) * 35), deg(-evalAttr('Head Tilt Left-Right', t) * 35));

      canonicalBones.leftUpperLeg.rotation.set(deg(-evalAttr('Left Upper Leg Front-Back', t) * 75), deg(evalAttr('Left Upper Leg Twist In-Out', t) * 45), deg(evalAttr('Left Upper Leg In-Out', t) * 45));
      canonicalBones.leftLowerLeg.rotation.set(deg((1 - evalAttr('Left Leg Stretch', t)) * 65), 0, 0);
      canonicalBones.leftFoot.rotation.set(deg(-evalAttr('Left Foot Up-Down', t) * 45), 0, deg(evalAttr('Left Foot Twist In-Out', t) * 30));

      canonicalBones.rightUpperLeg.rotation.set(deg(-evalAttr('Right Upper Leg Front-Back', t) * 75), deg(-evalAttr('Right Upper Leg Twist In-Out', t) * 45), deg(-evalAttr('Right Upper Leg In-Out', t) * 45));
      canonicalBones.rightLowerLeg.rotation.set(deg((1 - evalAttr('Right Leg Stretch', t)) * 65), 0, 0);
      canonicalBones.rightFoot.rotation.set(deg(-evalAttr('Right Foot Up-Down', t) * 45), 0, deg(-evalAttr('Right Foot Twist In-Out', t) * 30));

      canonicalBones.leftUpperArm.rotation.set(deg(evalAttr('Left Arm Front-Back', t) * 85), deg(-evalAttr('Left Arm Twist In-Out', t) * 60), deg(evalAttr('Left Arm Down-Up', t) * 85));
      canonicalBones.leftLowerArm.rotation.set(0, deg(-(1 - evalAttr('Left Forearm Stretch', t)) * 75), 0);
      canonicalBones.rightUpperArm.rotation.set(deg(evalAttr('Right Arm Front-Back', t) * 85), deg(evalAttr('Right Arm Twist In-Out', t) * 60), deg(-evalAttr('Right Arm Down-Up', t) * 85));
      canonicalBones.rightLowerArm.rotation.set(0, deg((1 - evalAttr('Right Forearm Stretch', t)) * 75), 0);

      canonicalBones.hips.updateMatrixWorld(true);
      const lm: Record<string, [number, number, number]> = {};
      STANDARD_BODY_BONES.forEach((bName) => {
        canonicalBones[bName].getWorldPosition(wp);
        lm[bName] = roundVec3(wp.x, wp.y, wp.z);
      });
      frames.push({ time: Number(t.toFixed(3)), landmarks: lm });
    }

    return { frames, fps, hasIntrinsicBoneLengths: false };
  }

  const pathSet = new Set<string>();
  curves.forEach((c) => { if (c.path) pathSet.add(c.path); });

  canonicalBones.hips.updateMatrixWorld(true);
  const nodeMap = new Map<string, THREE.Object3D>();
  const stdMap = new Map<string, string>();
  const rootGroup = new THREE.Group();

  const ensureNode = (path: string): THREE.Object3D => {
    if (nodeMap.has(path)) return nodeMap.get(path)!;
    const parts = path.split('/');
    const segName = parts[parts.length - 1];
    const obj = new THREE.Object3D();
    obj.name = segName;

    const stdKey = mapExternalBoneName(segName);
    if (stdKey && stdKey in canonicalBones) {
      stdMap.set(path, stdKey);
      obj.position.copy((canonicalBones as any)[stdKey].position);
    }

    if (parts.length > 1) {
      const parent = ensureNode(parts.slice(0, -1).join('/'));
      parent.add(obj);
    } else {
      rootGroup.add(obj);
    }
    nodeMap.set(path, obj);
    return obj;
  };

  pathSet.forEach((p) => ensureNode(p));

  const curvesByPath = new Map<string, UnityCurve[]>();
  curves.forEach((c) => {
    if (!c.path) return;
    if (!curvesByPath.has(c.path)) curvesByPath.set(c.path, []);
    curvesByPath.get(c.path)!.push(c);
  });

  const frames: LandmarkFrame[] = [];
  const wp = new THREE.Vector3();
  const deg = THREE.MathUtils.degToRad;

  for (let f = 0; f < totalFrames; f++) {
    const t = f * dt;
    curvesByPath.forEach((pCurves, path) => {
      const node = nodeMap.get(path)!;
      for (const c of pCurves) {
        if (c.kind === 'pos') {
          const [x, y, z] = sampleUnityCurve(c.keyframes, t, ['x', 'y', 'z']);
          node.position.set(-x, y, z);
        } else if (c.kind === 'rot') {
          const [x, y, z, w] = sampleUnityCurve(c.keyframes, t, ['x', 'y', 'z', 'w']);
          node.quaternion.set(-x, y, -z, w).normalize();
        } else if (c.kind === 'euler') {
          const [x, y, z] = sampleUnityCurve(c.keyframes, t, ['x', 'y', 'z']);
          node.rotation.set(deg(x), deg(-y), deg(-z), 'YXZ');
        }
      }
    });

    rootGroup.updateMatrixWorld(true);
    const lm: Record<string, [number, number, number]> = {};
    stdMap.forEach((stdKey, path) => {
      nodeMap.get(path)!.getWorldPosition(wp);
      lm[stdKey] = roundVec3(wp.x, wp.y, wp.z);
    });
    frames.push({ time: Number(t.toFixed(3)), landmarks: lm });
  }

  return { frames, fps, hasIntrinsicBoneLengths: false };
}
