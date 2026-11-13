import type { Candidate } from "./candidates";

type Project = (ra: number, dec: number) => [number, number] | null | undefined;

// The fitted path across the exposures that actually detected the source, in time order.
export function candidateTrack(candidate: Candidate): [number, number][] {
  const times = candidate.evidence.detections.map((detection) => detection.t).sort();
  const first = times[0];
  const last = times[times.length - 1];
  return candidate.evidence.fit.path
    .filter((point) => point.t >= first && point.t <= last)
    .sort((a, b) => a.t.localeCompare(b.t))
    .map((point) => [point.ra, point.dec]);
}

// A stable sky position for a pop-up: the middle detection.
export function candidateAnchor(candidate: Candidate): [number, number] {
  const detections = [...candidate.evidence.detections].sort((a, b) => a.t.localeCompare(b.t));
  const middle = detections[Math.floor(detections.length / 2)];
  return middle ? [middle.ra, middle.dec] : [candidate.ra, candidate.dec];
}

function segmentDistance(x: number, y: number, a: [number, number], b: [number, number]) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / length)) : 0;
  return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
}

// The candidate whose detection marker or trajectory is nearest a screen position, if any is close enough.
export function candidateAt(
  candidates: readonly Candidate[],
  project: Project,
  x: number,
  y: number,
  markerRadius = 12,
  trackRadius = 7,
) {
  let best: { id: string; score: number } | undefined;
  const offer = (id: string, score: number) => {
    if (score <= 1 && (!best || score < best.score)) best = { id, score };
  };
  for (const candidate of candidates) {
    for (const detection of candidate.evidence.detections) {
      const point = project(detection.ra, detection.dec);
      if (point) offer(candidate.id, Math.hypot(x - point[0], y - point[1]) / markerRadius);
    }
    const track = candidateTrack(candidate).map(([ra, dec]) => project(ra, dec));
    for (let index = 1; index < track.length; index++) {
      const a = track[index - 1];
      const b = track[index];
      if (a && b) offer(candidate.id, segmentDistance(x, y, a, b) / trackRadius);
    }
  }
  return best?.id;
}
