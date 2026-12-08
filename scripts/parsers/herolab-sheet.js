/**
 * Character sheets printed by Hero Lab (the Shadowrun Missions pre-generated characters).
 *
 * The PDF reader hands these over one page column after the other (see heroLabText in
 * app/pdf.js). Every run keeps its position inside the column, and lines in small type, the
 * details under an entry's name, start with "> ":
 *
 *   Sample Runner
 *   Metatype: Human; Female; Age: 25; Height: 1.7m; Weight: 70kg
 *   Total Karma: 0; Current Karma: 0; Street Cred: 0; Notoriety: 0; Public Awareness: 0
 *                    Attributes
 *   Body. . . . . . . .5                     Essence . . . . . .6
 *   Reaction . . . . .5/7                    Initiative . . . .9/11+3D6
 *              Active Skills                     Knowledge Skills
 *   11   [A] Blades 6 (Agi)                 7   [5]  Gang Identification 4 (Int)
 *            (Knives +2)
 *              Positive Qualities
 *   Bilingual
 *   >  A character with this quality reads, writes, and speaks a second
 *              Firearms & Heavy Weapons
 *   Ares Predator V      8P v -1   13   [8]   5/20/40/60
 *   >  Ammo Usage : 15 (c):
 *
 * Each sheet becomes one player character; its vehicles and drones become vehicle actors. The
 * pages of rules text Hero Lab prints after "Background & Personal Details" are not read.
 */
import { tidyName, skillKey, toNumber, SKILL_GROUPS } from './common.js';
import { parseStatTokens } from './fields.js';
import { METATYPES, vehicleTypeFromText } from './types.js';

/** Column where the second half of a page column starts (x 172 at 2.6 points a column). */
const SUB = 66;
/** Headings are centred; entries start at the left edge. */
const HEADING_COL = 18;

/** Heading → section key. "half" headings only take the half of the column they are printed in. */
const HEADINGS = [
    ['attrs', /^Attributes$/], ['limits', /^Inherent Limits$/, 'half'], ['movement', /^Movement$/],
    ['active', /^Active Skills$/, 'half'], ['knowledge', /^Knowledge Skills$/, 'half'], ['language', /^Language Skills$/, 'half'],
    ['skip', /^Attribute-Only Tests$/, 'half'], ['skip', /^Toxin Resistances$/, 'half'],
    ['skip', /^(?:Addiction Resistance|Damage Resistances|Defenses|Physical Damage|Stun Damage|Matrix Damage|Edge Pool|Tracked Resources|Activated Adjustments|Mentor Spirit Effects|Sprite Powers|Speed)$/],
    ['positive', /^Positive Qualities$/], ['negative', /^Negative Qualities$/], ['metatype', /^Metatype Abilities$/],
    ['martial', /^Martial Arts$/], ['powers', /^Adept Powers\b/], ['spells', /^Spells$/], ['tradition', /^Tradition$/],
    ['critter', /^Critter Powers$/], ['forms', /^Complex Forms$/], ['persona', /^Living Persona$/], ['programs', /^Programs$/],
    ['devices', /^Matrix Devices$/], ['cyberware', /^Cyberware\b/], ['bioware', /^(?:Bioware|Geneware)\b/], ['armor', /^Armor$/],
    ['ranged', /^Firearms & Heavy Weapons$/], ['melee', /^Melee & Other Weapons$/], ['ranged', /^Grenades$/],
    ['gear', /^Gear\b/], ['identities', /^Identities$/], ['contacts', /^Contacts$/], ['vehicles', /^Vehicles$/],
    ['background', /^Background & Personal Details$/], ['appendix', /^(?:Equipment|Vehicle Modifications)$/],
];
const ATTRS = {
    body: 'body', agility: 'agility', reaction: 'reaction', strength: 'strength', willpower: 'willpower', logic: 'logic',
    intuition: 'intuition', charisma: 'charisma', essence: 'essence', edge: 'edge', magic: 'magic', resonance: 'resonance',
};
const METAVARIANTS = {
    human: /\bNartaki\b/i, elf: /\b(?:Dryad|Nocturna|Night One|Wakyambi|Xapiri Thepe)\b/i, dwarf: /\b(?:Gnome|Hanuman|Koborokuru|Menehune)\b/i,
    ork: /\b(?:Ogre|Oni|Hobgoblin|Satyr)\b/i, troll: /\b(?:Cyclops|Fomorian|Fomori|Giant|Minotaur)\b/i,
};
const ATTR_TAG = /^\((?:Agi|Bod|Rea|Str|Cha|Int|Log|Wil|Edg|Mag|Res)\)$/i;
const GRADES = /\((Standard|Alphaware|Betaware|Deltaware|Used|Omegaware|Greyware|Gammaware)\)/i;

