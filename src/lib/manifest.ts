export type Region = {
  name: string;
  ra: number;
  dec: number;
};

export type Frame = {
  id: string;
  obs_date: string;
  wavelength_um: number | null;
  bandwidth_um: number | null;
  release_version: string;
  preview_url: string;
  source_url: string;
  quality_flags: string[];
  ra_range: [number, number];
  dec_range: [number, number];
};

export type Candidate = {
  ra: number;
  dec: number;
  evidence: string;
};

export type Comparison = {
  status: "valid" | "no_visible_motion" | "invalid";
  warnings: string[];
  candidates: Candidate[];
  wcs_overlap_ok: boolean;
  suitable: boolean;
  registration_offset_arcsec: number | null;
  rejection_reason: string | null;
};

export type Manifest = {
  version: string;
  region: Region;
  frames: Frame[];
  comparison: Comparison;
  image?: {
    width: number;
    height: number;
    crpix: [number, number];
    crval: [number, number];
    cdelt: [number, number];
    projection: "TAN";
    origin: "lower";
  } | null;
};
