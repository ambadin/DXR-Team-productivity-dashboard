const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const config = require('./config');
const { loadData } = require('./parser');

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' });
  next();
});
const state = { data: null, error: null, version: 0, signature: '' };
const clients = new Set();

// Ignore the load timestamp so an unchanged TFS poll doesn't count as an update.
const signatureOf = (data) => JSON.stringify({ ...data, loadedAt: null });

let retryTimer = null;
let inFlight = false;
let pendingReason = null;
const tfsFailed = (data) => data.tfs && data.tfs.enabled && (data.tfs.loadError || data.tfs.errors.length > 0);

// Background reasons never notify browsers unless the data actually changed.
const SILENT_REASONS = new Set(['poll', 'retry']);

function scheduleRetry() {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => refresh('retry'), 60000);
}

// Loads are serialized: a request that arrives mid-load is coalesced into one follow-up run.
async function refresh(reason) {
  if (inFlight) {
    pendingReason = pendingReason || reason;
    return;
  }
  inFlight = true;
  try {
    const data = await loadData();
    const signature = signatureOf(data);
    const changed = signature !== state.signature;
    state.data = data;
    state.error = null;
    if (changed || !SILENT_REASONS.has(reason)) {
      state.signature = signature;
      state.version += 1;
      console.log(`[${new Date().toLocaleTimeString()}] Data loaded (${reason}) — v${state.version}`);
      broadcast('update', { version: state.version, loadedAt: data.loadedAt });
    }
    // A failed TFS call shouldn't leave the dashboard stale for a full poll interval.
    clearTimeout(retryTimer);
    if (tfsFailed(data)) scheduleRetry();
  } catch (err) {
    state.error = err.message;
    console.error('Failed to load data:', err.message);
    broadcast('error', { message: err.message });
    scheduleRetry();
  } finally {
    inFlight = false;
    if (pendingReason) {
      const next = pendingReason;
      pendingReason = null;
      refresh(next);
    }
  }
}

function broadcast(event, payload) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of clients) res.write(msg);
}

let timer = null;
fs.watchFile(config.dataFile, { interval: 2000 }, (cur, prev) => {
  if (cur.mtimeMs === prev.mtimeMs) return;
  clearTimeout(timer);
  timer = setTimeout(() => refresh('file changed'), 1000);
});
fs.watchFile(config.overridesFile, { interval: 2000 }, (cur, prev) => {
  if (cur.mtimeMs === prev.mtimeMs) return;
  clearTimeout(timer);
  timer = setTimeout(() => refresh('overrides changed'), 500);
});
fs.watchFile(config.tfs.sprintMonthsFile, { interval: 2000 }, (cur, prev) => {
  if (cur.mtimeMs === prev.mtimeMs) return;
  clearTimeout(timer);
  timer = setTimeout(() => refresh('sprint months changed'), 500);
});

// Liveness/readiness probe for the container health check and the NGINX gateway. Unauthenticated, no data.
app.get('/healthz', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.status(state.data ? 200 : 503).json({ status: state.data ? 'ok' : 'starting', version: state.version });
});

const ready = (req, res, next) => (state.data ? next() : res.status(503).json({ error: state.error || 'Data not loaded yet' }));

app.get('/api/meta', ready, (req, res) => {
  const { data } = state;
  res.json({
    months: data.months,
    currentMonth: data.currentMonth,
    loadedAt: data.loadedAt,
    sourceFile: data.sourceFile,
    tfs: data.tfs,
    version: state.version,
    error: state.error,
    teams: data.teams.map(({ id, name, icon, colors, months }) => ({
      id, name, icon, colors,
      submission: months.map((m) => ({ key: m.key, short: m.short, label: m.label, status: m.status })),
    })),
  });
});

app.get('/api/teams/:id', ready, (req, res) => {
  const team = state.data.teams.find((t) => t.id === req.params.id);
  if (!team) return res.status(404).json({ error: 'Unknown team' });
  res.json({ ...team, currentMonth: state.data.currentMonth, loadedAt: state.data.loadedAt });
});

// Secret, unlisted summary page: every route below answers 404 unless the token in the URL matches.
const tokenOk = (given) => {
  const a = Buffer.from(String(given));
  const b = Buffer.from(config.summaryToken);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const guarded = (req, res, next) => {
  res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
  return tokenOk(req.params.token) ? next() : res.status(404).type('text/plain').send('Not found');
};

app.get(`/${config.summaryPath}/:token`, guarded, (req, res) => res.sendFile(path.join(__dirname, 'views', 'summary.html')));

app.get(`/api/${config.summaryPath}/:token`, guarded, ready, (req, res) => {
  const { data } = state;
  const sum = (a, k) => a.reduce((n, x) => n + (x[k] || 0), 0);
  const rate = (d, p) => (p ? d / p : null);
  const rows = data.teams.map((t) => ({
    id: t.id, name: t.name, icon: t.icon, colors: t.colors,
    months: Object.fromEntries(t.months.map((m) => [m.key, {
      status: m.status,
      features: m.features, stories: m.stories,
      featureCompletion: m.metrics.featureCompletion, storyCompletion: m.metrics.storyCompletion,
      pullIns: m.metrics.pullInTotal,
    }])),
  }));
  const totals = Object.fromEntries(data.months.map((mo) => {
    const recs = rows.map((r) => r.months[mo.key]).filter((r) => r && !['not_submitted', 'not_connected'].includes(r.status));
    const t = (kind, k) => sum(recs.map((r) => r[kind]), k);
    return [mo.key, {
      teamsReporting: recs.length,
      features: { planned: t('features', 'planned'), done: t('features', 'done'), pullIn: t('features', 'pullIn') },
      stories: { planned: t('stories', 'planned'), done: t('stories', 'done'), pullIn: t('stories', 'pullIn') },
      featureCompletion: rate(t('features', 'done'), t('features', 'planned')),
      storyCompletion: rate(t('stories', 'done'), t('stories', 'planned')),
      pullIns: sum(recs, 'pullIns'),
    }];
  }));
  res.json({
    months: data.months, currentMonth: data.currentMonth, loadedAt: data.loadedAt,
    tfsFromMonth: data.tfs && data.tfs.fromMonth, teams: rows, totals,
  });
});

app.get('/api/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.flushHeaders();
  res.write(`event: hello\ndata: ${JSON.stringify({ version: state.version })}\n\n`);
  clients.add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(ping); clients.delete(res); });
});

app.use('/vendor/chart.js', express.static(path.join(__dirname, '..', 'node_modules', 'chart.js', 'dist', 'chart.umd.js')));
app.use(express.static(path.join(__dirname, '..', 'public')));

refresh('startup').then(() => {
  if (config.tfs.enabled && config.teams.some((t) => t.tfsTeam)) {
    setInterval(() => refresh('poll'), config.tfs.refreshMinutes * 60000).unref();
  }
  const server = app.listen(config.port, () => console.log(`Team Productivity Dashboard → http://localhost:${config.port}`));
  // As PID 1 in a container Node ignores SIGTERM by default, which would delay every stop by the kill timeout.
  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, () => {
      console.log(`${sig} received, shutting down`);
      for (const res of clients) res.end();
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 3000).unref();
    });
  }
});
