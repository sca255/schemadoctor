/**
 * Lightweight self-learning schema registry for inline XML/HTML blocks.
 *
 * Tracks parent -> child tag relationships seen in valid messages so that
 * leaf fields (tags that only contain text, never child tags) can be
 * auto-closed if an LLM accidentally nests sibling fields inside them.
 */

export interface BareTextRule {
  /** Regex pattern matching stray bare text directly inside this container tag (e.g. "^[1-3]$"). */
  pattern: string;
  /** Tag name to wrap the matched bare text in (e.g. "heat"). */
  wrapIn: string;
}

export interface LineRule {
  /** Regex pattern applied to each line directly inside this container tag. */
  pattern: string;
  /** Replacement string for matches. */
  replace: string;
  /** Optional human-readable description shown in repair logs. */
  description?: string;
}

export interface WrapRule {
  /** Regex pattern matching a multi-tag region missing its wrapper inside this schema. */
  pattern: string;
  /** Replacement string (e.g. "$1<user>$2</user>"). */
  replace: string;
  /** Optional human-readable description shown in repair logs. */
  description?: string;
}

export interface TagSchema {
  /** Direct child tag names observed inside this tag (lowercased). */
  children: string[];
  /** Whether this tag has ever been observed containing only text (no child tags). */
  seenAsLeaf: boolean;
  /** Optional rules to wrap stray bare text inside this container tag. */
  bareTextRules?: BareTextRule[];
  /**
   * Optional expected `Label:` line prefixes directly inside this tag.
   * Typo'd labels are fuzzy-corrected only inside this tag; normal prose is never touched.
   */
  allowedLabels?: string[];
  /** Optional regex replacement rules applied per line directly inside this tag. */
  lineRules?: LineRule[];
  /** Optional multi-line/multi-tag regex rules for wrapping missing container tags. */
  wrapRules?: WrapRule[];
}

export type SchemaRegistry = Record<string, TagSchema>;

const TAG_REGEX =
  /(<!--[\s\S]*?-->)|(<\/\s*([a-zA-Z][a-zA-Z0-9_.:-]*)\s*>)|(<([a-zA-Z][a-zA-Z0-9_.:-]*)((?:\s+[^<>]*)?)(\/?)\s*>)/g;

function ensureEntry(registry: SchemaRegistry, tag: string): TagSchema {
  const key = tag.toLowerCase();
  if (!registry[key]) {
    registry[key] = { children: [], seenAsLeaf: false };
  }
  return registry[key];
}

/**
 * Learn parent-child relationships from a repaired markup string.
 * Returns true if the registry was updated with any new tag or subtag.
 */
export function learnSchemas(input: string, registry: SchemaRegistry): boolean {
  if (!input || !input.includes('<')) return false;

  let updated = false;
  const stack: Array<{ name: string; hasChildTag: boolean }> = [];
  let match: RegExpExecArray | null;
  TAG_REGEX.lastIndex = 0;

  while ((match = TAG_REGEX.exec(input)) !== null) {
    const [, comment, closingTag, closingName, openingTag, openName, , selfClose] = match;
    if (comment) continue;

    if (closingTag && closingName) {
      const lowerClose = closingName.toLowerCase();
      const idx = stack.map((s) => s.name.toLowerCase()).lastIndexOf(lowerClose);
      if (idx === -1) continue;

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

      if (selfClose !== '/') {
        stack.push({ name: openName, hasChildTag: false });
      }
    }
  }

  return updated;
}

/**
 * Determine whether `openTag` should be auto-closed before opening `nextTag`
 * given the enclosing `parentTag` and the learned schema registry.
 */
export function shouldAutoCloseBeforeSibling(
  parentTag: string | undefined,
  openTag: string,
  nextTag: string,
  registry: SchemaRegistry
): boolean {
  if (!parentTag) return false;
  const parentSchema = registry[parentTag.toLowerCase()];
  if (!parentSchema) return false;

  const openKey = openTag.toLowerCase();
  const nextKey = nextTag.toLowerCase();
  const openSchema = registry[openKey];

  // Only auto-close if the open tag is known to be a leaf field
  // (seen as leaf and never known to contain nextTag as a valid child)
  // AND nextTag is a known sibling child of parentTag.
  const isKnownLeaf = openSchema?.seenAsLeaf && !openSchema.children.includes(nextKey);
  const nextIsSibling = parentSchema.children.includes(nextKey);

  return Boolean(isKnownLeaf && nextIsSibling);
}
