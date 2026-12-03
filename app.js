/**
 * NFL Matchup Analyzer - page logic.
 *
 * Summary:
 *   Loads the weekly snapshot list (data/weeks.json), then the chosen week's
 *   snapshot, and builds the page: game header and final result, a game
 *   script (where each offense should excel or struggle, with backtested
 *   confidence labels, fantasy angles, pace, and game flow), key injuries
 *   (injured starters, who's next up, and fantasy notes), weather (live
 *   Open-Meteo forecast for the stadium, with wind and rain alerts), betting
 *   lines and line movement, a composite EPA projection for each offense,
 *   context (Pythagorean record, pace, rest, stadium), and two stat-by-stat
 *   tables (away offense vs home defense, home offense vs away defense).
 *   A separate "League rankings" view lists every team's offense, defense,
 *   and net EPA per play (plus strength of schedule) in a sortable table.
 *   A Raw / Opponent-adjusted toggle switches the stat tables and rankings
 *   to stats adjusted for the opponents each team has faced. League rankings
 *   also has QB-adjusted: offense EPA uses this week's expected starter
 *   (other QBs count less) and net is rebuilt from that; defense stays raw.
 *   The composite box always shows raw, opponent-adjusted, and QB-adjusted.
 *   The game script always uses raw stats.
 *   A "Weekly overview" view lists every game of the week with the spread and
 *   moneyline, the O/U with each team's implied points, raw and
 *   opponent-adjusted composites, estimated spreads, underdog flags, and
 *   results in a sortable table, plus a weather line, weather alert tags, and
 *   injury tags per team; tapping a game
 *   opens it in the Matchup view. Games can be starred (overview or Matchup
 *   page); stars are saved in the browser (localStorage) and can be sorted,
 *   filtered, and scored once final. A season-long tally sums straight-up and
 *   ATS records for raw, QB-adjusted, and opponent-adjusted picks across every
 *   finished week, plus O/U for all games and for weather Under-alert games.
 *   A "Fantasy" view projects DraftKings points for each team's offense,
 *   passing game, running backs, and defense/special teams (model weights from
 *   NFL\nfl_fantasy_backtest.py, 2015-2025), and lists shootouts, sleepers,
 *   and teams to avoid.
 *
 *   Ranks in the data always mean "1 = best for that side": for a defense,
 *   best means allowed the least, except sacks, QB hits, and turnovers, where
 *   1 = forced the most. So in every row the smaller rank number has the edge.
 *
 * Input files (fetched from the same site):
 *   data/weeks.json           - Index of available weeks.
 *   data/<season>_week_NN.json - One snapshot per week (made by nfl_team_stats.py).
 *   stadiums.json             - Stadium coordinates and roof types (for weather).
 *   helmets/<abbr>.png        - Small team helmet shown next to each name.
 *   config.js                 - Site settings: support link, GoatCounter code, DFS link
 *                               (loaded by index.html before this file).
 * Online services (fetched live, not saved):
 *   Open-Meteo forecast and archive APIs - Hourly weather at each stadium.
 *   GoatCounter (only if a code is set in config.js) - Counts visits and view switches.
 * Output files: None. Everything is rendered into index.html.
 *
 * Location: D:\OneDrive\Code\DFS_direct\NFL\nfl-matchups\app.js
 */

// ----------------------------------------------------------------------
// Settings you can change
// ----------------------------------------------------------------------
const BIG_EDGE_GAP = 8;          // Rank gap that counts as a big edge (highlighted)
const TOP_TIER = 10;             // Both ranks this good or better = "strength vs strength"
const BOTTOM_TIER = 23;          // Ranks this bad or worse are shown in red
const SMALL_SAMPLE_WEEKS = 4;    // Fewer weeks of stats than this = stronger warning

const STATS = [
  { key: 'epa_per_play', label: 'EPA per play', fmt: 'epa',
    help: 'Expected points added per play: how much each play changed the expected score. The best all-in-one efficiency stat.' },
  { key: 'success_rate', label: 'Success rate', fmt: 'pct',
    help: 'Share of plays with positive EPA (plays that left the offense better off).' },
  { key: 'pass_epa', label: 'Pass EPA', fmt: 'epa', help: 'EPA per pass play (sacks included).' },
  { key: 'rush_epa', label: 'Rush EPA', fmt: 'epa', help: 'EPA per run play.' },
  { key: 'pass_success', label: 'Pass success', fmt: 'pct', help: 'Success rate on pass plays.' },
  { key: 'rush_success', label: 'Rush success', fmt: 'pct', help: 'Success rate on run plays.' },
  { key: 'early_down_epa', label: 'Early-down EPA', fmt: 'epa',
    help: 'EPA per play on 1st and 2nd down, which predicts future results better than 3rd-down play.' },
  { key: 'explosive_rate', label: 'Explosive rate', fmt: 'pct', help: 'Share of plays that were a 20+ yard pass or a 10+ yard run.' },
  { key: 'yards_per_play', label: 'Yards per play', fmt: 'ypp', help: 'Average yards gained per play.' },
  { key: 'third_down_conv', label: '3rd-down conv.', fmt: 'pct', help: 'Share of 3rd-down plays that gained a first down.' },
  { key: 'red_zone_epa', label: 'Red zone EPA', fmt: 'epa', help: 'EPA per play inside the opponent\'s 20-yard line.' },
  { key: 'sack_rate', label: 'Sack rate', fmt: 'pct',
    help: 'Sacks per pass play. Offense rank 1 = fewest taken; defense rank 1 = most made.' },
  { key: 'qb_hit_rate', label: 'QB hit rate', fmt: 'pct',
    help: 'QB hits per pass play. Offense rank 1 = fewest taken; defense rank 1 = most made.' },
  { key: 'cpoe', label: 'CPOE', fmt: 'cpoe',
    help: 'Completion percentage over expected, in percentage points: how much more often passes are completed than their difficulty predicts.' },
  { key: 'turnover_rate', label: 'Turnover rate', fmt: 'pct',
    help: 'Interceptions plus lost fumbles per play. Offense rank 1 = fewest; defense rank 1 = most forced.' },
];

// Game script areas. A matchup score averages, for each listed stat, how far the
// offense and the opposing defense are from league average (in standard
// deviations), signed so positive = the offense should excel. Thresholds and hit
// rates must match the latest run of nfl_game_script_backtest.py.
const SCRIPT_AREAS = [
  {
    label: 'Passing', stats: ['pass_epa', 'pass_success'], sign: 1,
    lean: 0.5, leanHit: 63, strong: 1.0, strongHit: 73,
    excel: 'should move the ball efficiently through the air',
    struggle: 'may have trouble passing efficiently',
    fantasyExcel: 'QB, WR and TE upgrade', fantasyStruggle: 'QB, WR and TE downgrade',
  },
  {
    label: 'Pass protection', stats: ['sack_rate', 'qb_hit_rate'], sign: -1,
    lean: 0.5, leanHit: 62, strong: 1.0, strongHit: 69,
    excel: 'QB should stay mostly clean',
    struggle: 'QB likely to take sacks and hits',
    fantasyExcel: 'QB upgrade (clean pocket)', fantasyStruggle: 'QB downgrade; {def} defense/DST upgrade (sacks)',
  },
  {
    label: 'Running', stats: ['rush_epa', 'rush_success'], sign: 1,
    lean: 0.75, leanHit: 62, strong: 1.0, strongHit: 68,
    excel: 'should run the ball well',
    struggle: 'may struggle to run the ball',
    fantasyExcel: 'RB upgrade', fantasyStruggle: 'RB downgrade',
  },
  {
    label: 'Explosive plays', stats: ['explosive_rate'], sign: 1,
    lean: null, leanHit: null, strong: 1.0, strongHit: 67,
    excel: 'good chance of big plays (20+ yard passes, 10+ yard runs)',
    struggle: 'big plays likely hard to come by',
    fantasyExcel: 'boom potential for deep threats and big-play backs', fantasyStruggle: 'lower ceilings for big-play receivers',
  },
];
const PACE_TAIL = 0.10;         // Mention pace when a matchup is in the fastest/slowest 10% of possible pairings
const PACE_FAST_HIT = 64;       // % of fast-projected games that actually ran above average
const PACE_SLOW_HIT = 71;       // % of slow-projected games that actually ran below average
const BIG_FAVORITE = 7;         // Spread at which to add the game-flow note

const ROOF_LABELS = {
  dome: 'Dome',
  outdoors: 'Outdoors',
  closed: 'Retractable roof (closed)',
  open: 'Retractable roof (open)',
};

// League rankings columns. bestHigh = true means a higher number is better.
const RANKING_COLUMNS = [
  { key: 'off', label: 'Offense', bestHigh: true },
  { key: 'def', label: 'Defense (allowed)', bestHigh: false },
  { key: 'net', label: 'Net', bestHigh: true },
  { key: 'sos', label: 'Schedule', short: 'SOS', bestHigh: true, needsSchedule: true },
];
// Estimated spread: home margin (points) = SPREAD_HOME_POINTS + slope x composite difference.
// Slopes were fitted on 2017-2025 games (current-season stats only, nfl_sos_backtest.py output).
// Early-season composites are noisy, so each EPA/play is worth fewer points until more weeks are played.
const SPREAD_HOME_POINTS = 1.8;
const SPREAD_SLOPES = [
  { lastWeek: 4, raw: 12.5, adj: 5.8 },
  { lastWeek: 8, raw: 43.0, adj: 34.1 },
  { lastWeek: Infinity, raw: 59.6, adj: 56.9 },
];
// Moneyline "Value" tag: price is longer than break-even for this hit rate (66% ≈ -194).
// Matches mid-season / season opp-adj SU so far; chalky favorites (e.g. -335) stay unmarked as Value.
const ML_VALUE_HIT = 0.66;
// 2017–2025 opp-adjusted moneyline picks (overview backtest), 1 unit risked each.
// Value = pick ML implied win chance under ML_VALUE_HIT; Chalk = at or above.
const ML_VALUE_HISTORY = {
  early: { label: 'Weeks 2–4', value: { hit: 44, n: 269, units: -18.9 }, chalk: { hit: 73, n: 154, units: -6.0 } },
  mid: { label: 'Weeks 5–8', value: { hit: 45, n: 295, units: -38.1 }, chalk: { hit: 76, n: 224, units: -3.8 } },
  late: { label: 'Weeks 9+', value: { hit: 51, n: 623, units: -31.7 }, chalk: { hit: 77, n: 667, units: -9.0 } },
  all: { value: { hit: 48, n: 1187, units: -88.6 }, chalk: { hit: 76, n: 1045, units: -18.8 } },
};

// Weekly overview columns. firstHigh = true means the first click lists the biggest values first;
// short is the label used on phones.
const OVERVIEW_SORTS = {
  kickoff: { label: 'Kickoff', firstHigh: false },
  spread: { label: 'Spread', firstHigh: true },
  total: { label: 'O/U', firstHigh: true },
  ml: { label: 'ML', firstHigh: true },
  raw: { label: 'Raw composite', short: 'Raw', firstHigh: true },
  starred: { label: '★ Starred', short: '★', firstHigh: true },
  qb: { label: 'QB-adjusted', short: 'QB-adj', firstHigh: true },
  adj: { label: 'Opponent-adjusted', short: 'Opp-adj', firstHigh: true },
};

const SOS_MIN_WEEKS = 3;   // Matches SOS_MIN_WEEKS in nfl_team_stats.py
const SOS_NOTE_TIER = 6;   // Mention a unit's schedule in the context card if it's this close to either end
const INJURY_CARRIED = 'Out last game';   // Sat last game; team hasn't filed this week's report yet
const INJURY_OUT = ['IR', 'PUP', 'NFI', 'Out', 'Doubtful', INJURY_CARRIED];   // Statuses treated as "not playing"
const RESERVE_LONG = { IR: 'injured reserve', PUP: 'the PUP list', NFI: 'the non-football injury list' };
const STAR_KEY = 'nflMatchupStars';   // Browser storage key for starred game IDs (saved per device)

// Weather (live from Open-Meteo, free, no account). The game window is the kickoff hour plus the next 3 hours.
// Alert thresholds and history numbers must match the latest run of nfl_weather_backtest.py (2015-2025 open-air games).
const WEATHER_FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const WEATHER_ARCHIVE_URL = 'https://archive-api.open-meteo.com/v1/archive';
const WEATHER_GAME_HOURS = 4;
const WEATHER_FORECAST_DAYS = 15;    // Open-Meteo forecasts reach about 16 days ahead
const WEATHER_ARCHIVE_AFTER = 80;    // Games older than this many days use the historical archive
const WEATHER_REFRESH_MIN = 30;      // Re-download the forecast after this many minutes
const WEATHER_WIND_ALERT = 20;       // Average wind (mph) for a wind alert (stricter; was 15)...
const WEATHER_GUST_ALERT = 25;       // ...or strongest gust (mph)
const WEATHER_RAIN_ALERT = 0.10;     // Inches of rain during the game for a rain alert...
const WEATHER_RAIN_CHANCE = 50;      // ...when the forecast chance of rain is at least this (%)
const WEATHER_SNOW_NOTE = 0.25;      // Inches of snow for a "Snow" tag (not an alert: not backed by the backtest)
// Open-air history from nfl_weather_backtest.py / nfl_weather_qb_backtest.py (2016-2025 for QB split).
// Under chips only fire when a weather alert hits AND at least one starter is weather_sensitive.
const WEATHER_HISTORY = {
  wind: { games: 405, under: 60, points: 2.3 },
  rain: { games: 116, under: 64, points: 4.2 },
  both: { games: 50, under: 66, points: 5.3 },
  snow: { games: 18, under: 50 },
  openAirUnder: 52,
  // At least one weather-sensitive starter (NGS arm-proxy bottom third + curated tiers).
  sensitive: {
    wind: { games: 122, under: 65, units: 29.8 },
    rain: { games: 38, under: 65, units: 8.8 },
    both: { games: 17, under: 71, units: 5.9 },
  },
};
const WEATHER_CODES = [
  [0, 'Clear'], [2, 'Partly cloudy'], [3, 'Cloudy'], [48, 'Fog'], [57, 'Drizzle'], [67, 'Rain'],
  [77, 'Snow'], [82, 'Rain showers'], [86, 'Snow showers'], [99, 'Thunderstorms'],
];
const ROOF_TYPE_LABELS = { outdoor: 'Open-air', retractable: 'Retractable roof', dome: 'Dome (indoors)' };

// Fantasy view (DraftKings). Projected DK points = intercept + sum of weight x input, fitted on 2015-2025
// team-games (weeks 2+). Must match backtest\fantasy_backtest_model.csv and _page.csv from nfl_fantasy_backtest.py.
// Inputs: implied = team implied points, oppImplied = opponent's, total = game O/U, weather = wind/rain alert (1/0),
// qbOut / oppQbOut = starting QB out (1/0), oppProtect = opponent's pass-protection matchup score (+ = well protected).
const FANTASY_MODEL = {
  off: { intercept: 11.894, implied: 2.270, total: 0.611, weather: -4.689, qbOut: -3.144, oppQbOut: -0.324 },
  pass: { intercept: 1.380, implied: 1.577, total: 0.659, weather: -4.551, qbOut: -3.845, oppQbOut: -0.381 },
  rb: { intercept: 10.515, implied: 0.694, total: -0.053, weather: -0.122, qbOut: 0.623, oppQbOut: 0.146 },
  dst: { intercept: 12.562, oppImplied: -0.439, total: 0.080, oppProtect: -0.471, weather: 0.626, oppQbOut: 0.186 },
};
// How the model's weekly top 5 finished in 2015-2025: % in that week's top 10 (DST: % scoring 10+ DK points).
const FANTASY_HITS = {
  off: { top: 59, rest: 28, bottom: 12 },
  pass: { top: 52, rest: 30, bottom: 13 },
  rb: { top: 49, rest: 30, bottom: 22 },
  dst: { top: 37, rest: 22, bottom: 12 },
};
const FANTASY_LIST = 6;              // Teams shown in each target list
const FANTASY_SHOOTOUT_TOTAL = 48;   // Game total for the shootout list
const FANTASY_SLEEPER_TOTAL_PCT = 0.25;   // Sleeper: game total in the week's top 25%...
const FANTASY_SHOOTOUT = { residual: 2.2 };   // Teams in 48+ totals beat their implied-points expectation by this (DK)
const FANTASY_SLEEPER = { games: 359, residual: 2.7, passResidual: 2.4, residual50: 4.9 };   // ...and below-median implied

const state = {
  index: null,
  snapshot: null,
  view: 'matchup',
  mode: 'game',
  gameId: null,
  stats: 'raw',       // "raw", "adj", or "qb" (qb is the league-rankings offense)
  tableStats: 'raw',   // Last raw/adj choice, used by the matchup tables when rankings are on QB-adjusted
  sort: { key: 'off', bestFirst: true },
  overviewSort: { key: 'kickoff', reversed: false },
  stars: loadStars(),
  starredOnly: false,
  stadiums: null,   // stadiums.json (locations and roof types)
  qbTraits: null,   // qb_traits.json -> { byId, byName } weather tiers
  weather: {},      // week number -> { status, games: { game_id: summary }, fetchedAt }
  seasonSnaps: null,   // { status: "loading"|"done"|"error", byWeek: { week: snapshot } }
};

const $ = (id) => document.getElementById(id);

// ----------------------------------------------------------------------
// Small formatting helpers
// ----------------------------------------------------------------------

/**
 * Escape text so it can be safely placed inside HTML.
 * @param {*} value - Any value; it is converted to a string.
 * @returns {string} HTML-safe text.
 */
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/**
 * Format a number with a leading + when positive (and no "-0.000").
 * @param {number} value - The number to format.
 * @param {number} digits - Decimal places.
 * @returns {string} e.g. "+0.123" or "-0.045".
 */
function signed(value, digits) {
  const text = value.toFixed(digits);
  if (Number(text) === 0) return (0).toFixed(digits);
  return value > 0 ? `+${text}` : text;
}

/**
 * Format a stat value for display based on its type.
 * @param {number|null} value - The raw stat value.
 * @param {string} fmt - One of "epa", "pct", "ypp", "cpoe", "num1".
 * @returns {string} Display text, or an em dash when missing.
 */
function fmtStat(value, fmt) {
  if (value == null) return '—';
  switch (fmt) {
    case 'epa': return signed(value, 3);
    case 'pct': return `${(value * 100).toFixed(1)}%`;
    case 'ypp': return value.toFixed(2);
    case 'cpoe': return signed(value, 1);
    default: return value.toFixed(1);
  }
}

/**
 * Turn a number into an ordinal, e.g. 1 -> "1st", 22 -> "22nd".
 * @param {number} n - A positive whole number.
 * @returns {string} The ordinal text.
 */
function ordinal(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  return n + ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
}

/**
 * Build the small colored rank label shown under a stat value.
 * @param {number|null} rank - Rank 1-32 (1 = best), or null.
 * @returns {string} HTML for the rank label.
 */
function rankHtml(rank) {
  if (rank == null) return '<span class="rank">—</span>';
  const cls = rank <= TOP_TIER ? 'top' : rank >= BOTTOM_TIER ? 'bottom' : '';
  return `<span class="rank ${cls}">${ordinal(rank)}</span>`;
}

/**
 * Describe a strength-of-schedule rank in plain words.
 * @param {number|null} rank - Rank 1-32 (1 = toughest schedule), or null.
 * @param {boolean} hyphen - True for "3rd-toughest" (before a noun), false for "3rd toughest".
 * @returns {string} e.g. "3rd toughest", "toughest", or "5th easiest"; an em dash when missing.
 */
function scheduleText(rank, hyphen = false) {
  if (rank == null) return '—';
  const total = Object.keys(state.snapshot.teams).length;
  const toughest = rank <= total / 2;
  const n = toughest ? rank : total + 1 - rank;
  const word = toughest ? 'toughest' : 'easiest';
  if (n === 1) return word;
  return `${ordinal(n)}${hyphen ? '-' : ' '}${word}`;
}

/**
 * Format a percentage stored as a 0-1 fraction.
 * @param {number|null} value - Fraction between 0 and 1.
 * @param {number} digits - Decimal places.
 * @returns {string} e.g. "62.5%".
 */
function pct(value, digits = 1) {
  return value == null ? '—' : `${(value * 100).toFixed(digits)}%`;
}

/**
 * Format an American moneyline, e.g. 140 -> "+140".
 * @param {number|null} ml - Moneyline.
 * @returns {string} Display text.
 */
function fmtMoneyline(ml) {
  if (ml == null) return '—';
  return ml > 0 ? `+${ml}` : String(ml);
}

/**
 * American moneyline that breaks even at a given true win rate (flat stakes, no juice beyond the ML).
 * @param {number} hitRate - Win probability between 0 and 1 (e.g. 0.66).
 * @returns {number|null} American odds (negative for favorites), or null if hitRate is out of range.
 */
