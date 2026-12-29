import { useEffect, useRef } from 'react';
import { MODULE_REGISTRY, PANEL_REGISTRY, type PanelId } from '@sink/shared';
import { getPanelFailure, subscribePanelFailures } from '../../state/panel-failures';
import { useSink } from '../../state/store';
import { useEditLayout } from './EditLayoutContext';

/**
 * MODULES.md "Failures": when a Module fails while none of its Panels is shown in full, Sink sends a notification
 * (if Notify when a Module fails is On). It stays until the user clears it. A Module shown in full already shows
 * its failure in its Panel, so no notification then. Core Panels are not Modules and send none.
 */
export function ModuleFailureNotifier() {
  const sink = useSink();
  const edit = useEditLayout();
  const shownInFullRef = useRef(edit.invariants.isPanelShownInFull);
  shownInFullRef.current = edit.invariants.isPanelShownInFull;
  const notifyRef = useRef(sink.notifyModuleFailed);
  notifyRef.current = sink.notifyModuleFailed;

  useEffect(() => {
    // Failures already told about; cleared on Restart so a new failure is told again.
    const told = new Set<PanelId>();
    const check = () => {
      for (const panelId of Object.keys(PANEL_REGISTRY) as PanelId[]) {
        const failure = getPanelFailure(panelId);
        if (!failure) {
          told.delete(panelId);
          continue;
        }
        if (told.has(panelId)) continue;
        told.add(panelId);
        const moduleId = PANEL_REGISTRY[panelId].moduleId;
        if (PANEL_REGISTRY[panelId].category !== 'module' || !moduleId) continue;
        const modulePanels = (Object.keys(PANEL_REGISTRY) as PanelId[]).filter(
          (id) => PANEL_REGISTRY[id].moduleId === moduleId,
        );
        const inView = !document.hidden && modulePanels.some((id) => shownInFullRef.current(id));
        if (inView) continue;
        notifyRef.current(MODULE_REGISTRY[moduleId].label, failure.message);
      }
    };
    check();
    return subscribePanelFailures(check);
  }, []);

  return null;
}
