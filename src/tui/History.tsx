import { accent, panel, quiet, raised, ruled, selectedText, selection, sunken, warning } from './theme'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Box, Text, useApp, useInput, useStdin } from 'ink'
import type { SessionDetail } from '../core/session-detail'
import type { MatchEvidence } from '../core/search-match'
import { projectName, relTime } from '../render'
import type { PickerRestore, ReaderAnchor } from './state'
import { fitKeys } from './keys'
import { headerLines, type HeaderPart } from './header'
import { readerLayout, type ReaderLayout } from './layout'
import { Line, Lines } from './Line'
import { clientColor } from './List'
import {
  anchorLine, buildHistoryLines, findHistory, HEADING_OFFSET, litLine, looseLines, nextHit, promptRows, rail, readerTurns,
  type HistoryHit, type HistoryLine, type ReaderTurn,
} from './reader-lines'
import { cutLine, lineWidth, wrapLine, type RichLine, type Segment } from './rich-text'
import { filesCard, heading, metaLine, type SessionFacts } from './summary'
import { boundedDisplayText, boundedPathTail, ellipsizedDisplayText, wrappedDisplayLines } from './text'
import { Menu } from './ActionMenu'

const NO_EXTRA_LINES: readonly string[] = []
/** Columns of the bar that says how far the reader is. */
const PROGRESS = 12

/** Reader input and continuity callbacks. */
export interface HistoryProps {
  detail: SessionDetail
  /** What the session is known by; without it only the conversation shows. */
  session?: SessionFacts
  now?: number
  evidence?: MatchEvidence | null
  rows: number
  columns: number
  initial?: PickerRestore['reader']
  onPosition(value: PickerRestore['reader']): void
  onClose(): void
  onRefresh?(): void
  /** Opens the session again, as enter does in the list. */
  onResume?(): void
  onActions?(): void
  /** What enter would do, or why it cannot. */
  launch?: { text: string; problem: boolean; label: string }
  helpOpen?: boolean
  onHelpClose?(): void
  /** Bounded file events and provenance notices supplied by the selected-session loader. */
  extraLines?: readonly string[]
  refreshWarning?: string
}

/** One prompt in the table of contents. */
interface Entry { number: number; text: string; row: number; hits: number }

/** The prompts beside the conversation, with the one being read in view. */
function PromptPanel({ entries, total, current, finding, layout }: { entries: readonly Entry[]; total: string; current: number; finding: boolean; layout: ReaderLayout }) {
  const { promptsWidth: width, bodyRows, roomy } = layout
  const [before, after, y] = roomy ? [2, 2, 1] : [1, 1, 0]
  const digits = String(entries.at(-1)?.number ?? 0).length
  const count = finding ? 4 : 0
  const room = Math.max(1, width - 1 - before - digits - 2 - after - count)
  const rows = Math.max(0, bodyRows - 2 * y - 1 - (roomy ? 1 : 0))
  const { shown, apart } = useMemo(() => {
    const blocks = entries.map(entry => {
      const lines = wrapLine([{ text: boundedDisplayText(entry.text, room * 3), tone: 'plain' }], room)
      return lines.length > 2 ? [lines[0]!, cutLine(lines[1]!, room, true)] : lines
    })
    const lines = blocks.reduce((sum, block) => sum + block.length, 0)
    const apart = lines + blocks.length - 1 <= rows ? 1 : 0
    // Without room for all of them, one line each shows the most.
    return { shown: lines <= rows ? blocks : entries.map(entry => [cutLine([{ text: boundedDisplayText(entry.text, room + 1), tone: 'plain' }], room)]), apart }
  }, [entries, room, rows])
  const fits = shown.reduce((sum, block) => sum + block.length, 0) <= rows
  const start = fits ? 0 : Math.max(0, Math.min(current - Math.floor(rows / 2), entries.length - rows))
  return <Box width={width} height={bodyRows} flexShrink={0} flexDirection="column" overflow="hidden" backgroundColor={panel} paddingY={y}>
    <Box paddingLeft={1 + before}><Line line={heading('YOUR PROMPTS', total)}/></Box>
    {roomy && <Text> </Text>}
    {shown.slice(start, fits ? undefined : start + rows).map((block, offset) => {
      const entry = entries[start + offset]!
      const active = start + offset === current
      const lit = active ? { backgroundColor: selection } : {}
      return <React.Fragment key={entry.number}>
        {apart > 0 && offset > 0 && <Text> </Text>}
        {block.map((line, index) => {
          const hits = finding && !index && entry.hits ? String(entry.hits).padStart(count) : ' '.repeat(count)
          return <Text key={index} wrap="truncate-end" bold={active} {...(active ? { color: selectedText, ...lit } : {})}>
            <Text color={accent} {...lit}>{active ? '▌' : ' '}</Text>{' '.repeat(before)}
            <Text {...(active ? { color: accent, ...lit } : quiet)}>{(index ? '' : String(entry.number)).padStart(digits)}</Text>{'  '}
            {line.map(part => part.text).join('')}{' '.repeat(Math.max(0, room - lineWidth(line)))}
            <Text color={warning} {...lit}>{hits}</Text>{' '.repeat(after)}
          </Text>
        })}
      </React.Fragment>
    })}
  </Box>
}

