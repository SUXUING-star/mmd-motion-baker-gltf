// src/hooks/useMmdPipeline/useMotionExporter.ts
import { RefObject, useCallback, useState } from 'react';
import { I18nTexts } from '../../i18n';
import { CameraAnimationData } from '../../solvers/cameraSolver';
import { LandmarkData } from '../../types/types';
import { exportCameraGLB, exportCameraVRMA } from '../../utils/cameraExporter';
import {
    ExpressionTrack,
    mergeExpressionTracksIntoLandmarkData,
} from '../../utils/expressionTrackEvaluator';
import { exportFull52HumanoidGLB, exportFull52VRMA, VrmaMetaOptions } from '../../utils/motionExporter';
import {
    applyLoopSegmentToLandmarkData,
    LoopRegionConfig,
    trimLandmarkData,
} from '../../utils/motionTrimmer';
import { LandmarkDataWithPostProcess, RootPostProcessConfig } from '../../utils/rootPostProcess';
import { exportCameraToVMD, exportMotionToVMD, VmdExportOptions } from '../../utils/vmdEncoder';
import { BakeTargetType } from './useMmdBaker';

function triggerBrowserDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface MotionExporterDeps {
  bakeTargetType: BakeTargetType;
  smoothStrength: number;
  getActiveLandmarkData: () => LandmarkData | null;
  cameraDataRef: RefObject<CameraAnimationData | null>;
  expressionTracks: ExpressionTrack[];
  rootPostProcess: RootPostProcessConfig;
  loopRegion: LoopRegionConfig | null;
  isLoopBaked: boolean;
  startFrame: number;
  endFrame: number;
  getBaseFilename: () => string;
  t?: I18nTexts;
}

