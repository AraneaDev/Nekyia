import { closeSync, openSync, readSync } from 'node:fs'
import { createZstdDecompress } from 'node:zlib'

const MAX_TRANSCRIPT_BYTES = 2 * 1024 * 1024 * 1024
/** Compressed bytes read at a time while only the start of a transcript is wanted. */
const PREFIX_STEP = 16 * 1024

/** Opens a plain file or Bun's native streaming zstd decoder. */
function transcriptStream(path: string): ReadableStream<Uint8Array> {
  const stream = Bun.file(path).stream()
  // Bun 1.4 supports zstd; TypeScript's DOM CompressionFormat union does not yet.
  return path.endsWith('.jsonl.zst')
    ? stream.pipeThrough(new DecompressionStream('zstd' as CompressionFormat))
    : stream
}

/** A decompressed prefix, and whether the transcript continues past it. */
export interface TranscriptHead {
  text: string
  /**
   * True when more bytes follow the prefix. Judged from the bytes, never from the
   * decoded text: decoding drops a leading BOM, so text length undercounts.
   */
  truncated: boolean
}

/**
 * Decompresses until more than `maxBytes` came out, and reads no further.
 *
 * The streaming decoder takes a file in large chunks and unpacks each of them
 * whole, which costs far more than the prefix when there are many archives.
 * Returns null for an archive that ends before that, because this decoder does
 * not tell a complete archive from one that was cut off.
 */
function decompressedStart(path: string, maxBytes: number): Promise<Uint8Array | null> {
  return new Promise((resolve, reject) => {
    const file = openSync(path, 'r')
    const decoder = createZstdDecompress()
    const parts: Uint8Array[] = []
    let bytes = 0
    let settled = false
    /** Releases the file and the decoder once, whichever way reading ends. */
    const settle = (finish: () => void) => {
      if (settled) return
      settled = true
      closeSync(file)
      decoder.destroy()
      finish()
    }
    /** Hands the decoder the next step, after it took the previous one. */
    const next = () => {
      if (settled) return
      try {
        const step = Buffer.alloc(PREFIX_STEP)
        const length = readSync(file, step, 0, step.length, null)
        if (length) decoder.write(step.subarray(0, length), next)
        else decoder.end()
      } catch (error) { settle(() => { reject(error as Error) }) }
    }
    decoder.on('data', (part: Uint8Array) => {
      parts.push(part)
      bytes += part.byteLength
      if (bytes > maxBytes) settle(() => { resolve(Buffer.concat(parts)) })
    })
    decoder.on('end', () => { settle(() => { resolve(null) }) })
    decoder.on('error', error => { settle(() => { reject(error) }) })
    next()
  })
}

/** Unpacks an archive to its end; throws when it is damaged. */
async function wholeArchive(path: string): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  for await (const part of transcriptStream(path)) parts.push(part)
  return Buffer.concat(parts)
}

/** Reads only the decompressed prefix, plus what it takes to know whether more follows. */
export async function readTranscriptPrefix(path: string, maxBytes: number): Promise<TranscriptHead> {
  const start = path.endsWith('.jsonl.zst')
    ? await decompressedStart(path, maxBytes) ?? await wholeArchive(path)
    : await Bun.file(path).slice(0, maxBytes + 1).bytes()
  return { text: new TextDecoder().decode(start.subarray(0, maxBytes)), truncated: start.byteLength > maxBytes }
}

/** Reads only the decompressed prefix as text. */
export async function readTranscriptHead(path: string, maxBytes: number): Promise<string> {
  return (await readTranscriptPrefix(path, maxBytes)).text
}

/** Fails before passing an over-limit decompressed chunk to a transcript parser. */
export async function* transcriptChunks(
  path: string,
  maxBytes = MAX_TRANSCRIPT_BYTES,
): AsyncGenerator<Uint8Array> {
  let bytes = 0
  for await (const chunk of transcriptStream(path)) {
    bytes += chunk.byteLength
    if (bytes > maxBytes) throw new Error(`transcript exceeds ${maxBytes} byte decompressed safety limit`)
    yield chunk
  }
}
