// @bun
// src/schema-store.ts
function shouldAutoCloseBeforeSibling(parentTag, openTag, nextTag, registry) {
  if (!parentTag)
    return false;
  const parentSchema = registry[parentTag.toLowerCase()];
  if (!parentSchema)
    return false;
  const openKey = openTag.toLowerCase();
  const nextKey = nextTag.toLowerCase();
  const openSchema = registry[openKey];
  const isKnownLeaf = openSchema?.seenAsLeaf && !openSchema.children.includes(nextKey);
  const nextIsSibling = parentSchema.children.includes(nextKey);
  return Boolean(isKnownLeaf && nextIsSibling);
}

// src/fixer.ts
var VOID_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr"
]);
function protectCodeSpans(input) {
  const spans = [];
  let idx = 0;
  const pattern = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g;
  const text = input.replace(pattern, (match) => {
    const placeholder = `\x00SD_CODE_${idx++}\x00`;
    spans.push({ placeholder, original: match });
    return placeholder;
  });
  return { text, spans };
}
function restoreCodeSpans(text, spans) {
  let result = text;
  for (const { placeholder, original } of spans) {
    result = result.replace(placeholder, original);
  }
  return result;
}
function normalizeAttributes(rawAttrs, fixes, tagName) {
  const trimmed = rawAttrs.trim();
  if (!trimmed)
    return "";
  const attrPattern = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  const parts = [];
  let match;
  while ((match = attrPattern.exec(trimmed)) !== null) {
    const name = match[1];
    const dqVal = match[2];
    const sqVal = match[3];
    const unquotedVal = match[4];
    if (dqVal !== undefined) {
      parts.push(`${name}="${dqVal}"`);
    } else if (sqVal !== undefined) {
      parts.push(`${name}="${sqVal.replace(/"/g, "&quot;")}"`);
      fixes.push(`Normalized single-quoted attribute "${name}" on <${tagName}>`);
    } else if (unquotedVal !== undefined) {
      parts.push(`${name}="${unquotedVal}"`);
      fixes.push(`Quoted attribute "${name}=${unquotedVal}" on <${tagName}>`);
    } else {
      parts.push(name);
    }
  }
  return parts.length > 0 ? " " + parts.join(" ") : "";
}
function editDistance(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0)
    return n;
  if (n === 0)
    return m;
  const dp = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1;i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1;j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}
