// Settings → Chat: how the chat and its steps look and behave.
import type { EnterBehaviorSetting } from '@sink/shared';
import { SinkButton, SinkPill, SinkPopup, SinkTabs, SinkToggle } from '../primitives';
import { STEPS_AFTER_OPTIONS, STEPS_WORKING_OPTIONS, THINKING_OPEN_OPTIONS } from './chat-options';
import { SettingRow } from './SettingParts';
import type { SettingsModalState } from '../SettingsModal';
import { saveSetting } from '../../lib/save-setting';

export function ChatSettings({ s }: { s: SettingsModalState }) {
  const { settings, onUpdateSettings, highlightedId, openPicker, setOpenPicker } = s;
  return (
    <>
      <SettingRow
        id="chat-text-size"
        highlighted={highlightedId === 'chat-text-size'}
        label="Text size"
        sub="Chat transcript & Steps font size (9–32 px)"
        control={
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <SinkButton
              kind="secondary"
              surface="panel"
              size="S"
              label="−"
              disabled={settings.chat.textSize <= 9}
              onClick={() =>
                saveSetting(onUpdateSettings, {
                  chat: { textSize: Math.max(9, settings.chat.textSize - 1) },
                })
              }
            />
            <span
              style={{
                minWidth: 44,
                textAlign: 'center',
                fontFamily: 'var(--font-mono)',
                fontSize: 13,
                fontWeight: 600,
                color: 'var(--text-1)',
              }}
            >
              {settings.chat.textSize}px
            </span>
            <SinkButton
              kind="secondary"
              surface="panel"
              size="S"
              label="+"
              disabled={settings.chat.textSize >= 32}
              onClick={() =>
                saveSetting(onUpdateSettings, {
                  chat: { textSize: Math.min(32, settings.chat.textSize + 1) },
                })
              }
            />
          </div>
        }
      />

      <SettingRow
        id="chat-enter"
        highlighted={highlightedId === 'chat-enter'}
        label="Enter key"
        sub="Choose whether Enter sends or inserts a new line"
        control={
          <SinkTabs
            kind="view"
            surface="panel"
            ariaLabel="Enter key behavior"
            items={[
              {
                id: 'send',
                label: 'Send',
                text: 'Send',
                selected: settings.chat.enterBehavior === 'send',
              },
              {
                id: 'newline',
                label: 'New line',
                text: 'New line',
                selected: settings.chat.enterBehavior === 'newline',
              },
            ]}
            onSelect={(id) =>
              saveSetting(onUpdateSettings, {
                chat: { enterBehavior: id as EnterBehaviorSetting },
              })
            }
          />
        }
      />

      <SettingRow
        id="chat-context-ring"
        highlighted={highlightedId === 'chat-context-ring'}
        label="Show context ring"
        sub="Display context window fullness inside the composer"
        control={
          <SinkToggle
            checked={settings.chat.showContextInComposer}
            onChange={(checked) =>
              saveSetting(onUpdateSettings, { chat: { showContextInComposer: checked } })
            }
            label="Show context ring"
          />
        }
      />

      <SettingRow
        id="chat-steps-working"
        highlighted={highlightedId === 'chat-steps-working'}
        label="Steps while working"
        sub="How inline tool steps appear in Chat during an active turn"
        control={
          <div style={{ position: 'relative' }}>
            <SinkPill
              kind="picker"
              width={140}
              label={
                STEPS_WORKING_OPTIONS.find((o) => o.value === settings.chat.stepsWhileWorking)
                  ?.label ?? 'Last 10'
              }
              open={openPicker === 'steps-working'}
              onClick={() => setOpenPicker(openPicker === 'steps-working' ? null : 'steps-working')}
            />
            {openPicker === 'steps-working' ? (
              <div style={{ position: 'absolute', top: 36, right: 0, zIndex: 250 }}>
                <SinkPopup
                  width={180}
                  ariaLabel="Steps while working"
                  onClose={() => setOpenPicker(null)}
                  items={STEPS_WORKING_OPTIONS.map((o) => ({
                    id: o.value,
                    label: o.label,
                    chosen: settings.chat.stepsWhileWorking === o.value,
                    onClick: () => {
                      setOpenPicker(null);
                      saveSetting(onUpdateSettings, { chat: { stepsWhileWorking: o.value } });
                    },
                  }))}
                />
              </div>
            ) : null}
          </div>
        }
      />

      <SettingRow
        id="chat-steps-after"
        highlighted={highlightedId === 'chat-steps-after'}
        label="Steps after turn"
        sub="Whether inline steps collapse once the turn finishes"
        control={
          <div style={{ position: 'relative' }}>
            <SinkPill
              kind="picker"
              width={140}
              label={
                STEPS_AFTER_OPTIONS.find((o) => o.value === settings.chat.stepsAfterTurn)?.label ??
                'Folded'
              }
              open={openPicker === 'steps-after'}
              onClick={() => setOpenPicker(openPicker === 'steps-after' ? null : 'steps-after')}
            />
            {openPicker === 'steps-after' ? (
              <div style={{ position: 'absolute', top: 36, right: 0, zIndex: 250 }}>
                <SinkPopup
                  width={180}
                  ariaLabel="Steps after turn"
                  onClose={() => setOpenPicker(null)}
                  items={STEPS_AFTER_OPTIONS.map((o) => ({
                    id: o.value,
                    label: o.label,
                    chosen: settings.chat.stepsAfterTurn === o.value,
                    onClick: () => {
                      setOpenPicker(null);
                      saveSetting(onUpdateSettings, { chat: { stepsAfterTurn: o.value } });
                    },
                  }))}
                />
              </div>
            ) : null}
          </div>
        }
      />

      <SettingRow
        id="chat-thinking-open"
        highlighted={highlightedId === 'chat-thinking-open'}
        label="Thinking open"
        sub="Which thinking is open by itself. A click opens or closes one."
        control={
          <div style={{ position: 'relative' }}>
            <SinkPill
              kind="picker"
              width={140}
              label={
                THINKING_OPEN_OPTIONS.find((o) => o.value === settings.chat.thinkingOpen)?.label ??
                'While thinking'
              }
              open={openPicker === 'thinking-open'}
              onClick={() => setOpenPicker(openPicker === 'thinking-open' ? null : 'thinking-open')}
            />
            {openPicker === 'thinking-open' ? (
              <div style={{ position: 'absolute', top: 36, right: 0, zIndex: 250 }}>
                <SinkPopup
                  width={180}
                  ariaLabel="Thinking open"
                  onClose={() => setOpenPicker(null)}
                  items={THINKING_OPEN_OPTIONS.map((o) => ({
                    id: o.value,
                    label: o.label,
                    chosen: settings.chat.thinkingOpen === o.value,
                    onClick: () => {
                      setOpenPicker(null);
                      saveSetting(onUpdateSettings, { chat: { thinkingOpen: o.value } });
                    },
                  }))}
                />
              </div>
            ) : null}
          </div>
        }
      />

      <SettingRow
        id="chat-failed-open"
        highlighted={highlightedId === 'chat-failed-open'}
        label="Open failed steps"
        sub="A step that fails opens by itself and shows the start of its error"
        control={
          <SinkToggle
            checked={settings.chat.failedStepsOpen}
            onChange={(checked) =>
              saveSetting(onUpdateSettings, { chat: { failedStepsOpen: checked } })
            }
            label="Open failed steps"
          />
        }
      />

      <SettingRow
        id="chat-group-harness"
        highlighted={highlightedId === 'chat-group-harness'}
        label="Group by harness"
        sub="Show Projects → Harnesses → Sessions in the sidebar"
        control={
          <SinkToggle
            checked={settings.chat.groupByHarness}
            onChange={(checked) =>
              saveSetting(onUpdateSettings, { chat: { groupByHarness: checked } })
            }
            label="Group sessions by harness"
          />
        }
      />

      <SettingRow
        id="chat-code-wrap"
        highlighted={highlightedId === 'chat-code-wrap'}
        label="Wrap code"
        sub="Long lines in code blocks wrap instead of scrolling sideways"
        control={
          <SinkToggle
            checked={settings.chat.codeWrap}
            onChange={(checked) => {
              saveSetting(onUpdateSettings, { chat: { codeWrap: checked } });
            }}
            label="Wrap code"
          />
        }
      />
    </>
  );
}
