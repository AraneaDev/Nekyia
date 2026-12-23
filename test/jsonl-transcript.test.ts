import { expect, test } from 'bun:test'
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_CONFIG } from '../src/config'
import { buildAdapter } from '../src/core/adapter'
import { IndexDb } from '../src/core/db'
import { extractionFingerprint, scan } from '../src/core/discover'
import { hydrateAll } from '../src/core/hydrate'
import { jsonlTranscript } from '../src/formats/jsonl-transcript'
import { readTranscriptPrefix } from '../src/formats/transcript-stream'
import { collectPatchEntries, collectPatchPaths, collectPaths } from '../src/formats/paths'
import { validateManifest } from '../src/manifests/load'
import { MAX_SESSION_FILE_EVENTS, MAX_SESSION_FILES } from '../src/types'

const fixtures = join(import.meta.dir, 'fixtures')

const claude = validateManifest({
  schema: 1,
  id: 'claude',
  name: 'Claude Code',
  roots: [],
  format: 'jsonl-transcript',
  tier: 'resume',
  jsonl: { glob: 'projects/*/*.jsonl', variant: 'claude' },
  resume: { cmd: 'claude', args: ['--resume', '{id}'] },
})

const codex = validateManifest({
  schema: 1,
  id: 'codex',
  name: 'Codex',
  roots: [],
  format: 'jsonl-transcript',
  tier: 'resume',
  jsonl: { glob: 'sessions/**/rollout-*.jsonl', variant: 'codex' },
  resume: { cmd: 'codex', args: ['resume', '{id}'] },
})

const generic = validateManifest({
  schema: 1,
  id: 'generic',
  name: 'Generic',
  roots: [],
  format: 'jsonl-transcript',
  tier: 'search',
  jsonl: {
    glob: '*.jsonl',
    variant: 'generic',
    generic: {
      idFrom: 'session.id',
      tsPath: 'timestamp',
      rolePath: 'role',
      textPath: 'text',
    },
  },
})

