// Language of user-facing messages: $P2_LANG (set by the app), else the system locale.
// Spanish when nothing says otherwise.
function pick(): "es" | "en" {
  const v = (process.env.P2_LANG || process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || "").toLowerCase();
  if (!v || v.startsWith("es") || v === "c" || v === "posix") return "es";
  return "en";
}

export const LANG = pick();

/** Picks the message for the current language. */
export const L = (es: string, en: string) => (LANG === "en" ? en : es);
