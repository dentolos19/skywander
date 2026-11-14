export function imageUrl(source: string) {
  return `/api/sky/images?url=${encodeURIComponent(withoutWikimediaTracking(source))}`;
}

/** Wikipedia now appends utm_* tracking to thumbnail URLs; the proxy accepts only query-free Wikimedia paths. */
function withoutWikimediaTracking(source: string) {
  try {
    const url = new URL(source);
    if (!/^(?:upload|thumb)\.wikimedia\.org$/.test(url.hostname)) return source;
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return source;
  }
}
