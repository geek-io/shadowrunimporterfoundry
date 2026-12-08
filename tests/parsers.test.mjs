// Run with: node --test tests/*.test.mjs  (or npm test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseText } from '../scripts/parsers/text-parser.js';
import { parseJSON } from '../scripts/parsers/json-parser.js';
import { parseDamage, parseAugmented, toNumber, skillKey } from '../scripts/parsers/common.js';
import { buildItem } from '../scripts/build/item-builder.js';
import { buildActor } from '../scripts/build/actor-builder.js';

const sample = name => readFileSync(new URL(`../samples/${name}`, import.meta.url), 'utf8');

test('common value parsers', () => {
    assert.deepEqual(parseAugmented('5(7)'), { base: 5, augmented: 7 });
    assert.equal(toNumber('1,500¥'), 1500);
    assert.equal(toNumber('-'), 0);
    assert.equal(toNumber('–2'.replace('–', '-')), -2);
    const d = parseDamage('(STR+3)P');
    assert.equal(d.attribute, 'strength');
    assert.equal(d.damage, 3);
    assert.equal(parseDamage('9S(e)').element, 'electricity');
    assert.equal(parseDamage('9S(e)').type, 'stun');
    assert.equal(parseDamage('16P, -2/m').dropoff, -2);
    assert.equal(skillKey('Unarmed Combat'), 'unarmed_combat');
    assert.equal(skillKey('Pistol'), 'pistols');
    assert.equal(skillKey('Gang Turf'), '');
});

test('NPC stat blocks', () => {
    const { records } = parseText(sample('npcs.txt'));
    assert.equal(records.length, 3);
    const [ganger, mage, spirit] = records;

    assert.equal(ganger.type, 'character');
    assert.equal(ganger.name, 'Halloweener Ganger');
    assert.equal(ganger.fields.metatype, 'ork');
    assert.equal(ganger.fields.grunt, true);
    assert.equal(ganger.fields.attributes.body.base, 5);
    assert.ok(ganger.skills.some(s => s.name === 'English' && s.native && s.category === 'language'));
    const knife = ganger.children.find(c => c.name === 'Combat knife');
    assert.equal(knife.type, 'weapon');
    assert.equal(knife.fields.damage, '(STR+2)P');
    assert.equal(ganger.children.find(c => c.name === 'Jazz').fields.quantity, 2);

    assert.equal(mage.fields.attributes.reaction.augmented, 5);
    assert.equal(mage.fields.special, 'magic');
    assert.equal(mage.fields.drainAttribute, 'logic');
    assert.equal(mage.fields.grunt, undefined, 'P/S monitors mean not a grunt');
    assert.deepEqual(mage.skills.find(s => s.name === 'Spellcasting').specs, ['Combat Spells']);
    assert.equal(mage.children.filter(c => c.type === 'spell').length, 5);
    assert.equal(mage.children.find(c => /wired/i.test(c.name)).fields.rating, 1);

    assert.equal(spirit.type, 'spirit');
    assert.equal(spirit.fields.force, 5);
    assert.equal(spirit.fields.spiritType, 'fire');
    assert.equal(spirit.fields.attributes.agility.relative, 2);
    assert.ok(spirit.children.every(c => c.type === 'critter_power'));
    assert.ok(spirit.skills.every(s => s.rating === 5), 'spirit skills default to Force');
});

test('back-to-back stat blocks without separators', () => {
    const text = `PATROL OFFICER (PROFESSIONAL RATING 3)
B A R S W L I C ESS
4 3 4 4 3 3 4 3 6
Condition Monitor 10
Initiative 8 + 1D6
Skills Automatics 4, Firearms group 3
Weapons
Stun baton [Club | Reach 1 | Acc 4 | DV 9S(e) | AP -5]
HELL HOUND
B A R S W L I C EDG ESS M
4 3 5 4 3 2 4 3 3 6 4
Powers Dual Natured, Natural Weapon (Bite: DV (STR+1)P, AP -1, Reach 0)
Weaknesses Allergy (Water, Mild)

Name: Sample Fixer
Type: Contact
Connection: 4
Loyalty: 2`;
    const { records } = parseText(text);
    assert.deepEqual(records.map(r => r.name), ['Patrol Officer', 'Hell Hound', 'Sample Fixer']);
    const [officer, hound, fixer] = records;
    assert.equal(officer.skills.find(s => s.key === 'automatics').rating, 4, 'explicit skill beats group');
    assert.equal(officer.skills.find(s => s.key === 'pistols').rating, 3);
    assert.equal(officer.children[0].name, 'Stun baton');
    assert.equal(hound.fields.critter, true);
    assert.ok(hound.children.find(c => c.name.startsWith('Natural Weapon')).fields.notes.includes('Reach 0'));
    assert.equal(fixer.type, 'contact');
    assert.equal(fixer.fields.type, undefined);
});

test('labeled entries and tables', () => {
    const { records } = parseText(sample('items.txt'));
    const by = name => records.find(r => r.name === name);
    assert.equal(by('Manabolt').type, 'spell');
    assert.equal(by('Manabolt').fields.drain, 'F - 3');
    assert.equal(by('Flamestrike').fields.descriptors, 'INDIRECT, ELEMENTAL');
    assert.equal(by('Improved Reflexes').type, 'adept_power');
    assert.equal(by('Allergy').hint.qualityType, 'negative');
    assert.equal(by('Puppeteer').type, 'complex_form');
    assert.equal(by('Ares Alpha').fields.mode, 'SA/BF/FA');
    assert.equal(by('Katana').fields.damage, '(STR+3)P');
    assert.equal(by('Helmet').type, 'armor');
    assert.equal(by('Datajack').type, 'cyberware');
    assert.equal(by('Hermes Ikon').type, 'device');
    assert.equal(by('Dodge Scoot').type, 'vehicle');
    assert.equal(by('Dodge Scoot').fields.vehicle.vehicleType, 'ground');
    assert.equal(by('MCT Fly-Spy').fields.vehicle.isDrone, true);
});

test('item builder maps onto the SR5 data model', () => {
    const spell = buildItem({ type: 'spell', name: 'Manabolt', fields: { type: 'M', range: 'LOS', damage: 'P', duration: 'I', drain: 'F - 3', descriptors: 'DIRECT' } }).data.system;
    assert.equal(spell.type, 'mana');
    assert.equal(spell.category, 'combat');
    assert.equal(spell.drain, -3);
    assert.equal(spell.combat.type, 'direct');
    assert.equal(spell.action.opposed.attribute, 'willpower');

    const gun = buildItem({ type: 'weapon', name: 'Ares Predator V', fields: { category: 'Heavy Pistols', accuracy: '5(7)', damage: '8P', ap: '-1', mode: 'SA', ammo: '15(c)', avail: '5R', cost: '725¥' } }).data.system;
    assert.equal(gun.category, 'range');
    assert.equal(gun.action.skill, 'pistols');
    assert.equal(gun.action.limit.base, 5);
    assert.equal(gun.action.damage.ap.base, -1);
    assert.equal(gun.ammo.clip_type, 'removable_clip');
    assert.equal(gun.range.ranges.medium, 20);
    assert.equal(gun.technology.cost, 725);

    const owned = buildItem({ type: 'weapon', name: 'Ares Predator V', fields: { accuracy: '5(7)' }, owned: true }).data.system;
    assert.equal(owned.action.limit.base, 7, 'actor-owned weapons use the augmented accuracy');
    assert.equal(owned.technology.equipped, true);

    const helmet = buildItem({ type: 'armor', name: 'Helmet', fields: { armor: '+2' } }).data.system;
    assert.equal(helmet.armor.accessory, true);
});

test('actor builder plans reconcile steps', () => {
    const { records } = parseText(sample('npcs.txt'));
    const mage = buildActor(records[1]);
    assert.equal(mage.data.system.attributes.reaction.base, 4);
    assert.equal(mage.plan.reconcile.attributes.reaction, 5);
    assert.deepEqual(mage.plan.reconcile.initiative.meatspace, { base: 9, dice: 1 });
    assert.equal(mage.data.system.magic.initiation, 1);
    const spirit = buildActor(records[2]);
    assert.equal(spirit.data.system.attributes.force.base, 5);
    assert.equal(spirit.data.system.attributes.agility.applies_special, true);
});

test('JSON: simplified, Foundry exports and wrappers', () => {
    const { records } = parseJSON(sample('examples.json'));
    assert.equal(records.filter(r => r.documentName === 'Item').length, 5);
    const samurai = records.find(r => r.name === 'Sample Street Samurai');
    assert.equal(samurai.fields.attributes.agility.augmented, 6);
    assert.ok(samurai.children.some(c => c.type === 'bioware' && c.name === 'Muscle Toner'));
    assert.equal(records.find(r => r.name === 'Spirit of Air').fields.attributes.body.relative, -2);

    const exported = parseJSON(JSON.stringify([
        { _id: 'abc', name: 'Exported Gun', type: 'weapon', system: { category: 'range' }, folder: 'x', _stats: {} },
        { name: 'Legacy Item', type: 'equipment', data: { technology: { rating: 2 } } },
    ])).records;
    assert.equal(exported[0].native, true);
    assert.equal(exported[0].data._id, undefined);
    assert.equal(exported[0].data.folder, undefined);
    assert.equal(exported[1].data.system.technology.rating, 2);

    const lines = parseJSON('{"type":"spell","name":"A"}\n{"type":"spell","name":"B"}').records;
    assert.equal(lines.length, 2);
});

test('unstructured text is left out quietly', () => {
    const { records, skipped } = parseText('SAMPLE CHAPTER\n\nJust some prose about the Sixth World.');
    assert.equal(records.length, 0);
    assert.equal(skipped.length, 0, 'story text is expected in adventures and is not reported');
});

