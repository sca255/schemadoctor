import type { SchemaRegistry } from './schema-store';

/**
 * Built-in schema preset for OBSIDIAN // Gemma 4 26B-A4B Local Engine.
 */
export const OBSIDIAN_GEMMA4_SCHEMA: SchemaRegistry = {
  plan: { children: [], seenAsLeaf: true },
  tracker: { children: [], seenAsLeaf: true },
  thought: { children: [], seenAsLeaf: true },
  subtext: { children: [], seenAsLeaf: true },
  codex: { children: [], seenAsLeaf: true },
  shout: { children: [], seenAsLeaf: true },
  whisper: { children: [], seenAsLeaf: true },
  tremble: { children: [], seenAsLeaf: true },
  bite: { children: [], seenAsLeaf: true },

  hud: {
    children: ['carry', 'scene', 'user', 'cast', 'threads', 'director'],
    seenAsLeaf: false,
  },
  carry: { children: [], seenAsLeaf: true },
  scene: { children: ['time', 'loc', 'mood'], seenAsLeaf: false },
  time: { children: [], seenAsLeaf: true },
  loc: { children: [], seenAsLeaf: true },
  mood: { children: [], seenAsLeaf: true },

  user: { children: ['attire', 'pos', 'state', 'inv'], seenAsLeaf: false },
  attire: { children: [], seenAsLeaf: true },
  pos: { children: [], seenAsLeaf: true },
  state: { children: [], seenAsLeaf: true },
  inv: { children: [], seenAsLeaf: true },

  cast: { children: ['npc'], seenAsLeaf: false },
  npc: {
    children: ['name', 'mood', 'attire', 'pos', 'want', 'knows', 'bond'],
    seenAsLeaf: false,
  },
  name: { children: [], seenAsLeaf: true },
  want: { children: [], seenAsLeaf: true },
  knows: { children: [], seenAsLeaf: true },
  bond: { children: [], seenAsLeaf: true },

  threads: { children: ['item'], seenAsLeaf: false },
  item: { children: [], seenAsLeaf: true },
  director: { children: [], seenAsLeaf: true },

  choices: { children: ['opt'], seenAsLeaf: false },
  opt: { children: ['title', 'act', 'cost'], seenAsLeaf: false },
  title: { children: [], seenAsLeaf: true },
  act: { children: [], seenAsLeaf: true },
  cost: { children: [], seenAsLeaf: true },
};
