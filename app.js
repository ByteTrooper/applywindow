import { setKey, hasKey, tool as rawTool, sql as rawSql, lit } from './mcp.js';
import * as applyWindow from './panels/window.js';
import * as edge from './panels/edge.js';
import * as ghost from './panels/ghost.js';
import * as gps from './panels/gps.js';
import * as skills from './panels/skills.js';
import * as insight from './panels/insight.js';

const PANELS = [applyWindow, edge, ghost, gps, skills, insight];
const $ = s => document.querySelector(s);

// Cap in-flight MCP calls at 3: five panels bursting at once trip the key's 429 limit.
let active = 0; const waiting = [];
const limited = fn => async (...a) => {
  if (active >= 3) await new Promise(r => waiting.push(r));
  active++;
  try { return await fn(...a); } finally { active--; waiting.shift()?.(); }
};
// Every live reply is kept by call, so a run can be saved as demo.json and replayed offline.
const rec = {}; window.__rec = rec;
const callKey = (n, a) => n + ' ' + JSON.stringify(a);
const live = {
  tool: limited(async (n, a = {}) => (rec[callKey(n, a)] = await rawTool(n, a))),
  sql: limited(async q => (rec[callKey('sql', q)] = await rawSql(q))),
};
const replay = calls => {
  const get = k => { if (!(k in calls)) throw new Error('not in the recording'); return structuredClone(calls[k]); };
  return { tool: async (n, a = {}) => get(callKey(n, a)), sql: async q => get(callKey('sql', q)) };
};
let demo = null, demoCtx = null;

// Closest real candidate to the typed profile, so candidate-id tools (match_jobs_to_candidate etc.) work.
async function findTwin(p, { sql, tool }) {
  const skillList = p.skills.map(lit).join(',');
  const rows = await sql(`
    SELECT c.id, COUNT(*) AS overlap
    FROM candidates c
    JOIN candidate_skills cs ON cs.candidate_id = c.id
    JOIN cities ci ON ci.id = c.current_city_id
    WHERE cs.skill IN (${skillList})
      AND c.total_experience_yrs BETWEEN ${p.exp - 1.5} AND ${p.exp + 1.5}
      ${p.city ? `AND ci.name LIKE ${lit('%' + p.city + '%')}` : ''}
    GROUP BY c.id
    ORDER BY overlap DESC, MAX(c.last_active_on) DESC
    LIMIT 1`);
  return rows[0] ? tool('get_candidate', { candidate_id: rows[0].id, applications_limit: 20 }) : null;
}

function readProfile() {
  return {
    skills: $('#skillset').value.split(',').map(s => s.trim()).filter(Boolean),
    exp: Number($('#exp').value) || 0,
    city: $('#city').value.trim(),
    ctc: Number($('#ctc').value) || 0,
  };
}

