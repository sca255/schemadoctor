import type { SpindleAPI } from 'lumiverse-spindle-types';
import { repairMarkup } from './fixer';
import { BLACKBOX_EIDOS_V2_SCHEMA } from './blackbox-eidos-preset';
import type { SchemaRegistry } from './schema-store';
import { THREADBARE_SCHEMA } from './threadbare-preset';

declare const spindle: SpindleAPI;

const EXTENSION_ID = 'schema_doctor';
const STORAGE_KEY = 'schema_doctor_presets_v2.json';
const DEFAULT_PRESET = 'default';

interface PersistedState {
  presets: Record<string, SchemaRegistry>;
  activePreset: string;
  /** Maps Lumiverse preset name (lowercased) -> SchemaDoctor preset name */
  presetLinks: Record<string, string>;
  currentLumiversePreset?: string | null;
}

let presets: Record<string, SchemaRegistry> = {
  [DEFAULT_PRESET]: {},
  threadbare: structuredClone(THREADBARE_SCHEMA),
  'blackbox-eidos-v2': structuredClone(BLACKBOX_EIDOS_V2_SCHEMA),
};
let activePreset = DEFAULT_PRESET;
let currentLumiversePreset: string | null = null;
let presetLinks: Record<string, string> = {
  threadbare: 'threadbare',
  'blackbox // eidos · v2': 'blackbox-eidos-v2',
  'blackbox-eidos-v2': 'blackbox-eidos-v2',
};

function ensureDefaultPreset(): void {
  if (!presets[DEFAULT_PRESET]) {
    presets[DEFAULT_PRESET] = {};
  }
  if (!presets.threadbare) {
    presets.threadbare = structuredClone(THREADBARE_SCHEMA);
  }
  if (!presets['blackbox-eidos-v2']) {
    presets['blackbox-eidos-v2'] = structuredClone(BLACKBOX_EIDOS_V2_SCHEMA);
  }
  if (!presetLinks.threadbare) {
    presetLinks.threadbare = 'threadbare';
  }
  if (!presetLinks['blackbox // eidos · v2']) {
    presetLinks['blackbox // eidos · v2'] = 'blackbox-eidos-v2';
  }
  if (!presetLinks['blackbox-eidos-v2']) {
    presetLinks['blackbox-eidos-v2'] = 'blackbox-eidos-v2';
  }
  if (!presets[activePreset]) {
    activePreset = DEFAULT_PRESET;
  }
}

function getActiveSchema(): SchemaRegistry {
  ensureDefaultPreset();
  return presets[activePreset];
}

async function loadState(): Promise<void> {
  if (!spindle.storage) return;
  try {
    const saved = await spindle.storage.getJson<Partial<PersistedState>>(STORAGE_KEY, {
      fallback: { presets: { [DEFAULT_PRESET]: {} }, activePreset: DEFAULT_PRESET, presetLinks: {} },
    });
    if (saved && typeof saved === 'object') {
      presets =
        saved.presets && typeof saved.presets === 'object'
          ? saved.presets
          : { [DEFAULT_PRESET]: {} };
      activePreset =
        typeof saved.activePreset === 'string' && saved.activePreset.trim()
          ? saved.activePreset
          : DEFAULT_PRESET;
      presetLinks =
        saved.presetLinks && typeof saved.presetLinks === 'object' ? saved.presetLinks : {};
      currentLumiversePreset =
        typeof saved.currentLumiversePreset === 'string' ? saved.currentLumiversePreset : null;
    }
    ensureDefaultPreset();
  } catch (err) {
    spindle.log.error('[SchemaDoctor] Failed to load persisted presets:', err);
  }
}

async function saveState(): Promise<void> {
  if (!spindle.storage) return;
  ensureDefaultPreset();
  try {
    await spindle.storage.setJson(STORAGE_KEY, {
      presets,
      activePreset,
      presetLinks,
      currentLumiversePreset,
    });
  } catch (err) {
    spindle.log.error('[SchemaDoctor] Failed to persist presets:', err);
  }
}

function sendStateToFrontend(userId?: string): void {
  if (!spindle.sendToFrontend) return;
  ensureDefaultPreset();
  spindle.sendToFrontend(
    {
      type: 'state_updated',
      presets,
      activePreset,
      presetLinks,
      currentLumiversePreset,
    },
    userId
  );
}

interface SimpleMessage {
  id: string;
  role?: string;
  is_user?: boolean;
  content: string;
  metadata?: Record<string, unknown>;
}

function isUserMessage(message: SimpleMessage): boolean {
  if (typeof message.is_user === 'boolean') return message.is_user;
  return message.role === 'user';
}

function alreadyProcessed(message: SimpleMessage, content: string): boolean {
  const own = message.metadata?.[EXTENSION_ID] as { contentHash?: string } | undefined;
  return own?.contentHash === content;
}

async function syncActiveLumiversePreset(chatId?: string, userId?: string): Promise<void> {
  if (!spindle.presets?.getActive) return;
  try {
    const active = await spindle.presets.getActive(chatId, userId);
    const presetId = active?.preset_id;
    if (!presetId) return;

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
      spindle.log.info(
        `[SchemaDoctor] Synced active Lumiverse preset "${resolvedName}" -> "${activePreset}".`
      );
    }
  } catch (err) {
    spindle.log.warn('[SchemaDoctor] Failed to query active Lumiverse preset:', err);
  }
}

