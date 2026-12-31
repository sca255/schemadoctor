import type { SchemaRegistry } from './schema-store';

/**
 * Built-in schema preset for BLACKBOX // EiDOS · V2.
 * Includes CYOA (<fork_protocol>, <matrix_choices>, <matrix_menu_mode>),
 * <neural_dock>, <surface_scan>, <subject_status>, commentary feeds,
 * <bb_ui> game tags, and eidos_* narrative tags.
 */
export const BLACKBOX_EIDOS_V2_SCHEMA: SchemaRegistry = {
  neural_dock: {
    children: [
      'fork_protocol',
      'core_commentary',
      'parasite_feed',
      'intrusion_signal',
      'error_bloom',
      'subject_status',
      'deep_archive',
    ],
    seenAsLeaf: false,
  },
  // CYOA (Standard & Matrix modes)
  fork_protocol: { children: [], seenAsLeaf: true },
  matrix_choices: { children: [], seenAsLeaf: true },
  matrix_menu_mode: { children: [], seenAsLeaf: true },

  // Dock children & pre-prose scan
  surface_scan: {
    children: [],
    seenAsLeaf: true,
    allowedLabels: ['Location', 'Time', 'Weather', 'Position', 'Emotion', 'Feelings', 'Thoughts'],
  },
  entity_scan: { children: [], seenAsLeaf: true },
  subject_status: {
    children: [],
    seenAsLeaf: true,
    allowedLabels: [
      'Subject',
      'Position',
      'Wounds',
      'Physical',
      'Psychological',
      'Feelings',
      'Held/Equipped',
      'Key Inventory',
      'Active Effects',
      'Countdown',
    ],
  },
  core_commentary: { children: [], seenAsLeaf: true },
  parasite_feed: { children: [], seenAsLeaf: true },
  intrusion_signal: { children: [], seenAsLeaf: true },
  error_bloom: { children: [], seenAsLeaf: true },
  deep_archive: {
    children: [],
    seenAsLeaf: true,
    lineRules: [
      {
        pattern: '^(BB8\\|)\\[(\\d{1,9})\\](\\|)',
        replace: '$1$2$3',
        description: 'Removed brackets around BB8 sequence number in <deep_archive>',
      },
      {
        pattern: '^\\[([AFICPKLTRMQD]\\d{3,6})\\s+(?!player\\]|creator\\])([^\\]\\r\\n]+)\\]\\s*(.*)$',
        replace: '[$1 player] $2: $3',
        description: 'Normalized BB8 record scope to "player" in <deep_archive>',
      },
      {
        pattern: '^(\\s*(?:state|source|via|owner|subject|status|notice|reading|due):\\s*)\\[([^\\]\\r\\n]+)\\]\\s*$',
        replace: '$1$2',
        description: 'Removed brackets around field value in <deep_archive>',
      },
    ],
  },

  cognition_trace: { children: [], seenAsLeaf: true },
  narrative_draft: { children: [], seenAsLeaf: true },
  eidos_thought: { children: [], seenAsLeaf: true },
  eidos_dialogue: { children: [], seenAsLeaf: true },
  eidos_codex: { children: [], seenAsLeaf: true },
  eidos_subtext: { children: [], seenAsLeaf: true },
  eidos_motif: { children: [], seenAsLeaf: true },
  eidos_chapter: { children: [], seenAsLeaf: true },
  eidos_chapter_end: { children: [], seenAsLeaf: true },
  eidos_scene_break: { children: [], seenAsLeaf: true },

  bb_ui: { children: ['bb_rules', 'bb_ref', 'bb_redact', 'bb_glitch'], seenAsLeaf: false },
  bb_rules: { children: [], seenAsLeaf: true },
  bb_ref: { children: [], seenAsLeaf: true },
  bb_redact: { children: [], seenAsLeaf: true },
  bb_glitch: { children: [], seenAsLeaf: true },
  bb_roll: { children: [], seenAsLeaf: true },
  bb_event: { children: [], seenAsLeaf: true },
  bb_flag: { children: [], seenAsLeaf: true },
  bb_milestone: { children: [], seenAsLeaf: true },
};