async function inTempDir(run: (root: string) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'nekyia-jsonl-'))
  try {
    await run(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

function writeJsonl(path: string, rows: unknown[]): void {
  writeFileSync(path, `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`)
}

function spoolDirectories(): string[] {
  return readdirSync(tmpdir())
    .filter((name) => name.startsWith('nekyia-jsonl-spool-'))
    .sort()
}

test('collectPaths recursively finds path fields and ignores ordinary strings', () => {
  expect(collectPaths({
    nested: [
      { file_path: '/x/y.ts' },
      { deeper: { filePath: '/z.ts' } },
      { path: '/root/My Project/a.ts' },
      { file: 'relative dir/file.ts' },
      { file: 'My File.ts' },
    ],
    ordinary: '/c.ts',
    file: 'x',
    request: { path: 'GET /v1/users' },
    description: { file: 'not a filesystem target' },
  }).sort()).toEqual([
    '/root/My Project/a.ts',
    '/x/y.ts',
    '/z.ts',
    'My File.ts',
    'relative dir/file.ts',
  ])
})

test('collectPatchPaths reads the three file headers of a bare apply_patch body', () => {
  const patch = [
    '*** Begin Patch',
    '*** Update File: /home/dev/work/proj/src/updated.ts',
    '@@ -1,4 +1,4 @@',
    '-const old = 1',
    '+const fresh = 2',
    '*** Add File: /home/dev/work/proj/src/added.ts',
    '+SECRET_PATCH_CONTENT',
    '*** Delete File: relative/old.ts',
    '*** End Patch',
  ].join('\n')

  // The body of a real patch call never spells the command that made it, which
  // is why the call's own name has to be enough to let it through.
  expect(patch).not.toContain('apply_patch')
  expect(collectPatchPaths(patch, 'apply_patch').sort()).toEqual([
    '/home/dev/work/proj/src/added.ts',
    '/home/dev/work/proj/src/updated.ts',
    'relative/old.ts',
  ])
  expect(collectPatchPaths(patch)).toEqual([])
})

test('collectPatchPaths ignores hunks, patch content and ordinary path mentions', () => {
  expect(collectPatchPaths([
    '*** Begin Patch',
    '@@ /home/dev/work/proj/src/hunk.ts @@',
    '+import { added } from "/home/dev/work/proj/src/imported.ts"',
    '-const removed = "/home/dev/work/proj/src/removed.ts"',
    ' *** Update File: /home/dev/work/proj/src/indented.ts',
    'see also /home/dev/work/proj/src/mentioned.ts',
    '*** Move File: /home/dev/work/proj/src/moved.ts',
    '*** Update File: not a filesystem target',
    '*** End Patch',
  ].join('\n'), 'apply_patch')).toEqual([])
})

test('collectPatchPaths reads an embedded patch only when the call drives the bridge', () => {
  const source = [
    'const patch = "*** Begin Patch\\n*** Add File: /home/dev/work/proj/Dockerfile\\n'
    + '+RUN chmod 0755 /opt/bin \\\\\\n*** Update File: /home/dev/work/proj/src/continued.ts\\n+SECRET";',
    'text("also wrote /home/dev/work/proj/src/not-touched.ts");',
  ].join('\n')

  expect(collectPatchPaths(`${source}\nawait tools.apply_patch(patch);`, 'exec').sort()).toEqual([
    '/home/dev/work/proj/Dockerfile',
    '/home/dev/work/proj/src/continued.ts',
  ])
  expect(collectPatchPaths(`${source}\nawait tools.write_file(patch);`, 'exec')).toEqual([])
})

test('collectPatchPaths bounds the body it reads and the paths it returns', () => {
  expect(collectPatchPaths('*** Add File: /home/dev/work/proj/src/kept.ts', 'apply_patch'))
    .toEqual(['/home/dev/work/proj/src/kept.ts'])
  expect(collectPatchPaths(
    `*** Add File: /home/dev/work/proj/src/kept.ts\n${'x'.repeat(1024 * 1024)}`,
    'apply_patch',
  )).toEqual([])
  expect(collectPatchPaths(`*** Add File: /root/${'a'.repeat(4096)}.ts`, 'apply_patch')).toEqual([])
  // A bare body is read verbatim, so a Windows path keeps its own separators.
  expect(collectPatchPaths('*** Update File: C:\\new\\thing.ts', 'apply_patch'))
    .toEqual(['C:\\new\\thing.ts'])
})

test('apply_patch headers carry their verb as a kind', () => {
  const body = '*** Add File: a.ts\n*** Update File: b.ts\n*** Delete File: c.ts\n'
  expect(collectPatchEntries(body, 'apply_patch')).toEqual([
    { path: 'a.ts', kind: 'write' },
    { path: 'b.ts', kind: 'edit' },
    { path: 'c.ts', kind: 'delete' },
  ])
})
test('collectPatchPaths still returns bare paths', () => {
  const body = '*** Add File: a.ts\n*** Update File: b.ts\n'
  expect(collectPatchPaths(body, 'apply_patch')).toEqual(['a.ts', 'b.ts'])
})

test('discover rejects empty native IDs for every JSONL variant', async () => {
  await inTempDir(async (root) => {
    const claudeDir = join(root, 'projects', 'p')
    mkdirSync(claudeDir, { recursive: true })
    writeJsonl(join(claudeDir, '.jsonl'), [{
      timestamp: '2026-08-01T00:00:00.000Z',
      message: { role: 'user', content: 'hello' },
    }])
    writeJsonl(join(root, 'codex.jsonl'), [{
      timestamp: '2026-08-01T00:00:00.000Z',
      type: 'session_meta',
      payload: { session_id: '', cwd: '/home/dev/work/proj' },
    }])
    writeJsonl(join(root, 'generic.jsonl'), [{
      session: { id: '' },
      timestamp: '2026-08-01T00:00:00.000Z',
      role: 'user',
      text: 'hello',
    }])
    writeJsonl(join(root, '.jsonl'), [{
      timestamp: '2026-08-01T00:00:00.000Z',
      role: 'user',
      text: 'hello',
    }])

    const claudeManifest = validateManifest({
      ...claude,
      tier: 'search',
      resume: undefined,
      jsonl: { glob: 'projects/*/.jsonl', variant: 'claude' },
    })
    const claudeResult = await jsonlTranscript.discover(claudeManifest, root)
    const codexManifest = validateManifest({
      ...codex,
      tier: 'search',
      resume: undefined,
      jsonl: { glob: 'codex.jsonl', variant: 'codex' },
    })
    const codexResult = await jsonlTranscript.discover(codexManifest, root)
    const genericResult = await jsonlTranscript.discover(generic, root)
    const genericFilenameManifest = validateManifest({
      ...generic,
      jsonl: {
        glob: '.jsonl',
        variant: 'generic',
        generic: {
          idFrom: 'filename',
          tsPath: 'timestamp',
          rolePath: 'role',
          textPath: 'text',
        },
      },
    })
    const genericFilenameResult = await jsonlTranscript.discover(
      genericFilenameManifest,
      root,
    )

    expect(claudeResult.refs).toEqual([])
    expect(codexResult.refs).toEqual([])
    expect(genericResult.refs).toEqual([])
    expect(genericFilenameResult.refs).toEqual([])
  })
})

test('Claude discovery keeps the first valid timestamp even when it equals mtime', async () => {
  await inTempDir(async (root) => {
    const directory = join(root, 'projects', 'p')
    const path = join(directory, 'timestamp.jsonl')
    const first = new Date('2026-08-01T10:00:00.000Z')
    mkdirSync(directory, { recursive: true })
    writeJsonl(path, [
      { timestamp: first.toISOString(), message: { role: 'user', content: 'first' } },
      { timestamp: '2026-08-01T11:00:00.000Z', message: { role: 'assistant', content: 'later' } },
    ])
    utimesSync(path, first, first)

    const { refs } = await jsonlTranscript.discover(claude, root)

    expect(refs[0]?.startedAt).toBe(first.getTime())
  })
})

test('generic discovery keeps its first valid configured timestamp', async () => {
  await inTempDir(async (root) => {
    writeJsonl(join(root, 'session.jsonl'), [
      {
        session: { id: 'g1' },
        timestamp: '2026-08-01T10:00:00.000Z',
        role: 'user',
        text: 'first',
      },
      {
        session: { id: 'g1' },
        timestamp: '2026-08-01T11:00:00.000Z',
        role: 'assistant',
        text: 'later',
      },
    ])

    const { refs } = await jsonlTranscript.discover(generic, root)

    expect(refs[0]?.startedAt).toBe(Date.parse('2026-08-01T10:00:00.000Z'))
  })
})

test('generic hydration indexes and counts only configured user and assistant roles', async () => {
  await inTempDir(async (root) => {
    writeJsonl(join(root, 'roles.jsonl'), [
      { session: { id: 'roles' }, role: 'user', text: 'safe user' },
      { session: { id: 'roles' }, role: 'assistant', text: 'safe assistant' },
      { session: { id: 'roles' }, role: 'developer', text: 'DEVELOPER_SECRET' },
      { session: { id: 'roles' }, role: 'system', text: 'SYSTEM_SECRET' },
      { session: { id: 'roles' }, role: 'tool', text: 'TOOL_SECRET' },
      { session: { id: 'roles' }, role: 'unknown', text: 'UNKNOWN_SECRET' },
      { session: { id: 'roles' }, role: 'user', text: '   ' },
    ])
    const { refs } = await jsonlTranscript.discover(generic, root)
    const doc = await jsonlTranscript.hydrate(generic, root, refs[0]!, DEFAULT_CONFIG)

    expect(doc.prompts).toEqual(['safe user'])
    expect(doc.prose).toEqual(['safe assistant'])
    expect(doc.dialogue).toEqual([
      { role: 'user', text: 'safe user' },
      { role: 'assistant', text: 'safe assistant' },
    ])
    expect(doc.ref.turns).toBe(2)
  })
})

test('Claude discovery emits metadata when its valid first row exceeds the head budget', async () => {
  await inTempDir(async (root) => {
    const directory = join(root, 'projects', 'p')
    const path = join(directory, 'long-first-row.jsonl')
    mkdirSync(directory, { recursive: true })
    writeJsonl(path, [{
      timestamp: '2026-08-01T10:00:00.000Z',
      message: { role: 'user', content: 'x'.repeat(20 * 1024) },
    }])

    const { refs, diagnostics } = await jsonlTranscript.discover(claude, root)
    const stat = await Bun.file(path).stat()

    expect(diagnostics).toEqual([])
    expect(refs).toHaveLength(1)
    expect(refs[0]).toMatchObject({
      nativeId: 'long-first-row',
      cwd: null,
      gitBranch: null,
      title: null,
      startedAt: stat.mtime.getTime(),
      endedAt: stat.mtime.getTime(),
    })
  })
})

test('discovers Claude metadata from the bounded transcript head', async () => {
  const result = await jsonlTranscript.discover(claude, join(fixtures, 'claude'))

  expect(result.diagnostics).toEqual([])
  expect(result.refs).toHaveLength(1)
  expect(result.refs[0]).toMatchObject({
    uid: 'claude:11111111-2222-3333-4444-555555555555',
    nativeId: '11111111-2222-3333-4444-555555555555',
    cwd: '/home/dev/work/proj',
    gitBranch: 'main',
    title: 'fix the sse reconnect race',
    startedAt: Date.parse('2026-08-01T10:00:00.000Z'),
    tier: 'resume',
    origin: 'manifest',
  })
  expect(result.refs[0]!.fingerprint).toMatch(/^\d+:\d+$/)
})

test('hydrates Claude prompts and assistant prose', async () => {
  const { refs } = await jsonlTranscript.discover(claude, join(fixtures, 'claude'))
  const doc = await jsonlTranscript.hydrate(
    claude,
    join(fixtures, 'claude'),
    refs[0]!,
    DEFAULT_CONFIG,
  )

  expect(doc.prompts).toEqual(['fix the sse reconnect race'])
  expect(doc.prose).toContain('I will look at the transport layer.')
  expect(doc.prose).toContain('Fixed by guarding the subscribe call.')
  expect(doc.ref.turns).toBe(4)
})

test('Claude hydration keeps the order the transcript was written in', async () => {
  await inTempDir(async (root) => {
    const directory = join(root, 'projects', 'p')
    mkdirSync(directory, { recursive: true })
    writeJsonl(join(directory, 'order.jsonl'), [
      { message: { role: 'user', content: 'first question' } },
      { message: { role: 'assistant', content: 'first answer' } },
      { message: { role: 'user', content: 'second question' } },
      { message: { role: 'assistant', content: 'second answer' } },
    ])
    const { refs } = await jsonlTranscript.discover(claude, root)
    const doc = await jsonlTranscript.hydrate(claude, root, refs[0]!, DEFAULT_CONFIG)

    // The grouped facets are what search ranks, and they lose the interleaving.
    expect(doc.prompts).toEqual(['first question', 'second question'])
    expect(doc.prose).toEqual(['first answer', 'second answer'])
    // The dialogue is the only place the conversation survives as a conversation.
    expect(doc.dialogue).toEqual([
      { role: 'user', text: 'first question' },
      { role: 'assistant', text: 'first answer' },
      { role: 'user', text: 'second question' },
      { role: 'assistant', text: 'second answer' },
    ])
  })
})

test('Claude hydration records what each tool call did, in order', async () => {
  await inTempDir(async (root) => {
    const directory = join(root, 'projects', 'p')
    mkdirSync(directory, { recursive: true })
    writeJsonl(join(directory, 'kinds.jsonl'), [
      { message: { role: 'user', content: 'fix the sse race' } },
      { message: { role: 'assistant', content: [
        { type: 'tool_use', name: 'Read', input: { file_path: 'src/sse.ts' } },
      ] } },
      { message: { role: 'assistant', content: [
        { type: 'tool_use', name: 'Edit', input: { file_path: 'src/sse.ts' } },
        { type: 'tool_use', name: 'Bash', input: { path: 'scripts/run.sh' } },
      ] } },
    ])
    const { refs } = await jsonlTranscript.discover(claude, root)
    const doc = await jsonlTranscript.hydrate(claude, root, refs[0]!, DEFAULT_CONFIG)

    expect(doc.fileDetail).toBe('ordered')
    // A shell command that names a path proves nothing about what it did to it.
    expect(doc.fileEvents?.map((event) => [event.kind, event.path])).toEqual([
      ['read', 'src/sse.ts'],
      ['edit', 'src/sse.ts'],
      ['unknown', 'scripts/run.sh'],
    ])
    // The deduplicated set is what search and blame read, and it is unchanged.
    expect(doc.files.sort()).toEqual(['scripts/run.sh', 'src/sse.ts'])
  })
})

test('Claude hydration does not count empty or tool-only messages as turns', async () => {
  await inTempDir(async (root) => {
    const directory = join(root, 'projects', 'p')
    mkdirSync(directory, { recursive: true })
    writeJsonl(join(directory, 'turns.jsonl'), [
      { message: { role: 'assistant', content: [] } },
      {
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', input: { file_path: '/home/dev/work/proj/a.ts' } }],
        },
      },
      { message: { role: 'user', content: 'safe prompt' } },
    ])
    const { refs } = await jsonlTranscript.discover(claude, root)
    const doc = await jsonlTranscript.hydrate(claude, root, refs[0]!, DEFAULT_CONFIG)

    expect(doc.ref.turns).toBe(1)
    expect(doc.files).toContain('/home/dev/work/proj/a.ts')
  })
})

test('keeps Claude sidechain prose in the same document', async () => {
  const { refs } = await jsonlTranscript.discover(claude, join(fixtures, 'claude'))
  const doc = await jsonlTranscript.hydrate(claude, '', refs[0]!, DEFAULT_CONFIG)

  expect(doc.prose).toContain('subagent found a double subscribe')
  expect(doc.ref.uid).toBe(refs[0]!.uid)
})

test('never indexes Claude tool output', async () => {
  const { refs } = await jsonlTranscript.discover(claude, join(fixtures, 'claude'))
  const doc = await jsonlTranscript.hydrate(claude, '', refs[0]!, DEFAULT_CONFIG)

  expect([...doc.prompts, ...doc.prose].join('\n'))
    .not.toContain('SECRET_TOOL_OUTPUT_MUST_NOT_BE_INDEXED')
})

test('extracts file facets from Claude tool input', async () => {
  const { refs } = await jsonlTranscript.discover(claude, join(fixtures, 'claude'))
  const doc = await jsonlTranscript.hydrate(claude, '', refs[0]!, DEFAULT_CONFIG)

  expect(doc.files).toContain('/home/dev/work/proj/src/sse.ts')
})

test('Claude assistant messages exceeding the byte budget keep prompts and facets', async () => {
  const { refs } = await jsonlTranscript.discover(claude, join(fixtures, 'claude'))
  const doc = await jsonlTranscript.hydrate(claude, '', refs[0]!, {
    ...DEFAULT_CONFIG,
    maxFileBytes: 10,
  })

  expect(doc.truncated).toBe(true)
  expect(doc.prompts).toEqual(['fix the sse reconnect race'])
  expect(doc.prose).toEqual([])
  // Dropped prose is dropped from the transcript too, rather than leaving a
  // history that reads as if the assistant never answered anything.
  expect(doc.dialogue).toEqual([{ role: 'user', text: 'fix the sse reconnect race' }])
  expect(doc.files).toContain('/home/dev/work/proj/src/sse.ts')
})

test('discovers Codex metadata and title', async () => {
  const { refs, diagnostics } = await jsonlTranscript.discover(
    codex,
    join(fixtures, 'codex'),
  )

  expect(diagnostics).toEqual([])
  expect(refs).toHaveLength(1)
  expect(refs[0]).toMatchObject({
    uid: 'codex:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    nativeId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    cwd: '/home/dev/work/other',
    title: 'rewrite the transport layer',
    startedAt: Date.parse('2026-08-02T09:00:00.000Z'),
  })
})

test('hydrates only Codex user input_text and assistant output_text', async () => {
  const { refs } = await jsonlTranscript.discover(codex, join(fixtures, 'codex'))
  const doc = await jsonlTranscript.hydrate(codex, '', refs[0]!, DEFAULT_CONFIG)

  expect(doc.prompts).toEqual(['rewrite the transport layer'])
  expect(doc.prose).toEqual(['Rewriting transport now.'])
  expect(doc.dialogue).toEqual([
    { role: 'user', text: 'rewrite the transport layer' },
    { role: 'assistant', text: 'Rewriting transport now.' },
  ])
  expect(doc.ref.turns).toBe(2)
})

test('Codex discovery reads the branch from the session metadata', async () => {
  await inTempDir(async (root) => {
    const rollout = (name: string, git: unknown, later?: unknown) => {
      writeJsonl(join(root, `${name}.jsonl`), [
        {
          timestamp: '2026-08-02T09:00:00.000Z',
          type: 'session_meta',
          payload: { session_id: name, cwd: '/home/dev/work/proj', ...(git === undefined ? {} : { git }) },
        },
        {
          type: 'response_item',
          payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `ask ${name}` }] },
        },
        ...(later === undefined ? [] : [{
          timestamp: '2026-08-03T09:00:00.000Z',
          type: 'session_meta',
          payload: { session_id: 'later', cwd: '/home/dev/work/other', git: later },
        }]),
      ])
    }
    // Codex records the checkout it started in beside the cwd, when there is one.
    rollout('with-branch', { commit_hash: 'abc123', branch: 'fix/retry-budget' })
    // Outside a repository the object is simply absent.
    rollout('no-git', undefined)
    // A detached head, or a shape this reader does not know, names no branch.
    rollout('unusable', { branch: '' })
    // Like the id and cwd, the first metadata row decides.
    rollout('first-wins', { branch: 'main' }, { branch: 'feat/later' })

    const manifest = validateManifest({
      ...codex,
      tier: 'search',
      resume: undefined,
      jsonl: { glob: '*.jsonl', variant: 'codex' },
    })
    const { refs } = await jsonlTranscript.discover(manifest, root)
    const branch = Object.fromEntries(refs.map((ref) => [ref.nativeId, ref.gitBranch]))

    expect(branch).toEqual({
      'with-branch': 'fix/retry-budget',
      'no-git': null,
      unusable: null,
      'first-wins': 'main',
    })
  })
})

