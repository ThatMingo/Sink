import { DEFAULT_MODULE_ENABLED, MODULE_IDS, MODULE_REGISTRY, type ModuleId } from '@sink/shared';

export interface ModuleTurnOffBlocker {
  moduleId: ModuleId;
  kind: 'unsaved_file' | 'running_work';
  label: string;
  detail?: string;
}

export interface ModuleLifecycleHooks {
  getBlockers: () => Promise<ModuleTurnOffBlocker[]> | ModuleTurnOffBlocker[];
  saveAll?: () => Promise<boolean>;
  onTurnOff?: () => Promise<void> | void;
}

export interface ModuleTurnOffPlan {
  moduleIds: ModuleId[];
  needsConfirmation: boolean;
  hasUnsavedFiles: boolean;
  unsavedFiles: ModuleTurnOffBlocker[];
  runningWork: ModuleTurnOffBlocker[];
  title: string;
  actions: Array<'cancel' | 'turn_off' | 'discard_and_turn_off' | 'save_and_turn_off'>;
}

const hooksByModule = new Map<ModuleId, ModuleLifecycleHooks>();

export function registerModuleHooks(moduleId: ModuleId, hooks: ModuleLifecycleHooks): () => void {
  hooksByModule.set(moduleId, hooks);
  return () => {
    if (hooksByModule.get(moduleId) === hooks) {
      hooksByModule.delete(moduleId);
    }
  };
}

export function getRegisteredModuleHooks(moduleId: ModuleId): ModuleLifecycleHooks | undefined {
  return hooksByModule.get(moduleId);
}

export async function collectModuleBlockers(
  moduleIds: readonly ModuleId[],
): Promise<ModuleTurnOffBlocker[]> {
  const out: ModuleTurnOffBlocker[] = [];
  for (const id of moduleIds) {
    const hooks = hooksByModule.get(id);
    if (!hooks) continue;
    const items = await hooks.getBlockers();
    for (const item of items) {
      out.push({ ...item, moduleId: id });
    }
  }
  return out;
}

/**
 * Pure Turn Off decision rules from MODULES.md:
 * - No running work and no unsaved changes -> happens at once, without asking.
 * - With unsaved files -> Save and Turn Off, Discard and Turn Off, Cancel.
 * - Without unsaved files (running work only) -> Turn Off, Cancel.
 */
export function planModuleTurnOff(
  moduleIds: readonly ModuleId[],
  blockers: readonly ModuleTurnOffBlocker[],
): ModuleTurnOffPlan {
  const unsavedFiles = blockers.filter((b) => b.kind === 'unsaved_file');
  const runningWork = blockers.filter((b) => b.kind === 'running_work');
  const needsConfirmation = unsavedFiles.length > 0 || runningWork.length > 0;
  const hasUnsavedFiles = unsavedFiles.length > 0;

  const title =
    moduleIds.length === 1
      ? `Turn Off ${MODULE_REGISTRY[moduleIds[0]].label}?`
      : 'Turn Off Modules?';

  const actions: ModuleTurnOffPlan['actions'] = !needsConfirmation
    ? []
    : hasUnsavedFiles
      ? ['cancel', 'discard_and_turn_off', 'save_and_turn_off']
      : ['cancel', 'turn_off'];

  return {
    moduleIds: [...moduleIds],
    needsConfirmation,
    hasUnsavedFiles,
    unsavedFiles,
    runningWork,
    title,
    actions,
  };
}

/**
 * Finds which Modules will transition from On -> Off for a target enabled map
 * (used by Restore defaults and Reset all settings).
 */
export function modulesTurningOff(
  currentEnabled: Partial<Record<ModuleId, boolean>>,
  targetEnabled: Partial<Record<ModuleId, boolean>>,
): ModuleId[] {
  const out: ModuleId[] = [];
  for (const id of MODULE_IDS) {
    const cur = currentEnabled[id] ?? DEFAULT_MODULE_ENABLED[id];
    const next = targetEnabled[id] ?? DEFAULT_MODULE_ENABLED[id];
    if (cur && !next) {
      out.push(id);
    }
  }
  return out;
}

/**
 * Runs saveAll (if requested) and onTurnOff lifecycle callbacks for the modules turning Off.
 * Returns false if saving failed so the caller can keep the module On and preserve unsaved edits.
 */
export async function executeModulesTurnOff(
  moduleIds: readonly ModuleId[],
  opts: { saveFirst?: boolean } = {},
): Promise<boolean> {
  if (opts.saveFirst) {
    for (const id of moduleIds) {
      const hooks = hooksByModule.get(id);
      if (hooks?.saveAll) {
        const ok = await hooks.saveAll();
        if (!ok) return false;
      }
    }
  }
  for (const id of moduleIds) {
    const hooks = hooksByModule.get(id);
    if (hooks?.onTurnOff) {
      await hooks.onTurnOff();
    }
  }
  return true;
}
