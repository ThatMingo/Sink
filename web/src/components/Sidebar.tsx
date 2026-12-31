import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
} from 'react';
import { labelWithShortcut } from '../lib/shortcut-labels';
import {
  harnessColor as colorOf,
  harnessInfo,
  harnessTraits,
  listHarnessIds,
  type BrowseFoldersResponse,
  type HarnessId,
  type HarnessStatus,
  type LayoutState,
  type Project,
  type Session,
  type SinkSettings,
  hasChatSessions,
} from '@sink/shared';
import { api } from '../state/api';
import {
  SinkButton,
  SinkDialog,
  SinkEmptyState,
  SinkIcon,
  SinkIconButton,
  SinkPanelHeader,
  SinkPopup,
  SinkSign,
  SinkToggle,
  type SinkPopupEntry,
  SoftBox,
} from './primitives';
import { reportTo } from '../lib/report-error';
import { closeNote, dotLabel, programOfChat } from '../lib/chat-program';
import { importHarnesses } from '../lib/chat-folder';
import { shownHarnessIds } from '../lib/shown-harnesses';
import type { ProjectDialogAsk } from './layout/EditLayoutContext';
import { works } from '../lib/session-works';
import { helpersRowKey, splitHelpers } from '../lib/helper-rows';
import { CloneRepositoryDialog } from './CloneRepositoryDialog';
import { ExportChatDialog } from './ExportChatDialog';
import { ImportChatsDialog } from './ImportChatsDialog';
import { DeleteSessionDialog } from './DeleteSessionDialog';
import { collectProjectSigns, HarnessDot, HelpersRow, SessionRow } from './SessionRows';

export interface ProjectsSessionsPanelProps {
  projects: Project[];
  sessions: Session[];
  harnesses: HarnessStatus[];
  settings: SinkSettings;
  layout: LayoutState;
  projectDialogAsk?: ProjectDialogAsk;
  inPopup?: boolean;
  onSelectSession: (projectId: string, sessionId: string) => void;
  onStartBlankChat: (projectId: string, harnessId?: HarnessId) => void;
  onOpenSettings?: (section?: string) => void;
  activeDshProjectId?: string | null;
  onRemoveDshFromProject?: (projectId: string) => void;
  onToggleProjectExpanded: (projectId: string) => void;
  onToggleHarnessGroupExpanded: (key: string) => void;
  onCreateProject: (name: string, parentPath?: string) => Promise<Project>;
  onOpenFolder: (relativePath: string) => Promise<Project>;
  onReorderProjects: (projectIds: string[]) => Promise<void>;
  onRemoveProject: (projectId: string, deleteSinkData: boolean) => Promise<void>;
  onRenameSession: (sessionId: string, customLabel: string | null) => Promise<void>;
  onTogglePinSession: (sessionId: string, pinned: boolean) => Promise<void>;
  onExportSession: (sessionId: string) => Promise<void>;
  onCloseHarnessProcess: (processId: string) => Promise<void>;
  onDeleteSession: (sessionId: string, withHelpers: boolean) => Promise<void>;
  onCopyText: (text: string, label: string) => void;
  /** Change Icon: the picked image file, or null to take the project's icon away. */
  onSetProjectIcon?: (projectId: string, file: File | null) => void;
  /** Reveal: shows the project's folder in the Files Panel. */
  onRevealProject?: (project: Project) => void;
  /** Why Reveal is grayed out (the Files Panel can't be shown), or null when it works. */
  revealDisabledReason?: string | null;
}

export interface SidebarProps extends ProjectsSessionsPanelProps {
  width: number;
  onHideSidebar?: () => void;
  onToggleTopbar?: () => void;
}

function sortSessions(list: Session[]): Session[] {
  return [...list].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt);
  });
}

function getProjectInitial(name: string): string {
  const trimmed = name.trim();
  return trimmed ? trimmed[0].toUpperCase() : 'P';
}

/**
 * Embeddable Projects & Sessions Panel — renders cleanly inside any Container,
 * Tile, Floating, or Icon Popup without hardcoded outer shell width or footer chrome.
 */
