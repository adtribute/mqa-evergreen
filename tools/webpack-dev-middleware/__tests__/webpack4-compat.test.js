/** @jest-environment node */
const fs = require('fs')
const http = require('http')
const os = require('os')
const path = require('path')

jest.mock('node:buffer', () => require('buffer'), { virtual: true })
jest.mock('node:crypto', () => require('crypto'), { virtual: true })
jest.mock('node:events', () => require('events'), { virtual: true })
jest.mock('node:fs', () => require('fs'), { virtual: true })
jest.mock('node:http', () => require('http'), { virtual: true })
jest.mock('node:net', () => require('net'), { virtual: true })
jest.mock('node:path', () => require('path'), { virtual: true })
jest.mock('node:querystring', () => require('querystring'), { virtual: true })
jest.mock('node:stream', () => require('stream'), { virtual: true })
jest.mock('node:url', () => require('url'), { virtual: true })

const webpack = require('webpack')
const webpackDevMiddleware = require('webpack-dev-middleware')

function requestPath(middleware, urlPath) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      middleware(req, res, () => {
        res.statusCode = 404
        res.end('Not Found')
      })
    })

    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      const req = http.get({ host: '127.0.0.1', port, path: urlPath }, res => {
        const chunks = []
        res.on('data', chunk => chunks.push(chunk))
        res.on('end', () => {
          server.close(() => {
            resolve({
              statusCode: res.statusCode,
              body: Buffer.concat(chunks).toString('utf8')
            })
          })
        })
      })
      req.on('error', err => {
        server.close(() => reject(err))
      })
    })
  })
}

describe('webpack-dev-middleware v7 compatibility with Webpack 4', () => {
  const tempDirs = []
  const middlewares = []

  afterEach(async () => {
    await Promise.all(
      middlewares.splice(0).map(
        middleware =>
          new Promise(resolve => {
            middleware.close(() => resolve())
          })
      )
    )
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  function createFixture(publicPath) {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wdm-wp4-test-'))
    tempDirs.push(rootDir)
    const srcDir = path.join(rootDir, 'src')
    const outDir = path.join(rootDir, 'dist')
    fs.mkdirSync(srcDir, { recursive: true })
    fs.mkdirSync(outDir, { recursive: true })
    fs.writeFileSync(path.join(srcDir, 'index.js'), 'module.exports = "wdm-ok"\n')
    fs.writeFileSync(path.join(rootDir, 'secret.txt'), 'TOP_SECRET_VALUE\n')

    const compiler = webpack({
      mode: 'development',
      entry: path.join(srcDir, 'index.js'),
      output: {
        path: outDir,
        filename: 'main.js',
        ...(publicPath !== undefined ? { publicPath } : {})
      }
    })

    return { rootDir, outDir, compiler }
  }

  test('serves assets and blocks path traversal for non-slash-terminated publicPath with Storybook options', async () => {
    const { compiler, outDir } = createFixture('/assets')
    const middleware = webpackDevMiddleware(compiler, {
      publicPath: '/assets',
      writeToDisk: true,
      logLevel: 'error',
      watchOptions: {}
    })
    middlewares.push(middleware)

    const stats = await new Promise(resolve => middleware.waitUntilValid(resolve))
    expect(stats.hasErrors()).toBe(false)
    expect(fs.existsSync(path.join(outDir, 'main.js'))).toBe(true)

    const okRes = await requestPath(middleware, '/assets/main.js')
    expect(okRes.statusCode).toBe(200)
    expect(okRes.body).toContain('wdm-ok')

    const traversalRes = await requestPath(middleware, '/assets../secret.txt')
    expect(traversalRes.statusCode).toBe(403)
    expect(traversalRes.body).not.toContain('TOP_SECRET_VALUE')
  })

  test('supports undefined publicPath (Storybook manager default) and serves /main.js', async () => {
    const { compiler, outDir } = createFixture(undefined)
    const middleware = webpackDevMiddleware(compiler, {
      publicPath: undefined,
      writeToDisk: true,
      watchOptions: {}
    })
    middlewares.push(middleware)

    const stats = await new Promise(resolve => middleware.waitUntilValid(resolve))
    expect(stats.hasErrors()).toBe(false)
    expect(fs.existsSync(path.join(outDir, 'main.js'))).toBe(true)

    const okRes = await requestPath(middleware, '/main.js')
    expect(okRes.statusCode).toBe(200)
    expect(okRes.body).toContain('wdm-ok')
  })
})
