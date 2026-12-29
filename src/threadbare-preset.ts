import type { SchemaRegistry } from './schema-store';

/**
 * Built-in schema preset for Threadbare (<scenecard> and <adventurecard>).
 */
export const THREADBARE_SCHEMA: SchemaRegistry = {
  scenecard: { children: ['sc-scene', 'sc-user', 'sc-cast', 'sc-stella'], seenAsLeaf: false },
  'sc-scene': { children: ['time', 'location', 'mood'], seenAsLeaf: false },
  time: { children: [], seenAsLeaf: true },
  location: { children: [], seenAsLeaf: true },
  mood: { children: [], seenAsLeaf: true },
  'sc-user': { children: ['attire', 'place', 'doing'], seenAsLeaf: false },
  attire: { children: [], seenAsLeaf: true },
  place: { children: [], seenAsLeaf: true },
  doing: { children: [], seenAsLeaf: true },
  'sc-cast': { children: ['sc-char'], seenAsLeaf: false },
  'sc-char': {
    children: ['name', 'role', 'mood', 'attire', 'goal', 'place', 'doing'],
    seenAsLeaf: false,
  },
  name: { children: [], seenAsLeaf: true },
  role: { children: [], seenAsLeaf: true },
  goal: { children: [], seenAsLeaf: true },
  'sc-stella': { children: [], seenAsLeaf: true },

  adventurecard: { children: ['location', 'moment', 'title', 'prompt', 'opt'], seenAsLeaf: false },
  moment: { children: [], seenAsLeaf: true },
  title: { children: [], seenAsLeaf: true },
  prompt: { children: [], seenAsLeaf: true },
  opt: {
    children: ['align', 'action', 'stakes', 'heat', 'have', 'req'],
    seenAsLeaf: false,
    bareTextRules: [{ pattern: '^[1-3]$', wrapIn: 'heat' }],
  },
  align: { children: [], seenAsLeaf: true },
  action: { children: [], seenAsLeaf: true },
  stakes: { children: [], seenAsLeaf: true },
  heat: { children: [], seenAsLeaf: true },
  have: { children: [], seenAsLeaf: true },
  req: { children: [], seenAsLeaf: true },
};
