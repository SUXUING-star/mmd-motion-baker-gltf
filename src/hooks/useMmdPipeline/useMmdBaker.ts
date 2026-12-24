// src/hooks/useMmdPipeline/useMmdBaker.ts
import { MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { I18nTexts } from '../../i18n';
import { CameraAnimationData } from '../../solvers/cameraSolver';
import { LandmarkData, ModelMorphInfo } from '../../types/types';
import { bakePure3DLandmarks, BakerResult, loadPmxMeshOnly } from '../../utils/baker';
import { bakeCameraVmd } from '../../utils/cameraBaker';
import { extractTargetRestLandmarksFromMesh } from '../../utils/handSemanticFix';
import {
    bakePointCloudMotion,
    DEFAULT_SOURCE_RETARGET_OPTIONS,
    extractTargetPmxProfile,
    isVmdFilename,
    SourceRetargetOptions,
    SourceSkeletonProfile,
    TargetPmxProfile,
} from '../../utils/pointCloudBaker';
import {
    analyzeVmdExpressions,
    VmdExpressionTrackSummary,
} from '../../utils/vmdExpressionAnalyzer';

export type StatusType = 'ready' | 'analyzing' | 'ready_to_export' | 'exporting' | 'error';
export type BakeTargetType = 'motion' | 'camera' | 'cleaner';

export interface PreviewMeshRefState {
  mesh: THREE.SkinnedMesh | null;
  basePos: THREE.Vector3;
  hasClipAnimation: boolean;
}

export interface BakerThreeBridge {
  setMmdCamera: () => void;
  clearCurrentMesh: () => void;
  setupMmdAnimation: (mesh: any, animation?: any) => void;
  updateLandmarks: (mesh: any, landmarks: Record<string, [number, number, number]>) => void;
  updateAnimationClip?: (animation: THREE.AnimationClip) => void;
  setViewMode?: (mode: 'mmd' | 'camera') => void;
  setCameraPose?: (
    pos: THREE.Vector3 | [number, number, number],
    quat: THREE.Quaternion | [number, number, number, number],
    fov?: number
  ) => void;
}

interface UseMmdBakerParams {
  threeBridge: BakerThreeBridge;
  meshPreviewRef: MutableRefObject<PreviewMeshRefState>;
  files: {
    activePmxTarget: File | string;
    activeVmdTarget: File | File[] | string;
    vmdFile: File | null;
    customExtraFiles: File[];
    changeVersion: number;
    resetAllToDefault: () => void;
  };
  playback: {
    resetTimeline: () => void;
    initAndPlay: (data: LandmarkData) => void;
    initAndPlayCamera: (data: CameraAnimationData) => void;
  };
  defaultPmxPath: string;
  defaultVmdPath: string;
  t: I18nTexts;
}

export function useMmdBaker({
  threeBridge,
  meshPreviewRef,
  files,
  playback,
  defaultPmxPath,
  defaultVmdPath,
  t,
}: UseMmdBakerParams) {
  const rawLandmarkDataRef = useRef<LandmarkData | null>(null);
  const cameraDataRef = useRef<CameraAnimationData | null>(null);
  const rawAnimationClipRef = useRef<THREE.AnimationClip | null>(null);

  const [bakeTargetType, setBakeTargetTypeState] = useState<BakeTargetType>('motion');
  const [statusType, setStatusType] = useState<StatusType>('ready');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [availableMorphs, setAvailableMorphs] = useState<ModelMorphInfo[]>([]);
  const [vmdExpressionTracks, setVmdExpressionTracks] = useState<VmdExpressionTrackSummary[]>([]);
  const [progress, setProgress] = useState<number>(0);
  const [processing, setProcessing] = useState<boolean>(false);
  const [sessionVersion, setSessionVersion] = useState<number>(0);

  const [sourceRetargetOptions, setSourceRetargetOptionsState] = useState<SourceRetargetOptions>(
    DEFAULT_SOURCE_RETARGET_OPTIONS
  );
  const [sourceProfile, setSourceProfile] = useState<SourceSkeletonProfile | null>(null);
  const [targetPmxProfile, setTargetPmxProfile] = useState<TargetPmxProfile | null>(null);

  const targetRestLandmarksRef = useRef<Record<string, [number, number, number]> | null>(null);
  const [isVmdMode, setIsVmdMode] = useState<boolean>(true);

  const updateSourceRetargetOptions = useCallback((patch: Partial<SourceRetargetOptions>) => {
    setSourceRetargetOptionsState((prev) => ({ ...prev, ...patch }));
  }, []);

  const prevFilesChangeRef = useRef(files.changeVersion);
  useEffect(() => {
    if (files.changeVersion !== prevFilesChangeRef.current) {
      prevFilesChangeRef.current = files.changeVersion;
      setStatusType('ready');
    }
  }, [files.changeVersion]);

  const clearBakeData = useCallback(() => {
    rawLandmarkDataRef.current = null;
    rawAnimationClipRef.current = null;
    cameraDataRef.current = null;
    meshPreviewRef.current.mesh = null;
    meshPreviewRef.current.hasClipAnimation = false;
    targetRestLandmarksRef.current = null;
    setAvailableMorphs([]);
    setVmdExpressionTracks([]);
    setSourceProfile(null);
    setTargetPmxProfile(null);
    setProgress(0);
  }, [meshPreviewRef]);

  const bakeMotionRaw = useCallback(
    async (
      pmxTarget: File | string,
      motionTarget: File | File[] | string,
      extraFiles: File[]
    ): Promise<Pick<BakerResult, 'landmarkData' | 'mesh'> & { animation?: THREE.AnimationClip }> => {
      try {
        setProcessing(true);
        clearBakeData();
        threeBridge.setMmdCamera();
        threeBridge.clearCurrentMesh();

        const vmdFlag = isVmdFilename(motionTarget);
        const result = vmdFlag
          ? await bakePure3DLandmarks(
              pmxTarget,
              motionTarget,
              (mesh, landmarks, prog) => {
                setProgress(prog);
                threeBridge.updateLandmarks(mesh, landmarks);
              },
              extraFiles
            )
          : await bakePointCloudMotion(
              pmxTarget,
              motionTarget,
              (mesh, landmarks, prog) => {
                setProgress(prog);
                threeBridge.updateLandmarks(mesh, landmarks);
              },
              extraFiles,
              sourceRetargetOptions
            );

        setIsVmdMode(vmdFlag);
        targetRestLandmarksRef.current = extractTargetRestLandmarksFromMesh(result.mesh);
        setTargetPmxProfile(
          (!vmdFlag && (result.landmarkData as any).targetPmxProfile) ||
            extractTargetPmxProfile(result.mesh)
        );
        setSourceProfile(!vmdFlag ? ((result.landmarkData as any).sourceProfile ?? null) : null);

        rawLandmarkDataRef.current = result.landmarkData;
        rawAnimationClipRef.current = result.animation ?? null;
        setAvailableMorphs(result.landmarkData.availableMorphs || []);
        setVmdExpressionTracks(analyzeVmdExpressions(result.landmarkData));
        threeBridge.setupMmdAnimation(result.mesh, result.animation);

        meshPreviewRef.current.mesh = result.mesh;
        meshPreviewRef.current.basePos.copy(result.mesh.position);
        meshPreviewRef.current.hasClipAnimation = Boolean(result.animation);

        return result;
      } finally {
        setProcessing(false);
      }
    },
    [threeBridge, clearBakeData, meshPreviewRef, sourceRetargetOptions]
  );

  const bakeCameraRaw = useCallback(
    async (
      pmxTarget: File | string,
      vmdTarget: File | string,
      extraFiles: File[]
    ): Promise<CameraAnimationData> => {
      try {
        setProcessing(true);
        clearBakeData();
        threeBridge.clearCurrentMesh();

        const mesh = await loadPmxMeshOnly(pmxTarget, extraFiles);
        threeBridge.setupMmdAnimation(mesh);

        const result = await bakeCameraVmd(vmdTarget, (cam, prog) => {
          setProgress(prog);
          threeBridge.setCameraPose?.(cam.position, cam.quaternion, cam.fov);
        });

        cameraDataRef.current = result;
        return result;
      } finally {
        setProcessing(false);
      }
    },
    [threeBridge, clearBakeData]
  );

  const { resetTimeline, initAndPlay, initAndPlayCamera } = playback;

  const setBakeTargetType = useCallback(
    (nextType: BakeTargetType) => {
      if (nextType === bakeTargetType) return;
      resetTimeline();
      clearBakeData();
      threeBridge.clearCurrentMesh();

      if (nextType === 'motion' || nextType === 'cleaner') {
        threeBridge.setMmdCamera();
      } else {
        threeBridge.setViewMode?.('camera');
      }

      setStatusType('ready');
      setErrorMessage('');
      setSessionVersion((v) => v + 1);
      setBakeTargetTypeState(nextType);
    },
    [bakeTargetType, resetTimeline, clearBakeData, threeBridge]
  );

  const runBakeMotion = useCallback(
    async (pmxTarget: File | string, vmdTarget: File | File[] | string, extraFiles: File[]) => {
      try {
        resetTimeline();
        setSessionVersion((v) => v + 1);
        setStatusType('analyzing');

        const { landmarkData } = await bakeMotionRaw(pmxTarget, vmdTarget, extraFiles);
        setStatusType('ready_to_export');
        initAndPlay(landmarkData);
      } catch (err: unknown) {
        console.error(err);
        setStatusType('error');
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
    },
    [resetTimeline, bakeMotionRaw, initAndPlay]
  );

  const runBakeCamera = useCallback(
    async (vmdTarget: File | string) => {
      try {
        resetTimeline();
        setSessionVersion((v) => v + 1);
        setStatusType('analyzing');
        threeBridge.setViewMode?.('camera');

        const result = await bakeCameraRaw(
          files.activePmxTarget,
          vmdTarget,
          files.customExtraFiles
        );
        setStatusType('ready_to_export');
        initAndPlayCamera(result);
      } catch (err: unknown) {
        console.error(err);
        setStatusType('error');
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
    },
    [resetTimeline, threeBridge, bakeCameraRaw, files.activePmxTarget, files.customExtraFiles, initAndPlayCamera]
  );

  const startBake = useCallback(async () => {
    if (bakeTargetType === 'cleaner') return;
    if (bakeTargetType === 'motion') {
      await runBakeMotion(
        files.activePmxTarget,
        files.activeVmdTarget,
        files.customExtraFiles
      );
    } else {
      if (!files.vmdFile) {
        alert(t.cameraBakeAlert);
        return;
      }
      await runBakeCamera(files.vmdFile);
    }
  }, [bakeTargetType, runBakeMotion, runBakeCamera, files.activePmxTarget, files.activeVmdTarget, files.vmdFile, files.customExtraFiles, t]);

  const loadDefaultDemo = useCallback(async () => {
    if (bakeTargetType === 'cleaner') return;
    files.resetAllToDefault();
    if (bakeTargetType === 'motion') {
      await runBakeMotion(defaultPmxPath, defaultVmdPath, []);
    } else {
      alert(t.cameraDemoAlert);
    }
  }, [files, bakeTargetType, runBakeMotion, defaultPmxPath, defaultVmdPath, t]);

  const getFrameVmdExpressions = useCallback((frame: number): Record<string, number> => {
    return rawLandmarkDataRef.current?.frames[frame]?.expressions || {};
  }, []);

  const status = useMemo(() => {
    switch (statusType) {
      case 'ready':
        return t.statusReady;
      case 'analyzing':
        return bakeTargetType === 'motion' ? t.statusAnalyzing : t.bakingCameraProgress(progress);
      case 'ready_to_export':
        return t.statusReadyToExport;
      case 'exporting':
        return t.statusSolvingHumanoid;
      case 'error':
        return t.statusError(errorMessage);
    }
  }, [t, statusType, bakeTargetType, progress, errorMessage]);

  return {
    rawLandmarkDataRef,
    cameraDataRef,
    rawAnimationClipRef,
    bakeTargetType,
    setBakeTargetType,
    status,
    statusType,
    progress,
    processing,
    availableMorphs,
    vmdExpressionTracks,
    getFrameVmdExpressions,
    startBake,
    loadDefaultDemo,
    sessionVersion,
    targetRestLandmarksRef,
    isVmdMode,
    sourceRetargetOptions,
    updateSourceRetargetOptions,
    sourceProfile,
    targetPmxProfile,
  };
}
