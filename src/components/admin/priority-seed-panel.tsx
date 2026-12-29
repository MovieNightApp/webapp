import "./priority-seed-panel.css";

const sources = [
  ["watchlisted", "Watchlisted"],
  ["recent", "Trending this week"],
  ["popular", "Popular"],
] as const;
const number = new Intl.NumberFormat();

export type PrioritySeedStatus = {
  startedAt: number;
  active: boolean;
  queueingComplete: boolean;
  error?: string | null;
  sourceCounts: Partial<Record<(typeof sources)[number][0], number>>;
  incompleteSources: string[];
  candidates: number;
  processed: number;
  queued: number;
  available: number;
  unavailable: number;
  savedLastFiveMinutes: number;
  ready: number;
  retrying: number;
};

function seedState(status: PrioritySeedStatus, resolved: number) {
  if (status.error) return "Interrupted";
  if (status.active) return status.candidates > 0 ? "Queueing titles" : "Finding titles";
  if (!status.startedAt) return "No recorded run";
  if (!status.queueingComplete) return "Waiting to resume";
  return resolved === status.candidates ? "Complete" : "Queueing complete";
}

export function PrioritySeedPanel({ status }: { status?: PrioritySeedStatus | null }) {
  if (!status) return null;

  const resolved = status.available + status.unavailable;

  return (
    <section className="imports-panel priority-seed" aria-labelledby="priority-seed-title">
      <div className="imports-job-head">
        <h2 id="priority-seed-title">Initial-fill priority</h2>
        <span className="imports-state" data-state={status.error ? "error" : status.active ? "active" : undefined}>
          {seedState(status, resolved)}
        </span>
      </div>
      {status.startedAt > 0 && <>
        <div className="priority-seed-details">
          <div>
            <h3>Sources</h3>
            <dl className="priority-seed-counts">
              {sources.map(([key, name]) => {
                const count = status.sourceCounts[key];
                const incomplete = status.incompleteSources.includes(key);
                return <div key={key}>
                  <dt>{name}</dt>
                  <dd>{count === undefined ? "—" : number.format(count)}
                    {incomplete && <small>{count ? "Partial" : "Unavailable"}</small>}
                  </dd>
                </div>;
              })}
            </dl>
            <p className="imports-muted">Titles can appear in more than one source.</p>
          </div>
          <div>
            <h3>Progress</h3>
            {status.candidates > 0 && <div className="priority-seed-progress">
              <label htmlFor="priority-seed-resolved">
                {number.format(resolved)} of {number.format(status.candidates)} unique titles resolved
              </label>
              <progress id="priority-seed-resolved" value={resolved} max={status.candidates} />
            </div>}
            <dl className="priority-seed-counts">
              <div><dt>Available</dt><dd>{number.format(status.available)}</dd></div>
              <div><dt>Unavailable at TMDB</dt><dd>{number.format(status.unavailable)}</dd></div>
              <div><dt>Candidates evaluated</dt><dd>{number.format(status.processed)}</dd></div>
              <div><dt>Submitted to queue</dt><dd>{number.format(status.queued)}</dd></div>
            </dl>
          </div>
          <div>
            <h3>Activity</h3>
            <dl className="priority-seed-counts">
              <div><dt>Seed candidates synced in last 5 min</dt><dd>{number.format(status.savedLastFiveMinutes)}</dd></div>
              <div><dt>Ready in priority queue</dt><dd>{number.format(status.ready)}</dd></div>
              <div><dt>Waiting to retry</dt><dd>{number.format(status.retrying)}</dd></div>
            </dl>
          </div>
        </div>
        {status.error && <p className="imports-error">{status.error}</p>}
      </>}
    </section>
  );
}
