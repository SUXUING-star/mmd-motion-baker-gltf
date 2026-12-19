// src/hooks/useMmdPipeline/useHandSemanticFix.ts
import { RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LandmarkData } from '../../types/types';
import { bakePure3DLandmarks } from '../../utils/baker';
import {
    analyzeHandSemanticMismatch,
    applyHandSemanticFixToLandmarkData,
    DEFAULT_HAND_SEMANTIC_FIX,
    HandSemanticFixConfig,
    HandSemanticReport,
} from '../../utils/handSemanticFix';

export interface HandSemanticFixController {
  config: HandSemanticFixConfig;
  report: HandSemanticReport | null;
  isVmdMode: boolean;
  sourcePmxName: string | null;
  loadingSourcePmx: boolean;
  followTrimRange: boolean;
  isAnalyzed: boolean;
  effectiveRange: [number, number];
  setFollowTrimRange: (follow: boolean) => void;
  lockCurrentRange: () => void;
  selectSourcePmx: (file: File | null) => Promise<void>;
  runDetect: () => void;
  runTestFix: () => void;
  updateConfig: (patch: Partial<HandSemanticFixConfig>) => void;
  resetConfig: () => void;
}

interface UseHandSemanticFixParams {
  getBaseLandmarkData: () => LandmarkData | null;
  targetRestLandmarksRef: RefObject<Record<string, [number, number, number]> | null>;
  activeVmdTarget: File | File[] | string;
  isVmdMode: boolean;
  sessionVersion: number;
  smoothRevision: number;
  isLoopBaked: boolean;
  maxFrames: number;
  startFrame: number;
  endFrame: number;
}

