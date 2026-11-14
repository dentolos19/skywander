export function imageUrl(source: string) {
  return `/api/sky/images?url=${encodeURIComponent(source)}`;
}
