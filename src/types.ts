export interface SpindleMessage {
  id: string;
  role?: 'user' | 'assistant' | 'system' | string;
  is_user?: boolean;
  content: string;
  metadata?: Record<string, unknown>;
}

export interface SpindleMessageSentPayload {
  chatId: string;
  message: SpindleMessage;
}

export interface SpindleMessageEditedPayload {
  chatId: string;
  message: SpindleMessage;
}

export interface SpindleGenerationEndedPayload {
  generationId: string;
  chatId: string;
  messageId?: string;
  content?: string;
  error?: string;
}

export interface SpindlePresetChangedPayload {
  presetId?: string;
  preset?: string;
  presetName?: string;
  name?: string;
  id?: string;
}

export interface SpindlePresetsAPI {
  get?(presetId: string): Promise<{ id?: string; name?: string } | null>;
}

export interface SpindleUpdateMessageInput {
  content?: string;
  metadata?: Record<string, unknown>;
  ownMetadata?: Record<string, unknown> | null;
}

export interface SpindleStorageAPI {
  getJson<T>(key: string, options?: { fallback?: T }): Promise<T>;
  setJson(key: string, value: unknown): Promise<void>;
}

export interface SpindleAPI {
  on(event: 'GENERATION_ENDED', handler: (payload: SpindleGenerationEndedPayload) => void | Promise<void>): () => void;
  on(event: 'MESSAGE_SENT', handler: (payload: SpindleMessageSentPayload) => void | Promise<void>): () => void;
  on(event: 'MESSAGE_EDITED', handler: (payload: SpindleMessageEditedPayload) => void | Promise<void>): () => void;
  on(event: 'PRESET_CHANGED', handler: (payload: SpindlePresetChangedPayload) => void | Promise<void>): () => void;
  on(event: string, handler: (payload: unknown) => void | Promise<void>): () => void;
  chat: {
    getMessages(chatId: string, options?: { limit?: number }): Promise<SpindleMessage[]>;
    updateMessage(chatId: string, messageId: string, updates: SpindleUpdateMessageInput): Promise<void>;
  };
  storage?: SpindleStorageAPI;
  presets?: SpindlePresetsAPI;
  sendToFrontend?: (payload: unknown, userId?: string) => void;
  onFrontendMessage?: (handler: (payload: unknown, userId?: string) => void | Promise<void>) => () => void;
  log: {
    info(message: string, ...args: unknown[]): void;
    warn(message: string, ...args: unknown[]): void;
    error(message: string, ...args: unknown[]): void;
  };
}

export interface SpindleDrawerTabHandle {
  root: HTMLElement;
  setBadge(text: string | null): void;
  activate(): void;
  onActivate(handler: () => void): () => void;
}

export interface SpindleFrontendContext {
  dom: {
    addStyle(css: string): () => void;
    cleanup(): void;
  };
  sendToBackend?: (payload: unknown) => void;
  onBackendMessage?: (handler: (payload: unknown) => void) => () => void;
  ui: {
    registerDrawerTab(options: {
      id: string;
      title: string;
      shortName?: string;
      description?: string;
      keywords?: string[];
      iconSvg?: string;
    }): SpindleDrawerTabHandle;
  };
}

declare global {
  const spindle: SpindleAPI;
}
