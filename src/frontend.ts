import type { SpindleFrontendContext } from 'lumiverse-spindle-types';
import { repairMarkup } from './fixer';
import { BLACKBOX_EIDOS_V2_SCHEMA } from './blackbox-eidos-preset';
import { OBSIDIAN_GEMMA4_SCHEMA } from './obsidian-gemma4-preset';
import { learnSchemas, type SchemaRegistry } from './schema-store';
import { THREADBARE_SCHEMA } from './threadbare-preset';

const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 16 4-4-4-4"/><path d="m6 8-4 4 4 4"/><path d="m14.5 4-5 16"/></svg>`;

const STYLES = `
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

export function setup(ctx: SpindleFrontendContext) {
  const removeStyle = ctx.dom.addStyle(STYLES);

  const tab = ctx.ui.registerDrawerTab({
    id: 'schema_doctor',
    title: 'SchemaDoctor',
    shortName: 'Schema',
    description: 'Repair broken inline XML/HTML schemas in responses',
    keywords: ['xml', 'html', 'schema', 'repair', 'fix', 'markup'],
    iconSvg: ICON_SVG,
  });

  const panel = document.createElement('div');
  panel.className = 'sd-panel';

  const header = document.createElement('div');
  header.className = 'sd-header';

  const title = document.createElement('h3');
  title.className = 'sd-title';
  title.textContent = 'SchemaDoctor';

  const desc = document.createElement('p');
  desc.className = 'sd-desc';
  desc.textContent =
    'Auto-repairs broken inline XML and HTML in assistant responses. Test any snippet below:';

  header.append(title, desc);

  const subtabs = document.createElement('div');
  subtabs.className = 'sd-subtabs';

  const testerTabBtn = document.createElement('button');
  testerTabBtn.className = 'sd-subtab sd-active';
  testerTabBtn.type = 'button';
  testerTabBtn.textContent = 'Tester';

  const charsTabBtn = document.createElement('button');
  charsTabBtn.className = 'sd-subtab';
  charsTabBtn.type = 'button';
  charsTabBtn.textContent = 'Presets';

  subtabs.append(testerTabBtn, charsTabBtn);

  const testerView = document.createElement('div');
  testerView.className = 'sd-view';

  const charsView = document.createElement('div');
  charsView.className = 'sd-view sd-hidden';

  testerTabBtn.addEventListener('click', () => {
    testerTabBtn.classList.add('sd-active');
    charsTabBtn.classList.remove('sd-active');
    testerView.classList.remove('sd-hidden');
    charsView.classList.add('sd-hidden');
  });

  charsTabBtn.addEventListener('click', () => {
    charsTabBtn.classList.add('sd-active');
    testerTabBtn.classList.remove('sd-active');
    charsView.classList.remove('sd-hidden');
    testerView.classList.add('sd-hidden');
  });

  const input = document.createElement('textarea');
  input.className = 'sd-textarea';
  input.placeholder = '<status><hp value=10>10/10</status>';

  const actions = document.createElement('div');
  actions.className = 'sd-actions';

  const repairBtn = document.createElement('button');
  repairBtn.className = 'sd-button';
  repairBtn.type = 'button';
  repairBtn.textContent = 'Repair Markup';

  const clearBtn = document.createElement('button');
  clearBtn.className = 'sd-button';
  clearBtn.type = 'button';
  clearBtn.textContent = 'Clear';

  actions.append(repairBtn, clearBtn);

  const status = document.createElement('div');
  status.className = 'sd-status';

  const output = document.createElement('textarea');
  output.className = 'sd-textarea';
  output.readOnly = true;
  output.placeholder = 'Repaired output will appear here...';

  const fixesList = document.createElement('ul');
  fixesList.className = 'sd-fixes';

  const divider = document.createElement('hr');
  divider.className = 'sd-divider';

  const schemaTitle = document.createElement('h4');
  schemaTitle.className = 'sd-subtitle';
  schemaTitle.textContent = 'Schema Editor (JSON)';

  const schemaRegistry: SchemaRegistry = {};

  const schemaEditor = document.createElement('textarea');
  schemaEditor.className = 'sd-textarea';
  schemaEditor.placeholder = '{\n  "sc-char": { "children": ["name", "role", "mood"], "seenAsLeaf": false }\n}';
  schemaEditor.value = JSON.stringify(schemaRegistry, null, 2);

  const schemaActions = document.createElement('div');
  schemaActions.className = 'sd-actions';

  const applySchemaBtn = document.createElement('button');
  applySchemaBtn.className = 'sd-button';
  applySchemaBtn.type = 'button';
  applySchemaBtn.textContent = 'Apply Schema';

  const learnSchemaBtn = document.createElement('button');
  learnSchemaBtn.className = 'sd-button';
  learnSchemaBtn.type = 'button';
  learnSchemaBtn.textContent = 'Learn from Input';

  schemaActions.append(applySchemaBtn, learnSchemaBtn);

  const schemaStatus = document.createElement('div');
  schemaStatus.className = 'sd-status';

  function replaceRegistry(next: SchemaRegistry) {
    for (const key of Object.keys(schemaRegistry)) {
      delete schemaRegistry[key];
    }
    for (const [key, value] of Object.entries(next)) {
      schemaRegistry[key.toLowerCase()] = {
        children: Array.isArray(value?.children)
          ? value.children.map((c) => String(c).toLowerCase())
          : [],
        seenAsLeaf: Boolean(value?.seenAsLeaf),
      };
    }
  }

  applySchemaBtn.addEventListener('click', () => {
    try {
      const parsed = JSON.parse(schemaEditor.value || '{}') as SchemaRegistry;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        schemaStatus.textContent = 'Schema must be a JSON object.';
        return;
      }
      replaceRegistry(parsed);
      schemaEditor.value = JSON.stringify(schemaRegistry, null, 2);
      schemaStatus.textContent = `Applied ${Object.keys(schemaRegistry).length} tag schema(s).`;
    } catch (err) {
      schemaStatus.textContent = `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`;
    }
  });

  learnSchemaBtn.addEventListener('click', () => {
    const updated = learnSchemas(input.value, schemaRegistry);
    schemaEditor.value = JSON.stringify(schemaRegistry, null, 2);
    schemaStatus.textContent = updated
      ? `Learned/updated ${Object.keys(schemaRegistry).length} tag schema(s) from input.`
      : 'No new tags or subtags found in input.';
  });

  repairBtn.addEventListener('click', () => {
    const result = repairMarkup(input.value, schemaRegistry);
    output.value = result.fixed;
    fixesList.innerHTML = '';

    if (!result.changed) {
      status.textContent = 'No schema issues detected.';
      return;
    }

    status.textContent = `Applied ${result.fixes.length} fix(es):`;
    for (const fix of result.fixes) {
      const li = document.createElement('li');
      li.textContent = fix;
      fixesList.appendChild(li);
    }
  });

  clearBtn.addEventListener('click', () => {
    input.value = '';
    output.value = '';
    status.textContent = '';
    fixesList.innerHTML = '';
  });

  testerView.append(
    input,
    actions,
    status,
    output,
    fixesList,
    divider,
    schemaTitle,
    schemaEditor,
    schemaActions,
    schemaStatus
  );

  // Schema Presets view (switch on demand + link to Lumiverse preset for auto-switch)
  const PRESET_STORAGE_KEY = 'schema_doctor_presets_v2';
  const DEFAULT_PRESET = 'default';

  let presets: Record<string, SchemaRegistry> = {
    [DEFAULT_PRESET]: {},
    threadbare: structuredClone(THREADBARE_SCHEMA),
    'blackbox-eidos-v2': structuredClone(BLACKBOX_EIDOS_V2_SCHEMA),
    'obsidian-gemma4': structuredClone(OBSIDIAN_GEMMA4_SCHEMA),
  };
  let activePreset = DEFAULT_PRESET;
  let currentLumiversePreset: string | null = null;
  let presetLinks: Record<string, string> = {
    threadbare: 'threadbare',
    'blackbox // eidos · v2': 'blackbox-eidos-v2',
    'blackbox-eidos-v2': 'blackbox-eidos-v2',
    obsidian: 'obsidian-gemma4',
    'obsidian-gemma4': 'obsidian-gemma4',
  };

  function loadLocalPresets() {
    try {
      const raw = localStorage.getItem(PRESET_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed?.presets && typeof parsed.presets === 'object') {
        presets = parsed.presets;
      }
      if (typeof parsed?.activePreset === 'string' && presets[parsed.activePreset]) {
        activePreset = parsed.activePreset;
      }
      if (parsed?.presetLinks && typeof parsed.presetLinks === 'object') {
        presetLinks = parsed.presetLinks;
      }
    } catch {
      // Ignore storage errors
    }
    if (!presets[DEFAULT_PRESET]) presets[DEFAULT_PRESET] = {};
    if (!presets[activePreset]) activePreset = DEFAULT_PRESET;
  }

  function saveLocalPresets() {
    try {
      localStorage.setItem(
        PRESET_STORAGE_KEY,
        JSON.stringify({ presets, activePreset, presetLinks })
      );
    } catch {
      // Ignore quota errors
    }
  }

  loadLocalPresets();

  const presetLabel = document.createElement('label');
  presetLabel.className = 'sd-label';
  presetLabel.textContent = 'Active Schema Preset';

  const presetSelect = document.createElement('select');
  presetSelect.className = 'sd-select';

  const presetBtnRow = document.createElement('div');
  presetBtnRow.className = 'sd-actions';

  const addPresetBtn = document.createElement('button');
  addPresetBtn.className = 'sd-button';
  addPresetBtn.type = 'button';
  addPresetBtn.textContent = '+ New Preset';

  const delPresetBtn = document.createElement('button');
  delPresetBtn.className = 'sd-button';
  delPresetBtn.type = 'button';
  delPresetBtn.textContent = 'Delete Preset';

  presetBtnRow.append(addPresetBtn, delPresetBtn);

  const linkLabel = document.createElement('label');
  linkLabel.className = 'sd-label';
  linkLabel.textContent = 'Link Lumiverse Preset (auto-uses current if empty)';

  const currentLumStatus = document.createElement('div');
  currentLumStatus.className = 'sd-status';
  currentLumStatus.textContent = 'Current Lumiverse preset: (waiting for switch)';

  const linkInput = document.createElement('input');
  linkInput.className = 'sd-select';
  linkInput.type = 'text';
  linkInput.placeholder = 'Leave empty to link current Lumiverse preset';

  const linkBtn = document.createElement('button');
  linkBtn.className = 'sd-button';
  linkBtn.type = 'button';
  linkBtn.textContent = 'Link to Selected Preset';

  const presetSchemaEditor = document.createElement('textarea');
  presetSchemaEditor.className = 'sd-textarea';
  presetSchemaEditor.placeholder = 'JSON schema for the active preset...';

  const savePresetBtn = document.createElement('button');
  savePresetBtn.className = 'sd-button';
  savePresetBtn.type = 'button';
  savePresetBtn.textContent = 'Save Preset Schema';

  const fixChatBtn = document.createElement('button');
  fixChatBtn.className = 'sd-button';
  fixChatBtn.type = 'button';
  fixChatBtn.textContent = 'Fix Full Chat';

  const presetStatus = document.createElement('div');
  presetStatus.className = 'sd-status';

  function renderPresetUI() {
    if (!presets[DEFAULT_PRESET]) presets[DEFAULT_PRESET] = {};
    if (!presets[activePreset]) activePreset = DEFAULT_PRESET;

    const names = Object.keys(presets);
    presetSelect.innerHTML = '';
    for (const name of names) {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      presetSelect.appendChild(opt);
    }
    presetSelect.value = activePreset;
    presetSchemaEditor.value = JSON.stringify(presets[activePreset] ?? {}, null, 2);
    delPresetBtn.disabled = activePreset === DEFAULT_PRESET;
    currentLumStatus.textContent = currentLumiversePreset
      ? `Current Lumiverse preset: ${currentLumiversePreset}`
      : 'Current Lumiverse preset: (waiting for switch)';

    // Also reflect active preset schema in the Tester JSON editor
    replaceRegistry(presets[activePreset] ?? {});
    schemaEditor.value = JSON.stringify(schemaRegistry, null, 2);
  }

  presetSelect.addEventListener('change', () => {
    activePreset = presetSelect.value;
    saveLocalPresets();
    renderPresetUI();
    ctx.sendToBackend?.({ type: 'set_active_preset', preset: activePreset });
    presetStatus.textContent = `Switched to preset "${activePreset}".`;
  });

  addPresetBtn.addEventListener('click', () => {
    const name = window.prompt('New schema preset name:');
    const trimmed = name?.trim();
    if (!trimmed) return;
    if (!presets[trimmed]) {
      presets[trimmed] = {};
    }
    activePreset = trimmed;
    saveLocalPresets();
    renderPresetUI();
    ctx.sendToBackend?.({ type: 'save_preset', preset: trimmed, schema: presets[trimmed] });
    ctx.sendToBackend?.({ type: 'set_active_preset', preset: trimmed });
    presetStatus.textContent = `Created and switched to "${trimmed}".`;
  });

  savePresetBtn.addEventListener('click', () => {
    try {
      const parsed = JSON.parse(presetSchemaEditor.value || '{}') as SchemaRegistry;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        presetStatus.textContent = 'Schema must be a JSON object.';
        return;
      }
      presets[activePreset] = parsed;
      saveLocalPresets();
      renderPresetUI();
      ctx.sendToBackend?.({ type: 'save_preset', preset: activePreset, schema: parsed });
      presetStatus.textContent = `Saved schema for preset "${activePreset}".`;
    } catch (err) {
      presetStatus.textContent = `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`;
    }
  });

  delPresetBtn.addEventListener('click', () => {
    if (activePreset === DEFAULT_PRESET) {
      presetStatus.textContent = 'Cannot delete the default preset.';
      return;
    }
    const removed = activePreset;
    delete presets[removed];
    activePreset = DEFAULT_PRESET;
    saveLocalPresets();
    renderPresetUI();
    ctx.sendToBackend?.({ type: 'delete_preset', preset: removed });
    presetStatus.textContent = `Deleted preset "${removed}" and switched to "default".`;
  });

  linkBtn.addEventListener('click', () => {
    const lumName = linkInput.value.trim() || currentLumiversePreset || '';
    if (!lumName) {
      presetStatus.textContent = 'No current Lumiverse preset detected yet — type a name or switch presets once.';
      return;
    }
    presetLinks[lumName.toLowerCase()] = activePreset;
    saveLocalPresets();
    ctx.sendToBackend?.({
      type: 'link_preset',
      lumiversePreset: lumName,
      schemaPreset: activePreset,
    });
    presetStatus.textContent = `Linked Lumiverse preset "${lumName}" -> "${activePreset}".`;
  });

  fixChatBtn.addEventListener('click', () => {
    presetStatus.textContent = 'Repairing all assistant messages in current chat...';
    fixChatBtn.disabled = true;
    ctx.sendToBackend?.({ type: 'fix_full_chat' });
  });

  renderPresetUI();

  // Sync live state from backend
  const unsubBackend = ctx.onBackendMessage?.((raw) => {
    const msg = raw as {
      type?: string;
      presets?: Record<string, SchemaRegistry>;
      activePreset?: string;
      presetLinks?: Record<string, string>;
      currentLumiversePreset?: string | null;
      fixedCount?: number;
      totalCount?: number;
      error?: string;
    } | null;
    if (!msg) return;

    if (msg.type === 'fix_full_chat_done') {
      fixChatBtn.disabled = false;
      presetStatus.textContent = msg.error
        ? `Fix Full Chat failed: ${msg.error}`
        : `Repaired ${msg.fixedCount ?? 0} of ${msg.totalCount ?? 0} assistant message(s).`;
      return;
    }

    if (msg.type !== 'state_updated') return;

    if (msg.presets && typeof msg.presets === 'object') {
      presets = msg.presets;
    }
    if (typeof msg.activePreset === 'string' && presets[msg.activePreset]) {
      activePreset = msg.activePreset;
    }
    if (msg.presetLinks && typeof msg.presetLinks === 'object') {
      presetLinks = msg.presetLinks;
    }
    if (msg.currentLumiversePreset !== undefined) {
      currentLumiversePreset = msg.currentLumiversePreset;
    }
    saveLocalPresets();
    renderPresetUI();
    presetStatus.textContent = `Active preset: "${activePreset}" (synced).`;
  });

  ctx.sendToBackend?.({ type: 'get_state' });

  charsView.append(
    presetLabel,
    presetSelect,
    presetBtnRow,
    linkLabel,
    currentLumStatus,
    linkInput,
    linkBtn,
    presetSchemaEditor,
    savePresetBtn,
    fixChatBtn,
    presetStatus
  );

  panel.append(header, subtabs, testerView, charsView);
  tab.root.appendChild(panel);

  return () => {
    unsubBackend?.();
    removeStyle();
    ctx.dom.cleanup();
  };
}
