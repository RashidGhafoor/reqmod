// Menu builders shared by the top bar, rows and the details pane.
import {st, toast} from './store.svelte.js';
import {call} from './api.js';

export const run = (m, p) => call(m, p).catch(e => { toast(e.message, 'error'); throw e; });
const quiet = (m, p) => run(m, p).catch(() => {});

export function openMenu(e, items, opts = {}) {
    const el = e.currentTarget?.getBoundingClientRect?.();
    const anchored = opts.anchor !== false && el && e.type !== 'contextmenu';
    st.menu = {
        x: anchored ? (opts.alignRight ? el.right - (opts.minWidth || 220) : el.left) : e.clientX,
        y: anchored ? el.bottom + 4 : e.clientY,
        items,
        minWidth: opts.minWidth,
    };
}

export function editUrl(entry = {name: '', url: ''}) {
    st.urlDialog = {id: entry.id, name: entry.name || '', url: entry.url || ''};
}

function urlItems(open, heading) {
    const urls = st.settings.urls;
    return [
        ...(urls.length ? [{heading}] : []),
        ...urls.map(u => ({
            label: u.name, sub: u.url.replace(/^https?:\/\//, '').replace(/\/$/, ''),
            run: () => open(u.url),
            actions: [
                {label: '✎', title: `Edit ${u.name}`, run: () => editUrl(u)},
                {label: '✕', title: `Remove ${u.name}`, run: () => quiet('deleteUrl', {id: u.id})},
            ],
        })),
        {label: '+ Save a URL…', run: () => editUrl()},
    ];
}

export const launchMenuItems = () => urlItems(url => quiet('launch', {url}), 'Open Chrome with');

export function statusMenuItems(onReset) {
    return [
        ...urlItems(url => quiet('newTab', {url}), 'Open in a new tab'),
        {sep: true},
        {label: 'Reset profile…', danger: true, run: onReset},
    ];
}