function findFuzzyMatchIndex(stack, lowerClose) {
  let bestIdx = -1;
  let bestDist = Infinity;
  for (let i = stack.length - 1;i >= 0; i--) {
    const candidate = stack[i].toLowerCase();
    const maxLen = Math.max(candidate.length, lowerClose.length);
    const maxAllowed = maxLen <= 4 ? 1 : maxLen <= 8 ? 2 : 3;
    const dist = editDistance(candidate, lowerClose);
    if (dist <= maxAllowed && dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}
function findFuzzyChildMatch(allowedChildren, lowerTag) {
  let best = null;
  let bestDist = Infinity;
  for (const child of allowedChildren) {
    const candidate = child.toLowerCase();
    const maxLen = Math.max(candidate.length, lowerTag.length);
    const maxAllowed = maxLen <= 4 ? 1 : maxLen <= 8 ? 2 : 3;
    const dist = editDistance(candidate, lowerTag);
    if (dist <= maxAllowed && dist < bestDist) {
      bestDist = dist;
      best = child;
    }
  }
  return best;
}
function fixLabelTyposInText(segment, allowedLabels, containerName, fixes) {
  const lowerMap = new Map(allowedLabels.map((l) => [l.toLowerCase(), l]));
  return segment.split(`
`).map((line) => {
    const m = /^(\s*)([A-Za-z][A-Za-z0-9_\/ -]{1,32})(\s*:)/.exec(line);
    if (!m)
      return line;
    const [, indent, rawLabel, colon] = m;
    const lower = rawLabel.toLowerCase();
    if (lowerMap.has(lower)) {
      const canonical = lowerMap.get(lower);
      if (canonical !== rawLabel) {
        fixes.push(`Fixed label casing "${rawLabel}" -> "${canonical}" in <${containerName}>`);
        return `${indent}${canonical}${colon}${line.slice(m[0].length)}`;
      }
      return line;
    }
    let best = null;
    let bestDist = Infinity;
    for (const candidate of allowedLabels) {
      const candLower = candidate.toLowerCase();
      const variants = candLower.includes("/") ? [candLower, ...candLower.split("/").map((p) => p.trim()).filter(Boolean)] : [candLower];
      for (const variant of variants) {
        const maxLen = Math.max(variant.length, lower.length);
        const maxAllowed = maxLen <= 4 ? 1 : maxLen <= 8 ? 2 : Math.max(3, Math.floor(maxLen * 0.45));
        const dist = editDistance(variant, lower);
        if (dist <= maxAllowed && dist < bestDist) {
          bestDist = dist;
          best = candidate;
        }
      }
    }
    if (best) {
      fixes.push(`Fixed label typo "${rawLabel}" -> "${best}" in <${containerName}>`);
      return `${indent}${best}${colon}${line.slice(m[0].length)}`;
    }
    return line;
  }).join(`
`);
}
function repairMarkup(input, schemas) {
  if (!input || !input.includes("<")) {
    return { fixed: input, changed: false, fixes: [] };
  }
  const fixes = [];
  let { text, spans } = protectCodeSpans(input);
  text = text.replace(/(<[a-zA-Z][a-zA-Z0-9_.:-]*\s+(?:[a-zA-Z_:][a-zA-Z0-9_.:-]*="[^"<>]*"\s+)*[a-zA-Z_:][a-zA-Z0-9_.:-]*="[^"<>]*)(?=<[a-zA-Z/])/g, (m) => {
    fixes.push('Closed unclosed attribute/tag bracket (missing ">") before next tag');
    return `${m}">`;
  });
  text = text.replace(/(<[a-zA-Z][a-zA-Z0-9_.:-]*)(?=(?:"[^"<>\r\n]*"|'[^'<>\r\n]*')[^<>\r\n]*<[a-zA-Z/])/g, (m) => {
    fixes.push(`Closed opening tag missing ">" in ${m}`);
    return `${m}>`;
  });
  if (schemas) {
    for (const [tag, entry] of Object.entries(schemas)) {
      if (!entry.wrapRules || entry.wrapRules.length === 0)
        continue;
      for (const rule of entry.wrapRules) {
        try {
          const re = new RegExp(rule.pattern, "gi");
          const next = text.replace(re, rule.replace);
          if (next !== text) {
            text = next;
            fixes.push(rule.description ?? `Applied wrapRule for <${tag}>`);
          }
        } catch {}
      }
    }
  }
  const tagRegex = /(<!--[\s\S]*?-->)|(<\/\s*([a-zA-Z][a-zA-Z0-9_.:-]*)\s*>)|(<([a-zA-Z][a-zA-Z0-9_.:-]*)((?:\s+[^<>]*)?)(\/?)\s*>)/g;
  const stack = [];
  const out = [];
  let lastIndex = 0;
  let match;
  while ((match = tagRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      let segment = text.slice(lastIndex, match.index);
      if (schemas && stack.length > 0) {
        const containerName = stack[stack.length - 1];
        const containerSchema = schemas[containerName.toLowerCase()];
        const rules = containerSchema?.bareTextRules;
        if (rules && rules.length > 0) {
          const trimmed = segment.trim();
          if (trimmed) {
            for (const rule of rules) {
              try {
                if (new RegExp(rule.pattern).test(trimmed)) {
                  const leading = segment.slice(0, segment.indexOf(trimmed));
                  const trailing = segment.slice(segment.indexOf(trimmed) + trimmed.length);
                  segment = `${leading}<${rule.wrapIn}>${trimmed}</${rule.wrapIn}>${trailing}`;
                  fixes.push(`Wrapped bare text "${trimmed}" inside <${containerName}> with <${rule.wrapIn}>`);
                  break;
                }
              } catch {}
            }
          }
        }
        const allowedLabels = containerSchema?.allowedLabels;
        if (allowedLabels && allowedLabels.length > 0) {
          segment = fixLabelTyposInText(segment, allowedLabels, containerName, fixes);
        }
        const lineRules = containerSchema?.lineRules;
        if (lineRules && lineRules.length > 0) {
          segment = segment.split(`
`).map((line) => {
            let updated = line;
            for (const rule of lineRules) {
              try {
                const re = new RegExp(rule.pattern);
                if (re.test(updated)) {
                  const next = updated.replace(re, rule.replace);
                  if (next !== updated) {
                    updated = next;
                    fixes.push(rule.description ?? `Applied lineRule in <${containerName}>: /${rule.pattern}/`);
                  }
                }
              } catch {}
            }
            return updated;
          }).join(`
`);
        }
      }
      out.push(segment);
    }
    lastIndex = tagRegex.lastIndex;
    const [full, comment, closingTag, closingName, openingTag, openName, rawAttrs, selfClose] = match;
    if (comment) {
      out.push(comment);
      continue;
    }
    if (closingTag && closingName) {
      const lowerClose = closingName.toLowerCase();
      let matchIdx = -1;
      let isTypo = false;
      for (let i = stack.length - 1;i >= 0; i--) {
        if (stack[i].toLowerCase() === lowerClose) {
          matchIdx = i;
          break;
        }
      }
      if (matchIdx === -1) {
        const fuzzyIdx = findFuzzyMatchIndex(stack, lowerClose);
        if (fuzzyIdx !== -1) {
          matchIdx = fuzzyIdx;
          isTypo = true;
        }
      }
      if (matchIdx === -1) {
        fixes.push(`Removed stray closing tag </${closingName}>`);
        continue;
      }
      while (stack.length - 1 > matchIdx) {
        const unclosed = stack.pop();
        out.push(`</${unclosed}>`);
        fixes.push(`Closed unclosed inner tag <${unclosed}> before </${closingName}>`);
      }
      const expectedName = stack.pop();
      if (isTypo) {
        fixes.push(`Fixed typo in closing tag </${closingName}> -> </${expectedName}>`);
      } else if (expectedName !== closingName) {
        fixes.push(`Fixed closing tag casing </${closingName}> -> </${expectedName}>`);
      }
      out.push(`</${expectedName}>`);
      continue;
    }
    if (openingTag && openName) {
      let resolvedOpenName = openName;
      const normalizedAttrs = normalizeAttributes(rawAttrs || "", fixes, openName);
      const isVoid = VOID_ELEMENTS.has(openName.toLowerCase());
      const isSelfClosing = selfClose === "/" || isVoid;
      if (isSelfClosing) {
        const canonical = `<${resolvedOpenName}${normalizedAttrs} />`;
        if (canonical !== openingTag) {
          if (rawAttrs?.includes("/") || /\s{2,}/.test(openingTag)) {
            fixes.push(`Normalized self-closing tag <${resolvedOpenName} />`);
          }
        }
        out.push(canonical);
      } else {
        if (schemas && stack.length >= 2) {
          while (stack.length >= 2 && shouldAutoCloseBeforeSibling(stack[stack.length - 2], stack[stack.length - 1], resolvedOpenName, schemas)) {
            const leaf = stack.pop();
            out.push(`</${leaf}>`);
            fixes.push(`Auto-closed leaf tag <${leaf}> before sibling <${resolvedOpenName}>`);
          }
          const openKey = resolvedOpenName.toLowerCase();
          const currentTopSchema = schemas[stack[stack.length - 1].toLowerCase()];
          const allowedInTop = currentTopSchema?.children.includes(openKey) ?? false;
          if (!allowedInTop) {
            let ancestorIdx = -1;
            for (let i = stack.length - 2;i >= 0; i--) {
              const ancSchema = schemas[stack[i].toLowerCase()];
              if (ancSchema?.children.includes(openKey)) {
                ancestorIdx = i;
                break;
              }
            }
            if (ancestorIdx !== -1) {
              while (stack.length - 1 > ancestorIdx) {
                const unclosed = stack.pop();
                out.push(`</${unclosed}>`);
                fixes.push(`Auto-closed <${unclosed}> before <${resolvedOpenName}>`);
              }
            }
          }
        }
        if (schemas && stack.length >= 1) {
          const parentSchema = schemas[stack[stack.length - 1].toLowerCase()];
          if (parentSchema && parentSchema.children.length > 0) {
            const openKey = resolvedOpenName.toLowerCase();
            if (!parentSchema.children.includes(openKey)) {
              const matchChild = findFuzzyChildMatch(parentSchema.children, openKey);
              if (matchChild) {
                fixes.push(`Fixed typo in opening tag <${resolvedOpenName}> -> <${matchChild}>`);
                resolvedOpenName = matchChild;
              }
            }
          }
        }
        stack.push(resolvedOpenName);
        out.push(`<${resolvedOpenName}${normalizedAttrs}>`);
      }
    }
  }
  if (lastIndex < text.length) {
    out.push(text.slice(lastIndex));
  }
  while (stack.length > 0) {
    const unclosed = stack.pop();
    out.push(`</${unclosed}>`);
    fixes.push(`Closed unclosed tag <${unclosed}> at end of response`);
  }
  const fixed = restoreCodeSpans(out.join(""), spans);
  const changed = fixed !== input;
  return { fixed, changed, fixes };
}

// src/blackbox-eidos-preset.ts
var BLACKBOX_EIDOS_V2_SCHEMA = {
  neural_dock: {
    children: [
      "fork_protocol",
      "core_commentary",
      "parasite_feed",
      "intrusion_signal",
      "error_bloom",
      "subject_status",
      "deep_archive"
    ],
    seenAsLeaf: false
  },
  fork_protocol: { children: [], seenAsLeaf: true },
  matrix_choices: { children: [], seenAsLeaf: true },
  matrix_menu_mode: { children: [], seenAsLeaf: true },
  surface_scan: {
    children: [],
    seenAsLeaf: true,
    allowedLabels: ["Location", "Time", "Weather", "Position", "Emotion", "Feelings", "Thoughts"]
  },
  entity_scan: { children: [], seenAsLeaf: true },
  subject_status: {
    children: [],
    seenAsLeaf: true,
    allowedLabels: [
      "Subject",
      "Position",
      "Wounds",
      "Physical",
      "Psychological",
      "Feelings",
      "Held/Equipped",
      "Key Inventory",
      "Active Effects",
      "Countdown"
    ]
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
        pattern: "^(BB8\\|)\\[(\\d{1,9})\\](\\|)",
        replace: "$1$2$3",
        description: "Removed brackets around BB8 sequence number in <deep_archive>"
      },
      {
        pattern: "^\\[([AFICPKLTRMQD]\\d{3,6})\\s+(?!player\\]|creator\\])([^\\]\\r\\n]+)\\]\\s*(.*)$",
        replace: "[$1 player] $2: $3",
        description: 'Normalized BB8 record scope to "player" in <deep_archive>'
      },
      {
        pattern: "^(\\s*(?:state|source|via|owner|subject|status|notice|reading|due):\\s*)\\[([^\\]\\r\\n]+)\\]\\s*$",
        replace: "$1$2",
        description: "Removed brackets around field value in <deep_archive>"
      }
    ]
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
  bb_ui: { children: ["bb_rules", "bb_ref", "bb_redact", "bb_glitch"], seenAsLeaf: false },
  bb_rules: { children: [], seenAsLeaf: true },
  bb_ref: { children: [], seenAsLeaf: true },
  bb_redact: { children: [], seenAsLeaf: true },
  bb_glitch: { children: [], seenAsLeaf: true },
  bb_roll: { children: [], seenAsLeaf: true },
  bb_event: { children: [], seenAsLeaf: true },
  bb_flag: { children: [], seenAsLeaf: true },
  bb_milestone: { children: [], seenAsLeaf: true }
};

// src/obsidian-gemma4-preset.ts
var OBSIDIAN_GEMMA4_SCHEMA = {
  plan: { children: [], seenAsLeaf: true },
  tracker: {
    children: [],
    seenAsLeaf: true,
    lineRules: [
      {
        pattern: "^(\\s*\\d{1,2}:\\d{2}(?:\\s*[APap][Mm])?)\\s*,\\s*([^|\\r\\n]+\\|[^|\\r\\n]+\\|[^|\\r\\n]+)\\s*$",
        replace: "$1 | $2",
        description: "Fixed missing pipe separator in <tracker>"
      },
      {
        pattern: "^\\s*([^|\\r\\n]+\\|[^|\\r\\n]+\\|[^|\\r\\n]+?)\\s*$",
        replace: "$1 | \u2014",
        description: "Added missing 4th field placeholder in <tracker>"
      }
    ]
  },
  thought: { children: [], seenAsLeaf: true },
  prop: { children: [], seenAsLeaf: true },
  hud: {
    children: ["carry", "scene", "you", "cast", "threads", "clocks", "canon"],
    seenAsLeaf: false,
    wrapRules: [
      {
        pattern: "(<\\/scene>\\s*)(?!<you\\b)(?:<user>)?(?:[^\\r\\n<]{1,60})?(<attire>[\\s\\S]*?<\\/inv>)(?:<\\/user>)?(?!\\s*<\\/you>)",
        replace: "$1<you>$2</you>",
        description: "Wrapped/renamed <user> -> <you>...</you> inside <hud>"
      }
    ]
  },
  carry: { children: [], seenAsLeaf: true },
  scene: { children: ["time", "loc", "mood", "phase"], seenAsLeaf: false },
  you: { children: ["attire", "pos", "state", "inv"], seenAsLeaf: false },
  cast: { children: ["npc"], seenAsLeaf: false },
  npc: {
    children: ["name", "color", "mood", "voice", "attire", "pos", "want", "knows", "bond"],
    seenAsLeaf: false
  },
  threads: { children: ["item"], seenAsLeaf: false },
  clocks: { children: ["clock"], seenAsLeaf: false },
  canon: { children: ["fact"], seenAsLeaf: false },
  sable: { children: ["say", "shiny", "bet"], seenAsLeaf: false },
  say: { children: [], seenAsLeaf: true },
  shiny: { children: [], seenAsLeaf: true },
  bet: { children: [], seenAsLeaf: true },
  choices: { children: ["opt"], seenAsLeaf: false },
  opt: {
    children: ["title", "act", "cost"],
    seenAsLeaf: false,
    wrapRules: [
      {
        pattern: '(<title>)("[^"<>]+")\\s*,\\s*([^<>]+?)(?:</title>)?(?!\\s*<act\\b)(?=\\s*(?:<cost\\b|</opt>))',
        replace: "$1$2</title><act>$3</act>",
        description: "Split trailing action text out of <title> into missing <act> in <opt>"
      },
      {
        pattern: "(<title>[^<>]*?</title>)(?!\\s*<act\\b)(?=\\s*(?:<cost\\b|</opt>))",
        replace: "$1<act></act>",
        description: "Inserted empty <act></act> for <opt> missing <act>"
      }
    ]
  },
  ui_window: { children: ["row", "bar", "fold", "msg", "me", "reply"], seenAsLeaf: false },
  ui_phone: { children: ["msg", "me", "fold", "bar"], seenAsLeaf: false },
  ui_term: { children: ["row", "bar", "fold"], seenAsLeaf: true },
  ui_doc: { children: ["row", "fold"], seenAsLeaf: true },
  ui_post: { children: ["fold", "reply", "bar"], seenAsLeaf: false },
  ui_alert: { children: ["row", "bar"], seenAsLeaf: true },
  ui_mail: { children: ["row", "fold"], seenAsLeaf: true },
  ui_news: { children: ["fold"], seenAsLeaf: true },
  ui_sheet: { children: ["row", "bar", "fold"], seenAsLeaf: false },
  ui_audio: { children: ["fold"], seenAsLeaf: true },
  ui_laptop: { children: ["row", "bar", "fold", "msg", "me", "reply"], seenAsLeaf: false },
  ui_browser: { children: ["row", "bar", "fold", "msg", "me", "reply"], seenAsLeaf: false },
  ui_screen: { children: ["row", "bar", "fold", "msg", "me", "reply"], seenAsLeaf: false },
  ui_desktop: { children: ["row", "bar", "fold", "msg", "me", "reply"], seenAsLeaf: false },
  ui_app: { children: ["row", "bar", "fold", "msg", "me", "reply"], seenAsLeaf: false },
  msg: { children: [], seenAsLeaf: true },
  me: { children: [], seenAsLeaf: true },
  row: { children: [], seenAsLeaf: true },
  bar: { children: [], seenAsLeaf: true },
  fold: { children: ["reply", "row", "msg", "me", "bar"], seenAsLeaf: true },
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
  phase: { children: [], seenAsLeaf: true }
};

// src/threadbare-preset.ts
var THREADBARE_SCHEMA = {
  scenecard: { children: ["sc-scene", "sc-user", "sc-cast", "sc-stella"], seenAsLeaf: false },
  "sc-scene": { children: ["time", "location", "mood"], seenAsLeaf: false },
  time: { children: [], seenAsLeaf: true },
  location: { children: [], seenAsLeaf: true },
  mood: { children: [], seenAsLeaf: true },
  "sc-user": { children: ["attire", "place", "doing"], seenAsLeaf: false },
  attire: { children: [], seenAsLeaf: true },
  place: { children: [], seenAsLeaf: true },
  doing: { children: [], seenAsLeaf: true },
  "sc-cast": { children: ["sc-char"], seenAsLeaf: false },
  "sc-char": {
    children: ["name", "role", "mood", "attire", "goal", "place", "doing"],
    seenAsLeaf: false
  },
  name: { children: [], seenAsLeaf: true },
  role: { children: [], seenAsLeaf: true },
  goal: { children: [], seenAsLeaf: true },
  "sc-stella": { children: [], seenAsLeaf: true },
  adventurecard: { children: ["location", "moment", "title", "prompt", "opt"], seenAsLeaf: false },
  moment: { children: [], seenAsLeaf: true },
  title: { children: [], seenAsLeaf: true },
  prompt: { children: [], seenAsLeaf: true },
  opt: {
    children: ["align", "action", "stakes", "heat", "have", "req"],
    seenAsLeaf: false,
    bareTextRules: [{ pattern: "^[1-3]$", wrapIn: "heat" }]
  },
  align: { children: [], seenAsLeaf: true },
  action: { children: [], seenAsLeaf: true },
  stakes: { children: [], seenAsLeaf: true },
  heat: { children: [], seenAsLeaf: true },
  have: { children: [], seenAsLeaf: true },
  req: { children: [], seenAsLeaf: true }
};

// src/backend.ts
var EXTENSION_ID = "schema_doctor";
var STORAGE_KEY = "schema_doctor_presets_v2.json";
var DEFAULT_PRESET = "default";
var presets = {
  [DEFAULT_PRESET]: {},
  threadbare: structuredClone(THREADBARE_SCHEMA),
  "blackbox-eidos-v2": structuredClone(BLACKBOX_EIDOS_V2_SCHEMA),
  "obsidian-gemma4": structuredClone(OBSIDIAN_GEMMA4_SCHEMA)
};
var activePreset = DEFAULT_PRESET;
var currentLumiversePreset = null;
var lastChatId = null;
var presetLinks = {
  threadbare: "threadbare",
  "blackbox // eidos \xB7 v2": "blackbox-eidos-v2",
  "blackbox-eidos-v2": "blackbox-eidos-v2",
  obsidian: "obsidian-gemma4",
  "obsidian-gemma4": "obsidian-gemma4"
};
function mergeBuiltInRules(target, source) {
  for (const [tag, srcEntry] of Object.entries(source)) {
    if (!target[tag]) {
      target[tag] = structuredClone(srcEntry);
      continue;
    }
    if (srcEntry.allowedLabels && (!target[tag].allowedLabels || target[tag].allowedLabels.length === 0)) {
      target[tag].allowedLabels = [...srcEntry.allowedLabels];
    }
    if (srcEntry.bareTextRules && (!target[tag].bareTextRules || target[tag].bareTextRules.length === 0)) {
      target[tag].bareTextRules = structuredClone(srcEntry.bareTextRules);
    }
    if (srcEntry.lineRules) {
      const existing = target[tag].lineRules;
      if (!existing || existing.length < srcEntry.lineRules.length) {
        target[tag].lineRules = structuredClone(srcEntry.lineRules);
      }
    }
    if (srcEntry.wrapRules) {
      const existing = target[tag].wrapRules;
      const isOldUserRule = Array.isArray(existing) && existing.some((r) => typeof r.replace === "string" && r.replace.includes("<user>"));
      if (!existing || existing.length === 0 || isOldUserRule) {
        target[tag].wrapRules = structuredClone(srcEntry.wrapRules);
      }
    }
  }
}
function ensureDefaultPreset() {
  if (!presets[DEFAULT_PRESET]) {
    presets[DEFAULT_PRESET] = {};
  }
  if (!presets.threadbare) {
    presets.threadbare = structuredClone(THREADBARE_SCHEMA);
  } else {
    mergeBuiltInRules(presets.threadbare, THREADBARE_SCHEMA);
  }
  if (!presets["blackbox-eidos-v2"]) {
    presets["blackbox-eidos-v2"] = structuredClone(BLACKBOX_EIDOS_V2_SCHEMA);
  } else {
    mergeBuiltInRules(presets["blackbox-eidos-v2"], BLACKBOX_EIDOS_V2_SCHEMA);
  }
  if (!presets["obsidian-gemma4"]) {
    presets["obsidian-gemma4"] = structuredClone(OBSIDIAN_GEMMA4_SCHEMA);
  } else {
    mergeBuiltInRules(presets["obsidian-gemma4"], OBSIDIAN_GEMMA4_SCHEMA);
  }
  if (!presetLinks.threadbare) {
    presetLinks.threadbare = "threadbare";
  }
  if (!presetLinks["blackbox // eidos \xB7 v2"]) {
    presetLinks["blackbox // eidos \xB7 v2"] = "blackbox-eidos-v2";
  }
  if (!presetLinks["blackbox-eidos-v2"]) {
    presetLinks["blackbox-eidos-v2"] = "blackbox-eidos-v2";
  }
  if (!presetLinks.obsidian) {
    presetLinks.obsidian = "obsidian-gemma4";
  }
  if (!presetLinks["obsidian-gemma4"]) {
    presetLinks["obsidian-gemma4"] = "obsidian-gemma4";
  }
  if (!presets[activePreset]) {
    activePreset = DEFAULT_PRESET;
  }
}
function getActiveSchema() {
  ensureDefaultPreset();
  return presets[activePreset];
}
async function loadState() {
  if (!spindle.storage)
    return;
  try {
    const saved = await spindle.storage.getJson(STORAGE_KEY, {
      fallback: { presets: { [DEFAULT_PRESET]: {} }, activePreset: DEFAULT_PRESET, presetLinks: {} }
    });
    if (saved && typeof saved === "object") {
      presets = saved.presets && typeof saved.presets === "object" ? saved.presets : { [DEFAULT_PRESET]: {} };
      activePreset = typeof saved.activePreset === "string" && saved.activePreset.trim() ? saved.activePreset : DEFAULT_PRESET;
      presetLinks = saved.presetLinks && typeof saved.presetLinks === "object" ? saved.presetLinks : {};
      currentLumiversePreset = typeof saved.currentLumiversePreset === "string" ? saved.currentLumiversePreset : null;
    }
    ensureDefaultPreset();
  } catch (err) {
    spindle.log.error("[SchemaDoctor] Failed to load persisted presets:", err);
  }
}
async function saveState() {
  if (!spindle.storage)
    return;
  ensureDefaultPreset();
  try {
    await spindle.storage.setJson(STORAGE_KEY, {
      presets,
      activePreset,
      presetLinks,
      currentLumiversePreset
    });
  } catch (err) {
    spindle.log.error("[SchemaDoctor] Failed to persist presets:", err);
  }
}
function sendStateToFrontend(userId) {
  if (!spindle.sendToFrontend)
    return;
  ensureDefaultPreset();
  spindle.sendToFrontend({
    type: "state_updated",
    presets,
    activePreset,
    presetLinks,
    currentLumiversePreset
  }, userId);
}
function isUserMessage(message) {
  if (typeof message.is_user === "boolean")
    return message.is_user;
  return message.role === "user";
}
function alreadyProcessed(message, content) {
  const own = message.metadata?.[EXTENSION_ID];
  return own?.contentHash === content;
}
async function syncActiveLumiversePreset(chatId, userId) {
  if (!spindle.presets?.getActive)
    return;
  try {
    const active = await spindle.presets.getActive(chatId, userId);
    const presetId = active?.preset_id;
    if (!presetId)
      return;
    let resolvedName = presetId;
    if (spindle.presets.get) {
      const fetched = await spindle.presets.get(presetId, userId);
      if (fetched?.name && fetched.name.trim()) {
        resolvedName = fetched.name.trim();
      }
    }
    const nextPreset = resolveLinkedPreset(resolvedName);
    const changed = currentLumiversePreset !== resolvedName || activePreset !== nextPreset;
    currentLumiversePreset = resolvedName;
    activePreset = nextPreset;
    if (changed) {
      await saveState();
      sendStateToFrontend(userId);
      spindle.log.info(`[SchemaDoctor] Synced active Lumiverse preset "${resolvedName}" -> "${activePreset}".`);
    }
  } catch (err) {
    spindle.log.warn("[SchemaDoctor] Failed to query active Lumiverse preset:", err);
  }
}
async function handleMessage(chatId, message, force = false) {
  if (!message?.id || !message.content)
    return false;
  if (isUserMessage(message))
    return false;
  if (!force && alreadyProcessed(message, message.content))
    return false;
  lastChatId = chatId;
  if (!force) {
    await syncActiveLumiversePreset(chatId);
  }
  const activeSchema = getActiveSchema();
  const result = repairMarkup(message.content, activeSchema);
  if (!result.changed)
    return false;
  try {
    await spindle.chat.updateMessage(chatId, message.id, {
      content: result.fixed,
      ownMetadata: {
        fixed: true,
        preset: activePreset,
        fixCount: result.fixes.length,
        fixes: result.fixes,
        contentHash: result.fixed
      }
    });
    spindle.log.info(`[SchemaDoctor] Repaired ${result.fixes.length} issue(s) in message ${message.id} using preset "${activePreset}".`);
    return true;
  } catch (err) {
    spindle.log.error(`[SchemaDoctor] Failed to update message ${message.id}:`, err);
    return false;
  }
}
async function resolveCurrentChatId(userId) {
  if (lastChatId)
    return lastChatId;
  if (spindle.chats?.list) {
    try {
      const res = await spindle.chats.list({ limit: 1, userId });
      const firstId = res?.data?.[0]?.id;
      if (firstId)
        return firstId;
    } catch (err) {
      spindle.log.warn("[SchemaDoctor] Failed to list chats:", err);
    }
  }
  return null;
}
async function fixFullChat(userId) {
  const chatId = await resolveCurrentChatId(userId);
  if (!chatId) {
    spindle.sendToFrontend?.({ type: "fix_full_chat_done", error: "No active chat found yet." }, userId);
    return;
  }
  await syncActiveLumiversePreset(chatId, userId);
  try {
    const messages = await spindle.chat.getMessages(chatId);
    let fixedCount = 0;
    let totalCount = 0;
    for (const msg of messages) {
      const rawSwipes = msg.swipes;
      const swipes = Array.isArray(rawSwipes) && rawSwipes.every((s) => typeof s === "string") ? rawSwipes : [];
      const simple = {
        id: msg.id,
        role: msg.role,
        is_user: msg.is_user,
        content: msg.content ?? "",
        metadata: msg.metadata
      };
      if (isUserMessage(simple) || !simple.content && swipes.every((s) => !s))
        continue;
      totalCount++;
      if (swipes.length > 0) {
        const activeSchema = getActiveSchema();
        const updatedSwipes = [];
        const allFixes = [];
        let fixedSwipes = 0;
        for (const swipeText of swipes) {
          if (!swipeText) {
            updatedSwipes.push(swipeText);
            continue;
          }
          const result = repairMarkup(swipeText, activeSchema);
          updatedSwipes.push(result.fixed);
          if (result.changed) {
            fixedSwipes++;
            allFixes.push(...result.fixes);
          }
        }
        if (fixedSwipes > 0) {
          const activeSwipeId = msg.swipe_id ?? 0;
          const activeContent = updatedSwipes[activeSwipeId] ?? simple.content;
          await spindle.chat.updateMessage(chatId, msg.id, {
            swipes: updatedSwipes,
            ownMetadata: {
              fixed: true,
              preset: activePreset,
              fixCount: allFixes.length,
              fixes: allFixes,
              contentHash: activeContent
            }
          });
          fixedCount++;
          spindle.log.info(`[SchemaDoctor] Repaired ${allFixes.length} issue(s) across ${fixedSwipes} swipe(s) in message ${msg.id} using preset "${activePreset}".`);
        }
        continue;
      }
      const didFix = await handleMessage(chatId, simple, true);
      if (didFix)
        fixedCount++;
    }
    spindle.sendToFrontend?.({ type: "fix_full_chat_done", chatId, fixedCount, totalCount }, userId);
    spindle.log.info(`[SchemaDoctor] Full chat repair on ${chatId}: fixed ${fixedCount}/${totalCount} assistant message(s).`);
  } catch (err) {
    spindle.log.error(`[SchemaDoctor] Failed to fix full chat ${chatId}:`, err);
    spindle.sendToFrontend?.({
      type: "fix_full_chat_done",
      error: err instanceof Error ? err.message : String(err)
    }, userId);
  }
}
loadState();
if (spindle.onFrontendMessage) {
  spindle.onFrontendMessage(async (raw, userId) => {
    const msg = raw;
    if (!msg || typeof msg !== "object")
      return;
    if (msg.type === "fix_full_chat") {
      await fixFullChat(userId);
      return;
    }
    if (msg.type === "get_state") {
      await syncActiveLumiversePreset(undefined, userId);
      sendStateToFrontend(userId);
      return;
    }
    if (msg.type === "set_active_preset" && typeof msg.preset === "string") {
      const target = msg.preset.trim();
      if (target && presets[target]) {
        activePreset = target;
        await saveState();
        sendStateToFrontend(userId);
      }
      return;
    }
    if (msg.type === "save_preset" && typeof msg.preset === "string" && msg.schema && typeof msg.schema === "object") {
      const target = msg.preset.trim();
      if (!target)
        return;
      presets[target] = msg.schema;
      await saveState();
      sendStateToFrontend(userId);
      return;
    }
    if (msg.type === "delete_preset" && typeof msg.preset === "string") {
      const target = msg.preset.trim();
      if (!target || target === DEFAULT_PRESET)
        return;
      delete presets[target];
      for (const [lumPreset, linked] of Object.entries(presetLinks)) {
        if (linked === target) {
          delete presetLinks[lumPreset];
        }
      }
      if (activePreset === target) {
        activePreset = DEFAULT_PRESET;
      }
      await saveState();
      sendStateToFrontend(userId);
      return;
    }
    if (msg.type === "link_preset" && typeof msg.lumiversePreset === "string" && typeof msg.schemaPreset === "string") {
      const lumKey = msg.lumiversePreset.trim().toLowerCase();
      const schemaTarget = msg.schemaPreset.trim();
      if (!lumKey)
        return;
      if (!schemaTarget) {
        delete presetLinks[lumKey];
      } else if (presets[schemaTarget]) {
        presetLinks[lumKey] = schemaTarget;
      }
      await saveState();
      sendStateToFrontend(userId);
    }
  });
}
function resolveLinkedPreset(lumName) {
  if (!lumName)
    return DEFAULT_PRESET;
  const lower = lumName.toLowerCase();
  if (presetLinks[lower] && presets[presetLinks[lower]]) {
    return presetLinks[lower];
  }
  for (const [key, target] of Object.entries(presetLinks)) {
    if (key && (lower.includes(key) || key.includes(lower)) && presets[target]) {
      return target;
    }
  }
  return DEFAULT_PRESET;
}
spindle.on("CHAT_SWITCHED", (payload) => {
  const id = payload?.chatId;
  if (typeof id === "string" && id.trim()) {
    lastChatId = id.trim();
  }
});
spindle.on("GENERATION_ENDED", async (payload) => {
  if (payload.error || !payload.messageId || !payload.content)
    return;
  await handleMessage(payload.chatId, {
    id: payload.messageId,
    role: "assistant",
    is_user: false,
    content: payload.content
  });
});
spindle.on("MESSAGE_EDITED", async (payload) => {
  await handleMessage(payload.chatId, payload.message);
});
spindle.log.info("[SchemaDoctor] Backend initialized (GENERATION_ENDED, MESSAGE_EDITED).");
