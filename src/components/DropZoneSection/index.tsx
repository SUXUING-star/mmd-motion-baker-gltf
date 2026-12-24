// src/components/DropZoneSection/index.tsx
import React from 'react';
import type { MmdPipeline } from '../../hooks/useMmdPipeline';
import type { I18nTexts } from '../../i18n';
import { CleanerTips } from './CleanerTips';
import { ModeTabs } from './ModeTabs';
import { MotionDropCard } from './MotionDropCard';
import { PmxDropCard } from './PmxDropCard';
import { SourceRigCalibration } from './SourceRigCalibration';
import { VmdTrackList } from './VmdTrackList';

interface DropZoneSectionProps {
  t: I18nTexts;
  pipeline: MmdPipeline;
}

export const DropZoneSection: React.FC<DropZoneSectionProps> = ({ t, pipeline }) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
    <ModeTabs
      t={t}
      mode={pipeline.bakeTargetType}
      disabled={pipeline.processing}
      onChange={pipeline.setBakeTargetType}
    />

    {pipeline.bakeTargetType === 'cleaner' ? (
      <CleanerTips t={t} />
    ) : (
      <>
        <PmxDropCard
          t={t}
          customPmxName={pipeline.customPmxFile?.name ?? null}
          disabled={pipeline.processing}
          onSelectPmx={pipeline.selectPmx}
          onResetPmx={pipeline.resetPmx}
        />

        <div>
          <MotionDropCard
            t={t}
            isCameraMode={pipeline.bakeTargetType === 'camera'}
            fileName={pipeline.vmdFile?.name ?? null}
            vmdEntryCount={pipeline.vmdEntries.length}
            disabled={pipeline.processing}
            onSelectFiles={pipeline.selectMotionFiles}
          />

          {pipeline.bakeTargetType === 'motion' && (
            <>
              <VmdTrackList
                t={t}
                entries={pipeline.vmdEntries}
                skippedCameraNames={pipeline.skippedCameraNames}
                disabled={pipeline.processing}
                onAppendFiles={(files) => pipeline.selectMotionFiles(files, 'motion', 'append')}
                onRemoveEntry={pipeline.removeVmdEntry}
                onClearAll={pipeline.clearVmdFiles}
              />

              {pipeline.vmdEntries.length === 0 && (
                <SourceRigCalibration
                  t={t}
                  options={pipeline.sourceRetargetOptions}
                  sourceProfile={pipeline.sourceProfile}
                  targetPmxProfile={pipeline.targetPmxProfile}
                  disabled={pipeline.processing}
                  onChange={pipeline.updateSourceRetargetOptions}
                />
              )}
            </>
          )}
        </div>
      </>
    )}
  </div>
);
