export const DEFAULT_TERMINAL_ACCENT = "#169CAC";

export function terminalAccent(value: unknown = DEFAULT_TERMINAL_ACCENT): string {
  if (typeof value !== "string" || !/^#[0-9a-fA-F]{6}$/.test(value)) {
    throw new Error('Config terminal.accent must be a six-digit hex color, for example "#00FFFF".');
  }
  return value;
}

/** SGR parameters shared by accent text and the status-bar background. */
export function accentCodes(value: string = DEFAULT_TERMINAL_ACCENT) {
  const hex = terminalAccent(value).slice(1);
  const rgb = [0, 2, 4].map(offset => Number.parseInt(hex.slice(offset, offset + 2), 16)).join(";");
  return { foreground: `1;38;2;${rgb}`, background: `48;2;${rgb};30` };
}
