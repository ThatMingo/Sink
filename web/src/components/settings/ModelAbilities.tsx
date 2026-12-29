// Settings → Models: what a model can do (PROVIDERS.md "What a model can do"; local-model recovery, plan PR 2). The
// user says whether the model thinks, which thinking levels it takes and whether it reads pictures. Each starts at Not
// set: what the provider's own model list reports is used then, and shown with its name.
import {
  type HarnessId,
  THINKING_LEVELS,
  type ModelAbilities as Abilities,
  type ThinkingLevel,
} from '@sink/shared';
import { shownHarnessIds } from '../../lib/shown-harnesses';
import { useSink } from '../../state/store';
import { SinkCheckbox } from '../primitives';
import '../../styles/model-limits-table.css';

/** A change to a model's abilities: a field set to null is unset again. */
export type ModelAbilitiesPatch = {
  thinks?: boolean | null;
  thinkingLevels?: ThinkingLevel[] | null;
  seesImages?: boolean | null;
};

const reportStyle = { fontSize: 11, color: 'var(--text-3)' } as const;

/** The switches' names, which are also the table's column headings (ModelLimitsTable). */
export const ABILITY_COLUMNS = ['Thinks', 'Sees images'] as const;

const CHOICES: ReadonlyArray<{ value: boolean | undefined; label: string }> = [
  { value: undefined, label: 'Not set' },
  { value: true, label: 'Yes' },
  { value: false, label: 'No' },
];

function ThreeWay({
  name,
  model,
  value,
  reported,
  provider,
  onChange,
}: {
  name: (typeof ABILITY_COLUMNS)[number];
  model: string;
  value: boolean | undefined;
  reported: boolean | undefined;
  provider: string;
  onChange: (value: boolean | null) => void;
}) {
  return (
    <div className="sink-model-ability">
      <span
        className="sink-model-ability-name"
        style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-3)' }}
      >
        {name}
      </span>
      <div
        role="radiogroup"
        aria-label={`${model} ${name}`}
        style={{
          display: 'inline-flex',
          gap: 2,
          padding: 2,
          borderRadius: 'var(--radius-8)',
          background: 'var(--surface-2)',
        }}
      >
        {CHOICES.map((c) => {
          const on = c.value === value;
          return (
            <button
              key={c.label}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => {
                if (!on) onChange(c.value ?? null);
              }}
              style={{
                height: 22,
                padding: '0 8px',
                border: 'none',
                borderRadius: 'var(--radius-6)',
                background: on ? 'var(--surface-5)' : 'transparent',
                color: on ? 'var(--text-1)' : 'var(--text-3)',
                fontFamily: 'var(--font-sans)',
                fontSize: 11,
                fontWeight: 600,
                cursor: on ? 'default' : 'pointer',
              }}
            >
              {c.label}
            </button>
          );
        })}
      </div>
      {value === undefined && reported !== undefined ? (
        <span
          data-sink-reported={name}
          className="sink-model-ability-report"
          title={`${reported ? 'Yes' : 'No'}, reported by ${provider}`}
          style={reportStyle}
        >
          {reported ? 'Yes' : 'No'}, reported by {provider}
        </span>
      ) : null}
    </div>
  );
}

/**
 * What a harness can't send of the ticked levels, said where they are ticked: Claude Code has no Off (with its thinking
 * switched off it only leaves the setting out, and the model thinks anyway), dsh needs a level besides Off, and
 * Google's own format takes Minimal to XHigh, so Max isn't sent there, nor Off by dsh (GPT review of the recovery,
 * findings 3 and 8). Only Pi and dsh use that format; a harness that isn't installed isn't named.
 */
function levelsNote(shown: readonly HarnessId[]): string | null {
  const limits = [
    ...(shown.includes('claude') ? ['Claude Code has no Off'] : []),
    ...(shown.includes('dsh') ? ['dsh needs a level besides Off'] : []),
    ...(shown.includes('dsh')
      ? ["a provider on Google's format gets no Max (and no Off in dsh)"]
      : shown.includes('pi')
        ? ["a provider on Google's format gets no Max"]
        : []),
  ];
  return limits.length ? `Not every level is always sent: ${limits.join('; ')}.` : null;
}

/**
 * One model's abilities: the switches are cells of the model's row in the table (under it where the table is narrow,
 * model-limits-table.css), and the levels, while it thinks, are a line of their own below.
 */
export function ModelAbilities({
  model,
  typed,
  reported = {},
  provider,
  onChange,
}: {
  model: string;
  typed: Abilities;
  /** What the provider's list says, used where the user set nothing. */
  reported?: Abilities;
  provider: string;
  onChange: (patch: ModelAbilitiesPatch) => void;
}) {
  const { settings, harnesses } = useSink();
  const note = levelsNote(shownHarnessIds(settings.harnesses.added, harnesses));
  const levels = typed.thinkingLevels ?? reported.thinkingLevels ?? [];
  const toggle = (id: ThinkingLevel, on: boolean) => {
    const next = THINKING_LEVELS.map((l) => l.id).filter((l) =>
      l === id ? on : levels.includes(l),
    );
    onChange({ thinkingLevels: next.length ? next : null });
  };
  return (
    <>
      <div data-sink-model-abilities={model} className="sink-model-abilities">
        <ThreeWay
          name="Thinks"
          model={model}
          value={typed.thinks}
          reported={reported.thinks}
          provider={provider}
          onChange={(v) => onChange({ thinks: v })}
        />
        <ThreeWay
          name="Sees images"
          model={model}
          value={typed.seesImages}
          reported={reported.seesImages}
          provider={provider}
          onChange={(v) => onChange({ seesImages: v })}
        />
      </div>
      {(typed.thinks ?? reported.thinks) ? (
        <div role="group" aria-label={`${model} Levels`} className="sink-model-levels">
          <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-3)' }}>Levels</span>
          {THINKING_LEVELS.map((l) => {
            const on = levels.includes(l.id);
            return (
              <span key={l.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <SinkCheckbox
                  label={`${model} ${l.label}`}
                  checked={on}
                  onChange={(next) => toggle(l.id, next)}
                />
                <span
                  onClick={() => toggle(l.id, !on)}
                  style={{ fontSize: 11, color: 'var(--text-2)', cursor: 'pointer' }}
                >
                  {l.label}
                </span>
              </span>
            );
          })}
          {!typed.thinkingLevels && reported.thinkingLevels ? (
            <span data-sink-reported="Levels" style={reportStyle}>
              Reported by {provider}
            </span>
          ) : null}
          {note ? (
            <span data-sink-levels-note style={{ fontSize: 11, color: 'var(--text-3)' }}>
              {note}
            </span>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
