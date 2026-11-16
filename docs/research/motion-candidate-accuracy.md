# Motion Candidate Accuracy Research

Date: November 15, 2026.
Scope: Local detector experiments; no claim of real-sky purity. The subsequent production rollout and deferred processing checks are recorded [separately](../deployment.md#production-reliability-rollout--november-15-2026).
Decision: [ADR 0100](../adr/0100-uncertainty-aware-motion-candidates.md).

## Research Findings

The [NASA Space Apps Navigator answer](https://github.com/nasa/spaceapps/discussions/2217) separates motion from brightness/spectral variability. It motivates accessible comparison across epochs; seeing imagery for a benchmark target does not establish a moving-source detection. A constant-velocity, short-window candidate search cannot substitute for stellar proper-motion/parallax measurements or a variability analysis.

[IRSA's product documentation](https://caltech-ipac.github.io/spherex-archive-documentation/spherex-data-products/) describes calibrated image variances, quality flags, spatially varying effective PSFs, and per-pixel spectral calibration. These are relevant measurement inputs. The existing fragment projector already propagates marginal variance using squared interpolation weights, so the detector can reuse its inverse-variance array. Interpolation still introduces covariance that this marginal image does not represent.

[Photutils' PSF-fitting guidance](https://docs.astropy.org/projects/photutils/en/stable/api/photutils.psf.IterativePSFPhotometry.html) explains why an undersampled image needs a pixel-integrated response or effective PSF. Merely evaluating a continuous Gaussian at pixel centers can bias positions. We use an integrated circular Gaussian as an explicitly approximate positional model, without adding a package. It does not replace the official ePSF or a crowded-field deblender.

[SciPy's bounded least-squares solver](https://docs.scipy.org/doc/scipy/reference/generated/scipy.optimize.least_squares.html) provides numerical fitting and a Jacobian. Bounds, rank checks, residuals, and parameter uncertainty are part of the acceptance policy. The Jacobian covariance remains approximate under resampling correlations and model mismatch.

The [Pan-STARRS MOPS paper](https://arxiv.org/abs/1302.7281) evaluates discovery processing against simulated populations and discusses the impact of observing conditions and false detections. Its published efficiency is not transferable to this application. It supports measuring this detector on its own image quality, cadence, masks, and search limits.

## Implemented Changes

- Noise uses the larger of the empirical background scatter and propagated per-pixel standard deviation. Missing/nonpositive variance is masked. Empirical noise remains available for explicitly supplied frames without a variance image.
- Positions fit a pixel-integrated Gaussian plus local background in a 5×5 aperture. The optimizer is bounded to 50 evaluations. Boundary or rank-deficient solutions are rejected. Accepted fits require reduced chi-square at most 5 and positional uncertainty below one pixel; uncertainty includes a 0.05-pixel floor and is inflated for residual excess. These are initial, inspectable quality gates, not a calibrated error guarantee.
- Invalid source fits are excluded before stationary grouping and linking. This prevents a failed fit with a huge uncertainty from connecting unrelated sources. Fits rejected by this policy are counted in the run summary.
- Common-motion matching replaces the fixed 1 arcsec/hour floor with a positional floor divided by the observed time baseline, combined with fitted velocity uncertainties. It retains the existing minimum group size and artifact interpretation.
- A two-component velocity fit uses the nominal radial-Gaussian screen `max(3, sqrt(2 log(max(seeds,1)/0.01)))`. This follows the chi-square(2) survival form in [SciPy's distribution reference](https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.chi2.html). Source selection, adaptive linking, and systematic errors violate ideal assumptions, so the screen is not a validated 1% false-discovery rate.
- A second motion fit allows an independent positional intercept for each detector band. If within-band time variation cannot constrain velocity, or supported motion is insignificant/inconsistent, the track is insufficient evidence. This tests broad inter-detector offsets; it cannot exclude every within-band color or blending bias.
- A stationary-counterpart screen checks whether the fitted path is made of different fixed sources. At least two and at least half of its positions must recur in another exposure in overlapping bands while the fitted mover is more than two pixels and three combined positional standard deviations away. Such a track is artifact-suspect. One background-star crossing is insufficient to reject a track. This is a confusion screen, not a crowded-field deblender.
- Candidate version 3.0.0 has a separate product identity. Existing image products retain version 2, and their cached products remain reusable. Public scores are explicitly review rankings, not probabilities.

## Measurement Protocol

Use `tests/benchmark_candidates.py` to freeze input images and injection truth before comparing versions. A manifest contains region coordinates, pixel scale, start/end instants, and native FITS paths with SHA-256 checksums. Only local cached data are read. The generator aligns calibrated exposures, retains variance and masks, injects one source per case, and creates stationary replays from a real image with controlled translations and independent added noise. No database, live discovery, catalog service, production worker, or supervised training is used.

The standard small grid tests requested peak SNR 5, 10, and 20, and speeds 0.05, 0.5, 2, and 10 arcsec/hour. Some cells cannot supply three covered exposures and are omitted explicitly. Injected flux omits a separate source Poisson component and cannot represent all spectral/PSF changes. Stationary replays are controlled null experiments, not a labeled real-sky population. Positional comparisons pair only the same injection/frame with an accepted nearby centroid in both versions; report that conditional sample size alongside recovery rather than treating rejected positions as precise measurements.

A recovered injection must reach a review-eligible status, match the true position within a fixed 0.5 pixel at three distinct times, and agree with the injected velocity within the stated relative/positional tolerance. Growing a reported uncertainty cannot make this match criterion easier. The existing evaluation helper now uses the same criterion rather than counting any linked track, including rejected tracks, as recovered.

Report each SNR/rate cell as recovered/attempted. Report source-position error separately from track recovery, and null replay alerts separately from unconfirmed real tracks. The small, correlated experiments cannot establish a population accuracy percentage or a discovery probability.

## Local Results — November 15, 2026

Baseline: detector 2.2.1 at commit `c249c03a2bc34523ffbd375a8f1a9f2e63dadcae`. Updated: the uncommitted local 3.0.0 implementation. Both ran on identical frozen case arrays using Python 3.13.12, NumPy 2.5.4, and SciPy 1.18.1. No external catalog or live processing job was involved.

| Controlled Sample                                                  | Accepted Injection Recovery, Before → After | Paired Median Position Error, Pixels | Paired Positions | Stationary Replay Alerts, Before → After |
| ------------------------------------------------------------------ | ------------------------------------------- | ------------------------------------ | ---------------- | ---------------------------------------- |
| Northern field: 10 QR3 exposures, July 20–23, 2026; seed 9421.     | 1/20 → 6/20.                                | 0.1693 → 0.0725.                     | 105.             | 4 → 0 across two replays.                |
| Southern field: three QR3 exposures, April 17–21, 2026; seed 8037. | 5/14 → 5/14.                                | 0.0732 → 0.0593.                     | 30.              | 0 → 0 across two replays.                |
| Southern repeat with seed 17591, frozen after the final rules.     | 3/14 → 3/14.                                | 0.0965 → 0.0382.                     | 26.              | 1 → 0 across two replays.                |

The northern field is centered at RA 262.182166°, Dec 68.990856°, width 0.15°; the southern field at RA 330.587508°, Dec −56.847455°, width 0.1°. Both use 6.2-arcsecond pixels. These are surrounding fields, not identified moving benchmark stars. The repeat reuses the southern images and is not an independent sky-field holdout. The first two samples informed debugging; only the repeat's noise/injection realization was unseen when the final rules were fixed.

The intermediate southern run exposed one spurious trajectory chaining stationary stars. The counterpart screen removed it and the northern false alerts while preserving the measured injection recoveries. Its improvement on these controls does not imply zero false alerts on the sky. The approximately 57% lower northern paired position error is conditional on centroid acceptance in both versions; it is not a claim of absolute astrometric calibration or survey-wide accuracy.

No SNR-5 or 0.05-arcsec/hour injections reached the review queue in these small samples. Recovery remains incomplete even at higher SNR. Existing peak/pair-seeding thresholds, masks, cadence, confusion, and the conservative fit screens remain important sensitivity limits. The detector still needs broader labeled-sky and native-ePSF evaluation before scientific discovery claims.

Frozen case/archive identities, respectively:

- Northern: `ff61d70dca918ae341048494122ddd7a1f6d15c3e6632aa26dff7532973457d7` / `4d4dc8557f0913ceaa2505276e3cf39a692ab9a29b6093f1ff189ca26b324106`.
- Southern: `8cf85db34f55dddd1e102e39d773b6e82b5512d58565f8a38820791ce38df754` / `d375590cf8ff90a5c16b8f60e9e566a0f1cc787c2b373efccbada4abf21dd296`.
- Southern repeat: `061528c1455db7f2f4ce91c9be446c0c3d15213ef0852432025df0edf7b21465` / `b9586d1ee15089415b6fa5ecb7e95142f0714a654557e284165ab1f0756073c1`.

Raw local result files are `.tmp/detector-accuracy/{north,south}-{baseline-final,final}.json` and `.tmp/detector-accuracy/validation-{baseline,final}.json`. They retain every attempted SNR/rate cell and individual outcome; local source/image artifacts are not repository fixtures. The reproducible benchmark now records input-image and manifest hashes too. These experiments do not change production or establish a production rollout.

## Reproduction

The source manifest is an operator-supplied JSON file, for example:

```json
{
  "region": {
    "id": "local-field",
    "ra": 262.182166,
    "dec": 68.990856,
    "size_deg": 0.15,
    "pixel_scale_arcsec": 6.2,
    "start": "2026-07-20T00:00:00+00:00",
    "end": "2026-07-24T00:00:00+00:00"
  },
  "sources": [{ "path": ".tmp/public-source.fits", "sha256": "REPLACE_WITH_SHA256" }]
}
```

Supply at least three independent real exposure files. Keep their observations within the manifest bounds. A generated case set records source/archive checksums, the random seed, and its generator version. Freeze it once; run both versions against that identical set:

```sh
uv run --locked python tests/benchmark_candidates.py --prepare .tmp/manifest.json .tmp/cases.json
uv run --locked python tests/benchmark_candidates.py .tmp/cases.json .tmp/current-results.json
PYTHONPATH=.tmp/baseline/src-worker uv run --locked python tests/benchmark_candidates.py .tmp/cases.json .tmp/baseline-results.json
```

An isolated baseline checkout can be read from Git without changing branches. Keep its code under `.tmp/baseline`; the `PYTHONPATH` invocation selects that detector while retaining the same benchmark and truth criteria. Do not compare results generated from different injected-image archives.

## Remaining Limits

Native ePSF fitting, calibrated inter-pixel covariance, labeled known-mover recovery across more fields, and broader null controls remain future work. The 31-day request bound, linear-motion model, per-frame detection threshold, masks, and finite source/seed/time budgets still limit sensitivity. These improvements do not demonstrate detection of the five named targets' actual proper motion, parallax, or variability.
