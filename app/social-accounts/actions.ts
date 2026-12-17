'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { getProjects } from '@/lib/data';
import { agilitasParams, readAgilitasScope } from '@/lib/agilitas-scope';
import { registerOwnedInstagramAccount, OwnedInstagramError, validInstagramId } from '@/lib/owned-instagram';
import { saveSocialAccount, syncInstagramAccount, syncSocialAccount } from '@/lib/social-accounts';
import { accountIdentifier, socialPlatforms, SocialAccountError, type SocialPlatform } from '@/lib/social-account-platforms';

async function context(form: FormData) {
  const [user, projects] = await Promise.all([getCurrentUser(), getProjects()]);
  const project = projects.find(({ id }) => id === Number(form.get('projectId')));
  if (!project || !user || (!isAdmin(user) && project.ownerId !== user.id) || process.env.DEMO_MODE === '1') return;
  const params = new URLSearchParams(String(form.get('scope') ?? ''));
  params.set('rs', '1');
  const query = agilitasParams({ ...readAgilitasScope(params)!, brand: project.id });
  function finish(status: string, handle?: string) {
    query.set('status', status);
    if (handle) {
      query.set('handle', handle);
      const platform = handle.split(':')[0];
      if (status === 'saved' && query.get('source') && query.get('source') !== platform) query.set('source', platform);
    }
    revalidatePath('/social-accounts');
    revalidatePath('/insights/instagram');
    redirect(`/social-accounts?${query}#accounts`);
  }
  return { project, admin: isAdmin(user), finish };
}

function inputAccount(form: FormData) {
  const platform = String(form.get('platform') ?? '');
  if (!Object.hasOwn(socialPlatforms, platform)) return;
  const source = platform as SocialPlatform;
  const identifier = accountIdentifier(source, String(form.get('identifier') ?? ''));
  if (!identifier || source === 'instagram' && !validInstagramId(identifier)) return;
  return { platform: source, identifier, key: `${source}:${identifier}` };
}

export async function addSocialAccount(form: FormData) {
  const ctx = await context(form);
  if (!ctx) return;
  const account = inputAccount(form);
  const token = String(form.get('token') ?? '').trim();
  const label = String(form.get('label') ?? '').trim().slice(0, 100);
  const shared = ctx.admin && form.get('shared') === 'on';
  if (!account || token.length > 4096 || /[\r\n]/.test(token)) return ctx.finish('invalid');
  if (account.platform === 'instagram' && !token && !shared) return ctx.finish('instagram-token');
  let status = 'saved';
  try {
    if (account.platform === 'instagram') {
      await registerOwnedInstagramAccount(ctx.project, account.identifier, token || undefined);
    } else {
      await saveSocialAccount(ctx.project.id, account.platform, account.identifier, label, token, shared);
    }
  } catch (error) {
    status = error instanceof OwnedInstagramError && error.code === 'account_in_use' ? 'already-assigned' : 'could-not-save';
  }
  ctx.finish(status, status === 'saved' ? account.key : undefined);
}

export async function refreshSocialAccount(form: FormData) {
  const ctx = await context(form);
  if (!ctx) return;
  const account = inputAccount(form);
  if (!account) return ctx.finish('invalid');
  let status = 'refreshed';
  try {
    if (account.platform === 'instagram') await syncInstagramAccount(ctx.project, account.identifier);
    else await syncSocialAccount(ctx.project, account.platform, account.identifier);
  } catch (error) {
    status = error instanceof SocialAccountError ? 'refresh-failed' : 'unavailable';
  }
  ctx.finish(status, account.key);
}
