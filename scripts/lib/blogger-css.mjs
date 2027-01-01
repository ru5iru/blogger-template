// Build-time CSS reduction for the compiled Tailwind baseline (design.css).
// Rules are removed only when *every* selector names a class that never occurs
// as a token in the scanned corpus (theme XML, post/Page bodies, drafts, editor
// starters and scripts). Element, attribute, pseudo and id selectors are never
// purged, and maintained platform rules (styles.css) are not passed through here.
import { transform } from 'esbuild';

const unescape = name => name.replace(/\\([0-9a-fA-F]{1,6}\s?|.)/g, (_, escaped) => /^[0-9a-fA-F]/.test(escaped) && escaped.trim().length > 1 ? String.fromCodePoint(parseInt(escaped, 16)) : escaped.trim() || escaped);

// Split a stylesheet into top-level blocks, keeping nested at-rule bodies intact.
function blocks(css) {
  const result = [];
  let depth = 0, start = 0, quote = '';
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
    if (c === '\\') { i++; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '/' && css[i + 1] === '*') { const end = css.indexOf('*/', i + 2); i = end < 0 ? css.length : end + 1; }
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) { result.push(css.slice(start, i + 1).trim()); start = i + 1; }
    else if (c === ';' && depth === 0) { result.push(css.slice(start, i + 1).trim()); start = i + 1; }
  }
  const rest = css.slice(start).trim();
  if (rest) result.push(rest);
  return result.filter(Boolean);
}

function splitSelectors(selector) {
  const parts = [];
  let depth = 0, current = '';
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i];
    if (c === '\\') { current += c + (selector[++i] ?? ''); continue; }
    if (c === '(' || c === '[') depth++;
    if (c === ')' || c === ']') depth--;
    if (c === ',' && depth === 0) { parts.push(current); current = ''; } else current += c;
  }
  parts.push(current);
  return parts.map(part => part.trim()).filter(Boolean);
}

export function classNames(selector) {
  // Ignore classes inside :not()/:where() arguments; they do not have to exist.
  const scoped = selector.replace(/:(?:not|where)\((?:[^()\\]|\\.|\([^()]*\))*\)/g, '');
  return [...scoped.matchAll(/\.((?:\\.|[\w-])+)/g)].map(match => unescape(match[1]));
}

export function corpusTokens(texts) {
  const tokens = new Set();
  for (const text of texts) for (const token of String(text).split(/[\s"'`<>=,;{}()]+|&quot;|&#39;|&apos;/)) if (token) tokens.add(token);
  return tokens;
}

export function purgeCss(css, tokens) {
  const removed = [];
  // Comments may contain URLs such as "bugzilla.mozilla.org" that look like classes.
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const visit = source => blocks(source).map(block => {
    if (!block.endsWith('}')) return block;
    const open = block.indexOf('{');
    const prelude = block.slice(0, open).trim();
    const body = block.slice(open + 1, -1);
    if (prelude.startsWith('@')) {
      if (/^@(?:media|supports|layer)\b/.test(prelude)) {
        const inner = visit(body);
        return inner.trim() ? prelude + '{' + inner + '}' : '';
      }
      return block; // @keyframes, @font-face, @property and others are retained.
    }
    const kept = splitSelectors(prelude).filter(selector => classNames(selector).every(name => tokens.has(name)));
    if (!kept.length) { removed.push(prelude); return ''; }
    return kept.join(',') + '{' + body + '}';
  }).filter(Boolean).join('\n');
  return { css: visit(css), removed };
}

export async function minifyCss(css) {
  return (await transform(css, { loader: 'css', minify: true, legalComments: 'none' })).code.trim();
}

export async function minifyScript(js) {
  return (await transform(js, { loader: 'js', minify: true, target: 'es2019', legalComments: 'none' })).code.trim();
}
