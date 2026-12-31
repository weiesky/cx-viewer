import { marked, Marked } from 'marked';
import DOMPurify from 'dompurify';
import { escapeHtml } from './helpers';
import { setupMermaidAutoRender } from '../hooks/useMermaidRender';
import { measureParse } from './markdownProfiler';
import { renderMdLink, renderMdImage } from './markdownLinkRenderer';
import { renderMdCodespan } from './markdownCodeSpanRenderer';

setupMermaidAutoRender();

marked.use({ renderer: { link: renderMdLink, image: renderMdImage, codespan: renderMdCodespan } });

// Prompts can contain pasted HTML or come from IM. Keep tags visible and
// make remote images opt-in links instead of loading them on history replay.
const promptMarkdown = new Marked({ renderer: {
  link: renderMdLink,
  codespan: renderMdCodespan,
  html: ({ text }) => escapeHtml(text),
  image(token) {
    const preview = renderMdImage.call(this, token);
    if (preview) return preview;
    const link = token.text.trim() ? token : { ...token, tokens: [{ type: 'text', text: token.href }] };
    return renderMdLink.call(this, link) || escapeHtml(token.raw);
  },
} });

const _mdCache = new Map();
const _chatImageCache = new Map();
const _memoryMdCache = new Map();
const _MD_CACHE_MAX = 1024;
const _MEMORY_MD_CACHE_MAX = 16;
const MEMORY_HTML_TAGS = [
  'a', 'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'strong', 'em', 'del',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'details', 'summary', 'div', 'span',
];
const MEMORY_HTML_ATTRS = ['href', 'title', 'id', 'class', 'open', 'colspan', 'rowspan'];
const MEMORY_RELATIVE_URI = /^(?:#|(?!\/)(?![a-z][a-z0-9+.-]*:)[^\\\u0000-\u001f]*)$/i;

function parseMarkdown(parser, text, chatImages) {
  try {
    return measureParse(() => DOMPurify.sanitize(parser.parse(text, { breaks: true, chatImages }), { ADD_ATTR: ['target'] }));
  } catch {
    return escapeHtml(text);
  }
}

export function renderMarkdown(text, chatImages = false, userPrompt = false) {
  if (!text) return '';
  if (userPrompt) {
    const html = parseMarkdown(promptMarkdown, text, chatImages);
    return html.trim() ? html : escapeHtml(text);
  }
  const cache = chatImages && text.includes('![') ? _chatImageCache : _mdCache;
  const hit = cache.get(text);
  if (hit !== undefined) return hit;

  const html = parseMarkdown(marked, text, chatImages);
  if (cache.size >= (cache === _chatImageCache ? 64 : _MD_CACHE_MAX)) {
    // evict oldest (Map preserves insertion order)
    cache.delete(cache.keys().next().value);
  }
  cache.set(text, html);
  return html;
}

// Local memories may contain evidence copied from earlier work. Render them
// without network-capable media tags so merely opening the viewer cannot load a
// tracking image or leak that the memory was viewed. Link navigation is further
// restricted by memoryLinkParser at the interaction layer.
export function renderMemoryMarkdown(text) {
  if (!text) return '';
  const hit = _memoryMdCache.get(text);
  if (hit !== undefined) return hit;

  let html;
  try {
    html = measureParse(() => DOMPurify.sanitize(marked.parse(text, { breaks: true }), {
      USE_PROFILES: { html: true },
      ALLOWED_TAGS: MEMORY_HTML_TAGS,
      ALLOWED_ATTR: MEMORY_HTML_ATTRS,
      ALLOWED_URI_REGEXP: MEMORY_RELATIVE_URI,
      FORBID_ATTR: ['style', 'src', 'srcset', 'poster', 'ping', 'action', 'formaction', 'xlink:href'],
      ALLOW_DATA_ATTR: false,
    }));
  } catch {
    html = escapeHtml(text);
  }
  if (_memoryMdCache.size >= _MEMORY_MD_CACHE_MAX) {
    _memoryMdCache.delete(_memoryMdCache.keys().next().value);
  }
  _memoryMdCache.set(text, html);
  return html;
}
