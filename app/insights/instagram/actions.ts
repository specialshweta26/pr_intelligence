'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { getCurrentProject } from '@/lib/data';
import { AdAccountError, collectAds, projectAdAccounts, setAdAccounts } from '@/lib/instagram-ads';
import { canConnectAds, OwnedInstagramError, registerOwnedInstagramAccount, validInstagramId } from '@/lib/owned-instagram';

export async function connectOwnedInstagram(form: FormData) {
  const [project, user] = await Promise.all([getCurrentProject(), getCurrentUser()]);
  if (!project || !user || (!isAdmin(user) && project.ownerId !== user.id) || process.env.DEMO_MODE === '1') return;
  if (!isAdmin(user)) redirect('/social-accounts#add-account');
  if (Number(form.get('projectId')) !== project.id) return;
  const accountId = String(form.get('accountId') ?? '').trim();
  const params = new URLSearchParams(String(form.get('returnTo') ?? '').split('?')[1]);
  if (params.has('rs')) params.set('brand', String(project.id));
  params.delete('error');
  const destination = (error?: string) => {
    if (error) params.set('error', error);
    else params.set('account', accountId);
    return `/insights/instagram?${params}`;
  };
  if (!validInstagramId(accountId)) redirect(destination('account'));
  try {
    await registerOwnedInstagramAccount(project, accountId);
  } catch (error) {
    redirect(destination(error instanceof OwnedInstagramError && error.code === 'account_in_use' ? 'owned' : 'access'));
  }
  revalidatePath('/insights/instagram');
  redirect(destination());
}

export async function chooseInstagramAds(form: FormData) {
  const [project, user] = await Promise.all([getCurrentProject(), getCurrentUser()]);
  if (!project || !user || (!isAdmin(user) && project.ownerId !== user.id) || process.env.DEMO_MODE === '1') return;
  const handle = String(form.get('handle') ?? '');
  const accountIds = form.getAll('accountId').map(String);
  if (Number(form.get('projectId')) !== project.id || !validInstagramId(handle) || accountIds.length > 500 || !accountIds.every((id) => /^act_\d{1,30}$/.test(id))) return;
  const own = (await projectAdAccounts(project.id)).map(({ accountId }) => accountId);
  // Removing an account needs no token. Adding one does.
  if (accountIds.some((id) => !own.includes(id)) && !await canConnectAds(project, handle, isAdmin(user))) return;
  const params = new URLSearchParams(String(form.get('returnTo') ?? '').split('?')[1]);
  for (const key of ['adError', 'connect']) params.delete(key);
  try {
    const { added } = await setAdAccounts(project.id, handle, accountIds);
    // The first reading covers 90 days, which takes up to half an hour for a large account, so it continues after the page has answered.
    if (added) after(() => collectAds(project, { budgetMs: 45 * 60_000 }).catch((error) => console.error('[instagram] first reading of ads failed:', error instanceof Error ? error.message : 'unknown error')));
  } catch (error) {
    params.set('adError', error instanceof AdAccountError ? error.code : 'access');
    params.set('connect', '1');
  }
  revalidatePath('/insights/instagram');
  redirect(`/insights/instagram?${params}`);
}