function breakEvenMoneyline(hitRate) {
  if (!(hitRate > 0) || !(hitRate < 1)) return null;
  if (hitRate >= 0.5) return Math.round((-100 * hitRate) / (1 - hitRate));
  return Math.round((100 * (1 - hitRate)) / hitRate);
}

/**
 * Convert an American moneyline to the win chance it implies (vig included).
 * @param {number|null} ml - Moneyline.
 * @returns {number|null} Probability between 0 and 1.
 */
function impliedProb(ml) {
  if (ml == null) return null;
  return ml < 0 ? -ml / (-ml + 100) : 100 / (ml + 100);
}

/**
 * Market win chance for the home team, with the sportsbook's margin removed.
 * @param {object} line - Object with away_moneyline and home_moneyline.
 * @returns {number|null} Home win probability between 0 and 1.
 */
function homeWinChance(line) {
  const home = impliedProb(line.home_moneyline);
  const away = impliedProb(line.away_moneyline);
  return home == null || away == null ? null : home / (home + away);
}

/**
 * Describe a spread from the favorite's point of view.
 * In nflverse, a positive spread_line means the HOME team is favored.
 * @param {number|null} spread - nflverse spread_line.
 * @param {string} away - Away team abbreviation.
 * @param {string} home - Home team abbreviation.
 * @returns {string} e.g. "KC -3.5" or "Pick'em".
 */
function spreadText(spread, away, home) {
  if (spread == null) return '—';
  if (spread === 0) return "Pick'em";
  return spread > 0 ? `${home} -${spread}` : `${away} -${-spread}`;
}

/**
 * Implied points for each team: half the total, plus half the spread for the favorite (minus for the underdog).
 * @param {object} line - Lines with spread_line (home margin) and total_line.
 * @returns {{away: number, home: number}|null} Implied points, or null without both lines.
 */
function impliedPoints(line) {
  if (line.total_line == null || line.spread_line == null) return null;
  const home = line.total_line / 2 + line.spread_line / 2;
  return { away: line.total_line - home, home };
}

/**
 * Small lines with each team's implied points, e.g. "NYG 19.5" / "WAS 23".
 * @param {object} line - Lines with spread_line and total_line.
 * @param {string} away - Away team abbreviation.
 * @param {string} home - Home team abbreviation.
 * @returns {string} HTML ('' without lines).
 */
function impliedHtml(line, away, home) {
  const pts = impliedPoints(line);
  if (!pts) return '';
  const fmt = (x) => String(Math.round(x * 4) / 4);
  return `<span class="sub nowrap">${esc(away)} ${fmt(pts.away)}</span><span class="sub nowrap">${esc(home)} ${fmt(pts.home)}</span>`;
}

/**
 * Format kickoff date and time, e.g. "Sun 10/11 · 1:00 PM ET".
 * @param {object} game - Game with gameday ("YYYY-MM-DD") and gametime ("HH:MM", Eastern).
 * @returns {string} Display text.
 */
function kickoffText(game) {
  const day = new Date(`${game.gameday}T12:00:00`)
    .toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' });
  if (!game.gametime) return `${day} · TBD`;
  const [h, m] = game.gametime.split(':').map(Number);
  const hour12 = ((h + 11) % 12) + 1;
  return `${day} · ${hour12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'} ET`;
}

/**
 * Format an ISO timestamp from the data files, e.g. "Oct 5, 1:01 PM".
 * @param {string} iso - ISO 8601 timestamp.
 * @returns {string} Display text.
 */
