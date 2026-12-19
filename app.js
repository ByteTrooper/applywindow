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
const tool = limited(rawTool), sql = limited(rawSql);

// Closest real candidate to the typed profile, so candidate-id tools (match_jobs_to_candidate etc.) work.
async function findTwin(p) {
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

async function run(e) {
  e?.preventDefault();
  const k = $('#key');
  if (k.value) { setKey(k.value); k.value = ''; k.required = false; k.placeholder = 'key set; type to replace'; }
  if (!hasKey()) return;
  const profile = readProfile();
  if (!profile.skills.length) { $('#status').textContent = 'Add at least one skill, comma-separated.'; $('#skillset').focus(); return; }
  const btn = $('#profile button');
  btn.disabled = true;
  const t0 = performance.now();
  $('#status').textContent = 'Finding your data twin…';
  let twin = null;
  try { twin = await findTwin(profile); } catch (err) { $('#status').textContent = `Twin lookup failed: ${friendly(err)}`; }
  const twinLine = twin ? `Data twin: candidate #${twin.id}, ${twin.headline}, ${twin.total_experience_yrs} yrs (fictional name), the closest real profile to yours.`
    : $('#status').textContent.startsWith('Finding') ? 'No close profile found; panels use your inputs only.' : $('#status').textContent;
  const ctx = { profile, twin, tool, sql, lit };
  let done = 0, failed = 0;
  const tick = () => { $('#status').textContent = `${twinLine} ${done} of ${PANELS.length} panels ready…`; };
  tick();
  await Promise.allSettled(PANELS.map(p => {
    const body = $(`#panels > #${p.id} .body`); // scoped so a form id can never shadow a panel id
    body.setAttribute('aria-busy', 'true');
    body.innerHTML = '<p class="muted loading">Querying live hirist data, about 5 to 12 seconds…</p>';
    return p.render(body, ctx).catch(err => {
      const e = document.createElement('p');
      e.className = 'err';
      e.textContent = `${friendly(err)} Press “Show my window” to retry.`;
      body.replaceChildren(e);
      failed++;
    }).finally(() => { body.removeAttribute('aria-busy'); done++; tick(); });
  }));
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  $('#status').textContent = failed ? `${twinLine} ${failed} of ${PANELS.length} panels failed after ${secs} s; press “Show my window” to retry.` : `${twinLine} Ready in ${secs} s.`;
  btn.disabled = false;
}

function friendly(err) {
  const m = String(err?.message ?? err);
  if (m.includes('429')) return 'hirist is rate-limiting right now (HTTP 429).';
  if (m.includes('401')) return 'The MCP key was rejected (HTTP 401). Check it and try again.';
  if (m.includes('Failed to fetch') || m.includes('NetworkError')) return 'Could not reach hirist. Check your connection.';
  return m.slice(0, 200);
}

// Build one section per panel.
$('#panels').innerHTML = PANELS.map(p =>
  `<section id="${p.id}" class="panel"><h2>${p.title}</h2><p class="sub">${p.subtitle ?? ''}</p><div class="body"><p class="muted">Fills in when you press “Show my window”.</p></div></section>`).join('');
$('#nav').innerHTML = PANELS.map(p => `<a href="#${p.id}">${p.title}</a>`).join('');
$('#profile').addEventListener('submit', run);
