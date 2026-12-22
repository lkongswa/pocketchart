import React, { useState, useEffect, useRef } from 'react';
import { Download, RefreshCw, CheckCircle, X, ShieldCheck, ShieldAlert, AlertTriangle, ExternalLink } from 'lucide-react';

type UpdateState = 'idle' | 'available' | 'backing-up' | 'needs-backup' | 'downloading' | 'ready' | 'backup-failed' | 'download-failed';

export default function UpdateNotification() {
  const [state, setState] = useState<UpdateState>('idle');
  const [version, setVersion] = useState('');
  const [progress, setProgress] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [whyNoBackup, setWhyNoBackup] = useState<'no-folder' | 'unreachable' | 'failed'>('no-folder');
  // How this update's backup turned out, so Retry doesn't back up or ask a second time.
  const backupRef = useRef<'made' | 'declined' | undefined>(undefined);

  useEffect(() => {
    // Listen for update events from the main process. The two distinct failure
    // modes (backup vs download) come in on different channels so we can show
    // the right message and the right recovery action.
    const unsubs = [
      window.api.update.onAvailable((info: any) => {
        setVersion(info.version);
        backupRef.current = undefined;
        setState('available');
        setDismissed(false);
        setErrorMessage('');
      }),
      window.api.update.onBackupComplete?.(() => {
        backupRef.current = backupRef.current || 'made';
        setState('downloading');
      }),
      window.api.update.onProgress((prog: any) => {
        setState('downloading');
        setProgress(prog.percent);
      }),
      window.api.update.onDownloaded((info: any) => {
        setVersion(info.version);
        setState('ready');
      }),
      window.api.update.onNotAvailable(() => {
        setState('idle');
      }),
      window.api.update.onBackupFailed?.((info?: { message: string }) => {
        setErrorMessage(info?.message || 'Automatic backup failed.');
        setState('backup-failed');
      }),
      window.api.update.onDownloadFailed?.((info: { message: string }) => {
        setErrorMessage(info?.message || 'Update download failed.');
        setState('download-failed');
      }),
      window.api.update.onError?.((info: { message: string }) => {
        // Surface autoUpdater-level errors only if we're not already showing a more specific state.
        setErrorMessage((prev) => prev || info?.message || 'Updater error');
        setState((prev) => (prev === 'downloading' || prev === 'backing-up' ? 'download-failed' : prev));
      }),
    ].filter(Boolean) as Array<() => void>;

    return () => { unsubs.forEach(fn => fn?.()); };
  }, []);

  const handleDownload = async () => {
    setState('backing-up');
    setProgress(0);
    setErrorMessage('');
    try {
      // Backend will backup first, then download. If either step fails it throws,
      // but the *specific* failure state has already been set via the channel
      // events above — so we don't need to guess here.
      const result = await window.api.update.download({ backup: backupRef.current });
      if (result?.needsBackup) {
        setWhyNoBackup(result.needsBackup);
        setState('needs-backup');
      }
    } catch (err: any) {
      console.error('Update blocked:', err);
      // Defensive fallback only — main.ts emits backup-failed or download-failed
      // before throwing, so state should already be correct. Avoid clobbering it.
      setState((prev) => (prev === 'backup-failed' || prev === 'download-failed' ? prev : 'download-failed'));
      setErrorMessage((prev) => prev || err?.message || 'Update failed');
    }
  };

  const handleManualBackup = async () => {
    const before = state;
    setState('backing-up');
    setErrorMessage('');
    try {
      const result = await window.api.backup.exportManual();
      if (!result) { setState(before); return; } // they closed the save window
      backupRef.current = 'made';
      handleDownload();
    } catch (err: any) {
      console.error('Manual backup failed:', err);
      setErrorMessage(String(err?.message || '').replace(/^Error invoking remote method '[^']+': (Error: )?/, '') || 'The backup could not be saved there.');
      setState(before);
    }
  };

  const handleOpenReleasePage = () => {
    const url = version
      ? `https://github.com/lkongswa/pocketchart/releases/tag/v${version}`
      : 'https://github.com/lkongswa/pocketchart/releases/latest';
    window.api.shell.openExternal(url);
  };

  const handleInstall = () => {
    window.api.update.install();
  };

  // Don't show anything if no update or user dismissed
  if (state === 'idle' || dismissed) return null;

  return (
    <div className="fixed bottom-6 right-6 z-50 max-w-sm animate-in slide-in-from-bottom-4">
      <div className="card p-4 shadow-lg border-2 border-amber-400 bg-[var(--color-bg)] animate-[gold-pulse_2s_ease-in-out_infinite]"
        style={{ boxShadow: '0 0 15px rgba(251, 191, 36, 0.4), 0 4px 12px rgba(0, 0, 0, 0.1)' }}>
        <div className="flex items-start gap-3">
          {/* Icon */}
          <div className="flex-shrink-0 mt-0.5">
            {state === 'available' && (
              <Download className="w-5 h-5 text-[var(--color-primary)]" />
            )}
            {state === 'backing-up' && (
              <ShieldCheck className="w-5 h-5 text-amber-500 animate-pulse" />
            )}
            {state === 'needs-backup' && (
              <ShieldAlert className="w-5 h-5 text-amber-500" />
            )}
            {(state === 'backup-failed' || state === 'download-failed') && (
              <ShieldAlert className="w-5 h-5 text-red-500" />
            )}
            {state === 'downloading' && (
              <RefreshCw className="w-5 h-5 text-[var(--color-primary)] animate-spin" />
            )}
            {state === 'ready' && (
              <CheckCircle className="w-5 h-5 text-[var(--color-success)]" />
            )}
          </div>

          {/* Content */}
          <div className="flex-1 min-w-0">
            {state === 'available' && (
              <>
                <p className="text-sm font-medium text-[var(--color-text)]">
                  Update Available
                </p>
                <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                  PocketChart v{version} is ready to download. Your data is backed up first.
                </p>
                <button
                  onClick={handleDownload}
                  className="btn-primary text-xs mt-2 py-1.5 px-3"
                >
                  <Download size={12} className="mr-1" />
                  Download Update
                </button>
              </>
            )}

            {state === 'backing-up' && (
              <>
                <p className="text-sm font-medium text-[var(--color-text)]">
                  Backing up your data...
                </p>
                <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                  Records and uploaded documents, before the update downloads.
                </p>
              </>
            )}

            {state === 'needs-backup' && (
              <div data-testid="update-needs-backup">
                <p className="text-sm font-medium text-[var(--color-text)]">
                  Back up before updating?
                </p>
                <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                  {whyNoBackup === 'no-folder' && 'You haven’t chosen a backup folder, so PocketChart couldn’t back up for you.'}
                  {whyNoBackup === 'unreachable' && 'PocketChart can’t reach your backup folder, so no backup was made.'}
                  {whyNoBackup === 'failed' && 'The backup to your backup folder didn’t finish.'}
                  {' '}There is only a quick copy of your records on this computer, without your uploaded documents.
                </p>
                {errorMessage && (
                  <p className="text-xs text-red-600 mt-1 break-words">{errorMessage}</p>
                )}
                <div className="flex gap-2 mt-2 flex-wrap">
                  <button onClick={handleManualBackup} className="btn-primary text-xs py-1.5 px-3">
                    <ShieldCheck size={12} className="mr-1" />
                    Back Up Now
                  </button>
                  <button
                    onClick={() => { backupRef.current = 'declined'; handleDownload(); }}
                    className="btn-secondary text-xs py-1.5 px-3"
                  >
                    Update Without It
                  </button>
                </div>
                {whyNoBackup !== 'failed' && (
                  <p className="text-[11px] text-[var(--color-text-secondary)] mt-2">
                    {whyNoBackup === 'no-folder'
                      ? 'Choose a folder in Settings › Backup & Export and this happens on its own next time.'
                      : 'If it’s on a drive that isn’t plugged in, connect it. Or choose another folder in Settings › Backup & Export.'}
                  </p>
                )}
              </div>
            )}

            {state === 'backup-failed' && (
              <>
                <p className="text-sm font-medium text-red-600">
                  Backup Failed
                </p>
                <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                  A backup is required before updating. The automatic backup failed.
                </p>
                {errorMessage && (
                  <p className="text-[11px] text-[var(--color-text-secondary)] mt-1 font-mono break-words">
                    {errorMessage}
                  </p>
                )}
                <div className="flex gap-2 mt-2">
                  <button
                    onClick={handleDownload}
                    className="btn-primary text-xs py-1.5 px-3"
                  >
                    <RefreshCw size={12} className="mr-1" />
                    Retry
                  </button>
                  <button
                    onClick={handleManualBackup}
                    className="btn-secondary text-xs py-1.5 px-3"
                  >
                    <ShieldCheck size={12} className="mr-1" />
                    Backup Manually
                  </button>
                </div>
              </>
            )}

            {state === 'download-failed' && (
              <>
                <p className="text-sm font-medium text-red-600">
                  Update Download Failed
                </p>
                <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                  PocketChart v{version} could not be downloaded. Nothing was changed. Check your
                  internet connection and try again.
                </p>
                {errorMessage && (() => {
                  // Some electron-updater errors (notably signature-mismatch) embed a
                  // full Authenticode JSON dump in the message, hundreds of lines long.
                  // Show only the first ~200 chars so the modal can't overflow its bounds.
                  const trimmed = errorMessage.length > 200
                    ? errorMessage.slice(0, 200).trimEnd() + '…'
                    : errorMessage;
                  return (
                    <p className="text-[11px] text-[var(--color-text-secondary)] mt-1 font-mono break-words max-h-16 overflow-y-auto">
                      {trimmed}
                    </p>
                  );
                })()}
                <div className="flex gap-2 mt-2 flex-wrap">
                  <button
                    onClick={handleDownload}
                    className="btn-primary text-xs py-1.5 px-3"
                  >
                    <RefreshCw size={12} className="mr-1" />
                    Retry
                  </button>
                  <button
                    onClick={handleOpenReleasePage}
                    className="btn-secondary text-xs py-1.5 px-3"
                    title="Open the release page on GitHub to install manually"
                  >
                    <ExternalLink size={12} className="mr-1" />
                    Get from GitHub
                  </button>
                </div>
              </>
            )}

            {state === 'downloading' && (
              <>
                <p className="text-sm font-medium text-[var(--color-text)]">
                  Downloading v{version}...
                </p>
                {backupRef.current === 'declined' ? (
                  <p className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">No backup made. Quick copy on this computer only.</p>
                ) : (
                  <p className="text-[11px] text-emerald-600 flex items-center gap-1 mt-0.5">
                    <ShieldCheck className="w-3 h-3" /> Data backed up
                  </p>
                )}
                <div className="mt-2 w-full bg-gray-200 rounded-full h-1.5">
                  <div
                    className="bg-[var(--color-primary)] h-1.5 rounded-full transition-all duration-300"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <p className="text-xs text-[var(--color-text-secondary)] mt-1">
                  {progress}% complete
                </p>
              </>
            )}

            {state === 'ready' && (
              <>
                <p className="text-sm font-medium text-[var(--color-text)]">
                  Update Ready
                </p>
                <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                  v{version} has been downloaded. Restart to apply.
                </p>
                <div className="flex gap-2 mt-2">
                  <button
                    onClick={handleInstall}
                    className="btn-primary text-xs py-1.5 px-3"
                  >
                    <RefreshCw size={12} className="mr-1" />
                    Restart Now
                  </button>
                  <button
                    onClick={() => setDismissed(true)}
                    className="btn-secondary text-xs py-1.5 px-3"
                  >
                    Later
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Close button (only for non-terminal failure / pending states) */}
          {(state === 'available' || state === 'needs-backup' || state === 'backup-failed' || state === 'download-failed') && (
            <button
              onClick={() => setDismissed(true)}
              className="text-[var(--color-text-secondary)] hover:text-[var(--color-text)] flex-shrink-0"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
