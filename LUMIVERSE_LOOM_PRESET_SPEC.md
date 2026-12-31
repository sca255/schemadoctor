# Lumiverse Loom Preset Specification (Authoring Reference)

Source-verified against `/mnt/f/Lumiverse` and `lumiverse-spindle-types`. Hand this doc to an LLM (e.g. Gemini) when designing a new Lumiverse preset from scratch — especially lean presets tuned for local models (`llama.cpp` / Gemma / Qwen).

---

## 1. Top-Level Preset JSON Structure

```json
{
  "name": "My Local RP Preset",
  "description": "Lean RP preset designed for local models.",
  "coverUrl": null,
  "presetVersion": "1.0.0",
  "schemaVersion": 2,
  "isDefault": false,
  "source": "local",
  "blocks": [],
  "promptVariables": {},
  "extensions": {
    "regex_scripts": []
  },
  "samplerOverrides": {},
  "customBody": {},
  "promptBehavior": {},
  "completionSettings": {},
  "advancedSettings": {}
}
```

### Key Top-Level Fields
- `name`: Display name shown in Lumiverse (also matched by **SchemaDoctor** via `spindle.presets.getActive()`).
- `blocks`: Ordered array of prompt blocks assembled into the final LLM prompt.
- `promptVariables`: User-configurable variable values keyed by `<blockId> -> { <varName>: <value> }`.
- `extensions.regex_scripts`: Array of regex scripts bundled with the preset (auto-imported/managed with the preset).

---

## 2. Prompt Blocks (`blocks[]`)

Each entry in `blocks` has these fields:

```json
{
  "id": "uuid-v4",
  "name": "Scene Card Rules",
  "role": "system",
  "position": "pre_history",
  "depth": 0,
  "enabled": true,
  "isLocked": false,
  "marker": null,
  "categoryMode": null,
  "color": null,
  "group": null,
  "characterTagTrigger": [],
  "injectionTrigger": [],
  "variables": [],
  "content": "Prompt text with {{macros}}..."
}
```

### Field Notes
- `role`: `"system" | "user" | "assistant"`.
- `position`: Typically `"pre_history"` (cached static prefix) or `"in_history"` (injected at `depth` from the end of chat).
- `depth`: Integer depth for `"in_history"` injection (`0` = right after latest message).
- `marker`: Set to `"category"` for structural category headers (their children are the non-category blocks that follow until the next category).
- `variables`: Optional array defining UI controls inside **Configure Prompt Variables**:
  ```json
  {
    "name": "cyoa_enabled",
    "label": "Enable Choices",
    "description": "Include choice menu each turn.",
    "type": "switch",
    "defaultValue": 1
  }
  ```
  Supported variable shapes include `switch` (`0`/`1`), `number`, `string`, and `select` (`options: [{ id, label, value }]`).

---

## 3. Macros (`{{...}}`)

Macro definitions live in `/mnt/f/Lumiverse/src/macros/definitions/`. Key categories available to preset authors:

- **Identity:** `{{user}}`, `{{char}}` (`identity.ts`)
- **Prompt Variables:** `{{var::name}}` (`prompt-vars.ts`)
- **Temporary / Chat Variables:** `{{getvar::name}}`, `{{setvar::name::value}}`, `{{getchatvar::name}}`, `{{setchatvar::name::value}}`, `{{haschatvar::name}}` (`vars.ts`)
- **Logic:** `{{if::cond}}...{{else}}...{{/if}}`, `{{unless::cond}}...{{/unless}}`, `{{eq::a::b}}`, `{{or::a::b}}` (`logic.ts`)
- **Formatting / Cleanup:** `{{trim}}`, `{{comment::text}}` (`formatting.ts`)
- **Other Modules:** `strings.ts`, `math.ts`, `lists.ts`, `json.ts`, `iteration.ts`, `temporal.ts`, `entropy.ts`, `conversation.ts`, `chat-utils.ts`, `memory.ts`, `cortex.ts`, `databank.ts`, `cot.ts`, `loom.ts`, `lumia.ts`, `preset-history.ts`, `regex-ref.ts`, `runtime.ts`, `tags.ts`, `web-search.ts`, `mcp.ts`.

---

## 4. Regex Scripts (`extensions.regex_scripts[]`)

Each regex script in `extensions.regex_scripts` supports:

