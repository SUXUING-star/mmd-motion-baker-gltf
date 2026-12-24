// src/components/DropZoneSection/MotionDropCard.tsx
import React, { useRef } from 'react';
import type { I18nTexts } from '../../i18n';
import { filterMotionFiles, scanFilesFromDataTransfer } from './fileDropUtils';

interface MotionDropCardProps {
  t: I18nTexts;
  isCameraMode: boolean;
  fileName: string | null;
  vmdEntryCount: number;
  disabled: boolean;
  onSelectFiles: (files: File[], target: 'motion' | 'camera', mode: 'auto' | 'replace' | 'append') => Promise<void>;
}

export const MotionDropCard: React.FC<MotionDropCardProps> = ({
  t,
  isCameraMode,
  fileName,
  vmdEntryCount,
  disabled,
  onSelectFiles,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);

  const title = !isCameraMode && vmdEntryCount > 1
    ? t.vmdMultiLoaded(vmdEntryCount)
    : fileName
      ? t.vmdLoaded(fileName)
      : isCameraMode
        ? t.cameraVmdPlaceholder
        : t.vmdPlaceholder;

  const handleChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (raw.length === 0) return;

    const matched = filterMotionFiles(raw, isCameraMode);
    if (matched.length === 0) {
      alert(t.vmdAlert);
      return;
    }
    await onSelectFiles(matched, isCameraMode ? 'camera' : 'motion', 'auto');
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (disabled) return;

    const raw = await scanFilesFromDataTransfer(e.dataTransfer);
    const matched = filterMotionFiles(raw, isCameraMode);
    if (matched.length === 0) {
      alert(t.vmdNotFoundAlert);
      return;
    }
    await onSelectFiles(matched, isCameraMode ? 'camera' : 'motion', 'auto');
  };

  return (
    <>
      <div style={{ fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 6 }}>
        {isCameraMode ? t.vmdCameraTitle : t.vmdMotionTitle}
      </div>
      <input
        ref={inputRef}
        type="file"
        multiple={!isCameraMode}
        accept={isCameraMode ? '.vmd' : '.vmd,.glb,.gltf,.vrma,.fbx,.npy,.bvh,.anim,.json'}
        onChange={(e) => void handleChange(e)}
        style={{ display: 'none' }}
      />
      <div
        onClick={() => !disabled && inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onDrop={handleDrop}
        style={{
          padding: '16px 12px',
          border: '1px dashed #1677ff',
          borderRadius: 4,
          background: 'transparent',
          cursor: disabled ? 'not-allowed' : 'pointer',
          textAlign: 'center',
        }}
      >
        <div style={{ fontSize: 12, fontWeight: 600, color: '#1677ff', marginBottom: 4 }}>
          {title}
        </div>
        <div style={{ fontSize: 10, color: '#9ca3af' }}>{t.vmdHint}</div>
      </div>
    </>
  );
};
