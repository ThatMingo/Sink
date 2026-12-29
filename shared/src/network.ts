/**
 * Settings → Network (docs/NEW DOCS/SETTINGS.md "Network"): the addresses that agents and the Terminal may reach
 * although Sink's internet gateway would refuse them. One rule for what such an entry may be, for the screen and the
 * server.
 */

export interface NetworkStatus {
  /** Sink runs its own internet gateway: only then is there anything to set (the two boxes, docs/WORK/M4-PLAN.md). */
  managed: boolean;
  running: boolean;
  /** Why the internet gateway doesn't run, in plain words. */
  problem: string | null;
  /** Each as `checkNetworkAddress` writes it. */
  allowed: string[];
  /** The server's own public addresses, which agents can't reach (`SINK_HOST_ADDRESSES`). */
  hostAddresses: string[];
}

export type NetworkAddress = {
  /** How Sink writes it: address, a colon, port. */
  text: string;
  host: string;
  port: number;
  /**
   * `address`: one address or a range (`192.168.1.0/24`); `name`: a name (`nas.home`); `any`: `*`, every address on the
   * public internet.
   */
  kind: 'address' | 'name' | 'any';
};

export const NETWORK_ADDRESSES_MAX = 100;

const V4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/;
const NAME =
  /^(?=.{1,253}$)[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?(?:\.[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?)*$/;

/** Whether this is an IPv4 address, or a range when it has a `/`. */
export function isIPv4OrRange(text: string): boolean {
  const m = V4.exec(text);
  return !!m && m.slice(1, 5).every((p) => Number(p) <= 255) && Number(m[5] ?? 32) <= 32;
}

/** An IPv6 address or range, as the browser itself reads it (one reader for both sides, no list of forms). */
export function isIPv6OrRange(text: string): boolean {
  const [address, prefix, more] = text.split('/');
  if (!address?.includes(':') || more !== undefined || /[^0-9a-f:.]/i.test(address)) return false;
  if (prefix !== undefined && !(/^\d{1,3}$/.test(prefix) && Number(prefix) <= 128)) return false;
  try {
    return new URL(`http://[${address}]/`).hostname.length > 2;
  } catch {
    return false;
  }
}

/** What the owner typed, read as one address with its port, or why it can't be one. */
export function checkNetworkAddress(typed: string): NetworkAddress | { error: string } {
  let text = typed.trim().toLowerCase();
  if (!text) return { error: 'Type an address with its port, such as nas.home:8080.' };
  // A web address pasted whole: its scheme gives the port when it names none.
  let usual: number | null = null;
  const scheme = /^(https?):\/\//.exec(text);
  if (scheme) {
    usual = scheme[1] === 'https' ? 443 : 80;
    text = text.slice(scheme[0].length).replace(/[/?#].*$/, '');
  }
  const m = /^(?:\[([^\]]+)\]|([^:]+))(?::(\d{1,5}))?$/.exec(text);
  const host = m?.[1] ?? m?.[2] ?? '';
  const port = m?.[3] ? Number(m[3]) : usual;
  if (!m || !host) return { error: 'Type an address with its port, such as nas.home:8080.' };
  if (port === null) return { error: `Add the port, such as ${host}:8080.` };
  if (port < 1 || port > 65535) return { error: 'A port is a number from 1 to 65535.' };
  const six = m[1] !== undefined;
  const whole = (kind: NetworkAddress['kind']): NetworkAddress => ({
    text: `${six ? `[${host}]` : host}:${port}`,
    host,
    port,
    kind,
  });
  if (six)
    return isIPv6OrRange(host)
      ? isOwnBox(host)
        ? { error: OWN_BOX }
        : whole('address')
      : { error: `${host} isn't an address.` };
  if (host === '*') return whole('any');
  if (isIPv4OrRange(host)) return isOwnBox(host) ? { error: OWN_BOX } : whole('address');
  // Only digits and dots, or a `/`: meant as an address, but it isn't one.
  if (/^[\d.]+$/.test(host) || !NAME.test(host)) return { error: `${host} isn't an address.` };
  if (isOwnBox(host)) return { error: OWN_BOX };
  return whole('name');
}

const OWN_BOX =
  "That is Sink's own box, which agents never reach. For another program on this computer, use the computer's address in your network.";

/** Addresses that would mean Sink's own box, seen from the internet gateway. */
function isOwnBox(host: string): boolean {
  return (
    /^(127|0)\./.test(host) ||
    /^[0:]*:(0*1)?(\/\d+)?$/.test(host) ||
    host === 'core' ||
    host === 'localhost' ||
    host.endsWith('.localhost')
  );
}
