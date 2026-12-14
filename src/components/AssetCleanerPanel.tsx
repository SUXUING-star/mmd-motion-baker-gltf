// src/components/AssetCleanerPanel.tsx
import React, { useRef, useState } from 'react';
import { MmdPipeline } from '../hooks/useMmdPipeline';
import { VrmaMetadataState } from '../hooks/useVrmaMetadata';
import { I18nTexts } from '../i18n';
import {
    buildCleanedLandmarkDataFromGlb,
    DEFAULT_GLB_CLEAN_OPTIONS,
    GlbCleanOptions,
    GlbDiagnosticReport,
    inspectGlbFile,
} from '../utils/glbLoader';
import { exportFull52HumanoidGLB, exportFull52VRMA } from '../utils/motionExporter';
import { exportMotionToVMD } from '../utils/vmdEncoder';
import {
    DEFAULT_VMD_CLEAN_OPTIONS,
    inspectVmdForCleaning,
    sanitizeVmdFile,
    VmdCleanOptions,
    VmdDiagnosticReport,
} from '../utils/vmdSanitizer';

interface AssetCleanerPanelProps {
  t: I18nTexts;
  pipeline: MmdPipeline;
  meta: VrmaMetadataState;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const AssetCleanerPanel: React.FC<AssetCleanerPanelProps> = ({ t, pipeline, meta }) => {
  const inputRef = useRef<HTMLInputElement>(null);

  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [assetKind, setAssetKind] = useState<'vmd' | 'glb' | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [resultBanner, setResultBanner] = useState<string | null>(null);

  const [vmdReport, setVmdReport] = useState<VmdDiagnosticReport | null>(null);
  const [glbReport, setGlbReport] = useState<GlbDiagnosticReport | null>(null);

  const [vmdOpts, setVmdOpts] = useState<VmdCleanOptions>(DEFAULT_VMD_CLEAN_OPTIONS);
  const [glbOpts, setGlbOpts] = useState<GlbCleanOptions>(DEFAULT_GLB_CLEAN_OPTIONS);
  const [showBoneDetail, setShowBoneDetail] = useState(false);

  const inspectFile = async (file: File, clipIdx = 0) => {
    const lower = file.name.toLowerCase();
    const isVmd = lower.endsWith('.vmd');
    const isGlb = lower.endsWith('.glb') || lower.endsWith('.gltf') || lower.endsWith('.vrma');

    if (!isVmd && !isGlb) {
      setErrorMsg('仅支持 .vmd / .glb / .gltf / .vrma 文件');
      return;
    }

    setSourceFile(file);
    setErrorMsg(null);
    setResultBanner(null);
    setInspecting(true);
    setShowBoneDetail(false);

    try {
      if (isVmd) {
        setAssetKind('vmd');
        setGlbReport(null);
        const report = await inspectVmdForCleaning(file);
        setVmdReport(report);
      } else {
        setAssetKind('glb');
        setVmdReport(null);
        const report = await inspectGlbFile(file, clipIdx);
        setGlbReport(report);
        setGlbOpts((prev) => ({ ...prev, clipIndex: report.selectedClipIndex }));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setVmdReport(null);
      setGlbReport(null);
    } finally {
      setInspecting(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) void inspectFile(f);
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const f = e.dataTransfer.files?.[0];
    if (f) void inspectFile(f);
  };

  const handleCleanDownloadVmd = async () => {
    if (!sourceFile) return;
    setBusyAction('clean_vmd');
    setErrorMsg(null);
    try {
      const summary = await sanitizeVmdFile(sourceFile, vmdOpts);
      triggerDownload(summary.file, summary.file.name);
      setResultBanner(
        t.cleanerSummaryVmd(
          summary.beforeBoneFrames,
          summary.afterBoneFrames,
          summary.bonesRenamed,
          summary.bonesDropped,
          summary.issuesFixed
        )
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCleanAndSendVmdToBaker = async () => {
    if (!sourceFile) return;
    setBusyAction('send_vmd');
    setErrorMsg(null);
    try {
      const summary = await sanitizeVmdFile(sourceFile, vmdOpts);
      await pipeline.sendCleanedFileToBaker(summary.file);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCleanGlbExport = async (format: 'vrma' | 'glb' | 'vmd') => {
    if (!sourceFile || !glbReport) return;
    setBusyAction(`export_${format}`);
    setErrorMsg(null);
    try {
      const cleanedData = await buildCleanedLandmarkDataFromGlb(sourceFile, glbOpts);
      const baseName = sourceFile.name.replace(/\.(glb|gltf|vrma)$/i, '');
      let blob: Blob;
      if (format === 'vrma') {
        blob = await exportFull52VRMA(cleanedData, {
          ...meta.getVrmaMetaOptions(),
          title: meta.metadata.title.trim() || baseName,
        });
      } else if (format === 'glb') {
        blob = await exportFull52HumanoidGLB(cleanedData);
      } else {
        blob = await exportMotionToVMD(cleanedData, {
          modelName: baseName,
          aPoseAngleDeg: 'auto',
          legMode: 'fk_ik',
          includeExpressions: true,
        });
      }
      triggerDownload(blob, `${baseName}_cleaned.${format}`);
      setResultBanner(t.cleanerSummaryGlb(format.toUpperCase(), glbReport.mappedBones.length, cleanedData.totalFrames));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendGlbToBaker = async () => {
    if (!sourceFile) return;
    setBusyAction('send_glb');
    setErrorMsg(null);
    try {
      await pipeline.sendCleanedFileToBaker(sourceFile);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const renderIssueTag = (label: string, count: number | string, level: 'error' | 'warn' | 'info' = 'warn') => {
    const palette =
      level === 'error'
        ? { bg: '#fef2f2', color: '#b91c1c', border: '#fecaca' }
        : level === 'warn'
        ? { bg: '#fffbeb', color: '#b45309', border: '#fde68a' }
        : { bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' };
    return (
      <span
        key={label}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 5,
          padding: '3px 8px',
          borderRadius: 4,
          fontSize: 11,
          fontWeight: 600,
          background: palette.bg,
          color: palette.color,
          border: `1px solid ${palette.border}`,
        }}
      >
        <span>{label}</span>
        <span style={{ fontFamily: 'monospace' }}>{count}</span>
      </span>
    );
  };

  const vmdIssueChips: React.ReactNode[] = [];
  if (vmdReport) {
    if (vmdReport.version !== 'v2') vmdIssueChips.push(renderIssueTag('VMD Header', vmdReport.version, 'warn'));
    if (vmdReport.truncated) vmdIssueChips.push(renderIssueTag('文件截断', 'Truncated', 'error'));
    if (vmdReport.nanOrInfCount > 0) vmdIssueChips.push(renderIssueTag('NaN/Inf 异常值', vmdReport.nanOrInfCount, 'error'));
    if (vmdReport.extremeOutlierCount > 0) vmdIssueChips.push(renderIssueTag('坐标爆炸离群', vmdReport.extremeOutlierCount, 'error'));
    if (vmdReport.denormalizedQuatCount > 0) vmdIssueChips.push(renderIssueTag('非单位/零四元数', vmdReport.denormalizedQuatCount, 'error'));
    if (vmdReport.corruptFrameNumCount > 0) vmdIssueChips.push(renderIssueTag('越界异常帧号', vmdReport.corruptFrameNumCount, 'error'));
    if (vmdReport.duplicateFrameCount > 0) vmdIssueChips.push(renderIssueTag('重复帧', vmdReport.duplicateFrameCount, 'warn'));
    if (vmdReport.unsortedFrameCount > 0) vmdIssueChips.push(renderIssueTag('乱序帧', vmdReport.unsortedFrameCount, 'warn'));
    if (vmdReport.badInterpCount > 0) vmdIssueChips.push(renderIssueTag('损坏插值曲线', vmdReport.badInterpCount, 'warn'));
    if (vmdReport.mojibakeBoneCount > 0) vmdIssueChips.push(renderIssueTag('乱码骨名', vmdReport.mojibakeBoneCount, 'error'));
    if (vmdReport.remappableBones.length > 0) vmdIssueChips.push(renderIssueTag('非标准可映射骨', vmdReport.remappableBones.length, 'info'));
    if (vmdReport.nonHumanoidBones.length > 0) vmdIssueChips.push(renderIssueTag('非人形/物理垃圾骨', vmdReport.nonHumanoidBones.length, 'warn'));
    if (vmdReport.invalidMorphWeightCount > 0) vmdIssueChips.push(renderIssueTag('异常表情权重', vmdReport.invalidMorphWeightCount, 'warn'));
    if (vmdReport.hasExtraSections) vmdIssueChips.push(renderIssueTag('混杂镜头/灯光段', 'Mixed', 'info'));
  }

  const glbIssueChips: React.ReactNode[] = [];
  if (glbReport) {
    if (!glbReport.hasVrmaExtension) glbIssueChips.push(renderIssueTag('缺 VRMC_vrm_animation', '非 VRMA', 'info'));
    if (glbReport.clips.length === 0) glbIssueChips.push(renderIssueTag('无动画轨道', 0, 'error'));
    if (glbReport.mappedBones.length < 8) glbIssueChips.push(renderIssueTag('核心骨骼映射不足', glbReport.mappedBones.length, 'error'));
    if (glbReport.nanOrInfValues > 0) glbIssueChips.push(renderIssueTag('NaN/Inf 异常值', glbReport.nanOrInfValues, 'error'));
    if (glbReport.denormalizedQuats > 0) glbIssueChips.push(renderIssueTag('非单位四元数', glbReport.denormalizedQuats, 'error'));
    if (glbReport.scaleTracksCount > 0) glbIssueChips.push(renderIssueTag('.scale 缩放轨道', glbReport.scaleTracksCount, 'warn'));
    if (glbReport.orphanTracksCount > 0) glbIssueChips.push(renderIssueTag('孤立失效轨道', glbReport.orphanTracksCount, 'error'));
    if (glbReport.nonHumanoidTracksCount > 0) glbIssueChips.push(renderIssueTag('非人形垃圾轨道', glbReport.nonHumanoidTracksCount, 'warn'));
    if (glbReport.duplicateOrUnsortedTimes > 0) glbIssueChips.push(renderIssueTag('乱序/重复时间戳', glbReport.duplicateOrUnsortedTimes, 'warn'));
    if (glbReport.unitScaleIssue !== 'none') glbIssueChips.push(renderIssueTag('尺度比例异常', glbReport.unitScaleIssue, 'warn'));
    if (glbReport.isZUp) glbIssueChips.push(renderIssueTag('Z-Up 坐标系', '需转 Y-Up', 'warn'));
  }

  const isBusy = inspecting || busyAction !== null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, textAlign: 'left' }}>
      {/* 标题区 */}
      <div style={{ borderBottom: '1px solid #e5e7eb', paddingBottom: 10 }}>
        <div style={{ fontSize: 15, fontWeight: 700, color: '#111827', marginBottom: 4 }}>
          {t.cleanerTitle}
        </div>
        <div style={{ fontSize: 12, color: '#6b7280', lineHeight: 1.5 }}>
          {t.cleanerSubtitle}
        </div>
      </div>

      {/* 拖放上传区 */}
      <input
        ref={inputRef}
        type="file"
        accept=".vmd,.glb,.gltf,.vrma"
        onChange={handleFileChange}
        style={{ display: 'none' }}
      />
      <div
        onClick={() => !isBusy && inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onDrop={handleDrop}
        style={{
          padding: '22px 16px',
          border: '1.5px dashed #1677ff',
          borderRadius: 6,
          background: '#f8fbff',
          textAlign: 'center',
          cursor: isBusy ? 'not-allowed' : 'pointer',
        }}
      >
        <div style={{ fontSize: 13, fontWeight: 600, color: '#1677ff', marginBottom: 4 }}>
          {inspecting
            ? t.cleanerInspecting
            : sourceFile
            ? `${sourceFile.name} (${formatBytes(sourceFile.size)})`
            : t.cleanerDropTitle}
        </div>
        <div style={{ fontSize: 11, color: '#6b7280' }}>{t.cleanerDropSub}</div>
      </div>

      {errorMsg && (
        <div
          style={{
            padding: '10px 12px',
            borderRadius: 5,
            background: '#fef2f2',
            border: '1px solid #fecaca',
            color: '#b91c1c',
            fontSize: 12,
          }}
        >
          {errorMsg}
        </div>
      )}

      {resultBanner && (
        <div
          style={{
            padding: '10px 12px',
            borderRadius: 5,
            background: '#f0fdf4',
            border: '1px solid #bbf7d0',
            color: '#15803d',
            fontSize: 12,
            fontWeight: 600,
          }}
        >
          {resultBanner}
        </div>
      )}

      {/* ==================== VMD 诊断与清洗面板 ==================== */}
      {assetKind === 'vmd' && vmdReport && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div
            style={{
              padding: 12,
              borderRadius: 6,
              background: '#f9fafb',
              border: '1px solid #e5e7eb',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ padding: '2px 7px', borderRadius: 4, fontSize: 11, fontWeight: 700, background: '#1677ff', color: '#fff' }}>
                  VMD {vmdReport.version.toUpperCase()}
                </span>
                <span style={{ fontSize: 12, fontWeight: 600, color: '#111827' }}>
                  {vmdReport.modelName || '(Unnamed)'}
                </span>
              </div>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  color: vmdReport.totalIssues > 0 ? '#b45309' : '#15803d',
                }}
              >
                {vmdReport.totalIssues > 0
                  ? t.cleanerIssuesBadge(vmdReport.totalIssues)
                  : t.cleanerHealthyBadge}
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8, marginBottom: 10, fontSize: 11, color: '#4b5563' }}>
              <div>骨骼帧: <strong>{vmdReport.rawBoneFrames}</strong> ({vmdReport.uniqueBoneCount} 骨)</div>
              <div>表情帧: <strong>{vmdReport.rawMorphFrames}</strong> ({vmdReport.uniqueMorphCount} 项)</div>
              <div>镜头帧: <strong>{vmdReport.rawCameraFrames}</strong></div>
              <div>范围: <strong>F{vmdReport.minFrame} ~ F{vmdReport.maxFrame}</strong> ({vmdReport.durationSec}s)</div>
            </div>

            {vmdIssueChips.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{vmdIssueChips}</div>
            )}

            {(vmdReport.remappableBones.length > 0 || vmdReport.nonHumanoidBones.length > 0) && (
              <div style={{ marginTop: 10 }}>
                <button
                  type="button"
                  onClick={() => setShowBoneDetail((s) => !s)}
                  style={{
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    fontSize: 11,
                    color: '#1677ff',
                    cursor: 'pointer',
                    fontWeight: 600,
                  }}
                >
                  {showBoneDetail ? '▾ 收起骨骼明细' : '▸ 查看非标准/垃圾骨骼明细'}
                </button>

                {showBoneDetail && (
                  <div style={{ marginTop: 8, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
                    {vmdReport.remappableBones.length > 0 && (
                      <div style={{ padding: 8, background: '#fff', border: '1px solid #e5e7eb', borderRadius: 4, maxHeight: 140, overflowY: 'auto' }}>
                        <div style={{ fontSize: 11, fontWeight: 600, color: '#1d4ed8', marginBottom: 4 }}>
                          {t.cleanerMappedBonesLabel} ({vmdReport.remappableBones.length})
                        </div>
                        {vmdReport.remappableBones.map((b) => (
                          <div key={b.name} style={{ fontSize: 11, fontFamily: 'monospace', color: '#374151' }}>
                            {b.name} → <strong>{b.mappedTo}</strong> ({b.frames}f)
                          </div>
                        ))}
                      </div>
                    )}
                    {vmdReport.nonHumanoidBones.length > 0 && (
                      <div style={{ padding: 8, background: '#fff', border: '1px solid #e5e7eb', borderRadius: 4, maxHeight: 140, overflowY: 'auto' }}>
                        <div style={{ fontSize: 11, fontWeight: 600, color: '#b45309', marginBottom: 4 }}>
                          {t.cleanerDroppedBonesLabel} ({vmdReport.nonHumanoidBones.length})
                        </div>
                        {vmdReport.nonHumanoidBones.map((b) => (
                          <div key={b.name} style={{ fontSize: 11, fontFamily: 'monospace', color: '#6b7280' }}>
                            {b.name} ({b.frames}f)
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* VMD 清洗选项 */}
          <div style={{ padding: 12, borderRadius: 6, border: '1px solid #e5e7eb', background: '#ffffff' }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#111827', marginBottom: 8 }}>
              {t.cleanerCleanOptionsTitle}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 6, fontSize: 12, color: '#374151' }}>
              {(
                [
                  ['fixNaNAndOutliers', '修复 NaN / Inf 与坐标爆炸离群'],
                  ['normalizeQuaternions', '四元数单位化 & 同半球防抽搐'],
                  ['deduplicateAndSortFrames', '剔除越界帧、去重并按帧排序'],
                  ['repairInterpolation', '修复损坏/全零贝塞尔插值曲线'],
                  ['remapBoneNames', '非标准/英文/半角骨名 → 标准 MMD 骨名'],
                  ['stripNonHumanoidBones', '剔除非人形物理/装饰/乱码垃圾骨'],
                  ['keepIkBones', '保留标准脚部 IK 骨 (左/右足ＩＫ)'],
                  ['cleanMorphs', '钳位异常表情权重 [0, 1]'],
                  ['remapMorphNamesToMmd', '英文/VRM 表情名 → MMD 日文表情名'],
                  ['stripMixedCamera', '剥离动作中混杂的镜头/灯光垃圾段'],
                  ['rebaseStartToZero', '起始帧时间归零对齐 (Start → F0)'],
                  ['optimizeRedundantFrames', '优化相邻静止冗余关键帧'],
                ] as Array<[keyof VmdCleanOptions, string]>
              ).map(([key, label]) => (
                <label key={key} style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={vmdOpts[key]}
                    onChange={(e) => setVmdOpts((prev) => ({ ...prev, [key]: e.target.checked }))}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>

          {/* 操作按钮 */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button
              type="button"
              disabled={isBusy}
              onClick={handleCleanDownloadVmd}
              style={{
                flex: 1,
                minWidth: 160,
                padding: '9px 14px',
                background: '#1677ff',
                color: '#ffffff',
                border: 'none',
                borderRadius: 4,
                fontSize: 12,
                fontWeight: 600,
                cursor: isBusy ? 'not-allowed' : 'pointer',
              }}
            >
              {busyAction === 'clean_vmd' ? t.exportingVmd : t.cleanerBtnCleanVmd}
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={handleCleanAndSendVmdToBaker}
              style={{
                flex: 1,
                minWidth: 180,
                padding: '9px 14px',
                background: '#111827',
                color: '#ffffff',
                border: 'none',
                borderRadius: 4,
                fontSize: 12,
                fontWeight: 600,
                cursor: isBusy ? 'not-allowed' : 'pointer',
              }}
            >
              {t.cleanerBtnSendBaker}
            </button>
          </div>
        </div>
      )}

      {/* ==================== GLB / VRMA 诊断与清洗面板 ==================== */}
      {assetKind === 'glb' && glbReport && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ padding: 12, borderRadius: 6, background: '#f9fafb', border: '1px solid #e5e7eb' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ padding: '2px 7px', borderRadius: 4, fontSize: 11, fontWeight: 700, background: '#7c3aed', color: '#fff' }}>
                  {glbReport.fileType.toUpperCase()}
                </span>
                {glbReport.hasVrmaExtension && (
                  <span style={{ padding: '2px 6px', borderRadius: 4, fontSize: 10, fontWeight: 600, background: '#dcfce7', color: '#15803d' }}>
                    VRMC_vrm_animation
                  </span>
                )}
                {glbReport.hasVrmExtension && (
                  <span style={{ padding: '2px 6px', borderRadius: 4, fontSize: 10, fontWeight: 600, background: '#dbeafe', color: '#1d4ed8' }}>
                    VRM
                  </span>
                )}
              </div>
              <span style={{ fontSize: 11, fontWeight: 600, color: glbReport.totalIssues > 0 ? '#b45309' : '#15803d' }}>
                {glbReport.totalIssues > 0
                  ? t.cleanerIssuesBadge(glbReport.totalIssues)
                  : t.cleanerHealthyBadge}
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(125px, 1fr))', gap: 8, marginBottom: 10, fontSize: 11, color: '#4b5563' }}>
              <div>映射人形骨: <strong>{glbReport.mappedBones.length} / 52</strong></div>
              <div>总骨骼 / 节点: <strong>{glbReport.totalBones} / {glbReport.totalNodes}</strong></div>
              <div>网格 Mesh: <strong>{glbReport.totalMeshes}</strong></div>
              <div>表情轨: <strong>{glbReport.expressionTracksCount}</strong></div>
            </div>

            {glbReport.clips.length > 1 && sourceFile && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, fontSize: 12 }}>
                <span style={{ fontWeight: 600, color: '#374151' }}>{t.cleanerClipLabel}:</span>
                <select
                  value={glbOpts.clipIndex ?? 0}
                  onChange={(e) => {
                    const nextIdx = Number(e.target.value);
                    setGlbOpts((prev) => ({ ...prev, clipIndex: nextIdx }));
                    void inspectFile(sourceFile, nextIdx);
                  }}
                  style={{ padding: '3px 8px', fontSize: 12, borderRadius: 4, border: '1px solid #d1d5db' }}
                >
                  {glbReport.clips.map((c) => (
                    <option key={c.index} value={c.index}>
                      [{c.index}] {c.name} ({c.duration}s, {c.trackCount} tracks)
                    </option>
                  ))}
                </select>
              </div>
            )}

            {glbIssueChips.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{glbIssueChips}</div>
            )}

            <div style={{ marginTop: 10 }}>
              <button
                type="button"
                onClick={() => setShowBoneDetail((s) => !s)}
                style={{
                  background: 'none',
                  border: 'none',
                  padding: 0,
                  fontSize: 11,
                  color: '#1677ff',
                  cursor: 'pointer',
                  fontWeight: 600,
                }}
              >
                {showBoneDetail ? '▾ 收起骨骼映射表' : '▸ 查看骨骼映射与未映射列表'}
              </button>

              {showBoneDetail && (
                <div style={{ marginTop: 8, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
                  <div style={{ padding: 8, background: '#fff', border: '1px solid #e5e7eb', borderRadius: 4, maxHeight: 150, overflowY: 'auto' }}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: '#15803d', marginBottom: 4 }}>
                      已识别标准骨骼 ({glbReport.mappedBones.length})
                    </div>
                    {glbReport.mappedBones.map((b) => (
                      <div key={b.humanoid} style={{ fontSize: 11, fontFamily: 'monospace', color: '#374151' }}>
                        {b.rawName} → <strong>{b.humanoid}</strong> [{b.source}]
                      </div>
                    ))}
                  </div>
                  {glbReport.unmappedBoneNames.length > 0 && (
                    <div style={{ padding: 8, background: '#fff', border: '1px solid #e5e7eb', borderRadius: 4, maxHeight: 150, overflowY: 'auto' }}>
                      <div style={{ fontSize: 11, fontWeight: 600, color: '#b45309', marginBottom: 4 }}>
                        未映射/将剥离节点 ({glbReport.unmappedBoneNames.length})
                      </div>
                      {glbReport.unmappedBoneNames.slice(0, 80).map((name, i) => (
                        <div key={`${name}-${i}`} style={{ fontSize: 11, fontFamily: 'monospace', color: '#6b7280' }}>
                          {name}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* GLB 清洗规则 */}
          <div style={{ padding: 12, borderRadius: 6, border: '1px solid #e5e7eb', background: '#ffffff' }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#111827', marginBottom: 8 }}>
              {t.cleanerCleanOptionsTitle}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(215px, 1fr))', gap: 6, fontSize: 12, color: '#374151' }}>
              {(
                [
                  ['stripScaleTracks', '剥离破坏重定向的 .scale 缩放轨道'],
                  ['fixNaNAndQuats', '修复 NaN / 非单位四元数并对齐半球'],
                  ['stripOrphanAndJunkTracks', '剔除孤立节点、非人形垃圾与多余网格'],
                  ['fixTimestamps', '修复乱序/重复时间戳并归零起点'],
                  ['normalizeScaleAndAxes', '自动修正 cm(100x) 比例与 Z-Up 轴向'],
                  ['extractExpressions', '提取 VRMA / Morph 面部表情轨'],
                ] as Array<[keyof GlbCleanOptions, string]>
              ).map(([key, label]) => (
                <label key={key} style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={Boolean(glbOpts[key])}
                    onChange={(e) => setGlbOpts((prev) => ({ ...prev, [key]: e.target.checked }))}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>

          {/* 清洗后导出操作 */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
            <button
              type="button"
              disabled={isBusy || glbReport.clips.length === 0}
              onClick={() => handleCleanGlbExport('vrma')}
              style={{
                padding: '9px 10px',
                background: '#1677ff',
                color: '#ffffff',
                border: 'none',
                borderRadius: 4,
                fontSize: 12,
                fontWeight: 600,
                cursor: isBusy || glbReport.clips.length === 0 ? 'not-allowed' : 'pointer',
              }}
            >
              {busyAction === 'export_vrma' ? t.exportingVrma : t.cleanerBtnCleanVrma}
            </button>
            <button
              type="button"
              disabled={isBusy || glbReport.clips.length === 0}
              onClick={() => handleCleanGlbExport('glb')}
              style={{
                padding: '9px 10px',
                background: '#ffffff',
                color: '#111827',
                border: '1px solid #d1d5db',
                borderRadius: 4,
                fontSize: 12,
                fontWeight: 600,
                cursor: isBusy || glbReport.clips.length === 0 ? 'not-allowed' : 'pointer',
              }}
            >
              {busyAction === 'export_glb' ? t.exportingGlb : t.cleanerBtnCleanGlb}
            </button>
            <button
              type="button"
              disabled={isBusy || glbReport.clips.length === 0}
              onClick={() => handleCleanGlbExport('vmd')}
              style={{
                padding: '9px 10px',
                background: '#059669',
                color: '#ffffff',
                border: 'none',
                borderRadius: 4,
                fontSize: 12,
                fontWeight: 600,
                cursor: isBusy || glbReport.clips.length === 0 ? 'not-allowed' : 'pointer',
              }}
            >
              {busyAction === 'export_vmd' ? t.exportingVmd : t.cleanerBtnGlbToVmd}
            </button>
            <button
              type="button"
              disabled={isBusy || glbReport.clips.length === 0}
              onClick={handleSendGlbToBaker}
              style={{
                padding: '9px 10px',
                background: '#111827',
                color: '#ffffff',
                border: 'none',
                borderRadius: 4,
                fontSize: 12,
                fontWeight: 600,
                cursor: isBusy || glbReport.clips.length === 0 ? 'not-allowed' : 'pointer',
              }}
            >
              {t.cleanerBtnSendGlbToBaker}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
