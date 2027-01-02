// src/schema-store.ts
var TAG_REGEX = /(<!--[\s\S]*?-->)|(<\/\s*([a-zA-Z][a-zA-Z0-9_.:-]*)\s*>)|(<([a-zA-Z][a-zA-Z0-9_.:-]*)((?:\s+[^<>]*)?)(\/?)\s*>)/g;
function ensureEntry(registry, tag) {
  const key = tag.toLowerCase();
  if (!registry[key]) {
    registry[key] = { children: [], seenAsLeaf: false };
  }
  return registry[key];
}
function learnSchemas(input, registry) {
  if (!input || !input.includes("<"))
    return false;
  let updated = false;
  const stack = [];
  let match;
  TAG_REGEX.lastIndex = 0;
  while ((match = TAG_REGEX.exec(input)) !== null) {
    const [, comment, closingTag, closingName, openingTag, openName, , selfClose] = match;
    if (comment)
      continue;
    if (closingTag && closingName) {
      const lowerClose = closingName.toLowerCase();
      const idx = stack.map((s) => s.name.toLowerCase()).lastIndexOf(lowerClose);
      if (idx === -1)
        continue;
      const popped = stack.splice(idx);
      const node = popped[0];
      const entry = ensureEntry(registry, node.name);
      if (!node.hasChildTag && !entry.seenAsLeaf) {
        entry.seenAsLeaf = true;
        updated = true;
      }
      continue;
    }
    if (openingTag && openName) {
      const parent = stack.length > 0 ? stack[stack.length - 1] : null;
      if (parent) {
        parent.hasChildTag = true;
        const parentEntry = ensureEntry(registry, parent.name);
        const childKey = openName.toLowerCase();
        if (!parentEntry.children.includes(childKey)) {
          parentEntry.children.push(childKey);
          updated = true;
        }
      }
      if (selfClose !== "/") {
        stack.push({ name: openName, hasChildTag: false });
      }
    }
  }
  return updated;
}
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
        replace: "$1 | —",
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

