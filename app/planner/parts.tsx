/** Where a campaign stands, from its dates alone. */
export function planState({ startDate, endDate }: { startDate: string | null; endDate: string | null }, today: string) {
  if (!startDate || !endDate) return 'Draft';
  return today < startDate ? 'Planned' : today <= endDate ? 'Running' : 'Finished';
}
