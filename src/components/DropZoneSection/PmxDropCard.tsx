// src/components/DropZoneSection/PmxDropCard.tsx
import React, { useRef } from 'react';
import type { I18nTexts } from '../../i18n';
import { scanFilesFromDataTransfer, splitPmxFiles } from './fileDropUtils';

interface PmxDropCardProps {
  t: I18nTexts;
  customPmxName: string | null;
  disabled: boolean;
  onSelectPmx: (pmxFile: File, extraFiles: File[]) => void;
  onResetPmx: () => void;
}

export const PmxDropCard: React.FC<PmxDropCardProps> = ({
  t,
  customPmxName,
  disabled,
  onSelectPmx,
  onResetPmx,
}) => {
  const pmxInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const handleFiles = (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    const { pmxFile, extraFiles } = splitPmxFiles(files);
    if (pmxFile) onSelectPmx(pmxFile, extraFiles);
    else alert(t.pmxAlert);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (disabled) return;
    handleFiles(await scanFilesFromDataTransfer(e.dataTransfer));
  };

  return (
    <div>
      <div style={{ fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 6 }}>
        {t.baseModel}
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onDrop={handleDrop}
        onClick={() => !disabled && pmxInputRef.current?.click()}
        style={{
          padding: '12px 10px',
          border: '1px dashed #d1d5db',
          borderRadius: 4,
          background: 'transparent',
          marginBottom: 8,
          textAlign: 'center',
          cursor: disabled ? 'not-allowed' : 'pointer',
        }}
      >
        <div style={{ fontSize: 12, fontWeight: 600, color: '#1677ff', marginBottom: 2 }}>
          {customPmxName ?? t.defaultModelName}
        </div>
        <div style={{ fontSize: 10, color: '#9ca3af' }}>{t.pmxDropSubHint}</div>
      </div>

      <div style={{ display: 'flex', gap: 6 }}>
        <input
          ref={pmxInputRef}
          type="file"
          accept=".pmx"
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
          style={{ display: 'none' }}
        />
        <input
          ref={folderInputRef}
          type="file"
          {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
          style={{ display: 'none' }}
        />
        <button
          type="button"
          onClick={() => pmxInputRef.current?.click()}
          disabled={disabled}
          style={{
            flex: 1,
            padding: '5px 8px',
            fontSize: 11,
            border: '1px solid #d9d9d9',
            borderRadius: 3,
            cursor: disabled ? 'not-allowed' : 'pointer',
            background: '#ffffff',
          }}
        >
          {t.customModel}
        </button>
        <button
          type="button"
          onClick={() => folderInputRef.current?.click()}
          disabled={disabled}
          style={{
            flex: 1,
            padding: '5px 8px',
            fontSize: 11,
            border: '1px solid #d9d9d9',
            borderRadius: 3,
            cursor: disabled ? 'not-allowed' : 'pointer',
            background: '#ffffff',
          }}
        >
          {t.selectFolder}
        </button>
        {customPmxName && (
          <button
            type="button"
            onClick={onResetPmx}
            disabled={disabled}
            style={{
              padding: '5px 8px',
              fontSize: 11,
              border: '1px solid #ff4d4f',
              color: '#ff4d4f',
              borderRadius: 3,
              cursor: disabled ? 'not-allowed' : 'pointer',
              background: '#ffffff',
            }}
          >
            {t.resetDefaultModel}
          </button>
        )}
      </div>
    </div>
  );
};
