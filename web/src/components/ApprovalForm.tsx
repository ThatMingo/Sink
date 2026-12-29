import {
  type ApprovalFormAnswer,
  type ApprovalFormAnswers,
  type ApprovalFormField,
} from '@sink/shared';
import { SinkCheckbox, SinkTextField } from './primitives';

/** What the harness itself offers as defaults; nothing else is filled in. */
export function initialFormAnswers(fields: ApprovalFormField[]): ApprovalFormAnswers {
  const answers: ApprovalFormAnswers = {};
  for (const field of fields) {
    if (field.defaultAnswer) answers[field.id] = field.defaultAnswer;
  }
  return answers;
}

export function toggleFormOption(
  field: ApprovalFormField,
  answer: ApprovalFormAnswer | undefined,
  optionId: string,
): ApprovalFormAnswer {
  const selected = answer?.selected ?? [];
  const isOn = selected.includes(optionId);
  if (field.kind === 'single') {
    // One answer only: choosing an option takes the place of typed words.
    return { selected: isOn ? [] : [optionId] };
  }
  return {
    ...answer,
    selected: isOn ? selected.filter((id) => id !== optionId) : [...selected, optionId],
  };
}

export function typeFormText(
  field: ApprovalFormField,
  answer: ApprovalFormAnswer | undefined,
  text: string,
): ApprovalFormAnswer {
  if (field.kind === 'single' && text.trim()) return { text, selected: [] };
  return { ...answer, text };
}

export interface ApprovalFormProps {
  fields: ApprovalFormField[];
  answers: ApprovalFormAnswers;
  disabled?: boolean;
  onChange: (answers: ApprovalFormAnswers) => void;
}

/** A harness's own questions, each with its own answer. */
export function ApprovalForm({ fields, answers, disabled, onChange }: ApprovalFormProps) {
  const set = (id: string, answer: ApprovalFormAnswer) => onChange({ ...answers, [id]: answer });

  return (
    <div
      className="sink-soft-edges"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        maxHeight: '50vh',
        overflowY: 'auto',
      }}
    >
      {fields.map((field) => {
        const answer = answers[field.id];
        const isChoice = field.kind === 'single' || field.kind === 'multi';
        return (
          <div
            key={field.id}
            role="group"
            aria-label={field.label}
            style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
          >
            {field.header ? (
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-3)' }}>
                {field.header}
              </span>
            ) : null}
            <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-1)' }}>
              {field.label}
              {field.required ? <span style={{ color: 'var(--text-3)' }}> (needed)</span> : null}
            </span>
            {field.description ? (
              <span style={{ fontSize: 13, color: 'var(--text-3)' }}>{field.description}</span>
            ) : null}

            {isChoice
              ? (field.options ?? []).map((opt) => {
                  const checked = answer?.selected?.includes(opt.id) ?? false;
                  const toggle = () => set(field.id, toggleFormOption(field, answer, opt.id));
                  return (
                    <div key={opt.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                        <SinkCheckbox
                          checked={checked}
                          disabled={disabled}
                          label={opt.label}
                          onChange={toggle}
                          style={{ flexShrink: 0, marginTop: 2 }}
                        />
                        <button
                          type="button"
                          tabIndex={-1}
                          disabled={disabled}
                          onClick={toggle}
                          style={{
                            border: 'none',
                            background: 'transparent',
                            padding: 0,
                            textAlign: 'left',
                            color: 'var(--text-1)',
                            fontSize: 14,
                            lineHeight: 1.4,
                          }}
                        >
                          {opt.label}
                          {opt.description ? (
                            <span style={{ color: 'var(--text-3)' }}> — {opt.description}</span>
                          ) : null}
                        </button>
                      </div>
                      {checked && opt.preview ? (
                        <div
                          style={{
                            fontFamily: 'var(--font-mono)',
                            fontSize: 12,
                            lineHeight: 1.55,
                            padding: '8px 12px',
                            background: 'var(--on-tint-code)',
                            borderRadius: 'var(--radius-12)',
                            color: 'var(--text-2)',
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-word',
                            maxHeight: 180,
                            overflowY: 'auto',
                          }}
                        >
                          {opt.preview}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              : null}

            {field.kind === 'boolean'
              ? [true, false].map((value) => (
                  <div
                    key={String(value)}
                    style={{ display: 'flex', alignItems: 'center', gap: 10 }}
                  >
                    <SinkCheckbox
                      checked={answer?.checked === value}
                      disabled={disabled}
                      label={value ? 'Yes' : 'No'}
                      onChange={(on) => set(field.id, on ? { checked: value } : {})}
                    />
                    <span style={{ fontSize: 14, color: 'var(--text-1)' }}>
                      {value ? 'Yes' : 'No'}
                    </span>
                  </div>
                ))
              : null}

            {field.kind === 'text' ||
            field.kind === 'number' ||
            field.kind === 'integer' ||
            field.allowOther ? (
              <SinkTextField
                surface="popup"
                type={field.secret ? 'password' : 'text'}
                autoComplete="off"
                value={answer?.text ?? ''}
                onChange={(text) => set(field.id, typeFormText(field, answer, text))}
                placeholder={
                  field.secret
                    ? 'Enter secret value…'
                    : field.allowOther
                      ? 'Or type your own answer…'
                      : field.kind === 'text'
                        ? 'Type your answer…'
                        : 'Enter a number…'
                }
                label={field.label}
                disabled={disabled}
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
