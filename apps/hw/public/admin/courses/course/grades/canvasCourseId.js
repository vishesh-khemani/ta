// Accepts a bare Canvas course id or any Canvas course URL (…/courses/12345/…).
// Returns the id, null for blank input, or undefined when it isn't either.
export function parseCanvasCourseId(text) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return null;
  const fromUrl = trimmed.match(/\/courses\/(\d+)/);
  if (fromUrl) return fromUrl[1];
  return /^\d+$/.test(trimmed) ? trimmed : undefined;
}
