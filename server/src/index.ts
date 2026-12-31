import { createSinkServer } from './app.js';
import { backupBeforeNewBuild, hasSavedFiles } from './backups.js';
import { loadConfig, redactSecrets } from './config.js';
import { createAcpConnector } from './connectors/acp.js';
import { createConnectors, type ConnectorFactoryOptions } from './connectors/index.js';
import { installCrashGuard } from './crash-guard.js';
import { LiteLLMManager } from './litellm.js';
import { InternetGateway, hostAddressesFromEnv } from './internet-gateway.js';
import { SinkStore } from './store.js';
import { AgentsBox } from './agents-box.js';
import { UpdateCheck } from './update-check.js';
import { WhatsNewNotes, readChangelog } from './whats-new.js';
import { startInstallDoor } from './install-door.js';
import { SystemPackages } from './system-packages.js';
import {
  INTERNET_PORT,
  findNetworks,
  listenOn,
  pageHosts,
  setCoreLink,
  shareWorkspaceToken,
  twoBoxesFromEnv,
} from './two-boxes.js';
import {
  setCoreHealth,
  setWorkspaceHealthLog,
  workspaceHost,
  workspaceThere,
} from './workspace/host.js';
import { RemoteWorkspace, connectWorkspace, startWorkspace } from './workspace/index.js';
import { KeptPrograms } from './workspace/kept-programs.js';

