// Codex's questions to Sink (approvals, user input) as Sink's cards, and the answer back.
import {
  buildCommandApprovalRequest,
  buildFileChangeApprovalRequest,
  buildLegacyExecApprovalRequest,
  buildLegacyPatchApprovalRequest,
  buildMcpElicitationApprovalRequest,
  buildPermissionsApprovalRequest,
  buildUserInputApprovalRequest,
  codexUserInputAnswers,
  mcpElicitationResponse,
} from '../codex-mapper.js';
import type {
  CodexApplyPatchApprovalLegacyParams,
  CodexCommandExecutionRequestApprovalParams,
  CodexExecCommandApprovalLegacyParams,
  CodexFileChangeRequestApprovalParams,
  CodexMcpServerElicitationRequestParams,
  CodexPermissionsRequestApprovalParams,
  CodexToolRequestUserInputParams,
  JsonRpcId,
} from '../codex-rpc.js';
import type { CodexProcessEntry } from './types.js';
import type { CodexRuntime } from './runtime.js';

export function createCodexServerRequests(codex: CodexRuntime): CodexServerRequests {
  const { log } = codex;

  function handleServerRequest(
    entry: CodexProcessEntry,
    reqId: JsonRpcId,
    method: string,
    rawParams: unknown,
  ): void {
    entry.lastActivityAt = new Date().toISOString();
    const params = (rawParams && typeof rawParams === 'object' ? rawParams : {}) as Record<
      string,
      unknown
    >;
    const threadId =
      typeof params.threadId === 'string'
        ? params.threadId
        : typeof params.conversationId === 'string'
          ? params.conversationId
          : undefined;

    const turnState = codex.findActiveTurnForThread(entry, threadId);
    if (!turnState || turnState.settled) {
      // No active turn to present the approval; cancel cleanly so Codex does not hang
      if (
        method === 'item/commandExecution/requestApproval' ||
        method === 'item/fileChange/requestApproval'
      ) {
        entry.client.respond(reqId, { decision: 'cancel' });
      } else if (method === 'item/permissions/requestApproval') {
        entry.client.respond(reqId, { permissions: {}, scope: 'turn' });
      } else if (method === 'item/tool/requestUserInput') {
        entry.client.respond(reqId, { answers: {} });
      } else if (method === 'mcpServer/elicitation/request') {
        entry.client.respond(reqId, { action: 'cancel', content: null, _meta: null });
      } else if (method === 'execCommandApproval' || method === 'applyPatchApproval') {
        entry.client.respond(reqId, { decision: 'abort' });
      } else {
        entry.client.respondError(reqId, -32601, `Unsupported server request: ${method}`);
      }
      return;
    }

    const reqKey = String(reqId);
    const tracking = { resolvedExternally: false };
    turnState.pendingServerRequests.set(reqKey, tracking);

    const safeRespond = (result: unknown) => {
      turnState.pendingServerRequests.delete(reqKey);
      if (tracking.resolvedExternally || !entry.client.isAlive) return;
      entry.client.respond(reqId, result);
    };

    const approvalBaseId = `codex-${entry.processId}-${reqKey}`;

    void (async () => {
      try {
        if (method === 'item/commandExecution/requestApproval') {
          const p = params as unknown as CodexCommandExecutionRequestApprovalParams;
          const request = buildCommandApprovalRequest(approvalBaseId, p);
          const resolution = await turnState.ctx.requestApproval(request);
          if (resolution.cancelled) {
            safeRespond({ decision: 'cancel' });
            return;
          }
          const matched = request.options.find((o) => o.id === resolution.optionId);
          const decision = matched?.payload ?? 'decline';
          safeRespond({ decision });
          return;
        }

        if (method === 'item/fileChange/requestApproval') {
          const p = params as unknown as CodexFileChangeRequestApprovalParams;
          const cachedDiffs = turnState.fileChangeDiffs.get(p.itemId) ?? null;
          const request = buildFileChangeApprovalRequest(approvalBaseId, p, cachedDiffs);
          const resolution = await turnState.ctx.requestApproval(request);
          if (resolution.cancelled) {
            safeRespond({ decision: 'cancel' });
            return;
          }
          const matched = request.options.find((o) => o.id === resolution.optionId);
          const decision = matched?.payload ?? 'decline';
          safeRespond({ decision });
          return;
        }

        if (method === 'item/permissions/requestApproval') {
          const p = params as unknown as CodexPermissionsRequestApprovalParams;
          const request = buildPermissionsApprovalRequest(approvalBaseId, p);
          const resolution = await turnState.ctx.requestApproval(request);
          if (resolution.cancelled) {
            safeRespond({ permissions: {}, scope: 'turn' });
            return;
          }
          const matched = request.options.find((o) => o.id === resolution.optionId);
          const payload = (matched?.payload as { permissions: unknown; scope: string }) ?? {
            permissions: {},
            scope: 'turn',
          };
          safeRespond(payload);
          return;
        }

        if (method === 'item/tool/requestUserInput') {
          const p = params as unknown as CodexToolRequestUserInputParams;
          const questions = p.questions ?? [];
          if (questions.length === 0) {
            safeRespond({ answers: {} });
            return;
          }
          const request = buildUserInputApprovalRequest(approvalBaseId, questions, p.itemId);
          const resolution = await turnState.ctx.requestApproval(request);
          safeRespond({ answers: codexUserInputAnswers(request, questions, resolution) });
          return;
        }

        if (method === 'mcpServer/elicitation/request') {
          const p = params as unknown as CodexMcpServerElicitationRequestParams;
          const request = buildMcpElicitationApprovalRequest(approvalBaseId, p);
          const resolution = await turnState.ctx.requestApproval(request);
          safeRespond(mcpElicitationResponse(request, p, resolution));
          return;
        }

        if (method === 'execCommandApproval') {
          const p = params as unknown as CodexExecCommandApprovalLegacyParams;
          const request = buildLegacyExecApprovalRequest(approvalBaseId, p);
          const resolution = await turnState.ctx.requestApproval(request);
          if (resolution.cancelled) {
            safeRespond({ decision: 'abort' });
            return;
          }
          const matched = request.options.find((o) => o.id === resolution.optionId);
          safeRespond({
            decision: matched?.payload ?? { denied: { rejection: 'Denied by user' } },
          });
          return;
        }

        if (method === 'applyPatchApproval') {
          const p = params as unknown as CodexApplyPatchApprovalLegacyParams;
          const request = buildLegacyPatchApprovalRequest(approvalBaseId, p);
          const resolution = await turnState.ctx.requestApproval(request);
          if (resolution.cancelled) {
            safeRespond({ decision: 'abort' });
            return;
          }
          const matched = request.options.find((o) => o.id === resolution.optionId);
          safeRespond({
            decision: matched?.payload ?? { denied: { rejection: 'Denied by user' } },
          });
          return;
        }

        turnState.pendingServerRequests.delete(reqKey);
        entry.client.respondError(reqId, -32601, `Unsupported Codex server request: ${method}`);
      } catch (err) {
        log('warn', `Codex approval request ${method} failed or cancelled: ${String(err)}`);
        if (
          method === 'item/commandExecution/requestApproval' ||
          method === 'item/fileChange/requestApproval'
        ) {
          safeRespond({ decision: 'cancel' });
        } else if (method === 'item/permissions/requestApproval') {
          safeRespond({ permissions: {}, scope: 'turn' });
        } else if (method === 'item/tool/requestUserInput') {
          safeRespond({ answers: {} });
        } else if (method === 'mcpServer/elicitation/request') {
          safeRespond({ action: 'cancel', content: null, _meta: null });
        } else if (method === 'execCommandApproval' || method === 'applyPatchApproval') {
          safeRespond({ decision: 'abort' });
        }
      }
    })();
  }

  return { handleServerRequest };
}

export interface CodexServerRequests {
  handleServerRequest(
    entry: CodexProcessEntry,
    reqId: JsonRpcId,
    method: string,
    rawParams: unknown,
  ): void;
}
