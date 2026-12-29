import { ArchiveCacheUsage, ExportArchive, type ArchiveCache } from "./export-archive";
import "./import-monitoring.css";

const number = new Intl.NumberFormat();
const time = new Intl.DateTimeFormat(undefined, {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
});
const rate = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

const discoveryPhases = {
  STARTING: "Starting discovery",
  DOWNLOADING_EXPORT: "Downloading TMDB export",
  READING_EXPORT: "Reading export rows",
  BACKPRESSURE: "Paused for queue capacity",
  PUBLISHING: "Preparing and publishing messages",
  CHECKPOINTING: "Saving checkpoint",
  FETCHING_CHANGES: "Fetching TMDB changes",
  REFRESHING: "Running full refresh",
} as const;

const workerPhases = {
  CHECKING: "Checking existing titles",
  FETCHING: "Fetching title details",
  SAVING: "Saving titles and routing messages",
  RETRYING: "Routing interrupted batch for retry",
} as const;

type Health = "RUNNING" | "DRAINING" | "IDLE" | "WAITING_FOR_WORKER" | "NO_CONSUMERS" |
  "BACKPRESSURE" | "UPSTREAM_SLOW" | "STALLED" | "DELIVERY_STALLED" | "LEASE_EXPIRED";

type Progress = {
  exportDate?: string;
  archiveOrigin?: "CACHE" | "DOWNLOAD";
  processedLines: number;
  queued: number;
  complete: boolean;
  changesThrough?: string;
  changePagesPublished?: number | null;
  changeMessagesPublished?: number | null;
  activeStart?: string;
  activeEnd?: string;
  updatedAt: number;
  error?: string;
};

type Discovery = {
  phase: keyof typeof discoveryPhases;
  health: Health;
  since: number;
  pagesPublished: number;
  messagesPublished: number;
};

type Worker = {
  health: Health;
  phase?: keyof typeof workerPhases | null;
  lastProgressAt?: number | null;
  batchMessages: number;
  finishedLookups: number;
  totalLookups: number;
  handledLastFiveMinutes: number;
  savedLastFiveMinutes: number;
  deferredLastFiveMinutes: number;
  upstreamRetryAfter?: number | null;
};

type QueueDepth = { ready: number; consumers?: number; inFlight?: number | null };

export type MonitoringSnapshot = {
  tmdbRequestsPerSecond: number;
  highPriorityQueueSize: number;
  lowPriorityQueueSize: number;
  retryQueueSize: number;
  failedQueueSize: number;
  jobs: Record<string, Progress | undefined>;
  jobsWithLeases: string[];
  exportCache?: ArchiveCache | null;
  discovery?: Record<string, Discovery | undefined>;
  workers?: Record<"HIGH" | "LOW", Worker>;
  queueDepths?: Record<"highPriority" | "lowPriority" | "retry" | "failed", QueueDepth>;
};

function Counts({ values }: { values: [string, number][] }) {
  return <dl className="imports-job-counts">{values.map(([label, value]) =>
    <div key={label}><dt>{label}</dt><dd>{number.format(value)}</dd></div>)}</dl>;
}

function QueueTable({ snapshot }: { snapshot: MonitoringSnapshot }) {
  const rows: [string, QueueDepth][] = [
    ["High priority", snapshot.queueDepths?.highPriority ?? { ready: snapshot.highPriorityQueueSize }],
    ["Low priority", snapshot.queueDepths?.lowPriority ?? { ready: snapshot.lowPriorityQueueSize }],
    ["Retry (delayed)", snapshot.queueDepths?.retry ?? { ready: snapshot.retryQueueSize }],
    ["Failed", snapshot.queueDepths?.failed ?? { ready: snapshot.failedQueueSize }],
  ];
  const failed = rows[3][1];
  const maxReady = Math.max(1, ...rows.map(([, depth]) => depth.ready));
  return <section className="imports-panel" aria-labelledby="queue-title">
    <h2 id="queue-title">RabbitMQ queues</h2>
    <table className="imports-queue-table">
      <thead><tr>
        <th scope="col">Queue</th><th scope="col">Ready</th><th scope="col">In flight</th>
      </tr></thead>
      <tbody>{rows.map(([name, depth]) => <tr key={name}>
        <th scope="row">{name}</th>
        <td>
          {number.format(depth.ready)}
          <span className="imports-ready-track" aria-hidden="true">
            <span data-failed={name === "Failed"} style={{ width: `${100 * depth.ready / maxReady}%` }} />
          </span>
        </td>
        <td>{depth.inFlight == null ? "Unavailable" : number.format(depth.inFlight)}</td>
      </tr>)}</tbody>
    </table>
    <p className="imports-muted">
      Ready counts include delayed retries. In-flight counts come from RabbitMQ management statistics.
    </p>
    {(failed.ready > 0 || (failed.inFlight ?? 0) > 0) &&
      <p className="imports-warning">Failed messages need review before replay.</p>}
    <p className="imports-muted">TMDB budget · {snapshot.tmdbRequestsPerSecond} requests per second</p>
  </section>;
}

