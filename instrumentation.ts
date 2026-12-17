export async function register() {
  // A serverless host freezes between requests, so it relies on its own scheduled jobs.
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.VERCEL || process.env.DEMO_MODE === '1') return;
  const { scheduleInstagramInsights } = await import('./lib/instagram-schedule');
  scheduleInstagramInsights();
  const { scheduleDailyRefresh } = await import('./lib/daily-refresh');
  scheduleDailyRefresh();
}
