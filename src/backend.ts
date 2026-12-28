import { repairMarkup } from './fixer';
import { learnSchemas, type SchemaRegistry } from './schema-store';
import type { SpindleMessage } from './types';

const EXTENSION_ID = 'schema_doctor';
const STORAGE_KEY = 'schema_doctor_state.json';

type CharacterSchemasMap = Record<string, Record<string, SchemaRegistry>>;

interface PersistedState {
  schemas: SchemaRegistry;
  characterSchemas: CharacterSchemasMap;
}

let schemas: SchemaRegistry = {};
let characterSchemas: CharacterSchemasMap = {};

async function loadState(): Promise<void> {
  if (!spindle.storage) return;
  try {
    const saved = await spindle.storage.getJson<PersistedState>(STORAGE_KEY, {
      fallback: { schemas: {}, characterSchemas: {} },
    });
    if (saved && typeof saved === 'object') {
      schemas = saved.schemas && typeof saved.schemas === 'object' ? saved.schemas : {};
      characterSchemas =
        saved.characterSchemas && typeof saved.characterSchemas === 'object'
          ? saved.characterSchemas
          : {};
    }
  } catch (err) {
    spindle.log.error('[SchemaDoctor] Failed to load persisted schemas:', err);
  }
}

async function saveState(): Promise<void> {
  if (!spindle.storage) return;
  try {
    await spindle.storage.setJson(STORAGE_KEY, { schemas, characterSchemas });
  } catch (err) {
    spindle.log.error('[SchemaDoctor] Failed to persist schemas:', err);
  }
}

function sendSchemasToFrontend(userId?: string): void {
  if (!spindle.sendToFrontend) return;
  spindle.sendToFrontend(
    {
      type: 'schemas_updated',
      schemas,
      characterSchemas,
    },
    userId
  );
}

function isUserMessage(message: SpindleMessage): boolean {
  if (typeof message.is_user === 'boolean') return message.is_user;
  return message.role === 'user';
}

function alreadyProcessed(message: SpindleMessage, content: string): boolean {
  const own = message.metadata?.[EXTENSION_ID] as { contentHash?: string } | undefined;
  return own?.contentHash === content;
}

async function handleMessage(chatId: string, message: SpindleMessage): Promise<void> {
  if (!message?.id || !message.content) return;
  if (isUserMessage(message)) return;
  if (alreadyProcessed(message, message.content)) return;

  const result = repairMarkup(message.content, schemas);
  // Learn any new schemas or optional subtags from the repaired message
  const learnedGlobal = learnSchemas(result.fixed, schemas);

  // Also record under the chat bucket so it shows up automatically in the Characters tab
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

  if (!result.changed) return;

  try {
    await spindle.chat.updateMessage(chatId, message.id, {
      content: result.fixed,
      ownMetadata: {
        fixed: true,
        fixCount: result.fixes.length,
        fixes: result.fixes,
        contentHash: result.fixed,
      },
    });
    spindle.log.info(
      `[SchemaDoctor] Repaired ${result.fixes.length} issue(s) in message ${message.id} (chat ${chatId}).`
    );
  } catch (err) {
    spindle.log.error(`[SchemaDoctor] Failed to update message ${message.id}:`, err);
  }
}

void loadState();

if (spindle.onFrontendMessage) {
  spindle.onFrontendMessage(async (raw, userId) => {
    const msg = raw as Record<string, unknown> | null;
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'get_schemas') {
      sendSchemasToFrontend(userId);
      return;
    }

    if (
      msg.type === 'save_character_schema' &&
      typeof msg.character === 'string' &&
      typeof msg.preset === 'string' &&
      msg.schema &&
      typeof msg.schema === 'object'
    ) {
      if (!characterSchemas[msg.character]) {
        characterSchemas[msg.character] = {};
      }
      characterSchemas[msg.character][msg.preset] = msg.schema as SchemaRegistry;
      await saveState();
      sendSchemasToFrontend(userId);
      return;
    }

    if (
      msg.type === 'delete_character_schema' &&
      typeof msg.character === 'string' &&
      typeof msg.preset === 'string'
    ) {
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

spindle.log.info('[SchemaDoctor] Backend initialized and listening for GENERATION_ENDED and MESSAGE_EDITED.');
