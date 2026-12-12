/**
 * Build `market/index.json`: the format-1 plugin index a DSH install adds as an index source.
 *
 * Why this file exists rather than a hand-written JSON: the index is a *pinned* document. Every
 * version it lists must name a commit that really contains that plugin at that version, because an
 * install is `git+<repo>#<commit>&path:/plugins/<slug>` — a commit that lies installs the wrong code
 * or nothing. `package.json` and git already know both facts, so the index is derived from them.
 *
 * The rules this pins, all taken from DSH's own validator
 * (`@deepseek-ai/dsh-plugin-market-index`, format 1, which rejects a document at the first violated
 * rule and reports its JSON path):
 *   - `format` must be 1; `title` must carry `en`; a version is exact SemVer;
 *   - `publishTimestamp` is an integer count of Unix seconds;
 *   - a git source is a canonical https repository URL plus a lowercase 40-hex commit and an
 *     optional relative `path` — this monorepo needs the `path`, since each plugin is a subdirectory;
 *   - a plugin's versions are unique and read in descending SemVer order;
 *   - a `category` must be declared in `metadata.categories`.
 *
 * The withholding lever is NOT duplicated here: `WIP_PLUGINS` is read out of `scripts/pack-all.mjs`,
 * the script that also refuses to publish those plugins, so an index entry and a Release tarball
 * cannot disagree about what is public.
 *
 * Usage: `node scripts/build-index.mjs` (writes `market/index.json`), or `--check` to fail when the
 * committed file is stale instead of writing it.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const pluginsDir = join(repoRoot, 'plugins')
const outputPath = join(repoRoot, 'market', 'index.json')
const checkOnly = process.argv.includes('--check')

const REPOSITORY = 'https://github.com/muen-collective/muen-plugins'
const AUTHOR = 'Muen Collective'

/**
 * Plugins that are in the repo but must not appear in the index, each with the reason. Everything
 * else is listed only when it is tracked at HEAD — an untracked directory cannot be installed from
 * a commit, and listing it would produce an install that resolves to nothing.
 */
const NOT_LISTED = new Map([
  ['dsh-brand-mitsumeru', 'the Mitsumeru app\'s own brand identity, vendored through SHIPPED_PLUGINS, not a market listing'],
  ['dsh-multi-lang-ui-frozen', 'a frozen upstream snapshot, gitignored and installed from its own upstream'],
])

/** Index categories, keyed by the id a plugin declares. `en` is required by format 1. */
const CATEGORIES = {
  qol: { en: 'Quality of life', zh: '体验增强' },
  media: { en: 'Media & generation', zh: '媒体与生成' },
  workflow: { en: 'Workflow & assets', zh: '工作流与素材' },
  appearance: { en: 'Appearance & language', zh: '外观与语言' },
  tools: { en: 'Tools & context', zh: '工具与上下文' },
}

/** Which category each listed plugin belongs to. A plugin not named here is a build error. */
const PLUGIN_CATEGORY = {
  'dsh-assets': 'workflow',
  'dsh-brand-swap': 'appearance',
  'dsh-browser-skill': 'tools',
  'dsh-changes-card': 'qol',
  'dsh-codex-fold': 'qol',
  'dsh-composer-race': 'appearance',
  'dsh-context-watchdog': 'tools',
  'dsh-draw': 'tools',
  'dsh-fast-context': 'tools',
  'dsh-generate': 'media',
  'dsh-localize': 'appearance',
  'dsh-studio': 'media',
  'dsh-styling': 'media',
  'dsh-turn-summary': 'qol',
  'dsh-white-label': 'appearance',
}

const SEMVER = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*)?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/u
const COMMIT = /^[0-9a-f]{40}$/u
const PACKAGE_DIR = /^(?:[A-Za-z0-9._@+-]+)(?:\/[A-Za-z0-9._@+-]+)*$/u

/** Run git in the repository and return its stdout, trimmed. */
function git(...args) {
  return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim()
}

/**
 * Read the package manifest a commit holds for one plugin.
 * @returns {object | null} the parsed manifest, or null when that commit has none.
 */