function timeText(iso) {
  return new Date(iso).toLocaleString('en-US', {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

// ----------------------------------------------------------------------
// Data lookups
// ----------------------------------------------------------------------

/**
 * Fetch and parse a JSON file, always asking for the latest copy.
 * @param {string} url - Relative path to the JSON file.
 * @returns {Promise<object>} Parsed data.
 */
async function fetchJson(url) {
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`Could not load ${url} (HTTP ${response.status}).`);
  return response.json();
}

/**
 * Get a team's display info from the current snapshot.
 * @param {string} abbr - Team abbreviation.
 * @returns {{name: string, nick: string, color: string}} Team info.
 */
function team(abbr) {
  return state.snapshot.teams[abbr] || { name: abbr, nick: abbr, color: '#64748b' };
}

/**
 * Small helmet image for a team. Falls back to the color square if the file is missing.
 * @param {string} abbr - Team abbreviation.
 * @returns {string} HTML image.
 */
function helmetHtml(abbr) {
  const color = esc(team(abbr).color);
  return `<img class="team-helmet" src="helmets/${esc(abbr)}.png" alt="" onerror="this.outerHTML='<span class=&quot;team-swatch&quot; style=&quot;background:${color}&quot;></span>'">`;
}

/**
 * Build a team label with its helmet.
 * @param {string} abbr - Team abbreviation.
 * @param {boolean} [full=true] - Full name if true, nickname if false.
 * @returns {string} HTML for the badge.
 */
function teamBadge(abbr, full = true) {
  const info = team(abbr);
  return `<span class="team-badge">${helmetHtml(abbr)}${esc(full ? info.name : info.nick)}</span>`;
}

/**
 * Whether a game has a final score.
 * @param {object} game - Game object from the snapshot.
 * @returns {boolean} True when the game has been played.
 */
function isFinal(game) {
  return game.home_score != null && game.away_score != null;
}

/**
 * The most recent recorded betting lines for a game.
 * @param {object} game - Game object from the snapshot.
 * @returns {object} Object with spread_line, total_line, and moneylines.
 */
function latestLine(game) {
  const history = game.line_history || [];
  return history.length ? history[history.length - 1] : game;
}

/**
 * Work out the current away/home teams and scheduled game (if any).
 * @returns {{away: string, home: string, game: object|null}} The selection.
 */
function currentSelection() {
  if (state.mode === 'game') {
    const game = state.snapshot.games.find((g) => g.game_id === state.gameId);
    return { away: game.away_team, home: game.home_team, game };
  }
  const away = $('away-select').value;
  const home = $('home-select').value;
  const game = state.snapshot.games.find((g) => g.away_team === away && g.home_team === home) || null;
  return { away, home, game };
}

// ----------------------------------------------------------------------
// Pickers
// ----------------------------------------------------------------------

/**
 * Fill the week dropdown from weeks.json and select the current week.
 * @returns {number} The week number selected by default.
 */
function fillWeekSelect() {
  const { weeks, current_week: currentWeek } = state.index;
  $('week-select').innerHTML = weeks.slice().reverse().map((w) => {
    let status = 'upcoming';
    if (w.games_final === w.games) status = 'final';
    else if (w.games_final > 0) status = `in progress, ${w.games_final}/${w.games} final`;
    return `<option value="${w.week}">Week ${w.week} (${status})</option>`;
  }).join('');
  const defaultWeek = weeks.some((w) => w.week === currentWeek) ? currentWeek : weeks[weeks.length - 1].week;
  $('week-select').value = defaultWeek;
  return defaultWeek;
}

// ----------------------------------------------------------------------
// Starred games (saved in this browser only)
// ----------------------------------------------------------------------

/**
 * Read the starred game IDs from browser storage.
 * @returns {Set<string>} Starred nflverse game_ids (empty if storage is unavailable).
 */
function loadStars() {
  try {
    return new Set(JSON.parse(localStorage.getItem(STAR_KEY) || '[]'));
  } catch {
    return new Set();
  }
}

/**
 * Whether a game is starred.
 * @param {string} gameId - nflverse game_id.
 * @returns {boolean}
 */
function isStarred(gameId) {
  return state.stars.has(gameId);
}

/**
 * Star or unstar a game, save the change, and refresh the game dropdown labels.
 * @param {string} gameId - nflverse game_id.
 * @returns {void}
 */
function toggleStar(gameId) {
  if (state.stars.has(gameId)) state.stars.delete(gameId);
  else state.stars.add(gameId);
  try {
    localStorage.setItem(STAR_KEY, JSON.stringify([...state.stars]));
  } catch {
    // Storage blocked (e.g. private browsing): the star lasts until the page is closed.
  }
  refreshGameOptions();
}

/**
 * Star toggle button HTML.
 * @param {string} gameId - nflverse game_id.
 * @param {boolean} labeled - True to add "Star" / "Starred" text after the icon.
 * @returns {string} HTML button with data-star set to the game ID.
 */
function starButton(gameId, labeled = false) {
  const on = isStarred(gameId);
  const text = labeled ? (on ? ' Starred' : ' Star') : '';
  return `<button type="button" class="star-btn${on ? ' on' : ''}${labeled ? ' labeled' : ''}" data-star="${esc(gameId)}"
    aria-pressed="${on}" title="${on ? 'Unstar' : 'Star'} this game">${on ? '★' : '☆'}${text}</button>`;
}

/**
 * Dropdown label for one game, e.g. "★ Sun 10/11 · 1:00 PM ET · CHI @ GB (CHI -3)".
 * @param {object} g - Game from the snapshot.
 * @returns {string} Plain-text label.
 */
function gameOptionLabel(g) {
  const extra = isFinal(g)
    ? `Final ${g.away_score}-${g.home_score}`
    : spreadText(latestLine(g).spread_line, g.away_team, g.home_team);
  return `${isStarred(g.game_id) ? '★ ' : ''}${kickoffText(g)} · ${g.away_team} @ ${g.home_team} (${extra})`;
}

/**
 * Update the game dropdown labels (stars) without changing the selection.
 * @returns {void}
 */
function refreshGameOptions() {
  if (!state.snapshot) return;
  const byId = Object.fromEntries(state.snapshot.games.map((g) => [g.game_id, g]));
  [...$('game-select').options].forEach((opt) => {
    if (byId[opt.value]) opt.textContent = gameOptionLabel(byId[opt.value]);
  });
}

/**
 * Fill the game dropdown and the two team dropdowns for the loaded week.
 * @returns {void}
 */
function fillGameAndTeamSelects() {
  const { games, teams } = state.snapshot;
  $('game-select').innerHTML = games.map((g) => `<option value="${esc(g.game_id)}">${esc(gameOptionLabel(g))}</option>`).join('');

  if (!games.some((g) => g.game_id === state.gameId)) {
    const next = games.find((g) => !isFinal(g)) || games[0];
    state.gameId = next ? next.game_id : null;
  }
  $('game-select').value = state.gameId;

  const keepAway = $('away-select').value;
  const keepHome = $('home-select').value;
  const options = Object.keys(teams)
    .sort((a, b) => teams[a].name.localeCompare(teams[b].name))
    .map((abbr) => `<option value="${esc(abbr)}">${esc(teams[abbr].name)}</option>`)
    .join('');
  $('away-select').innerHTML = options;
  $('home-select').innerHTML = options;
  const fallback = games.find((g) => g.game_id === state.gameId);
  $('away-select').value = keepAway || (fallback && fallback.away_team);
  $('home-select').value = keepHome || (fallback && fallback.home_team);
}

/**
 * Load one week's snapshot, refresh the pickers, and redraw the page.
 * @param {number} week - Week number to load.
 * @returns {Promise<void>}
 */
async function loadWeek(week) {
  const entry = state.index.weeks.find((w) => w.week === Number(week));
  state.snapshot = await fetchJson(`data/${entry.file}`);
  if (state.seasonSnaps?.byWeek) state.seasonSnaps.byWeek[state.snapshot.week] = state.snapshot;
  fillGameAndTeamSelects();
  renderHeader();
  updateStatsToggle();
  render();
  loadWeather(state.snapshot);
}

/**
 * Whether this week's snapshot has opponent-adjusted stats (they start after SOS_MIN_WEEKS weeks).
 * @returns {boolean}
 */
function hasAdjusted() {
  return Object.keys(state.snapshot.offense_adj || {}).length > 0;
}

/**
 * Whether this week's snapshot has QB-adjusted offense ratings.
 * @returns {boolean}
 */
function hasQb() {
  return Object.keys(state.snapshot.qb?.teams || {}).length > 0;
}

/**
 * A team's starting-QB info from the snapshot (made by nfl_qb.py).
 * @param {string} abbr - Team abbreviation.
 * @returns {object|null} QB entry, or null if missing.
 */
function teamQb(abbr) {
  return state.snapshot.qb?.teams?.[abbr] || null;
}

/**
 * Whether a team's QB-adjusted offense differs from raw (another QB started some games, or a new starter).
 * @param {string} abbr - Team abbreviation.
 * @returns {boolean}
 */
function qbChanged(abbr) {
  const q = teamQb(abbr);
  return Boolean(q && (q.changed || q.switch));
}

/**
 * Offense table with EPA/play replaced by the QB-adjusted version (teams without QB data keep raw).
 * @returns {object|null} Table shaped like snapshot.offense, or null if the week has no QB data.
 */
function qbOffenseTable() {
  const snap = state.snapshot;
  if (!snap.qb?.teams) return null;
  return Object.fromEntries(Object.entries(snap.offense).map(([abbr, row]) => {
    const q = teamQb(abbr);
    return [abbr, q ? { epa_per_play: q.epa_per_play, epa_per_play_rank: q.epa_per_play_rank } : row];
  }));
}

/**
 * The raw or opponent-adjusted tables. QB-adjusted is a rankings-only choice,
 * so the matchup tables keep the last raw or opponent-adjusted selection.
 * @returns {string} "raw" or "adj".
 */
function tableStatsMode() {
  return state.stats === 'qb' ? state.tableStats : state.stats;
}

/**
 * The offense and defense tables the stat tables and raw/opponent rankings use.
 * @returns {{offense: object, defense: object, adjusted: boolean}}
 */
function statTables() {
  const snap = state.snapshot;
  return tableStatsMode() === 'adj' && hasAdjusted()
    ? { offense: snap.offense_adj, defense: snap.defense_adj, adjusted: true }
    : { offense: snap.offense, defense: snap.defense, adjusted: false };
}

/**
 * Sync the stats buttons and hint with the current week and view.
 * Opponent-adjusted is disabled until enough weeks are played, and QB-adjusted
 * is only offered on league rankings (it changes offense EPA, not the other stats).
 * A choice the current week can't show is kept for later weeks.
 * @returns {void}
 */
function updateStatsToggle() {
  const available = hasAdjusted();
  const qbOk = hasQb();
  const onRankings = state.view === 'rankings';
  document.querySelectorAll('#stats-toggle button[data-stats="qb"]').forEach((b) => {
    b.classList.toggle('hidden', !onRankings);
    b.disabled = !qbOk;
  });

  let shown = state.stats;
  if (shown === 'qb' && (!onRankings || !qbOk)) shown = state.tableStats;
  if (shown === 'adj' && !available) shown = 'raw';
  document.querySelectorAll('#stats-toggle button').forEach((b) => {
    b.classList.toggle('active', b.dataset.stats === shown);
    if (b.dataset.stats === 'adj') b.disabled = !available;
  });
  const weightPct = Math.round((state.snapshot.qb?.other_qb_weight ?? 0.25) * 100);
  let hint = '';
  if (onRankings && shown === 'qb') {
    hint = `Offense counts this week's expected starter fully and other QBs at ${weightPct}%. Defense is unchanged. Net is that offense minus defense.`;
  } else if (!available) hint = `Opponent-adjusted stats appear once teams have ${SOS_MIN_WEEKS} weeks of games.`;
  else if (shown === 'adj') hint = 'Each stat is adjusted for the opponents faced. Shown for context: in testing, adjusted numbers predicted games slightly worse than raw. The game script and pace stay raw.';
  $('stats-hint').textContent = hint;
  $('stats-hint').classList.toggle('hidden', !hint);
}

/**
 * Switch raw, opponent-adjusted, or (on league rankings) QB-adjusted stats.
 * @param {string} stats - "raw", "adj", or "qb".
 * @returns {void}
 */
function setStats(stats) {
  if (stats === 'adj' && !hasAdjusted()) return;
  if (stats === 'qb' && (!hasQb() || state.view !== 'rankings')) return;
  if (stats === 'raw' || stats === 'adj') state.tableStats = stats;
  state.stats = stats;
  updateStatsToggle();
  render();
}

// ----------------------------------------------------------------------
// Page sections
// ----------------------------------------------------------------------

/**
 * Show the "updated through week N" label and the small-sample warning.
 * @returns {void}
 */
function renderHeader() {
  const snap = state.snapshot;
  const through = snap.stats_through_week;
  $('updated-label').textContent =
    `${snap.season} season · Week ${snap.week} games · Stats updated through week ${through} · ` +
    `Refreshed ${timeText(state.index.updated_at)}`;

  const weeksWord = through === 1 ? 'week' : 'weeks';
  $('sample-warning').innerHTML = through < SMALL_SAMPLE_WEEKS
    ? `<strong>Very small sample:</strong> these stats cover only ${through} ${weeksWord} of games, so ranks can swing a lot from week to week. Treat early-season edges with caution.`
    : `<strong>Small-sample reminder:</strong> stats cover ${through} ${weeksWord}. A single game still moves ranks, especially red zone, turnover, and rushing stats.`;
}

/**
 * Draw every section for the current selection.
 * @returns {void}
 */
function render() {
  const errorBox = $('error-box');
  if (state.view === 'rankings') {
    errorBox.classList.add('hidden');
    renderRankings();
    return;
  }
  if (state.view === 'overview') {
    errorBox.classList.add('hidden');
    renderOverview();
    return;
  }
  if (state.view === 'fantasy') {
    errorBox.classList.add('hidden');
    renderFantasy();
    return;
  }
  const { away, home, game } = currentSelection();
  if (away === home) {
    errorBox.textContent = 'Pick two different teams.';
    errorBox.classList.remove('hidden');
    $('matchup').classList.add('hidden');
    return;
  }
  errorBox.classList.add('hidden');
  $('matchup').classList.remove('hidden');

  renderGameCard(away, home, game);
  renderGameScript(away, home, game);
  renderInjuries(away, home);
  renderWeather(game);
  renderLinesCard(away, home, game);
  renderComposite(away, home, game);
  renderContext(away, home, game);
  $('away-matchup').innerHTML = matchupTableHtml(away, home);
  $('home-matchup').innerHTML = matchupTableHtml(home, away);
  renderGlossary();
}

/**
 * Game header: teams, kickoff, and the final result once played.
 * @param {string} away - Away team abbreviation.
 * @param {string} home - Home team abbreviation.
 * @param {object|null} game - Scheduled game, or null for a custom matchup.
 * @returns {void}
 */
function renderGameCard(away, home, game) {
  let meta = 'Custom matchup: these teams are not scheduled to play each other this week.';
  let final = '';
  if (game) {
    meta = `Week ${game.week} · ${kickoffText(game)}`;
    if (isFinal(game)) final = `<div class="final-line">${resultHtml(game)}</div>`;
  }
  if (state.snapshot.backfilled) {
    meta += ' · This week was rebuilt after it was played, using stats from before the games.';
  }
  $('game-card').innerHTML = `
    <div class="game-title">${teamBadge(away)} <span class="at">@</span> ${teamBadge(home)}${game ? starButton(game.game_id, true) : ''}</div>
    <div class="meta">${esc(meta)}</div>${final}`;
  $('game-card').querySelector('.star-btn')?.addEventListener('click', () => {
    toggleStar(game.game_id);
    renderGameCard(away, home, game);
  });
}

/**
 * League mean and standard deviation of one stat column in the current snapshot.
 * @param {string} side - "offense" or "defense".
 * @param {string} stat - Stat key, e.g. "pass_epa".
 * @returns {{mean: number, sd: number}} Spread of the stat across teams (sample SD).
 */
function statSpread(side, stat) {
  const snap = state.snapshot;
  snap.spreadCache = snap.spreadCache || {};
  const key = `${side}.${stat}`;
  if (!snap.spreadCache[key]) {
    const values = Object.values(snap[side]).map((t) => t[stat]).filter((v) => v != null);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / (values.length - 1);
    snap.spreadCache[key] = { mean, sd: Math.sqrt(variance) };
  }
  return snap.spreadCache[key];
}

/**
 * Matchup score for one game script area (positive = the offense should excel).
 * @param {object} area - Entry from SCRIPT_AREAS.
 * @param {string} off - Offense team abbreviation.
 * @param {string} def - Defense team abbreviation.
 * @returns {number|null} Average of the offense and defense z-scores, or null if data is missing.
 */
function areaScore(area, off, def) {
  const scores = area.stats.map((stat) => {
    const o = state.snapshot.offense[off]?.[stat];
    const d = state.snapshot.defense[def]?.[stat];
    if (o == null || d == null) return null;
    const os = statSpread('offense', stat);
    const ds = statSpread('defense', stat);
    return area.sign * ((o - os.mean) / os.sd + (d - ds.mean) / ds.sd) / 2;
  }).filter((s) => s != null);
  return scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
}

/**
 * Projected total plays in a game: each offense's plays per game averaged with
 * the plays per game the opposing defense faces (offense pace only if missing).
 * @param {string} away - Away team abbreviation.
 * @param {string} home - Home team abbreviation.
 * @returns {number|null} Projected plays for both teams combined.
 */
function gamePace(away, home) {
  const { offense, defense } = state.snapshot;
  const side = (off, def) => {
    const o = offense[off]?.plays_per_game;
    const d = defense[def]?.plays_per_game ?? o;
    return o == null ? null : (o + d) / 2;
  };
  const a = side(away, home);
  const h = side(home, away);
  return a == null || h == null ? null : a + h;
}

/**
 * Projected pace for every possible pairing of teams in the current snapshot,
 * used to judge whether a matchup is unusually fast or slow.
 * @returns {number[]} One projected play total per pairing.
 */
function allPairingPaces() {
  const snap = state.snapshot;
  if (!snap.paceCache) {
    const abbrs = Object.keys(snap.teams);
    snap.paceCache = abbrs.flatMap((a) => abbrs.filter((h) => h !== a).map((h) => gamePace(a, h)))
      .filter((p) => p != null);
  }
  return snap.paceCache;
}

/**
 * Game script calls (excel/struggle with confidence) and fantasy angles for one offense.
 * @param {string} off - Offense team abbreviation.
 * @param {string} def - Defense team abbreviation.
 * @returns {{excel: string[], struggle: string[], fantasy: string[]}} HTML list items.
 */
function scriptCalls(off, def) {
  const result = { excel: [], struggle: [], fantasy: [] };
  SCRIPT_AREAS.forEach((area) => {
    const score = areaScore(area, off, def);
    if (score == null) return;
    const size = Math.abs(score);
    let level = null;
    if (size >= area.strong) level = { name: 'Strong', cls: 'strong', hit: area.strongHit };
    else if (area.lean != null && size >= area.lean) level = { name: 'Lean', cls: 'lean', hit: area.leanHit };
    if (!level) return;

    const excels = score > 0;
    const primary = STATS.find((s) => s.key === area.stats[0]);
    const offRank = state.snapshot.offense[off]?.[`${primary.key}_rank`];
    const defRank = state.snapshot.defense[def]?.[`${primary.key}_rank`];
    const ranks = offRank && defRank
      ? ` <span class="meta">(${esc(primary.label)}: offense ${ordinal(offRank)}, ${esc(def)} defense ${ordinal(defRank)})</span>`
      : '';
    const item = `<span class="chip ${level.cls}">${level.name}</span> <strong>${esc(area.label)}:</strong> ` +
      `${esc(excels ? area.excel : area.struggle)}.${ranks} ` +
      `<span class="meta">Right in ${level.hit}% of similar past matchups.</span>`;
    (excels ? result.excel : result.struggle).push(item);
    const angle = (excels ? area.fantasyExcel : area.fantasyStruggle).replace('{def}', def);
    result.fantasy.push(`${esc(angle)} <span class="meta">(${level.name.toLowerCase()})</span>`);
  });
  return result;
}

/**
 * Game script card: where each offense should excel or struggle, fantasy angles,
 * and pace / game-flow notes.
 * @param {string} away - Away team abbreviation.
 * @param {string} home - Home team abbreviation.
 * @param {object|null} game - Scheduled game (for the spread), or null for a custom matchup.
 * @returns {void}
 */
function renderGameScript(away, home, game) {
  const { offense, defense } = state.snapshot;
  const notes = [];
  const sideHtml = (off, def) => {
    const calls = scriptCalls(off, def);
    const list = (items, empty) => (items.length ? `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>` : `<p class="none">${empty}</p>`);
    return `<div class="script-side">
      <h3>${teamBadge(off, false)} offense vs ${esc(team(def).nick)} defense</h3>
      <h4>Should excel</h4>${list(calls.excel, 'No clear strengths in this matchup.')}
      <h4>Should struggle</h4>${list(calls.struggle, 'No clear weaknesses in this matchup.')}
      <h4>Fantasy angle</h4>${list(calls.fantasy, 'No strong angle from these stats.')}
    </div>`;
  };

  const projected = gamePace(away, home);
  if (projected != null) {
    const all = allPairingPaces();
    const share = all.filter((p) => p < projected).length / all.length;
    const diff = projected - all.reduce((a, b) => a + b, 0) / all.length;
    if (share >= 1 - PACE_TAIL) {
      notes.push(`<strong>Pace:</strong> one of the fastest projected matchups (about ${diff.toFixed(1)} more plays than average). ` +
        `${PACE_FAST_HIT}% of games projected this fast ran above average. Fantasy: extra volume for both teams.`);
    } else if (share <= PACE_TAIL) {
      notes.push(`<strong>Pace:</strong> one of the slowest projected matchups (about ${(-diff).toFixed(1)} fewer plays than average). ` +
        `${PACE_SLOW_HIT}% of games projected this slow ran below average. Fantasy: less volume for both teams.`);
    } else {
      notes.push('<strong>Pace:</strong> projects close to an average number of plays, so no volume angle.');
    }
  }

  const spread = game ? latestLine(game).spread_line : null;
  if (spread != null && Math.abs(spread) >= BIG_FAVORITE) {
    const fav = spread > 0 ? home : away;
    notes.push(`<strong>Game flow:</strong> the ${esc(team(fav).nick)} are big favorites (${esc(spreadText(spread, away, home))}). ` +
      'Historically, teams favored by 7+ throw only about 1 percentage point less than usual, and underdogs barely change, ' +
      `so expect only a slight lean toward the run. Fantasy: small volume bump for ${esc(fav)} RBs.`);
  }

  $('script-card').innerHTML = `
    <h2>Game script</h2>
    <div class="script-grid">${sideHtml(away, home)}${sideHtml(home, away)}</div>
    ${notes.length ? `<ul class="script-notes">${notes.map((n) => `<li>${n}</li>`).join('')}</ul>` : ''}
    <p class="explain">Calls compare each offense with the opposing defense against league average. Labels and
      percentages come from testing the same method on every game from 2015 to 2025, using only stats from before
      each game. <span class="chip lean">Lean</span> calls were right about 6 times in 10 and
      <span class="chip strong">Strong</span> calls about 7 in 10. Third downs, red zone, and turnovers are left out
      because they're mostly luck from game to game. The test blended in last season's stats during the first six
      weeks; this page uses this season only, so treat early-season calls as less certain than these percentages.</p>
    ${statTables().adjusted ? '<p class="explain">The game script always uses raw stats, because its percentages were tested on them.</p>' : ''}`;
}

/**
 * A team's key injured players from the current snapshot.
 * @param {string} abbr - Team abbreviation.
 * @returns {object[]|null} Player entries (see nfl_injuries.py), or null if the team has no injury data this week.
 */
function teamInjuries(abbr) {
  const teams = state.snapshot.injuries?.teams;
  return teams && teams[abbr] ? teams[abbr] : null;
}

/**
 * Colored chip for an injury status (red = not playing, amber = questionable).
 * @param {string} status - e.g. "Out", "IR", "Questionable".
 * @returns {string} HTML chip.
 */
function injuryChip(status) {
  return `<span class="chip ${INJURY_OUT.includes(status) ? 'def' : 'lean'}">${esc(status)}</span>`;
}

/**
 * One injured player's line in the Key injuries card.
 * @param {object} p - Player entry from the snapshot.
 * @returns {string} HTML list item.
 */
function injuryItemHtml(p) {
  const about = [esc(p.position || p.group)];
  if (p.string) about.push(`usually ${ordinal(p.string)} string`);
  if (p.snap_pct) about.push(`${Math.round(p.snap_pct * 100)}% of snaps`);

  const details = [];
  if (p.injury) details.push(esc(p.injury));
  if (p.practice) details.push(esc(p.practice));
  if (RESERVE_LONG[p.status] && p.reserve_since) {
    let text = `On ${RESERVE_LONG[p.status]} since week ${p.reserve_since}`;
    if (p.return_week) text += `, earliest return week ${p.return_week}`;
    details.push(text);
  }
  if (p.status === INJURY_CARRIED && p.report_week) details.push(`Out in week ${p.report_week}; this week's report isn't filed yet`);
  if (p.games_missed) details.push(`missed the last ${p.games_missed} game${p.games_missed === 1 ? '' : 's'}`);

  const next = p.next_up ? `Next up: ${esc(p.next_up.name)} (${ordinal(p.next_up.string)} string)` : 'Next up: not listed';
  return `<li>${injuryChip(p.status)} <strong>${esc(p.name)}</strong> <span class="inj-about">${about.join(' · ')}</span>
    ${details.length ? `<span class="inj-detail">${details.join(' · ')}</span>` : ''}
    <span class="inj-detail">${next}</span></li>`;
}

/**
 * Fantasy notes from one team's key players who are not expected to play.
 * @param {string} abbr - The injured team.
 * @param {string} opp - Its opponent.
 * @param {object[]} players - The team's injury entries.
 * @returns {string[]} HTML notes.
 */
function injuryFantasyNotes(abbr, opp, players) {
  const out = players.filter((p) => INJURY_OUT.includes(p.status));
  const nick = esc(team(abbr).nick);
  const oppNick = esc(team(opp).nick);
  const nextName = (p) => (p.next_up ? esc(p.next_up.name) : 'the backup');
  const names = (list) => list.map((p) => esc(p.name)).join(', ');
  const endSentence = (text) => (text.endsWith('.') ? text : `${text}.`);
  const group = (g) => out.filter((p) => p.group === g);
  const isOut = (p) => (p.status === INJURY_CARRIED ? `sat last game and may miss this one` : 'is out');
  const notes = [];

  group('QB').forEach((p) => notes.push(`<strong>${nick} QB:</strong> ${esc(p.name)} ${isOut(p)}, so ${nextName(p)} would start. ` +
    `Downgrade ${esc(abbr)} pass catchers and upgrade the ${oppNick} defense (DST).`));
  group('RB').forEach((p) => notes.push(`<strong>${nick} RB:</strong> ${esc(p.name)} ${isOut(p)}. Upgrade ${nextName(p)}, who should get more carries.`));
  const wrs = group('WR');
  if (wrs.length) {
    notes.push(`<strong>${nick} WR:</strong> ${names(wrs)} ${wrs.length === 1 ? 'is' : 'are'} out. ` +
      `More targets for the other ${esc(abbr)} receivers and TE${wrs.length === 1 ? `; ${nextName(wrs[0])} moves into the lineup` : ''}.`);
  }
  group('TE').forEach((p) => notes.push(`<strong>${nick} TE:</strong> ${esc(p.name)} ${isOut(p)}. ${nextName(p)} steps in; small target bump for the ${esc(abbr)} WRs.`));
  const line = group('OL');
  if (line.length >= 2) {
    notes.push(`<strong>${nick} O-line:</strong> ${line.length} starters out (${names(line)}). Expect more pressure on the QB ` +
      `and a weaker run game; small upgrade for the ${oppNick} DST.`);
  } else if (line.length === 1) {
    notes.push(`<strong>${nick} O-line:</strong> ${names(line)} ${isOut(line[0])}. Small downgrade for the ${esc(abbr)} offense.`);
  }
  const rush = [...group('DL'), ...group('LB')];
  if (rush.length) {
    notes.push(`<strong>${nick} front seven:</strong> without ${endSentence(names(rush))} The ${oppNick} QB may get more time and ` +
      `the run game more room; small upgrade for ${esc(opp)} skill players.`);
  }
  const dbs = group('DB');
  if (dbs.length) {
    notes.push(`<strong>${nick} secondary:</strong> without ${endSentence(names(dbs))} Upgrade the ${oppNick} passing game, especially ` +
      `${dbs.length >= 2 ? 'with several starters missing' : 'the receiver facing that spot'}.`);
  }
  return notes;
}

/**
 * Key injuries card: each team's injured starters, who replaces them, and fantasy notes.
 * @param {string} away - Away team abbreviation.
 * @param {string} home - Home team abbreviation.
 * @returns {void}
 */
function renderInjuries(away, home) {
  const card = $('injury-card');
  const inj = state.snapshot.injuries;
  if (!inj || !inj.teams) {
    card.innerHTML = '<h2>Key injuries</h2><p class="meta">No injury data in this week\'s snapshot.</p>';
    return;
  }

  const sideHtml = (abbr) => {
    const players = teamInjuries(abbr);
    let body;
    if (!players) {
      body = '<p class="none">Not playing this week, so no injury report.</p>';
    } else if (!players.length) {
      body = '<p class="none">No key players listed.</p>';
    } else {
      body = ['offense', 'defense'].map((side) => {
        const list = players.filter((p) => p.side === side);
        return list.length ? `<h4>${side === 'offense' ? 'Offense' : 'Defense'}</h4><ul class="inj-list">${list.map(injuryItemHtml).join('')}</ul>` : '';
      }).join('');
    }
    return `<div class="script-side"><h3>${teamBadge(abbr, false)}</h3>${body}</div>`;
  };

  const notes = [
    ...injuryFantasyNotes(away, home, teamInjuries(away) || []),
    ...injuryFantasyNotes(home, away, teamInjuries(home) || []),
  ];
  const status = inj.report_available
    ? 'From the official injury report (teams file Wednesday to Friday; final game statuses come out Friday).'
    : 'This week\'s injury report isn\'t out yet (teams file Wednesday to Friday), so this shows players on IR or PUP ' +
      'and starters who sat last game ("Out last game"). Some of them may return this week.';
  const depth = inj.depth_chart_date ? ` Depth chart as of ${esc(timeText(inj.depth_chart_date))}.` : '';

  card.innerHTML = `
    <h2>Key injuries</h2>
    <div class="script-grid">${sideHtml(away)}${sideHtml(home)}</div>
    ${notes.length ? `<h4 class="inj-notes-title">Fantasy notes</h4><ul class="script-notes">${notes.map((n) => `<li>${n}</li>`).join('')}</ul>` : ''}
    <p class="explain">${status}${depth} Key players are depth chart starters or anyone who has played at least half
      of his side's snaps. "Usually 1st string" is his best spot over the last 3 weeks, since teams often move an
      injured starter down. Free data has no return dates, so the page shows games missed and, for IR or PUP, the
      earliest week he's allowed back (4 games later). Most Questionable players end up playing.</p>`;
}

/**
 * Small injury tags for one team in the weekly overview, e.g. "BAL 2 out".
 * @param {string} abbr - Team abbreviation.
 * @returns {string} HTML chips (empty if nothing to flag).
 */
function injuryTags(abbr) {
  const players = teamInjuries(abbr);
  if (!players) return '';
  const out = players.filter((p) => INJURY_OUT.includes(p.status));
  const questionable = players.length - out.length;
  const chips = [];
  if (out.some((p) => p.group === 'QB')) chips.push(`<span class="chip def big">${esc(abbr)} QB out</span>`);
  if (out.length) chips.push(`<span class="chip def">${esc(abbr)} ${out.length} out</span>`);
  if (questionable) chips.push(`<span class="chip lean">${esc(abbr)} ${questionable} Q</span>`);
  return chips.join(' ');
}

// ----------------------------------------------------------------------
// Weather
// ----------------------------------------------------------------------

/**
 * Days from today to a game day (negative = in the past).
 * @param {string} gameday - "YYYY-MM-DD".
 * @returns {number} Whole days.
 */
function daysFromToday(gameday) {
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  return Math.round((new Date(`${gameday}T12:00:00`) - today) / 86400000);
}

/**
 * The game's stadium and whether it will be played indoors.
 * @param {object} game - Game from the snapshot (stadium_id, roof).
 * @returns {object|null} Stadium {name, lat, lon, roof} plus setting: "indoor",
 *   "open" (weather matters), or "retractable" (roof not decided yet); null if unknown.
 */
function gameVenue(game) {
  const stadium = state.stadiums?.stadiums?.[game.stadium_id];
  if (!stadium) return null;
  let setting = 'open';
  if (stadium.roof === 'dome' || (stadium.roof === 'retractable' && ['closed', 'dome'].includes(game.roof))) setting = 'indoor';
  else if (stadium.roof === 'retractable' && game.roof !== 'open') setting = 'retractable';
  return { ...stadium, setting };
}

/**
 * Roof description for a venue, e.g. "Retractable roof (closed)".
 * @param {object} venue - Output of gameVenue().
 * @param {object} game - Game from the snapshot.
 * @returns {string} Display text.
 */
function venueRoofText(venue, game) {
  if (venue.roof !== 'retractable') return ROOF_TYPE_LABELS[venue.roof];
  if (venue.setting === 'indoor') return 'Retractable roof (closed)';
  if (game.roof === 'open') return 'Retractable roof (open)';
  return 'Retractable roof (opened or closed on game day)';
}

/**
 * Download hourly weather for a list of games in one request.
 * @param {string} source - "forecast" (recent and upcoming games) or "archive" (older games).
 * @param {Array<{game: object, venue: object}>} list - Games and their venues.
 * @returns {Promise<Array<object>>} One Open-Meteo result per game, in the same order.
 */
async function fetchWeather(source, list) {
  const dates = list.map(({ game }) => game.gameday).sort();
  const end = new Date(`${dates[dates.length - 1]}T12:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  const hourly = ['temperature_2m', 'precipitation', 'rain', 'snowfall', 'weather_code', 'wind_speed_10m', 'wind_gusts_10m'];
  if (source === 'forecast') hourly.push('precipitation_probability', 'showers');
  const params = new URLSearchParams({
    latitude: list.map(({ venue }) => venue.lat).join(','),
    longitude: list.map(({ venue }) => venue.lon).join(','),
    start_date: dates[0],
    end_date: end.toISOString().slice(0, 10),
    hourly: hourly.join(','),
    timezone: 'America/New_York',
    wind_speed_unit: 'mph',
    temperature_unit: 'fahrenheit',
    precipitation_unit: 'inch',
  });
  const response = await fetch(`${source === 'forecast' ? WEATHER_FORECAST_URL : WEATHER_ARCHIVE_URL}?${params}`);
  if (!response.ok) throw new Error(`weather service error, HTTP ${response.status}`);
  const data = await response.json();
  return Array.isArray(data) ? data : [data];
}

/**
 * Summarize the weather from kickoff through the next few hours.
 * @param {object} result - One Open-Meteo result (hourly arrays, Eastern time).
 * @param {object} game - Game with gameday and gametime ("HH:MM" Eastern).
 * @returns {object|null} { temp (°F at kickoff), code (worst weather code), wind (average mph),
 *   gust (strongest mph), rain and snow (inches over the game), chance (max % chance of rain or snow, null for archive) }.
 */
function summarizeWeather(result, game) {
  const h = result?.hourly;
  if (!h) return null;
  const start = h.time.indexOf(`${game.gameday}T${game.gametime.slice(0, 2)}:00`);
  if (start < 0) return null;
  const hours = [...Array(WEATHER_GAME_HOURS).keys()].map((i) => start + i).filter((i) => i < h.time.length);
  const vals = (key) => hours.map((i) => h[key]?.[i]).filter((v) => v != null);
  const sum = (list) => list.reduce((a, b) => a + b, 0);
  const temps = vals('temperature_2m');
  if (!temps.length) return null;
  const winds = vals('wind_speed_10m');
  const gusts = vals('wind_gusts_10m');
  const codes = vals('weather_code');
  const chances = vals('precipitation_probability');
  const round2 = (x) => Math.round(x * 100) / 100;
  const wind = winds.length ? sum(winds) / winds.length : 0;
  return {
    temp: temps[0],
    code: codes.length ? Math.max(...codes) : null,
    wind,
    gust: Math.max(wind, ...gusts),   // the model's gust can come out below its average wind
    rain: round2(sum(vals('rain')) + sum(vals('showers'))),
    snow: round2(sum(vals('snowfall'))),
    chance: chances.length ? Math.max(...chances) : null,
  };
}

/**
 * Load weather for every outdoor or retractable-roof game in a snapshot, then redraw.
 * Results are kept for WEATHER_REFRESH_MIN minutes; calling again sooner does nothing.
 * @param {object} snap - Weekly snapshot.
 * @returns {Promise<void>}
 */
async function loadWeather(snap) {
  if (!state.stadiums || !snap) return;
  const week = snap.week;
  const cached = state.weather[week];
  if (cached && (cached.status === 'loading' || Date.now() - cached.fetchedAt < WEATHER_REFRESH_MIN * 60000)) return;

  const entry = { status: 'loading', games: cached?.games || {}, fetchedAt: Date.now() };
  state.weather[week] = entry;
  const groups = { forecast: [], archive: [] };
  snap.games.forEach((game) => {
    const venue = gameVenue(game);
    const days = daysFromToday(game.gameday);
    if (!venue || venue.setting === 'indoor' || !game.gametime || days > WEATHER_FORECAST_DAYS) return;
    groups[days < -WEATHER_ARCHIVE_AFTER ? 'archive' : 'forecast'].push({ game, venue });
  });
  try {
    await Promise.all(Object.entries(groups).filter(([, list]) => list.length).map(async ([source, list]) => {
      const results = await fetchWeather(source, list);
      list.forEach(({ game }, i) => {
        const w = summarizeWeather(results[i], game);
        if (w && isFinal(game)) w.chance = null;   // finished games: what fell, not the chance
        entry.games[game.game_id] = w;
      });
    }));
    entry.status = 'done';
  } catch (error) {
    entry.status = 'error';
    entry.error = error.message;
  }
  entry.fetchedAt = Date.now();
  if (state.view === 'overview') renderOverview();
  else if (state.snapshot?.week === week && state.view !== 'rankings') render();
}

/**
 * The loaded weather summary for a game (null while loading or if unavailable).
 * @param {object} game - Game from the snapshot.
 * @returns {object|null} Output of summarizeWeather().
 */
function gameWeather(game, week = state.snapshot?.week) {
  return state.weather[week]?.games?.[game.game_id] || null;
}

/**
 * Which weather alerts apply (open-air games only).
 * @param {object|null} w - Output of summarizeWeather().
 * @param {object|null} venue - Output of gameVenue().
 * @returns {{wind: boolean, rain: boolean, snow: boolean}} snow is a note, not an alert.
 */
function weatherFlags(w, venue) {
  if (!w || venue?.setting !== 'open') return { wind: false, rain: false, snow: false };
  const likely = w.chance == null || w.chance >= WEATHER_RAIN_CHANCE;
  return {
    wind: w.wind >= WEATHER_WIND_ALERT || w.gust >= WEATHER_GUST_ALERT,
    rain: w.rain >= WEATHER_RAIN_ALERT && likely,
    snow: w.snow >= WEATHER_SNOW_NOTE && likely,
  };
}

/**
 * Weather tier for a team's expected starter (from the snapshot or qb_traits.json).
 * @param {string} abbr - Team abbreviation.
 * @param {object} [snap=state.snapshot] - Weekly snapshot.
 * @returns {"weather_sensitive"|"neutral"|"weather_proof"}
 */
function weatherTierFor(abbr, snap = state.snapshot) {
  const q = snap?.qb?.teams?.[abbr];
  if (q?.weather_tier) return q.weather_tier;
  const byId = state.qbTraits?.byId || {};
  const byName = state.qbTraits?.byName || {};
  if (q?.starter_id && byId[q.starter_id]) return byId[q.starter_id];
  if (q?.starter && byName[String(q.starter).toLowerCase()]) return byName[String(q.starter).toLowerCase()];
  return 'neutral';
}

/**
 * Whether at least one starter is tagged weather_sensitive (stricter under filter).
 * @param {object} game - Game with away_team / home_team.
 * @param {object} [snap=state.snapshot] - Weekly snapshot for those teams' QBs.
 * @returns {boolean}
 */
function hasWeatherSensitiveQb(game, snap = state.snapshot) {
  return [game.away_team, game.home_team].some((t) => weatherTierFor(t, snap) === 'weather_sensitive');
}

/**
 * Historical under record for a game's weather alerts (wind, rain, or both).
 * Uses the sensitive-QB rates when the under chip is allowed.
 * @param {{wind: boolean, rain: boolean}} flags - Output of weatherFlags().
 * @param {boolean} [sensitive=true] - Use the weather_sensitive starter subset.
 * @returns {object|null} { games, under (%), points?, units?, what } or null when there's no alert.
 */
function underHistory(flags, sensitive = true) {
  const h = WEATHER_HISTORY;
  const src = sensitive ? h.sensitive : h;
  if (flags.wind && flags.rain) {
    return { ...src.both, what: 'strong wind and rain with a weather-sensitive QB' };
  }
  if (flags.wind) {
    return {
      ...src.wind,
      what: `${WEATHER_WIND_ALERT}+ mph wind or ${WEATHER_GUST_ALERT}+ mph gusts with a weather-sensitive QB`,
    };
  }
  if (flags.rain) {
    return {
      ...src.rain,
      what: `${WEATHER_RAIN_ALERT.toFixed(2)}+ inches of rain with a weather-sensitive QB`,
    };
  }
  return null;
}

/**
 * Plain-English name for an Open-Meteo weather code.
 * @param {number|null} code - WMO weather code.
 * @returns {string} e.g. "Partly cloudy".
 */
function weatherDesc(code) {
  if (code == null) return '—';
  return (WEATHER_CODES.find(([max]) => code <= max) || [0, '—'])[1];
}

/**
 * One-line weather summary for the weekly overview, e.g. "58°F · wind 12–24 mph · 40% rain".
 * @param {object} game - Game from the snapshot.
 * @returns {string} Plain text ('' when there's nothing to show).
 */
function weatherLine(game) {
  const venue = gameVenue(game);
  if (!venue) return '';
  if (venue.setting === 'indoor') return 'Indoors';
  if (venue.setting === 'retractable') return 'Retractable roof';
  const w = gameWeather(game);
  if (!w) {
    if (daysFromToday(game.gameday) > WEATHER_FORECAST_DAYS) return 'Forecast not out yet';
    return state.weather[state.snapshot.week]?.status === 'loading' ? 'Weather loading…' : '';
  }
  const wind = Math.round(w.wind);
  const gust = Math.round(w.gust);
  const parts = [`${Math.round(w.temp)}°F`, gust > wind ? `wind ${wind}–${gust} mph` : `wind ${wind} mph`];
  if (w.snow >= 0.05) parts.push(`snow ${w.snow.toFixed(1)} in`);
  else if (w.chance != null && w.chance >= 20) parts.push(`${w.chance}% rain`);
  else if (w.chance == null && w.rain >= 0.01) parts.push(`rain ${w.rain.toFixed(2)} in`);
  return parts.join(' · ');
}

/**
 * Weather alert chips for the weekly overview.
 * @param {object} game - Game from the snapshot.
 * @returns {string} HTML chips (empty if no alert).
 */
function weatherTags(game) {
  const flags = weatherFlags(gameWeather(game), gameVenue(game));
  const chips = [];
  if (flags.wind) chips.push('<span class="chip def big">Wind alert</span>');
  if (flags.rain) chips.push('<span class="chip def big">Rain alert</span>');
  if (flags.snow) chips.push('<span class="chip lean">Snow</span>');
  if ((flags.wind || flags.rain) && hasWeatherSensitiveQb(game)) {
    chips.push('<span class="chip lean">Sensitive QB</span>');
  }
  return chips.join(' ');
}

/**
 * "Under %" chip when a weather alert hits and at least one starter is weather_sensitive.
 * @param {object} game - Game from the snapshot.
 * @returns {string} HTML chip ('' when the stricter filter does not apply).
 */
function underChip(game) {
  const flags = weatherFlags(gameWeather(game), gameVenue(game));
  if (!(flags.wind || flags.rain) || !hasWeatherSensitiveQb(game)) return '';
  const under = underHistory(flags, true);
  if (!under) return '';
  const units = under.units != null ? ` · ${under.units > 0 ? '+' : ''}${under.units}u at -110` : '';
  return `<span class="sub"><span class="chip under" title="In past games with ${esc(under.what)}, the under hit ${under.under}% of the time${units}">Under ${under.under}%</span></span>`;
}

/**
 * Traffic-light tier for weather-under interest on the weekly overview.
 * Aligned with the Under % chip and the system hunt: wind is the main driver;
 * green is only the actionable "sensitive QB + wind" spots (optionally with rain).
 * @param {object} game - Game from the snapshot.
 * @returns {"green"|"yellow"|"red"|null} null when there's no wind/rain alert.
 */
function weatherUnderLight(game) {
  const flags = weatherFlags(gameWeather(game), gameVenue(game));
  if (!flags.wind && !flags.rain) return null;
  const sensitive = hasWeatherSensitiveQb(game);
  // Green: weather-sensitive starter + wind (Under chip games where wind is involved).
  // These were the best ROI group in backtests (~65% under, ~+23% ROI).
  if (flags.wind && sensitive) return 'green';
  // Yellow: still historically +EV, but not the top tier —
  // wind without a sensitive QB, or rain-only with a sensitive QB (Under chip, no wind).
  if (flags.wind || (flags.rain && sensitive)) return 'yellow';
  // Red: rain-only, no sensitive QB — weakest; skip.
  return 'red';
}

/**
 * Weather card: stadium, conditions during the game, alerts, and what similar weather did historically.
 * @param {object|null} game - Scheduled game, or null for a custom matchup.
 * @returns {void}
 */
function renderWeather(game) {
  const card = $('weather-card');
  if (!game) {
    card.innerHTML = '<h2>Weather</h2><p class="meta">No weather: this matchup is not on the schedule this week.</p>';
    return;
  }
  const venue = gameVenue(game);
  if (!venue) {
    card.innerHTML = '<h2>Weather</h2><p class="meta">Stadium not found, so no weather.</p>';
    return;
  }
  const where = `<p class="meta"><strong>${esc(venue.name)}</strong> · ${esc(venueRoofText(venue, game))}</p>`;
  if (venue.setting === 'indoor') {
    card.innerHTML = `<h2>Weather</h2>${where}<p class="explain">Played indoors, so weather won't affect this game.</p>`;
    return;
  }

  const final = isFinal(game);
  const title = final ? 'Weather during the game' : 'Weather forecast';
  const entry = state.weather[state.snapshot.week];
  const w = gameWeather(game);
  if (!w) {
    let msg = 'Loading the weather…';
    if (daysFromToday(game.gameday) > WEATHER_FORECAST_DAYS) msg = `Forecasts reach about ${WEATHER_FORECAST_DAYS + 1} days ahead, so check back closer to kickoff.`;
    else if (entry?.status === 'error') msg = `Couldn't load the weather (${esc(entry.error)}). It will try again in a few minutes.`;
    else if (entry?.status === 'done') msg = 'No weather data for this game.';
    card.innerHTML = `<h2>${title}</h2>${where}<p class="meta">${msg}</p>`;
    return;
  }

  const flags = weatherFlags(w, venue);
  const rainTile = w.chance != null
    ? `<div class="value">${w.chance}% chance</div><div class="detail">${w.rain.toFixed(2)} in expected during the game</div>`
    : `<div class="value">${w.rain.toFixed(2)} in</div><div class="detail">during the game</div>`;
  const tiles = `
    <div class="tiles">
      <div class="tile"><div class="label">Conditions</div><div class="value">${esc(weatherDesc(w.code))}, ${Math.round(w.temp)}°F</div>
        <div class="detail">Temperature at kickoff</div></div>
      <div class="tile${flags.wind ? ' alert' : ''}"><div class="label">Wind</div><div class="value">${Math.round(w.wind)} mph</div>
        <div class="detail">Gusts up to ${Math.round(w.gust)} mph</div></div>
      <div class="tile${flags.rain ? ' alert' : ''}"><div class="label">${w.chance != null ? 'Rain or snow' : 'Rain'}</div>${rainTile}</div>
      ${w.snow > 0 ? `<div class="tile"><div class="label">Snow</div><div class="value">${w.snow.toFixed(1)} in</div><div class="detail">during the game</div></div>` : ''}
    </div>`;

  const h = WEATHER_HISTORY;
  const sensitive = hasWeatherSensitiveQb(game);
  const sensitiveNames = [game.away_team, game.home_team]
    .filter((t) => weatherTierFor(t) === 'weather_sensitive')
    .map((t) => teamQb(t)?.starter || t);
  const alerts = [];
  if (flags.wind) {
    alerts.push(`<strong>Wind alert:</strong> ${final ? 'wind averaged' : 'forecast wind of'} ${Math.round(w.wind)} mph with gusts up to
      ${Math.round(w.gust)} mph. In 2016–2025, open-air games with ${WEATHER_WIND_ALERT}+ mph wind or ${WEATHER_GUST_ALERT}+ mph gusts went
      under the closing total ${h.wind.under}% of the time (${h.wind.games} games), scoring ${h.wind.points} points below it on average.`);
  }
  if (flags.rain) {
    alerts.push(`<strong>Rain alert:</strong> about ${w.rain.toFixed(2)} inches of rain ${final ? 'fell' : 'expected'} during the game${w.chance != null ? ` (${w.chance}% chance)` : ''}.
      In 2016–2025, games with ${WEATHER_RAIN_ALERT.toFixed(2)}+ inches of rain went under the closing total ${h.rain.under}% of the time
      (${h.rain.games} games), scoring ${h.rain.points} points below it on average.`);
  }
  const notes = [];
  if (flags.snow) {
    notes.push(`<strong>Snow:</strong> about ${w.snow.toFixed(1)} inches ${final ? 'fell' : 'expected'} during the game. Snow games are rare
      (${h.snow.games} with ${WEATHER_SNOW_NOTE}+ inches since 2015) and went under only ${h.snow.under}% of the time, so snow isn't an alert by itself.`);
  }
  if (venue.setting === 'retractable') {
    notes.push('This stadium has a retractable roof, which is usually closed in bad or cold weather, so no alerts are shown. The forecast applies only if the roof is open.');
  }
  if ((flags.wind || flags.rain) && sensitiveNames.length) {
    notes.push(`<strong>Weather-sensitive QB:</strong> ${esc(sensitiveNames.join(', '))} —
      unders are tagged only when wind/rain hits <em>and</em> at least one starter is in the weather-sensitive tier
      (smaller-arm / small-hand proxies; Josh Allen–type arms are weather-proof).`);
  } else if (flags.wind || flags.rain) {
    notes.push(`<strong>No Under tag:</strong> weather alerts still show, but the Under % chip needs a weather-sensitive
      starter. Strong-armed QBs (weather-proof) are treated as less affected.`);
  }

  const under = (flags.wind || flags.rain) && sensitive ? underHistory(flags, true) : null;
  let underNote = '';
  if (under) {
    const total = latestLine(game).total_line;
    let outcome = '';
    if (final && total != null) {
      const points = game.home_score + game.away_score;
      outcome = ` This game finished with ${points} points: ${points < total ? 'the under hit' : points > total ? 'the over hit' : 'a push'}.`;
    }
    underNote = `<div class="under-note"><strong>Under note:</strong> in games with ${under.what}, the under has hit more often
      than not: ${under.under}% of ${under.games} open-air games since 2015, scoring ${under.points} points below the total on
      average.${total != null ? ` This game's total ${final ? 'was' : 'is'} ${total}.` : ''}${outcome}${final ? '' : ' Not a sure thing: the total may already include the forecast.'}</div>`;
  }

  card.innerHTML = `
    <h2>${title}</h2>
    ${where}
    ${tiles}
    ${alerts.map((a) => `<div class="weather-alert">${a}</div>`).join('')}
    ${underNote}
    ${notes.map((n) => `<p class="explain">${n}</p>`).join('')}
    <p class="explain">${final ? 'Weather that happened' : 'Forecast'} for kickoff through the next ${WEATHER_GAME_HOURS - 1} hours, from
      <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>${final ? '' : `, checked ${esc(timeText(new Date(entry.fetchedAt).toISOString()))}`}.
      ${final ? '' : 'Forecasts more than 2–3 days out often change. '}Alerts: ${WEATHER_WIND_ALERT}+ mph wind or ${WEATHER_GUST_ALERT}+ mph
      gusts, or ${WEATHER_RAIN_ALERT.toFixed(2)}+ inches of rain likely (${WEATHER_RAIN_CHANCE}%+ chance), open-air games only. All open-air games
      went under about ${h.openAirUnder}% of the time. The history uses the weather that actually happened, and the betting total
      usually moves with the forecast, so check Line movement to see if it already dropped.</p>`;
}

/**
 * Describe a final score against the last recorded spread and total.
 * @param {object} game - A game with final scores.
 * @returns {string} HTML sentence(s) about the result.
 */
function resultHtml(game) {
  const { away_team: away, home_team: home, away_score: awayPts, home_score: homePts } = game;
  const margin = homePts - awayPts;
  const winner = margin > 0 ? home : away;
  const parts = [`<strong>Final: ${esc(away)} ${awayPts}, ${esc(home)} ${homePts}</strong>` +
    (margin === 0 ? ' (tie).' : ` (${esc(winner)} won by ${Math.abs(margin)}).`)];

  const line = latestLine(game);
  if (line.spread_line != null) {
    const ats = margin - line.spread_line;
    const covered = ats > 0 ? `${home} covered` : ats < 0 ? `${away} covered` : 'Push';
    parts.push(`Spread ${esc(spreadText(line.spread_line, away, home))}: ${esc(covered)}.`);
  }
  if (line.total_line != null) {
    const total = homePts + awayPts;
    const ou = total > line.total_line ? 'Over' : total < line.total_line ? 'Under' : 'Push';
    parts.push(`Total ${total} vs ${line.total_line}: ${ou}.`);
  }
  return parts.join(' ');
}

/**
 * Betting lines (spread, total, moneylines) and how they moved this week.
 * @param {string} away - Away team abbreviation.
 * @param {string} home - Home team abbreviation.
 * @param {object|null} game - Scheduled game, or null for a custom matchup.
 * @returns {void}
 */
function renderLinesCard(away, home, game) {
  const card = $('lines-card');
  if (!game) {
    card.innerHTML = '<h2>Betting lines</h2><p class="meta">No lines: this matchup is not on the schedule this week.</p>';
    return;
  }
  const line = latestLine(game);
  const homeChance = homeWinChance(line);
  const chanceText = homeChance == null ? '—'
    : `${esc(away)} ${pct(1 - homeChance, 0)} · ${esc(home)} ${pct(homeChance, 0)}`;

  card.innerHTML = `
    <h2>Betting lines</h2>
    <div class="tiles">
      <div class="tile"><div class="label">Spread</div><div class="value">${esc(spreadText(line.spread_line, away, home))}</div></div>
      <div class="tile"><div class="label">Total (over/under)</div><div class="value">${line.total_line ?? '—'}</div></div>
      <div class="tile"><div class="label">Moneylines</div>
        <div class="value">${esc(away)} ${fmtMoneyline(line.away_moneyline)} · ${esc(home)} ${fmtMoneyline(line.home_moneyline)}</div></div>
      <div class="tile"><div class="label">Market win chance</div><div class="value">${chanceText}</div>
        <div class="detail">From the moneylines, with the sportsbook's cut removed</div></div>
    </div>
    <h2 style="margin-top:16px">Line movement</h2>
    ${lineMovementHtml(game)}`;
}

/**
 * Plain-English notes on how a game's lines moved since first recorded.
 * @param {object} game - Scheduled game with a line_history list.
 * @returns {string} HTML list of movement notes plus a history table.
 */
function lineMovementHtml(game) {
  const history = game.line_history || [];
  if (!history.length) return '<p class="meta">No lines recorded.</p>';
  const first = history[0];
  const last = history[history.length - 1];
  const { away_team: away, home_team: home } = game;

  if (history.length === 1) {
    const note = first.note
      ? `${first.note}, so there's no movement to show.`
      : `First recorded ${timeText(first.time)}. Run the script again later in the week to track changes.`;
    return `<p class="meta">${esc(note)}</p>`;
  }

  const notes = [];
  if (first.spread_line != null && last.spread_line != null && first.spread_line !== last.spread_line) {
    const delta = last.spread_line - first.spread_line;
    const toward = `the ${team(delta > 0 ? home : away).nick}`;
    let text = `Spread moved ${Math.abs(delta)} point${Math.abs(delta) === 1 ? '' : 's'} toward ${toward} ` +
      `(${spreadText(first.spread_line, away, home)} → ${spreadText(last.spread_line, away, home)}). ` +
      `The market now rates ${toward} stronger than it first did; common reasons are injury or lineup news, or heavy betting on ${toward}.`;
    const crossed = [3, 7].filter((k) => [k, -k].some((n) =>
      Math.min(first.spread_line, last.spread_line) < n && Math.max(first.spread_line, last.spread_line) > n));
    if (crossed.length) {
      text += ` It crossed ${crossed.join(' and ')}, ${crossed.length === 1 ? 'a key number' : 'both key numbers'}: ` +
        'many NFL games are decided by exactly 3 or 7 points, so moves through them matter more than other half-points.';
    }
    notes.push(text);
  }
  if (first.total_line != null && last.total_line != null && first.total_line !== last.total_line) {
    const delta = last.total_line - first.total_line;
    notes.push(delta > 0
      ? `Total rose ${delta} (${first.total_line} → ${last.total_line}). The market expects more scoring; common reasons are a better weather forecast, an offensive starter returning, or betting on the over.`
      : `Total fell ${-delta} (${first.total_line} → ${last.total_line}). The market expects less scoring; common reasons are wind or rain in the forecast, offensive injuries, or betting on the under.`);
  }
  const before = homeWinChance(first);
  const after = homeWinChance(last);
  if (before != null && after != null && Math.abs(after - before) >= 0.01) {
    notes.push(`The ${team(home).nick}' market win chance went from ${pct(before, 0)} to ${pct(after, 0)} ` +
      `(moneylines ${fmtMoneyline(first.home_moneyline)} → ${fmtMoneyline(last.home_moneyline)}).`);
  }
  if (!notes.length) notes.push('Lines changed only slightly (moneyline juice), with no meaningful movement.');

  const rows = history.map((h) => `<tr><td>${esc(timeText(h.time))}</td>
    <td>${esc(spreadText(h.spread_line, away, home))}</td><td class="num">${h.total_line ?? '—'}</td>
    <td class="num">${fmtMoneyline(h.away_moneyline)} / ${fmtMoneyline(h.home_moneyline)}</td></tr>`).join('');

  return `<ul class="moves">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
    <details style="margin-top:10px"><summary>Every recorded line (${history.length})</summary>
      <div class="table-scroll"><table>
        <thead><tr><th>Recorded</th><th>Spread</th><th class="num">Total</th><th class="num">ML (${esc(away)} / ${esc(home)})</th></tr></thead>
        <tbody>${rows}</tbody></table></div></details>`;
}

/**
 * Calculate both offenses' composites (average of offense EPA/play and
 * opposing defense EPA/play allowed) from one pair of offense/defense tables.
 * @param {string} away - Away team abbreviation.
 * @param {string} home - Home team abbreviation.
 * @param {object} offense - Offense table (raw or opponent-adjusted).
 * @param {object} defense - Defense table (raw or opponent-adjusted).
 * @returns {object} { sides: [away side, home side], better, diff } where each
 *   side has off, def, o, d, oRank, dRank, value; better is the side with the
 *   higher composite and diff is home minus away (null if data is missing).
 */
function compositeSides(away, home, offense, defense) {
  const sides = [[away, home], [home, away]].map(([off, def]) => {
    const o = offense[off]?.epa_per_play;
    const d = defense[def]?.epa_per_play;
    return {
      off, def, o, d,
      oRank: offense[off]?.epa_per_play_rank ?? null,
      dRank: defense[def]?.epa_per_play_rank ?? null,
      value: o == null || d == null ? null : (o + d) / 2,
    };
  });
  const [a, h] = sides;
  if (a.value == null || h.value == null) return { sides, better: null, diff: null };
  const diff = h.value - a.value;
  return { sides, better: diff > 0 ? h : a, diff };
}

/**
 * Composite projection, raw and opponent-adjusted side by side.
 * @param {string} away - Away team abbreviation.
 * @param {string} home - Home team abbreviation.
 * @param {object|null} game - Scheduled game (used to compare with a final score).
 * @returns {void}
 */
function renderComposite(away, home, game) {
  const snap = state.snapshot;
  const raw = compositeSides(away, home, snap.offense, snap.defense);
  const adj = hasAdjusted() ? compositeSides(away, home, snap.offense_adj, snap.defense_adj) : null;
  const qbTable = qbOffenseTable();
  const qbComp = qbTable ? compositeSides(away, home, qbTable, snap.defense) : null;
  const weightPct = Math.round((snap.qb?.other_qb_weight ?? 0.25) * 100);

  const qbDetailHtml = (s) => {
    const q = teamQb(s.off);
    if (!q) return 'No starting QB data for this team.';
    if (!qbChanged(s.off)) return `Same as raw: ${esc(q.starter)} has started every game.`;
    let text = `${esc(q.starter)} expected to start`;
    if (q.replaced) text += ` (${esc(q.replaced.name)}: ${esc(q.replaced.status)})`;
    if (q.switch) {
      const [newType, , oldType] = q.switch.split('_');
      text += `. His first start this season: ${signed(q.switch_adj, 2)} added, the typical change when a ${newType} replaces a ${oldType}`;
    } else {
      text += `. Games started by other QBs count ${weightPct}%`;
    }
    const withQb = q.by_qb.map((b) => `${esc(b.name)} (${b.games} game${b.games === 1 ? '' : 's'}) ${signed(b.epa_per_play, 3)}`).join(' · ');
    return `${text}. ${esc(s.off)} offense ${fmtStat(s.o, 'epa')} (${s.oRank == null ? '—' : ordinal(s.oRank)}).
      <br>Offense EPA/play by starter: ${withQb} <em>(small samples)</em>`;
  };

  const valueHtml = (value) => `<span class="${value > 0 ? 'pos' : value < 0 ? 'neg' : ''}">${value == null ? '—' : signed(value, 3)}</span>`;
  const detailHtml = (s) => `${esc(s.off)} offense ${fmtStat(s.o, 'epa')} (${s.oRank == null ? '—' : ordinal(s.oRank)}) ·
    ${esc(s.def)} defense allows ${fmtStat(s.d, 'epa')} (${s.dRank == null ? '—' : ordinal(s.dRank)})`;

  const tiles = raw.sides.map((s, i) => {
    const a = adj?.sides[i];
    const q = qbComp?.sides[i];
    return `
    <div class="tile">
      <div class="label">${esc(team(s.off).nick)} offense vs ${esc(team(s.def).nick)} defense</div>
      <div class="value">${valueHtml(s.value)} <span class="unit">EPA/play</span></div>
      <div class="detail">Raw: ${detailHtml(s)}</div>
      ${a ? `<div class="adj-row"><span class="adj-label">Opponent-adjusted</span> <strong>${valueHtml(a.value)}</strong></div>
      <div class="detail">${detailHtml(a)}</div>` : ''}
      ${q ? `<div class="adj-row"><span class="adj-label">QB-adjusted</span> <strong>${valueHtml(q.value)}</strong></div>
      <div class="detail">${qbDetailHtml(q)}</div>` : ''}
    </div>`;
  }).join('');

  const winner = game && isFinal(game)
    ? (game.home_score > game.away_score ? home : game.home_score < game.away_score ? away : 'tie')
    : null;
  const matchText = (better) => {
    if (!winner) return '';
    if (winner === 'tie') return ' Result: tie.';
    return ` Result: the ${team(winner).nick} won${winner === better.off ? ', matching it' : ', against it'}.`;
  };

  let verdict = '';
  if (raw.better) {
    verdict = Math.abs(raw.diff) < 0.005
      ? 'The two offenses project about the same in this matchup.'
      : `The ${team(raw.better.off).nick}' offense has the stronger matchup by ${Math.abs(raw.diff).toFixed(3)} EPA per play.`;
    verdict += matchText(raw.better);
  }

  let adjVerdict = '';
  if (adj?.better && raw.better) {
    const nick = team(adj.better.off).nick;
    const size = Math.abs(adj.diff).toFixed(3);
    if (Math.abs(adj.diff) < 0.005) adjVerdict = 'Adjusted for opponents, the two offenses project about the same.';
    else if (adj.better.off === raw.better.off) adjVerdict = `Adjusted for opponents, the ${nick}' offense still has the edge, by ${size}.`;
    else adjVerdict = `Adjusted for opponents, the edge flips to the ${nick}' offense, by ${size}.`;
    if (Math.abs(adj.diff) >= 0.005 && adj.better.off !== raw.better.off) adjVerdict += matchText(adj.better);
  }

  let qbVerdict = '';
  if (qbComp?.better && raw.better && (qbChanged(away) || qbChanged(home))) {
    const nick = team(qbComp.better.off).nick;
    const size = Math.abs(qbComp.diff).toFixed(3);
    if (Math.abs(qbComp.diff) < 0.005) qbVerdict = 'Adjusted for starting QBs, the two offenses project about the same.';
    else if (qbComp.better.off === raw.better.off) qbVerdict = `Adjusted for starting QBs, the ${nick}' offense has the edge by ${size}.`;
    else qbVerdict = `Adjusted for starting QBs, the edge flips to the ${nick}' offense, by ${size}.`;
    if (Math.abs(qbComp.diff) >= 0.005 && qbComp.better.off !== raw.better.off) qbVerdict += matchText(qbComp.better);
  }
  const qbNote = qbComp
    ? ` QB-adjusted counts games started by a different QB than this week's expected starter at ${weightPct}%, and adjusts a new starter's first start by the typical change. In a 2017–2025 test it picked winners slightly more often than raw (62.4% vs 61.6%), but like the others it didn't beat the betting spread.`
    : '';

  const adjNote = adj
    ? 'The opponent-adjusted numbers give each team credit or blame for who it has played. They\'re shown for context: in a 2017–2025 test they picked winners slightly less often than the raw numbers.'
    : `Opponent-adjusted numbers appear once teams have ${SOS_MIN_WEEKS} weeks of games.`;

  $('composite-card').innerHTML = `
    <h2>Composite matchup</h2>
    <div class="tiles">${tiles}</div>
    <p class="explain"><strong>${esc(verdict)}</strong>${adjVerdict ? `<br>${esc(adjVerdict)}` : ''}${qbVerdict ? `<br>${esc(qbVerdict)}` : ''}</p>
    <p class="explain">Each number averages how well the offense has moved the ball (EPA per play) with how much the opposing defense usually gives up, so a higher number means that offense should have an easier time. ${esc(adjNote)}${esc(qbNote)}</p>`;
}

/**
 * Context: record vs Pythagorean expectation (luck gap), pace, rest, roof,
 * and strength of schedule.
 * @param {string} away - Away team abbreviation.
 * @param {string} home - Home team abbreviation.
 * @param {object|null} game - Scheduled game, or null for a custom matchup.
 * @returns {void}
 */
function renderContext(away, home, game) {
  const { pythagorean, offense } = state.snapshot;
  const p = (abbr) => pythagorean[abbr] || {};
  const record = (abbr) => {
    const r = p(abbr);
    if (r.games == null) return '—';
    return r.ties ? `${r.wins}-${r.losses}-${r.ties}` : `${r.wins}-${r.losses}`;
  };
  const perGame = (abbr, key) => (p(abbr).games ? (p(abbr)[key] / p(abbr).games).toFixed(1) : '—');
  const luck = (abbr) => (p(abbr).luck_gap == null ? '—' : `${signed(p(abbr).luck_gap * 100, 1)}%`);
  const pace = (abbr) => {
    const o = offense[abbr] || {};
    return o.plays_per_game == null ? '—' : `${o.plays_per_game.toFixed(1)} <span class="rank">${ordinal(o.plays_per_game_rank)} most</span>`;
  };

  const rows = [
    ['Record', record(away), record(home)],
    ['Points per game (scored / allowed)', `${perGame(away, 'pf')} / ${perGame(away, 'pa')}`, `${perGame(home, 'pf')} / ${perGame(home, 'pa')}`],
    ['Actual win %', pct(p(away).win_pct), pct(p(home).win_pct)],
    ['Pythagorean win %', pct(p(away).pythag_win_pct), pct(p(home).pythag_win_pct)],
    ['Luck gap (actual − Pythagorean)', luck(away), luck(home)],
    ['Plays per game (pace)', pace(away), pace(home)],
  ];
  if (game) rows.push(['Rest days', game.away_rest ?? '—', game.home_rest ?? '—']);

  const schedule = state.snapshot.schedule || {};
  const hasSchedule = Object.keys(schedule).length > 0;
  const s = (abbr) => schedule[abbr] || {};
  if (hasSchedule) {
    rows.push(
      ['Schedule faced (opponent strength)', scheduleText(s(away).sos_rank), scheduleText(s(home).sos_rank)],
      ['Defenses its offense has faced', scheduleText(s(away).off_sos_rank), scheduleText(s(home).off_sos_rank)],
      ['Offenses its defense has faced', scheduleText(s(away).def_sos_rank), scheduleText(s(home).def_sos_rank)],
    );
  }

  const venue = game ? gameVenue(game) : null;
  const roof = game ? (venue ? `${venue.name}, ${venueRoofText(venue, game)}` : (ROOF_LABELS[game.roof] || game.roof || 'Unknown')) : null;
  let restNote = '';
  if (game && game.away_rest != null && game.home_rest != null && game.away_rest !== game.home_rest) {
    const days = Math.abs(game.away_rest - game.home_rest);
    const rested = team(game.away_rest > game.home_rest ? away : home).nick;
    restNote = ` The ${rested} have ${days} more day${days === 1 ? '' : 's'} of rest.`;
  }

  $('context-card').innerHTML = `
    <h2>Context</h2>
    <div class="table-scroll"><table>
      <thead><tr><th></th><th class="num">${teamBadge(away, false)}</th><th class="num">${teamBadge(home, false)}</th></tr></thead>
      <tbody>${rows.map(([label, a, h]) => `<tr><td>${esc(label)}</td><td class="num">${a}</td><td class="num">${h}</td></tr>`).join('')}</tbody>
    </table></div>
    ${roof ? `<p class="explain"><strong>Stadium:</strong> ${esc(roof)}.${esc(restNote)}</p>` : ''}
    <p class="explain">Pythagorean win % is the record a team "should" have from its points scored and allowed. A big positive luck gap means it has won more than its scoring suggests (often close games) and may cool off; a big negative gap suggests it's better than its record.</p>
    ${scheduleNotesHtml(away, home, schedule)}`;
}

/**
 * Plain-English strength-of-schedule notes for the context card.
 * Only units whose schedule is near either end (SOS_NOTE_TIER) get a note.
 * @param {string} away - Away team abbreviation.
 * @param {string} home - Home team abbreviation.
 * @param {object} schedule - The snapshot's schedule table (may be empty).
 * @returns {string} HTML paragraphs.
 */
function scheduleNotesHtml(away, home, schedule) {
  if (!Object.keys(schedule).length) {
    return `<p class="explain">Strength of schedule appears once teams have ${SOS_MIN_WEEKS} weeks of games.</p>`;
  }
  const total = Object.keys(state.snapshot.teams).length;
  const notes = [];
  [away, home].forEach((abbr) => {
    const { nick } = team(abbr);
    const offRank = schedule[abbr]?.off_sos_rank;
    const defRank = schedule[abbr]?.def_sos_rank;
    if (offRank != null && offRank > total - SOS_NOTE_TIER) {
      notes.push(`The ${nick} offense has faced the ${scheduleText(offRank, true)} set of defenses, so its numbers may be inflated.`);
    } else if (offRank != null && offRank <= SOS_NOTE_TIER) {
      notes.push(`The ${nick} offense has faced the ${scheduleText(offRank, true)} set of defenses, so it may be better than its numbers show.`);
    }
    if (defRank != null && defRank > total - SOS_NOTE_TIER) {
      notes.push(`The ${nick} defense has faced the ${scheduleText(defRank, true)} set of offenses, so its numbers may be inflated.`);
    } else if (defRank != null && defRank <= SOS_NOTE_TIER) {
      notes.push(`The ${nick} defense has faced the ${scheduleText(defRank, true)} set of offenses, so it may be better than its numbers show.`);
    }
  });
  return `${notes.length ? `<p class="explain"><strong>Schedule check:</strong> ${esc(notes.join(' '))}</p>` : ''}
    <p class="explain">The stat tables show raw numbers unless you switch Stats to Opponent-adjusted. In a 2017–2025 test, adjusting for opponents didn't predict games any better, so raw is the default.</p>`;
}

/**
 * Build one offense-vs-defense comparison table.
 * @param {string} off - Abbreviation of the team on offense.
 * @param {string} def - Abbreviation of the team on defense.
 * @returns {string} HTML for the card contents.
 */
function matchupTableHtml(off, def) {
  const { offense, defense, adjusted } = statTables();
  const o = offense[off] || {};
  const d = defense[def] || {};
  let offEdges = 0;
  let defEdges = 0;
  let bigEdges = 0;

  const rows = STATS.map((stat) => {
    const offRank = o[`${stat.key}_rank`];
    const defRank = d[`${stat.key}_rank`];
    let edge = '<span class="chip even">—</span>';
    let rowClass = '';
    if (offRank != null && defRank != null) {
      const gap = defRank - offRank;  // positive = offense ranks better
      const big = Math.abs(gap) >= BIG_EDGE_GAP;
      if (gap > 0) offEdges += 1;
      if (gap < 0) defEdges += 1;
      if (big) { bigEdges += 1; rowClass = 'big-edge'; }
      edge = gap === 0
        ? '<span class="chip even">Even</span>'
        : `<span class="chip ${gap > 0 ? 'off' : 'def'}${big ? ' big' : ''}">${esc(gap > 0 ? off : def)} +${Math.abs(gap)}</span>`;
      if (offRank <= TOP_TIER && defRank <= TOP_TIER) edge += '<br><span class="chip svs">Strength vs strength</span>';
    }
    return `<tr class="${rowClass}" title="${esc(stat.help)}">
      <td>${esc(stat.label)}</td>
      <td class="num">${fmtStat(o[stat.key], stat.fmt)}<br>${rankHtml(offRank)}</td>
      <td class="num">${fmtStat(d[stat.key], stat.fmt)}<br>${rankHtml(defRank)}</td>
      <td>${edge}</td></tr>`;
  }).join('');

  return `
    <h2>${teamBadge(off, false)} offense vs ${teamBadge(def, false)} defense</h2>
    <p class="meta">${adjusted ? '<strong>Opponent-adjusted stats.</strong> ' : ''}${esc(team(off).nick)} offense has the better rank in ${offEdges} of ${STATS.length} stats, ${esc(team(def).nick)} defense in ${defEdges}. Big edges (${BIG_EDGE_GAP}+ spots): ${bigEdges}.</p>
    <div class="table-scroll"><table>
      <thead><tr><th>Stat</th><th class="num">${esc(off)} offense</th><th class="num">${esc(def)} defense (allowed)</th><th>Edge</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <div class="legend">
      <span><span class="chip off">Offense edge</span> <span class="chip def">Defense edge</span> +N = rank gap</span>
      <span><span class="chip off big">Outlined</span> = ${BIG_EDGE_GAP}+ spot gap (row highlighted)</span>
      <span><span class="chip svs">Strength vs strength</span> = both top ${TOP_TIER}</span>
    </div>`;
}

/**
 * League rankings: every team's offense, defense, and net EPA per play (plus
 * strength of schedule once available) in a sortable table, with the selected
 * matchup's two teams highlighted. QB-adjusted mode swaps in this week's
 * starter-weighted offense and rebuilds net; defense stays raw.
 * @returns {void}
 */
function renderRankings() {
  const { teams } = state.snapshot;
  const qbMode = state.stats === 'qb' && hasQb();
  const { offense, defense, adjusted } = qbMode
    ? { offense: qbOffenseTable(), defense: state.snapshot.defense, adjusted: false }
    : statTables();
  const schedule = state.snapshot.schedule || {};
  const hasSchedule = Object.keys(schedule).length > 0;
  const columns = RANKING_COLUMNS.filter((c) => hasSchedule || !c.needsSchedule);
  if (!columns.some((c) => c.key === state.sort.key)) state.sort = { key: 'off', bestFirst: true };
  const { away, home } = currentSelection();

  const rows = Object.keys(teams).map((abbr) => {
    const off = offense[abbr]?.epa_per_play ?? null;
    const def = defense[abbr]?.epa_per_play ?? null;
    return {
      abbr,
      off,
      def,
      net: off == null || def == null ? null : off - def,
      offRank: offense[abbr]?.epa_per_play_rank ?? null,
      defRank: defense[abbr]?.epa_per_play_rank ?? null,
      sos: schedule[abbr]?.sos ?? null,
      sosRank: schedule[abbr]?.sos_rank ?? null,
      offSosRank: schedule[abbr]?.off_sos_rank ?? null,
      defSosRank: schedule[abbr]?.def_sos_rank ?? null,
    };
  });

  const netOrder = rows.filter((r) => r.net != null).sort((a, b) => b.net - a.net);
  netOrder.forEach((r, i) => { r.netRank = i + 1; });

  const { key, bestFirst } = state.sort;
  const column = columns.find((c) => c.key === key);
  const highFirst = column.bestHigh === bestFirst;
  rows.sort((a, b) => {
    if (a[key] == null) return 1;
    if (b[key] == null) return -1;
    return highFirst ? b[key] - a[key] : a[key] - b[key];
  });

  const header = columns.map((c) => {
    const active = c.key === key;
    const arrow = active ? (highFirst ? ' ▼' : ' ▲') : '';
    const label = c.short
      ? `<span class="name-full">${esc(c.label)}</span><span class="name-short">${esc(c.short)}</span>`
      : esc(c.label);
    return `<th class="num"><button type="button" class="sort-btn${active ? ' active' : ''}" data-sort="${c.key}">${label}${arrow}</button></th>`;
  }).join('');

  const body = rows.map((r, i) => {
    const q = qbMode ? teamQb(r.abbr) : null;
    const starter = q && (q.changed || q.switch)
      ? `<br><span class="rank">${esc(q.starter)}</span>`
      : '';
    return `
    <tr class="${r.abbr === away || r.abbr === home ? 'selected' : ''}">
      <td class="pos-col">${i + 1}</td>
      <td><span class="team-badge">${helmetHtml(r.abbr)}
        <span class="name-full">${esc(team(r.abbr).name)}</span><span class="name-short">${esc(team(r.abbr).nick)}</span></span></td>
      <td class="num">${fmtStat(r.off, 'epa')}<br>${rankHtml(r.offRank)}${starter}</td>
      <td class="num">${fmtStat(r.def, 'epa')}<br>${rankHtml(r.defRank)}</td>
      <td class="num">${fmtStat(r.net, 'epa')}<br>${rankHtml(r.netRank ?? null)}</td>
      ${hasSchedule ? `<td class="num sched-col">
        <span class="name-full">${esc(scheduleText(r.sosRank))}</span><span class="name-short">${r.sosRank == null ? '—' : ordinal(r.sosRank)}</span><br>
        <span class="rank">O&nbsp;${r.offSosRank ?? '—'}</span> <span class="rank">D&nbsp;${r.defSosRank ?? '—'}</span></td>` : ''}
    </tr>`;
  }).join('');

  const scheduleMeta = hasSchedule
    ? `<p class="meta">Schedule (SOS, strength of schedule): how tough each team's opponents have been (1st = toughest), adjusted for who those
      opponents played. The small line ranks the defenses its offense has faced (O) and the offenses its defense
      has faced (D), also 1 = toughest. Switch Stats to Opponent-adjusted above to see EPA adjusted for it.</p>`
    : `<p class="meta">Strength of schedule appears once teams have ${SOS_MIN_WEEKS} weeks of games.</p>`;

  const moved = qbMode ? rows.filter((r) => qbChanged(r.abbr)).length : 0;
  const weightPct = Math.round((state.snapshot.qb?.other_qb_weight ?? 0.25) * 100);
  const title = qbMode ? 'QB-adjusted offense EPA' : adjusted ? 'Opponent-adjusted EPA' : 'EPA';
  const lead = qbMode
    ? `Offense counts this week's expected starter fully and other QBs at ${weightPct}%. A new starter's first start also gets the typical change. Defense is the raw number. Net is QB-adjusted offense minus defense allowed. ${moved} ${moved === 1 ? 'team has' : 'teams have'} a different offense number than raw; those rows name the expected starter.`
    : `Offense: higher is better. Defense: lower allowed is better. Net (offense minus defense allowed)
      is a quick overall strength measure.`;

  const view = $('rankings-view');
  view.innerHTML = `
    <h2>${title} per play, week ${state.snapshot.week} snapshot (stats through week ${state.snapshot.stats_through_week})</h2>
    <p class="meta">${lead} Tap a column header to re-sort; tap it again to reverse.
      Highlighted rows are the teams in your selected matchup.</p>
    ${scheduleMeta}
    <div class="table-scroll"><table class="rankings-table">
      <thead><tr><th>#</th><th>Team</th>${header}</tr></thead>
      <tbody>${body}</tbody>
    </table></div>`;

  view.querySelectorAll('.sort-btn').forEach((btn) => btn.addEventListener('click', () => {
    const clicked = btn.dataset.sort;
    state.sort = clicked === state.sort.key
      ? { key: clicked, bestFirst: !state.sort.bestFirst }
      : { key: clicked, bestFirst: true };
    renderRankings();
  }));
}

/**
 * Estimated home margin in points from a composite difference (see SPREAD_SLOPES).
 * @param {number} diff - Home composite minus away composite (EPA/play).
 * @param {string} kind - "raw" or "adj".
 * @returns {number} Projected home margin; positive = home team favored.
 */
function estimatedMargin(diff, kind, week = state.snapshot.week) {
  const band = SPREAD_SLOPES.find((b) => week <= b.lastWeek);
  return SPREAD_HOME_POINTS + band[kind] * diff;
}

/**
 * Score one composite version (raw or adjusted) for one game.
 * @param {object} game - Game from the snapshot.
 * @param {object} line - Latest recorded betting lines for the game.
 * @param {object} comp - Output of compositeSides().
 * @param {string} kind - "raw" or "adj" (picks the spread slope).
 * @param {number} [week] - Week number for the early-season spread slope (defaults to the open week).
 * @returns {object|null} null when a team has no data; otherwise
 *   { diff, sides, pickTeam, margin, atsTeam, isDog, won, ats } where pickTeam
 *   has the better composite, margin is the estimated home margin, atsTeam is
 *   the side the estimated spread prefers against the betting spread, isDog
 *   means the pick is the betting underdog, and won / ats are "W", "L", "T"/"P"
 *   once the game is final (null before).
 */
function overviewVersion(game, line, comp, kind, week = state.snapshot.week) {
  if (comp.diff == null) return null;
  const { away_team: away, home_team: home } = game;
  const pickTeam = comp.diff > 0 ? home : comp.diff < 0 ? away : null;
  const margin = estimatedMargin(comp.diff, kind, week);
  const spread = line.spread_line;
  const edge = spread == null ? null : margin - spread;
  const atsTeam = edge == null || edge === 0 ? null : edge > 0 ? home : away;

  let dog = null;
  if (line.home_moneyline != null && line.away_moneyline != null && line.home_moneyline !== line.away_moneyline) {
    dog = line.home_moneyline > line.away_moneyline ? home : away;
  } else if (spread) {
    dog = spread > 0 ? away : home;
  }

  let won = null;
  let ats = null;
  if (isFinal(game)) {
    const result = game.home_score - game.away_score;
    if (pickTeam) won = result === 0 ? 'T' : (result > 0) === (pickTeam === home) ? 'W' : 'L';
    if (atsTeam) {
      const cover = result - spread;
      ats = cover === 0 ? 'P' : (cover > 0) === (atsTeam === home) ? 'W' : 'L';
    }
  }
  return { diff: comp.diff, sides: comp.sides, pickTeam, margin, atsTeam, isDog: pickTeam != null && pickTeam === dog, won, ats };
}

/**
 * Count wins, losses, and ties/pushes for one result field across games.
 * @param {Array<object|null>} versions - overviewVersion() results.
 * @param {string} field - "won" or "ats".
 * @returns {string|null} e.g. "9-6" or "7-7-1", or null if no game is final.
 */
function recordText(versions, field) {
  const results = versions.map((v) => v?.[field]).filter(Boolean);
  if (!results.length) return null;
  const count = (r) => results.filter((x) => x === r).length;
  const draws = count('T') + count('P');
  return `${count('W')}-${count('L')}${draws ? `-${draws}` : ''}`;
}

/**
 * Format a W-L or U-O style record from a list of result letters.
 * @param {string[]} results - Letters such as "W"/"L"/"T" or "U"/"O"/"P".
 * @param {string} winLetter - Letter that counts as a win (or under).
 * @param {string} loseLetter - Letter that counts as a loss (or over).
 * @param {object} [opts] - drawLetters (default T/P) and rateLabel (e.g. "under") to append a %.
 * @returns {string|null} e.g. "9-6", "7-7-1", or "12-8 (under 60%)", or null if empty.
 */
function formatRecord(results, winLetter, loseLetter, opts = {}) {
  if (!results.length) return null;
  const drawLetters = opts.drawLetters || ['T', 'P'];
  const count = (r) => results.filter((x) => x === r).length;
  const wins = count(winLetter);
  const losses = count(loseLetter);
  const draws = drawLetters.reduce((n, r) => n + count(r), 0);
  const decided = wins + losses;
  const rate = opts.rateLabel && decided
    ? ` (${opts.rateLabel} ${Math.round((100 * wins) / decided)}%)`
    : '';
  return `${wins}-${losses}${draws ? `-${draws}` : ''}${rate}`;
}

/**
 * Whether a finished game went under, over, or pushed the total.
 * @param {object} game - Game with final scores.
 * @param {object} line - Latest lines with total_line.
 * @returns {"U"|"O"|"P"|null} null when the game isn't final or has no total.
 */
function ouResult(game, line) {
  if (!isFinal(game) || line.total_line == null) return null;
  const total = game.home_score + game.away_score;
  if (total === line.total_line) return 'P';
  return total < line.total_line ? 'U' : 'O';
}

/**
 * QB-adjusted offense table for one snapshot (same shape as snap.offense).
 * @param {object} snap - Weekly snapshot.
 * @returns {object|null} Table, or null when the week has no QB data.
 */
function qbOffenseTableFor(snap) {
  if (!snap.qb?.teams) return null;
  return Object.fromEntries(Object.entries(snap.offense).map(([abbr, row]) => {
    const q = snap.qb.teams[abbr];
    return [abbr, q ? { epa_per_play: q.epa_per_play, epa_per_play_rank: q.epa_per_play_rank } : row];
  }));
}

/**
 * Score one finished or upcoming game the same way the weekly overview does.
 * @param {object} game - Game from a snapshot.
 * @param {object} snap - The week's snapshot (composites must be from that week).
 * @returns {{week: number, raw: object|null, qb: object|null, adj: object|null, line: object, ou: string|null, weatherAlert: boolean}}
 */
function scoreOverviewGame(game, snap) {
  const { away_team: away, home_team: home } = game;
  const line = latestLine(game);
  const qbTable = qbOffenseTableFor(snap);
  const hasAdj = Object.keys(snap.offense_adj || {}).length > 0;
  const raw = overviewVersion(game, line, compositeSides(away, home, snap.offense, snap.defense), 'raw', snap.week);
  const qb = qbTable
    ? overviewVersion(game, line, compositeSides(away, home, qbTable, snap.defense), 'raw', snap.week)
    : null;
  const adj = hasAdj
    ? overviewVersion(game, line, compositeSides(away, home, snap.offense_adj, snap.defense_adj), 'adj', snap.week)
    : null;
  const flags = weatherFlags(gameWeather(game, snap.week), gameVenue(game));
  const adjMl = adj?.pickTeam
    ? (adj.pickTeam === home ? line.home_moneyline : line.away_moneyline)
    : null;
  const adjImplied = impliedProb(adjMl);
  const adjPrice = adjImplied == null ? null : adjImplied < ML_VALUE_HIT ? 'value' : 'chalk';
  const weatherAlert = (flags.wind || flags.rain) && hasWeatherSensitiveQb(game, snap);
  return {
    week: snap.week, raw, qb, adj, line, ou: ouResult(game, line),
    weatherAlert, adjPrice,
  };
}

/**
 * Load every week's snapshot once, then redraw the overview and start weather loads
 * so the season Under-alert tally can fill in.
 * @returns {Promise<void>}
 */
async function loadSeasonSnaps() {
  if (!state.index || state.seasonSnaps?.status === 'loading' || state.seasonSnaps?.status === 'done') return;
  state.seasonSnaps = { status: 'loading', byWeek: {} };
  try {
    await Promise.all(state.index.weeks.map(async (entry) => {
      state.seasonSnaps.byWeek[entry.week] = entry.week === state.snapshot?.week
        ? state.snapshot
        : await fetchJson(`data/${entry.file}`);
    }));
    if (state.snapshot) state.seasonSnaps.byWeek[state.snapshot.week] = state.snapshot;
    state.seasonSnaps.status = 'done';
  } catch (error) {
    state.seasonSnaps.status = 'error';
    state.seasonSnaps.error = error.message;
  }
  if (state.view === 'overview') renderOverview();
  if (state.seasonSnaps.status === 'done') {
    Object.values(state.seasonSnaps.byWeek).forEach((snap) => {
      if (snap.games.some(isFinal)) loadWeather(snap);
    });
  }
}

/**
 * Season-long pick and O/U records for the overview page.
 * @returns {string} HTML block (empty string while there are no finished games yet).
 */
function seasonTallyHtml() {
  const pack = state.seasonSnaps;
  if (!pack || pack.status === 'loading') {
    loadSeasonSnaps();
    return '<p class="meta"><strong>Season so far:</strong> Loading…</p>';
  }
  if (pack.status === 'error') {
    return `<p class="meta"><strong>Season so far:</strong> Could not load past weeks (${esc(pack.error)}).</p>`;
  }

  const scored = [];
  Object.values(pack.byWeek).forEach((snap) => {
    snap.games.filter(isFinal).forEach((game) => scored.push(scoreOverviewGame(game, snap)));
  });
  if (!scored.length) return '';

  const weeks = Object.keys(pack.byWeek).map(Number).sort((a, b) => a - b);
  const su = (key, rows = scored) => formatRecord(rows.map((r) => r[key]?.won).filter(Boolean), 'W', 'L', { rateLabel: 'hit' });
  const ats = (key, rows = scored) => formatRecord(rows.map((r) => r[key]?.ats).filter(Boolean), 'W', 'L');
  const allOu = formatRecord(scored.map((r) => r.ou).filter(Boolean), 'U', 'O', { rateLabel: 'under' });
  const weatherReady = Object.values(pack.byWeek).every((snap) => {
    const entry = state.weather[snap.week];
    return entry && entry.status !== 'loading';
  });
  const alertGames = scored.filter((r) => r.weatherAlert);
  const alertOu = formatRecord(alertGames.map((r) => r.ou).filter(Boolean), 'U', 'O', { rateLabel: 'under' });

  // Same early/mid/late bands as the estimated-spread slopes (little data → more data).
  const BANDS = [
    { id: 'early', label: 'Weeks 2–4', note: 'little data', test: (w) => w <= 4 },
    { id: 'mid', label: 'Weeks 5–8', note: 'building', test: (w) => w >= 5 && w <= 8 },
    { id: 'late', label: 'Weeks 9+', note: 'more data', test: (w) => w >= 9 },
  ];
  const bandRows = (band) => scored.filter((r) => band.test(r.week));

  const hasQb = scored.some((r) => r.qb);
  const hasAdj = scored.some((r) => r.adj);
  const priceRec = (rows, price) => formatRecord(
    rows.filter((r) => r.adjPrice === price).map((r) => r.adj?.won).filter(Boolean),
    'W', 'L', { rateLabel: 'hit' },
  );
  const hist = ML_VALUE_HISTORY;
  const bandTable = hasAdj ? `
      <h4>Opponent-adjusted by stretch</h4>
      <p class="explain">Straight-up record once opponent-adjusted stats exist (they start after ${SOS_MIN_WEEKS} weeks).
        Early weeks are noisy; later weeks have more games behind each rating.</p>
      <div class="table-scroll"><table class="season-table">
        <thead><tr><th>Stretch</th><th class="num">Straight up</th><th class="num">ATS</th><th class="num">Games</th></tr></thead>
        <tbody>
          ${BANDS.map((band) => {
            const rows = bandRows(band).filter((r) => r.adj);
            const n = rows.filter((r) => r.adj?.won).length;
            if (!n) return '';
            return `<tr><td>${esc(band.label)} <span class="sub">(${esc(band.note)})</span></td>
              <td class="num">${esc(su('adj', rows) || '—')}</td>
              <td class="num">${esc(ats('adj', rows) || '—')}</td>
              <td class="num">${n}</td></tr>`;
          }).join('')}
        </tbody>
      </table></div>
      <h4>Opponent-adjusted Value vs Chalk</h4>
      <p class="explain">Same moneyline picks, split by the Value chip (implied win under
        ${Math.round(ML_VALUE_HIT * 100)}%, longer than about ${esc(fmtMoneyline(breakEvenMoneyline(ML_VALUE_HIT)))}).
        High overall hit rates are mostly chalky favorites.</p>
      <div class="table-scroll"><table class="season-table">
        <thead><tr><th>Stretch</th><th class="num">Value (this season)</th><th class="num">Chalk (this season)</th></tr></thead>
        <tbody>
          ${BANDS.map((band) => {
            const rows = bandRows(band).filter((r) => r.adj?.won);
            if (!rows.length) return '';
            return `<tr><td>${esc(band.label)}</td>
              <td class="num">${esc(priceRec(rows, 'value') || '—')}</td>
              <td class="num">${esc(priceRec(rows, 'chalk') || '—')}</td></tr>`;
          }).join('')}
        </tbody>
      </table></div>
      <p class="explain"><strong>2017–2025 backtest</strong> (opp-adj ML, 1 unit each):
        Value ${hist.all.value.hit}% (${hist.all.value.n} games, ${hist.all.value.units} u);
        Chalk ${hist.all.chalk.hit}% (${hist.all.chalk.n} games, ${hist.all.chalk.units} u).
        By stretch — Value hit ${hist.early.value.hit}% / ${hist.mid.value.hit}% / ${hist.late.value.hit}%
        (weeks 2–4 / 5–8 / 9+); Chalk ${hist.early.chalk.hit}% / ${hist.mid.chalk.hit}% / ${hist.late.chalk.hit}%.
        Value lost money in every stretch.</p>` : '';

  return `
    <div class="season-tally">
      <h3>Season so far</h3>
      <p class="explain">Weeks ${weeks[0]}–${weeks[weeks.length - 1]} · ${scored.length} finished games.
        Straight up = pick to win. ATS = spread pick. Records use each week's own stats (what the page showed before kickoff).</p>
      <div class="table-scroll"><table class="season-table">
        <thead><tr><th>Version</th><th class="num">Straight up</th><th class="num">ATS</th></tr></thead>
        <tbody>
          <tr><td>Raw composite</td><td class="num">${esc(su('raw') || '—')}</td><td class="num">${esc(ats('raw') || '—')}</td></tr>
          ${hasQb ? `<tr><td>QB-adjusted</td><td class="num">${esc(su('qb') || '—')}</td><td class="num">${esc(ats('qb') || '—')}</td></tr>` : ''}
          ${hasAdj ? `<tr><td>Opponent-adjusted</td><td class="num">${esc(su('adj') || '—')}</td><td class="num">${esc(ats('adj') || '—')}</td></tr>` : ''}
        </tbody>
      </table></div>
      ${bandTable}
      <p class="meta"><strong>O/U (all games):</strong> ${esc(allOu || '—')}.</p>
      <p class="meta"><strong>Weather Under alerts:</strong> ${
        !weatherReady ? 'Loading weather for past weeks…'
          : alertOu
            ? `${esc(alertOu)} on ${alertGames.length} wind/rain + weather-sensitive QB game${alertGames.length === 1 ? '' : 's'} (Under % tags).`
            : 'No finished wind/rain-alert games yet.'
      }</p>
    </div>`;
}

/**
 * Weekly overview: every game of the week with lines, raw and opponent-adjusted
 * composites, estimated spreads, underdog flags, and results, in a sortable table.
 * Tapping a game opens it in the Matchup view.
 * @returns {void}
 */
function renderOverview() {
  const snap = state.snapshot;
  const adjAvailable = hasAdjusted();
  const qbTable = qbOffenseTable();
  if ((state.overviewSort.key === 'adj' && !adjAvailable) || (state.overviewSort.key === 'qb' && !qbTable)) {
    state.overviewSort = { key: 'kickoff', reversed: false };
  }

  const rows = snap.games.map((game) => {
    const { away_team: away, home_team: home } = game;
    const line = latestLine(game);
    const raw = overviewVersion(game, line, compositeSides(away, home, snap.offense, snap.defense), 'raw');
    const qb = qbTable ? overviewVersion(game, line, compositeSides(away, home, qbTable, snap.defense), 'raw') : null;
    const adj = adjAvailable
      ? overviewVersion(game, line, compositeSides(away, home, snap.offense_adj, snap.defense_adj), 'adj')
      : null;
    const homeChance = homeWinChance(line);
    return {
      game, line, raw, qb, adj,
      sort: {
        kickoff: `${game.gameday} ${game.gametime || '99:99'} ${game.game_id}`,
        spread: line.spread_line == null ? null : Math.abs(line.spread_line),
        total: line.total_line ?? null,
        ml: homeChance == null ? null : Math.max(homeChance, 1 - homeChance),
        raw: raw ? Math.abs(raw.diff) : null,
        starred: isStarred(game.game_id) ? 1 : 0,
        qb: qb ? Math.abs(qb.diff) : null,
        adj: adj ? Math.abs(adj.diff) : null,
      },
    };
  });
  const starredCount = rows.filter((r) => r.sort.starred).length;

  const { key, reversed } = state.overviewSort;
  const highFirst = OVERVIEW_SORTS[key].firstHigh !== reversed;
  rows.sort((a, b) => {
    const x = a.sort[key];
    const y = b.sort[key];
    if (x == null) return 1;
    if (y == null) return -1;
    if (x === y) return 0;
    return (x > y ? 1 : -1) * (highFirst ? -1 : 1);
  });

  const sortBtn = (k) => {
    const active = k === key;
    const arrow = active ? (highFirst ? ' ▼' : ' ▲') : '';
    const { label, short } = OVERVIEW_SORTS[k];
    const text = short
      ? `<span class="name-full">${esc(label)}</span><span class="name-short">${esc(short)}</span>`
      : esc(label);
    return `<button type="button" class="sort-btn${active ? ' active' : ''}" data-sort="${k}">${text}${arrow}</button>`;
  };

  const resultChips = (v) => {
    const chips = [];
    if (v.isDog) chips.push('<span class="chip lean">Dog</span>');
    if (v.won) chips.push({ W: '<span class="chip off">Won</span>', L: '<span class="chip def">Lost</span>', T: '<span class="chip even">Tie</span>' }[v.won]);
    if (v.ats) chips.push({ W: '<span class="chip off">ATS W</span>', L: '<span class="chip def">ATS L</span>', P: '<span class="chip even">ATS push</span>' }[v.ats]);
    return chips.length ? `<span class="sub result-chips">${chips.join(' ')}</span>` : '';
  };

  const spreadPickHtml = (v, game, line) => {
    const spread = line.spread_line;
    if (!v.atsTeam || spread == null) return '';
    const points = v.atsTeam === game.home_team ? -spread : spread;
    const lineText = points === 0 ? 'PK' : points > 0 ? `+${points}` : String(points);
    const gap = Math.abs(v.margin - spread).toFixed(1);
    return `<span class="sub pick"><span class="name-full">Spread pick: </span><span class="name-short">ATS </span><strong>${esc(v.atsTeam)} ${lineText}</strong></span>
      <span class="sub"><span class="name-full">differs from line by </span><span class="name-short">off by </span>${gap}</span>`;
  };

  const moneylinePickHtml = (v, game, line) => {
    if (!v.pickTeam) return '';
    const ml = v.pickTeam === game.home_team ? line.home_moneyline : line.away_moneyline;
    const odds = ml == null ? '' : ` ${fmtMoneyline(ml)}`;
    const p = impliedProb(ml);
    const cutoff = breakEvenMoneyline(ML_VALUE_HIT);
    let priceChip = '';
    if (p != null && cutoff != null) {
      const pct = Math.round(p * 100);
      if (p < ML_VALUE_HIT) {
        priceChip = ` <span class="chip value" title="Implied win ${pct}% is under the ${Math.round(ML_VALUE_HIT * 100)}% break-even (about ${fmtMoneyline(cutoff)}). Price is long enough if that hit rate holds.">Value</span>`;
      } else {
        priceChip = ` <span class="chip even" title="Implied win ${pct}% is at or above the ${Math.round(ML_VALUE_HIT * 100)}% break-even (about ${fmtMoneyline(cutoff)}). Too short unless the pick wins more often than that.">Chalk</span>`;
      }
    }
    return `<span class="sub pick"><span class="name-full">Moneyline pick: </span><span class="name-short">ML </span><strong>${esc(v.pickTeam)}${esc(odds)}</strong>${priceChip}</span>`;
  };

  // Phones drop the leading zero (+.031) so six columns fit.
  const epa = (text) => `<span class="name-full">${text}</span><span class="name-short">${text.replace(/^([+-−]?)0\./, '$1.')}</span>`;
  const versionCell = (v, game, line) => {
    if (!v) return '<td class="num">—</td>';
    const { away_team: away, home_team: home } = game;
    const edge = v.pickTeam ? `${esc(v.pickTeam)} ${epa(`+${Math.abs(v.diff).toFixed(3)}`)}` : 'Even';
    return `<td class="num"><strong>${edge}</strong>
      <span class="sub nowrap">≈ ${esc(spreadText(Number(v.margin.toFixed(1)), away, home))}</span>
      ${spreadPickHtml(v, game, line)}
      ${moneylinePickHtml(v, game, line)}
      <span class="sub nowrap">${esc(away)} ${epa(signed(v.sides[0].value, 3))}</span>
      <span class="sub nowrap">${esc(home)} ${epa(signed(v.sides[1].value, 3))}</span>
      ${resultChips(v)}</td>`;
  };

  const shown = state.starredOnly ? rows.filter((r) => r.sort.starred) : rows;
  const underLights = { green: 0, yellow: 0, red: 0 };
  const body = shown.map(({ game, line, raw, qb, adj }) => {
    const { away_team: away, home_team: home } = game;
    const final = isFinal(game)
      ? `<span class="sub"><span class="name-full">Final: ${esc(away)} ${game.away_score} – ${esc(home)} ${game.home_score}</span><span class="name-short">Final ${game.away_score}–${game.home_score}</span></span>`
      : '';
    const kickoff = kickoffText(game);
    const qbTags = [away, home].filter(qbChanged).map((t) => `<span class="chip svs">${esc(t)} QB change</span>`);
    const tags = [weatherTags(game), ...qbTags, injuryTags(away), injuryTags(home)].filter(Boolean).join(' ');
    const weather = weatherLine(game);
    const light = weatherUnderLight(game);
    if (light) underLights[light] += 1;
    const lightClass = light ? ` weather-under-${light}` : '';
    const lightTitle = {
      green: 'Strong weather under: wind alert + weather-sensitive QB (best backtest ROI)',
      yellow: 'Okay weather under: wind without a sensitive QB, or rain-only with a sensitive QB',
      red: 'Weak weather under: rain-only without a sensitive QB — skip',
    }[light] || '';
    return `<tr class="clickable${game.game_id === state.gameId ? ' selected' : ''}${lightClass}" data-game="${esc(game.game_id)}" tabindex="0"${lightTitle ? ` title="${esc(lightTitle)}"` : ''}>
      <td>${starButton(game.game_id)}<span class="name-full">${teamBadge(away, false)} @ ${teamBadge(home, false)}</span>
        <span class="name-short">${helmetHtml(away)} ${esc(away)}<br>${helmetHtml(home)} @ ${esc(home)}</span>
        <span class="sub"><span class="name-full">${esc(kickoff)}</span><span class="name-short">${esc(kickoff.replace(/ \d+\/\d+ ·/, '').replace(' ET', ''))}</span></span>${final}
        ${weather ? `<span class="sub wx">${esc(weather)}</span>` : ''}
        ${tags ? `<span class="sub result-chips">${tags}</span>` : ''}</td>
      <td class="num"><strong>${esc(spreadText(line.spread_line, away, home))}</strong>
        <span class="sub">${esc(away)} ${fmtMoneyline(line.away_moneyline)}</span>
        <span class="sub">${esc(home)} ${fmtMoneyline(line.home_moneyline)}</span></td>
      <td class="num"><strong>${line.total_line ?? '—'}</strong>
        ${impliedHtml(line, away, home)}
        ${underChip(game)}</td>
      ${versionCell(raw, game, line)}
      ${qbTable ? versionCell(qb, game, line) : ''}
      ${adjAvailable ? versionCell(adj, game, line) : ''}
    </tr>`;
  }).join('');

  const recordLine = (rowSet, title) => {
    const su = (version) => recordText(rowSet.map((r) => r[version]), 'won');
    const ats = (version) => recordText(rowSet.map((r) => r[version]), 'ats');
    if (!su('raw') && !ats('raw')) return '';
    const parts = [`raw composite picks went ${su('raw') ?? '—'} straight up and ${ats('raw') ?? '—'} against the spread`];
    if (qbTable) parts.push(`QB-adjusted went ${su('qb') ?? '—'} and ${ats('qb') ?? '—'}`);
    if (adjAvailable) parts.push(`opponent-adjusted went ${su('adj') ?? '—'} and ${ats('adj') ?? '—'}`);
    return `<p class="meta"><strong>${title}:</strong> ${parts.join('; ')}.</p>`;
  };
  const record = recordLine(rows, 'Finished games') + recordLine(rows.filter((r) => r.sort.starred), '★ Starred games');
  const season = seasonTallyHtml();
  const starFilter = `<label class="star-filter"><input type="checkbox" id="starred-only"${state.starredOnly ? ' checked' : ''}>
    Show starred only (${starredCount})</label>`;
  const emptyRow = state.starredOnly && !shown.length
    ? `<tr><td colspan="6" class="meta">No starred games this week. Tap ☆ next to a game to star it.</td></tr>`
    : '';
  const dogs = rows.filter((r) => r.raw?.isDog).length;
  const lightTotal = underLights.green + underLights.yellow + underLights.red;
  const underLegend = lightTotal ? `
    <div class="weather-under-legend" aria-label="Weather under traffic light">
      <span class="legend-title">Weather unders:</span>
      <span class="wu-swatch green" title="Wind alert + weather-sensitive QB">Green strong (${underLights.green})</span>
      <span class="wu-swatch yellow" title="Wind without sensitive QB, or rain-only with sensitive QB">Yellow okay (${underLights.yellow})</span>
      <span class="wu-swatch red" title="Rain-only without a sensitive QB">Red weak / skip (${underLights.red})</span>
    </div>` : '';

  const view = $('overview-view');
  view.innerHTML = `
    <h2>Week ${snap.week} overview (stats through week ${snap.stats_through_week})</h2>
    <p class="meta">Every game this week. Tap a column name to sort (tap again to reverse), or tap a game to open it.
      The raw composite favors the betting underdog in ${dogs} game${dogs === 1 ? '' : 's'} (tagged Dog).</p>
    ${record}
    ${season}
    ${starFilter}
    ${underLegend}
    <div class="table-scroll"><table class="overview-table">
      <thead><tr>
        <th>${sortBtn('kickoff')}<br>${sortBtn('starred')}</th>
        <th class="num">${sortBtn('spread')}<br>${sortBtn('ml')}</th>
        <th class="num">${sortBtn('total')}</th>
        <th class="num">${sortBtn('raw')}</th>
        ${qbTable ? `<th class="num">${sortBtn('qb')}</th>` : ''}
        ${adjAvailable ? `<th class="num">${sortBtn('adj')}</th>` : ''}
      </tr></thead>
      <tbody>${body}${emptyRow}</tbody>
    </table></div>
    <div class="footnote">
      <p><strong>Season so far:</strong> every finished game from every available week, scored with that week's
        stats (the same picks the overview would have shown before kickoff). Straight up and ATS cover raw,
        QB-adjusted, and opponent-adjusted. O/U is the final score vs the last recorded total. Weather Under
        alerts are wind/rain games that also have a weather-sensitive starter (Under % tags only); that line needs
        weather for past weeks, so it may fill in a moment after the page loads.</p>
      <p><strong>★ Stars:</strong> tap ☆ next to a game (here or on the Matchup page) to star games you're
        interested in. Stars are saved in this browser only, so your phone and computer keep separate lists.</p>
      <p><strong>Lines:</strong> the latest recorded spread, moneylines, and over/under (for past weeks, the last line
        before kickoff). ML sorts by how big a favorite the favorite is.</p>
      <p><strong>O/U and implied points:</strong> the small numbers under the over/under are each team's implied points,
        the score the betting lines expect (half the total, plus or minus half the spread). For fantasy, implied points
        are the best single guide to which offenses will score; see the Fantasy view.</p>
      <p><strong>Composite:</strong> for each offense, the average of its EPA per play and what the opposing defense
        allows. The bold number is the team with the better composite and by how much; the two small numbers are each
        team's composite. Opponent-adjusted uses stats adjusted for the opponents each team has faced${adjAvailable ? '' : ` (it appears once teams have ${SOS_MIN_WEEKS} weeks of games)`}.</p>
      <p><strong>≈ spread:</strong> the composite turned into an estimated point spread, including about
        ${SPREAD_HOME_POINTS} points for home field, using how composites translated into final margins in 2017–2025.
        Early in the season composites are noisy, so the same gap is worth fewer points.</p>
      <p><strong>Two different picks:</strong> the bold team is the composite edge; <strong>Moneyline pick</strong> is
        that same side with the betting ML odds (the pick to win). <strong>Spread pick</strong> compares the estimated
        spread with the betting spread and names the side that looks better against the spread. Example: estimated
        BAL -3.1, betting ATL -3.5. The estimate thinks Baltimore should be favored, so the spread pick is BAL +3.5,
        and the estimate differs from the line by 6.6 points. The two picks can be different teams: e.g. estimated
        NO -0.6 vs betting NO -1.5 picks NO to win, but the spread pick is ATL +1.5. A bigger gap is <em>not</em> a
        stronger pick: in 2017–2025 testing, spread picks won about 50% at every gap size, and 5+ point gaps won only
        about 48%, because when the estimate and the market disagree a lot, the market is usually right.</p>
      <p><strong>Dog:</strong> the moneyline pick is the betting underdog. <strong>Value / Chalk:</strong> the
        moneyline pick is tagged <strong>Value</strong> when its implied win chance is under
        ${Math.round(ML_VALUE_HIT * 100)}% (break-even about ${esc(fmtMoneyline(breakEvenMoneyline(ML_VALUE_HIT)))},
        matching this season's mid-stretch opponent-adjusted hit rate) — e.g. -121 is Value, -335 is
        <strong>Chalk</strong>. That does not mean the pick will win; it only means the price is long enough
        <em>if</em> that hit rate holds. <strong>Won / Lost:</strong> whether the moneyline pick won.
        <strong>ATS W / L:</strong> whether the spread pick covered.</p>
      <p><strong>QB-adjusted / QB change:</strong> the composite with games started by a different QB than this
        week's expected starter counting ${Math.round((snap.qb?.other_qb_weight ?? 0.25) * 100)}%, plus the typical change for a QB's first start.
        It's the same as raw for teams with one starter all season. "QB change" marks teams where it differs; open
        the game for details.</p>
      <p><strong>Weather:</strong> temperature at kickoff, then wind during the game as average–strongest gust
        (wind 12–24 mph = 12 mph wind with gusts up to 24), and the chance of rain. It's a live forecast from
        Open-Meteo; finished games show the weather that happened. <strong>Wind alert:</strong> ${WEATHER_WIND_ALERT}+ mph
        wind or ${WEATHER_GUST_ALERT}+ mph gusts. <strong>Rain alert:</strong> ${WEATHER_RAIN_ALERT.toFixed(2)}+ inches of rain
        likely. In 2016–2025 open-air games, those went under ${WEATHER_HISTORY.wind.under}% and
        ${WEATHER_HISTORY.rain.under}% of the time (both: ${WEATHER_HISTORY.both.under}%; all open-air: about
        ${WEATHER_HISTORY.openAirUnder}%). The <strong>Under %</strong> tag is stricter: weather alert
        <em>and</em> at least one <strong>weather-sensitive</strong> starter (NGS arm-proxy bottom tier + curated
        small-hand / weaker-arm tags; Josh Allen–type arms are weather-proof and do not get the Under chip). With a
        sensitive QB, wind alerts hit the under about ${WEATHER_HISTORY.sensitive.wind.under}%
        (${WEATHER_HISTORY.sensitive.wind.games} games, ${WEATHER_HISTORY.sensitive.wind.units > 0 ? '+' : ''}${WEATHER_HISTORY.sensitive.wind.units}u at -110).
        <strong>Traffic-light row boxes:</strong> <span class="wu-swatch green">green</span> = wind + weather-sensitive
        QB (same games that get the Under % chip when wind is involved — strongest); <span class="wu-swatch yellow">yellow</span> =
        wind without a sensitive QB, or rain-only with a sensitive QB; <span class="wu-swatch red">red</span> =
        rain-only without a sensitive QB (skip). Snow is tagged but isn't an alert. Domes and retractable roofs get no alerts.</p>
      <p><strong>Injury tags:</strong> key players (starters) who are out, doubtful, on IR/PUP, or sat last game
        before this week's report is filed ("out"), or
        questionable ("Q"). Open a game for names, injuries, and who's next up.</p>
      <p>For interest, not betting advice: in 2017–2025 testing, picks to win were right about 62% of the time (just
        taking the betting favorite won about 67%), betting every Dog pick lost money, and spread picks won about half
        the time. The betting spread was also closer to final scores than the estimated spread (average miss 9.9
        vs 10.5 points). None of the versions beat the betting market. QB-adjusted tested slightly better than raw;
        opponent-adjusted tested slightly worse, mostly in weeks 5–8.</p>
    </div>`;

  view.querySelectorAll('.sort-btn').forEach((btn) => btn.addEventListener('click', () => {
    const clicked = btn.dataset.sort;
    state.overviewSort = clicked === state.overviewSort.key
      ? { key: clicked, reversed: !state.overviewSort.reversed }
      : { key: clicked, reversed: false };
    renderOverview();
  }));
  view.querySelectorAll('tr.clickable').forEach((tr) => {
    tr.addEventListener('click', () => openGame(tr.dataset.game));
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') openGame(tr.dataset.game); });
  });
  view.querySelectorAll('.star-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleStar(btn.dataset.star);
      renderOverview();
    });
    btn.addEventListener('keydown', (e) => e.stopPropagation());
  });
  $('starred-only').addEventListener('change', (e) => {
    state.starredOnly = e.target.checked;
    renderOverview();
  });
}

