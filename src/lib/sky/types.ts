import type { Manifest, Region } from "#/lib/manifest";

export type SkyMetadata = {
  region: Region & { id: string; order: number; size_deg: number; pixel_scale_arcsec: number };
  processing: {
    pipeline_version: string;
    wavelength_group: string;
    wavelength_order: number;
    wavelength_limits_um: [number, number];
    quality_limit_pct: number;
    common_coverage_min: number;
    registration_limit_pixels: number;
  };
  image: NonNullable<Manifest["image"]>;
  wavelength_um: number;
  bandwidth_um: number;
  wavelength_range_um: [number, number];
  ra_range: [number, number];
  dec_range: [number, number];
  quality: {
    missing_pct: number;
    quality_bad_pct: number;
    valid_fraction: number;
    registration_offset_pixels: number;
    registration_shift_pixels: [number, number];
    reference_id: string;
  };
  display_scale: [number, number];
  warnings: string[];
  source_metadata: Record<string, unknown>;
  fits_headers: Record<string, unknown>;
};

export type SkyGroup = { region: string; name: string; freq: string; grid: string; count: number; order: number };
export type SkyObservation = { id: string; observedAt: string; processingVersion: string; wavelengthUm: number };
export type SkyPage = { observations: SkyObservation[]; nextCursor: string | null };
export type SkySelection = { region?: string; freq?: string; grid?: string; frameA?: string; frameB?: string };
