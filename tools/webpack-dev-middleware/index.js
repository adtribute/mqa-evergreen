const fs = require('fs')
const path = require('path')
const memfs = require('memfs')
const wdm = require('webpack-dev-middleware-v7')

const LEGACY_OPTION_KEYS = new Set([
  'logLevel',
  'watchOptions',
  'writeToDisk',
  'logger',
  'lazy',
  'filename',
  'reporter',
  'fs',
  'noInfo',
  'quiet'
])

function createDiskOutputFileSystem() {
  return {
    mkdirp: (dir, cb) => fs.mkdir(dir, { recursive: true }, cb),
    mkdir: fs.mkdir.bind(fs),
    rmdir: fs.rmdir.bind(fs),
    unlink: fs.unlink.bind(fs),
    writeFile: fs.writeFile.bind(fs),
    join: path.join.bind(path),
    statSync: fs.statSync.bind(fs),
    readFileSync: fs.readFileSync.bind(fs),
    createReadStream: fs.createReadStream.bind(fs)
  }
}

function augmentOutputFileSystem(outputFs) {
  if (typeof outputFs.mkdirp !== 'function' && typeof outputFs.mkdir === 'function') {
    outputFs.mkdirp = (dir, cb) => outputFs.mkdir(dir, { recursive: true }, cb)
  }
  if (typeof outputFs.join !== 'function') {
    outputFs.join = path.join.bind(path)
  }
  return outputFs
}

function createMemoryOutputFileSystem() {
  const memFs = memfs.createFsFromVolume(new memfs.Volume())
  return augmentOutputFileSystem(memFs)
}

function attachWebpack4WriteToDiskFilter(compiler, filter) {
  const compilers = compiler.compilers || [compiler]
  for (const childCompiler of compilers) {
    if (childCompiler.hasWebpackDevMiddlewareWriteToDiskFilter) {
      continue
    }
    childCompiler.hooks.assetEmitted.tapAsync('DevMiddleware', (file, contentOrInfo, callback) => {
      const isWebpack5Info = contentOrInfo && typeof contentOrInfo === 'object' && !Buffer.isBuffer(contentOrInfo)
      const targetPath = isWebpack5Info ? contentOrInfo.targetPath : path.join(childCompiler.outputPath, file)
      const content = isWebpack5Info ? contentOrInfo.content : contentOrInfo

      if (!filter(targetPath)) {
        return callback()
      }

      return fs.mkdir(path.dirname(targetPath), { recursive: true }, mkdirError => {
        if (mkdirError) {
          return callback(mkdirError)
        }
        return fs.writeFile(targetPath, content, callback)
      })
    })
    childCompiler.hasWebpackDevMiddlewareWriteToDiskFilter = true
  }
}

function propagateWatchOptions(compiler, watchOptions) {
  if (!watchOptions || typeof watchOptions !== 'object' || Object.keys(watchOptions).length === 0) {
    return
  }
  const compilers = compiler.compilers || [compiler]
  for (const childCompiler of compilers) {
    if (!childCompiler.options.watchOptions) {
      childCompiler.options.watchOptions = watchOptions
    }
  }
}

const compatible = (compiler, options = {}) => {
  const { logLevel, watchOptions, writeToDisk } = options
  const normalizedOptions = {}

  for (const [key, value] of Object.entries(options)) {
    if (!LEGACY_OPTION_KEYS.has(key) && value !== undefined) {
      normalizedOptions[key] = value
    }
  }

  propagateWatchOptions(compiler, watchOptions)

  if (logLevel === 'error' && normalizedOptions.stats === undefined) {
    normalizedOptions.stats = { all: false, errors: true }
  }

  if (typeof writeToDisk === 'function') {
    attachWebpack4WriteToDiskFilter(compiler, writeToDisk)
  }

  if (normalizedOptions.outputFileSystem) {
    normalizedOptions.outputFileSystem = augmentOutputFileSystem(normalizedOptions.outputFileSystem)
  } else {
    normalizedOptions.outputFileSystem =
      writeToDisk === true ? createDiskOutputFileSystem() : createMemoryOutputFileSystem()
  }

  return wdm(compiler, normalizedOptions)
}

Object.assign(compatible, wdm)

module.exports = compatible
