"""Stage B: project to the sky, remove stationary sources, then link movers across frames."""

from dataclasses import dataclass, field
from typing import Any

import numpy as np
from astropy import units as u
from astropy.coordinates import ICRS, SkyCoord, SkyOffsetFrame
from config import (
    DETECTION_REGISTRATION_SIGMA_PIXELS,
    LINK_CHI2_DOF_MAX,
    LINK_GATE_SIGMA,
    LINK_MAX_RATE_ARCSEC_HR,
    LINK_MIN_DETECTIONS,
    LINK_SEED_LIMIT,
    MOTION_MIN_SIGNIFICANCE,
    STATIONARY_MIN_FRACTION,
    STATIONARY_MIN_FRAMES,
    STATIONARY_RADIUS_SIGMA,
)
from scipy.optimize import linear_sum_assignment
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import KDTree
from source_detection import MAD_TO_SIGMA, Detection, FrameData

SECONDS_PER_HOUR = 3600.0
MIN_REGISTRATION_PIXELS = 0.05


def fit_track(
    t_hr: np.ndarray,
    x_arcsec: np.ndarray,
    y_arcsec: np.ndarray,
    sigma_arcsec: np.ndarray,
) -> dict[str, float]:
    """Weighted straight-line fit of tangent-plane offsets against time."""
    t_hr = np.asarray(t_hr, dtype=float)
    w = 1.0 / np.asarray(sigma_arcsec, dtype=float) ** 2
    t_mean = float(np.average(t_hr, weights=w))
    centered = t_hr - t_mean
    A = np.vstack([np.ones_like(t_hr), centered]).T
    Aw = A * np.sqrt(w)[:, None]
    (x0, vx), *_ = np.linalg.lstsq(Aw, x_arcsec * np.sqrt(w), rcond=None)
    (y0, vy), *_ = np.linalg.lstsq(Aw, y_arcsec * np.sqrt(w), rcond=None)
    rx, ry = x_arcsec - A @ [x0, vx], y_arcsec - A @ [y0, vy]
    chi2_dof = float((w * (rx**2 + ry**2)).sum() / max(2 * len(t_hr) - 4, 1))
    spread = float((w * centered**2).sum())
    sigma_v = 1.0 / np.sqrt(spread) if spread > 0 else np.inf
    speed = float(np.hypot(vx, vy))  # arcsec per hour
    return {
        "x0": float(x0),
        "y0": float(y0),
        "vx": float(vx),
        "vy": float(vy),
        "speed": speed,
        "chi2_dof": chi2_dof,
        "t_mean": t_mean,
        "sigma_v": float(sigma_v),
        "sigma_x0": float(1.0 / np.sqrt(w.sum())),
        "motion_significance": float(speed / sigma_v) if np.isfinite(sigma_v) else 0.0,
    }


def predict(fit: dict[str, float], t_hr: float) -> tuple[float, float, float]:
    """Position and 1-sigma prediction error at a time."""
    dt = t_hr - fit["t_mean"]
    return (
        fit["x0"] + fit["vx"] * dt,
        fit["y0"] + fit["vy"] * dt,
        float(np.hypot(fit["sigma_x0"], fit["sigma_v"] * dt)),
    )


@dataclass
class Track:
    members: list[int]  # indices into the global detection list, one per frame
    stationary: bool
    fit: dict[str, float]
    covering_frames: int = 0


@dataclass
class Linked:
    detections: list[Detection]
    times_hr: np.ndarray  # per frame, hours since the first exposure
    tracks: list[Track]
    registration_sigma_arcsec: np.ndarray  # per frame
    frame_offsets_arcsec: np.ndarray  # (frames, 2) measured stationary-star translation
    pixel_scale_arcsec: float
    seeds: int = 0
    used_fallback: bool = False
    pool: list[int] = field(default_factory=list)
    frame_order: np.ndarray = field(default_factory=lambda: np.empty(0, dtype=int))


class TangentPlane:
    """Exact sky offsets about a region center; RA wrap and cos(dec) are handled by astropy."""

    def __init__(self, ra: float, dec: float):
        self.origin = SkyCoord(ra * u.deg, dec * u.deg, frame=ICRS())
        self.frame = SkyOffsetFrame(origin=self.origin)

    def to_offsets(
        self, ra: np.ndarray, dec: np.ndarray
    ) -> tuple[np.ndarray, np.ndarray]:
        offsets = SkyCoord(ra * u.deg, dec * u.deg, frame=ICRS()).transform_to(
            self.frame
        )
        return offsets.lon.wrap_at(180 * u.deg).arcsec, offsets.lat.arcsec

    def to_sky(
        self, east: np.ndarray, north: np.ndarray
    ) -> tuple[np.ndarray, np.ndarray]:
        sky = SkyCoord(
            east * u.arcsec, north * u.arcsec, frame=self.frame
        ).transform_to(ICRS())
        return sky.ra.deg, sky.dec.deg


