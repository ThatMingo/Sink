import { useEffect, useImperativeHandle, useLayoutEffect, useRef, forwardRef } from 'react';
import {
  Decoration,
  EditorView,
  WidgetType,
  crosshairCursor,
  drawSelection,
  highlightActiveLine,
  highlightWhitespace,
  keymap,
  lineNumbers as cmLineNumbers,
  rectangularSelection,
  type DecorationSet,
} from '@codemirror/view';
import {
  Annotation,
  Compartment,
  EditorState,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Extension,
} from '@codemirror/state';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  isolateHistory,
  toggleComment,
} from '@codemirror/commands';
import {
  HighlightStyle,
  LanguageDescription,
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { toCodeMirrorKey } from '@sink/shared';
import {
  SearchQuery,
  findNext,
  findPrevious,
  replaceAll,
  replaceNext,
  search,
  setSearchQuery,
} from '@codemirror/search';
import { tags } from '@lezer/highlight';
import type { FileDiff, ModuleSettings } from '@sink/shared';
import type { OpenEditorTab } from '../state/code-editor-store';
import { extractDiffLineHighlights, parseMergeConflicts } from '../lib/code-editor-utils';

const sinkHighlightStyle = HighlightStyle.define([
  {
    tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword, tags.moduleKeyword],
    color: 'var(--code-keyword)',
  },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: 'var(--code-string)' },
  {
    tag: [
      tags.function(tags.variableName),
      tags.definition(tags.variableName),
      tags.className,
      tags.typeName,
      tags.tagName,
    ],
    color: 'var(--code-name)',
  },
  {
    tag: [tags.attributeName, tags.propertyName, tags.number, tags.bool, tags.atom, tags.meta],
    color: 'var(--code-attribute)',
  },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
    color: 'var(--code-comment)',
  },
]);

const sinkBaseTheme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'var(--surface-1)',
    color: 'var(--code-plain)',
  },
  '.cm-scroller': {
    overflow: 'auto',
    lineHeight: '20px',
  },
  '.cm-content': {
    padding: '8px 0',
    caretColor: 'var(--text-1)',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--surface-1)',
    color: 'var(--code-line-number)',
    border: 'none',
    paddingLeft: '4px',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'transparent',
    color: 'var(--text-2)',
  },
  '.cm-activeLine': {
    backgroundColor: 'color-mix(in srgb, var(--surface-3) 38%, transparent)',
  },
  '.cm-selectionBackground, ::selection': {
    backgroundColor: 'color-mix(in srgb, var(--accent) 26%, transparent) !important',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--text-1)',
  },
  '.cm-searchMatch': {
    backgroundColor: 'var(--surface-4)',
    borderRadius: '4px',
  },
  '.cm-searchMatch-selected': {
    backgroundColor: 'var(--surface-4)',
    boxShadow: 'inset 0 0 0 2px var(--outline-focus)',
    borderRadius: '4px',
  },
  '.cm-sink-added-line': {
    backgroundColor: 'var(--code-added-line)',
  },
  '.cm-sink-removed-block': {
    backgroundColor: 'var(--code-removed-line)',
    color: 'var(--git-removed)',
    padding: '0 12px',
    whiteSpace: 'pre',
    fontFamily: 'inherit',
  },
  '.cm-sink-conflict-marker': {
    backgroundColor: 'var(--surface-3)',
    color: 'var(--text-3)',
  },
  '.cm-sink-conflict-bar': {
    display: 'flex',
    gap: '8px',
    padding: '6px 12px',
    backgroundColor: 'var(--surface-2)',
  },
  '.cm-sink-conflict-btn': {
    border: 'none',
    borderRadius: 'var(--radius-10)',
    backgroundColor: 'var(--surface-4)',
    color: 'var(--text-1)',
    fontFamily: 'var(--font-sans)',
    fontSize: '12px',
    fontWeight: '600',
    height: '26px',
    padding: '0 10px',
    cursor: 'pointer',
  },
});

const FONT_STACK: Record<string, string> = {
  'JetBrains Mono': "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
  'SF Mono': "'SF Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
  Menlo: 'Menlo, ui-monospace, SFMono-Regular, monospace',
  'Fira Code': "'Fira Code', ui-monospace, SFMono-Regular, Menlo, monospace",
  'System Mono': 'ui-monospace, SFMono-Regular, Menlo, monospace',
};