test('Codex ignores injected user envelopes and locks the first valid session metadata', async () => {
  await inTempDir(async (root) => {
    const path = join(root, 'codex.jsonl')
    writeJsonl(path, [
      {
        timestamp: '2026-08-02T09:00:00.000Z',
        type: 'session_meta',
        payload: { session_id: 'first-id', cwd: '/root/first' },
      },
      {
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: '<recommended_plugins>hidden</recommended_plugins>' }],
        },
      },
      {
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: '<environment_context>hidden</environment_context>' }],
        },
      },
      {
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: 'actual user request' }],
        },
      },
      {
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: '' }],
        },
      },
      {
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: 'actual answer' }],
        },
      },
      {
        timestamp: '2026-08-03T09:00:00.000Z',
        type: 'session_meta',
        payload: { session_id: 'later-id', cwd: '/root/later' },
      },
    ])
    const manifest = validateManifest({
      ...codex,
      tier: 'search',
      resume: undefined,
      jsonl: { glob: 'codex.jsonl', variant: 'codex' },
    })
    const { refs } = await jsonlTranscript.discover(manifest, root)
    const doc = await jsonlTranscript.hydrate(manifest, root, refs[0]!, DEFAULT_CONFIG)

    expect(refs[0]).toMatchObject({
      nativeId: 'first-id',
      cwd: '/root/first',
      title: 'actual user request',
      startedAt: Date.parse('2026-08-02T09:00:00.000Z'),
    })
    expect(doc.prompts).toEqual(['actual user request'])
    expect(doc.prose).toEqual(['actual answer'])
    expect(doc.ref.turns).toBe(2)
  })
})

test('Codex filters injected input blocks without dropping adjacent actual prompts', async () => {
  await inTempDir(async (root) => {
    const path = join(root, 'codex.jsonl')
    writeJsonl(path, [
      {
        timestamp: '2026-08-02T09:00:00.000Z',
        type: 'session_meta',
        payload: { session_id: 'mixed-blocks', cwd: '/home/dev/work/proj' },
      },
      {
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'user',
          content: [
            { type: 'input_text', text: '<environment_context>hidden first</environment_context>' },
            { type: 'input_text', text: 'first actual prompt' },
          ],
        },
      },
      {
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'user',
          content: [
            { type: 'input_text', text: 'second actual prompt' },
            { type: 'input_text', text: '<recommended_plugins>hidden last</recommended_plugins>' },
          ],
        },
      },
    ])
    const manifest = validateManifest({
      ...codex,
      tier: 'search',
      resume: undefined,
      jsonl: { glob: 'codex.jsonl', variant: 'codex' },
    })
    const { refs } = await jsonlTranscript.discover(manifest, root)
    const doc = await jsonlTranscript.hydrate(manifest, root, refs[0]!, DEFAULT_CONFIG)

    expect(refs[0]?.title).toBe('first actual prompt')
    expect(doc.prompts).toEqual(['first actual prompt', 'second actual prompt'])
    expect(doc.ref.turns).toBe(2)
  })
})

test('Codex hydration excludes developer and tool output while extracting tool paths', async () => {
  await inTempDir(async (root) => {
    const path = join(root, 'codex.jsonl')
    writeJsonl(path, [
      {
        timestamp: '2026-08-02T09:00:00.000Z',
        type: 'session_meta',
        payload: { session_id: 'codex-private', cwd: '/home/dev/work/proj' },
      },
      {
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'developer',
          content: [{ type: 'input_text', text: 'DEVELOPER_SECRET' }],
        },
      },
      {
        type: 'response_item',
        payload: {
          type: 'function_call',
          arguments: JSON.stringify({ file_path: '/home/dev/work/proj/src/tool.ts' }),
        },
      },
      {
        type: 'response_item',
        payload: { type: 'function_call_output', output: 'TOOL_OUTPUT_SECRET' },
      },
      {
        type: 'response_item',
        payload: {
          type: 'custom_tool_call',
          name: 'apply_patch',
          input: [
            '*** Begin Patch',
            '*** Update File: /home/dev/work/proj/src/patched.ts',
            '+PATCH_BODY_SECRET',
            '*** End Patch',
          ].join('\n'),
        },
      },
      {
        type: 'response_item',
        payload: {
          type: 'custom_tool_call',
          name: 'exec',
          input: [
            'const patch = "*** Begin Patch\\n*** Add File: /home/dev/work/proj/src/scripted.ts\\n+MORE_SECRET";',
            'await tools.apply_patch(patch);',
            'ordinary mention /home/dev/work/proj/src/not-touched.ts',
          ].join('\n'),
        },
      },
      {
        // Tool output is never read, whatever it happens to spell: this row is
        // given both the field a real output row has and the one a call has.
        type: 'response_item',
        payload: {
          type: 'custom_tool_call_output',
          output: 'CUSTOM_TOOL_OUTPUT_SECRET\n*** Add File: /home/dev/work/proj/src/from-output.ts',
          input: '*** Add File: /home/dev/work/proj/src/from-output-input.ts',
        },
      },
      {
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: 'safe prompt' }],
        },
      },
      {
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: 'safe prose' }],
        },
      },
    ])
    const manifest = validateManifest({
      ...codex,
      tier: 'search',
      resume: undefined,
      jsonl: { glob: 'codex.jsonl', variant: 'codex' },
    })
    const { refs } = await jsonlTranscript.discover(manifest, root)
    const doc = await jsonlTranscript.hydrate(manifest, root, refs[0]!, DEFAULT_CONFIG)
    const indexed = [
      ...doc.prompts,
      ...doc.prose,
      ...(doc.dialogue ?? []).map((turn) => turn.text),
    ].join('\n')

    expect(doc.prompts).toEqual(['safe prompt'])
    expect(doc.prose).toEqual(['safe prose'])
    expect(doc.files.sort()).toEqual([
      '/home/dev/work/proj/src/patched.ts',
      '/home/dev/work/proj/src/scripted.ts',
      '/home/dev/work/proj/src/tool.ts',
    ])
    expect(indexed).not.toContain('DEVELOPER_SECRET')
    expect(indexed).not.toContain('TOOL_OUTPUT_SECRET')
    expect(indexed).not.toContain('PATCH_BODY_SECRET')
    expect(indexed).not.toContain('MORE_SECRET')
    expect(indexed).not.toContain('CUSTOM_TOOL_OUTPUT_SECRET')
    expect(indexed).not.toContain('*** Update File:')
  })
})

test('Codex custom patch calls honour the per-session file ceiling', async () => {
  await inTempDir(async (root) => {
    const path = join(root, 'codex.jsonl')
    const headers = Array.from(
      { length: MAX_SESSION_FILES + 40 },
      (_, index) => `*** Add File: /home/dev/work/proj/src/f${index}.ts`,
    )
    writeJsonl(path, [
      {
        timestamp: '2026-08-02T09:00:00.000Z',
        type: 'session_meta',
        payload: { session_id: 'codex-ceiling', cwd: '/home/dev/work/proj' },
      },
      {
        type: 'response_item',
        payload: {
          type: 'custom_tool_call',
          name: 'apply_patch',
          input: ['*** Begin Patch', ...headers, '*** End Patch'].join('\n'),
        },
      },
      {
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: 'safe prompt' }],
        },
      },
    ])
    const manifest = validateManifest({
      ...codex,
      tier: 'search',
      resume: undefined,
      jsonl: { glob: 'codex.jsonl', variant: 'codex' },
    })
    const { refs } = await jsonlTranscript.discover(manifest, root)
    const doc = await jsonlTranscript.hydrate(manifest, root, refs[0]!, DEFAULT_CONFIG)

    expect(doc.files).toHaveLength(MAX_SESSION_FILES)
    expect(doc.truncated).toBe(true)
    expect(doc.prompts).toEqual(['safe prompt'])
  })
})

test('the file event log keeps recording after the file cap is reached', async () => {
  await inTempDir(async (root) => {
    const path = join(root, 'codex.jsonl')
    const headers = Array.from(
      { length: MAX_SESSION_FILES + 5 },
      (_, index) => `*** Add File: /home/dev/work/proj/src/f${index}.ts`,
    )
    writeJsonl(path, [
      {
        timestamp: '2026-08-02T09:00:00.000Z',
        type: 'session_meta',
        payload: { session_id: 'codex-events-after-cap', cwd: '/home/dev/work/proj' },
      },
      {
        type: 'response_item',
        payload: {
          type: 'custom_tool_call',
          name: 'apply_patch',
          input: ['*** Begin Patch', ...headers, '*** End Patch'].join('\n'),
        },
      },
      {
        type: 'response_item',
        payload: {
          type: 'custom_tool_call',
          name: 'apply_patch',
          input: '*** Update File: /home/dev/work/proj/src/after-cap.ts',
        },
      },
    ])
    const manifest = validateManifest({
      ...codex,
      tier: 'search',
      resume: undefined,
      jsonl: { glob: 'codex.jsonl', variant: 'codex' },
    })
    const { refs } = await jsonlTranscript.discover(manifest, root)
    const doc = await jsonlTranscript.hydrate(manifest, root, refs[0]!, DEFAULT_CONFIG)

    expect(doc.files).toHaveLength(MAX_SESSION_FILES)
    expect(doc.truncated).toBe(true)
    // The file cap being full does not silently stop the event log: the call
    // made after the cap was reached is still recorded, with its own ceiling
    // untouched.
    expect(doc.fileEvents).toHaveLength(MAX_SESSION_FILES + 6)
    expect(doc.fileEvents?.at(-1)).toEqual({
      path: '/home/dev/work/proj/src/after-cap.ts',
      kind: 'edit',
      turn: 0,
    })
    expect(doc.fileEventsTruncated).toBe(false)
  })
})

