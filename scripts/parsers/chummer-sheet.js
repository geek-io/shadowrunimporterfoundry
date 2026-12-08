/**
 * Character sheets printed by Chummer5a (its default "Shadowrun 5" sheet, saved as a PDF).
 *
 * The PDF reader lays these pages out on a fixed-width grid (see gridText in app/pdf.js), so every
 * table cell keeps its column:
 *
 *   NAME:        Jane Doe as "Sample"
 *   METATYPE:    Human                         AGE:   28
 *   ...
 *   PHYSICAL ATTRIBUTES      MENTAL ATTRIBUTES      SPECIAL ATTRIBUTES      INITIATIVE
 *   BODY: 5                  CHARISMA: 3            EDGE: 2                 INITIATIVE: 9 +1D6
 *   ...
 *   SKILL            RTG  POOL    SKILL            RTG  POOL    SKILL          RTG  POOL
 *   Pistols AGI       6    13     Perception INT    4    9      English INT       Native
 *   ...
 *   QUALITY / POWER / SPELL / IMPLANT / ARMOR / WEAPON / NAME RTG QTY / DEVICE / VEHICLE / LIFESTYLE tables
 *
 * Each sheet becomes one player character (not an NPC) with its skills, qualities, ware, armor,
 * weapons, gear, spells and powers; its vehicles and drones become vehicle actors.
 */
import { tidyName, skillKey, toNumber } from './common.js';
import { parseStatTokens } from './fields.js';
import { isBioware, METATYPES, vehicleTypeFromText } from './types.js';

const SOURCE = /^[A-Z][A-Za-z0-9]{0,4} \d{1,3}$/;            // "SR5 428", "RG 70", "R5 130"
const ATTR_CODE = /^(BOD|AGI|REA|STR|CHA|INT|LOG|WIL|EDG|MAG|RES|DEP)(?:\s*[+-]\s*\d+)?$/;
const ATTR_NAMES = {
    BODY: 'body', AGILITY: 'agility', REACTION: 'reaction', STRENGTH: 'strength', CHARISMA: 'charisma',
    INTUITION: 'intuition', LOGIC: 'logic', WILLPOWER: 'willpower', EDGE: 'edge', ESSENCE: 'essence',
    MAGIC: 'magic', RESONANCE: 'resonance',
};
const ATTR_BY_CODE = { BOD: 'body', AGI: 'agility', REA: 'reaction', STR: 'strength', CHA: 'charisma', INT: 'intuition', LOG: 'logic', WIL: 'willpower', MAG: 'magic', RES: 'resonance' };
const SKILL_CATEGORY = /^(?:(?:Combat|Physical|Social|Technical|Vehicle|Magical|Pseudo-Magical|Resonance) Active|Skill Groups|Language|Interest|Professional|Street|Academic)$/;

/** The cells of a grid line: text separated by two or more spaces, with the column each starts at. */
function cells(line) {
    const out = [];
    for (const m of String(line ?? '').matchAll(/\S(?:.*?\S)??(?=\s{2,}|\s*$)/g)) out.push({ text: m[0], col: m.index });
    return out;
}
const flat = line => cells(line).map(c => c.text).join(' ');

/** Is this where a sheet starts ("NAME:" with "METATYPE:" under it)? */
const isSheetStart = (lines, i) => /^\s*NAME:(\s|$)/.test(lines[i]) && lines.slice(i + 1, i + 4).some(l => /^\s*METATYPE:/.test(l));

/**
 * @param {string[]} lines
 * @returns {{start:number, end:number}[]}
 */
export function findChummerSheets(lines) {
    const starts = [];
    for (let i = 0; i < lines.length; i++) if (isSheetStart(lines, i)) starts.push(i);
    return starts.map((s, n) => {
        // The alias printed large above "NAME:" belongs to the sheet.
        let start = s;
        for (let k = s - 1; k >= Math.max(0, s - 2); k--) if (lines[k].trim()) { start = k; break; }
        if (n > 0 && start < starts[n - 1]) start = s;
        return { start, nameLine: s };
    }).map((b, n, all) => ({ start: b.start, end: n + 1 < all.length ? all[n + 1].start : lines.length }));
}