// ----------------------------------------------------------------------
// Fantasy view
// ----------------------------------------------------------------------

/**
 * Whether a team's starting QB is listed as not playing in key injuries.
 * @param {string} abbr - Team abbreviation.
 * @returns {boolean}
 */
function qbOut(abbr) {
  return (teamInjuries(abbr) || []).some((p) => p.group === 'QB' && INJURY_OUT.includes(p.status));
}

/**
 * One row per team playing this week: model inputs, projected DK points, and sleeper flag.
 * Games without both a spread and a total are skipped.
 * @returns {Array<object>} Rows with game, team, opp, home, implied, oppImplied, total,
 *   weather, qbOut, oppQbOut, oppProtect, flags, proj {off, pass, rb, dst}, sleeper.
 */
function fantasyRows() {
  const protect = SCRIPT_AREAS.find((a) => a.label === 'Pass protection');
  const rows = [];
  state.snapshot.games.forEach((game) => {
    const line = latestLine(game);
    const pts = impliedPoints(line);
    if (!pts) return;
    const flags = weatherFlags(gameWeather(game), gameVenue(game));
    const sides = [[game.away_team, game.home_team, false], [game.home_team, game.away_team, true]];
    sides.forEach(([team, opp, home]) => {
      const inputs = {
        implied: home ? pts.home : pts.away,
        oppImplied: home ? pts.away : pts.home,
        total: line.total_line,
        weather: flags.wind || flags.rain ? 1 : 0,
        qbOut: qbOut(team) ? 1 : 0,
        oppQbOut: qbOut(opp) ? 1 : 0,
        oppProtect: areaScore(protect, opp, team) ?? 0,
      };
      const project = (model) => Object.entries(model)
        .reduce((sum, [key, weight]) => sum + (key === 'intercept' ? weight : weight * inputs[key]), 0);
      rows.push({
        game, team, opp, home, flags, ...inputs,
        proj: { off: project(FANTASY_MODEL.off), pass: project(FANTASY_MODEL.pass), rb: project(FANTASY_MODEL.rb), dst: project(FANTASY_MODEL.dst) },
      });
    });
  });

  const implieds = rows.map((r) => r.implied).sort((a, b) => a - b);
  const n = implieds.length;
  const median = n ? (implieds[Math.floor((n - 1) / 2)] + implieds[Math.ceil((n - 1) / 2)]) / 2 : null;
  const gameTotals = rows.filter((r) => r.home).map((r) => r.total);
  const highTotal = (t) => (1 + gameTotals.filter((x) => x > t).length) / gameTotals.length <= FANTASY_SLEEPER_TOTAL_PCT;
  rows.forEach((r) => { r.sleeper = r.implied < median && highTotal(r.total) && !r.weather && !r.qbOut; });
  return rows;
}