test('the file list keeps recording after the event cap is reached', async () => {
  await inTempDir(async (root) => {
    const path = join(root, 'codex.jsonl')
    // One path, named again and again, fills the event log without going
    // anywhere near the file ceiling: the two caps count different things.
    const filling = Array.from({ length: MAX_SESSION_FILE_EVENTS }, () => ({
      type: 'response_item',
      payload: {
        type: 'custom_tool_call',
        name: 'apply_patch',
        input: '*** Update File: /home/dev/work/proj/src/hot.ts',
      },
    }))
    writeJsonl(path, [
      {
        timestamp: '2026-08-02T09:00:00.000Z',
        type: 'session_meta',
        payload: { session_id: 'codex-files-after-events', cwd: '/home/dev/work/proj' },
      },
      ...filling,
      {
        type: 'response_item',
        payload: {
          type: 'custom_tool_call',
          name: 'apply_patch',
          input: [
            '*** Begin Patch',
            '*** Add File: /home/dev/work/proj/src/late-one.ts',
            '*** Add File: /home/dev/work/proj/src/late-two.ts',
            '*** Add File: /home/dev/work/proj/src/late-three.ts',
            '*** End Patch',
          ].join('\n'),
        },
      },
    ])
    const manifest = validateManifest({
      ...codex,
      tier: 'search',
      resume: undefined,
      jsonl: { glob: 'codex.jsonl', variant: 'codex' },
    })
    const { refs } = await jsonlTranscript.discover(manifest, root)
    const doc = await jsonlTranscript.hydrate(manifest, root, refs[0]!, DEFAULT_CONFIG)

    // Every path of the late call reaches the file list, not just the first:
    // the full event log stops events, and nothing else.
    expect(doc.files).toEqual([
      '/home/dev/work/proj/src/hot.ts',
      '/home/dev/work/proj/src/late-one.ts',
      '/home/dev/work/proj/src/late-two.ts',
      '/home/dev/work/proj/src/late-three.ts',
    ])
    // Each flag says only what it means. The file list is complete, so
    // `truncated` is false; the event log is not, so `fileEventsTruncated` is.
    expect(doc.truncated).toBe(false)
    expect(doc.fileEventsTruncated).toBe(true)
    expect(doc.fileEvents).toHaveLength(MAX_SESSION_FILE_EVENTS)
  })
})

test('one path named under two verbs in a patch counts once against the file cap', async () => {
  await inTempDir(async (root) => {
    const path = join(root, 'codex.jsonl')
    const headers = Array.from(
      { length: MAX_SESSION_FILES - 1 },
      (_, index) => `*** Add File: /home/dev/work/proj/src/f${index}.ts`,
    )
    writeJsonl(path, [
      {
        timestamp: '2026-08-02T09:00:00.000Z',
        type: 'session_meta',
        payload: { session_id: 'codex-verb-dedup', cwd: '/home/dev/work/proj' },
      },
      {
        type: 'response_item',
        payload: {
          type: 'custom_tool_call',
          name: 'apply_patch',
          input: ['*** Begin Patch', ...headers, '*** End Patch'].join('\n'),
        },
      },
      {
        type: 'response_item',
        payload: {
          type: 'custom_tool_call',
          name: 'apply_patch',
          input: [
            '*** Begin Patch',
            '*** Add File: /home/dev/work/proj/src/boundary.ts',
            '*** Update File: /home/dev/work/proj/src/boundary.ts',
            '*** End Patch',
          ].join('\n'),
        },
      },
    ])
    const manifest = validateManifest({
      ...codex,
      tier: 'search',
      resume: undefined,
      jsonl: { glob: 'codex.jsonl', variant: 'codex' },
    })
    const { refs } = await jsonlTranscript.discover(manifest, root)
    const doc = await jsonlTranscript.hydrate(manifest, root, refs[0]!, DEFAULT_CONFIG)

    // The single new path is added once even though the patch names it under
    // two verbs, so it lands exactly at the cap without tripping it.
    expect(doc.files).toHaveLength(MAX_SESSION_FILES)
    expect(doc.files).toContain('/home/dev/work/proj/src/boundary.ts')
    expect(doc.truncated).toBe(false)
    // Both verbs still reach the ordered log as distinct events.
    expect(doc.fileEvents?.slice(-2)).toEqual([
      { path: '/home/dev/work/proj/src/boundary.ts', kind: 'write', turn: 0 },
      { path: '/home/dev/work/proj/src/boundary.ts', kind: 'edit', turn: 0 },
    ])
  })
})

test('Codex custom patch calls refuse an oversized call body', async () => {
  await inTempDir(async (root) => {
    const path = join(root, 'codex.jsonl')
    writeJsonl(path, [
      {
        timestamp: '2026-08-02T09:00:00.000Z',
        type: 'session_meta',
        payload: { session_id: 'codex-oversized-call', cwd: '/home/dev/work/proj' },
      },
      {
        type: 'response_item',
        payload: {
          type: 'custom_tool_call',
          name: 'apply_patch',
          input: `*** Add File: /home/dev/work/proj/src/oversized.ts\n+${'x'.repeat(1024 * 1024)}`,
        },
      },
      {
        type: 'response_item',
        payload: {
          type: 'custom_tool_call',
          name: 'apply_patch',
          input: '*** Add File: /home/dev/work/proj/src/bounded.ts',
        },
      },
      {
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: 'safe prompt' }],
        },
      },
    ])
    const manifest = validateManifest({
      ...codex,
      tier: 'search',
      resume: undefined,
      jsonl: { glob: 'codex.jsonl', variant: 'codex' },
    })
    const { refs } = await jsonlTranscript.discover(manifest, root)
    const doc = await jsonlTranscript.hydrate(manifest, root, refs[0]!, DEFAULT_CONFIG)

    // The row after it is still read, so the bound drops one call, not the rest
    // of the session.
    expect(doc.files).toEqual(['/home/dev/work/proj/src/bounded.ts'])
    expect(doc.prompts).toEqual(['safe prompt'])
    expect(doc.truncated).toBe(false)
  })
})

test('streaming hydration discards oversized rows and continues with later safe rows', async () => {
  await inTempDir(async (root) => {
    const path = join(root, 'codex.jsonl')
    writeFileSync(path, `${JSON.stringify({
      timestamp: '2026-08-02T09:00:00.000Z',
      type: 'session_meta',
      payload: { session_id: 'oversized', cwd: '/home/dev/work/proj' },
    })}\n{"type":"response_item","payload":{"type":"function_call_output","output":"OVERSIZED_SECRET`)
    appendFileSync(path, 'x'.repeat(4 * 1024 * 1024))
    appendFileSync(path, `"}}\n${JSON.stringify({
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text: 'safe after oversized row' }],
      },
    })}\n`)
    const manifest = validateManifest({
      ...codex,
      tier: 'search',
      resume: undefined,
      jsonl: { glob: 'codex.jsonl', variant: 'codex' },
    })
    const { refs } = await jsonlTranscript.discover(manifest, root)
    const doc = await jsonlTranscript.hydrate(manifest, root, refs[0]!, DEFAULT_CONFIG)

    expect(doc.prompts).toEqual(['safe after oversized row'])
    expect([...doc.prompts, ...doc.prose].join('\n')).not.toContain('OVERSIZED_SECRET')
    expect(doc.truncated).toBe(true)
  })
})

test('streaming hydration preserves oversized user prompts', async () => {
  await inTempDir(async (root) => {
    const path = join(root, 'codex.jsonl')
    writeFileSync(path, `${JSON.stringify({
      timestamp: '2026-08-02T09:00:00.000Z',
      type: 'session_meta',
      payload: { session_id: 'oversized-user', cwd: '/home/dev/work/proj' },
    })}\n{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"LARGE_USER_PROMPT`)
    appendFileSync(path, 'x'.repeat(4 * 1024 * 1024))
    appendFileSync(path, '"}]}}\n')
    const manifest = validateManifest({
      ...codex,
      tier: 'search',
      resume: undefined,
      jsonl: { glob: 'codex.jsonl', variant: 'codex' },
    })
    const { refs } = await jsonlTranscript.discover(manifest, root)
    const doc = await jsonlTranscript.hydrate(manifest, root, refs[0]!, DEFAULT_CONFIG)

    expect(doc.prompts).toHaveLength(1)
    expect(doc.prompts[0]?.startsWith('LARGE_USER_PROMPT')).toBe(true)
    expect(doc.prompts[0]!.length).toBeGreaterThan(4 * 1024 * 1024)
    expect(doc.truncated).toBe(false)
  })
})

test('streaming hydration preserves oversized tool-input rows and extracts files', async () => {
  await inTempDir(async (root) => {
    const path = join(root, 'codex.jsonl')
    writeFileSync(path, `${JSON.stringify({
      timestamp: '2026-08-02T09:00:00.000Z',
      type: 'session_meta',
      payload: { session_id: 'oversized-tool-input', cwd: '/home/dev/work/proj' },
    })}\n{"type":"response_item","payload":{"type":"function_call","arguments":"{\\"file_path\\":\\"/home/dev/work/proj/src/huge-tool.ts\\",\\"padding\\":\\"`)
    appendFileSync(path, 'x'.repeat(4 * 1024 * 1024))
    appendFileSync(path, '\\"}"}}\n')
    const manifest = validateManifest({
      ...codex,
      tier: 'search',
      resume: undefined,
      jsonl: { glob: 'codex.jsonl', variant: 'codex' },
    })
    const { refs } = await jsonlTranscript.discover(manifest, root)
    const doc = await jsonlTranscript.hydrate(manifest, root, refs[0]!, DEFAULT_CONFIG)

    expect(doc.files).toContain('/home/dev/work/proj/src/huge-tool.ts')
    expect(doc.truncated).toBe(false)
  })
})

