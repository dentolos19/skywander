# Agent Instructions

## Documentation and specifications

- Read relevant docs before changing behavior. Use the current code, configuration, and tests as evidence of what is implemented.
- Update affected docs and specs alongside implementation changes as the task progresses. Do not leave documentation for a separate follow-up task.
- When changing a feature or workflow, update the affected guided walkthrough in the same task, including its steps, simple explanations, action-completion events, targets, and unavailable-data paths. Keep both mode tours accurate, interactive, and reachable from the getting-started cards and menu; do not leave walkthrough updates for a follow-up task.
- Keep ADRs focused on what was decided and why that approach fits better than the alternatives, including tradeoffs. Keep specs focused on how to implement and verify the chosen approach, including behavior, components, interfaces, data flow, and tests. Link the spec to its ADR instead of duplicating the rationale.
- Update `docs/specs.md` for product behavior, implementation plans, and acceptance checks, `docs/development.md` for setup and viewer usage, `src-worker/README.md` for pipeline configuration and operations, and `docs/standards.md` for contracts and workflow rules. Keep `CONTEXT.md` terminology and `docs/challenge.md` product direction consistent.
- Write an ADR during any task that introduces or changes a significant architecture decision, including system boundaries, dependencies, data/storage models, public contracts, deployment, security, or reliability. Follow [the ADR guide](docs/adr/README.md) and [template](docs/adr/template.md), based on [adr.github.io](https://adr.github.io/). Keep one decision per sequentially numbered record. Include status, date, context, decision and rationale, real alternatives, and consequences.
- Read related ADRs first. Keep proposed decisions proposed until chosen within the task's authorized scope; do not invent approval or rationale. When replacing an accepted decision, create a new ADR and link both records as superseding/superseded. Preserve the old decision and rationale. Ordinary fixes or styling changes that retain the architecture need only the affected docs/specs.
- Distinguish implemented behavior, planned work, and verified rollout status. Date validation results and name their environment. Do not claim production publication, deployment, or checks that were not verified.
- Before finishing, check documentation links, commands, paths, API and URL parameters, and cross-document consistency against the final change. If no docs need updating, state why in the task summary.

## Effect

This repository uses the Effect Typescript library.

Before writing any Effect code, first read `node_modules/effect/AGENTS.md`
**completely**, and follow the links in the file when required.

If you need to learn more about particular Effect apis and concepts that the
guide doesn't cover, search through the source code in `node_modules/effect/src`.
