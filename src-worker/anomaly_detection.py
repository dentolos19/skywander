"""Stage C: describe every track and rank how unusual each one is, without labels."""

import numpy as np
from config import RANKER_SEEDS
from scipy.stats import rankdata
from sklearn.ensemble import IsolationForest
from sklearn.neighbors import LocalOutlierFactor
from sklearn.preprocessing import RobustScaler
from track_association import Linked, Track

FEATURES = [
    "motion_significance",
    "speed",
    "baseline_hr",
    "chi2_dof",
    "n_det",
    "det_fraction",
    "mean_snr",
    "snr_scatter",
    "mean_compact",
    "compact_scatter",
    "flag_fraction",
    "mean_valid",
    "min_edge",
    "pos_sigma",
]
# Heavy-tailed and non-negative: compress with log1p before scaling.
LOG_FEATURES = {
    "motion_significance",
    "speed",
    "baseline_hr",
    "chi2_dof",
    "n_det",
    "mean_snr",
    "snr_scatter",
    "compact_scatter",
    "min_edge",
    "pos_sigma",
}
RANKERS = ("motion", "robust", "iforest", "lof")
MAD_TO_SIGMA = 1.4826
TOP_FEATURES = 3


def track_features(linked: Linked) -> list[dict[str, float]]:
    rows = []
    for track in linked.tracks:
        members = [linked.detections[i] for i in track.members]
        times = linked.times_hr[[d.frame for d in members]]
        snr = np.array([d.snr for d in members])
        compact = np.array([d.compactness for d in members])
        rows.append(
            {
                "motion_significance": track.fit["motion_significance"],
                "speed": track.fit["speed"],
                "baseline_hr": float(times.max() - times.min()),
                "chi2_dof": track.fit["chi2_dof"],
                "n_det": float(len(members)),
                "det_fraction": min(1.0, len(members) / max(track.covering_frames, 1)),
                "mean_snr": float(snr.mean()),
                "snr_scatter": float(snr.std() / max(snr.mean(), 1e-9)),
                "mean_compact": float(compact.mean()),
                "compact_scatter": float(compact.std()),
                "flag_fraction": float(np.mean([d.flag_fraction > 0 for d in members])),
                "mean_valid": float(np.mean([d.valid_fraction for d in members])),
                "min_edge": float(min(d.edge_distance for d in members)),
                "pos_sigma": float(np.median([d.sigma_arcsec for d in members])),
            }
        )
    return rows


def transform(rows: list[dict[str, float]]) -> np.ndarray:
    matrix = np.array([[row[name] for name in FEATURES] for row in rows], dtype=float)
    for column, name in enumerate(FEATURES):
        if name in LOG_FEATURES:
            matrix[:, column] = np.log1p(np.clip(matrix[:, column], 0, None))
    return matrix


def robust_z(matrix: np.ndarray) -> np.ndarray:
    """(x - median) / (1.4826 * MAD), with fallbacks where a feature is nearly constant."""
    median = np.median(matrix, axis=0)
    scale = MAD_TO_SIGMA * np.median(np.abs(matrix - median), axis=0)
    spread = matrix.std(axis=0)
    scale = np.where(scale > 1e-9, scale, np.where(spread > 1e-9, spread, 1.0))
    return (matrix - median) / scale


def score_rankers(
    rows: list[dict[str, float]], seeds: int = RANKER_SEEDS
) -> dict[str, np.ndarray]:
    """Higher means more anomalous. All tracks, stationary included, define normal."""
    count = len(rows)
    if count == 0:
        return {name: np.empty(0) for name in RANKERS}
    matrix = transform(rows)
    scaled = RobustScaler().fit_transform(matrix)
    z = robust_z(matrix)
    top = np.sort(np.abs(z), axis=1)[:, -TOP_FEATURES:]
    scores = {
        "motion": np.array([row["motion_significance"] for row in rows]),
        "robust": np.sqrt((top**2).sum(axis=1)),
    }
    if count >= 8:
        forests = [
            IsolationForest(
                n_estimators=300, max_samples=min(256, count), random_state=seed
            )
            .fit(scaled)
            .score_samples(scaled)
            for seed in range(seeds)
        ]
        scores["iforest"] = -np.mean(forests, axis=0)
    else:
        scores["iforest"] = scores["robust"].copy()
    if count > 3:
        lof = LocalOutlierFactor(n_neighbors=min(20, count - 1)).fit(scaled)
        scores["lof"] = -lof.negative_outlier_factor_
    else:
        scores["lof"] = scores["robust"].copy()
    return scores


def percentile_rank(score: np.ndarray) -> np.ndarray:
    """0..1 with the most anomalous track at 1."""
    if len(score) == 0:
        return score
    return (rankdata(score, method="average") - 1) / max(len(score) - 1, 1)


PHRASES = {
    "motion_significance": lambda v: f"moves {v:.0f}σ beyond position error",
    "speed": lambda v: f"moves {v:.1f}″ per hour",
    "baseline_hr": lambda v: f"followed over {v:.0f} hours",
    "chi2_dof": lambda v: (
        f"consistent straight-line fit (χ²/dof {v:.1f})"
        if v <= 2
        else f"imperfect straight-line fit (χ²/dof {v:.1f})"
    ),
    "n_det": lambda v: f"detected in {v:.0f} exposures",
    "det_fraction": lambda v: f"found in {v:.0%} of the exposures covering it",
    "mean_snr": lambda v: f"mean SNR {v:.1f}",
    "snr_scatter": lambda v: f"brightness varies by {v:.0%} between exposures",
    "mean_compact": lambda v: f"{v:.2f}× the compactness of that frame's stars",
    "compact_scatter": lambda v: f"compactness varies by {v:.2f} between exposures",
    "flag_fraction": lambda v: (
        "no OVERFLOW/OUTLIER overlap"
        if v == 0
        else f"{v:.0%} of detections touch OVERFLOW/OUTLIER pixels"
    ),
    "mean_valid": lambda v: f"{v:.0%} valid pixels around the source",
    "min_edge": lambda v: f"{v:.0f} px from the nearest edge or invalid pixel",
    "pos_sigma": lambda v: f"position uncertainty {v:.1f}″",
}


def explain(rows: list[dict[str, float]]) -> list[list[str]]:
    """Words for the three features that deviate most from the population."""
    if not rows:
        return []
    z = np.abs(robust_z(transform(rows)))
    explanations = []
    for row, deviations in zip(rows, z, strict=True):
        order = np.argsort(-deviations)[:TOP_FEATURES]
        explanations.append([PHRASES[FEATURES[i]](row[FEATURES[i]]) for i in order])
    return explanations


def rank_tracks(
    linked: Linked, ranker: str
) -> tuple[
    list[dict[str, float]],
    dict[str, np.ndarray],
    dict[str, np.ndarray],
    list[list[str]],
]:
    rows = track_features(linked)
    scores = score_rankers(rows)
    ranks = {name: percentile_rank(value) for name, value in scores.items()}
    if ranker not in scores:
        raise ValueError(f"Unknown ranker {ranker}")
    return rows, scores, ranks, explain(rows)


def moving_indices(tracks: list[Track]) -> list[int]:
    return [i for i, track in enumerate(tracks) if not track.stationary]
