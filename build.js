'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const OUT = path.join(ROOT, '_site');
const PARTIALS = path.join(ROOT, 'Partials');
const CONFIG_PATH = path.join(ROOT, 'launch.config.js');

const launchConfig = require(CONFIG_PATH);
const allowedLaunchPhases = new Set(['current', 'enrolling']);

function failBuild(message) {
  throw new Error(`Launch config error: ${message}`);
}

function readLaunchConfig(config) {
  if (!config || typeof config !== 'object') {
    failBuild('launch.config.js must export an object.');
  }

  const phase = config.launchPhase;
  if (!allowedLaunchPhases.has(phase)) {
    failBuild(`launchPhase must be one of: ${Array.from(allowedLaunchPhases).join(', ')}.`);
  }

  if (!config.phases || typeof config.phases !== 'object') {
    failBuild('phases must be defined.');
  }

  const values = config.phases[phase];
  if (!values || typeof values !== 'object') {
    failBuild(`phases.${phase} must be defined.`);
  }

  const launch = {
    launchPhase: phase,
    openingDateDisplay: values.openingDateDisplay || '',
    enrollmentLaunchDateDisplay: values.enrollmentLaunchDateDisplay || '',
    enrollmentCtaLabel: values.enrollmentCtaLabel || '',
    enrollmentCtaUrl: values.enrollmentCtaUrl || '',
    showJanuaryEnrollmentSections: Boolean(values.showJanuaryEnrollmentSections)
  };

  if (phase === 'enrolling') {
    for (const key of [
      'openingDateDisplay',
      'enrollmentLaunchDateDisplay',
      'enrollmentCtaLabel',
      'enrollmentCtaUrl'
    ]) {
      if (!String(launch[key]).trim()) {
        failBuild(`launchPhase "enrolling" requires ${key}.`);
      }
    }
  }

  return launch;
}

const launch = readLaunchConfig(launchConfig);
const launchKeys = new Set(Object.keys(launch));

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderLaunchTemplate(src, sourceName) {
  let rendered = src.replace(
    /<!--\s*launch-if\s+([a-zA-Z0-9_]+)\s*-->([\s\S]*?)<!--\s*\/launch-if\s*-->/g,
    function (_match, key, body) {
      if (!launchKeys.has(key)) {
        failBuild(`${sourceName} references unknown launch flag "${key}".`);
      }
      return launch[key] ? body : '';
    }
  );

  rendered = rendered.replace(/\{\{\s*launch\.([a-zA-Z0-9_]+)\s*\}\}/g, function (_match, key) {
    if (!launchKeys.has(key)) {
      failBuild(`${sourceName} references unknown launch value "${key}".`);
    }
    return escapeHtml(launch[key]);
  });

  const unreplacedToken = rendered.match(/\{\{\s*launch\.[^}]+\}\}/);
  if (unreplacedToken) {
    failBuild(`${sourceName} contains an unresolved launch token: ${unreplacedToken[0]}`);
  }

  return rendered;
}

function renderWeeklySchedule(src, sourceName) {
  const marker = '<!-- weekly-schedule -->';
  const markerCount = src.split(marker).length - 1;
  if (markerCount === 0) return src;
  if (markerCount !== 1) {
    throw new Error(`${sourceName} must contain exactly one ${marker} marker.`);
  }

  const schedulePath = path.join(ROOT, 'weekly-schedule.json');
  const schedule = JSON.parse(fs.readFileSync(schedulePath, 'utf8'));
  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  if (JSON.stringify(schedule.days) !== JSON.stringify(days)) {
    throw new Error('weekly-schedule.json must define Monday through Sunday in order.');
  }
  if (!Array.isArray(schedule.classes) || schedule.classes.length !== 21) {
    throw new Error('weekly-schedule.json must define exactly 21 schedule rows.');
  }

  const rows = schedule.classes.map((item, index) => {
    if (!item.name || !item.duration || !item.category || !Array.isArray(item.times) || item.times.length !== days.length) {
      throw new Error(`weekly-schedule.json class at row ${index + 1} must include a name, duration, category, and seven day values.`);
    }

    const name = item.url
      ? `<a href="${escapeHtml(item.url)}">${escapeHtml(item.name)}</a>`
      : escapeHtml(item.name);
    const times = item.times.map(value => (
      value
        ? `<td class="schedule-time">${escapeHtml(value)}</td>`
        : '<td class="schedule-time schedule-time--empty"><span class="visually-hidden">No class</span></td>'
    )).join('');

    return `          <tr class="schedule-row schedule-row--${escapeHtml(item.category)}">
            <th scope="row" class="schedule-class">${name}</th>
            <td class="schedule-duration">${escapeHtml(item.duration)}</td>
            ${times}
          </tr>`;
  }).join('\n');

  const table = `<!-- Generated from weekly-schedule.json by build.js. -->
        <table class="weekly-schedule-table">
          <caption class="visually-hidden">Elemental 5 weekly schedule effective ${escapeHtml(schedule.effectiveDate)}. Times are Mountain Time.</caption>
          <thead>
            <tr>
              <th scope="col" class="schedule-class">Class</th>
              <th scope="col" class="schedule-duration">Duration</th>
              ${days.map(day => `<th scope="col">${day}</th>`).join('')}
            </tr>
          </thead>
          <tbody>
${rows}
          </tbody>
        </table>`;

  return src.replace(marker, table);
}

