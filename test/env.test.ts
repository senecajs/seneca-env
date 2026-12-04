
import Path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { describe, test, mock } from 'node:test'
import assert from 'node:assert/strict'

import Env from '../src/env'

const Seneca = require('seneca')
const SenecaMsgTest = require('seneca-msg-test')
const BasicMessages = require('./basic.messages').default

// npm test runs this file compiled, from dist-test/test. The fixture files
// stay in test/.
const TEST_DIR = Path.join(__dirname, '..', '..', 'test')


function make() {
  return Seneca({ legacy: false }).test()
}


describe('env', () => {

  test('happy', async () => {
    const seneca = Seneca({ legacy: false }).test().use(Env)
    await seneca.ready()
    assert.deepEqual(seneca.context.SenecaEnv, { var: {} })
    assert.equal(seneca.root.context.SenecaEnv, seneca.context.SenecaEnv)
    assert.equal(typeof seneca.export('env/injectVars'), 'function')
    assert.partialDeepStrictEqual(seneca.options().plugin.env, { var: {}, file: [], debug: false })
    assert.equal(seneca.options().plugin.env.file.length, 0)
    await seneca.close()
  })

  test('messages', async () => {
    const seneca = Seneca({ legacy: false }).test().use(Env)
    await (SenecaMsgTest(seneca, BasicMessages)())
    await seneca.close()
  })

  test('vars from files, process.env and defaults', async () => {
    process.env.SENECA_ENV_TEST_NAME = 'alice'
    process.env.SENECA_ENV_TEST_PORT = '8080'
    process.env.SENECA_ENV_TEST_UNDECLARED = 'ignored'
    try {
      const seneca = make().use(Env, {
        file: [
          TEST_DIR + '/base.js',
          TEST_DIR + '/local.json;?',
          TEST_DIR + '/missing.js;?',
        ],
        var: ({ Numeric, Json }: any) => ({
          FOO: String,
          BAR: String,
          SENECA_ENV_TEST_NAME: String,
          SENECA_ENV_TEST_PORT: Numeric(3000),
          SENECA_ENV_TEST_COLOR: 'red',
          SENECA_ENV_TEST_JSON: Json({ q: 1 }),
        }),
      })
      await seneca.ready()
      assert.deepEqual(seneca.context.SenecaEnv.var, {
        FOO: 'base',
        BAR: 'green',
        SENECA_ENV_TEST_NAME: 'alice',
        SENECA_ENV_TEST_PORT: 8080,
        SENECA_ENV_TEST_COLOR: 'red',
        SENECA_ENV_TEST_JSON: { q: 1 },
      })
      await seneca.close()
    }
    finally {
      delete process.env.SENECA_ENV_TEST_NAME
      delete process.env.SENECA_ENV_TEST_PORT
      delete process.env.SENECA_ENV_TEST_UNDECLARED
    }
  })

  test('precedence: file, preset, process.env, hook', async () => {
    process.env.BAR = 'env'
    try {
      function hook(this: any) {
        this.add('sys:env,hook:vars', function(this: any, msg: any, reply: any) {
          this.prior(msg, (err: any, prev: any) =>
            reply(err, { ...(prev || {}), BAR: 'hook', ZED: 'hook-only' }))
        })
      }
      const seneca = make().use(hook).use(Env, {
        file: [TEST_DIR + '/base.js', TEST_DIR + '/local.json'],
        process: { env: { FOO: 'preset', BAR: 'preset' } },
        var: { FOO: String, BAR: String },
      })
      await seneca.ready()
      assert.deepEqual(seneca.context.SenecaEnv.var, {
        FOO: 'preset',
        BAR: 'hook',
        ZED: 'hook-only',
      })
      await seneca.close()
    }
    finally {
      delete process.env.BAR
    }
  })

  test('hook chain', async () => {
    function one(this: any) {
      this.add('sys:env,hook:vars', function(this: any, msg: any, reply: any) {
        this.prior(msg, (err: any, prev: any) => reply(err, { ...(prev || {}), one: 11 }))
      })
    }
    function two(this: any) {
      this.message('sys:env,hook:vars', async function(this: any, msg: any) {
        const prev = await this.prior(msg)
        return { ...(prev || {}), two: 22 }
      })
    }
    function late(this: any) {
      this.add('sys:env,hook:vars', function(this: any, msg: any, reply: any) {
        reply(null, { late: true })
      })
    }
    const seneca = make().use(one).use(two).use(Env, { var: { H: 'h' } }).use(late)
    await seneca.ready()
    assert.deepEqual(seneca.context.SenecaEnv.var, { H: 'h', one: 11, two: 22 })
    assert.equal(seneca.export('env/injectVars')('$one'), 11)
    await seneca.close()
  })

  test('hidden vars are kept but not printed', async () => {
    const log = mock.method(console, 'log', () => { })
    const dir = mock.method(console, 'dir', () => { })
    try {
      const seneca = make().use(Env, {
        debug: true,
        process: { env: { SENECA_ENV_TEST_SECRET: 's3cr3t', SENECA_ENV_TEST_PUBLIC: 'open' } },
        var: { $SENECA_ENV_TEST_SECRET: String, SENECA_ENV_TEST_PUBLIC: String },
      })
      await seneca.ready()
      assert.deepEqual(seneca.context.SenecaEnv.var, {
        SENECA_ENV_TEST_SECRET: 's3cr3t',
        SENECA_ENV_TEST_PUBLIC: 'open',
      })
      assert.ok(dir.mock.calls.some((call: any) =>
        2 === call.arguments.length &&
        isDeepStrictEqual(call.arguments[0], { var: { SENECA_ENV_TEST_PUBLIC: 'open' } }) &&
        null != call.arguments[1]))
      await seneca.close()
    }
    finally {
      log.mock.restore()
      dir.mock.restore()
    }
  })

  test('injectVars', async () => {
    const seneca = make().use(Env, {
      process: {
        env: {
          SENECA_ENV_TEST_A: 'x',
          SENECA_ENV_TEST_N: '33.3',
          SENECA_ENV_TEST_J: JSON.stringify({ q: ['$SENECA_ENV_TEST_A', { value$: '$SENECA_ENV_TEST_A' }] }),
        }
      },
      var: ({ Numeric, Json }: any) => ({
        SENECA_ENV_TEST_A: String,
        SENECA_ENV_TEST_N: Numeric(1),
        SENECA_ENV_TEST_J: Json(),
      }),
    })
    await seneca.ready()
    const injectVars = seneca.export('env/injectVars')

    const src = {
      a: '$SENECA_ENV_TEST_A',
      b: { value$: '$SENECA_ENV_TEST_A' },
      c: { d: 1, e: [2, '$SENECA_ENV_TEST_N'] },
      f: '$SENECA_ENV_TEST_J',
      g: 'plain $ text',
      h: null,
    }
    const out = injectVars(src)
    assert.equal(out, src)
    assert.deepEqual(out, {
      a: 'x',
      b: '$SENECA_ENV_TEST_A',
      c: { d: 1, e: [2, 33] },
      f: { q: ['x', '$SENECA_ENV_TEST_A'] },
      g: 'plain $ text',
      h: null,
    })
    assert.equal(injectVars('$SENECA_ENV_TEST_N'), 33)
    assert.equal(injectVars(7), 7)
    assert.equal(injectVars(null), null)
    assert.throws(() => injectVars({ z: '$SENECA_ENV_TEST_MISSING' }),
      { message: /@seneca\/env: Environment variable \$SENECA_ENV_TEST_MISSING not loaded\./ })
    await seneca.close()
  })

  test('available to later plugins and actions', async () => {
    const seneca = make().use(Env, {
      process: { env: { SENECA_ENV_TEST_UNIT: '2.5' } },
      var: ({ Numeric }: any) => ({ SENECA_ENV_TEST_UNIT: Numeric(1.5) }),
    })
    seneca.use(function shop(this: any, options: any) {
      // Plugin delegates have their own context, so use the root context here.
      const env = this.root.context.SenecaEnv.var
      options = this.export('env/injectVars')(options)
      this.add('role:shop,cmd:price', function(this: any, msg: any, reply: any) {
        reply({
          total: msg.quantity * options.unit,
          same: this.context.SenecaEnv.var.SENECA_ENV_TEST_UNIT === env.SENECA_ENV_TEST_UNIT,
        })
      })
    }, { unit: '$SENECA_ENV_TEST_UNIT' })
    await seneca.ready()
    assert.deepEqual(await seneca.post('role:shop,cmd:price,quantity:4'), { total: 10, same: true })
    await seneca.close()
  })

  test('plugin options from seneca options', async () => {
    const seneca = Seneca({
      legacy: false,
      plugin: { env: { var: { SENECA_ENV_TEST_X: 'from-options' } } },
    }).test().use(Env)
    await seneca.ready()
    assert.deepEqual(seneca.context.SenecaEnv.var, { SENECA_ENV_TEST_X: 'from-options' })
    await seneca.close()
  })

})


