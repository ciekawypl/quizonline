import { createServer } from 'node:http'
import { handler } from './build/handler.js'
import { createWebSocketHandler } from 'sveltekit-ws/server'
import { wsOptions } from './src/lib/server/ws'

const server = createServer((req, res) =>
    handler(req, res, () => {
        res.statusCode = 404
        res.end('Not found')
    })
)

createWebSocketHandler(server, wsOptions)

const port = Number(process.env.PORT ?? 3000)
server.listen(port, () => console.log(`Quizonline działa na porcie ${port}`))