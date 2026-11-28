export function validateSoul(content: string): number {
  const characters = Array.from(content).length;
  if (!content.trim()) throw new Error("soul.md must contain nonempty Markdown.");
  return characters;
}
