// Claude Code's permission questions (canUseTool) as Sink's approval cards, and the answer back.
import type { ApprovalKind, ApprovalOption, ApprovalResolution, FileDiff } from '@sink/shared';
import {
  buildClaudeQuestionForm,
  claudeAnswersFromForm,
  parseClaudeQuestions,
} from '../approval-forms.js';
import { askCardTitle } from '../ask-others.js';
import type { ConnectorApprovalRequest } from '../types.js';
import type {
  ClaudeCanUseToolContext,
  ClaudePermissionResult,
  ClaudePermissionUpdate,
} from './sdk-types.js';
import { buildFileDiffsFromToolInput, toDisplayPath } from './diffs.js';

// ============================================================================
// Approvals (canUseTool -> ConnectorApprovalRequest -> PermissionResult)
// ============================================================================

/** How long Claude Code keeps a permission: where it saves it says so. */
type Lifetime = 'session' | 'project' | 'everywhere';

function lifetimeOf(update: ClaudePermissionUpdate): Lifetime {
  if (update.destination === 'userSettings') return 'everywhere';
  // localSettings is the project's own .claude/settings.local.json: every later chat there has it too.
  if (update.destination === 'localSettings' || update.destination === 'projectSettings') {
    return 'project';
  }
  return 'session';
}

/** One line for each thing a suggestion lets Claude Code do, as Claude Code writes it. */
function whatItAllows(update: ClaudePermissionUpdate): string[] {
  if (update.type === 'setMode') {
    return [update.mode === 'acceptEdits' ? 'All file edits' : `Permission mode ${update.mode}`];
  }
  if (update.type === 'addDirectories') {
    return (update.directories ?? []).map((dir) => `Folder ${dir}`);
  }
  return (update.rules ?? []).map((rule) => {
    if (!rule.ruleContent) return `Every use of ${rule.toolName}`;
    return rule.toolName === 'Bash' ? rule.ruleContent : `${rule.toolName}(${rule.ruleContent})`;
  });
}

/** Only a suggestion that gives a permission may stand behind a button that says "allow". */
function givesPermission(update: ClaudePermissionUpdate): boolean {
  if (update.type === 'setMode' || update.type === 'addDirectories') return true;
  return (
    (update.type === 'addRules' || update.type === 'replaceRules') &&
    (update.behavior ?? 'allow') === 'allow'
  );
}

function rememberLabel(lifetime: Lifetime, updates: ClaudePermissionUpdate[]): string {
  if (lifetime === 'project') return 'Always allow in this project';
  if (lifetime === 'everywhere') return 'Always allow in all projects';
  const mode = updates.find((u) => u.type === 'setMode')?.mode;
  if (mode === 'acceptEdits') return 'Allow all edits for this session';
  return mode ? `Switch to ${mode} for this session` : 'Allow for this session';
}

/**
 * Claude Code suggests one permission for each part of a command. All that last equally long are one button, as in Claude
 * Code itself: one part alone would leave it asking about the others. Different lifetimes stay apart, so that every
 * button says truly how long it counts, and remembering one command never turns on "all edits" along with it.
 */
function rememberOptions(suggestions: ClaudePermissionUpdate[]): ApprovalOption[] {
  const given = suggestions.filter(givesPermission);
  return (['session', 'project', 'everywhere'] as const).flatMap((lifetime) => {
    const updates = given.filter((u) => lifetimeOf(u) === lifetime);
    if (updates.length === 0) return [];
    return [
      {
        id: `allow_${lifetime}`,
        label: rememberLabel(lifetime, updates),
        remembers: [...new Set(updates.flatMap(whatItAllows))],
        style: 'tinted' as const,
        role: lifetime === 'session' ? ('allow_session' as const) : ('allow_always' as const),
        payload: { kind: 'allow_with_permissions', updatedPermissions: updates },
      },
    ];
  });
}