def frame_times_hr(frames: list[FrameData]) -> np.ndarray:
    start = min(frame.observed_at for frame in frames)
    return np.array(
        [(f.observed_at - start).total_seconds() / SECONDS_PER_HOUR for f in frames]
    )


def project(
    frames: list[FrameData],
    per_frame: list[list[Detection]],
    plane: TangentPlane,
) -> tuple[list[Detection], float]:
    """Register each centroid with the stored shift and place it on the tangent plane."""
    detections: list[Detection] = []
    scale = abs(frames[0].wcs.wcs.cdelt[0]) * 3600
    for index, (frame, items) in enumerate(zip(frames, per_frame, strict=True)):
        if not items:
            continue
        x = np.array([d.x for d in items]) + frame.shift[1]
        y = np.array([d.y for d in items]) + frame.shift[0]
        ra, dec = frame.wcs.all_pix2world(x, y, 0)
        east, north = plane.to_offsets(np.asarray(ra), np.asarray(dec))
        for detection, e, n, r, d in zip(items, east, north, ra, dec, strict=True):
            detection.frame = index
            detection.ra, detection.dec = float(r), float(d)
            detection.east, detection.north = float(e), float(n)
            detection.sigma_arcsec = float(
                np.hypot(
                    detection.sigma_pixels * scale,
                    DETECTION_REGISTRATION_SIGMA_PIXELS * scale,
                )
            )
            detections.append(detection)
    return detections, float(scale)


class Coverage:
    """Which frames observed a tangent-plane position."""

    def __init__(self, frames: list[FrameData], plane: TangentPlane):
        self.frames = frames
        self.plane = plane
        self.valid = [np.isfinite(frame.image) for frame in frames]

    def count(self, east: np.ndarray, north: np.ndarray) -> np.ndarray:
        ra, dec = self.plane.to_sky(east, north)
        total = np.zeros(len(east), dtype=int)
        for frame, valid in zip(self.frames, self.valid, strict=True):
            x, y = frame.wcs.all_world2pix(ra, dec, 0)
            x = np.asarray(x) - frame.shift[1]
            y = np.asarray(y) - frame.shift[0]
            xi, yi = np.rint(x).astype(int), np.rint(y).astype(int)
            inside = (
                (xi >= 0) & (xi < valid.shape[1]) & (yi >= 0) & (yi < valid.shape[0])
            )
            hit = np.zeros(len(east), dtype=bool)
            hit[inside] = valid[yi[inside], xi[inside]]
            total += hit
        return total


def _unique_per_frame(
    members: list[int], detections: list[Detection], east: float, north: float
) -> list[int]:
    """A blend can put two detections of one frame in a group; keep the nearest the group center."""
    best: dict[int, tuple[float, int]] = {}
    for index in members:
        frame = detections[index].frame
        distance = float(
            np.hypot(detections[index].east - east, detections[index].north - north)
        )
        if frame not in best or distance < best[frame][0]:
            best[frame] = (distance, index)
    return sorted(value[1] for value in best.values())


def stationary_groups(
    detections: list[Detection],
    coverage: Coverage,
    times: np.ndarray,
    radius_sigma: float = STATIONARY_RADIUS_SIGMA,
) -> list[list[int]]:
    if len(detections) < 2:
        return []
    points = np.array([[d.east, d.north] for d in detections])
    sigmas = np.array([d.sigma_arcsec for d in detections])
    frames = np.array([d.frame for d in detections])
    tree = KDTree(points)
    pairs = tree.query_pairs(r=radius_sigma * 2 * sigmas.max(), output_type="ndarray")
    if len(pairs):
        a, b = pairs[:, 0], pairs[:, 1]
        distance = np.hypot(*(points[a] - points[b]).T)
        keep = (frames[a] != frames[b]) & (
            distance <= radius_sigma * np.hypot(sigmas[a], sigmas[b])
        )
        a, b = a[keep], b[keep]
    else:
        a = b = np.empty(0, dtype=int)
    graph = coo_matrix((np.ones(len(a)), (a, b)), shape=(len(detections),) * 2)
    _, labels = connected_components(graph, directed=False)
    groups: dict[int, list[int]] = {}
    for index, label in enumerate(labels):
        groups.setdefault(int(label), []).append(index)
    candidates = [g for g in groups.values() if len(g) >= STATIONARY_MIN_FRAMES]
    if not candidates:
        return []
    centers = np.array([np.median(points[g], axis=0) for g in candidates])
    covering = coverage.count(centers[:, 0], centers[:, 1])
    result = []
    for group, center, cover in zip(candidates, centers, covering, strict=True):
        members = _unique_per_frame(group, detections, center[0], center[1])
        if len(members) >= STATIONARY_MIN_FRAMES and len(
            members
        ) >= STATIONARY_MIN_FRACTION * max(cover, 1):
            fit = _group_fit(detections, members, times)
            if fit["motion_significance"] < MOTION_MIN_SIGNIFICANCE:
                result.append(members)
    return result


