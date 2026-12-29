import type {
  StepsAfterTurnSetting,
  StepsWhileWorkingSetting,
  ThinkingOpenSetting,
} from '@sink/shared';

/** What Settings → Chat and Phone Settings → Chat offer for the steps and the thinking. */
export const STEPS_WORKING_OPTIONS: Array<{ value: StepsWhileWorkingSetting; label: string }> = [
  { value: 'folded', label: 'Folded' },
  { value: 'last_10', label: 'Last 10' },
  { value: 'all', label: 'All' },
];

export const STEPS_AFTER_OPTIONS: Array<{ value: StepsAfterTurnSetting; label: string }> = [
  { value: 'folded', label: 'Folded' },
  { value: 'all', label: 'All' },
];

export const THINKING_OPEN_OPTIONS: Array<{ value: ThinkingOpenSetting; label: string }> = [
  { value: 'never', label: 'Never' },
  { value: 'while_thinking', label: 'While thinking' },
  { value: 'always', label: 'Always' },
];
