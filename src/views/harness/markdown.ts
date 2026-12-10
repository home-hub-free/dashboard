/**
 * The model's Markdown, as HTML. Everything is escaped first and only then marked up, so nothing the model (or a
 * file it quotes) writes can become live markup. Covers what Gemma writes in practice: paragraphs, headings, bold,
 * italics, inline code, fenced code, lists, links, quotes, rules and simple tables.
 */

export const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function inline(text: string): string {
  const codes: string[] = [];
  // Inline code is lifted out first so its content is never read as bold, italics or a link.
  let html = esc(text).replace(/`([^`\n]+)`/g, (_m, code) => `\u0000${codes.push(`<code>${code}</code>`) - 1}\u0000`);
  html = html
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])\*([^*\s][^*\n]*)\*(?=[\s).,;:!?]|$)/g, "$1<em>$2</em>")
    .replace(/(^|[\s(])_([^_\s][^_\n]*)_(?=[\s).,;:!?]|$)/g, "$1<em>$2</em>")
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  return html.replace(/\u0000(\d+)\u0000/g, (_m, index) => codes[Number(index)]);
}

const isRow = (line: string) => /^\s*\|.*\|\s*$/.test(line);
const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());

/** One block of the text as HTML, and the line after it. */
type Block = { html: string; next: number };
type BlockReader = (lines: string[], index: number) => Block | null;

const fencedCode: BlockReader = (lines, start) => {
  const fence = lines[start].match(/^\s*```\s*([\w+-]*)\s*$/);
  if (!fence) return null;
  const body: string[] = [];
  let index = start + 1;
  // An unclosed fence (the answer is still being written) runs to the end.
  for (; index < lines.length && !/^\s*```\s*$/.test(lines[index]); index++) body.push(lines[index]);
  return { html: `<pre class="hx-code"${fence[1] ? ` data-lang="${esc(fence[1])}"` : ""}><code>${esc(body.join("\n"))}</code></pre>`, next: index + 1 };
};

const heading: BlockReader = (lines, start) => {
  const match = lines[start].match(/^(#{1,4})\s+(.*)$/);
  if (!match) return null;
  return { html: `<h${match[1].length + 2}>${inline(match[2])}</h${match[1].length + 2}>`, next: start + 1 };
};

const rule: BlockReader = (lines, start) =>
  /^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(lines[start]) ? { html: "<hr>", next: start + 1 } : null;

const quote: BlockReader = (lines, start) => {
  if (!/^\s*>\s?/.test(lines[start])) return null;
  const quoted: string[] = [];
  let index = start;
  for (; index < lines.length && /^\s*>\s?/.test(lines[index]); index++) quoted.push(lines[index].replace(/^\s*>\s?/, ""));
  return { html: `<blockquote>${quoted.map(inline).join("<br>")}</blockquote>`, next: index };
};

const table: BlockReader = (lines, start) => {
  const divider = lines[start + 1];
  if (!(isRow(lines[start]) && start + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(divider) && divider.includes("-"))) return null;
  const head = cells(lines[start]);
  const rows: string[][] = [];
  let index = start + 2;
  for (; index < lines.length && isRow(lines[index]); index++) rows.push(cells(lines[index]));
  return {
    html: `<div class="hx-table"><table><thead><tr>${head.map((cell) => `<th>${inline(cell)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`,
    next: index,
  };
};

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

const list: BlockReader = (lines, start) => {
  const first = lines[start].match(LIST_ITEM);
  if (!first) return null;
  const ordered = /\d/.test(first[2]);
  const items: string[] = [];
  let index = start;
  for (; index < lines.length; index++) {
    const match = lines[index].match(LIST_ITEM);
    if (match) items.push(inline(match[3]));
    else if (lines[index].trim() && /^\s{2,}/.test(lines[index]) && items.length) items[items.length - 1] += `<br>${inline(lines[index].trim())}`;
    else break;
  }
  return { html: `<${ordered ? "ol" : "ul"}>${items.map((item) => `<li>${item}</li>`).join("")}</${ordered ? "ol" : "ul"}>`, next: index };
};

/** Tried in this order on each line; a line none of them takes is a line of a paragraph. */
const BLOCKS: BlockReader[] = [fencedCode, heading, rule, quote, table, list];

function blockAt(lines: string[], index: number): Block | null {
  for (const read of BLOCKS) {
    const block = read(lines, index);
    if (block) return block;
  }
  return null;
}

export function markdown(src: string): string {
  const lines = src.replace(/\r/g, "").split("\n");
  const out: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push(`<p>${para.map(inline).join("<br>")}</p>`);
    para = [];
  };

  for (let index = 0; index < lines.length;) {
    const block = blockAt(lines, index);
    if (block) {
      flush();
      out.push(block.html);
      index = block.next;
      continue;
    }
    if (lines[index].trim()) para.push(lines[index]);
    else flush();
    index++;
  }
  flush();
  return out.join("");
}