def measure_registration(
    detections: list[Detection],
    groups: list[list[int]],
    frame_count: int,
    scale: float,
) -> tuple[np.ndarray, np.ndarray]:
    """Per-frame translation and scatter of stationary stars about their group means."""
    residuals: list[list[tuple[float, float]]] = [[] for _ in range(frame_count)]
    centroid_sigma: list[list[float]] = [[] for _ in range(frame_count)]
    for group in groups:
        if len(group) < 4:
            continue
        east = np.median([detections[i].east for i in group])
        north = np.median([detections[i].north for i in group])
        for i in group:
            d = detections[i]
            residuals[d.frame].append((d.east - east, d.north - north))
            centroid_sigma[d.frame].append(d.sigma_pixels * scale)
    offsets = np.zeros((frame_count, 2))
    sigma = np.full(frame_count, DETECTION_REGISTRATION_SIGMA_PIXELS * scale)
    for frame in range(frame_count):
        values = np.array(residuals[frame])
        if len(values) < 5:
            continue
        offsets[frame] = np.median(values, axis=0)
        centered = values - offsets[frame]
        measured = MAD_TO_SIGMA * np.median(np.abs(centered))
        noise = np.median(centroid_sigma[frame])
        sigma[frame] = max(
            MIN_REGISTRATION_PIXELS * scale,
            float(np.sqrt(max(measured**2 - noise**2, 0))),
        )
    return offsets, sigma


def _group_fit(
    detections: list[Detection], members: list[int], times: np.ndarray
) -> dict:
    return fit_track(
        times[[detections[i].frame for i in members]],
        np.array([detections[i].east for i in members]),
        np.array([detections[i].north for i in members]),
        np.array([detections[i].sigma_arcsec for i in members]),
    )


def _distinct_times(
    detections: list[Detection], members: list[int], times: np.ndarray
) -> int:
    return len({round(float(times[detections[i].frame]), 6) for i in members})


def _seed_pairs(
    detections: list[Detection],
    pool: list[int],
    times: np.ndarray,
    max_rate: float,
) -> tuple[np.ndarray, np.ndarray, bool]:
    by_frame: dict[int, list[int]] = {}
    for index in pool:
        by_frame.setdefault(detections[index].frame, []).append(index)
    first, second = [], []
    frames = sorted(by_frame)
    for i in frames:
        for j in frames:
            if times[j] <= times[i]:
                continue
            dt = times[j] - times[i]
            ids_i, ids_j = by_frame[i], by_frame[j]
            pi = np.array([[detections[k].east, detections[k].north] for k in ids_i])
            pj = np.array([[detections[k].east, detections[k].north] for k in ids_j])
            tree = KDTree(pj)
            for local, point in enumerate(pi):
                hits = tree.query_ball_point(point, r=max_rate * dt)
                if not hits:
                    continue
                a = detections[ids_i[local]]
                for hit in hits:
                    b = detections[ids_j[hit]]
                    displacement = np.hypot(b.east - a.east, b.north - a.north)
                    if displacement > LINK_GATE_SIGMA * np.hypot(
                        a.sigma_arcsec, b.sigma_arcsec
                    ):
                        first.append(ids_i[local])
                        second.append(ids_j[hit])
                        if len(first) >= LINK_SEED_LIMIT:
                            return (
                                np.array(first, dtype=int),
                                np.array(second, dtype=int),
                                True,
                            )
    return np.array(first, dtype=int), np.array(second, dtype=int), False


