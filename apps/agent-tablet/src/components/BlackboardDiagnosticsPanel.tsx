/* REGION: LEEWAY.MASTER_TABLET.BLACKBOARD.DIAGNOSTICS_PANEL
   TAG: LEEWAY.BLACKBOARD.DIAGNOSTICS.OBSERVER.v1
   WHAT: Display real Blackboard backend state inside the original Master Tablet LeeWay Diagnostics surface.
   WHY: The Creator must see actual participants, assignments, blockers, acknowledgments, failures, recovery and gateway state — never simulated activity.
   WHO: Creator/Human Authority; LeeWay Engineering; OpenCode implementation lane.
   WHERE: apps/agent-tablet/src/components/BlackboardDiagnosticsPanel.tsx.
   WHEN: 2026-12-04 UTC.
   HOW: Poll the owner-authorized /api/blackboard/diagnostics route; fail closed to an explicit authorization state.
   LICENSE: Existing repository terms preserved. */
import { useEffect, useState } from 'react';

type Diagnostics = {
  ok: boolean;
  state?: string;
  reason?: string;
  health?: string;
  evidenceFreshness?: string;
  externalGateway?: string;
  protectedState?: string;
  repairRoute?: string;
  participants?: Array<{ contributorId: string; seat: string; state: string; status: string; updatedAt?: string }>;
  lastCommunication?: string | null;
  assignments?: Array<{ assignmentId: string; contributorId: string; state: string; note?: string }>;
  assistanceRequests?: Array<{ id: string; contributorId: string; need: string; state: string }>;
  blockers?: Array<{ id: string; contributorId: string; detail: string; state: string }>;
  accomplishments?: Array<{ id: string; contributorId: string; detail: string; evidenceRef?: string }>;
  dependencies?: Array<{ assignmentId: string; dependsOn: string }>;
  pathClaims?: Array<{ path: string; contributorId: string }>;
  pendingWrites?: number;
  promotedWrites?: number;
  messageCount?: number;
  acknowledgmentCount?: number;
};

export function BlackboardDiagnosticsPanel() {
  const [data, setData] = useState<Diagnostics | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const response = await fetch('/api/blackboard/diagnostics', { cache: 'no-store' });
        const body = await response.json().catch(() => ({}));
        if (!active) return;
        if (!response.ok) {
          setData(null);
          setError(body?.reason ?? body?.state ?? `HTTP_${response.status}`);
          return;
        }
        setError(null);
        setData(body as Diagnostics);
      } catch {
        if (!active) return;
        setData(null);
        setError('BLACKBOARD_DIAGNOSTICS_UNAVAILABLE');
      }
    };
    void load();
    const timer = window.setInterval(() => { void load(); }, 6000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const participants = data?.participants ?? [];
  const available = participants.filter(p => p.state === 'PRESENT' && p.status !== 'DISCONNECTED');
  const disconnected = participants.filter(p => p.state === 'DISCONNECTED' || p.status === 'DISCONNECTED');
  const blocked = data?.blockers?.filter(b => b.state === 'OPEN') ?? [];
  const assistance = data?.assistanceRequests?.filter(a => a.state === 'OPEN') ?? [];

  return (
    <section className="absolute bottom-3 right-3 z-20 w-[360px] max-w-[45vw] rounded border border-cyan-900/70 bg-[#04101d]/95 p-3 text-[11px] text-slate-200 shadow-lg"
      aria-label="Original LeeWay Blackboard diagnostics">
      <header className="mb-2 flex items-center justify-between">
        <strong className="text-cyan-300">BLACKBOARD · LIVE</strong>
        <span className="text-slate-400">{data?.evidenceFreshness ? new Date(data.evidenceFreshness).toLocaleTimeString() : 'NO FRESH EVIDENCE'}</span>
      </header>
      {error ? (
        <div role="status" className="rounded border border-rose-900/60 bg-rose-950/30 p-2 text-rose-200">
          {error} — no participant or activity data shown.
        </div>
      ) : (
        <div className="space-y-2">
          <div>
            <span className="text-slate-400">Participants </span>
            <span>{available.length} present / {participants.length} known / {disconnected.length} disconnected</span>
            <div className="mt-1 flex flex-wrap gap-1">
              {participants.map(p => (
                <span key={p.contributorId} className="rounded bg-slate-800 px-1.5 py-0.5">
                  {p.contributorId} · {p.status} · {p.seat}
                </span>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1">
            <span>Last communication: {data?.lastCommunication ? new Date(data.lastCommunication).toLocaleTimeString() : 'none'}</span>
            <span>Messages: {data?.messageCount ?? 0} · Acks: {data?.acknowledgmentCount ?? 0}</span>
            <span>Pending writes: {data?.pendingWrites ?? 0}</span>
            <span>Promoted writes: {data?.promotedWrites ?? 0}</span>
          </div>
          <div>
            <span className="text-slate-400">Assignments</span>
            {(data?.assignments ?? []).length === 0 ? <span> none</span> : (
              <ul className="ml-3 list-disc">
                {data?.assignments?.map(a => <li key={a.assignmentId}>{a.assignmentId} · {a.contributorId} · {a.state}</li>)}
              </ul>
            )}
          </div>
          <div>
            <span className="text-slate-400">Assistance / blockers</span>
            <span> {assistance.length} open request(s) · {blocked.length} open blocker(s)</span>
            {blocked.map(b => <div key={b.id} className="text-amber-300">{b.contributorId}: {b.detail}</div>)}
          </div>
          <div>
            <span className="text-slate-400">Accomplishments</span>
            <span> {(data?.accomplishments ?? []).length}</span>
          </div>
          <div>
            <span className="text-slate-400">Dependencies </span>
            <span>{(data?.dependencies ?? []).length} · path claims {(data?.pathClaims ?? []).length}</span>
          </div>
          <div className="border-t border-slate-700 pt-1 text-slate-400">
            Continuum: {data?.protectedState ?? 'UNKNOWN'} · Gateway: {data?.externalGateway ?? 'UNKNOWN'} · Repair: {data?.repairRoute ?? 'none'}
          </div>
        </div>
      )}
    </section>
  );
}