/** Table titles: the first words of a header line → section key. */
const HEADERS = [
    ['skills', /^SKILL RTG\b/],
    ['qualities', /^QUALITY\b/],
    ['martial', /^MARTIAL ART$/],
    ['powers', /^POWER RATING\b/],
    ['tradition', /^TRADITION DRAIN\b/],
    ['spells', /^SPELL TYPE\b/],
    ['spirits', /^SPIRIT FORCE\b/],
    ['critter', /^CRITTER POWER\b/],
    ['forms', /^COMPLEX FORM\b/],
    ['sprites', /^SPRITE\b/],
    ['programs', /^(?:AI )?PROGRAM\b/],
    ['resist', /^RESISTANCE\b/],
    ['ware', /^IMPLANT ESSENCE\b/],
    ['armor', /^ARMOR VALUE\b/],
    ['ranged', /^WEAPON POOL\b.*\bMODE\b/],
    ['melee', /^WEAPON POOL\b/],
    ['gear', /^NAME RTG QTY\b/],
    ['devices', /^DEVICE CATEGORY\b/],
    ['vehicle', /^VEHICLE HANDLING\b/],
    ['lifestyle', /^LIFESTYLE LEVEL\b/],
    ['contacts', /^CONTACT\b/],
    ['sins', /^(?:SIN|LICENSE|IDENTIT)/],
    ['notes', /^Notes$/],
];
function headerOf(line) {
    const t = flat(line);
    if (!t || (/[a-z]/.test(t) && t !== 'Notes')) return null;
    for (const [key, re] of HEADERS) if (re.test(t)) return key;
    return null;
}

const item = (type, name, fields = {}) => {
    const n = tidyName(name);
    for (const k of Object.keys(fields)) if (fields[k] === undefined || fields[k] === '') delete fields[k];
    return { documentName: 'Item', type, name: n.charAt(0).toUpperCase() + n.slice(1), fields, hint: {}, lookup: true };
};

/** A table row: its cells, with the trailing book reference ("SR5 428") taken off. */
function rowOf(line) {
    const cs = cells(line);
    let source;
    if (cs.length > 1 && SOURCE.test(cs[cs.length - 1].text)) source = cs.pop().text;
    // The reference may be glued to the cell before it ("10 SR5 447").
    else if (cs.length) {
        const m = /^(.*\S)\s+([A-Z][A-Za-z0-9]{0,4} \d{1,3})$/.exec(cs[cs.length - 1].text);
        if (m && cs.length > 1) { cs[cs.length - 1].text = m[1]; source = m[2]; }
    }
    return { cs, source };
}
const pageOf = source => (source ? source.replace(/^(\S+) (\d+)$/, '$1 p. $2') : undefined);

/** "Wired Reflexes 3" → name and rating. */
function nameRating(text) {
    const m = /^(.*\S)\s+(\d+)$/.exec(text);
    return m ? { name: m[1], rating: Number(m[2]) } : { name: text, rating: undefined };
}

/**
 * @param {string[]} lines the lines of one sheet
 * @returns {object[]} the character record, then one vehicle record per vehicle or drone
 */
