import { useEffect, useRef, useState } from 'react';
import {
  autoServer,
  seeServer,
  serverWork,
  type Provider,
  type ServerNumbers,
  type ServerSeen,
} from '@sink/shared';
import { api } from '../state/api';

export type ServerCheck = ServerNumbers;
/** A server Server Stats shows: an own server in Settings → Providers with Server Stats on. */
export type StatsServer = Pick<Provider, 'id' | 'name' | 'address' | 'stats'>;
export type Fields = Record<string, number | string | boolean | null>;
/** Recent numbers for Graphs: kept in memory only while they're shown (LOCAL-MODELS.md "Rows"). */
export interface StatsSample {
  t: number;
  fields: Fields;
}

/** A server's state in one or two words, for the server picker (LOCAL-MODELS.md "Server Stats"). */
export function serverStateWord(check: ServerCheck | undefined): string {
  if (!check) return 'Checking…';
  if (check.state === 'running') return 'Running';
  if (check.state === 'key_refused') return 'Key needed';
  if (check.state === 'not_supported') return 'No numbers';
  return 'Not running';
}

/** What Server Stats says for a server that shows no numbers: it is off, or gives none (the message says why). */
export function serverStateTitle(name: string, check: ServerCheck): string {
  return check.state === 'not_running' ? `${name} isn't running` : `No numbers from ${name}`;
}

export const GRAPH_WINDOW_MS = 5 * 60 * 1000;
const NUMBERS_EVERY_MS = 1000;
const NOTHING_YET = { id: null, fields: {} };
const NO_FIELDS: Fields = {};
const RUNNING_CHECK_EVERY_MS = 5000;
const LONGEST_WAIT_MS = 30000;

/**
 * Server Stats' requests (LOCAL-MODELS.md "Server Stats"): only while `active` (the Panel shown in full, or Settings →
 * Server Stats shown), only the shown server for numbers every second, and — while Auto is chosen — a check of which
 * servers run every few seconds. After a failed request it waits longer before asking again.
 */
export function useServerStats({
  servers,
  chosen,
  active,
  about = false,
}: {
  servers: StatsServer[];
  /** 'auto', or a server's id. */
  chosen: string;
  active: boolean;
  /** Also ask what the server says about each number, for the list to tick. */
  about?: boolean;
}): {
  shown: StatsServer | null;
  checks: Record<string, ServerCheck>;
  fields: Fields | undefined;
  history: StatsSample[];
  /** Every field the shown server has reported while this was open: ready-made rows stay when a value goes away. */
  reported: Fields;
  refresh: () => void;
} {
  const [checks, setChecks] = useState<Record<string, ServerCheck>>({});
  const [history, setHistory] = useState<StatsSample[]>([]);
  const [nonce, setNonce] = useState(0);
  const [reported, setReported] = useState<{ id: string | null; fields: Fields }>(NOTHING_YET);
  const checksRef = useRef(checks);
  checksRef.current = checks;

  const auto = chosen === 'auto' || !servers.some((s) => s.id === chosen);
  const [autoId, setAutoId] = useState<string | null>(null);
  const seen = useRef<Record<string, ServerSeen>>({});
  const serversRef = useRef(servers);
  serversRef.current = servers;
  /** Keeps what the servers just said about their work. */
  const noteWork = (results: ServerCheck[]) => {
    const now = Date.now();
    for (const r of results) {
      const work = r.state === 'running' ? serverWork(r.fields ?? {}) : null;
      seen.current[r.providerId] = seeServer(seen.current[r.providerId], work, now);
    }
  };
  /** Auto chooses once every server was just asked, never on an old answer. */
  const chooseAuto = () => {
    const order = serversRef.current.map((s) => s.id);
    setAutoId((current) => autoServer(order, seen.current, current, Date.now()));
  };
  const shown = servers.find((s) => s.id === (auto ? autoId : chosen)) ?? null;
  const shownId = shown?.id ?? null;
  const serversKey = servers
    .map((s) => `${s.id}|${s.address}|${s.stats?.numbersAddress ?? ''}`)
    .join(',');

  // Which servers run (Auto).
  useEffect(() => {
    if (!active || !auto || servers.length === 0) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wait = RUNNING_CHECK_EVERY_MS;
    const tick = async () => {
      const results = await Promise.all(
        servers.map((s) =>
          api.serverNumbers(s.id).catch((err: unknown): ServerCheck => ({
            providerId: s.id,
            state: 'not_running',
            message: err instanceof Error ? err.message : String(err),
            checkedAt: new Date().toISOString(),
          })),
        ),
      );
      if (cancelled) return;
      noteWork(results);
      chooseAuto();
      setChecks((prev) => {
        const next = { ...prev };
        for (const r of results) {
          // Keep the shown server's numbers; they come from the other request.
          next[r.providerId] = {
            ...r,
            fields: prev[r.providerId]?.fields,
            about: prev[r.providerId]?.about,
          };
        }
        return next;
      });
      wait = results.some((r) => r.state === 'running')
        ? RUNNING_CHECK_EVERY_MS
        : Math.min(wait * 2, LONGEST_WAIT_MS);
      timer = setTimeout(() => void tick(), wait);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, auto, serversKey, nonce]);

  // The shown server's numbers.
  useEffect(() => {
    setHistory([]);
    if (!active || !shownId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wait = NUMBERS_EVERY_MS;
    const tick = async () => {
      const r = await api.serverNumbers(shownId, about).catch((err: unknown): ServerCheck => ({
        providerId: shownId,
        state: 'not_running',
        message: err instanceof Error ? err.message : String(err),
        checkedAt: new Date().toISOString(),
      }));
      if (cancelled) return;
      noteWork([r]);
      setChecks((prev) => ({ ...prev, [shownId]: r }));
      if (r.state === 'running' && r.fields) {
        const now = Date.now();
        const fields = r.fields;
        setReported((old) => {
          if (old.id !== shownId) return { id: shownId, fields };
          return Object.keys(fields).every((f) => f in old.fields)
            ? old
            : { id: shownId, fields: { ...old.fields, ...fields } };
        });
        setHistory((h) => [...h.filter((x) => now - x.t <= GRAPH_WINDOW_MS), { t: now, fields }]);
        wait = NUMBERS_EVERY_MS;
      } else {
        wait = Math.min(wait * 2, LONGEST_WAIT_MS);
      }
      timer = setTimeout(() => void tick(), wait);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [active, shownId, serversKey, nonce, about]);

  const shownCheck = shownId ? checks[shownId] : undefined;
  return {
    shown,
    checks,
    fields: shownCheck?.state === 'running' ? shownCheck.fields : undefined,
    history,
    reported: reported.id === shownId ? reported.fields : NO_FIELDS,
    refresh: () => setNonce((n) => n + 1),
  };
}
