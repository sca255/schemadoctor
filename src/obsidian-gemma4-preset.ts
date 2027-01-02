import type { SchemaRegistry } from './schema-store';

/**
 * Built-in verified schema preset for OBSIDIAN ATELIER v4.3 // Gemma 4 Dual-Zone Engine.
 */
export const OBSIDIAN_GEMMA4_SCHEMA: SchemaRegistry = {
  plan: { children: [], seenAsLeaf: true },
  tracker: {
    children: [],
    seenAsLeaf: true,
    lineRules: [
      {
        pattern: '^(\\s*\\d{1,2}:\\d{2}(?:\\s*[APap][Mm])?)\\s*,\\s*([^|\\r\\n]+\\|[^|\\r\\n]+\\|[^|\\r\\n]+)\\s*$',
        replace: '$1 | $2',
        description: 'Fixed missing pipe separator in <tracker>',
      },
      {
        pattern: '^\\s*([^|\\r\\n]+\\|[^|\\r\\n]+\\|[^|\\r\\n]+?)\\s*$',
        replace: '$1 | —',
        description: 'Added missing 4th field placeholder in <tracker>',
      },
    ],
  },
  thought: { children: [], seenAsLeaf: true },
  prop: { children: [], seenAsLeaf: true },

  hud: {
    children: ['carry', 'scene', 'you', 'cast', 'threads', 'clocks', 'canon'],
    seenAsLeaf: false,
    wrapRules: [
      {
        pattern: '(<\\/scene>\\s*)(?!<you\\b)(?:<user>)?(?:[^\\r\\n<]{1,60})?(<attire>[\\s\\S]*?<\\/inv>)(?:<\\/user>)?(?!\\s*<\\/you>)',
        replace: '$1<you>$2</you>',
        description: 'Wrapped/renamed <user> -> <you>...</you> inside <hud>',
      },
    ],
  },
  carry: { children: [], seenAsLeaf: true },
  scene: { children: ['time', 'loc', 'mood', 'phase'], seenAsLeaf: false },
  you: { children: ['attire', 'pos', 'state', 'inv'], seenAsLeaf: false },
  cast: { children: ['npc'], seenAsLeaf: false },
  npc: {
    children: ['name', 'color', 'mood', 'voice', 'attire', 'pos', 'want', 'knows', 'bond'],
    seenAsLeaf: false,
  },
  threads: { children: ['item'], seenAsLeaf: false },
  clocks: { children: ['clock'], seenAsLeaf: false },
  canon: { children: ['fact'], seenAsLeaf: false },

  sable: { children: ['say', 'shiny', 'bet'], seenAsLeaf: false },
  say: { children: [], seenAsLeaf: true },
  shiny: { children: [], seenAsLeaf: true },
  bet: { children: [], seenAsLeaf: true },

  choices: { children: ['opt'], seenAsLeaf: false },
  opt: {
    children: ['title', 'act', 'cost'],
    seenAsLeaf: false,
    wrapRules: [
      {
        pattern: '(<title>)("[^"<>]+")\\s*,\\s*([^<>]+?)(?:</title>)?(?!\\s*<act\\b)(?=\\s*(?:<cost\\b|</opt>))',
        replace: '$1$2</title><act>$3</act>',
        description: 'Split trailing action text out of <title> into missing <act> in <opt>',
      },
      {
        pattern: '(<title>[^<>]*?</title>)(?!\\s*<act\\b)(?=\\s*(?:<cost\\b|</opt>))',
        replace: '$1<act></act>',
        description: 'Inserted empty <act></act> for <opt> missing <act>',
      },
    ],
  },

  // Diegetic UI widgets
  ui_window: { children: ['row', 'bar', 'fold', 'msg', 'me', 'reply'], seenAsLeaf: false },
  ui_phone: { children: ['msg', 'me', 'fold', 'bar'], seenAsLeaf: false },
  ui_term: { children: ['row', 'bar', 'fold'], seenAsLeaf: true },
  ui_doc: { children: ['row', 'fold'], seenAsLeaf: true },
  ui_post: { children: ['fold', 'reply', 'bar'], seenAsLeaf: false },
  ui_alert: { children: ['row', 'bar'], seenAsLeaf: true },
  ui_mail: { children: ['row', 'fold'], seenAsLeaf: true },
  ui_news: { children: ['fold'], seenAsLeaf: true },
  ui_sheet: { children: ['row', 'bar', 'fold'], seenAsLeaf: false },
  ui_audio: { children: ['fold'], seenAsLeaf: true },
  ui_laptop: { children: ['row', 'bar', 'fold', 'msg', 'me', 'reply'], seenAsLeaf: false },
  ui_browser: { children: ['row', 'bar', 'fold', 'msg', 'me', 'reply'], seenAsLeaf: false },
  ui_screen: { children: ['row', 'bar', 'fold', 'msg', 'me', 'reply'], seenAsLeaf: false },
  ui_desktop: { children: ['row', 'bar', 'fold', 'msg', 'me', 'reply'], seenAsLeaf: false },
  ui_app: { children: ['row', 'bar', 'fold', 'msg', 'me', 'reply'], seenAsLeaf: false },

  msg: { children: [], seenAsLeaf: true },
  me: { children: [], seenAsLeaf: true },
  row: { children: [], seenAsLeaf: true },
  bar: { children: [], seenAsLeaf: true },
  fold: { children: ['reply', 'row', 'msg', 'me', 'bar'], seenAsLeaf: true },
  reply: { children: [], seenAsLeaf: true },

  time: { children: [], seenAsLeaf: true },
  loc: { children: [], seenAsLeaf: true },
  mood: { children: [], seenAsLeaf: true },
  voice: { children: [], seenAsLeaf: true },
  attire: { children: [], seenAsLeaf: true },
  pos: { children: [], seenAsLeaf: true },
  state: { children: [], seenAsLeaf: true },
  inv: { children: [], seenAsLeaf: true },
  name: { children: [], seenAsLeaf: true },
  color: { children: [], seenAsLeaf: true },
  want: { children: [], seenAsLeaf: true },
  knows: { children: [], seenAsLeaf: true },
  bond: { children: [], seenAsLeaf: true },
  item: { children: [], seenAsLeaf: true },
  clock: { children: [], seenAsLeaf: true },
  fact: { children: [], seenAsLeaf: true },
  title: { children: [], seenAsLeaf: true },
  act: { children: [], seenAsLeaf: true },
  cost: { children: [], seenAsLeaf: true },
  phase: { children: [], seenAsLeaf: true },
};
