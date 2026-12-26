import type { AppSettings } from '../../../shared/torrent'

interface SettingsPanelProps {
  settings: AppSettings | null
  onChooseDirectory(): void
  onUpdate(settings: Partial<AppSettings>): void
}

export function SettingsPanel({
  settings,
  onChooseDirectory,
  onUpdate
}: SettingsPanelProps): React.JSX.Element {
  return (
    <section>
      <h1 className="text-2xl font-semibold tracking-tight text-white">Settings</h1>
      <p className="mt-1 text-sm text-zinc-500">Changes are saved automatically.</p>

      {!settings ? (
        <p className="mt-10 text-sm text-zinc-500">Loading settings...</p>
      ) : (
        <>
          <Group title="Downloads" description="Where torrents are saved and how they start.">
            <Row
              label="Download folder"
              description={settings.downloadDirectory}
              descriptionClassName="break-all font-mono text-xs"
            >
              <button
                type="button"
                onClick={onChooseDirectory}
                className="shrink-0 text-sm text-zinc-300 underline-offset-4 transition hover:text-white hover:underline focus:outline-none focus-visible:underline"
              >
                Change
              </button>
            </Row>
            <SwitchRow
              label="Start new downloads automatically"
              description="Begin downloading as soon as a torrent is added."
              checked={settings.startDownloadsAutomatically}
              onChange={(value) => onUpdate({ startDownloadsAutomatically: value })}
            />
            <SwitchRow
              label="Continue seeding after download"
              description="Keep sharing finished torrents with other peers."
              checked={settings.continueSeedingAfterDownload}
              onChange={(value) => onUpdate({ continueSeedingAfterDownload: value })}
            />
            <SwitchRow
              label="Verify files when a download finishes"
              description="Re-checks every piece once and re-downloads anything missing or damaged."
              checked={settings.verifyOnComplete}
              onChange={(value) => onUpdate({ verifyOnComplete: value })}
            />
          </Group>

          <Group title="Network" description="Peer discovery and bandwidth.">
            <SwitchRow
              label="Add public trackers"
              description="Finds more peers. Skipped for private torrents; applies when a torrent is added or restarted."
              checked={settings.extraTrackers}
              onChange={(value) => onUpdate({ extraTrackers: value })}
            />
            <Row
              label="Upload limit"
              description="Cap sharing so your connection stays free for downloading."
            >
              <select
                value={settings.uploadLimitKBps}
                onChange={(event) =>
                  onUpdate({ uploadLimitKBps: Number(event.currentTarget.value) })
                }
                aria-label="Upload limit"
                className="shrink-0 rounded-md border border-zinc-800 bg-black px-2 py-1 text-sm text-zinc-200 outline-none transition focus:border-zinc-500"
              >
                {uploadLimitOptions(settings.uploadLimitKBps).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </Row>
          </Group>

          <Group title="Notifications" description="Alerts outside the app window.">
            <SwitchRow
              label="Notify when downloads finish or fail"
              description="Shows a Windows notification; click it to open the app."
              checked={settings.notifications}
              onChange={(value) => onUpdate({ notifications: value })}
            />
          </Group>

          <Group
            title="Confirmations"
            description="Ask before actions that remove torrents or files."
          >
            <SwitchRow
              label="Before removing torrents"
              description="Also applies to clearing the history."
              checked={settings.confirmBeforeRemoving}
              onChange={(value) => onUpdate({ confirmBeforeRemoving: value })}
            />
            <SwitchRow
              label="Before deleting downloaded files"
              description="Ask again before files are permanently deleted from disk."
              checked={settings.confirmBeforeDeletingFiles}
              onChange={(value) => onUpdate({ confirmBeforeDeletingFiles: value })}
            />
          </Group>
        </>
      )}
    </section>
  )
}

// Stacks on narrow windows; on wide ones the group heading moves into a left column so the
// rows can use the full width without the switches drifting far from their labels.
const UPLOAD_LIMIT_PRESETS = [0, 128, 256, 512, 1024, 2048, 5120, 10240]

function formatLimit(kbps: number): string {
  if (kbps === 0) return 'Unlimited'
  return kbps >= 1024 ? `${+(kbps / 1024).toFixed(1)} MB/s` : `${kbps} KB/s`
}

// Presets plus the current value, in case it was set to something outside the list.
function uploadLimitOptions(current: number): Array<{ value: number; label: string }> {
  const values = UPLOAD_LIMIT_PRESETS.includes(current)
    ? UPLOAD_LIMIT_PRESETS
    : [...UPLOAD_LIMIT_PRESETS, current].sort((a, b) => a - b)
  return values.map((value) => ({ value, label: formatLimit(value) }))
}

function Group({
  title,
  description,
  children
}: {
  title: string
  description: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="mt-10 grid gap-2 lg:grid-cols-[minmax(200px,1fr)_3fr] lg:gap-12">
      <div className="lg:pt-4">
        <h2 className="text-xs font-medium uppercase tracking-wider text-zinc-500">{title}</h2>
        <p className="mt-1 hidden text-sm text-zinc-600 lg:block">{description}</p>
      </div>
      <div className="divide-y divide-zinc-900 border-y border-zinc-900">{children}</div>
    </div>
  )
}

function Row({
  label,
  description,
  descriptionClassName = '',
  children
}: {
  label: string
  description: string
  descriptionClassName?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-6 py-4">
      <div className="min-w-0">
        <p className="text-sm text-zinc-100">{label}</p>
        <p className={`mt-0.5 text-sm text-zinc-500 ${descriptionClassName}`}>{description}</p>
      </div>
      {children}
    </div>
  )
}

function SwitchRow({
  label,
  description,
  checked,
  onChange
}: {
  label: string
  description: string
  checked: boolean
  onChange(value: boolean): void
}): React.JSX.Element {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-6 py-4">
      <div className="min-w-0">
        <p className="text-sm text-zinc-100">{label}</p>
        <p className="mt-0.5 text-sm text-zinc-500">{description}</p>
      </div>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(event) => onChange(event.currentTarget.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className="relative h-5 w-9 shrink-0 rounded-full bg-zinc-800 transition peer-checked:bg-white peer-focus-visible:ring-2 peer-focus-visible:ring-white/60 after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-zinc-400 after:transition peer-checked:after:translate-x-4 peer-checked:after:bg-black"
      />
    </label>
  )
}
