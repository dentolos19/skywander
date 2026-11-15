/** Classify runtime failures without exposing provider bodies, URLs, or credentials. */
export function containerFailure(error: unknown) {
  const detail = error instanceof Error ? error.message : String(error);
  const reason = /maximum number of running container instances|container.*capacity|instance limit/i.test(detail)
    ? "capacity"
    : /timeout|timed out|waited.*too long|did not start after|failed to verify port.*after/i.test(detail)
      ? "timeout"
      : /rollout|new version|container unavailable|durable object.*reset|disconnected/i.test(detail)
        ? "restarting"
        : "unavailable";
  const message =
    reason === "capacity"
      ? "All processing containers are busy. Wait a minute, then try again. Existing queued work is retained."
      : reason === "timeout"
        ? "The processing service took too long to respond. Wait a minute and try again; for spectra, try fewer dates."
        : reason === "restarting"
          ? "The processing service is restarting or updating. Wait a minute, then try again. Saved results are unaffected."
          : "The processing service is temporarily unavailable. Wait a minute and try again. If this continues, report the time and tool used.";
  return { reason, message, status: 503, retry_after_seconds: 60 };
}