test('streaming hydration preserves oversized Claude assistant tool-use file facets', async () => {
  await inTempDir(async (root) => {
    const directory = join(root, 'projects', 'p')
    const path = join(directory, 'oversized-tool-use.jsonl')
    mkdirSync(directory, { recursive: true })
    writeFileSync(path, '{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"')
    appendFileSync(path, 'x'.repeat(4 * 1024 * 1024))
    appendFileSync(path, '"},{"type":"tool_use","input":{"file_path":"/home/dev/work/proj/src/late-tool.ts"}}]}}\n')
    const { refs } = await jsonlTranscript.discover(claude, root)
    const doc = await jsonlTranscript.hydrate(claude, root, refs[0]!, DEFAULT_CONFIG)

    expect(doc.files).toContain('/home/dev/work/proj/src/late-tool.ts')
    expect(doc.truncated).toBe(false)
  })
})

test('streaming hydration discards reordered oversized Codex tool output', async () => {
  await inTempDir(async (root) => {
    const spoolsBefore = spoolDirectories()
    const path = join(root, 'codex.jsonl')
    writeFileSync(path, `${JSON.stringify({
      timestamp: '2026-08-02T09:00:00.000Z',
      type: 'session_meta',
      payload: { session_id: 'reordered-output', cwd: '/home/dev/work/proj' },
    })}\n{"type":"response_item","payload":{"output":"REORDERED_OUTPUT_SECRET`)
    appendFileSync(path, 'x'.repeat(4 * 1024 * 1024))
    appendFileSync(path, '","type":"function_call\\u005foutput"}}\n')
    const manifest = validateManifest({
      ...codex,
      tier: 'search',
      resume: undefined,
      jsonl: { glob: 'codex.jsonl', variant: 'codex' },
    })
    const { refs } = await jsonlTranscript.discover(manifest, root)
    const doc = await jsonlTranscript.hydrate(manifest, root, refs[0]!, DEFAULT_CONFIG)

    expect([...doc.prompts, ...doc.prose].join('\n'))
      .not.toContain('REORDERED_OUTPUT_SECRET')
    expect(doc.truncated).toBe(true)
    expect(spoolDirectories()).toEqual(spoolsBefore)
  })
})

test('streaming hydration bounds oversized generic ignored roles with configured paths', async () => {
  await inTempDir(async (root) => {
    const path = join(root, 'generic.jsonl')
    writeJsonl(path, [{
      session: { id: 'generic-private' },
      data: { body: 'safe prompt' },
      meta: { kind: 'user' },
    }])
    for (const role of ['system', 'tool']) {
      appendFileSync(path, `{"session":{"id":"generic-private"},"data":{"body":"${role.toUpperCase()}_SECRET`)
      appendFileSync(path, 'x'.repeat(4 * 1024 * 1024))
      appendFileSync(path, `"},"meta":{"kind":"${role}"}}\n`)
    }
    appendFileSync(path, '{"session":{"id":"generic-private"},"data":{"body":"ESCAPED_USER_PROMPT')
    appendFileSync(path, 'x'.repeat(4 * 1024 * 1024))
    appendFileSync(path, '"},"meta":{"kind":"us\\u0065r"}}\n')
    const manifest = validateManifest({
      ...generic,
      jsonl: {
        glob: 'generic.jsonl',
        variant: 'generic',
        generic: {
          idFrom: 'session.id',
          rolePath: 'meta.kind',
          textPath: 'data.body',
        },
      },
    })
    const { refs } = await jsonlTranscript.discover(manifest, root)
    const doc = await jsonlTranscript.hydrate(manifest, root, refs[0]!, DEFAULT_CONFIG)

    expect(doc.prompts).toHaveLength(2)
    expect(doc.prompts[0]).toBe('safe prompt')
    expect(doc.prompts[1]?.startsWith('ESCAPED_USER_PROMPT')).toBe(true)
    expect(doc.prose).toEqual([])
    expect(doc.truncated).toBe(true)
  })
})

test('malformed JSONL is diagnosed safely and never throws', async () => {
  const result = await jsonlTranscript.discover(
    claude,
    join(fixtures, 'claude-broken'),
  )

  expect(result.refs).toEqual([])
  expect(result.diagnostics.length).toBeGreaterThan(0)
  expect(result.diagnostics.every((diagnostic) => (
    diagnostic.level === 'warn' && typeof diagnostic.message === 'string'
  ))).toBe(true)
})

test('harness wrappers never become the title or a prompt', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nekyia-jsonl-wrap-'))
  try {
    // Exactly how Claude Code records a slash command: the caveat, the command
    // block and the command's own output each arrive as separate user messages.
    mkdirSync(join(root, 'projects', '-home-dev-work-proj'), { recursive: true })
    writeJsonl(join(root, 'projects', '-home-dev-work-proj', 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl'), [
      {
        type: 'user', timestamp: '2026-01-01T00:00:00.000Z', cwd: '/home/dev/work/proj', gitBranch: 'main',
        message: {
          role: 'user',
          content: '<local-command-caveat>Caveat: The messages below were generated by the'
            + ' user while running local commands.</local-command-caveat>',
        },
      },
      {
        type: 'user', timestamp: '2026-01-01T00:00:01.000Z',
        message: {
          role: 'user',
          content: '<command-name>/blog-ideas</command-name>\n'
            + '            <command-message>blog-ideas</command-message>\n'
            + '            <command-args>fresh news, as a tutorial</command-args>',
        },
      },
      {
        type: 'user', timestamp: '2026-01-01T00:00:02.000Z',
        message: { role: 'user', content: '<local-command-stdout>Bye!</local-command-stdout>' },
      },
      {
        type: 'user', timestamp: '2026-01-01T00:00:03.000Z',
        message: { role: 'user', content: 'now write the outline' },
      },
    ])

    const { refs } = await jsonlTranscript.discover(claude, root)
    expect(refs[0]!.title).toBe('/blog-ideas fresh news, as a tutorial')

    const doc = await jsonlTranscript.hydrate(claude, root, refs[0]!, DEFAULT_CONFIG)
    expect(doc.prompts).toEqual(['/blog-ideas fresh news, as a tutorial', 'now write the outline'])
    for (const prompt of doc.prompts) expect(prompt).not.toContain('<')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a title keeps enough text for the widest terminal', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nekyia-jsonl-title-'))
  try {
    mkdirSync(join(root, 'projects', '-home-dev-work-proj'), { recursive: true })
    const long = `start ${'word '.repeat(120)}end`
    writeJsonl(join(root, 'projects', '-home-dev-work-proj', 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff.jsonl'), [
      {
        type: 'user', timestamp: '2026-01-01T00:00:00.000Z', cwd: '/home/dev/work/proj', gitBranch: 'main',
        message: { role: 'user', content: long },
      },
    ])
    const { refs } = await jsonlTranscript.discover(claude, root)
    const title = refs[0]!.title!
    // Wide terminals run past 200 columns, so a title cut there loses text that
    // the screen had room for.
    expect(title.length).toBeGreaterThan(200)
    expect(title.startsWith('start word')).toBe(true)
    // Still bounded, so one runaway line cannot bloat the index.
    expect(title.length).toBeLessThanOrEqual(512)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a codex session id that could never round-trip through a uid is refused', async () => {
  await inTempDir(async (root) => {
    const path = join(root, 'codex.jsonl')
    writeJsonl(path, [{
      timestamp: '2026-08-01T00:00:00.000Z',
      type: 'session_meta',
      payload: { session_id: 'ses\u0007bad', cwd: '/home/dev/work/proj' },
    }])
    const manifest = validateManifest({
      ...codex,
      tier: 'search',
      resume: undefined,
      jsonl: { glob: 'codex.jsonl', variant: 'codex' },
    })

    const { refs, diagnostics } = await jsonlTranscript.discover(manifest, root)

    // Indexing it would produce a uid `forget` refuses, leaving `prune
    // --client` as the only way to remove the session again.
    expect(refs).toEqual([])
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]!.level).toBe('warn')
    expect(diagnostics[0]!.path).toBe(path)
    expect(diagnostics[0]!.message).toContain('session skipped')
    expect(diagnostics[0]!.message).not.toContain('\u0007')
  })
})

test('a claude transcript whose filename cannot make a uid is refused', async () => {
  await inTempDir(async (root) => {
    const directory = join(root, 'projects', 'proj')
    mkdirSync(directory, { recursive: true })
    // A filename is content Nekyia did not choose, and Linux allows anything
    // but a slash and a NUL in one. The id comes straight from it here.
    const path = join(directory, 'ses\u0007bad.jsonl')
    writeJsonl(path, [{
      timestamp: '2026-08-01T00:00:00.000Z',
      cwd: '/home/dev/work/proj',
      message: { role: 'user', content: 'hello' },
    }])

    const { refs, diagnostics } = await jsonlTranscript.discover(claude, root)

    expect(refs).toEqual([])
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]!.level).toBe('warn')
    expect(diagnostics[0]!.path).toBe(path)
    expect(diagnostics[0]!.message).toContain('session skipped')
    expect(diagnostics[0]!.message).not.toContain('\u0007')
  })
})

test('a generic session id with bidi characters is refused, and doctor is told', async () => {
  await inTempDir(async (root) => {
    const path = join(root, 'session.jsonl')
    writeJsonl(path, [{
      session: { id: 'g\u202e1' },
      timestamp: '2026-08-01T00:00:00.000Z',
      role: 'user',
      text: 'hello',
    }])

    const { refs, diagnostics } = await jsonlTranscript.discover(generic, root)

    expect(refs).toEqual([])
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]!.level).toBe('warn')
    expect(diagnostics[0]!.path).toBe(path)
    expect(diagnostics[0]!.message).toContain('session skipped')
  })
})

test('a generic manifest can declare that its timestamps are seconds', async () => {
  await inTempDir(async (root) => {
    writeJsonl(join(root, 'seconds.jsonl'), [{
      session: { id: 'g1' }, ts: 1_787_640_881, role: 'user', text: 'hello',
    }])
    const spec = {
      idFrom: 'session.id', tsPath: 'ts', rolePath: 'role', textPath: 'text',
    }
    const declared = validateManifest({
      ...generic,
      jsonl: { glob: 'seconds.jsonl', variant: 'generic', generic: { ...spec, tsUnit: 's' } },
    })
    const undeclared = validateManifest({
      ...generic,
      jsonl: { glob: 'seconds.jsonl', variant: 'generic', generic: spec },
    })

    const withUnit = await jsonlTranscript.discover(declared, root)
    const withoutUnit = await jsonlTranscript.discover(undeclared, root)

    expect(withUnit.refs[0]!.startedAt).toBe(1_787_640_881_000)
    // A manifest that declares nothing keeps the behaviour it has today.
    // Guessing seconds from magnitude would silently move every session a
    // correct manifest already places properly.
    expect(withoutUnit.refs[0]!.startedAt).toBe(1_787_640_881)
  })
})

