const config = require('../config');

const MAX_ATTEMPTS = 3;
const MAX_CONCURRENT = 6;

// Caps simultaneous requests so ten teams don't flood an on-prem TFS server.
let active = 0;
const waiting = [];
async function limited(fn) {
  if (active >= MAX_CONCURRENT) await new Promise((resolve) => waiting.push(resolve));
  active += 1;
  try {
    return await fn();
  } finally {
    active -= 1;
    const next = waiting.shift();
    if (next) next();
  }
}

function authHeader() {
  if (!config.tfs.baseUrl) throw new Error('TFS_URL is not set (add it to .env)');
  if (!config.tfs.pat) throw new Error('TFS_PAT is not set (add it to .env)');
  return 'Basic ' + Buffer.from(':' + config.tfs.pat).toString('base64');
}

async function request(url, body, attempt = 1) {
  let res;
  try {
    res = await limited(() => fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: authHeader(), 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60000),
    }));
  } catch (err) {
    if (attempt < MAX_ATTEMPTS) return request(url, body, attempt + 1);
    throw new Error(`TFS unreachable: ${err.cause ? err.cause.message : err.message}`);
  }
  if (res.status >= 500 && attempt < MAX_ATTEMPTS) return request(url, body, attempt + 1);
  const text = await res.text();
  if (res.status === 401 || res.status === 203) throw new Error('TFS rejected the token (401) — check TFS_PAT and its expiry');
  if (res.status === 403) throw new Error('TFS denied access (403) — the token needs Work Items (Read) scope');
  if (!res.ok) throw new Error(`TFS ${res.status}: ${text.replace(/<[^>]+>/g, ' ').slice(0, 200).trim()}`);
  try {
    return JSON.parse(text);
  } catch (_) {
    throw new Error('TFS returned a non-JSON response (is the token valid?)');
  }
}

const api = (team, p) => `${config.tfs.baseUrl}/${encodeURIComponent(team)}/_apis/${p}api-version=5.0`;
const projectApi = (p) => `${config.tfs.baseUrl}/_apis/${p}api-version=5.0`;

const getIterations = async (team) => (await request(api(team, 'work/teamsettings/iterations?'))).value;
const getAreas = async (team) => (await request(api(team, 'work/teamsettings/teamfieldvalues?'))).values;

async function wiqlIds(query) {
  const r = await request(projectApi('wit/wiql?'), { query });
  return (r.workItems || []).map((w) => w.id);
}

async function getWorkItems(ids, fields) {
  const out = [];
  for (let i = 0; i < ids.length; i += 200) {
    const r = await request(projectApi('wit/workitemsbatch?'), { ids: ids.slice(i, i + 200), fields, errorPolicy: 'Omit' });
    out.push(...r.value.filter(Boolean));
  }
  return out;
}

module.exports = { getIterations, getAreas, wiqlIds, getWorkItems };
