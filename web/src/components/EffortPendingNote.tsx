import { useEffect } from 'react';
import type { HarnessId, HarnessModelOption } from '@sink/shared';
import { api } from '../state/api';

// The model and effort picker's line for a model whose effort levels the harness hasn't reported yet (CHAT.md: grayed
// out, and says why, until the harness has reported once; local-model recovery, plan PR 1). While the picker shows it,
// the harness is asked for them, so the slider is there before the first message (owner, 2026-12-22).
export function EffortPendingNote({
  harness,
  model,
  phone,
}: {
  harness: HarnessId;
  model: Pick<HarnessModelOption, 'id' | 'effortPendingReason'>;
  phone: boolean;
}) {
  useEffect(() => {
    // Without an answer the line stays, and the levels come with the first message.
    void api.askModelEffort(harness, model.id).catch(() => undefined);
  }, [harness, model.id]);
  return (
    <div
      data-effort-pending
      style={{
        fontSize: phone ? 15 : 13,
        color: 'var(--text-3)',
        textAlign: phone ? 'center' : undefined,
      }}
    >
      Effort: {model.effortPendingReason}
    </div>
  );
}
