import { Effect } from "effect";
import { ChevronLeftIcon, ChevronRightIcon, ExternalLinkIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "#/components/ui/button";
import { LABEL_TYPES } from "#/lib/atlas/labels";
import { catalogLabel, getObjectInfo, objectFacts, type ObjectInfo } from "#/lib/atlas/object-info";
import type { AtlasObject } from "#/lib/atlas/objects";

export function AtlasObjectDetails({ object, onClose }: { object: AtlasObject; onClose: () => void }) {
  const [info, setInfo] = useState<ObjectInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [imageIndex, setImageIndex] = useState(0);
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
  const index = Math.min(imageIndex, Math.max(0, images.length - 1));
  const image = images[index];
  const match = catalogLabel(object);
  const [name, identifier] = object.name.split(" · ");
  const category = object.type ?? (match ? LABEL_TYPES[match.kind] : "Celestial Object");

  return (
    <section className="object-details" aria-label="Object Details">
      <div className="bg-card sticky top-0 z-10 flex items-start justify-between gap-3 px-5 pt-5 pb-4">
        <div className="min-w-0">
          <h2 className="text-xl leading-tight font-semibold tracking-tight break-words">{name}</h2>
          <p className="text-muted-foreground mt-2 text-sm">
            {category}
            {identifier && ` · ${identifier}`}
          </p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Close Object Details" className="shrink-0" onClick={onClose}>
          <XIcon />
        </Button>
      </div>
      {image && (
        <section aria-label="Object Image Gallery" className="border-y">
          <div className="relative bg-black">
            <img
              key={image.url}
              src={image.url}
              alt={image.caption}
              decoding="async"
              onError={() => setFailedImages((current) => [...current, image.url])}
              className="aspect-[16/10] w-full object-contain"
            />
            {images.length > 1 && (
              <div className="absolute inset-x-3 top-1/2 flex -translate-y-1/2 justify-between">
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label="Previous Image"
                  onClick={() => setImageIndex((index + images.length - 1) % images.length)}
                >
                  <ChevronLeftIcon />
                </Button>
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label="Next Image"
                  onClick={() => setImageIndex((index + 1) % images.length)}
                >
                  <ChevronRightIcon />
                </Button>
              </div>
            )}
            <span
              className="absolute right-3 bottom-3 rounded-full bg-black/75 px-2.5 py-1 text-xs text-white"
              aria-live="polite"
            >
              {index + 1} / {images.length}
            </span>
          </div>
          {images.length > 1 && (
            <div className="flex gap-2 overflow-x-auto px-5 pt-3">
              {images.map((item, position) => (
                <button
                  key={item.url}
                  type="button"
                  aria-label={`Show Image ${position + 1}`}
                  aria-pressed={index === position}
                  onClick={() => setImageIndex(position)}
                  className="border-input focus-visible:ring-ring aria-pressed:border-primary h-12 w-16 shrink-0 overflow-hidden rounded-md border-2 outline-none focus-visible:ring-2"
                >
                  <img
                    src={item.url}
                    alt=""
                    loading="lazy"
                    onError={() => setFailedImages((current) => [...current, item.url])}
                    className="h-full w-full object-cover"
                  />
                </button>
              ))}
            </div>
          )}
          <div className="px-5 py-3">
            <p className="text-muted-foreground text-xs leading-relaxed">{image.caption}</p>
            <a
              href={image.source}
              target="_blank"
              rel="noreferrer"
              className="text-muted-foreground mt-1 inline-block text-xs underline underline-offset-4"
            >
              Image Source & Credits
            </a>
          </div>
        </section>
      )}
      <div className="px-5 py-4">
        {loading ? (
          <p role="status" className="text-muted-foreground text-sm">
            Loading description and photos…
          </p>
        ) : info ? (
          <>
            <p className="text-sm font-medium">{info.description}</p>
            <p className="text-muted-foreground mt-2 text-sm leading-relaxed">{info.summary}</p>
            <p className="text-muted-foreground mt-3 text-xs">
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
          <p className="text-muted-foreground text-sm leading-relaxed">
            A description and photos are not available for this object. Its atlas position and catalog facts are shown
            below.
          </p>
        )}
      </div>
      <div className="border-t px-5 py-4">
        <h3 className="mb-3 text-sm font-medium">Facts</h3>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
          {objectFacts(object).map(([label, value]) => (
            <div key={label}>
              <dt className="text-muted-foreground text-xs">{label}</dt>
              <dd className="mt-1 break-words tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-muted-foreground mt-3 text-xs">
          {object.type === "Constellation" ? "Constellation reference position" : "ICRS coordinates"}
          {match && match.kind !== "constellations" ? " · Magnitudes from the bundled catalog." : "."}
        </p>
      </div>
      {(info || object.type !== "Constellation") && (
        <div className="flex flex-wrap gap-2 border-t px-5 py-4">
          {info && (
            <Button variant="outline" size="sm" asChild>
              <a href={info.article} target="_blank" rel="noreferrer">
                Read More <ExternalLinkIcon />
              </a>
            </Button>
          )}
          {object.type !== "Constellation" && (
            <Button variant="outline" size="sm" asChild>
              <a
                href={`https://simbad.cds.unistra.fr/simbad/sim-id?Ident=${encodeURIComponent(identifier ?? object.name)}`}
                target="_blank"
                rel="noreferrer"
              >
                View in SIMBAD <ExternalLinkIcon />
              </a>
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
