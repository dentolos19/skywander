import { createFileRoute } from "@tanstack/react-router";

import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/")({ component: App });

function App() {
  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <div className="flex max-w-lg flex-col items-start gap-4">
        <h1 className="text-3xl font-semibold tracking-tight">Space Tekong</h1>
        <p className="text-muted-foreground">Explore how the sky changes over time with SPHEREx observations.</p>
        <Button asChild>
          <a href="https://www.spaceappschallenge.org/2026/challenges/planet-x-and-spherex/">View the challenge</a>
        </Button>
      </div>
    </main>
  );
}