export function useHandSemanticFix({
  getBaseLandmarkData,
  targetRestLandmarksRef,
  activeVmdTarget,
  isVmdMode,
  sessionVersion,
  smoothRevision,
  isLoopBaked,
  maxFrames,
  startFrame,
  endFrame,
}: UseHandSemanticFixParams) {
  const [config, setConfig] = useState<HandSemanticFixConfig>(DEFAULT_HAND_SEMANTIC_FIX);
  const [followTrimRange, setFollowTrimRange] = useState<boolean>(true);
  const [isAnalyzed, setIsAnalyzed] = useState<boolean>(false);
  const [sourcePmxName, setSourcePmxName] = useState<string | null>(null);
  const [loadingSourcePmx, setLoadingSourcePmx] = useState<boolean>(false);
  const [sourcePmxVersion, setSourcePmxVersion] = useState<number>(0);

  const sourcePmxDataRef = useRef<LandmarkData | null>(null);

  useEffect(() => {
    setConfig(DEFAULT_HAND_SEMANTIC_FIX);
    setFollowTrimRange(true);
    setIsAnalyzed(false);
    sourcePmxDataRef.current = null;
    setSourcePmxName(null);
    setSourcePmxVersion((v) => v + 1);
  }, [sessionVersion]);

  const effectiveRange = useMemo<[number, number]>(() => {
    const maxIdx = Math.max(0, maxFrames - 1);
    if (followTrimRange || config.startFrame === null || config.endFrame === null) {
      return [Math.max(0, Math.min(startFrame, maxIdx)), Math.max(0, Math.min(endFrame, maxIdx))];
    }
    const s = Math.max(0, Math.min(config.startFrame, maxIdx));
    const e = Math.max(s, Math.min(config.endFrame, maxIdx));
    return [s, e];
  }, [followTrimRange, config.startFrame, config.endFrame, startFrame, endFrame, maxFrames]);

  const effectiveConfig = useMemo<HandSemanticFixConfig>(() => {
    if (followTrimRange) {
      return { ...config, startFrame: null, endFrame: null };
    }
    return config;
  }, [config, followTrimRange]);

  const selectSourcePmx = useCallback(
    async (file: File | null) => {
      if (!file) {
        sourcePmxDataRef.current = null;
        setSourcePmxName(null);
        setSourcePmxVersion((v) => v + 1);
        return;
      }
      if (!isVmdMode) return;
      setLoadingSourcePmx(true);
      try {
        const res = await bakePure3DLandmarks(
          file,
          activeVmdTarget,
          undefined,
          [],
          { skipTrimRest: true }
        );
        sourcePmxDataRef.current = res.landmarkData;
        setSourcePmxName(file.name);
        setIsAnalyzed(true);
        setSourcePmxVersion((v) => v + 1);
      } finally {
        setLoadingSourcePmx(false);
      }
    },
    [isVmdMode, activeVmdTarget]
  );

  const runDetect = useCallback(() => {
    if (!getBaseLandmarkData()) return;
    setIsAnalyzed(true);
  }, [getBaseLandmarkData]);

  const runTestFix = useCallback(() => {
    if (!getBaseLandmarkData()) return;
    setIsAnalyzed(true);
    setConfig((prev) => ({
      ...prev,
      enabled: true,
      strength: prev.strength > 1e-4 ? prev.strength : DEFAULT_HAND_SEMANTIC_FIX.strength,
    }));
  }, [getBaseLandmarkData]);

  const lockCurrentRange = useCallback(() => {
    setFollowTrimRange(false);
    setConfig((prev) => ({ ...prev, startFrame, endFrame }));
  }, [startFrame, endFrame]);

  const handleSetFollowTrimRange = useCallback(
    (follow: boolean) => {
      setFollowTrimRange(follow);
      if (follow) {
        setConfig((prev) => ({ ...prev, startFrame: null, endFrame: null }));
      } else {
        setConfig((prev) => ({
          ...prev,
          startFrame: prev.startFrame ?? startFrame,
          endFrame: prev.endFrame ?? endFrame,
        }));
      }
    },
    [startFrame, endFrame]
  );

  const updateConfig = useCallback((patch: Partial<HandSemanticFixConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetConfig = useCallback(() => {
    setConfig(DEFAULT_HAND_SEMANTIC_FIX);
    setFollowTrimRange(true);
  }, []);

  const scaleLockedRange = useCallback((prevSpan: number, nextSpan: number) => {
    if (prevSpan <= 0 || nextSpan <= 0 || prevSpan === nextSpan) return;
    setConfig((prev) => {
      if (prev.startFrame === null || prev.endFrame === null) return prev;
      const scaleIdx = (f: number) =>
        Math.max(0, Math.min(nextSpan, Math.round((f / prevSpan) * nextSpan)));
      const s = scaleIdx(prev.startFrame);
      const e = Math.max(s, scaleIdx(prev.endFrame));
      return { ...prev, startFrame: s, endFrame: e };
    });
  }, []);

  const report = useMemo<HandSemanticReport | null>(() => {
    if (!isAnalyzed || maxFrames <= 0) return null;
    const base = getBaseLandmarkData();
    if (!base) return null;
    return analyzeHandSemanticMismatch({
      targetData: base,
      targetRestLandmarks: targetRestLandmarksRef.current ?? undefined,
      isVmdMode,
      config: effectiveConfig,
      sourcePmxData: sourcePmxDataRef.current,
      overrideStart: effectiveRange[0],
      overrideEnd: effectiveRange[1],
    });
  }, [
    isAnalyzed,
    maxFrames,
    getBaseLandmarkData,
    targetRestLandmarksRef,
    isVmdMode,
    effectiveConfig,
    effectiveRange,
    sourcePmxVersion,
    smoothRevision,
    isLoopBaked,
  ]);

  const getFixedLandmarkData = useCallback((): LandmarkData | null => {
    const base = getBaseLandmarkData();
    if (!base) return null;
    if (!effectiveConfig.enabled) return base;
    return applyHandSemanticFixToLandmarkData({
      targetData: base,
      targetRestLandmarks: targetRestLandmarksRef.current ?? undefined,
      isVmdMode,
      config: effectiveConfig,
      sourcePmxData: sourcePmxDataRef.current,
    });
  }, [getBaseLandmarkData, targetRestLandmarksRef, isVmdMode, effectiveConfig]);

  const controller: HandSemanticFixController = useMemo(
    () => ({
      config: effectiveConfig,
      report,
      isVmdMode,
      sourcePmxName,
      loadingSourcePmx,
      followTrimRange,
      isAnalyzed,
      effectiveRange,
      setFollowTrimRange: handleSetFollowTrimRange,
      lockCurrentRange,
      selectSourcePmx,
      runDetect,
      runTestFix,
      updateConfig,
      resetConfig,
    }),
    [
      effectiveConfig,
      report,
      isVmdMode,
      sourcePmxName,
      loadingSourcePmx,
      followTrimRange,
      isAnalyzed,
      effectiveRange,
      handleSetFollowTrimRange,
      lockCurrentRange,
      selectSourcePmx,
      runDetect,
      runTestFix,
      updateConfig,
      resetConfig,
    ]
  );

  return {
    handSemanticController: controller,
    getFixedLandmarkData,
    scaleLockedRange,
  };
}
