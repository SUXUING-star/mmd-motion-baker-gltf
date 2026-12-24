// src/components/DropZoneSection/ModeTabs.tsx
import React from 'react';
import type { BakeTargetType } from '../../hooks/useMmdPipeline';
import type { I18nTexts } from '../../i18n';

interface ModeTabsProps {
  t: I18nTexts;
  mode: BakeTargetType;
  disabled: boolean;
  onChange: (next: BakeTargetType) => void;
}

const TABS: Array<{ id: BakeTargetType; color: string; label: (t: I18nTexts) => string }> = [
  { id: 'motion', color: '#1677ff', label: (t) => t.bakeModeMotion },
  { id: 'camera', color: '#1677ff', label: (t) => t.bakeModeCamera },
  { id: 'cleaner', color: '#0f766e', label: (t) => t.bakeModeCleaner },
];

export const ModeTabs: React.FC<ModeTabsProps> = ({ t, mode, disabled, onChange }) => (
  <div style={{ display: 'flex', flexWrap: 'wrap', borderBottom: '1px solid #e5e7eb', paddingBottom: 6, gap: 8 }}>
    {TABS.map((tab) => {
      const active = mode === tab.id;
      return (
        <button
          key={tab.id}
          type="button"
          onClick={() => onChange(tab.id)}
          disabled={disabled}
          style={{
            background: 'none',
            border: 'none',
            padding: '4px 2px',
            fontSize: 12,
            fontWeight: active ? 600 : 400,
            color: active ? tab.color : '#6b7280',
            borderBottom: active ? `2px solid ${tab.color}` : '2px solid transparent',
            cursor: disabled ? 'not-allowed' : 'pointer',
            marginBottom: -7,
          }}
        >
          {tab.label(t)}
        </button>
      );
    })}
  </div>
);