/**
 * Note chips for a fantasy row.
 * @param {object} r - Row from fantasyRows().
 * @param {string} kind - "off", "pass", "rb", or "dst".
 * @returns {string} HTML chips.
 */
function fantasyTags(r, kind) {
  const chips = [];
  if (kind === 'dst') {
    if (r.oppQbOut) chips.push(`<span class="chip off">${esc(r.opp)} QB out</span>`);
    if (r.oppProtect <= -0.5) chips.push('<span class="chip off">Leaky O-line</span>');
    if (r.weather) chips.push('<span class="chip under">Weather</span>');
    return chips.join(' ');
  }
  if (r.qbOut && kind !== 'rb') chips.push('<span class="chip def">QB out</span>');
  if (r.weather && kind !== 'rb') chips.push('<span class="chip def">Weather alert</span>');
  if (r.sleeper) chips.push('<span class="chip svs">Sleeper</span>');
  if (r.total >= FANTASY_SHOOTOUT_TOTAL) chips.push('<span class="chip under">High total</span>');
  return chips.join(' ');
}

/**
 * Compact table of fantasy rows: team and opponent, projection, and notes. Rows open the game.
 * @param {Array<object>} rows - Rows from fantasyRows().
 * @param {string} kind - Which projection to show ("off", "pass", "rb", "dst").
 * @param {function} detail - Returns the small line under the projection for a row.
 * @returns {string} HTML table.
 */
