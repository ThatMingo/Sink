import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  CLAUDE_ROLE_SETTINGS,
  harnessInfo,
  harnessTraits,
  hasChatSessions,
  type ClaudeModelRole,
  type HarnessId,
  type PhoneAlerts,
} from '@sink/shared';
import { composerModels } from '../lib/composer-models';
import { modelWords } from '../lib/model-names';
import { openAtChosen } from '../lib/open-at-chosen';
import { getPhoneTheme } from '../lib/phone-layout';
import { shownHarnessIds } from '../lib/shown-harnesses';
import { saveSetting } from '../lib/save-setting';
import type { usePhoneNotifications } from '../state/phone-notifications';
import { useSink } from '../state/store';
import { PhoneBackButton } from './PhoneBackButton';
import { PhoneGeneral, PhoneModelServers } from './PhoneSettingsMore';
import { Group, GroupTitle, Row, SwitchRow } from './PhoneSettingsRows';
import type { StopWorkKind } from './StopWorkDialog';
import { SinkIcon, SinkIconButton, type SinkIconName } from './primitives';
import { HarnessSignInPart } from './settings/HarnessSignInPart';
import {
  STEPS_AFTER_OPTIONS,
  STEPS_WORKING_OPTIONS,
  THINKING_OPEN_OPTIONS,
} from './settings/chat-options';
import { CLAUDE_ROLES, ROLE_OWN_CHOICE, ROLE_OWN_CHOICE_NOTE } from './settings/claude-roles';
import { chosenModel } from './settings/model-entries';

interface PhoneSettingsProps {
  connectedHarnesses: HarnessId[];
  notifications: ReturnType<typeof usePhoneNotifications>;
  initialScreen: 'home' | 'appearance';
  back: () => void;
  onStopWork: (kind: StopWorkKind) => void;
  onWhatsNew: () => void;
}

type Screen =
  | {
      kind:
        | 'home'
        | 'models'
        | 'chat'
        | 'stepsWorking'
        | 'stepsAfter'
        | 'thinkingOpen'
        | 'general'
        | 'projects'
        | 'appearance'
        | 'notifications'
        | 'harnessPicker'
        | 'themePicker';
    }
  | { kind: 'harness'; harness: HarnessId }
  | { kind: 'modelPicker'; harness: HarnessId }
  | { kind: 'rolePicker'; harness: HarnessId; role: ClaudeModelRole };

const ALERT_ROWS: ReadonlyArray<{ kind: keyof PhoneAlerts; label: string }> = [
  { kind: 'approval', label: 'Agent needs approval' },
  { kind: 'finished', label: 'Agent finished' },
  { kind: 'failed', label: 'Agent failed' },
];

const appearances = { system: 'Follow phone', light: 'Light', dark: 'Dark' } as const;

function IconButton({
  icon,
  label,
  disabled,
  onClick,
}: {
  icon: SinkIconName;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="sink-phone-settings-icon"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      <SinkIcon icon={icon} size={24} />
    </button>
  );
}

function refreshSafariAppearance(): boolean {
  const agent = navigator.userAgent;
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone;
  if (
    !/iPhone|iPad|iPod/.test(agent) ||
    !/Version\/[\d.]+.*Safari\//.test(agent) ||
    standalone ||
    window.matchMedia('(display-mode: standalone)').matches
  )
    return false;
  // iPhone Safari can keep the previous status and address bar colors until the page reloads.
  history.replaceState({ ...history.state, sinkPhoneAppearance: true }, '');
  window.location.reload();
  return true;
}

