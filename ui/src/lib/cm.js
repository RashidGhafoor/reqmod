// CodeMirror 6 setups: read-only viewer, editor, and editor-with-diff.
import {EditorState} from '@codemirror/state';
import {EditorView, lineNumbers, highlightActiveLine, highlightActiveLineGutter, keymap, drawSelection} from '@codemirror/view';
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

export function viewer(parent, doc, isJson) {
    return new EditorView({
        parent,
        state: EditorState.create({doc, extensions: [...base(isJson, doc.length), EditorState.readOnly.of(true), EditorView.editable.of(false), keymap.of(foldKeymap)]}),
    });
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