function cells(line) {
    const out = [];
    for (const m of String(line ?? '').matchAll(/\S(?:.*?\S)??(?=\s{2,}|\s*$)/g)) out.push({ text: m[0], col: m.index });
    return out;
}
const item = (type, name, fields = {}) => {
    const n = /^[A-Z0-9]{2,5}$/.test(String(name).trim()) ? String(name).trim() : tidyName(name);       // "FAQ"
    for (const k of Object.keys(fields)) if (fields[k] === undefined || fields[k] === '') delete fields[k];
    return { documentName: 'Item', type, name: n.charAt(0).toUpperCase() + n.slice(1), fields, hint: {}, lookup: true };
};
const headingOf = c => (c.col >= HEADING_COL ? HEADINGS.find(h => h[1].test(c.text)) : undefined);

const isSheetStart = (lines, i) => /^\s*Metatype:\s*\S/.test(lines[i]) && lines.slice(i, i + 40).some(l => /\bInherent Limits\b/.test(l));

/**
 * @param {string[]} lines
 * @returns {{start:number, end:number}[]}
 */
export function findHeroLabSheets(lines) {
    const starts = [];
    for (let i = 0; i < lines.length; i++) {
        if (!isSheetStart(lines, i)) continue;
        // The character's name is the line above.
        let start = i;
        for (let k = i - 1; k >= Math.max(0, i - 3); k--) if (lines[k].trim()) { start = k; break; }
        starts.push(start);
    }
    return starts.map((start, n) => ({ start, end: n + 1 < starts.length ? starts[n + 1] : lines.length }));
}

/** "(10x) Stim Patch (6)" → name, quantity, rating. */
function gearName(text) {
    let name = text.trim();
    let quantity;
    let rating;
    const q = /^\((\d+)x\)\s*/.exec(name);
    if (q) { quantity = Number(q[1]); name = name.slice(q[0].length); }
    const r = /\s*\((\d+)\)$/.exec(name);
    if (r) { rating = Number(r[1]); name = name.slice(0, r.index); }
    return { name, quantity, rating };
}

/**
 * @param {string[]} lines one sheet
 * @returns {object[]} the character, then its vehicles
 */
