// Open VSX, the open registry of VS Code extensions (RFC 0011). Never the Visual Studio Marketplace, whose terms allow
// its extensions only in Microsoft's products. Each call is made because the person searched or chose to install; the
// address is shown in Extensions (RFC 0010). Downloads are checked against the SHA-256 the registry publishes.
const crypto = require('node:crypto')
const { compatibility, isMicrosoftOnly } = require('./manifest.cjs')

const DEFAULT_REGISTRY = 'https://open-vsx.org'
const MAX_DOWNLOAD = 200 * 1024 * 1024

class OpenVsx {
  constructor({ registry = DEFAULT_REGISTRY, fetchImpl = globalThis.fetch } = {}) {
    this.registry = String(registry || DEFAULT_REGISTRY).replace(/\/$/, '')
    this.fetch = fetchImpl
  }

  async get(url, as = 'json') {
    let response
    try {
      response = await this.fetch(url, { headers: { accept: as === 'json' ? 'application/json' : '*/*' } })
    } catch {
      throw new Error(`Could not reach ${new URL(url).host}.`)
    }
    if (!response.ok) throw Object.assign(new Error(`${new URL(url).host} answered ${response.status}.`), { status: response.status })
    if (as === 'json') return response.json()
    if (as === 'text') return response.text()
    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.length > MAX_DOWNLOAD) throw new Error('The extension package is too large.')
    return bytes
  }

  // Search results, without the ones only Microsoft's VS Code may use.
  async search(query, { size = 20 } = {}) {
    const params = new URLSearchParams({ query: String(query || ''), size: String(size), sortBy: 'relevance' })
    const data = await this.get(`${this.registry}/api/-/search?${params}`)
    return (data.extensions || [])
      .map((e) => ({
        id: `${e.namespace}.${e.name}`.toLowerCase(),
        namespace: e.namespace,
        name: e.name,
        displayName: e.displayName || e.name,
        description: e.description || '',
        version: e.version,
        verified: Boolean(e.verified),
        downloads: e.downloadCount ?? null,
        icon: e.files?.icon ?? null,
      }))
      .filter((e) => !isMicrosoftOnly(e.id))
  }

  // An extension's page: publisher, verification, and its compatibility from the package.json it would install.
  async details(id) {
    const [namespace, ...rest] = String(id).split('.')
    const name = rest.join('.')
    if (!namespace || !name) throw new Error('An extension id looks like publisher.name.')
    const info = await this.get(`${this.registry}/api/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`)
    const manifest = info.files?.manifest ? await this.get(info.files.manifest).catch(() => null) : null
    return {
      id: `${info.namespace}.${info.name}`.toLowerCase(),
      displayName: info.displayName || info.name,
      description: info.description || '',
      version: info.version,
      publisher: info.publishedBy?.loginName || info.namespace,
      verified: Boolean(info.verified),
      license: info.license || null,
      homepage: info.homepage || info.repository || null,
      compat: manifest ? compatibility(manifest) : null,
      download: info.files?.download,
      sha256: info.files?.sha256 || null,
      signature: info.files?.signature || null,
    }
  }

  // The package, after checking its SHA-256 against the registry's.
  async download(details) {
    if (isMicrosoftOnly(details.id)) throw new Error('That extension is licensed for Microsoft\'s VS Code only.')
    if (!details.download) throw new Error('Open VSX has no package for that extension.')
    const bytes = await this.get(details.download, 'bytes')
    const digest = crypto.createHash('sha256').update(bytes).digest('hex')
    if (details.sha256) {
      const published = (await this.get(details.sha256, 'text')).trim().split(/\s+/)[0].toLowerCase()
      if (published !== digest) throw new Error('The downloaded package does not match the one Open VSX published. Nothing was installed.')
    }
    return { bytes, sha256: digest, checked: Boolean(details.sha256) }
  }
}

module.exports = { OpenVsx, DEFAULT_REGISTRY }
