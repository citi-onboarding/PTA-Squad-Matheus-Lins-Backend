/** Anything outside printable ASCII, and the quote and the backslash. */
const UNSAFE_IN_QUOTES = /[^\x20-\x7e]|["\\]/gu;

/** RFC 5987 attr-char excludes these, though encodeURIComponent keeps them. */
const encodeAttrValue = (value: string) =>
  encodeURIComponent(value).replace(
    /['()*]/gu,
    (character) =>
      `%${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`,
  );

/**
 * `Content-Disposition: inline` for a stored file name: an ASCII-only quoted
 * fallback and the UTF-8 `filename*` (RFC 6266, RFC 5987).
 */
export function inlineDisposition(fileName: string): string {
  const fallback = fileName.replace(UNSAFE_IN_QUOTES, "_");
  return `inline; filename="${fallback}"; filename*=UTF-8''${encodeAttrValue(fileName)}`;
}
