// Sign-in providers the Eloterm account service brokers (RFC 0005). The service holds each provider's client ID and
// secret (from the environment) and only learns who the person is: a stable subject, a name and an email. Tokens to use
// a provider's own API (for example GitHub pull requests, RFC 0007) are asked for separately by the app.
//
// Environment: ELOTERM_<PROVIDER>_CLIENT_ID and ELOTERM_<PROVIDER>_CLIENT_SECRET for GITHUB, GOOGLE, MICROSOFT and GITLAB;
// ELOTERM_MICROSOFT_TENANT (default "common"); ELOTERM_GITLAB_URL (default https://gitlab.com); ELOTERM_GITHUB_OAUTH and
// ELOTERM_GITHUB_API to point GitHub at a test server. Company sign-in (any OpenID Connect provider: Okta, Entra ID,
// Keycloak, Authentik…): ELOTERM_OIDC_ISSUER, ELOTERM_OIDC_CLIENT_ID, ELOTERM_OIDC_CLIENT_SECRET and ELOTERM_OIDC_NAME. Apple:
// ELOTERM_APPLE_CLIENT_ID (a Services ID), ELOTERM_APPLE_TEAM_ID, ELOTERM_APPLE_KEY_ID and ELOTERM_APPLE_PRIVATE_KEY (the .p8
// key); ELOTERM_APPLE_AUTH points it at a test server. ELOTERM_DEV_PROVIDER=1 adds "dev", a sign-in by name for development
// and tests only.
const crypto = require('node:crypto')

function env(name) {
  return process.env[name] || ''
}

async function getJson(url, token, extra = {}) {
  const response = await fetch(url, { headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'user-agent': 'eloterm', ...extra } })
  if (!response.ok) throw new Error(`The provider answered ${response.status} for the profile.`)
  return response.json()
}

// Claims of an ID token received straight from the provider's token endpoint over TLS, with our client
// authentication; OpenID Connect allows trusting the TLS connection there instead of checking the signature.
function idTokenClaims(idToken, { issuer, audience }) {
  const [, payload] = String(idToken || '').split('.')
  if (!payload) throw new Error('The provider did not send an ID token.')
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  if (claims.iss !== issuer) throw new Error('The ID token comes from another issuer.')
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  if (!audiences.includes(audience)) throw new Error('The ID token is for another application.')
  if (typeof claims.exp !== 'number' || claims.exp * 1000 < Date.now()) throw new Error('The ID token has expired.')
  return claims
}

// Apple's client secret is a short-lived JWT signed with the team's key (ES256).
function appleClientSecret() {
  const header = { alg: 'ES256', kid: env('ELOTERM_APPLE_KEY_ID') }
  const now = Math.floor(Date.now() / 1000)
  const claims = { iss: env('ELOTERM_APPLE_TEAM_ID'), iat: now, exp: now + 300, aud: 'https://appleid.apple.com', sub: env('ELOTERM_APPLE_CLIENT_ID') }
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const signingInput = `${encode(header)}.${encode(claims)}`
  const key = crypto.createPrivateKey(env('ELOTERM_APPLE_PRIVATE_KEY').replace(/\\n/g, '\n'))
  const signature = crypto.sign('sha256', Buffer.from(signingInput), { key, dsaEncoding: 'ieee-p1363' })
  return `${signingInput}.${signature.toString('base64url')}`
}

const appleBase = () => env('ELOTERM_APPLE_AUTH') || 'https://appleid.apple.com'

// Company sign-in reads the provider's endpoints from its discovery document once.
let discovery = null
async function oidcEndpoints() {
  const issuer = env('ELOTERM_OIDC_ISSUER').replace(/\/$/, '')
  if (discovery?.issuer === issuer) return discovery.config
  const response = await fetch(`${issuer}/.well-known/openid-configuration`, { headers: { accept: 'application/json' } })
  if (!response.ok) throw new Error(`The company sign-in provider answered ${response.status} for its configuration.`)
  const config = await response.json()
  if (String(config.issuer).replace(/\/$/, '') !== issuer) throw new Error('The company sign-in provider names another issuer.')
  discovery = { issuer, config }
  return config
}

