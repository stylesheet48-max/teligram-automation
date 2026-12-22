import { useCallback, useEffect, useState } from 'react';
import { callEndpoint, openExternal } from '../lib/api.js';
import { useAsync } from '../lib/hooks.js';
import {
  Badge, Button, Card, ConfirmDialog, CopyButton, EmptyState, ErrorState, StatusBadge, useToast,
} from '../components/ui.jsx';
import {
  AlertIcon, ArrowLeftIcon, ClockIcon, ExternalIcon, FileTextIcon, ImageIcon, LinkIcon,
  ListIcon, RefreshIcon, SendIcon, VideoIcon,
} from '../components/Icons.jsx';
import {
  contentTypeLabel, formatBytes, formatDateTime, mediaLabel, taskStatusTone, titleCase,
} from '../lib/format.js';

function InfoRow({ label, children }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-3 py-2" style={{ borderBottom: '1px solid var(--border)' }}>
      <div className="text-[0.72rem] font-bold uppercase tracking-wider text-muted sm:w-40 flex-shrink-0 pt-0.5">{label}</div>
      <div className="text-[0.86rem]" style={{ minWidth: 0, flex: 1, wordBreak: 'break-word' }}>{children}</div>
    </div>
  );
}

function MediaCard({ media, contentType }) {
  const isVideo = media?.mediaType === 'video' || contentType === 'video';
  const isPhoto = media?.mediaType === 'photo';
  return (
    <Card title="Media preview" subtitle="Stored as a Telegram file reference — never re-downloaded">
      <div className="media-preview">
        {isPhoto ? <ImageIcon size={34} /> : isVideo ? <VideoIcon size={34} /> : <FileTextIcon size={34} />}
        <div className="text-sm font-semibold text-primary">
          {media ? mediaLabel(media.mediaType) : 'Text-only post'}
        </div>
        <div className="text-[0.74rem] text-muted" style={{ maxWidth: 280 }}>
          {media
            ? 'Telegram requires an authenticated bot call to render this attachment, so the dashboard shows its stored metadata instead.'
            : contentType === 'video'
              ? 'No attachment was stored for this video entry.'
              : 'This post has no photo or video attachment; it will publish as a text message with link preview.'}
        </div>
      </div>
      {media ? (
        <div className="mt-3">
          <InfoRow label="Media type">{mediaLabel(media.mediaType)}</InfoRow>
          <InfoRow label="File size">{media.fileSize ? formatBytes(media.fileSize) : 'Not reported'}</InfoRow>
          <InfoRow label="File unique ID"><span className="mono code-box">{media.fileUniqueId || '—'}</span></InfoRow>
          <InfoRow label="Stored at">{formatDateTime(media.createdAt)}</InfoRow>
        </div>
      ) : null}
    </Card>
  );
}

