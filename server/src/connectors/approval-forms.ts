import type {
  ApprovalFormAnswer,
  ApprovalFormAnswers,
  ApprovalFormField,
  ApprovalFormOption,
} from '@sink/shared';

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

// ---------------------------------------------------------------------------
// Claude Code AskUserQuestion
// ---------------------------------------------------------------------------

export interface ClaudeQuestion {
  question: string;
  header?: string;
  multiSelect: boolean;
  options: Array<{ label: string; description?: string; preview?: string }>;
}

export function parseClaudeQuestions(input: Json): ClaudeQuestion[] {
  const raw = Array.isArray(input.questions) ? input.questions : [];
  return raw
    .filter(isObject)
    .map((q) => ({
      question: str(q.question) ?? '',
      header: str(q.header),
      multiSelect: q.multiSelect === true,
      options: (Array.isArray(q.options) ? q.options : [])
        .filter(isObject)
        .map((o) => ({
          label: str(o.label) ?? '',
          description: str(o.description),
          preview: str(o.preview),
        }))
        .filter((o) => Boolean(o.label)),
    }))
    .filter((q) => Boolean(q.question));
}

/** One field for each question, with exactly the question's own choices. */
export function buildClaudeQuestionForm(questions: ClaudeQuestion[]): ApprovalFormField[] {
  return questions.map((q, i) => ({
    id: `q${i}`,
    label: q.question,
    header: q.header,
    kind: q.multiSelect ? 'multi' : 'single',
    options: q.options.map((o, j) => ({
      id: `o${j}`,
      label: o.label,
      description: o.description,
      preview: o.preview,
    })),
    // Claude Code's questions always also take the user's own words.
    allowOther: true,
  }));
}

/** Claude Code's answer format: question text → answer, several choices separated by commas. */
export function claudeAnswersFromForm(
  questions: ClaudeQuestion[],
  answers: ApprovalFormAnswers,
): Record<string, string> {
  const out: Record<string, string> = {};
  questions.forEach((q, i) => {
    const answer = answers[`q${i}`];
    if (!answer) return;
    const parts = (answer.selected ?? [])
      .map((id) => q.options[Number(id.slice(1))]?.label)
      .filter((label): label is string => Boolean(label));
    if (answer.text?.trim()) parts.push(answer.text.trim());
    if (parts.length > 0) out[q.question] = parts.join(', ');
  });
  return out;
}

// ---------------------------------------------------------------------------
// Codex requestUserInput
// ---------------------------------------------------------------------------

export interface CodexFormQuestion {
  id: string;
  header: string;
  question: string;
  isOther: boolean;
  isSecret: boolean;
  options: Array<{ label: string; description: string }> | null;
}

export function buildCodexQuestionForm(questions: CodexFormQuestion[]): ApprovalFormField[] {
  return questions.map((q) => {
    const options = (q.options ?? []).map((o, j) => ({
      id: `o${j}`,
      label: o.label,
      description: o.description || undefined,
    }));
    return {
      id: q.id,
      label: q.question,
      header: q.header || undefined,
      kind: options.length > 0 ? 'single' : 'text',
      ...(options.length > 0 ? { options, allowOther: q.isOther } : {}),
      ...(q.isSecret ? { secret: true } : {}),
    } satisfies ApprovalFormField;
  });
}

export function codexAnswersFromForm(
  questions: CodexFormQuestion[],
  answers: ApprovalFormAnswers,
): Record<string, { answers: string[] }> {
  const out: Record<string, { answers: string[] }> = {};
  for (const q of questions) {
    const answer = answers[q.id];
    const values = (answer?.selected ?? [])
      .map((id) => q.options?.[Number(id.slice(1))]?.label)
      .filter((label): label is string => Boolean(label));
    if (answer?.text) values.push(answer.text);
    out[q.id] = { answers: values };
  }
  return out;
}

// ---------------------------------------------------------------------------
// MCP elicitation (a flat object of simple fields)
// ---------------------------------------------------------------------------

interface McpOption {
  value: string;
  label: string;
}

function mcpChoices(schema: Json): McpOption[] | null {
  const list = Array.isArray(schema.oneOf)
    ? schema.oneOf
    : Array.isArray(schema.anyOf)
      ? schema.anyOf
      : null;
  if (list) {
    const options = list
      .filter(isObject)
      .map((o) => ({ value: o.const, label: str(o.title) ?? str(o.const) ?? '' }));
    if (options.length === 0 || options.length !== list.length) return null;
    if (options.some((o) => typeof o.value !== 'string')) return null;
    return options as McpOption[];
  }
  if (Array.isArray(schema.enum)) {
    if (schema.enum.some((v) => typeof v !== 'string')) return null;
    const names = Array.isArray(schema.enumNames) ? schema.enumNames : [];
    return (schema.enum as string[]).map((value, i) => ({ value, label: str(names[i]) ?? value }));
  }
  return null;
}

