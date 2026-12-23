import { type ErrorComponentProps, useRouter } from "@tanstack/react-router";

import { Button, buttonVariants } from "#/components/ui/button";
import { cn } from "#/lib/utils";

export default function ErrorPage({ reset }: ErrorComponentProps) {
  const router = useRouter();

  return (
    <main className="dark flex min-h-svh flex-col items-center justify-center gap-6 bg-[#030816] p-6 text-center text-foreground">
      <div className="flex max-w-sm flex-col gap-2">
        <h1 className="text-lg font-semibold tracking-tight">Something Went Wrong</h1>
        <p className="text-sm leading-6 text-muted-foreground">
          This page failed to load. Try again, or return to the home page. If you opened a link, it may be incomplete.
        </p>
      </div>
      <div className="flex gap-3">
        <Button
          className="h-10 px-4"
          onClick={() => {
            void router.invalidate();
            reset();
          }}
        >
          Try Again
        </Button>
        <a href="/" className={cn(buttonVariants({ variant: "outline" }), "h-10 px-4")}>
          Home
        </a>
      </div>
    </main>
  );
}