async function render(profile, io, mode) {
  const btn = $('#profile button');
  btn.disabled = true;
  const t0 = performance.now();
  $('#status').textContent = mode === 'live' ? 'Finding your data twin…' : 'Loading the recording…';
  let twin = null, twinFailed = false;
  try { twin = await findTwin(profile, io); } catch { twinFailed = true; }
  if (mode === 'live' && twinFailed && demo) return showDemo('hirist did not answer, so this shows the recording instead.');
  $('#who').textContent = `${mode === 'demo' ? 'Sample profile' : 'Your profile'}: ${profile.skills.join(', ')}, ${profile.exp} yrs${profile.city ? ', ' + profile.city : ''}`;
  const twinLine = twin ? `Data twin: candidate #${twin.id}, ${twin.headline}, ${twin.total_experience_yrs} yrs (fictional name). The twin is a different person from the profile: it supplies the comparison pool for Career GPS (its role and peers) and the match scores in Apply Window. Your Edge ranks the profile's own ${profile.exp} yrs against each job's real applicants.` : 'No close profile found; panels use your inputs only.';
  const ctx = { profile, twin, lit, ...io, ranAt: mode === 'demo' ? `${demo.recorded} (recording)` : new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC' };
  if (mode === 'demo') demoCtx = ctx;
  let fellBack = 0, failed = 0;
  await Promise.allSettled(PANELS.map(async p => {
    const body = $(`#panels > #${p.id} .body`); // scoped so a form id can never shadow a panel id
    body.setAttribute('aria-busy', 'true');
    if (mode === 'live') body.innerHTML = '<p class="muted loading">Querying live hirist data, about 5 to 12 seconds…</p>';
    try { await p.render(body, ctx); }
    catch {
      // live call throttled, timed out or errored: show the recording, never the raw error
      try {
        if (mode !== 'live' || !demoCtx) throw 0;
        await p.render(body, demoCtx);
        body.insertAdjacentHTML('afterbegin', '<p class="note">Live call failed; showing the recorded sample.</p>');
        fellBack++;
      } catch { body.innerHTML = '<p class="muted">Not available right now.</p>'; failed++; }
    } finally { body.removeAttribute('aria-busy'); }
  }));
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  const lead = mode === 'demo' ? RECORDED
    : `Live from hirist in ${secs} s.`;
  const tail = fellBack ? ` hirist did not answer for ${fellBack} panel${fellBack > 1 ? 's' : ''}; ${fellBack > 1 ? 'they show' : 'it shows'} the recording instead.` : failed ? ` ${failed} panel${failed > 1 ? 's' : ''} could not load.` : '';
  $('#status').textContent = `${lead} ${twinLine}${tail}`;
  btn.disabled = false;
}

const RECORDED = 'Recorded from the hirist MCP on 19 December 2026.';

async function showDemo(why = '') {
  const p = demo.profile;
  $('#skillset').value = p.skills.join(', '); $('#exp').value = p.exp; $('#city').value = p.city; $('#ctc').value = p.ctc;
  await render(p, replay(demo.calls), 'demo');
  if (why) $('#status').textContent = `${why} ${$('#status').textContent}`;
}

async function run(e) {
  e?.preventDefault();
  const k = $('#key');
  if (k.value) { setKey(k.value); k.value = ''; k.required = false; k.placeholder = 'key set; type to replace'; }
  if (!hasKey()) return;
  const profile = readProfile();
  if (!profile.skills.length) { $('#status').textContent = 'Add at least one skill, comma-separated.'; $('#skillset').focus(); return; }
  await render(profile, live, 'live');
}

// Build one section per panel.
const num = i => String(i + 1).padStart(2, '0');
$('#panels').innerHTML = PANELS.map((p, i) =>
  `<section id="${p.id}" class="panel"><p class="kicker">${num(i)} ${p.title}</p><h2>${p.subtitle}</h2><p class="sub">${p.proves}</p><div class="body"><p class="muted">Loading…</p></div></section>`).join('');
$('#nav').innerHTML = PANELS.map((p, i) => `<a href="#${p.id}"><span>${num(i)}</span> ${p.title}</a>`).join('');
// one fade-up per panel as it scrolls in
const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }));
document.querySelectorAll('.panel').forEach(s => io.observe(s));
$('#profile').addEventListener('submit', run);
// recording is inlined by tools/inline.py, so a cold load needs no fetch
Promise.resolve().then(() => { demo = JSON.parse($('#demo').textContent); return showDemo(); })
  .catch(() => { $('#status').textContent = 'Enter a hirist MCP key below and press Run live.'; });

// Motion: count the big numbers up as panels render. Final value is the text that shipped.
const prefersLessMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
function countUp(el) {
  const raw = el.textContent.trim();
  const m = raw.match(/^([^0-9]*)([0-9][0-9,]*(?:\.[0-9]+)?)(.*)$/);
  if (!m || prefersLessMotion || el.dataset.counted) return;
  el.dataset.counted = '1';
  const dec = (m[2].split('.')[1] || '').length;
  const target = parseFloat(m[2].replace(/,/g, ''));
  const comma = m[2].includes(',');
  const fmt = v => {
    let s = v.toFixed(dec);
    if (comma) s = Number(s).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    return m[1] + s + m[3];
  };
  let t0 = null;
  el.textContent = fmt(0);
  const step = t => {
    if (t0 === null) t0 = t;
    const p = Math.min(1, (t - t0) / 900);
    el.textContent = fmt(target * (1 - Math.pow(1 - p, 3)));
    if (p < 1) requestAnimationFrame(step); else el.textContent = raw;
  };
  requestAnimationFrame(step);
}
const bigsIn = node => (node.matches && node.matches('.big') ? [node] : []).concat(node.querySelectorAll ? [...node.querySelectorAll('.big')] : []);
new MutationObserver(muts => muts.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) bigsIn(n).forEach(countUp); })))
  .observe(document.body, { childList: true, subtree: true });
document.querySelectorAll('.big').forEach(countUp);

// Nav: mark the panel you are reading, for the eye and for a screen reader.
const navLinks = [...document.querySelectorAll('#nav a')];
const panelEls = [...document.querySelectorAll('.panel')];
const setCurrent = id => navLinks.forEach(a => {
  if (a.getAttribute('href') === '#' + id) a.setAttribute('aria-current', 'true');
  else a.removeAttribute('aria-current');
});
navLinks.forEach(a => a.addEventListener('click', () => setCurrent(a.getAttribute('href').slice(1))));
const navIo = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) setCurrent(e.target.id); }), { rootMargin: '-45% 0px -50% 0px' });
panelEls.forEach(s => navIo.observe(s));
