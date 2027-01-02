import { describe, expect, test } from 'bun:test';
import { repairMarkup } from '../src/fixer';
import { OBSIDIAN_GEMMA4_SCHEMA } from '../src/obsidian-gemma4-preset';
import { learnSchemas, type SchemaRegistry } from '../src/schema-store';

describe('repairMarkup', () => {
  test('leaves valid XML/HTML unchanged', () => {
    const input = 'Hello <status hp="10"><note>ok</note></status> world.';
    const result = repairMarkup(input);
    expect(result.changed).toBe(false);
    expect(result.fixed).toBe(input);
    expect(result.fixes).toHaveLength(0);
  });

  test('closes unclosed tags at end of response', () => {
    const input = '<status><hp>10/10';
    const result = repairMarkup(input);
    expect(result.changed).toBe(true);
    expect(result.fixed).toBe('<status><hp>10/10</hp></status>');
  });

  test('fixes mismatched nesting', () => {
    const input = '<outer><inner>text</outer>';
    const result = repairMarkup(input);
    expect(result.changed).toBe(true);
    expect(result.fixed).toBe('<outer><inner>text</inner></outer>');
  });

  test('removes stray closing tags', () => {
    const input = 'Hello </orphan> world';
    const result = repairMarkup(input);
    expect(result.changed).toBe(true);
    expect(result.fixed).toBe('Hello  world');
  });

  test('fixes wrong-case closing tags', () => {
    const input = '<Status>Active</status>';
    const result = repairMarkup(input);
    expect(result.changed).toBe(true);
    expect(result.fixed).toBe('<Status>Active</Status>');
  });

  test('quotes unquoted attributes and normalizes single quotes', () => {
    const input = `<div class=card data-id='42'>Hello</div>`;
    const result = repairMarkup(input);
    expect(result.changed).toBe(true);
    expect(result.fixed).toBe('<div class="card" data-id="42">Hello</div>');
  });

  test('handles void HTML elements without adding closing tags', () => {
    const input = '<p>Line 1<br>Line 2<hr></p>';
    const result = repairMarkup(input);
    expect(result.fixed).toBe('<p>Line 1<br />Line 2<hr /></p>');
  });

  test('preserves fenced and inline code blocks', () => {
    const input = 'Example: `<div>unclosed` and:\n```xml\n<broken><tag>\n```\nDone.';
    const result = repairMarkup(input);
    expect(result.changed).toBe(false);
    expect(result.fixed).toBe(input);
  });

  test('fixes typos in closing tags via fuzzy matching', () => {
    const input = '<status>Active</stauts> and more text';
    const result = repairMarkup(input);
    expect(result.changed).toBe(true);
    expect(result.fixed).toBe('<status>Active</status> and more text');
  });

  test('learns schemas and auto-closes accidentally nested leaf sibling tags', () => {
    const schemas: SchemaRegistry = {};
    const validSample = `<sc-cast><sc-char><name>A</name><role>wife</role><mood>happy</mood><attire>dress</attire><goal>talk</goal><place>room</place><doing>sitting</doing></sc-char></sc-cast>`;
    expect(learnSchemas(validSample, schemas)).toBe(true);

    const broken = `<sc-cast>\n<sc-char><name>Lisbet</name><role>wife<mood>Desperate</mood><attire>Naked</attire><goal>More sex</goal><place>On mattress</place><doing>Arching back</doing></role></sc-char>\n</sc-cast>`;
    const result = repairMarkup(broken, schemas);
    expect(result.changed).toBe(true);
    expect(result.fixed).toBe(
      `<sc-cast>\n<sc-char><name>Lisbet</name><role>wife</role><mood>Desperate</mood><attire>Naked</attire><goal>More sex</goal><place>On mattress</place><doing>Arching back</doing></sc-char>\n</sc-cast>`
    );
  });

  test('auto-closes unclosed leaf and record tags before next sibling record (<sc-char>)', () => {
    const schemas: SchemaRegistry = {};
    const validSample = `<sc-cast><sc-char><name>A</name><role>r</role><mood>m</mood><attire>a</attire><goal>g</goal><place>p</place><doing>d</doing></sc-char></sc-cast>`;
    expect(learnSchemas(validSample, schemas)).toBe(true);

    const broken = `<sc-cast>
<sc-char><name>Lyra</name><role>Mother</role><mood>Indifferent</mood><attire>Silk gown</attire><goal>Finalize contract</goal><place>Near the door</place><doing>Smoothing her hair
<sc-char><name>Ignis</name><role>Father</role><mood>Satisfied</mood><attire>Heavy robes</attire><goal>Secure lineage</goal><place>By the fireplace</place><doing>Staring at the fire
</doing></sc-char></sc-cast>`;
    const result = repairMarkup(broken, schemas);
    expect(result.changed).toBe(true);
    expect(result.fixed).toBe(`<sc-cast>
<sc-char><name>Lyra</name><role>Mother</role><mood>Indifferent</mood><attire>Silk gown</attire><goal>Finalize contract</goal><place>Near the door</place><doing>Smoothing her hair
</doing></sc-char><sc-char><name>Ignis</name><role>Father</role><mood>Satisfied</mood><attire>Heavy robes</attire><goal>Secure lineage</goal><place>By the fireplace</place><doing>Staring at the fire
</doing></sc-char></sc-cast>`);
  });

  test('wraps stray bare text inside containers using bareTextRules', () => {
    const schemas: SchemaRegistry = {
      opt: {
        children: ['align', 'action', 'stakes', 'heat'],
        seenAsLeaf: false,
        bareTextRules: [{ pattern: '^[1-3]$', wrapIn: 'heat' }],
      },
    };
    const broken = `<opt><align>chaotic</align><action>Wake her up with a tease</action><stakes>A playful morning encounter</stakes>3</opt>`;
    const result = repairMarkup(broken, schemas);
    expect(result.changed).toBe(true);
    expect(result.fixed).toBe(
      `<opt><align>chaotic</align><action>Wake her up with a tease</action><stakes>A playful morning encounter</stakes><heat>3</heat></opt>`
    );
    expect(repairMarkup(result.fixed, schemas).changed).toBe(false);
  });

  test('fixes typos in opening tags against parent schema (<att_ire> -> <attire>)', () => {
    const schemas: SchemaRegistry = {
      'sc-user': { children: ['attire', 'place', 'doing'], seenAsLeaf: false },
    };
    const broken = `<sc-user><att_ire>Naked</att_ire><place>Bed</place><doing>Sleeping</doing></sc-user>`;
    const result = repairMarkup(broken, schemas);
    expect(result.changed).toBe(true);
    expect(result.fixed).toBe(
      `<sc-user><attire>Naked</attire><place>Bed</place><doing>Sleeping</doing></sc-user>`
    );
    expect(repairMarkup(result.fixed, schemas).changed).toBe(false);
  });

  test('fixes label typos only inside tags with allowedLabels and ignores prose', () => {
    const schemas: SchemaRegistry = {
      subject_status: {
        children: [],
        seenAsLeaf: true,
        allowedLabels: ['Subject', 'Position', 'Physical', 'Psychological', 'Feelings'],
      },
    };
    const input =
      `Outside prose Psychosychological: untouched.\n` +
      `<subject_status>\n` +
      `Subject: Hero\n` +
      `Psychosychological: Tense\n` +
      `</subject_status>\n` +
      `After prose Psychosychological: untouched.`;
    const result = repairMarkup(input, schemas);
    expect(result.changed).toBe(true);
    expect(result.fixed).toBe(
      `Outside prose Psychosychological: untouched.\n` +
        `<subject_status>\n` +
        `Subject: Hero\n` +
        `Psychological: Tense\n` +
        `</subject_status>\n` +
        `After prose Psychosychological: untouched.`
    );
    expect(repairMarkup(result.fixed, schemas).changed).toBe(false);
  });

  test('fixes typo on slash-separated label subpart (Uqipped -> Held/Equipped)', () => {
    const schemas: SchemaRegistry = {
      subject_status: {
        children: [],
        seenAsLeaf: true,
        allowedLabels: ['Subject', 'Held/Equipped', 'Key Inventory'],
      },
    };
    const input = `<subject_status>\nUqipped: Sword\nHeld/Uqipped: Shield\n</subject_status>`;
    const result = repairMarkup(input, schemas);
    expect(result.changed).toBe(true);
    expect(result.fixed).toBe(
      `<subject_status>\nHeld/Equipped: Sword\nHeld/Equipped: Shield\n</subject_status>`
    );
  });

  test('repairs bracketed BB8 header and field values in <deep_archive> via lineRules', () => {
    const schemas: SchemaRegistry = {
      deep_archive: {
        children: [],
        seenAsLeaf: true,
        lineRules: [
          {
            pattern: '^(BB8\\|)\\[(\\d{1,9})\\](\\|)',
            replace: '$1$2$3',
          },
          {
            pattern: '^\\[([AFICPKLTRMQD]\\d{3,6})\\s+(?!player\\]|creator\\])([^\\]\\r\\n]+)\\]\\s*(.*)$',
            replace: '[$1 player] $2: $3',
          },
          {
            pattern: '^(\\s*(?:state|source|via):\\s*)\\[([^\\]\\r\\n]+)\\]\\s*$',
            replace: '$1$2',
          },
        ],
      },
    };
    const input = `<deep_archive>\nBB8|[2]|clock|open|ok|yes\nNEXT|999\n[I001 Johanna] Seeking pregnancy\nstate: [completed]\nsource: [R002]\nvia: [seeding event]\nEND_BB8\n</deep_archive>`;
    const result = repairMarkup(input, schemas);
    expect(result.changed).toBe(true);
    expect(result.fixed).toBe(
      `<deep_archive>\nBB8|2|clock|open|ok|yes\nNEXT|999\n[I001 player] Johanna: Seeking pregnancy\nstate: completed\nsource: R002\nvia: seeding event\nEND_BB8\n</deep_archive>`
    );
    expect(repairMarkup(result.fixed, schemas).changed).toBe(false);
  });

  test('applies generic wrapRules configured on any schema preset', () => {
    const schemas: SchemaRegistry = {
      hud: {
        children: ['scene', 'user', 'cast'],
        seenAsLeaf: false,
        wrapRules: [
          {
            pattern: '(<\\/scene>\\s*)(?!<user\\b)(?:[^\\r\\n<]{1,60})?(<attire>[\\s\\S]*?<\\/inv>)(?!\\s*<\\/user>)',
            replace: '$1<user>$2</user>',
          },
        ],
      },
      scene: { children: ['time', 'loc', 'mood'], seenAsLeaf: false },
      user: { children: ['attire', 'pos', 'state', 'inv'], seenAsLeaf: false },
    };
    const broken = `<hud><scene><time>8 PM</time></scene>\nsca255<attire>Casual</attire><pos>Table</pos><state>Restless</state><inv>None</inv>\n<cast></cast></hud>`;
    const result = repairMarkup(broken, schemas);
    expect(result.changed).toBe(true);
    expect(result.fixed).toBe(
      `<hud><scene><time>8 PM</time></scene>\n<user><attire>Casual</attire><pos>Table</pos><state>Restless</state><inv>None</inv></user>\n<cast></cast></hud>`
    );
    expect(repairMarkup(result.fixed, schemas).changed).toBe(false);
  });

  test('closes missing ">\" in unclosed attribute before next tag (<opt ... focus="...<title>)', () => {
    const schemas: SchemaRegistry = {
      choices: { children: ['opt'], seenAsLeaf: false },
      opt: { children: ['title', 'act', 'cost'], seenAsLeaf: false },
    };
    const broken = `<choices>\n<opt tag="lateral" heat="2" focus="Prop: The Bed Sheets<title>Tear the Silk</title><act>Pull it away.</act><cost>Modesty gone.</cost>\n<opt tag="direct" heat="1"><title>Next</title><act>Go.</act><cost>Risk.</cost></opt>\n</choices>`;
    const result = repairMarkup(broken, schemas);
    expect(result.changed).toBe(true);
    expect(result.fixed).toContain('focus="Prop: The Bed Sheets"><title>');
    expect(result.fixed).toContain('</cost></opt>');
    expect(repairMarkup(result.fixed, schemas).changed).toBe(false);
  });

  test('closes missing ">\" on opening tag colliding with quoted text (<title"Stay Put"<act>)', () => {
    const schemas: SchemaRegistry = {
      choices: { children: ['opt'], seenAsLeaf: false },
      opt: { children: ['title', 'act', 'cost'], seenAsLeaf: false },
      title: { children: [], seenAsLeaf: true },
      act: { children: [], seenAsLeaf: true },
      cost: { children: [], seenAsLeaf: true },
    };
    const broken = `<choices>\n<opt tag="direct" heat="2" focus="NPC: Laura"><title"Stay Put"<act>Press down.</act><cost>Shallow breath.</cost></opt>\n</choices>`;
    const result = repairMarkup(broken, schemas);
    expect(result.changed).toBe(true);
    expect(result.fixed).toContain('<title>"Stay Put"</title><act>Press down.</act>');
    expect(repairMarkup(result.fixed, schemas).changed).toBe(false);
  });

  test('closes missing ">\" when text follows quoted title before next tag (<title"..." , text.<cost>)', () => {
    const schemas: SchemaRegistry = {
      choices: { children: ['opt'], seenAsLeaf: false },
      opt: { children: ['title', 'act', 'cost'], seenAsLeaf: false },
      title: { children: [], seenAsLeaf: true },
      act: { children: [], seenAsLeaf: true },
      cost: { children: [], seenAsLeaf: true },
    };
    const broken = `<choices>\n<opt tag="personal" heat="2" focus="NPC: Laura's Heart"><title"Tell Her You Love Her", you whisper, just to see her freeze.<cost>Could break the mood.</cost></opt>\n</choices>`;
    const result = repairMarkup(broken, schemas);
    expect(result.changed).toBe(true);
    expect(result.fixed).toContain(
      '<title>"Tell Her You Love Her", you whisper, just to see her freeze.</title><cost>Could break the mood.</cost>'
    );
    expect(repairMarkup(result.fixed, schemas).changed).toBe(false);
  });

  test('splits trailing action into <act> inside <opt> using OBSIDIAN_GEMMA4_SCHEMA wrapRules', () => {
    const raw = `<choices>\n<opt tag="personal" heat="2" focus="NPC: Laura's Heart"><title"Tell Her You Love Her", you whisper, just to see her freeze.<cost>Could break the mood.</cost></opt>\n<opt tag="direct" heat="1"><title>Wait</title><cost>Time passes.</cost></opt>\n</choices>`;
    const once = repairMarkup(raw, OBSIDIAN_GEMMA4_SCHEMA);
    expect(once.changed).toBe(true);
    expect(once.fixed).toContain(
      '<title>"Tell Her You Love Her"</title><act>you whisper, just to see her freeze.</act><cost>Could break the mood.</cost>'
    );
    expect(once.fixed).toContain('<title>Wait</title><act></act><cost>Time passes.</cost>');
    expect(repairMarkup(once.fixed, OBSIDIAN_GEMMA4_SCHEMA).changed).toBe(false);

    const alreadyClosed = `<choices>\n<opt tag="personal" heat="2" focus="NPC: Laura's Heart"><title>"Tell Her You Love Her", you whisper, just to see her freeze.</title><cost>Could break the mood.</cost></opt>\n</choices>`;
    const twice = repairMarkup(alreadyClosed, OBSIDIAN_GEMMA4_SCHEMA);
    expect(twice.changed).toBe(true);
    expect(twice.fixed).toContain(
      '<title>"Tell Her You Love Her"</title><act>you whisper, just to see her freeze.</act><cost>Could break the mood.</cost>'
    );
    expect(repairMarkup(twice.fixed, OBSIDIAN_GEMMA4_SCHEMA).changed).toBe(false);
  });

  test('is idempotent', () => {
    const input = '<stats hp=10><buff>Haste</STATS>';
    const once = repairMarkup(input);
    const twice = repairMarkup(once.fixed);
    expect(twice.changed).toBe(false);
    expect(twice.fixed).toBe(once.fixed);
  });
});