```json
{
  "name": "Render Scene Card",
  "description": "Renders <scenecard> XML into a styled HTML card.",
  "find_regex": "<scenecard>([\\s\\S]*?)</scenecard>",
  "replace_string": "<div class=\"my-card\">$1</div>",
  "actions": [],
  "flags": "gi",
  "placement": ["ai_output"],
  "target": ["display"],
  "scope": "global",
  "scope_id": null,
  "min_depth": null,
  "max_depth": null,
  "trim_strings": [],
  "run_on_edit": true,
  "substitute_macros": false,
  "disabled": false,
  "sort_order": 0,
  "folder": "Cards",
  "script_id": "unique-stable-id",
  "owner_extension_identifier": null,
  "metadata": {}
}
```

### Regex Authoring Tips (Especially for Local Models)
1. **Valid `scope` values are ONLY `"global"`, `"character"`, or `"chat"`** — NEVER `"preset"`. Lumiverse binds preset-bundled regex scripts automatically via `preset_id` on import, so always use `"scope": "global"` with `"scope_id": null` inside `extensions.regex_scripts[]`.
2. **Prefer simple, flat XML tags** over cryptic pipe/bracket formats like `BB8|1|clock|open|ok|yes`.
2. **Use `placement: ["ai_output"]`** and `target: ["display"]` for UI card rendering so the raw XML remains clean in chat history for editing and context.
3. **Avoid fragile nested lookaheads** — use lazy matches (`[\s\S]*?`) and make optional fields truly optional (`(?:...)?`).
4. **Keep `run_on_edit: true`** so edits and **SchemaDoctor** repairs immediately re-render the card.
5. **For inline HTML props**, always require a scoped `<style>` block inside the root `<div>` so cards never render as unstyled bare markup.

---

## 5. Optional Spindle Extension Support

Presets can optionally pair with a **Spindle** extension (manifest: `spindle.json`) for features pure regex cannot do:

### Manifest (`spindle.json`)
```json
{
  "version": "1.0.0",
  "name": "My Extension",
  "identifier": "my_extension",
  "author": "sca255",
  "description": "What it does.",
  "permissions": ["chats", "chat_mutation", "generation", "presets"],
  "entry_backend": "dist/backend.js",
  "entry_frontend": "dist/frontend.js",
  "minimum_lumiverse_version": "0.1.0"
}
```

### Key Spindle APIs (`lumiverse-spindle-types`)
- **Events (`spindle.on`):**
  - `GENERATION_ENDED` (`{ generationId, chatId, messageId?, content?, error? }`) — requires `generation`
  - `MESSAGE_EDITED` (`{ chatId, message }`) — requires `chats`
  - `CHAT_SWITCHED` (`{ chatId }`)
  - *Note:* `PRESET_CHANGED` only fires on preset **CRUD** (create/update/modify), **not** when selecting a different active preset in the UI. `SETTINGS_UPDATED` is not forwarded to Spindle workers (`worker-host.ts:3097`).
- **Active Preset Resolution:**
  - `await spindle.presets.getActive(chatId?, userId?)` → `{ preset_id, source, source_id, block_states }`
  - `await spindle.presets.get(presetId, userId?)` → `{ id, name, ... }`
- **Chat Messages:**
  - `await spindle.chat.getMessages(chatId)`
  - `await spindle.chat.updateMessage(chatId, messageId, { content, ownMetadata })` — requires `chat_mutation`
- **Persistent Storage:**
  - `await spindle.storage.getJson(key, { fallback })` / `setJson(key, value)`
- **Frontend ↔ Backend Sync:**
  - Backend: `spindle.sendToFrontend(payload, userId?)`, `spindle.onFrontendMessage((payload, userId?) => ...)`
  - Frontend: `ctx.sendToBackend(payload)`, `ctx.onBackendMessage((payload) => ...)`
  - UI Tab: `ctx.ui.registerDrawerTab({ id, title, shortName, description, iconSvg })`

### Pairing with SchemaDoctor
To give any custom preset first-class **SchemaDoctor** support, define a JSON schema in the **Presets** tab (or add a built-in preset file):

```json
{
  "my_card": {
    "children": ["title", "mood", "opt"],
    "seenAsLeaf": false
  },
  "title": { "children": [], "seenAsLeaf": true },
  "mood": { "children": [], "seenAsLeaf": true },
  "opt": {
    "children": ["action", "stakes", "heat"],
    "seenAsLeaf": false,
    "bareTextRules": [
      { "pattern": "^[1-3]$", "wrapIn": "heat" }
    ]
  },
  "status_block": {
    "children": [],
    "seenAsLeaf": true,
    "allowedLabels": ["Subject", "Position", "Physical", "Held/Equipped"],
    "lineRules": [
      {
        "pattern": "^(\\s*state:\\s*)\\[([^\\]\\r\\n]+)\\]\\s*$",
        "replace": "$1$2",
        "description": "Removed brackets around state value"
      }
    ]
  }
}
```