// src/frontend.ts
var ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 16 4-4-4-4"/><path d="m6 8-4 4 4 4"/><path d="m14.5 4-5 16"/></svg>`;
var STYLES = `
.sd-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  font-size: 13px;
}
.sd-header {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.sd-title {
  font-size: 15px;
  font-weight: 600;
  margin: 0;
}
.sd-desc {
  opacity: 0.8;
  margin: 0;
}
.sd-textarea {
  width: 100%;
  min-height: 120px;
  box-sizing: border-box;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  padding: 8px;
  border-radius: 6px;
  border: 1px solid rgba(127, 127, 127, 0.35);
  background: transparent;
  color: inherit;
  resize: vertical;
}
.sd-actions {
  display: flex;
  gap: 8px;
}
.sd-button {
  padding: 6px 12px;
  border-radius: 6px;
  border: 1px solid rgba(127, 127, 127, 0.4);
  background: rgba(127, 127, 127, 0.15);
  color: inherit;
  cursor: pointer;
  font-size: 12px;
  font-weight: 500;
}
.sd-button:hover {
  background: rgba(127, 127, 127, 0.25);
}
.sd-fixes {
  margin: 0;
  padding-left: 18px;
  font-size: 12px;
  opacity: 0.9;
}
.sd-status {
  font-size: 12px;
  opacity: 0.85;
}
.sd-divider {
  border: 0;
  border-top: 1px solid rgba(127, 127, 127, 0.25);
  margin: 4px 0;
}
.sd-subtitle {
  font-size: 13px;
  font-weight: 600;
  margin: 0;
}
.sd-subtabs {
  display: flex;
  gap: 6px;
  border-bottom: 1px solid rgba(127, 127, 127, 0.25);
  padding-bottom: 8px;
}
.sd-subtab {
  padding: 5px 10px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-size: 12px;
  opacity: 0.75;
}
.sd-subtab.sd-active {
  border-color: rgba(127, 127, 127, 0.4);
  background: rgba(127, 127, 127, 0.18);
  opacity: 1;
  font-weight: 600;
}
.sd-view {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.sd-hidden {
  display: none;
}
.sd-select {
  width: 100%;
  box-sizing: border-box;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid rgba(127, 127, 127, 0.35);
  background: rgba(0, 0, 0, 0.25);
  color: inherit;
  font-size: 12px;
}
.sd-label {
  font-size: 11px;
  opacity: 0.75;
  margin-bottom: -6px;
}
`;
function setup(ctx) {
  const removeStyle = ctx.dom.addStyle(STYLES);
  const tab = ctx.ui.registerDrawerTab({
    id: "schema_doctor",
    title: "SchemaDoctor",
    shortName: "Schema",
    description: "Repair broken inline XML/HTML schemas in responses",
    keywords: ["xml", "html", "schema", "repair", "fix", "markup"],
    iconSvg: ICON_SVG
  });
  const panel = document.createElement("div");
  panel.className = "sd-panel";
  const header = document.createElement("div");
  header.className = "sd-header";
  const title = document.createElement("h3");
  title.className = "sd-title";
  title.textContent = "SchemaDoctor";
  const desc = document.createElement("p");
  desc.className = "sd-desc";
  desc.textContent = "Auto-repairs broken inline XML and HTML in assistant responses. Test any snippet below:";
  header.append(title, desc);
  const subtabs = document.createElement("div");
  subtabs.className = "sd-subtabs";
  const testerTabBtn = document.createElement("button");
  testerTabBtn.className = "sd-subtab sd-active";
  testerTabBtn.type = "button";
  testerTabBtn.textContent = "Tester";
  const charsTabBtn = document.createElement("button");
  charsTabBtn.className = "sd-subtab";
  charsTabBtn.type = "button";
  charsTabBtn.textContent = "Presets";
  subtabs.append(testerTabBtn, charsTabBtn);
  const testerView = document.createElement("div");
  testerView.className = "sd-view";
  const charsView = document.createElement("div");
  charsView.className = "sd-view sd-hidden";
  testerTabBtn.addEventListener("click", () => {
    testerTabBtn.classList.add("sd-active");
    charsTabBtn.classList.remove("sd-active");
    testerView.classList.remove("sd-hidden");
    charsView.classList.add("sd-hidden");
  });
  charsTabBtn.addEventListener("click", () => {
    charsTabBtn.classList.add("sd-active");
    testerTabBtn.classList.remove("sd-active");
    charsView.classList.remove("sd-hidden");
    testerView.classList.add("sd-hidden");
  });
  const input = document.createElement("textarea");
  input.className = "sd-textarea";
  input.placeholder = "<status><hp value=10>10/10</status>";
  const actions = document.createElement("div");
  actions.className = "sd-actions";
  const repairBtn = document.createElement("button");
  repairBtn.className = "sd-button";
  repairBtn.type = "button";
  repairBtn.textContent = "Repair Markup";
  const clearBtn = document.createElement("button");
  clearBtn.className = "sd-button";
  clearBtn.type = "button";
  clearBtn.textContent = "Clear";
  actions.append(repairBtn, clearBtn);
  const status = document.createElement("div");
  status.className = "sd-status";
  const output = document.createElement("textarea");
  output.className = "sd-textarea";
  output.readOnly = true;
  output.placeholder = "Repaired output will appear here...";
  const fixesList = document.createElement("ul");
  fixesList.className = "sd-fixes";
  const divider = document.createElement("hr");
  divider.className = "sd-divider";
  const schemaTitle = document.createElement("h4");
  schemaTitle.className = "sd-subtitle";
  schemaTitle.textContent = "Schema Editor (JSON)";
  const schemaRegistry = {};
  const schemaEditor = document.createElement("textarea");
  schemaEditor.className = "sd-textarea";
  schemaEditor.placeholder = `{
  "sc-char": { "children": ["name", "role", "mood"], "seenAsLeaf": false }
}`;
  schemaEditor.value = JSON.stringify(schemaRegistry, null, 2);
  const schemaActions = document.createElement("div");
  schemaActions.className = "sd-actions";
  const applySchemaBtn = document.createElement("button");
  applySchemaBtn.className = "sd-button";
  applySchemaBtn.type = "button";
  applySchemaBtn.textContent = "Apply Schema";
  const learnSchemaBtn = document.createElement("button");
  learnSchemaBtn.className = "sd-button";
  learnSchemaBtn.type = "button";
  learnSchemaBtn.textContent = "Learn from Input";
  schemaActions.append(applySchemaBtn, learnSchemaBtn);
  const schemaStatus = document.createElement("div");
  schemaStatus.className = "sd-status";
  function replaceRegistry(next) {
    for (const key of Object.keys(schemaRegistry)) {
      delete schemaRegistry[key];
    }
    for (const [key, value] of Object.entries(next)) {
      schemaRegistry[key.toLowerCase()] = {
        children: Array.isArray(value?.children) ? value.children.map((c) => String(c).toLowerCase()) : [],
        seenAsLeaf: Boolean(value?.seenAsLeaf)
      };
    }
  }
  applySchemaBtn.addEventListener("click", () => {
    try {
      const parsed = JSON.parse(schemaEditor.value || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        schemaStatus.textContent = "Schema must be a JSON object.";
        return;
      }
      replaceRegistry(parsed);
      schemaEditor.value = JSON.stringify(schemaRegistry, null, 2);
      schemaStatus.textContent = `Applied ${Object.keys(schemaRegistry).length} tag schema(s).`;
    } catch (err) {
      schemaStatus.textContent = `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`;
    }
  });
  learnSchemaBtn.addEventListener("click", () => {
    const updated = learnSchemas(input.value, schemaRegistry);
    schemaEditor.value = JSON.stringify(schemaRegistry, null, 2);
    schemaStatus.textContent = updated ? `Learned/updated ${Object.keys(schemaRegistry).length} tag schema(s) from input.` : "No new tags or subtags found in input.";
  });
  repairBtn.addEventListener("click", () => {
    const result = repairMarkup(input.value, schemaRegistry);
    output.value = result.fixed;
    fixesList.innerHTML = "";
    if (!result.changed) {
      status.textContent = "No schema issues detected.";
      return;
    }
    status.textContent = `Applied ${result.fixes.length} fix(es):`;
    for (const fix of result.fixes) {
      const li = document.createElement("li");
      li.textContent = fix;
      fixesList.appendChild(li);
    }
  });
  clearBtn.addEventListener("click", () => {
    input.value = "";
    output.value = "";
    status.textContent = "";
    fixesList.innerHTML = "";
  });
  testerView.append(input, actions, status, output, fixesList, divider, schemaTitle, schemaEditor, schemaActions, schemaStatus);
  const PRESET_STORAGE_KEY = "schema_doctor_presets_v2";
  const DEFAULT_PRESET = "default";
  let presets = {
    [DEFAULT_PRESET]: {},
    threadbare: structuredClone(THREADBARE_SCHEMA),
    "blackbox-eidos-v2": structuredClone(BLACKBOX_EIDOS_V2_SCHEMA),
    "obsidian-gemma4": structuredClone(OBSIDIAN_GEMMA4_SCHEMA)
  };
  let activePreset = DEFAULT_PRESET;
  let currentLumiversePreset = null;
  let presetLinks = {
    threadbare: "threadbare",
    "blackbox // eidos · v2": "blackbox-eidos-v2",
    "blackbox-eidos-v2": "blackbox-eidos-v2",
    obsidian: "obsidian-gemma4",
    "obsidian-gemma4": "obsidian-gemma4"
  };
  function loadLocalPresets() {
    try {
      const raw = localStorage.getItem(PRESET_STORAGE_KEY);
      if (!raw)
        return;
      const parsed = JSON.parse(raw);
      if (parsed?.presets && typeof parsed.presets === "object") {
        presets = parsed.presets;
      }
      if (typeof parsed?.activePreset === "string" && presets[parsed.activePreset]) {
        activePreset = parsed.activePreset;
      }
      if (parsed?.presetLinks && typeof parsed.presetLinks === "object") {
        presetLinks = parsed.presetLinks;
      }
    } catch {}
    if (!presets[DEFAULT_PRESET])
      presets[DEFAULT_PRESET] = {};
    if (!presets[activePreset])
      activePreset = DEFAULT_PRESET;
  }
  function saveLocalPresets() {
    try {
      localStorage.setItem(PRESET_STORAGE_KEY, JSON.stringify({ presets, activePreset, presetLinks }));
    } catch {}
  }
  loadLocalPresets();
  const presetLabel = document.createElement("label");
  presetLabel.className = "sd-label";
  presetLabel.textContent = "Active Schema Preset";
  const presetSelect = document.createElement("select");
  presetSelect.className = "sd-select";
  const presetBtnRow = document.createElement("div");
  presetBtnRow.className = "sd-actions";
  const addPresetBtn = document.createElement("button");
  addPresetBtn.className = "sd-button";
  addPresetBtn.type = "button";
  addPresetBtn.textContent = "+ New Preset";
  const delPresetBtn = document.createElement("button");
  delPresetBtn.className = "sd-button";
  delPresetBtn.type = "button";
  delPresetBtn.textContent = "Delete Preset";
  presetBtnRow.append(addPresetBtn, delPresetBtn);
  const linkLabel = document.createElement("label");
  linkLabel.className = "sd-label";
  linkLabel.textContent = "Link Lumiverse Preset (auto-uses current if empty)";
  const currentLumStatus = document.createElement("div");
  currentLumStatus.className = "sd-status";
  currentLumStatus.textContent = "Current Lumiverse preset: (waiting for switch)";
  const linkInput = document.createElement("input");
  linkInput.className = "sd-select";
  linkInput.type = "text";
  linkInput.placeholder = "Leave empty to link current Lumiverse preset";
  const linkBtn = document.createElement("button");
  linkBtn.className = "sd-button";
  linkBtn.type = "button";
  linkBtn.textContent = "Link to Selected Preset";
  const presetSchemaEditor = document.createElement("textarea");
  presetSchemaEditor.className = "sd-textarea";
  presetSchemaEditor.placeholder = "JSON schema for the active preset...";
  const savePresetBtn = document.createElement("button");
  savePresetBtn.className = "sd-button";
  savePresetBtn.type = "button";
  savePresetBtn.textContent = "Save Preset Schema";
  const fixChatBtn = document.createElement("button");
  fixChatBtn.className = "sd-button";
  fixChatBtn.type = "button";
  fixChatBtn.textContent = "Fix Full Chat";
  const presetStatus = document.createElement("div");
  presetStatus.className = "sd-status";
  function renderPresetUI() {
    if (!presets[DEFAULT_PRESET])
      presets[DEFAULT_PRESET] = {};
    if (!presets[activePreset])
      activePreset = DEFAULT_PRESET;
    const names = Object.keys(presets);
    presetSelect.innerHTML = "";
    for (const name of names) {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name;
      presetSelect.appendChild(opt);
    }
    presetSelect.value = activePreset;
    presetSchemaEditor.value = JSON.stringify(presets[activePreset] ?? {}, null, 2);
    delPresetBtn.disabled = activePreset === DEFAULT_PRESET;
    currentLumStatus.textContent = currentLumiversePreset ? `Current Lumiverse preset: ${currentLumiversePreset}` : "Current Lumiverse preset: (waiting for switch)";
    replaceRegistry(presets[activePreset] ?? {});
    schemaEditor.value = JSON.stringify(schemaRegistry, null, 2);
  }
  presetSelect.addEventListener("change", () => {
    activePreset = presetSelect.value;
    saveLocalPresets();
    renderPresetUI();
    ctx.sendToBackend?.({ type: "set_active_preset", preset: activePreset });
    presetStatus.textContent = `Switched to preset "${activePreset}".`;
  });
  addPresetBtn.addEventListener("click", () => {
    const name = window.prompt("New schema preset name:");
    const trimmed = name?.trim();
    if (!trimmed)
      return;
    if (!presets[trimmed]) {
      presets[trimmed] = {};
    }
    activePreset = trimmed;
    saveLocalPresets();
    renderPresetUI();
    ctx.sendToBackend?.({ type: "save_preset", preset: trimmed, schema: presets[trimmed] });
    ctx.sendToBackend?.({ type: "set_active_preset", preset: trimmed });
    presetStatus.textContent = `Created and switched to "${trimmed}".`;
  });
  savePresetBtn.addEventListener("click", () => {
    try {
      const parsed = JSON.parse(presetSchemaEditor.value || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        presetStatus.textContent = "Schema must be a JSON object.";
        return;
      }
      presets[activePreset] = parsed;
      saveLocalPresets();
      renderPresetUI();
      ctx.sendToBackend?.({ type: "save_preset", preset: activePreset, schema: parsed });
      presetStatus.textContent = `Saved schema for preset "${activePreset}".`;
    } catch (err) {
      presetStatus.textContent = `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`;
    }
  });
  delPresetBtn.addEventListener("click", () => {
    if (activePreset === DEFAULT_PRESET) {
      presetStatus.textContent = "Cannot delete the default preset.";
      return;
    }
    const removed = activePreset;
    delete presets[removed];
    activePreset = DEFAULT_PRESET;
    saveLocalPresets();
    renderPresetUI();
    ctx.sendToBackend?.({ type: "delete_preset", preset: removed });
    presetStatus.textContent = `Deleted preset "${removed}" and switched to "default".`;
  });
  linkBtn.addEventListener("click", () => {
    const lumName = linkInput.value.trim() || currentLumiversePreset || "";
    if (!lumName) {
      presetStatus.textContent = "No current Lumiverse preset detected yet — type a name or switch presets once.";
      return;
    }
    presetLinks[lumName.toLowerCase()] = activePreset;
    saveLocalPresets();
    ctx.sendToBackend?.({
      type: "link_preset",
      lumiversePreset: lumName,
      schemaPreset: activePreset
    });
    presetStatus.textContent = `Linked Lumiverse preset "${lumName}" -> "${activePreset}".`;
  });
  fixChatBtn.addEventListener("click", () => {
    presetStatus.textContent = "Repairing all assistant messages in current chat...";
    fixChatBtn.disabled = true;
    ctx.sendToBackend?.({ type: "fix_full_chat" });
  });
  renderPresetUI();
  const unsubBackend = ctx.onBackendMessage?.((raw) => {
    const msg = raw;
    if (!msg)
      return;
    if (msg.type === "fix_full_chat_done") {
      fixChatBtn.disabled = false;
      presetStatus.textContent = msg.error ? `Fix Full Chat failed: ${msg.error}` : `Repaired ${msg.fixedCount ?? 0} of ${msg.totalCount ?? 0} assistant message(s).`;
      return;
    }
    if (msg.type !== "state_updated")
      return;
    if (msg.presets && typeof msg.presets === "object") {
      presets = msg.presets;
    }
    if (typeof msg.activePreset === "string" && presets[msg.activePreset]) {
      activePreset = msg.activePreset;
    }
    if (msg.presetLinks && typeof msg.presetLinks === "object") {
      presetLinks = msg.presetLinks;
    }
    if (msg.currentLumiversePreset !== undefined) {
      currentLumiversePreset = msg.currentLumiversePreset;
    }
    saveLocalPresets();
    renderPresetUI();
    presetStatus.textContent = `Active preset: "${activePreset}" (synced).`;
  });
  ctx.sendToBackend?.({ type: "get_state" });
  charsView.append(presetLabel, presetSelect, presetBtnRow, linkLabel, currentLumStatus, linkInput, linkBtn, presetSchemaEditor, savePresetBtn, fixChatBtn, presetStatus);
  panel.append(header, subtabs, testerView, charsView);
  tab.root.appendChild(panel);
  return () => {
    unsubBackend?.();
    removeStyle();
    ctx.dom.cleanup();
  };
}
export {
  setup
};
