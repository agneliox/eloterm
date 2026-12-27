// Updating a .deb install (RFC 0002, RFC 0010): the system's package manager owns the files, so Eloterm does not
// replace them itself. When the person chooses Download, it fetches the new .deb from the project's GitHub release,
// checks it against the sha256 digest GitHub publishes for that file, and keeps it in the Downloads folder. When they
// choose Install, the system asks for their password (pkexec) and apt installs the file. Nothing runs without a click.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const REPO = 'agneliox/eloterm'
const API = `https://api.github.com/repos/${REPO}`
const DOWNLOADS = `https://github.com/${REPO}/releases/download/`
const ARCH = { x64: 'amd64', arm64: 'arm64' }

// The file name the release workflow gives the .deb for this computer, or null when there is none.
function debName(version, arch) {
  return ARCH[arch] ? `eloterm-${version}-${ARCH[arch]}.deb` : null
}

// A copy installed from the .deb is listed in dpkg's database under the package name.
function isDebInstall(exists = fs.existsSync) {
  return exists('/usr/bin/dpkg') && exists('/usr/bin/pkexec') && exists('/var/lib/dpkg/info/eloterm.list')
}

// The release's .deb for this computer, with the checksum GitHub computed when it was uploaded.
async function findAsset({ version, arch, fetch }) {
  const name = debName(version, arch)
  if (!name) throw new Error('There is no .deb for this kind of processor. Open the release to see what there is.')
  const response = await fetch(`${API}/releases/tags/v${version}`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'Eloterm-updater' } })
  if (!response.ok) throw new Error('Could not read the release on GitHub.')
  const release = await response.json()
  const asset = (release.assets ?? []).find((a) => a.name === name)
  if (!asset) throw new Error(`The release has no ${name}.`)
  const digest = /^sha256:([0-9a-f]{64})$/.exec(asset.digest ?? '')
  if (!digest) throw new Error('GitHub gives no checksum for this file, so Eloterm does not install it. Open the release to download it yourself.')
  if (!String(asset.browser_download_url).startsWith(DOWNLOADS)) throw new Error('The download address is not on the project\'s releases.')
  return { name, url: asset.browser_download_url, size: asset.size, sha256: digest[1] }
}

// Downloads to a .part file, hashing as it goes; only a file that matches the checksum keeps its real name.
async function download({ asset, folder, fetch, onProgress = () => {} }) {
  fs.mkdirSync(folder, { recursive: true })
  const file = path.join(folder, asset.name)
  const part = `${file}.part`
  const response = await fetch(asset.url, { headers: { 'user-agent': 'Eloterm-updater' } })
  if (!response.ok || !response.body) throw new Error(`The download failed (${response.status}).`)
  const hash = crypto.createHash('sha256')
  const out = fs.createWriteStream(part)
  let received = 0
  let shown = -1
  try {
    for await (const chunk of response.body) {
      hash.update(chunk)
      received += chunk.length
      if (!out.write(chunk)) await new Promise((resolve) => out.once('drain', resolve))
      const percent = asset.size ? Math.floor((received / asset.size) * 100) : 0
      if (percent !== shown) onProgress((shown = percent))
    }
    await new Promise((resolve, reject) => out.end((error) => (error ? reject(error) : resolve())))
  } catch (error) {
    out.destroy()
    fs.rmSync(part, { force: true })
    throw error
  }
  if (hash.digest('hex') !== asset.sha256) {
    fs.rmSync(part, { force: true })
    throw new Error('The downloaded file does not match its checksum on GitHub, so it was deleted.')
  }
  fs.renameSync(part, file)
  return file
}

// apt installs a local file and anything it needs; pkexec shows the system's own password prompt.
function installCommand(file, exists = fs.existsSync) {
  if (exists('/usr/bin/apt-get')) return { program: '/usr/bin/pkexec', args: ['/usr/bin/apt-get', 'install', '-y', file] }
  return { program: '/usr/bin/pkexec', args: ['/usr/bin/dpkg', '-i', file] }
}

function install({ file, spawn, exists }) {
  const { program, args } = installCommand(file, exists)
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { stdio: ['ignore', 'ignore', 'pipe'] })
    let errors = ''
    child.stderr?.on('data', (data) => { errors = (errors + data).slice(-4000) })
    child.on('error', () => reject(new Error('Could not ask for your password: pkexec did not start.')))
    child.on('close', (code) => {
      if (code === 0) return resolve()
      // pkexec: 126 when the prompt is closed, 127 when the password is refused
      if (code === 126 || code === 127) return reject(new Error('The password prompt was closed or refused, so nothing was installed.'))
      const last = errors.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('N:')).pop()
      reject(new Error(`Installing stopped (code ${code})${last ? `: ${last}` : '.'}`))
    })
  })
}

module.exports = { debName, isDebInstall, findAsset, download, installCommand, install }
