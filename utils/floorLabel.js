const FLOOR_NAMES = {
    gf: 'Ground floor',
    ff: 'First floor',
    sf: 'Second floor',
    th: 'Third floor',
    ft: 'Fourth floor',
};

export function formatFloorLabel(raw, { expand = false } = {}) {
    const text = String(raw || '').trim();
    if (!text) return '';
    if (!expand) return text.toUpperCase();
    return FLOOR_NAMES[text.toLowerCase()] || text.toUpperCase();
}
