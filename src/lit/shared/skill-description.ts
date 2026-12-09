// L3 — GEB
// Input: Authored skill levels and the selected display language.
// Output: Skill text with game line breaks and emphasis on values that vary by level.
// Pos: [Map](../L2-2.md); shared by cards, skills, planning and growth comparisons.
// Effects/Dependencies: Pure Lit templates, no HTML from game data is interpreted.
import { html, nothing } from "lit";
import { localizedSkillLevel, type SkillDescriptionLevel } from "../../lib/skill-description";

// Keep template indentation out of the authored text, including around numbers and units.
// prettier-ignore
const lines = (text: string) => text.split(/\r?\n/u).map((line, index) => index ? html`<br />${line}` : line);

export function skillDescription(
  levels: readonly SkillDescriptionLevel[],
  level: number | null,
  locale: string,
  fallback: unknown = nothing,
) {
  const row = levels.find((entry) => Number(entry.level) === level);
  if (!row) return fallback;
  const { description, language, ranges } = localizedSkillLevel(row, locale);
  if (!description) return fallback;
  const parts = [];
  let offset = 0;
  for (let i = 0; i < ranges.length; i += 2) {
    const start = ranges[i],
      end = ranges[i + 1];
    // prettier-ignore
    parts.push(lines(description.slice(offset, start)), html`<strong>${lines(description.slice(start, end))}</strong>`);
    offset = end;
  }
  return html`
    <span class="skill-description" lang=${language}>${parts}${lines(description.slice(offset))}</span>
  `;
}