class RemovedLinesWidget extends WidgetType {
  constructor(private readonly lines: string[]) {
    super();
  }
  eq(other: RemovedLinesWidget): boolean {
    return (
      this.lines.length === other.lines.length && this.lines.every((l, i) => l === other.lines[i])
    );
  }
  toDOM(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'cm-sink-removed-block';
    for (const l of this.lines) {
      const row = document.createElement('div');
      row.textContent = `− ${l}`;
      wrap.appendChild(row);
    }
    return wrap;
  }
}

class ConflictActionWidget extends WidgetType {
  constructor(private readonly conflictIndex: number) {
    super();
  }
  eq(other: ConflictActionWidget): boolean {
    return this.conflictIndex === other.conflictIndex;
  }
  toDOM(view: EditorView): HTMLElement {
    const bar = document.createElement('div');
    bar.className = 'cm-sink-conflict-bar';
    const makeBtn = (label: string, choice: 'mine' | 'theirs' | 'both') => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cm-sink-conflict-btn';
      btn.textContent = label;
      btn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        callbacksOf.get(view)?.current.onResolveConflict(this.conflictIndex, choice);
      };
      return btn;
    };
    bar.appendChild(makeBtn('Keep mine', 'mine'));
    bar.appendChild(makeBtn('Keep theirs', 'theirs'));
    bar.appendChild(makeBtn('Keep both', 'both'));
    return bar;
  }
}

const setDecorationsEffect = StateEffect.define<DecorationSet>();
const decorationsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const eff of tr.effects) {
      if (eff.is(setDecorationsEffect)) return eff.value;
    }
    return value.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

export interface CodeMirrorFindOptions {
  search: string;
  replace: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regexp: boolean;
}

export interface CodeMirrorHandle {
  applyFind: (opts: CodeMirrorFindOptions) => { count: number; current: number };
  nextMatch: () => void;
  prevMatch: () => void;
  replaceOne: () => void;
  replaceAllMatches: () => void;
  goToLine: (line: number) => void;
  focus: () => void;
}

export interface CodeEditorShortcuts {
  save: string[];
  find: string[];
  goToLine: string[];
  commentLines: string[];
}

export interface CodeMirrorViewProps {
  /** The open file itself. Its undo steps, cursor, folds and scroll place are kept with it, never with the Panel. */
  file: OpenEditorTab;
  content: string;
  readOnly?: boolean;
  diff?: FileDiff | null;
  highlightDiff?: boolean;
  options: ModuleSettings['codeEditor'];
  onChange: (nextContent: string) => void;
  onCursorChange: (line: number, col: number) => void;
  onResolveConflict: (conflictIndex: number, choice: 'mine' | 'theirs' | 'both') => void;
  onSaveShortcut: () => void;
  onFindShortcut: () => void;
  onGoToLineShortcut: () => void;
  /** The Code Editor's own shortcuts from Settings → Keyboard. */
  shortcuts: CodeEditorShortcuts;
  onContextMenuSelection?: (info: {
    x: number;
    y: number;
    startLine: number;
    endLine: number;
    selectedText: string;
  }) => void;
}

type Callbacks = Pick<
  CodeMirrorViewProps,
  | 'onChange'
  | 'onCursorChange'
  | 'onResolveConflict'
  | 'onSaveShortcut'
  | 'onFindShortcut'
  | 'onGoToLineShortcut'
  | 'onContextMenuSelection'
>;

// An open file outlives the view that shows it, so nothing in its state may belong to one view: the options sit in
// compartments shared by all files, and a key or a change asks the view it happened in for its callbacks.
const callbacksOf = new WeakMap<EditorView, { current: Callbacks }>();
const langComp = new Compartment();
const optsComp = new Compartment();
const roComp = new Compartment();
const fontComp = new Compartment();
const keysComp = new Compartment();

/** Marks text that came from outside the view (a reload from disk, a solved conflict), not from typing. */
const fromOutside = Annotation.define<boolean>();

interface FilePlace {
  state: EditorState;
  scroll: StateEffect<unknown>;
}
const places = new WeakMap<OpenEditorTab, FilePlace>();
/** The last jump each open file made, so that coming back to it doesn't jump again. */
const lastJump = new WeakMap<OpenEditorTab, number | undefined>();

