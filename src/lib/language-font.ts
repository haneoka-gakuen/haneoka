/** Canvas text needs the same language-specific stack that CSS applies to [lang]. */
export function languageFontFamily(language: string): string {
  const styles = getComputedStyle(document.documentElement);
  const tag = language.toLowerCase();
  const key = tag.startsWith("zh") ? (/hant|tw|hk|mo/.test(tag) ? "zh-TW" : "zh-CN") : tag.split("-")[0];
  const family = styles.getPropertyValue(`--app-font-${key}`).trim();
  if (family) return family;
  if (language === document.documentElement.lang) return styles.getPropertyValue("--app-font").trim() || "sans-serif";
  const script = ({ "zh-CN": "SC", "zh-TW": "TC", ko: "KR" } as Record<string, string>)[key!] ?? "JP";
  return `"Roboto Variable", "Noto Sans ${script} Variable", sans-serif`;
}
