import { getDb } from '@/lib/db';
import { projects } from '@/lib/db/schema';
import { collectAds } from '@/lib/instagram-ads';
import { refreshProjectInsights } from '@/lib/instagram-insights';
import { refreshProjectTags } from '@/lib/instagram-tags';

const every = 2 * 3_600_000;
const running = globalThis as typeof globalThis & { agilitasInstagramTimer?: NodeJS.Timeout };

async function collect() {
  try {
    const all = await (await getDb()).select({ id: projects.id, name: projects.name }).from(projects);
    for (const project of all) {
      const { handles, days, stories, failed } = await refreshProjectInsights(project);
      if (handles || failed) console.log(`[instagram] "${project.name}": ${stories} live stories and ${days} days saved, ${failed} handles failed`);
    }
    for (const project of all) {
      // One brand's ads failing does not stop the next brand, or the tagged posts.
      try {
        const { days, issues } = await collectAds(project);
        if (days || issues.length) console.log(`[instagram] "${project.name}": ${days} days of ads read${issues.length ? `, ${issues.join(', ')}` : ''}`);
      } catch (error) {
        console.error(`[instagram] ads failed for "${project.name}":`, error instanceof Error ? error.message : 'unknown error');
      }
    }
    // Stories come first, because Meta answers slowly about tagged posts.
    for (const project of all) {
      const { saved, issues } = await refreshProjectTags(project, 15 * 60_000);
      if (saved || issues.length) console.log(`[instagram] "${project.name}": ${saved} tagged posts read${issues.length ? `, ${issues.join(', ')}` : ''}`);
    }
  } catch (error) {
    console.error('[instagram] scheduled reading failed:', error instanceof Error ? error.message : 'unknown error');
  }
}

/** Stories disappear after 24 hours, so a running server reads them every two hours without anyone opening Agilitas Brand Intelligence. */
export function scheduleInstagramInsights() {
  if (running.agilitasInstagramTimer) return;
  running.agilitasInstagramTimer = setInterval(collect, every);
  running.agilitasInstagramTimer.unref();
  setTimeout(collect, 60_000).unref();
}