/** The smallest change from one text to the other. The cursor and the scroll place outside it stay. */
function changeBetween(from: string, to: string): { from: number; to: number; insert: string } {
  const max = Math.min(from.length, to.length);
  let start = 0;
  while (start < max && from[start] === to[start]) start += 1;
  let end = 0;
  while (end < max - start && from[from.length - 1 - end] === to[to.length - 1 - end]) end += 1;
  return { from: start, to: from.length - end, insert: to.slice(start, to.length - end) };
}

function buildShortcutKeymap(keys: CodeEditorShortcuts): Extension {
  const bind = (combos: string[], run: (view: EditorView) => boolean) =>
    combos.map((combo) => ({ key: toCodeMirrorKey(combo), run }));
  const call = (name: 'onSaveShortcut' | 'onFindShortcut' | 'onGoToLineShortcut') => {
    return (view: EditorView) => {
      callbacksOf.get(view)?.current[name]();
      return true;
    };
  };
  return keymap.of([
    ...bind(keys.save, call('onSaveShortcut')),
    ...bind(keys.find, call('onFindShortcut')),
    ...bind(keys.goToLine, call('onGoToLineShortcut')),
    ...bind(keys.commentLines, toggleComment),
  ]);
}

function buildVisualExtensions(opts: ModuleSettings['codeEditor']): Extension[] {
  const exts: Extension[] = [];
  if (opts.lineNumbers) exts.push(cmLineNumbers());
  if (opts.wordWrap) exts.push(EditorView.lineWrapping);
  if (opts.visibleWhitespace) exts.push(highlightWhitespace());
  return exts;
}

function buildFontExtension(opts: ModuleSettings['codeEditor']): Extension {
  const stack = FONT_STACK[opts.font] ?? FONT_STACK['JetBrains Mono'];
  return EditorView.theme({
    '&': {
      fontFamily: stack,
      fontSize: `${opts.textSize}px`,
    },
    '.cm-scroller': {
      fontFamily: stack,
      fontSize: `${opts.textSize}px`,
    },
  });
}

const showCursorPlace = (view: EditorView) => {
  const head = view.state.selection.main.head;
  const line = view.state.doc.lineAt(head);
  callbacksOf.get(view)?.current.onCursorChange(line.number, head - line.from + 1);
};

const newFileState = (content: string): EditorState =>
  EditorState.create({
    doc: content,
    extensions: [
      sinkBaseTheme,
      syntaxHighlighting(sinkHighlightStyle),
      history(),
      drawSelection(),
      EditorState.allowMultipleSelections.of(true),
      rectangularSelection(),
      crosshairCursor(),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      foldGutter(),
      highlightActiveLine(),
      search({ top: true }),
      decorationsField,
      langComp.of([]),
      optsComp.of([]),
      roComp.of([]),
      fontComp.of([]),
      keysComp.of([]),
      keymap.of([
        indentWithTab,
        ...closeBracketsKeymap,
        // Comment lines follows Settings → Keyboard instead of CodeMirror's own Mod-/.
        ...defaultKeymap.filter((binding) => binding.key !== 'Mod-/'),
        ...historyKeymap,
        ...foldKeymap,
      ]),
      EditorView.updateListener.of((update) => {
        if (update.transactions.some((tr) => tr.docChanged && !tr.annotation(fromOutside))) {
          callbacksOf.get(update.view)?.current.onChange(update.state.doc.toString());
        }
        if (update.selectionSet || update.docChanged) showCursorPlace(update.view);
      }),
      EditorView.domEventHandlers({
        contextmenu: (ev, view) => {
          const sel = view.state.selection.main;
          const onSelection = callbacksOf.get(view)?.current.onContextMenuSelection;
          if (sel.empty || !onSelection) return false;
          ev.preventDefault();
          const startLine = view.state.doc.lineAt(sel.from).number;
          const endLine = view.state.doc.lineAt(sel.to).number;
          const selectedText = view.state.sliceDoc(sel.from, sel.to);
          onSelection({
            x: ev.clientX,
            y: ev.clientY,
            startLine,
            endLine,
            selectedText,
          });
          return true;
        },
      }),
    ],
  });