test('forced type turns a list of names into items', () => {
    const { records } = parseText('Manabolt\nStunbolt\nHeal', { forceType: 'spell' });
    assert.deepEqual(records.map(r => [r.type, r.name]), [['spell', 'Manabolt'], ['spell', 'Stunbolt'], ['spell', 'Heal']]);
});

test('gear rows without a header line', () => {
    const { records } = parseText('BLADES\nCombat axe 4 2 (STR + 5)P -4 12R 4,000¥\nKatana 7 1 (STR+3)P -3 9R 1,000¥');
    assert.deepEqual(records.map(r => r.name), ['Combat axe', 'Katana']);
    const axe = records[0].fields;
    assert.deepEqual([axe.accuracy, axe.reach, axe.damage, axe.ap, axe.avail, axe.cost], ['4', '2', '(STR+5)P', '-4', '12R', '4,000¥']);
    const single = parseText('Combat axe 4 2 (STR + 5)P -4 12R 4,000¥', { forceType: 'weapon' }).records[0];
    assert.equal(single.name, 'Combat axe');
    const gun = parseText('Ares Predator V 5 (7) 8P -1 SA - 15 (c) 5R 725¥', { forceType: 'weapon' }).records[0].fields;
    assert.equal(gun.mode, 'SA');
    assert.equal(gun.ammo, '15(c)');
    const ware = parseText('HEADWARE\nDatajack 0.1 - 2 1,000¥').records[0];
    assert.equal(ware.type, 'cyberware');
    assert.equal(ware.fields.essence, '0.1');
    const { records: npc } = parseText('Thug\nB A R S W L I C ESS\n4 3 3 4 3 2 3 2 6\nWeapons Combat axe 4 2 (STR + 5)P -4');
    assert.equal(npc[0].children[0].name, 'Combat axe');
    assert.equal(npc[0].children[0].fields.reach, '2');
});

test('descriptions hold parsed data, never the pasted source', () => {
    const r = parseText('Combat axe 4 2 (STR + 5)P -4 12R 4,000¥', { forceType: 'weapon' }).records[0];
    const { data } = buildItem({ type: r.type, name: r.name, fields: r.fields });
    assert.equal(data.name, 'Combat axe');
    assert.equal(data.system.description, undefined, 'weapons keep their stats in sheet fields, not the description');
    assert.equal(data.system.melee.reach, 2);
    assert.equal(data.system.action.damage.attribute, 'strength');
    const plain = buildItem({ type: 'equipment', name: 'Odd thing', fields: {} }).data;
    assert.equal(plain.system.description, undefined, 'source text is never copied into the description');
    const { records } = parseText(readFileSync(new URL('../samples/npcs.txt', import.meta.url), 'utf8'));
    const actor = buildActor(records[0]).data;
    assert.ok(!/B A R S W L I C|Imported stat block/.test(actor.system.description?.value ?? ''), 'no stat block dump on actors');
    assert.ok(/armed and bored/.test(actor.system.description.value), 'flavour text is kept');
});

test('NPC descriptions: name, paragraph, Description: label', () => {
    const text = `DOCK BOSS
The dock boss runs the night shift at the container yard with a heavy hand and
a heavier wrench. She knows every smuggler who moves product through the port.

B A R S W L I C ESS
5 3 4 5 4 3 4 4 6
Skills Clubs 5, Intimidation 5
Weapons Wrench [Club, Reach 1, Acc 4, DV (STR+2)P, AP -]

STREET DOC
Description: A tired back-alley surgeon who patches up runners for cash.
B A R S W L I C ESS
2 3 3 2 4 5 4 3 5.2
Skills Medicine 6`;
    const { records } = parseText(text);
    assert.deepEqual(records.map(r => [r.type, r.name]), [['character', 'Dock Boss'], ['character', 'Street Doc']]);
    assert.equal(records[0].fields.description, 'The dock boss runs the night shift at the container yard with a heavy hand and a heavier wrench. She knows every smuggler who moves product through the port.');
    assert.equal(records[1].fields.description, 'A tired back-alley surgeon who patches up runners for cash.');
    const bio = buildActor(records[0]).data.system.description.value;
    assert.ok(bio.startsWith('<p>The dock boss runs'));
    assert.ok(!/B A R S/.test(bio));
});

test('PDF-copied stat block: blank lines inside lists, hyphenation, "Name: description"', () => {
    const text = `Enforcer: Toughs who have roughed up enough shop
owners get promoted to keep the newer recruits in

line, and they enjoy it a little too much for any-
one's comfort.

B A R S W L I C ESS
4 4 4 4 4 3 4 4 5.7
Initiative 8 + 1D6
Condition Monitor 10
Armor 12
Skills Blades 3, Etiquette (Street) 4 (+2),

Intimidation 4, Pistols (Semi-
Automatics) 3 (+2), Thrown Weapons 2,

Unarmed Combat (Cyberimplants) 3 (+2)

Augmentations Retractable spur [Acc 6, DV 7P, AP –2]
Gear Armor jacket [12]

Browning Ultra-Power [Heavy Pistol, Acc 5
(6), DV 8P, AP –1, SA, RC —, 10 (c)]
Knife [Blade, Acc 5, Reach —, DV 5P, AP –1]
Sony Emperor commlink (Device Rating 2)
1 dose of cram or jazz (p. 411)`;
    const { records, skipped } = parseText(text);
    assert.equal(records.length, 1);
    assert.deepEqual(skipped, []);
    const [r] = records;
    assert.equal(r.name, 'Enforcer');
    assert.equal(r.fields.description, "Toughs who have roughed up enough shop owners get promoted to keep the newer recruits in line, and they enjoy it a little too much for anyone's comfort.");
    assert.deepEqual(r.skills.map(s => [s.key, s.rating]), [['blades', 3], ['etiquette', 4], ['intimidation', 4], ['pistols', 3], ['throwing_weapons', 2], ['unarmed_combat', 3]]);
    assert.deepEqual(r.skills.find(s => s.key === 'pistols').specs, ['Semi-Automatics']);
    assert.deepEqual(r.children.map(c => [c.type, c.name]), [
        ['cyberware', 'Retractable spur'], ['armor', 'Armor jacket'], ['weapon', 'Browning Ultra-Power'],
        ['weapon', 'Knife'], ['device', 'Sony Emperor commlink'], ['equipment', 'Cram or jazz'],
    ]);
    const spur = buildItem({ type: 'cyberware', name: 'Retractable spur', fields: r.children[0].fields, owned: true }).data.system;
    assert.equal(spur.action.damage.base, 7);
    assert.equal(spur.action.skill, 'unarmed_combat');
    const gun = buildItem({ type: 'weapon', name: 'Browning Ultra-Power', fields: r.children[2].fields, owned: true }).data.system;
    assert.equal(gun.action.limit.base, 6);
    assert.equal(gun.description, undefined, 'fully parsed weapons get no description');
    assert.equal(r.children[5].fields.quantity, 1);
    assert.equal(buildActor(r).plan.reconcile.attributes.essence, 5.7);
});

test('armor rows without a header', () => {
    for (const text of ['Berwick Suit 9 5 9 2,600¥', 'ARMOR\nBerwick Suit 9 5 9 2,600¥']) {
        const [r] = parseText(text).records;
        assert.equal(r.type, 'armor', text);
        assert.equal(r.name, 'Berwick Suit');
        assert.deepEqual([r.fields.armor, r.fields.capacity, r.fields.avail, r.fields.cost], ['9', '5', '9', '2,600¥']);
        const sys = buildItem({ type: 'armor', name: r.name, fields: r.fields }).data.system;
        assert.equal(sys.armor.value, 9);
        assert.equal(sys.technology.cost, 2600);
    }
});

test('quality formats', () => {
    const built = r => buildItem({ type: r.type, name: r.name, fields: r.fields, hint: r.hint }).data.system;
    const one = text => parseText(text).records.map(r => [r.type, r.name, String(r.fields.karma), built(r).type]);
    assert.deepEqual(one('Toughness (9 Karma)'), [['quality', 'Toughness', '9', 'positive']]);
    assert.deepEqual(one('Toughness: 9 Karma'), [['quality', 'Toughness', '9', 'positive']]);
    assert.deepEqual(one('TOUGHNESS COST: 9 KARMA'), [['quality', 'Toughness', '9', 'positive']]);
    assert.equal(one('ALLERGY\nBonus: 5 to 25 Karma\nYou react badly to something.')[0][3], 'negative');
    assert.deepEqual(one('POSITIVE QUALITIES\nToughness 9\nAmbidextrous 4').map(x => x.slice(0, 3)), [['quality', 'Toughness', '9'], ['quality', 'Ambidextrous', '4']]);
    assert.deepEqual(one('QUALITY KARMA\nToughness 9').map(x => x.slice(0, 3)), [['quality', 'Toughness', '9']]);
    const q = buildItem({ type: 'quality', name: 'Toughness', fields: { karma: '9' }, hint: { qualityType: 'positive' } }).data.system;
    assert.equal(q.karma, 9);
});

test('formatting guide examples parse as documented', async () => {
    const { FORMAT_GUIDE } = await import('../scripts/app/format-guide.js');
    const expected = {
        npc: ['character'], critter: ['character'], spirit: ['spirit'], sprite: ['sprite'],
        vehicle: ['vehicle', 'vehicle', 'vehicle'], weapon: ['weapon', 'weapon', 'weapon'], armor: ['armor', 'armor', 'armor'],
        ware: ['cyberware', 'cyberware', 'bioware'], gear: ['equipment', 'device'], host: ['host'], spell: ['spell'],
        adept: ['adept_power', 'adept_power'], quality: ['quality', 'quality', 'quality'], complex: ['complex_form'],
        critterpower: ['critter_power'], contact: ['contact'], json: ['character', 'weapon', 'quality'],
    };
    for (const g of FORMAT_GUIDE) {
        const res = g.id === 'json' ? parseJSON(g.example) : parseText(g.example);
        assert.deepEqual(res.records.map(r => r.type), expected[g.id], g.id);
        for (const r of res.records) assert.deepEqual(r.warnings ?? [], [], `${g.id}: ${r.name}`);
    }
});

