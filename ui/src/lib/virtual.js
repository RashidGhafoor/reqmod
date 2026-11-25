// Virtual list math for rows of two fixed heights (group headers + requests).
export function layout(items, heightOf) {
    const offsets = new Float64Array(items.length + 1);
    for (let i = 0; i < items.length; i++) offsets[i + 1] = offsets[i] + heightOf(items[i]);
    return offsets;
}

export function range(offsets, scrollTop, viewport, overscan = 8) {
    const n = offsets.length - 1;
    let lo = 0, hi = n;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (offsets[mid + 1] <= scrollTop) lo = mid + 1; else hi = mid;
    }
    const start = Math.max(0, lo - overscan);
    let end = lo;
    while (end < n && offsets[end] < scrollTop + viewport) end++;
    return [start, Math.min(n, end + overscan)];
}