export async function buildClaudeApprovalRequest(params: {
  approvalId: string;
  toolName: string;
  input: Record<string, unknown>;
  context: ClaudeCanUseToolContext;
  projectPath: string;
}): Promise<ConnectorApprovalRequest> {
  const { approvalId, toolName, input, context, projectPath } = params;

  // Special case: AskUserQuestion (interactive question with options, NOT binary Approve/Deny)
  if (toolName === 'AskUserQuestion') {
    const questions = parseClaudeQuestions(input);
    const only = questions.length === 1 && !questions[0].multiSelect ? questions[0] : null;
    const dismiss: ApprovalOption = {
      id: 'deny',
      label: 'Dismiss',
      style: 'destructive',
      role: 'deny',
    };
    const form = buildClaudeQuestionForm(questions);
    const common = {
      id: approvalId,
      kind: 'user_input' as const,
      toolName,
      toolCallId: context.toolUseID,
      isFreeformQuestion: true,
      raw: {
        toolName,
        input,
        context: { decisionReason: context.decisionReason, blockedPath: context.blockedPath },
      },
    };

    // One question with one answer: its choices are the buttons.
    if (only && only.options.every((o) => !o.preview)) {
      const options = form[0].options!.map((o, idx) => ({ ...o, id: `answer_${idx}` }));
      return {
        ...common,
        agentQuestions: [{ ...form[0], options }],
        title: only.header ? `${only.header}: ${only.question}` : only.question,
        options: [
          ...only.options.map((opt, idx): ApprovalOption => ({
            id: `answer_${idx}`,
            label: opt.label,
            description: opt.description,
            style: idx === 0 ? 'harness' : 'tinted',
            role: 'custom',
            // No approve/deny keyboard shortcut on freeform questions!
            payload: { kind: 'ask_user_answer', question: only.question, value: opt.label },
          })),
          {
            id: 'answer_custom',
            label: 'Send typed answer',
            style: 'secondary',
            role: 'custom',
            submitsInput: true,
            payload: { kind: 'ask_user_custom', question: only.question },
          },
          dismiss,
        ],
        inputSpec: { kind: 'text', placeholder: 'Type your answer…', title: only.header },
      };
    }

    // SINK-25: Every question keeps its own choices and its own answer.
    return {
      ...common,
      title: 'Claude Code is asking',
      form,
      agentQuestions: form,
      options: [
        {
          id: 'submit_form',
          label: 'Send answers',
          style: 'harness',
          role: 'custom',
          submitsForm: true,
        },
        dismiss,
      ],
      inputSpec: null,
    };
  }

  // Standard tool / command / file_change approvals
  let kind: ApprovalKind = 'tool_use';
  const [, server = '', mcpTool = ''] = toolName.split('__');
  let title = askCardTitle(server, mcpTool, input) ?? (context.title || `Allow ${toolName}`);
  let command: string | null = null;
  let cwd: string | null = null;
  let diffs: FileDiff[] | null = null;
  // NEVER synthesize agentReason! Only set when the agent itself provided a description field.
  let agentReason: string | null = null;

  if (toolName === 'Bash') {
    kind = 'command';
    command = typeof input.command === 'string' ? input.command : null;
    cwd = projectPath;
    title = 'Run command';
    if (typeof input.description === 'string' && input.description.trim()) {
      agentReason = input.description.trim();
    }
  } else if (
    toolName === 'Edit' ||
    toolName === 'Write' ||
    toolName === 'MultiEdit' ||
    toolName === 'NotebookEdit'
  ) {
    kind = 'file_change';
    const rawPath =
      (typeof input.file_path === 'string' && input.file_path) ||
      (typeof input.path === 'string' && input.path) ||
      (typeof input.notebook_path === 'string' && input.notebook_path) ||
      '';
    const displayPath = rawPath ? toDisplayPath(rawPath, projectPath) : '';
    title = displayPath ? `${toolName} ${displayPath}` : `${toolName} file`;
    diffs = await buildFileDiffsFromToolInput(toolName, input, projectPath, true);
  } else if (toolName === 'ExitPlanMode' || toolName === 'EnterPlanMode') {
    kind = 'permissions';
    title = toolName === 'ExitPlanMode' ? 'Approve plan & exit plan mode' : 'Enter plan mode';
  } else {
    if (typeof input.description === 'string' && input.description.trim()) {
      agentReason = input.description.trim();
    }
  }

  // None for a call that Auto couldn't check: Claude Code takes an allow for that call only.
  const remember = context.autoModeUnchecked ? [] : rememberOptions(context.suggestions ?? []);
  const options: ApprovalOption[] = [
    {
      id: 'allow',
      label: remember.length > 0 ? 'Approve once' : 'Approve',
      style: 'harness',
      role: 'approve',
      shortcut: 'approve',
      payload: { kind: 'allow' },
    },
    ...remember,
  ];

  options.push({
    id: 'deny',
    label: 'Deny',
    style: 'destructive',
    role: 'deny',
    shortcut: 'deny',
    payload: { kind: 'deny' },
  });

  const detailParts: string[] = [];
  if (context.decisionReason) {
    detailParts.push(context.decisionReason);
  }
  if (context.description && context.description !== agentReason) {
    detailParts.push(context.description);
  }

  return {
    id: approvalId,
    kind,
    title,
    agentReason,
    command,
    cwd,
    toolName,
    toolInput: input,
    toolCallId: context.toolUseID,
    diffs,
    detail: detailParts.length > 0 ? detailParts.join('\n') : null,
    blockedWarning: context.blockedPath
      ? `Path outside allowed scope: ${context.blockedPath}`
      : null,
    options,
    isFreeformQuestion: false,
    raw: {
      toolName,
      input,
      suggestions: context.suggestions ?? [],
      blockedPath: context.blockedPath,
      decisionReason: context.decisionReason,
    },
  };
}

