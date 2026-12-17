// Updates the monthly audience of the outlets on the Outlets page, one at a time: npm run outlets:update
//
// It prints the page to open and you type the number you see. It never reads Similarweb itself:
// Similarweb's terms (section 6) do not allow scripts to collect its data.
import { createInterface } from 'node:readline';
import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { outlets } from '@/lib/db/schema';
import { outletList, readVisits } from '@/lib/outlets';
import { fold } from '@/lib/query-plan';

const sites = new Map(Object.entries({
  'Adgully': 'adgully.com', 'afaqs!': 'afaqs.com', 'Apparel Resources': 'apparelresources.com', 'Bmi': 'bestmediainfo.com',
  'Business Standard': 'business-standard.com', 'BusinessLine': 'thehindubusinessline.com', 'BW Businessworld': 'businessworld.in',
  'BW Disrupt': 'bwdisrupt.com', 'BW Marketing World': 'bwmarketingworld.com', 'Campaign India': 'campaignindia.in',
  'Daily Excelsior': 'dailyexcelsior.com', 'Fortune India': 'fortuneindia.com', 'HRToday.in': 'hrtoday.in', 'IMPACT Magazine': 'impactonnet.com',
  'Inc42': 'inc42.com', 'India Retailing': 'indiaretailing.com', 'Indian Retailer': 'indianretailer.com',
  'Indian Television Dot Com': 'indiantelevision.com', 'Inside Retail Asia': 'insideretail.asia', 'Kalkine India': 'kalkine.co.in',
  'Livemint': 'livemint.com', 'manifest-media.in': 'manifest-media.in', 'MediaNews4U': 'medianews4u.com', 'Moneycontrol.com': 'moneycontrol.com',
  'NewsBytes': 'newsbytesapp.com', 'NextBigWhat': 'nextbigwhat.com', 'Passionate In Marketing': 'passionateinmarketing.com',
  'Retail Asia': 'retailasia.com', 'SGB Media': 'sgbonline.com', 'Social Samosa': 'socialsamosa.com', 'Socialsphere.co.in': 'socialsphere.co.in',
  'Sporting Goods Intelligence Europe': 'sgieurope.com', 'Storyboard18': 'storyboard18.com', 'The Economic Times': 'economictimes.indiatimes.com',
  'The Week': 'theweek.in', 'Traders Union': 'tradersunion.com', 'Unique Times Magazine': 'uniquetimes.org', 'WWD': 'wwd.com',
  'The Times of India': 'timesofindia.indiatimes.com', 'NDTV Profit': 'ndtvprofit.com', 'Deccan Herald': 'deccanherald.com',
  'YourStory.com': 'yourstory.com', 'Open Magazine': 'openthemagazine.com', 'Exchange4Media': 'exchange4media.com', 'MediaBrief': 'mediabrief.com',
  'Fibre2Fashion': 'fibre2fashion.com', 'BW People': 'bwpeople.businessworld.in', '조선일보': 'chosun.com', 'Cricket Times': 'crickettimes.com',
  'sportsyaari.com': 'sportsyaari.com', 'Indian Startup Times': 'indianstartuptimes.com',
}).map(([name, site]) => [fold(name), site]));

const number = new Intl.NumberFormat('en-IN');
const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
/** The next typed line, or “q” when the input ends. */
async function ask(question: string): Promise<string> {
  process.stdout.write(question);
  const { value, done } = await lines.next();
  return done ? 'q' : String(value).trim();
}

async function main() {
  const all = await outletList();
  const list = all.filter((outlet) => outlet.audience !== null || sites.has(outlet.key))
    // Outlets still without a figure come first, then the largest.
    .sort((a, b) => (b.audience ?? Infinity) - (a.audience ?? Infinity) || a.name.localeCompare(b.name));
  if (!list.length) return console.log('No outlets to update. Rate some on the Outlets page first.');

  const lastMonth = new Date();
  lastMonth.setDate(0);
  const suggested = lastMonth.toLocaleString('en-GB', { month: 'short', year: 'numeric' });
  console.log(`${list.length} outlets: those without a figure, then the largest. Type the visits you see, such as 88.5M or 726.1K.\nPress Enter to skip an outlet, or type q to stop. Each figure is saved as you go.\n`);
  let month = '';
  while (!/^[a-z]{3,9} \d{4}$/i.test(month)) {
    month = await ask(`Which month do the pages show? [${suggested}] `) || suggested;
    if (month.toLowerCase() === 'q') return console.log('Nothing changed.');
  }

  const db = await getDb();
  let saved = 0;
  outlets: for (const [index, outlet] of list.entries()) {
    const site = sites.get(outlet.key);
    console.log(`\n${index + 1}/${list.length}  ${outlet.name}: ${outlet.audience === null ? 'no figure yet' : `${number.format(outlet.audience)}  (${outlet.audienceSource})`}`);
    console.log(site ? `    https://www.similarweb.com/website/${site}/` : '    Look up its website by hand.');
    for (;;) {
      const answer = await ask('    New visits: ');
      if (answer.toLowerCase() === 'q') break outlets;
      if (!answer) break;
      const audience = readVisits(answer);
      if (!audience) { console.log('    Type a number such as 88.5M, 726.1K or 40800.'); continue; }
      const change = outlet.audience === null ? 1 : audience / outlet.audience;
      if ((change > 5 || change < 0.2) && !/^y/i.test(await ask(`    That is ${number.format(audience)}, very different from before. Save it? (y/n) `))) continue;
      await db.update(outlets).set({ audience, audienceSource: `Similarweb estimate, visits worldwide, ${month}`, updatedAt: new Date() })
        .where(eq(outlets.key, outlet.key));
      console.log(`    Saved ${number.format(audience)}.`);
      saved++;
      break;
    }
  }
  console.log(`\nUpdated ${saved} of ${list.length} outlets.`);
}

main().then(() => process.exit(0), (error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
