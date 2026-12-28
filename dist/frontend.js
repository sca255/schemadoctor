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
  charsTabBtn.textContent = "Characters";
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
  const CHAR_STORAGE_KEY = "schema_doctor_char_schemas_v1";
  function loadCharSchemas() {
    try {
      const raw = localStorage.getItem(CHAR_STORAGE_KEY);
      if (!raw)
        return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  function saveCharSchemas(data) {
    try {
      localStorage.setItem(CHAR_STORAGE_KEY, JSON.stringify(data));
    } catch {}
  }
  const charSchemas = loadCharSchemas();
  const charLabel = document.createElement("label");
  charLabel.className = "sd-label";
  charLabel.textContent = "Character";
  const charSelect = document.createElement("select");
  charSelect.className = "sd-select";
  const charRow = document.createElement("div");
  charRow.className = "sd-actions";
  const addCharBtn = document.createElement("button");
  addCharBtn.className = "sd-button";
  addCharBtn.type = "button";
  addCharBtn.textContent = "+ Character";
  const addPresetBtn = document.createElement("button");
  addPresetBtn.className = "sd-button";
  addPresetBtn.type = "button";
  addPresetBtn.textContent = "+ Schema";
  charRow.append(addCharBtn, addPresetBtn);
  const presetLabel = document.createElement("label");
  presetLabel.className = "sd-label";
  presetLabel.textContent = "Schema / Preset";
  const presetSelect = document.createElement("select");
  presetSelect.className = "sd-select";
  const charSchemaEditor = document.createElement("textarea");
  charSchemaEditor.className = "sd-textarea";
  charSchemaEditor.placeholder = "Select a character and schema to view or edit its JSON...";
  const charActions = document.createElement("div");
  charActions.className = "sd-actions";
  const saveCharSchemaBtn = document.createElement("button");
  saveCharSchemaBtn.className = "sd-button";
  saveCharSchemaBtn.type = "button";
  saveCharSchemaBtn.textContent = "Save Schema";
  const delCharSchemaBtn = document.createElement("button");
  delCharSchemaBtn.className = "sd-button";
  delCharSchemaBtn.type = "button";
  delCharSchemaBtn.textContent = "Delete Schema";
  charActions.append(saveCharSchemaBtn, delCharSchemaBtn);
  const charStatus = document.createElement("div");
  charStatus.className = "sd-status";
  function renderPresetOptions(preferred) {
    const charName = charSelect.value;
    presetSelect.innerHTML = "";
    if (!charName || !charSchemas[charName]) {
      charSchemaEditor.value = "";
      return;
    }
    const presets = Object.keys(charSchemas[charName]);
    for (const p of presets) {
      const opt = document.createElement("option");
      opt.value = p;
      opt.textContent = p;
      presetSelect.appendChild(opt);
    }
    if (preferred && presets.includes(preferred)) {
      presetSelect.value = preferred;
    }
    const active = presetSelect.value;
    charSchemaEditor.value = active ? JSON.stringify(charSchemas[charName][active] ?? {}, null, 2) : "";
  }
  function renderCharOptions(preferredChar, preferredPreset) {
    const chars = Object.keys(charSchemas);
    charSelect.innerHTML = "";
    if (chars.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "No characters yet";
      charSelect.appendChild(opt);
      presetSelect.innerHTML = "";
      charSchemaEditor.value = "";
      return;
    }
    for (const c of chars) {
      const opt = document.createElement("option");
      opt.value = c;
      opt.textContent = c;
      charSelect.appendChild(opt);
    }
    if (preferredChar && chars.includes(preferredChar)) {
      charSelect.value = preferredChar;
    }
    renderPresetOptions(preferredPreset);
  }
  charSelect.addEventListener("change", () => renderPresetOptions());
  presetSelect.addEventListener("change", () => {
    const c = charSelect.value;
    const p = presetSelect.value;
    charSchemaEditor.value = c && p ? JSON.stringify(charSchemas[c]?.[p] ?? {}, null, 2) : "";
  });
  addCharBtn.addEventListener("click", () => {
    const name = window.prompt("Character name:");
    const trimmed = name?.trim();
    if (!trimmed)
      return;
    if (!charSchemas[trimmed]) {
      charSchemas[trimmed] = { default: {} };
      saveCharSchemas(charSchemas);
    }
    renderCharOptions(trimmed, "default");
    charStatus.textContent = `Selected character "${trimmed}".`;
  });
  addPresetBtn.addEventListener("click", () => {
    const charName = charSelect.value;
    if (!charName || !charSchemas[charName]) {
      charStatus.textContent = "Add or select a character first.";
      return;
    }
    const presetName = window.prompt("Schema / preset name:");
    const trimmed = presetName?.trim();
    if (!trimmed)
      return;
    if (!charSchemas[charName][trimmed]) {
      charSchemas[charName][trimmed] = {};
      saveCharSchemas(charSchemas);
    }
    renderPresetOptions(trimmed);
    charStatus.textContent = `Added schema "${trimmed}" to "${charName}".`;
  });
  saveCharSchemaBtn.addEventListener("click", () => {
    const charName = charSelect.value;
    const presetName = presetSelect.value;
    if (!charName || !presetName || !charSchemas[charName]) {
      charStatus.textContent = "Select a character and schema first.";
      return;
    }
    try {
      const parsed = JSON.parse(charSchemaEditor.value || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        charStatus.textContent = "Schema must be a JSON object.";
        return;
      }
      charSchemas[charName][presetName] = parsed;
      saveCharSchemas(charSchemas);
      ctx.sendToBackend?.({
        type: "save_character_schema",
        character: charName,
        preset: presetName,
        schema: parsed
      });
      charSchemaEditor.value = JSON.stringify(parsed, null, 2);
      charStatus.textContent = `Saved "${presetName}" for "${charName}".`;
    } catch (err) {
      charStatus.textContent = `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`;
    }
  });
  delCharSchemaBtn.addEventListener("click", () => {
    const charName = charSelect.value;
    const presetName = presetSelect.value;
    if (!charName || !presetName || !charSchemas[charName])
      return;
    delete charSchemas[charName][presetName];
    if (Object.keys(charSchemas[charName]).length === 0) {
      delete charSchemas[charName];
    }
    saveCharSchemas(charSchemas);
    ctx.sendToBackend?.({
      type: "delete_character_schema",
      character: charName,
      preset: presetName
    });
    renderCharOptions();
    charStatus.textContent = `Deleted schema "${presetName}" from "${charName}".`;
  });
  renderCharOptions();
  const unsubBackend = ctx.onBackendMessage?.((raw) => {
    const msg = raw;
    if (!msg || msg.type !== "schemas_updated")
      return;
    if (msg.schemas && typeof msg.schemas === "object") {
      replaceRegistry(msg.schemas);
      schemaEditor.value = JSON.stringify(schemaRegistry, null, 2);
    }
    if (msg.characterSchemas && typeof msg.characterSchemas === "object") {
      const prevChar = charSelect.value;
      const prevPreset = presetSelect.value;
      for (const k of Object.keys(charSchemas)) {
        delete charSchemas[k];
      }
      Object.assign(charSchemas, msg.characterSchemas);
      saveCharSchemas(charSchemas);
      renderCharOptions(prevChar, prevPreset);
      charStatus.textContent = "Synced auto-saved schemas from backend.";
    }
  });
  ctx.sendToBackend?.({ type: "get_schemas" });
  charsView.append(charLabel, charSelect, charRow, presetLabel, presetSelect, charSchemaEditor, charActions, charStatus);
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