const navContent = renderLaunchTemplate(
  fs.readFileSync(path.join(PARTIALS, 'nav.html'), 'utf8'),
  'Partials/nav.html'
);
const footerContent = renderLaunchTemplate(
  fs.readFileSync(path.join(PARTIALS, 'footer.html'), 'utf8'),
  'Partials/footer.html'
);

const NAV_FETCH = /<div id=['"]site-nav['"]><\/div>[\s\S]*?<script>[\s\S]*?fetch\(['"][^'"]*nav\.html['"]\)[\s\S]*?<\/script>/;
const FOOTER_FETCH = /<div id=['"]site-footer['"][^>]*><\/div>[\s\S]*?<script>[\s\S]*?fetch\(['"][^'"]*footer\.html['"]\)[\s\S]*?<\/script>/;

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });

  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);

    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

if (fs.existsSync(OUT)) fs.rmSync(OUT, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

const entries = fs.readdirSync(ROOT, { withFileTypes: true });

// Publish shared partials so absolute fetch paths resolve in _site if needed.
const outPartials = path.join(OUT, 'Partials');
fs.mkdirSync(outPartials, { recursive: true });
for (const partial of ['nav.html', 'footer.html']) {
  const content = partial === 'nav.html' ? navContent : footerContent;
  fs.writeFileSync(path.join(outPartials, partial), content, 'utf8');
  console.log(`copied  Partials/${partial}`);
}

// Publish image assets referenced by the site pages.
copyDir(path.join(ROOT, 'assets'), path.join(OUT, 'assets'));
console.log('copied  assets/');
// Publish the content editor.
copyDir(path.join(ROOT, 'admin'), path.join(OUT, 'admin'));
console.log('copied  admin/');
// Publish hidden/internal static experiences that live outside the root page list.
copyDir(path.join(ROOT, 'kiosk'), path.join(OUT, 'kiosk'));
console.log('copied  kiosk/');
copyDir(path.join(ROOT, 'coach-home'), path.join(OUT, 'coach-home'));
console.log('copied  coach-home/');

for (const entry of entries) {
  if (!entry.isFile()) continue;
  if (entry.name.startsWith('.')) continue;
  if (['_site', 'Partials', 'build.js', 'launch.config.js', 'netlify.toml', 'package.json'].includes(entry.name)) continue;
  if (entry.name.endsWith('.html')) continue;

  fs.copyFileSync(path.join(ROOT, entry.name), path.join(OUT, entry.name));
  console.log(`copied  ${entry.name}`);
}

let navInjected = 0;
let footerInjected = 0;
let unchanged = 0;
let htmlTotal = 0;

for (const entry of entries) {
  if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
  if (entry.name === 'store.html') continue;

  htmlTotal++;
  let src = fs.readFileSync(path.join(ROOT, entry.name), 'utf8');
  const hadNavFetch = NAV_FETCH.test(src);
  const hadFooterFetch = FOOTER_FETCH.test(src);

  if (hadNavFetch) {
    src = src.replace(NAV_FETCH, navContent);
    navInjected++;
    console.log(`nav     ${entry.name}`);
  }

  if (hadFooterFetch) {
    src = src.replace(FOOTER_FETCH, footerContent);
    footerInjected++;
    console.log(`footer  ${entry.name}`);
  }

  src = renderWeeklySchedule(src, entry.name);
  src = renderLaunchTemplate(src, entry.name);

  if (!hadNavFetch && !hadFooterFetch) {
    unchanged++;
    console.log(`skipped ${entry.name}  (no fetch pattern found)`);
  }

  fs.writeFileSync(path.join(OUT, entry.name), src, 'utf8');
}

console.log(`\nDone - ${navInjected} files had nav inlined, ${footerInjected} files had footer inlined, ${unchanged} had no fetch pattern.`);
console.log(`Output: _site/  (${htmlTotal} HTML files total)`);