export function parseChummerSheet(lines) {
    const warnings = [];
    const record = {
        documentName: 'Actor', type: 'character', name: '',
        fields: { attributes: {}, initiative: {}, npc: false },
        skills: [], children: [], warnings, raw: lines.join('\n'),
    };
    const f = record.fields;
    const vehicles = [];
    const base = Math.min(...lines.filter(l => l.trim()).map(l => l.search(/\S/)));
    const indent = line => line.search(/\S/) - base;

    /* ---- Personal data: "LABEL:  value" pairs above the attributes ---- */
    const attrAt = lines.findIndex(l => /PHYSICAL ATTRIBUTES/.test(l));
    const info = {};
    for (const line of lines.slice(0, attrAt < 0 ? 14 : attrAt)) {
        const cs = cells(line);
        for (let i = 0; i + 1 < cs.length; i++) {
            const label = /^([A-Z][A-Z /]+):$/.exec(cs[i].text);
            if (label && !/:$/.test(cs[i + 1].text)) { info[label[1]] = cs[i + 1].text; i++; }
        }
    }
    const alias = /\bas\s+["“](.+?)["”]\s*$/.exec(info.NAME ?? '');
    const realName = (info.NAME ?? '').replace(/\s+as\s+["“].+?["”]\s*$/, '').trim();
    record.name = tidyName(alias ? alias[1] : realName || 'Unnamed');
    const meta = /(human|elf|dwarf|ork|orc|troll)/i.exec(info.METATYPE ?? '');
    if (meta) f.metatype = METATYPES[meta[1].toLowerCase()];
    if (info.METATYPE && (!meta || info.METATYPE.toLowerCase() !== meta[1].toLowerCase())) f.metavariant = info.METATYPE;
    if (info.MOVEMENT) f.movement = info.MOVEMENT;
    if (info.NUYEN) f.nuyen = Math.max(0, toNumber(info.NUYEN.replace(/[¥,]/g, ''), 0));
    if (info.KARMA) f.karma = Math.max(0, toNumber(info.KARMA, 0));
    const personal = [
        alias && realName ? `Name: ${realName}` : '',
        ...['SEX', 'AGE', 'HEIGHT', 'WEIGHT', 'HAIR', 'EYES', 'SKIN'].map(k => (info[k] ? `${k[0]}${k.slice(1).toLowerCase()}: ${info[k]}` : '')),
        ...[['STREET CRED', 'Street Cred'], ['NOTORIETY', 'Notoriety']].map(([k, l]) => (info[k] && info[k] !== '0' ? `${l}: ${info[k]}` : '')),
    ].filter(Boolean);
    if (personal.length) f.description = personal.join(', ');

    /* ---- Attributes, initiative, limits ---- */
    const head = lines.slice(Math.max(0, attrAt), Math.max(0, attrAt) + 16).join('\n');
    for (const m of head.matchAll(/\b(BODY|AGILITY|REACTION|STRENGTH|CHARISMA|INTUITION|LOGIC|WILLPOWER|EDGE|ESSENCE|MAGIC|RESONANCE):\s*(\d+(?:\.\d+)?)(?:\s*\(\s*(\d+)\s*\))?/g)) {
        const v = { base: Number(m[2]) };
        if (m[3] !== undefined && Number(m[3]) !== v.base) v.augmented = Number(m[3]);
        f.attributes[ATTR_NAMES[m[1]]] ??= v;
    }
    const init = (label, mode) => {
        const m = new RegExp(`(?:^|\\s{2})${label}:\\s*(\\d+)\\s*\\+\\s*(\\d+)\\s*D6`, 'm').exec(head.replace(/\n\s+(\+\d+D6)/g, ' $1'));
        if (m) f.initiative[mode] = { base: Number(m[1]), dice: Number(m[2]) };
    };
    init('INITIATIVE', 'meatspace');
    init('ASTRAL INITIATIVE', 'astral');
    const limits = {};
    for (const m of lines.join('\n').matchAll(/\b(PHYSICAL|MENTAL|SOCIAL|ASTRAL) LIMIT:\s*(\d+)/g)) limits[m[1].toLowerCase()] ??= Number(m[2]);
    if (Object.keys(limits).length) f.limits = limits;
    if (!Object.keys(f.attributes).length) warnings.push('No attributes found on the character sheet.');

    /* ---- Tables ---- */
    const sections = [];
    let cur = null;
    lines.forEach((line, i) => {
        if (!line.trim()) return;
        const key = headerOf(line);
        // Weapons mounted on a vehicle are printed, indented, under it: they stay with the vehicle.
        if (key && !(cur?.key === 'vehicle' && indent(line) > 0 && key !== 'vehicle')) {
            cur = { key, header: line, above: lines[i - 1] ?? '', rows: [] };
            sections.push(cur);
            return;
        }
        if (cur) cur.rows.push(line);
    });

    const subText = rows => rows.map(r => r.trim()).join(' ').replace(/\s+/g, ' ').replace(/;\s*$/, '').trim();
    /** Rows with their indented lines (accessories, plug-ins) collected under them. */
    const grouped = rows => {
        const out = [];
        for (const line of rows) {
            if (indent(line) > 0 && out.length) out[out.length - 1].sub.push(line);
            else out.push({ line, sub: [] });
        }
        return out;
    };

    const notes = [];
    for (const sec of sections) {
        switch (sec.key) {
            case 'skills': readSkills(sec, record); break;
            case 'qualities':
                for (const line of sec.rows) {
                    // The damage tracks are printed to the right of this table: the row ends at its book reference.
                    const all = cells(line);
                    const at = all.findIndex((c, k) => k > 0 && SOURCE.test(c.text));
                    const cs = at > 0 ? all.slice(0, at) : [];
                    const source = at > 0 ? all[at].text : undefined;
                    if (!source || !cs.length || cs[0].col - base > 1) continue;      // descriptions and the damage tracks beside them
                    const m = /^(.*?):\s*(\d+)$/.exec(cs[0].text);
                    record.children.push(item('quality', m ? m[1] : cs[0].text.replace(/:\s*$/, ''), { rating: m ? Number(m[2]) : undefined, source: pageOf(source) }));
                }
                break;
            case 'martial':
                for (const g of grouped(sec.rows)) {
                    const { cs } = rowOf(g.line);
                    if (cs[0]) notes.push(`Martial art: ${cs[0].text}${g.sub.length ? ` (${g.sub.map(s => s.trim()).join(', ')})` : ''}`);
                }
                break;
            case 'powers':
                for (const line of sec.rows) {
                    const { cs, source } = rowOf(line);
                    if (!source || !cs.length) continue;
                    const pp = /^([\d.]+)/.exec(cs[cs.length - 1].text)?.[1];
                    const rating = cs.length >= 3 && /^\d+$/.test(cs[1].text) ? Number(cs[1].text) : undefined;
                    record.children.push(item('adept_power', cs[0].text, { rating, pp, source: pageOf(source) }));
                }
                break;
            case 'tradition': {
                let mode = '';
                for (const line of sec.rows) {
                    const { cs, source } = rowOf(line);
                    const t = flat(line);
                    const grade = /^INITIATE GRADE:\s*(\d+)/.exec(t);
                    if (grade) { f.initiation = Number(grade[1]); continue; }
                    if (/^(Arts|Metamagics|Enhancements|Enchantments|Rituals)$/.test(t)) { mode = t; continue; }
                    if (!cs.length || !source) continue;
                    if (mode === 'Metamagics') record.children.push(item('metamagic', cs[0].text, { source: pageOf(source) }));
                    else if (!mode && !f.tradition) {
                        f.tradition = cs[0].text;
                        // "WIL + LOG (13)": the second attribute resists drain with Willpower.
                        const drain = /\+\s*([A-Z]{3})\b/.exec(cs[1]?.text ?? '');
                        if (drain && ATTR_BY_CODE[drain[1]]) f.drainAttribute = ATTR_BY_CODE[drain[1]];
                    }
                }
                break;
            }
            case 'spells': {
                let category = '';
                for (const line of sec.rows) {
                    const { cs, source } = rowOf(line);
                    if (cs.length === 1 && !source) { category = cs[0].text; continue; }      // "Combat Spells"
                    if (cs.length < 3) continue;
                    const [name, type, range, ...rest] = cs.map(c => c.text);
                    const ritual = /^rituals?$/i.test(category);
                    // After the range: damage (or "-"), duration, drain ("F-3") and the kind ("Direct", "Active").
                    const drain = rest.find(x => /^F(?:\s*[+-]\s*\d+)?$/.test(x));
                    const duration = rest.find(x => /^(Instantaneous|Sustained|Permanent|Special)$/i.test(x));
                    const damage = rest[0] && rest[0] !== '-' && rest[0] !== duration ? rest[0] : undefined;
                    const kind = rest[rest.length - 1] !== drain && rest[rest.length - 1] !== duration ? rest[rest.length - 1] : undefined;
                    record.children.push(item(ritual ? 'ritual' : 'spell', name, {
                        category: ritual ? undefined : category.replace(/\s+Spells?$/i, ''), type,
                        range: /line of sight/i.test(range) ? `LOS${/area/i.test(range) ? ' (A)' : ''}` : /^touch/i.test(range) ? `T${/area/i.test(range) ? ' (A)' : ''}` : range,
                        duration: duration && !/special/i.test(duration) ? duration[0].toUpperCase() : undefined,
                        drain: drain?.replace(/\s+/g, ''), damage, descriptors: kind && kind !== damage ? kind : undefined, source: pageOf(source),
                    }));
                }
                break;
            }
            case 'spirits':
                for (const line of sec.rows) {
                    const cs = cells(line);
                    if (cs.length >= 3) notes.push(`${/unbound/i.test(cs[3]?.text ?? '') ? 'Spirit' : 'Bound spirit'}: ${cs[0].text} (Force ${cs[1].text}, ${cs[2].text} services)`);
                }
                break;
            case 'critter':
                for (const line of sec.rows) {
                    const { cs, source } = rowOf(line);
                    if (!source || cs.length < 2) continue;
                    record.children.push(item('critter_power', cs[0].text, { category: cs[1].text, type: /^[PM]$/.test(cs[2]?.text ?? '') ? cs[2].text : undefined, source: pageOf(source) }));
                }
                break;
            case 'forms':
                for (const line of sec.rows) {
                    const { cs, source } = rowOf(line);
                    if (source && cs.length) record.children.push(item('complex_form', cs[0].text, { fade: cs.map(c => c.text).find(x => /^L(?:[+-]\d+)?$/.test(x)), source: pageOf(source) }));
                }
                break;
            case 'ware':
                for (const g of grouped(sec.rows)) {
                    const { cs, source } = rowOf(g.line);
                    if (cs.length < 2) continue;
                    const { name, rating } = nameRating(cs[0].text);
                    const grade = cs[2]?.text;
                    record.children.push(item(isBioware(name) ? 'bioware' : 'cyberware', name, {
                        rating, essence: cs[1].text, grade: grade && !/^(none|standard)$/i.test(grade) ? grade : undefined,
                        notes: subText(g.sub) || undefined, source: pageOf(source),
                    }));
                }
                break;
            case 'armor':
                for (const g of grouped(sec.rows)) {
                    const { cs, source } = rowOf(g.line);
                    if (cs.length < 2 || /^Total of equipped/i.test(cs[0].text)) continue;
                    record.children.push(item('armor', cs[0].text, { armor: cs[1].text.split('/')[0], notes: subText(g.sub) || undefined, source: pageOf(source) }));
                }
                break;
            case 'ranged':
            case 'melee':
                readWeapons(sec, sec.key === 'ranged').forEach(w => record.children.push(w));
                break;
            case 'gear': readGear(sec, record); break;
            case 'devices':
                for (const g of grouped(sec.rows)) {
                    const { cs, source } = rowOf(g.line);
                    if (cs.length < 3) continue;
                    const nums = cs.slice(2).map(c => c.text).join(' ').match(/\d+/g) ?? [];
                    const category = /deck/i.test(cs[1].text) ? 'cyberdeck' : /rigger|rcc/i.test(cs[1].text) ? 'rcc' : 'commlink';
                    record.children.push(item('device', cs[0].text, {
                        category, rating: nums[0], attack: nums[1], sleaze: nums[2], data_processing: nums[3], firewall: nums[4],
                        notes: subText(g.sub) || undefined, source: pageOf(source),
                    }));
                }
                break;
            case 'vehicle': {
                const v = readVehicle(sec, grouped, subText);
                if (v) vehicles.push(v);
                break;
            }
            case 'lifestyle':
                for (const g of grouped(sec.rows)) {
                    const { cs, source } = rowOf(g.line);
                    if (cs.length < 2) continue;
                    record.children.push(item('lifestyle', cs[0].text, { type: cs[1].text, cost: cs[2]?.text.replace(/[¥,]/g, ''), notes: [cs[3]?.text, subText(g.sub)].filter(Boolean).join('; ') || undefined, source: pageOf(source) }));
                }
                break;
            case 'contacts':
                for (const line of sec.rows) {
                    const cs = cells(line);
                    if (cs.length < 2 || indent(line) > 0) continue;
                    const nums = cs.slice(1).map(c => c.text).filter(x => /^\d+$/.test(x));
                    record.children.push(item('contact', cs[0].text, { type: cs.slice(1).map(c => c.text).find(x => /[A-Za-z]{3}/.test(x)), connection: nums[0], loyalty: nums[1] }));
                }
                break;
            case 'notes': {
                const text = sec.rows.map(r => r.trim()).join('\n').trim();
                if (text) notes.push(text);
                break;
            }
            default: break;
        }
    }
    if (notes.length) f.notes = notes.join('\n\n');
    // Grenades and the like are listed with the weapons and again, with their number, with the gear.
    const weaponNames = new Map(record.children.filter(c => c.type === 'weapon').map(c => [c.name.toLowerCase(), c]));
    record.children = record.children.filter(c => {
        const w = c.type !== 'weapon' && c._gear ? weaponNames.get(c.name.toLowerCase()) : null;
        if (w) { w.fields.quantity ??= c.fields.quantity; return false; }
        return true;
    });
    for (const c of record.children) delete c._gear;
    for (const v of vehicles) v.fields.description = [`Belongs to ${record.name}`, v.fields.description].filter(Boolean).join('. ');
    return [record, ...vehicles];
}

