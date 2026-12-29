import { useCallback, useMemo, useState } from 'react';
import type { HarnessId } from '@sink/shared';

export interface PhonePreferences {
  harnessId: HarnessId | null;
  models: Partial<Record<HarnessId, string | null>>;
  appearance: 'system' | 'light' | 'dark';
  textSize: number;
  groupByHarness?: boolean;
}

const defaults: PhonePreferences = {
  harnessId: null,
  models: {},
  appearance: 'system',
  textSize: 17,
};

function readPreferences(key: string, automaticHarness?: HarnessId): PhonePreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as
      (Partial<PhonePreferences> & { model?: unknown }) | null;
    if (!saved) return defaults;
    const harnessId = typeof saved.harnessId === 'string' ? saved.harnessId : null;
    const models = Object.fromEntries(
      Object.entries(saved.models ?? {}).filter(
        ([, value]) => typeof value === 'string' || value === null,
      ),
    );
    // The first settings screen kept one model for its selected (or first available) harness.
    const legacyHarness = harnessId ?? automaticHarness;
    if (legacyHarness && typeof saved.model === 'string' && !Object.hasOwn(models, legacyHarness)) {
      models[legacyHarness] = saved.model;
    }
    const size = saved.textSize ?? defaults.textSize;
    return {
      harnessId,
      models,
      appearance:
        saved.appearance === 'light' || saved.appearance === 'dark' ? saved.appearance : 'system',
      textSize: Number.isInteger(size) && size >= 9 && size <= 32 ? size : defaults.textSize,
      groupByHarness: typeof saved.groupByHarness === 'boolean' ? saved.groupByHarness : undefined,
    };
  } catch {
    return defaults;
  }
}

export function usePhonePreferences(username?: string, automaticHarness?: HarnessId) {
  const key = username ? 'sink:phone-preferences:' + username : null;
  const [change, setChange] = useState<{ key: string; value: PhonePreferences }>();
  const preferences = useMemo(() => {
    if (!key) return defaults;
    return change?.key === key ? change.value : readPreferences(key, automaticHarness);
  }, [automaticHarness, change, key]);

  const update = useCallback(
    (patch: Partial<PhonePreferences>) => {
      if (!key) return;
      const value = { ...readPreferences(key, automaticHarness), ...patch };
      localStorage.setItem(key, JSON.stringify(value));
      setChange({ key, value });
    },
    [automaticHarness, key],
  );

  return { preferences, update };
}
