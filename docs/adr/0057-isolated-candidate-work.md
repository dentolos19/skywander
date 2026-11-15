# 0057: Isolate Optional Candidate Work From Imagery

Status: Accepted. Included in the November 13, 2026 production deployment; the first version-7 request failed during discovery; its cause was not established. See the [rollout record](../deployment.md#integrated-exploration-rollout--november-13-2026). The exclusion of all optional image uploads is extended by [0058](0058-candidate-exposure-cutouts.md) for bounded investigation cutouts after required imagery assets.
The inline search lifecycle is superseded by [0093](0093-on-demand-candidate-searches.md). Bounded preview preparation remains in the region worker; candidate searches have independent product jobs.

Date: 2026-11-12
Supersedes: The inline execution and private detection-frame storage portions of [0054](0054-request-scoped-candidate-detection.md), and the stored-assessment header source in [0056](0056-time-boxed-known-object-lookup.md).

## Context

The merge review reproduced detection-frame upload failures that aborted valid imagery assessments, scientific computation that exceeded its deadline, and JPL retries that consumed the publication reserve. Checking the clock between frames does not bound native scientific code or a streaming HTTP read. The task authorizes fixing these reliability failures before merging.

## Decision

Run optional preparation and detection in a supervised subprocess after all required imagery assets exist. Derive full-band frames from verified cached cutouts, reacquiring missing cutouts within the existing input budget. Keep those frames in memory and remove optional private uploads. The parent owns publication and kills and reaps detection at its deadline, preserving 120 seconds for publication.

The detector uses its own Postgres session, the existing lease token, the parent's absolute attempt deadline, and the same durable input ledger. It cannot publish a generation. Job supervision cleans up descendants as well as the direct worker. Total JPL timeouts return even if an upstream read remains blocked; that daemon read belongs to the disposable detector process.

This isolates failures without another queue, public API, schema, dependency, or independent job lifecycle. Full-band analysis, scientific version 6, generation-scoped candidates, and fixed validation rules remain.

## Alternatives Considered

- Cooperative clock checks or POSIX alarms alone: Native-library calls can delay Python signal delivery, and alarms are unavailable on Windows. They cannot enforce the publication reserve by themselves.
- Keep detection-frame uploads during assessment: Catching errors still lets optional uploads consume the allowance needed for required snapshot assets.
- Separate detection queue: Adds another lease, publication lifecycle, and delayed-result contract when one bounded child can finish the authorized work.

## Consequences

- Subprocess startup counts against detection's 600 seconds. Deadline expiry records a skipped search rather than failing imagery.
- Cache misses can repeat anonymous input reads, still charged to the 8 GiB request allowance. No optional output competes with imagery's 2 GiB allowance.
- Linux/macOS cleanup uses a process group. Windows uses the system's process-tree termination command; native Windows cancellation still needs platform coverage before claiming parity.
- Search limits and real-data sensitivity must be reported honestly. A capped seed search is incomplete, including an empty clustering result.

## References

- [Specification](../specs.md#candidate-detection), [worker operations](../../src-worker/README.md#candidate-detection), and [development results](../development.md#candidate-detection-on-real-regions-november-12-2026).
- [Worker](../../src-worker/worker.py), [frame preparation](../../src-worker/detection_frames.py), [known objects](../../src-worker/known_objects.py), and [focused regressions](../../tests/test_candidates.py).
