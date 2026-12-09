/** Skip inline JSON bodies before parsing visible text. Keep the script boundaries intact. */
const SCRIPT_START = /<!--|<script\b[^>]*>/giu;
const SCRIPT_END = /<\/script\s*>/giu;
const JSON_TYPE = /\stype\s*=\s*(?:"application\/json"|'application\/json'|application\/json(?=[\s>]))/iu;

export function withoutInlineJson(html: string): string {
  const parts = [];
  let copied = 0;
  SCRIPT_START.lastIndex = 0;
  for (let match; (match = SCRIPT_START.exec(html));) {
    if (match[0] === "<!--") {
      const end = html.indexOf("-->", SCRIPT_START.lastIndex);
      if (end < 0) break;
      SCRIPT_START.lastIndex = end + 3;
      continue;
    }
    const headerEnd = SCRIPT_START.lastIndex;
    SCRIPT_END.lastIndex = headerEnd;
    const end = SCRIPT_END.exec(html);
    if (!end) break;
    SCRIPT_START.lastIndex = SCRIPT_END.lastIndex;
    if (!JSON_TYPE.test(match[0])) continue;
    const tag = match[0].replace(/ data-src="\/entity-data\/v1\/[a-f0-9]{64}\.json"(?=>$)/u, "");
    parts.push(html.slice(copied, match.index), tag, end[0]);
    copied = SCRIPT_END.lastIndex;
  }
  return copied ? parts.join("") + html.slice(copied) : html;
}
