// Settings → Providers (PROVIDERS.md). Keys stay on the server: the list only says whether a provider has one, and the
// show button asks for it on its own. Behind the sign-in check like every address here (routes.ts).
import type { Router } from 'express';
import { SINK_FIELD_COMPACTING, type SaveProviderRequest } from '@sink/shared';
import { PROVIDER_PREFIX, splitProviderModelId } from '../connectors/harness-providers.js';
import { chatsCompactingOn } from '../live-numbers.js';
import { StoreError } from '../store.js';
import { asyncRoute, paramStr, type RouteContext } from './context.js';

export function registerProviderRoutes(router: Router, ctx: RouteContext): void {
  const { store, providerModels, broadcast, sessionManager } = ctx;
  const providers = store.providers;

  const changed = () => {
    broadcast({ type: 'settings_updated', settings: store.getSettings() });
    providerModels.providersChanged();
  };

  router.get(
    '/providers',
    asyncRoute((_req, res) => {
      res.json({ providers: providers.list() });
    }),
  );

  router.post(
    '/providers',
    asyncRoute((req, res) => {
      const provider = providers.add((req.body ?? {}) as SaveProviderRequest);
      changed();
      res.json({ provider, providers: providers.list() });
    }),
  );

  router.put(
    '/providers/:id',
    asyncRoute((req, res) => {
      const provider = providers.update(
        paramStr(req.params.id),
        (req.body ?? {}) as SaveProviderRequest,
      );
      changed();
      res.json({ provider, providers: providers.list() });
    }),
  );

  router.delete(
    '/providers/:id',
    asyncRoute((req, res) => {
      providers.remove(paramStr(req.params.id));
      changed();
      res.json({ providers: providers.list() });
    }),
  );

  // Settings → Models (PROVIDERS.md "Model limits"): one model's own numbers; `limits: null` is Reset.
  router.put(
    '/providers/:id/model-limits',
    asyncRoute((req, res) => {
      const body = (req.body ?? {}) as { model?: unknown; limits?: unknown };
      const provider = providers.setModelLimits(paramStr(req.params.id), body.model, body.limits);
      changed();
      res.json({ provider, providers: providers.list() });
    }),
  );

  router.post(
    '/providers/:id/move',
    asyncRoute((req, res) => {
      const toIndex = Number((req.body as { toIndex?: unknown } | undefined)?.toIndex);
      if (!Number.isFinite(toIndex)) throw new StoreError('Say where to move the provider.', 400);
      const list = providers.move(paramStr(req.params.id), toIndex);
      changed();
      res.json({ providers: list });
    }),
  );

  router.get(
    '/providers/:id/key',
    asyncRoute((req, res) => {
      const provider = providers.get(paramStr(req.params.id));
      res.setHeader('cache-control', 'no-store');
      res.json({ key: providers.getKey(provider.id) });
    }),
  );

  router.get(
    '/providers/:id/check',
    asyncRoute(async (req, res) => {
      const provider = providers.get(paramStr(req.params.id));
      res.setHeader('cache-control', 'no-store');
      res.json(await providerModels.check(provider));
    }),
  );

  /**
   * Server Stats' live numbers of an own server with Server Stats on (LOCAL-MODELS.md), from its standard addresses.
   * While a chat whose model is this provider's compacts, `sink.compacting` names it.
   */
  router.get(
    '/providers/:id/numbers',
    asyncRoute(async (req, res) => {
      const provider = providers.get(paramStr(req.params.id));
      if (provider.type !== 'own' || !provider.stats)
        throw new StoreError(`Server Stats is Off for ${provider.name}.`, 409);
      const numbers = await providerModels.liveNumbers(provider, {
        about: req.query.about === '1',
      });
      if (numbers.state === 'running' && numbers.fields) {
        const compacting = chatsCompactingOn(
          provider,
          store.getSettings().providers,
          sessionManager.getCompactingSessions(),
          (model) => {
            const id = splitProviderModelId(model)?.provider;
            return id?.startsWith(PROVIDER_PREFIX) ? id.slice(PROVIDER_PREFIX.length) : null;
          },
        );
        if (compacting) numbers.fields[SINK_FIELD_COMPACTING] = compacting;
      }
      res.setHeader('cache-control', 'no-store');
      res.json(numbers);
    }),
  );

  /**
   * The latest check of every provider, with its models (PROVIDERS.md "Models"). `?fresh=1` (the model picker opening)
   * checks again each provider whose check is older than half a minute.
   */
  router.get(
    '/providers/models',
    asyncRoute(async (req, res) => {
      res.setHeader('cache-control', 'no-store');
      const fresh = req.query.fresh === '1';
      res.json({ checks: await providerModels.latestChecks(fresh ? 30_000 : Infinity) });
    }),
  );
}
