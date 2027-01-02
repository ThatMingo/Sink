// Sessions and turns, the queue, attachments and approvals.
// Every address here is behind the sign-in check: routes.ts puts auth.requireApiAuth in front of all of them
// (only sign-in status, sign-in and sign-out are open: PUBLIC_API_PATHS in auth.ts).
import { attachmentProblem } from '../attachment-use.js';
import { takenBefore } from '../sessions/send.js';
import type { Response, Router } from 'express';
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import type {
  CreateSessionRequest,
  EditMessageRequest,
  HarnessId,
  ResolveApprovalRequest,
  SaveDraftRequest,
  SendMessageRequest,
  UpdateQueuedMessageRequest,
  UpdateSessionRequest,
} from '@sink/shared';
import multer from 'multer';
import { StoreError } from '../store.js';
import {
  asyncRoute,
  buildAttachmentResponseHeaders,
  paramStr,
  readPhoneMessageId,
  type RouteContext,
} from './context.js';

function readMessage(body: Partial<SendMessageRequest>): Omit<SendMessageRequest, 'mode'> {
  return {
    phoneMessageId: readPhoneMessageId(body.phoneMessageId),
    text: typeof body.text === 'string' ? body.text : '',
    attachments: Array.isArray(body.attachments) ? body.attachments : [],
    model: body.model,
    effort: body.effort,
    approvalMode: body.approvalMode,
    permissionModes: body.permissionModes,
    extraControlValues: body.extraControlValues,
  };
}

