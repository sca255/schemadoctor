import { shouldAutoCloseBeforeSibling, type SchemaRegistry } from './schema-store';

/**
 * SchemaDoctor inline XML/HTML repair engine.
 *
 * Repairs common LLM-generated inline markup errors while leaving
 * fenced code blocks (```...```) and inline code (`...`) untouched.
 */

export interface RepairResult {
  fixed: string;
  changed: boolean;
  fixes: string[];
}

const VOID_ELEMENTS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

interface ProtectedSpan {
  placeholder: string;
  original: string;
}

function protectCodeSpans(input: string): { text: string; spans: ProtectedSpan[] } {
  const spans: ProtectedSpan[] = [];
  let idx = 0;

  // Fenced code blocks first, then inline code spans
  const pattern = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g;
  const text = input.replace(pattern, (match) => {
    const placeholder = `\u0000SD_CODE_${idx++}\u0000`;
    spans.push({ placeholder, original: match });
    return placeholder;
  });

  return { text, spans };
}

function restoreCodeSpans(text: string, spans: ProtectedSpan[]): string {
  let result = text;
  for (const { placeholder, original } of spans) {
    result = result.replace(placeholder, original);
  }
  return result;
}

function normalizeAttributes(rawAttrs: string, fixes: string[], tagName: string): string {
  const trimmed = rawAttrs.trim();
  if (!trimmed) return '';

  const attrPattern =
    /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

  const parts: string[] = [];
  let match: RegExpExecArray | null;

  while ((match = attrPattern.exec(trimmed)) !== null) {
    const name = match[1];
    const dqVal = match[2];
    const sqVal = match[3];
    const unquotedVal = match[4];

    if (dqVal !== undefined) {
      parts.push(`${name}="${dqVal}"`);
    } else if (sqVal !== undefined) {
      parts.push(`${name}="${sqVal.replace(/"/g, '&quot;')}"`);
      fixes.push(`Normalized single-quoted attribute "${name}" on <${tagName}>`);
    } else if (unquotedVal !== undefined) {
      parts.push(`${name}="${unquotedVal}"`);
      fixes.push(`Quoted attribute "${name}=${unquotedVal}" on <${tagName}>`);
    } else {
      parts.push(name);
    }
  }

  return parts.length > 0 ? ' ' + parts.join(' ') : '';
}

function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