describe('env validation', () => {

  // A failing plugin definition is a fatal error in Seneca, which closes the
  // instance, so the definition function is called directly on a stub here.
  // The stub provides Seneca's validator, as an instance does.
  function define(options: any) {
    const stub: any = {
      root: { context: {} }, context: {}, prepare() { }, valid: Seneca.valid,
    }
    Env.call(stub, { debug: false, ...options })
    return stub.context.SenecaEnv.var
  }

  test('typed values', () => {
    assert.deepEqual(define({
      process: {
        env: {
          SENECA_ENV_TEST_HEX: 'ff',
          SENECA_ENV_TEST_FLOAT: '2.5',
          SENECA_ENV_TEST_INT: '12.9',
          SENECA_ENV_TEST_LIST: '[1,"a"]',
          SENECA_ENV_TEST_FLAG: 'true',
        }
      },
      var: ({ Numeric, Json }: any) => ({
        SENECA_ENV_TEST_HEX: Numeric(0, 16),
        SENECA_ENV_TEST_FLOAT: Numeric(1.5),
        SENECA_ENV_TEST_INT: Numeric(1),
        SENECA_ENV_TEST_LIST: Json([]),
        SENECA_ENV_TEST_FLAG: Json(false),
        SENECA_ENV_TEST_DEFAULT: Numeric(7),
        SENECA_ENV_TEST_OPTIONAL: Numeric('int'),
      }),
    }), {
      SENECA_ENV_TEST_HEX: 255,
      SENECA_ENV_TEST_FLOAT: 2.5,
      SENECA_ENV_TEST_INT: 12,
      SENECA_ENV_TEST_LIST: [1, 'a'],
      SENECA_ENV_TEST_FLAG: true,
      SENECA_ENV_TEST_DEFAULT: 7,
      // SENECA_ENV_TEST_OPTIONAL has no value and no default, so it is omitted.
    })
  })

  test('errors', () => {
    assert.throws(() => define({ var: { SENECA_ENV_TEST_S: String } }),
      { message: /Validation failed for property "SENECA_ENV_TEST_S" because the property is missing/ })

    assert.throws(() => define({
      process: { env: { SENECA_ENV_TEST_N: 'abc' } },
      var: ({ Numeric }: any) => ({ SENECA_ENV_TEST_N: Numeric(1) }),
    }), { message: /Value "abc" for property "SENECA_ENV_TEST_N" is not numeric \(base 10\)\./ })

    assert.throws(() => define({
      var: ({ Numeric }: any) => ({ SENECA_ENV_TEST_N: Numeric('int').Required() }),
    }), { message: /Value "undefined" for property "SENECA_ENV_TEST_N" is not defined; should be numeric \(base 10\)\./ })

    assert.throws(() => define({
      process: { env: { SENECA_ENV_TEST_J: '{bad' } },
      var: ({ Json }: any) => ({ SENECA_ENV_TEST_J: Json() }),
    }), { message: /Value "\{bad" for property "SENECA_ENV_TEST_J" is not valid JSON/ })

    assert.throws(() => define({
      process: { env: { SENECA_ENV_TEST_P: '8080' } },
      var: { SENECA_ENV_TEST_P: 3000 },
    }), { message: /because the string is not of type number/ })

    // Builder nodes of the gubu package are refused: shape does not read them.
    const node = { $: { gubu$: Symbol('gubu$'), v$: '9.0.0' }, t: 'number' }
    assert.throws(() => define({ var: { SENECA_ENV_TEST_F: node } }),
      { message: /^@seneca\/env: the var option is built with Gubu builders \(at SENECA_ENV_TEST_F\)/ })

    // An empty var shape accepts anything; a declared shape rejects unknown names.
    assert.deepEqual(define({ file: TEST_DIR + '/base.js', var: {} }), { FOO: 'base' })
    assert.throws(() => define({ file: TEST_DIR + '/base.js', var: { BAR: 'x' } }),
      { message: /because the property "FOO" is not allowed/ })

    assert.throws(() => define({ file: TEST_DIR + '/missing.js', var: {} }),
      { message: /Cannot find module/ })

    // An optional file that does not exist is ignored, but an optional file
    // that exists and requires a missing module is a real failure.
    assert.deepEqual(define({ file: TEST_DIR + '/missing.js;?', var: {} }), {})
    assert.throws(() => define({ file: TEST_DIR + '/broken.js;?', var: {} }),
      { message: /Cannot find module 'seneca-env-test-missing-module'/ })
  })

})
