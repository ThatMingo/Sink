import { SinkButton, SinkIconButton } from '../primitives';
import { useEditLayout } from './EditLayoutContext';

export function EditLayoutPanel() {
  const {
    isEditMode,
    savingEditMode,
    addPanelOpen,
    enterEditMode,
    saveEditMode,
    exitEditMode,
    toggleAddPanel,
  } = useEditLayout();

  if (!isEditMode) {
    return (
      <SinkIconButton icon="editLayout" size="L" label="Edit Layout" onClick={enterEditMode} />
    );
  }

  return (
    <div
      className="sink-edit-layout-pill"
      role="group"
      aria-label="Edit Layout controls"
      style={{
        height: 44,
        boxSizing: 'border-box',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 12,
        padding: '0 2px',
        border: '2px dashed var(--outline-dash)',
        borderRadius: 'var(--radius-pill)',
        flexShrink: 0,
      }}
    >
      <SinkButton
        kind="secondary"
        surface="panel"
        size="L"
        icon="plus"
        label="Add Panel"
        disabled={savingEditMode}
        onClick={(e) => toggleAddPanel(e.currentTarget)}
        style={addPanelOpen ? { background: 'var(--surface-5)' } : undefined}
      />
      <SinkIconButton
        icon="save"
        size="R"
        fill="var(--accent)"
        color="var(--on-accent)"
        label={savingEditMode ? 'Saving layout…' : 'Save'}
        disabled={savingEditMode}
        onClick={() => {
          void saveEditMode();
        }}
      />
      <SinkIconButton
        icon="x"
        size="R"
        fill="var(--destructive)"
        color="var(--on-destructive)"
        label="Exit"
        disabled={savingEditMode}
        onClick={exitEditMode}
        className="sink-edit-exit-btn"
      />
    </div>
  );
}
