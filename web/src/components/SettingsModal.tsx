// The Settings window: its frame, the list of sections, search, and the state the sections share. Each section
// is its own file in ./settings/ and gets that state as `s`.
import {
  DEFAULT_SETTINGS,
  type DiagnosticsReport,
  harnessColor,
  type HarnessId,
  harnessInfo,
  type HarnessStatus,
  type HarnessUpdateResponse,
  hasChatSessions,
  isAcpHarnessId,
  listHarnessIds,
  type ModuleId,
  SHORTCUT_COMMANDS,
  showsHarness,
  type NetworkStatus,
  type SystemPackagesStatus,
  type SinkSettings,
  type UpdateSettingsRequest,
} from '@sink/shared';
import { works } from '../lib/session-works';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { dimsWindow } from '../lib/loaded-theme';
import { api, ApiError } from '../state/api';
import {
  collectModuleBlockers,
  executeModulesTurnOff,
  modulesTurningOff,
  type ModuleTurnOffPlan,
  planModuleTurnOff,
} from '../state/module-runtime';
import { useSink } from '../state/store';
import {
  MODULE_SEARCH_ITEMS,
  ModulesSettingsSection,
  TurnOffModuleDialog,
} from './ModulesSettingsSection';
import { useEditLayoutOptional } from './layout/EditLayoutContext';
import {
  SinkButton,
  SinkDialog,
  SinkIcon,
  SinkIconButton,
  type SinkIconName,
  SinkPanelHeader,
  SinkPill,
  SinkPopup,
  type SinkPopupEntry,
  SinkTextField,
} from './primitives';
import {
  APPEARANCE_SEARCH_ITEMS,
  AppearanceSettingsSection,
} from './settings/AppearanceSettingsSection';
import { EXPORT_IMPORT_SEARCH_ITEMS } from './settings/ExportImportSettings';
import {
  PROVIDERS_SEARCH_ITEMS,
  ProvidersSettingsSection,
} from './settings/ProvidersSettingsSection';
import { KeyboardSettingsSection } from './settings/KeyboardSettingsSection';
import {
  SERVER_STATS_SEARCH_ITEMS,
  ServerStatsSettingsSection,
} from './settings/ServerStatsSettingsSection';
import { chosenModel } from './settings/model-entries';
import { SettingRow } from './settings/SettingParts';
import { GITHUB_SEARCH_ITEM } from './settings/GitHubSettings';
import {
  LOG_OUT_SEARCH_ITEM,
  SIGNED_IN_DEVICES_SEARCH_ITEM,
} from './settings/SignedInDevicesSettings';
import { NETWORK_SEARCH_ITEM, NetworkSettingsSection } from './settings/NetworkSettingsSection';
import {
  WORKSPACE_SEARCH_ITEMS,
  WorkspaceSettingsSection,
} from './settings/WorkspaceSettingsSection';
import { StorageSettingsSection } from './settings/StorageSettingsSection';
import {
  MODEL_ROLE_HARNESS,
  MODEL_ROLES,
  type ModelRole,
  modelRoleGroup,
} from './settings/model-roles';
import { ASKING_SEARCH_ITEMS } from './settings/AskingSettings';
import { HarnessesSettings } from './settings/HarnessesSettings';
import { ModelsSettings } from './settings/ModelsSettings';
import { ChatSettings } from './settings/ChatSettings';
import { NotificationsSettings } from './settings/NotificationsSettings';
import { LayoutSettings } from './settings/LayoutSettings';
import { NEW_VERSIONS_SEARCH_ITEM, WHATS_NEW_SEARCH_ITEM } from './settings/NewVersionsSettings';
import { WhatsNewWindow } from './WhatsNewWindow';
import { GeneralSettings } from './settings/GeneralSettings';
import { reportError, reportTo } from '../lib/report-error';

export type SettingsSectionId =
  | 'harnesses'
  | 'models'
  | 'chat'
  | 'notifications'
  | 'modules'
  | 'appearance'
  | 'layout'
  | 'general'
  | 'keyboard'
  | 'providers'
  | 'server-stats'
  | 'network'
  | 'workspace'
  | 'storage';

export interface SettingsModalProps {
  open: boolean;
  initialSection?: string;
  settings: SinkSettings;
  harnesses: HarnessStatus[];
  notificationSupport: 'granted' | 'denied' | 'default' | 'unsupported';
  onClose: () => void;
  onUpdateSettings: (patch: UpdateSettingsRequest) => Promise<SinkSettings>;
  onResetSettings: () => Promise<SinkSettings>;
  onRefreshHarnesses: (checkUpdates?: boolean) => Promise<void>;
  onInstallHarness?: (id: HarnessId) => Promise<HarnessUpdateResponse>;
  onUninstallHarness?: (id: HarnessId) => Promise<HarnessUpdateResponse>;
  onUpdateHarness: (id: HarnessId, confirmed?: boolean) => Promise<HarnessUpdateResponse>;
  onCloseHarnessProcess: (processId: string) => Promise<void>;
  onRequestNotificationPermission: () => Promise<void>;
  onCopyText: (text: string, label: string) => void;
}

interface SectionMeta {
  id: SettingsSectionId;
  label: string;
  icon: SinkIconName;
}