export function resolveClaudeApprovalToPermissionResult(
  request: ConnectorApprovalRequest,
  input: Record<string, unknown>,
  resolution: ApprovalResolution,
  toolUseID?: string,
): ClaudePermissionResult {
  // SINK-05: Always deny when cancelled, regardless of options list.
  if (resolution.cancelled) {
    return {
      behavior: 'deny',
      message: 'Tool approval cancelled.',
      interrupt: true,
      toolUseID,
    };
  }

  const chosen = request.options.find((o) => o.id === resolution.optionId);
  if (!chosen || chosen.id === 'deny' || chosen.role === 'deny') {
    return {
      behavior: 'deny',
      message: resolution.inputValue?.trim() || 'User denied tool execution.',
      toolUseID,
    };
  }

  const payload = chosen.payload as Record<string, unknown> | undefined;

  if (request.toolName === 'AskUserQuestion') {
    let answers: Record<string, string> = {};
    if (chosen.submitsForm) {
      answers = claudeAnswersFromForm(parseClaudeQuestions(input), resolution.formAnswers ?? {});
    } else if (typeof payload?.question === 'string') {
      if (payload.kind === 'ask_user_answer' && typeof payload.value === 'string') {
        answers[payload.question] = payload.value;
      } else if (payload.kind === 'ask_user_custom' && resolution.inputValue?.trim()) {
        answers[payload.question] = resolution.inputValue.trim();
      }
    }
    if (Object.keys(answers).length === 0) {
      // SINK-25: No answer is ever made up.
      return { behavior: 'deny', message: 'The question was not answered.', toolUseID };
    }
    // SINK-08: Preserve original tool input; only attach answers (never apply arbitrary client updatedInput).
    return {
      behavior: 'allow',
      updatedInput: {
        ...input,
        answers,
      },
      toolUseID,
    };
  }

  if (payload?.kind === 'allow_with_permissions' && Array.isArray(payload.updatedPermissions)) {
    return {
      behavior: 'allow',
      updatedInput: input,
      updatedPermissions: payload.updatedPermissions as ClaudePermissionUpdate[],
      toolUseID,
    };
  }

  return {
    behavior: 'allow',
    updatedInput: input,
    toolUseID,
  };
}
