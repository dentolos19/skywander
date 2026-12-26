# Backend Operations

How to diagnose the Python containers and look after the observation index. Read [Backend](../../src/backend/README.md) before changing the code.

## Container Failure Recovery

Capacity and restart failures are retried for up to 15 minutes with growing delays. Other startup and health failures stop after three in a row, and the visitor retries the request. Container logs are in Workers Logs, where expected capacity and restart events are warnings and final failures are errors.

| Symptom                                       | What to Do                                                                                                                                                                                    |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Maximum running instances exceeded            | Wait for the retries; queued work is kept. If it persists, compare the running instances with the limit of ten. Do not add instance names or raise the public quotas.                         |
| Concurrency block waited too long             | The app keeps start and stop calls outside these blocks, but the Container SDK has its own. Look for the failing callback in the logs.                                                        |
| Container unavailable or restarting           | Wait, then retry the saved job from Regions instead of submitting it again.                                                                                                                   |
| Index health cannot be confirmed              | The next hourly run continues from the checkpoint, and an interrupted claim expires after 15 minutes. If it repeats, check the container's health, the database, and the partition's `error`. |
| HTTP 503 from region estimates                | IRSA failed and the index is unreachable or incomplete. Check the index status below. Never mark a partition complete to clear the error.                                                     |
| HTTP 502 from Gaia or AllWISE overlays        | The catalog is down, and Gaia's mirror was already tried. SPHEREx imagery is not affected.                                                                                                    |
| Spectrum capacity, timeout, or archive errors | 503 is the container, 502 is the archive, and 429 is a busy container. After a timeout, try fewer dates.                                                                                      |
| Exit code 143                                 | Expected during a rollout. Investigate it at other times.                                                                                                                                     |

## Observation Index

An hourly job runs one batch of about eight minutes, but only while something is unread or older than six days. A new planning period of about 11,000 files takes two or three batches, and checking an unchanged one takes seconds. See [ADR 0127](../decisions/0127-hourly-index-runs-while-behind.md). To run a batch locally, see [Local Development](development.md#backend).

Check its progress in the D1 console:

```sql
SELECT release, count(*) AS partitions,
       count(*) FILTER (WHERE published_scan IS NOT NULL AND scanning IS NULL) AS finished
FROM spherex_partitions GROUP BY release;
SELECT prefix, cursor IS NOT NULL AS resumable, error
FROM spherex_partitions WHERE error IS NOT NULL;
```

One object that always fails blocks its partition until someone acts, and the other partitions go first. `observation_index.py` has options for this, which work only inside the container because they need the data bridge:

- `--prefix` retries one partition at once instead of after its five-minute wait.
- `--sources` reads a JSON array of up to 1,000 S3 keys and adds their verified metadata to unfinished scans. The index stays incomplete, and normal scanning later confirms or removes them. See [ADR 0084](../decisions/0084-explicit-observation-source-bootstrap.md).
- `--loop` runs batch after batch, and `--workers` sets 1 to 16 header readers.

## Testing the Spectrum Image

This runs the production image without the app. A spectrum of 46 exposures took about a minute on a laptop.

```sh
docker build -f src/backend/Dockerfile -t skywander-spectrum .
docker run --rm -p 18080:8080 -e SKYWANDER_DATA_URL=http://127.0.0.1:1 skywander-spectrum
curl "http://localhost:18080/spectrum?ra=270&dec=66.56&start=2026-09-01&end=2026-09-15"
```