export function parseHeroLabSheet(lines) {
    const warnings = [];
    const record = {
        documentName: 'Actor', type: 'character', name: '',
        fields: { attributes: {}, initiative: {}, npc: false },
        skills: [], children: [], warnings, raw: lines.join('\n'),
    };
    const f = record.fields;
    const notes = [];

    /* ---- Rows, sorted into sections ---- */
    const rows = lines.map(line => {
        const small = /^> /.test(line);
        const cs = cells(small ? `  ${line.slice(2)}` : line);
        return { small, cs, text: cs.map(c => c.text).join(' ') };
    }).filter(r => r.cs.length);
    const sections = [];
    const open = (key, title) => { const s = { key, title, rows: [] }; sections.push(s); return s; };
    let a = open('head', '');
    let b = a;
    let done = false;
    for (const row of rows) {
        if (done) break;
        // (A heading can share its line with a note in small type from the other half.)
        const heads = row.cs.map(c => ({ c, h: headingOf(c) })).filter(x => x.h);
        if (heads.length) {
            for (const { c, h } of heads) {
                // The rules text Hero Lab appends starts with a section that was already read, after the background.
                if (h[0] === 'appendix' || (a.key === 'background' && h[0] !== 'background')) { done = true; break; }
                const s = open(h[0], c.text);
                if (h[2] === 'half') { if (c.col >= SUB) b = s; else a = s; } else { a = s; b = s; }
            }
            if (done || heads.length === row.cs.length) continue;
        }
        // A heading of one half can share its line with an entry of the other half.
        const body = heads.length ? row.cs.filter(c => !heads.some(x => x.c === c)) : row.cs;
        if (a === b) { a.rows.push(heads.length ? { small: row.small, cs: body, text: body.map(c => c.text).join(' ') } : row); continue; }
        const left = body.filter(c => c.col < SUB);
        const right = body.filter(c => c.col >= SUB);
        if (left.length) a.rows.push({ small: row.small, cs: left, text: left.map(c => c.text).join(' ') });
        if (right.length) b.rows.push({ small: row.small, cs: right, text: right.map(c => c.text).join(' ') });
    }
    const all = key => sections.filter(s => s.key === key);
    /** Entries of a list section: a name in normal type, then its details in small type. */
    const entries = (keys, isHead = () => false) => {
        const out = [];
        for (const s of sections.filter(x => [].concat(keys).includes(x.key))) {
            let cur = null;
            for (const row of s.rows) {
                if (!/[A-Za-z0-9]/.test(row.text)) continue;
                // "(1)(4x) Stim Patch (6)": the end of one name printed over the start of the next entry.
                const over = /^(\(\d+\))\s*(\(\d+x\)\s*.+)$/.exec(row.text);
                if (over && cur && !row.small) {
                    cur.text = `${cur.text} ${over[1]}`;
                    cur = { cs: [{ text: over[2], col: row.cs[0].col }], text: over[2], detail: [], section: s };
                    out.push(cur);
                    continue;
                }
                if (!row.small || isHead(row)) {
                    // "(1)" or a lower-case word: the end of a name too long for its line.
                    if (cur && !cur.detail.length && /^(?:\(|[a-z])/.test(row.text) && !/^\(\d+x\)/.test(row.text)) { cur.cs.push(...row.cs); cur.text = `${cur.text} ${row.text}`; continue; }
                    cur = { cs: [...row.cs], text: row.text, detail: [], section: s };
                    out.push(cur);
                } else if (cur) cur.detail.push(row.text);
            }
        }
        return out;
    };

    /* ---- Name and personal details ---- */
    const head = sections[0].rows;
    record.name = tidyName(head[0]?.text ?? '') || 'Unnamed';
    const personal = head.slice(1).map(r => r.text).join(' ').replace(/\s+(?=Total Karma:)/, '; ').split(/\s*;\s*/).map(s => s.trim()).filter(Boolean);
    const info = {};
    const bare = [];
    for (const p of personal) {
        const m = /^([A-Z][A-Za-z ]+):\s*(.*)$/.exec(p);
        if (m) info[m[1]] = m[2]; else bare.push(p);
    }
    const meta = /\b(human|elf|dwarf|ork|orc|troll)\b/i.exec(info.Metatype ?? '');
    const variant = Object.entries(METAVARIANTS).find(([, re]) => re.test(info.Metatype ?? ''));
    if (meta) f.metatype = METATYPES[meta[1].toLowerCase()];
    else if (variant) { f.metatype = METATYPES[variant[0]]; f.metavariant = variant[1].exec(info.Metatype)[0]; }
    if (info['Current Karma']) f.karma = Math.max(0, toNumber(info['Current Karma'], 0));
    const about = [
        ...bare.filter(x => /^(?:fe)?male$/i.test(x)).map(x => `Sex: ${x}`),
        ...['Ethnicity', 'Age', 'Height', 'Weight', 'Hair', 'Eyes', 'Skin'].map(k => (info[k] ? `${k}: ${info[k]}` : '')),
        ...['Street Cred', 'Notoriety', 'Public Awareness'].map(k => (info[k] && info[k] !== '0' ? `${k}: ${info[k]}` : '')),
    ].filter(Boolean);

    /* ---- Attributes, initiative, limits, movement ---- */
    for (const s of all('attrs')) {
        for (const row of s.rows) {
            // "Reaction . . . . .5/7": name, a dotted leader, the natural and the augmented value.
            const text = row.cs.map(c => c.text).join(' ').replace(/(?:\.\s?){3,}/g, ' ');
            for (const m of text.matchAll(/\b(Body|Agility|Reaction|Strength|Willpower|Logic|Intuition|Charisma|Essence|Edge|Magic|Resonance)\s+(\d+(?:\.\d+)?)(?:\/(\d+))?/g)) {
                const v = { base: Number(m[2]) };
                if (m[3] !== undefined && Number(m[3]) !== v.base) v.augmented = Number(m[3]);
                f.attributes[ATTRS[m[1].toLowerCase()]] ??= v;
            }
            const init = /\bInitiative\s+(?:\d+\/)?(\d+)\s*\+\s*(\d+)D6/.exec(text);
            if (init) f.initiative.meatspace ??= { base: Number(init[1]), dice: Number(init[2]) };
        }
    }
    if (!Object.keys(f.attributes).length) warnings.push('No attributes found on the character sheet.');
    const limits = {};
    for (const s of all('limits')) for (const row of s.rows) for (const m of row.text.matchAll(/\[(\d+)\]\s*(Physical|Mental|Social|Astral) Limit/g)) limits[m[2].toLowerCase()] ??= Number(m[1]);
    if (Object.keys(limits).length) f.limits = limits;
    const move = /(\d+)m\/(\d+)m\/\+(\d+)\s+Land Movement/.exec(all('movement').flatMap(s => s.rows.map(r => r.text)).join(' '));
    if (move) f.movement = `${move[1]}/${move[2]} (${move[3]}m/hit)`;

    /* ---- Skills: the two halves of the column are read one cell after the other ---- */
    const groups = {};
    const starred = [];
    let last = null;
    for (const s of all('active')) {
        for (const row of s.rows) {
            for (const c of row.cs) {
                // A specialisation too long for its line ends "+2)" on the next one, sometimes over the skill printed there.
                let t = c.text.replace(/\s*\+\d+\)$/, x => ((c.text.match(/\(/g) ?? []).length < (c.text.match(/\)/g) ?? []).length ? '' : x));
                const group = /^(?:(\d+)\s+)?\*+\s*(.+?)\s+Group(?:\s+(\d+))?$/.exec(t);
                if (group) { groups[group[2].toLowerCase().replace(/\s+/g, '_')] = Number(group[3] ?? group[1] ?? 0); continue; }
                if (c.col < 20) continue;                              // dice pools, and notes on gear bonuses
                t = t.replace(/^\[[^\]]*\]\s*/, '').trim();
                if (/^\d+$/.test(t) && last?._open) { last.rating = Number(t); delete last._open; continue; }      // the rating of a long name, in its own cell
                if (!t || ATTR_TAG.test(t) || /^\d+$/.test(t) || /:/.test(t)) continue;      // "Vision Enhancement : +2 for …"
                const spec = /^\(([A-Za-z][^()]*?)(?:\s*\+\s*\d+\))?$/.exec(t);
                if (spec) { if (last) last.specs.push(...spec[1].split(/\s*,\s*/)); continue; }
                const lone = /^(\d+)(?:\s+\(\d+\))?(?:\s+\([A-Za-z]{3}\))?$/.exec(t);       // "1 (Rea)" under a long name
                if (lone) { if (last && last._open) { last.rating = Number(lone[1]); delete last._open; } continue; }
                const m = /^(.*?)(\*)?(?:\s+(\d+))?(?:\s+\(\d+\))?(?:\s+\([A-Za-z]{3}\))?$/.exec(t);
                if (!m || !/[A-Za-z]/.test(m[1])) continue;
                const skill = { name: m[1].trim(), rating: m[3] !== undefined ? Number(m[3]) : 0, specs: [], category: 'active' };
                skill.key = skillKey(skill.name);
                if (!skill.key && !m[2] && m[3] === undefined) continue;        // the rest of a note
                if (m[2]) starred.push(skill); else if (m[3] === undefined) skill._open = true;
                record.skills.push(skill);
                last = skill;
            }
        }
    }
    // "Gymnastics*": the rating comes from its skill group, listed under the skills.
    for (const skill of starred) {
        const g = Object.keys(groups).find(k => SKILL_GROUPS[k]?.includes(skill.key));
        skill.rating = groups[g] ?? Object.values(groups)[0] ?? 0;
    }
    for (const skill of record.skills) {
        delete skill._open;
        if (!skill.key) warnings.push(`Skill "${skill.name}" is not a standard active skill; imported as a custom skill.`);
    }
    for (const key of ['knowledge', 'language']) {
        last = null;
        let pending = '';
        let note = false;
        for (const s of all(key)) {
            for (const row of s.rows) {
                for (const c of row.cs) {
                    const t = c.text.replace(/^\d+\s+(?=\[)/, '').replace(/^\[[^\]]*\]\s*/, '').trim();
                    // Dice pools are printed left of the names; a number right of them is the rating of a long name.
                    // ("3 (Int)" when it was pushed onto the next line.)
                    const late = /^(\d+)(?:\s*\((Int|Log)\))?$/i.exec(t);
                    if (late && pending && (late[2] || c.col > SUB + 20)) {
                        last = { name: pending, rating: Number(late[1]), specs: [], category: key };
                        if (key === 'knowledge') last.knowledgeType = /log/i.test(late[2] ?? '') ? 'academic' : 'street';
                        record.skills.push(last);
                        pending = '';
                        continue;
                    }
                    // "Analytical Mind : +2 to tests involving …": a note runs until the next line of dice.
                    if (!t || /^\d+$/.test(t) || /^(?:\d+\s+)?\[/.test(c.text)) note = false;
                    if (!t || /^\d+$/.test(t)) continue;
                    if (/\s:\s/.test(t)) { note = true; pending = ''; continue; }
                    if (note) continue;
                    const spec = /^\(([A-Za-z][^()]*?)\s*\+\s*\d+\)$/.exec(t);
                    if (spec) { if (last) last.specs.push(spec[1]); continue; }
                    const tag = /^\((Int|Log)\)$/i.exec(t);
                    if (tag) { if (last && key === 'knowledge') last.knowledgeType = /log/i.test(tag[1]) ? 'academic' : 'street'; continue; }
                    const native = /^N\s+(.+)$/.exec(t);
                    const m = native ? null : /^(.+?)\s+(\d+)(?:\s+\((Int|Log)\)?)?$/.exec(t);
                    if (!native && !m) { pending = /[A-Za-z]{3}/.test(t) ? t : ''; continue; }
                    const skill = { name: `${pending} ${native ? native[1] : m[1]}`.trim(), rating: native ? 0 : Number(m[2]), specs: [] };
                    pending = '';
                    if (key === 'language') Object.assign(skill, { category: 'language', native: native ? true : undefined });
                    else Object.assign(skill, { category: 'knowledge', knowledgeType: /log/i.test(m?.[3] ?? '') ? 'academic' : 'street' });
                    record.skills.push(skill);
                    last = skill;
                }
            }
        }
    }

    /* ---- Qualities, powers, magic ---- */
    const seen = new Set();
    const quality = (e, type) => {
        const text = e.text.replace(/\s*\(\d+ vs\. [^)]*\)$/, '');          // a dice pool
        const r = /\s*\((\d+)\)(?=:|$)/.exec(text);                  // "Tough as Nails (1)", "Illusionist (1): Physical"
        const name = (r ? text.replace(r[0], '') : text).replace(/\s+-\s+/g, ': ');
        if (seen.has(name.toLowerCase())) return;
        seen.add(name.toLowerCase());
        record.children.push(item('quality', name, { type, rating: r ? Number(r[1]) : undefined }));
    };
    entries('positive').forEach(e => quality(e, 'positive'));
    entries('negative').forEach(e => quality(e, 'negative'));
    entries('metatype').forEach(e => quality(e, 'positive'));
    {
        let art = null;
        for (const e of entries('martial')) {
            const tech = /^•\s*(.+?)(?:\s*\(\d.*)?$/.exec(e.text);
            if (tech && art) art.techniques.push(tech[1]);
            else if (!tech) { art = { name: e.text, techniques: [] }; notes.push(art); }
        }
        for (let i = 0; i < notes.length; i++) if (typeof notes[i] === 'object') notes[i] = `Martial art: ${notes[i].name}${notes[i].techniques.length ? ` (${notes[i].techniques.join(', ')})` : ''}`;
    }
    for (const e of entries('powers')) {
        // "Attribute Boost (2): Agility (8 [8])": the level, then the dice pool of powers that are rolled.
        const r = /\s*\((\d+)\)/.exec(e.text);
        const name = (r ? e.text.replace(r[0], '') : e.text).replace(/\s*\(\d[^)]*\)\s*$/, '');
        record.children.push(item('adept_power', name, { rating: r ? Number(r[1]) : undefined }));
    }
    for (const e of entries('critter')) record.children.push(item('critter_power', e.text.replace(/^\d+\s+/, '').replace(/^\[[^\]]*\]\s*/, '')));
    /** "12  [F] Fireball  (Combat: Area, Indirect)" with "Type: P Rng: LOS (A) Dam: P Dur: I  DV: 12  v F-1" under it. */
    const cast = e => {
        const cs = e.cs.map(c => c.text.replace(/^\[[^\]]*\]\s*/, '').trim()).filter(t => t && !/^\d+$/.test(t));
        const rest = [...cs.slice(1), ...e.detail].join(' ');
        const paren = /\(([^()]*(?:\([^()]*\))?[^()]*)\)/.exec([...cs.slice(1), ...e.detail.filter(d => /^\(/.test(d))].join(' '));
        const get = label => new RegExp(`\\b${label}:\\s*(.+?)(?=\\s+(?:Type|Rng|Dam|Dur|DV):|\\s+v\\s|$)`).exec(rest)?.[1];
        return { name: cs[0] ?? '', paren: paren?.[1], get, drain: /\bv\s+([FL](?:\s*[+-]\s*\d+)?)/.exec(rest)?.[1].replace(/\s+/g, '') };
    };
    for (const e of entries('spells')) {
        const c = cast(e);
        if (!c.name) continue;
        const [category, descriptors] = (c.paren ?? '').split(/:\s*/);
        record.children.push(item('spell', c.name, {
            category: category || undefined, descriptors, type: c.get('Type'), range: c.get('Rng'), duration: c.get('Dur'), drain: c.drain,
            damage: { P: 'Physical', S: 'Stun' }[c.get('Dam')],
        }));
    }
    for (const e of entries('forms')) {
        const c = cast(e);
        if (c.name) record.children.push(item('complex_form', c.name, { target: c.paren, duration: c.get('Dur'), fade: c.drain }));
    }
    const tradition = all('tradition').flatMap(s => s.rows.map(r => r.text)).join(' ').trim();
    if (tradition) {
        const m = /^(.*?)(?:\s*[(:,;-]\s*)?(?:Drain|Resist Drain)?[^A-Za-z]*\b(Willpower|Wil)\s*\+\s*(Charisma|Logic|Intuition|Cha|Log|Int)\b/i.exec(tradition);
        f.tradition = (m ? m[1] : tradition).replace(/\s*\(.*$/, '').replace(/[\s:;,]+$/, '').trim() || undefined;
        if (m) f.drainAttribute = { cha: 'charisma', log: 'logic', int: 'intuition' }[m[3].slice(0, 3).toLowerCase()];
    }
    const persona = all('persona').flatMap(s => s.rows.map(r => r.text)).join('; ');
    if (persona) notes.push(`Living persona: ${persona}`);

    /* ---- Matrix ---- */
    const devices = new Set();
    for (const e of entries('devices')) {
        const d = e.detail.join(' ');
        const n = label => new RegExp(`\\b${label}\\s*:\\s*(\\d+)`).exec(d)?.[1];
        const attack = n('Attack');
        const sleaze = n('Sleaze');
        const name = e.text.replace(/\s*Essence:.*$/, '');        // an implanted cyberdeck
        devices.add(name.toLowerCase());
        record.children.push(item('device', name, {
            category: /\brcc\b|command console|liegelord|maersk spider|proteus poseidon|triox ubermensch/i.test(name) || /Noise Reduction|Sharing/.test(d) ? 'rcc' : attack || sleaze ? 'cyberdeck' : 'commlink',
            rating: n('Device Rating'), attack: attack ?? (sleaze ? '0' : undefined), sleaze: sleaze ?? (attack ? '0' : undefined),
            data_processing: n('Data Processing'), firewall: n('Firewall'),
        }));
    }
    for (const e of entries('programs')) record.children.push(item('program', e.text));

    /* ---- Augmentations ---- */
    const wareNames = new Set();
    for (const e of entries(['cyberware', 'bioware'])) {
        const essence = /\bEssence:\s*([\d.]+)/.exec([e.text, ...e.detail].join(' '))?.[1];
        let name = e.cs.map(c => c.text).filter(t => !/^Essence:/.test(t)).join(' ');
        const grade = GRADES.exec(name);
        if (grade) name = name.replace(grade[0], '').replace(/\s{2,}/g, ' ').trim();
        const r = /\s*\((\d+)\)$/.exec(name);
        if (r) name = name.slice(0, r.index);
        const mods = e.detail.filter(d => !/^Essence:/.test(d)).join(' ').replace(/^Modifications:\s*/, '').replace(/\s*Essence:\s*[\d.]+/, '').trim();
        wareNames.add(name.toLowerCase());
        if (devices.has(name.toLowerCase())) continue;
        record.children.push(item(e.section.key, name, { rating: r ? Number(r[1]) : undefined, essence, grade: grade?.[1], notes: mods || undefined }));
    }

    /* ---- Armor ---- */
    const powerNames = new Set(record.children.filter(c => c.type === 'adept_power').map(c => c.name.toLowerCase()));
    for (const e of entries('armor')) {
        const value = /^[+-]?\d+$/.test(e.cs[e.cs.length - 1].text) && e.cs.length > 1 ? e.cs[e.cs.length - 1].text : undefined;
        const name = e.cs.slice(0, value ? -1 : undefined).map(c => c.text).join(' ');
        const plain = name.replace(/\s*\(\d+\)$/, '').toLowerCase();
        if (wareNames.has(plain) || powerNames.has(plain)) continue;        // bone lacing, orthoskin, mystic armor: listed for their bonus
        if (/^(?:orthoskin|dermal plating|bone lacing|bone density augmentation)\b/i.test(plain)) {
            const r = /\((\d+)\)$/.exec(name);
            record.children.push(item(/^(?:orthoskin|bone density)/i.test(plain) ? 'bioware' : 'cyberware', name.replace(/\s*\(\d+\)$/, ''), { rating: r ? Number(r[1]) : undefined }));
            continue;
        }
        const mods = /Modifications:\s*(.*)$/.exec(e.detail.join(' '))?.[1];
        record.children.push(item('armor', name, { armor: value, notes: mods }));
    }

    /* ---- Weapons ---- */
    const MODES = [[/^(?:Single Shot|Single Action)\b/, 'SS'], [/^(?:Semi-Auto\b|Double-Tap|Semi-Automatic Burst|Aimed Burst)/, 'SA'], [/^(?:Burst Fire|Long Burst)/, 'BF'], [/^(?:Full Auto|Full Burst|Suppressive)/, 'FA']];
    // A long weapon name is printed smaller, like the details: its row still has an accuracy in brackets.
    const DAMAGE = /^(?:\d+[PS]\b|Special\b|By Ammo\b|As \w+)/i;
    const weaponRow = row => row.cs.some((c, i) => i > 0 && DAMAGE.test(c.text)) && row.cs.some(c => /^\[\d+\]$/.test(c.text));
    for (const e of entries(['ranged', 'melee'], weaponRow)) {
        const texts = e.cs.map(c => c.text);
        // "Combat Knife   7P v -3   13   [7]   Reach: –"; a long name can run into its damage code.
        const glued = /^(.*?[a-z)])\s*(\d+[PS](?:\([a-z]+\))?(?:\s*v\s*[+-]?\d+)?)$/.exec(texts[0]);
        if (glued) texts.splice(0, 1, glued[1], glued[2]);
        const dmgAt = texts.findIndex((t, i) => i > 0 && DAMAGE.test(t));
        if (dmgAt < 0) continue;
        const { name, quantity } = gearName(texts.slice(0, dmgAt).join(' '));
        const dv = /^(.*?)(?:\s*v\s*([+-]?\d+|-))?$/.exec(texts[dmgAt]);
        const rest = texts.slice(dmgAt + 1);
        const acc = rest.map(t => /^\[(\d+)\]$/.exec(t)?.[1]).find(Boolean);
        const reach = /Reach:\s*(-?\d+|-)/.exec(rest.join(' '))?.[1];
        const ranges = rest.find(t => /^\d+(?:-\d+)?\/\d+\/\d+\/\d+$/.test(t));
        const ranged = e.section.key === 'ranged' || (!!ranges && reach === undefined);
        const stats = [`Acc ${acc ?? '-'}`, `DV ${dv[1]}`, `AP ${dv[2] ?? '-'}`];
        const modes = [];
        const extra = { Modifications: '', Accessories: '' };
        const ammoNames = [];
        let label = '';
        let rc;
        let ammo;
        let second = false;
        for (const d of e.detail) {
            const lab = /^(Ammo Usage|Recoil Compensation|Modifications|Accessories)\s*:\s*(.*)$/.exec(d);
            const mode = MODES.find(([re]) => re.test(d));
            if (lab) {
                label = lab[1];
                // An underbarrel weapon repeats these lines: the first ones are the weapon's own.
                if (label === 'Ammo Usage') { if (ammo) second = true; else ammo = /(\d+)\s*\((\w+)\)/.exec(lab[2])?.slice(1, 3); }
                else if (label === 'Recoil Compensation') rc ??= /\d+/.exec(lab[2])?.[0];
                else extra[label] = [extra[label], lab[2]].filter(Boolean).join(', ');
            } else if (mode) { label = ''; if (!second && !modes.includes(mode[1])) modes.push(mode[1]); }
            else if (/_{3,}\s*\//.test(d)) { label = ''; ammoNames.push(d.replace(/\s*:.*$/, '').trim()); }
            else if (label in extra) extra[label] = `${extra[label]} ${d}`.trim();
        }
        if (ranged) {
            if (modes.length) stats.push(modes.join('/'));
            if (rc) stats.push(`RC ${rc}`);
            if (ammo) stats.push(`${ammo[0]}(${ammo[1]})`);
        } else if (reach !== undefined) stats.push(`Reach ${reach === '-' ? 0 : reach}`);
        const fields = parseStatTokens(stats.join(', '));
        if (!/\d/.test(String(fields.damage ?? ''))) delete fields.damage;
        if (!ranged) fields.category = 'melee';
        const mods = [extra.Modifications, extra.Accessories].filter(Boolean).join(', ');
        const about2 = [mods, ammoNames.length ? `Ammunition: ${ammoNames.join(', ')}` : '', ranges ? `Ranges: ${ranges}` : ''].filter(Boolean).join('; ');
        record.children.push(item('weapon', name, { ...fields, quantity, notes: about2 || undefined }));
    }

    /* ---- Gear, identities, contacts ---- */
    const weaponNames = new Set(record.children.filter(c => c.type === 'weapon').map(c => c.name.toLowerCase()));
    for (const s of all('gear')) {
        const cash = /Cash:\s*([\d,]+)/.exec(s.title);
        if (cash) f.nuyen ??= toNumber(cash[1].replace(/,/g, ''), 0);
    }
    const gearSeen = new Set();
    for (const e of entries('gear')) {
        const { name, quantity, rating } = gearName(e.text);
        const key = name.toLowerCase();
        // Hero Lab lists where things are carried, and lists devices and weapons again as gear.
        if (!name || /^Dropped to Ground$/i.test(name) || devices.has(key) || weaponNames.has(key) || gearSeen.has(e.text.toLowerCase())) continue;
        gearSeen.add(e.text.toLowerCase());
        record.children.push(item('equipment', name, { quantity: quantity ?? 1, rating }));
    }
    for (const e of entries('identities')) {
        const d = e.detail.join(' ');
        // Hero Lab sometimes prints other text over these lines, so only the level is taken.
        const life = /Lifestyles?:\s*(?:\(([^)]*)\)\s*)?((?:Street|Squatter|Low|Middle|High|Luxury|[A-Z][a-z]+) Lifestyle)/.exec(d);
        // Other text can be printed over this list: only what reads as a licence is kept.
        const listed = /Licenses & SINs\s*:\s*(.*)$/.exec(d)?.[1] ?? '';
        const licenses = [...listed.matchAll(/Fake License:\s*([A-Z][\w-]*(?: [A-Z][\w-]*){0,3})\s*\((\d+)\)/g)].map(m => `${m[1]} (${m[2]})`).join(', ');
        const kind = /^(?:(?:National|Corporate|Corporate Limited|Criminal|Fake) SIN)/.exec(d)?.[0];
        const rating = /\bFake SIN \((\d+)\)/.exec(listed)?.[1];
        const name = e.text.replace(/^Identity:\s*/, '');
        record.children.push(item('sin', /^Specify Name$/i.test(name) ? kind ?? (rating ? 'Fake SIN' : 'SIN') : name, {
            rating: rating ? Number(rating) : undefined,
            notes: [kind, licenses ? `Licenses: ${licenses}` : ''].filter(Boolean).join('; ') || undefined,
        }));
        if (life && /lifestyle/i.test(life[2]) && !record.children.some(c => c.type === 'lifestyle' && c.name === life[2].trim())) {
            const type = /^(Street|Squatter|Low|Middle|High|Luxury)/i.exec(life[2])?.[1];
            record.children.push(item('lifestyle', life[2].trim(), { type, notes: life[1] || undefined }));
        }
    }
    {
        let cur = null;
        let name = '';
        for (const s of all('contacts')) {
            for (const row of s.rows) {
                const at = row.text.indexOf('Connection:');
                if (at >= 0) {
                    name = `${name} ${row.text.slice(0, at)}`.replace(/\s+/g, ' ').trim();
                    const type = /\(([^()]*(?:\([^()]*\))?[^()]*)\)$/.exec(name);
                    cur = item('contact', type ? name.slice(0, type.index) : name || 'Contact', {
                        type: type?.[1], connection: Number(/Connection:\s*(\d+)/.exec(row.text)?.[1] ?? 0) || undefined,
                        loyalty: Number(/Loyalty:\s*(\d+)/.exec(row.text)?.[1] ?? 0) || undefined,
                    });
                    cur._notes = [];
                    record.children.push(cur);
                    name = '';
                } else if (!row.small || !cur) name = `${name} ${row.text}`.trim();
                else if (/^[A-Z][A-Za-z/ ]+:/.test(row.text)) cur._notes.push(row.text);
                else if (cur._notes.length) cur._notes[cur._notes.length - 1] += ` ${row.text}`;
            }
        }
        for (const c of record.children) if (c._notes) { if (c._notes.length) c.fields.notes = c._notes.join('; '); delete c._notes; }
    }

    /* ---- Vehicles and drones: a name, "CHASSIS: …", then the statistics as running text ---- */
    const vehicles = [];
    for (const s of all('vehicles')) {
        let cur = null;
        s.rows.forEach((row, i) => {
            if (/^CHASSIS:/.test(s.rows[i + 1]?.text ?? '')) { cur = { name: row.text, lines: [] }; vehicles.push(cur); return; }
            if (cur && !/^CHASSIS:/.test(row.text)) cur.lines.push({ text: row.text, indent: row.cs[0].col });
        });
    }
    const vehicleRecords = vehicles.map(v => {
        const base = Math.min(...v.lines.map(l => l.indent));
        const stop = v.lines.findIndex(l => /^Condition Monitor:/.test(l.text));
        const stats = v.lines.slice(0, stop < 0 ? 3 : stop).map(l => l.text).join(' ');
        const n = label => { const m = new RegExp(`\\b${label}\\s+(\\d+)`).exec(stats); return m ? Number(m[1]) : undefined; };
        const rest = v.lines.slice(stop < 0 ? 3 : stop);
        const armor = /^Armor:\s*(\d+)/.exec(rest.find(l => /^Armor:/.test(l.text))?.text ?? '')?.[1];
        // "Vehicle Mods:", "Gear:", "Weapons:" with their entries indented under them.
        const lists = [];
        for (const l of rest) {
            const lab = /^(Vehicle Mods|Gear|Weapons|Active Skills|Languages):\s*(.*)$/.exec(l.text);
            if (lab) lists.push({ label: lab[1], items: lab[2] ? [lab[2]] : [], inline: !!lab[2] });
            else if (lists.length && (l.indent > base || lists[lists.length - 1].inline)) {
                const cur = lists[lists.length - 1];
                if (l.indent > base + 4 || cur.inline) cur.items[cur.items.length - 1] = `${cur.items[cur.items.length - 1] ?? ''} ${l.text}`.trim();
                else cur.items.push(l.text);
            }
        }
        const seats = n('Seating');
        // The autosofts say what kind of craft it is ("Maneuvering: Pilot Aircraft (3)").
        const craft = /\bPilot (Aircraft|Walker|Watercraft|Ground Craft|Aerospace)\b/.exec(lists.flatMap(l => l.items).join(' '));
        const vehicle = {
            handling: n('Handling'), speed: n('Speed'), acceleration: n('Acceleration'), body: n('Body'), armor: armor !== undefined ? Number(armor) : undefined,
            pilot: n('Pilot'), sensor: n('Sensor'), seats: seats ?? 0,
            vehicleType: craft ? { Aircraft: 'air', Walker: 'walker', Watercraft: 'water', 'Ground Craft': 'ground', Aerospace: 'aerospace' }[craft[1]] : vehicleTypeFromText(v.name),
            isDrone: seats === undefined,
        };
        const offRoad = /Handling \(Off-Road\)\s+(\d+)/.exec(stats);
        if (offRoad) vehicle.off_road_handling = Number(offRoad[1]);
        for (const k of Object.keys(vehicle)) if (vehicle[k] === undefined) delete vehicle[k];
        const about3 = lists.filter(l => l.items.length && l.label !== 'Languages').map(l => `${l.label}: ${l.items.join(l.label === 'Weapons' || l.inline ? ' ' : '; ')}`).join('\n\n');
        return {
            documentName: 'Actor', type: 'vehicle', name: tidyName(v.name),
            fields: { attributes: {}, initiative: {}, npc: true, vehicle, notes: about3 || undefined, description: `Belongs to ${record.name}` },
            skills: [], children: [], warnings: [], raw: [v.name, ...v.lines.map(l => l.text)].join('\n'),
        };
    });

    /* ---- Background ---- */
    const background = all('background').flatMap(s => s.rows.map(r => r.text)).join(' ').replace(/\s+/g, ' ').trim();
    f.description = [about.join(', '), background].filter(Boolean).join('\n\n') || undefined;
    if (notes.length) f.notes = notes.join('\n\n');
    return [record, ...vehicleRecords];
}
