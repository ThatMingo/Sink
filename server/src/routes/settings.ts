// Settings, loaded themes and the saved layout.
// Every address here is behind the sign-in check: routes.ts puts auth.requireApiAuth in front of all of them
// (only sign-in status, sign-in and sign-out are open: PUBLIC_API_PATHS in auth.ts).
import type { Router } from 'express';
import {
  isValidStatsRows,
  parseThemeFile,
  type ImportSettingsRequest,
  type UpdateSettingsRequest,
} from '@sink/shared';
import { settingsPatchProblem } from '../settings-validation.js';
import { StoreError } from '../store.js';
import { asyncRoute, paramStr, type RouteContext } from './context.js';

export function registerSettingsRoutes(router: Router, ctx: RouteContext): void {
  const { store, litellm, sessionManager, broadcast, providerModels } = ctx;

  // ==========================================================================
  // Settings
  // ==========================================================================

  router.get(
    '/settings',
    asyncRoute((_req, res) => {
      res.json(store.getSettings());
    }),
  );

  router.patch(
    '/settings',
    asyncRoute(async (req, res) => {
      const patch = (req.body ?? {}) as UpdateSettingsRequest;
      const { asking } = store.getSettings().harnesses;
      const updated = store.updateSettings(patch);
      broadcast({ type: 'settings_updated', settings: updated });
      sessionManager.helperChats.settingsChanged(asking);

      if (patch.litellm) {
        void litellm.syncHarnessConfigs();
        void sessionManager.refreshHarnessStatuses(false);
      }

      res.json(updated);
    }),
  );

  /**
   * Import settings (SETTINGS.md "Export and import"; review A re-check, finding 23): one request, checked whole before
   * anything is saved. The providers are saved first, then the settings; a settings change was checked before either.
   */
  router.post(
    '/settings/import',
    asyncRoute(async (req, res) => {
      const body = (req.body ?? {}) as Partial<ImportSettingsRequest>;
      const patch = (body.patch ?? {}) as UpdateSettingsRequest;
      const problem = settingsPatchProblem(patch, store.getSettings().harnesses.added);
      if (problem) throw new StoreError(problem, 400);
      const statsRows = Array.isArray(body.statsRows) ? body.statsRows : [];
      // Checked before anything is saved, like the rest of the import.
      for (const item of statsRows) {
        if (
          !item ||
          typeof item.providerName !== 'string' ||
          !isValidStatsRows({ server: item.rows })
        )
          throw new StoreError('The Server Stats rows in the file can not be read.', 400);
      }
      const saveProviders = store.providers.prepareImport(body.providers);
      saveProviders();
      // Server Stats rows go to their server by its name, now that the imported servers have their ids here.
      const byName = new Map(
        store.getSettings().providers.map((p) => [p.name.toLowerCase(), p.id] as const),
      );
      const rows: Record<string, unknown> = {};
      for (const item of statsRows) {
        const id = byName.get(item.providerName.toLowerCase());
        if (id) rows[id] = item.rows;
      }
      if (Object.keys(rows).length)
        patch.serverStats = { rows: { ...(patch.serverStats?.rows ?? {}), ...rows } } as never;
      const { asking } = store.getSettings().harnesses;
      const updated = store.updateSettings(patch);
      broadcast({ type: 'settings_updated', settings: updated });
      sessionManager.helperChats.settingsChanged(asking);
      if (body.providers?.length) providerModels.providersChanged();
      if (patch.litellm) {
        void litellm.syncHarnessConfigs();
        void sessionManager.refreshHarnessStatuses(false);
      }
      res.json(updated);
    }),
  );

  router.post(
    '/settings/reset',
    asyncRoute(async (_req, res) => {
      const { asking } = store.getSettings().harnesses;
      const reset = store.resetSettings();
      broadcast({ type: 'settings_updated', settings: reset });
      sessionManager.helperChats.settingsChanged(asking);
      void litellm.syncHarnessConfigs();
      providerModels.providersChanged();
      void sessionManager.refreshHarnessStatuses(false);
      res.json(reset);
    }),
  );

  // ==========================================================================
  // Loaded themes (APP-BASICS.md "Themes"): Load theme and Remove in Settings → Appearance
  // ==========================================================================

  router.get(
    '/themes',
    asyncRoute((_req, res) => {
      res.json({ themes: store.listThemes() });
    }),
  );

  router.post(
    '/themes',
    asyncRoute((req, res) => {
      const body = (req.body ?? {}) as { text?: unknown };
      if (typeof body.text !== 'string' || body.text.length > 256 * 1024) {
        throw new StoreError('Choose a theme file (at most 256 KB).', 400);
      }
      const parsed = parseThemeFile(body.text);
      if ('error' in parsed) throw new StoreError(parsed.error, 400);
      const result = store.saveTheme(parsed.theme);
      broadcast({ type: 'themes_updated', themes: result.themes });
      if (result.settings) broadcast({ type: 'settings_updated', settings: result.settings });
      res.json({ themes: result.themes, theme: parsed.theme, replaced: result.replaced });
    }),
  );

  router.delete(
    '/themes/:name',
    asyncRoute((req, res) => {
      const result = store.removeTheme(paramStr(req.params.name));
      broadcast({ type: 'themes_updated', themes: result.themes });
      if (result.settings) broadcast({ type: 'settings_updated', settings: result.settings });
      res.json({ themes: result.themes });
    }),
  );

  // ==========================================================================
  // What agents ask to change (setting-requests.ts), from outside a chat. One from a chat is an approval there.
  // ==========================================================================

  router.post('/setting-questions/:id', (req, res) => {
    const allow = (req.body as { allow?: unknown } | null)?.allow;
    if (typeof allow !== 'boolean' && allow !== null)
      throw new StoreError('allow must be true, false or null', 400);
    if (!ctx.settingRequests?.answer(req.params.id, allow))
      throw new StoreError('This question is answered already', 409);
    res.json({ ok: true });
  });

  /** Undo of the last such change (`undo: true`), or closing the offer. */
  router.post('/setting-undo/:id', (req, res) => {
    const undo = (req.body as { undo?: unknown } | null)?.undo;
    if (typeof undo !== 'boolean') throw new StoreError('undo must be true or false', 400);
    if (!ctx.settingRequests?.undo(req.params.id, undo))
      throw new StoreError('This was changed again since, or taken back already', 409);
    res.json({ ok: true });
  });

  // ==========================================================================
  // Per-User Layout
  // ==========================================================================

  router.put(
    '/layout',
    asyncRoute((req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const username = req.user!.username;
      const baseRevision = body.baseRevision;
      const saveId = body.saveId;
      if (
        (baseRevision !== undefined && !Number.isSafeInteger(baseRevision)) ||
        (saveId !== undefined && (typeof saveId !== 'string' || saveId.length > 200))
      ) {
        res.status(400).json({ error: 'Invalid layout revision.' });
        return;
      }
      const result = store.saveLayout(username, body.layout, {
        baseRevision: baseRevision as number | undefined,
        saveId: saveId as string | undefined,
      });
      if (!result.saved) {
        res.status(409).json({
          error: 'The layout was changed on another device.',
          layout: result.layout,
        });
        return;
      }
      broadcast({ type: 'layout_updated', layout: result.layout }, username);
      res.json({ layout: result.layout });
    }),
  );

  router.post(
    '/layout/reset',
    asyncRoute((req, res) => {
      const username = req.user!.username;
      const layout = store.resetLayout(username);
      broadcast({ type: 'layout_updated', layout }, username);
      res.json({ layout });
    }),
  );
}
