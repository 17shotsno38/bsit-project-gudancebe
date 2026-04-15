const { serve } = require('@hono/node-server')
const { Hono } = require('hono')

const app = new Hono()

app.get('/', (c) => c.text('Hello Hono!'))

serve(app, (info) => {
  console.log(`Server running on http://localhost:${info.port}`)
})