export function ProjectsSessionsPanel({
  projects,
  sessions,
  harnesses,
  settings,
  layout,
  projectDialogAsk,
  onSelectSession,
  onStartBlankChat,
  onOpenSettings,
  activeDshProjectId,
  onRemoveDshFromProject,
  onToggleProjectExpanded,
  onToggleHarnessGroupExpanded,
  onCreateProject,
  onOpenFolder,
  onReorderProjects,
  onRemoveProject,
  onRenameSession,
  onTogglePinSession,
  onExportSession,
  onCloseHarnessProcess,
  onDeleteSession,
  onCopyText,
  onSetProjectIcon,
  onRevealProject,
  revealDisabledReason = null,
}: ProjectsSessionsPanelProps) {
  const iconPickRef = useRef<HTMLInputElement>(null);
  const iconTargetRef = useRef<Project | null>(null);
  const pickProjectIcon = (file: File | undefined) => {
    const project = iconTargetRef.current;
    iconTargetRef.current = null;
    if (file && project && onSetProjectIcon) onSetProjectIcon(project.id, file);
  };
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectError, setNewProjectError] = useState<string | null>(null);
  const [newProjectBusy, setNewProjectBusy] = useState(false);

  const [importTarget, setImportTarget] = useState<Project | null>(null);
  const [exportTarget, setExportTarget] = useState<Session | null>(null);
  const importFrom = importHarnesses(settings.harnesses.added, harnesses);
  const [cloneOpen, setCloneOpen] = useState(false);
  const [openFolderOpen, setOpenFolderOpen] = useState(false);
  const [browseData, setBrowseData] = useState<BrowseFoldersResponse | null>(null);
  const [browseLoading, setBrowseLoading] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [selectedFolderPath, setSelectedFolderPath] = useState<string | null>(null);
  const [openFolderBusy, setOpenFolderBusy] = useState(false);

  const [hoveredProjectId, setHoveredProjectId] = useState<string | null>(null);
  const [hoveredHarnessKey, setHoveredHarnessKey] = useState<string | null>(null);

  const [harnessPicker, setHarnessPicker] = useState<{
    projectId: string;
    x: number;
    y: number;
  } | null>(null);

  const [projectMenu, setProjectMenu] = useState<{
    project: Project;
    x: number;
    y: number;
  } | null>(null);

  const [sessionMenu, setSessionMenu] = useState<{
    session: Session;
    x: number;
    y: number;
  } | null>(null);

  const [dshMenu, setDshMenu] = useState<{ projectId: string; x: number; y: number } | null>(null);

  const [removeTarget, setRemoveTarget] = useState<Project | null>(null);
  const [removeDeleteData, setRemoveDeleteData] = useState(false);
  const [removeBusy, setRemoveBusy] = useState(false);

  const [renameTarget, setRenameTarget] = useState<Session | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<Session | null>(null);

  const [draggedProjectId, setDraggedProjectId] = useState<string | null>(null);
  const [dropTargetProjectId, setDropTargetProjectId] = useState<string | null>(null);

  const lastAskRef = useRef(projectDialogAsk?.count);

  const loadFolderBrowser = useCallback(async (path?: string) => {
    setBrowseLoading(true);
    setBrowseError(null);
    try {
      const res = await api.browseFolders(path);
      setBrowseData(res);
      setSelectedFolderPath(null);
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : 'Unable to browse project folders.');
    } finally {
      setBrowseLoading(false);
    }
  }, []);

  const showNewProject = useCallback(() => {
    setNewProjectName('');
    setNewProjectError(null);
    setNewProjectOpen(true);
  }, []);

  const showOpenFolder = useCallback(() => {
    setOpenFolderOpen(true);
    void loadFolderBrowser();
  }, [loadFolderBrowser]);

  // "New project" in an empty Panel, "New project…" and "Open folder…" in the Breadcrumb's list.
  useEffect(() => {
    if (!projectDialogAsk || projectDialogAsk.count === lastAskRef.current) return;
    lastAskRef.current = projectDialogAsk.count;
    if (projectDialogAsk.kind === 'new') showNewProject();
    else showOpenFolder();
  }, [projectDialogAsk, showNewProject, showOpenFolder]);

  const sortedProjects = useMemo(() => [...projects].sort((a, b) => a.order - b.order), [projects]);

  const sessionsByProject = useMemo(() => {
    const map = new Map<string, Session[]>();
    for (const s of sessions) {
      if (!hasChatSessions(s.harnessId)) continue;
      const arr = map.get(s.projectId);
      if (arr) arr.push(s);
      else map.set(s.projectId, [s]);
    }
    for (const [pid, list] of map) {
      map.set(pid, sortSessions(list));
    }
    return map;
  }, [sessions]);

  const harnessById = useMemo(() => new Map(harnesses.map((h) => [h.id, h])), [harnesses]);

  const getHarnessColor = (id: HarnessId): string => colorOf(id, settings.harnesses);

  const shownIds = shownHarnessIds(settings.harnesses.added, harnesses);
  /** The harnesses with a chat here, in Sink's order; deleted ones come last (PROJECTS-SESSIONS.md). */
  const groupIds = (chats: Session[]): HarnessId[] => {
    const used = new Set(chats.map((s) => s.harnessId));
    const known = listHarnessIds(settings.harnesses.added).filter((id) => used.has(id));
    return [...new Set([...known, ...used])];
  };

  const isHarnessConnected = (id: HarnessId): boolean =>
    harnessById.get(id)?.connectionState === 'connected';

  /** The dot next to a harness icon: green while the harness is on for one of these chats. */
  const harnessDot = (id: HarnessId, on: boolean) => ({
    on,
    label: dotLabel(harnessInfo(id, settings.harnesses.added).displayName, on, harnessById.get(id)),
  });
  const showsDshRow = (project: Project) => project.dshOpened && shownIds.includes('dsh');
  const isChatOn = (session: Session) => programOfChat(session, harnesses) !== null;
  const dshDot = harnessDot('dsh', Boolean(harnessById.get('dsh')?.runningProcesses.length));

  const handleCreateProjectSubmit = async () => {
    const trimmed = newProjectName.trim();
    if (!trimmed) {
      setNewProjectError('Enter a folder name.');
      return;
    }
    if (/[/\\]|\.\./.test(trimmed)) {
      setNewProjectError('Use a simple folder name without slashes.');
      return;
    }
    setNewProjectBusy(true);
    setNewProjectError(null);
    try {
      await onCreateProject(trimmed);
      setNewProjectName('');
      setNewProjectOpen(false);
    } catch (err) {
      setNewProjectError(err instanceof Error ? err.message : 'Unable to create project.');
    } finally {
      setNewProjectBusy(false);
    }
  };

  // The folder of all projects is never a project itself.
  const folderToOpen =
    selectedFolderPath ??
    (browseData && browseData.currentPath !== browseData.rootPath ? browseData.currentPath : null);

  const handleOpenFolderSubmit = async () => {
    const target = folderToOpen;
    if (!target) return;
    setOpenFolderBusy(true);
    setBrowseError(null);
    try {
      await onOpenFolder(target);
      setOpenFolderOpen(false);
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : 'Unable to open folder.');
    } finally {
      setOpenFolderBusy(false);
    }
  };

  const handleProjectDrop = async (targetId: string) => {
    if (!draggedProjectId || draggedProjectId === targetId) {
      setDraggedProjectId(null);
      setDropTargetProjectId(null);
      return;
    }
    const ids = sortedProjects.map((p) => p.id);
    const fromIdx = ids.indexOf(draggedProjectId);
    const toIdx = ids.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    ids.splice(fromIdx, 1);
    ids.splice(toIdx, 0, draggedProjectId);
    setDraggedProjectId(null);
    setDropTargetProjectId(null);
    await onReorderProjects(ids).catch(reportTo('Could not save the new project order'));
  };

  const clampPopupCoords = (x: number, y: number, popupWidth = 220, popupHeight = 220) => ({
    left: Math.max(8, Math.min(x, window.innerWidth - popupWidth - 8)),
    top: Math.max(8, Math.min(y, window.innerHeight - popupHeight - 8)),
  });

  const chatIndent = (grouped: boolean) => (grouped ? 40 : 28);
  /** Helper chats stand one small step to the right of the chat they belong to, in line with their fold arrow. */
  const HELPER_STEP = 8;
  const renderSessionRow = (session: Session, grouped: boolean, indent = chatIndent(grouped)) => (
    <SessionRow
      key={session.id}
      session={session}
      selected={layout.activeSessionId === session.id}
      connected={isHarnessConnected(session.harnessId)}
      dot={harnessDot(session.harnessId, isChatOn(session))}
      badge={grouped ? null : harnessInfo(session.harnessId, settings.harnesses.added).badge}
      harnessColor={getHarnessColor(session.harnessId)}
      indent={indent}
      onOpen={() => onSelectSession(session.projectId, session.id)}
      onMenu={(x, y) => {
        setProjectMenu(null);
        setHarnessPicker(null);
        setSessionMenu({ session, x, y });
      }}
    />
  );

  /** A chat, and under it the helper chats its agent asked for: folded until the owner opens them. */
  const renderChat = (session: Session, grouped: boolean, helpers: Session[] | undefined) => {
    if (!helpers) return renderSessionRow(session, grouped);
    const key = helpersRowKey(session.id);
    const open = layout.expandedHarnessGroups.includes(key);
    return (
      <Fragment key={session.id}>
        {renderSessionRow(session, grouped)}
        <HelpersRow
          helpers={helpers}
          open={open}
          selected={!open && helpers.some((h) => h.id === layout.activeSessionId)}
          indent={chatIndent(grouped) + HELPER_STEP}
          onToggle={() => onToggleHarnessGroupExpanded(key)}
        />
        {/* A helper can be of another harness than its group, so its row always shows which. */}
        {open
          ? helpers.map((h) => renderSessionRow(h, false, chatIndent(grouped) + HELPER_STEP))
          : null}
      </Fragment>
    );
  };

  return (
    <section
      aria-label="Projects and sessions"
      style={{
        width: '100%',
        height: '100%',
        minWidth: 0,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      {/* Header: Projects + Add button */}
      <div style={{ position: 'relative', flexShrink: 0 }}>
        <SinkPanelHeader
          title="Projects"
          buttons={[
            {
              icon: 'plus',
              iconSize: 20,
              label: 'New project or open folder',
              active: addMenuOpen,
              onClick: () => setAddMenuOpen((v) => !v),
            },
          ]}
        />

        {addMenuOpen ? (
          <div style={{ position: 'absolute', top: 38, right: 2, zIndex: 120 }}>
            <SinkPopup
              width={210}
              ariaLabel="Add project"
              onClose={() => setAddMenuOpen(false)}
              items={[
                {
                  id: 'new-project',
                  icon: 'folderPlus',
                  label: 'New project…',
                  onClick: () => {
                    setAddMenuOpen(false);
                    showNewProject();
                  },
                },
                ...(settings.modules.enabled.git !== false
                  ? [
                      {
                        id: 'clone',
                        icon: 'download' as const,
                        label: 'Clone repository…',
                        onClick: () => {
                          setAddMenuOpen(false);
                          setCloneOpen(true);
                        },
                      },
                    ]
                  : []),
                {
                  id: 'open-folder',
                  icon: 'folderOpen',
                  label: 'Open folder…',
                  onClick: () => {
                    setAddMenuOpen(false);
                    showOpenFolder();
                  },
                },
              ]}
            />
          </div>
        ) : null}
      </div>

      {/* Tree viewport */}
      <div
        className="sink-soft-edges"
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          overflowX: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
        }}
      >
        {sortedProjects.length === 0 ? (
          <SinkEmptyState
            title="No projects open"
            line="A project is a folder that your chats work in."
            action="New project"
            onAction={showNewProject}
          />
        ) : (
          sortedProjects.map((project, projectIdx) => {
            const expanded = layout.expandedProjectIds.includes(project.id);
            const projectSessions = sessionsByProject.get(project.id) ?? [];
            const { chats, helpers } = splitHelpers(projectSessions);
            const projectSigns = collectProjectSigns(projectSessions);
            const isHovered = hoveredProjectId === project.id;
            const isActiveProject =
              layout.activeProjectId === project.id && layout.activeSessionId === null;
            const isDropTarget =
              dropTargetProjectId === project.id && draggedProjectId !== project.id;

            return (
              <div
                key={project.id}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                  marginBottom: expanded && projectIdx < sortedProjects.length - 1 ? 6 : 0,
                }}
              >
                {/* Project Row */}
                <div
                  role="button"
                  tabIndex={0}
                  draggable
                  onDragStart={(e: DragEvent) => {
                    setDraggedProjectId(project.id);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', project.id);
                  }}
                  onDragOver={(e: DragEvent) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dropTargetProjectId !== project.id) {
                      setDropTargetProjectId(project.id);
                    }
                  }}
                  onDragLeave={() => {
                    setDropTargetProjectId((cur) => (cur === project.id ? null : cur));
                  }}
                  onDrop={(e: DragEvent) => {
                    e.preventDefault();
                    void handleProjectDrop(project.id);
                  }}
                  onDragEnd={() => {
                    setDraggedProjectId(null);
                    setDropTargetProjectId(null);
                  }}
                  onClick={() => onToggleProjectExpanded(project.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onToggleProjectExpanded(project.id);
                    }
                  }}
                  onContextMenu={(e: MouseEvent) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setSessionMenu(null);
                    setHarnessPicker(null);
                    setProjectMenu({ project, x: e.clientX, y: e.clientY });
                  }}
                  onMouseEnter={() => setHoveredProjectId(project.id)}
                  onMouseLeave={() =>
                    setHoveredProjectId((cur) => (cur === project.id ? null : cur))
                  }
                  style={{
                    height: 37,
                    borderRadius: 'var(--radius-12)',
                    display: 'flex',
                    alignItems: 'center',
                    // The letter and the name start a little left of a chat's badge and name below.
                    gap: 8,
                    padding: isHovered ? '0 6px 0 4px' : '0 12px 0 4px',
                    background: isActiveProject
                      ? 'var(--surface-4)'
                      : isHovered
                        ? 'var(--surface-3)'
                        : 'transparent',
                    boxShadow: isDropTarget ? 'inset 0 2px 0 0 var(--accent)' : undefined,
                    opacity: draggedProjectId === project.id ? 0.5 : 1,
                    cursor: 'pointer',
                    userSelect: 'none',
                    flexShrink: 0,
                  }}
                >
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      width: 11,
                      marginRight: -3,
                      transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)',
                      flexShrink: 0,
                    }}
                  >
                    <SinkIcon icon="chevR" size={11} color="var(--text-3)" />
                  </span>

                  <span
                    aria-hidden="true"
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 'var(--radius-6)',
                      background: 'var(--surface-4)',
                      color: 'var(--text-2)',
                      fontSize: 12,
                      fontWeight: 800,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    {project.icon ? (
                      <img
                        src={project.icon}
                        alt=""
                        draggable={false}
                        data-sink-project-icon={project.id}
                        style={{
                          width: 24,
                          height: 24,
                          borderRadius: 'var(--radius-6)',
                          objectFit: 'cover',
                          display: 'block',
                        }}
                      />
                    ) : (
                      getProjectInitial(project.name)
                    )}
                  </span>

                  <span
                    style={{
                      flex: 1,
                      minWidth: 0,
                      fontSize: 15,
                      fontWeight: 600,
                      color: project.missing ? 'var(--text-4)' : 'var(--text-1)',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                    title={project.missing ? `Folder missing: ${project.path}` : project.path}
                  >
                    {project.name}
                  </span>

                  {project.missing ? (
                    <SinkSign kind="warning" ariaLabel="Project folder missing" />
                  ) : null}

                  {!isHovered
                    ? projectSigns.map((sg, idx) => <SinkSign key={`${sg}-${idx}`} kind={sg} />)
                    : null}

                  {isHovered ? (
                    <SinkIconButton
                      icon="plus"
                      size="S"
                      tone="normal"
                      label={`New session in ${project.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        const rect = e.currentTarget.getBoundingClientRect();
                        setProjectMenu(null);
                        setSessionMenu(null);
                        setHarnessPicker({
                          projectId: project.id,
                          x: rect.right + 6,
                          y: rect.top,
                        });
                      }}
                    />
                  ) : null}
                </div>

                {expanded && showsDshRow(project) ? (
                  <button
                    type="button"
                    aria-label="dsh"
                    aria-pressed={activeDshProjectId === project.id}
                    className="sink-dsh-project-row"
                    onClick={() => onStartBlankChat(project.id, 'dsh')}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      setProjectMenu(null);
                      setSessionMenu(null);
                      setHarnessPicker(null);
                      setDshMenu({ projectId: project.id, x: event.clientX, y: event.clientY });
                    }}
                  >
                    <HarnessDot {...dshDot} />
                    <SinkSign
                      kind="badge"
                      size="m"
                      text={harnessInfo('dsh', settings.harnesses.added).badge}
                      harness={getHarnessColor('dsh')}
                      dim={!isHarnessConnected('dsh')}
                    />
                    <span>dsh</span>
                  </button>
                ) : null}

                {/* Expanded children: either flat sessions OR grouped by harness */}
                {expanded ? (
                  settings.chat.groupByHarness && chats.length > 0 ? (
                    groupIds(chats).map((hid) => {
                      const groupKey = `${project.id}:${hid}`;
                      const groupSessions = chats.filter((s) => s.harnessId === hid);
                      const groupExpanded = layout.expandedHarnessGroups.includes(groupKey);
                      const meta = harnessInfo(hid, settings.harnesses.added);
                      const hColor = getHarnessColor(hid);
                      const connected = isHarnessConnected(hid);
                      const hHovered = hoveredHarnessKey === groupKey;

                      return (
                        <div
                          key={groupKey}
                          style={{ display: 'flex', flexDirection: 'column', gap: 4 }}
                        >
                          <div
                            role="button"
                            tabIndex={0}
                            onClick={() => onToggleHarnessGroupExpanded(groupKey)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                onToggleHarnessGroupExpanded(groupKey);
                              }
                            }}
                            onMouseEnter={() => setHoveredHarnessKey(groupKey)}
                            onMouseLeave={() =>
                              setHoveredHarnessKey((cur) => (cur === groupKey ? null : cur))
                            }
                            style={{
                              height: 37,
                              borderRadius: 'var(--radius-12)',
                              display: 'flex',
                              alignItems: 'center',
                              gap: 8,
                              padding: '0 6px 0 20px',
                              background: hHovered ? 'var(--surface-3)' : 'transparent',
                              cursor: 'pointer',
                              userSelect: 'none',
                              flexShrink: 0,
                            }}
                          >
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                width: 10,
                                transform: groupExpanded ? 'rotate(90deg)' : 'rotate(0deg)',
                                flexShrink: 0,
                              }}
                            >
                              <SinkIcon icon="chevR" size={10} color="var(--text-3)" />
                            </span>

                            <span
                              style={{
                                marginRight: -4,
                                display: 'inline-flex',
                                flexShrink: 0,
                              }}
                            >
                              <HarnessDot {...harnessDot(hid, groupSessions.some(isChatOn))} />
                            </span>

                            <SinkSign
                              kind="badge"
                              size="m"
                              text={meta.badge}
                              harness={hColor}
                              dim={!connected}
                            />

                            <span
                              style={{
                                flex: 1,
                                minWidth: 0,
                                fontSize: 14,
                                fontWeight: 600,
                                color: connected ? 'var(--text-2)' : 'var(--text-4)',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                            >
                              {meta.displayName}
                            </span>

                            {hHovered && shownIds.includes(hid) ? (
                              <SinkIconButton
                                icon="plus"
                                size="S"
                                tone="normal"
                                label={`New ${meta.displayName} session in ${project.name}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onStartBlankChat(project.id, hid);
                                }}
                              />
                            ) : groupSessions.length > 0 ? (
                              <span
                                style={{
                                  fontSize: 11,
                                  fontWeight: 700,
                                  color: 'var(--text-3)',
                                  paddingRight: 6,
                                }}
                              >
                                {groupSessions.length}
                              </span>
                            ) : null}
                          </div>

                          {groupExpanded
                            ? groupSessions.map((s) => renderChat(s, true, helpers.get(s.id)))
                            : null}
                        </div>
                      );
                    })
                  ) : projectSessions.length > 0 ? (
                    chats.map((s) => renderChat(s, false, helpers.get(s.id)))
                  ) : showsDshRow(project) ? null : (
                    <div
                      style={{
                        padding: '4px 12px 4px 36px',
                        fontSize: 12,
                        color: 'var(--text-3)',
                      }}
                    >
                      No sessions yet
                    </div>
                  )
                ) : null}
              </div>
            );
          })
        )}
      </div>

      {/* Hover + Harness Picker Popup */}
      {harnessPicker ? (
        <div
          style={{
            position: 'fixed',
            zIndex: 400,
            ...clampPopupCoords(harnessPicker.x, harnessPicker.y, 240, 200),
          }}
        >
          <SinkPopup
            width={240}
            ariaLabel="Choose harness for new session"
            onClose={() => setHarnessPicker(null)}
            items={[
              { type: 'title', label: 'New session with…' },
              ...(shownIds.length === 0
                ? [
                    {
                      id: 'none',
                      label: 'No harness installed',
                      second: 'Open Harness Settings',
                      disabled: !onOpenSettings,
                      onClick: () => {
                        setHarnessPicker(null);
                        onOpenSettings?.('harnesses');
                      },
                    },
                  ]
                : []),
              ...shownIds.map((hid): SinkPopupEntry => {
                const meta = harnessInfo(hid, settings.harnesses.added);
                const status = harnessById.get(hid);
                const connected = status?.connectionState === 'connected';
                return {
                  id: hid,
                  sign: 'badge',
                  signText: meta.badge,
                  harness: getHarnessColor(hid),
                  label: meta.displayName,
                  second: connected ? 'Connected' : status?.statusLabel || 'Disconnected',
                  onClick: () => {
                    const pid = harnessPicker.projectId;
                    setHarnessPicker(null);
                    onStartBlankChat(pid, hid);
                  },
                };
              }),
            ]}
          />
        </div>
      ) : null}

      {/* Change Icon: the picked image becomes the project's icon. */}
      <input
        ref={iconPickRef}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
        data-sink-project-icon-input=""
        style={{ display: 'none' }}
        onChange={(e) => {
          pickProjectIcon(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {/* Project Context Menu */}
      {projectMenu ? (
        <div
          style={{
            position: 'fixed',
            zIndex: 400,
            ...clampPopupCoords(projectMenu.x, projectMenu.y, 240, 320),
          }}
        >
          <SinkPopup
            width={240}
            ariaLabel={`Actions for ${projectMenu.project.name}`}
            onClose={() => setProjectMenu(null)}
            items={[
              {
                id: 'new-session',
                icon: 'plus',
                label: 'New session',
                onClick: () => {
                  const pid = projectMenu.project.id;
                  setProjectMenu(null);
                  onStartBlankChat(pid);
                },
              },
              ...(onRevealProject
                ? [
                    {
                      id: 'reveal',
                      icon: 'reveal' as const,
                      label: 'Reveal in Files',
                      second: revealDisabledReason ?? undefined,
                      disabled: Boolean(revealDisabledReason) || projectMenu.project.missing,
                      onClick: () => {
                        const p = projectMenu.project;
                        setProjectMenu(null);
                        onRevealProject(p);
                      },
                    },
                  ]
                : []),
              {
                id: 'copy-path',
                icon: 'copy',
                label: 'Copy Path',
                onClick: () => {
                  const p = projectMenu.project;
                  setProjectMenu(null);
                  onCopyText(p.path, 'Project path');
                },
              },
              {
                id: 'import-chats',
                icon: 'download',
                label: 'Import chats…',
                disabled: importFrom.length === 0 || projectMenu.project.missing,
                second: importFrom.length ? undefined : 'No installed harness can take in chats',
                onClick: () => {
                  setImportTarget(projectMenu.project);
                  setProjectMenu(null);
                },
              },
              ...(onSetProjectIcon
                ? [
                    {
                      id: 'change-icon',
                      icon: 'image' as const,
                      label: 'Change Icon…',
                      onClick: () => {
                        iconTargetRef.current = projectMenu.project;
                        setProjectMenu(null);
                        iconPickRef.current?.click();
                      },
                    },
                  ]
                : []),
              ...(onSetProjectIcon && projectMenu.project.icon
                ? [
                    {
                      id: 'remove-icon',
                      icon: 'x' as const,
                      label: 'Remove Icon',
                      onClick: () => {
                        const p = projectMenu.project;
                        setProjectMenu(null);
                        onSetProjectIcon(p.id, null);
                      },
                    },
                  ]
                : []),
              {
                id: 'remove',
                icon: 'trash',
                label: 'Remove from Sink',
                danger: true,
                ...(sessions.some((s) => s.projectId === projectMenu.project.id && works(s))
                  ? { disabled: true, second: 'An agent is working in it' }
                  : {}),
                onClick: () => {
                  const p = projectMenu.project;
                  setProjectMenu(null);
                  setRemoveDeleteData(false);
                  setRemoveTarget(p);
                },
              },
            ]}
          />
        </div>
      ) : null}

      {dshMenu ? (
        <div
          style={{
            position: 'fixed',
            zIndex: 400,
            ...clampPopupCoords(dshMenu.x, dshMenu.y, 220, 110),
          }}
        >
          <SinkPopup
            width={220}
            ariaLabel="dsh actions"
            onClose={() => setDshMenu(null)}
            items={[
              {
                id: 'open-dsh-tab',
                icon: 'eye',
                label: 'Open in new tab',
                onClick: () => {
                  window.open('/?dsh=1', '_blank', 'noopener');
                  setDshMenu(null);
                },
              },
              {
                id: 'remove-dsh',
                icon: 'x',
                label: 'Remove from project',
                onClick: () => {
                  onRemoveDshFromProject?.(dshMenu.projectId);
                  setDshMenu(null);
                },
              },
            ]}
          />
        </div>
      ) : null}

      {/* Session Context Menu */}
      {sessionMenu ? (
        <div
          style={{
            position: 'fixed',
            zIndex: 400,
            ...clampPopupCoords(sessionMenu.x, sessionMenu.y, 230, 260),
          }}
        >
          {(() => {
            const s = sessionMenu.session;
            const proc = programOfChat(s, harnesses);
            const entries: SinkPopupEntry[] = [
              {
                id: 'rename',
                icon: 'pencil',
                label: 'Rename',
                onClick: () => {
                  setSessionMenu(null);
                  setRenameValue(s.customLabel || s.title);
                  setRenameTarget(s);
                },
              },
              {
                id: 'pin',
                icon: 'pin',
                label: s.pinned ? 'Unpin' : 'Pin',
                onClick: () => {
                  setSessionMenu(null);
                  void onTogglePinSession(s.id, !s.pinned);
                },
              },
              {
                id: 'export',
                icon: 'file',
                label: 'Export as Markdown',
                onClick: () => {
                  setSessionMenu(null);
                  void onExportSession(s.id);
                },
              },
            ];
            if (harnessTraits(s.harnessId).chatFiles)
              entries.push({
                id: 'export-chat',
                icon: 'file',
                label: 'Export for another Sink…',
                onClick: () => {
                  setSessionMenu(null);
                  setExportTarget(s);
                },
              });
            if (proc) {
              entries.push({
                id: 'close-harness',
                icon: 'x',
                label: `Close ${harnessInfo(s.harnessId, settings.harnesses.added).displayName}`,
                ...closeNote(s, proc, sessions),
                onClick: () => {
                  setSessionMenu(null);
                  void onCloseHarnessProcess(proc.processId);
                },
              });
            }
            if (s.supportsDelete !== false) {
              entries.push({
                id: 'delete',
                icon: 'trash',
                label: 'Delete',
                danger: true,
                onClick: () => {
                  setSessionMenu(null);
                  setDeleteTarget(s);
                },
              });
            }
            return (
              <SinkPopup
                width={250}
                ariaLabel="Session actions"
                onClose={() => setSessionMenu(null)}
                items={entries}
              />
            );
          })()}
        </div>
      ) : null}

      {/* New Project Dialog */}
      <SinkDialog
        open={newProjectOpen}
        kind="field"
        title="New project"
        body="Creates a new folder inside your Sink projects directory and opens it."
        field={{
          value: newProjectName,
          onChange: (v) => {
            setNewProjectName(v);
            if (newProjectError) setNewProjectError(null);
          },
          placeholder: 'my-project',
          label: 'Project folder name',
          error: newProjectError ?? undefined,
          autoFocus: true,
        }}
        okLabel={newProjectBusy ? 'Creating…' : 'Create project'}
        okDisabled={newProjectBusy || !newProjectName.trim()}
        onCancel={() => setNewProjectOpen(false)}
        onConfirm={() => void handleCreateProjectSubmit()}
      />

      {cloneOpen ? (
        <CloneRepositoryDialog onClose={() => setCloneOpen(false)} onOpenFolder={onOpenFolder} />
      ) : null}

      {importTarget && importFrom.length > 0 ? (
        <ImportChatsDialog
          project={importTarget}
          harnesses={importFrom.map((id) => ({
            id,
            name: harnessInfo(id, settings.harnesses.added).displayName,
          }))}
          defaultHarness={settings.harnesses.defaultHarness}
          onCopyText={onCopyText}
          onClose={() => setImportTarget(null)}
        />
      ) : null}

      {exportTarget ? (
        <ExportChatDialog
          session={exportTarget}
          harnessName={harnessInfo(exportTarget.harnessId, settings.harnesses.added).displayName}
          onClose={() => setExportTarget(null)}
        />
      ) : null}

      {/* Open Folder Dialog */}
      <SinkDialog
        open={openFolderOpen}
        kind="confirm"
        width={460}
        title="Open folder"
        body={
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>
            {browseData?.currentPath || '/projects'}
          </span>
        }
        warning={browseError ?? undefined}
        okLabel={openFolderBusy ? 'Opening…' : 'Open folder'}
        okDisabled={openFolderBusy || browseLoading || !folderToOpen}
        onCancel={() => setOpenFolderOpen(false)}
        onConfirm={() => void handleOpenFolderSubmit()}
      >
        <SoftBox
          gap={2}
          padding={6}
          box={{
            maxHeight: 280,
            background: 'var(--surface-4)',
            borderRadius: 'var(--radius-12)',
          }}
        >
          {browseData?.parentPath !== null && browseData?.parentPath !== undefined ? (
            <button
              type="button"
              onClick={() => void loadFolderBrowser(browseData.parentPath!)}
              style={{
                border: 'none',
                background: 'transparent',
                color: 'var(--text-2)',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                height: 34,
                padding: '0 10px',
                borderRadius: 'var(--radius-10)',
                textAlign: 'left',
                fontSize: 13,
              }}
            >
              <SinkIcon icon="chevL" size={12} color="var(--text-3)" />
              <span>Parent folder</span>
            </button>
          ) : null}

          {browseLoading ? (
            <div style={{ padding: 16, fontSize: 13, color: 'var(--text-3)', textAlign: 'center' }}>
              Loading folders…
            </div>
          ) : (browseData?.entries.length ?? 0) === 0 ? (
            <div style={{ padding: 16, fontSize: 13, color: 'var(--text-3)', textAlign: 'center' }}>
              {browseData?.parentPath === null
                ? 'No folders here yet. New project makes one.'
                : 'No subfolders here.'}
            </div>
          ) : (
            browseData!.entries.map((entry) => {
              const isSelected = selectedFolderPath === entry.path;
              return (
                <div
                  key={entry.path}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedFolderPath(entry.path)}
                  onDoubleClick={() => void loadFolderBrowser(entry.path)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void loadFolderBrowser(entry.path);
                    if (e.key === ' ') {
                      e.preventDefault();
                      setSelectedFolderPath(entry.path);
                    }
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    height: 34,
                    padding: '0 10px',
                    borderRadius: 'var(--radius-10)',
                    background: isSelected ? 'var(--surface-5)' : 'transparent',
                    color: 'var(--text-1)',
                    cursor: 'pointer',
                    userSelect: 'none',
                  }}
                >
                  <SinkIcon icon="folder" size={15} color="var(--text-2)" />
                  <span
                    style={{
                      flex: 1,
                      minWidth: 0,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      fontSize: 13,
                      fontWeight: isSelected ? 600 : 400,
                    }}
                  >
                    {entry.name}
                  </span>
                  {entry.alreadyLinked ? (
                    <span style={{ fontSize: 11, color: 'var(--text-3)' }}>Added</span>
                  ) : null}
                  <SinkButton
                    kind="secondary"
                    surface="popup"
                    size="S"
                    label="Browse"
                    onClick={(e) => {
                      e.stopPropagation();
                      void loadFolderBrowser(entry.path);
                    }}
                  />
                </div>
              );
            })
          )}
        </SoftBox>
      </SinkDialog>

      {/* Remove Project Dialog */}
      <SinkDialog
        open={Boolean(removeTarget)}
        kind="confirm"
        danger
        title={`Remove "${removeTarget?.name ?? ''}" from Sink?`}
        body="Your files on disk will not be deleted. You can re-add this folder anytime."
        okLabel={removeBusy ? 'Removing…' : 'Remove'}
        okDisabled={removeBusy}
        onCancel={() => setRemoveTarget(null)}
        onConfirm={() => {
          if (!removeTarget) return;
          setRemoveBusy(true);
          // A failure is said in a message (onRemoveProject); the dialog stays open.
          onRemoveProject(removeTarget.id, removeDeleteData)
            .then(
              () => setRemoveTarget(null),
              () => {},
            )
            .finally(() => setRemoveBusy(false));
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '10px 12px',
            background: 'var(--surface-4)',
            borderRadius: 'var(--radius-12)',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)' }}>
              Also delete Sink session copies & drafts
            </span>
            <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
              Keep off to preserve Sink metadata if you re-open this folder later.
            </span>
          </div>
          <SinkToggle
            checked={removeDeleteData}
            onChange={setRemoveDeleteData}
            label="Delete Sink session copies and drafts"
          />
        </div>
      </SinkDialog>

      {/* Rename Session Dialog */}
      <SinkDialog
        open={Boolean(renameTarget)}
        kind="field"
        title="Rename session"
        field={{
          value: renameValue,
          onChange: setRenameValue,
          placeholder: renameTarget?.title ?? 'Session name',
          label: 'Session name',
          autoFocus: true,
        }}
        okLabel={renameBusy ? 'Saving…' : 'Save'}
        okDisabled={renameBusy}
        onCancel={() => setRenameTarget(null)}
        onConfirm={() => {
          if (!renameTarget) return;
          setRenameBusy(true);
          // A failure is said in a message (onRenameSession); the dialog stays open.
          onRenameSession(renameTarget.id, renameValue.trim() || null)
            .then(
              () => setRenameTarget(null),
              () => {},
            )
            .finally(() => setRenameBusy(false));
        }}
      />

      {deleteTarget ? (
        <DeleteSessionDialog
          session={deleteTarget}
          sessions={sessions}
          onDelete={onDeleteSession}
          onClose={() => setDeleteTarget(null)}
        />
      ) : null}
    </section>
  );
}