function findFuzzyMatchIndex(stack: string[], lowerClose: string): number {
  let bestIdx = -1;
  let bestDist = Infinity;

  for (let i = stack.length - 1; i >= 0; i--) {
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

function findFuzzyChildMatch(allowedChildren: string[], lowerTag: string): string | null {
  let best: string | null = null;
  let bestDist = Infinity;

  for (const child of allowedChildren) {
    const candidate = child.toLowerCase();
    const maxLen = Math.max(candidate.length, lowerTag.length);
    const maxAllowed = maxLen <= 4 ? 1 : maxLen <= 8 ? 2 : 3;
    const dist = editDistance(candidate, lowerTag);
    if (dist <= maxAllowed && dist < bestDist) {
      bestDist = dist;
      best = child;
    }
  }

  return best;
}

function fixLabelTyposInText(
  segment: string,
  allowedLabels: string[],
  containerName: string,
  fixes: string[]
): string {
  const lowerMap = new Map(allowedLabels.map((l) => [l.toLowerCase(), l]));
  return segment
    .split('\n')
    .map((line) => {
      const m = /^(\s*)([A-Za-z][A-Za-z0-9_\/ -]{1,32})(\s*:)/.exec(line);
      if (!m) return line;

      const [, indent, rawLabel, colon] = m;
      const lower = rawLabel.toLowerCase();
      if (lowerMap.has(lower)) {
        const canonical = lowerMap.get(lower)!;
        if (canonical !== rawLabel) {
          fixes.push(`Fixed label casing "${rawLabel}" -> "${canonical}" in <${containerName}>`);
          return `${indent}${canonical}${colon}${line.slice(m[0].length)}`;
        }
        return line;
      }

      let best: string | null = null;
      let bestDist = Infinity;
      for (const candidate of allowedLabels) {
        const candLower = candidate.toLowerCase();
        const variants = candLower.includes('/')
          ? [candLower, ...candLower.split('/').map((p) => p.trim()).filter(Boolean)]
          : [candLower];
        for (const variant of variants) {
          const maxLen = Math.max(variant.length, lower.length);
          const maxAllowed =
            maxLen <= 4 ? 1 : maxLen <= 8 ? 2 : Math.max(3, Math.floor(maxLen * 0.45));
          const dist = editDistance(variant, lower);
          if (dist <= maxAllowed && dist < bestDist) {
            bestDist = dist;
            best = candidate;
          }
        }
      }

      if (best) {
        fixes.push(`Fixed label typo "${rawLabel}" -> "${best}" in <${containerName}>`);
        return `${indent}${best}${colon}${line.slice(m[0].length)}`;
      }
      return line;
    })
    .join('\n');
}

/**
 * Repair broken inline XML/HTML schema in a text response.
 */
export function repairMarkup(input: string, schemas?: SchemaRegistry): RepairResult {
  if (!input || !input.includes('<')) {
    return { fixed: input, changed: false, fixes: [] };
  }

  const fixes: string[] = [];
  let { text, spans } = protectCodeSpans(input);

  // Repair opening tags missing closing `">` right before another tag:
  // e.g. <opt tag="lateral" focus="Prop: Bed Sheets<title> -> <opt tag="lateral" focus="Prop: Bed Sheets"><title>
  text = text.replace(
    /(<[a-zA-Z][a-zA-Z0-9_.:-]*\s+(?:[a-zA-Z_:][a-zA-Z0-9_.:-]*="[^"<>]*"\s+)*[a-zA-Z_:][a-zA-Z0-9_.:-]*="[^"<>]*)(?=<[a-zA-Z/])/g,
    (m) => {
      fixes.push('Closed unclosed attribute/tag bracket (missing ">") before next tag');
      return `${m}">`;
    }
  );

  // Repair opening tags missing closing `>` right before quoted body text:
  // e.g. <title"Stay Put"<act> -> <title>"Stay Put"<act> (sibling auto-close adds </title>)
  // e.g. <title"Tell Her", you whisper.<cost> -> <title>"Tell Her", you whisper.<cost>
  text = text.replace(
    /(<[a-zA-Z][a-zA-Z0-9_.:-]*)(?=(?:"[^"<>\r\n]*"|'[^'<>\r\n]*')[^<>\r\n]*<[a-zA-Z/])/g,
    (m) => {
      fixes.push(`Closed opening tag missing ">" in ${m}`);
      return `${m}>`;
    }
  );

  // Apply generic schema-configured wrapRules (preset-agnostic)
  if (schemas) {
    for (const [tag, entry] of Object.entries(schemas)) {
      if (!entry.wrapRules || entry.wrapRules.length === 0) continue;
      for (const rule of entry.wrapRules) {
        try {
          const re = new RegExp(rule.pattern, 'i');
          if (re.test(text)) {
            const next = text.replace(re, rule.replace);
            if (next !== text) {
              text = next;
              fixes.push(rule.description ?? `Applied wrapRule for <${tag}>`);
            }
          }
        } catch {
          // Ignore invalid user regex patterns
        }
      }
    }
  }

  // Match XML/HTML tags (comments, closing tags, opening/self-closing tags)
  const tagRegex =
    /(<!--[\s\S]*?-->)|(<\/\s*([a-zA-Z][a-zA-Z0-9_.:-]*)\s*>)|(<([a-zA-Z][a-zA-Z0-9_.:-]*)((?:\s+[^<>]*)?)(\/?)\s*>)/g;

  const stack: string[] = [];
  const out: string[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tagRegex.exec(text)) !== null) {
    // Emit plain text before this tag (applying container bareTextRules & allowedLabels if configured)
    if (match.index > lastIndex) {
      let segment = text.slice(lastIndex, match.index);
      if (schemas && stack.length > 0) {
        const containerName = stack[stack.length - 1];
        const containerSchema = schemas[containerName.toLowerCase()];
        const rules = containerSchema?.bareTextRules;
        if (rules && rules.length > 0) {
          const trimmed = segment.trim();
          if (trimmed) {
            for (const rule of rules) {
              try {
                if (new RegExp(rule.pattern).test(trimmed)) {
                  const leading = segment.slice(0, segment.indexOf(trimmed));
                  const trailing = segment.slice(segment.indexOf(trimmed) + trimmed.length);
                  segment = `${leading}<${rule.wrapIn}>${trimmed}</${rule.wrapIn}>${trailing}`;
                  fixes.push(
                    `Wrapped bare text "${trimmed}" inside <${containerName}> with <${rule.wrapIn}>`
                  );
                  break;
                }
              } catch {
                // Ignore invalid user regex patterns
              }
            }
          }
        }
        const allowedLabels = containerSchema?.allowedLabels;
        if (allowedLabels && allowedLabels.length > 0) {
          segment = fixLabelTyposInText(segment, allowedLabels, containerName, fixes);
        }
        const lineRules = containerSchema?.lineRules;
        if (lineRules && lineRules.length > 0) {
          segment = segment
            .split('\n')
            .map((line) => {
              let updated = line;
              for (const rule of lineRules) {
                try {
                  const re = new RegExp(rule.pattern);
                  if (re.test(updated)) {
                    const next = updated.replace(re, rule.replace);
                    if (next !== updated) {
                      updated = next;
                      fixes.push(
                        rule.description ??
                          `Applied lineRule in <${containerName}>: /${rule.pattern}/`
                      );
                    }
                  }
                } catch {
                  // Ignore invalid user regex patterns
                }
              }
              return updated;
            })
            .join('\n');
        }
      }
      out.push(segment);
    }
    lastIndex = tagRegex.lastIndex;

    const [full, comment, closingTag, closingName, openingTag, openName, rawAttrs, selfClose] =
      match;

    if (comment) {
      out.push(comment);
      continue;
    }

    if (closingTag && closingName) {
      const lowerClose = closingName.toLowerCase();
      // Find matching opening tag on stack (case-insensitive)
      let matchIdx = -1;
      let isTypo = false;
      for (let i = stack.length - 1; i >= 0; i--) {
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
        // Stray closing tag with no matching opener — drop it
        fixes.push(`Removed stray closing tag </${closingName}>`);
        continue;
      }

      // Close any unclosed inner tags first
      while (stack.length - 1 > matchIdx) {
        const unclosed = stack.pop()!;
        out.push(`</${unclosed}>`);
        fixes.push(`Closed unclosed inner tag <${unclosed}> before </${closingName}>`);
      }

      const expectedName = stack.pop()!;
      if (isTypo) {
        fixes.push(`Fixed typo in closing tag </${closingName}> -> </${expectedName}>`);
      } else if (expectedName !== closingName) {
        fixes.push(`Fixed closing tag casing </${closingName}> -> </${expectedName}>`);
      }
      out.push(`</${expectedName}>`);
      continue;
    }

    if (openingTag && openName) {
      let resolvedOpenName = openName;
      const normalizedAttrs = normalizeAttributes(rawAttrs || '', fixes, openName);
      const isVoid = VOID_ELEMENTS.has(openName.toLowerCase());
      const isSelfClosing = selfClose === '/' || isVoid;

      if (isSelfClosing) {
        const canonical = `<${resolvedOpenName}${normalizedAttrs} />`;
        if (canonical !== openingTag) {
          // Only record formatting change if not already logged by normalizeAttributes
          if (rawAttrs?.includes('/') || /\s{2,}/.test(openingTag)) {
            fixes.push(`Normalized self-closing tag <${resolvedOpenName} />`);
          }
        }
        out.push(canonical);
      } else {
        if (schemas && stack.length >= 2) {
          // 1) Direct sibling leaf auto-close (e.g. <role>wife<mood>...)
          while (
            stack.length >= 2 &&
            shouldAutoCloseBeforeSibling(
              stack[stack.length - 2],
              stack[stack.length - 1],
              resolvedOpenName,
              schemas
            )
          ) {
            const leaf = stack.pop()!;
            out.push(`</${leaf}>`);
            fixes.push(`Auto-closed leaf tag <${leaf}> before sibling <${resolvedOpenName}>`);
          }

          // 2) Ancestor container auto-close (e.g. <sc-cast><sc-char>...<doing>text<sc-char>...)
          const openKey = resolvedOpenName.toLowerCase();
          const currentTopSchema = schemas[stack[stack.length - 1].toLowerCase()];
          const allowedInTop = currentTopSchema?.children.includes(openKey) ?? false;

          if (!allowedInTop) {
            let ancestorIdx = -1;
            for (let i = stack.length - 2; i >= 0; i--) {
              const ancSchema = schemas[stack[i].toLowerCase()];
              if (ancSchema?.children.includes(openKey)) {
                ancestorIdx = i;
                break;
              }
            }
            if (ancestorIdx !== -1) {
              while (stack.length - 1 > ancestorIdx) {
                const unclosed = stack.pop()!;
                out.push(`</${unclosed}>`);
                fixes.push(`Auto-closed <${unclosed}> before <${resolvedOpenName}>`);
              }
            }
          }
        }

        // 3) Opening-tag typo repair against current parent container's schema
        if (schemas && stack.length >= 1) {
          const parentSchema = schemas[stack[stack.length - 1].toLowerCase()];
          if (parentSchema && parentSchema.children.length > 0) {
            const openKey = resolvedOpenName.toLowerCase();
            if (!parentSchema.children.includes(openKey)) {
              const matchChild = findFuzzyChildMatch(parentSchema.children, openKey);
              if (matchChild) {
                fixes.push(
                  `Fixed typo in opening tag <${resolvedOpenName}> -> <${matchChild}>`
                );
                resolvedOpenName = matchChild;
              }
            }
          }
        }

        stack.push(resolvedOpenName);
        out.push(`<${resolvedOpenName}${normalizedAttrs}>`);
      }
    }
  }

  // Emit remaining trailing text
  if (lastIndex < text.length) {
    out.push(text.slice(lastIndex));
  }

  // Close any tags left open at end of response
  while (stack.length > 0) {
    const unclosed = stack.pop()!;
    out.push(`</${unclosed}>`);
    fixes.push(`Closed unclosed tag <${unclosed}> at end of response`);
  }

  const fixed = restoreCodeSpans(out.join(''), spans);
  const changed = fixed !== input;

  return { fixed, changed, fixes };
}