function manifestAt(commit, slug) {
  try {
    // A missing path is an ordinary answer here, so keep git's complaint off stderr.
    const text = execFileSync('git', ['show', `${commit}:plugins/${slug}/package.json`], {
      cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    })
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** True when `commit` is a commit this repository can reach — an index entry is useless otherwise. */
function isCommit(commit) {
  try {
    return git('cat-file', '-t', commit) === 'commit'
  } catch {
    return false
  }
}

/** The `WIP_PLUGINS` array literal, read from the script that owns the withholding rule. */
function wipPlugins() {
  const source = readFileSync(join(repoRoot, 'scripts', 'pack-all.mjs'), 'utf8')
  const block = /const WIP_PLUGINS = \[([\s\S]*?)\]/.exec(source)
  if (block === null) throw new Error('scripts/pack-all.mjs no longer declares WIP_PLUGINS')
  return new Set([...block[1].matchAll(/'([^']+)'/g)].map((match) => match[1]))
}

/** Descending SemVer precedence, the order format 1 requires. Prereleases sort below their release. */
function compareSemver(left, right) {
  const parse = (version) => {
    const [core, prerelease] = version.split('+')[0].split('-')
    const [major, minor, patch] = core.split('.').map(Number)
    return { major, minor, patch, prerelease: prerelease === undefined ? [] : prerelease.split('.') }
  }
  const a = parse(left)
  const b = parse(right)
  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return b[key] - a[key]
  }
  // No prerelease outranks any prerelease.
  if (a.prerelease.length === 0 || b.prerelease.length === 0) {
    return b.prerelease.length - a.prerelease.length
  }
  for (let index = 0; index < Math.max(a.prerelease.length, b.prerelease.length); index += 1) {
    const one = a.prerelease[index]
    const two = b.prerelease[index]
    if (one === undefined) return 1
    if (two === undefined) return -1
    if (one === two) continue
    const oneNumeric = /^\d+$/u.test(one)
    const twoNumeric = /^\d+$/u.test(two)
    if (oneNumeric && twoNumeric) return Number(two) - Number(one)
    if (oneNumeric !== twoNumeric) return oneNumeric ? 1 : -1
    return one < two ? 1 : -1
  }
  return 0
}

/** Flatten a `{ en, zh }`-shaped declaration into the format-1 shape. */
function localized(text) {
  return { en: text.en, ...text.zh === undefined ? {} : { zh: text.zh } }
}

const wip = wipPlugins()
const slugs = readdirSync(pluginsDir)
  .filter((name) => !name.startsWith('.') && statSync(join(pluginsDir, name)).isDirectory())
  .sort()

const plugins = []
const omitted = []

for (const slug of slugs) {
  if (wip.has(slug)) {
    omitted.push([slug, 'work in progress — withheld by WIP_PLUGINS in scripts/pack-all.mjs'])
    continue
  }
  if (NOT_LISTED.has(slug)) {
    omitted.push([slug, NOT_LISTED.get(slug)])
    continue
  }
  const manifest = manifestAt('HEAD', slug)
  if (manifest === null) {
    omitted.push([slug, 'not tracked at HEAD, so no commit contains it to install from'])
    continue
  }
  if (manifest.dsh?.bundle?.patch === undefined) {
    throw new Error(`plugins/${slug} declares no dsh.bundle.patch, so it is not an installable bundle`)
  }
  const category = PLUGIN_CATEGORY[slug]
  if (category === undefined) throw new Error(`plugins/${slug} has no PLUGIN_CATEGORY entry in scripts/build-index.mjs`)
  if (CATEGORIES[category] === undefined) throw new Error(`PLUGIN_CATEGORY names undeclared category ${category}`)

  const packagePath = `plugins/${slug}`
  if (!PACKAGE_DIR.test(packagePath)) throw new Error(`${packagePath} is not a relative POSIX directory`)

  /**
   * Released versions come from this repo's tags, which is what the release workflow publishes
   * tarballs for. A tag is trusted only when the manifest it points at agrees with it — a tag that
   * names a version the code does not carry would install a version the index never mentions.
   */
  const versions = []
  const seen = new Set()
  for (const tag of git('tag', '--list', `${slug}-v*`).split('\n').filter(Boolean)) {
    const version = tag.slice(`${slug}-v`.length)
    if (!SEMVER.test(version)) throw new Error(`tag ${tag} does not name an exact SemVer version`)
    const commit = git('rev-list', '-n1', tag)
    if (!COMMIT.test(commit) || !isCommit(commit)) throw new Error(`tag ${tag} does not resolve to a commit`)
    const tagged = manifestAt(commit, slug)
    if (tagged === null) throw new Error(`tag ${tag} has no plugins/${slug}/package.json`)
    if (tagged.version !== version) {
      throw new Error(`tag ${tag} names ${version} but plugins/${slug}/package.json there is ${tagged.version}`)
    }
    if (seen.has(version)) throw new Error(`plugins/${slug} lists ${version} twice`)
    seen.add(version)
    versions.push({
      version,
      publishTimestamp: Number(git('show', '-s', '--format=%ct', commit)),
      source: { type: 'git', url: REPOSITORY, commit, path: packagePath },
    })
  }

  /**
   * The working version is listed too when no tag carries it, so a plugin is installable the moment
   * it merges. It is pinned to the last commit that touched its directory — the newest commit that
   * is known to contain exactly this version — never to HEAD, which may have moved past the
   * manifest being described.
   */
  if (!seen.has(manifest.version)) {
    if (!SEMVER.test(manifest.version)) {
      throw new Error(`plugins/${slug} carries ${manifest.version}, which is not an exact SemVer version`)
    }
    const commit = git('log', '-1', '--format=%H', '--', packagePath)
    if (!COMMIT.test(commit)) throw new Error(`plugins/${slug} has no commit that touched ${packagePath}`)
    const atCommit = manifestAt(commit, slug)
    if (atCommit === null) throw new Error(`commit ${commit} has no plugins/${slug}/package.json`)
    if (atCommit.version !== manifest.version) {
      throw new Error(
        `${packagePath} is at ${manifest.version} but its last commit ${commit.slice(0, 7)} carries ` +
        `${atCommit.version}; commit the version bump before building the index`,
      )
    }
    seen.add(manifest.version)
    versions.push({
      version: manifest.version,
      publishTimestamp: Number(git('show', '-s', '--format=%ct', commit)),
      source: { type: 'git', url: REPOSITORY, commit, path: packagePath },
    })
  }

  versions.sort((left, right) => compareSemver(left.version, right.version))

  plugins.push({
    name: manifest.name,
    title: localized({ en: manifest.name.replace(/^@[^/]+\//u, '') }),
    description: localized({ en: manifest.description }),
    author: AUTHOR,
    homepage: `${REPOSITORY}/tree/main/${packagePath}`,
    repository: { url: REPOSITORY, directory: packagePath },
    metadata: { category },
    versions,
  })
}

const index = {
  format: 1,
  title: localized({ en: 'Muen Plugins', zh: 'Muen 插件' }),
  description: localized({
    en: 'Plugins Muen builds for DeepSeek Harness: the quality-of-life set, the Generate and Assets surfaces, and the appearance and language plugins. Each version installs from a pinned commit.',
    zh: 'Muen 为 DeepSeek Harness 构建的插件：体验增强套件、Generate 与 Assets 界面，以及外观与语言插件。每个版本都从固定提交安装。',
  }),
  metadata: {
    categories: Object.fromEntries(Object.entries(CATEGORIES).map(([id, title]) => [id, { title: localized(title) }])),
  },
  plugins,
}

const document = `${JSON.stringify(index, null, 2)}\n`

if (checkOnly) {
  let committed = ''
  try {
    committed = readFileSync(outputPath, 'utf8')
  } catch {
    throw new Error('market/index.json does not exist; run `npm run index:build`')
  }
  if (committed !== document) {
    throw new Error('market/index.json is stale; run `npm run index:build` and commit the result')
  }
  console.log(`market/index.json is current (${plugins.length} plugin(s))`)
} else {
  mkdirSync(dirname(outputPath), { recursive: true })
  writeFileSync(outputPath, document)
  console.log(`Wrote market/index.json: ${plugins.length} plugin(s), ${plugins.reduce((sum, p) => sum + p.versions.length, 0)} version(s)`)
}

for (const [slug, reason] of omitted) console.log(`  not listed: ${slug} — ${reason}`)