/**
 * Legacy shell wrapper preserved for compatibility if anything imports `Sidebar`.
 */
export function Sidebar({
  width,
  onHideSidebar,
  onToggleTopbar,
  onOpenSettings,
  ...panelProps
}: SidebarProps) {
  const topbarVisible = panelProps.layout.containers.topBar.visible;
  return (
    <aside
      aria-label="Projects and sessions"
      style={{
        width,
        minWidth: 220,
        height: '100%',
        background: 'var(--surface-2)',
        borderRadius: 'var(--radius-20)',
        padding: 10,
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        flexShrink: 0,
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      {onHideSidebar || onToggleTopbar ? (
        <div
          style={{
            height: 30,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0 2px',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
            {onHideSidebar ? (
              <SinkIconButton
                icon="sidebar"
                size="M"
                tone="quiet"
                label="Hide sidebar"
                onClick={onHideSidebar}
              />
            ) : null}
            {onToggleTopbar ? (
              <SinkIconButton
                icon="topbar"
                size="M"
                tone="quiet"
                active={topbarVisible}
                label={topbarVisible ? 'Hide top bar' : 'Show top bar'}
                onClick={onToggleTopbar}
              />
            ) : null}
          </div>
        </div>
      ) : null}

      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        <ProjectsSessionsPanel {...panelProps} />
      </div>

      {onOpenSettings ? (
        <div
          style={{
            paddingLeft: 4,
            paddingTop: 4,
            display: 'flex',
            alignItems: 'center',
            flexShrink: 0,
          }}
        >
          <SinkIconButton
            icon="gear"
            size="L"
            iconSize={20}
            tone="normal"
            label={labelWithShortcut('Settings', panelProps.settings, 'settings')}
            onClick={() => onOpenSettings()}
          />
        </div>
      ) : null}
    </aside>
  );
}