function fantasyTable(rows, kind, detail) {
  if (!rows.length) return '<p class="meta">None this week.</p>';
  return `<table class="fantasy-table"><tbody>${rows.map((r) => `
    <tr class="clickable" data-game="${esc(r.game.game_id)}" tabindex="0">
      <td>${teamBadge(r.team, false)} <span class="at">${r.home ? 'vs' : '@'} ${esc(r.opp)}</span>
        <span class="sub">${esc(kickoffText(r.game).replace(/ \d+\/\d+ ·/, ''))}</span></td>
      <td class="num"><strong>${r.proj[kind].toFixed(1)}</strong><span class="sub">${detail(r)}</span></td>
      <td class="tags">${fantasyTags(r, kind)}</td>
    </tr>`).join('')}</tbody></table>`;
}

/**
 * Fantasy view: projected DraftKings points for offenses, passing games, running games, and
 * defenses, plus shootouts, sleepers, and teams to avoid.
 * @returns {void}
 */
function renderFantasy() {
  const snap = state.snapshot;
  const view = $('fantasy-view');
  const rows = fantasyRows();
  if (!rows.length) {
    view.innerHTML = `<h2>Week ${snap.week} fantasy outlook</h2><p class="meta">No betting lines yet, so no projections.</p>`;
    return;
  }
  const top = (kind) => [...rows].sort((a, b) => b.proj[kind] - a.proj[kind]).slice(0, FANTASY_LIST);
  const fmt = (x) => String(Math.round(x * 4) / 4);
  const impliedLine = (r) => `${fmt(r.implied)} implied`;
  const h = FANTASY_HITS;
  const weatherStatus = state.weather[snap.week]?.status;

  const games = rows.filter((r) => r.home);
  let shootouts = games.filter((r) => r.total >= FANTASY_SHOOTOUT_TOTAL).sort((a, b) => b.total - a.total);
  const noShootouts = !shootouts.length;
  if (noShootouts) shootouts = [...games].sort((a, b) => b.total - a.total).slice(0, 3);
  const shootoutHtml = shootouts.map((r) => {
    const g = r.game;
    const away = rows.find((x) => x.game === g && !x.home);
    const alert = r.weather ? ' <span class="chip def">Weather alert</span>' : '';
    return `<li class="clickable" data-game="${esc(g.game_id)}" tabindex="0"><strong>${esc(g.away_team)} @ ${esc(g.home_team)}</strong>
      · O/U ${r.total} · ${esc(g.away_team)} ${fmt(away.implied)}, ${esc(g.home_team)} ${fmt(r.implied)}${alert}</li>`;
  }).join('');

  const sleepers = rows.filter((r) => r.sleeper).sort((a, b) => b.total - a.total);

  const avoid = new Map();   // "TEAM" or "TEAM DST" -> {r, label, reasons}
  const addAvoid = (r, why, dst = false) => {
    const label = dst ? `${r.team} DST` : r.team;
    if (!avoid.has(label)) avoid.set(label, { r, label, reasons: [] });
    avoid.get(label).reasons.push(why);
  };
  rows.filter((r) => r.qbOut).forEach((r) => addAvoid(r, 'starting QB out'));
  rows.filter((r) => r.weather).forEach((r) => addAvoid(r, 'weather alert (downgrade the passing game)'));
  [...rows].sort((a, b) => a.proj.off - b.proj.off).slice(0, 3)
    .forEach((r) => addAvoid(r, `low projection (${r.proj.off.toFixed(1)} DK points, ${fmt(r.implied)} implied)`));
  [...rows].sort((a, b) => a.proj.dst - b.proj.dst).slice(0, 3)
    .forEach((r) => addAvoid(r, `low projection (${r.proj.dst.toFixed(1)} DK points; ${esc(r.opp)} implied for ${fmt(r.oppImplied)})`, true));
  const avoidHtml = [...avoid.values()].map(({ r, label, reasons }) => `<li class="clickable" data-game="${esc(r.game.game_id)}" tabindex="0">
    <strong>${esc(label)}</strong> ${r.home ? 'vs' : '@'} ${esc(r.opp)}: ${reasons.join('; ')}.</li>`).join('');

  const all = [...rows].sort((a, b) => b.proj.off - a.proj.off);
  const allHtml = `<div class="table-scroll"><table class="fantasy-all">
    <thead><tr><th>Team</th><th class="num">Implied</th><th class="num">O/U</th><th class="num">Offense</th>
      <th class="num">QB+WR/TE</th><th class="num">RB</th><th class="num">DST</th><th>Notes</th></tr></thead>
    <tbody>${all.map((r) => `<tr class="clickable" data-game="${esc(r.game.game_id)}" tabindex="0">
      <td>${esc(r.team)} ${r.home ? 'vs' : '@'} ${esc(r.opp)}</td><td class="num">${fmt(r.implied)}</td><td class="num">${r.total}</td>
      <td class="num">${r.proj.off.toFixed(1)}</td><td class="num">${r.proj.pass.toFixed(1)}</td><td class="num">${r.proj.rb.toFixed(1)}</td>
      <td class="num">${r.proj.dst.toFixed(1)}</td><td class="tags">${[fantasyTags(r, 'off'), fantasyTags(r, 'dst')].filter(Boolean).join(' ')}</td></tr>`).join('')}
    </tbody></table></div>`;

  view.innerHTML = `
    <h2>Week ${snap.week} fantasy outlook (DraftKings)</h2>
    <p class="meta">Projected DraftKings points for each team, built from the betting lines (implied points and the game
      total), weather alerts, and starting QBs who are out. Tap a team to open its game.
      ${weatherStatus === 'loading' ? 'Weather is still loading, so weather alerts may be added in a moment.' : ''}</p>
    ${dfsLinkHtml()}
    <div class="fantasy-grid">
      <div class="fantasy-box"><h3>Offenses to target</h3>
        <p class="explain">Whole-offense DK points. In 2015–2025 the model's weekly top 5 finished in that week's top 10 offenses
          ${h.off.top}% of the time (everyone else: ${h.off.rest}%).</p>
        ${fantasyTable(top('off'), 'off', impliedLine)}</div>
      <div class="fantasy-box"><h3>Passing games (QB, WR, TE)</h3>
        <p class="explain">QB plus pass catchers. Top 5 finished top 10 ${h.pass.top}% of the time (everyone else: ${h.pass.rest}%).</p>
        ${fantasyTable(top('pass'), 'pass', impliedLine)}</div>
      <div class="fantasy-box"><h3>Running backs</h3>
        <p class="explain">RB room. Top 5 finished top 10 ${h.rb.top}% of the time (everyone else: ${h.rb.rest}%). Mostly follows
          implied points: big favorites run more.</p>
        ${fantasyTable(top('rb'), 'rb', impliedLine)}</div>
      <div class="fantasy-box"><h3>Defense / special teams</h3>
        <p class="explain">Top 5 scored 10+ DK points ${h.dst.top}% of the time (everyone else: ${h.dst.rest}%). The opponent's
          implied points matter most; a leaky offensive line on the other side helps a little.</p>
        ${fantasyTable(top('dst'), 'dst', (r) => `opp ${fmt(r.oppImplied)} implied`)}</div>
      <div class="fantasy-box"><h3>Shootouts and stacks</h3>
        <p class="explain">${noShootouts ? `No game has a ${FANTASY_SHOOTOUT_TOTAL}+ total this week; these are the highest.` : `Games with a ${FANTASY_SHOOTOUT_TOTAL}+ total.`}
          Teams in ${FANTASY_SHOOTOUT_TOTAL}+ totals beat their implied points by about ${FANTASY_SHOOTOUT.residual} DK points, a good spot to
          stack a QB with his receivers and a player from the other side. A close spread didn't add anything extra.</p>
        <ul class="fantasy-games">${shootoutHtml}</ul></div>
      <div class="fantasy-box"><h3>Sleepers</h3>
        <p class="explain">Teams expected to score less than most (below-median implied points) in one of the week's highest-total
          games (top 25%). Since 2015 (${FANTASY_SLEEPER.games} teams) they beat their implied points by about ${FANTASY_SLEEPER.residual} DK
          points, mostly through the passing game, and by about ${FANTASY_SLEEPER.residual50} in 50+ totals. They're likely lower-owned
          because ownership tends to follow implied points. Teams with a weather alert or QB out are left off.</p>
        ${fantasyTable(sleepers, 'pass', (r) => `${fmt(r.implied)} implied · O/U ${r.total}`)}</div>
    </div>
    <div class="fantasy-box avoid"><h3>Avoid or downgrade</h3>
      <p class="explain">Since 2015, offenses with their starting QB out scored about ${Math.abs(FANTASY_MODEL.off.qbOut).toFixed(1)} DK points
        less than their implied points suggested, and passing games in weather-alert games about
        ${Math.abs(FANTASY_MODEL.pass.weather).toFixed(1)} less (running games weren't affected). Also listed: the
        3 lowest projected offenses and defenses.</p>
      <ul class="fantasy-games">${avoidHtml || '<li>Nothing stands out this week.</li>'}</ul></div>
    <details class="fantasy-details"><summary>All teams</summary>${allHtml}</details>
    <div class="footnote">
      <p><strong>How it works:</strong> projected DK points = a weighted mix of the team's implied points (from the spread and
        total), the game total, a weather alert, and whether either starting QB is out, with weights fitted on every game from
        2015 to 2025 (week 2 on). Checked season by season using only earlier seasons, it predicted fantasy points a bit
        better than implied points alone. Projections are for the whole team (or position group), not individual players.</p>
      <p><strong>What didn't help:</strong> the game script matchup stats (passing and running matchups) added nothing beyond
        the betting lines for fantasy points, so they aren't used here. A team's implied points already include the matchup.
        A close spread didn't make shootouts better, and a strong matchup on a low-scoring team didn't make it a sleeper.</p>
      <p><strong>Ownership:</strong> free data doesn't include DraftKings ownership or salaries, so sleepers are teams the
        market doesn't expect much from, which usually means lower ownership.</p>
      <p><strong>Weather and QB news:</strong> weather alerts come from the live forecast (the backtest used the weather that
        happened, so forecast-based alerts are less certain), and "QB out" comes from the key injuries list (Out, Doubtful,
        IR, or sat last game). Check again closer to kickoff.</p>
      <p>For entertainment, not advice. Fantasy points vary a lot from week to week: even the model's top 5 offenses
        missed the top 10 about ${100 - h.off.top}% of the time.</p>
    </div>`;

  view.querySelectorAll('.clickable').forEach((el) => {
    el.addEventListener('click', () => openGame(el.dataset.game));
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') openGame(el.dataset.game); });
  });
}

