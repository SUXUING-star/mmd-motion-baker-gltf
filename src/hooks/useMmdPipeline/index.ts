// src/hooks/useMmdPipeline/index.ts
import { useCallback, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { I18N, Lang } from '../../i18n';
import { ModelMorphInfo } from '../../types/types';
import { ExpressionTrack } from '../../utils/expressionTrackEvaluator';
import { VrmaMetaOptions } from '../../utils/motionExporter';
import { smoothAnimationClip } from '../../utils/motionSmoother';
import type {
  SourceRetargetOptions,
  SourceSkeletonProfile,
  TargetPmxProfile,
} from '../../utils/pointCloudBaker';
import { VmdExportOptions } from '../../utils/vmdEncoder';
import { analyzeVmdExpressions, VmdExpressionTrackSummary } from '../../utils/vmdExpressionAnalyzer';
import { HandSemanticFixController, useHandSemanticFix } from './useHandSemanticFix';
import { LoopController, useLoopController } from './useLoopController';
import {
  BakerThreeBridge,
  BakeTargetType,
  PreviewMeshRefState,
  StatusType,
  useMmdBaker,
} from './useMmdBaker';
import { useMmdFiles } from './useMmdFiles';
import { useMotionExporter } from './useMotionExporter';
import { MotionSmoothController, useMotionSmoothing } from './useMotionSmoothing';
import { RootPostProcessController, useRootPostProcess } from './useRootPostProcess';
import {
  TimelineController,
  TimelineThreeBridge,
  useTimelinePlayback,
} from './useTimelinePlayback';

export type {
  BakeTargetType, HandSemanticFixController, LoopController,
  MotionSmoothController,
  RootPostProcessController,
  StatusType,
  TimelineController
};

export interface MmdPipeline {
  bakeTargetType: BakeTargetType;
  setBakeTargetType: (type: BakeTargetType) => void;
  status: string;
  statusType: StatusType;
  progress: number;
  processing: boolean;
  exportingType: string | null;
  customPmxFile: File | null;
  vmdFile: File | null;
  vmdEntries: ReturnType<typeof useMmdFiles>['vmdEntries'];
  skippedCameraNames: string[];
  activePmxTarget: File | string;
  activeVmdTarget: File | File[] | string;
  availableMorphs: ModelMorphInfo[];
  selectPmx: (file: File | null, extraFiles?: File[]) => void;
  selectVmd: (file: File) => void;
  selectMotionFiles: ReturnType<typeof useMmdFiles>['selectMotionFiles'];
  removeVmdEntry: (index: number) => void;
  clearVmdFiles: () => void;
  resetPmx: () => void;
  timeline: TimelineController;
  handSemanticFix: HandSemanticFixController;
  loop: LoopController;
  rootPostProcess: RootPostProcessController;
  motionSmooth: MotionSmoothController;
  startBake: () => Promise<void>;
  loadDefaultDemo: () => Promise<void>;
  downloadVrma: (metaOptions?: VrmaMetaOptions) => Promise<void>;
  downloadGlb: () => Promise<void>;
  downloadVmd: (vmdOptions?: VmdExportOptions) => Promise<void>;
  downloadCameraVrma: (metaOptions?: VrmaMetaOptions) => Promise<void>;
  downloadCameraGlb: () => Promise<void>;
  downloadCameraVmd: () => Promise<void>;
  downloadBoth: (metaOptions?: VrmaMetaOptions, vmdOptions?: VmdExportOptions) => Promise<void>;
  sendCleanedFileToBaker: (file: File) => Promise<void>;
  vmdExpressionTracks: VmdExpressionTrackSummary[];
  getFrameVmdExpressions: (frame: number) => Record<string, number>;
  sourceRetargetOptions: SourceRetargetOptions;
  updateSourceRetargetOptions: (patch: Partial<SourceRetargetOptions>) => void;
  sourceProfile: SourceSkeletonProfile | null;
  targetPmxProfile: TargetPmxProfile | null;
}

export function useMmdPipeline(
  threeBridge: BakerThreeBridge & TimelineThreeBridge,
  defaultPmxPath: string,
  defaultVmdPath: string,
  lang: Lang = 'zh',
  expressionTracks: ExpressionTrack[] = [],
  onTimelineScale?: (prevSpan: number, nextSpan: number) => void
): MmdPipeline {
  const t = useMemo(() => I18N[lang], [lang]);

  const meshPreviewRef = useRef<PreviewMeshRefState>({
    mesh: null,
    basePos: new THREE.Vector3(),
    hasClipAnimation: false,
  });

  const files = useMmdFiles(defaultPmxPath, defaultVmdPath);
  const playback = useTimelinePlayback(threeBridge, expressionTracks, meshPreviewRef);
  const baker = useMmdBaker({
    threeBridge,
    meshPreviewRef,
    files,
    playback,
    defaultPmxPath,
    defaultVmdPath,
    t,
  });
  const smoothing = useMotionSmoothing({
    rawLandmarkDataRef: baker.rawLandmarkDataRef,
    sessionVersion: baker.sessionVersion,
    maxFrames: playback.timeline.maxFrames,
  });
  const loop = useLoopController({
    getBaseLandmarkData: smoothing.getSmoothedLandmarkData,
    sessionVersion: baker.sessionVersion,
    playback,
  });
  const root = useRootPostProcess({
    getActiveLandmarkData: loop.getActiveLandmarkData,
    sessionVersion: baker.sessionVersion,
    smoothRevision: smoothing.smoothRevision,
    isLoopBaked: loop.isLoopBaked,
    maxFrames: playback.timeline.maxFrames,
    startFrame: playback.startFrame,
    endFrame: playback.endFrame,
  });

  const handFix = useHandSemanticFix({
    getBaseLandmarkData: loop.getActiveLandmarkData,
    targetRestLandmarksRef: baker.targetRestLandmarksRef,
    activeVmdTarget: files.activeVmdTarget,
    isVmdMode: baker.isVmdMode,
    sessionVersion: baker.sessionVersion,
    smoothRevision: smoothing.smoothRevision,
    isLoopBaked: loop.isLoopBaked,
    maxFrames: playback.timeline.maxFrames,
    startFrame: playback.startFrame,
    endFrame: playback.endFrame,
  });

  // 记录补帧前的基础帧数与当前总帧数，用于精确按比例拉伸循环区间与手调表情关键帧
  const prevBaseFramesRef = useRef<number>(0);
  const prevActiveFramesRef = useRef<number>(0);
  const onTimelineScaleRef = useRef(onTimelineScale);
  onTimelineScaleRef.current = onTimelineScale;

  useEffect(() => {
    if (smoothing.smoothRevision === 0) {
      prevBaseFramesRef.current = baker.rawLandmarkDataRef.current?.totalFrames || 0;
      prevActiveFramesRef.current = playback.timeline.maxFrames || prevBaseFramesRef.current;
    }
  }, [baker.sessionVersion, playback.timeline.maxFrames, smoothing.smoothRevision, baker.rawLandmarkDataRef]);

  useEffect(() => {
    if (smoothing.smoothRevision === 0) return;

    const smoothed = smoothing.getSmoothedLandmarkData();
    if (!smoothed) return;

    const prevBaseTotal = prevBaseFramesRef.current || baker.rawLandmarkDataRef.current?.totalFrames || smoothed.totalFrames;
    const prevActiveTotal = prevActiveFramesRef.current || playback.timeline.maxFrames || prevBaseTotal;

    const finalActive = loop.syncWithSmoothedBase(smoothed, prevBaseTotal);
    const nextActiveTotal = finalActive.totalFrames;

    prevBaseFramesRef.current = smoothed.totalFrames;
    prevActiveFramesRef.current = nextActiveTotal;

    playback.updateTimelineDataPreserveRange(finalActive);

    if (prevActiveTotal > 1 && nextActiveTotal > 1 && prevActiveTotal !== nextActiveTotal) {
      onTimelineScaleRef.current?.(prevActiveTotal - 1, nextActiveTotal - 1);
      handFix.scaleLockedRange(prevActiveTotal - 1, nextActiveTotal - 1);
    }

    if (baker.rawAnimationClipRef.current && threeBridge.updateAnimationClip) {
      const nextClip = smoothAnimationClip(
        baker.rawAnimationClipRef.current,
        smoothing.smoothConfig,
        baker.rawLandmarkDataRef.current?.fps || 30
      );
      threeBridge.updateAnimationClip(nextClip);
    }
  }, [smoothing.smoothRevision]);

  useEffect(() => {
    playback.bindRootOffsetEvaluators(root.getFrameOffsetMmd, root.getFrameOffsetMeters);
  }, [playback, root.getFrameOffsetMmd, root.getFrameOffsetMeters]);

  // 关键修复：VMD 表情轨摘要与逐帧权重实时跟随平滑/补帧/循环后的 activeData，不再卡死在原始 30fps
  const vmdExpressionTracks = useMemo(() => {
    if (playback.timeline.maxFrames <= 0) return [];
    const active = loop.getActiveLandmarkData();
    return active ? analyzeVmdExpressions(active) : [];
  }, [
    playback.timeline.maxFrames,
    baker.sessionVersion,
    smoothing.smoothRevision,
    loop.isLoopBaked,
    loop.getActiveLandmarkData,
  ]);

  const getFrameVmdExpressions = useCallback(
    (frame: number): Record<string, number> => {
      const active = loop.getActiveLandmarkData();
      return active?.frames[frame]?.expressions || {};
    },
    [loop.getActiveLandmarkData]
  );

  const exporter = useMotionExporter({
    bakeTargetType: baker.bakeTargetType,
    getActiveLandmarkData: handFix.getFixedLandmarkData,
    cameraDataRef: baker.cameraDataRef,
    expressionTracks,
    rootPostProcess: root.rootPostProcess,
    smoothStrength: smoothing.smoothConfig.smoothStrength,
    loopRegion: loop.loopRegion,
    isLoopBaked: loop.isLoopBaked,
    startFrame: playback.startFrame,
    endFrame: playback.endFrame,
    getBaseFilename: files.getBaseFilename,
    t,
  });

  const sendCleanedFileToBaker = useCallback(
    async (file: File) => {
      baker.setBakeTargetType('motion');
      await files.selectMotionFiles([file], 'motion', 'replace');
    },
    [baker, files]
  );

  return {
    bakeTargetType: baker.bakeTargetType,
    setBakeTargetType: baker.setBakeTargetType,
    status: baker.status,
    statusType: baker.statusType,
    progress: baker.progress,
    processing: baker.processing,
    availableMorphs: baker.availableMorphs,
    vmdExpressionTracks,
    getFrameVmdExpressions,
    startBake: baker.startBake,
    loadDefaultDemo: baker.loadDefaultDemo,
    sourceRetargetOptions: baker.sourceRetargetOptions,
    updateSourceRetargetOptions: baker.updateSourceRetargetOptions,
    sourceProfile: baker.sourceProfile,
    targetPmxProfile: baker.targetPmxProfile,

    customPmxFile: files.customPmxFile,
    vmdFile: files.vmdFile,
    vmdEntries: files.vmdEntries,
    skippedCameraNames: files.skippedCameraNames,
    activePmxTarget: files.activePmxTarget,
    activeVmdTarget: files.activeVmdTarget,
    selectPmx: files.selectPmx,
    selectVmd: files.selectVmd,
    selectMotionFiles: files.selectMotionFiles,
    removeVmdEntry: files.removeVmdEntry,
    clearVmdFiles: files.clearVmdFiles,
    resetPmx: files.resetPmx,

    timeline: playback.timeline,
    loop: loop.loop,
    rootPostProcess: root.rootController,
    motionSmooth: smoothing.smoothController,

    handSemanticFix: handFix.handSemanticController,

    exportingType: exporter.exportingType,
    downloadVrma: exporter.downloadVrma,
    downloadGlb: exporter.downloadGlb,
    downloadVmd: exporter.downloadVmd,
    downloadCameraVrma: exporter.downloadCameraVrma,
    downloadCameraGlb: exporter.downloadCameraGlb,
    downloadCameraVmd: exporter.downloadCameraVmd,
    downloadBoth: exporter.downloadBoth,
    sendCleanedFileToBaker,
  };
}