const workerStates: Record<Health, string> = {
  RUNNING: "Processing",
  DRAINING: "Draining",
  IDLE: "No visible work",
  WAITING_FOR_WORKER: "Ready for workers",
  DELIVERY_STALLED: "Possible delivery stall",
  NO_CONSUMERS: "No consumers",
  BACKPRESSURE: "Waiting for queue capacity",
  UPSTREAM_SLOW: "Detail fetches delayed",
  STALLED: "Possible stall",
  LEASE_EXPIRED: "Lease expired",
};

function WorkerJob({ title, worker }: { title: string; worker: Worker }) {
  const warning = worker.health === "NO_CONSUMERS" || worker.health === "UPSTREAM_SLOW" ||
    worker.health === "STALLED" || worker.health === "DELIVERY_STALLED";
  return <article className="imports-job">
    <div className="imports-job-head">
      <h3>{title}</h3>
      <span className="imports-state" data-state={warning ? "warning" : "idle"}>
        {workerStates[worker.health]}
      </span>
    </div>
    {worker.phase && <p className="imports-muted">{workerPhases[worker.phase]} · {
      number.format(worker.batchMessages)} messages in the local batch</p>}
    {worker.phase === "FETCHING" && <p className="imports-muted">
      {number.format(worker.finishedLookups)} of {number.format(worker.totalLookups)} lookups returned
    </p>}
    <Counts values={[
      ["Deliveries handled", worker.handledLastFiveMinutes],
      ["Successful title syncs", worker.savedLastFiveMinutes],
      ["Retry or failure routes", worker.deferredLastFiveMinutes],
    ]} />
    <p className="imports-muted">{rate.format(worker.savedLastFiveMinutes / 5)} title syncs/min{
      worker.lastProgressAt != null && <> · Last worker progress {time.format(worker.lastProgressAt)}</>
    }</p>
    {worker.health === "NO_CONSUMERS" &&
      <p className="imports-warning">Messages are ready. Check that the listener is enabled and connected.</p>}
    {worker.health === "DELIVERY_STALLED" &&
      <p className="imports-warning">Ready depth held steady with no reported deliveries in flight for five minutes. Check the listener and broker.</p>}
    {worker.health === "UPSTREAM_SLOW" &&
      <p className="imports-warning">This batch has waited at least two minutes for detail lookups. Check TMDB latency and request limits.</p>}
    {worker.health === "STALLED" &&
      <p className="imports-warning">The local batch has made no progress for five minutes. Check worker, RabbitMQ and OpenSearch logs.</p>}
    {worker.upstreamRetryAfter != null &&
      <p className="imports-warning">TMDB rate limit observed. Affected requests are deferred until {time.format(worker.upstreamRetryAfter)}.</p>}
  </article>;
}

function hasDiscoveryWarning(live?: Discovery) {
  return live?.health === "STALLED" || live?.health === "UPSTREAM_SLOW" ||
    live?.health === "LEASE_EXPIRED";
}

