import type A from "aladin-lite";
import type { Aladin, Catalog } from "aladin-lite";
import { Effect } from "effect";
import { type RefObject, useEffect, useRef, useState } from "react";

import { getJson } from "#/lib/client";
import {
  changedCatalogs,
  gaiaDetails,
  OVERLAY_CATALOGS,
  OVERLAY_MAX_FOV_DEG,
  type OverlayCatalog,
  overlayRadius,
  OverlayResult,
  OVERLAYS,
  type OverlayStatus,
  wiseDetails,
} from "#/lib/sky/overlays";

export { OVERLAY_MAX_FOV_DEG, type OverlayStatus };
const FLAGGED_COLOR = "#f87171";
const MOVE_DELAY_MS = 800;

const initial: Record<OverlayCatalog, OverlayStatus> = { gaia: { state: "off" }, wise: { state: "off" } };

type Layers = Record<OverlayCatalog, { clean: Catalog; flagged: Catalog }>;
type Details = ReturnType<typeof gaiaDetails>;

const HTML_ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export const escapeCatalogText = (value: string) => value.replace(/[&<>"']/g, (character) => HTML_ENTITIES[character]!);

/** Draws Gaia and WISE sources around the view; sources with contamination or quality flags are red crosses. */
export function useSkyOverlays({
  enabled,
  initialized,
  library,
  view,
  viewChanged,
}: {
  enabled: Record<OverlayCatalog, boolean>;
  initialized: boolean;
  library: RefObject<typeof A | null>;
  view: RefObject<Aladin | null>;
  /** Set to the overlay's move handler; the Sky Viewer calls it whenever the view pans or zooms. */
  viewChanged: RefObject<(() => void) | null>;
}) {
  const [status, setStatus] = useState(initial);
  const layers = useRef<Layers | null>(null);
  const enabledNow = useRef(enabled);
  const cancels = useRef<Partial<Record<OverlayCatalog, () => void>>>({});
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const refresh = useRef<(catalog: OverlayCatalog) => void>(() => {});
  enabledNow.current = enabled;

  useEffect(() => {
    const api = library.current;
    const map = view.current;
    if (!initialized || !api || !map) return;
    let active = true;
    const make = (name: string, color: string, shape: "circle" | "square" | "cross") => {
      const catalog = api.catalog({ name, color, shape, sourceSize: 9, displayLabel: false, onClick: "showPopup" });
      map.addCatalog(catalog);
      catalog.hide();
      return catalog;
    };
    const created = {} as Layers;
    for (const id of OVERLAY_CATALOGS) {
      created[id] = {
        clean: make(OVERLAYS[id].name, OVERLAYS[id].color, OVERLAYS[id].shape),
        flagged: make(`${OVERLAYS[id].name} (flags)`, FLAGGED_COLOR, "cross"),
      };
    }
    layers.current = created;
    const set = (catalog: OverlayCatalog, next: OverlayStatus) => {
      if (active) setStatus((current) => ({ ...current, [catalog]: next }));
    };

    refresh.current = (catalog) => {
      const pair = created[catalog];
      if (!active) return;
      cancels.current[catalog]?.();
      delete cancels.current[catalog];
      if (!enabledNow.current[catalog]) {
        pair.clean.hide();
        pair.flagged.hide();
        set(catalog, { state: "off" });
        return;
      }
      const [ra, dec] = map.getRaDec();
      const fov = map.getFov()[0];
      // A small tolerance so zooming to exactly the limit (the notice's Zoom In) is not still "too wide" after rounding.
      if (fov > OVERLAY_MAX_FOV_DEG * 1.001) {
        pair.clean.removeAll();
        pair.flagged.removeAll();
        set(catalog, { state: "zoom", fov });
        return;
      }
      set(catalog, { state: "loading" });
      const params = new URLSearchParams({
        catalog,
        ra: String(((ra % 360) + 360) % 360),
        dec: String(dec),
        radius: String(overlayRadius(fov)),
      });
      const draw = (result: OverlayResult) => {
        if (!active || !enabledNow.current[catalog]) return;
        pair.clean.removeAll();
        pair.flagged.removeAll();
        let flagged = 0;
        const add = (position: { ra: number; dec: number }, details: Details) => {
          const values: Record<string, string> = {
            Source: details.title,
            ...Object.fromEntries(details.rows),
            ...(details.flags.length ? { "Flags / contamination": details.flags.join("; ") } : {}),
          };
          const data = Object.fromEntries(
            Object.entries(values).map(([key, value]) => [key, escapeCatalogText(value)]),
          );
          (details.flags.length ? pair.flagged : pair.clean).addSources([api.source(position.ra, position.dec, data)]);
          if (details.flags.length) flagged += 1;
        };
        if (result.catalog === "gaia") for (const source of result.sources) add(source, gaiaDetails(source));
        else for (const source of result.sources) add(source, wiseDetails(source));
        pair.clean.show();
        pair.flagged.show();
        set(catalog, { state: "ok", shown: result.sources.length, flagged, truncated: result.truncated, fov });
      };
      cancels.current[catalog] = Effect.runCallback(
        getJson(
          OverlayResult,
          `/api/sky/overlay?${params}`,
          `${OVERLAYS[catalog].source} is not answering right now.`,
        ).pipe(
          Effect.tap((result) => Effect.sync(() => draw(result))),
          Effect.catch((error) => Effect.sync(() => set(catalog, { state: "error", message: error.message }))),
        ),
      );
    };
    const schedule = () => {
      clearTimeout(timer.current);
      timer.current = setTimeout(
        () => OVERLAY_CATALOGS.forEach((id) => enabledNow.current[id] && refresh.current(id)),
        MOVE_DELAY_MS,
      );
    };
    // Aladin keeps one callback per event, so map.on here would replace the Sky Viewer's own camera,
    // label and URL handler. The viewer calls this from its handler instead.
    viewChanged.current = schedule;
    OVERLAY_CATALOGS.forEach((id) => refresh.current(id));
    return () => {
      active = false;
      viewChanged.current = null;
      clearTimeout(timer.current);
      Object.values(cancels.current).forEach((cancel) => cancel?.());
      cancels.current = {};
    };
  }, [initialized, library, view, viewChanged]);

  // Refresh only the catalog that was toggled; refreshing both refetched the other one on every toggle.
  const previous = useRef<Record<OverlayCatalog, boolean>>({ gaia: false, wise: false });
  useEffect(() => {
    const changed = changedCatalogs(previous.current, enabled);
    previous.current = { ...enabled };
    changed.forEach((id) => refresh.current(id));
  }, [enabled]);

  return status;
}
