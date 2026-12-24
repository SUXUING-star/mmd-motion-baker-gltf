// src/components/DropZoneSection/VmdTrackList.tsx
import React, { useRef } from 'react';
import type { I18nTexts } from '../../i18n';
import type { VmdFileSummary, VmdTrackRole } from '../../utils/vmdMerger';
import { filterMotionFiles } from './fileDropUtils';

interface VmdTrackListProps {
  t: I18nTexts;
  entries: VmdFileSummary[];
  skippedCameraNames: string[];
  disabled: boolean;
  onAppendFiles: (files: File[]) => Promise<void>;
  onRemoveEntry: (index: number) => void;
  onClearAll: () => void;
}

const ROLE_BADGE_STYLE: Record<VmdTrackRole, { bg: string; color: string; border: string }> = {
  motion: { bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' },
  motion_face: { bg: '#eef2ff', color: '#4338ca', border: '#c7d2fe' },
  face: { bg: '#f5f3ff', color: '#6d28d9', border: '#ddd6fe' },
  lip: { bg: '#fff1f2', color: '#be123c', border: '#fecdd3' },
  face_lip: { bg: '#fdf4ff', color: '#a21caf', border: '#f5d0fe' },
  camera: { bg: '#fffbeb', color: '#b45309', border: '#fde68a' },
  empty: { bg: '#f3f4f6', color: '#6b7280', border: '#e5e7eb' },
};

export const VmdTrackList: React.FC<VmdTrackListProps> = ({
  t,
  entries,
  skippedCameraNames,
  disabled,
  onAppendFiles,
  onRemoveEntry,
  onClearAll,
}) => {
  const appendInputRef = useRef<HTMLInputElement>(null);

  if (entries.length === 0) return null;

  const handleAppend = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (raw.length === 0) return;

    const matched = filterMotionFiles(raw, false);
    if (matched.length === 0) {
      alert(t.vmdNotFoundAlert);
      return;
    }
    await onAppendFiles(matched);
  };

  return (
    <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 5 }}>
      <input
        ref={appendInputRef}
        type="file"
        multiple
        accept=".vmd"
        onChange={(e) => void handleAppend(e)}
        style={{ display: 'none' }}
      />

      {entries.map((entry, idx) => {
        const badgeStyle = ROLE_BADGE_STYLE[entry.role] || ROLE_BADGE_STYLE.empty;
        return (
          <div
            key={`${entry.name}-${idx}`}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
              padding: '5px 7px',
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: 4,
              fontSize: 11,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
              <span
                style={{
                  flexShrink: 0,
                  padding: '1px 5px',
                  borderRadius: 3,
                  fontSize: 10,
                  fontWeight: 700,
                  background: badgeStyle.bg,
                  color: badgeStyle.color,
                  border: `1px solid ${badgeStyle.border}`,
                }}
              >
                {t.vmdRoleLabels[entry.role] || entry.role}
              </span>
              <span
                title={entry.name}
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  color: '#1e293b',
                  fontWeight: 500,
                }}
              >
                {entry.name}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              <span style={{ fontSize: 10, color: '#64748b', fontFamily: 'monospace' }}>
                {entry.uniqueBones > 0 ? `${entry.uniqueBones}骨 ` : ''}
                {entry.uniqueMorphs > 0 ? `${entry.uniqueMorphs}表情` : ''}
              </span>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onRemoveEntry(idx)}
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: '#94a3b8',
                  cursor: disabled ? 'not-allowed' : 'pointer',
                  padding: '0 2px',
                  fontSize: 13,
                  lineHeight: 1,
                }}
              >
                ×
              </button>
            </div>
          </div>
        );
      })}

      {skippedCameraNames.length > 0 && (
        <div style={{ fontSize: 10, color: '#b45309', padding: '2px 4px' }}>
          {t.vmdSkippedCameraTip(skippedCameraNames.join(', '))}
        </div>
      )}

      <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
        <button
          type="button"
          disabled={disabled}
          onClick={() => appendInputRef.current?.click()}
          style={{
            flex: 1,
            padding: '4px 8px',
            fontSize: 11,
            fontWeight: 600,
            color: '#1677ff',
            background: '#eff6ff',
            border: '1px solid #bfdbfe',
            borderRadius: 3,
            cursor: disabled ? 'not-allowed' : 'pointer',
          }}
        >
          {t.vmdAppendBtn}
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={onClearAll}
          style={{
            padding: '4px 8px',
            fontSize: 11,
            color: '#64748b',
            background: '#ffffff',
            border: '1px solid #d1d5db',
            borderRadius: 3,
            cursor: disabled ? 'not-allowed' : 'pointer',
          }}
        >
          {t.vmdClearAllBtn}
        </button>
      </div>
    </div>
  );
};
