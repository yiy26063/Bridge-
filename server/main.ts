import fastifyStatic from '@fastify/static'
import { fileURLToPath } from 'node:url'
import { config } from '../config'
import { Analyzer } from './analyzer'
import { buildApp } from './app'
import { BenClient } from './ben'
import { openDb } from './db'

const db = openDb(config.dbPath)
const analyzer = new Analyzer(db, {
  ...config,
  workerUrl: new URL('./worker.mjs', import.meta.url),
  onDone: (boardId) => onAnalysisDone(boardId),
})
const ben = config.benUrl ? new BenClient(config.benUrl, config.ben) : undefined
const { app, bots, onAnalysisDone } = buildApp(db, () => analyzer.wake(), ben)

app.register(fastifyStatic, { root: fileURLToPath(new URL('./web', import.meta.url)) })
await app.listen({ port: config.port, host: config.host })
analyzer.start()
bots.resume()
console.log(`搭橋已啟動：http://localhost:${config.port}`)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close()
    await analyzer.close()
    db.close()
  })
}