function mcpField(id: string, schema: Json, required: boolean): ApprovalFormField | null {
  const base = {
    id,
    label: str(schema.title) ?? id,
    description: str(schema.description),
    required,
  };
  const toOptions = (choices: McpOption[]): ApprovalFormOption[] =>
    choices.map((c, i) => ({ id: `o${i}`, label: c.label }));
  const defaultSelected = (
    choices: McpOption[],
    values: unknown[],
  ): ApprovalFormAnswer | undefined => {
    const selected = values
      .map((v) => choices.findIndex((c) => c.value === v))
      .filter((i) => i >= 0)
      .map((i) => `o${i}`);
    return selected.length > 0 ? { selected } : undefined;
  };

  switch (schema.type) {
    case 'string': {
      if (schema.enum !== undefined || schema.oneOf !== undefined || schema.anyOf !== undefined) {
        const choices = mcpChoices(schema);
        if (!choices) return null;
        return {
          ...base,
          kind: 'single',
          options: toOptions(choices),
          defaultAnswer: defaultSelected(choices, [schema.default]),
        };
      }
      return {
        ...base,
        kind: 'text',
        secret: schema.format === 'password' || schema.writeOnly === true || undefined,
        minLength: num(schema.minLength),
        maxLength: num(schema.maxLength),
        defaultAnswer: typeof schema.default === 'string' ? { text: schema.default } : undefined,
      };
    }
    case 'number':
    case 'integer':
      return {
        ...base,
        kind: schema.type,
        minimum: num(schema.minimum),
        maximum: num(schema.maximum),
        defaultAnswer:
          num(schema.default) !== undefined ? { text: String(schema.default) } : undefined,
      };
    case 'boolean':
      return {
        ...base,
        kind: 'boolean',
        defaultAnswer:
          typeof schema.default === 'boolean' ? { checked: schema.default } : undefined,
      };
    case 'array': {
      const choices = isObject(schema.items) ? mcpChoices(schema.items) : null;
      if (!choices) return null;
      return {
        ...base,
        kind: 'multi',
        options: toOptions(choices),
        minItems: num(schema.minItems),
        maxItems: num(schema.maxItems),
        defaultAnswer: defaultSelected(
          choices,
          Array.isArray(schema.default) ? schema.default : [],
        ),
      };
    }
    default:
      return null;
  }
}

/** The form an MCP server asks for, or null when it asks for something a form can't show. */
export function buildMcpElicitationForm(requestedSchema: unknown): ApprovalFormField[] | null {
  if (!isObject(requestedSchema)) return null;
  if (requestedSchema.type !== undefined && requestedSchema.type !== 'object') return null;
  const properties = requestedSchema.properties;
  if (properties === undefined) return [];
  if (!isObject(properties)) return null;
  const required = new Set(Array.isArray(requestedSchema.required) ? requestedSchema.required : []);
  const fields: ApprovalFormField[] = [];
  for (const [id, schema] of Object.entries(properties)) {
    const field = isObject(schema) ? mcpField(id, schema, required.has(id)) : null;
    if (!field) return null;
    fields.push(field);
  }
  return fields;
}

/** The answers in the types the MCP server asked for; fields left empty are left out. */
export function mcpContentFromForm(requestedSchema: unknown, answers: ApprovalFormAnswers): Json {
  const properties =
    isObject(requestedSchema) && isObject(requestedSchema.properties)
      ? requestedSchema.properties
      : {};
  const out: Json = {};
  for (const [id, schema] of Object.entries(properties)) {
    const answer = answers[id];
    if (!answer || !isObject(schema)) continue;
    if (schema.type === 'boolean') {
      if (typeof answer.checked === 'boolean') out[id] = answer.checked;
    } else if (schema.type === 'number' || schema.type === 'integer') {
      if (answer.text?.trim()) out[id] = Number(answer.text.trim());
    } else if (schema.type === 'array') {
      const choices = isObject(schema.items) ? (mcpChoices(schema.items) ?? []) : [];
      if (answer.selected?.length) {
        out[id] = answer.selected.map((o) => choices[Number(o.slice(1))]?.value);
      }
    } else if (schema.type === 'string') {
      const choices = mcpChoices(schema);
      if (choices) {
        const chosen = answer.selected?.[0];
        if (chosen) out[id] = choices[Number(chosen.slice(1))]?.value;
      } else if (answer.text) {
        out[id] = answer.text;
      }
    }
  }
  return out;
}
