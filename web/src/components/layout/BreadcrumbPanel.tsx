import { useMemo, useState } from 'react';
import { chatInList, withoutOlderVersions } from '../../lib/helper-rows';
import { shortcutHint } from '../../lib/shortcut-labels';
import {
  harnessColor,
  harnessInfo,
  type ContainerId,
  type HarnessId,
  hasChatSessions,
} from '@sink/shared';
import { useSink } from '../../state/store';
import { SinkIcon, SinkPill, SinkPopup, SinkSign, type SinkPopupEntry } from '../primitives';
import { useEditLayout } from './EditLayoutContext';

export interface BreadcrumbPanelProps {
  inContainer?: ContainerId;
  inPopup?: boolean;
}

type MenuKind = 'projects' | 'sessions';

export function BreadcrumbPanel({ inContainer, inPopup }: BreadcrumbPanelProps) {
  const sink = useSink();
  const edit = useEditLayout();
  const [openMenu, setOpenMenu] = useState<{ kind: MenuKind; anchor: HTMLButtonElement } | null>(
    null,
  );

  const projectSessions = useMemo(() => {
    if (!sink.activeProject) return [];
    return withoutOlderVersions(sink.sessions)
      .filter((s) => s.projectId === sink.activeProject!.id && hasChatSessions(s.harnessId))
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt);
      });
  }, [sink.sessions, sink.activeProject]);

  // An older version is shown: its chat in the list is the chosen one.
  const activeInList = chatInList(sink.sessions, sink.activeSession?.id ?? null);

  const getHarnessColor = (id: HarnessId): string => harnessColor(id, sink.settings.harnesses);

  const activeHarnessId: HarnessId = sink.activeSession?.harnessId ?? sink.activeBlankHarnessId;
  const activeHarnessMeta = harnessInfo(activeHarnessId, sink.settings.harnesses.added);
  const activeHarnessColor = getHarnessColor(activeHarnessId);

  const toggleMenu = (kind: MenuKind, anchor: HTMLButtonElement) => {
    setOpenMenu((current) => (current?.kind === kind ? null : { kind, anchor }));
  };

  const projectMenu =
    openMenu?.kind === 'projects' ? (
      <SinkPopup
        width={260}
        maxHeight={360}
        ariaLabel="Switch project"
        anchor={openMenu.anchor}
        preferAbove={inContainer === 'bottomBar'}
        onClose={() => setOpenMenu(null)}
        items={[
          { type: 'title', label: 'Projects' },
          ...[...sink.projects]
            .sort((a, b) => a.order - b.order)
            .map((p): SinkPopupEntry => ({
              id: p.id,
              sign: 'letter',
              signText: p.name.trim()[0]?.toUpperCase() || 'P',
              signImage: p.icon,
              label: p.name,
              chosen: p.id === sink.activeProject?.id,
              onClick: () => {
                setOpenMenu(null);
                sink.selectProject(p.id);
              },
            })),
          {
            id: '__new_project__',
            icon: 'plus',
            label: 'New project…',
            onClick: () => {
              setOpenMenu(null);
              edit.openNewProject();
            },
          },
          {
            id: '__open_folder__',
            icon: 'folderPlus',
            label: 'Open folder…',
            onClick: () => {
              setOpenMenu(null);
              edit.openExistingFolder();
            },
          },
        ]}
      />
    ) : null;

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        minWidth: 0,
        maxWidth: '100%',
        height: inPopup ? 'auto' : 30,
        padding: inPopup ? '6px 8px' : '0 2px',
      }}
    >
      {!sink.activeProject ? (
        <div style={{ position: 'relative', minWidth: 0, maxWidth: '100%' }}>
          <button
            type="button"
            onClick={(event) => toggleMenu('projects', event.currentTarget)}
            aria-haspopup="menu"
            aria-expanded={openMenu?.kind === 'projects'}
            style={{
              height: 30,
              padding: '0 10px',
              borderRadius: 'var(--radius-pill)',
              border: 'none',
              background: 'transparent',
              color: 'var(--text-3)',
              fontSize: 14,
              fontWeight: 500,
              whiteSpace: 'nowrap',
              maxWidth: '100%',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            No project open
          </button>
          {projectMenu}
        </div>
      ) : (
        <nav
          aria-label="Breadcrumb"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            minWidth: 0,
            flex: 1,
          }}
        >
          {/* Project switcher */}
          <div style={{ position: 'relative', flexShrink: 1, minWidth: 0 }}>
            <button
              type="button"
              aria-expanded={openMenu?.kind === 'projects'}
              aria-haspopup="menu"
              title={sink.activeProject.name}
              onClick={(event) => toggleMenu('projects', event.currentTarget)}
              style={{
                height: 30,
                padding: '0 10px',
                borderRadius: 'var(--radius-pill)',
                border: 'none',
                background: openMenu?.kind === 'projects' ? 'var(--surface-4)' : 'transparent',
                color: openMenu?.kind === 'projects' ? 'var(--text-1)' : 'var(--text-3)',
                fontSize: 14,
                fontWeight: 500,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                width: '100%',
                overflow: 'hidden',
              }}
            >
              <SinkSign
                kind="letter"
                text={sink.activeProject.name.trim()[0]?.toUpperCase() || 'P'}
                image={sink.activeProject.icon}
              />
              <span
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {sink.activeProject.name}
              </span>
            </button>

            {projectMenu}
          </div>

          {sink.activeSession ? (
            <>
              <SinkIcon icon="chevR" size={11} color="var(--text-4)" />

              {/* The session's name gives way first. The number is this big because any part of a pixel taken from the
                  project's name cuts whole letters off it ("Zombie T…"). */}
              <div style={{ position: 'relative', minWidth: 0, flexShrink: 1e9 }}>
                <button
                  type="button"
                  aria-expanded={openMenu?.kind === 'sessions'}
                  aria-haspopup="menu"
                  title={sink.activeSession.customLabel || sink.activeSession.title}
                  onClick={(event) => toggleMenu('sessions', event.currentTarget)}
                  style={{
                    height: 30,
                    padding: '0 10px',
                    borderRadius: 'var(--radius-pill)',
                    border: 'none',
                    background: openMenu?.kind === 'sessions' ? 'var(--surface-4)' : 'transparent',
                    color: 'var(--text-1)',
                    fontSize: 14,
                    fontWeight: 600,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    width: '100%',
                    overflow: 'hidden',
                    minWidth: 0,
                  }}
                >
                  <SinkSign
                    kind="badge"
                    size="xs"
                    text={activeHarnessMeta.badge}
                    harness={activeHarnessColor}
                  />
                  <span
                    style={{
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      minWidth: 0,
                    }}
                  >
                    {sink.activeSession.customLabel || sink.activeSession.title}
                  </span>
                </button>

                {openMenu?.kind === 'sessions' ? (
                  <SinkPopup
                    width={300}
                    maxHeight={400}
                    ariaLabel="Switch session"
                    anchor={openMenu.anchor}
                    preferAbove={inContainer === 'bottomBar'}
                    onClose={() => setOpenMenu(null)}
                    items={[
                      {
                        id: '__new_session__',
                        icon: 'plus',
                        label: 'New session',
                        shortcut: shortcutHint(sink.settings, 'new-session') || undefined,
                        onClick: () => {
                          setOpenMenu(null);
                          if (sink.activeProject) {
                            sink.startBlankChat(sink.activeProject.id);
                          }
                        },
                      },
                      ...(projectSessions.length > 0
                        ? [{ type: 'section', label: 'Sessions' } as SinkPopupEntry]
                        : []),
                      ...projectSessions.map((s): SinkPopupEntry => {
                        const hm = harnessInfo(s.harnessId, sink.settings.harnesses.added);
                        return {
                          id: s.id,
                          sign: 'badge',
                          signText: hm.badge,
                          harness: getHarnessColor(s.harnessId),
                          label: s.customLabel || s.title,
                          chosen: activeInList === s.id,
                          checkColor: 'var(--harness)',
                          onClick: () => {
                            setOpenMenu(null);
                            sink.selectSession(s.projectId, s.id);
                          },
                        };
                      }),
                    ]}
                  />
                ) : null}
              </div>
            </>
          ) : null}

          {sink.activeSession?.worktreeBranch ? (
            <SinkPill
              kind="tag"
              icon="branch"
              label={sink.activeSession.worktreeBranch}
              fit
              limit={120}
            />
          ) : null}
        </nav>
      )}
    </div>
  );
}
