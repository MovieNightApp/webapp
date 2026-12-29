import { ClerkProvider, SignIn, UserButton, useAuth } from "@clerk/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { RotateCw } from "lucide-react";
import { CatalogueBackupCard } from "./catalogue-backup-card";
import { Wordmark } from "../landing/landing-page";
import { PrioritySeedPanel, type PrioritySeedStatus } from "./priority-seed-panel";
import ImportMonitoring, { type MonitoringSnapshot } from "./import-monitoring";
import "./import-dashboard.css";

const dashboardPath = "/admin/imports";
const productionKey = "pk_live_Y2xlcmsubW92aWVuaWdodGFwcC5jby51ayQ";
const api = import.meta.env.VITE_MOVIENIGHT_API_URL ??
  (import.meta.env.PROD ? "https://api.movienightapp.co.uk" : "http://localhost:8080");
const number = new Intl.NumberFormat();
const compact = new Intl.NumberFormat(undefined, { notation: "compact" });
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const checkpointTime = new Intl.DateTimeFormat(undefined, {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
});
const queryClient = new QueryClient();

type Activity = { start: number; titles: number };

type Snapshot = MonitoringSnapshot & {
  movieTitles: number;
  tvTitles: number;
  titlesSyncedLastFiveMinutes: number;
  activity?: Activity[];
  prioritySeed?: PrioritySeedStatus | null;
};

class AccessError extends Error {}

function ActivityChart({ activity }: { activity?: Activity[] }) {
  if (!activity?.length) return <p className="imports-empty">Activity history is unavailable.</p>;
  const peak = Math.max(...activity.map((bucket) => bucket.titles));
  if (peak === 0) return <p className="imports-empty">No titles were synced in these intervals.</p>;
  const increment = Math.pow(10, Math.floor(Math.log10(peak)));
  const top = Math.ceil(peak / increment) * increment;
  const begin = activity[0].start;
  const end = activity[activity.length - 1].start + 5 * 60_000;

  return (
    <figure className="imports-chart">
      <figcaption>{clock.format(begin)} to {clock.format(end)} · titles per five minutes</figcaption>
      <div className="imports-plot">
        <div className="imports-axis" aria-hidden="true">
          {[top, top / 2, 0].map(value => <span key={value}>{compact.format(value)}</span>)}
        </div>
        <div className="imports-bars">
          {activity.map(({ start, titles }) => {
            const label = `${clock.format(start)} to ${clock.format(start + 5 * 60_000)}: ${number.format(titles)} titles`;
            return <div key={start} className="imports-bar" role="img" aria-label={label} title={label}>
              <span style={{ height: `${100 * titles / top}%` }} />
            </div>;
          })}
        </div>
        <div className="imports-time" aria-hidden="true">
          {[begin, begin + (end - begin) / 2, end].map(time => <span key={time}>{clock.format(time)}</span>)}
        </div>
      </div>
      <details className="imports-values">
        <summary>View data</summary>
        <table>
          <thead><tr><th scope="col">Interval starts</th><th scope="col">Titles</th></tr></thead>
          <tbody>{activity.map(({ start, titles }) =>
            <tr key={start}><th scope="row">{clock.format(start)}</th><td>{number.format(titles)}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}

function SignedInDashboard({ sessionId }: { sessionId: string }) {
  const { getToken } = useAuth();
  const query = useQuery({
    queryKey: ["catalogue-imports", sessionId],
    refetchInterval: 30_000,
    gcTime: 0,
    retry: (tries, error) => !(error instanceof AccessError) && tries < 1,
    queryFn: async ({ signal }): Promise<Snapshot> => {
      const token = await getToken();
      if (!token) throw new AccessError("Your session expired. Sign out and sign in again.");
      const response = await fetch(`${api}/api/admin/sync/status`, {
        headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal,
      });
      if (response.status === 401) throw new AccessError("Your session expired. Sign out and sign in again.");
      if (response.status === 403) throw new AccessError("This account does not have admin access.");
      if (!response.ok) throw new Error("Import status is unavailable.");
      return response.json();
    },
  });

  const snapshot = query.error instanceof AccessError ? undefined : query.data;
  return <>
    <div className="imports-tools">
      <p className="imports-muted">
        {snapshot ? `Updated ${checkpointTime.format(query.dataUpdatedAt)} · refreshes every 30 seconds` : "Live TMDB catalogue status"}
      </p>
      <button type="button" onClick={() => void queryClient.invalidateQueries({ queryKey: ["catalogue-imports", sessionId] })} disabled={query.isFetching}>
        <RotateCw size={15} aria-hidden="true" />Refresh
      </button>
    </div>
    {query.isPending && <p role="status">Loading import status…</p>}
    {query.isError && <p role="status" className="imports-error">{query.error instanceof AccessError
      ? query.error.message
      : snapshot ? "Refresh failed. Showing the last successful snapshot." : "Import status is unavailable. Try refreshing."}</p>}
    {snapshot && <>
      <dl className="imports-metrics">
        {[
          ["Persisted catalogue titles", snapshot.movieTitles + snapshot.tvTitles],
          ["Movies", snapshot.movieTitles],
          ["TV shows", snapshot.tvTitles],
          ["Synced in last 5 min", snapshot.titlesSyncedLastFiveMinutes],
        ].map(([label, count]) => <div key={label}><dt>{label}</dt><dd>{number.format(Number(count))}</dd></div>)}
      </dl>
      <section className="imports-panel" aria-labelledby="activity-title">
        <h2 id="activity-title">Sync activity</h2>
        <p className="imports-muted">Latest successful sync for each title, including refreshes.</p>
        <ActivityChart activity={snapshot.activity} />
      </section>
      <ImportMonitoring snapshot={snapshot} />
      <PrioritySeedPanel status={snapshot.prioritySeed} />
    </>}
    {!(query.error instanceof AccessError) && <CatalogueBackupCard api={api} sessionId={sessionId} />}
  </>;
}

function DashboardShell() {
  const { isLoaded, sessionId } = useAuth();
  return <div className="mn-landing imports-page">
    <header className="mn-header mn-container">
      <Wordmark />
      {sessionId && <UserButton />}
    </header>
    <main className="mn-container imports-main">
      <h1>Catalogue imports</h1>
      {!isLoaded ? <p role="status">Loading sign-in…</p> :
        sessionId ? <SignedInDashboard key={sessionId} sessionId={sessionId} /> :
        <div className="imports-login"><p>Sign in with a MovieNight admin account.</p>
          <SignIn routing="hash" forceRedirectUrl={dashboardPath} withSignUp={false} />
        </div>}
    </main>
  </div>;
}

export default function ImportDashboard() {
  return <ClerkProvider publishableKey={import.meta.env.VITE_CLERK_PUBLISHABLE_KEY ?? productionKey}
    afterSignOutUrl={dashboardPath}>
    <QueryClientProvider client={queryClient}><DashboardShell /></QueryClientProvider>
  </ClerkProvider>;
}
