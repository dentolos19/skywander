import { cn } from "cn";
import { XIcon } from "lucide-react";
import { type ComponentProps, type ReactNode, type Ref, useRef } from "react";

import { Button } from "#/components/ui/button";
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
} from "#/components/ui/popover";

/**
 * A popover for sky panels. Presses on the guided walkthrough never dismiss it, and a `persistent` panel ignores
 * outside presses and focus entirely so its owner decides when it closes.
 */
export function SkyPopover({
  persistent,
  onOpenChange,
  ...props
}: ComponentProps<typeof Popover> & { persistent?: boolean }) {
  return (
    <Popover
      {...props}
      onOpenChange={(open, details) => {
        if (details.reason === "outside-press" || details.reason === "focus-out") {
          const target = details.event.target;
          if (persistent || (target instanceof Element && target.closest(".sky-tour"))) {
            details.cancel();
            return;
          }
        }
        onOpenChange?.(open, details);
      }}
    />
  );
}

export function SkyPanel({
  children,
  className,
  closeLabel,
  closeTarget,
  description,
  finalFocus,
  keepMounted,
  inert,
  ref,
  showDescription = false,
  title,
}: {
  children: ReactNode;
  className?: string;
  closeLabel?: string;
  closeTarget?: string;
  description: string;
  finalFocus?: ComponentProps<typeof PopoverContent>["finalFocus"];
  keepMounted?: boolean;
  inert?: boolean;
  ref?: Ref<HTMLDivElement>;
  showDescription?: boolean;
  title: string;
}) {
  // Panels open from the left edge of the toolbar rather than from their own trigger.
  const anchor = useRef<HTMLSpanElement>(null);
  return (
    <>
      <span ref={anchor} aria-hidden="true" className="pointer-events-none absolute top-0 left-0 h-full w-0" />
      <PopoverContent
        ref={ref}
        inert={inert}
        keepMounted={keepMounted}
        anchor={anchor}
        className={cn("dark w-96 max-w-[calc(100vw-2rem)] gap-0 overflow-clip rounded-xl p-4 shadow-xl", className)}
        align="start"
        side="top"
        collisionPadding={16}
        finalFocus={finalFocus}
        aria-label={title}
      >
        <PopoverHeader className="shrink-0 border-b pb-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-1.5">
              <PopoverTitle className="text-base leading-6 font-semibold tracking-tight">{title}</PopoverTitle>
              <PopoverDescription className={showDescription ? "text-sm leading-5" : "sr-only"}>
                {description}
              </PopoverDescription>
            </div>
            <PopoverClose
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  className="-mt-1 -mr-1 shrink-0"
                  aria-label={closeLabel ?? `Close ${title}`}
                  data-walkthrough={closeTarget}
                />
              }
            >
              <XIcon />
            </PopoverClose>
          </div>
        </PopoverHeader>
        {children}
      </PopoverContent>
    </>
  );
}
