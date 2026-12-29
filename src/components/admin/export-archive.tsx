type Archive = {
  type: string;
  date: string;
  sizeBytes: number;
  downloadedAt: string;
  activeReaders: number;
  inUse?: boolean;
};

export type ArchiveCache = {
  usedBytes: number;
  maxBytes: number;
  archives: Archive[];
  observedAt: string;
};

const size = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const relativeTime = new Intl.RelativeTimeFormat(undefined);

function formatBytes(bytes: number) {
  const unit = bytes >= 2 ** 30 ? 3 : bytes >= 2 ** 20 ? 2 : bytes >= 2 ** 10 ? 1 : 0;
  return `${size.format(bytes / 1024 ** unit)} ${["B", "KiB", "MiB", "GiB"][unit]}`;
}

function formatAge(downloadedAt: string, observedAt: string) {
  const minutes = Math.max(0, Math.floor((Date.parse(observedAt) - Date.parse(downloadedAt)) / 60_000));
  if (minutes < 1) return "less than a minute ago";
  if (minutes < 60) return relativeTime.format(-minutes, "minute");
  if (minutes < 1440) return relativeTime.format(-Math.floor(minutes / 60), "hour");
  return relativeTime.format(-Math.floor(minutes / 1440), "day");
}

export function ArchiveCacheUsage({ cache }: { cache?: ArchiveCache | null }) {
  if (!cache) return <p className="imports-muted">Archive cache status is unavailable.</p>;
  return <p className="imports-muted">
    Archive cache · {formatBytes(cache.usedBytes)} of {formatBytes(cache.maxBytes)} used
  </p>;
}

export function ExportArchive({ cache, type, date, origin }: {
  cache?: ArchiveCache | null;
  type: string;
  date: string;
  origin?: "CACHE" | "DOWNLOAD";
}) {
  const archive = cache?.archives.find((item) => item.type === type && item.date === date);
  const source = origin === "CACHE" ? "Reused cached archive" :
    origin === "DOWNLOAD" ? "Downloaded from TMDB" : undefined;

  if (!cache && !source) return null;
  return <div className="imports-muted">
    {cache && (archive ? <p>
      Archive available · {formatBytes(archive.sizeBytes)} · {formatAge(archive.downloadedAt, cache.observedAt)}
      {(archive.inUse ?? archive.activeReaders > 0) && " · In use"}
    </p> : <p>Archive unavailable locally</p>)}
    {source && <p>Last opened · {source}</p>}
  </div>;
}
