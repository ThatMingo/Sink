// Settings → Harnesses: agents asking other agents (HARNESSES.md). How many helpers may work at once stands with the
// other settings of all harnesses; what one harness may do stands in its card.
import {
  type AskingSettings,
  type HarnessId,
  type HarnessModelOption,
  type HarnessPermissionModeGroup,
  isAcpHarnessId,
  type Provider,
} from '@sink/shared';
import { useState } from 'react';
import { SinkPill, SinkPopup, type SinkPopupEntry, SinkToggle } from '../primitives';
import { chosenModel, modelEntries } from './model-entries';
import { SettingRow } from './SettingParts';

type Change = (patch: Partial<AskingSettings>) => void;

const COUNTS = [1, 2, 4, 6, 8, 12, 16];
const LIMITS = [
  {
    key: 'perChat',
    id: 'helpers-per-chat',
    label: 'Helpers at once for one chat',
    sub: 'When agents ask other agents: how many may work for one chat at the same time.',
  },
  {
    key: 'perProject',
    id: 'helpers-per-project',
    label: 'Helpers at once in one project',
    sub: 'The same for all chats of a project together.',
  },
] as const;

export const ASKING_SEARCH_ITEMS = LIMITS.map(({ id, label }) => ({
  id,
  section: 'harnesses' as const,
  label,
  keywords: 'agents asking agents ask helper chats limit',
}));

export function AskingLimits({
  asking,
  highlightedId,
  onChange,
}: {
  asking: AskingSettings;
  highlightedId: string | null;
  onChange: Change;
}) {
  const [open, setOpen] = useState<string | null>(null);
  return LIMITS.map(({ key, id, label, sub }) => (
    <SettingRow
      key={key}
      id={id}
      highlighted={highlightedId === id}
      label={label}
      sub={sub}
      control={
        <div style={{ position: 'relative' }}>
          <SinkPill
            kind="picker"
            width={80}
            label={String(asking[key])}
            title={label}
            open={open === key}
            onClick={() => setOpen(open === key ? null : key)}
          />
          {open === key ? (
            <div style={{ position: 'absolute', top: 36, right: 0, zIndex: 250 }}>
              <SinkPopup
                width={120}
                ariaLabel={label}
                onClose={() => setOpen(null)}
                items={COUNTS.map((count) => ({
                  id: String(count),
                  label: String(count),
                  chosen: asking[key] === count,
                  onClick: () => {
                    setOpen(null);
                    onChange({ [key]: count });
                  },
                }))}
              />
            </div>
          ) : null}
        </div>
      }
    />
  ));
}

const NEW_CHAT = 'Same as a new chat';
const MAIN_CHAT = 'Same as the main chat';

const LINE = { display: 'flex', alignItems: 'center', gap: 8, minHeight: 28, fontSize: 12 };
const WORDS = { flex: 1, minWidth: 0, color: 'var(--text-2)' };

