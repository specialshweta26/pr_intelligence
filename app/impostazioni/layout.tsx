import { getCurrentUser, isAdmin } from '@/lib/auth';
import { SettingsTabs } from '@/components/settings-tabs';

export const metadata = { title: 'Settings' };

export default async function ImpostazioniLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  return (
    <div>
      <SettingsTabs isAdmin={isAdmin(user)} />
      {children}
      {/* AGPL-3.0, section 13: people who use the app over a network are offered its source code. */}
      <footer className="mt-8 border-t border-[var(--border)] pt-4 text-xs text-slate-400">
        <a href="https://github.com/specialshweta26/pr_intelligence" target="_blank" rel="noopener noreferrer"
          className="text-sky-300 hover:underline">Source code</a>{' '}· Free to use, change and share under the AGPL-3.0 license
      </footer>
    </div>
  );
}
