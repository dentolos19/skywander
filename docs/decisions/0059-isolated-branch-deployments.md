# 0059. Isolate Branch Deployments In Cloudflare And Neon

- Status: Superseded by 0094
- Date: 2026-11-13
- Superseded by: Preview lifecycle and routing by [0094](0094-production-only-deployments.md), November 15, 2026. The original decision below is retained as history.
- Supersedes: Shared Production targeting for non-main manual deployments in [0021](0021-branch-workflow-concurrency.md) and the fixed Worker identity for all deployment modes in [0026](0026-cloudflare-cli.md).

## Context

The user requested feature/preview branch deployments to Cloudflare and Neon. The existing workflow automatically deploys only `main`, while every manual branch run selects Production. Branch concurrency alone does not isolate the database queue, private imagery, Container pool, or domain.

## Decision

Deploy `main` through the existing Production environment. Deploy every other repository branch through Preview to a separate Cloudflare Worker, its own Container application and Durable Object namespace, and a reusable Neon child branch. Derive bounded resource names from the Git branch plus a hash so slash, case, and truncation differences remain distinct. Only production owns `tekong.dennise.me`. The user selected separate preview subdomains under `dennise.dev`: `tekong-preview-<id>.dennise.dev`. Publish that URL in the Actions summary and GitHub deployment environment.

Retain `cf deploy`, the app-only secrets file, and migrate-before-upload ordering. The preview mode changes resource identities without changing the on-demand worker architecture. Resolve preview storage credentials from the same Neon branch as the database; never reuse production storage credentials. Preserve the branch between pushes rather than resetting its data.

### Alternatives Considered

- Sharing Production services would let experimental migrations and processing modify production state, and the GitHub Production branch policy already restricts deployments to `main`.
- Cloudflare's native preview command has a separate deployment and secret-handling path, with Container limitations. A separately named Worker retains the existing Container deployment and secrets-file contract without changing the runtime.
- Creating a new Neon branch for each commit would discard useful preview state and accumulate more resources.

## Consequences

Feature migrations, queue mutations, and storage writes are isolated from production. Neon copies the parent's existing database and object-storage state at initial creation, including queued work; a preview can process inherited eligible jobs. Previews are public and retain production request quotas, scientific budgets, and the five-container cap per deployment. Multiple previews multiply possible compute use.

Preview credentials and four Actions variables were configured on November 13, 2026; hosted use still requires the workflow changes to be pushed. Cloudflare must manage `dennise.dev` in the deployment account, and its API token must permit Custom Domain/DNS changes for that zone. No resource cleanup automation or expiry is introduced: after a branch is retired, an operator must remove its Cloudflare Worker, Container application, Durable Object resources, and Neon branch. Deleting a Git branch alone does not remove them. Reusing a branch keeps its original database fork point and migration history; incompatible migration histories require an explicit preview reset or recreation. Production rollback and destructive migration constraints remain as recorded in [0027](0027-migrate-before-deployment.md).

### Status Notes

Accepted for Neon branch isolation. Separate Cloudflare Workers and per-branch domain attachment are superseded by [0061](0061-native-worker-previews.md). Hosted preview rollout is pending.

### References

- [Deployment Specification](https://github.com/dentolos19/skywander/blob/5428c80/docs/references/specifications.md#deployment-and-generation-workflows), [Preview Setup](../guides/development.md), and [Workflow](../../.github/workflows/deploy.yml).
- [Cloudflare Configuration](../../cloudflare.config.ts), [Justfile](../../Justfile), and [Deployment Safeguards](../../tests/test_workflow.py).
- [Cloudflare Modes And Prebuilt Deployments](https://developers.cloudflare.com/cf/projects/).
- [Neon Branch Action](https://github.com/neondatabase/create-branch-action), [Environment Pull](https://neon.com/docs/cli/env), and [Branch-Aware Storage](https://neon.com/docs/storage/overview).
