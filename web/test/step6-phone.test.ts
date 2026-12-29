import assert from 'node:assert/strict';
import test from 'node:test';
import type { Project, Session } from '@sink/shared';
import {
  PHONE_BREAKPOINT_PX,
  buildPhoneProjectGroups,
  formatPhoneShortAge,
  isPhoneViewportWidth,
  phoneSessionSigns,
} from '../src/lib/phone-layout';

function makeProject(id: string, name: string, order: number): Project {
  return {
    id,
    name,
    path: `/projects/${id}`,
    order,
    createdAt: '2026-01-01T00:00:00.000Z',
    lastOpenedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeSession(id: string, projectId: string, overrides: Partial<Session> = {}): Session {
  return {
    id,
    projectId,
    harnessId: 'pi',
    title: `Session ${id}`,
    pinned: false,
    approvalMode: 'ask',
    createdAt: '2026-01-01T00:00:00.000Z',
    lastActivityAt: '2026-01-01T00:00:00.000Z',
    signs: {
      approval: false,
      failed: false,
      working: false,
      workingOutside: false,
      newMessages: false,
    },
    ...overrides,
  };
}

test('isPhoneViewportWidth matches mobile widths up to PHONE_BREAKPOINT_PX', () => {
  assert.equal(PHONE_BREAKPOINT_PX, 768);
  assert.equal(isPhoneViewportWidth(390), true);
  assert.equal(isPhoneViewportWidth(768), true);
  assert.equal(isPhoneViewportWidth(769), false);
  assert.equal(isPhoneViewportWidth(1280), false);
  assert.equal(isPhoneViewportWidth(0), false);
  assert.equal(isPhoneViewportWidth(Number.NaN), false);
});

test('buildPhoneProjectGroups orders projects, sorts pinned sessions first, and rolls up signs', () => {
  const projects = [makeProject('p2', 'Beta', 2), makeProject('p1', 'Alpha', 1)];
  const sessions = [
    makeSession('s-old', 'p1', {
      lastActivityAt: '2026-01-01T01:00:00.000Z',
      signs: {
        approval: false,
        failed: true,
        working: false,
        workingOutside: false,
        newMessages: false,
      },
    }),
    makeSession('s-pin', 'p1', {
      pinned: true,
      lastActivityAt: '2026-01-01T00:30:00.000Z',
      signs: {
        approval: true,
        failed: false,
        working: false,
        workingOutside: false,
        newMessages: false,
      },
    }),
    makeSession('s-new', 'p1', {
      lastActivityAt: '2026-01-01T02:00:00.000Z',
      signs: {
        approval: false,
        failed: false,
        working: false,
        workingOutside: true,
        newMessages: true,
      },
    }),
  ];

  const groups = buildPhoneProjectGroups(projects, sessions);
  assert.equal(groups.length, 2);
  assert.equal(groups[0]?.project.id, 'p1');
  assert.equal(groups[1]?.project.id, 'p2');

  assert.deepEqual(
    groups[0]?.sessions.map((s) => s.id),
    ['s-pin', 's-new', 's-old'],
  );
  assert.deepEqual(phoneSessionSigns(groups[0].sessions).filter(Boolean), [
    'approval',
    'outside',
    'failed',
    'new',
  ]);
  const working = makeSession('s-working', 'p1');
  working.signs.working = true;
  working.signs.newMessages = true;
  working.signs.failed = true;
  assert.deepEqual(phoneSessionSigns([working]).filter(Boolean), ['working', 'failed']);
  // Waiting for the owner's answer, it doesn't turn as well (owner, 2026-12-27).
  const asking = makeSession('s-asking', 'p1');
  asking.signs.working = true;
  asking.signs.approval = true;
  assert.deepEqual(phoneSessionSigns([asking]).filter(Boolean), ['approval']);
  assert.deepEqual(phoneSessionSigns([...groups[0].sessions, working]).filter(Boolean), [
    'approval',
    'working',
    'outside',
    'failed',
    'new',
  ]);

  assert.equal(groups[1]?.sessions.length, 0);
  assert.deepEqual(phoneSessionSigns(groups[1].sessions).filter(Boolean), []);
});

test('formatPhoneShortAge formats recent, minute, hour, and day timestamps', () => {
  const now = Date.now();
  assert.equal(formatPhoneShortAge(new Date(now - 10_000).toISOString()), 'now');
  assert.equal(formatPhoneShortAge(new Date(now - 5 * 60_000).toISOString()), '5m');
  assert.equal(formatPhoneShortAge(new Date(now - 2 * 3600_000).toISOString()), '2h');
  assert.equal(formatPhoneShortAge(new Date(now - 3 * 86400_000).toISOString()), '3d');
  assert.equal(formatPhoneShortAge('invalid'), '');
});