test('a declared timestamp unit refuses a value written in another shape', async () => {
  await inTempDir(async (root) => {
    writeJsonl(join(root, 'iso.jsonl'), [{
      session: { id: 'g1' }, ts: '2026-08-01T00:00:00.000Z', role: 'user', text: 'hello',
    }])
    const manifest = validateManifest({
      ...generic,
      jsonl: {
        glob: 'iso.jsonl',
        variant: 'generic',
        generic: {
          idFrom: 'session.id', tsPath: 'ts', tsUnit: 'ms', rolePath: 'role', textPath: 'text',
        },
      },
    })

    const { refs } = await jsonlTranscript.discover(manifest, root)

    // A manifest claiming milliseconds described a numeric field. Reading the
    // string anyway would mean the declaration bought nothing, so the reader
    // falls back to the file's own mtime instead.
    expect(refs[0]!.startedAt).toBe(refs[0]!.endedAt)
  })
})

test('paths recovered from Claude tool calls stop at the per-session ceiling', async () => {
  await inTempDir(async (root) => {
    const directory = join(root, 'projects', 'p')
    mkdirSync(directory, { recursive: true })
    writeJsonl(join(directory, 'many-files.jsonl'), [{
      timestamp: '2026-08-01T00:00:00.000Z',
      message: {
        role: 'assistant',
        content: [{
          type: 'tool_use',
          input: {
            edits: Array.from({ length: 1100 }, (_unused, index) => ({
              filePath: `/home/dev/work/proj/file-${index}.ts`,
            })),
          },
        }],
      },
    }])

    const { refs } = await jsonlTranscript.discover(claude, root)
    const doc = await jsonlTranscript.hydrate(claude, root, refs[0]!, DEFAULT_CONFIG)

    // One runaway session must not bloat the index, and a partial file list
    // must never be handed back as a complete one.
    expect(doc.files).toHaveLength(1024)
    expect(doc.truncated).toBe(true)
  })
})

const codexAnyGlob = validateManifest({
  ...codex,
  jsonl: { glob: '*.jsonl', variant: 'codex' },
})

function rolloutName(id: string): string {
  return `rollout-2026-08-02T09-00-00-${id}.jsonl`
}

/** A Codex `session_meta` row, with whatever worker markers a case needs bolted on. */
function codexMeta(id: string, extra: Record<string, unknown> = {}): unknown {
  return {
    timestamp: '2026-08-02T09:00:00.000Z',
    type: 'session_meta',
    payload: { session_id: id, id, cwd: '/home/dev/work/proj', ...extra },
  }
}

function codexUserMessage(text: string): unknown {
  return {
    type: 'response_item',
    payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] },
  }
}

/**
 * The rollout kinds Codex writes side by side, and which of them is a session a
 * person could actually return to.
 *
 * A wrong exclusion here hides work someone really did, so every marker that
 * drops a rollout is pinned next to a case it resembles and that is kept.
 */
const WORKER_MATRIX: {
  name: string
  id: string
  markers: Record<string, unknown>
  kept: boolean
}[] = [
  {
    name: 'an interactive CLI session',
    id: '11111111-1111-4111-8111-111111111111',
    markers: { source: 'cli', thread_source: 'user', originator: 'codex-tui' },
    kept: true,
  },
  {
    // A person running `codex exec` themselves: the same source string the SDK
    // worker carries, so the source alone must never be enough to hide it.
    name: 'a user-invoked codex exec run',
    id: '22222222-2222-4222-8222-222222222222',
    markers: { source: 'exec', thread_source: 'user', originator: 'codex_cli_rs' },
    kept: true,
  },
  {
    name: 'an SDK worker',
    id: '33333333-3333-4333-8333-333333333333',
    markers: { source: 'exec', originator: 'codex_sdk_ts' },
    kept: false,
  },
  {
    name: 'a subagent rollout',
    id: '44444444-4444-4444-8444-444444444444',
    markers: {
      source: { subagent: { thread_spawn: { depth: 1, agent_nickname: 'Cicero' } } },
      thread_source: 'subagent',
    },
    kept: false,
  },
  {
    // Older Codex releases wrote no source at all. An unlabelled rollout counts
    // as a session until it says otherwise.
    name: 'a session with no source field',
    id: '55555555-5555-4555-8555-555555555555',
    markers: {},
    kept: true,
  },
]

test('Codex indexes real sessions and leaves worker rollouts out of the picker', async () => {
  await inTempDir(async (root) => {
    for (const entry of WORKER_MATRIX) {
      writeJsonl(join(root, rolloutName(entry.id)), [
        codexMeta(entry.id, entry.markers),
        codexUserMessage(`work for ${entry.name}`),
      ])
    }

    const { refs, diagnostics } = await jsonlTranscript.discover(codexAnyGlob, root)

    expect(diagnostics).toEqual([])
    expect(refs.map((ref) => ref.nativeId).sort()).toEqual(
      WORKER_MATRIX.filter((entry) => entry.kept).map((entry) => entry.id).sort(),
    )
    for (const entry of WORKER_MATRIX.filter((one) => one.kept)) {
      expect(refs.find((ref) => ref.nativeId === entry.id)?.title)
        .toBe(`work for ${entry.name}`)
    }
  })
})

test('a Codex session_meta row past the old head read is still discovered', async () => {
  await inTempDir(async (root) => {
    const id = '66666666-6666-4666-8666-666666666666'
    // Current Codex writes the whole system prompt into session_meta, which puts
    // that row past 16 KiB on every real rollout measured.
    writeJsonl(join(root, rolloutName(id)), [
      codexMeta(id, { base_instructions: { text: 'You are Codex. '.repeat(2000) } }),
      codexUserMessage('rewrite the transport layer'),
    ])

    const { refs, diagnostics } = await jsonlTranscript.discover(codexAnyGlob, root)

    expect(diagnostics).toEqual([])
    expect(refs).toHaveLength(1)
    expect(refs[0]).toMatchObject({
      nativeId: id,
      cwd: '/home/dev/work/proj',
      title: 'rewrite the transport layer',
      startedAt: Date.parse('2026-08-02T09:00:00.000Z'),
    })
  })
})

test('a Codex rollout whose metadata outruns even the wider head falls back to its filename', async () => {
  await inTempDir(async (root) => {
    const id = '77777777-7777-4777-8777-777777777777'
    writeJsonl(join(root, rolloutName(id)), [
      codexMeta(id, { base_instructions: { text: 'You are Codex. '.repeat(10000) } }),
      codexUserMessage('this row is never reached'),
    ])

    const { refs } = await jsonlTranscript.discover(codexAnyGlob, root)

    // The metadata was unreadable, but the file names the thread it records, so
    // the session is still resumable rather than silently missing.
    expect(refs).toHaveLength(1)
    expect(refs[0]).toMatchObject({ nativeId: id, cwd: null, title: null })
  })
})

test('Codex reads the newer id field when a rollout carries no session_id', async () => {
  await inTempDir(async (root) => {
    const path = join(root, 'codex.jsonl')
    writeJsonl(path, [{
      timestamp: '2026-08-02T09:00:00.000Z',
      type: 'session_meta',
      payload: { id: 'thread-only-id', cwd: '/home/dev/work/proj' },
    }])
    const manifest = validateManifest({
      ...codex,
      tier: 'search',
      resume: undefined,
      jsonl: { glob: 'codex.jsonl', variant: 'codex' },
    })

    const { refs, diagnostics } = await jsonlTranscript.discover(manifest, root)

    expect(diagnostics).toEqual([])
    expect(refs).toHaveLength(1)
    expect(refs[0]).toMatchObject({ nativeId: 'thread-only-id', cwd: '/home/dev/work/proj' })
  })
})

test('a codex id field that could never round-trip through a uid is refused', async () => {
  await inTempDir(async (root) => {
    const path = join(root, 'codex.jsonl')
    writeJsonl(path, [{
      timestamp: '2026-08-01T00:00:00.000Z',
      type: 'session_meta',
      payload: { id: 'ses\u0007bad', cwd: '/home/dev/work/proj' },
    }])
    const manifest = validateManifest({
      ...codex,
      tier: 'search',
      resume: undefined,
      jsonl: { glob: 'codex.jsonl', variant: 'codex' },
    })

    const { refs, diagnostics } = await jsonlTranscript.discover(manifest, root)

    // The fallback field is transcript content like any other, so it is held to
    // the bound session_id is held to.
    expect(refs).toEqual([])
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]!.level).toBe('warn')
    expect(diagnostics[0]!.path).toBe(path)
    expect(diagnostics[0]!.message).toContain('session skipped')
    expect(diagnostics[0]!.message).not.toContain('\u0007')
  })
})

test('a Codex rollout written without the response_item envelope is still read', async () => {
  await inTempDir(async (root) => {
    const id = '88888888-8888-4888-8888-888888888888'
    writeJsonl(join(root, rolloutName(id)), [
      {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text: 'port the old rollout' }],
      },
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'Ported it.' }],
      },
      { type: 'function_call', arguments: JSON.stringify({ filePath: '/home/dev/work/proj/src/old.ts' }) },
    ])

    const { refs } = await jsonlTranscript.discover(codexAnyGlob, root)
    const doc = await jsonlTranscript.hydrate(codexAnyGlob, root, refs[0]!, DEFAULT_CONFIG)

    expect(refs).toHaveLength(1)
    expect(refs[0]).toMatchObject({ nativeId: id, title: 'port the old rollout' })
    expect(doc.prompts).toEqual(['port the old rollout'])
    expect(doc.prose).toEqual(['Ported it.'])
    expect(doc.files).toEqual(['/home/dev/work/proj/src/old.ts'])
  })
})

test('an empty or unnamed Codex rollout is not turned into a session', async () => {
  await inTempDir(async (root) => {
    writeFileSync(join(root, rolloutName('99999999-9999-4999-8999-999999999999')), '')
    // A file under the glob that names no thread cannot become one.
    writeJsonl(join(root, 'rollout-notes.jsonl'), [
      { type: 'event_msg', payload: { type: 'task_started' } },
    ])

    const { refs, diagnostics } = await jsonlTranscript.discover(codexAnyGlob, root)

    expect(refs).toEqual([])
    expect(diagnostics).toEqual([])
  })
})

