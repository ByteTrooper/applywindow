import { setKey, hasKey, tool, sql, lit } from './mcp.js';
import * as applyWindow from './panels/window.js';
import * as edge from './panels/edge.js';
import * as ghost from './panels/ghost.js';
import * as gps from './panels/gps.js';
import * as skills from './panels/skills.js';

const PANELS = [applyWindow, edge, ghost, gps, skills];
const $ = s => document.querySelector(s);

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
    skills: $('#skills').value.split(',').map(s => s.trim()).filter(Boolean),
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
  const btn = $('#profile button');
  btn.disabled = true;
  const profile = readProfile();
  $('#status').textContent = 'Finding your data twin…';
  let twin = null;
  try { twin = await findTwin(profile); } catch (err) { $('#status').textContent = `Twin lookup failed: ${err.message}`; }
  if (twin) $('#status').textContent = `Data twin: candidate #${twin.id}, ${twin.headline}, ${twin.total_experience_yrs} yrs (fictional name), closest real profile to yours.`;
  else if ($('#status').textContent.startsWith('Finding')) $('#status').textContent = 'No close profile found; panels use your inputs only.';
  const ctx = { profile, twin, tool, sql, lit };
  await Promise.allSettled(PANELS.map(p => {
    const body = $(`#panels > #${p.id} .body`); // form has an input with id="skills" too
    body.innerHTML = '<p class="muted">Loading…</p>';
    return p.render(body, ctx).catch(err => {
      const e = document.createElement('p');
      e.className = 'err';
      e.textContent = err.message;
      body.replaceChildren(e);
    });
  }));
  btn.disabled = false;
}

// Build one section per panel.
$('#panels').innerHTML = PANELS.map(p =>
  `<section id="${p.id}" class="panel"><h2>${p.title}</h2><p class="sub">${p.subtitle ?? ''}</p><div class="body"></div></section>`).join('');
$('#nav').innerHTML = PANELS.map(p => `<a href="#${p.id}">${p.title}</a>`).join('');
$('#profile').addEventListener('submit', run);
