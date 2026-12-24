import { Effect } from "effect";
import { ChevronLeftIcon, ChevronRightIcon, ExternalLinkIcon, ImageOffIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { ObjectPreview } from "#/components/sky-library";
import { Button } from "#/components/ui/button";
import { Skeleton } from "#/components/ui/skeleton";
import { imageUrl } from "#/lib/images";
import { LABEL_TYPES, typeColor } from "#/lib/sky/labels";
import { nearbyObjects } from "#/lib/sky/library";
import { catalogLabel, getObjectInfo, objectFacts, type ObjectInfo } from "#/lib/sky/object-info";
import type { SkyObject } from "#/lib/sky/objects";

export const selectedGalleryIndex = (images: ObjectInfo["images"], selected?: string) =>
  Math.max(
    0,
    images.findIndex(({ url }) => url === selected),
  );

export function SkyObjectDetails({
  object,
  onClose,
  onSelect,
}: {
  object: SkyObject;
  onClose: () => void;
  /** Omitted inside a SPHEREx region, where the view cannot leave to visit a neighbor. */
  onSelect?: (object: SkyObject) => void;
}) {
  const [info, setInfo] = useState<ObjectInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedImage, setSelectedImage] = useState<string>();
  const [loadedImage, setLoadedImage] = useState("");
  const [failedImages, setFailedImages] = useState<string[]>([]);
  useEffect(
    () =>
      Effect.runCallback(
        getObjectInfo(object).pipe(
          Effect.tap((value) =>
            Effect.sync(() => {
              setInfo(value);
              setLoading(false);
            }),
          ),
        ),
      ),
    [object],
  );

  const images = info?.images.filter(({ url }) => !failedImages.includes(url)) ?? [];
  const index = selectedGalleryIndex(images, selectedImage);
  const image = images[index];
  const match = catalogLabel(object);
  const [name, identifier] = object.name.split(" · ");
  const category = object.type ?? (match ? LABEL_TYPES[match.kind] : "Celestial Object");

  return (
    <section className="object-details" aria-label="Object Details">
      {/* The rounded top matches the panel and keeps Chromium from leaving a dark band on the map below it. */}
      <div className="sticky top-0 z-10 flex items-start justify-between gap-3 rounded-t-lg border-b bg-card px-4 py-4">
        <div className="min-w-0">
          <h2 className="text-lg leading-snug font-semibold tracking-tight break-words">{name}</h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              {typeColor(category) && (
                <span
                  aria-hidden="true"
                  className="size-2 rounded-full"
                  style={{ backgroundColor: typeColor(category) }}
                />
              )}
              {category}
            </span>
            {identifier && <span className="rounded-md border px-1.5 py-0.5 tabular-nums">{identifier}</span>}
          </div>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Close Object Details" className="shrink-0" onClick={onClose}>
          <XIcon />
        </Button>
      </div>
      {loading && (
        <div className="p-4" role="status">
          <span className="sr-only">Loading object description and photos…</span>
          <Skeleton aria-hidden="true" className="h-48 max-h-[35svh] w-full rounded-lg sm:h-52" />
        </div>
      )}
      {image && (
        <section aria-label="Object Image Gallery" aria-busy={loadedImage !== image.url} className="px-4 pt-4">
          <div className="relative overflow-hidden rounded-lg bg-black">
            {loadedImage !== image.url && <Skeleton aria-hidden="true" className="absolute inset-0 rounded-none" />}
            <img
              key={image.url}
              src={imageUrl(image.url)}
              alt={image.caption}
              decoding="async"
              onLoad={() => setLoadedImage(image.url)}
              onError={() => setFailedImages((current) => [...current, image.url])}
              className={`h-48 max-h-[35svh] w-full object-contain transition-opacity motion-reduce:transition-none sm:h-52 ${loadedImage === image.url ? "opacity-100" : "opacity-0"}`}
            />
            {images.length > 1 && (
              <div className="absolute inset-x-2 top-1/2 flex -translate-y-1/2 justify-between">
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label="Previous Image"
                  onClick={() => setSelectedImage(images[(index + images.length - 1) % images.length]?.url)}
                >
                  <ChevronLeftIcon />
                </Button>
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label="Next Image"
                  onClick={() => setSelectedImage(images[(index + 1) % images.length]?.url)}
                >
                  <ChevronRightIcon />
                </Button>
              </div>
            )}
            {images.length > 1 && (
              <span
                className="absolute right-2 bottom-2 rounded-full bg-black/75 px-2 py-1 text-xs text-white"
                aria-live="polite"
              >
                {index + 1} / {images.length}
              </span>
            )}
          </div>
          {images.length > 1 && (
            <div className="flex gap-2 overflow-x-auto pt-3">
              {images.map((item, position) => (
                <button
                  key={item.url}
                  type="button"
                  aria-label={`Show Image ${position + 1}`}
                  aria-pressed={index === position}
                  onClick={() => setSelectedImage(item.url)}
                  className="h-12 w-16 shrink-0 overflow-hidden rounded-md border-2 border-input outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary"
                >
                  <img
                    src={imageUrl(item.url)}
                    alt=""
                    loading="lazy"
                    onError={() => setFailedImages((current) => [...current, item.url])}
                    className="h-full w-full object-cover"
                  />
                </button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-3">
            <p className="min-w-0 text-xs leading-relaxed text-muted-foreground">{image.caption}</p>
            <a
              href={image.source}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
            >
              Image Source & Credits <ExternalLinkIcon aria-hidden="true" className="size-3" />
            </a>
          </div>
        </section>
      )}
      {!loading && info && !image && (
        <p className="flex items-center gap-2 p-4 text-xs text-muted-foreground">
          <ImageOffIcon aria-hidden="true" className="size-4 shrink-0" /> No image is available for this object.
        </p>
      )}
      <section className="border-t px-4 py-4" aria-label="Object Description">
        {loading ? (
          <div aria-hidden="true" className="space-y-2">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-3/4" />
          </div>
        ) : info ? (
          <>
            {info.description && <h3 className="text-sm leading-snug font-semibold">{info.description}</h3>}
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{info.summary}</p>
            <p className="mt-3 text-xs text-muted-foreground">
              Text from{" "}
              <a href={info.article} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                Wikipedia
              </a>
              {" · "}
              <a
                href="https://creativecommons.org/licenses/by-sa/4.0/"
                target="_blank"
                rel="noreferrer"
                className="underline underline-offset-4"
              >
                CC BY-SA 4.0
              </a>
              .
            </p>
          </>
        ) : (
          <p className="text-sm leading-relaxed text-muted-foreground">
            A description and photos are not available for this object. Its sky position and catalog facts are shown
            below.
          </p>
        )}
      </section>
      {onSelect && (
        <section className="border-t px-4 py-4" aria-labelledby="nearby-title">
          <h3 id="nearby-title" className="mb-3 text-sm font-semibold">
            Nearby in the Sky
          </h3>
          <ul className="grid grid-cols-3 gap-2">
            {nearbyObjects(object).map(({ object: neighbor, degrees }) => {
              const title = neighbor.name.split(" · ")[0];
              return (
                <li key={neighbor.name} className="min-w-0">
                  <button
                    type="button"
                    aria-label={`Fly to ${title}, ${Math.round(degrees)}° away`}
                    className="flex h-full w-full flex-col overflow-hidden rounded-lg border bg-card text-left transition-colors outline-none hover:border-ring focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => onSelect(neighbor)}
                  >
                    <ObjectPreview object={neighbor} compact />
                    <span className="flex flex-1 flex-col gap-0.5 px-2 py-1.5 text-xs">
                      <span className="line-clamp-2 leading-4 font-medium break-words">{title}</span>
                      <span className="mt-auto text-muted-foreground tabular-nums">{Math.round(degrees)}° away</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section className="border-t px-4 py-4" aria-label="Object Facts">
        <h3 className="mb-3 text-sm font-semibold">Facts</h3>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
          {objectFacts(object).map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-1 font-medium break-words tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          {object.type === "Constellation" ? "Constellation reference position" : "ICRS coordinates"}
          {match && match.kind !== "constellations" ? " · Magnitudes from the bundled catalog." : "."}
        </p>
      </section>
      {(info || object.type !== "Constellation") && (
        <div className="flex flex-wrap gap-2 border-t px-4 py-4">
          {info && (
            <Button
              variant="outline"
              size="sm"
              render={<a href={info.article} target="_blank" rel="noreferrer" />}
              nativeButton={false}
            >
              Read More <ExternalLinkIcon />
            </Button>
          )}
          {object.type !== "Constellation" && (
            <Button
              variant="outline"
              size="sm"
              render={
                <a
                  href={`https://simbad.cds.unistra.fr/simbad/sim-id?Ident=${encodeURIComponent(identifier ?? object.name)}`}
                  target="_blank"
                  rel="noreferrer"
                />
              }
              nativeButton={false}
            >
              View in SIMBAD <ExternalLinkIcon />
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