const DEFINITIONS = {
  github: {
    name: 'GitHub',
    authorize: () => `${env('ELOTERM_GITHUB_OAUTH') || 'https://github.com'}/login/oauth/authorize`,
    token: () => `${env('ELOTERM_GITHUB_OAUTH') || 'https://github.com'}/login/oauth/access_token`,
    scope: 'read:user user:email',
    pkce: false,
    async profile(token) {
      const api = env('ELOTERM_GITHUB_API') || 'https://api.github.com'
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
    authorize: () => `https://login.microsoftonline.com/${env('ELOTERM_MICROSOFT_TENANT') || 'common'}/oauth2/v2.0/authorize`,
    token: () => `https://login.microsoftonline.com/${env('ELOTERM_MICROSOFT_TENANT') || 'common'}/oauth2/v2.0/token`,
    scope: 'openid email profile User.Read',
    pkce: true,
    async profile(token) {
      const user = await getJson('https://graph.microsoft.com/oidc/userinfo', token)
      return { subject: user.sub, name: user.name, email: user.email ?? null }
    },
  },
  gitlab: {
    name: 'GitLab',
    authorize: () => `${env('ELOTERM_GITLAB_URL') || 'https://gitlab.com'}/oauth/authorize`,
    token: () => `${env('ELOTERM_GITLAB_URL') || 'https://gitlab.com'}/oauth/token`,
    scope: 'read_user',
    pkce: true,
    async profile(token) {
      const user = await getJson(`${env('ELOTERM_GITLAB_URL') || 'https://gitlab.com'}/api/v4/user`, token)
      return { subject: String(user.id), name: user.name || user.username, email: user.email ?? null }
    },
  },
  oidc: {
    name: env('ELOTERM_OIDC_NAME') || 'Company sign-in',
    authorize: async () => (await oidcEndpoints()).authorization_endpoint,
    token: async () => (await oidcEndpoints()).token_endpoint,
    scope: 'openid email profile',
    pkce: true,
    configured: () => Boolean(env('ELOTERM_OIDC_ISSUER') && env('ELOTERM_OIDC_CLIENT_ID') && env('ELOTERM_OIDC_CLIENT_SECRET')),
    async profile(token, result) {
      const issuer = env('ELOTERM_OIDC_ISSUER').replace(/\/$/, '')
      const config = await oidcEndpoints()
      const claims = result.id_token ? idTokenClaims(result.id_token, { issuer: config.issuer, audience: env('ELOTERM_OIDC_CLIENT_ID') }) : {}
      const user = config.userinfo_endpoint ? await getJson(config.userinfo_endpoint, token) : claims
      if (claims.sub && user.sub !== claims.sub) throw new Error('The company sign-in provider gave two different people.')
      // the issuer is part of the subject, so moving to another provider never mixes up accounts
      return { subject: `${issuer}|${user.sub}`, name: user.name || user.preferred_username || user.email, email: user.email_verified === false ? null : user.email ?? null }
    },
  },
  apple: {
    name: 'Apple',
    authorize: () => `${appleBase()}/auth/authorize`,
    token: () => `${appleBase()}/auth/token`,
    scope: 'name email',
    pkce: false,
    formPost: true, // Apple returns to the callback with a form POST when name or email is asked for
    clientSecret: appleClientSecret,
    configured: () => Boolean(env('ELOTERM_APPLE_CLIENT_ID') && env('ELOTERM_APPLE_TEAM_ID') && env('ELOTERM_APPLE_KEY_ID') && env('ELOTERM_APPLE_PRIVATE_KEY')),
    async profile(_token, result, extra) {
      const claims = idTokenClaims(result.id_token, { issuer: 'https://appleid.apple.com', audience: env('ELOTERM_APPLE_CLIENT_ID') })
      // Apple sends the name only the first time, in the form, never in the token
      let name = null
      try {
        const user = JSON.parse(extra?.user || 'null')
        name = [user?.name?.firstName, user?.name?.lastName].filter(Boolean).join(' ') || null
      } catch {
        // no name given
      }
      const email = claims.email_verified === false || claims.email_verified === 'false' ? null : claims.email ?? null
      return { subject: claims.sub, name: name || email || 'Apple user', email }
    },
  },
}

function configured() {
  const list = Object.entries(DEFINITIONS)
    .filter(([id, d]) => (d.configured ? d.configured() : env(`ELOTERM_${id.toUpperCase()}_CLIENT_ID`) && env(`ELOTERM_${id.toUpperCase()}_CLIENT_SECRET`)))
    .map(([id, d]) => ({ id, name: id === 'oidc' ? env('ELOTERM_OIDC_NAME') || d.name : d.name }))
  if (env('ELOTERM_DEV_PROVIDER') === '1') list.push({ id: 'dev', name: 'Development sign-in' })
  return list
}

function isConfigured(id) {
  return configured().some((p) => p.id === id)
}

// The provider's authorize URL for a sign-in the service started.
async function authorizeUrl(id, { state, redirectUri, challenge }) {
  const d = DEFINITIONS[id]
  const params = new URLSearchParams({
    client_id: env(`ELOTERM_${id.toUpperCase()}_CLIENT_ID`),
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
  if (d.formPost) params.set('response_mode', 'form_post')
  const base = await d.authorize()
  return `${base}${base.includes('?') ? '&' : '?'}${params}`
}

// Exchanges the provider's code for a token and reads who signed in.
async function finish(id, { code, redirectUri, verifier, extra }) {
  const d = DEFINITIONS[id]
  const body = new URLSearchParams({
    client_id: env(`ELOTERM_${id.toUpperCase()}_CLIENT_ID`),
    client_secret: d.clientSecret ? d.clientSecret() : env(`ELOTERM_${id.toUpperCase()}_CLIENT_SECRET`),
    code,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  })
  if (d.pkce) body.set('code_verifier', verifier)
  const response = await fetch(await d.token(), { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body })
  const result = await response.json().catch(() => ({}))
  if (!response.ok || !result.access_token) throw new Error(result.error_description || result.error || 'The provider did not complete the sign-in.')
  const profile = await d.profile(result.access_token, result, extra)
  if (!profile.subject) throw new Error('The provider did not say who signed in.')
  return { provider: id, ...profile }
}

module.exports = { DEFINITIONS, configured, isConfigured, authorizeUrl, finish, idTokenClaims }
