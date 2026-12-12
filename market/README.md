# Market catalog entries

Two independent routes make a plugin findable in a DSH install. They do not depend on each other.

## 1. Our own index (`market/index.json`) — one URL, every Muen plugin

`index.json` here is a **format-1 plugin index**: the single JSON file a person adds under
**Plugins → Discover → Index sources**, or that a Mitsumeru build can ship as a default source. It
lists every plugin in this repo with its versions, so nothing has to be registered anywhere for our
own plugins to appear under one source the founder controls.

Add it with this exact URL:

```
https://raw.githubusercontent.com/muen-collective/muen-plugins/main/market/index.json
```

Point it at the **raw file**, never at `https://github.com/muen-collective/muen-plugins` or a
`.../blob/...` page. An index source is fetched as JSON with redirects refused, so a web page arrives
as HTML and fails validation with `$.format must be 1` — which is what the market's error says when
the URL is a page rather than the file.

### It is generated, never hand-edited

```sh
npm run index:build   # rewrite market/index.json from git + each plugin's package.json
npm run index:check   # fail if the committed file is stale (what CI runs)
```

`scripts/build-index.mjs` derives every version from the repository, because each entry installs from
a **pinned commit** (`git+https://github.com/muen-collective/muen-plugins.git#<sha>&path:/plugins/<slug>`).
A commit that does not contain the version it is listed for installs the wrong code, and nothing in the
app would say so. So a version is listed only when

- it is a tag `<slug>-v<version>` whose commit's `package.json` really carries `<version>`, or
- it is the version in the working tree, pinned to the last commit that touched that plugin's
  directory — and that commit's manifest must agree, or the build stops and asks for the bump to be
  committed first.

`tests/market-index.test.mjs` re-checks those facts against git, and pins two things the format
validator cannot know:

- **withheld plugins stay out.** The WIP list is read from `WIP_PLUGINS` in `scripts/pack-all.mjs`,
  the same lever that refuses to publish their Release tarballs. One list, so an index entry and a
  tarball cannot disagree about what is public.
- **app-private plugins stay out.** `@muen/dsh-brand-mitsumeru`, `@muen/dsh-cms` and
  `@muen/dsh-muen-plugins` belong to an install, not the market.

A plugin is also left out when it is not tracked at HEAD, because no commit contains it to install
from; `dsh-llm-zoowork` is in that state today.

### Publishing a new version

Bump the plugin's `package.json`, commit it, then tag `<slug>-v<version>` and push the tag. The
release workflow packages the tarball; `npm run index:build` adds the version to the index. The
index is served from `main`, so the new version is visible as soon as both land.

## 2. The community catalog (`awesome-dsh-plugin.com/plugins.json`)

`dshmarket` shows that catalog, **generated** from `github.com/awesome-dsh-plugin/awesome-dsh-plugin`'s
`data/plugins/*.yml`. Registering a plugin there is a PR adding ONE file per plugin — the three
`.yml` files in this directory are ready to copy, named exactly as that repo expects.

The Release tarballs work **without** this step: paste a tarball URL into Settings → Plugins → Add
plugin (or `dsh plugin --profile <p> add <url>`). A catalog entry is what makes a plugin findable in
the community market rather than installed by URL.

Checklist for that PR (from the repo README):

- the repo is public with the `dsh-plugin` topic, and is old enough with enough commits for their CI;
- keep the Release tarballs up to date — the market prefers a published Release tarball over
  build-from-source;
- update an entry by editing only our own `data/plugins/*.yml` and regenerating their README.
