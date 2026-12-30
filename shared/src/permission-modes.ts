import type { HarnessModelOption, HarnessPermissionModeGroup } from './types.js';

type ModelModes = Pick<HarnessModelOption, 'permissionModes'> | null | undefined;

/** A harness's permission groups as they are for one model: a mode that depends on the model can be had or says why not. */
export function permissionModeGroupsFor(
  groups: HarnessPermissionModeGroup[],
  model: ModelModes,
): HarnessPermissionModeGroup[] {
  if (!groups.some((g) => g.options.some((o) => o.dependsOnModel))) return groups;
  return groups.map((group) => ({
    ...group,
    options: group.options.map((option) => {
      const says = option.dependsOnModel && model?.permissionModes?.[group.id]?.[option.id];
      if (!says) return option;
      return says === true
        ? { ...option, unavailable: false, unavailableReason: undefined }
        : { ...option, unavailable: true, unavailableReason: says };
    }),
  }));
}

/**
 * A chat's saved modes for a message to this model. A saved mode that this model can't have becomes the harness's
 * default, always written out: without it a harness would fall back on the older Ask/Auto choice, which can be looser.
 * The same object when nothing changes.
 */
export function savedPermissionModesFor(
  groups: HarnessPermissionModeGroup[],
  model: ModelModes,
  saved: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!saved) return saved;
  let out = saved;
  for (const group of permissionModeGroupsFor(groups, model)) {
    const option = group.options.find((o) => o.id === saved[group.id]);
    if (option?.dependsOnModel && option.unavailable)
      out = { ...out, [group.id]: group.defaultValue };
  }
  return out;
}

/**
 * The choice the Composer shows and sends for each of a harness's permission groups: the saved one, else the
 * harness's default. A saved choice that can't be had here (e.g. Codex's Sandbox where its own sandbox can't start)
 * gives way to the default when that one can be had; never to any other option, so the harness decides.
 */
export function pickPermissionModes(
  groups: HarnessPermissionModeGroup[],
  stored: Record<string, string> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const group of groups) {
    const candidate = stored?.[group.id];
    const candidateOpt = candidate ? group.options.find((o) => o.id === candidate) : undefined;
    const defaultOpt = group.options.find((o) => o.id === group.defaultValue);
    const valid =
      candidateOpt && !(candidateOpt.unavailable && defaultOpt && !defaultOpt.unavailable)
        ? candidate
        : group.defaultValue;
    if (valid) {
      out[group.id] = valid;
    } else if (group.options[0]) {
      out[group.id] = group.options[0].id;
    }
  }
  return out;
}

/**
 * Whether a permission choice made while the agent works waits for the next turn: it differs from what the running turn
 * started with, and the harness takes it only then. False for a turn that doesn't say what it started with.
 */
export function permissionChangeWaits(
  groups: HarnessPermissionModeGroup[],
  startedWith: Record<string, string> | undefined,
  chosen: Record<string, string> | undefined,
): boolean {
  if (!startedWith) return false;
  const before = pickPermissionModes(groups, startedWith);
  const now = pickPermissionModes(groups, chosen);
  return groups.some(
    (group) =>
      now[group.id] !== before[group.id] &&
      group.options.find((o) => o.id === now[group.id])?.fromNextTurn,
  );
}
