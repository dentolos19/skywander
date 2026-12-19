# 0113. Build shadcn/ui on Base UI

- Status: Accepted
- Date: 2026-12-19

## Context

Tekong's shadcn/ui primitives used the `radix-nova` style on Radix UI. Denizen uses the `base-nova` style on Base UI, and shadcn/ui now offers Base UI as a first-class base. The user chose on December 19, 2026 to migrate.

## Decision

Regenerate the primitives in `src/components/ui/` in the `base-nova` style on `@base-ui/react`, keep Tekong's local changes to Button, Skeleton, Popover, and Slider, and remove `radix-ui`. Call sites use Base UI's APIs: `render` instead of `asChild`, `finalFocus` instead of `onCloseAutoFocus`, `onOpenChange` reasons instead of `onInteractOutside`, `onClick` instead of `onSelect` on menu items, `keepMounted` instead of `forceMount`, and `data-active` on tabs.

### Alternatives Considered

- **Stay on Radix.** It works, but differs from Denizen and from the base shadcn/ui now recommends.

## Consequences

- Menu labels must sit inside a group, or Base UI throws.
- A Radix prop that Base UI lacks, such as `onSelect` on a menu item, still type-checks as a DOM attribute and silently does nothing. Check new call sites against the Base UI documentation.
- Tests that inspected Radix markup now match attributes exactly.

### References

- [Design System](../../DESIGN.md).
- [Base UI](https://base-ui.com/react/overview/quick-start).
