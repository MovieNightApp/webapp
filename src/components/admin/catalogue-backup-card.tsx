import { useAuth } from "@clerk/react";
import { useQuery } from "@tanstack/react-query";

type Attempt = {
  result: "RUNNING" | "SUCCEEDED" | "FAILED";
  at: string;
  failure?: string;
};

type BackupStatus = {
  state: "UNCONFIGURED" | "READY" | "UNAVAILABLE";
  lastVerifiedBackupAt?: string;
  lastRestoreCheckAt?: string;
  backup?: Attempt;
  restore?: Attempt;
};

const date = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium", timeStyle: "short",
});
const age = new Intl.RelativeTimeFormat(undefined, { numeric: "always" });

function formatAge(value: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60_000));
  if (minutes === 0) return "Less than a minute old";
  if (minutes < 60) return age.format(-minutes, "minute");
  if (minutes < 1440) return age.format(-Math.floor(minutes / 60), "hour");
  return age.format(-Math.floor(minutes / 1440), "day");
}

function Timestamp({ value }: { value?: string }) {
  return value ? <time dateTime={value}>{date.format(new Date(value))}</time> : <>None yet</>;
}

export function CatalogueBackupCard({ api, sessionId }: { api: string; sessionId: string }) {
  const { getToken } = useAuth();
  const query = useQuery({
    queryKey: ["catalogue-imports", sessionId, "backup", api],
    refetchInterval: 30_000,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }): Promise<BackupStatus | null> => {
      const token = await getToken();
      if (!token) throw new Error("Backup status is unavailable.");
      const response = await fetch(`${api}/api/admin/sync/backup`, {
        headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal,
      });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error("Backup status is unavailable.");
      return response.json();
    },
  });

  const backup = query.isError ? undefined : query.data;
  return <section className="imports-panel" aria-labelledby="catalogue-backup-title">
    <h2 id="catalogue-backup-title">Catalogue backup</h2>
    {query.isPending && <p className="imports-muted" role="status">Loading backup status…</p>}
    {(query.isError || backup === null || backup?.state === "UNAVAILABLE") &&
      <p className="imports-muted" role="status">Backup status is unavailable.</p>}
    {backup?.state === "UNCONFIGURED" &&
      <p className="imports-muted">Off-host backups are not configured.</p>}
    {backup?.state === "READY" && <>
      <dl className="imports-job-counts">
        <div>
          <dt>Last verified backup</dt>
          <dd><Timestamp value={backup.lastVerifiedBackupAt} /></dd>
        </div>
        <div>
          <dt>Backup age</dt>
          <dd>{backup.lastVerifiedBackupAt ? formatAge(backup.lastVerifiedBackupAt) : "—"}</dd>
        </div>
        <div>
          <dt>Last restore check</dt>
          <dd><Timestamp value={backup.lastRestoreCheckAt} />
            {backup.restore?.result === "SUCCEEDED" && " · Passed"}
            {backup.restore?.result === "FAILED" && " · Failed"}
          </dd>
        </div>
      </dl>
      {backup.backup?.result === "RUNNING" &&
        <p className="imports-muted">Backup started <Timestamp value={backup.backup.at} />.</p>}
      {backup.restore?.result === "RUNNING" &&
        <p className="imports-muted">Restore check started <Timestamp value={backup.restore.at} />.</p>}
      {backup.backup?.result === "FAILED" &&
        <p className="imports-error">Backup failed <Timestamp value={backup.backup.at} />. {backup.backup.failure}</p>}
      {backup.restore?.result === "FAILED" &&
        <p className="imports-error">Restore check failed. {backup.restore.failure}</p>}
    </>}
  </section>;
}