/** Three tables side by side: two of active skills, one of knowledge skills and languages. */
function readSkills(sec, record) {
    const starts = cells(sec.header).filter(c => c.text === 'SKILL').map(c => c.col);
    if (!starts.length) return;
    // Which columns sit under "KNOWLEDGE SKILLS".
    const knowledgeCol = cells(sec.above).find(c => /KNOWLEDGE/.test(c.text))?.col ?? Infinity;
    const columnOf = col => { let n = 0; starts.forEach((s, i) => { if (col >= s - 2) n = i; }); return n; };
    const columns = starts.map(() => []);
    for (const line of sec.rows) {
        const per = starts.map(() => []);
        for (const c of cells(line)) per[columnOf(c.col)].push(c);
        per.forEach((cs, i) => { if (cs.length) columns[i].push({ text: cs.map(c => c.text).join(' '), indent: cs[0].col - starts[i] }); });
    }
    columns.forEach((rows, i) => {
        const knowledge = i + 1 < starts.length ? knowledgeCol >= starts[i] - 4 && knowledgeCol < starts[i + 1] - 4 : knowledgeCol >= starts[i] - 4;
        let category = '';
        let last = null;          // the skill being read; its name or attribute may carry on below it
        let pending = '';         // the start of a name whose rating is on its next line
        for (const row of rows) {
            let t = row.text;
            if (/^\*/.test(t)) continue;                                      // "* Firearms 6": skill groups, already listed skill by skill
            if (SKILL_CATEGORY.test(t)) { category = t; last = null; pending = ''; continue; }
            if (category === 'Skill Groups') continue;
            if (ATTR_CODE.test(t)) { if (last) last.done = true; continue; }  // the attribute, wrapped under the name
            const spec = /^\((.+?)\s*\+\s*\d+\)$/.exec(t);
            if (spec && last) { last.skill.specs.push(...spec[1].split(/\s*,\s*/)); continue; }
            const m = /^(.*?)\s+(\d+|Native|N)(?:\s+\d+)?$/.exec(t);
            if (!m) {
                // A name carried on from the row above, or one that starts here and has its rating below.
                if (last && !last.done) last.skill.name = `${last.skill.name} ${t.replace(/\s+(?:BOD|AGI|REA|STR|CHA|INT|LOG|WIL|EDG|MAG|RES)(?:\s*[+-]\s*\d+)?$/, m2 => { last.done = true; return ''; })}`.trim();
                else pending = `${pending} ${t}`.trim();
                continue;
            }
            let name = `${pending} ${m[1]}`.trim();
            pending = '';
            const attr = /\s+(BOD|AGI|REA|STR|CHA|INT|LOG|WIL|EDG|MAG|RES)(?:\s*[+-]\s*\d+)?$/.exec(name);
            if (attr) name = name.slice(0, attr.index);
            const native = /^N/.test(m[2]);
            const skill = { name, rating: native ? 0 : Number(m[2]), specs: [] };
            if (knowledge) {
                const language = category === 'Language';
                Object.assign(skill, { category: language ? 'language' : 'knowledge', native: native || undefined,
                    knowledgeType: language ? undefined : ({ Interest: 'interests', Professional: 'professional', Academic: 'academic', Street: 'street' }[category] ?? 'street') });
            } else {
                const key = skillKey(name);
                Object.assign(skill, { key, category: 'active' });
                if (!key) record.warnings.push(`Skill "${name}" is not a standard active skill; imported as a custom skill.`);
            }
            record.skills.push(skill);
            last = { skill, done: !!attr };
        }
        // A knowledge skill's key is looked up once its whole name is known.
    });
    for (const s of record.skills) if (s.category === 'active' && !s.key) s.key = skillKey(s.name);
}

