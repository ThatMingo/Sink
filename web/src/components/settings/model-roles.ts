import type { HarnessId } from '@sink/shared';

/** Settings → Models rows, in their order, and the harness whose models each one picks from. */
export const MODEL_ROLE_HARNESS = {
  codex: 'codex',
  pi: 'pi',
} as const satisfies Record<string, HarnessId>;
export type ModelRole = keyof typeof MODEL_ROLE_HARNESS;
export const MODEL_ROLES = Object.keys(MODEL_ROLE_HARNESS) as ModelRole[];
/** The search group of the default-model rows (Settings search jumps to the first one). */
export const modelRoleGroup = (_role: ModelRole) => 'default-models' as const;
