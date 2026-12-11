const path = require('path');
const fs = require('fs');

const root = path.resolve(__dirname, '..');
// Folder for the optional Excel history, overrides and sprint-months.json (a named volume in containers).
const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(root, 'data');

// Minimal .env loader (KEY=VALUE per line); real environment variables take precedence.
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

// The all-teams summary page lives behind this secret path segment. Generated once and kept in .env;
// in containers it is supplied as a secret instead, and a read-only filesystem must not stop the server.
// Whitespace is trimmed because secret files often carry a trailing newline.
if (process.env.SUMMARY_TOKEN) process.env.SUMMARY_TOKEN = process.env.SUMMARY_TOKEN.trim();
if (process.env.TFS_PAT) process.env.TFS_PAT = process.env.TFS_PAT.trim();
if (!process.env.SUMMARY_TOKEN) {
  process.env.SUMMARY_TOKEN = require('crypto').randomBytes(8).toString('hex');
  try {
    fs.appendFileSync(envFile, `${fs.existsSync(envFile) && !fs.readFileSync(envFile, 'utf8').endsWith('\n') ? '\n' : ''}SUMMARY_TOKEN=${process.env.SUMMARY_TOKEN}\n`);
  } catch (err) {
    console.warn('SUMMARY_TOKEN is not set and could not be saved; the summary link will change on every restart.');
  }
}

module.exports = {
  summaryToken: process.env.SUMMARY_TOKEN,
  // Descriptive URL segment in front of the secret token: /<summaryPath>/<token>
  summaryPath: process.env.SUMMARY_PATH || 'all-teams-productivity-report',
  port: Number(process.env.PORT) || 3000,
  dataFile: process.env.DATA_FILE || path.join(dataDir, 'Developer_Productivity_Status.xlsx'),
  overridesFile: path.join(dataDir, 'overrides.json'),
  // Defaults to the latest month found in the data; set e.g. CURRENT_MONTH=2026-09 to pin it.
  currentMonth: process.env.CURRENT_MONTH || null,
  year: 2026,
  firstMonth: 6,
  lastMonth: 12,
  // First month whose sheets carry the full work-item list (earlier months only list exceptions).
  itemsExpectedFrom: '2026-08',
  tfs: {
    enabled: process.env.TFS_ENABLED !== 'false',
    baseUrl: (process.env.TFS_URL || '').replace(/\/+$/, ''),
    project: process.env.TFS_PROJECT || 'DXR',
    pat: process.env.TFS_PAT || '',
    // Months from this one onwards come from TFS for teams that have a `tfsTeam`; earlier months stay on the Excel.
    fromMonth: process.env.TFS_FROM_MONTH || '2026-10',
    // Sprints are grouped by iteration number: 1-2, 3-4, 5+IP. A group is named after the month it ends in.
    sprintsPerMonth: 2,
    // Optional explicit grouping, e.g. { "2026-11": ["PI-29 Iteration 3", "PI-29 Iteration 4"] }. Overrides the automatic grouping when present.
    sprintMonthsFile: path.join(dataDir, 'sprint-months.json'),
    // Snapshot each sprint's plan this many days after it starts (sprint planning happens in the first days).
    baselineOffsetDays: process.env.TFS_BASELINE_OFFSET_DAYS ? Number(process.env.TFS_BASELINE_OFFSET_DAYS) : 5,
    doneStates: ['Done', 'Closed', 'Resolved'],
    storyTypes: ['Story', 'Bug'],
    featureTypes: ['Feature'],
    pullInTag: /pull-?in/i,
    spilloverTag: /^spillover/i,
    // Re-read TFS every two days by default (2880 minutes).
    refreshMinutes: Number(process.env.TFS_REFRESH_MINUTES) || 2880,
  },
  // prefix = sheet name prefix ("<prefix> Jun/Aug/Sep"); sheets = explicit sheet names per month key; tfsTeam = TFS team (board) name.
  teams: [
    { id: 'frontend', name: 'Frontend', prefix: 'Frontend', icon: 'palette', colors: ['#ec4899', '#8b5cf6'], tfsTeam: 'Eleva_Frontend' },
    { id: 'imaging', name: 'Image Processing', prefix: 'Imaging', icon: 'image', colors: ['#06b6d4', '#3b82f6'], tfsTeam: 'Eleva_Imaging', sheets: { '2026-07': 'Imaging' } },
    { id: 'automation', name: 'Automation', prefix: 'Automation', icon: 'bot', colors: ['#10b981', '#14b8a6'], tfsTeam: 'Eleva_Automation' },
    { id: 'serviceability', name: 'Serviceability', prefix: 'Serviceability', icon: 'wrench', colors: ['#f59e0b', '#ef4444'], tfsTeam: 'Eleva_Serviceability', sheets: { '2026-07': 'Serviceability Team' } },
    { id: 'awf', name: 'Advanced Workflow (AWF)', prefix: 'AWF', icon: 'workflow', colors: ['#6366f1', '#a855f7'], tfsTeam: 'Eleva_UserWorkflow', sheets: { '2026-07': 'AWF Team' } },
    { id: 'core-services', name: 'Core Services', prefix: 'CoreServices', icon: 'cog', colors: ['#0ea5e9', '#6366f1'], tfsTeam: 'Eleva_CoreServices', sheets: { '2026-07': 'CoreServices Team' } },
    { id: 'tch-apps', name: 'TCH Apps', prefix: 'TCH', icon: 'smartphone', colors: ['#f43f5e', '#f97316'], tfsTeam: 'Eleva_UserworkFlow_Apps', sheets: { '2026-07': 'TCH Team' } },
    { id: 'ad-post-processing', name: 'AD Post Processing', prefix: 'AD PostProcessing', icon: 'layers', colors: ['#8b5cf6', '#d946ef'], tfsTeam: 'Concept Development', sheets: { '2026-07': 'AD PostProcessing Team' } },
    { id: 'data-management', name: 'Data Management', prefix: 'DataManagement', icon: 'database', colors: ['#22c55e', '#0ea5e9'], tfsTeam: 'Eleva_DataManagement', sheets: { '2026-07': 'DataManagement Team' } },
    { id: 'devops', name: 'DevOps', prefix: 'Devops', icon: 'rocket', colors: ['#f97316', '#eab308'], tfsTeam: 'Eleva_DevOps', sheets: { '2026-07': 'Devops' } },
  ],
};