/** What is known about the session, for a panel of the given width. */
function sessionFacts(session: SessionFacts, detail: SessionDetail, now: number, launch: HistoryProps['launch'], columns: number): RichLine[] {
  const { files, prompts } = detail
  const client = boundedDisplayText(session.clientLabel ?? session.client, 24)
  const edited = files.recorded ? `${files.edited} edited` : String(files.edited + files.read + files.unknown)
  const facts: [string, string, string?][] = [
    ['client', client, clientColor(client)],
    ['project', session.cwd ? projectName(session.cwd) : '-'],
    ['branch', session.gitBranch ?? '-'],
    ['last used', relTime(session.endedAt, now)],
    ['prompts', prompts.total === null ? 'not recorded' : `${prompts.atLeast ? 'at least ' : ''}${prompts.total}`],
    ['files', files.entries.length ? `${files.atLeast ? 'at least ' : ''}${edited}` : files.recorded ? 'none' : 'not recorded'],
    ['id', session.uid],
  ]
  const room = Math.max(1, columns - 11)
  return [
    heading('SESSION'), [],
    ...facts.map(([name, value, color]): RichLine => [{ text: name.padEnd(11), tone: 'dim' }, { text: ellipsizedDisplayText(value, room), tone: 'plain', ...(color ? { color } : {}) }]),
    ...(launch ? [[], ...wrapLine([{ text: boundedDisplayText(launch.text, 200), tone: launch.problem ? 'warn' : 'accent' }], columns)] : []),
  ]
}

/** One row of the conversation: its bar, its text and its background. */
function BodyRow({ line, parts, columns, current }: { line: HistoryLine; parts: RichLine; columns: number; current: boolean }) {
  if (line.kind === 'spacer') return <Text> </Text>
  if (line.kind === 'prompt') {
    const lit = { backgroundColor: current ? selection : raised }
    const number = line.number === undefined ? '' : String(line.number)
    const room = Math.max(0, columns - 2 - lineWidth(parts) - 1)
    return <Text wrap="truncate-end" bold {...lit}>
      <Text color={accent} {...lit}>▌ </Text>
      {parts.map((part, index) => <Text key={index} {...(part.tone === 'hit' ? { color: 'black', backgroundColor: accent } : part.tone === 'found' ? { color: warning, ...lit } : { ...(selectedText ? { color: selectedText } : {}), ...lit })}>{part.text}</Text>)}
      <Text bold={false} {...quiet} {...lit}>{number.length < room ? `${number.padStart(room)} ` : ' '.repeat(room + 1)}</Text>
    </Text>
  }
  if (line.kind === 'code') {
    const lit = sunken ? { backgroundColor: sunken } : {}
    return <Text wrap="truncate-end" {...lit}>
      {'  '}{parts.map((part, index) => <Text key={index} {...(part.tone === 'hit' ? { color: 'black', backgroundColor: accent } : part.tone === 'found' ? { color: warning, bold: true, ...lit } : lit)}>{part.text}</Text>)}
      {' '.repeat(Math.max(0, columns - 2 - lineWidth(parts)))}
    </Text>
  }
  return <Line line={[{ text: '  ', tone: 'plain' }, ...(line.kind === 'client' ? parts.map((part): Segment => part.tone === 'plain' ? { ...part, tone: 'dim' } : part) : parts)]}/>
}