test('hosts', () => {
    const text = `HOST: SAMPLE NOODLE BAR
Rating Attack Sleaze Data Proc. Firewall
3 3 4 5 6
Installed IC: Patrol IC, Tar Baby
Slaved Devices: Cameras, the till
Sculpting: A steaming
noodle stall.
Security Procedures: Patrol IC runs at all times. On an alert it
launches Tar Baby.
Pay Data: A list of regulars.`;
    for (const t of [text, `Sample template\n${text}`, text.replace('HOST: SAMPLE NOODLE BAR', 'Host: Sample Noodle Bar')]) {
        const hosts = parseText(t).records.filter(r => r.type === 'host');
        assert.equal(hosts.length, 1);
        const [r] = hosts;
        assert.equal(r.name, 'Sample Noodle Bar');
        assert.deepEqual([r.fields.rating, r.fields.attack, r.fields.sleaze, r.fields.data_processing, r.fields.firewall], ['3', '3', '4', '5', '6']);
        assert.deepEqual(r.fields.ic, ['Patrol IC', 'Tar Baby']);
        const sys = buildItem(r).data.system;
        assert.equal(sys.rating, 3);
        assert.equal(sys.customAttributes, true);
        assert.deepEqual(['att1', 'att2', 'att3', 'att4'].map(k => sys.atts[k].value), [3, 4, 5, 6]);
        assert.match(sys.description.value, /<strong>Sculpting:<\/strong> A steaming noodle stall\./);
        assert.match(sys.description.value, /<strong>Security Procedures:<\/strong> Patrol IC runs at all times\. On an alert it launches Tar Baby\./);
    }
    // A host printed among NPCs: both are read.
    const page = parseText(`${text}\n\nSAMPLE
BOUNCERS
(3, PROFESSIONAL RATING 2)
B A R S W L I C ESS
5 3 3 5 3 2 3 2 6
Initiative: 6 + 1D6
Condition Monitor: 11
Skills: Clubs 4, Intimidation 3, Throwing
Weapons 2, Unarmed Combat 4
Gear: Armor vest [12]
Weapons:
Club [Club, Reach 1, Acc 4, DV 7P, AP —]`).records;
    assert.deepEqual(page.map(r => [r.type, r.name]), [['host', 'Sample Noodle Bar'], ['character', 'Sample Bouncers']]);
    const npc = page[1];
    assert.equal(npc.fields.groupSize, 3);
    assert.equal(npc.fields.professionalRating, 2);
    assert.equal(npc.fields.description, undefined);
    assert.ok(npc.skills.some(s => s.name === 'Throwing Weapons' && s.rating === 2), 'a list line starting with "Weapons" continues the skills');
    assert.deepEqual(npc.children.map(c => [c.type, c.name]), [['armor', 'Armor vest'], ['weapon', 'Club']]);
});

test('pdf columns: two columns, side navigation, tables and page numbers', async () => {
    const { _internal } = await import('../scripts/app/pdf.js');
    const items = [];
    const put = (str, x, y, size = 9) => items.push({ str, transform: [size, 0, 0, size, x, y], width: str.length * size * 0.5, height: size });
    const prose = n => `Line ${n} of ordinary prose that fills most of a column`;
    let y = 750;
    put('HOST: SAMPLE NOODLE BAR', 30, y);
    ['Rating', 'Attack', 'Sleaze', 'Data Proc.', 'Firewall'].forEach((t, i) => put(t, 30 + i * 46, y - 12));
    ['3', '3', '4', '5', '6'].forEach((t, i) => put(t, 40 + i * 46, y - 24));
    for (let i = 0; i < 40; i++) put(`Left ${prose(i)}`, 30, y - 40 - i * 11);
    for (let i = 0; i < 44; i++) put(`Right ${prose(i)}`, 306, y + 2 - i * 11);
    ['INTRODUCTION', 'SCENE 1', 'SCENE 2', 'SCENE 3', 'LEGWORK', 'DEBRIEFING'].forEach((t, i) => put(t, 585, 730 - i * 60, 7));
    put('42', 300, 20, 7);
    const text = _internal.pageToText(items, 612, 'auto', 792);
    const lines = text.split('\n').filter(Boolean);
    assert.equal(lines[0], 'HOST: SAMPLE NOODLE BAR');
    assert.match(lines[1], /^Rating\s+Attack\s+Sleaze\s+Data Proc\.\s+Firewall$/);
    assert.equal(lines[3], `Left ${prose(0)}`);
    assert.equal(lines[42], `Left ${prose(39)}`);
    assert.equal(lines[43], `Right ${prose(0)}`);
    assert.equal(lines.length, 3 + 40 + 44, 'navigation tabs and the page number are left out');

    // A full-page table is not split into columns.
    const table = [];
    const cell = (str, x, y) => table.push({ str, transform: [9, 0, 0, 9, x, y], width: str.length * 4.5, height: 9 });
    ['HEAVY PISTOLS', 'ACC', 'DAMAGE', 'AP', 'MODE', 'AVAIL', 'COST'].forEach((t, i) => cell(t, [36, 200, 245, 300, 335, 470, 520][i], 740));
    for (let r = 0; r < 30; r++) ['Sample Pistol ' + r, '5(7)', '8P', '-1', 'SA', '5R', '725¥'].forEach((t, i) => cell(t, [36, 200, 245, 300, 335, 470, 520][i], 726 - r * 14));
    const rows = _internal.pageToText(table, 612, 'auto', 792).split('\n').filter(Boolean);
    assert.equal(rows.length, 31);
    assert.match(rows[1], /^Sample Pistol 0\s+5\(7\)\s+8P\s+-1\s+SA\s+5R\s+725¥$/);
});

test('adventure stat blocks: insect spirits, bound spirits, contact cards, headings', async () => {
    const { parseGroupLine } = await import('../scripts/parsers/statblock.js');
    assert.deepEqual(parseGroupLine('(FORCE 5 SOLDIER ANT SPIRITS, 3)'), { force: 5, spiritKind: 'SOLDIER ANT SPIRITS', groupSize: 3 });
    assert.deepEqual(parseGroupLine('(1, FORCE 7, BOUND, 3 SERVICES)'), { groupSize: 1, force: 7, bound: true, services: 3 });
    assert.deepEqual(parseGroupLine('(10)'), { groupSize: 10 });
    assert.equal(parseGroupLine('(Thermographic vision), Hive Mind'), null);

    const text = `Some story text about the van ride. The driver took the long way round through the
bikes.

HYBRID FORM
(FORCE 4 SOLDIER BEETLE SPIRITS, 2)
B A R S W L I C ESS EDG M
7 6 7(9) 6 4 4 4 4 4 2 4
Initiative: 9(11) + 2D6
Condition Monitor: 12
Limits: Physical 9, Mental 6, Social 6
Armor: 8
Skills: Assensing 4, Astral Combat 4, Unarmed Combat 4, Law Enforcement 3 (Professional Knowledge)
Powers: Fear, Hive Mind, Sapience, and Venom
Weaknesses: Allergy (insecticides, mild)
Unique Qualities: All beetle spirits can fly and have the Flight
skill and the Venom power.
Weapons:
Natural Weapon [unarmed, Acc 8, Reach —, DV 6P, AP –1]

Scene 4 (Optional): The Long Way
Scan This
The runners take a detour through the docks.

SPIRIT OF AIR
(1, FORCE 5, BOUND, 2 SERVICES)
B A R S W L I C ESS M
6 8 9 3 5 5 6 5 5 5
Initiative: 15 + 2D6
Skills: Assensing 5, Astral Combat 5, Perception 5

Cast of Shadows
Sample Fixer
A fixer who knows everyone in the sample sprawl and owes them all money.
B A R S W L I C ESS
3 3 3 2 4 5 5 6 6
Initiative: 8 + 1D6
Skills: Negotiation 6, Etiquette 5, Conjuring 2

A fixer who knows everyone in the sample sprawl and
owes them all money.

SAMPLE FIXER
Fixer
Male Human

Connection Rating: 3

Loyalty:

Key Active Skills: Negotiation, Etiq-
uette

Uses: Jobs, Gear

A fixer who knows everyone in the sample sprawl and
owes them all money.

SAMPLE FIXER
Fixer
Male Human

Connection Rating: 3

Loyalty:

Key Active Skills: Negotiation, Etiq-
uette

Uses: Jobs, Gear`;
    const { records } = parseText(text);
    assert.deepEqual(records.map(r => [r.documentName, r.type, r.name]), [
        ['Actor', 'spirit', 'Soldier Beetle Spirit (Hybrid Form)'],
        ['Actor', 'spirit', 'Spirit of Air'],
        ['Actor', 'character', 'Sample Fixer'],
        ['Item', 'contact', 'Sample Fixer'],
    ], 'one contact for the repeated handout card; "bikes." is not a BIKES heading');
    const [beetle, air, fixer, card] = records;
    assert.equal(beetle.fields.force, 4);
    assert.equal(beetle.fields.groupSize, 2);
    assert.equal(beetle.fields.spiritType, 'soldier');
    assert.equal(beetle.fields.initiative.meatspace.base, 11);
    assert.match(beetle.fields.notes, /^All beetle spirits can fly and have the Flight skill and the Venom power\.$/);
    assert.ok(beetle.children.some(c => c.name === 'Venom'));
    assert.deepEqual(beetle.children.filter(c => c.type === 'weapon').map(c => c.name), ['Natural Weapon'], 'the scene heading ends the block');
    const lk = beetle.skills.find(s => s.name === 'Law Enforcement');
    assert.equal(lk.category, 'knowledge');
    assert.equal(lk.knowledgeType, 'professional');
    assert.equal(air.fields.bound, true);
    assert.equal(air.fields.services, 2);
    assert.equal(buildActor(air).data.system.services, 2);
    assert.deepEqual(fixer.skills.filter(s => s.fromGroup).map(s => s.name), ['Banishing', 'Binding', 'Summoning'], 'Conjuring is a skill group');
    assert.equal(card.fields.connection, '3');
    assert.equal(card.fields.type, 'Fixer');
    const sys = buildItem(card).data.system;
    assert.equal(sys.connection, 3);
    assert.equal(sys.type, 'Fixer');
    assert.match(sys.description.value, /<strong>Key Active Skills:<\/strong> Negotiation, Etiquette/);
});

