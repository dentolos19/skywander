import { useEffect, useState } from "react";

/** Steps through the frames of one exposure strip, and tracks whether its image has loaded. */
export function useExposurePlayback(count: number) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [image, setImage] = useState<"loading" | "loaded" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const loaded = image === "loaded";

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const change = () => {
      setReduced(preference.matches);
      if (preference.matches) setPlaying(false);
    };
    const visibility = () => {
      if (document.hidden) setPlaying(false);
    };
    change();
    preference.addEventListener("change", change);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      preference.removeEventListener("change", change);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);

  useEffect(() => {
    if (!playing || !loaded || reduced || count < 2) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setIndex((current) => (current + 1) % count);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [playing, loaded, reduced, count]);

  return {
    attempt,
    count,
    image,
    index,
    playing,
    reduced,
    fail: () => {
      setImage("failed");
      setPlaying(false);
    },
    finish: () => setImage("loaded"),
    /** Stops playback and forgets the loaded image, because its element is about to leave the page. */
    reset: () => {
      setPlaying(false);
      setImage("loading");
    },
    retry: () => {
      setImage("loading");
      setAttempt((value) => value + 1);
    },
    select: (value: number) => {
      setPlaying(false);
      setIndex(value);
    },
    toggle: () => setPlaying((value) => !value),
  };
}

export type ExposurePlayback = ReturnType<typeof useExposurePlayback>;
