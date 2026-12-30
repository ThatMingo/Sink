// Pi's questions to the user (extension_ui_request): permission prompts and other choices.
import crypto from 'node:crypto';
import type { ApprovalOption } from '@sink/shared';
import { askCardTitle } from '../ask-others.js';
import type { ConnectorApprovalRequest } from '../types.js';
import {
  PI_PERMISSION_CHOICES,
  type PiManagedProcess,
  type PiRpcExtensionUiRequest,
} from './types.js';
import type { PiRuntime } from './runtime.js';

/** The add-on's own first line on every question. */
const ADD_ON = 'pi-kit permissions';

/** What Pi wants, in words, by the tool the add-on's text starts with. The text itself is shown as it is. */
function titleInWords(title: string, text: string): string {
  if (title && title !== ADD_ON) return title;
  switch (/^\s*([\w-]+)(?=:|\s|$)/.exec(text)?.[1]) {
    case 'bash':
      return 'Pi wants to run a command';
    case 'edit':
    case 'write':
      return 'Pi wants to change a file';
    case 'read':
      return 'Pi wants to read a file';
    default:
      return text.trim() ? 'Pi wants to use a tool' : 'Pi asks for permission';
  }
}

export function createPiApprovals(pi: PiRuntime): PiApprovals {
  const { log } = pi;

  // --------------------------------------------------------------------------
  // Bidirectional Extension UI Request Handling (`extension_ui_request`)
  // --------------------------------------------------------------------------

  function buildPermissionSelectApprovalRequest(
    req: PiRpcExtensionUiRequest,
    proc: PiManagedProcess,
  ): ConnectorApprovalRequest | null {
    if (req.method !== 'select' || !Array.isArray(req.options) || req.options.length === 0) {
      return null;
    }

    // SINK-04: only the published extension's own dialog, recognized by its exact choices. Its text
    // is shown as it is: taking a command out of it could hide part of what is being allowed.
    const rawOptions = req.options.map((o) => String(o));
    if (!PI_PERMISSION_CHOICES.every((choice) => rawOptions.includes(choice))) return null;
    const [title, ...rest] = String(req.title ?? '').split('\n');

    const options: ApprovalOption[] = rawOptions.map((label, idx) => {
      const base = { id: `perm-${idx}`, label, payload: label };
      switch (label) {
        case 'Allow once':
          return { ...base, style: 'harness', role: 'approve', shortcut: 'approve' };
        case 'Deny':
          return { ...base, style: 'destructive', role: 'deny', shortcut: 'deny' };
        case 'Deny with message…':
          return { ...base, style: 'secondary', role: 'deny' };
        default:
          return { ...base, style: 'tinted', role: 'allow_session' };
      }
    });

    const text = rest.join('\n').replace(/^\n+|\s+$/g, '');
    const call = mcpCallAskedAbout(proc, text);
    return {
      id: req.id || crypto.randomUUID(),
      kind: 'extension_ui',
      title: call?.title ?? titleInWords(title, text),
      command: call ? null : text || null,
      toolInput: call?.input,
      cwd: proc.projectPath,
      detail: call ? text.trim() : req.message || null,
      options,
      isFreeformQuestion: false,
      raw: req,
    };
  }

  /**
   * The add-on's question about an MCP tool names the tool only, not what it was given. The call it is about is the one
   * with that name that was started and not asked about yet; when that isn't one call for certain, nothing is added.
   */
  function mcpCallAskedAbout(proc: PiManagedProcess, text: string) {
    const name = text.trim().split('\n')[0];
    if (!name.startsWith('mcp__')) return null;
    const open = [...(proc.activeTurn?.stepsByToolCallId.values() ?? [])].filter(
      (step) => step.toolName === name && !step.asked,
    );
    if (open.length !== 1) return null;
    open[0].asked = true;
    const [, server = '', tool = ''] = name.split('__');
    return { title: askCardTitle(server, tool, open[0].input) ?? undefined, input: open[0].input };
  }

  function handleExtensionUiRequest(proc: PiManagedProcess, req: PiRpcExtensionUiRequest): void {
    const method = req.method;
    const turn = proc.activeTurn;
    const eventOwner = turn ?? proc.lastTurn;

    // 1. Fire-and-forget notification/status methods (no extension_ui_response sent)
    if (method === 'notify') {
      const message = typeof req.message === 'string' ? req.message : '';
      if (pi.handleBridgedSubagentEvent(proc, message)) {
        return;
      }
      if (eventOwner) {
        eventOwner.ctx.onEvent({
          type: 'harness_event',
          event: {
            id: req.id || crypto.randomUUID(),
            type: 'pi_notify',
            label: message || 'Pi notification',
            detail: req.notifyType,
            timestamp: new Date().toISOString(),
            raw: req,
          },
        });
      }
      return;
    }

    if (
      method === 'setStatus' ||
      method === 'setWidget' ||
      method === 'setTitle' ||
      method === 'setEditorText' ||
      method === 'set_editor_text'
    ) {
      if (eventOwner) {
        const label =
          req.statusText ||
          req.title ||
          (Array.isArray(req.widgetLines) ? req.widgetLines.join(' · ') : undefined) ||
          req.text ||
          `Pi UI: ${method}`;
        eventOwner.ctx.onEvent({
          type: 'harness_event',
          event: {
            id: req.id || crypto.randomUUID(),
            type: `pi_${method}`,
            label,
            detail: req.statusKey || req.widgetKey,
            timestamp: new Date().toISOString(),
            raw: req,
          },
        });
      }
      return;
    }

    // Allow everything, but the add-on that asks is there: the owner chose it while this Pi works, which has the add-on
    // until its next start, or added it to their own Pi. Sink answers the add-on's questions then. Pi's other questions,
    // and what the rules deny, stay as they are.
    if (
      pi.permissionModeBySession.get(proc.sessionId) === 'allow' &&
      buildPermissionSelectApprovalRequest(req, proc)
    ) {
      pi.writeJsonLine(proc, { type: 'extension_ui_response', id: req.id, value: 'Allow once' });
      return;
    }

    // 2. Interactive dialog methods (`confirm`, `select`, `input`, `editor`)
    if (!turn) {
      // No active turn to show UI; cancel gracefully so Pi does not deadlock.
      try {
        pi.writeJsonLine(proc, { type: 'extension_ui_response', id: req.id, cancelled: true });
      } catch {
        // ignore
      }
      return;
    }

    let approvalRequest: ConnectorApprovalRequest;

    if (method === 'confirm') {
      approvalRequest = {
        id: req.id || crypto.randomUUID(),
        kind: 'extension_ui',
        title: req.title || 'Pi confirmation',
        detail: req.message || null,
        options: [
          {
            id: 'confirm_yes',
            label: 'Approve',
            style: 'harness',
            role: 'approve',
            shortcut: 'approve',
            payload: true,
          },
          {
            id: 'confirm_no',
            label: 'Deny',
            style: 'destructive',
            role: 'deny',
            shortcut: 'deny',
            payload: false,
          },
        ],
        isFreeformQuestion: false,
        raw: req,
      };
    } else if (method === 'select') {
      const permReq = buildPermissionSelectApprovalRequest(req, proc);
      if (permReq) {
        approvalRequest = permReq;
      } else {
        const rawOpts = Array.isArray(req.options) ? req.options.map((o) => String(o)) : [];
        const options: ApprovalOption[] = rawOpts.map((label, idx) => ({
          id: `select-${idx}`,
          label,
          style: idx === 0 ? 'harness' : 'tinted',
          role: 'custom',
          payload: label,
        }));
        options.push({
          id: 'cancel',
          label: 'Cancel',
          style: 'secondary',
          role: 'deny',
          payload: null,
        });

        approvalRequest = {
          id: req.id || crypto.randomUUID(),
          kind: 'extension_ui',
          title: req.title || 'Pi extension prompt',
          detail: req.message || null,
          options,
          isFreeformQuestion: true,
          raw: req,
        };
      }
    } else if (method === 'input' || method === 'editor') {
      approvalRequest = {
        id: req.id || crypto.randomUUID(),
        kind: 'user_input',
        title: req.title || (method === 'editor' ? 'Pi editor input' : 'Pi input'),
        detail: req.message || null,
        inputSpec: {
          kind: method === 'editor' ? 'editor' : 'text',
          placeholder: req.placeholder,
          defaultValue: req.prefill ?? req.defaultValue,
          title: req.title,
        },
        options: [
          {
            id: 'submit',
            label: 'Submit',
            style: 'harness',
            role: 'custom',
            payload: 'submit',
          },
          {
            id: 'cancel',
            label: 'Cancel',
            style: 'secondary',
            role: 'deny',
            payload: null,
          },
        ],
        isFreeformQuestion: true,
        raw: req,
      };
    } else {
      // Unknown interactive extension_ui_request method: cancel safely.
      try {
        pi.writeJsonLine(proc, { type: 'extension_ui_response', id: req.id, cancelled: true });
      } catch {
        // ignore
      }
      return;
    }

    turn.pendingApprovalCount += 1;
    void turn.ctx
      .requestApproval(approvalRequest)
      .then((resolution) => {
        turn.pendingApprovalCount = Math.max(0, turn.pendingApprovalCount - 1);
        if (proc.closed) return;

        const chosen = approvalRequest.options.find((o) => o.id === resolution.optionId);
        // SINK-05: Always cancel on explicit cancellation rather than guessing an option.
        if (resolution.cancelled || !chosen || chosen.id === 'cancel') {
          pi.writeJsonLine(proc, { type: 'extension_ui_response', id: req.id, cancelled: true });
          return;
        }

        if (method === 'confirm') {
          pi.writeJsonLine(proc, {
            type: 'extension_ui_response',
            id: req.id,
            confirmed: Boolean(chosen.payload),
          });
          return;
        }

        if (method === 'select') {
          const val = typeof chosen.payload === 'string' ? chosen.payload : chosen.label;
          pi.writeJsonLine(proc, {
            type: 'extension_ui_response',
            id: req.id,
            value: val,
          });
          return;
        }

        if (method === 'input' || method === 'editor') {
          pi.writeJsonLine(proc, {
            type: 'extension_ui_response',
            id: req.id,
            value: resolution.inputValue ?? '',
          });
        }
      })
      .catch((err) => {
        turn.pendingApprovalCount = Math.max(0, turn.pendingApprovalCount - 1);
        log('warn', 'Approval request failed or was cancelled', {
          id: req.id,
          error: err instanceof Error ? err.message : String(err),
        });
        if (!proc.closed) {
          try {
            pi.writeJsonLine(proc, { type: 'extension_ui_response', id: req.id, cancelled: true });
          } catch {
            // ignore
          }
        }
      });
  }

  return { buildPermissionSelectApprovalRequest, handleExtensionUiRequest };
}

export interface PiApprovals {
  buildPermissionSelectApprovalRequest(
    req: PiRpcExtensionUiRequest,
    proc: PiManagedProcess,
  ): ConnectorApprovalRequest | null;
  handleExtensionUiRequest(proc: PiManagedProcess, req: PiRpcExtensionUiRequest): void;
}