/** Ranged and melee weapon tables. Under each ranged weapon: its range table, then its accessories. */
function readWeapons(sec, ranged) {
    const out = [];
    let cur = null;
    let rangeNext = false;
    const accessories = [];
    const close = () => { if (cur && accessories.length) cur.fields.notes = accessories.splice(0).join(' ').replace(/\s+/g, ' ').replace(/;\s*$/, ''); accessories.length = 0; };
    for (const line of sec.rows) {
        const { cs, source } = rowOf(line);
        if (!cs.length) continue;
        if (cs[0].text === 'Under:' && cs[1]) { cs[1].text = `Under: ${cs[1].text}`; cs.shift(); }
        if (cs[0].text === 'RANGE') { rangeNext = true; continue; }
        if (rangeNext) {                                                      // "Assault Rifles  0-25  26-150 ..."
            rangeNext = false;
            if (cur && !/^\d/.test(cs[0].text) && !cur.fields.category) cur.fields.category = cs[0].text.replace(/s$/, '');
            continue;
        }
        const under = /^Under:\s*/.test(cs[0].text);
        // A weapon row has its numbers in cells after the name; accessory lines are one long cell.
        const statCells = cs.slice(1).filter(c => /\d|^-$|^Grenade$/.test(c.text));
        if (source && statCells.length >= 3) {
            close();
            const v = cs.slice(1).map(c => c.text);
            const name = cs[0].text.replace(/^Under:\s*/, '');
            // pool, accuracy, damage, AP, then mode / RC / ammo (ranged) or reach (melee).
            const [, acc, dmg, ap, ...rest] = v;
            const stats = [`Acc ${acc}`, `DV ${dmg}`, `AP ${ap}`];
            let mode, rc, ammo, reach;
            if (ranged) {
                const joined = rest.join(' ');
                mode = /\b((?:SS|SA|BF|FA)(?:\/(?:SS|SA|BF|FA))*)\b/.exec(joined)?.[1];
                const after = (mode ? joined.replace(mode, '') : joined).trim().split(/\s+(?![(\d]*\))/).filter(Boolean);
                ammo = after.pop();
                rc = after.join(' ') || undefined;
                if (mode) stats.push(mode);
                if (rc) stats.push(`RC ${rc}`);
                if (ammo) stats.push(/\(/.test(ammo) ? ammo : `${ammo}(m)`);
            } else if (rest[0] !== undefined) { reach = rest[0]; stats.push(`Reach ${reach}`); }
            // Grenades have no mode and a count in place of an ammunition capacity.
            if (ranged && !mode && !/\(/.test(ammo ?? '')) stats.pop();
            const fields = parseStatTokens(stats.join(', '));
            // "10S (10m Radius)", "(10m Radius)", "Chemical (10m Radius)": damage code, then the blast.
            const dv = /^(\d+[PS](?:\([a-z]+\))?)?\s*(.*)$/i.exec(String(fields.damage ?? ''));
            if (dv && (dv[2] || !dv[1])) { if (dv[1]) fields.damage = dv[1]; else delete fields.damage; if (dv[2] && dv[2] !== 'Grenade') fields.blast = dv[2].replace(/^\(|\)$/g, ''); }
            if (!ranged) fields.category = 'melee';
            fields.source = pageOf(source);
            cur = item('weapon', name, fields);
            cur._under = under;
            out.push(cur);
            continue;
        }
        // "Under: Ares Alpha Grenade" / "Launcher": the end of a long name.
        if (cur?._under && !accessories.length && !/;/.test(line) && line.trim().split(/\s+/).length <= 3) { cur.name = `${cur.name} ${line.trim()}`; cur._under = false; continue; }
        if (cur) accessories.push(line.trim());
    }
    close();
    for (const w of out) { if ('_under' in w) { if (w.fields.category && !w.fields.notes && /launcher/i.test(w.name)) w.fields.notes = 'Underbarrel weapon'; delete w._under; } }
    return out;
}

/** "NAME RTG QTY" three times across the page: gear, ammunition, drugs. */
function readGear(sec, record) {
    const starts = cells(sec.header).filter(c => c.text === 'NAME').map(c => c.col);
    if (!starts.length) return;
    const columnOf = col => { let n = 0; starts.forEach((s, i) => { if (col >= s - 2) n = i; }); return n; };
    const columns = starts.map(() => []);
    for (const line of sec.rows) {
        const per = starts.map(() => []);
        for (const c of cells(line)) per[columnOf(c.col)].push(c);
        per.forEach((cs, i) => { if (cs.length) columns[i].push(cs); });
    }
    columns.forEach((rows, i) => {
        let last = null;
        let pending = '';
        for (const cs of rows) {
            const text = cs.map(c => c.text).join('  ');
            // name, rating or "-", quantity, book reference.
            const m = /^(.*?)\s+(-|\d+)\s+(\d+)(?:\s+([A-Z][A-Za-z0-9]{0,4} \d{1,3}))?$/.exec(text.replace(/\s{2,}/g, ' '));
            if (!m) {
                // Indented lines are what the item holds or is fitted with; others carry on its name.
                const t = text.replace(/\s{2,}/g, ' ');
                const sub = cs[0].col - starts[i] >= 1 || /;\s*$/.test(t) || !!last?.fields.notes;
                if (last && sub) last.fields.notes = [last.fields.notes, t.replace(/;\s*$/, '')].filter(Boolean).join(' ');
                else if (last) last.name = `${last.name} ${t}`.replace(/\s+/g, ' ');
                else pending = `${pending} ${t}`.trim();
                continue;
            }
            const name = `${pending} ${m[1]}`.trim();
            pending = '';
            const quantity = Number(m[3]);
            const rating = m[2] === '-' ? undefined : Number(m[2]);
            const ammo = /^Ammo:\s*/.test(name);
            const type = ammo ? 'ammo' : /\b(fake )?SIN\b|license/i.test(name) ? 'sin' : 'equipment';
            last = item(type, name.replace(/^Ammo:\s*/, ''), { rating, quantity, source: pageOf(m[4]) });
            last._gear = true;
            record.children.push(last);
        }
    });
}

/** One vehicle or drone: its row of ten ratings, its modifications and sensors. */
function readVehicle(sec, grouped, subText) {
    const g = grouped(sec.rows)[0];
    if (!g) return null;
    const { cs, source } = rowOf(g.line);
    if (cs.length < 2) return null;
    const nums = cs.slice(1).map(c => c.text).join(' ').match(/\d+(?:\/\d+)?/g) ?? [];
    if (nums.length < 9) return null;
    const [handling, accel, speed, pilot, body, armor, sensor, , seats] = nums;
    const pair = v => String(v).split('/').map(Number);
    const kind = /\(([^)]*)\)\s*$/.exec(cs[0].text)?.[1] ?? '';
    const name = cs[0].text;
    const mods = [];
    const mounted = [];
    let inWeapons = false;
    for (const line of g.sub) {
        const t = line.trim();
        if (/^WEAPON\s+POOL/.test(t)) { inWeapons = true; continue; }
        if (inWeapons) {
            const row = rowOf(line);
            if (row.source && row.cs.length > 3 && row.cs[0].text !== 'RANGE') mounted.push(row.cs[0].text);
            continue;
        }
        mods.push(t);
    }
    const vehicle = {
        handling: pair(handling)[0], speed: pair(speed)[0], acceleration: pair(accel)[0], body: Number(body), armor: Number(armor),
        pilot: Number(pilot), sensor: Number(sensor), seats: Number(seats),
        vehicleType: vehicleTypeFromText(`${name} ${kind}`), isDrone: /drone|small|medium|large|mini|micro|huge/i.test(kind),
    };
    if (pair(handling)[1] !== undefined) vehicle.off_road_handling = pair(handling)[1];
    const notes = [subText(mods.map(m => `${m} `)), mounted.length ? `Weapons: ${mounted.join(', ')}` : ''].filter(Boolean).join('\n\n');
    return {
        documentName: 'Actor', type: 'vehicle', name: tidyName(name.replace(/\s*\((?:Small|Medium|Large|Huge|Minidrone|Microdrone|Mini|Micro)\)\s*$/i, '')),
        fields: { attributes: {}, initiative: {}, npc: true, vehicle, notes: notes || undefined, description: [kind && `${kind}`, source && pageOf(source)].filter(Boolean).join(', ') },
        skills: [], children: [], warnings: [], raw: [sec.header, ...sec.rows].join('\n'),
    };
}
