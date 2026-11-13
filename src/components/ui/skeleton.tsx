import { cn } from "cn";
import type { ComponentProps } from "react";

export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  return <div aria-hidden="true" data-slot="skeleton" className={cn("skeleton rounded-md", className)} {...props} />;
}
