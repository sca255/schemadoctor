import { repairMarkup } from './fixer';
import { learnSchemas, type SchemaRegistry } from './schema-store';
import type { SpindleMessage } from './types';

const EXTENSION_ID = 'schema_doctor';
const schemas: SchemaRegistry = {};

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
  const learned = learnSchemas(result.fixed, schemas);
  if (learned) {
    spindle.log.info('[SchemaDoctor] Updated learned schema registry.');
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
