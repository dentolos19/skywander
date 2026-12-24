# 0124. Hash Visitor Addresses With a Secret Key

- Status: Accepted
- Date: 2026-12-24
- Amends: [ADR 0117](0117-no-infisical.md), which left the app without any secret.

## Context

Processing quotas store a hash of the visitor's IP address in `attempt_history` for up to a day of activity, and the `THROTTLE` binding receives one as its key. Both were plain SHA-256 hashes over the address and a known text, such as the date. There are about four billion IPv4 addresses, so anyone holding the stored values could hash them all and recover the addresses. The user approved adding a secret key on December 24, 2026.

## Decision

- **Keyed Hash**: `hashAddress` in [`http.server.ts`](../../src/lib/http.server.ts) uses HMAC-SHA-256 with `ADDRESS_KEY`. The date or the kind of request stays part of the message, so a visitor's key still changes daily and each limit still counts apart.
- **Generated Key**: `alchemy.run.ts` declares it with Alchemy's `Random`: 32 random bytes, created on a stage's first deploy, kept in state encrypted with `ALCHEMY_PASSWORD`, and bound to the Worker as a secret. Nobody has to create, copy, or store it.
- **No Fallback**: Without the key, a request that needs it fails instead of storing a hash that can be reversed.

### Alternatives Considered

- **A new Infisical project.** It adds a project, a machine identity, and a login for one value that no person or other service needs to know.
- **Deriving the key from `ALCHEMY_PASSWORD`.** It ties the hashes to a credential with another purpose, and rotating one would change the other.

## Consequences

- Hashes from before this change no longer match, so each visitor's hourly allowance starts over once. The old entries are deleted within a day of processing activity by the existing history cleanup.
- Replacing the key has the same effect and loses nothing else.
