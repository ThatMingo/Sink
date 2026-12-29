import type { ClaudeModelRole } from '@sink/shared';

/** Claude Code's model roles as Settings and Phone Settings show them. */
export const CLAUDE_ROLES: ReadonlyArray<{ role: ClaudeModelRole; label: string; sub: string }> = [
  {
    role: 'opus',
    label: 'Opus model',
    sub: 'When Claude Code uses Opus (/model opus, plan mode).',
  },
  { role: 'sonnet', label: 'Sonnet model', sub: 'When Claude Code uses Sonnet.' },
  {
    role: 'haiku',
    label: 'Haiku model',
    sub: 'When Claude Code uses Haiku (small background jobs such as titles).',
  },
  {
    role: 'subagent',
    label: 'Subagent model',
    sub: "For Claude Code's subagents. A model the agent names itself wins, and so does one set in the subagent.",
  },
];

/** A role without a model of the user's. */
export const ROLE_OWN_CHOICE = "Claude Code's own choice";
export const ROLE_OWN_CHOICE_NOTE = "In a chat on a provider's model: that chat's model";
