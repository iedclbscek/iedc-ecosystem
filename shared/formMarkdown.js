const HEADING = /^(#{1,6})[ \t]+(.+)$/;
const LIST_ITEM = /^(?:[-+*]|(\d{1,9})\.)[ \t]+(.+)$/;
const INLINE = /(`[^`\n]+`)|(!?)\[([^\]\n]+)\]\(([^()\n]*(?:\([^()\n]*\)[^()\n]*)*)\)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)/g;

function safeLink(destination) {
  if (/[\s\\]/u.test(destination)) return null;
  if (Array.from(destination).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return null;
  if (!/^(?:https?:\/\/|mailto:)/i.test(destination)) return null;
  try {
    const url = new URL(destination);
    if (url.username || url.password) return null;
    if (url.protocol === 'mailto:' ? !url.pathname : !url.hostname) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function parseFormMarkdownInline(text) {
  const runs = [];
  let cursor = 0;
  for (const match of text.matchAll(INLINE)) {
    const [source, code, image, label, destination, bold, italic] = match;
    if (match.index > cursor) runs.push(text.slice(cursor, match.index));
    if (code) {
      runs.push({ type: 'code', text: code.slice(1, -1) });
    } else if (label) {
      const href = image ? null : safeLink(destination);
      runs.push(href ? { type: 'link', text: label, href } : source);
    } else if (bold) {
      runs.push({ type: 'strong', text: bold.slice(2, -2) });
    } else if (italic) {
      runs.push({ type: 'em', text: italic.slice(1, -1) });
    }
    cursor = match.index + source.length;
  }
  if (cursor < text.length) runs.push(text.slice(cursor));
  return runs;
}

export function parseFormMarkdown(text) {
  if (typeof text !== 'string') return [];

  const blocks = [];
  let active;
  for (const rawLine of text.split(/\r\n?|\n/)) {
    const line = rawLine.trim();
    if (!line) {
      active = undefined;
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] });
      active = undefined;
      continue;
    }

    const item = LIST_ITEM.exec(line);
    if (item) {
      const type = item[1] === undefined ? 'ul' : 'ol';
      if (active?.type !== type) {
        active = { type, items: [] };
        if (type === 'ol') active.start = Number(item[1]);
        blocks.push(active);
      }
      active.items.push(item[2]);
      continue;
    }

    if (active?.type !== 'paragraph') {
      active = { type: 'paragraph', text: line };
      blocks.push(active);
    } else {
      active.text += '\n' + line;
    }
  }
  return blocks;
}
