// src/components/DropZoneSection/CleanerTips.tsx
import React from 'react';
import type { I18nTexts } from '../../i18n';

interface CleanerTipsProps {
  t: I18nTexts;
}

export const CleanerTips: React.FC<CleanerTipsProps> = ({ t }) => (
  <div
    style={{
      padding: '12px',
      borderRadius: 6,
      border: '1px solid #ccfbf1',
      background: '#f0fdfa',
      fontSize: 11,
      color: '#134e4a',
      lineHeight: 1.6,
    }}
  >
    <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 8, color: '#0f766e' }}>
      {t.cleanerLeftTipTitle}
    </div>
    <ul style={{ margin: 0, paddingLeft: 16, display: 'flex', flexDirection: 'column', gap: 6 }}>
      {t.cleanerLeftTips.map((tip, i) => (
        <li key={i}>{tip}</li>
      ))}
    </ul>
  </div>
);
