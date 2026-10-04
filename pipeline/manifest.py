from __future__ import annotations

import json
from dataclasses import dataclass, asdict, field
from typing import Literal


@dataclass
class Region:
    name: str
    ra: float
    dec: float


@dataclass
class Frame:
    id: str
    obs_date: str
    wavelength_um: float | None
    bandwidth_um: float | None
    release_version: str
    preview_url: str
    source_url: str
    quality_flags: list[str]
    ra_range: tuple[float, float] = field(default_factory=lambda: (0.0, 0.0))
    dec_range: tuple[float, float] = field(default_factory=lambda: (0.0, 0.0))


@dataclass
class Candidate:
    ra: float
    dec: float
    evidence: str


@dataclass
class Comparison:
    status: Literal["valid", "no_visible_motion", "invalid"]
    warnings: list[str]
    candidates: list[Candidate]
    wcs_overlap_ok: bool = False
    suitable: bool = False
    registration_offset_arcsec: float | None = None
    rejection_reason: str | None = None


@dataclass
class ImageGrid:
    width: int
    height: int
    crpix: tuple[float, float]
    crval: tuple[float, float]
    cdelt: tuple[float, float]
    projection: str = "TAN"
    origin: str = "lower"


@dataclass
class Manifest:
    region: Region
    frames: list[Frame]
    comparison: Comparison
    version: str = "1"
    image: ImageGrid | None = None

    def __post_init__(self) -> None:
        if len(self.frames) < 2:
            raise ValueError("frames must contain at least 2 entries")
        for frame in self.frames:
            if frame.preview_url and frame.id not in frame.preview_url:
                raise ValueError(f"preview_url must embed frame id {frame.id!r}")

    def save(self, path: str) -> None:
        with open(path, "w", encoding="utf-8") as f:
            json.dump(asdict(self), f, indent=2)

    @classmethod
    def load(cls, path: str) -> Manifest:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        region = Region(**data["region"])
        frames = [Frame(**fr) for fr in data["frames"]]
        comparison = Comparison(
            **{key: value for key, value in data["comparison"].items() if key != "candidates"},
            candidates=[Candidate(**c) for c in data["comparison"]["candidates"]],
        )
        return cls(
            version=data["version"],
            region=region,
            frames=frames,
            comparison=comparison,
            image=ImageGrid(**data["image"]) if data.get("image") else None,
        )