test('pdf: running footers next to the last line of a column', async () => {
    const { _internal } = await import('../scripts/app/pdf.js');
    const items = [];
    const put = (str, x, y, size = 9) => items.push({ str, transform: [size, 0, 0, size, x, y], width: str.length * size * 0.45, height: size });
    for (let i = 0; i < 60; i++) put(`Left column line ${i} with ordinary words in it`, 30, 720 - i * 11.5);
    for (let i = 0; i < 40; i++) put(`Right column line ${i} with ordinary words in it`, 300, 740 - i * 11.5);
    put('SCENE 3: A LONG RUNNING FOOTER TITLE', 120, 39, 12);   // crosses the gutter, right beside the last left line
    put('13', 560, 40, 14);
    // A value printed as its own run at the very top of a column is not a page number.
    put('Condition Monitor:', 300, 752);
    put('12', 380, 752);
    const lines = _internal.pageToText(items, 612, 'auto', 792).split('\n').filter(Boolean);
    assert.equal(lines[59], 'Left column line 59 with ordinary words in it');
    assert.equal(lines[60], 'Condition Monitor: 12');
    assert.equal(lines[61], 'Right column line 0 with ordinary words in it');
    assert.ok(!lines.some(l => /SCENE 3|^13$/.test(l)));
});

test('pdf: fonts without a character map are decoded', async () => {
    const { decodePdfText } = await import('../scripts/app/pdf-decode.js');
    // Glyph numbers = characters shifted by 28; ’ – “ ” are glyphs outside that range.
    const glyph = { '’': 118, '–': 122, '“': 119, '”': 120 };
    const enc = s => [...s].map(ch => String.fromCharCode(glyph[ch] ?? ch.charCodeAt(0) - 28)).join('');
    const prose = 'The runner’s team took the job. They didn’t ask about the pay, and the fixer said “Go now.” to them. ';
    const items = [
        ...Array.from({ length: 6 }, () => ({ str: enc(prose), fontName: 'body' })),
        { str: enc('Weapons Ares Predator V [Heavy Pistol, Acc 5(7), DV 8P, AP –1, SA, RC –, 15(c)]'), fontName: 'body' },
        { str: enc('SAMPLE GUARD'), fontName: 'heading' },
        { str: 'Plain text in a normal font.', fontName: 'normal' },
    ];
    const res = decodePdfText([items]);
    assert.equal(res.decoded, true);
    assert.equal(items[0].str, prose);
    assert.match(items[6].str, /AP –1, SA/);
    assert.equal(items[7].str, 'SAMPLE GUARD', 'small heading fonts use the document shift');
    assert.equal(items[8].str, 'Plain text in a normal font.', 'normal fonts are left alone');
    // Nothing to decode in an ordinary PDF.
    const normal = [{ str: 'An ordinary page of text with ordinary words in it.', fontName: 'a' }];
    assert.equal(decodePdfText([normal]).decoded, false);
});

test('label-table stat blocks (labels without colons)', () => {
    const text = `PEOPLE
SAMPLE ENFORCER
Sample Enforcer keeps order in the market and settles disputes with his fists,
his wits, or his very large friends. Nobody remembers him smiling.
MALE ORK
B  A  R  S  W  L  I  C  ESS
6 (+2)  4  4 (6)  5  3  2  3  2  3.2
Condition   11/10
Monitor
Armor  12
Physical   8(10) + 2(3)D6
Initiative
Skills  Clubs 5, Intimidation (6)*, Pistols [8], Unarmed Combat 6 (Boxing w/
Clinch [Hold] and Jab techniques +2)
Knowledge   Market Gossip 4,
Skills  Local Gangs 3
Gear  Armor jacket [12], earbuds [Rating 2, w/ audio enhancement 3,
fake SIN [Rating 4], jammer (area,
Rating 4)
Weapons  Ares Predator V [Heavy Pistol, Acc 5, DV 8P, AP  1, SA, 15(c))
Target hit is knocked back a step and loses its footing.
Notes  He never fights fair.
* Gamemasters can swap his pistol for a shotgun if they like.

SAMPLE SLUDGE SPIRIT
(RATING 5)
B  A  R  S  W  L  I  C  EDG ESS M
7  4  5  6  5  4  4  4  2  5  5
Initiative  9 + 2D6
Skills  Assensing, Perception`;
    const { records } = parseText(text);
    assert.deepEqual(records.map(r => [r.type, r.name]), [['character', 'Sample Enforcer'], ['spirit', 'Sample Sludge Spirit']]);
    const [e, spirit] = records;
    const a = e.fields.attributes;
    assert.deepEqual([a.body.base, a.body.augmented, a.reaction.augmented, a.essence.base], [6, 8, 6, 3.2]);
    assert.equal(e.fields.metatype, 'ork');
    assert.deepEqual([e.fields.condition.physical, e.fields.condition.stun], [11, 10]);
    assert.deepEqual(e.fields.initiative.meatspace, { base: 10, dice: 3 });
    assert.match(e.fields.description, /^Sample Enforcer keeps order/);
    const sk = Object.fromEntries(e.skills.map(s => [s.name, s]));
    assert.equal(sk.Intimidation.rating, 6);
    assert.equal(sk['Unarmed Combat'].rating, 6);
    assert.equal(sk['Market Gossip'].category, 'knowledge');
    assert.equal(sk['Local Gangs'].category, 'knowledge');
    const items = e.children.map(c => c.name);
    assert.ok(items.includes('Fake SIN') || items.includes('fake SIN'), 'a missing "]" is repaired');
    assert.ok(items.some(n => /^Jammer/i.test(n)), 'a line inside open brackets carries on the item');
    const gun = e.children.find(c => c.type === 'weapon');
    assert.equal(gun.fields.ap, '-1', 'an unsigned AP lost its minus');
    assert.match(e.fields.notes, /knocked back/);
    assert.match(e.fields.notes, /never fights fair/);
    assert.match(e.fields.notes, /swap his pistol/);
    assert.equal(spirit.fields.force, 5, '(RATING 5) is a spirit\'s Force');
});

test('adventure names with role lines, per-runner counts and book misprints', () => {
    const text = `SAMPLE CORPORAL
AND JANE ROE
HUMAN UCAS MARINES
(2, PROFESSIONAL RATING 5)
B  A  R  S  W  L  I  C  ESS
5  4  4  4  3  3  4  3  6
Initiative: 8 + 1D6
Skills: Pistols 5
Gear: Heavy armor with helmet [w/ chemseal] Hermes Ikon commlink [Device Rating 3]
Weapons:
HK 227 [Submachine Gun, Acc 5(7), DV 7P, AP –1, SA/BF/FA, RC 1, 28(c)]

DAVE, ELVEN
TOXIC SHAMAN
(1 PER RUNNER) (PROFESSIONAL RATING 2)
B  A  R  S  W  L  I  C  ESS ESS
3  4  4  3  4  4  4  3  2  6
Initiative: 8 + 1D6
Skills: Spellcasting 4
Qualities: Magician
(Gear: Armor jacket, reagents (15 drams), commlink [Device
Rating 3]
Augmentations: [all betaware] Bone density 2, Orthoskin
Rating 4, Pain editor

Sergeant
Sam Sample
Dwarven U.C.A.S. Marine Pilot
Sam has flown everything with rotors and most things without.
B  A  R  S  W  L  I  C  ESS
4  3  5  3  4  5  2  2  6
Initiative: 7 + 1D6

UCAS MCT-NISSAN
ROTO-DRONE (2)
HANDL SPEED ACCEL BODY ARMOR PILOT SENSOR SEATS
4  4  2  4  4  3  3  0`;
    const { records } = parseText(text);
    assert.deepEqual(records.map(r => r.name), ['Sample Corporal and Jane Roe', 'Dave', 'Sergeant Sam Sample', 'UCAS MCT-Nissan Roto-Drone']);
    const [a, b, c, d] = records;
    assert.deepEqual([a.fields.role, a.fields.metatype, a.fields.groupSize], ['HUMAN UCAS MARINES', 'human', 2]);
    assert.deepEqual(a.children.map(x => x.name), ['Heavy armor with helmet', 'Hermes Ikon commlink', 'HK 227']);
    assert.deepEqual([b.fields.role, b.fields.metatype, b.fields.perRunner, b.fields.professionalRating], ['ELVEN TOXIC SHAMAN', 'elf', '1 per runner', 2]);
    assert.equal(b.fields.attributes.edge.base, 2, 'the first of two ESS columns is Edge');
    assert.ok(b.children.some(x => x.name === 'Armor jacket'), '"(Gear:" is read as Gear');
    const ware = b.children.filter(x => x.type === 'bioware' || x.type === 'cyberware');
    assert.deepEqual(ware.map(x => [x.name, x.fields.rating, x.fields.grade]), [['Bone density', 2, 'betaware'], ['Orthoskin', 4, 'betaware'], ['Pain editor', undefined, 'betaware']]);
    assert.deepEqual([c.fields.role, c.fields.metatype], ['Dwarven U.C.A.S. Marine Pilot', 'dwarf']);
    assert.match(c.fields.description, /^Sam has flown/);
    assert.deepEqual([d.type, d.fields.groupSize, d.fields.vehicle.vehicleType], ['vehicle', 2, 'air']);
});

