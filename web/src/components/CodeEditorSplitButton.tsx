import { useState } from 'react';
import { codeEditorStore } from '../state/code-editor-store';
import { SinkIconButton, SinkPopup } from './primitives';

/** The Code Editor's split button: one file again, or a menu with Split right and Split down. */
export function SplitButton({
  projectId,
  canSplit,
  isSplit,
  direction,
}: {
  projectId: string;
  canSplit: boolean;
  isSplit: boolean;
  direction: 'right' | 'down';
}) {
  const [splitMenuOpen, setSplitMenuOpen] = useState(false);
  return (
    <div style={{ position: 'relative' }}>
      <SinkIconButton
        icon="split"
        size="M"
        tone="quiet"
        active={isSplit || splitMenuOpen}
        label="Split view"
        disabled={!canSplit}
        onClick={() => {
          if (isSplit) {
            codeEditorStore.setSplit(projectId, null);
          } else {
            setSplitMenuOpen((v) => !v);
          }
        }}
      />
      {splitMenuOpen ? (
        <div style={{ position: 'absolute', top: 36, right: 0, zIndex: 350 }}>
          <SinkPopup
            width={170}
            ariaLabel="Split view"
            onClose={() => setSplitMenuOpen(false)}
            items={[
              {
                id: 'split-right',
                label: 'Split right',
                chosen: direction === 'right',
                onClick: () => {
                  setSplitMenuOpen(false);
                  codeEditorStore.setSplit(projectId, 'right');
                },
              },
              {
                id: 'split-down',
                label: 'Split down',
                chosen: direction === 'down',
                onClick: () => {
                  setSplitMenuOpen(false);
                  codeEditorStore.setSplit(projectId, 'down');
                },
              },
            ]}
          />
        </div>
      ) : null}
    </div>
  );
}
