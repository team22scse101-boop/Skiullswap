/**
 * SkillSwap Server Logger
 * ALL timestamps are in IST (Asia/Kolkata, UTC+5:30).
 * Writes to: terminal (coloured) + /server/logs/server.log (plain text)
 * Session separator written on every server start.
 */

const fs   = require('fs');
const path = require('path');

// ── File path ────────────────────────────────────────────────
const LOG_DIR  = path.join(__dirname, '..', 'logs');
const LOG_FILE = path.join(LOG_DIR, 'server.log');

if (!fs.existsSync(LOG_DIR)) {
  fs.mkdirSync(LOG_DIR, { recursive: true });
}

// ── IST timestamp  →  "23/10/2026, 11:34:20 IST" ────────────
function istTimestamp(date) {
  const d = date || new Date();
  // en-GB gives "23/10/2026, 11:34:20" — no AM/PM, DD/MM/YYYY
  const s = d.toLocaleString('en-GB', {
    timeZone: 'Asia/Kolkata',
    day:    '2-digit',
    month:  '2-digit',
    year:   'numeric',
    hour:   '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  return s + ' IST';
}

// ── ANSI colours ─────────────────────────────────────────────
const c = {
  reset:   '\x1b[0m',
  bold:    '\x1b[1m',
  dim:     '\x1b[2m',
  red:     '\x1b[31m',
  green:   '\x1b[32m',
  yellow:  '\x1b[33m',
  blue:    '\x1b[34m',
  magenta: '\x1b[35m',
  cyan:    '\x1b[36m',
  gray:    '\x1b[90m',
};

const LEVELS = {
  INFO:    { col: c.cyan,          label: 'INFO   ' },
  SUCCESS: { col: c.green,         label: 'SUCCESS' },
  WARN:    { col: c.yellow,        label: 'WARN   ' },
  ERROR:   { col: c.red,           label: 'ERROR  ' },
  AUTH:    { col: c.magenta,       label: 'AUTH   ' },
  SOCKET:  { col: c.blue,          label: 'SOCKET ' },
  DB:      { col: c.green,         label: 'DB     ' },
  HTTP:    { col: c.gray,          label: 'HTTP   ' },
  BOOT:    { col: c.bold + c.cyan, label: 'BOOT   ' },
};

// ── Core write ───────────────────────────────────────────────
function _write(level, message, meta) {
  const ist     = istTimestamp();
  const cfg     = LEVELS[level] || LEVELS.INFO;
  const label   = cfg.label.trim();
  const metaStr = meta ? ('  ' + JSON.stringify(meta)) : '';

  // Terminal — coloured
  const term =
    c.gray + '[' + ist + ']' + c.reset +
    ' ' + cfg.col + '[' + label + ']' + c.reset +
    '  ' + message + c.dim + metaStr + c.reset;
  process.stdout.write(term + '\n');

  // File — plain text, IST timestamp, UTF-8
  const line = '[' + ist + '] [' + label + ']  ' + message + metaStr + '\n';
  fs.appendFile(LOG_FILE, line, { encoding: 'utf8' }, () => {});
}

// ── Public API ───────────────────────────────────────────────
const logger = {
  info   : (msg, meta) => _write('INFO',    msg, meta),
  success: (msg, meta) => _write('SUCCESS', msg, meta),
  warn   : (msg, meta) => _write('WARN',    msg, meta),
  error  : (msg, meta) => _write('ERROR',   msg, meta),
  auth   : (msg, meta) => _write('AUTH',    msg, meta),
  socket : (msg, meta) => _write('SOCKET',  msg, meta),
  db     : (msg, meta) => _write('DB',      msg, meta),
  http   : (msg, meta) => _write('HTTP',    msg, meta),
  boot   : (msg, meta) => _write('BOOT',    msg, meta),

  sessionStart() {
    const ist = istTimestamp();
    const sep = '='.repeat(72);  // plain ASCII — safe everywhere

    // Terminal banner
    process.stdout.write(
      '\n' +
      c.bold + c.cyan + sep + c.reset + '\n' +
      c.bold + c.cyan + '  SkillSwap Server  |  Started: ' + ist + c.reset + '\n' +
      c.bold + c.cyan + sep + c.reset + '\n\n'
    );

    // File separator — plain ASCII, IST timestamp
    const block =
      '\n' +
      sep + '\n' +
      '  SESSION START  |  ' + ist + '\n' +
      sep + '\n\n';
    fs.appendFileSync(LOG_FILE, block, { encoding: 'utf8' });
  },

  requestMiddleware() {
    return (req, res, next) => {
      const start = Date.now();
      res.on('finish', () => {
        const ms     = Date.now() - start;
        const status = res.statusCode;
        const level  = status >= 500 ? 'ERROR' : status >= 400 ? 'WARN' : 'HTTP';
        const col    = status >= 500 ? c.red   : status >= 400 ? c.yellow : c.gray;
        _write(level, col + req.method.padEnd(7) + ' ' + status + '  ' + req.path + '  ' + ms + 'ms' + c.reset);
      });
      next();
    };
  },

  get filePath() { return LOG_FILE; }
};

module.exports = logger;
