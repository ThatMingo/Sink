import { settingChangeTitle, settingChangeWords, type SettingAsks } from '@sink/shared';
import type { ToastItem } from '../components/ToastBanner';
import type { ThemeMode } from './theme';

interface SettingAskState {
  settingAsks: SettingAsks;
  answerSettingQuestion: (id: string, allow: boolean | null) => void;
  undoSettingChange: (id: string, undo: boolean) => void;
  theme: ThemeMode;
}

/**
 * What agents ask to change in Sink itself (`sink-settings`), among the notifications: a question from outside a chat
 * until it is answered, and Undo after a change was allowed. Both in Sink's own look, because the change can be a theme
 * nobody can read.
 */
export function settingAskNotice(sink: SettingAskState) {
  const { questions, undo } = sink.settingAsks;
  const question = questions[0];
  const questionId = question && `setting-question-${question.id}`;
  const undoId = undo && `setting-undo-${undo.id}`;
  return {
    withNotice: (toasts: ToastItem[]): ToastItem[] => {
      const own: ToastItem[] = [];
      if (undo && undoId)
        own.push({
          id: undoId,
          tone: 'success',
          title: `Changed: ${undo.change.setting}`,
          body: [settingChangeWords(undo.change), undo.change.warning].filter(Boolean).join('. '),
          choices: [
            {
              label: 'Undo',
              kind: 'secondary',
              onChoose: () => sink.undoSettingChange(undo.id, true),
            },
          ],
          ownLook: sink.theme,
          createdAt: 0,
        });
      if (question && questionId) {
        const { change } = question;
        own.push({
          id: questionId,
          tone: 'approval',
          title: settingChangeTitle(change),
          body: [
            `${settingChangeWords(change)}.`,
            ...(change.notes ?? []),
            change.warning,
            'Asked for outside a chat, in the Terminal for example.',
          ]
            .filter(Boolean)
            .join(' '),
          choices: [
            {
              label: 'Allow',
              kind: 'main',
              onChoose: () => sink.answerSettingQuestion(question.id, true),
            },
            {
              label: 'Deny',
              kind: 'destructive',
              onChoose: () => sink.answerSettingQuestion(question.id, false),
            },
          ],
          ownLook: sink.theme,
          createdAt: 0,
        });
      }
      return own.length ? [...own, ...toasts] : toasts;
    },
    dismiss: (toastId: string): boolean => {
      if (undo && toastId === undoId) {
        sink.undoSettingChange(undo.id, false);
        return true;
      }
      if (!question || toastId !== questionId) return false;
      sink.answerSettingQuestion(question.id, null);
      return true;
    },
  };
}
