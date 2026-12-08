/**
 * Differences between versions of the Shadowrun 5e system's data.
 *
 * Up to system 0.37, an item's cost is a number, its availability a string ("12R") and the essence
 * of ware sits at system.essence. From 0.38, cost, availability and essence are base/value fields
 * under system.technology, and a vehicle's availability is one too. The builders write the older
 * shape; this turns it into the newer one when the installed system uses it.
 */

/** "12R" → { base: 12, value: 12, restriction: 'restricted', label: '12R' } (the system's own reading). */
export function availabilityField(text) {
    const s = String(text ?? '').trim();
    if (s === '' || s === '0') return { base: 0, value: 0, restriction: 'none', label: '0' };
    const m = /^(\d+)([RF]?)$/i.exec(s.replace(/\([+-]\d{1,2}\)$/, ''));
    if (!m) return { base: 0, value: 0, restriction: 'none', label: s };
    const restriction = !m[2] ? 'none' : m[2].toUpperCase() === 'F' ? 'forbidden' : 'restricted';
    return { base: Number(m[1]), value: Number(m[1]), restriction, label: `${Number(m[1])}${m[2].toUpperCase()}` };
}

const pair = n => { const v = Number(n) || 0; return { base: v, value: v }; };
const isObject = v => v !== null && typeof v === 'object';

/**
 * @param {object} data creation data of an Actor or Item (changed in place)
 * @param {boolean} modern does the installed system use the 0.38 shape?
 */
export function adaptToSystem(data, modern) {
    const system = data?.system;
    if (!modern || !system) return data;
    const tech = system.technology;
    if (tech) {
        if (tech.cost !== undefined && !isObject(tech.cost)) tech.cost = pair(tech.cost);
        if (tech.availability !== undefined && !isObject(tech.availability)) tech.availability = availabilityField(tech.availability);
        if (system.essence !== undefined && !isObject(system.essence)) {
            tech.essence ??= pair(system.essence);
            delete system.essence;
        }
    }
    if (data.type === 'vehicle' && system.availability !== undefined && !isObject(system.availability)) {
        system.availability = availabilityField(system.availability);
    }
    return data;
}

/** Whether the installed system stores cost and availability as base/value fields (0.38 and later). */
export function usesTechnologyFields() {
    try {
        const field = globalThis.CONFIG?.Item?.dataModels?.weapon?.schema?.getField?.('technology.cost');
        if (field) return !!field.fields;
        return globalThis.foundry?.utils?.isNewerVersion?.(globalThis.game?.system?.version ?? '0', '0.37.99') ?? false;
    } catch { return false; }
}
