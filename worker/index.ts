// The refresh worker on its own: `npm run worker`. Start the web app with WORKER=external so it only adds jobs.
import { queueEnabled } from '@/lib/queue';
import { startWorker, stopWorker } from '@/lib/worker';
import { scheduleInstagramInsights } from '@/lib/instagram-schedule';

if (!queueEnabled()) {
  console.error('[worker] needs DATABASE_URL pointing at a Postgres server.');
  process.exit(1);
}

startWorker().then(() => scheduleInstagramInsights()).catch((error) => {
  console.error('[worker] could not start:', error instanceof Error ? error.message : error);
  process.exit(1);
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, async () => {
    console.log(`[worker] ${signal}: finishing the job in hand, then stopping`);
    await stopWorker().catch((error) => console.error('[worker] could not stop cleanly:', error));
    process.exit(0);
  });
}
