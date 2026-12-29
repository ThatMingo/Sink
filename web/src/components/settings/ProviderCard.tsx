import {
  useEffect,
  useState,
  type CSSProperties,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import {
  CLOUD_PRESETS,
  PROVIDER_FORMATS,
  numbersAddressOf,
  PROVIDER_STATUS_LABELS,
  PROVIDER_UNREACHABLE,
  type NumbersKeyChoice,
  type Provider,
  type ProviderAnswer,
  type ProviderCheck,
  type ProviderFormat,
  PROVIDER_TYPE_LABELS,
  type ProviderType,
  type ProviderView,
  type SaveProviderRequest,
} from '@sink/shared';
import { api, apiErrorCode, apiErrorField } from '../../state/api';
import { emptiedAfter } from '../../lib/after-save';
import { reportError } from '../../lib/report-error';
import {
  SinkButton,
  SinkCheckbox,
  SinkDialog,
  SinkIcon,
  SinkIconButton,
  SinkTabs,
  SinkTextField,
  SinkToggle,
} from '../primitives';

// Settings → Providers' cards (DESIGN.md "Settings"; Sink-design/Settings-Dark, the open server editor): a closed
// card shows the name, address, type tag, status and chevron; an open card holds its editor, 38 tall rows with a
// 110 wide label column and fields 446 wide on the popup surface, the Key's show button after its field.

export const FORMAT_LABELS: Record<ProviderFormat, string> = {
  openai: 'OpenAI-compatible',
  anthropic: 'Anthropic',
  google: 'Google (Gemini API)',
  ollama: 'Ollama',
};

export const TYPE_LABELS: Record<ProviderType, string> = PROVIDER_TYPE_LABELS;

export type Check = ProviderCheck | 'checking' | { failed: string };

const GOOD = new Set(['online', 'connected']);
const CUSTOM = 'custom';
const FIELD_WIDTH = 446;

const RESULT_TEXT: Record<ProviderAnswer['result'], string> = {
  found: 'found',
  not_reported: 'not reported',
  refused: 'refused',
  no_answer: 'no answer',
  redirected: 'redirected',
  error: 'error',
};

const small = { fontSize: 12, color: 'var(--text-2)' } as const;
const mono = { fontFamily: 'var(--font-mono)', wordBreak: 'break-all' } as const;

function contextText(n: number): string {
  return n >= 1024 && n % 1024 === 0 ? `${n / 1024}K` : n.toLocaleString();
}

/** The scheme, computer and port of an address, or null while it isn't a full address yet. */
function originOf(address: string): string | null {
  try {
    const u = new URL(address.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}

/** The whole saved request for a provider, from what the list shows, with `change` on top (keeps the key). */
function requestFrom(p: Provider, change: Partial<SaveProviderRequest> = {}): SaveProviderRequest {
  return {
    name: p.name,
    type: p.type,
    formats: [...p.formats],
    address: p.address,
    localModels: p.localModels,
    manualModels: [...(p.manualModels ?? [])],
    ...change,
  };
}

/** One editor row: 38 tall, the label in a 110 wide column. */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ minHeight: 38, display: 'flex', alignItems: 'center', gap: 12 }}>
      <span style={{ width: 110, flexShrink: 0, fontSize: 13, color: 'var(--text-2)' }}>
        {label}
      </span>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
        {children}
      </div>
    </div>
  );
}

