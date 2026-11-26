// CodeMirror 6 setups: read-only viewer, editor, and editor-with-diff.
import {EditorState} from '@codemirror/state';
import {EditorView, Decoration, lineNumbers, highlightActiveLine, highlightActiveLineGutter, keymap, drawSelection} from '@codemirror/view';
import {defaultKeymap, history, historyKeymap, indentWithTab} from '@codemirror/commands';
import {syntaxHighlighting, HighlightStyle, foldGutter, foldKeymap, bracketMatching, indentOnInput} from '@codemirror/language';
import {json} from '@codemirror/lang-json';
import {unifiedMergeView} from '@codemirror/merge';
import {tags as t} from '@lezer/highlight';

const style = HighlightStyle.define([
    {tag: t.propertyName, color: 'var(--k)'},
    {tag: t.string, color: 'var(--s)'},
    {tag: t.number, color: 'var(--n)'},
    {tag: [t.bool, t.null], color: 'var(--b)'},
    {tag: [t.brace, t.squareBracket, t.separator, t.punctuation], color: 'var(--mut)'},
]);

const base = (isJson, maxSize) => [
    lineNumbers(),
    foldGutter({openText: '▾', closedText: '▸'}),
    drawSelection(),
    bracketMatching(),
    EditorView.lineWrapping,
    ...(isJson && maxSize < 2_000_000 ? [json(), syntaxHighlighting(style)] : []),
];

// markLines: 1-based line numbers to highlight (e.g. fields a rule added)
export function viewer(parent, doc, isJson, {markLines = []} = {}) {
    const ext = [...base(isJson, doc.length), EditorState.readOnly.of(true), EditorView.editable.of(false), keymap.of(foldKeymap)];
    if (markLines.length) {
        const starts = [0];
        for (let i = 0; i < doc.length; i++) if (doc.charCodeAt(i) === 10) starts.push(i + 1);
        const deco = Decoration.line({class: 'cm-ruleLine'});
        ext.push(EditorView.decorations.of(Decoration.set(markLines.filter(n => n >= 1 && n <= starts.length).sort((a, b) => a - b).map(n => deco.range(starts[n - 1])))));
    }
    return new EditorView({parent, state: EditorState.create({doc, extensions: ext})});
}

// Editable document showing inline diff against `original`.
export function editor(parent, doc, {original = null, isJson = true, onChange} = {}) {
    const ext = [
        ...base(isJson, doc.length),
        history(), highlightActiveLine(), highlightActiveLineGutter(), indentOnInput(),
        keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap, ...foldKeymap]),
        EditorView.updateListener.of(u => { if (u.docChanged) onChange?.(u.state.doc.toString()); }),
    ];
    if (original != null) ext.push(unifiedMergeView({original, mergeControls: false, highlightChanges: true, gutter: true, syntaxHighlightDeletions: true}));
    return new EditorView({parent, state: EditorState.create({doc, extensions: ext})});
}