async function main(): Promise<void> {
  const config = loadConfig();
  // Before anything reads or saves Sink's files: a copy when this is another version than last time (step 13). If the
  // copy can't be made, Sink stops here rather than change files it couldn't keep.
  const backup = backupBeforeNewBuild(config.dataDir, process.env.SINK_BUILD);
  if (backup.kind === 'backed-up')
    console.log(`[sink] New version: copied ${backup.files} files to ${backup.folder} first`);
  const fresh = !hasSavedFiles(config.dataDir);
  const store = new SinkStore(config);
  const litellm = new LiteLLMManager(config, store);

  // Two boxes side by side (docs/WORK/M4-PLAN.md): what the Workspace may use of Sink listens on the inside network
  // only, and Sink's own pages on every address but that one.
  const boxes = twoBoxesFromEnv();
  const networks = boxes ? await findNetworks(boxes.coreName) : null;
  if (boxes && networks)
    setCoreLink({ listen: networks.inside, name: boxes.coreName, internetPort: INTERNET_PORT });
  const hosts = networks ? pageHosts(config.host, networks) : [config.host];

  // The workspace service, where every agent program runs (SINK-ARCHITECTURE.md, M2): in its own box, or started
  // next to Sink. It comes in the background, and programs wait for it.
  const workspaceLog = (level: 'info' | 'warn' | 'error', message: string): void => {
    const safe = redactSecrets(message, config);
    if (level === 'error') {
      store.recordError('workspace', safe);
      console.error(`[sink:workspace] ${safe}`);
    } else if (level === 'warn') console.warn(`[sink:workspace] ${safe}`);
    else console.log(`[sink:workspace] ${safe}`);
  };
  const kept = boxes
    ? new KeptPrograms(config.dataDir, (message) => workspaceLog('error', message))
    : null;
  const workspace = boxes
    ? connectWorkspace(
        config,
        {
          url: boxes.workspaceUrl,
          token: shareWorkspaceToken(config.dataDir, boxes.configDir),
          keep: () => kept?.ids() ?? new Set(),
        },
        workspaceLog,
      )
    : startWorkspace(config, workspaceLog);
  // The harnesses' files are in the Workspace: this waits until it answers, however long that takes.
  void litellm.syncHarnessConfigs();
  // Before Core is healthy, so the agents' box finds the list when it starts.
  const systemPackages = boxes
    ? new SystemPackages({
        dataDir: config.dataDir,
        configDir: boxes.configDir,
        ask: async () => (await workspaceHost(0)).client.packages({ timeoutMs: 10_000 }),
        onLog: workspaceLog,
      })
    : null;
  const agentsBox =
    boxes && workspace instanceof RemoteWorkspace
      ? new AgentsBox({
          looks: workspace,
          configDir: boxes.configDir,
          hasPackages: () => systemPackages?.hasAny ?? false,
          onLog: workspaceLog,
        })
      : null;
  // The agents' only road to the internet: listening before the Workspace starts anything.
  const internet =
    boxes && networks
      ? new InternetGateway({
          listen: networks.inside,
          port: INTERNET_PORT,
          ownAddresses: [networks.inside, ...networks.outside],
          hostAddresses: hostAddressesFromEnv(process.env.SINK_HOST_ADDRESSES),
          dataDir: config.dataDir,
          runDir: boxes.runDir,
          onLog: workspaceLog,
        })
      : null;
  await internet?.start();
  if (internet) setCoreHealth(() => internet.isRunning);
  else setWorkspaceHealthLog(workspaceLog);

  // The model gateway (M3): listening before the first harness program needs it.
  await litellm.gateway.start();

  const connectorOptions: ConnectorFactoryOptions = {
    dataDir: config.dataDir,
    harnessesDir: config.harnessesDir,
    litellm: () => litellm.getRuntimeConfig(),
    onLog: (level, msg) => {
      const safe = redactSecrets(msg, config);
      if (level === 'error') {
        store.recordError('connector', safe);
        console.error(`[sink:connector] ${safe}`);
      } else if (level === 'warn') {
        console.warn(`[sink:connector] ${safe}`);
      } else if (store.getSettings().general.detailedLog) {
        console.log(`[sink:connector] ${safe}`);
      }
    },
  };
  const connectors = createConnectors(connectorOptions);

  const sink = createSinkServer({
    config,
    store,
    litellm,
    connectors,
    kept,
    networkWall: internet,
    systemPackages,
    agentsBox,
    updates: new UpdateCheck({
      version: config.sinkVersion,
      build: process.env.SINK_BUILD,
      allowed: () => store.getSettings().general.newVersions,
    }),
    whatsNew: new WhatsNewNotes({
      dataDir: config.dataDir,
      version: config.sinkVersion,
      changelog: readChangelog(),
      fresh,
      allowed: () => store.getSettings().general.whatsNew,
    }),
    createAcpConnector: (harness) => createAcpConnector(harness, connectorOptions),
  });
  const { server, sessionManager } = sink;

  // Where Sink's own commands in the agents' box ask. Without it only those commands don't work.
  const { packageRequests: packages, settingRequests: settings } = sessionManager;
  if (packages && settings)
    await startInstallDoor({ packages, settings }, (message) =>
      workspaceLog('error', `sink-install or sink-settings: ${message}`),
    ).catch((err: Error) =>
      workspaceLog('error', `sink-install and sink-settings can't ask Sink: ${err.message}`),
    );

  // Start idle reaper timer
  sessionManager.startIdleReaper();

  // Non-blocking initial harness health checks (never spawns agent processes!). Then the queues that wait for a limit's
  // reset wait again, or are sent if it passed while Sink was off: their harnesses are known by then. The harnesses are
  // in the Workspace, which after an update can come minutes after Sink.
  void workspaceThere()
    .then(() => sessionManager.refreshHarnessStatuses(false))
    .catch((err) => {
      const message = `Start-up check of the harnesses failed: ${err instanceof Error ? err.message : String(err)}`;
      store.recordError('startup', message);
      console.error(`[sink] ${redactSecrets(message, config)}`);
    })
    .finally(() => sessionManager.resumeQueueWaits());

  // Each provider's models: checked now, own servers every minute after (PROVIDERS.md "Models"). The harnesses that use
  // providers see a change at once (going public, step 7).
  sink.providerModels.onHarnessChange(() => void sessionManager.refreshHarnessStatuses(false));
  sink.providerModels.start();

  // Start HTTP server
  const stopListening: Array<() => void> = [];
  stopListening.push(await listenOn(server, config.port, hosts));

  const { dshServer } = sink;
  if (dshServer) {
    await listenOn(dshServer, config.dshPort, hosts).then(
      (stop) => stopListening.push(stop),
      (err: Error) => {
        store.recordError('dsh', `Port ${config.dshPort}: ${err.message}`);
        console.error(`[sink] dsh's page can't be shown on port ${config.dshPort}: ${err.message}`);
      },
    );
  }

  const { previewServer } = sink;
  await listenOn(previewServer, config.previewPort, hosts).then(
    (stop) => stopListening.push(stop),
    (err: Error) => {
      store.recordError('preview', `Port ${config.previewPort}: ${err.message}`);
      console.error(
        `[sink] Preview can't show web pages on port ${config.previewPort}: ${err.message}`,
      );
    },
  );

  console.log(
    `[sink] Listening on ${hosts.map((host) => `http://${host}:${config.port}`).join(', ')} (projects: ${config.projectsDir}, data: ${config.dataDir}, webDist: ${sink.hasWebDist ? 'enabled' : 'not built'})`,
  );

  // Graceful SIGTERM / SIGINT shutdown
  let shuttingDown = false;
  const shutdown = async (signal: string, exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(
      `[sink] ${exitCode === 0 ? `Received ${signal}` : `Stopping after ${signal}`}, shutting down cleanly…`,
    );

    const forceExitTimer = setTimeout(() => {
      console.error('[sink] Shutdown timed out after 10s; exiting forcefully.');
      process.exit(1);
    }, 10_000);
    forceExitTimer.unref();

    sessionManager.stopIdleReaper();

    try {
      sessionManager.closing = true;
      await sessionManager.stopAllRunningWork();
    } catch (err) {
      console.error(
        '[sink] Error stopping harness processes:',
        redactSecrets(err instanceof Error ? err.message : String(err), config),
      );
    }

    // Tokens counted in the last moments are written before Sink stops.
    try {
      sessionManager.tokenUsage.flush();
    } catch (err) {
      console.error('[sink] Could not save the token counts:', err);
    }
    // A last try for a reply that could not be saved yet.
    store.later.tryAll();
    for (const stop of stopListening) stop();
    await sink.close();
    await litellm.gateway.close();
    await workspace.stop(kept?.ids());
    await internet?.stop();

    clearTimeout(forceExitTimer);
    console.log('[sink] Shutdown complete.');
    process.exit(exitCode);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  // Audit finding 11: a forgotten promise error is recorded and Sink keeps running; a real crash stops agents cleanly.
  installCrashGuard(process, {
    record: (source, message) => {
      store.recordError(source, message);
      console.error(`[sink] ${redactSecrets(message, config)}`);
    },
    shutdown: (reason, exitCode) => void shutdown(reason, exitCode),
  });
}

main().catch((err) => {
  console.error('[sink] Fatal startup error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
