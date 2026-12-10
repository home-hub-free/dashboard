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

export function markdown(src: string): string {
  const lines = src.replace(/\r/g, "").split("\n");
  const out: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push(`<p>${para.map(inline).join("<br>")}</p>`);
    para = [];
  };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const fence = line.match(/^\s*```\s*([\w+-]*)\s*$/);
    if (fence) {
      flush();
      const body: string[] = [];
      // An unclosed fence (the answer is still being written) runs to the end.
      for (index++; index < lines.length && !/^\s*```\s*$/.test(lines[index]); index++) body.push(lines[index]);
      out.push(`<pre class="hx-code"${fence[1] ? ` data-lang="${esc(fence[1])}"` : ""}><code>${esc(body.join("\n"))}</code></pre>`);
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) { flush(); out.push(`<h${heading[1].length + 2}>${inline(heading[2])}</h${heading[1].length + 2}>`); continue; }
    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) { flush(); out.push("<hr>"); continue; }
    if (/^\s*>\s?/.test(line)) {
      flush();
      const quote: string[] = [];
      for (; index < lines.length && /^\s*>\s?/.test(lines[index]); index++) quote.push(lines[index].replace(/^\s*>\s?/, ""));
      index--;
      out.push(`<blockquote>${quote.map(inline).join("<br>")}</blockquote>`);
      continue;
    }
    if (isRow(line) && index + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[index + 1]) && lines[index + 1].includes("-")) {
      flush();
      const head = cells(line);
      const rows: string[][] = [];
      for (index += 2; index < lines.length && isRow(lines[index]); index++) rows.push(cells(lines[index]));
      index--;
      out.push(`<div class="hx-table"><table><thead><tr>${head.map((cell) => `<th>${inline(cell)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    const li = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (li) {
      flush();
      const ordered = /\d/.test(li[2]);
      const items: string[] = [];
      for (; index < lines.length; index++) {
        const match = lines[index].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
        if (match) items.push(inline(match[3]));
        else if (lines[index].trim() && /^\s{2,}/.test(lines[index]) && items.length) items[items.length - 1] += `<br>${inline(lines[index].trim())}`;
        else break;
      }
      index--;
      out.push(`<${ordered ? "ol" : "ul"}>${items.map((item) => `<li>${item}</li>`).join("")}</${ordered ? "ol" : "ul"}>`);
      continue;
    }
    para.push(line);
  }
  flush();
  return out.join("");
}
