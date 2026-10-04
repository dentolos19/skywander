import { AwsClient } from "aws4fetch";
import { env } from "cloudflare:workers";

import type { Frame, Manifest } from "#/lib/manifest";

export class SkyDataError extends Error {
  constructor(
    message: string,
    public status = 503,
  ) {
    super(message);
  }
}

export async function readSkyObject(key: string) {
  const endpoint = env.AWS_ENDPOINT_URL_S3;
  const bucket = env.AWS_BUCKET || "main";
  if (!endpoint || !env.AWS_ACCESS_KEY_ID || !env.AWS_SECRET_ACCESS_KEY) {
    throw new SkyDataError("Observation storage is not configured.");
  }

  const client = new AwsClient({
    accessKeyId: env.AWS_ACCESS_KEY_ID,
    secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
    region: env.AWS_REGION || "us-east-1",
    service: "s3",
    retries: 0,
  });
  const path = [bucket, ...key.split("/")].map(encodeURIComponent).join("/");
  let response: Response;
  try {
    response = await client.fetch(`${endpoint.replace(/\/$/, "")}/${path}`, {
      signal: AbortSignal.timeout(10_000),
      redirect: "manual",
    });
  } catch (error) {
    console.error("Sky storage request failed:", error instanceof Error ? error.message : "Unknown error");
    throw new SkyDataError("Observations are temporarily unavailable.");
  }
  if (response.status === 404) throw new SkyDataError("The observation data has not been published yet.", 404);
  if (!response.ok) throw new SkyDataError("Observation storage could not be read.");
  return response;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isPair(value: unknown) {
  return Array.isArray(value) && value.length === 2 && value.every(isNumber);
}

function isStrings(value: unknown) {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function isFrame(value: unknown): value is Frame {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    /^[\w.-]+$/.test(value.id) &&
    typeof value.obs_date === "string" &&
    Number.isFinite(Date.parse(value.obs_date)) &&
    (value.wavelength_um === null || isNumber(value.wavelength_um)) &&
    (value.bandwidth_um === null || isNumber(value.bandwidth_um)) &&
    typeof value.release_version === "string" &&
    typeof value.preview_url === "string" &&
    typeof value.source_url === "string" &&
    value.source_url.startsWith("https://irsa.ipac.caltech.edu/") &&
    isStrings(value.quality_flags) &&
    isPair(value.ra_range) &&
    isPair(value.dec_range)
  );
}

export function parseSkyManifest(value: unknown): Manifest {
  if (
    !isRecord(value) ||
    value.version !== "1" ||
    !isRecord(value.region) ||
    typeof value.region.name !== "string" ||
    !isNumber(value.region.ra) ||
    !isNumber(value.region.dec) ||
    !Array.isArray(value.frames) ||
    value.frames.length < 2 ||
    !value.frames.every(isFrame) ||
    new Set(value.frames.map((frame) => frame.id)).size !== value.frames.length ||
    !isRecord(value.comparison) ||
    !["valid", "no_visible_motion", "invalid"].includes(String(value.comparison.status)) ||
    typeof value.comparison.suitable !== "boolean" ||
    typeof value.comparison.wcs_overlap_ok !== "boolean" ||
    !isStrings(value.comparison.warnings) ||
    !Array.isArray(value.comparison.candidates) ||
    !(value.comparison.registration_offset_arcsec === null || isNumber(value.comparison.registration_offset_arcsec)) ||
    !(value.comparison.rejection_reason === null || typeof value.comparison.rejection_reason === "string")
  ) {
    throw new SkyDataError("The observation catalog is invalid.", 502);
  }
  if (
    value.image !== undefined &&
    value.image !== null &&
    (!isRecord(value.image) ||
      !Number.isInteger(value.image.width) ||
      !Number.isInteger(value.image.height) ||
      Number(value.image.width) <= 0 ||
      Number(value.image.height) <= 0 ||
      !isPair(value.image.crpix) ||
      !isPair(value.image.crval) ||
      !isPair(value.image.cdelt) ||
      value.image.projection !== "TAN" ||
      value.image.origin !== "lower")
  ) {
    throw new SkyDataError("The observation image geometry is invalid.", 502);
  }
  return value as Manifest;
}

export async function getSkyManifest(): Promise<Manifest> {
  const response = await readSkyObject("spherex/catalog/manifest.json");
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw new SkyDataError("The observation catalog could not be read.", 502);
  }
  const manifest = parseSkyManifest(value);
  return {
    ...manifest,
    frames: [...manifest.frames]
      .sort((a, b) => Date.parse(a.obs_date) - Date.parse(b.obs_date))
      .map((frame) => ({
        ...frame,
        preview_url: `/api/sky/frames/${encodeURIComponent(frame.id)}`,
      })),
  };
}

export function skyErrorResponse(error: unknown) {
  const known = error instanceof SkyDataError;
  return Response.json(
    { error: known ? error.message : "Observations are temporarily unavailable." },
    {
      status: known ? error.status : 503,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
