import { createContext, useContext } from 'react';
import type { SinkContextValue } from './store';

type SettingsPart = Pick<SinkContextValue, 'settings' | 'updateSettings' | 'activeTheme'>;

/**
 * Only the settings and the loaded theme. A chat holds hundreds of texts and code blocks: with `useSink` each of them
 * would be drawn again at every letter typed and every word an agent writes; with this, only when one of those changed.
 */
export const SettingsContext = createContext<SettingsPart | null>(null);

export function useSettingsOptional(): SettingsPart | null {
  return useContext(SettingsContext);
}