export function useMotionExporter({
  bakeTargetType,
  smoothStrength,
  getActiveLandmarkData,
  cameraDataRef,
  expressionTracks,
  rootPostProcess,
  loopRegion,
  isLoopBaked,
  startFrame,
  endFrame,
  getBaseFilename,
  t,
}: MotionExporterDeps) {
  const [exportingType, setExportingType] = useState<string | null>(null);

  const runMotionExport = useCallback(
    async (format: 'vrma' | 'glb' | 'vmd', buildBlob: (trimmed: LandmarkData) => Promise<Blob>) => {
      const activeData = getActiveLandmarkData();
      if (!activeData) return;

      try {
        setExportingType(format);
        const withExpressions = mergeExpressionTracksIntoLandmarkData(activeData, expressionTracks);

        let exportData: LandmarkData;
        const totalLen = withExpressions.frames.length;

        if (isLoopBaked && startFrame === 0 && endFrame === totalLen - 1) {
          exportData = withExpressions;
        } else if (!isLoopBaked && loopRegion) {
          exportData = applyLoopSegmentToLandmarkData(
            withExpressions,
            loopRegion.startFrame,
            loopRegion.endFrame,
            loopRegion.blendDuration,
            loopRegion.inPlace
          );
        } else {
          exportData = trimLandmarkData(withExpressions, startFrame, endFrame);
        }

        const exportDataWithPost: LandmarkDataWithPostProcess = {
          ...exportData,
          rootPostProcess,
          smoothStrength,
        };
        const blob = await buildBlob(exportDataWithPost);
        triggerBrowserDownload(blob, `${getBaseFilename()}_[${startFrame}-${endFrame}].${format}`);
      } catch (err) {
        const errMsg = t
          ? t.exportMotionFail(format.toUpperCase(), String(err))
          : `导出 ${format.toUpperCase()} 失败: ${err}`;
        alert(errMsg);
      } finally {
        setExportingType(null);
      }
    },
    [
      getActiveLandmarkData,
      expressionTracks,
      rootPostProcess,
      smoothStrength,
      loopRegion,
      isLoopBaked,
      startFrame,
      endFrame,
      getBaseFilename,
      t,
    ]
  );

  const downloadCameraVrma = useCallback(
    async (metaOptions?: VrmaMetaOptions) => {
      const cameraData = cameraDataRef.current;
      if (!cameraData) return;

      try {
        setExportingType('vrma');
        const blob = await exportCameraVRMA(cameraData, metaOptions, startFrame, endFrame);
        triggerBrowserDownload(blob, `${getBaseFilename()}_camera.vrma`);
      } catch (err) {
        const errMsg = t
          ? t.exportCameraFail('VRMA', String(err))
          : `导出相机 VRMA 失败: ${err}`;
        alert(errMsg);
      } finally {
        setExportingType(null);
      }
    },
    [cameraDataRef, startFrame, endFrame, getBaseFilename, t]
  );

  const downloadCameraGlb = useCallback(async () => {
    const cameraData = cameraDataRef.current;
    if (!cameraData) return;

    try {
      setExportingType('glb');
      const blob = await exportCameraGLB(cameraData, startFrame, endFrame);
      triggerBrowserDownload(blob, `${getBaseFilename()}_camera.glb`);
    } catch (err) {
      const errMsg = t
        ? t.exportCameraFail('GLB', String(err))
        : `导出相机 GLB 失败: ${err}`;
      alert(errMsg);
    } finally {
      setExportingType(null);
    }
  }, [cameraDataRef, startFrame, endFrame, getBaseFilename, t]);

  const downloadCameraVmd = useCallback(async () => {
    const cameraData = cameraDataRef.current;
    if (!cameraData) return;

    try {
      setExportingType('vmd');
      const blob = await exportCameraToVMD(cameraData, startFrame, endFrame);
      triggerBrowserDownload(blob, `${getBaseFilename()}_camera_[${startFrame}-${endFrame}].vmd`);
    } catch (err) {
      const errMsg = t
        ? t.exportCameraFail('VMD', String(err))
        : `导出相机 VMD 失败: ${err}`;
      alert(errMsg);
    } finally {
      setExportingType(null);
    }
  }, [cameraDataRef, startFrame, endFrame, getBaseFilename, t]);

  const downloadVrma = useCallback(
    async (metaOptions?: VrmaMetaOptions) => {
      if (bakeTargetType === 'camera') {
        await downloadCameraVrma(metaOptions);
        return;
      }
      await runMotionExport('vrma', (trimmed) =>
        exportFull52VRMA(trimmed, {
          title: metaOptions?.title || getBaseFilename(),
          authors: metaOptions?.authors,
          copyrightInformation: metaOptions?.copyrightInformation,
          licenseUrl: metaOptions?.licenseUrl,
        })
      );
    },
    [bakeTargetType, downloadCameraVrma, runMotionExport, getBaseFilename]
  );

  const downloadGlb = useCallback(async () => {
    if (bakeTargetType === 'camera') {
      await downloadCameraGlb();
      return;
    }
    await runMotionExport('glb', (trimmed) => exportFull52HumanoidGLB(trimmed));
  }, [bakeTargetType, downloadCameraGlb, runMotionExport]);

  const downloadVmd = useCallback(
    async (vmdOptions?: VmdExportOptions) => {
      if (bakeTargetType === 'camera') {
        await downloadCameraVmd();
        return;
      }
      await runMotionExport('vmd', (trimmed) =>
        exportMotionToVMD(trimmed, {
          modelName: vmdOptions?.modelName || getBaseFilename(),
          ...vmdOptions,
        })
      );
    },
    [bakeTargetType, downloadCameraVmd, runMotionExport, getBaseFilename]
  );

  const downloadBoth = useCallback(
    async (metaOptions?: VrmaMetaOptions, vmdOptions?: VmdExportOptions) => {
      await downloadVrma(metaOptions);
      await downloadGlb();
      await downloadVmd(vmdOptions);
    },
    [downloadVrma, downloadGlb, downloadVmd]
  );

  return {
    exportingType,
    downloadVrma,
    downloadGlb,
    downloadVmd,
    downloadCameraVrma,
    downloadCameraGlb,
    downloadCameraVmd,
    downloadBoth,
  };
}