async function handleMessage(chatId: string, message: SimpleMessage): Promise<void> {
  if (!message?.id || !message.content) return;
  if (isUserMessage(message)) return;
  if (alreadyProcessed(message, message.content)) return;

  await syncActiveLumiversePreset(chatId);

  const activeSchema = getActiveSchema();
  const result = repairMarkup(message.content, activeSchema);

  if (!result.changed) return;

  try {
    await spindle.chat.updateMessage(chatId, message.id, {
      content: result.fixed,
      ownMetadata: {
        fixed: true,
        preset: activePreset,
        fixCount: result.fixes.length,
        fixes: result.fixes,
        contentHash: result.fixed,
      },
    });
    spindle.log.info(
      `[SchemaDoctor] Repaired ${result.fixes.length} issue(s) in message ${message.id} using preset "${activePreset}".`
    );
  } catch (err) {
    spindle.log.error(`[SchemaDoctor] Failed to update message ${message.id}:`, err);
  }
}

async function extractLumiversePresetName(
  payload: Record<string, unknown> | null | undefined
): Promise<string | null> {
  const directName = payload?.presetName ?? payload?.name ?? payload?.preset;
  if (typeof directName === 'string' && directName.trim()) {
    return directName.trim();
  }

  const presetId = payload?.presetId ?? payload?.id;
  if (typeof presetId === 'string' && presetId.trim()) {
    if (spindle.presets?.get) {
      try {
        const fetched = await spindle.presets.get(presetId.trim());
        if (fetched?.name && fetched.name.trim()) {
          return fetched.name.trim();
        }
      } catch (err) {
        spindle.log.warn(`[SchemaDoctor] Failed to resolve presetId "${presetId}":`, err);
      }
    }
    return presetId.trim();
  }

  return null;
}

void loadState();

if (spindle.onFrontendMessage) {
  spindle.onFrontendMessage(async (raw, userId) => {
    const msg = raw as Record<string, unknown> | null;
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'get_state') {
      await syncActiveLumiversePreset(undefined, userId);
      sendStateToFrontend(userId);
      return;
    }

    if (msg.type === 'set_active_preset' && typeof msg.preset === 'string') {
      const target = msg.preset.trim();
      if (target && presets[target]) {
        activePreset = target;
        await saveState();
        sendStateToFrontend(userId);
      }
      return;
    }

    if (
      msg.type === 'save_preset' &&
      typeof msg.preset === 'string' &&
      msg.schema &&
      typeof msg.schema === 'object'
    ) {
      const target = msg.preset.trim();
      if (!target) return;
      presets[target] = msg.schema as SchemaRegistry;
      await saveState();
      sendStateToFrontend(userId);
      return;
    }

    if (msg.type === 'delete_preset' && typeof msg.preset === 'string') {
      const target = msg.preset.trim();
      if (!target || target === DEFAULT_PRESET) return;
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

    if (
      msg.type === 'link_preset' &&
      typeof msg.lumiversePreset === 'string' &&
      typeof msg.schemaPreset === 'string'
    ) {
      const lumKey = msg.lumiversePreset.trim().toLowerCase();
      const schemaTarget = msg.schemaPreset.trim();
      if (!lumKey) return;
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

function resolveLinkedPreset(lumName: string | null): string {
  if (!lumName) return DEFAULT_PRESET;
  const lower = lumName.toLowerCase();
  if (presetLinks[lower] && presets[presetLinks[lower]]) {
    return presetLinks[lower];
  }
  // Fallback substring match (e.g. "BLACKBOX // EiDOS · V2 (copy)" -> "blackbox-eidos-v2")
  for (const [key, target] of Object.entries(presetLinks)) {
    if (key && (lower.includes(key) || key.includes(lower)) && presets[target]) {
      return target;
    }
  }
  return DEFAULT_PRESET;
}

spindle.on('PRESET_CHANGED', async (payload, userId) => {
  spindle.log.info('[SchemaDoctor] Raw PRESET_CHANGED payload:', JSON.stringify(payload));
  const lumName = await extractLumiversePresetName(payload as Record<string, unknown> | null);
  if (lumName) {
    currentLumiversePreset = lumName;
    activePreset = resolveLinkedPreset(lumName);
    await saveState();
    sendStateToFrontend(userId);
    spindle.log.info(
      `[SchemaDoctor] PRESET_CHANGED -> Lumiverse preset "${lumName}" -> "${activePreset}".`
    );
    return;
  }
  await syncActiveLumiversePreset(undefined, userId);
});

spindle.on('SETTINGS_UPDATED', async (payload, userId) => {
  spindle.log.info('[SchemaDoctor] Raw SETTINGS_UPDATED payload:', JSON.stringify(payload));
  await syncActiveLumiversePreset(undefined, userId);
});

spindle.on('CONNECTION_PROFILE_LOADED', async (payload, userId) => {
  spindle.log.info(
    '[SchemaDoctor] Raw CONNECTION_PROFILE_LOADED payload:',
    JSON.stringify(payload)
  );
  await syncActiveLumiversePreset(undefined, userId);
});

spindle.on('GENERATION_ENDED', async (payload) => {
  if (payload.error || !payload.messageId || !payload.content) return;
  await handleMessage(payload.chatId, {
    id: payload.messageId,
    role: 'assistant',
    is_user: false,
    content: payload.content,
  });
});

spindle.on('MESSAGE_EDITED', async (payload) => {
  await handleMessage(payload.chatId, payload.message);
});

spindle.log.info(
  '[SchemaDoctor] Backend initialized (PRESET_CHANGED, SETTINGS_UPDATED, GENERATION_ENDED, MESSAGE_EDITED).'
);