test('an NPC printed twice with typos imports once, merged', () => {
    const block = (extra, gear) => `SAMPLE PILOT
DWARF SAMPLE MARINE PILOT
${extra}
B  A  R  S  W  L  I  C  EDG ESS
4  3  5(7)  3  4  5  2  2  2  3.2
Initiative: 7 + 1D6
Skills: Gunnery 5, Pilot Aircraft 6${gear}`;
    const text = `${block('(2 PER RUNNER)', '\nGear: Full body armor, helmet')}

Something happens in between, told over a few lines of story text so the two copies are apart.

${block('A quiet pilot who has flown everywhere and seen most of it from above.', ', Perception 3\nGear: Full body armor and helmet, commlink [Device Rating 4]')}

SAMPLE GUARD
B  A  R  S  W  L  I  C  ESS
4  3  5  3  4  5  2  2  6
Initiative: 7 + 1D6`;
    const { records } = parseText(text);
    assert.deepEqual(records.map(r => r.name), ['Sample Pilot', 'Sample Guard']);
    const [p] = records;
    assert.match(p.fields.description, /^A quiet pilot/);
    assert.equal(p.fields.perRunner, '2 per runner');
    assert.deepEqual(p.skills.map(s => s.name), ['Gunnery', 'Pilot Aircraft', 'Perception']);
    assert.ok(p.children.some(c => /commlink/i.test(c.name)) && p.children.filter(c => /armor/i.test(c.name)).length === 1);
    assert.ok(p.warnings.some(w => /merged/.test(w)));
});

test('two-edition books: Fifth Edition stats are imported, Sixth World stats are left out', () => {
    const text = `Shadowrun,
Fifth Edition stats
Sample Bouncer
(1 Per Runner, Human,
Professional Rating 4)

sample bouncer
B  A  R  S  W  L  I  C  ESS
4  5  4  4  4  3  4  3  6

Initiative: 8 + 1d6
Skills: Automatics 5, Blades, 5, Pilot: Ground 2, Unarmed Combat (Boxing)
6(9) (+2)
Qualities: Toughness / SINner (Sample)
Gear: Armor jacket, sunglasses (w( image link, smartlink)
Weapons:
Sample Pistol 2066 [Pistol, Acc 6[7], DV 7P, AP –5, SA, RC 3, 14(c)]

Sample Corp
Security Trooper
(4, Human, Professional Rating 5)
B  A  R  S  W  L  I  C  ESS
6  5  5  5  5  4  4  3  3.05

Initiative: 11 + 3D6

Sam Sample
(Male Troll, Street Samurai)
Sam keeps the peace at the door and has never once been
talked out of it by anyone.

B  A  R  S  W  L  I  C EDG ESS
7  3  4  5  5  2  2  5  5  6

Initiative: 6 + 1D6

Host: Sample Noodle Bar
host: sample noodle bar
R  A  S  D  F
5  6  5  7  8

Installed IC: Probe, Killer

Shadowrun,
Sixth World stats
Sample Bouncer
(1 Per Runner, Human, Professional Rating 4)

sample bouncer
B  A  R  S  W  L  I  C  ESS
3  4  3  3  3  2  3  2  6

DR  I/ID  AC  CM  MOVE
5  6/1  A1, I2  10  10/15/+1

Skills: Close Combat 4

Sample Spider
(1, Human, Professional Rating 4)

sample spider
B  A  R  S  W  L  I  C  ESS
1  2  3  2  4  5  4  1  3.4

DR  I/ID  AC  CM  MOVE
3  7/1  A1, I2  10  10/15/+1

Pushing the Envelope
Add two more of everything if the runners are having an easy time of it.

Host: Sample Noodle Bar
R  A  S  D  F
5  6  5  7  6

Installed IC: Black IC`;
    const { records, skipped } = parseText(text);
    assert.deepEqual(records.map(r => [r.type, r.name]), [['character', 'Sample Bouncer'], ['character', 'Sample Corp Security Trooper'],
        ['character', 'Sam Sample'], ['host', 'Sample Noodle Bar']]);
    const [bouncer, trooper, sam, host] = records;
    assert.deepEqual([bouncer.fields.perRunner, bouncer.fields.professionalRating, bouncer.fields.attributes.body.base], ['1 per runner', 4, 4]);
    assert.equal(bouncer.fields.description, undefined, 'the box title is not a description');
    const sk = Object.fromEntries(bouncer.skills.map(s => [s.name, s]));
    assert.deepEqual([sk.Blades.rating, sk['Pilot Ground Craft'].rating, sk['Unarmed Combat'].rating], [5, 2, 6]);
    assert.deepEqual(bouncer.children.filter(c => c.type === 'quality').map(c => c.name), ['Toughness', 'SINner (Sample)']);
    assert.ok(bouncer.children.some(c => c.type === 'weapon' && c.name === 'Sample Pistol 2066' && /^[-–]5$/.test(c.fields.ap) && c.fields.accuracy === '6(7)'));
    assert.deepEqual(bouncer.children.filter(c => c.type === 'weapon').length, 1, 'gear with "(w(" does not swallow the weapons');
    assert.equal(trooper.fields.groupSize, 4);
    assert.deepEqual([sam.fields.metatype, sam.fields.role], ['troll', 'Male Troll, Street Samurai']);
    assert.match(sam.fields.description, /^Sam keeps the peace/);
    assert.deepEqual([host.fields.rating, host.fields.firewall, host.fields.ic], ['5', '8', ['Probe', 'Killer']], 'the Fifth Edition host is the one kept');
    assert.ok(skipped.some(s => /Sixth World stats were left out/.test(s)));
    assert.ok(skipped.some(s => /Only Sixth World stats are printed for: Sample Spider\./.test(s)));
});

test('pdf: page banners, running titles and stat boxes across the columns', async () => {
    const { _internal } = await import('../scripts/app/pdf.js');
    const page = pageNo => {
        const items = [];
        const put = (str, x, y, size = 10) => items.push({ str, transform: [size, 0, 0, size, x, y], width: str.length * size * 0.48, height: size });
        put('SAMPLE ADVENTURE', 180, 712, 30);      // banner across both columns
        put('PAGE', 545, 736, 8);
        put(String(pageNo), 555, 712, 24);
        // A box in small type: its left half wraps into its right half.
        for (let i = 0; i < 8; i++) put(`Box left ${i} holds the stat block of this page ${i === 7 ? 'and Security Pro-' : 'here'}`, 90, 640 - i * 9, 7);
        for (let i = 0; i < 8; i++) put(`${i === 0 ? 'cedures 3 then box' : 'Box'} right ${i} holds the rest of the stat block`, 322, 640 - i * 9, 7);
        // The adventure's text under it, in larger type.
        for (let i = 0; i < 30; i++) put(`Body left ${i} of the text on page ${pageNo} goes`, 90, 530 - i * 12);
        for (let i = 0; i < 30; i++) put(`Body right ${i} of the text on page ${pageNo} go`, 322, 530 - i * 12);
        return { pageNo, items, width: 612, height: 765 };
    };
    const { text } = _internal.pagesToText([1, 2, 3, 4, 5].map(page), 'auto');
    const lines = text.split('\n').filter(Boolean);
    assert.ok(!lines.some(l => /SAMPLE ADVENTURE|^PAGE|^\d$/.test(l)), 'the banner, "PAGE" and the page numbers are left out');
    const first = lines.slice(0, 16 + 60);
    assert.match(first[7], /^Box left 7 .* Security Pro-$/);
    assert.match(first[8], /^cedures 3 then box right 0/, 'the box is read left half, then right half');
    assert.match(first[16], /^Body left 0 /);
    assert.match(first[46], /^Body right 0 /);
});

test('system 0.38: cost, availability and essence as base/value fields', async () => {
    const { adaptToSystem, availabilityField } = await import('../scripts/build/system-compat.js');
    assert.deepEqual(availabilityField('12R'), { base: 12, value: 12, restriction: 'restricted', label: '12R' });
    assert.deepEqual(availabilityField('8f'), { base: 8, value: 8, restriction: 'forbidden', label: '8F' });
    assert.deepEqual(availabilityField('(Rating x 2)R'), { base: 0, value: 0, restriction: 'none', label: '(Rating x 2)R' });
    const item = () => ({ type: 'cyberware', system: { essence: 0.5, technology: { cost: 4000, availability: '8R', rating: 2 } } });
    assert.deepEqual(adaptToSystem(item(), false), item(), 'older systems get the data as it was');
    assert.deepEqual(adaptToSystem(item(), true).system, { technology: { cost: { base: 4000, value: 4000 },
        availability: { base: 8, value: 8, restriction: 'restricted', label: '8R' }, rating: 2, essence: { base: 0.5, value: 0.5 } } });
    assert.deepEqual(adaptToSystem({ type: 'vehicle', system: { availability: '12', cost: 5000 } }, true).system.availability.base, 12);
});

