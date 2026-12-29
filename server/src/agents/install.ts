import { buildAllowlistedHarnessEnv } from './env.js';
import { runAgentProgram, type RunResult } from './launch.js';

/**
 * Installs, updates and removes harness programs with npm (docs/WORK/SPILLAGE-PLAN.md, step 2c). Every harness used
 * its own copy of these calls; now they share one, started through the agent launcher. npm runs the packages'
 * install scripts, which is agent-side code: batch D runs it as the agents' own user (audit finding 8).
 */
const INSTALL_TIMEOUT_MS = 180_000;
const UNINSTALL_TIMEOUT_MS = 120_000;

export interface NpmOptions {
  /** Defaults to the harness environment (./env.ts). */
  env?: NodeJS.ProcessEnv;
}

function runNpm(
  command: 'install' | 'uninstall',
  prefix: string,
  packages: readonly string[],
  timeout: number,
  options: NpmOptions,
): Promise<RunResult> {
  return runAgentProgram(
    'npm',
    [command, '--prefix', prefix, '--no-audit', '--no-fund', ...packages],
    {
      timeout,
      env: options.env ?? buildAllowlistedHarnessEnv(),
    },
  );
}

/** Installs or updates `packages` to their newest version in the folder `prefix`. */
export function npmInstallLatest(
  prefix: string,
  packages: readonly string[],
  options: NpmOptions = {},
): Promise<RunResult> {
  return runNpm(
    'install',
    prefix,
    packages.map((name) => `${name}@latest`),
    INSTALL_TIMEOUT_MS,
    options,
  );
}

/** Removes `packages` from the folder `prefix`. */
export function npmUninstall(
  prefix: string,
  packages: readonly string[],
  options: NpmOptions = {},
): Promise<RunResult> {
  return runNpm('uninstall', prefix, packages, UNINSTALL_TIMEOUT_MS, options);
}