const SECTIONS: readonly SectionMeta[] = [
  { id: 'harnesses', label: 'Harnesses', icon: 'plug' },
  { id: 'providers', label: 'Providers', icon: 'layers' },
  { id: 'models', label: 'Models', icon: 'bolt' },
  { id: 'server-stats', label: 'Server Stats', icon: 'monitor' },
  { id: 'chat', label: 'Chat', icon: 'chat' },
  { id: 'notifications', label: 'Notifications', icon: 'bell' },
  { id: 'modules', label: 'Modules', icon: 'modules' },
  { id: 'appearance', label: 'Appearance', icon: 'appearance' },
  { id: 'layout', label: 'Layout', icon: 'editLayout' },
  { id: 'keyboard', label: 'Keyboard', icon: 'keyboard' },
  { id: 'general', label: 'General', icon: 'sliders' },
  { id: 'network', label: 'Network', icon: 'shield' },
  { id: 'workspace', label: 'Workspace', icon: 'terminal' },
  { id: 'storage', label: 'Storage', icon: 'folder' },
];

interface SearchableSetting {
  id: string;
  section: SettingsSectionId;
  label: string;
  keywords: string;
}

const SEARCH_INDEX: readonly SearchableSetting[] = [
  {
    id: 'default-harness',
    section: 'harnesses',
    label: 'Default harness',
    keywords: 'pi codex claude',
  },
  {
    id: 'idle-time',
    section: 'harnesses',
    label: 'Harness idle time',
    keywords: 'timeout reap close idle',
  },
  ...ASKING_SEARCH_ITEMS,
  {
    id: 'harness-cards',
    section: 'harnesses',
    label: 'Installed harnesses & colors',
    keywords:
      'pi codex claude update version color running processes agents asking agents helper model permission mode',
  },
  {
    id: 'add-harness',
    section: 'harnesses',
    label: 'Add harness',
    keywords: 'acp agent client protocol start command',
  },
  {
    id: 'capabilities',
    section: 'harnesses',
    label: 'Compare capabilities',
    keywords: 'matrix features streaming subagents approvals',
  },
  {
    id: 'model-machines',
    section: 'models',
    label: 'Model machines',
    keywords: 'computers own servers online offline machine',
  },
  {
    id: 'model-limits',
    section: 'models',
    label: 'Model limits (context, output, auto-compact)',
    keywords:
      'context window max output tokens auto compact provider claude code roles opus sonnet haiku subagent',
  },
  {
    id: 'default-models',
    section: 'models',
    label: 'Default models',
    keywords: 'codex pi model',
  },
  { id: 'chat-text-size', section: 'chat', label: 'Chat text size', keywords: 'font size 9 32' },
  { id: 'chat-enter', section: 'chat', label: 'Enter key behavior', keywords: 'send newline' },
  {
    id: 'chat-context-ring',
    section: 'chat',
    label: 'Show context ring',
    keywords: 'tokens usage composer',
  },
  {
    id: 'chat-steps-working',
    section: 'chat',
    label: 'Steps while working',
    keywords: 'folded last 10 all',
  },
  { id: 'chat-steps-after', section: 'chat', label: 'Steps after turn', keywords: 'folded all' },
  {
    id: 'chat-thinking-open',
    section: 'chat',
    label: 'Thinking open',
    keywords: 'keep reasoning fold closed never always while',
  },
  {
    id: 'chat-failed-open',
    section: 'chat',
    label: 'Open failed steps',
    keywords: 'error red tool call command jump unfold',
  },
  {
    id: 'chat-group-harness',
    section: 'chat',
    label: 'Group sessions by harness',
    keywords: 'sidebar tree',
  },
  {
    id: 'chat-code-wrap',
    section: 'chat',
    label: 'Wrap code',
    keywords: 'word wrap code block long lines',
  },
  {
    id: 'notif-permission',
    section: 'notifications',
    label: 'Browser notifications permission',
    keywords: 'https http toast fallback',
  },
  {
    id: 'notif-finished',
    section: 'notifications',
    label: 'Agent finished',
    keywords: 'notify complete',
  },
  { id: 'notif-failed', section: 'notifications', label: 'Agent failed', keywords: 'notify error' },
  {
    id: 'notif-approval',
    section: 'notifications',
    label: 'Agent needs approval',
    keywords: 'notify permission',
  },
  {
    id: 'notif-active',
    section: 'notifications',
    label: 'Notify for active session',
    keywords: 'focused tab',
  },
  {
    id: 'notif-module-failed',
    section: 'notifications',
    label: 'Notify when a Module fails',
    keywords: 'module failed error notification',
  },
  ...MODULE_SEARCH_ITEMS.map((m) => ({
    id: m.id,
    section: 'modules' as const,
    label: m.label,
    keywords: m.keywords,
  })),
  ...APPEARANCE_SEARCH_ITEMS,
  ...PROVIDERS_SEARCH_ITEMS,
  ...SERVER_STATS_SEARCH_ITEMS,
  ...EXPORT_IMPORT_SEARCH_ITEMS,
  {
    id: 'layout-containers',
    section: 'layout',
    label: 'Containers (Sidebar, Right Bar, Top Bar, Bottom Bar)',
    keywords: 'sidebar topbar right bar bottom bar auto show hide',
  },
  {
    id: 'layout-hide-buttons',
    section: 'layout',
    label: 'Hide container toggle buttons',
    keywords: 'show hide buttons toggle container',
  },
  {
    id: 'layout-edit',
    section: 'layout',
    label: 'Enter Edit Layout',
    keywords: 'edit layout drag drop tiles floatings panels',
  },
  {
    id: 'layout-reset',
    section: 'layout',
    label: 'Reset layout to defaults',
    keywords: 'reset layout default restore',
  },
  {
    id: 'general-log',
    section: 'general',
    label: 'Detailed server log',
    keywords: 'debug logging',
  },
  GITHUB_SEARCH_ITEM,
  SIGNED_IN_DEVICES_SEARCH_ITEM,
  LOG_OUT_SEARCH_ITEM,
  NETWORK_SEARCH_ITEM,
  ...WORKSPACE_SEARCH_ITEMS,
  {
    id: 'general-stop-work',
    section: 'general',
    label: 'Stop all running work',
    keywords: 'quit stop agents shells',
  },
  {
    id: 'keyboard-shortcuts',
    section: 'keyboard',
    label: 'Keyboard Shortcuts',
    keywords: `keys shortcuts hotkeys ${SHORTCUT_COMMANDS.map((c) => c.label).join(' ')}`,
  },
  {
    id: 'general-version',
    section: 'general',
    label: 'Version',
    keywords: 'build commit update image workspace',
  },
  NEW_VERSIONS_SEARCH_ITEM,
  WHATS_NEW_SEARCH_ITEM,
  {
    id: 'general-diagnostics',
    section: 'general',
    label: 'Diagnostics report',
    keywords: 'copy version errors',
  },
  {
    id: 'general-reset',
    section: 'general',
    label: 'Reset all settings',
    keywords: 'defaults factory',
  },
  {
    id: 'storage-total',
    section: 'storage',
    label: 'Storage: what Sink keeps on disk',
    keywords:
      'data management disk space size delete session copies drafts worktrees branch records harnesses',
  },
];

