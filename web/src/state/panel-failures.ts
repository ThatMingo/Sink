import { useSyncExternalStore } from 'react';
import type { PanelId } from '@sink/shared';

// MODULES.md "Failures": a Panel that fails becomes Unavailable. It shows the error and a Restart button, and its tabs
// and icons show the failed sign (LAYOUT.md "Signs on tabs and icons"). The failure is kept here, outside the Panel,
// so every place that shows the Panel (its section, an icon popup) agrees, and Restart clears it for all of them.

export interface PanelFailure {
  message: string;
}

const failures = new Map<PanelId, PanelFailure>();
const restarts = new Map<PanelId, number>();
const listeners = new Set<() => void>();
let version = 0;

function changed(): void {
  version += 1;
  for (const listener of listeners) listener();
}

export function subscribePanelFailures(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function reportPanelFailure(panelId: PanelId, error: unknown): void {
  const message = error instanceof Error ? error.message || error.name : String(error);
  if (failures.get(panelId)?.message === message) return;
  failures.set(panelId, { message });
  changed();
}

/** Restart: loads only this Panel again (MODULES.md: Restart reloads only the failed Module). */
export function restartPanel(panelId: PanelId): void {
  failures.delete(panelId);
  restarts.set(panelId, (restarts.get(panelId) ?? 0) + 1);
  changed();
}

export function getPanelFailure(panelId: PanelId): PanelFailure | null {
  return failures.get(panelId) ?? null;
}

export function getPanelRestarts(panelId: PanelId): number {
  return restarts.get(panelId) ?? 0;
}

export function usePanelFailure(panelId: PanelId): {
  failure: PanelFailure | null;
  restarts: number;
} {
  useSyncExternalStore(
    subscribePanelFailures,
    () => version,
    () => version,
  );
  return { failure: getPanelFailure(panelId), restarts: getPanelRestarts(panelId) };
}
