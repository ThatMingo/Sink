import type http from 'node:http';
import { createAuthProxy, framePolicy, withoutSinkCookie } from './auth-proxy.js';
import type { AuthService } from './auth.js';

// ============================================================================
// Shows dsh's own web UI behind Sink's login. It has a port of its own, so dsh's page is another
// origin than Sink's and can't act as Sink.
// ============================================================================

export { framePolicy, withoutSinkCookie };

export interface DshProxyOptions {
  auth: AuthService;
  /** Where dsh listens on this machine; null while it doesn't run. */
  targetPort: () => number | null;
  /** The address Sink itself was last opened at (`https://host:port`): only its page may show dsh. */
  sinkOrigin: () => string | null;
  /** Behind a trusted reverse proxy (SINK_TRUST_PROXY). */
  trustProxy: boolean;
}

export function createDshProxy(opts: DshProxyOptions): http.Server {
  return createAuthProxy({
    auth: opts.auth,
    sinkOrigin: opts.sinkOrigin,
    trustProxy: opts.trustProxy,
    route: () => {
      const port = opts.targetPort();
      return port === null ? { status: 503, text: 'dsh is not running.' } : { port };
    },
    answerHeaders: (headers) => {
      // The launch token in dsh's address must not leave the page.
      headers['referrer-policy'] = 'no-referrer';
    },
    noAnswerText: 'dsh does not answer.',
  });
}