/** Shows one open file. Give it a `key` of its own per file: another file is another view, with its own undo. */
export const CodeMirrorView = forwardRef<CodeMirrorHandle, CodeMirrorViewProps>(
  function CodeMirrorView(
    {
      file,
      content,
      readOnly = false,
      diff,
      highlightDiff = false,
      options,
      onChange,
      onCursorChange,
      onResolveConflict,
      onSaveShortcut,
      onFindShortcut,
      onGoToLineShortcut,
      shortcuts,
      onContextMenuSelection,
    },
    ref,
  ) {
    const hostRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);
    const callbacksRef = useRef<Callbacks>({
      onChange,
      onCursorChange,
      onResolveConflict,
      onSaveShortcut,
      onFindShortcut,
      onGoToLineShortcut,
      onContextMenuSelection,
    });
    callbacksRef.current = {
      onChange,
      onCursorChange,
      onResolveConflict,
      onSaveShortcut,
      onFindShortcut,
      onGoToLineShortcut,
      onContextMenuSelection,
    };

    const shortcutsKey = JSON.stringify(shortcuts);

    const rebuildDecorations = (view: EditorView, docText: string) => {
      const builder = new RangeSetBuilder<Decoration>();
      const entries: Array<{ pos: number; side: number; deco: Decoration }> = [];

      // 1. Diff highlights
      if (highlightDiff && diff?.lines && diff.lines.length > 0) {
        const { addedLines, removedBeforeLine } = extractDiffLineHighlights(diff);
        for (const [anchorLine, removedLines] of removedBeforeLine.entries()) {
          const clamped = Math.min(Math.max(1, anchorLine), view.state.doc.lines);
          const lineInfo = view.state.doc.line(clamped);
          entries.push({
            pos: lineInfo.from,
            side: -2,
            deco: Decoration.widget({
              widget: new RemovedLinesWidget(removedLines),
              block: true,
              side: -1,
            }),
          });
        }
        for (const ln of addedLines) {
          if (ln >= 1 && ln <= view.state.doc.lines) {
            const lineInfo = view.state.doc.line(ln);
            entries.push({
              pos: lineInfo.from,
              side: 0,
              deco: Decoration.line({ class: 'cm-sink-added-line' }),
            });
          }
        }
      }

      // 2. Merge conflict markers & Keep mine / Keep theirs / Keep both buttons
      const conflicts = parseMergeConflicts(docText);
      for (const c of conflicts) {
        if (c.startLine <= view.state.doc.lines) {
          const startInfo = view.state.doc.line(c.startLine);
          entries.push({
            pos: startInfo.from,
            side: -3,
            deco: Decoration.widget({
              widget: new ConflictActionWidget(c.index),
              block: true,
              side: -1,
            }),
          });
          entries.push({
            pos: startInfo.from,
            side: 0,
            deco: Decoration.line({ class: 'cm-sink-conflict-marker' }),
          });
        }
        if (c.sepLine <= view.state.doc.lines) {
          const sepInfo = view.state.doc.line(c.sepLine);
          entries.push({
            pos: sepInfo.from,
            side: 0,
            deco: Decoration.line({ class: 'cm-sink-conflict-marker' }),
          });
        }
        if (c.endLine <= view.state.doc.lines) {
          const endInfo = view.state.doc.line(c.endLine);
          entries.push({
            pos: endInfo.from,
            side: 0,
            deco: Decoration.line({ class: 'cm-sink-conflict-marker' }),
          });
        }
      }

      entries.sort((a, b) => a.pos - b.pos || a.side - b.side);
      for (const e of entries) {
        builder.add(e.pos, e.pos, e.deco);
      }
      view.dispatch({ effects: setDecorationsEffect.of(builder.finish()) });
    };

    // One view for as long as this file is shown. What the file remembers waits in `places` for the next view.
    useLayoutEffect(() => {
      const host = hostRef.current;
      if (!host) return;
      const place = places.get(file);
      const view = new EditorView({
        state: (place?.state ?? newFileState(content)).update({
          effects: [
            optsComp.reconfigure(buildVisualExtensions(options)),
            fontComp.reconfigure(buildFontExtension(options)),
            roComp.reconfigure(EditorState.readOnly.of(readOnly)),
            keysComp.reconfigure(buildShortcutKeymap(shortcuts)),
          ],
        }).state,
        scrollTo: place?.scroll as ReturnType<EditorView['scrollSnapshot']> | undefined,
        parent: host,
      });
      viewRef.current = view;
      callbacksOf.set(view, callbacksRef);
      showCursorPlace(view);

      return () => {
        places.set(file, { state: view.state, scroll: view.scrollSnapshot() });
        view.destroy();
        viewRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps -- the effects below keep the view up to date
    }, [file]);

    // Text that changed outside this view: a reload from disk, a solved conflict, the other half of a split
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      const current = view.state.doc.toString();
      if (current !== content) {
        view.dispatch({
          changes: changeBetween(current, content),
          annotations: [fromOutside.of(true), isolateHistory.of('full')],
        });
      }
      rebuildDecorations(view, content);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [content, diff, highlightDiff]);

    // Load language dynamically for filePath
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      let cancelled = false;
      const desc = LanguageDescription.matchFilename(languages, file.path);
      if (!desc) {
        view.dispatch({ effects: langComp.reconfigure([]) });
        return;
      }
      desc
        .load()
        .then((support) => {
          if (!cancelled && viewRef.current === view) {
            view.dispatch({ effects: langComp.reconfigure(support) });
          }
        })
        .catch(() => {
          // ignore language load error
        });
      return () => {
        cancelled = true;
      };
    }, [file.path]);

    // Reconfigure Code Editor Module options live
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: [
          optsComp.reconfigure(buildVisualExtensions(options)),
          fontComp.reconfigure(buildFontExtension(options)),
        ],
      });
    }, [options]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({ effects: keysComp.reconfigure(buildShortcutKeymap(shortcuts)) });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [shortcutsKey]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({ effects: roComp.reconfigure(EditorState.readOnly.of(readOnly)) });
    }, [readOnly]);

    // Jump to line when requested
    const { jumpLine, jumpNonce } = file;
    useEffect(() => {
      const view = viewRef.current;
      if (!view || !jumpLine || jumpLine < 1 || lastJump.get(file) === jumpNonce) return;
      lastJump.set(file, jumpNonce);
      const clamped = Math.min(jumpLine, view.state.doc.lines);
      const lineInfo = view.state.doc.line(clamped);
      view.dispatch({
        selection: { anchor: lineInfo.from },
        effects: EditorView.scrollIntoView(lineInfo.from, { y: 'center' }),
      });
    }, [file, jumpLine, jumpNonce]);

    const wantsFocus = Boolean(file.wantsFocus);
    useEffect(() => {
      if (!wantsFocus) return;
      file.wantsFocus = false;
      viewRef.current?.focus();
    }, [file, wantsFocus]);

    useImperativeHandle(ref, () => ({
      applyFind(opts) {
        const view = viewRef.current;
        if (!view) return { count: 0, current: 0 };
        const q = new SearchQuery({
          search: opts.search,
          replace: opts.replace,
          caseSensitive: opts.caseSensitive,
          wholeWord: opts.wholeWord,
          regexp: opts.regexp,
        });
        view.dispatch({ effects: setSearchQuery.of(q) });
        if (!opts.search || !q.valid) return { count: 0, current: 0 };
        let count = 0;
        let current = 0;
        const head = view.state.selection.main.from;
        try {
          const cursor = q.getCursor(view.state.doc);
          let next = cursor.next();
          while (!next.done && count < 5000) {
            count += 1;
            if (current === 0 && next.value.from >= head) {
              current = count;
            }
            next = cursor.next();
          }
          if (count > 0 && current === 0) current = 1;
        } catch {
          return { count: 0, current: 0 };
        }
        return { count, current };
      },
      nextMatch() {
        if (viewRef.current) findNext(viewRef.current);
      },
      prevMatch() {
        if (viewRef.current) findPrevious(viewRef.current);
      },
      replaceOne() {
        if (viewRef.current) replaceNext(viewRef.current);
      },
      replaceAllMatches() {
        if (viewRef.current) replaceAll(viewRef.current);
      },
      goToLine(line) {
        const view = viewRef.current;
        if (!view || line < 1) return;
        const clamped = Math.min(line, view.state.doc.lines);
        const lineInfo = view.state.doc.line(clamped);
        view.dispatch({
          selection: { anchor: lineInfo.from },
          effects: EditorView.scrollIntoView(lineInfo.from, { y: 'center' }),
        });
        view.focus();
      },
      focus() {
        viewRef.current?.focus();
      },
    }));

    return (
      <div
        ref={hostRef}
        style={{
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          width: '100%',
          height: '100%',
          overflow: 'hidden',
          background: 'var(--surface-1)',
        }}
      />
    );
  },
);
