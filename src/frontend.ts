import { repairMarkup } from './fixer';
import { learnSchemas, type SchemaRegistry } from './schema-store';
import type { SpindleFrontendContext } from './types';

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

  panel.append(
    header,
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
  tab.root.appendChild(panel);

  return () => {
    removeStyle();
    ctx.dom.cleanup();
  };
}
