import { Option, Schema } from "effect";
import { useState } from "react";

import { AtlasProducts } from "#/components/atlas-products";
import { regionFromView } from "#/lib/atlas/region-guide";
import { type RegionParameters, RegionSelection } from "#/lib/atlas/regions";

export function AtlasSpectralTools({
  active,
  currentProduct,
  currentChannel,
  region,
  getView,
  onPick,
  onPreview,
  onView,
}: {
  active: boolean;
  currentProduct?: string;
  currentChannel?: number;
  region: RegionParameters | null;
  getView: () => { center: [number, number]; fov: number } | null;
  onPick: (choose: (center: [number, number]) => void) => void;
  onPreview: (center: [number, number], width: number) => void;
  onView: (id: string, channel?: number) => void;
}) {
  const [ra, setRa] = useState(region ? String(region.ra) : "");
  const [dec, setDec] = useState(region ? String(region.dec) : "");
  const [width, setWidth] = useState(region ? String(region.size_deg) : "0.3");
  const [message, setMessage] = useState("");
  const fill = (center: [number, number], size: number) => {
    setRa(String(center[0]));
    setDec(String(center[1]));
    setWidth(String(size));
    setMessage("");
    onPreview(center, size);
  };
  return (
    <AtlasProducts
      active={active}
      currentProduct={currentProduct}
      currentChannel={currentChannel}
      initialDates={region ? { start: region.start_date, end: region.end_date } : undefined}
      onUseRegion={region ? () => fill([region.ra, region.dec], region.size_deg) : undefined}
      fields={{
        ra,
        dec,
        width,
        setRa,
        setDec,
        setWidth,
        preview: () => {
          if (!ra.trim() || !dec.trim() || !width.trim()) return;
          const selection = Schema.decodeUnknownOption(RegionSelection)({
            ra: Number(ra),
            dec: Number(dec),
            size_deg: Number(width),
          });
          if (Option.isSome(selection)) onPreview([selection.value.ra, selection.value.dec], selection.value.size_deg);
        },
      }}
      onUseView={() => {
        const view = getView();
        if (!view) return;
        const selection = regionFromView(view.center, view.fov);
        if (selection.ok) fill([selection.ra, selection.dec], selection.width);
        else setMessage(selection.message);
      }}
      onSelectMap={() => onPick((center) => fill(center, Math.min(1, Math.max(0.05, Number(width) || 0.3))))}
      onView={onView}
      viewMessage={message}
    />
  );
}
