// src/components/DropZoneSection/SourceRigCalibration.tsx
import React from 'react';
import type { I18nTexts } from '../../i18n';
import type {
    SourceRetargetOptions,
    SourceSkeletonProfile,
    TargetPmxProfile,
} from '../../utils/pointCloudBaker';

interface SourceRigCalibrationProps {
  t: I18nTexts;
  options: SourceRetargetOptions;
  sourceProfile: SourceSkeletonProfile | null;
  targetPmxProfile: TargetPmxProfile | null;
  disabled: boolean;
  onChange: (patch: Partial<SourceRetargetOptions>) => void;
}

const PRESET_HEIGHT_PATCH: Record<string, Partial<SourceRetargetOptions>> = {
  auto: { sourceHeightMode: 'auto', sourceBodyPreset: 'auto' },
  custom: { sourceHeightMode: 'custom', sourceBodyPreset: 'auto' },
  smpl_human: { sourceHeightMode: 'custom', sourceBodyPreset: 'smpl_human', sourceHeightMeters: 1.72 },
  western_tall: { sourceHeightMode: 'custom', sourceBodyPreset: 'western_tall', sourceHeightMeters: 1.85 },
  anime: { sourceHeightMode: 'custom', sourceBodyPreset: 'anime', sourceHeightMeters: 1.55 },
};

export const SourceRigCalibration: React.FC<SourceRigCalibrationProps> = ({
  t,
  options,
  sourceProfile,
  targetPmxProfile,
  disabled,
  onChange,
}) => {
  const selectValue =
    options.sourceBodyPreset !== 'auto' ? options.sourceBodyPreset : options.sourceHeightMode;

  return (
    <div
      style={{
        marginTop: 8,
        padding: '8px 10px',
        background: '#f8fafc',
        border: '1px solid #e2e8f0',
        borderRadius: 4,
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        fontSize: 11,
        color: '#334155',
      }}
    >
      <div style={{ fontWeight: 700, color: '#0f172a' }}>{t.sourceRigSectionTitle}</div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <span>{t.sourceHeightModeLabel}</span>
        <select
          disabled={disabled}
          value={selectValue}
          onChange={(e) => {
            const patch = PRESET_HEIGHT_PATCH[e.target.value];
            if (patch) onChange(patch);
          }}
          style={{
            fontSize: 11,
            padding: '2px 6px',
            border: '1px solid #cbd5e1',
            borderRadius: 3,
            background: '#ffffff',
          }}
        >
          <option value="auto">{t.sourceHeightAuto}</option>
          <option value="smpl_human">{t.sourceHeightSmpl}</option>
          <option value="western_tall">{t.sourceHeightWestern}</option>
          <option value="anime">{t.sourceHeightAnime}</option>
          <option value="custom">{t.sourceHeightCustom}</option>
        </select>
      </div>

      {options.sourceBodyPreset === 'auto' && options.sourceHeightMode === 'custom' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input
            type="range"
            min={1.1}
            max={2.25}
            step={0.01}
            disabled={disabled}
            value={options.sourceHeightMeters}
            onChange={(e) => onChange({ sourceHeightMeters: Number(e.target.value) })}
            style={{ flex: 1 }}
          />
          <strong style={{ fontFamily: 'monospace', color: '#1677ff', minWidth: 42 }}>
            {options.sourceHeightMeters.toFixed(2)}m
          </strong>
        </div>
      )}

      <label
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 5,
          cursor: disabled ? 'not-allowed' : 'pointer',
        }}
      >
        <input
          type="checkbox"
          disabled={disabled}
          checked={options.retargetScaleToPmx}
          onChange={(e) => onChange({ retargetScaleToPmx: e.target.checked })}
        />
        <span>{t.retargetScaleToPmxLabel}</span>
      </label>

      {sourceProfile && targetPmxProfile && (
        <div
          style={{
            padding: '4px 6px',
            background: '#eff6ff',
            border: '1px solid #bfdbfe',
            borderRadius: 3,
            fontFamily: 'monospace',
            fontSize: 10,
            color: '#1e3a8a',
            lineHeight: 1.45,
          }}
        >
          {t.sourceVsTargetSummary(
            sourceProfile.heightMeters.toFixed(2),
            sourceProfile.shoulderToArm.toFixed(2),
            targetPmxProfile.heightMmd.toFixed(1),
            targetPmxProfile.legSpanMmd.toFixed(1),
            targetPmxProfile.shoulderToArm.toFixed(2)
          )}
        </div>
      )}
    </div>
  );
};
