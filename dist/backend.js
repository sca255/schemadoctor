// @bun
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
function repairMarkup(input, schemas) {
  if (!input || !input.includes("<")) {
    return { fixed: input, changed: false, fixes: [] };
  }
  const fixes = [];
  const { text, spans } = protectCodeSpans(input);
  const tagRegex = /(<!--[\s\S]*?-->)|(<\/\s*([a-zA-Z][a-zA-Z0-9_.:-]*)\s*>)|(<([a-zA-Z][a-zA-Z0-9_.:-]*)((?:\s+[^<>]*)?)(\/?)\s*>)/g;
  const stack = [];
  const out = [];
  let lastIndex = 0;
  let match;
  while ((match = tagRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      out.push(text.slice(lastIndex, match.index));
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
      const lowerOpen = openName.toLowerCase();
      const normalizedAttrs = normalizeAttributes(rawAttrs || "", fixes, openName);
      const isVoid = VOID_ELEMENTS.has(lowerOpen);
      const isSelfClosing = selfClose === "/" || isVoid;
      if (isSelfClosing) {
        const canonical = `<${openName}${normalizedAttrs} />`;
        if (canonical !== openingTag) {
          if (rawAttrs?.includes("/") || /\s{2,}/.test(openingTag)) {
            fixes.push(`Normalized self-closing tag <${openName} />`);
          }
        }
        out.push(canonical);
      } else {
        if (schemas && stack.length >= 2) {
          while (stack.length >= 2 && shouldAutoCloseBeforeSibling(stack[stack.length - 2], stack[stack.length - 1], openName, schemas)) {
            const leaf = stack.pop();
            out.push(`</${leaf}>`);
            fixes.push(`Auto-closed leaf tag <${leaf}> before sibling <${openName}>`);
          }
        }
        stack.push(openName);
        out.push(`<${openName}${normalizedAttrs}>`);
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

// src/backend.ts
var EXTENSION_ID = "schema_doctor";
var STORAGE_KEY = "schema_doctor_state.json";
var schemas = {};
var characterSchemas = {};
async function loadState() {
  if (!spindle.storage)
    return;
  try {
    const saved = await spindle.storage.getJson(STORAGE_KEY, {
      fallback: { schemas: {}, characterSchemas: {} }
    });
    if (saved && typeof saved === "object") {
      schemas = saved.schemas && typeof saved.schemas === "object" ? saved.schemas : {};
      characterSchemas = saved.characterSchemas && typeof saved.characterSchemas === "object" ? saved.characterSchemas : {};
    }
  } catch (err) {
    spindle.log.error("[SchemaDoctor] Failed to load persisted schemas:", err);
  }
}
async function saveState() {
  if (!spindle.storage)
    return;
  try {
    await spindle.storage.setJson(STORAGE_KEY, { schemas, characterSchemas });
  } catch (err) {
    spindle.log.error("[SchemaDoctor] Failed to persist schemas:", err);
  }
}
function sendSchemasToFrontend(userId) {
  if (!spindle.sendToFrontend)
    return;
  spindle.sendToFrontend({
    type: "schemas_updated",
    schemas,
    characterSchemas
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
async function handleMessage(chatId, message) {
  if (!message?.id || !message.content)
    return;
  if (isUserMessage(message))
    return;
  if (alreadyProcessed(message, message.content))
    return;
  const result = repairMarkup(message.content, schemas);
  const learnedGlobal = learnSchemas(result.fixed, schemas);
  const chatBucket = `chat:${chatId}`;
  if (!characterSchemas[chatBucket]) {
    characterSchemas[chatBucket] = { auto: {} };
  }
  const learnedChat = learnSchemas(result.fixed, characterSchemas[chatBucket].auto);
  if (learnedGlobal || learnedChat) {
    await saveState();
    sendSchemasToFrontend();
    spindle.log.info(`[SchemaDoctor] Auto-saved learned schema updates for chat ${chatId}.`);
  }
  if (!result.changed)
    return;
  try {
    await spindle.chat.updateMessage(chatId, message.id, {
      content: result.fixed,
      ownMetadata: {
        fixed: true,
        fixCount: result.fixes.length,
        fixes: result.fixes,
        contentHash: result.fixed
      }
    });
    spindle.log.info(`[SchemaDoctor] Repaired ${result.fixes.length} issue(s) in message ${message.id} (chat ${chatId}).`);
  } catch (err) {
    spindle.log.error(`[SchemaDoctor] Failed to update message ${message.id}:`, err);
  }
}
loadState();
if (spindle.onFrontendMessage) {
  spindle.onFrontendMessage(async (raw, userId) => {
    const msg = raw;
    if (!msg || typeof msg !== "object")
      return;
    if (msg.type === "get_schemas") {
      sendSchemasToFrontend(userId);
      return;
    }
    if (msg.type === "save_character_schema" && typeof msg.character === "string" && typeof msg.preset === "string" && msg.schema && typeof msg.schema === "object") {
      if (!characterSchemas[msg.character]) {
        characterSchemas[msg.character] = {};
      }
      characterSchemas[msg.character][msg.preset] = msg.schema;
      await saveState();
      sendSchemasToFrontend(userId);
      return;
    }
    if (msg.type === "delete_character_schema" && typeof msg.character === "string" && typeof msg.preset === "string") {
      if (characterSchemas[msg.character]) {
        delete characterSchemas[msg.character][msg.preset];
        if (Object.keys(characterSchemas[msg.character]).length === 0) {
          delete characterSchemas[msg.character];
        }
        await saveState();
        sendSchemasToFrontend(userId);
      }
    }
  });
}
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
spindle.log.info("[SchemaDoctor] Backend initialized and listening for GENERATION_ENDED and MESSAGE_EDITED.");
