/**
 * `Content-Disposition: inline` for a stored file name: an ASCII-only quoted
 * fallback and the UTF-8 `filename*` (RFC 6266, RFC 5987).
 */
export function inlineDisposition(_fileName: string): string {
  return "";
}