export function PhoneSettings({
  connectedHarnesses,
  notifications,
  initialScreen,
  back,
  onStopWork,
  onWhatsNew,
}: PhoneSettingsProps) {
  const sink = useSink();
  const preferences = sink.phonePreferences;
  const groupByHarness = preferences.groupByHarness ?? sink.settings.chat.groupByHarness;
  const [screens, setScreens] = useState<Screen[]>(() =>
    initialScreen === 'appearance'
      ? [{ kind: 'home' }, { kind: 'appearance' }]
      : [{ kind: 'home' }],
  );
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState('');
  const titleRef = useRef<HTMLHeadingElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const screen = screens[screens.length - 1];
  const open = (next: Screen) => setScreens((stack) => [...stack, next]);
  const goBack = () => (screens.length === 1 ? back() : setScreens((stack) => stack.slice(0, -1)));
  const harnessName = (id: HarnessId) => harnessInfo(id, sink.settings.harnesses.added).displayName;
  const modelName = (id: string | null | undefined) =>
    id ? modelWords(id, sink.settings.providers ?? []) : 'Automatic';
  const { chat } = sink.settings;
  const saveChat = (patch: Partial<typeof chat>) =>
    saveSetting(sink.updateSettings, { chat: patch });
  // Claude Code's roles are one list for every session, on the phone and the desktop (PROVIDERS.md).
  const roleModel = (harness: HarnessId, role: ClaudeModelRole) => {
    const id = (sink.settings.litellm[CLAUDE_ROLE_SETTINGS[role]] ?? '').trim();
    const models = sink.capabilities[harness]?.models ?? [];
    return { id, ...chosenModel(models, id, ROLE_OWN_CHOICE, sink.settings.providers ?? []) };
  };
  const signInOf = (id: HarnessId) => sink.harnesses.find((h) => h.id === id)?.signIn;
  const allHarnesses = shownHarnessIds(sink.settings.harnesses.added, sink.harnesses).filter(
    hasChatSessions,
  );
  // One that isn't installed keeps its place as the choice and comes back with it.
  const defaultHarness =
    preferences.harnessId && allHarnesses.includes(preferences.harnessId)
      ? preferences.harnessId
      : null;

  useLayoutEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
    if (screen.kind === 'modelPicker' || screen.kind === 'rolePicker') {
      openAtChosen(contentRef.current, '[aria-pressed="true"]');
    }
  }, [screen]);

  const save = (patch: Parameters<typeof sink.updatePhonePreferences>[0]): boolean => {
    try {
      sink.updatePhonePreferences(patch);
      setError('');
      return true;
    } catch {
      setError('This phone could not save the setting.');
      return false;
    }
  };

  const chooseAppearance = (appearance: keyof typeof appearances) => {
    if (!save({ appearance })) return;
    const nextTheme = appearance === 'system' ? getPhoneTheme() : appearance;
    if (nextTheme !== sink.theme && refreshSafariAppearance()) return;
    goBack();
  };

  const logOut = async () => {
    setLoggingOut(true);
    try {
      await sink.logOut();
      void notifications.stopAlertsAfterLogout();
    } catch {
      setError('Could not log out. Try again when Sink is reachable.');
      setLoggingOut(false);
    }
  };

  let title = 'Phone Settings';
  let content: ReactNode;
  switch (screen.kind) {
    case 'home':
      content = (
        <>
          <Group>
            <Row
              label="Harnesses and models"
              icon="modules"
              next
              onClick={() => open({ kind: 'models' })}
            />
            <Row label="Chat" icon="chat" next onClick={() => open({ kind: 'chat' })} />
            <Row label="Projects" icon="folder" next onClick={() => open({ kind: 'projects' })} />
            <Row
              label="Appearance"
              icon="appearance"
              next
              onClick={() => open({ kind: 'appearance' })}
            />
            <Row
              label="Notifications"
              icon="bell"
              next
              onClick={() => open({ kind: 'notifications' })}
            />
            <Row label="General" icon="gear" next onClick={() => open({ kind: 'general' })} />
          </Group>
          <Group>
            <Row
              label={loggingOut ? 'Logging out…' : 'Log out'}
              danger
              onClick={() => void logOut()}
              disabled={loggingOut || notifications.busy}
            />
          </Group>
        </>
      );
      break;
    case 'chat':
      title = 'Chat';
      content = (
        <>
          <Group>
            <Row
              label="Steps while working"
              value={STEPS_WORKING_OPTIONS.find((o) => o.value === chat.stepsWhileWorking)?.label}
              next
              onClick={() => open({ kind: 'stepsWorking' })}
            />
            <Row
              label="Steps after turn"
              value={STEPS_AFTER_OPTIONS.find((o) => o.value === chat.stepsAfterTurn)?.label}
              next
              onClick={() => open({ kind: 'stepsAfter' })}
            />
            <Row
              label="Thinking open"
              value={THINKING_OPEN_OPTIONS.find((o) => o.value === chat.thinkingOpen)?.label}
              next
              onClick={() => open({ kind: 'thinkingOpen' })}
            />
            <SwitchRow
              label="Open failed steps"
              checked={chat.failedStepsOpen}
              onChange={(failedStepsOpen) => saveChat({ failedStepsOpen })}
            />
            <SwitchRow
              label="Wrap code"
              checked={chat.codeWrap}
              onChange={(codeWrap) => saveChat({ codeWrap })}
            />
          </Group>
          <p className="sink-phone-settings-note">Applies on the computer too.</p>
        </>
      );
      break;
    case 'stepsWorking':
      title = 'Steps while working';
      content = (
        <Group>
          {STEPS_WORKING_OPTIONS.map(({ value, label }) => (
            <Row
              key={value}
              label={label}
              selected={chat.stepsWhileWorking === value}
              onClick={() => {
                saveChat({ stepsWhileWorking: value });
                goBack();
              }}
            />
          ))}
        </Group>
      );
      break;
    case 'stepsAfter':
      title = 'Steps after turn';
      content = (
        <Group>
          {STEPS_AFTER_OPTIONS.map(({ value, label }) => (
            <Row
              key={value}
              label={label}
              selected={chat.stepsAfterTurn === value}
              onClick={() => {
                saveChat({ stepsAfterTurn: value });
                goBack();
              }}
            />
          ))}
        </Group>
      );
      break;
    case 'thinkingOpen':
      title = 'Thinking open';
      content = (
        <Group>
          {THINKING_OPEN_OPTIONS.map(({ value, label }) => (
            <Row
              key={value}
              label={label}
              selected={chat.thinkingOpen === value}
              onClick={() => {
                saveChat({ thinkingOpen: value });
                goBack();
              }}
            />
          ))}
        </Group>
      );
      break;
    case 'general':
      title = 'General';
      content = <PhoneGeneral onStopWork={onStopWork} onWhatsNew={onWhatsNew} />;
      break;
    case 'projects':
      title = 'Projects';
      content = (
        <Group>
          <SwitchRow
            label="Group by harness"
            checked={groupByHarness}
            onChange={(checked) => save({ groupByHarness: checked })}
          />
        </Group>
      );
      break;
    case 'models':
      title = 'Harnesses and models';
      content = (
        <>
          <Group>
            <Row
              label="Default harness"
              value={defaultHarness ? harnessName(defaultHarness) : 'Automatic'}
              next
              onClick={() => open({ kind: 'harnessPicker' })}
            />
          </Group>
          {!allHarnesses.length && (
            <p className="sink-phone-settings-note">
              No harness is installed. Install one in Settings on a computer.
            </p>
          )}
          <Group>
            {allHarnesses.map((id) => (
              <Row
                key={id}
                label={harnessName(id)}
                value={
                  modelName(preferences.models[id]) +
                  (signInOf(id)?.use && signInOf(id)?.signedIn === false ? ' · Not signed in' : '')
                }
                next
                onClick={() => open({ kind: 'harness', harness: id })}
              />
            ))}
          </Group>
          <PhoneModelServers />
        </>
      );
      break;
    case 'harnessPicker':
      title = 'Default harness';
      content = (
        <Group>
          <Row
            label="Automatic"
            selected={!defaultHarness}
            onClick={() => {
              if (save({ harnessId: null })) goBack();
            }}
          />
          {allHarnesses.map((id) => (
            <Row
              key={id}
              label={harnessName(id)}
              value={connectedHarnesses.includes(id) ? undefined : 'Not connected'}
              selected={defaultHarness === id}
              onClick={() => {
                if (save({ harnessId: id })) goBack();
              }}
            />
          ))}
        </Group>
      );
      break;
    case 'harness':
      title = harnessName(screen.harness);
      content = (
        <>
          <Group>
            <Row
              label="Default model"
              value={modelName(preferences.models[screen.harness])}
              next
              onClick={() => open({ kind: 'modelPicker', harness: screen.harness })}
            />
          </Group>
          <p className="sink-phone-settings-note">Applies to new sessions started on this phone.</p>
          {signInOf(screen.harness) && (
            <>
              <GroupTitle>Sign-in</GroupTitle>
              <HarnessSignInPart
                phone
                harnessId={screen.harness}
                harnessName={harnessName(screen.harness)}
                signIn={signInOf(screen.harness)!}
              />
              <p className="sink-phone-settings-note">The same login as on the computer.</p>
            </>
          )}
          {harnessTraits(screen.harness).hasModelRoles && (
            <>
              <GroupTitle>Roles</GroupTitle>
              <Group>
                {CLAUDE_ROLES.map(({ role, label }) => {
                  const chosen = roleModel(screen.harness, role);
                  return (
                    <Row
                      key={role}
                      label={label}
                      value={[chosen.label, chosen.note].filter(Boolean).join(' · ')}
                      next
                      onClick={() => open({ kind: 'rolePicker', harness: screen.harness, role })}
                    />
                  );
                })}
              </Group>
              <p className="sink-phone-settings-note">
                For subagents and background jobs, in every session, on the computer too. A session
                always runs on the model you pick for it.
              </p>
            </>
          )}
        </>
      );
      break;
    case 'modelPicker': {
      const { harness } = screen;
      title = 'Default model';
      const stored = preferences.models[harness];
      const choices = composerModels(harness, sink.capabilities[harness]?.models ?? []);
      const choose = (model: string | null) => {
        if (save({ models: { ...preferences.models, [harness]: model } })) goBack();
      };
      content = (
        <>
          <Group>
            <Row label="Automatic" selected={!stored} onClick={() => choose(null)} />
            {stored && !choices.some(({ id }) => id === stored) && (
              <Row label={modelName(stored)} value="Unavailable" selected disabled />
            )}
            {choices.map(({ id, label, group }) => (
              <Row
                key={id}
                label={label}
                value={group ?? undefined}
                selected={stored === id}
                onClick={() => choose(id)}
              />
            ))}
          </Group>
          {!choices.length && (
            <p className="sink-phone-settings-note">No models are available for this harness.</p>
          )}
        </>
      );
      break;
    }
    case 'rolePicker': {
      const { harness, role } = screen;
      const { label, sub } = CLAUDE_ROLES.find((entry) => entry.role === role)!;
      const chosen = roleModel(harness, role);
      const choices = composerModels(harness, sink.capabilities[harness]?.models ?? []);
      const choose = (model: string) => {
        saveSetting(sink.updateSettings, { litellm: { [CLAUDE_ROLE_SETTINGS[role]]: model } });
        goBack();
      };
      title = label;
      content = (
        <>
          <p className="sink-phone-settings-note sink-phone-settings-intro">{sub}</p>
          <Group>
            <Row
              label={ROLE_OWN_CHOICE}
              value={ROLE_OWN_CHOICE_NOTE}
              selected={!chosen.id}
              onClick={() => choose('')}
            />
            {chosen.note && <Row label={chosen.label} value={chosen.note} selected disabled />}
            {choices.map(({ id, label: name, group }) => (
              <Row
                key={id}
                label={name}
                value={group ?? undefined}
                selected={chosen.id === id}
                onClick={() => choose(id)}
              />
            ))}
          </Group>
        </>
      );
      break;
    }
    case 'appearance':
      title = 'Appearance';
      content = (
        <Group>
          <Row
            label="Theme"
            value={appearances[preferences.appearance]}
            next
            onClick={() => open({ kind: 'themePicker' })}
          />
          <div className="sink-phone-settings-row sink-phone-text-size">
            <span id="phone-text-size-label">Text size</span>
            <div
              className="sink-phone-text-stepper"
              role="group"
              aria-labelledby="phone-text-size-label"
            >
              <IconButton
                icon="minus"
                label="Smaller text"
                disabled={preferences.textSize <= 9}
                onClick={() => save({ textSize: preferences.textSize - 1 })}
              />
              <output aria-label="Current text size" aria-live="polite">
                {preferences.textSize}
              </output>
              <IconButton
                icon="plus"
                label="Larger text"
                disabled={preferences.textSize >= 32}
                onClick={() => save({ textSize: preferences.textSize + 1 })}
              />
            </div>
          </div>
        </Group>
      );
      break;
    case 'themePicker':
      title = 'Theme';
      content = (
        <Group>
          {(Object.keys(appearances) as Array<keyof typeof appearances>).map((appearance) => (
            <Row
              key={appearance}
              label={appearances[appearance]}
              selected={preferences.appearance === appearance}
              onClick={() => chooseAppearance(appearance)}
            />
          ))}
        </Group>
      );
      break;
    case 'notifications':
      title = 'Notifications';
      content = (
        <>
          <Group>
            <SwitchRow
              label="Notifications"
              checked={notifications.enabled}
              describedBy="phone-notification-status"
              disabled={!notifications.ready || notifications.busy}
              onChange={(checked) => void notifications.setEnabled(checked)}
            />
          </Group>
          <p id="phone-notification-status" className="sink-phone-settings-note" role="status">
            {notifications.error ||
              notifications.unavailable ||
              (!notifications.ready
                ? 'Checking availability…'
                : 'What this phone tells you, also while Sink is closed.')}
          </p>
          {notifications.enabled && (
            <>
              <GroupTitle>Tell me when</GroupTitle>
              <Group>
                {ALERT_ROWS.map(({ kind, label }) => (
                  <SwitchRow
                    key={kind}
                    label={label}
                    checked={notifications.alerts[kind]}
                    disabled={notifications.busy}
                    onChange={(on) =>
                      void notifications.setAlerts({ ...notifications.alerts, [kind]: on })
                    }
                  />
                ))}
              </Group>
            </>
          )}
        </>
      );
      break;
  }

  return (
    <section className="sink-phone-settings" aria-labelledby="phone-settings-title">
      <header className="sink-phone-title-bar sink-phone-settings-header">
        {screen.kind === 'home' ? (
          <SinkIconButton
            className="sink-phone-close"
            icon="x"
            size="B"
            label="Close Phone Settings"
            onClick={goBack}
          />
        ) : (
          <PhoneBackButton onClick={goBack} />
        )}
        <h1 id="phone-settings-title" tabIndex={-1} ref={titleRef}>
          {title}
        </h1>
      </header>
      <div
        className="sink-phone-settings-content sink-phone-scroll-under-title sink-phone-below-title sink-soft-edges"
        key={screen.kind}
        ref={contentRef}
      >
        {content}
        {error && (
          <p role="alert" className="sink-phone-settings-note sink-phone-settings-error">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
