// src/components/ClipSection/HandSemanticFixBar.tsx
import React, { useMemo, useRef } from 'react';
import type { HandSemanticFixController, TimelineController } from '../../hooks/useMmdPipeline';
import type { I18nTexts } from '../../i18n';
import type {
    HandSemanticFixMode,
    ReferenceRigPreset,
} from '../../utils/handSemanticFix';

interface HandSemanticFixBarProps {
  t: I18nTexts;
  timeline: TimelineController;
  handSemanticFix: HandSemanticFixController;
  onTestExportVrma?: () => void;
  disabled?: boolean;
}

const CHART_W = 640;
const CHART_H = 88;
const CHART_PAD_Y = 8;

export const HandSemanticFixBar: React.FC<HandSemanticFixBarProps> = ({
  t,
  timeline,
  handSemanticFix,
  onTestExportVrma,
  disabled = false,
}) => {
  const {
    config,
    report,
    isVmdMode,
    sourcePmxName,
    loadingSourcePmx,
    followTrimRange,
    isAnalyzed,
    effectiveRange,
    setFollowTrimRange,
    lockCurrentRange,
    selectSourcePmx,
    runDetect,
    runTestFix,
    updateConfig,
    resetConfig,
  } = handSemanticFix;

  const fileInputRef = useRef<HTMLInputElement>(null);

  const chartData = useMemo(() => {
    if (!report || report.frames.length < 2) return null;
    const rows = report.frames;
    let maxGap = 0.25;
    for (const r of rows) {
      if (r.sourceGapM > maxGap) maxGap = r.sourceGapM;
      if (r.targetGapM > maxGap) maxGap = r.targetGapM;
      if (r.fixedGapM > maxGap) maxGap = r.fixedGapM;
    }
    maxGap = Math.min(1.2, maxGap * 1.12);

    const span = Math.max(1, rows.length - 1);
    const toX = (idx: number) => (idx / span) * CHART_W;
    const toY = (val: number) =>
      CHART_PAD_Y + (1 - Math.max(0, Math.min(1, val / maxGap))) * (CHART_H - CHART_PAD_Y * 2);

    const step = Math.max(1, Math.floor(rows.length / 260));
    const srcPts: string[] = [];
    const tgtPts: string[] = [];
    const fixPts: string[] = [];

    for (let i = 0; i < rows.length; i += step) {
      const x = toX(i).toFixed(1);
      srcPts.push(`${i === 0 ? 'M' : 'L'} ${x} ${toY(rows[i].sourceGapM).toFixed(1)}`);
      tgtPts.push(`${i === 0 ? 'M' : 'L'} ${x} ${toY(rows[i].targetGapM).toFixed(1)}`);
      fixPts.push(`${i === 0 ? 'M' : 'L'} ${x} ${toY(rows[i].fixedGapM).toFixed(1)}`);
    }
    const last = rows.length - 1;
    srcPts.push(`L ${CHART_W} ${toY(rows[last].sourceGapM).toFixed(1)}`);
    tgtPts.push(`L ${CHART_W} ${toY(rows[last].targetGapM).toFixed(1)}`);
    fixPts.push(`L ${CHART_W} ${toY(rows[last].fixedGapM).toFixed(1)}`);

    const makeBands = (pred: (r: (typeof rows)[number]) => boolean) => {
      const bands: Array<{ x0: number; w: number }> = [];
      let start: number | null = null;
      for (let i = 0; i < rows.length; i++) {
        if (pred(rows[i]) && start === null) start = i;
        if ((!pred(rows[i]) || i === rows.length - 1) && start !== null) {
          const end = pred(rows[i]) ? i : i - 1;
          const x0 = toX(start);
          const x1 = toX(Math.min(last, end + 1));
          bands.push({ x0, w: Math.max(2, x1 - x0) });
          start = null;
        }
      }
      return bands;
    };

    const playheadIdx = timeline.currentFrame - report.analyzedStart;
    const playheadX =
      playheadIdx >= 0 && playheadIdx < rows.length ? toX(playheadIdx) : null;

    return {
      maxGap,
      srcPath: srcPts.join(' '),
      tgtPath: tgtPts.join(' '),
      fixPath: fixPts.join(' '),
      contactBands: makeBands((r) => r.isContact && !r.isCrossing),
      crossBands: makeBands((r) => r.isCrossing),
      playheadX,
      thresholdY: toY(config.contactThreshold),
    };
  }, [report, timeline.currentFrame, config.contactThreshold]);

  const currentMetric = useMemo(() => {
    if (!report) return null;
    const idx = timeline.currentFrame - report.analyzedStart;
    if (idx < 0 || idx >= report.frames.length) return null;
    return report.frames[idx];
  }, [report, timeline.currentFrame]);

  const handleChartClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!report || disabled) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const targetFrame = Math.round(
      report.analyzedStart + ratio * Math.max(1, report.analyzedEnd - report.analyzedStart)
    );
    timeline.seek(targetFrame);
  };

  const sourceKindText =
    report?.sourceKind === 'uploaded_pmx'
      ? t.handFixSourceKindPmx
      : report?.sourceKind === 'non_vmd_source'
        ? t.handFixSourceKindNonVmd
        : t.handFixSourceKindRig;

  return (
    <div
      style={{
        marginTop: 12,
        padding: 10,
        background: config.enabled ? '#f0fdf9' : '#fffdf7',
        borderRadius: 6,
        border: config.enabled
          ? '1px dashed #14b8a6'
          : report && report.crossingFrames > 0
            ? '1px dashed #ef4444'
            : '1px dashed #f59e0b',
      }}
    >
      {/* 头部操作栏 */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 6,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: '#0f172a' }}>
            {t.handFixTitle}
          </span>
          <span
            style={{
              fontSize: 10,
              fontWeight: 700,
              color: '#92400e',
              background: '#fef3c7',
              padding: '1px 6px',
              borderRadius: 4,
            }}
          >
            {t.handFixBadgeTest}
          </span>
          {config.enabled && (
            <span
              style={{
                fontSize: 10,
                fontWeight: 700,
                color: '#0f766e',
                background: '#ccfbf1',
                padding: '1px 6px',
                borderRadius: 4,
              }}
            >
              {t.handFixBadgeOn}
            </span>
          )}
          {report && report.crossingFrames > 0 && (
            <span
              style={{
                fontSize: 10,
                fontWeight: 700,
                color: '#b91c1c',
                background: '#fee2e2',
                padding: '1px 6px',
                borderRadius: 4,
              }}
            >
              {t.handFixCrossingBadge(report.crossingFrames)}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            disabled={disabled || loadingSourcePmx}
            onClick={runDetect}
            style={{
              padding: '4px 10px',
              fontSize: 11,
              fontWeight: 600,
              color: '#92400e',
              background: '#fef3c7',
              border: '1px solid #f59e0b',
              borderRadius: 4,
              cursor: disabled || loadingSourcePmx ? 'not-allowed' : 'pointer',
            }}
          >
            {t.handFixBtnDetect}
          </button>

          {!config.enabled ? (
            <button
              type="button"
              disabled={disabled || loadingSourcePmx}
              onClick={runTestFix}
              style={{
                padding: '4px 10px',
                fontSize: 11,
                fontWeight: 700,
                color: '#ffffff',
                background: '#0d9488',
                border: 'none',
                borderRadius: 4,
                cursor: disabled || loadingSourcePmx ? 'not-allowed' : 'pointer',
              }}
            >
              {t.handFixBtnApplyTest}
            </button>
          ) : (
            <button
              type="button"
              disabled={disabled}
              onClick={() => updateConfig({ enabled: false })}
              style={{
                padding: '4px 10px',
                fontSize: 11,
                fontWeight: 600,
                color: '#0f766e',
                background: '#ffffff',
                border: '1px solid #14b8a6',
                borderRadius: 4,
                cursor: disabled ? 'not-allowed' : 'pointer',
              }}
            >
              {t.handFixBtnDisableFix}
            </button>
          )}

          {report && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => timeline.seek(report.worstFrame)}
              style={{
                padding: '4px 8px',
                fontSize: 11,
                fontWeight: 600,
                color: '#be123c',
                background: '#fff1f2',
                border: '1px solid #fda4af',
                borderRadius: 4,
                cursor: disabled ? 'not-allowed' : 'pointer',
              }}
            >
              {t.handFixBtnJumpWorst(report.worstFrame)}
            </button>
          )}

          {config.enabled && onTestExportVrma && (
            <button
              type="button"
              disabled={disabled}
              onClick={onTestExportVrma}
              style={{
                padding: '4px 10px',
                fontSize: 11,
                fontWeight: 700,
                color: '#ffffff',
                background: '#1677ff',
                border: 'none',
                borderRadius: 4,
                cursor: disabled ? 'not-allowed' : 'pointer',
              }}
            >
              {t.handFixBtnExportTest}
            </button>
          )}

          <button
            type="button"
            disabled={disabled || (!config.enabled && !isAnalyzed)}
            onClick={resetConfig}
            style={{
              padding: '4px 8px',
              fontSize: 11,
              fontWeight: 600,
              color: '#475569',
              background: '#f8fafc',
              border: '1px solid #cbd5e1',
              borderRadius: 4,
              cursor: disabled || (!config.enabled && !isAnalyzed) ? 'not-allowed' : 'pointer',
              opacity: config.enabled || isAnalyzed ? 1 : 0.6,
            }}
          >
            {t.handFixBtnReset}
          </button>
        </div>
      </div>

      <div style={{ marginTop: 4, fontSize: 11, color: '#64748b', lineHeight: 1.4 }}>
        {isVmdMode ? t.handFixHintVmd : t.handFixHintNonVmd}
      </div>

      {/* VMD 模式：可选上传原版参考 PMX 或选择参考骨架比例 */}
      {isVmdMode && (
        <div
          style={{
            marginTop: 8,
            padding: '6px 8px',
            background: '#ffffff',
            borderRadius: 4,
            border: '1px solid #e2e8f0',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 10,
            fontSize: 11,
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".pmx"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0] || null;
              e.target.value = '';
              void selectSourcePmx(f);
            }}
          />
          <button
            type="button"
            disabled={disabled || loadingSourcePmx}
            onClick={() => fileInputRef.current?.click()}
            style={{
              padding: '3px 9px',
              fontSize: 11,
              fontWeight: 600,
              color: '#1d4ed8',
              background: '#eff6ff',
              border: '1px solid #93c5fd',
              borderRadius: 4,
              cursor: disabled || loadingSourcePmx ? 'not-allowed' : 'pointer',
            }}
          >
            {loadingSourcePmx ? t.handFixSourcePmxLoading : t.handFixSourcePmxBtn}
          </button>

          {sourcePmxName ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontFamily: 'monospace', color: '#1d4ed8', fontWeight: 600 }}>
                {sourcePmxName}
              </span>
              <button
                type="button"
                disabled={disabled || loadingSourcePmx}
                onClick={() => void selectSourcePmx(null)}
                style={{
                  padding: '2px 6px',
                  fontSize: 10,
                  color: '#ef4444',
                  background: '#fef2f2',
                  border: '1px solid #fca5a5',
                  borderRadius: 4,
                  cursor: disabled || loadingSourcePmx ? 'not-allowed' : 'pointer',
                }}
              >
                {t.handFixSourcePmxClear}
              </button>
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <label style={{ fontWeight: 600, color: '#334155' }}>
                  {t.handFixRefPresetLabel}:
                </label>
                <select
                  value={config.refPreset}
                  disabled={disabled}
                  onChange={(e) =>
                    updateConfig({ refPreset: e.target.value as ReferenceRigPreset })
                  }
                  style={{
                    padding: '2px 6px',
                    fontSize: 11,
                    borderRadius: 4,
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                  }}
                >
                  <option value="tda_female">{t.handFixRefPresetTda}</option>
                  <option value="tall_adult">{t.handFixRefPresetTall}</option>
                  <option value="male">{t.handFixRefPresetMale}</option>
                  <option value="custom">{t.handFixRefPresetCustom}</option>
                </select>
              </div>
              {config.refPreset === 'custom' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <label>{t.handFixRefRatioLabel}:</label>
                  <input
                    type="range"
                    min={0.48}
                    max={1.1}
                    step={0.01}
                    disabled={disabled}
                    value={config.refShoulderToArmRatio}
                    onChange={(e) =>
                      updateConfig({ refShoulderToArmRatio: Number(e.target.value) })
                    }
                    style={{ width: 90 }}
                  />
                  <strong style={{ fontFamily: 'monospace', color: '#0f766e' }}>
                    {config.refShoulderToArmRatio.toFixed(2)}
                  </strong>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* 诊断报告与曲线图 */}
      {report && (
        <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px dashed #e2e8f0' }}>
          <div style={{ fontSize: 11, fontFamily: 'monospace', color: '#334155', marginBottom: 2 }}>
            {sourceKindText} ·{' '}
            {t.handFixRatioStat(
              report.sourceShoulderToArm.toFixed(2),
              report.targetShoulderToArm.toFixed(2)
            )}
          </div>
          <div style={{ fontSize: 11, fontFamily: 'monospace', color: '#0f172a', fontWeight: 600 }}>
            {t.handFixSummaryStat(
              report.contactFrames,
              report.crossingFrames,
              report.driftFrames,
              report.improvedFrames,
              (report.avgGapErrorBeforeM * 100).toFixed(1),
              (report.avgGapErrorAfterM * 100).toFixed(1)
            )}
          </div>
          {currentMetric && (
            <div style={{ marginTop: 2, fontSize: 11, fontFamily: 'monospace', color: '#0f766e' }}>
              {t.handFixCurFrameStat(
                currentMetric.frame,
                (currentMetric.sourceGapM * 100).toFixed(1),
                (currentMetric.targetGapM * 100).toFixed(1),
                (currentMetric.fixedGapM * 100).toFixed(1),
                (currentMetric.gapErrBeforeM * 100).toFixed(1)
              )}
            </div>
          )}

          {chartData && (
            <div
              style={{
                marginTop: 6,
                padding: '6px 8px',
                background: '#ffffff',
                border: '1px solid #e2e8f0',
                borderRadius: 4,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: 10,
                  color: '#475569',
                  marginBottom: 4,
                  flexWrap: 'wrap',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  <span>
                    <strong style={{ color: '#0284c7' }}>---</strong> {t.handFixLegendOrig}
                  </span>
                  <span>
                    <strong style={{ color: '#ef4444' }}>—</strong> {t.handFixLegendTarget}
                  </span>
                  <span>
                    <strong style={{ color: '#10b981' }}>—</strong> {t.handFixLegendFixed}
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    <span
                      style={{
                        display: 'inline-block',
                        width: 10,
                        height: 8,
                        background: 'rgba(245, 158, 11, 0.25)',
                        border: '1px solid #f59e0b',
                      }}
                    />
                    {t.handFixLegendContact}
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    <span
                      style={{
                        display: 'inline-block',
                        width: 10,
                        height: 8,
                        background: 'rgba(239, 68, 68, 0.28)',
                        border: '1px solid #ef4444',
                      }}
                    />
                    {t.handFixLegendCross}
                  </span>
                </div>
                <span style={{ fontFamily: 'monospace' }}>
                  0 ~ {(chartData.maxGap * 100).toFixed(0)}cm
                </span>
              </div>

              <svg
                viewBox={`0 0 ${CHART_W} ${CHART_H}`}
                preserveAspectRatio="none"
                onClick={handleChartClick}
                style={{ width: '100%', height: 78, display: 'block', cursor: 'pointer' }}
              >
                {chartData.contactBands.map((b, i) => (
                  <rect
                    key={`c-${i}`}
                    x={b.x0}
                    y={0}
                    width={b.w}
                    height={CHART_H}
                    fill="rgba(245, 158, 11, 0.16)"
                  />
                ))}
                {chartData.crossBands.map((b, i) => (
                  <rect
                    key={`x-${i}`}
                    x={b.x0}
                    y={0}
                    width={b.w}
                    height={CHART_H}
                    fill="rgba(239, 68, 68, 0.22)"
                  />
                ))}
                <line
                  x1={0}
                  y1={chartData.thresholdY}
                  x2={CHART_W}
                  y2={chartData.thresholdY}
                  stroke="#fbbf24"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                  vectorEffect="non-scaling-stroke"
                />
                <path
                  d={chartData.srcPath}
                  fill="none"
                  stroke="#0284c7"
                  strokeWidth={1.6}
                  strokeDasharray="5 3"
                  vectorEffect="non-scaling-stroke"
                />
                <path
                  d={chartData.tgtPath}
                  fill="none"
                  stroke="#ef4444"
                  strokeWidth={1.5}
                  vectorEffect="non-scaling-stroke"
                />
                <path
                  d={chartData.fixPath}
                  fill="none"
                  stroke="#10b981"
                  strokeWidth={1.8}
                  vectorEffect="non-scaling-stroke"
                />
                {chartData.playheadX !== null && (
                  <line
                    x1={chartData.playheadX}
                    y1={0}
                    x2={chartData.playheadX}
                    y2={CHART_H}
                    stroke="#0f172a"
                    strokeWidth={1.5}
                    vectorEffect="non-scaling-stroke"
                  />
                )}
              </svg>
            </div>
          )}
        </div>
      )}

      {/* 区间与模式 */}
      <div
        style={{
          marginTop: 8,
          paddingTop: 8,
          borderTop: '1px dashed #e2e8f0',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 12,
          fontSize: 11,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <label style={{ fontWeight: 600, color: '#334155' }}>{t.handFixModeLabel}:</label>
          <select
            value={config.mode}
            disabled={disabled}
            onChange={(e) => updateConfig({ mode: e.target.value as HandSemanticFixMode })}
            style={{
              padding: '3px 6px',
              fontSize: 11,
              borderRadius: 4,
              border: '1px solid #cbd5e1',
              background: '#ffffff',
            }}
          >
            <option value="hybrid">{t.handFixModeHybrid}</option>
            <option value="contact">{t.handFixModeContact}</option>
            <option value="semantic">{t.handFixModeSemantic}</option>
          </select>
        </div>

        <span style={{ fontFamily: 'monospace', fontWeight: 600, color: '#0f766e' }}>
          {t.handFixRangeLabel(effectiveRange[0], effectiveRange[1])}
        </span>

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            color: '#334155',
            cursor: disabled ? 'not-allowed' : 'pointer',
          }}
        >
          <input
            type="checkbox"
            checked={followTrimRange}
            disabled={disabled}
            onChange={(e) => setFollowTrimRange(e.target.checked)}
          />
          {t.handFixFollowTrimLabel}
        </label>

        {followTrimRange && (
          <button
            type="button"
            disabled={disabled}
            onClick={lockCurrentRange}
            style={{
              padding: '2px 8px',
              fontSize: 10,
              fontWeight: 600,
              color: '#334155',
              background: '#ffffff',
              border: '1px solid #cbd5e1',
              borderRadius: 4,
              cursor: disabled ? 'not-allowed' : 'pointer',
            }}
          >
            {t.handFixBtnLockRange}
          </button>
        )}
      </div>

      {/* 滑块参数 */}
      <div
        style={{
          marginTop: 8,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))',
          gap: 8,
          fontSize: 11,
        }}
      >
        <div style={{ padding: '5px 8px', background: '#ffffff', borderRadius: 4, border: '1px solid #e2e8f0' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
            <span>{t.handFixStrengthLabel}</span>
            <strong style={{ fontFamily: 'monospace', color: '#0f766e' }}>
              {Math.round(config.strength * 100)}%
            </strong>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            disabled={disabled}
            value={config.strength}
            onChange={(e) => updateConfig({ strength: Number(e.target.value) })}
            style={{ width: '100%' }}
          />
        </div>

        <div style={{ padding: '5px 8px', background: '#ffffff', borderRadius: 4, border: '1px solid #e2e8f0' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
            <span>{t.handFixContactThLabel}</span>
            <strong style={{ fontFamily: 'monospace', color: '#b45309' }}>
              {(config.contactThreshold * 100).toFixed(0)}cm
            </strong>
          </div>
          <input
            type="range"
            min={0.06}
            max={0.32}
            step={0.01}
            disabled={disabled}
            value={config.contactThreshold}
            onChange={(e) => updateConfig({ contactThreshold: Number(e.target.value) })}
            style={{ width: '100%' }}
          />
        </div>

        <div style={{ padding: '5px 8px', background: '#ffffff', borderRadius: 4, border: '1px solid #e2e8f0' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
            <span>{t.handFixMinClearanceLabel}</span>
            <strong style={{ fontFamily: 'monospace', color: '#dc2626' }}>
              {(config.minClearanceM * 100).toFixed(1)}cm
            </strong>
          </div>
          <input
            type="range"
            min={0.02}
            max={0.14}
            step={0.005}
            disabled={disabled}
            value={config.minClearanceM}
            onChange={(e) => updateConfig({ minClearanceM: Number(e.target.value) })}
            style={{ width: '100%' }}
          />
        </div>

        <div style={{ padding: '5px 8px', background: '#ffffff', borderRadius: 4, border: '1px solid #e2e8f0' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
            <span>{t.handFixAnchorWeightLabel}</span>
            <strong style={{ fontFamily: 'monospace', color: '#0284c7' }}>
              {Math.round(config.anchorWeight * 100)}%
            </strong>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            disabled={disabled}
            value={config.anchorWeight}
            onChange={(e) => updateConfig({ anchorWeight: Number(e.target.value) })}
            style={{ width: '100%' }}
          />
        </div>

        <div style={{ padding: '5px 8px', background: '#ffffff', borderRadius: 4, border: '1px solid #e2e8f0' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
            <span>{t.handFixShoulderAssistLabel}</span>
            <strong style={{ fontFamily: 'monospace', color: '#6d28d9' }}>
              {Math.round(config.shoulderAssist * 100)}%
            </strong>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            disabled={disabled}
            value={config.shoulderAssist}
            onChange={(e) => updateConfig({ shoulderAssist: Number(e.target.value) })}
            style={{ width: '100%' }}
          />
        </div>

        <div style={{ padding: '5px 8px', background: '#ffffff', borderRadius: 4, border: '1px solid #e2e8f0' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
            <span>{t.handFixFeatherLabel}</span>
            <strong style={{ fontFamily: 'monospace', color: '#334155' }}>
              {config.featherFrames}F
            </strong>
          </div>
          <input
            type="range"
            min={0}
            max={20}
            step={1}
            disabled={disabled}
            value={config.featherFrames}
            onChange={(e) => updateConfig({ featherFrames: Number(e.target.value) })}
            style={{ width: '100%' }}
          />
        </div>
      </div>
    </div>
  );
};
