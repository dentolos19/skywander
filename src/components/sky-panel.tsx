import { cn } from "cn";
import { XIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { Button } from "#/components/ui/button";
import {
  PopoverAnchor,
  PopoverClose,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
} from "#/components/ui/popover";

export function SkyPanel({
  children,
  className,
  closeLabel,
  description,
  onCloseAutoFocus,
  title,
}: {
  children: ReactNode;
  className?: string;
  closeLabel?: string;
  description: string;
  onCloseAutoFocus?: ComponentProps<typeof PopoverContent>["onCloseAutoFocus"];
  title: string;
}) {
  return (
    <>
      <PopoverAnchor asChild data-slot={undefined}>
        <span aria-hidden="true" className="pointer-events-none absolute top-0 left-0 h-full w-0" />
      </PopoverAnchor>
      <PopoverContent
        className={cn("dark w-96 max-w-[calc(100vw-2rem)] gap-0 overflow-clip rounded-xl p-4 shadow-xl", className)}
        align="start"
        side="top"
        collisionPadding={16}
        onInteractOutside={(event) => {
          if (event.target instanceof Element && event.target.closest(".sky-tour")) event.preventDefault();
        }}
        onCloseAutoFocus={onCloseAutoFocus}
        aria-label={title}
      >
        <PopoverHeader className="shrink-0 border-b pb-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-1.5">
              <PopoverTitle className="text-base leading-6 font-semibold tracking-tight">{title}</PopoverTitle>
              <PopoverDescription className="text-sm leading-5">{description}</PopoverDescription>
            </div>
            <PopoverClose asChild>
              <Button
                variant="ghost"
                size="icon"
                className="shrink-0"
                aria-label={closeLabel ?? `Close ${title}`}
                data-walkthrough={title === "Analysis" ? "analysis-close" : undefined}
              >
                <XIcon />
              </Button>
            </PopoverClose>
          </div>
        </PopoverHeader>
        {children}
      </PopoverContent>
    </>
  );
}