/**
 * Open one of this week's games in the Matchup view (used by the weekly overview and fantasy view).
 * @param {string} gameId - nflverse game_id.
 * @returns {void}
 */
function openGame(gameId) {
  state.mode = 'game';
  state.gameId = gameId;
  $('game-select').value = gameId;
  document.querySelectorAll('#mode-toggle button').forEach((b) => b.classList.toggle('active', b.dataset.mode === 'game'));
  setView('matchup');
  window.scrollTo(0, 0);
}

/**
 * Fill the "How to read this page" section (only needs to run once).
 * @returns {void}
 */
function renderGlossary() {
  const box = $('glossary');
  if (box.dataset.filled) return;
  box.dataset.filled = '1';
  box.innerHTML = `
    <p><strong>Ranks:</strong> 1 = best for that side, out of 32. For a defense, best means it allowed the least,
      except sack rate, QB hit rate, and turnover rate, where 1 = forced the most. So in every row, the smaller
      rank number has the edge.</p>
    <p><strong>Edge:</strong> the side with the better rank, and by how many spots. Gaps of ${BIG_EDGE_GAP}+ are
      highlighted. "Strength vs strength" means both sides rank in the top ${TOP_TIER}, so neither is likely to
      dominate.</p>
    <p><strong>Snapshots:</strong> each week uses only stats from earlier weeks, so past weeks show what the numbers
      said before kickoff. Hover over or long-press a row to see what the stat means.</p>
    <p><strong>Strength of schedule:</strong> how good a team's opponents have been, measured by their EPA per play
      after adjusting for who <em>they</em> played. "Defenses its offense has faced" is about the offense's opponents;
      "Offenses its defense has faced" is about the defense's. It appears after ${SOS_MIN_WEEKS} weeks.</p>
    <p><strong>Raw vs opponent-adjusted:</strong> raw stats are exactly what each team has done. Opponent-adjusted
      stats give credit for facing good opponents and take some away for facing weak ones (every team's rating is
      worked out together, so opponents are adjusted too). Use the Stats toggle to switch the matchup tables and
      league rankings. Raw is the default because, in a 2017–2025 test, adjusted numbers picked winners slightly less
      often, especially early in the season. The game script, pace, and records always use raw numbers.</p>
    <p><strong>QB-adjusted:</strong> a team's offense numbers mix every QB who started for it. The QB-adjusted
      composite counts games started by a different QB than this week's expected starter at 25% (dropping them
      entirely tested worse, since a few games are too noisy). If the starter hasn't started yet this season, it adds the
      typical first-start change (about −0.10 EPA/play when a backup replaces a starter). Defenses aren't adjusted:
      testing showed a defense doesn't change with its own QB, partly because EPA already accounts for field position.
      League rankings has the same choice: offense and net use that rating, and defense stays raw.</p>
    <p><strong>Key injuries:</strong> starters (1st string on the depth chart, or at least half of the snaps) who are
      Out, Doubtful, Questionable, or on IR/PUP, with the injury, practice status, and the next healthy player at
      that spot. The stats don't adjust for injuries, so a missing starter is extra information on top of them.
      Statuses settle on Friday; the data is refreshed Thursday and Saturday. Until a team files its report,
      starters who were Out or Doubtful last game and didn't play are shown as "Out last game".</p>
    <p><strong>Weather:</strong> a live forecast from Open-Meteo for kickoff through the next ${WEATHER_GAME_HOURS - 1} hours
      (finished games show what happened). Wind is the average over the game plus the strongest gust. Alerts flag
      open-air games with ${WEATHER_WIND_ALERT}+ mph wind or ${WEATHER_GUST_ALERT}+ mph gusts, or ${WEATHER_RAIN_ALERT.toFixed(2)}+ inches of rain likely; in
      2015–2025 those games went under the closing total ${WEATHER_HISTORY.wind.under}% and ${WEATHER_HISTORY.rain.under}% of the time. Snow had no clear
      effect, so it's tagged but not an alert. The total often moves with the forecast, so some of that may already be priced in.</p>
    <p><strong>Implied points:</strong> how many points the betting market expects a team to score, from the O/U and
      spread: half the total, plus half the spread for the favorite (minus for the underdog).</p>
    <p><strong>Fantasy:</strong> projected DraftKings points (full PPR, DraftKings defense scoring) for each team's whole
      offense, passing game (QB, WR, TE), running backs, and defense/special teams. Built from implied points, the game total,
      weather alerts, and starting QBs who are out, fitted on 2015–2025 games. Sleepers are below-median implied teams in
      one of the week's highest-total games.</p>
    <dl>${STATS.map((s) => `<dt>${esc(s.label)}</dt><dd>${esc(s.help)}</dd>`).join('')}</dl>`;
}