test('destination: a new compendium is created once and reused', async () => {
    const packs = [];
    packs.get = id => packs.find(p => p.collection === id);
    const made = [];
    const saved = { game: globalThis.game, foundry: globalThis.foundry };
    globalThis.game = { packs, user: { isGM: true }, system: { id: 'shadowrun5e' }, i18n: { localize: k => k, format: (k, d) => `${k} ${JSON.stringify(d)}` } };
    globalThis.foundry = { utils: {}, documents: { collections: { CompendiumCollection: { createCompendium: async data => {
        made.push(data);
        const pack = { collection: `world.${data.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, title: data.label, documentName: data.type, locked: false, metadata: { packageType: 'world' } };
        packs.push(pack);
        return pack;
    } } } } };
    try {
        const { resolveDestinations, ensureCompendium, listDestinations, NEW_COMPENDIUM } = await import('../scripts/app/creator.js');
        assert.equal(listDestinations('Actor').at(-1).value, NEW_COMPENDIUM);
        const options = { actorDestination: NEW_COMPENDIUM, actorPackName: ' Sample  Adventure Actors ', itemDestination: NEW_COMPENDIUM, itemPackName: 'Sample Items' };
        await resolveDestinations([{ documentName: 'Actor' }], options);
        assert.equal(options.actorDestination, 'world.sample-adventure-actors');
        assert.equal(options.itemDestination, NEW_COMPENDIUM, 'no compendium is made for a type with nothing to import');
        assert.deepEqual(made, [{ label: 'Sample Adventure Actors', type: 'Actor', system: 'shadowrun5e' }]);
        // The same name again uses the compendium that exists.
        assert.equal(await ensureCompendium('Actor', 'sample adventure actors'), 'world.sample-adventure-actors');
        assert.equal(made.length, 1);
        await assert.rejects(ensureCompendium('Item', '  '), /PackNameMissing/);
        packs[0].locked = true;
        await assert.rejects(ensureCompendium('Actor', 'Sample Adventure Actors'), /PackLocked/);
        game.user.isGM = false;
        await assert.rejects(ensureCompendium('Item', 'Other Items'), /PackNeedsGM/);
        assert.ok(!listDestinations('Item').some(d => d.value === NEW_COMPENDIUM), 'players are not offered it');
    } finally {
        globalThis.game = saved.game; globalThis.foundry = saved.foundry;
    }
});

/* ---- Character sheets ---- */

/** A line with each text at its column, as the PDF reader lays character sheets out. */
const grid = (...cells) => cells.reduce((s, [col, text]) => `${s.padEnd(col)}${text}`, '');
const small = (...cells) => `> ${grid(...cells).slice(2)}`;

const HERO_LAB_SHEET = [
    grid([46, 'Rook']),
    grid([14, 'Metatype: Ogre; Female; Age: 31; Height: 1.9m; Weight:']),
    grid([14, '110kg']),
    grid([14, 'Total Karma: 12; Current Karma: 3; Street Cred: 1; Notoriety:']),
    grid([14, '0; Public Awareness: 0']),
    grid([59, 'Attributes']),
    grid([15, 'Body. . . . . . . . . . .6'], [71, 'Essence . . . . . . .4.2']),
    grid([15, 'Agility . . . . . . . . .5/7'], [71, 'Edge . . . . . . . .3']),
    grid([15, 'Reaction . . . . . . . . .4/5'], [71, 'Magic'], [86, '. . . . . . .5']),
    grid([15, 'Strength . . . . . . . .5'], [71, 'Initiative . . . . .8/9+2D6']),
    grid([15, 'Willpower . . . . . . . .4'], [80, 'Inherent Limits']),
    grid([15, 'Logic . . . . . . . . . .3'], [80, '[8] Physical Limit']),
    grid([15, 'Intuition . . . . . . . .4'], [80, '[5] Mental Limit']),
    grid([15, 'Charisma. . . . . . . . .2'], [80, '[4] Social Limit']),
    grid([58, 'Movement']),
    grid([16, '10m/20m/+2 Land Movement'], [83, '5m/+1 Swimming']),
    grid([27, 'Active Skills'], [78, 'Knowledge Skills']),
    grid([14, '11'], [23, '[A] Blades 5 (6)'], [54, '(Agi)'], [74, '7'], [81, '[5]'], [88, 'Gang Identification 4 (Int)']),
    grid([32, '(Swords +2)'], [74, '6'], [81, '[5]'], [88, 'Corporate Politics'], [116, '3']),
    grid([17, '9'], [23, '[A] Pistols 4 (Agi)'], [74, '6'], [81, '[5] Matrix Games 3 (Log)']),
    grid([32, '(Semi-Automatics'], [89, "(Fantasy RPG's +2)"]),
    grid([17, '5'], [23, '[5] Sneaking 2+2)'], [80, 'Language Skills']),
    grid([17, '7'], [23, '[8] Gymnastics* (Agi)'], [83, 'N English']),
    grid([17, '4'], [23, '[H]'], [30, 'Pilot Ground Craft'], [58, '1 (Rea)'], [74, '7'], [81, '[5] Japanese 3']),
    small([14, 'Vision Enhancement : +2 for visual perception']),
    small([14, 'tests.']),
    grid([17, '8'], [23, '[5] Perception 3 (Int)']),
    grid([26, '2 * Athletics Group 2']),
    grid([18, 'Attribute-Only Tests'], [77, 'Toxin Resistances']),
    grid([23, '6'], [30, 'Composure'], [71, 'Contact (4 / 4)'], [101, '13']),
    '',
    // The right-hand column of the page follows.
    grid([44, 'Physical Damage'], [94, 'Stun Damage']),
    grid([40, 'Positive Qualities']),
    grid([16, 'Bilingual']),
    small([16, 'A character with this quality reads, writes, and speaks a second']),
    small([16, 'language fluently.']),
    grid([16, 'Tough as Nails (Physical) (1)']),
    grid([40, 'Negative Qualities']),
    grid([16, 'Poor Self Control - Combat Monster']),
    grid([40, 'Metatype Abilities']),
    grid([16, 'Enhanced Senses: Low-Light Vision']),
    grid([43, 'Adept Powers']),
    grid([16, 'Improved Reflexes (1)']),
    grid([16, 'Killing Hands']),
    grid([46, 'Spells']),
    grid([14, '10'], [23, '[F] Fireball'], [50, '(Combat: Area, Elemental, Indirect)']),
    small([15, 'Type: P Rng: LOS (A) Dam: P Dur: I'], [72, 'DV: 10'], [86, 'v F-1']),
    grid([38, 'Cyberware (Essence: 1.9)']),
    grid([16, 'Cybereyes (2)'], [94, 'Essence: 0.3']),
    small([19, 'Modifications: Flare Compensation,']),
    small([21, 'Smartlink']),
    grid([16, 'Wired Reflexes (Alphaware) (1)'], [94, 'Essence: 1.6']),
    grid([39, 'Bioware (Essence: 0.4)']),
    grid([16, 'Muscle Toner (2)'], [94, 'Essence: 0.4']),
    grid([47, 'Armor']),
    grid([20, 'Armor Jacket'], [104, '12']),
    small([14, 'Acid: +2,'], [29, 'Electricity: +2,'], [52, 'Fire: +2']),
    small([14, 'Modifications: Chemical Protection (2), Nonconductivity (2)']),
    grid([20, 'Orthoskin (2)'], [104, '+2']),
    grid([32, 'Firearms & Heavy Weapons']),
    grid([14, 'Ares Predator V'], [59, '8P v -1'], [74, '13'], [82, '[7]'], [90, '5/20/40/60']),
    small([17, 'Ammo Usage : 15 (c):']),
    small([19, 'Semi-Auto (1, simple action): 13'], [68, ', 8P Damage']),
    small([17, 'Recoil Compensation : 3']),
    small([17, 'Modifications: Smartgun System, Internal']),
    small([17, 'Regular Ammo : –,'], [42, '_____/15']),
    grid([34, 'Melee & Other Weapons']),
    grid([14, 'Katana'], [59, '9P v -3'], [74, '11'], [82, '[7]'], [94, 'Reach: 1']),
    small([14, 'Monofilament Edged Blade, Extra Long'], [59, '10P v -4'], [74, '11'], [82, '[6]'], [94, 'Reach: 1']),
    grid([14, 'Unarmed Strike'], [62, '5S'], [74, '9'], [82, '[8]'], [94, 'Reach: –']),
    grid([42, 'Matrix Devices']),
    grid([16, 'Renraku Sensei']),
    small([42, 'Device Rating : 3']),
    small([42, 'Data Processing : 3,'], [72, 'Firewall: 3']),
    grid([38, 'Gear (Cash: 1,250¥)']),
    grid([16, '(10x) Stim Patch (6)']),
    grid([16, 'Dropped to Ground']),
    grid([16, 'Renraku Sensei']),
    grid([16, 'Survival Kit']),
    grid([44, 'Identities']),
    grid([16, 'Jane Roe']),
    small([19, 'Fake SIN']),
    small([19, 'Lifestyles: (1 month) Low Lifestyle [Comforts & Necessities (2),']),
    small([21, 'Neighborhood (2), Security (2)]']),
    small([19, 'Licenses & SINs : Fake License: Restricted Cyberware (4), Fake SIN (4)']),
    grid([45, 'Contacts']),
    grid([14, 'Old Marta (Street Doc)']),
    small([17, 'Connection: 3'], [40, 'Loyalty: 2']),
    small([14, 'Type: Legwork']),
    grid([45, 'Vehicles']),
    small([16, 'Yamaha Growler']),
    small([16, 'CHASSIS: YAMAHA GROWLER']),
    small([16, 'Handling 4, Handling (Off-Road)'], [62, '5, Speed'], [77, '3, Acceleration'], [100, '1, Body']),
    small([16, '5, Pilot'], [28, '1, Sensor'], [43, '1, Seating'], [59, '1, Device Rating'], [84, '1, Data']),
    small([16, 'Processing 1, Firewall'], [48, '1']),
    small([16, 'Condition Monitor: 9']),
    small([16, 'Armor: 5H']),
    small([16, 'Vehicle Mods:']),
    small([20, 'Off-Road Tires']),
    grid([28, 'Background & Personal Details']),
    grid([14, 'Rook grew up fixing bikes behind a noodle stand.']),
    // Hero Lab then prints the rules text of everything above.
    grid([40, 'Positive Qualities']),
    grid([16, 'Bilingual']),
    small([16, 'A character with this quality reads, writes, and speaks a second']),
    grid([46, 'Equipment']),
    grid([16, 'Ares Predator V']),
].join('\n');

test('character sheets: Hero Lab (Shadowrun Missions pre-generated characters)', () => {
    const { records } = parseText(HERO_LAB_SHEET);
    assert.deepEqual(records.map(r => `${r.type}:${r.name}`), ['character:Rook', 'vehicle:Yamaha Growler']);
    const [pc, bike] = records;
    const f = pc.fields;
    assert.equal(f.npc, false);
    assert.equal(f.metatype, 'ork');
    assert.equal(f.metavariant, 'Ogre');
    assert.equal(f.karma, 3);
    assert.equal(f.nuyen, 1250);
    assert.deepEqual(f.attributes.agility, { base: 5, augmented: 7 });
    assert.deepEqual(f.attributes.essence, { base: 4.2 });
    assert.deepEqual(f.attributes.magic, { base: 5 });
    assert.deepEqual(f.initiative.meatspace, { base: 9, dice: 2 });
    assert.deepEqual(f.limits, { physical: 8, mental: 5, social: 4 });
    assert.match(f.description, /^Sex: Female, Age: 31, Height: 1\.9m, Weight: 110kg, Street Cred: 1\n\nRook grew up/);
    const skills = Object.fromEntries(pc.skills.map(s => [s.name, s]));
    assert.deepEqual(pc.skills.filter(s => s.category === 'active').map(s => `${s.key} ${s.rating}`),
        ['blades 5', 'pistols 4', 'sneaking 2', 'gymnastics 2', 'pilot_ground_craft 1', 'perception 3']);
    assert.deepEqual(skills.Blades.specs, ['Swords']);
    assert.deepEqual(skills.Pistols.specs, ['Semi-Automatics'], 'a specialisation split over two lines');
    assert.equal(skills.Gymnastics.rating, 2, 'from its skill group');
    assert.equal(skills['Corporate Politics'].rating, 3, 'the rating in its own cell');
    assert.equal(skills['Matrix Games'].knowledgeType, 'academic');
    assert.deepEqual(skills['Matrix Games'].specs, ["Fantasy RPG's"]);
    assert.equal(skills.English.native, true);
    assert.equal(skills.Japanese.category, 'language');
    const of = type => pc.children.filter(c => c.type === type);
    assert.deepEqual(of('quality').map(c => `${c.name}/${c.fields.type}/${c.fields.rating ?? ''}`), [
        'Bilingual/positive/', 'Tough as Nails (Physical)/positive/1', 'Poor Self Control: Combat Monster/negative/', 'Enhanced Senses: Low-Light Vision/positive/',
    ]);
    assert.deepEqual(of('adept_power').map(c => [c.name, c.fields.rating]), [['Improved Reflexes', 1], ['Killing Hands', undefined]]);
    assert.deepEqual(of('spell')[0].fields, { category: 'Combat', descriptors: 'Area, Elemental, Indirect', type: 'P', range: 'LOS (A)', duration: 'I', drain: 'F-1', damage: 'Physical' });
    assert.deepEqual(of('cyberware').map(c => [c.name, c.fields.rating, c.fields.essence, c.fields.grade]), [['Cybereyes', 2, '0.3', undefined], ['Wired Reflexes', 1, '1.6', 'Alphaware']]);
    assert.equal(of('cyberware')[0].fields.notes, 'Flare Compensation, Smartlink');
    assert.deepEqual(of('bioware').map(c => [c.name, c.fields.rating]), [['Muscle Toner', 2], ['Orthoskin', 2]], 'ware listed with the armor for its bonus is ware');
    assert.deepEqual(of('armor').map(c => [c.name, c.fields.armor, c.fields.notes]), [['Armor Jacket', '12', 'Chemical Protection (2), Nonconductivity (2)']]);
    const [gun, katana, edge, fist] = of('weapon');
    assert.deepEqual([gun.name, gun.fields.damage, gun.fields.ap, gun.fields.accuracy, gun.fields.mode, gun.fields.rc, gun.fields.ammo], ['Ares Predator V', '8P', '-1', '7', 'SA', '3', '15(c)']);
    assert.match(gun.fields.notes, /^Smartgun System, Internal; Ammunition: Regular Ammo; Ranges: 5\/20\/40\/60$/);
    assert.deepEqual([katana.fields.category, katana.fields.reach, katana.fields.damage], ['melee', '1', '9P']);
    assert.equal(edge.name, 'Monofilament Edged Blade, Extra Long', 'a long weapon name in small type is still a weapon');
    assert.equal(fist.fields.damage, '5S');
    assert.deepEqual(of('device').map(c => [c.name, c.fields.category, c.fields.rating, c.fields.firewall]), [['Renraku Sensei', 'commlink', '3', '3']]);
    assert.deepEqual(of('equipment').map(c => [c.name, c.fields.quantity, c.fields.rating]), [['Stim Patch', 10, 6], ['Survival Kit', 1, undefined]], 'not the device again, nor where it is carried');
    assert.deepEqual(of('sin').map(c => [c.name, c.fields.rating, c.fields.notes]), [['Jane Roe', 4, 'Fake SIN; Licenses: Restricted Cyberware (4)']]);
    assert.deepEqual(of('lifestyle').map(c => [c.name, c.fields.type]), [['Low Lifestyle', 'Low']]);
    assert.deepEqual(of('contact').map(c => [c.name, c.fields.type, c.fields.connection, c.fields.loyalty]), [['Old Marta', 'Street Doc', 3, 2]]);
    assert.deepEqual(bike.fields.vehicle, { handling: 4, speed: 3, acceleration: 1, body: 5, armor: 5, pilot: 1, sensor: 1, seats: 1, vehicleType: 'ground', isDrone: false, off_road_handling: 5 });
    assert.equal(bike.fields.notes, 'Vehicle Mods: Off-Road Tires');
    // Everything builds.
    const built = buildActor(pc);
    assert.equal(built.data.type, 'character');
    assert.equal(built.data.system.attributes.agility.base, 5);
    for (const c of built.plan.children) assert.equal(buildItem({ ...c, owned: true }).data.name, c.name);
    assert.equal(buildActor(bike).data.type, 'vehicle');
});

test('pdf: a Hero Lab sheet is read one page column after the other, small type marked', async () => {
    const { _internal } = await import('../scripts/app/pdf.js');
    const items = [];
    const put = (str, x, y, size = 10) => items.push({ str, transform: [size, 0, 0, size, x, y], width: str.length * size * 0.45, height: size });
    put('Rook', 161, 744, 12);
    put('Metatype: Human; Female', 36, 728);
    put('Attributes', 153, 684, 12); put('Physical Damage', 348, 684, 12);
    put('Positive Qualities', 116, 600, 12.5); put('Firearms & Heavy Weapons', 360, 600, 12.5);
    put('Bilingual', 41, 585); put('Ares Predator V', 313, 585, 9); put('8P v -1', 424, 585, 8); put('[7]', 499, 585, 8);
    put('A character with this quality reads a second', 41, 575, 8); put('Ammo Usage : 15 (c):', 321, 575, 8);
    put('Biocompatibility', 41, 574);                                      // printed over the line of small type
    put('Validation Report (0 issues):', 39, 58, 8);
    put('Hero Lab and the Hero Lab logo are Registered Trademarks of LWD Technology, Inc.', 116, 46, 6);
    const { text, sheet } = _internal.pagesToText([{ pageNo: 1, items, width: 612, height: 792 }], 'auto');
    assert.equal(sheet, true);
    const lines = text.split('\n').filter(Boolean);
    assert.deepEqual(lines.map(l => l.trim().replace(/\s{2,}/g, ' | ')), [
        'Rook', 'Metatype: Human; Female', 'Attributes', 'Positive Qualities', 'Bilingual', 'Biocompatibility', '> | A character with this quality reads a second',
        'Physical Damage', 'Firearms & Heavy Weapons', 'Ares Predator V | 8P v -1 | [7]', '> | Ammo Usage : 15 (c):',
    ]);
    assert.ok(lines[9].indexOf('Ares') < 20, 'the right-hand column starts at the left again');
});

const CHUMMER_SHEET = [
    grid([100, 'R O O K']),
    grid([15, 'NAME:'], [36, 'Jane Roe as "Rook"']),
    grid([15, 'METATYPE:'], [36, 'Troll'], [101, 'AGE:'], [122, '40']),
    grid([15, 'SEX:'], [36, 'female'], [58, 'HEIGHT:'], [79, '250 cm'], [101, 'WEIGHT:'], [122, '300 kg']),
    grid([15, 'MOVEMENT:'], [36, '14/28 (1m/hit)'], [58, 'SWIM:'], [79, '10 (1m/hit)']),
    grid([15, 'NUYEN:'], [36, '1,500¥'], [58, 'KARMA:'], [79, '4']),
    grid([16, 'PHYSICAL ATTRIBUTES'], [50, 'MENTAL ATTRIBUTES'], [82, 'SPECIAL ATTRIBUTES'], [120, 'INITIATIVE']),
    grid([16, 'BODY: 9'], [48, 'CHARISMA: 2'], [81, 'EDGE: 3'], [113, 'INITIATIVE: 9 +2D6']),
    grid([16, 'AGILITY: 3 (5)'], [48, 'INTUITION: 5'], [81, 'ESSENCE: 3.5']),
    grid([16, 'REACTION: 4'], [48, 'LOGIC: 2']),
    grid([16, 'STRENGTH: 8'], [48, 'WILLPOWER: 5']),
    grid([26, 'PHYSICAL LIMIT: 10'], [76, 'MENTAL LIMIT: 5'], [125, 'SOCIAL LIMIT: 4']),
    grid([37, 'ACTIVE SKILLS'], [102, 'ACTIVE SKILLS'], [163, 'KNOWLEDGE SKILLS']),
    grid([15, 'SKILL'], [60, 'RTG'], [69, 'POOL'], [80, 'SKILL'], [125, 'RTG'], [134, 'POOL'], [144, 'SKILL'], [190, 'RTG'], [199, 'POOL']),
    grid([15, 'Combat Active'], [80, 'Physical Active'], [144, 'Street']),
    grid([15, 'Automatics AGI'], [62, '6'], [71, '11'], [80, 'Tracking INT'], [127, '3'], [137, '8'], [144, 'Gangs INT'], [192, '4'], [201, '9']),
    grid([15, 'Clubs'], [62, '5'], [71, '11'], [80, 'Escape Artist AGI'], [127, '1'], [137, '6'], [144, 'Language']),
    grid([21, 'AGI +1'], [82, '(Cuffs +2)'], [144, 'English INT'], [190, 'Native']),
    grid([15, 'QUALITY'], [134, 'PHYSICAL DAMAGE']),
    grid([15, 'Ambidextrous'], [133, 'SR5 71'], [179, 'STUN DAMAGE TRACK']),
    grid([15, 'Dimmer Bulb: 3'], [133, 'RF 154']),
    grid([14, 'IMPLANT'], [127, 'ESSENCE'], [167, 'GRADE']),
    grid([14, 'Cyberears 1'], [128, '0.11'], [164, 'Betaware'], [194, 'SR5 453']),
    grid([17, 'Damper, Sound Link;']),
    grid([14, 'Muscle Toner 2'], [128, '0.40'], [165, 'None'], [194, 'SR5 461']),
    grid([14, 'ARMOR'], [122, 'VALUE'], [139, 'EQUIPPED']),
    grid([14, 'Armor Jacket'], [125, '12'], [143, '**'], [194, 'SR5 437']),
    grid([17, 'Nonconductivity 6;']),
    grid([14, 'WEAPON'], [59, 'POOL'], [74, 'ACCURACY'], [102, 'DAMAGE'], [130, 'AP'], [144, 'MODE'], [158, 'RC'], [167, 'AMMO'], [178, '[LOADED]']),
    grid([14, 'Ares Alpha'], [59, '13'], [76, '5 (7)'], [103, '11P'], [129, '-2'], [141, 'SA/BF/FA'], [155, '2 (3)'], [167, '42(c)'], [194, 'SR5 428']),
    grid([68, 'RANGE'], [100, 'S'], [117, 'M'], [135, 'L'], [152, 'E']),
    grid([66, 'Assault Rifles'], [98, '0-25'], [114, '26-150'], [131, '151-350'], [148, '351-550']),
    grid([17, 'Smartgun System, Internal;']),
    grid([14, 'Under:'], [23, 'Ares Alpha Grenade'], [59, '10'], [76, '4 (6)'], [103, 'Grenade'], [129, '-'], [141, 'SS'], [155, '2 (3)'], [167, '6(c)'], [194, 'SR5 428']),
    grid([23, 'Launcher']),
    grid([14, 'Grenade: Flash-Bang'], [59, '9'], [76, '8'], [103, '10S (10m Radius)'], [129, '-4'], [155, '2'], [167, '5'], [194, 'SR5 435']),
    grid([14, 'WEAPON'], [79, 'POOL'], [94, 'ACCURACY'], [119, 'DAMAGE'], [143, 'AP'], [158, 'REACH']),
    grid([14, 'Combat Knife'], [79, '12'], [96, '6'], [120, '10P'], [143, '-3'], [160, '1'], [194, 'SR5 422']),
    grid([15, 'NAME'], [54, 'RTG'], [62, 'QTY'], [80, 'NAME'], [119, 'RTG'], [127, 'QTY'], [144, 'NAME'], [183, 'RTG'], [191, 'QTY']),
    grid([15, 'Ammo: APDS (Assault Rifles)'], [54, '-'], [60, '120'], [67, 'SR5 434'], [80, 'Grenade: Flash-Bang'], [119, '-'], [127, '5'], [133, 'SR5 435'], [144, 'Medkit'], [183, '6'], [191, '1'], [197, 'SR5 450']),
    grid([14, 'DEVICE'], [83, 'CATEGORY'], [106, 'RATING'], [120, 'ATTACK'], [136, 'SLEAZE'], [152, 'DATA PROC.'], [175, 'FIREWALL']),
    grid([14, 'Fairlight Caliban'], [84, 'Commlinks'], [109, '7'], [122, '0'], [138, '0'], [156, '7'], [177, '7'], [194, 'SR5 438']),
    grid([14, 'VEHICLE'], [82, 'HANDLING'], [97, 'ACCEL'], [107, 'SPEED'], [117, 'PILOT'], [128, 'BODY'], [137, 'ARMOR'], [148, 'SENSOR'], [161, 'CM'], [167, 'SEATS'], [178, 'DEVICE']),
    grid([14, 'Ares Roadmaster'], [87, '3/3'], [99, '1'], [109, '3'], [119, '3'], [129, '18'], [139, '18'], [151, '3'], [161, '21'], [169, '8'], [181, '3'], [194, 'SR5 464']),
    grid([17, 'Rigger Interface;']),
].join('\n');

test('character sheets: Chummer5a', () => {
    const { records } = parseText(CHUMMER_SHEET);
    assert.deepEqual(records.map(r => `${r.type}:${r.name}`), ['character:Rook', 'vehicle:Ares Roadmaster']);
    const [pc, truck] = records;
    const f = pc.fields;
    assert.equal(f.npc, false);
    assert.equal(f.metatype, 'troll');
    assert.equal(f.nuyen, 1500);
    assert.deepEqual(f.attributes.agility, { base: 3, augmented: 5 });
    assert.deepEqual(f.initiative.meatspace, { base: 9, dice: 2 });
    assert.deepEqual(f.limits, { physical: 10, mental: 5, social: 4 });
    assert.match(f.description, /^Name: Jane Roe, Sex: female, Age: 40, Height: 250 cm, Weight: 300 kg$/);
    assert.deepEqual(pc.skills.map(s => `${s.name} ${s.native ? 'N' : s.rating} ${s.category}${s.specs.length ? ` (${s.specs})` : ''}`),
        ['Automatics 6 active', 'Clubs 5 active', 'Tracking 3 active', 'Escape Artist 1 active (Cuffs)', 'Gangs 4 knowledge', 'English N language']);
    const of = type => pc.children.filter(c => c.type === type);
    assert.deepEqual(of('quality').map(c => [c.name, c.fields.rating, c.fields.source]), [['Ambidextrous', undefined, 'SR5 p. 71'], ['Dimmer Bulb', 3, 'RF p. 154']], 'the damage tracks beside the table are not part of it');
    assert.deepEqual(of('cyberware').map(c => [c.name, c.fields.rating, c.fields.essence, c.fields.grade, c.fields.notes]), [['Cyberears', 1, '0.11', 'Betaware', 'Damper, Sound Link']]);
    assert.deepEqual(of('bioware').map(c => [c.name, c.fields.rating, c.fields.essence]), [['Muscle Toner', 2, '0.40']]);
    assert.deepEqual(of('armor').map(c => [c.name, c.fields.armor, c.fields.notes]), [['Armor Jacket', '12', 'Nonconductivity 6']]);
    const [rifle, launcher, grenade, knife] = of('weapon');
    assert.deepEqual([rifle.name, rifle.fields.accuracy, rifle.fields.damage, rifle.fields.ap, rifle.fields.mode, rifle.fields.ammo, rifle.fields.category], ['Ares Alpha', '5 (7)', '11P', '-2', 'SA/BF/FA', '42(c)', 'Assault Rifle']);
    assert.equal(launcher.name, 'Ares Alpha Grenade Launcher', 'an underbarrel weapon with its name on two lines');
    assert.deepEqual([grenade.name, grenade.fields.damage, grenade.fields.blast, grenade.fields.quantity], ['Grenade: Flash-Bang', '10S', '10m Radius', 5], 'its number comes from the gear list');
    assert.deepEqual([knife.fields.category, knife.fields.reach], ['melee', '1']);
    assert.deepEqual(of('ammo').map(c => [c.name, c.fields.quantity]), [['APDS (Assault Rifles)', 120]]);
    assert.deepEqual(of('equipment').map(c => [c.name, c.fields.rating, c.fields.quantity]), [['Medkit', 6, 1]]);
    assert.deepEqual(of('device').map(c => [c.name, c.fields.category, c.fields.rating, c.fields.firewall]), [['Fairlight Caliban', 'commlink', '7', '7']]);
    assert.deepEqual(truck.fields.vehicle, { handling: 3, speed: 3, acceleration: 1, body: 18, armor: 18, pilot: 3, sensor: 3, seats: 8, vehicleType: 'ground', isDrone: false, off_road_handling: 3 });
    const built = buildActor(pc);
    for (const c of built.plan.children) assert.equal(buildItem({ ...c, owned: true }).data.name, c.name);
});
