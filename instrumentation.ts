export async function register() {
  // A serverless host freezes between requests, so it relies on its own scheduled jobs.
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.VERCEL || process.env.DEMO_MODE === '1') return;
  const { queueEnabled } = await import('./lib/queue');
  if (queueEnabled()) {
    // With a separate worker (WORKER=external) the web app only adds jobs; it schedules nothing itself.
    if (process.env.WORKER === 'external') return;
    const { scheduleInstagramInsights } = await import('./lib/instagram-schedule');
    scheduleInstagramInsights();
    const { startWorker } = await import('./lib/worker');
    startWorker().catch((error) => console.error('[worker] could not start:', error instanceof Error ? error.message : error));
    return;
  }
  // The embedded database: refreshes run inside the app on a timer, as before.
  const { scheduleInstagramInsights } = await import('./lib/instagram-schedule');
  scheduleInstagramInsights();
  const { scheduleDailyRefresh } = await import('./lib/daily-refresh');
  scheduleDailyRefresh();
}
