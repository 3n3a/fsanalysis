import { analyze, type Progress, type Result } from '../parse/analyze.ts'

export type WorkerIn = { file: File }
export type WorkerOut =
  | { type: 'progress'; progress: Progress }
  | { type: 'done'; result: Result }
  | { type: 'error'; message: string }

const post = (msg: WorkerOut) => self.postMessage(msg)

self.onmessage = async (e: MessageEvent<WorkerIn>) => {
  const { file } = e.data
  try {
    const result = await analyze(file.stream() as ReadableStream<Uint8Array>, {
      name: file.name,
      size: file.size,
      onProgress: (progress) => post({ type: 'progress', progress }),
    })
    post({ type: 'done', result })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    post({ type: 'error', message: /incorrect header|invalid|corrupt/i.test(message) ? `The file could not be decompressed (${message}). Is it the complete .fsmeta.tgz?` : message })
  }
}
