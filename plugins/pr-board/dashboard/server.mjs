#!/usr/bin/env node
// The pr-board dashboard: the pane's list as a web page, served on this machine only.
//
//   node dashboard/server.mjs [--open]      PR_BOARD_PORT=4780 by default
//
// It runs the same fixed `gh` commands as the mod (`../hooks/github.ts`, read as
// TypeScript by Node 22.18 or later) and answers three requests: the page, the
// list, and one write on a PR the list holds. It listens on 127.0.0.1, refuses
// any other Host (a rebound DNS name), and takes the list and the writes only
// with the token it put in its own page.
import { execFile } from 'node:child_process'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'

import { fetchOpenPrs, runAction } from '../hooks/github.ts'

const HOST = '127.0.0.1'
const PORT = Number(process.env.PR_BOARD_PORT ?? 4780)
const URL_ROOT = `http://${HOST}:${PORT}/`
const HOSTS = [`${HOST}:${PORT}`, `localhost:${PORT}`]
const ACTIONS = ['close', 'ready', 'draft']
const MAX_BODY = 4096
const shouldOpen = process.argv.includes('--open')

const token = randomBytes(24).toString('base64url')
// The ids of the last list read: a write names one of them or is refused.
let listed = new Set()

/** Runs one fixed command without a shell, as the mod's `$.process.run` does. */
const run = argv =>
  new Promise(resolve => {
    execFile(argv[0], argv.slice(1), { timeout: 30_000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ exitCode: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout, stderr: stderr || (error?.message ?? '') })
    })
  })

const openBrowser = () => {
  const [command, ...args] = process.platform === 'darwin' ? ['open'] : process.platform === 'win32' ? ['cmd', '/c', 'start', ''] : ['xdg-open']
  execFile(command, [...args, URL_ROOT], () => undefined)
}

const send = (response, status, body, type = 'application/json; charset=utf-8', headers = {}) => {
  response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers })
  response.end(typeof body === 'string' ? body : JSON.stringify(body))
}

const hasToken = request => {
  const given = Buffer.from(String(request.headers['x-pr-board-token'] ?? ''))
  const expected = Buffer.from(token)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

const bodyOf = request =>
  new Promise((resolve, reject) => {
    let text = ''
    request.setEncoding('utf8')
    request.on('data', piece => {
      text += piece
      if (text.length > MAX_BODY) reject(new Error('requête trop longue'))
    })
    request.on('end', () => resolve(text))
    request.on('error', reject)
  })

const messageOf = error => (error instanceof Error ? error.message : String(error))

const page = async () => {
  const html = await readFile(new URL('./index.html', import.meta.url), 'utf8')
  const nonce = randomBytes(16).toString('base64')
  return {
    html: html.replaceAll('__NONCE__', nonce).replace('__TOKEN__', token),
    csp: `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  }
}

const server = createServer(async (request, response) => {
  try {
    if (!HOSTS.includes(request.headers.host ?? '')) return send(response, 403, { error: 'hôte refusé' })
    const { pathname } = new URL(request.url ?? '/', URL_ROOT)

    if (request.method === 'GET' && pathname === '/api/health') return send(response, 200, { app: 'pr-board' })
    if (request.method === 'GET' && pathname === '/') {
      const { html, csp } = await page()
      return send(response, 200, html, 'text/html; charset=utf-8', { 'Content-Security-Policy': csp })
    }
    if (!pathname.startsWith('/api/')) return send(response, 404, { error: 'introuvable' })
    if (!hasToken(request)) return send(response, 403, { error: 'jeton refusé' })

    if (request.method === 'GET' && pathname === '/api/prs') {
      try {
        const { login, prs } = await fetchOpenPrs(run)
        listed = new Set(prs.map(pr => pr.id))
        return send(response, 200, { login, prs, fetchedAt: new Date().toISOString() })
      } catch (error) {
        return send(response, 502, { error: messageOf(error) })
      }
    }
    if (request.method === 'POST' && pathname === '/api/action') {
      let asked
      try {
        asked = JSON.parse(await bodyOf(request))
      } catch {
        return send(response, 400, { error: 'requête illisible' })
      }
      const { id, action } = asked ?? {}
      if (!ACTIONS.includes(action) || typeof id !== 'string' || !listed.has(id)) return send(response, 400, { error: 'action refusée : PR ou action inconnue' })
      try {
        await runAction(run, action, id)
        if (action === 'close') listed.delete(id)
        return send(response, 200, { ok: true })
      } catch (error) {
        return send(response, 502, { error: messageOf(error) })
      }
    }
    return send(response, 404, { error: 'introuvable' })
  } catch (error) {
    return send(response, 500, { error: messageOf(error) })
  }
})

server.on('error', async error => {
  if (error.code !== 'EADDRINUSE') {
    console.error(`pr-board dashboard: ${error.message}`)
    process.exit(1)
  }
  // The port is taken: by a dashboard already running, which is then the one to use, or by something else.
  const isOurs = await fetch(`${URL_ROOT}api/health`)
    .then(answer => answer.json())
    .then(body => body?.app === 'pr-board')
    .catch(() => false)
  if (!isOurs) {
    console.error(`pr-board dashboard: le port ${PORT} est pris par un autre programme (PR_BOARD_PORT pour en changer)`)
    process.exit(1)
  }
  console.log(`pr-board dashboard: ${URL_ROOT} (déjà lancé)`)
  if (shouldOpen) openBrowser()
})

server.listen(PORT, HOST, () => {
  console.log(`pr-board dashboard: ${URL_ROOT}`)
  if (shouldOpen) openBrowser()
})