/** One thing a helper starts with: what is chosen, and the list to choose from. */
function StartsWith({
  words,
  title,
  ariaLabel,
  shown,
  items,
}: {
  words: string;
  title: string;
  ariaLabel: string;
  shown: { label: string; note?: string };
  items: (close: () => void) => SinkPopupEntry[];
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <div style={LINE}>
      <span style={{ ...WORDS, minWidth: '40%' }}>{words}</span>
      <div style={{ position: 'relative', minWidth: 0 }}>
        <SinkPill
          kind="picker"
          fit
          title={`${title}: ${[shown.label, shown.note].filter(Boolean).join(' · ')}`}
          label={shown.label}
          second={shown.note}
          open={open}
          onClick={() => setOpen(!open)}
        />
        {open ? (
          <div style={{ position: 'absolute', top: 36, right: 0, zIndex: 250 }}>
            <SinkPopup
              width={300}
              maxHeight={320}
              ariaLabel={ariaLabel}
              onClose={close}
              items={items(close)}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** What a new helper may do without asking, one line for each of the harness's permission groups. */
function ModeWhenAsked({
  harnessName,
  group,
  first,
  chosen,
  likeMain,
  mainNote,
  onLikeMain,
  onChoose,
}: {
  harnessName: string;
  group: HarnessPermissionModeGroup;
  first: boolean;
  chosen: string;
  /** The helper has the permissions of the chat that asks: one choice for all groups, on the first line. */
  likeMain: boolean;
  mainNote: string;
  onLikeMain: () => void;
  onChoose: (mode: string) => void;
}) {
  const what = first ? 'permission mode' : (group.label ?? 'permissions').toLowerCase();
  const usual = group.options.find((o) => o.id === group.defaultValue)?.label;
  const mode = group.options.find((o) => o.id === chosen);
  const shown = likeMain
    ? { label: MAIN_CHAT }
    : !chosen
      ? { label: NEW_CHAT, note: usual }
      : {
          label: mode?.label ?? chosen,
          note: !mode || (mode.unavailable && !mode.dependsOnModel) ? 'not offered now' : undefined,
        };
  return (
    <StartsWith
      words={`Default ${what} when asked`}
      title={`The ${what} a new chat of ${harnessName} starts with when another agent asks it. The agent that asks can't change it`}
      ariaLabel={`${what} of ${harnessName} when asked`}
      shown={shown}
      items={(close) => {
        const choose = (id: string) => () => {
          close();
          onChoose(id);
        };
        return [
          {
            id: '__same__',
            label: NEW_CHAT,
            second: usual,
            chosen: !likeMain && !chosen,
            onClick: choose(''),
          },
          ...(first
            ? [
                {
                  id: '__main__',
                  label: MAIN_CHAT,
                  second: mainNote,
                  chosen: likeMain,
                  onClick: () => {
                    close();
                    onLikeMain();
                  },
                },
              ]
            : []),
          ...group.options.map((o) => ({
            id: o.id,
            label: o.label,
            second: o.dependsOnModel
              ? `${o.description ?? ''} (a model without it starts in ${usual})`
              : o.unavailable
                ? o.unavailableReason
                : o.description,
            disabled: Boolean(o.unavailable && !o.dependsOnModel),
            chosen: !likeMain && chosen === o.id,
            onClick: choose(o.id),
          })),
        ];
      }}
    />
  );
}

export function HarnessAskingPart({
  harnessId,
  harnessName,
  asking,
  models,
  permissionModeGroups,
  providers,
  onChange,
}: {
  harnessId: HarnessId;
  harnessName: string;
  asking: AskingSettings;
  models: readonly HarnessModelOption[];
  permissionModeGroups: readonly HarnessPermissionModeGroup[];
  providers: readonly Provider[];
  onChange: Change;
}) {
  const chosen = asking.models[harnessId] ?? '';
  const choose = (id: string) => {
    const { [harnessId]: _old, ...others } = asking.models;
    onChange({ models: id ? { ...others, [harnessId]: id } : others });
  };
  const modes = asking.permissionModes[harnessId] ?? {};
  const likeMain = asking.likeMainChat.includes(harnessId);
  const chooseMode = (groupId: string, mode: string) => {
    const { [harnessId]: _old, ...others } = asking.permissionModes;
    const { [groupId]: _mode, ...rest } = modes;
    const now = mode ? { ...rest, [groupId]: mode } : rest;
    onChange({
      permissionModes: Object.keys(now).length ? { ...others, [harnessId]: now } : others,
      ...(likeMain ? { likeMainChat: asking.likeMainChat.filter((id) => id !== harnessId) } : {}),
    });
  };
  const allowed = (key: 'mayNotAsk' | 'mayNotBeAsked') => !asking[key].includes(harnessId);
  const allow = (key: 'mayNotAsk' | 'mayNotBeAsked', on: boolean) => {
    const others = asking[key].filter((id) => id !== harnessId);
    onChange({ [key]: on ? others : [...others, harnessId] });
  };
  return (
    <div data-sink-asking={harnessId} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-3)' }}>
        Agents asking agents
      </span>
      <div style={LINE}>
        <span style={WORDS}>{harnessName} can ask other agents</span>
        <SinkToggle
          label={`${harnessName} can ask other agents`}
          checked={allowed('mayNotAsk')}
          onChange={(on) => allow('mayNotAsk', on)}
        />
      </div>
      <div style={LINE}>
        <span style={WORDS}>Other agents can ask {harnessName}</span>
        <SinkToggle
          label={`Other agents can ask ${harnessName}`}
          checked={allowed('mayNotBeAsked')}
          onChange={(on) => allow('mayNotBeAsked', on)}
        />
      </div>
      {allowed('mayNotBeAsked') ? (
        <>
          <StartsWith
            words="Default model when asked"
            title={`The model of ${harnessName} when another agent asks it and names none`}
            ariaLabel={`Model of ${harnessName} when asked`}
            shown={chosenModel(models, chosen, NEW_CHAT, providers)}
            items={(close) => {
              const pick = (id: string) => {
                close();
                choose(id);
              };
              return [
                { id: '__same__', label: NEW_CHAT, chosen: !chosen, onClick: () => pick('') },
                ...modelEntries(models, chosen, pick),
              ];
            }}
          />
          {(likeMain ? permissionModeGroups.slice(0, 1) : permissionModeGroups).map((group, i) => (
            <ModeWhenAsked
              key={group.id}
              harnessName={harnessName}
              group={group}
              first={i === 0}
              chosen={modes[group.id] ?? ''}
              likeMain={likeMain}
              mainNote={
                isAcpHarnessId(harnessId)
                  ? 'Only when it asks itself'
                  : 'Never more than the main chat may'
              }
              onLikeMain={() => onChange({ likeMainChat: [...asking.likeMainChat, harnessId] })}
              onChoose={(mode) => chooseMode(group.id, mode)}
            />
          ))}
        </>
      ) : null}
    </div>
  );
}
