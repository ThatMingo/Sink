// Signing in and out, signed-in devices, phone alerts and GitHub sign-in.
// Every address here is behind the sign-in check: routes.ts puts auth.requireApiAuth in front of all of them
// (only sign-in status, sign-in and sign-out are open: PUBLIC_API_PATHS in auth.ts).
import type { Router } from 'express';
import {
  readPhoneAlerts,
  type AuthStatusResponse,
  type LoginRequest,
  type LoginResponse,
  type SignedInDevicesResponse,
  type SignOutOthersResponse,
} from '@sink/shared';
import type { AuthenticatedRequest } from '../auth.js';
import { parsePhoneSubscription } from '../phone-push.js';
import { StoreError } from '../store.js';
import { asyncRoute, describeWait, getClientIp, type RouteContext } from './context.js';

export function registerAuthRoutes(router: Router, ctx: RouteContext): void {
  const { config, auth, store, endLogins, phonePush, github } = ctx;

  // ==========================================================================
  // Auth
  // ==========================================================================

  router.get(
    '/auth/status',
    asyncRoute((req, res) => {
      const user = auth.renewSession(req, res);
      res.setHeader('Cache-Control', 'no-store');
      const body: AuthStatusResponse = user
        ? { authenticated: true, user }
        : { authenticated: false };
      res.json(body);
    }),
  );

  router.post(
    '/auth/login',
    asyncRoute((req, res) => {
      const ip = getClientIp(req, config.trustProxy);
      const waitMs = auth.loginWaitMs(ip);
      if (waitMs > 0) {
        const seconds = Math.ceil(waitMs / 1000);
        const body: LoginResponse = {
          ok: false,
          error: `Too many wrong passwords. Try again in ${describeWait(seconds)}.`,
        };
        res.setHeader('Retry-After', String(seconds));
        res.status(429).json(body);
        return;
      }

      if (!auth.hasConfiguredUsers()) {
        const body: LoginResponse = {
          ok: false,
          error: 'Server authentication is not configured (set SINK_USER and SINK_PASS).',
        };
        res.status(503).json(body);
        return;
      }

      const { username, password } = (req.body ?? {}) as Partial<LoginRequest>;
      if (typeof username !== 'string' || typeof password !== 'string') {
        const body: LoginResponse = { ok: false, error: 'Username and password are required.' };
        res.status(400).json(body);
        return;
      }

      const user = auth.verifyCredentials(username, password);
      if (!user) {
        const inARow = auth.recordFailedLogin(ip);
        // Never the typed name or password: people sometimes type the password into the name field.
        store.recordError('sign-in', `Wrong username or password from ${ip} (${inARow} in a row).`);
        const body: LoginResponse = { ok: false, error: 'Invalid username or password.' };
        res.status(401).json(body);
        return;
      }

      auth.clearLoginFailures(ip);
      auth.startLogin(req, res, user.username);
      const body: LoginResponse = { ok: true, user };
      res.json(body);
    }),
  );

  router.post(
    '/auth/logout',
    asyncRoute((req, res) => {
      const login = auth.verifySession(auth.getSessionToken(req));
      if (login) endLogins([login.id]);
      auth.clearSessionCookie(req, res);
      res.json({ ok: true });
    }),
  );

  // Settings → General → Signed-in devices.
  router.get(
    '/auth/logins',
    asyncRoute((req, res) => {
      const current = auth.verifySession(auth.getSessionToken(req))!;
      res.setHeader('Cache-Control', 'no-store');
      const body: SignedInDevicesResponse = {
        devices: auth.logins
          .list(current.user.username)
          .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
          .map((login) => ({
            device: login.device,
            createdAt: new Date(login.createdAt).toISOString(),
            lastUsedAt: new Date(login.lastUsedAt).toISOString(),
            current: login.id === current.id,
          })),
      };
      res.json(body);
    }),
  );

  router.post(
    '/auth/logins/sign-out-others',
    asyncRoute((req, res) => {
      const current = auth.verifySession(auth.getSessionToken(req))!;
      const others = auth.logins
        .list(current.user.username)
        .filter((login) => login.id !== current.id);
      const body: SignOutOthersResponse = { signedOut: endLogins(others.map((login) => login.id)) };
      res.json(body);
    }),
  );

  router.get(
    '/phone/notifications',
    asyncRoute((req, res) => {
      const login = auth.verifySession(auth.getSessionToken(req))!;
      res.json(phonePush.status(login));
    }),
  );

  router.put(
    '/phone/notifications',
    asyncRoute((req, res) => {
      const login = auth.verifySession(auth.getSessionToken(req))!;
      if (!phonePush.status(login).publicKey)
        throw new StoreError('Phone notifications are not set up on this server.', 503);
      const subscription = parsePhoneSubscription(req.body);
      if (!subscription)
        throw new StoreError('This phone could not register for notifications.', 400);
      // Without `alerts` (a page from before this choice existed) the phone keeps what it had.
      const alerts =
        req.body.alerts === undefined
          ? phonePush.status(login).alerts
          : readPhoneAlerts(req.body.alerts);
      if (!alerts) throw new StoreError('Sink could not read what to notify about.', 400);
      phonePush.replace(login, subscription, alerts);
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/phone/notifications',
    asyncRoute((req, res) => {
      const login = auth.verifySession(auth.getSessionToken(req))!;
      phonePush.remove(login.id);
      res.json({ ok: true });
    }),
  );

  router.get(
    '/github',
    asyncRoute(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json(await github.status(req.user!.username));
    }),
  );

  router.post(
    '/github/login',
    asyncRoute((req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ url: github.start(req.user!.username) });
    }),
  );

  router.get(
    '/github/callback',
    asyncRoute(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      try {
        const { state, code } = req.query;
        if (typeof state !== 'string' || typeof code !== 'string')
          throw new StoreError('GitHub login was cancelled.', 400);
        await github.complete(req.user!.username, state, code);
        res.redirect(303, '/#github-connected');
      } catch (error) {
        store.recordError(
          'github',
          error instanceof StoreError ? error.message : 'GitHub login failed',
        );
        res.redirect(303, '/#github-login-failed');
      }
    }),
  );

  router.delete(
    '/github/login',
    asyncRoute(async (req, res) => {
      await github.remove(req.user!.username);
      res.json(await github.status(req.user!.username));
    }),
  );

  // Settings → General → Set up GitHub: GitHub's form filled in, then back here with the new App, then the login.
  router.post(
    '/github/app',
    asyncRoute((req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      // The browser's own word for the address Sink is open at, already checked to be Sink's (app.ts).
      res.json(github.startApp(req.user!.username, req.headers.origin ?? ''));
    }),
  );

  const githubReturn = (
    path: string,
    next: (req: AuthenticatedRequest) => Promise<string> | string,
  ) =>
    router.get(
      path,
      asyncRoute(async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Referrer-Policy', 'no-referrer');
        try {
          res.redirect(303, await next(req));
        } catch (error) {
          store.recordError(
            'github',
            error instanceof StoreError ? error.message : 'GitHub setup failed',
          );
          res.redirect(303, '/#github-setup-failed');
        }
      }),
    );
  githubReturn('/github/app/created', (req) => {
    const { state, code } = req.query;
    if (typeof state !== 'string' || typeof code !== 'string')
      throw new StoreError('GitHub setup was cancelled.', 400);
    return github.completeApp(req.user!.username, state, code);
  });
  githubReturn('/github/app/installed', (req) => github.start(req.user!.username));

  router.delete(
    '/github/app',
    asyncRoute(async (req, res) => {
      await github.removeApp();
      res.json(await github.status(req.user!.username));
    }),
  );
}