function FormatBoxes({
  type,
  formats,
  onChange,
}: {
  type: ProviderType;
  formats: ProviderFormat[];
  onChange: (next: ProviderFormat[]) => void;
}) {
  return (
    <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
      {PROVIDER_FORMATS.filter((f) => type === 'own' || f !== 'ollama').map((f) => (
        <span key={f} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <SinkCheckbox
            label={FORMAT_LABELS[f]}
            checked={formats.includes(f)}
            onChange={(on) =>
              onChange(PROVIDER_FORMATS.filter((x) => (x === f ? on : formats.includes(x))))
            }
          />
          {FORMAT_LABELS[f]}
        </span>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Add provider: a new card at the top of the list
// ---------------------------------------------------------------------------------------------------------------

export function NewProviderCard({
  onCancel,
  onAdded,
}: {
  onCancel: () => void;
  onAdded: (p: ProviderView) => void;
}) {
  const first = CLOUD_PRESETS[0];
  const [type, setType] = useState<ProviderType>('cloud');
  const [preset, setPreset] = useState(first.id);
  const [name, setName] = useState(first.name);
  const [address, setAddress] = useState(first.address);
  const [formats, setFormats] = useState<ProviderFormat[]>([first.format]);
  const [key, setKey] = useState('');
  /** The computer the typed key is for: the address's scheme, computer and port when the key was typed. */
  const [keyFor, setKeyFor] = useState<string | null>(null);
  const [keyCleared, setKeyCleared] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const chosen = type === 'cloud' ? CLOUD_PRESETS.find((p) => p.id === preset) : undefined;

  // A key typed for one service never goes to another: picking another one clears it (review A, finding 12).
  const chooseType = (t: ProviderType) => {
    setType(t);
    setError(null);
    setKey('');
    setKeyFor(null);
    if (t === 'cloud') {
      setPreset(first.id);
      setName(first.name);
      setAddress(first.address);
      setFormats([first.format]);
    } else {
      setPreset(CUSTOM);
      setName('');
      setAddress('');
      setFormats(['openai']);
    }
  };
  const choosePreset = (id: string) => {
    const p = CLOUD_PRESETS.find((x) => x.id === id);
    setPreset(id);
    setError(null);
    setKey('');
    setKeyFor(null);
    setName(p?.name ?? '');
    setAddress(p?.address ?? '');
    setFormats([p?.format ?? 'openai']);
  };

  const add = async () => {
    if (key.trim() && keyFor && originOf(address) !== keyFor) {
      setKey('');
      setKeyFor(null);
      setKeyCleared(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.addProvider({
        name,
        type,
        formats,
        address,
        ...(key.trim() ? { key } : {}),
        // A service that says how much of its plan is left: the Usage Panel asks it (CHAT.md "Usage").
        ...(chosen?.service ? { service: chosen.service } : {}),
      });
      onAdded(res.provider);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-sink-provider-new style={cardStyle(true)}>
      <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-1)', minHeight: 28 }}>
        Add provider
      </div>
      <Row label="Provider type">
        <SinkTabs
          kind="view"
          surface="panel"
          ariaLabel="Provider type"
          items={(['cloud', 'own'] as const).map((t) => ({
            id: t,
            label: TYPE_LABELS[t],
            text: TYPE_LABELS[t],
            selected: type === t,
          }))}
          onSelect={(id) => chooseType(id as ProviderType)}
        />
      </Row>
      {type === 'cloud' ? (
        <Row label="Service">
          <SinkTabs
            kind="view"
            surface="panel"
            ariaLabel="Cloud service"
            items={[...CLOUD_PRESETS, { id: CUSTOM, name: 'Custom' }].map((p) => ({
              id: p.id,
              label: p.name,
              text: p.name,
              selected: preset === p.id,
            }))}
            onSelect={choosePreset}
          />
        </Row>
      ) : null}
      <Row label="Name">
        <SinkTextField
          surface="popup"
          label="Name"
          value={name}
          onChange={setName}
          placeholder={type === 'own' ? 'Mac server' : 'My cloud service'}
          width={FIELD_WIDTH}
        />
      </Row>
      <Row label="Address">
        <SinkTextField
          surface="popup"
          label="Address"
          value={address}
          onChange={setAddress}
          onBlur={() => {
            // Review A re-check, finding 12: a key typed for one computer never goes to another. Leaving the
            // address on another computer clears it; the key is entered again for the address shown.
            const now = originOf(address);
            if (key && keyFor && now && now !== keyFor) {
              setKey('');
              setKeyFor(null);
              setKeyCleared(true);
            } else if (key && !keyFor && now) setKeyFor(now);
          }}
          placeholder={type === 'own' ? 'http://my-server:8000/v1' : 'https://api.example.com/v1'}
          mono
          type="url"
          readOnly={Boolean(chosen)}
          clearable={!chosen}
          width={FIELD_WIDTH}
        />
      </Row>
      <Row label="Key">
        <SinkTextField
          surface="popup"
          label="Key"
          value={key}
          onChange={(v) => {
            setKey(v);
            setKeyFor(originOf(address));
            setKeyCleared(false);
          }}
          error={keyCleared ? 'The address changed: enter the key for this address.' : undefined}
          placeholder={type === 'own' ? 'Only when the server needs one' : 'Paste the key'}
          type="password"
          autoComplete="off"
          mono
          width={FIELD_WIDTH}
        />
      </Row>
      <Row label="Formats">
        {chosen ? (
          <span style={{ fontSize: 13, color: 'var(--text-1)' }}>
            {FORMAT_LABELS[chosen.format]}
          </span>
        ) : (
          <FormatBoxes type={type} formats={formats} onChange={setFormats} />
        )}
      </Row>
      <div style={{ minHeight: 38, display: 'flex', alignItems: 'center', gap: 8 }}>
        <span
          role={error ? 'alert' : undefined}
          style={{ flex: 1, fontSize: 13, color: error ? 'var(--failed)' : 'var(--text-3)' }}
        >
          {error ??
            (type === 'own'
              ? 'Local models, Server Stats and more are in the card once it is added.'
              : 'Sink checks the key once the provider is added.')}
        </span>
        <SinkButton kind="secondary" surface="popup" size="S" label="Cancel" onClick={onCancel} />
        <SinkButton
          kind="main"
          size="S"
          label="Add provider"
          disabled={busy || !name.trim() || !address.trim() || formats.length === 0}
          onClick={() => void add()}
        />
      </div>
    </div>
  );
}

function cardStyle(open: boolean) {
  return {
    background: 'var(--surface-3)',
    borderRadius: 'var(--radius-16)',
    padding: 12,
    display: 'flex',
    flexDirection: 'column' as const,
    gap: open ? 2 : 0,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// A saved provider's card
// ---------------------------------------------------------------------------------------------------------------

interface Draft {
  name: string;
  address: string;
  key: string;
  keyShown: boolean;
  /** The key as Show key fetched it: shown, not typed, so leaving the field doesn't save it again. */
  keyAsShown?: string;
  /** The computer the key was typed or shown for. */
  keyOrigin?: string | null;
  /** The saved name and address the typing started from: a change saved elsewhere since then wins. */
  nameFor?: string;
  addressFor?: string;
}

export function ProviderCard({
  provider: p,
  index,
  count,
  check,
  onList,
  onMove,
  onRemove,
}: {
  provider: ProviderView;
  index: number;
  count: number;
  check: Check | undefined;
  /** The providers after a change. */
  onList: (providers: ProviderView[]) => void;
  onMove: (toIndex: number) => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>({
    name: p.name,
    address: p.address,
    key: '',
    keyShown: false,
  });
  const [fieldError, setFieldError] = useState<{ field: string; text: string } | null>(null);
  const [askKey, setAskKey] = useState<SaveProviderRequest | null>(null);
  const [byName, setByName] = useState('');
  // What answered and every model it listed can be long (hundreds of models on a cloud service): folded under
  // Details, closed at first, so the card's own buttons stay in reach (owner's Mac test, OpenRouter).
  const [detailsOpen, setDetailsOpen] = useState(false);

  // A key typed or shown for one computer is never saved for another (review A re-check 2, finding 12): when the
  // provider moves to another computer, here or in another window, the key field empties and says why.
  const origin = originOf(p.address);
  const keyStale = Boolean(draft.key) && draft.keyOrigin !== origin;
  // A name or address typed here shows only while the saved one is what the typing started from: after a change in
  // another window, the field shows the saved value, and leaving it never saves the old one back.
  const nameShown = draft.nameFor === p.name ? draft.name : p.name;
  const addressShown = draft.addressFor === p.address ? draft.address : p.address;

  const done = check && check !== 'checking' && !('failed' in check) ? check : null;
  const good = done ? GOOD.has(done.status) : false;
  const statusText =
    !check || check === 'checking'
      ? 'Checking…'
      : 'failed' in check
        ? 'Check failed'
        : PROVIDER_STATUS_LABELS[check.status];
  const message =
    check && check !== 'checking' ? ('failed' in check ? check.failed : check.message) : undefined;
  const models = done?.models ?? [];

  /** Saves a change at once (SETTINGS.md); a changed address with a key asks first (PROVIDERS.md). */
  const save = async (change: Partial<SaveProviderRequest>, field: string) => {
    setFieldError(null);
    const req = requestFrom(p, change);
    try {
      const res = await api.updateProvider(p.id, req);
      // The new list starts the check (Settings → Providers' section), one per change, a new key's too.
      onList(res.providers);
      return true;
    } catch (err) {
      // The question is about the key the server has now: the answer goes back with that key's version.
      if (apiErrorCode(err) === 'ask_keep_key')
        setAskKey({ ...req, keyVersion: apiErrorField(err, 'keyVersion') });
      else setFieldError({ field, text: err instanceof Error ? err.message : String(err) });
      return false;
    }
  };

  const saveName = () => {
    if (nameShown.trim() !== p.name) void save({ name: nameShown }, 'name');
  };
  const saveAddress = () => {
    if (addressShown.trim().replace(/\/+$/, '') !== p.address)
      void save({ address: addressShown }, 'address');
  };
  const saveKey = async () => {
    if (keyStale || !draft.key.trim() || draft.key === draft.keyAsShown) return;
    const sent = draft.key;
    if (await save({ key: sent }, 'key'))
      setDraft((d) =>
        d.key === sent ? { ...d, key: '', keyShown: false, keyAsShown: undefined } : d,
      );
  };
  const showKey = async () => {
    if (draft.keyShown) {
      setDraft((d) => ({ ...d, key: '', keyShown: false }));
      return;
    }
    try {
      const res = await api.getProviderKey(p.id);
      setDraft((d) => ({
        ...d,
        key: res.key ?? '',
        keyShown: true,
        keyAsShown: res.key ?? '',
        keyOrigin: origin,
      }));
    } catch (err) {
      // Not "no key": the key could not be fetched.
      reportError('Could not show the key', err);
    }
  };
  const errorFor = (field: string) => (fieldError?.field === field ? fieldError.text : undefined);
  const onEnter = (fn: () => void) => (e: { key: string; currentTarget: { blur: () => void } }) => {
    if (e.key === 'Enter') {
      e.currentTarget.blur();
      fn();
    }
  };

  return (
    <div data-sink-provider={p.name} style={cardStyle(open)}>
      {/* Closed card: name and address, type tag, status, chevron */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-1)' }}>{p.name}</span>
          <span style={{ ...small, ...mono, color: 'var(--text-3)' }}>{p.address}</span>
        </div>
        <span style={{ fontSize: 12, color: 'var(--text-3)', whiteSpace: 'nowrap' }}>
          {TYPE_LABELS[p.type]}
        </span>
        <span
          data-sink-provider-status={
            done ? done.status : check === 'checking' || !check ? 'checking' : 'failed'
          }
          style={{
            fontSize: 13,
            whiteSpace: 'nowrap',
            color: !done ? 'var(--text-3)' : good ? 'var(--connected)' : 'var(--failed)',
          }}
        >
          {statusText}
          {done && good && !done.keptFrom
            ? ` · ${models.length} ${models.length === 1 ? 'model' : 'models'}`
            : ''}
          {done && done.keptFrom
            ? ` · last list, ${models.length} ${models.length === 1 ? 'model' : 'models'}`
            : ''}
        </span>
        <SinkIconButton
          icon={open ? 'chevD' : 'chevR'}
          size="S"
          tone="quiet"
          iconSize={12}
          label={open ? `Collapse ${p.name}` : `Expand ${p.name}`}
          onClick={() => {
            setOpen(!open);
            setDraft({ name: p.name, address: p.address, key: '', keyShown: false });
            setFieldError(null);
          }}
        />
      </div>
      {message ? (
        // The provider's own words, as plain text (React never reads them as HTML).
        <div
          data-sink-provider-message
          style={{
            ...mono,
            fontSize: 12,
            marginTop: 4,
            color: good ? 'var(--text-2)' : 'var(--failed)',
            // The provider's line breaks stay (PROVIDERS.md: word for word); long words wrap. At most three lines
            // here, so a long answer never pushes the card's buttons away; all of it is under Details.
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            display: '-webkit-box',
            WebkitBoxOrient: 'vertical',
            WebkitLineClamp: 3,
            overflow: 'hidden',
          }}
          title={message}
        >
          {message}
        </div>
      ) : null}

      {open ? (
        <div style={{ display: 'flex', flexDirection: 'column', marginTop: 8 }}>
          <Row label="Name">
            <SinkTextField
              surface="popup"
              label="Name"
              value={nameShown}
              onChange={(v) => setDraft((d) => ({ ...d, name: v, nameFor: p.name }))}
              onBlur={saveName}
              onKeyDown={onEnter(saveName)}
              error={errorFor('name')}
              clearable={false}
              width={FIELD_WIDTH}
            />
          </Row>
          <Row label="Address">
            <SinkTextField
              surface="popup"
              label="Address"
              value={addressShown}
              onChange={(v) => setDraft((d) => ({ ...d, address: v, addressFor: p.address }))}
              onBlur={saveAddress}
              onKeyDown={onEnter(saveAddress)}
              error={errorFor('address')}
              mono
              type="url"
              clearable={false}
              width={FIELD_WIDTH}
            />
          </Row>
          <Row label="Key">
            <>
              <SinkTextField
                surface="popup"
                label="Key"
                value={keyStale ? '' : draft.key}
                onChange={(v) => setDraft((d) => ({ ...d, key: v, keyOrigin: origin }))}
                onBlur={() => void saveKey()}
                onKeyDown={onEnter(() => void saveKey())}
                error={
                  errorFor('key') ??
                  (keyStale
                    ? 'The address moved to another computer: enter the key for this address.'
                    : undefined)
                }
                placeholder={p.hasKey ? '••••••••••••' : 'No key'}
                type={draft.keyShown ? 'text' : 'password'}
                autoComplete="off"
                mono
                clearable={false}
                width={FIELD_WIDTH}
              />
              {p.hasKey ? (
                <SinkIconButton
                  icon={draft.keyShown ? 'eyeOff' : 'eye'}
                  size="S"
                  tone="quiet"
                  label={draft.keyShown ? 'Hide key' : 'Show key'}
                  onClick={() => void showKey()}
                />
              ) : null}
              {p.hasKey ? (
                <SinkButton
                  kind="secondary"
                  surface="popup"
                  size="S"
                  label="Remove key"
                  onClick={() => {
                    setDraft((d) => ({ ...d, key: '', keyShown: false }));
                    void save({ key: null }, 'key');
                  }}
                />
              ) : null}
            </>
          </Row>
          <Row label="Formats">
            <FormatBoxes
              type={p.type}
              formats={p.formats}
              onChange={(formats) => void save({ formats }, 'formats')}
            />
          </Row>
          {errorFor('formats') ? (
            <div style={{ fontSize: 12, color: 'var(--failed)', paddingLeft: 122 }}>
              {errorFor('formats')}
            </div>
          ) : null}
          {p.type === 'own'
            ? p.formats.map((f, i) => (
                <PrefixRow
                  key={`${f}\n${(p.modelPrefixes?.[f] ?? []).join('\n')}`}
                  provider={p}
                  format={f}
                  first={i === 0}
                  onSave={save}
                  error={errorFor(`prefix-${f}`)}
                  clearError={() => {
                    if (fieldError?.field === `prefix-${f}`) setFieldError(null);
                  }}
                />
              ))
            : null}
          <Row label="Local models">
            <SinkToggle
              label="Local models"
              checked={p.localModels}
              onChange={(on) => void save({ localModels: on }, 'local')}
            />
            <span style={{ ...small, color: 'var(--text-3)' }}>
              Harness settings that only fit local models are used for its models.
            </span>
          </Row>
          {p.type === 'own' ? (
            <ServerStatsRows provider={p} onSave={save} errorFor={errorFor} />
          ) : null}

          {done ? (
            <Details
              provider={p}
              check={done}
              message={message}
              open={detailsOpen}
              setOpen={setDetailsOpen}
              byName={byName}
              setByName={(v) => {
                setByName(v);
                // A refusal is about the name that was sent: typing again takes it away.
                if (fieldError?.field === 'models') setFieldError(null);
              }}
              onManual={(manualModels) => save({ manualModels }, 'models')}
              error={errorFor('models')}
            />
          ) : null}

          <div style={{ minHeight: 38, display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ flex: 1, fontSize: 13, color: 'var(--text-2)' }}>
              Changes are saved at once.
            </span>
            <SinkIconButton
              icon="arrowUp"
              size="S"
              tone="quiet"
              label={`Move ${p.name} up`}
              disabled={index === 0}
              onClick={() => onMove(index - 1)}
            />
            <SinkIconButton
              icon="arrowDown"
              size="S"
              tone="quiet"
              label={`Move ${p.name} down`}
              disabled={index === count - 1}
              onClick={() => onMove(index + 1)}
            />
            <SinkButton kind="destructive" size="S" label="Remove provider" onClick={onRemove} />
          </div>
        </div>
      ) : null}

      <SinkDialog
        open={Boolean(askKey)}
        kind="confirm"
        title="Keep the key?"
        body={`The address of ${p.name} changed. Sink sends nothing to the new address until you choose.`}
        okLabel="Keep key"
        secondaryAction={{
          label: 'Remove key',
          kind: 'destructive',
          onClick: () => {
            const req = askKey;
            setAskKey(null);
            if (req) void save({ ...req, keepKey: false }, 'address');
          },
        }}
        onCancel={() => {
          setAskKey(null);
          setDraft((d) => ({ ...d, address: p.address }));
        }}
        onConfirm={() => {
          const req = askKey;
          setAskKey(null);
          if (req) void save({ ...req, keepKey: true }, 'address');
        }}
      />
    </div>
  );
}

/**
 * Server Stats on an own server (LOCAL-MODELS.md "Local model servers"): On or Off, and while On the numbers address
 * (empty is the standard `/metrics`) and the dashboard address.
 */
function ServerStatsRows({
  provider: p,
  onSave,
  errorFor,
}: {
  provider: ProviderView;
  onSave: (change: Partial<SaveProviderRequest>, field: string) => Promise<boolean>;
  errorFor: (field: string) => string | undefined;
}) {
  const on = Boolean(p.stats);
  const typed = p.stats ?? p.statsWhenOff;
  const [numbers, setNumbers] = useState(typed?.numbersAddress ?? '');
  const [dashboard, setDashboard] = useState(typed?.dashboardAddress ?? '');
  const statsWith = (n: string, d: string) => ({
    stats: {
      numbersAddress: n,
      dashboardAddress: d,
      ...(typed?.numbersKey ? { numbersKey: typed.numbersKey } : {}),
    },
  });
  const portOfItsOwn = useNumbersElsewhere(p);
  return (
    <>
      <Row label="Server Stats">
        <SinkToggle
          label="Server Stats"
          checked={on}
          onChange={(next) =>
            void onSave(next ? statsWith(numbers, dashboard) : { stats: null }, 'stats')
          }
        />
        <span style={{ ...small, color: 'var(--text-3)' }}>
          Shows this server's live numbers in Server Stats.
        </span>
      </Row>
      {errorFor('stats') ? (
        <div style={{ fontSize: 12, color: 'var(--failed)', paddingLeft: 122 }}>
          {errorFor('stats')}
        </div>
      ) : null}
      {on ? (
        <Row label="Numbers">
          <SinkTextField
            surface="popup"
            label="Numbers address (optional)"
            value={numbers}
            onChange={setNumbers}
            onBlur={() => {
              if (numbers.trim() !== (p.stats?.numbersAddress ?? ''))
                void onSave(statsWith(numbers, dashboard), 'numbers');
            }}
            error={errorFor('numbers')}
            placeholder={numbersAddressOf({ address: p.address })}
            mono
            type="url"
            clearable={false}
            width={FIELD_WIDTH}
          />
        </Row>
      ) : null}
      {on && (portOfItsOwn || p.stats?.numbersKey) ? (
        <NumbersKeyRows provider={p} onSave={onSave} errorFor={errorFor} />
      ) : null}
      {on ? (
        <Row label="Dashboard">
          <SinkTextField
            surface="popup"
            label="Dashboard address (optional)"
            value={dashboard}
            onChange={setDashboard}
            onBlur={() => {
              if (dashboard.trim() !== (p.stats?.dashboardAddress ?? ''))
                void onSave(statsWith(numbers, dashboard), 'dashboard');
            }}
            error={errorFor('dashboard')}
            placeholder="http://machine:port"
            mono
            type="url"
            clearable={false}
            width={FIELD_WIDTH}
          />
          {p.stats?.dashboardAddress ? (
            <a
              href={p.stats.dashboardAddress}
              target="_blank"
              rel="noreferrer"
              style={{ fontSize: 13, color: 'var(--text-2)', whiteSpace: 'nowrap' }}
            >
              Open
            </a>
          ) : null}
        </Row>
      ) : null}
    </>
  );
}

/**
 * Whether a server's numbers come from another port of its computer, the only case where a Numbers key means anything:
 * a typed numbers address at another port, or a server that starts other model servers (it says so when asked).
 */
function useNumbersElsewhere(p: ProviderView): boolean {
  const [starts, setStarts] = useState<string | null>(null);
  const typed = p.stats?.numbersAddress;
  const ask = Boolean(p.stats) && !typed;
  useEffect(() => {
    if (!ask) return;
    let live = true;
    void api.serverNumbers(p.id).then(
      (n) => live && setStarts(n.startsModels ? p.address : null),
      // Server Stats itself says why a server gives no numbers; here the row just stays away.
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [ask, p.id, p.address]);
  if (!typed) return ask && starts === p.address;
  const [at, own] = [originOf(typed), originOf(p.address)];
  return at !== null && own !== null && at !== own && sameComputer(at, own);
}

/** The same computer, reached the same way (http or https): the only place a Numbers key goes. */
function sameComputer(a: string, b: string): boolean {
  const [x, y] = [new URL(a), new URL(b)];
  return x.protocol === y.protocol && x.hostname === y.hostname;
}

const NUMBERS_KEY_WORDS: Record<NumbersKeyChoice | 'none', { name: string; about: string }> = {
  none: {
    name: 'None',
    about:
      "These numbers come from another port of this server's computer. Choose a key only if Server Stats says that port wants one.",
  },
  server: {
    name: "This server's key",
    about:
      "Sink also sends the key above to the port the numbers come from, only on this server's computer.",
  },
  own: {
    name: 'Its own key',
    about: "Sink sends this key to the port the numbers come from, only on this server's computer.",
  },
};

/** The **Numbers key** (LOCAL-MODELS.md): which key goes along to numbers at another port of the server's computer. */
function NumbersKeyRows({
  provider: p,
  onSave,
  errorFor,
}: {
  provider: ProviderView;
  onSave: (change: Partial<SaveProviderRequest>, field: string) => Promise<boolean>;
  errorFor: (field: string) => string | undefined;
}) {
  const [key, setKey] = useState('');
  const choice = p.stats?.numbersKey ?? 'none';
  const change = (next: NumbersKeyChoice | 'none', numbersApiKey?: string) => {
    const { numbersKey: _old, ...stats } = p.stats ?? {};
    return onSave(
      {
        stats: { ...stats, ...(next === 'none' ? {} : { numbersKey: next }) },
        ...(numbersApiKey ? { numbersApiKey } : {}),
      },
      'numbersKey',
    );
  };
  const saveKey = async () => {
    const sent = key.trim();
    if (sent && (await change('own', sent))) setKey((shown) => emptiedAfter(key, shown));
  };
  return (
    <>
      <Row label="Numbers key">
        <SinkTabs
          kind="view"
          surface="panel"
          ariaLabel="Numbers key"
          items={(['none', 'server', 'own'] as const).map((id) => ({
            id,
            label: NUMBERS_KEY_WORDS[id].name,
            text: NUMBERS_KEY_WORDS[id].name,
            selected: choice === id,
          }))}
          onSelect={(id) => {
            if (id !== choice) void change(id as NumbersKeyChoice | 'none');
          }}
        />
      </Row>
      {choice === 'own' ? (
        <Row label="">
          <SinkTextField
            surface="popup"
            label="Key for the numbers"
            value={key}
            onChange={setKey}
            onBlur={() => void saveKey()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
            placeholder={p.numbersKeyVersion ? '••••••••••••' : 'No key yet'}
            type="password"
            autoComplete="off"
            mono
            clearable={false}
            width={FIELD_WIDTH}
          />
        </Row>
      ) : null}
      <div
        style={{ ...small, color: 'var(--text-3)', paddingLeft: 122, paddingBottom: 6 }}
        data-sink-numbers-key-about=""
      >
        {NUMBERS_KEY_WORDS[choice].about}
        {choice === 'server' && !p.hasKey ? ' This server has no key yet.' : ''}
      </div>
      {errorFor('numbersKey') ? (
        <div style={{ fontSize: 12, color: 'var(--failed)', paddingLeft: 122 }}>
          {errorFor('numbersKey')}
        </div>
      ) : null}
    </>
  );
}

/**
 * A format's **Only models starting with** filter (PROVIDERS.md "Your own server"): beginnings separated by commas,
 * saved when the field is left. Empty offers every model of the format.
 */
function PrefixRow({
  provider: p,
  format,
  first,
  onSave,
  error,
  clearError,
}: {
  provider: ProviderView;
  format: ProviderFormat;
  first: boolean;
  onSave: (change: Partial<SaveProviderRequest>, field: string) => Promise<boolean>;
  error?: string;
  /** Typing again takes away a refusal: it was about what was sent. */
  clearError: () => void;
}) {
  const saved = p.modelPrefixes?.[format] ?? [];
  const [text, setText] = useState(saved.join(', '));
  const save = () => {
    const list = text
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    if (list.join('\n') === saved.join('\n')) return;
    void onSave({ modelPrefixes: { ...p.modelPrefixes, [format]: list } }, `prefix-${format}`);
  };
  return (
    <Row label={first ? 'Only models starting with' : ''}>
      <SinkTextField
        surface="popup"
        label={`Only ${FORMAT_LABELS[format]} models starting with`}
        value={text}
        onChange={(v) => {
          setText(v);
          clearError();
        }}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        placeholder={`${FORMAT_LABELS[format]}: every model`}
        mono
        clearable={false}
        width={FIELD_WIDTH}
        error={error}
      />
      <span style={{ ...small, color: 'var(--text-3)', whiteSpace: 'nowrap' }}>
        {FORMAT_LABELS[format]}
      </span>
    </Row>
  );
}

/** What answered and the models (PROVIDERS.md "What a provider offers", "Models"). */
function Details({
  provider: p,
  check,
  message,
  open,
  setOpen,
  byName,
  setByName,
  onManual,
  error,
}: {
  provider: ProviderView;
  check: ProviderCheck;
  /** Whether Details is open: kept by the card, so a new check doesn't close it. */
  open: boolean;
  setOpen: (open: boolean) => void;
  /** The provider's own words shown under its status, here in full. */
  message?: string;
  byName: string;
  setByName: Dispatch<SetStateAction<string>>;
  /** Saves the model names; false when the save was refused (the reason shows under the field). */
  onManual: (names: string[]) => Promise<boolean>;
  error?: string;
}) {
  const heading = {
    fontSize: 13,
    fontWeight: 600,
    color: 'var(--text-2)',
    marginTop: 10,
    marginBottom: 4,
  } as const;
  const count = `${check.models.length} ${check.models.length === 1 ? 'model' : 'models'}`;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <button
        type="button"
        data-sink-provider-details-toggle
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        style={{
          ...heading,
          border: 'none',
          background: 'transparent',
          padding: 0,
          font: 'inherit',
          fontSize: 13,
          fontWeight: 600,
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          cursor: 'pointer',
          textAlign: 'left',
        }}
      >
        <SinkIcon icon={open ? 'chevD' : 'chevR'} size={12} color="var(--text-3)" />
        Details
        <span style={{ fontWeight: 400, color: 'var(--text-3)' }}>· what answered, {count}</span>
      </button>
      {open ? (
        <div
          data-sink-provider-details
          style={{ display: 'flex', flexDirection: 'column', gap: 4, paddingLeft: 18 }}
        >
          {message ? (
            <div
              data-sink-provider-message-full
              style={{
                ...small,
                ...mono,
                whiteSpace: 'pre-wrap',
                overflowWrap: 'anywhere',
              }}
            >
              {message}
            </div>
          ) : null}
          <DetailsBody provider={p} check={check} onManual={onManual} heading={heading} />
        </div>
      ) : null}
      {p.formats.some((f) => f !== 'ollama') ? (
        <Row label="Add model">
          <SinkTextField
            surface="popup"
            label="Add model by name"
            value={byName}
            onChange={setByName}
            placeholder="A model name the list doesn't show"
            mono
            clearable={false}
            width={FIELD_WIDTH}
            error={error}
          />
          <SinkButton
            kind="secondary"
            surface="popup"
            size="S"
            label="Add model by name"
            disabled={!byName.trim()}
            onClick={() => {
              const name = byName.trim();
              // The name stays in the field when the save is refused, next to the reason (review A, finding 18).
              void onManual([...(p.manualModels ?? []), name]).then((ok) => {
                if (ok) setByName((shown) => emptiedAfter(byName, shown));
              });
            }}
          />
        </Row>
      ) : null}
    </div>
  );
}

/** Under Details: what answered, and the models it listed. */
function DetailsBody({
  provider: p,
  check,
  onManual,
  heading,
}: {
  provider: ProviderView;
  check: ProviderCheck;
  onManual: (names: string[]) => Promise<boolean>;
  heading: CSSProperties;
}) {
  return (
    <>
      <div style={heading}>What answered</div>
      {check.answers.map((a, i) => (
        <div key={i} data-sink-provider-answer={a.what} style={small}>
          <span style={{ color: 'var(--text-1)' }}>{a.what}: </span>
          <span
            style={{
              fontWeight: 600,
              color:
                a.result === 'found'
                  ? 'var(--connected)'
                  : a.result === 'not_reported'
                    ? 'var(--text-3)'
                    : 'var(--failed)',
            }}
          >
            {RESULT_TEXT[a.result]}
          </span>
          {a.detail ? (
            <span style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>. {a.detail}</span>
          ) : null}
          <div style={{ ...mono, color: 'var(--text-3)' }}>{a.address}</div>
        </div>
      ))}
      <div style={heading}>Models</div>
      {check.keptFrom ? (
        <div data-sink-provider-kept style={{ ...small, color: 'var(--text-3)' }}>
          {PROVIDER_UNREACHABLE.has(check.status)
            ? "Can't be reached"
            : "Its model list didn't come in full"}
          : its last list, from {new Date(check.keptFrom).toLocaleString()}.
        </div>
      ) : null}
      {check.models.length ? (
        <div
          className="sink-soft-edges"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
            maxHeight: 220,
            overflowY: 'auto',
          }}
        >
          {check.models.map((m) => (
            <div
              key={`${m.format}\n${m.id}`}
              data-sink-provider-model={m.id}
              style={{ ...small, minHeight: 24, display: 'flex', alignItems: 'center', gap: 8 }}
            >
              <span style={{ ...mono, color: 'var(--text-1)' }}>{m.id}</span>
              <span style={{ color: 'var(--text-3)' }}>{FORMAT_LABELS[m.format]}</span>
              {m.contextWindow ? (
                <span style={{ color: 'var(--text-3)' }}>
                  {contextText(m.contextWindow)} context
                </span>
              ) : null}
              {m.byName ? (
                <>
                  <span style={{ color: 'var(--text-3)' }}>added by name</span>
                  <SinkIconButton
                    icon="x"
                    size="S"
                    tone="quiet"
                    label={`Remove ${m.id}`}
                    onClick={() => void onManual((p.manualModels ?? []).filter((n) => n !== m.id))}
                  />
                </>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <div style={{ ...small, color: 'var(--text-3)' }}>None listed.</div>
      )}
    </>
  );
}