export default function ContentDetails({ contentId }) {
  const toast = useToast();
  const { data, loading, error, reload, setData } = useAsync(
    () => callEndpoint('getContentDetails', { contentId: Number(contentId) }),
    [contentId],
  );
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [reconcileChecked, setReconcileChecked] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState(null);

  useEffect(() => {
    setConfirmOpen(false);
    setReconcileChecked(false);
    setRetryError(null);
  }, [contentId]);

  const doRetry = useCallback(async (confirmReconciliation) => {
    setRetrying(true);
    setRetryError(null);
    try {
      const result = await callEndpoint('retryContent', {
        contentId: Number(contentId),
        ...(confirmReconciliation ? { confirmReconciliation: true } : {}),
      });
      toast.push(
        result.stage === 'publish'
          ? 'Retry queued: publishing will be attempted again.'
          : 'Retry queued: content will be re-processed from the start.',
        'success',
      );
      setConfirmOpen(false);
      setReconcileChecked(false);
      reload();
    } catch (err) {
      setRetryError(err);
      if (confirmOpen) setConfirmOpen(false);
      toast.push(err.message || 'Retry failed.', 'error');
      // The content state may have changed; refresh but keep the error visible.
      reload();
    } finally {
      setRetrying(false);
    }
  }, [contentId, confirmOpen, reload, toast]);

  if (!data && loading) {
    return (
      <div className="space-y-4">
        <a href="#/content" className="btn btn-ghost btn-sm"><ArrowLeftIcon size={15} /> Back to content</a>
        <div className="glass p-5 space-y-3">
          <div className="skeleton" style={{ width: '40%', height: 18 }} />
          <div className="skeleton" style={{ width: '70%', height: 12 }} />
          <div className="skeleton" style={{ height: 80 }} />
        </div>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="space-y-4">
        <a href="#/content" className="btn btn-ghost btn-sm"><ArrowLeftIcon size={15} /> Back to content</a>
        <ErrorState error={error} onRetry={error?.code === 'CONTENT_NOT_FOUND' ? undefined : reload} />
      </div>
    );
  }

  const { content, media, publication, shortLinks, tasks, errors, retryInfo } = data;
  const canRetry = Boolean(retryInfo?.canRetry);
  const requiresReconciliation = Boolean(retryInfo?.requiresReconciliation);
  const unknown = publication?.publicationStatus === 'unknown_needs_reconciliation';

  const onRetryClick = () => {
    setRetryError(null);
    if (requiresReconciliation) {
      setReconcileChecked(false);
      setConfirmOpen(true);
      return;
    }
    setConfirmOpen(true);
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a href="#/content" className="btn btn-ghost btn-sm"><ArrowLeftIcon size={15} /> Back to content</a>
        <Button size="sm" onClick={reload} loading={loading}>
          <RefreshIcon size={15} /> Refresh
        </Button>
      </div>

      {error ? (
        <div className="notice notice-danger" role="alert">
          <div style={{ flex: 1 }}>Refresh failed: {error.message}</div>
          <Button size="sm" onClick={reload}>Retry</Button>
        </div>
      ) : null}

      {/* Header card */}
      <Card>
        <div className="flex flex-col sm:flex-row sm:items-start gap-3">
          <span className="media-thumb" style={{ width: 52, height: 52 }}>
            {media?.mediaType === 'photo' ? <ImageIcon size={24} />
              : media?.mediaType === 'video' || content.contentType === 'video' ? <VideoIcon size={24} />
                : <FileTextIcon size={24} />}
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[1.08rem] font-extrabold leading-snug" style={{ wordBreak: 'break-word' }}>{content.title}</h2>
              <StatusBadge status={content.processingStatus} kind="content" />
            </div>
            <div className="text-xs text-muted mt-1">
              Content #{content.id} · {contentTypeLabel(content.contentType)} ·{' '}
              {mediaLabel(media?.mediaType || 'none')} · received {formatDateTime(content.createdAt)}
            </div>
            <p className="text-sm mt-2 prewrap" style={{ color: 'var(--text)' }}>{content.description}</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-[0.72rem] font-bold uppercase tracking-wider text-muted">Original URL</span>
              <a href={content.originalUrl} target="_blank" rel="noopener noreferrer nofollow" className="link mono text-[0.78rem]" onClick={(ev) => { ev.preventDefault(); openExternal(content.originalUrl); }}>
                {content.originalUrl}
              </a>
              <CopyButton text={content.originalUrl} label="Copy URL" />
              <Button size="sm" onClick={() => openExternal(content.originalUrl)}>
                <ExternalIcon size={14} /> Open
              </Button>
            </div>
          </div>
        </div>
        {content.lastError ? (
          <div className="notice notice-danger mt-3" role="alert">
            <span style={{ marginTop: 2, flexShrink: 0 }}><AlertIcon size={17} /></span>
            <div style={{ minWidth: 0 }}>
              <div className="text-[0.72rem] font-bold uppercase tracking-wider mb-0.5">Last error (redacted)</div>
              <div className="text-[0.82rem] prewrap">{content.lastError}</div>
            </div>
          </div>
        ) : null}
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Short links */}
        <Card
          title="Generated short links"
          subtitle={shortLinks.length > 0 ? `${shortLinks.length} link${shortLinks.length === 1 ? '' : 's'}` : 'No link generated yet'}
        >
          {shortLinks.length === 0 ? (
            <EmptyState
              icon={<LinkIcon size={22} />}
              title="No short link yet"
              message={
                content.processingStatus === 'provider_pending'
                  ? 'Waiting for a verified, enabled provider with secure credentials. Provider use fails closed until then.'
                  : 'A short link appears here after a verified provider shortens the original URL.'
              }
            />
          ) : (
            <div className="space-y-2.5">
              {shortLinks.map((link) => (
                <div key={link.id} className="rounded-xl p-3" style={{ background: 'var(--surface-soft)', border: '1px solid var(--border)' }}>
                  <div className="flex items-start justify-between gap-2 flex-wrap">
                    <span className="mono text-[0.84rem] font-semibold text-accent" style={{ wordBreak: 'break-all' }}>{link.shortUrl}</span>
                    <Badge tone={link.status === 'active' ? 'success' : 'muted'}>{titleCase(link.status)}</Badge>
                  </div>
                  <div className="text-[0.72rem] text-muted mt-1">
                    Provider: {link.providerName || `#${link.providerId}`} · created {formatDateTime(link.createdAt)}
                  </div>
                  <div className="text-[0.72rem] text-muted truncate mt-0.5" title={link.originalUrl}>Original: {link.originalUrl}</div>
                  <div className="flex flex-wrap gap-2 mt-2.5">
                    <CopyButton text={link.shortUrl} label="Copy short link" />
                    <Button size="sm" onClick={() => openExternal(link.shortUrl)}>
                      <ExternalIcon size={14} /> Open in new context
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Publication */}
        <Card
          title="Publication"
          subtitle="Destination delivery status and Telegram message receipt"
          actions={publication ? <StatusBadge status={publication.publicationStatus} kind="publication" /> : null}
        >
          {!publication ? (
            <EmptyState
              icon={<SendIcon size={22} />}
              title="No publication record yet"
              message="A publication record is created when content is accepted and is used to track delivery safely."
            />
          ) : (
            <div>
              <InfoRow label="Status"><StatusBadge status={publication.publicationStatus} kind="publication" /></InfoRow>
              <InfoRow label="Attempts">{publication.attempts}</InfoRow>
              <InfoRow label="Destination channel">
                {publication.destinationGroupId ? <span className="mono code-box">{publication.destinationGroupId}</span> : <span className="text-muted">Not recorded yet</span>}
              </InfoRow>
              <InfoRow label="Destination message ID">
                {publication.destinationMessageId ? <span className="mono code-box">{publication.destinationMessageId}</span> : <span className="text-muted">Not recorded yet</span>}
              </InfoRow>
              <InfoRow label="Published at">{publication.publishedAt ? formatDateTime(publication.publishedAt) : <span className="text-muted">—</span>}</InfoRow>
              <InfoRow label="Updated at">{formatDateTime(publication.updatedAt)}</InfoRow>
              {publication.lastError ? (
                <div className="notice notice-danger mt-3" role="alert">
                  <div className="prewrap text-[0.82rem]">{publication.lastError}</div>
                </div>
              ) : null}
              {unknown ? (
                <div className="notice notice-warning mt-3">
                  <div>
                    The previous send outcome is unknown (for example a timeout). LinkFlow never retries ambiguous sends
                    automatically. Check the destination channel by hand first, then confirm reconciliation to retry.
                  </div>
                </div>
              ) : null}
            </div>
          )}

          {/* Safe retry */}
          <div className="mt-4 rounded-xl p-3" style={{ background: 'var(--surface-soft)', border: '1px solid var(--border)' }}>
            <div className="text-[0.82rem] font-semibold">Safe retry &amp; reconciliation</div>
            {retryError ? (
              <div className="notice notice-danger mt-2" role="alert">
                <div style={{ minWidth: 0 }}>
                  <div className="text-[0.82rem]" style={{ wordBreak: 'break-word' }}>{retryError.message}</div>
                  {retryError.code ? <div className="text-[0.7rem] mono text-muted mt-0.5">{retryError.code}</div> : null}
                </div>
              </div>
            ) : null}
            {canRetry ? (
              <>
                <p className="text-[0.76rem] text-muted mt-1">
                  {requiresReconciliation
                    ? 'Confirmation is required because the last Telegram send outcome is unknown.'
                    : 'Retry re-queues this content from the appropriate safe stage. It never duplicates an already-published post.'}
                </p>
                <Button
                  variant={requiresReconciliation ? 'danger' : 'primary'}
                  size="sm"
                  className="mt-2.5"
                  onClick={onRetryClick}
                  disabled={retrying}
                >
                  {requiresReconciliation ? 'Confirm reconciliation & retry…' : 'Retry content…'}
                </Button>
              </>
            ) : (
              <p className="text-[0.76rem] text-muted mt-1">
                {retryInfo?.message || 'Retry is not available for this content in its current state.'}
                {retryInfo?.reason ? <span className="mono text-[0.68rem] block mt-0.5">{retryInfo.reason}</span> : null}
              </p>
            )}
          </div>
        </Card>

        <MediaCard media={media} contentType={content.contentType} />

        {/* Processing timeline */}
        <Card title="Processing timeline" subtitle={`${tasks.length} task record${tasks.length === 1 ? '' : 's'} (latest 20)`}>
          {tasks.length === 0 ? (
            <EmptyState
              icon={<ClockIcon size={22} />}
              title="No task records yet"
              message="Pipeline tasks (processing, short-link generation, publishing) appear here with attempts and next run times."
            />
          ) : (
            <div className="pt-1">
              {tasks.map((task) => (
                <div key={task.id} className="timeline-item">
                  <span className="timeline-dot" aria-hidden="true" />
                  <div className="flex items-start justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[0.84rem] font-semibold">{titleCase(task.taskType)}</span>
                      <Badge tone={taskStatusTone(task.taskStatus)}>{titleCase(task.taskStatus)}</Badge>
                    </div>
                    <span className="text-[0.68rem] text-muted">{formatDateTime(task.updatedAt || task.createdAt)}</span>
                  </div>
                  <div className="text-[0.72rem] text-muted mt-0.5">
                    Task #{task.id} · attempts {task.attempts}/{task.maxAttempts}
                    {task.nextRunAt ? ` · next run ${formatDateTime(task.nextRunAt)}` : ''}
                  </div>
                  {task.lastError ? <div className="text-[0.74rem] text-danger mt-1" style={{ wordBreak: 'break-word' }}>{task.lastError}</div> : null}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Error logs */}
      <Card
        title="Error details"
        subtitle="Redacted diagnostic messages linked to this content"
        actions={<a href="#/logs?kind=error" className="btn btn-ghost btn-sm"><ListIcon size={14} /> Error logs</a>}
      >
        {errors.length === 0 ? (
          <EmptyState
            icon={<AlertIcon size={22} />}
            title="No errors recorded"
            message="Errors related to this content will be shown here with secrets redacted."
          />
        ) : (
          <div className="space-y-2">
            {errors.map((entry) => (
              <div key={entry.id} className="rounded-xl p-3" style={{ background: 'var(--surface-soft)', border: '1px solid var(--border)' }}>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="danger">{entry.errorCode}</Badge>
                  <span className="text-[0.74rem] text-muted mono">{entry.module}</span>
                  <span className="text-[0.68rem] text-muted ml-auto">{formatDateTime(entry.createdAt)}</span>
                </div>
                {entry.errorMessage ? <div className="text-[0.8rem] text-muted mt-1.5 prewrap">{entry.errorMessage}</div> : null}
              </div>
            ))}
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={confirmOpen}
        title={requiresReconciliation ? 'Confirm reconciliation and retry' : 'Retry this content?'}
        message={requiresReconciliation
          ? `The last publication attempt for “${content.title}” has an unknown Telegram outcome. Retrying will reset the publication state and send the post again. Only continue after you have checked the destination channel and confirmed the post is not already there.`
          : `This will reset the failed attempt for “${content.title}” and queue a new safe attempt. Already-published content is never republished.`}
        confirmLabel={requiresReconciliation ? 'Retry after reconciliation' : 'Queue retry'}
        tone={requiresReconciliation ? 'danger' : 'primary'}
        busy={retrying}
        confirmDisabled={requiresReconciliation && !reconcileChecked}
        onCancel={() => { if (!retrying) { setConfirmOpen(false); setReconcileChecked(false); } }}
        onConfirm={() => doRetry(requiresReconciliation)}
      >
        {requiresReconciliation ? (
          <label className="flex items-start gap-2 text-[0.82rem]" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={reconcileChecked}
              onChange={(ev) => setReconcileChecked(ev.target.checked)}
              disabled={retrying}
              style={{ marginTop: 3, width: 16, height: 16, accentColor: 'var(--danger)' }}
            />
            <span>I checked the destination channel and confirm the post is not already published. I understand a duplicate may be sent otherwise.</span>
          </label>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