// ----------------------------------------------------------------------
// Start-up and event wiring
// ----------------------------------------------------------------------

/**
 * Switch between picking a scheduled game and picking any two teams.
 * @param {string} mode - "game" or "manual".
 * @returns {void}
 */
function setMode(mode) {
  if (mode === 'manual' && state.mode === 'game') {
    const game = state.snapshot.games.find((g) => g.game_id === state.gameId);
    if (game) {
      $('away-select').value = game.away_team;
      $('home-select').value = game.home_team;
    }
  }
  state.mode = mode;
  document.querySelectorAll('#mode-toggle button').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  $('game-picker').classList.toggle('hidden', mode !== 'game');
  $('team-picker').classList.toggle('hidden', mode !== 'manual');
  render();
}

/**
 * Switch between the matchup, league rankings, weekly overview, and fantasy views.
 * The week picker stays visible in all of them; the game/team pickers only
 * show in the matchup view, but the selection is kept for highlighting. The
 * Raw / Opponent-adjusted toggle is hidden in the overview (which shows both)
 * and the fantasy view (which doesn't use it). QB-adjusted is shown only on
 * league rankings.
 * @param {string} view - "matchup", "rankings", "overview", or "fantasy".
 * @returns {void}
 */
function setView(view) {
  state.view = view;
  const matchup = view === 'matchup';
  document.querySelectorAll('#view-toggle button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  $('mode-field').classList.toggle('hidden', !matchup);
  $('stats-field').classList.toggle('hidden', view === 'overview' || view === 'fantasy');
  $('game-picker').classList.toggle('hidden', !matchup || state.mode !== 'game');
  $('team-picker').classList.toggle('hidden', !matchup || state.mode !== 'manual');
  $('matchup').classList.toggle('hidden', !matchup);
  $('rankings-view').classList.toggle('hidden', view !== 'rankings');
  $('overview-view').classList.toggle('hidden', view !== 'overview');
  $('fantasy-view').classList.toggle('hidden', view !== 'fantasy');
  updateStatsToggle();
  render();
  loadWeather(state.snapshot);
  trackView(view);
}

// ----------------------------------------------------------------------
// Site settings (config.js): support link, visitor counter, DFS link
// ----------------------------------------------------------------------

/**
 * Site settings from config.js, or empty settings if that file didn't load.
 * @returns {object} SITE_CONFIG.
 */
function siteConfig() {
  return typeof SITE_CONFIG === 'object' ? SITE_CONFIG : {};
}

/**
 * Show the support link and start the GoatCounter visitor counter, if set in config.js.
 * @returns {void}
 */
function applySiteConfig() {
  const config = siteConfig();
  if (config.tipUrl) {
    const line = $('support-line');
    line.innerHTML = `Find this useful? <a href="${esc(config.tipUrl)}" target="_blank" rel="noopener">${esc(config.tipLabel || 'Support this site')}</a>`;
    line.classList.remove('hidden');
  }
  if (config.goatcounterCode) {
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://gc.zgo.at/count.js';
    script.dataset.goatcounter = `https://${encodeURIComponent(config.goatcounterCode)}.goatcounter.com/count`;
    document.body.appendChild(script);
  }
}

/**
 * Count a switch to another view (e.g. Fantasy) as an event in GoatCounter.
 * Does nothing if the counter is off or hasn't loaded yet.
 * @param {string} view - "matchup", "rankings", "overview", or "fantasy".
 * @returns {void}
 */
function trackView(view) {
  if (!window.goatcounter?.count) return;
  window.goatcounter.count({ path: `view-${view}`, title: `View: ${view}`, event: true });
}

/**
 * DraftKings (or other DFS site) link box for the Fantasy view, with the disclosure
 * affiliate programs require. Empty if no link is set in config.js.
 * @returns {string} HTML.
 */
function dfsLinkHtml() {
  const config = siteConfig();
  if (!config.dfsUrl) return '';
  return `<div class="dfs-link">
    <a href="${esc(config.dfsUrl)}" target="_blank" rel="noopener sponsored">${esc(config.dfsLabel || 'Play on DraftKings')}</a>
    <span class="sub">Affiliate link: this site may earn a commission if you sign up. Must be 18+ (19+ or 21+ in some
      states) and in an eligible state. Gambling problem? Call 1-800-GAMBLER.</span>
  </div>`;
}

/**
 * Load the week list, show the current week, and hook up the controls.
 * @returns {Promise<void>}
 */
async function init() {
  applySiteConfig();
  try {
    state.index = await fetchJson('data/weeks.json');
    if (!state.index.weeks.length) throw new Error('No weekly data yet. Run nfl_team_stats.py after week 1.');
    state.stadiums = await fetchJson('stadiums.json').catch(() => null);   // weather is skipped if this fails
    const traits = await fetchJson('qb_traits.json').catch(() => null);
    if (traits?.qbs) {
      const byId = {};
      const byName = {};
      Object.entries(traits.qbs).forEach(([id, entry]) => {
        const tier = entry?.weather_tier;
        if (!tier) return;
        byId[id] = tier;
        if (entry.name) byName[String(entry.name).toLowerCase()] = tier;
      });
      state.qbTraits = { byId, byName };
    }
    const week = fillWeekSelect();
    await loadWeek(week);
  } catch (error) {
    const hint = location.protocol === 'file:'
      ? ' Browsers block data files on pages opened straight from disk: run "python -m http.server" in this folder and open http://localhost:8000.'
      : '';
    $('updated-label').textContent = 'Could not load data.';
    $('error-box').textContent = `${error.message}${hint}`;
    $('error-box').classList.remove('hidden');
    return;
  }

  $('week-select').addEventListener('change', (e) => loadWeek(e.target.value));
  $('game-select').addEventListener('change', (e) => { state.gameId = e.target.value; render(); });
  $('away-select').addEventListener('change', render);
  $('home-select').addEventListener('change', render);
  $('swap-btn').addEventListener('click', () => {
    const away = $('away-select').value;
    $('away-select').value = $('home-select').value;
    $('home-select').value = away;
    render();
  });
  document.querySelectorAll('#mode-toggle button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  document.querySelectorAll('#view-toggle button').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  document.querySelectorAll('#stats-toggle button').forEach((b) => b.addEventListener('click', () => setStats(b.dataset.stats)));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') loadWeather(state.snapshot);
  });
}

init();
