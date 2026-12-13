import type { Row } from '../core/query'
import type { MatchEvidence } from '../core/search-match'
import { qualityBadge, type SessionDetail } from '../core/session-detail'
import { LABEL_COLUMNS, shareLines, type PreviewLine } from './Preview'
import { boundedDisplayText, boundedPathTail, ellipsizedDisplayText, wrappedDisplayLines } from './text'

const SUMMARY_CODE_UNITS = 8192

/** Geometry of the quick preview; full retained history belongs to the reader. */
export interface SummaryOptions {
  columns: number
  maxLines: number
  examples?: string[]
}

/** Keep the first native hit in the visible cells, retaining UTF-16 offsets for highlighting. */
function passage({ text, field, spans }: MatchEvidence, columns: number): PreviewLine {
  const width = Math.max(1, columns - LABEL_COLUMNS)
  if (Bun.stringWidth(text) <= width) return { text, label: field, spans }
  const first = spans[0]
  const before = first ? text.slice(0, first.start) : ''
  const prefix = boundedPathTail(before, Math.floor(width / 3))
  const shift = before.length - prefix.length
  const clipped = ellipsizedDisplayText(prefix + text.slice(before.length), width)
  const end = clipped.endsWith('…') ? clipped.length - 1 : clipped.length
  return {
    text: clipped, label: field,
    spans: spans.map(span => ({ start: span.start - shift, end: Math.min(end, span.end - shift) }))
      .filter(span => span.start < span.end),
  }
}

/**
 * Builds the selected-session preview without reading the database or changing
 * selection. Evidence may belong to a matching child while the title and launch
 * target remain the selected row. Metadata precedes fairly shared summaries;
 * the renderer clips metadata itself when even that exceeds the pane height.
 */
export function buildSummaryLines(
  row: Row | undefined,
  detail: SessionDetail | null,
  evidence: MatchEvidence | null,
  { columns, maxLines, examples }: SummaryOptions,
): PreviewLine[] {
  if (!row || !detail) return []
  const title = row.title ?? '(no title)'
  const lines: PreviewLine[] = [{ text: ellipsizedDisplayText(title, columns), bold: true }]
  const badge = qualityBadge(detail.reasons)
  if (badge) lines.push({ text: `${badge} · Actions → Session details`, color: 'yellow' })
  // A title match on the selected row is already the line above; light the
  // matched words there instead of printing the same title a second time.
  if (evidence && evidence.uid === row.uid && evidence.field === 'title' && evidence.text === lines[0]!.text) {
    lines[0]!.spans = evidence.spans
  } else if (evidence) {
    if (evidence.uid !== row.uid) {
      lines.push({ text: boundedDisplayText(`Matched related session ${evidence.uid}`, columns) })
    }
    lines.push(passage(evidence, columns))
  }
  const files = detail.fileCount === null ? 'File details unavailable'
    : `${detail.fileCountCapped ? 'at least ' : ''}${detail.fileCount} ${detail.fileCount === 1 ? 'file' : 'files'}`
  lines.push({ text: boundedDisplayText(`${row.gitBranch ?? 'No branch'} · ${files}`, columns), dim: true })

  const incomplete = detail.reasons.some(reason => ['truncated', 'degraded', 'reader-cap'].includes(reason))
  const replyLabel = !detail.ordered ? 'Reply text' : incomplete ? 'Last retained reply' : 'Latest reply'
  const summaries = [
    { label: detail.ordered ? 'Latest request' : 'Prompt text', body: detail.latestUser },
    { label: replyLabel, body: detail.latestReply },
  ]
  const normalizedTitle = (row.title ?? '').trim().toLocaleLowerCase()
  const blocks = summaries.flatMap(({ label, body }) => {
    if (!body || body.trim().toLocaleLowerCase() === normalizedTitle) return []
    // Bound before wrapping: cursor movement must never reflow a full transcript.
    return [{ lead: label.length + 1, rows: wrappedDisplayLines(`${label}: ${body.slice(0, SUMMARY_CODE_UNITS)}`, columns) }]
  })
  const shares = shareLines(Math.max(0, maxLines - lines.length), blocks.map(block => block.rows.length))
  blocks.forEach((block, index) => {
    block.rows.slice(0, shares[index]).forEach((text, row) => lines.push(row === 0 ? { text, lead: block.lead } : { text }))
  })
  if (examples && lines.length < maxLines) {
    const first = detail.turns.find(turn => turn.role === 'user')?.text
    if (first && first !== detail.latestUser && first !== title && !detail.reasons.includes('reader-cap')) {
      lines.push({text: boundedDisplayText('First prompt: ' + first.slice(0, SUMMARY_CODE_UNITS), columns), lead: 14})
    }
    for (const path of examples) {
      if (lines.length >= maxLines) break
      const clean = boundedDisplayText(path, 512)
      lines.push({text: 'File: ' + boundedPathTail(clean, columns - 6), lead: 6})
    }
  }
  // Separate sections only with space left over after displaying the actual content.
  if (examples) {
    const spaced: PreviewLine[] = []
    let spare = maxLines - lines.length
    for (const line of lines) {
      if (line.lead && spare > 0 && !(line.text.startsWith('File: ') && spaced.at(-1)?.text.startsWith('File: '))) {
        spaced.push({ text: ' ' })
        spare--
      }
      spaced.push(line)
    }
    return spaced
  }
  return lines
}
