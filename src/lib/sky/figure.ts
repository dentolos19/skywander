import { CONSTELLATION_LINES, CONSTELLATIONS } from "./constellations";

export const FIGURE = { width: 480, height: 320 };
const PADDING = 44;
const RADIANS = Math.PI / 180;

type Point = [x: number, y: number];

/** Draws a constellation's lines and stars as the sky shows them, with north up and east to the left. */
export function constellationFigure(name: string) {
  const constellation = CONSTELLATIONS.find(([title]) => title === name);
  if (!constellation) return null;
  const [, id, ra, dec] = constellation;
  const flat = CONSTELLATION_LINES[id].map((line) =>
    line.map(([starRa, starDec]): Point => {
      const angle = (starRa - ra) * RADIANS;
      return [
        -Math.cos(starDec * RADIANS) * Math.sin(angle),
        -(
          Math.cos(dec * RADIANS) * Math.sin(starDec * RADIANS) -
          Math.sin(dec * RADIANS) * Math.cos(starDec * RADIANS) * Math.cos(angle)
        ),
      ];
    }),
  );
  const xs = flat.flat().map(([x]) => x);
  const ys = flat.flat().map(([, y]) => y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const width = Math.max(...xs) - left;
  const height = Math.max(...ys) - top;
  const scale = Math.min(
    (FIGURE.width - PADDING * 2) / Math.max(width, 1e-6),
    (FIGURE.height - PADDING * 2) / Math.max(height, 1e-6),
  );
  const lines = flat.map((line) =>
    line.map(([x, y]): Point => [
      Math.round((x - left - width / 2) * scale + FIGURE.width / 2),
      Math.round((y - top - height / 2) * scale + FIGURE.height / 2),
    ]),
  );
  const stars = [...new Map(lines.flat().map((point) => [point.join(), point])).values()];
  return { lines, stars };
}
