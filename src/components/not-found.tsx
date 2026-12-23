import { buttonVariants } from "#/components/ui/button";
import { cn } from "#/lib/utils";

export default function NotFound() {
  return (
    <main className="dark flex min-h-svh flex-col items-center justify-center gap-6 bg-[#030816] p-6 text-center text-foreground">
      <div className="flex max-w-sm flex-col gap-2">
        <h1 className="text-lg font-semibold tracking-tight">Page Not Found</h1>
        <p className="text-sm leading-6 text-muted-foreground">The page you are looking for does not exist.</p>
      </div>
      <a href="/" className={cn(buttonVariants(), "h-10 px-4")}>
        Home
      </a>
    </main>
  );
}
