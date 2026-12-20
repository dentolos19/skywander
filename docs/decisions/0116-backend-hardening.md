# 0116. Harden the Backend Container

- Status: Accepted
- Date: 2026-12-20

## Context

The [Security Checks](../guides/security-checks.md) failed on two blocking Semgrep rules in the backend: `src/backend/Dockerfile` ran the worker as root, and `src/backend/discover.py` parsed IRSA query results with the standard library's `xml.etree`, which expands entities from untrusted XML.

## Decision

- **User**: The image runs as an unprivileged `app` user. Only `/app/.tmp`, where the worker writes its certificate bundle, caches, and work directories, belongs to it; the code and the virtual environment stay owned by root. Port 8080 needs no privileges.
- **XML**: `discover.py` parses with `defusedxml`, a new dependency, which rejects entity declarations and otherwise returns the same element tree.

### Alternatives Considered

- **Suppress both findings with `nosemgrep`.** The worker reads XML from the network and needs no root access, so both findings are real.

## Consequences

- Code in the container that writes outside `.tmp` fails with a permission error.
- An IRSA response that declares entities fails as an invalid query result and falls back to the index.