test('zstd archives hydrate identically and keep the original session identity', async () => {
  await inTempDir(async (root) => {
    const directory = join(root, 'projects', 'synthetic')
    mkdirSync(directory, { recursive: true })
    const path = join(directory, 'synthetic-session.jsonl')
    writeJsonl(path, [
      { cwd: '/synthetic', message: { role: 'user', content: 'find the answer' } },
      { message: { role: 'assistant', content: 'the answer is forty two' } },
      { toolUseResult: 'PRIVATE_TOOL_RESULT' },
    ])
    const plainRef = (await jsonlTranscript.discover(claude, root)).refs[0]!
    const plain = await jsonlTranscript.hydrate(claude, root, plainRef, DEFAULT_CONFIG)
    writeFileSync(`${path}.zst`, Bun.zstdCompressSync(await Bun.file(path).bytes()))
    rmSync(path)
    const { refs } = await jsonlTranscript.discover(claude, root)
    expect(refs).toHaveLength(1)
    expect(refs[0]!.uid).toBe('claude:synthetic-session')
    expect(refs[0]!.tier).toBe('search')
    const archive = await jsonlTranscript.hydrate(claude, root, refs[0]!, DEFAULT_CONFIG)
    expect(archive.prompts).toEqual(plain.prompts)
    expect(archive.prose).toEqual(['the answer is forty two'])
    expect(archive.dialogue).toEqual(plain.dialogue)
    expect(JSON.stringify(archive)).not.toContain('PRIVATE_TOOL_RESULT')
  })
})

test('discovery prefers a plain transcript over its archive deterministically', async () => {
  await inTempDir(async (root) => {
    const directory = join(root, 'projects', 'synthetic')
    mkdirSync(directory, { recursive: true })
    const path = join(directory, 'duplicate.jsonl')
    writeJsonl(path, [{ message: { role: 'user', content: 'plain preferred' } }])
    writeFileSync(`${path}.zst`, Bun.zstdCompressSync(await Bun.file(path).bytes()))
    const { refs } = await jsonlTranscript.discover(claude, root)
    expect(refs).toHaveLength(1)
    expect(refs[0]!.sourcePaths).toEqual([path])
    expect(refs[0]!.tier).toBe('resume')
  })
})

test('tool-heavy raw files retain short late answers within the assistant byte budget', async () => {
  await inTempDir(async (root) => {
    writeJsonl(join(root, 'session.jsonl'), [
      { session: { id: 'budget' }, role: 'user', text: 'question longer than budget' },
      { role: 'tool', text: 'PRIVATE'.repeat(1000) },
      { role: 'assistant', text: 'answer' },
    ])
    const ref = (await jsonlTranscript.discover(generic, root)).refs[0]!
    const doc = await jsonlTranscript.hydrate(generic, root, ref, { ...DEFAULT_CONFIG, maxFileBytes: 6 })
    expect(doc.prose).toEqual(['answer'])
    expect(doc.prompts).toEqual(['question longer than budget'])
    expect(doc.truncated).toBe(false)
  })
})

test('assistant budgets count UTF-8 bytes and retain only complete messages', async () => {
  await inTempDir(async (root) => {
    writeJsonl(join(root, 'session.jsonl'), [
      { session: { id: 'budget' }, role: 'user', text: 'keep prompt' },
      { role: 'assistant', text: 'éé' },
      { role: 'assistant', text: 'long answer' },
      { role: 'assistant', text: 'ok' },
    ])
    const ref = (await jsonlTranscript.discover(generic, root)).refs[0]!
    const doc = await jsonlTranscript.hydrate(generic, root, ref, { ...DEFAULT_CONFIG, maxFileBytes: 6 })
    expect(doc.prose).toEqual(['éé', 'ok'])
    expect(doc.truncated).toBe(true)
    expect(doc.ref.turns).toBe(4)
  })
})

test('corrupt and truncated archives fail hydration instead of returning partial dialogue', async () => {
  await inTempDir(async (root) => {
    const directory = join(root, 'projects', 'synthetic')
    mkdirSync(directory, { recursive: true })
    const path = join(directory, 'corrupt.jsonl')
    writeJsonl(path, [{ message: { role: 'user', content: 'keep no partial result' } }])
    const ref = (await jsonlTranscript.discover(claude, root)).refs[0]!
    const compressed = Bun.zstdCompressSync(await Bun.file(path).bytes())
    for (const bytes of [new Uint8Array([1, 2, 3, 4]), compressed.slice(0, -3)]) {
      writeFileSync(`${path}.zst`, bytes)
      await expect(jsonlTranscript.hydrate(claude, root, { ...ref, sourcePaths: [`${path}.zst`] }, DEFAULT_CONFIG)).rejects.toThrow()
    }
  })
})

test('bounded transcript streaming rejects decompressed bytes beyond its safety ceiling', async () => {
  await inTempDir(async (root) => {
    const { transcriptChunks } = await import('../src/formats/transcript-stream')
    const path = join(root, 'ceiling.jsonl.zst')
    writeFileSync(path, Bun.zstdCompressSync('x'.repeat(8192)))
    const read = async () => {
      for await (const _chunk of transcriptChunks(path, 1024)) { /* drain */ }
    }
    await expect(read()).rejects.toThrow(/decompressed safety limit/)
  })
})

test('Codex archive filenames recover UUID identity when metadata exceeds discovery bounds', async () => {
  await inTempDir(async (root) => {
    const directory = join(root, 'sessions', 'synthetic')
    mkdirSync(directory, { recursive: true })
    const path = join(directory, 'rollout-2026-01-01-11111111-2222-3333-4444-555555555555.jsonl.zst')
    const text = `${JSON.stringify({ type: 'session_meta', payload: { instructions: 'x'.repeat(80 * 1024) } })}\n`
      + `${JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'archived answer' }] } })}\n`
    writeFileSync(path, Bun.zstdCompressSync(text))
    const { refs } = await jsonlTranscript.discover(codex, root)
    expect(refs).toHaveLength(1)
    expect(refs[0]!.uid).toBe('codex:11111111-2222-3333-4444-555555555555')
    expect(refs[0]!.tier).toBe('search')
    expect((await jsonlTranscript.hydrate(codex, root, refs[0]!, DEFAULT_CONFIG)).prose).toEqual(['archived answer'])
  })
})

test('discovery reads a bounded decompressed prefix of an archive', async () => {
  await inTempDir(async (root) => {
    const { readTranscriptHead } = await import('../src/formats/transcript-stream')
    const path = join(root, 'head.jsonl.zst')
    writeFileSync(path, Bun.zstdCompressSync('bounded head\n' + 'tail'.repeat(100_000)))
    expect(await readTranscriptHead(path, 12)).toBe('bounded head')
  })
})

test('unreadable archive heads do not mint fallback sessions from filenames', async () => {
  await inTempDir(async (root) => {
    const directory = join(root, 'projects', 'synthetic')
    mkdirSync(directory, { recursive: true })
    writeFileSync(join(directory, 'corrupt.jsonl.zst'), new Uint8Array([1, 2, 3]))
    writeFileSync(join(directory, 'incomplete.jsonl.zst'), Bun.zstdCompressSync('{"unfinished":'))
    const { refs, diagnostics } = await jsonlTranscript.discover(claude, root)
    expect(refs).toEqual([])
    expect(diagnostics.length).toBeGreaterThan(0)
  })
})

test('archive decoder failure preserves the last searchable document and fingerprint', async () => {
  await inTempDir(async (root) => {
    const { buildAdapter } = await import('../src/core/adapter')
    const { IndexDb } = await import('../src/core/db')
    const { hydrateAll } = await import('../src/core/hydrate')
    const path = join(root, 'session.jsonl')
    writeJsonl(path, [{ session: { id: 'atomic' }, role: 'user', text: 'previoussearchableanswer' }])
    const adapter = buildAdapter({ ...generic, roots: [root] })
    const ref = (await adapter.discover()).refs[0]!
    const db = IndexDb.open(':memory:')
    try {
      await hydrateAll(db, DEFAULT_CONFIG, [adapter], [ref])
      writeFileSync(`${path}.zst`, new Uint8Array([1, 2, 3]))
      const changed = { ...ref, fingerprint: 'corrupt-archive', sourcePaths: [`${path}.zst`] }
      const diagnostics = await hydrateAll(db, DEFAULT_CONFIG, [adapter], [changed])
      expect(diagnostics).toHaveLength(1)
      expect(db.getRef(ref.uid)!.fingerprint).toBe(ref.fingerprint)
      expect(db.ftsSearch('previoussearchableanswer').map((hit) => hit.uid)).toEqual(['generic:atomic'])
    } finally {
      db.close()
    }
  })
})

test('a BOM-prefixed transcript whose first row outgrows the head still falls back to its filename', async () => {
  await inTempDir(async (root) => {
    const directory = join(root, 'projects', 'synthetic')
    mkdirSync(directory, { recursive: true })
    const id = '22222222-3333-4444-5555-666666666666'
    const row = JSON.stringify({ type: 'user', sessionId: id, cwd: '/w', message: { role: 'user', content: 'x'.repeat(40 * 1024) } })
    // Decoding drops the three BOM bytes, so the decoded head is shorter than
    // the bytes read; the head must still count as cut off.
    writeFileSync(join(directory, `${id}.jsonl`), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(`${row}\n`)]))
    const { refs } = await jsonlTranscript.discover(claude, root)
    expect(refs.map(ref => ref.uid)).toEqual([`claude:${id}`])
  })
})

test('a transcript prefix knows an exact-length file from a longer one', async () => {
  await inTempDir(async (root) => {
    for (const [name, compress] of [['exact.jsonl', false], ['exact.jsonl.zst', true]] as const) {
      const exact = join(root, name)
      writeFileSync(exact, compress ? Bun.zstdCompressSync('0123456789') : '0123456789')
      expect(await readTranscriptPrefix(exact, 10)).toEqual({ text: '0123456789', truncated: false })
      const longer = join(root, `longer-${name}`)
      writeFileSync(longer, compress ? Bun.zstdCompressSync('0123456789A') : '0123456789A')
      expect(await readTranscriptPrefix(longer, 10)).toEqual({ text: '0123456789', truncated: true })
    }
  })
})

