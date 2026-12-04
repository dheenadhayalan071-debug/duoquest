import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { ApiError } from '@duoquest/game-schema';
import { Badge, Button, Card, PageLoader, Select, Toggle } from '@/components/ui';
import { useToast } from '@/components/Toast';
import { getApi } from '@/lib/api';
import { timeAgo } from '@/lib/utils';

export default function Admin() {
  const api = getApi();
  const queryClient = useQueryClient();
  const { push } = useToast();
  const [statusFilter, setStatusFilter] = useState('open');
  const [busy, setBusy] = useState<string | null>(null);

  const adminQuery = useQuery({ queryKey: ['is-admin'], queryFn: () => api.isAdmin() });
  const statsQuery = useQuery({ queryKey: ['admin-stats'], queryFn: () => api.adminStats(), enabled: adminQuery.data === true });
  const reportsQuery = useQuery({ queryKey: ['admin-reports', statusFilter], queryFn: () => api.adminListReports(statusFilter), enabled: adminQuery.data === true });

  if (adminQuery.isLoading) return <PageLoader label="Checking clearance…" />;

  if (!adminQuery.data) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <ShieldCheck className="mx-auto h-10 w-10 text-muted" aria-hidden />
        <h1 className="mt-3 font-display text-2xl font-extrabold">Restricted console</h1>
        <p className="mt-2 text-sm text-muted font-semibold">
          {api.mode === 'demo'
            ? 'The moderation console requires the Supabase backend. Connect a project to enable it.'
            : 'Your account is not in the admin allowlist. Add your user id to app_private.admin_users via a trusted SQL session.'}
        </p>
      </div>
    );
  }

  const stats = statsQuery.data;
  const reports = reportsQuery.data ?? [];

  const act = async (key: string, fn: () => Promise<unknown>, msg?: string) => {
    setBusy(key);
    try {
      await fn();
      if (msg) push(msg, 'success');
      await queryClient.invalidateQueries({ queryKey: ['admin-stats'] });
      await queryClient.invalidateQueries({ queryKey: ['admin-reports'] });
    } catch (e) {
      push(e instanceof ApiError ? e.message : 'Action failed', 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <h1 className="font-display text-3xl font-extrabold flex items-center gap-2">
        <ShieldCheck className="h-7 w-7 text-mint" aria-hidden /> Operations console
      </h1>

      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {[
            ['Active rooms', stats.activeRooms], ['Total rooms', stats.rooms],
            ['Sessions', stats.sessions], ['Completed', stats.completedSessions],
            ['Packs', stats.packs], ['Open reports', stats.openReports],
          ].map(([label, value]) => (
            <Card key={label as string} className="p-4 text-center">
              <p className="font-display text-3xl font-extrabold text-violet">{value as number}</p>
              <p className="text-xs font-bold text-muted">{label as string}</p>
            </Card>
          ))}
        </div>
      )}

      {stats && (
        <Card>
          <h2 className="font-display text-lg font-extrabold mb-3">Feature flags (kill switches)</h2>
          <div className="flex flex-col gap-2">
            {Object.entries(stats.flags).map(([key, enabled]) => (
              <Toggle key={key} checked={enabled} label={key.replace(/_/g, ' ')}
                onChange={(v) => act(`flag-${key}`, () => api.adminSetFlag(key, v), `${key} ${v ? 'enabled' : 'disabled'}`)} />
            ))}
          </div>
        </Card>
      )}

      <Card>
        <div className="flex items-center justify-between gap-3 mb-3">
          <h2 className="font-display text-lg font-extrabold">Moderation queue</h2>
          <Select aria-label="Filter reports" name="status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-40">
            <option value="open">Open</option>
            <option value="reviewing">Reviewing</option>
            <option value="resolved">Resolved</option>
            <option value="dismissed">Dismissed</option>
            <option value="all">All</option>
          </Select>
        </div>
        {reportsQuery.isLoading ? <PageLoader /> : reports.length === 0 ? (
          <p className="text-sm text-muted font-semibold py-6 text-center">No reports in this view. 🎉</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {reports.map((r) => (
              <li key={r.id} className="rounded-2xl border-2 border-line p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="coral">{r.targetType}</Badge>
                  <Badge tone={r.status === 'open' ? 'sunny' : 'muted'}>{r.status}</Badge>
                  <span className="text-xs text-muted font-semibold">{timeAgo(r.createdAt)}</span>
                </div>
                <p className="mt-2 font-extrabold">{r.reason}</p>
                {r.details && <p className="text-sm text-muted font-semibold mt-1">{r.details}</p>}
                <p className="text-[0.7rem] text-muted mt-1">target: {r.targetId}</p>
                <div className="mt-3 flex gap-2">
                  <Button size="sm" variant="secondary" loading={busy === `rev-${r.id}`} onClick={() => act(`rev-${r.id}`, () => api.adminResolveReport(r.id, 'reviewing'))}>Mark reviewing</Button>
                  <Button size="sm" variant="cyan" loading={busy === `res-${r.id}`} onClick={() => act(`res-${r.id}`, () => api.adminResolveReport(r.id, 'resolved'), 'Report resolved')}>Resolve</Button>
                  <Button size="sm" variant="ghost" loading={busy === `dis-${r.id}`} onClick={() => act(`dis-${r.id}`, () => api.adminResolveReport(r.id, 'dismissed'))}>Dismiss</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
