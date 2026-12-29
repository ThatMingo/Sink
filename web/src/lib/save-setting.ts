// Saving a setting from a button, switch or picker, which can't wait for the server: if the save fails, the
// screen says so ("Could not save the setting") instead of the change silently not happening. Use the returned
// promise of `onUpdateSettings` directly only where the caller waits for it and handles the failure itself.
import type { UpdateSettingsRequest } from '@sink/shared';
import { reportTo } from './report-error';

export const SAVE_SETTING_FAILED = 'Could not save the setting';

export function saveSetting(
  update: (patch: UpdateSettingsRequest) => Promise<unknown>,
  patch: UpdateSettingsRequest,
): void {
  update(patch).catch(reportTo(SAVE_SETTING_FAILED));
}
