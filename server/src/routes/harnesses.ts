// Harnesses (install, update, sign-in) and LiteLLM.
// Every address here is behind the sign-in check: routes.ts puts auth.requireApiAuth in front of all of them
// (only sign-in status, sign-in and sign-out are open: PUBLIC_API_PATHS in auth.ts).
import type { Router } from 'express';
import type { HarnessId } from '@sink/shared';
import { splitCommand } from '../connectors/acp-rpc.js';
import type { SignInAction } from '../sessions/sign-ins.js';
import { StoreError } from '../store.js';
import { asyncRoute, paramStr, parseBoolParam, type RouteContext } from './context.js';

export function registerHarnessRoutes(router: Router, ctx: RouteContext): void {
  const { config, store, sessionManager, openDsh, openPreview } = ctx;

  // ==========================================================================
  // Harnesses
  // ==========================================================================

  router.get(
    '/harnesses',
    asyncRoute(async (req, res) => {
      const checkUpdates = parseBoolParam(req.query.checkUpdates);
      const harnesses = await sessionManager.refreshHarnessStatuses(checkUpdates);
      res.json({
        harnesses,
        capabilities: store.getAllCapabilities(),
      });
    }),
  );

  // Add harness: a name and an ACP start command (SINK-WEB.md step 3).
  router.post(
    '/harnesses/added',
    asyncRoute(async (req, res) => {
      const { name, command } = (req.body ?? {}) as { name?: unknown; command?: unknown };
      if (typeof name !== 'string' || !name.trim() || name.trim().length > 40) {
        throw new StoreError('A harness needs a name of at most 40 characters.', 400);
      }
      if (typeof command !== 'string' || !command.trim() || command.length > 2000) {
        throw new StoreError('A harness needs a start command.', 400);
      }
      try {
        splitCommand(command);
      } catch (err) {
        throw new StoreError((err as Error).message, 400);
      }
      const harness = await sessionManager.addHarness(name.trim(), command.trim());
      res.json({ harness, harnesses: sessionManager.getHarnessStatuses() });
    }),
  );

  // An added harness's provider (going public, step 7d): a provider's id, or null for none.
  router.put(
    '/harnesses/added/:id/provider',
    asyncRoute(async (req, res) => {
      const { provider } = (req.body ?? {}) as { provider?: unknown };
      if (provider !== null && (typeof provider !== 'string' || !provider)) {
        throw new StoreError('Choose a provider, or none.', 400);
      }
      const harness = await sessionManager.setHarnessProvider(
        paramStr(req.params.id) as HarnessId,
        provider,
      );
      res.json({ harness, harnesses: sessionManager.getHarnessStatuses() });
    }),
  );

  router.delete(
    '/harnesses/added/:id',
    asyncRoute(async (req, res) => {
      await sessionManager.removeHarness(paramStr(req.params.id) as HarnessId);
      res.json({ ok: true, harnesses: sessionManager.getHarnessStatuses() });
    }),
  );

  // Preview: "localhost" is Sink's own machine (PREVIEW.md "Web pages"), so its pages come through Sink.
  router.post(
    '/preview/open',
    asyncRoute(async (req, res) => {
      const raw = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      let url: URL;
      try {
        url = new URL(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`);
      } catch {
        throw new StoreError('Enter a valid local address such as localhost:5173.', 400);
      }
      if (!/^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i.test(url.hostname)) {
        throw new StoreError('Only addresses on this machine come through Sink.', 400);
      }
      const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
      const forwarded = config.trustProxy ? req.headers['x-forwarded-host'] : undefined;
      const host =
        (typeof forwarded === 'string' && forwarded.split(',')[0].trim()) || req.headers.host || '';
      res.setHeader('Cache-Control', 'no-store');
      // `req.protocol` is https behind a trusted reverse proxy that says so (SINK_TRUST_PROXY), or with TLS here.
      res.json({
        url: openPreview(
          host,
          req.protocol === 'https',
          port,
          `${url.pathname}${url.search}${url.hash}`,
        ),
      });
    }),
  );

  router.post(
    '/harnesses/dsh/open',
    asyncRoute(async (req, res) => {
      const forwarded = config.trustProxy ? req.headers['x-forwarded-host'] : undefined;
      const host =
        (typeof forwarded === 'string' && forwarded.split(',')[0].trim()) || req.headers.host || '';
      res.setHeader('Cache-Control', 'no-store');
      res.json({ url: await openDsh(host, req.protocol === 'https') });
    }),
  );

  // The model and effort picker is open on a model whose effort levels aren't known yet (CHAT.md).
  router.post(
    '/harnesses/:id/model-effort',
    asyncRoute(async (req, res) => {
      const rawId = paramStr(req.params.id);
      if (!sessionManager.hasHarness(rawId)) {
        throw new StoreError(`Unknown harness: ${rawId}`, 404);
      }
      const model = req.body?.model;
      if (typeof model !== 'string' || !model) throw new StoreError('Name a model.', 400);
      await sessionManager.askModelEffort(rawId, model);
      res.json({ ok: true });
    }),
  );

  router.post(
    '/harnesses/:id/update',
    asyncRoute(async (req, res) => {
      const rawId = paramStr(req.params.id);
      if (!sessionManager.hasHarness(rawId)) {
        throw new StoreError(`Unknown harness: ${rawId}`, 404);
      }
      const id = rawId;
      const result = await sessionManager.updateHarness(id, req.body?.confirmed === true);
      res.json(result);
    }),
  );

  router.post(
    '/harnesses/:id/install',
    asyncRoute(async (req, res) => {
      const rawId = paramStr(req.params.id);
      if (!sessionManager.hasHarness(rawId)) {
        throw new StoreError(`Unknown harness: ${rawId}`, 404);
      }
      const id = rawId;
      const result = await sessionManager.installHarness(id);
      res.json(result);
    }),
  );

  const handleUninstallHarness = asyncRoute(async (req, res) => {
    const rawId = paramStr(req.params.id);
    if (!sessionManager.hasHarness(rawId)) {
      throw new StoreError(`Unknown harness: ${rawId}`, 404);
    }
    const id = rawId;
    const result = await sessionManager.uninstallHarness(id);
    res.json(result);
  });

  router.post('/harnesses/:id/uninstall', handleUninstallHarness);
  router.delete('/harnesses/:id', handleUninstallHarness);

  const rulesFileOf = (rawId: string) => {
    if (!sessionManager.hasHarness(rawId)) throw new StoreError(`Unknown harness: ${rawId}`, 404);
    const rulesFile = sessionManager.connector(rawId).rulesFile;
    if (!rulesFile) throw new StoreError('This harness has no rules file.', 404);
    return rulesFile;
  };

  // A harness's own sign-in (HARNESSES.md "Harness sign-in"): Log in, the pasted code, Cancel, Log out, and
  // **Use own sign-in**. Each answers with the harnesses' cards, which show the link, code and outcome.
  router.post(
    '/harnesses/:id/sign-in',
    asyncRoute(async (req, res) => {
      const rawId = paramStr(req.params.id);
      if (!sessionManager.hasHarness(rawId)) {
        throw new StoreError(`Unknown harness: ${rawId}`, 404);
      }
      const body = (req.body ?? {}) as { action?: unknown; code?: unknown; use?: unknown };
      const action: SignInAction | null =
        body.action === 'start' || body.action === 'cancel' || body.action === 'log-out'
          ? { kind: body.action }
          : body.action === 'code' && typeof body.code === 'string'
            ? { kind: 'code' as const, code: body.code }
            : body.action === 'use' && typeof body.use === 'boolean'
              ? { kind: 'use' as const, use: body.use }
              : null;
      if (!action) throw new StoreError('Not a sign-in action.', 400);
      await sessionManager.signInAction(rawId, action);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ harnesses: sessionManager.getHarnessStatuses() });
    }),
  );

  // A harness's own rules file (Pi's rules): the owner opens it here and saves it with Save. A save is made only over
  // the exact text the owner opened; if the file changed meanwhile it is refused and the new text is shown.
  router.get(
    '/harnesses/:id/rules-file',
    asyncRoute(async (req, res) => {
      const rulesFile = rulesFileOf(paramStr(req.params.id));
      res.setHeader('Cache-Control', 'no-store');
      res.json(await rulesFile.read());
    }),
  );

  router.put(
    '/harnesses/:id/rules-file',
    asyncRoute(async (req, res) => {
      const rulesFile = rulesFileOf(paramStr(req.params.id));
      const body = (req.body ?? {}) as { text?: unknown; base?: unknown };
      if (typeof body.text !== 'string')
        throw new StoreError('The rules file text is missing.', 400);
      if (body.base !== null && typeof body.base !== 'string')
        throw new StoreError('The text the file was opened with is missing.', 400);
      await rulesFile.save(body.text, body.base);
      res.json(await rulesFile.read());
    }),
  );

  router.post(
    '/harnesses/processes/:processId/close',
    asyncRoute(async (req, res) => {
      await sessionManager.closeHarnessProcess(paramStr(req.params.processId));
      res.json({ ok: true });
    }),
  );
}
