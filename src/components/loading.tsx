import { LoaderCircleIcon } from "lucide-react";

export default function Loading() {
  return (
    <main className="dark flex min-h-svh items-center justify-center bg-[#030816] text-foreground">
      <LoaderCircleIcon role="status" aria-label="Loading" className="size-8 animate-spin motion-reduce:animate-none" />
    </main>
  );
}