test('a head read stops before a corrupt tail that full decompression would reach', async () => {
  await inTempDir(async (root) => {
    const { readTranscriptHead, transcriptChunks } = await import('../src/formats/transcript-stream')
    // Barely compressible, so the archive spans many file reads, then garbage.
    // A bounded read cancels long before the garbage; an eager one throws on it.
    const noise = Array.from({ length: 400_000 }, (_, i) => ((i * 2654435761) >>> 0).toString(36)).join(' ')
    const path = join(root, 'tail.jsonl.zst')
    writeFileSync(path, Buffer.concat([Buffer.from(Bun.zstdCompressSync(`bounded head\n${noise}`)), Buffer.alloc(4096, 0x5a)]))
    expect(await readTranscriptHead(path, 12)).toBe('bounded head')
    const drain = async () => { for await (const _chunk of transcriptChunks(path)) { /* drain */ } }
    await expect(drain()).rejects.toThrow()
  })
})

test('a corrupt compressed copy beside its plain transcript is not read', async () => {
  await inTempDir(async (root) => {
    const directory = join(root, 'projects', 'synthetic')
    mkdirSync(directory, { recursive: true })
    const id = '33333333-4444-5555-6666-777777777777'
    writeJsonl(join(directory, `${id}.jsonl`), [
      { type: 'user', sessionId: id, cwd: '/w', timestamp: '2026-01-01T00:00:00Z', message: { role: 'user', content: 'plain copy' } },
    ])
    writeFileSync(join(directory, `${id}.jsonl.zst`), new Uint8Array([1, 2, 3]))
    const { refs, diagnostics } = await jsonlTranscript.discover(claude, root)
    expect(refs.map(ref => ref.sourcePaths[0])).toEqual([join(directory, `${id}.jsonl`)])
    // Any warning would mark the client non-authoritative for missing-session detection.
    expect(diagnostics.filter(item => item.level !== 'ok')).toEqual([])
  })
})

/** Discovers and hydrates one Claude transcript holding these user rows. */
async function claudePrompts(rows: Array<{ text: string } & Record<string, unknown>>) {
  let result!: { title: string | null; prompts: string[]; dialogue: string[] }
  await inTempDir(async (root) => {
    mkdirSync(join(root, 'projects', 'p'), { recursive: true })
    writeJsonl(join(root, 'projects', 'p', 'aaaaaaaa-0000-4000-8000-000000000000.jsonl'), rows.map(({ text, ...marks }) => ({
      type: 'user', cwd: '/p', timestamp: '2026-12-01T10:00:00Z', ...marks, message: { role: 'user', content: text },
    })))
    const { refs } = await jsonlTranscript.discover(claude, root)
    const doc = await jsonlTranscript.hydrate(claude, root, refs[0]!, DEFAULT_CONFIG)
    result = { title: refs[0]!.title, prompts: doc.prompts, dialogue: (doc.dialogue ?? []).map(turn => turn.text) }
  })
  return result
}

for (const [name, marks] of [
  ['agent messages are not prompts', { origin: { kind: 'peer' }, promptSource: 'system', isMeta: true }],
  ['task notifications are not prompts', { origin: { kind: 'task-notification' }, promptSource: 'system' }],
  ['isMeta alone is enough', { isMeta: true }],
] as const) {
  test(name, async () => {
    expect(await claudePrompts([{ text: 'not typed', ...marks }, { text: 'my question' }]))
      .toEqual({ title: 'my question', prompts: ['my question'], dialogue: ['my question'] })
  })
}

test('script prompts still count', async () => {
  expect(await claudePrompts([{ text: 'run the check', promptSource: 'sdk' }]))
    .toEqual({ title: 'run the check', prompts: ['run the check'], dialogue: ['run the check'] })
})

test('queued and suggested prompts still count', async () => {
  const human = { origin: { kind: 'human' } }
  expect((await claudePrompts([
    { text: 'a', ...human, promptSource: 'queued' }, { text: 'b', ...human, promptSource: 'suggestion_accepted' },
  ])).prompts).toEqual(['a', 'b'])
})

test('an unreadable origin counts as unmarked', async () => {
  expect((await claudePrompts([{ text: 'a', origin: 'peer' }, { text: 'b', origin: { kind: 3 } }])).prompts)
    .toEqual(['a', 'b'])
})

for (const [manifest, path, rows] of [
  [claude, ['projects', 'p', 'bbbbbbbb-0000-4000-8000-000000000000.jsonl'], [
    { type: 'attachment', cwd: '/p', timestamp: '2026-12-01T10:00:00Z', text: 'x'.repeat(20 * 1024) },
    { type: 'user', cwd: '/p', timestamp: '2026-12-01T10:00:01Z', message: { role: 'user', content: 'late question' } },
  ]],
  [codex, ['sessions', '2026', 'rollout-2026-12-01T10-00-00-cccccccc-0000-4000-8000-000000000000.jsonl'], [
    { type: 'session_meta', timestamp: '2026-12-01T10:00:00Z', payload: { id: 'cccccccc-0000-4000-8000-000000000000', cwd: '/p' } },
    { type: 'event_msg', timestamp: '2026-12-01T10:00:00Z', payload: { type: 'other', text: 'x'.repeat(80 * 1024) } },
    ...['<environment_context>\n<cwd>/p</cwd>\n</environment_context>', 'late question'].map(text => ({
      type: 'response_item', timestamp: '2026-12-01T10:00:01Z',
      payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] },
    })),
  ]],
] as const) {
  test(`${manifest.id}: a first prompt beyond the discovery window still titles the session, and a later scan keeps it`, async () => {
    await inTempDir(async (root) => {
      mkdirSync(join(root, ...path.slice(0, -1)), { recursive: true })
      writeJsonl(join(root, ...path), [...rows])
      const adapter = buildAdapter({ ...manifest, roots: [root] })
      const db = IndexDb.open(':memory:')
      const first = await scan(db, DEFAULT_CONFIG, [adapter])
      expect(first.changed.map(ref => ref.title)).toEqual([null])
      await hydrateAll(db, DEFAULT_CONFIG, [adapter], first.changed)
      db.setExtraction(adapter.id, extractionFingerprint(adapter.manifest, DEFAULT_CONFIG))

      const uid = first.changed[0]!.uid
      expect(db.getRef(uid)?.title).toBe('late question')
      expect((await scan(db, DEFAULT_CONFIG, [adapter])).changed).toEqual([])
      expect(db.getRef(uid)?.title).toBe('late question')
      db.close()
    })
  })
}

test('a compaction summary is not a prompt', async () => {
  expect(await claudePrompts([{ text: 'This session is being continued', isCompactSummary: true }, { text: 'my question' }]))
    .toEqual({ title: 'my question', prompts: ['my question'], dialogue: ['my question'] })
})

test('discovery titles a paste by its content', async () => {
  expect((await claudePrompts([{ text: '<pasted_content id="4f2">\nTypeError: x\n</pasted_content>' }])).title).toBe('TypeError: x')
})

test('codex: injected AGENTS.md instructions do not title a session', async () => {
  await inTempDir(async (root) => {
    mkdirSync(join(root, 'sessions', '2026'), { recursive: true })
    const id = 'dddddddd-0000-4000-8000-000000000000'
    writeJsonl(join(root, 'sessions', '2026', `rollout-2026-12-01T10-00-00-${id}.jsonl`), [
      { type: 'session_meta', timestamp: '2026-12-01T10:00:00Z', payload: { id, cwd: '/p' } },
      ...['# AGENTS.md instructions for /p\n\n<INSTRUCTIONS>\nBe brief.\n</INSTRUCTIONS>', 'real question'].map(text => ({
        type: 'response_item', timestamp: '2026-12-01T10:00:01Z',
        payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] },
      })),
    ])
    expect((await jsonlTranscript.discover(codex, root)).refs[0]!.title).toBe('real question')
  })
})

test('reading a large transcript lets timers and signals through', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nekyia-breathe-'))
  try {
    const path = join(root, 'large.jsonl')
    const row = JSON.stringify({ type: 'user', toolUseResult: 'x'.repeat(60_000), message: { role: 'user', content: 'hello' } })
    writeFileSync(path, `${row}\n`.repeat(1500))
    const ref = {
      uid: 'claude:large', client: 'claude', nativeId: 'large', cwd: null, gitBranch: null, title: null, startedAt: 1, endedAt: 1, turns: null,
      parentNativeId: null, tier: 'resume' as const, origin: 'manifest' as const, sourcePaths: [path], fingerprint: 'x',
    }
    let ticks = 0
    const timer = setInterval(() => { ticks++ }, 1)
    // Read for a fixed time, not a fixed size: a fast machine is done before the second pause.
    const until = performance.now() + 600
    try {
      while (performance.now() < until) await jsonlTranscript.hydrate(claude, root, ref, DEFAULT_CONFIG)
    } finally { clearInterval(timer) }
    expect(ticks).toBeGreaterThan(4)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('the start of a compressed transcript is read without the rest of it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nekyia-prefix-'))
  try {
    const path = join(root, 'long.jsonl.zst')
    const text = Array.from({ length: 200_000 }, (_, i) => `${i} ${Bun.hash(String(i))}`).join('\n')
    const compressed = Bun.zstdCompressSync(text)
    // Damage far behind the prefix can only be noticed by a reader that got there.
    compressed.fill(0xff, Math.floor(compressed.length * 0.8))
    writeFileSync(path, compressed)
    expect(await readTranscriptPrefix(path, 65_536)).toEqual({ text: text.slice(0, 65_536), truncated: true })
    writeFileSync(path, Bun.zstdCompressSync('short'))
    expect(await readTranscriptPrefix(path, 5)).toEqual({ text: 'short', truncated: false })
    expect(await readTranscriptPrefix(path, 4)).toEqual({ text: 'shor', truncated: true })
    writeFileSync(path, 'not zstd at all')
    await expect(readTranscriptPrefix(path, 5)).rejects.toThrow()
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('the start of a damaged archive is an error, not an empty transcript', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nekyia-damaged-'))
  try {
    const whole = Bun.zstdCompressSync(Array.from({ length: 3000 }, (_, i) => `{"n":${i},"r":"${Bun.hash(String(i))}"}`).join('\n'))
    const path = join(dir, 'a.jsonl.zst')
    for (const bytes of [whole.subarray(0, whole.length >> 1), new Uint8Array(), Buffer.concat([whole, Buffer.from('junkjunk')])]) {
      writeFileSync(path, bytes)
      await expect(readTranscriptPrefix(path, 1_000_000)).rejects.toThrow()
    }
    writeFileSync(path, Buffer.concat([whole, whole]))
    expect((await readTranscriptPrefix(path, 1_000_000)).truncated).toBe(false)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
