# 0110. Reference Material Folder

- Status: Accepted
- Date: 2026-11-22

## Context

The documentation guidelines allow only `decisions/`, `guides/`, and `plans/` under `docs/`. Tekong also has material that fits none of them: the official Space Apps challenge text, the team profile, the original on-demand integration plan and its research, the motion-candidate accuracy study, and detailed feature specifications and engineering standards that are too long for `PRODUCT.md` or `AGENTS.md`.

## Decision

Add `docs/references/` for reference material that is neither a decision, a how-to guide, nor work in progress. It holds `challenge.md`, `team.md`, `specifications.md`, `standards.md`, `on-demand-spherex-plan.md`, and `motion-candidate-accuracy.md`. `PRODUCT.md` summarizes the product and links to the detailed specifications; `AGENTS.md` links to the standards.

### Alternatives Considered

Deleting the material would lose the verbatim challenge text, research findings, and detailed contracts that the code and decisions still cite. Folding the specifications into `PRODUCT.md` would make it too long to read first. Keeping the files directly in `docs/` would break the folder rules without a clear home.

## Consequences

Reference files must stay current like any other document, but dated progress logs and rollout narratives stay out of them. When a reference grows into a recurring task, move it to `docs/guides/`. When a specification describes unfinished work, move it to `docs/plans/`.
