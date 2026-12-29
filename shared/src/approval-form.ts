/** A harness's own questions, asked together on one approval card. */
export interface ApprovalFormOption {
  id: string;
  label: string;
  description?: string;
  /** Shown while the option is chosen (Claude Code question previews). */
  preview?: string;
}

export interface ApprovalFormField {
  id: string;
  label: string;
  header?: string;
  description?: string;
  kind: 'single' | 'multi' | 'text' | 'number' | 'integer' | 'boolean';
  options?: ApprovalFormOption[];
  /** The harness also takes the user's own words instead of an option. */
  allowOther?: boolean;
  /** Typed hidden, and never sent to other browser tabs or stored. */
  secret?: boolean;
  required?: boolean;
  defaultAnswer?: ApprovalFormAnswer;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
}

export interface ApprovalFormAnswer {
  /** Ids of the chosen options. */
  selected?: string[];
  text?: string;
  checked?: boolean;
}

export type ApprovalFormAnswers = Record<string, ApprovalFormAnswer>;

export function isFormFieldAnswered(
  field: ApprovalFormField,
  answer: ApprovalFormAnswer | undefined,
): boolean {
  if (!answer) return false;
  if (field.kind === 'boolean') return typeof answer.checked === 'boolean';
  if (field.kind === 'single' || field.kind === 'multi') {
    if ((answer.selected?.length ?? 0) > 0) return true;
    return Boolean(field.allowOther && answer.text?.trim());
  }
  return Boolean(answer.text && answer.text.length > 0);
}

/** Why the answers can't be sent, or null when they can. Nothing is ever filled in for the user. */
export function findFormProblem(fields: ApprovalFormField[], answers: unknown): string | null {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
    return 'The answers are missing.';
  }
  const given = answers as Record<string, unknown>;
  const byId = new Map(fields.map((f) => [f.id, f]));
  for (const key of Object.keys(given)) {
    if (!byId.has(key)) return 'An answer belongs to no question.';
  }

  for (const field of fields) {
    const raw = given[field.id];
    if (raw !== undefined && (!raw || typeof raw !== 'object' || Array.isArray(raw))) {
      return `${field.label}: the answer can't be read.`;
    }
    const answer = raw as ApprovalFormAnswer | undefined;
    if (
      answer &&
      ((answer.text !== undefined && typeof answer.text !== 'string') ||
        (answer.checked !== undefined && typeof answer.checked !== 'boolean') ||
        (answer.selected !== undefined &&
          (!Array.isArray(answer.selected) || answer.selected.some((s) => typeof s !== 'string'))))
    ) {
      return `${field.label}: the answer can't be read.`;
    }
    if (!isFormFieldAnswered(field, answer)) {
      if (field.required) return `${field.label}: an answer is needed.`;
      continue;
    }
    const selected = answer!.selected ?? [];
    const text = answer!.text ?? '';
    if (field.kind === 'single' || field.kind === 'multi') {
      const known = new Set((field.options ?? []).map((o) => o.id));
      if (selected.some((id) => !known.has(id)) || new Set(selected).size !== selected.length) {
        return `${field.label}: the chosen option isn't one of the options.`;
      }
      if (text.trim() && !field.allowOther) return `${field.label}: choose one of the options.`;
      const count = selected.length + (text.trim() ? 1 : 0);
      if (field.kind === 'single' && count > 1) return `${field.label}: choose one answer.`;
      if (field.minItems !== undefined && count < field.minItems) {
        return `${field.label}: choose at least ${field.minItems}.`;
      }
      if (field.maxItems !== undefined && count > field.maxItems) {
        return `${field.label}: choose at most ${field.maxItems}.`;
      }
    } else if (field.kind === 'number' || field.kind === 'integer') {
      const value = Number(text.trim());
      if (!text.trim() || !Number.isFinite(value)) return `${field.label}: enter a number.`;
      if (field.kind === 'integer' && !Number.isInteger(value)) {
        return `${field.label}: enter a whole number.`;
      }
      if (field.minimum !== undefined && value < field.minimum) {
        return `${field.label}: at least ${field.minimum}.`;
      }
      if (field.maximum !== undefined && value > field.maximum) {
        return `${field.label}: at most ${field.maximum}.`;
      }
    } else if (field.kind === 'text') {
      if (field.minLength !== undefined && text.length < field.minLength) {
        return `${field.label}: at least ${field.minLength} characters.`;
      }
      if (field.maxLength !== undefined && text.length > field.maxLength) {
        return `${field.label}: at most ${field.maxLength} characters.`;
      }
    }
  }
  if (fields.length > 0 && !fields.some((f) => isFormFieldAnswered(f, given[f.id] as never))) {
    return 'Answer at least one question.';
  }
  return null;
}