def _cluster_seeds(
    detections: list[Detection],
    first: np.ndarray,
    second: np.ndarray,
    times: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    """Crowded-field fallback: keep one seed per cluster in (position, velocity) space."""
    from sklearn.cluster import HDBSCAN

    if len(first) < 3:
        return first, second
    a = [detections[i] for i in first]
    b = [detections[i] for i in second]
    dt = np.array([times[y.frame] - times[x.frame] for x, y in zip(a, b, strict=True)])
    vx = np.array([(y.east - x.east) for x, y in zip(a, b, strict=True)]) / dt
    vy = np.array([(y.north - x.north) for x, y in zip(a, b, strict=True)]) / dt
    sigma = np.median([d.sigma_arcsec for d in detections])
    t0 = np.array([times[x.frame] for x in a])
    x0 = np.array([x.east for x in a]) - vx * t0
    y0 = np.array([x.north for x in a]) - vy * t0
    scale_v = sigma / max(np.median(dt), 1e-3)
    features = np.column_stack([x0 / sigma, y0 / sigma, vx / scale_v, vy / scale_v])
    labels = HDBSCAN(min_cluster_size=3).fit_predict(features)
    keep = []
    for label in set(labels) - {-1}:
        keep.append(int(np.flatnonzero(labels == label)[0]))
    return first[keep], second[keep]


def _extend(
    detections: list[Detection],
    pool: list[int],
    times: np.ndarray,
    first: np.ndarray,
    second: np.ndarray,
) -> list[tuple[int, ...]]:
    """Propagate every seed linearly to every frame and keep detections inside a 3-sigma gate."""
    frame_count = len(times)
    by_frame: dict[int, list[int]] = {}
    for index in pool:
        by_frame.setdefault(detections[index].frame, []).append(index)
    trees = {
        f: (
            KDTree([[detections[k].east, detections[k].north] for k in ids]),
            np.array(ids),
        )
        for f, ids in by_frame.items()
    }
    ta = np.array([times[detections[i].frame] for i in first])
    tb = np.array([times[detections[i].frame] for i in second])
    pa = np.array([[detections[i].east, detections[i].north] for i in first])
    pb = np.array([[detections[i].east, detections[i].north] for i in second])
    sa = np.array([detections[i].sigma_arcsec for i in first])
    sb = np.array([detections[i].sigma_arcsec for i in second])
    members = np.full((len(first), frame_count), -1, dtype=int)
    for frame in range(frame_count):
        if frame not in trees:
            continue
        tree, ids = trees[frame]
        t = times[frame]
        span = tb - ta
        weight = (t - ta) / span
        prediction = pa + (pb - pa) * weight[:, None]
        sigma_pred = np.sqrt((sa * (tb - t) / span) ** 2 + (sb * (ta - t) / span) ** 2)
        neighbours = min(3, len(ids))
        distance, local = tree.query(prediction, k=neighbours)
        distance = distance.reshape(len(first), -1)
        local = local.reshape(len(first), -1)
        best = np.full(len(first), -1)
        best_score = np.full(len(first), np.inf)
        for column in range(distance.shape[1]):
            ok = local[:, column] < len(ids)
            chosen = np.where(ok, ids[np.minimum(local[:, column], len(ids) - 1)], -1)
            sigma_det = np.array(
                [detections[k].sigma_arcsec if k >= 0 else 1.0 for k in chosen]
            )
            gate = LINK_GATE_SIGMA * np.hypot(sigma_det, sigma_pred)
            score = distance[:, column] / gate
            better = ok & (score <= 1.0) & (score < best_score)
            best = np.where(better, chosen, best)
            best_score = np.where(better, score, best_score)
        members[:, frame] = best
    return [tuple(int(v) for v in row) for row in members]


def _frame_index(
    detections: list[Detection], pool: list[int]
) -> dict[int, tuple[np.ndarray, np.ndarray, np.ndarray]]:
    grouped: dict[int, list[int]] = {}
    for index in pool:
        grouped.setdefault(detections[index].frame, []).append(index)
    return {
        frame: (
            np.array(ids),
            np.array([[detections[i].east, detections[i].north] for i in ids]),
            np.array([detections[i].sigma_arcsec for i in ids]),
        )
        for frame, ids in grouped.items()
    }


def _refine(
    detections: list[Detection],
    index: dict[int, tuple[np.ndarray, np.ndarray, np.ndarray]],
    times: np.ndarray,
    members: tuple[int, ...],
) -> list[int] | None:
    """Refit a candidate and re-collect detections using the fit's own prediction error."""
    chosen = [m for m in members if m >= 0]
    for _ in range(3):
        if len(chosen) < LINK_MIN_DETECTIONS:
            return None
        fit = _group_fit(detections, chosen, times)
        updated: list[int] = []
        for frame, (ids, points, sigmas) in index.items():
            x, y, sigma_pred = predict(fit, times[frame])
            score = np.hypot(points[:, 0] - x, points[:, 1] - y) / (
                LINK_GATE_SIGMA * np.hypot(sigmas, sigma_pred)
            )
            best = int(np.argmin(score))
            if score[best] <= 1.0:
                updated.append(int(ids[best]))
        updated.sort()
        if updated == sorted(chosen):
            break
        chosen = updated
    return chosen if len(chosen) >= LINK_MIN_DETECTIONS else None


def _resolve_conflicts(
    detections: list[Detection], tracks: list[Track], times: np.ndarray
) -> None:
    """Hungarian assignment where several tracks claim one detection in a frame."""
    claims: dict[int, list[int]] = {}
    for t, track in enumerate(tracks):
        for member in track.members:
            claims.setdefault(member, []).append(t)
    contested = {m: ts for m, ts in claims.items() if len(ts) > 1}
    if not contested:
        return
    by_frame: dict[int, list[int]] = {}
    for member in contested:
        by_frame.setdefault(detections[member].frame, []).append(member)
    drops: dict[int, set[int]] = {}
    for frame, members in by_frame.items():
        involved = sorted({t for m in members for t in contested[m]})
        unassigned = 1e6
        cost = np.full((len(involved), len(members) + len(involved)), 1e9)
        for r, t in enumerate(involved):
            cost[r, len(members) + r] = unassigned
            x, y, sigma_pred = predict(tracks[t].fit, times[frame])
            for c, m in enumerate(members):
                if t in contested[m]:
                    d = detections[m]
                    cost[r, c] = (
                        np.hypot(d.east - x, d.north - y)
                        / np.hypot(d.sigma_arcsec, sigma_pred)
                    ) ** 2
        rows, cols = linear_sum_assignment(cost)
        winners = {int(r): int(c) for r, c in zip(rows, cols, strict=True)}
        for r, t in enumerate(involved):
            for c, m in enumerate(members):
                if t in contested[m] and winners.get(r) != c:
                    drops.setdefault(t, set()).add(m)
    for t, removed in drops.items():
        tracks[t].members = [m for m in tracks[t].members if m not in removed]


def _valid(
    detections: list[Detection], members: list[int], times: np.ndarray, fit: dict
) -> bool:
    return (
        len(members) >= LINK_MIN_DETECTIONS
        and _distinct_times(detections, members, times) >= LINK_MIN_DETECTIONS
        and fit["chi2_dof"] <= LINK_CHI2_DOF_MAX
    )


def link_tracks(
    detections: list[Detection],
    pool: list[int],
    times: np.ndarray,
    max_rate: float = LINK_MAX_RATE_ARCSEC_HR,
) -> tuple[list[Track], int, bool]:
    """Velocity-gated linking: seed with pairs, predict, extend, fit, prune."""
    first, second, fallback = _seed_pairs(detections, pool, times, max_rate)
    seeds = len(first)
    if fallback:
        first, second = _cluster_seeds(detections, first, second, times)
    if not len(first):
        return [], seeds, fallback
    extended = _extend(detections, pool, times, first, second)
    unique = {tuple(m for m in row if m >= 0) for row in extended}
    index = _frame_index(detections, pool)
    found: dict[tuple[int, ...], Track] = {}
    for row in unique:
        if len(row) < LINK_MIN_DETECTIONS:
            continue
        refined = _refine(detections, index, times, row)
        if refined is None:
            continue
        refined = tuple(refined)
        if refined in found:
            continue
        fit = _group_fit(detections, list(refined), times)
        if _valid(detections, list(refined), times, fit):
            found[refined] = Track(list(refined), False, fit)
    ranked = sorted(found.values(), key=lambda t: (-len(t.members), t.fit["chi2_dof"]))
    accepted: list[Track] = []
    for track in ranked:
        members = set(track.members)
        # A track that mostly repeats a better one is the same object linked from another seed.
        if any(
            len(members & set(other.members))
            > 0.5 * min(len(members), len(other.members))
            for other in accepted
        ):
            continue
        accepted.append(track)
    _resolve_conflicts(detections, accepted, times)
    survivors = []
    for track in accepted:
        if len(track.members) < LINK_MIN_DETECTIONS:
            continue
        track.fit = _group_fit(detections, track.members, times)
        if _valid(detections, track.members, times, track.fit):
            survivors.append(track)
    return survivors, seeds, fallback


def link_fixed_radius(
    detections: list[Detection],
    pool: list[int],
    times: np.ndarray,
    radius_arcsec: float,
) -> list[Track]:
    """Baseline for the ablation: chain nearest neighbours in consecutive frames within one radius."""
    by_frame: dict[int, list[int]] = {}
    for index in pool:
        by_frame.setdefault(detections[index].frame, []).append(index)
    order = sorted(by_frame, key=lambda f: times[f])
    chains = [[i] for i in by_frame.get(order[0], [])] if order else []
    for frame in order[1:]:
        ids = by_frame[frame]
        points = np.array([[detections[i].east, detections[i].north] for i in ids])
        tree = KDTree(points)
        used: set[int] = set()
        for chain in chains:
            tail = detections[chain[-1]]
            distance, local = tree.query([tail.east, tail.north])
            if (
                distance <= radius_arcsec
                and ids[local] not in used
                and times[frame] > times[tail.frame]
            ):
                chain.append(ids[local])
                used.add(ids[local])
        chains += [[i] for i in ids if i not in used]
    tracks = []
    for chain in chains:
        if len(chain) >= LINK_MIN_DETECTIONS:
            fit = _group_fit(detections, chain, times)
            tracks.append(Track(chain, False, fit))
    return tracks


def associate(
    frames: list[FrameData],
    per_frame: list[list[Detection]],
    center: tuple[float, float],
    max_rate: float = LINK_MAX_RATE_ARCSEC_HR,
    remove_stationary: bool = True,
    strategy: str = "gated",
    fixed_radius_arcsec: float = 12.4,
) -> Linked:
    plane = TangentPlane(*center)
    detections, scale = project(frames, per_frame, plane)
    times = frame_times_hr(frames)
    coverage = Coverage(frames, plane)
    offsets = np.zeros((len(frames), 2))
    registration = np.full(len(frames), DETECTION_REGISTRATION_SIGMA_PIXELS * scale)
    groups: list[list[int]] = []
    if detections:
        groups = stationary_groups(detections, coverage, times)
        # Remove each frame's measured translation, refresh uncertainties, then regroup.
        offsets, registration = measure_registration(
            detections, groups, len(frames), scale
        )
        for d in detections:
            d.east -= offsets[d.frame, 0]
            d.north -= offsets[d.frame, 1]
            d.sigma_arcsec = float(
                np.hypot(d.sigma_pixels * scale, registration[d.frame])
            )
        groups = stationary_groups(detections, coverage, times)
    tracks: list[Track] = []
    in_group: set[int] = set()
    for members in groups:
        fit = _group_fit(detections, members, times)
        center_e = float(np.median([detections[i].east for i in members]))
        center_n = float(np.median([detections[i].north for i in members]))
        tracks.append(
            Track(
                members,
                True,
                fit,
                int(coverage.count(np.array([center_e]), np.array([center_n]))[0]),
            )
        )
        in_group.update(members)
    pool = [
        i for i in range(len(detections)) if not (remove_stationary and i in in_group)
    ]
    seeds, fallback = 0, False
    if strategy == "fixed":
        moving = [
            t
            for t in link_fixed_radius(detections, pool, times, fixed_radius_arcsec)
            if t.fit["motion_significance"] >= MOTION_MIN_SIGNIFICANCE
        ]
    else:
        moving, seeds, fallback = link_tracks(detections, pool, times, max_rate)
    for track in moving:
        centers = [detections[i] for i in track.members]
        track.covering_frames = int(
            coverage.count(
                np.array([np.mean([d.east for d in centers])]),
                np.array([np.mean([d.north for d in centers])]),
            )[0]
        )
    return Linked(
        detections,
        times,
        tracks + moving,
        registration,
        offsets,
        scale,
        seeds,
        fallback,
        pool,
    )


def track_frames(linked: Linked, track: Track) -> list[int]:
    return [linked.detections[i].frame for i in track.members]


def summary(linked: Linked) -> dict[str, Any]:
    stationary = sum(t.stationary for t in linked.tracks)
    return {
        "detections": len(linked.detections),
        "stationary_tracks": stationary,
        "moving_tracks": len(linked.tracks) - stationary,
        "seeds": linked.seeds,
        "fallback": linked.used_fallback,
        "registration_sigma_arcsec": [
            round(float(v), 3) for v in linked.registration_sigma_arcsec
        ],
    }
