# 0065: Compare Dates and Adjust the Display in the Browser with Aladin Layers

Status: Accepted. Verified locally on November 10, 2026 and included in the November 13 [production deployment](../deployment.md#integrated-exploration-rollout--november-13-2026).
Date: 2026-11-10
Comparison amendment, 2026-11-15: [0080](0080-compatible-cross-request-comparison.md) extends visual comparison to server-validated compatible snapshots from other requests. Original implementation details below remain historical.
Exposure arithmetic amendment, 2026-11-15: [0085](0085-visual-exposure-arithmetic.md) adds qualitative browser arithmetic for individual exposure previews; calibrated subtraction remains outside this display contract.
Scientific-product amendment, 2026-11-15: [0088](0088-official-spectral-cube-visualization.md) and [0089](0089-calibrated-epoch-subtraction.md) introduce separate on-demand cube/RGB and calibrated exposure-pair products; the original browser display controls retain their qualitative contract.
Supersedes: None. Extends the request-scoped timeline in [ADR 0039](0039-on-demand-only-viewer.md).

## Context

The challenge asks for a tool that shows "a series of images of that patch like a little video, making it easy to spot moving objects". It also suggests letting users add together or subtract images taken at different times. The viewer currently shows one daily snapshot at a time on a slider. In SPHEREx's 6.2″ pixels, a small moving dot is easy to miss when frames are viewed one at a time.

Prototypes on real SPHEREx frames of asteroid 29 Amphitrite, reviewed by the team on November 10, 2026 ([prototype notes](../development.md#viewing-tool-prototypes-november-10-2026)):

- A two-colour view (date A in red, date B in cyan) made the asteroid's motion obvious as a red and cyan pair, while unchanged stars stayed white.
- Contrast had to pivot on the dark sky level. Brightening from zero washed the background into grey grain. Every adjustment must keep the background black.
- Aladin Lite 3.8.2 reproduced the two-colour view on PNG tiles exported by the worker. It used custom red and cyan colour maps (`addColormap`) with additive blending, and it also supported contrast through low and high cuts, linear/sqrt/asinh/log stretches, and opacity fades. A reversed colour map inverts a single layer but saturates to white under additive blending. Aladin has no sharpening.
- A 1° on-demand request for August 5–11 published two daily snapshots. The August 7 snapshot showed Amphitrite as a 24.5 MJy/sr peak, against a median of 0.36, at its predicted position. Each daily snapshot covered only 5–14% of the region.

## Decision

Implement the comparison and display controls in the viewer, using Aladin image-layer features on the already-published snapshot tiles. They need no new processing, storage, or server work.

- **Compare two dates** of a loaded region: two-colour (A red, B cyan, additive blending), blink, and a fade slider (layer opacities).
- **Display adjustments** that change only how pixels are drawn: contrast through cuts whose low cut is the sky level, a stretch choice, a "hide background noise" control that raises the low cut, and invert for single-date views only.
- **Defaults** match the reviewed prototype: linear stretch, with cuts equivalent to 400% contrast around the sky level.
- **Out of scope for now:** sharpening (no Aladin support) and per-pixel smoothing.

## Alternatives Considered

- **Custom canvas processing, as in the prototype:** full control, including sharpening, but it duplicates Aladin's renderer, works only on a cropped image, and fits poorly with map panning.
- **Server-rendered comparison images:** consistent output, but every pair costs processing and storage.
- **Difference images (B minus A):** removes stars too, so visitors lose context, and SPHEREx's per-exposure wavelength changes leave strong star residuals.

## Consequences

- Visitors can spot movers and tune the view at no server cost. Settings are client state only.
- A comparison needs two published dates that both cover the object. Daily snapshots of a region can be sparse, so the viewer must say when two dates barely overlap.
- Two image layers roughly double tile loading for the compared area.
- Stars can appear tinted when the two dates sampled different wavelengths. The legend explains this.
- Invert is offered only when no comparison is active.
- Implementation findings (November 10, 2026): in Aladin 3.8.2 only the `native` colour map keeps the PNG alpha channel. Single-date, blink, and fade views use it, so the reference sky stays visible where there is no photo. The red and cyan maps draw opaque, so two-colour mode shows black where date A has tiles but no photo. Because a later snapshot already contains the earlier one, blink and fade switch the two dates' opacities instead of laying B over A.

## References

- [Region guidance and viewing tools specification](../specs.md#region-request-guidance).
- [ADR 0039](0039-on-demand-only-viewer.md), [ADR 0035](0035-on-demand-spherex-regions.md).
- [Aladin Lite](https://aladin.cds.unistra.fr/AladinLite/) 3.8.2 `ImageHiPS` colormap, cuts, opacity, and blending options.
