# 0056: Time-boxed known-object lookup for candidates

Status: Accepted. Included in the November 13, 2026 production deployment; the first version-7 request failed during discovery; its cause was not established. See the [rollout record](../deployment.md#integrated-exploration-rollout--november-13-2026). [0057](0057-isolated-candidate-work.md) supersedes the stored-assessment header source and adds enforcement of the wall-clock boundary across retries and blocked reads.
Date: 2026-11-12
Supersedes: None. Restores the JPL lookup of [0022](0022-moving-object-regions.md) for a new purpose.

## Context

The validation rule that separates a known asteroid from an unassociated candidate needs predicted positions of known small bodies at each exposure time. The fixed pipeline asked the JPL Small-Body Identification API once per frame; one lookup took about 27 seconds in local validation. An on-demand attempt has 30 minutes for everything and may hold up to 150 frames, and the service can be slow or unavailable.

Without a lookup, every candidate would read "unassociated", which overstates what was checked.

## Decision

After linking, look up only the exposures that hold detections of candidates passing the fixed rules, whole tracks first in review order, up to 12 exposures and 240 seconds per run. The original implementation used spacecraft state stored with each source assessment without another file read. That input path is superseded by [0057](0057-isolated-candidate-work.md): current detection obtains exact headers from verified cached cutouts, or reacquires those cutouts within the input budget. JPL adds no separate FITS download beyond frame preparation.

Record three outcomes per candidate:

- `matched`: every detected exposure was checked and at least two thirds lie on one object's prediction.
- `no_match`: every detected exposure was checked and no object qualifies.
- `not_completed`: at least one detected exposure was not checked. The candidate is labelled "Unverified candidate", carries a warning, and may name a possible object without claiming a match.

A failed or slow lookup stops further lookups and never fails detection.

## Alternatives considered

- **One lookup per frame, as before.** Rejected: exceeds the attempt for most requests.
- **No lookup in the first release.** Rejected by the user; it would leave every candidate unchecked.
- **Bundle an orbit catalogue and propagate locally.** Rejected: a large dependency and its own accuracy questions.

## Consequences

- The worker calls a third external service. Its limit of V 19 bounds what "no match" means.
- In crowded results, lower-ranked candidates stay `not_completed`.
- Local real-request and lookup outcomes are recorded in [development notes](../development.md#candidate-detection-on-real-regions-november-12-2026).

## References

- [Specification](../specs.md#candidate-detection).
- Code: [known_objects.py](../../src-worker/known_objects.py), [detect_candidates.py](../../src-worker/detect_candidates.py), [candidate_validation.py](../../src-worker/candidate_validation.py).
- [JPL Small-Body Identification API](https://ssd-api.jpl.nasa.gov/doc/sb_ident.html).