function DiscoveryJob({ snapshot, id, title }: {
  snapshot: MonitoringSnapshot; id: string; title: string;
}) {
  const job = snapshot.jobs[id];
  const live = snapshot.discovery?.[id];
  const active = snapshot.jobsWithLeases.includes(id);
  const isChanges = id === "changes";
  const changesQueued = isChanges && job?.changesThrough && !job.activeStart;
  const warning = hasDiscoveryWarning(live);
  const interrupted = !active && Boolean(job?.error);
  const state = live?.health === "LEASE_EXPIRED" ? "Lease expired" :
    live?.health === "STALLED" ? "Possible stall" :
    live?.health === "UPSTREAM_SLOW" ? "TMDB delayed" :
    live?.health === "BACKPRESSURE" ? "Backpressure" :
    active ? "In progress" : interrupted ? "Interrupted" :
    changesQueued ? "Window queued" : job?.complete ? "Queueing complete" :
    job?.updatedAt ? "Waiting to resume" : "No recorded run";
  const date = job?.exportDate ? `Export ${job.exportDate}` :
    job?.activeStart ? `${job.activeStart} to ${job.activeEnd}` :
    job?.changesThrough ? `Changes through ${job.changesThrough}` : "";
  return <article className="imports-job">
    <div className="imports-job-head">
      <h3>{title}</h3>
      <span className="imports-state" data-state={
        interrupted ? "error" : warning ? "warning" : active ? "active" : "idle"
      }>{state}</span>
    </div>
    {live && <p className="imports-muted">{discoveryPhases[live.phase]} · Since {time.format(live.since)}</p>}
    {!isChanges && Boolean(job?.updatedAt) && job && <Counts values={[
      ["Rows checkpointed", job.processedLines], ["Messages published", job.queued],
    ]} />}
    {isChanges && live && live.phase !== "REFRESHING" && <Counts values={[
      ["Pages published this attempt", live.pagesPublished],
      ["Messages published this attempt", live.messagesPublished],
    ]} />}
    {changesQueued && !live && job.changePagesPublished != null && job.changeMessagesPublished != null &&
      <Counts values={[
        ["Pages in last run", job.changePagesPublished],
        ["Messages in last run", job.changeMessagesPublished],
      ]} />}
    {Boolean(job?.updatedAt) && job &&
      <p className="imports-muted">{date && <>{date}<br /></>}Checkpoint {time.format(job.updatedAt)}</p>}
    {live?.health === "BACKPRESSURE" &&
      <p className="imports-muted">Discovery resumes as workers reduce the low-priority queue.</p>}
    {live?.health === "UPSTREAM_SLOW" &&
      <p className="imports-warning">Waiting on TMDB for at least two minutes. Check export availability or TMDB latency.</p>}
    {live?.health === "STALLED" &&
      <p className="imports-warning">This phase has made no progress for five minutes. Check discovery logs and broker or checkpoint availability.</p>}
    {live?.health === "LEASE_EXPIRED" &&
      <p className="imports-warning">The local attempt lost its lease. Check discovery logs for interruption and recovery.</p>}
    {job?.exportDate && <ExportArchive cache={snapshot.exportCache}
      type={id.slice(id.indexOf("-") + 1)} date={job.exportDate} origin={job.archiveOrigin} />}
    {job?.error && <p className="imports-error">{active ? `Previous error: ${job.error}` : job.error}</p>}
  </article>;
}

export default function ImportMonitoring({ snapshot }: { snapshot: MonitoringSnapshot }) {
  const maintenance = [
    ["changes", "TMDB changes"],
    ["refresh-MOVIE", "Movie detail refresh"],
    ["refresh-TV_SHOW", "TV detail refresh"],
  ] as const;
  const maintenanceWarnings = maintenance.filter(([id]) =>
    hasDiscoveryWarning(snapshot.discovery?.[id]) ||
    (snapshot.jobs[id]?.error && !snapshot.jobsWithLeases.includes(id))).length;

  return <>
    <div className={snapshot.workers ? "imports-grid" : undefined}>
      {snapshot.workers && <section className="imports-panel" aria-labelledby="workers-title">
        <h2 id="workers-title">Worker progress</h2>
        <p className="imports-muted">Local worker activity over five minutes. Title syncs include refreshes.</p>
        <div className="imports-jobs">
          <WorkerJob title="High priority" worker={snapshot.workers.HIGH} />
          <WorkerJob title="Low priority" worker={snapshot.workers.LOW} />
        </div>
      </section>}
      <QueueTable snapshot={snapshot} />
    </div>
    <section className="imports-panel" aria-labelledby="jobs-title">
      <h2 id="jobs-title">Latest exports</h2>
      <p className="imports-muted">Published messages enter the queues. Workers save titles separately.</p>
      <ArchiveCacheUsage cache={snapshot.exportCache} />
      <div className="imports-jobs">
        <DiscoveryJob snapshot={snapshot} id="export-MOVIE" title="Movies" />
        <DiscoveryJob snapshot={snapshot} id="export-TV_SHOW" title="TV shows" />
      </div>
    </section>
    <details className="imports-panel imports-maintenance">
      <summary>Maintenance jobs{maintenanceWarnings > 0 &&
        <span className="imports-warning"> · {maintenanceWarnings} {maintenanceWarnings === 1 ? "warning" : "warnings"}</span>
      }</summary>
      <div className="imports-jobs">
        {maintenance.map(([id, title]) => <DiscoveryJob key={id} snapshot={snapshot} id={id} title={title} />)}
      </div>
    </details>
  </>;
}
