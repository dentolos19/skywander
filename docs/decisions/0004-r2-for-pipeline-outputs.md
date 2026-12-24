# 0004. Store prepared pipeline outputs in Cloudflare R2

- Status: Superseded by 0007
- Date: 2026-10-11

## Context

The web app already used Cloudflare Workers and needed durable access to prepared previews after a processing run ended. The team had a $20 monthly budget and wanted to limit the cost of delivering those previews.

## Decision

Use R2 for prepared outputs. The original rationale favored keeping serving and storage on Cloudflare to avoid the cross-provider preview transfer charges expected with AWS S3. Its S3-compatible interface also allowed the pipeline to use the existing storage client and a local mock.

The original contract used an uploaded manifest as the catalog. ADR 0007 replaced that contract with Postgres and private assets while retaining R2.

### Alternatives Considered

AWS S3 was the recorded alternative. The original decision preferred R2's fit with the existing hosting arrangement and expected transfer costs; it did not record a measured cost comparison.

## Consequences

Storage access and publication remain explicit integration responsibilities. Interrupted uploads can leave unreferenced assets, so catalog visibility must follow successful asset publication. Costs still need measurement against the budget; this decision does not establish current prices or verified monthly usage.

### Status Notes

Superseded. [ADR 0007](0007-automated-sky-catalog.md) replaced the publication contract on 2026-10-08. [ADR 0013](0013-dedicated-atlas-bucket.md) records Neon storage and dedicated atlas placement on 2026-10-17. Date note: Original decision date not recorded; documentation revised 2026-10-11.

### References

- [System and operations](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#system-and-operations).
- [Historical source and publication behavior](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#historical-source-and-publication-behavior).
- [Current observation storage contract](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#observation-catalog-and-source-contracts).
