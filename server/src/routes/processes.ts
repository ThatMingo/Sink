// Terminal, Run, Test, running processes and Stop All.
// Every address here is behind the sign-in check: routes.ts puts auth.requireApiAuth in front of all of them
// (only sign-in status, sign-in and sign-out are open: PUBLIC_API_PATHS in auth.ts).
import type { Router } from 'express';
import type { RunningWorkSummary, StopAllWorkResult } from '@sink/shared';
import { discoverProjectCommands } from '../process-runner.js';
import { parseProcessTarget } from '../running-processes.js';
import { WorkspaceCallError } from '../workspace/errors.js';
import {
  runningWorkPrograms,
  stopEveryProgram,
  stopWorkspaceProcess,
} from '../workspace/system.js';
import { StoreError } from '../store.js';
import { asyncRoute, paramStr, parseBoolParam, type RouteContext } from './context.js';

export function registerProcessRoutes(router: Router, ctx: RouteContext): void {
  const { config, store, sessionManager, terminalManager, processRunner, getProjectOrThrow } = ctx;

  // ==========================================================================
  // Terminal Module
  // ==========================================================================

  router.get(
    '/terminal/shells',
    asyncRoute((req, res) => {
      if (!terminalManager) {
        res.json({ shells: [] });
        return;
      }
      const projectId =
        typeof req.query.projectId === 'string' ? req.query.projectId || null : undefined;
      res.json({ shells: terminalManager.listShells(projectId) });
    }),
  );

  router.post(
    '/terminal/shells',
    asyncRoute(async (req, res) => {
      if (!terminalManager) throw new StoreError('Terminal is unavailable', 503);
      const body = (req.body ?? {}) as {
        projectId?: unknown;
        cols?: unknown;
        rows?: unknown;
      };
      const projectId =
        typeof body.projectId === 'string' && body.projectId ? body.projectId : null;
      const cwd = projectId ? getProjectOrThrow(projectId).path : config.projectsDir;
      const shell = await terminalManager.createShell({
        projectId,
        cwd,
        cols: typeof body.cols === 'number' ? body.cols : undefined,
        rows: typeof body.rows === 'number' ? body.rows : undefined,
      });
      res.status(201).json({ shell });
    }),
  );

  router.get(
    '/terminal/shells/:shellId/buffer',
    asyncRoute((req, res) => {
      if (!terminalManager) throw new StoreError('Terminal is unavailable', 503);
      const buffer = terminalManager.getShellBuffer(paramStr(req.params.shellId));
      res.json({ buffer });
    }),
  );

  router.delete(
    '/terminal/shells/:shellId',
    asyncRoute((req, res) => {
      if (!terminalManager) throw new StoreError('Terminal is unavailable', 503);
      const ok = terminalManager.closeShell(paramStr(req.params.shellId));
      res.json({ ok });
    }),
  );

  router.post(
    '/terminal/stop-all',
    asyncRoute((_req, res) => {
      const closed = terminalManager ? terminalManager.closeAllShells() : 0;
      res.json({ ok: true, closed });
    }),
  );

  // ==========================================================================
  // Run, Test & Running Processes Modules
  // ==========================================================================

  router.get(
    '/projects/:id/commands',
    asyncRoute(async (req, res) => {
      if (!processRunner) throw new StoreError('Process runner is unavailable', 503);
      const project = getProjectOrThrow(paramStr(req.params.id));
      const configData = processRunner.commandsStore.get(project.id);
      const discover = parseBoolParam(req.query.discover);
      const discovered = discover ? await discoverProjectCommands(project.path) : [];
      res.json({ config: configData, discovered });
    }),
  );

  router.put(
    '/projects/:id/commands/run',
    asyncRoute((req, res) => {
      if (!processRunner) throw new StoreError('Process runner is unavailable', 503);
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { commands?: unknown };
      const list = Array.isArray(body.commands) ? body.commands : [];
      const saved = processRunner.commandsStore.saveRunCommands(project.id, list as never);
      res.json({ config: saved });
    }),
  );

  router.put(
    '/projects/:id/commands/test',
    asyncRoute((req, res) => {
      if (!processRunner) throw new StoreError('Process runner is unavailable', 503);
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { command?: unknown };
      const saved = processRunner.commandsStore.setTestCommand(
        project.id,
        typeof body.command === 'string' ? body.command : null,
      );
      res.json({ config: saved });
    }),
  );

  router.get(
    '/run/executions',
    asyncRoute((req, res) => {
      const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
      res.json({ executions: processRunner ? processRunner.listRuns(projectId) : [] });
    }),
  );

  router.post(
    '/run/start',
    asyncRoute(async (req, res) => {
      if (!processRunner) throw new StoreError('Run is unavailable', 503);
      const body = (req.body ?? {}) as {
        projectId?: unknown;
        command?: unknown;
        label?: unknown;
        commandId?: unknown;
      };
      const projectId = typeof body.projectId === 'string' ? body.projectId : '';
      const project = getProjectOrThrow(projectId);
      const result = await processRunner.startRun({
        projectId: project.id,
        cwd: project.path,
        command: typeof body.command === 'string' ? body.command : '',
        label: typeof body.label === 'string' ? body.label : undefined,
        commandId: typeof body.commandId === 'string' ? body.commandId : undefined,
      });
      res.status(result.alreadyRunning ? 200 : 201).json(result);
    }),
  );

  router.get(
    '/run/:runId/output',
    asyncRoute((req, res) => {
      if (!processRunner) throw new StoreError('Run is unavailable', 503);
      res.json({ output: processRunner.getRunOutput(paramStr(req.params.runId)) });
    }),
  );

  router.post(
    '/run/:runId/stop',
    asyncRoute((req, res) => {
      if (!processRunner) throw new StoreError('Run is unavailable', 503);
      res.json({ ok: processRunner.stopRun(paramStr(req.params.runId)) });
    }),
  );

  router.post(
    '/run/:runId/restart',
    asyncRoute(async (req, res) => {
      if (!processRunner) throw new StoreError('Run is unavailable', 503);
      const execution = await processRunner.restartRun(paramStr(req.params.runId));
      res.json({ execution });
    }),
  );

  router.delete(
    '/run/:runId',
    asyncRoute((req, res) => {
      if (!processRunner) throw new StoreError('Run is unavailable', 503);
      res.json({ ok: processRunner.dismissRun(paramStr(req.params.runId)) });
    }),
  );

  router.post(
    '/run/stop-all',
    asyncRoute((_req, res) => {
      const stopped = processRunner ? processRunner.stopAllRuns() : 0;
      res.json({ ok: true, stopped });
    }),
  );

  router.get(
    '/projects/:id/test',
    asyncRoute((req, res) => {
      if (!processRunner) throw new StoreError('Test is unavailable', 503);
      const project = getProjectOrThrow(paramStr(req.params.id));
      res.json(processRunner.getTestExecution(project.id));
    }),
  );

  router.post(
    '/projects/:id/test/start',
    asyncRoute(async (req, res) => {
      if (!processRunner) throw new StoreError('Test is unavailable', 503);
      const project = getProjectOrThrow(paramStr(req.params.id));
      const body = (req.body ?? {}) as { command?: unknown };
      const cmd =
        typeof body.command === 'string' && body.command.trim()
          ? body.command.trim()
          : (processRunner.commandsStore.get(project.id).testCommand ?? '');
      const execution = await processRunner.startTest({
        projectId: project.id,
        cwd: project.path,
        command: cmd,
      });
      res.status(201).json({ execution });
    }),
  );

  router.post(
    '/projects/:id/test/stop',
    asyncRoute((req, res) => {
      if (!processRunner) throw new StoreError('Test is unavailable', 503);
      const project = getProjectOrThrow(paramStr(req.params.id));
      res.json({ ok: processRunner.stopTest(project.id) });
    }),
  );

  router.post(
    '/test/stop-all',
    asyncRoute((_req, res) => {
      const stopped = processRunner ? processRunner.stopAllTests() : 0;
      res.json({ ok: true, stopped });
    }),
  );

  router.get(
    '/processes',
    asyncRoute(async (_req, res) => {
      if (!processRunner) {
        res.json({ processes: [] });
        return;
      }
      const processes = await processRunner.listRunningProcesses({
        store,
        sessionManager,
        terminalManager,
      });
      res.json({ processes });
    }),
  );

  router.post(
    '/processes/stop',
    asyncRoute(async (req, res) => {
      const body = (req.body ?? {}) as { stopKind?: unknown; targetId?: unknown };
      const kind = typeof body.stopKind === 'string' ? body.stopKind : '';
      const targetId = typeof body.targetId === 'string' ? body.targetId : '';
      if (!targetId) throw new StoreError('targetId is required', 400);

      if (kind === 'run' && processRunner) {
        res.json({ ok: processRunner.stopRun(targetId) });
        return;
      }
      if (kind === 'test' && processRunner) {
        res.json({ ok: processRunner.stopTest(targetId) });
        return;
      }
      if (kind === 'terminal' && terminalManager) {
        res.json({ ok: terminalManager.closeShell(targetId) });
        return;
      }
      if (kind === 'harness') {
        await sessionManager.closeHarnessProcess(targetId);
        res.json({ ok: true });
        return;
      }
      if (kind === 'process') {
        // One process a Run, Test, Terminal or harness started (issue 217). The Workspace stops it only if it is
        // still one of that program's.
        const target = parseProcessTarget(targetId);
        if (!target) throw new StoreError('Not a process Sink started', 400);
        try {
          await stopWorkspaceProcess(target.id, target.pid);
        } catch (err) {
          if (err instanceof WorkspaceCallError && err.kind === 'not_found')
            throw new StoreError(
              'That process already ended, or is no longer one Sink started',
              404,
            );
          throw err;
        }
        res.json({ ok: true });
        return;
      }
      throw new StoreError('Unsupported process stopKind', 400);
    }),
  );

  // ==========================================================================
  // Running Work & Stop All
  // ==========================================================================

  router.get(
    '/running-work',
    asyncRoute(async (_req, res) => {
      const summary: RunningWorkSummary = {
        ...sessionManager.getRunningWorkSummary(),
        programs: await runningWorkPrograms(),
      };
      res.json(summary);
    }),
  );

  // Turns, approvals and harness programs first (nothing new starts), then every program Sink started that still
  // runs, by the Workspace's record, waited for: what could not be stopped is said, never hidden (review M3,
  // finding 1). Close harness stays separate: it never stops what the agents started (HARNESSES.md).
  router.post(
    '/stop-all',
    asyncRoute(async (_req, res) => {
      const before = sessionManager.getRunningWorkSummary();
      const closedShells = terminalManager ? terminalManager.closeAllShells() : 0;
      const stoppedRuns = processRunner ? processRunner.stopAllRuns() : 0;
      const stoppedTests = processRunner ? processRunner.stopAllTests() : 0;
      const after = await sessionManager.stopAllRunningWork();
      const problems = await stopEveryProgram();
      const result: StopAllWorkResult = {
        ...after,
        programs: await runningWorkPrograms(),
        ok: problems.length === 0,
        stoppedTurns: before.activeTurns.length,
        closedProcesses: before.runningProcesses.length + closedShells + stoppedRuns + stoppedTests,
        problems,
      };
      res.json(result);
    }),
  );
}