/** Full-screen retained conversation reader with semantic position and literal find. */
export function History({
  detail, session, now = Date.now(), evidence, rows, columns, initial, onPosition, onClose, onRefresh, onResume, onActions, launch,
  helpOpen = false, onHelpClose, extraLines = NO_EXTRA_LINES, refreshWarning,
}: HistoryProps) {
  const { exit } = useApp()
  const { stdin } = useStdin()
  const width = Math.max(1, Math.min(512, columns))
  const height = Math.max(1, rows)
  const { turns, aliases } = useMemo((): { turns: ReaderTurn[]; aliases: ReadonlyMap<number, number> } => detail.ordered ? readerTurns(detail.turns) : {
    turns: [
      ...(detail.latestUser ? [{ ordinal: -1, role: 'user', text: detail.latestUser, label: 'PROMPT TEXT' }] : []),
      ...(detail.latestReply ? [{ ordinal: -2, role: 'assistant', text: detail.latestReply, label: 'REPLY TEXT' }] : []),
    ],
    aliases: new Map(),
  }, [detail])
  /** The shown turn that holds a stored position. */
  const resolve = (value: ReaderAnchor): ReaderAnchor => {
    const stand = value.ordinal === null ? undefined : aliases.get(value.ordinal)
    return stand === undefined ? value : { ...value, ordinal: stand }
  }
  const [anchor, setAnchor] = useState<ReaderAnchor>(() => resolve(initial?.anchor.uid === detail.uid
    ? initial.anchor
    : { uid: detail.uid, ordinal: evidence?.anchor?.ordinal ?? turns[0]?.ordinal ?? null,
      offset: evidence?.anchor?.offset ?? HEADING_OFFSET, fallbackLine: 0 }))
  const [findText, setFindText] = useState(initial?.findText ?? '')
  const [hitIndex, setHitIndex] = useState(initial?.hitIndex ?? -1)
  const hitIndexRef = useRef(hitIndex)
  hitIndexRef.current = hitIndex
  const [finding, setFinding] = useState(false)
  const hits = useMemo(() => findHistory(turns, findText), [turns, findText])
  const [fallbackMatch] = useState(Boolean(initial?.findText))
  const unlocated = !hits.length && (fallbackMatch || Boolean(evidence && !evidence.anchor && evidence.field !== 'title'))
  const notices = [
    ...(refreshWarning ? [refreshWarning] : []),
    ...(unlocated ? ['Match location unavailable in retained history'] : []),
    ...(detail.reasons.includes('reader-cap') ? ['retained history capped'] : []),
  ].flatMap(text => wrappedDisplayLines(text, width)).slice(0, Math.max(0, height - 3))
  const layout = readerLayout(width, height, height >= 4 ? notices.length : 0, turns.some(turn => turn.number !== undefined))
  const { textColumns, bodyRows, bodyWidth, roomy, airy, margin, gap } = layout
  const padding = roomy ? 1 : 0
  const title = session?.title ? ellipsizedDisplayText(session.title, textColumns) : ''
  const head: RichLine[] = session && layout.titled ? [[{ text: title || 'Untitled session', tone: 'bold' }], cutLine(metaLine(session, now), textColumns), []] : []
  const room = Math.max(1, bodyRows - 2 * padding - head.length)
  // Two columns before the text, where a prompt has its bar.
  const lineColumns = Math.max(1, textColumns - 2)
  const lines = useMemo(() => {
    const body = buildHistoryLines(turns, lineColumns, airy).map(line => detail.ordered ? line : { ...line, ordinal: null, legacyOrdinal: line.ordinal ?? undefined })
    if (extraLines.length) {
      if (body.length) body.push({ line: [], ordinal: null, offset: 0, endOffset: 0, kind: 'spacer' })
      body.push(...looseLines([session ? 'FILES, IN ORDER' : 'FILES'], lineColumns, 'heading'), ...looseLines(extraLines, lineColumns))
    }
    return body.length ? body : looseLines(['No retained conversation'], lineColumns)
  }, [turns, detail.ordered, lineColumns, airy, extraLines, session])
  const maximum = Math.max(0, lines.length - room)
  const reached = anchorLine(lines, anchor)
  const top = Math.min(maximum, reached)
  const positionCallback = useRef(onPosition)
  positionCallback.current = onPosition
  useEffect(() => { positionCallback.current({ anchor, findText, hitIndex }) }, [anchor, findText, hitIndex])

  const prompts = useMemo(() => promptRows(lines), [lines])
  /** The prompt a row belongs to, by its place in the list; -1 above the first. */
  const promptAt = (row: number): number => prompts.findLastIndex(prompt => prompt.row <= row + 1)
  // Near the end the view cannot scroll further, and the anchor still knows which prompt was asked for.
  const current = Math.max(0, promptAt(reached))
  /** The row a hit is on. */
  const hitRow = (hit: HistoryHit): number => detail.ordered
    ? anchorLine(lines, { uid: detail.uid, ordinal: hit.ordinal, offset: hit.start, fallbackLine: -1 })
    : anchorLine(lines.map(line => ({ ...line, ordinal: line.legacyOrdinal ?? null })), { uid: detail.uid, ordinal: hit.ordinal, offset: hit.start, fallbackLine: -1 })
  const hitRows = useMemo(() => {
    const rowsOf = new Map<number | null, number[]>()
    lines.forEach((line, index) => {
      const ordinal = detail.ordered ? line.ordinal : line.legacyOrdinal ?? null
      const known = rowsOf.get(ordinal)
      if (known) known.push(index); else rowsOf.set(ordinal, [index])
    })
    return hits.map(hit => (rowsOf.get(hit.ordinal) ?? [0]).findLast(row => lines[row]!.offset <= hit.start) ?? 0)
  }, [hits, lines, detail.ordered])
  const entries = useMemo((): Entry[] => {
    const texts = new Map(turns.flatMap(turn => turn.number === undefined ? [] : [[turn.number, turn.text] as const]))
    const counts = prompts.map(() => 0)
    for (const row of hitRows) {
      const at = prompts.findLastIndex(prompt => prompt.row <= row)
      if (at >= 0) counts[at]!++
    }
    return prompts.map(({ number, row }, at) => ({ number, row, text: (texts.get(number) ?? '').replace(/\s+/gu, ' ').trim(), hits: counts[at]! }))
  }, [turns, prompts, hitRows])

  /** The position of a rendered row. */
  const at = (index: number): ReaderAnchor => {
    const target = lines[index]!
    return { uid: detail.uid, ordinal: target.ordinal, offset: target.offset, fallbackLine: index }
  }
  /** Scroll to a rendered row and remember its underlying position. */
  const move = (line: number): void => setAnchor(at(Math.max(0, Math.min(maximum, line))))
  /** Apply each queued scroll key relative to the latest pending anchor. */
  const moveRelative = (delta: number): void => {
    setAnchor(previous => at(Math.max(0, Math.min(maximum, Math.min(maximum, anchorLine(lines, previous)) + delta))))
  }
  /** Goes to the prompt before or after the one being read. */
  const movePrompt = (delta: 1 | -1): void => {
    setAnchor(previous => {
      const row = anchorLine(lines, previous)
      const own = promptAt(row)
      // From the middle of an answer, back is the start of its own prompt first.
      const next = delta < 0 && own >= 0 && row > prompts[own]!.row ? own : own + delta
      const target = prompts[Math.min(prompts.length - 1, next)]
      return target ? at(target.row) : next < 0 && lines.length ? at(0) : previous
    })
  }
  /** Brings a hit to the top. */
  const show = (hit: HistoryHit): void => {
    const row = hitRow(hit)
    const above = lines[row - 1]
    // A prompt shows best as the whole block it is.
    if (above?.kind === 'prompt' && above.offset === HEADING_OFFSET) { setAnchor(at(row - 1)); return }
    setAnchor(detail.ordered
      ? { uid: detail.uid, ordinal: hit.ordinal, offset: hit.start, fallbackLine: top }
      : { uid: detail.uid, ordinal: null, offset: hit.start, fallbackLine: row })
  }
  /** Select a hit using a semantic anchor or an explicit legacy row. */
  const jump = (index: number): void => {
    hitIndexRef.current = index
    setHitIndex(index)
    const hit = hits[index]
    if (hit) show(hit)
  }
  /** Update literal find atomically with the first hit from here on, leaving no-hit position unchanged. */
  const updateFind = (text: string): void => {
    setFindText(text)
    const matches = findHistory(turns, text)
    const { ordinal, offset } = anchor
    const next = ordinal === null ? 0 : matches.findIndex(hit => hit.ordinal > ordinal || (hit.ordinal === ordinal && hit.start >= offset))
    hitIndexRef.current = matches.length ? Math.max(0, next) : -1
    setHitIndex(hitIndexRef.current)
    const hit = matches[hitIndexRef.current]
    if (hit) show(hit)
  }
  useInput((input, key) => {
    if (key.ctrl && input === 'c') { exit(); return }
    if (key.ctrl && input === 'o') { onClose(); return }
    if (key.ctrl && input === 'r' && onRefresh) { onRefresh(); return }
    if (key.ctrl && input === 'f') { setFinding(true); return }
    if (key.escape) { if (finding) setFinding(false); else onClose(); return }
    if (finding) {
      if (key.return) { setFinding(false); return }
      if (key.backspace || key.delete) {
        updateFind([...findText].slice(0, -1).join('')); return
      }
      if (!key.ctrl && !key.meta && input && !key.upArrow && !key.downArrow && !key.leftArrow && !key.rightArrow) {
        updateFind((findText + input).slice(0, 4096))
      }
      return
    }
    if (key.return) { onResume?.(); return }
    if (key.ctrl && input === 'k') { onActions?.(); return }
    if (key.leftArrow) movePrompt(-1)
    else if (key.rightArrow) movePrompt(1)
    else if (key.upArrow) moveRelative(-1)
    else if (key.downArrow) moveRelative(1)
    else if (key.pageUp) moveRelative(-room)
    else if (key.pageDown) moveRelative(room)
    else if (key.home) move(0)
    else if (key.end) move(maximum)
  }, { isActive: !helpOpen })
  // Ink's public Key drops function-key names; recognize only F3 sequences on the raw stream.
  useEffect(() => {
    /** Decode supported terminal F3 encodings omitted from Ink Key. */
    const functionKey = (data: Buffer | string) => {
      if (helpOpen) return
      const sequence = data.toString()
      if (/^\u001b(?:OR|\[R|\[13~|\[\[C)$/u.test(sequence)) jump(nextHit(hitIndexRef.current, hits.length, 1))
      else if (/^\u001b\[(?:1;2R|13;2~)$/u.test(sequence)) jump(nextHit(hitIndexRef.current, hits.length, -1))
    }
    stdin.on('data', functionKey)
    return () => { stdin.removeListener('data', functionKey) }
  })
  const status: HeaderPart[] = [
    ...(findText ? hits.length
      ? [{ text: 'hit ', dim: true, rank: 0, more: [{ text: String(Math.min(hits.length, Math.max(1, hitIndex + 1))), tone: 'bold' }, { text: ` of ${hits.length}`, tone: 'dim' }] } as HeaderPart]
      : [{ text: 'No matches', color: warning, rank: 0 }] : []),
    ...(entries.length ? [{ text: 'prompt ', dim: true, rank: 1, more: [{ text: String(entries[current]!.number), tone: 'bold' }, { text: ` of ${Math.max(detail.prompts.total ?? 0, entries.length)}`, tone: 'dim' }] } as HeaderPart] : []),
  ]
  const filled = maximum ? Math.round(PROGRESS * top / maximum) : PROGRESS
  if (maximum) status.push({ text: '━'.repeat(filled), color: accent, rank: 2, after: status.length ? '  ' : '', more: [{ text: '─'.repeat(PROGRESS - filled), tone: 'dim' }] })
  const keys: [string, string][] = finding
    ? [['enter', 'Keep place'], ['F3/shift+F3', 'Next or previous hit'], ['esc', 'close find']]
    : [['esc', 'back'], ['ctrl+f', 'Find'], ...(onResume && !launch?.problem ? [['enter', launch?.label ?? 'Resume']] as [string, string][] : []), ['left/right', 'Previous or next prompt'],
      ...(findText && hits.length ? [['F3', 'Next hit']] as [string, string][] : []), ['up/down', 'Scroll'], ...(onActions ? [['ctrl+k', 'Actions']] as [string, string][] : []), ['F1', 'Help']]
  if (helpOpen) return <Menu title="History help" items={[
    { id: 'move', label: 'Up/Down: scroll one line; PageUp/PageDown: scroll one page', enabled: false },
    { id: 'prompts', label: 'Left/Right: previous or next prompt', enabled: false },
    ...(onResume ? [{ id: 'resume', label: 'Enter: resume this session', enabled: false }] : []),
    ...(onActions ? [{ id: 'actions', label: 'Ctrl+K: back to browse with the actions menu', enabled: false }] : []),
    { id: 'ends', label: 'Home/End: start/end of retained history', enabled: false },
    { id: 'find', label: 'Ctrl+F: literal conversation find; Enter: close find', enabled: false },
    { id: 'hits', label: 'F3/Shift+F3: next/previous hit with wraparound', enabled: false },
    { id: 'back', label: 'Escape: close find first, then return to browse; Ctrl+O: return', enabled: false },
    { id: 'refresh', label: 'Ctrl+R: refresh index; Ctrl+C: exit', enabled: false },
  ]} rows={height} columns={width} onSelect={() => {}} onClose={onHelpClose ?? (() => {})}
    help="Esc returns to the same reader position and find" />
  const currentHit = hits[hitIndex]
  const visible = lines.slice(top, top + room)
  const bar = rail(room, lines.length, top, findText ? hitRows : [])
  const track = lines.length > room || hitRows.length > 0
  const side = layout.factsWidth
  const sideText = Math.max(1, side - (roomy ? 5 : 3))
  const facts = side && session ? sessionFacts(session, detail, now, launch, sideText) : []
  const factRows = Math.min(bodyRows, facts.length + 2 * padding)
  const fileRows = Math.max(0, bodyRows - factRows - 1)
  const total = detail.prompts.total === null ? String(entries.length) : `${detail.prompts.atLeast ? 'at least ' : ''}${detail.prompts.total}`
  return <Box flexDirection="column" width={width} height={height} overflow="hidden">
    {height >= 4 && <Line line={readerHeader(findText || finding ? { text: findText, typing: finding } : null, status, width)}/>}
    {height >= 4 && notices.map((notice, index) => <Text key={`notice:${index}`} color={warning}>{boundedDisplayText(notice, width)}</Text>)}
    {height >= 18 && <Text {...ruled}>{panel ? ' ' : '─'.repeat(width)}</Text>}
    <Box height={bodyRows} flexShrink={0} overflow="hidden" paddingX={margin}>
      {layout.promptsWidth > 0 && <>
        <PromptPanel entries={entries} total={total} current={prompts.length ? current : -1} finding={Boolean(findText)} layout={layout}/>
        <Divide rows={bodyRows} columns={gap}/>
      </>}
      <Box width={bodyWidth} height={bodyRows} flexShrink={0} flexDirection="column" overflow="hidden" backgroundColor={panel} paddingY={padding}>
        {head.map((line, index) => <Line key={`head:${index}`} line={[{ text: roomy ? '   ' : ' ', tone: 'plain' }, ...line]}/>)}
        <Box>
          <Box width={bodyWidth - 1 - padding} flexShrink={0} flexDirection="column" paddingLeft={bodyWidth >= 60 ? roomy ? 3 : 1 : 0}>
            {visible.map((line, index) => <BodyRow key={top + index} line={line} columns={textColumns} parts={findText ? litLine(line, hits, currentHit) : line.line}
              current={line.kind === 'prompt' && current === promptAt(top + index)}/>)}
          </Box>
          {track && <Box width={1} flexShrink={0} flexDirection="column">
            {bar.map((cell, index) => <Text key={index} {...(cell === 'view' ? { color: accent } : cell === 'hit' ? { color: warning } : ruled)}>{cell === 'view' ? '┃' : cell === 'hit' ? '━' : '│'}</Text>)}
          </Box>}
        </Box>
      </Box>
      {side > 0 && <>
        <Divide rows={bodyRows} columns={gap}/>
        <Box width={side} flexShrink={0} flexDirection="column">
          {facts.length > 0 && <Panel lines={facts} columns={side} rows={factRows} roomy={roomy}/>}
          {facts.length > 0 && <Text {...ruled}>{panel ? ' ' : '─'.repeat(side)}</Text>}
          <Panel lines={filesCard(detail.files, detail.files.recorded || detail.files.entries.length > 0, session?.cwd ?? null, { columns: sideText, rows: fileRows - 2 * padding, spaced: roomy })} columns={side} rows={fileRows} roomy={roomy}/>
        </Box>
      </>}
    </Box>
    {airy && <Text> </Text>}
    {height >= 2 && <Line line={fitKeys(keys, width - 1).flatMap(([key, label], index): Segment[] => [
      { text: `${index ? '   ' : ' '}${key}`, tone: 'accent' }, { text: ` ${label}`, tone: 'dim' },
    ])}/>}
  </Box>
}

/** What stands between two panels: nothing where their backgrounds differ, else a line. */
function Divide({ rows, columns }: { rows: number; columns: number }) {
  return <Box width={columns} height={rows} flexShrink={0}>{!panel && <Text {...ruled}>{Array.from({ length: rows }, () => '│').join('\n')}</Text>}</Box>
}

/** A panel beside the conversation. */
function Panel({ lines, columns, rows, roomy }: { lines: readonly RichLine[]; columns: number; rows: number; roomy: boolean }) {
  const [x, y] = roomy ? [2, 1] : [panel ? 1 : 0, 0]
  return <Box width={columns} height={rows} flexShrink={0} backgroundColor={panel} paddingLeft={x} paddingY={y} overflow="hidden">
    <Lines lines={lines} columns={columns - x} rows={Math.max(0, rows - 2 * y)}/>
  </Box>
}

/** The top line: the name, what is being looked for, and the place in the conversation. */
function readerHeader(find: { text: string; typing: boolean } | null, parts: readonly HeaderPart[], columns: number): RichLine {
  const field: RichLine = find
    ? [{ text: 'find: ', tone: 'dim' }, { text: boundedPathTail(find.text, Math.max(1, Math.floor(columns / 3))), tone: 'plain' }, ...(find.typing ? [{ text: '█', tone: 'accent' } as Segment] : [])]
    : [{ text: 'history', tone: 'dim' }]
  if (find && columns < 60) {
    // What is typed and what it finds matter more here than the name.
    const found: RichLine = parts[0] ? [{ text: parts[0].text, tone: parts[0].color ? 'warn' : 'dim' }, ...(parts[0].more ?? [])] : []
    return cutLine([{ text: ' ▸ ', tone: 'accent' }, ...cutLine(field, Math.max(1, columns - 5 - lineWidth(found))), { text: '  ', tone: 'plain' }, ...found], columns)
  }
  return headerLines({ search: '', field, parts, columns, lines: 1 })[0]!
}