export function registerSessionRoutes(router: Router, ctx: RouteContext): void {
  const { store, sessionManager, upload } = ctx;

  // ==========================================================================
  // Sessions & Turns
  // ==========================================================================

  router.get(
    '/sessions/:id',
    asyncRoute(async (req, res) => {
      const transcript = await sessionManager.getSessionTranscript(paramStr(req.params.id));
      if (typeof req.query.turnId === 'string') {
        res.json({
          ...transcript,
          turns: transcript.turns.filter((t) => t.id === req.query.turnId),
        });
        return;
      }
      if (req.query.phone !== '1') {
        res.json(transcript);
        return;
      }

      const { session, turns } = transcript;
      const before = req.query.before;
      const from = req.query.from;
      const pageSize = 20;
      const end =
        typeof before === 'string' ? turns.findIndex((turn) => turn.id === before) : turns.length;
      if (end < 0) throw new StoreError('The transcript changed. Reload the latest messages.', 409);

      // On reconnect, refresh the part of the transcript the phone has already opened.
      const fromIndex = typeof from === 'string' ? turns.findIndex((turn) => turn.id === from) : -1;
      const start = fromIndex >= 0 ? Math.min(fromIndex, end) : Math.max(0, end - pageSize);
      let earlierPlan;
      if (typeof before !== 'string') {
        for (let i = start - 1; i >= 0; i -= 1) {
          if (turns[i].plan) {
            earlierPlan = turns[i].plan;
            break;
          }
        }
      }
      res.json({
        session,
        turns: turns.slice(start, end),
        olderBefore: start > 0 ? (turns[start]?.id ?? null) : null,
        earlierPlan,
      });
    }),
  );

  router.post(
    '/sessions',
    asyncRoute(async (req, res) => {
      const body = (req.body ?? {}) as Partial<CreateSessionRequest>;
      if (typeof body.projectId !== 'string' || !body.projectId) {
        throw new StoreError('projectId is required', 400);
      }
      const phoneMessageId = readPhoneMessageId(body.phoneMessageId);
      if (
        typeof body.harnessId !== 'string' ||
        (!phoneMessageId && !sessionManager.hasHarness(body.harnessId))
      ) {
        throw new StoreError('Valid harnessId is required', 400);
      }

      const result = await sessionManager.createSessionAndSend({
        phoneMessageId,
        projectId: body.projectId,
        harnessId: body.harnessId as HarnessId,
        text: typeof body.text === 'string' ? body.text : '',
        attachments: Array.isArray(body.attachments) ? body.attachments : [],
        model: body.model,
        effort: body.effort,
        approvalMode: body.approvalMode,
        permissionModes: body.permissionModes,
        extraControlValues: body.extraControlValues,
      });

      res.status(201).json(result);
    }),
  );

  router.post(
    '/sessions/:id/turns',
    asyncRoute(async (req, res) => {
      const body = (req.body ?? {}) as Partial<SendMessageRequest>;
      const result = await sessionManager.sendTurn(paramStr(req.params.id), {
        ...readMessage(body),
        mode: body.mode,
      });

      res.status(result.turn ? 201 : 200).json({
        session: result.session,
        turn: result.turn,
        queuedMessage: result.queued,
        steered: result.steered,
      });
    }),
  );

  router.get(
    '/sessions/:id/turns/:turnId/undo',
    asyncRoute(async (req, res) => {
      res.json(
        await sessionManager.previewUndoTurn(String(req.params.id), String(req.params.turnId)),
      );
    }),
  );

  router.post(
    '/sessions/:id/turns/:turnId/undo',
    asyncRoute(async (req, res) => {
      res.json(await sessionManager.undoTurn(String(req.params.id), String(req.params.turnId)));
    }),
  );

  router.get(
    '/sessions/:id/versions',
    asyncRoute(async (req, res) => {
      res.json({ messages: sessionManager.messageVersions(paramStr(req.params.id)) });
    }),
  );

  router.get(
    '/sessions/:id/turns/:turnId/edit',
    asyncRoute(async (req, res) => {
      res.json(
        await sessionManager.previewEditMessage(
          paramStr(req.params.id),
          paramStr(req.params.turnId),
        ),
      );
    }),
  );

  router.post(
    '/sessions/:id/turns/:turnId/edit',
    asyncRoute(async (req, res) => {
      const body = (req.body ?? {}) as Partial<EditMessageRequest>;
      const { files } = body;
      if (files !== 'keep' && files !== 'undo')
        throw new StoreError('Say whether to keep the files or take them back', 400);
      const result = await sessionManager.editMessage(
        paramStr(req.params.id),
        paramStr(req.params.turnId),
        { ...readMessage(body), files },
      );
      res.status(201).json(result);
    }),
  );

  router.post(
    '/sessions/:id/turns/:turnId/fork',
    asyncRoute(async (req, res) => {
      const result = await sessionManager.forkAndSend(
        paramStr(req.params.id),
        paramStr(req.params.turnId),
        readMessage((req.body ?? {}) as Partial<SendMessageRequest>),
      );
      res.status(201).json(result);
    }),
  );

  router.get(
    '/sessions/:id/changed-files',
    asyncRoute(async (req, res) => {
      if (!store.getSession(String(req.params.id))) throw new StoreError('Session not found', 404);
      res.json({ files: await sessionManager.changes.changedFiles(String(req.params.id)) });
    }),
  );

  router.post(
    '/sessions/:id/changed-files/counts',
    asyncRoute(async (req, res) => {
      if (!store.getSession(String(req.params.id))) throw new StoreError('Session not found', 404);
      const paths = Array.isArray(req.body?.paths)
        ? (req.body.paths as unknown[])
            .filter((p): p is string => typeof p === 'string')
            .slice(0, 500)
        : [];
      res.json({
        counts: await sessionManager.changes.changedFileCounts(String(req.params.id), paths),
      });
    }),
  );

  router.post(
    '/sessions/:id/interrupt',
    asyncRoute(async (req, res) => {
      const expectedTurnId: unknown = req.body?.turnId;
      if (expectedTurnId !== undefined && (typeof expectedTurnId !== 'string' || !expectedTurnId)) {
        throw new StoreError('Invalid turn ID', 400);
      }
      await sessionManager.interruptSession(paramStr(req.params.id), expectedTurnId);
      res.json({ ok: true });
    }),
  );

  router.post(
    '/sessions/:id/steer',
    asyncRoute(async (req, res) => {
      const body = (req.body ?? {}) as {
        text?: string;
        attachments?: SendMessageRequest['attachments'];
        queueItemId?: string;
      };
      const text = typeof body.text === 'string' ? body.text : '';
      const attachments = Array.isArray(body.attachments) ? body.attachments : undefined;
      const queueItemId =
        typeof body.queueItemId === 'string' && body.queueItemId ? body.queueItemId : undefined;
      // SINK-70: Allow steering with attachments or a queueItemId (even if attachment-only).
      if (!text.trim() && (!attachments || attachments.length === 0) && !queueItemId) {
        throw new StoreError('Steering text or attachment is required', 400);
      }
      const ok = await sessionManager.steerSession(
        paramStr(req.params.id),
        text,
        attachments,
        queueItemId,
      );
      res.json({ ok });
    }),
  );

  router.patch(
    '/sessions/:id',
    asyncRoute(async (req, res) => {
      const body = (req.body ?? {}) as UpdateSessionRequest;
      const session = await sessionManager.updateSession(paramStr(req.params.id), body);
      res.json({ session });
    }),
  );

  router.delete(
    '/sessions/:id',
    asyncRoute(async (req, res) => {
      const id = paramStr(req.params.id);
      await sessionManager.deleteSession(id, {
        helpers: req.query.helpers === '1',
        forks: req.query.forks === '1',
      });
      res.json({ ok: true });
    }),
  );

  router.get(
    '/sessions/:id/export',
    asyncRoute(async (req, res) => {
      const { filename, markdown } = await sessionManager.exportSessionMarkdown(
        paramStr(req.params.id),
      );
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        buildAttachmentResponseHeaders(filename, 'application/octet-stream').contentDisposition,
      );
      res.send(markdown);
    }),
  );

  // The browser gives the file its name, as with the Markdown.
  router.get(
    '/sessions/:id/export-chat',
    asyncRoute(async (req, res) => {
      const { size, body } = await sessionManager.exportChat(paramStr(req.params.id));
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', size);
      // Breaks the connection off when a file can't be read to its end, so the browser keeps no half chat.
      await pipeline(body, res).catch(() => undefined);
    }),
  );

  router.put(
    '/sessions/:id/draft',
    asyncRoute((req, res) => {
      const body = (req.body ?? {}) as Partial<SaveDraftRequest>;
      const draft = store.saveSessionDraft(
        paramStr(req.params.id),
        typeof body.text === 'string' ? body.text : '',
        Array.isArray(body.attachments) ? body.attachments : [],
      );
      res.json({ ok: true, draft });
    }),
  );

  // ==========================================================================
  // Queue
  // ==========================================================================

  router.post(
    '/sessions/:id/queue',
    asyncRoute(async (req, res) => {
      const body = (req.body ?? {}) as {
        text?: string;
        attachments?: SendMessageRequest['attachments'];
      };
      const text = typeof body.text === 'string' ? body.text : '';
      const attachments = Array.isArray(body.attachments) ? body.attachments : [];
      if (!text.trim() && attachments.length === 0) {
        throw new StoreError('Message text or attachment is required', 400);
      }
      const id = paramStr(req.params.id);
      const messageId = readPhoneMessageId((body as { phoneMessageId?: unknown }).phoneMessageId);
      const now = store.getSession(id);
      if (now && takenBefore(sessionManager, now, messageId)) {
        res.status(200).json({ session: now, queue: now.queuedMessages });
        return;
      }
      const { item, session } = await sessionManager.addQueuedMessage(
        id,
        text,
        attachments,
        messageId,
      );
      res.status(201).json({ item, session, queue: session.queuedMessages });
    }),
  );

  router.patch(
    '/sessions/:id/queue/:itemId',
    asyncRoute((req, res) => {
      const body = (req.body ?? {}) as Partial<UpdateQueuedMessageRequest>;
      if (typeof body.text !== 'string') {
        throw new StoreError('text is required', 400);
      }
      const { item, session } = sessionManager.updateQueuedMessage(
        paramStr(req.params.id),
        paramStr(req.params.itemId),
        {
          text: body.text,
          attachments: body.attachments,
        },
      );
      res.json({ item, session, queue: session.queuedMessages });
    }),
  );

  router.delete(
    '/sessions/:id/queue/:itemId',
    asyncRoute((req, res) => {
      const session = sessionManager.removeQueuedMessage(
        paramStr(req.params.id),
        paramStr(req.params.itemId),
      );
      res.json({ ok: true, session, queue: session.queuedMessages });
    }),
  );

  // ==========================================================================
  // Attachments (up to 20MB per file)
  // ==========================================================================

  router.post(
    '/attachments',
    (req, res, next) => {
      const contentType = req.headers['content-type'] ?? '';
      if (contentType.includes('multipart/form-data')) {
        upload.single('file')(req, res, (err) => {
          if (err) {
            if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
              next(new StoreError('Attachment exceeds the 20 MB limit', 413));
              return;
            }
            next(new StoreError(err instanceof Error ? err.message : 'Upload failed', 400));
            return;
          }
          next();
        });
        return;
      }
      next();
    },
    asyncRoute((req, res) => {
      if (req.file) {
        const attachment = store.saveAttachmentFile({
          buffer: req.file.buffer,
          originalName: req.file.originalname,
          mimeType: req.file.mimetype,
        });
        res.status(201).json({ attachment });
        return;
      }

      const body = (req.body ?? {}) as {
        name?: string;
        textContent?: string;
        mimeType?: string;
      };
      if (typeof body.textContent === 'string') {
        const attachment = store.savePastedTextAttachment({
          name: body.name,
          textContent: body.textContent,
          mimeType: body.mimeType,
        });
        res.status(201).json({ attachment });
        return;
      }

      throw new StoreError('No file or text content uploaded', 400);
    }),
  );

  /** A picture of an agent's. An SVG goes out as a plain file: the browser draws it from its text (SINK-46). */
  const sendPicture = (res: Response, picture: { mimeType: string | null; data: Buffer }) => {
    const headers = buildAttachmentResponseHeaders('picture', picture.mimeType ?? undefined);
    res.setHeader('Content-Type', headers.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', headers.contentSecurityPolicy);
    res.setHeader('Content-Disposition', headers.contentDisposition);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.end(picture.data);
  };

  router.get(
    '/sessions/:id/steps/:stepId/pictures/:index',
    asyncRoute(async (req, res) => {
      const [id, stepId, index] = [req.params.id, req.params.stepId, req.params.index].map(
        paramStr,
      );
      sendPicture(res, await sessionManager.getStepPicture(id, stepId, Number(index)));
    }),
  );

  router.get(
    '/sessions/:id/turns/:turnId/pictures/:index',
    asyncRoute(async (req, res) => {
      const [id, turnId, index] = [req.params.id, req.params.turnId, req.params.index].map(
        paramStr,
      );
      sendPicture(res, await sessionManager.getTurnPicture(id, turnId, Number(index)));
    }),
  );

  router.get(
    '/attachments/:id',
    asyncRoute(async (req, res) => {
      const found = store.getAttachment(paramStr(req.params.id));
      if (!found) {
        throw new StoreError('Attachment not found', 404);
      }
      const problem = attachmentProblem(found);
      if (problem) throw new StoreError(problem, 500);
      // Opened before anything is answered, and an error while sending ends this answer only (finding 11): a stream
      // nobody listens to would end Sink.
      const file = await fs.promises.open(found.filePath, 'r');
      const headers = buildAttachmentResponseHeaders(found.meta.name, found.meta.mimeType);
      res.setHeader('Content-Type', headers.contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', headers.contentSecurityPolicy);
      res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
      res.setHeader('Content-Disposition', headers.contentDisposition);
      await pipeline(file.createReadStream(), res).catch((err: NodeJS.ErrnoException) => {
        // Closing the page meanwhile is no error.
        if (err.code !== 'ERR_STREAM_PREMATURE_CLOSE')
          store.recordError('attachments', `Sending an attachment broke off: ${err.message}`);
      });
    }),
  );

  // ==========================================================================
  // Approvals
  // ==========================================================================

  router.post(
    '/approvals/:id/resolve',
    asyncRoute((req, res) => {
      const body = (req.body ?? {}) as Partial<ResolveApprovalRequest>;
      if (typeof body.optionId !== 'string' || !body.optionId) {
        throw new StoreError('optionId is required', 400);
      }

      const result = sessionManager.resolveApproval(
        paramStr(req.params.id),
        {
          optionId: body.optionId,
          inputValue: body.inputValue,
          formAnswers: body.formAnswers,
          updatedInput: body.updatedInput,
        },
        req.user!.username,
      );

      if (!result.ok) {
        res.status(result.statusCode).json({ ok: false, error: result.error });
        return;
      }

      res.json({ ok: true, resolution: result.resolution });
    }),
  );
}
