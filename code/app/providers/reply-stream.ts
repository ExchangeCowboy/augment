/** Decode only a leading reply action's message string. Never display tool JSON.
 * Partial text is a preview; the complete action still needs normal validation.
 */
export function replyPreview(raw: string): string {
  const match = /^\s*\{\s*(?:"action"\s*:\s*\{\s*)?"kind"\s*:\s*"reply"\s*,\s*"message"\s*:\s*"/.exec(raw);
  if (!match) return "";
  let encoded = "";
  for (let i = match[0].length; i < raw.length; i++) {
    const char = raw[i];
    if (char === '"') break;
    if (char === "\\") {
      if (i + 1 >= raw.length) break;
      if (raw[i + 1] === "u") {
        if (i + 5 >= raw.length) break;
        encoded += raw.slice(i, i + 6); i += 5;
      } else { encoded += raw.slice(i, i + 2); i++; }
    } else encoded += char;
  }
  try {
    const text: string = JSON.parse('"' + encoded + '"');
    return text.replace(/[\uD800-\uDBFF]$/, "");
  } catch { return ""; }
}
