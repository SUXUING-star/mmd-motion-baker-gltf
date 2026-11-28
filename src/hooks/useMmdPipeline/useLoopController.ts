// src/hooks/useMmdPipeline/useLoopController.ts
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LandmarkData } from '../../types/types';
import {
    applyLoopSegmentToLandmarkData,
    findLoopCandidates,
    LoopCandidate,
    LoopRegionConfig,
} from '../../utils/motionTrimmer';
import { TimelineController } from './useTimelinePlayback';

export interface LoopController {
  candidates: LoopCandidate[];
  region: LoopRegionConfig | null;
  isBaked: boolean;
  bridgeFrames: number;
  findCandidates: () => void;
  selectCandidate: (c: LoopCandidate) => void;
  updateRegion: (region: LoopRegionConfig | null) => void;
  applyToTimeline: () => void;
  restoreRaw: () => void;
}

interface UseLoopControllerParams {
  getBaseLandmarkData: () => LandmarkData | null;
  sessionVersion: number;
  playback: {
    timeline: TimelineController;
    startFrame: number;
    endFrame: number;
    updateTimelineData: (data: LandmarkData) => void;
  };
}

export function useLoopController({
  getBaseLandmarkData,
  sessionVersion,
  playback,
}: UseLoopControllerParams) {
  const [candidates, setCandidates] = useState<LoopCandidate[]>([]);
  const [region, setRegion] = useState<LoopRegionConfig | null>(null);
  const [isBaked, setIsBaked] = useState<boolean>(false);

  const stitchedLandmarkDataRef = useRef<LandmarkData | null>(null);
  const stitchedSessionRef = useRef<number>(sessionVersion);
  const sessionVersionRef = useRef<number>(sessionVersion);
  sessionVersionRef.current = sessionVersion;
  const isBakedRef = useRef<boolean>(false);
  const regionRef = useRef<LoopRegionConfig | null>(null);
  regionRef.current = region;

  useEffect(() => {
    stitchedLandmarkDataRef.current = null;
    isBakedRef.current = false;
    setCandidates([]);
    setRegion(null);
    setIsBaked(false);
  }, [sessionVersion]);

  useEffect(() => {
    if (!isBaked && region) {
      if (region.startFrame !== playback.startFrame || region.endFrame !== playback.endFrame) {
        setRegion((prev) =>
          prev
            ? {
                ...prev,
                startFrame: playback.startFrame,
                endFrame: playback.endFrame,
              }
            : null
        );
      }
    }
  }, [isBaked, region, playback.startFrame, playback.endFrame]);

  const { timeline, updateTimelineData } = playback;

  const findCandidates = useCallback(() => {
    const src = getBaseLandmarkData();
    if (!src) return;
    const minGap = Math.max(24, Math.round((src.fps || 30) * 0.8));
    setCandidates(findLoopCandidates(src, minGap));
  }, [getBaseLandmarkData]);

  const selectCandidate = useCallback(
    (c: LoopCandidate) => {
      const base = getBaseLandmarkData();
      if (base && isBaked) {
        stitchedLandmarkDataRef.current = null;
        isBakedRef.current = false;
        setIsBaked(false);
        updateTimelineData(base);
      }

      setRegion({
        startFrame: c.startFrame,
        endFrame: c.endFrame,
        blendDuration: 0.35,
        inPlace: true,
      });
      timeline.setStart(c.startFrame);
      timeline.setEnd(c.endFrame);
    },
    [getBaseLandmarkData, isBaked, updateTimelineData, timeline]
  );

  const updateRegion = useCallback(
    (nextRegion: LoopRegionConfig | null) => {
      const base = getBaseLandmarkData();
      if (nextRegion === null && isBaked && base) {
        stitchedLandmarkDataRef.current = null;
        isBakedRef.current = false;
        setIsBaked(false);
        updateTimelineData(base);
      }
      setRegion(nextRegion);
    },
    [isBaked, getBaseLandmarkData, updateTimelineData]
  );

  const applyToTimeline = useCallback(() => {
    const base = getBaseLandmarkData();
    if (!base || !region) return;

    const stitched = applyLoopSegmentToLandmarkData(
      base,
      region.startFrame,
      region.endFrame,
      region.blendDuration,
      region.inPlace
    );
    stitchedLandmarkDataRef.current = stitched;
    stitchedSessionRef.current = sessionVersionRef.current;
    isBakedRef.current = true;
    setIsBaked(true);
    updateTimelineData(stitched);
  }, [getBaseLandmarkData, region, updateTimelineData]);

  const restoreRaw = useCallback(() => {
    const base = getBaseLandmarkData();
    if (!base) return;

    stitchedLandmarkDataRef.current = null;
    isBakedRef.current = false;
    setIsBaked(false);
    updateTimelineData(base);
    if (region) {
      timeline.setStart(region.startFrame);
      timeline.setEnd(region.endFrame);
    }
  }, [getBaseLandmarkData, region, updateTimelineData, timeline]);

  /**
   * 补帧改变基础帧数后，等比拉伸候选段、循环区间；若之前已烘焙循环则自动基于平滑后的数据重烘焙
   */
  const syncWithSmoothedBase = useCallback(
    (nextBase: LandmarkData, prevBaseTotal: number): LandmarkData => {
      const nextBaseTotal = nextBase.totalFrames;
      const prevSpan = Math.max(1, prevBaseTotal - 1);
      const nextSpan = Math.max(1, nextBaseTotal - 1);

      const scaleIdx = (f: number) =>
        prevBaseTotal > 1 && nextBaseTotal > 1 && prevBaseTotal !== nextBaseTotal
          ? Math.max(0, Math.min(nextSpan, Math.round((f / prevSpan) * nextSpan)))
          : Math.max(0, Math.min(nextSpan, f));

      setCandidates((prev) =>
        prev.map((c) => ({
          ...c,
          startFrame: scaleIdx(c.startFrame),
          endFrame: scaleIdx(c.endFrame),
        }))
      );

      const curRegion = regionRef.current;
      let nextRegion: LoopRegionConfig | null = curRegion;
      if (curRegion) {
        const s = scaleIdx(curRegion.startFrame);
        const e = Math.max(s + 1 <= nextSpan ? s + 1 : s, scaleIdx(curRegion.endFrame));
        nextRegion = { ...curRegion, startFrame: s, endFrame: e };
        setRegion(nextRegion);
      }

      if (isBakedRef.current && nextRegion) {
        const stitched = applyLoopSegmentToLandmarkData(
          nextBase,
          nextRegion.startFrame,
          nextRegion.endFrame,
          nextRegion.blendDuration,
          nextRegion.inPlace
        );
        stitchedLandmarkDataRef.current = stitched;
        stitchedSessionRef.current = sessionVersionRef.current;
        return stitched;
      }

      stitchedLandmarkDataRef.current = null;
      return nextBase;
    },
    []
  );

  const getActiveLandmarkData = useCallback((): LandmarkData | null => {
    if (
      isBakedRef.current &&
      stitchedSessionRef.current === sessionVersionRef.current &&
      stitchedLandmarkDataRef.current
    ) {
      return stitchedLandmarkDataRef.current;
    }
    return getBaseLandmarkData();
  }, [getBaseLandmarkData]);

  const fps = timeline.fps || 30;
  const bridgeFrames = isBaked
    ? stitchedLandmarkDataRef.current?.loopBridgeFrames || 0
    : region && region.endFrame - region.startFrame >= 6
    ? Math.max(
        3,
        Math.min(
          Math.max(2, Math.floor((region.endFrame - region.startFrame) * 0.45)),
          Math.round(region.blendDuration * fps)
        )
      )
    : 0;

  const loop: LoopController = useMemo(
    () => ({
      candidates,
      region,
      isBaked,
      bridgeFrames,
      findCandidates,
      selectCandidate,
      updateRegion,
      applyToTimeline,
      restoreRaw,
    }),
    [
      candidates,
      region,
      isBaked,
      bridgeFrames,
      findCandidates,
      selectCandidate,
      updateRegion,
      applyToTimeline,
      restoreRaw,
    ]
  );

  return {
    loop,
    loopRegion: region,
    isLoopBaked: isBaked,
    getActiveLandmarkData,
    syncWithSmoothedBase,
  };
}
