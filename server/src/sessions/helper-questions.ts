// A helper's own question and the answer of the agent that asked it to work (docs/WORK/ASK-ANY-AGENT-PLAN.md, part 7).
// Only what the helper's model itself asks: an approval never comes here (`ApprovalRequest.agentQuestions`).
import type {
  ApprovalFormAnswer,
  ApprovalFormField,
  ApprovalRequest,
  ResolveApprovalRequest,
} from '@sink/shared';
import { StoreError } from '../store.js';

const names = (field: ApprovalFormField) => (field.options ?? []).map((o) => `"${o.label}"`);

/** The questions as the asking agent reads them. */
export function questionWords(fields: readonly ApprovalFormField[]): string {
  return fields
    .map((field, i) => {
      const options = (field.options ?? []).map(
        (o) => `   - ${o.label}${o.description ? `: ${o.description}` : ''}`,
      );
      const how =
        field.kind === 'multi' ? ' (one or more)' : field.allowOther ? ' (or your own words)' : '';
      return [`${i + 1}. ${field.label}${options.length ? how : ''}`, ...options].join('\n');
    })
    .join('\n');
}

/** One answer in words: an option by its name, several with commas between them, or the agent's own words. */
function toField(field: ApprovalFormField, words: string): ApprovalFormAnswer {
  const text = words.trim();
  const byName = (name: string) =>
    field.options?.find((o) => o.label.toLowerCase() === name.trim().toLowerCase())?.id;
  const one = byName(text);
  if (one) return { selected: [one] };
  if (field.kind === 'multi') {
    const several = text.split(/[,\n]/).map(byName);
    if (several.every((id): id is string => Boolean(id)))
      return { selected: [...new Set(several)] };
  }
  if (!text || (field.options?.length && !field.allowOther))
    throw new StoreError(
      `"${field.label}" needs ${field.options?.length ? `one of: ${names(field).join(', ')}` : 'an answer'}.`,
      400,
    );
  return { text };
}

/** What the owner's own answer on the card would send. */
export function answerOf(
  request: ApprovalRequest,
  answers: readonly string[],
): ResolveApprovalRequest {
  const fields = request.agentQuestions ?? [];
  if (answers.length !== fields.length)
    throw new StoreError(
      `It asks ${fields.length === 1 ? '1 question' : `${fields.length} questions`}: give as many answers, in that order.`,
      400,
    );
  const given = fields.map((field, i) => toField(field, answers[i]));
  const form = request.options.find((o) => o.submitsForm);
  if (form)
    return {
      optionId: form.id,
      formAnswers: Object.fromEntries(fields.map((field, i) => [field.id, given[i]])),
    };
  const [only] = given;
  if (only.selected) return { optionId: only.selected[0] };
  const typed = request.options.find((o) => o.submitsInput);
  if (!typed) throw new StoreError('This question can only be answered by the owner.', 400);
  return { optionId: typed.id, inputValue: only.text };
}