/** Not on the page while no harness is installed, so the search doesn't offer them. */
const INSTALLED_ONLY = ['harness-cards', 'capabilities'];

/** Everything the Settings window keeps while it is open: its state, what it worked out, and its actions. The
 *  sections in ./settings/ get it as `s`. */
function useSettingsModalState(props: SettingsModalProps) {
  const {
    open,
    initialSection,
    settings,
    harnesses,
    notificationSupport,
    onClose,
    onUpdateSettings,
    onResetSettings,
    onRefreshHarnesses,
    onInstallHarness,
    onUninstallHarness,
    onUpdateHarness,
    onCloseHarnessProcess,
    onRequestNotificationPermission,
    onCopyText,
  } = props;
  const sink = useSink();
  const editLayout = useEditLayoutOptional();
  const installHarnessFn = onInstallHarness ?? sink.installHarness;
  const uninstallHarnessFn = onUninstallHarness ?? sink.uninstallHarness;
  const isEditMode = editLayout?.isEditMode ?? false;
  const activeLayout = editLayout?.layout ?? sink.layout;
  const storedLayout = editLayout?.storedLayout ?? sink.layout;
  const applyLiveLayout = editLayout ? editLayout.commitLiveLayout : sink.updateLayout;

  const [section, setSection] = useState<SettingsSectionId>('harnesses');
  const [search, setSearch] = useState('');
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  const [expandedHarnesses, setExpandedHarnesses] = useState<Partial<Record<HarnessId, boolean>>>({
    pi: true,
  });
  const [capabilitiesOpen, setCapabilitiesOpen] = useState(false);
  const [openPicker, setOpenPicker] = useState<string | null>(null);
  const [colorPickerHarness, setColorPickerHarness] = useState<HarnessId | null>(null);
  const [customHex, setCustomHex] = useState('');

  const [refreshingHarnesses, setRefreshingHarnesses] = useState(false);
  const [updatingHarness, setUpdatingHarness] = useState<HarnessId | null>(null);
  const [installingHarness, setInstallingHarness] = useState<HarnessId | null>(null);
  const [deletingHarness, setDeletingHarness] = useState<HarnessId | null>(null);
  const [deleteConfirmHarness, setDeleteConfirmHarness] = useState<HarnessId | null>(null);
  const [updateFeedback, setUpdateFeedback] = useState<
    Partial<Record<HarnessId, { ok: boolean; message: string }>>
  >({});

  const [updateConfirmHarness, setUpdateConfirmHarness] = useState<HarnessId | null>(null);

  const runUpdate = async (hid: HarnessId, confirmed = false) => {
    setUpdatingHarness(hid);
    setUpdateFeedback((prev) => {
      const next = { ...prev };
      delete next[hid];
      return next;
    });
    const tell = (ok: boolean, message: string) =>
      setUpdateFeedback((prev) => ({ ...prev, [hid]: { ok, message } }));
    try {
      const res = await onUpdateHarness(hid, confirmed);
      if (!res.ok) tell(false, res.error || 'Update failed.');
      else tell(true, res.newVersion ? `Updated to ${res.newVersion}` : 'Harness is up to date.');
    } catch (err) {
      // One of its sessions is working: Update asks first.
      if (!confirmed && err instanceof ApiError && err.status === 409) setUpdateConfirmHarness(hid);
      else tell(false, err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setUpdatingHarness(null);
    }
  };

  const [editingModelLimit, setEditingModelLimit] = useState(false);

  // Settings → Network is there only where Sink runs its own internet gateway (the two boxes).
  const [network, setNetwork] = useState<NetworkStatus | null>(null);
  useEffect(() => {
    if (!open) return;
    let active = true;
    void api.getNetwork().then(
      (status) => {
        if (active) setNetwork(status);
      },
      (err: unknown) => {
        if (active) reportError('Could not load the network settings', err);
      },
    );
    return () => {
      active = false;
    };
  }, [open]);
  const networkShown = network?.managed === true;

  // Settings → Workspace is there only where agents have a box of their own.
  const [packages, setPackages] = useState<SystemPackagesStatus | null>(null);
  useEffect(() => {
    if (!open) return;
    let active = true;
    void api.getSystemPackages().then(
      (status) => {
        if (active) setPackages(status);
      },
      (err: unknown) => {
        if (active) reportError('Could not load the system packages', err);
      },
    );
    return () => {
      active = false;
    };
  }, [open]);
  const packagesShown = packages?.managed === true;
  const sectionShown = (id: SettingsSectionId) =>
    (id !== 'network' || networkShown) && (id !== 'workspace' || packagesShown);

  const [diagnostics, setDiagnostics] = useState<DiagnosticsReport | null>(null);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const closeWhatsNew = useCallback(() => setWhatsNewOpen(false), []);
  const [resetLayoutConfirmOpen, setResetLayoutConfirmOpen] = useState(false);
  const [pendingTurnOff, setPendingTurnOff] = useState<{
    plan: ModuleTurnOffPlan;
    onProceed: () => Promise<void>;
  } | null>(null);
  const [turnOffBusy, setTurnOffBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (initialSection && SECTIONS.some((s) => s.id === initialSection)) {
      setSection(initialSection as SettingsSectionId);
    }
    setOpenPicker(null);
    setColorPickerHarness(null);
  }, [open, initialSection]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (
          openPicker ||
          colorPickerHarness ||
          resetConfirmOpen ||
          whatsNewOpen ||
          resetLayoutConfirmOpen ||
          deleteConfirmHarness ||
          updateConfirmHarness ||
          pendingTurnOff ||
          editingModelLimit
        ) {
          return;
        }
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [
    open,
    openPicker,
    colorPickerHarness,
    resetConfirmOpen,
    whatsNewOpen,
    resetLayoutConfirmOpen,
    deleteConfirmHarness,
    updateConfirmHarness,
    pendingTurnOff,
    editingModelLimit,
    onClose,
  ]);

  const loadDiagnostics = useCallback(async () => {
    setDiagnosticsLoading(true);
    try {
      const report = await api.getDiagnostics();
      setDiagnostics(report);
    } catch (err) {
      reportError('Could not load the diagnostics', err);
    } finally {
      setDiagnosticsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open && section === 'general' && !diagnostics) {
      void loadDiagnostics();
    }
  }, [open, section, diagnostics, loadDiagnostics]);

  const harnessMap = useMemo(() => new Map(harnesses.map((h) => [h.id, h])), [harnesses]);

  // Per HARNESSES.md: default harness first, then remaining installed harnesses alphabetically;
  // uninstalled harnesses under "Available to install" in alphabetical order.
  const installedHarnessIds = useMemo(() => {
    const installed = listHarnessIds(settings.harnesses.added).filter(
      (hid) => harnessMap.get(hid)?.installed === true,
    );
    const defaultId = settings.harnesses.defaultHarness;
    return [...installed].sort((a, b) => {
      if (a === defaultId && b !== defaultId) return -1;
      if (b === defaultId && a !== defaultId) return 1;
      return harnessInfo(a, settings.harnesses.added).displayName.localeCompare(
        harnessInfo(b, settings.harnesses.added).displayName,
      );
    });
  }, [harnessMap, settings.harnesses.added, settings.harnesses.defaultHarness]);

  /** The default-model rows: of the installed harnesses only (the others keep their saved model). */
  const modelRoles = useMemo(
    () => MODEL_ROLES.filter((role) => showsHarness(harnessMap.get(MODEL_ROLE_HARNESS[role]))),
    [harnessMap],
  );

  const searchHits = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return SEARCH_INDEX.filter(
      (item) =>
        (item.section !== 'network' || networkShown) &&
        (item.section !== 'workspace' || packagesShown) &&
        (item.id !== 'default-models' || modelRoles.length > 0) &&
        (!INSTALLED_ONLY.includes(item.id) || installedHarnessIds.length > 0) &&
        (item.label.toLowerCase().includes(q) ||
          item.keywords.toLowerCase().includes(q) ||
          item.section.includes(q)),
    );
  }, [search, networkShown, packagesShown, modelRoles, installedHarnessIds]);

  const availableToInstallIds = useMemo(() => {
    const uninstalled = listHarnessIds(settings.harnesses.added).filter(
      (hid) => harnessMap.get(hid)?.installed !== true,
    );
    return [...uninstalled].sort((a, b) =>
      harnessInfo(a, settings.harnesses.added).displayName.localeCompare(
        harnessInfo(b, settings.harnesses.added).displayName,
      ),
    );
  }, [harnessMap, settings.harnesses.added]);

  const workingHarnessIds = useMemo(() => {
    const working = new Set<HarnessId>();
    for (const s of sink.sessions) {
      if (works(s) || Boolean(s.activeTurnId)) {
        working.add(s.harnessId);
      }
    }
    for (const h of harnesses) {
      if (h.runningProcesses.some((p) => p.working)) {
        working.add(h.id);
      }
    }
    return working;
  }, [sink.sessions, harnesses]);

  const handleCheckHarnessUpdates = useCallback(async () => {
    setRefreshingHarnesses(true);
    try {
      await onRefreshHarnesses(true);
    } finally {
      setRefreshingHarnesses(false);
    }
  }, [onRefreshHarnesses]);

  const getHarnessColor = (id: HarnessId) => harnessColor(id, settings.harnesses);

  const runWithTurnOffCheck = async (
    turningOff: ModuleId[],
    applyChange: () => Promise<void>,
  ): Promise<boolean> => {
    if (turningOff.length === 0) {
      await applyChange();
      return true;
    }
    const blockers = await collectModuleBlockers(turningOff);
    const plan = planModuleTurnOff(turningOff, blockers);
    if (!plan.needsConfirmation) {
      await executeModulesTurnOff(turningOff, { saveFirst: false });
      await applyChange();
      return true;
    }
    setPendingTurnOff({ plan, onProceed: applyChange });
    return false;
  };

  const handleRequestToggleModule = async (
    moduleId: ModuleId,
    nextEnabled: boolean,
  ): Promise<boolean> => {
    if (nextEnabled) {
      await onUpdateSettings({ modules: { enabled: { [moduleId]: true } } });
      return true;
    }
    return runWithTurnOffCheck([moduleId], async () => {
      await onUpdateSettings({ modules: { enabled: { [moduleId]: false } } });
    });
  };

  const handleRestoreSectionDefaults = async () => {
    if (section === 'harnesses') {
      const { added: _added, ...defaults } = DEFAULT_SETTINGS.harnesses;
      await onUpdateSettings({ harnesses: defaults });
    } else if (section === 'models') {
      await onUpdateSettings({ litellm: { defaultCodexModel: '', defaultPiModel: '' } });
    } else if (section === 'chat') {
      await onUpdateSettings({ chat: DEFAULT_SETTINGS.chat });
    } else if (section === 'notifications') {
      await onUpdateSettings({ notifications: DEFAULT_SETTINGS.notifications });
    } else if (section === 'modules') {
      const turningOff = modulesTurningOff(
        settings.modules.enabled,
        DEFAULT_SETTINGS.modules.enabled,
      );
      await runWithTurnOffCheck(turningOff, async () => {
        await onUpdateSettings({ modules: DEFAULT_SETTINGS.modules });
      });
    } else if (section === 'appearance') {
      await onUpdateSettings({ appearance: DEFAULT_SETTINGS.appearance });
    } else if (section === 'keyboard') {
      await onUpdateSettings({ keyboard: { shortcuts: {} } });
    } else if (section === 'layout') {
      if (!isEditMode) {
        setResetLayoutConfirmOpen(true);
      }
    } else if (section === 'general') {
      await onUpdateSettings({ general: DEFAULT_SETTINGS.general });
    }
  };

  const handleJumpSearchHit = (hit: SearchableSetting) => {
    setSection(hit.section);
    setHighlightedId(hit.id);
    setTimeout(() => {
      const el = document.getElementById(`setting-${hit.id}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 30);
    setTimeout(() => {
      setHighlightedId((cur) => (cur === hit.id ? null : cur));
    }, 2600);
  };

  const renderModelRoleSelector = (
    roleKey: ModelRole,
    label: string,
    sub: string,
    currentValue: string,
    onSelect: (modelId: string) => void,
  ) => {
    const pickerKey = `model-role-${roleKey}`;
    const isOpen = openPicker === pickerKey;
    const targetHarness = MODEL_ROLE_HARNESS[roleKey];
    const group = modelRoleGroup(roleKey);
    // The models the harness offers today: its providers' models (PROVIDERS.md "Harnesses and providers").
    const compatibleModels = sink.capabilities[targetHarness]?.models ?? [];
    // The field holds the model's internal name: the row says it in words.
    const chosen = chosenModel(compatibleModels, currentValue, '', settings.providers ?? []);
    const modelItems: SinkPopupEntry[] = [
      {
        id: '__default__',
        label: 'Default (unset)',
        chosen: !currentValue,
        onClick: () => {
          setOpenPicker(null);
          onSelect('');
        },
      },
      ...compatibleModels.map((m): SinkPopupEntry => ({
        id: m.id,
        label: m.label || m.id,
        second: m.group || undefined,
        chosen: currentValue === m.id,
        onClick: () => {
          setOpenPicker(null);
          onSelect(m.id);
        },
      })),
    ];

    return (
      <SettingRow
        key={roleKey}
        id={
          modelRoles.find((role) => modelRoleGroup(role) === group) === roleKey ? group : undefined
        }
        highlighted={highlightedId === group}
        label={label}
        sub={chosen.label ? `${sub}: ${chosen.label}${chosen.note ? `, ${chosen.note}` : ''}` : sub}
        control={
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, position: 'relative' }}>
            <SinkTextField
              kind="field"
              surface="panel"
              mono
              width={180}
              value={currentValue}
              onChange={onSelect}
              placeholder="Model ID"
              clearable
            />
            <SinkPill
              kind="picker"
              label={compatibleModels.length > 0 ? 'Pick' : 'No models'}
              disabled={compatibleModels.length === 0}
              open={isOpen}
              onClick={() => setOpenPicker(isOpen ? null : pickerKey)}
            />
            {isOpen ? (
              <div style={{ position: 'absolute', top: 36, right: 0, zIndex: 250 }}>
                <SinkPopup
                  width={300}
                  maxHeight={300}
                  ariaLabel={`Select model for ${label}`}
                  onClose={() => setOpenPicker(null)}
                  items={modelItems}
                />
              </div>
            ) : null}
          </div>
        }
      />
    );
  };

  const currentSectionMeta = SECTIONS.find((s) => s.id === section) ?? SECTIONS[0];

  return {
    open,
    initialSection,
    settings,
    harnesses,
    notificationSupport,
    onClose,
    onUpdateSettings,
    onResetSettings,
    onRefreshHarnesses,
    onInstallHarness,
    onUninstallHarness,
    onUpdateHarness,
    onCloseHarnessProcess,
    onRequestNotificationPermission,
    onCopyText,
    sink,
    editLayout,
    installHarnessFn,
    uninstallHarnessFn,
    isEditMode,
    activeLayout,
    storedLayout,
    applyLiveLayout,
    section,
    setSection,
    search,
    setSearch,
    highlightedId,
    setHighlightedId,
    expandedHarnesses,
    setExpandedHarnesses,
    capabilitiesOpen,
    setCapabilitiesOpen,
    openPicker,
    setOpenPicker,
    colorPickerHarness,
    setColorPickerHarness,
    customHex,
    setCustomHex,
    refreshingHarnesses,
    setRefreshingHarnesses,
    updatingHarness,
    setUpdatingHarness,
    installingHarness,
    setInstallingHarness,
    deletingHarness,
    setDeletingHarness,
    deleteConfirmHarness,
    setDeleteConfirmHarness,
    updateFeedback,
    setUpdateFeedback,
    updateConfirmHarness,
    setUpdateConfirmHarness,
    runUpdate,
    editingModelLimit,
    setEditingModelLimit,
    network,
    setNetwork,
    networkShown,
    packages,
    setPackages,
    packagesShown,
    sectionShown,
    diagnostics,
    setDiagnostics,
    diagnosticsLoading,
    setDiagnosticsLoading,
    resetConfirmOpen,
    whatsNewOpen,
    closeWhatsNew,
    setResetConfirmOpen,
    setWhatsNewOpen,
    resetLayoutConfirmOpen,
    setResetLayoutConfirmOpen,
    pendingTurnOff,
    setPendingTurnOff,
    turnOffBusy,
    setTurnOffBusy,
    loadDiagnostics,
    searchHits,
    harnessMap,
    installedHarnessIds,
    availableToInstallIds,
    workingHarnessIds,
    handleCheckHarnessUpdates,
    getHarnessColor,
    runWithTurnOffCheck,
    handleRequestToggleModule,
    handleRestoreSectionDefaults,
    handleJumpSearchHit,
    modelRoles,
    renderModelRoleSelector,
    currentSectionMeta,
  };
}

export type SettingsModalState = ReturnType<typeof useSettingsModalState>;

export function SettingsModal(props: SettingsModalProps) {
  const s = useSettingsModalState(props);
  const {
    open,
    settings,
    onClose,
    onUpdateSettings,
    onResetSettings,
    sink,
    editLayout,
    uninstallHarnessFn,
    isEditMode,
    storedLayout,
    section,
    setSection,
    search,
    setSearch,
    highlightedId,
    refreshingHarnesses,
    setDeletingHarness,
    deleteConfirmHarness,
    setDeleteConfirmHarness,
    setUpdateFeedback,
    updateConfirmHarness,
    setUpdateConfirmHarness,
    runUpdate,
    resetConfirmOpen,
    whatsNewOpen,
    closeWhatsNew,
    setResetConfirmOpen,
    resetLayoutConfirmOpen,
    setResetLayoutConfirmOpen,
    pendingTurnOff,
    setPendingTurnOff,
    turnOffBusy,
    setTurnOffBusy,
    searchHits,
    installedHarnessIds,
    handleCheckHarnessUpdates,
    runWithTurnOffCheck,
    handleRequestToggleModule,
    handleRestoreSectionDefaults,
    handleJumpSearchHit,
    currentSectionMeta,
    network,
    setNetwork,
    networkShown,
    packages,
    setPackages,
    packagesShown,
    sectionShown,
  } = s;
  // Settings → Providers' header buttons: each click goes up by one, and the section acts on it.
  const [providerAddRequest, setProviderAddRequest] = useState(0);
  const [providerCheckRequest, setProviderCheckRequest] = useState(0);

  // The three confirm dialogs' work. Each says itself when it fails.
  const confirmTurnOff = async (saveFirst: boolean) => {
    if (!pendingTurnOff) return;
    const { plan, onProceed } = pendingTurnOff;
    setTurnOffBusy(true);
    try {
      const ok = await executeModulesTurnOff(plan.moduleIds, { saveFirst });
      if (!ok) {
        sink.pushToast({
          tone: 'error',
          title: 'Could not save all unsaved files',
          body: 'The Module stays On so your changes are not lost.',
        });
        return;
      }
      await onProceed();
      setPendingTurnOff(null);
    } catch (err) {
      reportError('Could not turn the Module off', err);
    } finally {
      setTurnOffBusy(false);
    }
  };

  const resetLayout = async () => {
    try {
      await sink.resetLayout();
      setResetLayoutConfirmOpen(false);
      sink.pushToast({
        tone: 'success',
        title: 'Layout reset to defaults',
      });
    } catch (err) {
      sink.pushToast({
        tone: 'error',
        title: 'Could not reset layout',
        body: err instanceof Error ? err.message : 'Unable to reset layout.',
      });
    }
  };

  const deleteHarness = async () => {
    const hid = deleteConfirmHarness;
    setDeleteConfirmHarness(null);
    if (!hid) return;
    setDeletingHarness(hid);
    setUpdateFeedback((prev) => {
      const next = { ...prev };
      delete next[hid];
      return next;
    });
    try {
      if (isAcpHarnessId(hid)) {
        await sink.removeHarness(hid);
        return;
      }
      const res = await uninstallHarnessFn(hid);
      if (!res.ok) {
        setUpdateFeedback((prev) => ({
          ...prev,
          [hid]: {
            ok: false,
            message: res.error || res.message || 'Delete failed.',
          },
        }));
      }
    } catch (err) {
      setUpdateFeedback((prev) => ({
        ...prev,
        [hid]: {
          ok: false,
          message: err instanceof Error ? err.message : 'Delete failed.',
        },
      }));
    } finally {
      setDeletingHarness(null);
    }
  };

  if (!open) return null;

  return (
    <div
      ref={dimsWindow}
      className="sink-overlay"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(1280px, calc(100vw - 48px))',
          height: 'min(900px, calc(100vh - 48px))',
          background: 'var(--surface-0)',
          borderRadius: 'var(--radius-panel-frame)',
          padding: 6,
          display: 'flex',
          gap: 6,
          boxSizing: 'border-box',
          overflow: 'hidden',
        }}
      >
        {/* Left Navigation Panel (212px) */}
        <div
          style={{
            width: 212,
            flexShrink: 0,
            background: 'var(--surface-2)',
            borderRadius: 'var(--radius-20)',
            padding: 10,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            overflow: 'hidden',
          }}
        >
          <SinkTextField
            icon="search"
            value={search}
            onChange={setSearch}
            placeholder="Search settings"
            label="Search settings"
          />

          <div
            className="sink-soft-edges"
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
              // As on the right: 4 from the Panel's edge.
              marginRight: -6,
              paddingRight: 6,
            }}
          >
            {search.trim() ? (
              searchHits.length === 0 ? (
                <div style={{ padding: '12px 8px', fontSize: 13, color: 'var(--text-3)' }}>
                  No matching settings
                </div>
              ) : (
                searchHits.map((hit) => (
                  <button
                    key={hit.id}
                    type="button"
                    onClick={() => handleJumpSearchHit(hit)}
                    style={{
                      height: 29,
                      padding: '0 10px',
                      borderRadius: 'var(--radius-10)',
                      border: 'none',
                      background: highlightedId === hit.id ? 'var(--surface-4)' : 'transparent',
                      color: 'var(--text-1)',
                      fontSize: 13,
                      textAlign: 'left',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                      flexShrink: 0,
                    }}
                  >
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {hit.label}
                    </span>
                    <span
                      style={{
                        fontSize: 11,
                        color: 'var(--text-3)',
                        textTransform: 'capitalize',
                        flexShrink: 0,
                      }}
                    >
                      {hit.section}
                    </span>
                  </button>
                ))
              )
            ) : (
              SECTIONS.filter((s) => sectionShown(s.id)).map((s) => {
                const active = section === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSection(s.id)}
                    style={{
                      height: 37,
                      padding: '0 10px',
                      borderRadius: 'var(--radius-12)',
                      border: 'none',
                      background: active ? 'var(--surface-4)' : 'transparent',
                      color: active ? 'var(--text-1)' : 'var(--text-2)',
                      fontSize: 14,
                      fontWeight: active ? 600 : 400,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      textAlign: 'left',
                      flexShrink: 0,
                    }}
                  >
                    <SinkIcon
                      icon={s.icon}
                      size={16}
                      color={active ? 'var(--text-1)' : 'var(--text-3)'}
                    />
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {s.label}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Scrollable Content Panel */}
        <div
          style={{
            flex: 1,
            minWidth: 0,
            background: 'var(--surface-2)',
            borderRadius: 'var(--radius-20)',
            padding: '14px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            overflow: 'hidden',
          }}
        >
          <SinkPanelHeader
            title={currentSectionMeta.label}
            trailing={
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                {section === 'harnesses' && installedHarnessIds.length > 0 ? (
                  <SinkButton
                    kind="secondary"
                    surface="panel"
                    size="S"
                    label={refreshingHarnesses ? 'Checking…' : 'Check for updates'}
                    disabled={refreshingHarnesses}
                    onClick={() => void handleCheckHarnessUpdates()}
                  />
                ) : null}
                {section === 'providers' ? (
                  <>
                    <SinkIconButton
                      icon="retry"
                      size="M"
                      tone="quiet"
                      label="Refresh"
                      onClick={() => setProviderCheckRequest((n) => n + 1)}
                    />
                    <SinkIconButton
                      icon="plus"
                      size="M"
                      tone="quiet"
                      label="Add provider"
                      onClick={() => setProviderAddRequest((n) => n + 1)}
                    />
                  </>
                ) : null}
                {/* Server Stats has no ready-made rows to bring back (step 12): its rows are the user's own. */}
                {section === 'storage' ||
                section === 'network' ||
                section === 'workspace' ||
                section === 'providers' ||
                section === 'server-stats' ? null : (
                  <SinkButton
                    kind="secondary"
                    surface="panel"
                    size="S"
                    label="Restore defaults"
                    disabled={section === 'layout' && isEditMode}
                    title={
                      section === 'layout' && isEditMode
                        ? 'Save or Exit Edit Layout first'
                        : undefined
                    }
                    onClick={() =>
                      void handleRestoreSectionDefaults().catch(
                        reportTo('Could not restore the defaults'),
                      )
                    }
                  />
                )}
                <SinkIconButton
                  icon="x"
                  size="M"
                  tone="quiet"
                  label="Close settings"
                  onClick={onClose}
                />
              </div>
            }
          />

          <div
            className="sink-soft-edges"
            style={{
              flex: 1,
              minHeight: 0,
              minWidth: 0,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
              // The scroll bar stands 4 from the Panel's edge, clear of the rows, which end 16 from it.
              marginRight: -12,
              paddingRight: 16,
            }}
          >
            {/* ================= HARNESSES ================= */}
            {section === 'harnesses' ? <HarnessesSettings s={s} /> : null}

            {/* ================= MODELS (LITELLM) ================= */}
            {section === 'models' ? <ModelsSettings s={s} /> : null}

            {/* ================= CHAT ================= */}
            {section === 'chat' ? <ChatSettings s={s} /> : null}

            {/* ================= NOTIFICATIONS ================= */}
            {section === 'notifications' ? <NotificationsSettings s={s} /> : null}

            {/* ================= MODULES ================= */}
            {section === 'modules' ? (
              <ModulesSettingsSection
                modules={settings.modules}
                providers={settings.providers}
                storedLayout={storedLayout}
                highlightedId={highlightedId}
                onUpdateSettings={onUpdateSettings}
                onRequestToggleModule={handleRequestToggleModule}
              />
            ) : null}

            {/* ================= APPEARANCE ================= */}
            {section === 'appearance' ? (
              <AppearanceSettingsSection
                settings={settings}
                highlightedId={highlightedId}
                onUpdateSettings={onUpdateSettings}
              />
            ) : null}

            {/* ================= LAYOUT ================= */}
            {section === 'layout' ? <LayoutSettings s={s} /> : null}

            {section === 'keyboard' ? (
              <KeyboardSettingsSection
                settings={settings}
                highlightedId={highlightedId}
                onUpdateSettings={onUpdateSettings}
                onShowList={() => {
                  onClose();
                  editLayout?.openShortcuts();
                }}
              />
            ) : null}

            {section === 'providers' ? (
              <ProvidersSettingsSection
                providers={settings.providers}
                highlightedId={highlightedId}
                addRequest={providerAddRequest}
                checkRequest={providerCheckRequest}
              />
            ) : null}

            {section === 'server-stats' ? (
              <ServerStatsSettingsSection
                settings={settings}
                highlightedId={highlightedId}
                onUpdateSettings={onUpdateSettings}
                onOpenProviders={() => setSection('providers')}
              />
            ) : null}

            {section === 'network' && network && networkShown ? (
              <NetworkSettingsSection
                network={network}
                onChange={setNetwork}
                highlightedId={highlightedId}
              />
            ) : null}

            {section === 'workspace' && packages && packagesShown ? (
              <WorkspaceSettingsSection
                status={packages}
                onChange={setPackages}
                onRestart={() => {
                  onClose();
                  editLayout?.openStopWork('restart');
                }}
                highlightedId={highlightedId}
              />
            ) : null}

            {section === 'storage' ? (
              <StorageSettingsSection highlightedId={highlightedId} />
            ) : null}

            {/* ================= GENERAL ================= */}
            {section === 'general' ? <GeneralSettings s={s} /> : null}
          </div>
        </div>
      </div>

      <SinkDialog
        open={resetConfirmOpen}
        kind="confirm"
        danger
        title="Reset all settings?"
        body="All Sink preferences will return to their default values. Projects and sessions are not affected."
        okLabel="Reset all"
        onCancel={() => setResetConfirmOpen(false)}
        onConfirm={() => {
          setResetConfirmOpen(false);
          const turningOff = modulesTurningOff(
            settings.modules.enabled,
            DEFAULT_SETTINGS.modules.enabled,
          );
          runWithTurnOffCheck(turningOff, async () => {
            await onResetSettings();
          }).catch(reportTo('Could not reset the settings'));
        }}
      />

      {whatsNewOpen ? <WhatsNewWindow onClose={closeWhatsNew} /> : null}

      <TurnOffModuleDialog
        plan={pendingTurnOff?.plan ?? null}
        busy={turnOffBusy}
        onCancel={() => {
          if (!turnOffBusy) setPendingTurnOff(null);
        }}
        onConfirmTurnOff={(saveFirst) => void confirmTurnOff(saveFirst)}
      />

      <SinkDialog
        open={resetLayoutConfirmOpen}
        kind="confirm"
        danger
        title="Reset layout to defaults?"
        body="Containers, Tiles, Tabs, and Floatings will return to the default Sink layout. Projects and sessions are not affected."
        okLabel="Reset layout"
        onCancel={() => setResetLayoutConfirmOpen(false)}
        onConfirm={() => void resetLayout()}
      />

      <SinkDialog
        open={updateConfirmHarness !== null}
        kind="confirm"
        title={
          updateConfirmHarness
            ? !hasChatSessions(updateConfirmHarness)
              ? "Update dsh while it's running?"
              : `Update ${harnessInfo(updateConfirmHarness, settings.harnesses.added).displayName} while it's working?`
            : 'Update harness?'
        }
        body={
          updateConfirmHarness && !hasChatSessions(updateConfirmHarness)
            ? "dsh is running, and only its own page shows whether it works. Running work isn't stopped; the new version is used the next time dsh starts."
            : "One of its sessions is working. Running work isn't stopped; each session continues with the new version from its next turn."
        }
        okLabel="Update"
        onCancel={() => setUpdateConfirmHarness(null)}
        onConfirm={() => {
          const hid = updateConfirmHarness;
          setUpdateConfirmHarness(null);
          if (hid) void runUpdate(hid, true);
        }}
      />

      <SinkDialog
        open={deleteConfirmHarness !== null}
        kind="confirm"
        danger
        title={
          deleteConfirmHarness
            ? `${isAcpHarnessId(deleteConfirmHarness) ? 'Delete' : 'Uninstall'} ${harnessInfo(deleteConfirmHarness, settings.harnesses.added).displayName}?`
            : 'Uninstall harness?'
        }
        body={
          deleteConfirmHarness
            ? isAcpHarnessId(deleteConfirmHarness)
              ? `This removes ${harnessInfo(deleteConfirmHarness, settings.harnesses.added).displayName} and its start command from Sink. What the command starts isn't touched. Existing sessions stay in Sink as read-only transcripts.`
              : !hasChatSessions(deleteConfirmHarness)
                ? "This removes dsh from Sink's harness folder. dsh's own sessions stay in its data folder."
                : `This removes ${harnessInfo(deleteConfirmHarness, settings.harnesses.added).displayName} from Sink's harness folder. Existing sessions stay in Sink as read-only transcripts.`
            : ''
        }
        okLabel={
          deleteConfirmHarness && isAcpHarnessId(deleteConfirmHarness) ? 'Delete' : 'Uninstall'
        }
        onCancel={() => setDeleteConfirmHarness(null)}
        onConfirm={() => void deleteHarness()}
      />
    </div>
  );
}
