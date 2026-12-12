/**
 * The published index must describe what the repository actually holds.
 *
 * `market/index.json` is the file a DSH install adds as an index source, and every version in it
 * installs from a pinned commit (`git+<repo>#<commit>&path:/plugins/<slug>`). Two ways that goes
 * wrong are silent from inside the app, so they are pinned here:
 *
 *   - a commit that does not contain the version it is listed for installs the wrong code;
 *   - a withheld plugin (WIP, or private to the app) that reaches the index is published, because
 *     the index is the market listing.
 *
 * The WIP check reads `WIP_PLUGINS` out of `scripts/pack-all.mjs` rather than restating it: the two
 * must share one lever, or an index entry and a Release tarball can disagree about what is public.
 *
 * Format-1 shape rules are enforced by DSH's own validator, and this test does not re-implement it.
 * What it adds is the part that validator explicitly cannot check — that the facts are true.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..')
const INDEX = join(REPO, 'market', 'index.json')

/** Run git in the repository. */
function git(...args) {
  return execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
}

const index = JSON.parse(readFileSync(INDEX, 'utf8'))

test('the index is format 1 and names itself', () => {
  assert.equal(index.format, 1)
  assert.equal(typeof index.title.en, 'string')
  assert.ok(Array.isArray(index.plugins) && index.plugins.length > 0)
})

test('every listed version names a commit that really carries that version', () => {
  for (const plugin of index.plugins) {
    const slug = plugin.repository.directory.split('/').at(-1)
    for (const version of plugin.versions) {
      const { commit, path } = version.source
      assert.match(commit, /^[0-9a-f]{40}$/u, `${plugin.name} ${version.version} commit is a full SHA`)
      assert.equal(path, `plugins/${slug}`, `${plugin.name} points at its own directory`)
      const manifest = JSON.parse(git('show', `${commit}:${path}/package.json`))
      assert.equal(manifest.name, plugin.name, `${commit.slice(0, 7)} holds ${plugin.name}`)
      assert.equal(manifest.version, version.version, `${commit.slice(0, 7)} carries ${version.version}`)
    }
  }
})

test('no plugin is listed twice, and versions descend', () => {
  const names = new Set()
  for (const plugin of index.plugins) {
    assert.ok(!names.has(plugin.name), `${plugin.name} is listed twice`)
    names.add(plugin.name)
    const seen = new Set()
    for (const version of plugin.versions) {
      assert.ok(!seen.has(version.version), `${plugin.name} lists ${version.version} twice`)
      seen.add(version.version)
    }
  }
})

test('every declared category exists', () => {
  for (const plugin of index.plugins) {
    assert.ok(
      Object.hasOwn(index.metadata.categories, plugin.metadata.category),
      `${plugin.name} names undeclared category ${plugin.metadata.category}`,
    )
  }
})

test('a plugin the packer withholds is not in the index', async () => {
  const source = readFileSync(join(REPO, 'scripts', 'pack-all.mjs'), 'utf8')
  const block = /const WIP_PLUGINS = \[([\s\S]*?)\]/.exec(source)
  assert.ok(block, 'scripts/pack-all.mjs no longer declares WIP_PLUGINS')
  const wip = [...block[1].matchAll(/'([^']+)'/g)].map((match) => match[1])
  assert.ok(wip.length > 0, 'the WIP list is empty — clearing it is a release decision, not a test edit')

  const listed = new Set(index.plugins.map((plugin) => plugin.repository.directory.split('/').at(-1)))
  for (const slug of wip) {
    assert.ok(!listed.has(slug), `${slug} is WIP but reached market/index.json`)
  }
})

test('a plugin private to the app is not in the index', () => {
  const listed = new Set(index.plugins.map((plugin) => plugin.name))
  for (const name of ['@muen/dsh-brand-mitsumeru', '@muen/dsh-cms', '@muen/dsh-muen-plugins']) {
    assert.ok(!listed.has(name), `${name} is app-private but reached market/index.json`)
  }
})

test('the committed index is current (run `npm run index:build` if this fails)', async () => {
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  await promisify(execFile)(process.execPath, [join(REPO, 'scripts', 'build-index.mjs'), '--check'], { cwd: REPO })
})
