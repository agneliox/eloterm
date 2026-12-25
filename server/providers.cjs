// Sign-in providers the Orbit account service brokers (RFC 0005). The service holds each provider's client ID and
// secret (from the environment) and only learns who the person is: a stable subject, a name and an email. Tokens to use
// a provider's own API (for example GitHub pull requests, RFC 0007) are asked for separately by the app.
//
// Environment: ORBIT_<PROVIDER>_CLIENT_ID and ORBIT_<PROVIDER>_CLIENT_SECRET for GITHUB, GOOGLE, MICROSOFT and GITLAB;
// ORBIT_MICROSOFT_TENANT (default "common"); ORBIT_GITLAB_URL (default https://gitlab.com); ORBIT_GITHUB_OAUTH and
// ORBIT_GITHUB_API to point GitHub at a test server. ORBIT_DEV_PROVIDER=1 adds "dev", a sign-in by name for
// development and tests only.

function env(name) {
  return process.env[name] || ''
}

async function getJson(url, token, extra = {}) {
  const response = await fetch(url, { headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'user-agent': 'orbit-terminal', ...extra } })
  if (!response.ok) throw new Error(`The provider answered ${response.status} for the profile.`)
  return response.json()
}

const DEFINITIONS = {
  github: {
    name: 'GitHub',
    authorize: () => `${env('ORBIT_GITHUB_OAUTH') || 'https://github.com'}/login/oauth/authorize`,
    token: () => `${env('ORBIT_GITHUB_OAUTH') || 'https://github.com'}/login/oauth/access_token`,
    scope: 'read:user user:email',
    pkce: false,
    async profile(token) {
      const api = env('ORBIT_GITHUB_API') || 'https://api.github.com'
      const user = await getJson(`${api}/user`, token)
      let email = user.email
      if (!email) {
        const emails = await getJson(`${api}/user/emails`, token).catch(() => [])
        email = emails.find?.((e) => e.primary && e.verified)?.email ?? null
      }
      return { subject: String(user.id), name: user.name || user.login, email }
    },
  },
  google: {
    name: 'Google',
    authorize: () => 'https://accounts.google.com/o/oauth2/v2/auth',
    token: () => 'https://oauth2.googleapis.com/token',
    scope: 'openid email profile',
    pkce: true,
    async profile(token) {
      const user = await getJson('https://openidconnect.googleapis.com/v1/userinfo', token)
      return { subject: user.sub, name: user.name, email: user.email_verified ? user.email : null }
    },
  },
  microsoft: {
    name: 'Microsoft',
    authorize: () => `https://login.microsoftonline.com/${env('ORBIT_MICROSOFT_TENANT') || 'common'}/oauth2/v2.0/authorize`,
    token: () => `https://login.microsoftonline.com/${env('ORBIT_MICROSOFT_TENANT') || 'common'}/oauth2/v2.0/token`,
    scope: 'openid email profile User.Read',
    pkce: true,
    async profile(token) {
      const user = await getJson('https://graph.microsoft.com/oidc/userinfo', token)
      return { subject: user.sub, name: user.name, email: user.email ?? null }
    },
  },
  gitlab: {
    name: 'GitLab',
    authorize: () => `${env('ORBIT_GITLAB_URL') || 'https://gitlab.com'}/oauth/authorize`,
    token: () => `${env('ORBIT_GITLAB_URL') || 'https://gitlab.com'}/oauth/token`,
    scope: 'read_user',
    pkce: true,
    async profile(token) {
      const user = await getJson(`${env('ORBIT_GITLAB_URL') || 'https://gitlab.com'}/api/v4/user`, token)
      return { subject: String(user.id), name: user.name || user.username, email: user.email ?? null }
    },
  },
}

function configured() {
  const list = Object.entries(DEFINITIONS)
    .filter(([id]) => env(`ORBIT_${id.toUpperCase()}_CLIENT_ID`) && env(`ORBIT_${id.toUpperCase()}_CLIENT_SECRET`))
    .map(([id, d]) => ({ id, name: d.name }))
  if (env('ORBIT_DEV_PROVIDER') === '1') list.push({ id: 'dev', name: 'Development sign-in' })
  return list
}

function isConfigured(id) {
  return configured().some((p) => p.id === id)
}

// The provider's authorize URL for a sign-in the service started.
function authorizeUrl(id, { state, redirectUri, challenge }) {
  const d = DEFINITIONS[id]
  const params = new URLSearchParams({
    client_id: env(`ORBIT_${id.toUpperCase()}_CLIENT_ID`),
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: d.scope,
    state,
  })
  if (d.pkce) {
    params.set('code_challenge', challenge)
    params.set('code_challenge_method', 'S256')
  }
  if (id === 'google') params.set('prompt', 'select_account')
  return `${d.authorize()}?${params}`
}

// Exchanges the provider's code for a token and reads who signed in.
async function finish(id, { code, redirectUri, verifier }) {
  const d = DEFINITIONS[id]
  const body = new URLSearchParams({
    client_id: env(`ORBIT_${id.toUpperCase()}_CLIENT_ID`),
    client_secret: env(`ORBIT_${id.toUpperCase()}_CLIENT_SECRET`),
    code,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  })
  if (d.pkce) body.set('code_verifier', verifier)
  const response = await fetch(d.token(), { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body })
  const result = await response.json().catch(() => ({}))
  if (!response.ok || !result.access_token) throw new Error(result.error_description || result.error || 'The provider did not complete the sign-in.')
  const profile = await d.profile(result.access_token)
  if (!profile.subject) throw new Error('The provider did not say who signed in.')
  return { provider: id, ...profile }
}

module.exports = { DEFINITIONS, configured, isConfigured, authorizeUrl, finish }
