export const id = 'skills';
export const title = 'Skill Radar';
export const subtitle = 'Is your stack rising or fading, and which one skill opens the most doors next.';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (x, d = 1) => (x == null || isNaN(x) ? '–' : Number(x).toFixed(d));

function spark(vals, w = 120, h = 28) {
  const max = Math.max(...vals, 1), step = w / Math.max(vals.length - 1, 1);
  const pts = vals.map((v, i) => `${(i * step).toFixed(1)},${(h - 2 - (v / max) * (h - 4)).toFixed(1)}`).join(' ');
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
}

// Last 12 complete months; trend = mean of last 6 vs first 6, +/-10% band.
function trend(monthly) {
  const cur = new Date().toISOString().slice(0, 7);
  const m = monthly.filter(x => x.month < cur).slice(-12).map(x => x.jobs);
  const avg = a => a.reduce((s, v) => s + v, 0) / (a.length || 1);
  const half = Math.floor(m.length / 2);
  const chg = avg(m.slice(0, half)) ? avg(m.slice(half)) / avg(m.slice(0, half)) - 1 : 0;
  const flag = chg > 0.1 ? ['rising', 'good'] : chg < -0.1 ? ['falling', 'bad'] : ['flat', 'warn'];
  return { m, chg, flag };
}

async function insight(ctx, skill, city) {
  try { return await ctx.tool('skill_market_insights', city ? { skill, city } : { skill }); }
  catch { return city ? ctx.tool('skill_market_insights', { skill }) : null; }
}

export async function render(el, ctx) {
  const { profile, sql, lit } = ctx;
  const typed = profile.skills;
  if (!typed.length) { el.innerHTML = '<p class="muted">Add some skills.</p>'; return; }

  // Map free text to exact skill names, case-insensitive.
  const rows = await sql(`SELECT DISTINCT skill FROM job_skills WHERE LOWER(skill) IN (${typed.map(s => lit(s.toLowerCase())).join(',')})`);
  const byLower = new Map(rows.map(r => [r.skill.toLowerCase(), r.skill]));
  const skills = [...new Set(typed.map(s => byLower.get(s.toLowerCase())).filter(Boolean))];
  const unmatched = typed.filter(s => !byLower.has(s.toLowerCase()));
  const unmatchedHtml = unmatched.length
    ? `<p class="warn">No exact match for: ${unmatched.map(s => `<span class="pill">${esc(s)}</span>`).join(' ')}. Check spelling (e.g. "Kubernetes", "Node.js").</p>` : '';
  if (!skills.length) { el.innerHTML = unmatchedHtml; return; }

  const S = skills.map(lit).join(',');
  const exp = Number(profile.exp) || 0;
  const cityCond = profile.city
    ? `AND EXISTS (SELECT 1 FROM job_locations jl JOIN cities ci ON ci.id=jl.city_id WHERE jl.job_id=j.id AND ci.name LIKE ${lit('%' + profile.city + '%')})` : '';
  // Fit = active, experience in range, you hold >=60% of the job's mandatory skills (and at least one).
  const F = `WITH cand AS (SELECT DISTINCT job_id FROM job_skills WHERE is_mandatory=1 AND skill IN (${S})),
    f AS (SELECT j.id, CASE WHEN j.salary_disclosed=1 THEN j.max_salary_lpa END sal,
      SUM(s.is_mandatory) m, SUM(s.is_mandatory=1 AND s.skill IN (${S})) h
    FROM cand JOIN jobs j ON j.id=cand.job_id JOIN job_skills s ON s.job_id=j.id
    WHERE j.status='active' AND j.min_experience_yrs<=${exp} AND j.max_experience_yrs>=${exp} ${cityCond}
    GROUP BY j.id, sal)`;

  const [ins, base, next] = await Promise.all([
    Promise.all(skills.map(s => insight(ctx, s, profile.city))),
    sql(`${F} SELECT COUNT(*) n, AVG(sal) sal FROM f WHERE h>=CEIL(0.6*m)`),
    sql(`${F} SELECT s.skill, COUNT(*) n, AVG(f.sal) sal FROM f
      JOIN job_skills s ON s.job_id=f.id AND s.is_mandatory=1 AND s.skill NOT IN (${S})
      WHERE f.h=CEIL(0.6*f.m)-1 GROUP BY s.skill ORDER BY n DESC LIMIT 5`),
  ]);

  const alarm = skills.map((s, i) => {
    const d = ins[i];
    if (!d) return `<tr><td>${esc(s)}</td><td colspan="4" class="muted">no data</td></tr>`;
    const { m, chg, flag } = trend(d.demand?.monthly_postings ?? []);
    const active = d.demand?.active_jobs ?? 0, cands = d.supply?.candidates ?? 0;
    const ratio = cands ? active / cands : null;
    return `<tr><td><b>${esc(s)}</b></td><td>${spark(m)}</td>
      <td><span class="pill ${flag[1]}">${flag[0]} ${chg >= 0 ? '+' : ''}${num(chg * 100, 0)}%</span></td>
      <td>${active.toLocaleString()} jobs / ${cands.toLocaleString()} people</td>
      <td class="${ratio >= 1 ? 'good' : 'warn'}">${num(ratio, 2)} jobs per candidate</td></tr>`;
  }).join('');

  const b = base[0] ?? { n: 0, sal: null };
  const where = `${esc(profile.city || 'all cities')}, ${num(exp)} yrs`;
  const nextCards = next.map((r, i) => {
    const up = b.sal != null && r.sal != null ? r.sal - b.sal : null;
    const cls = up == null ? 'muted' : up >= 0 ? 'good' : 'bad';
    return `<div class="card"><div class="muted">${i === 0 ? 'Best next skill' : `#${i + 1}`}</div>
      <div class="big">+${Number(r.n).toLocaleString()}</div><div>jobs if you add <b>${esc(r.skill)}</b></div>
      <div class="${cls}">${up == null ? 'salary n/a' : `${up >= 0 ? '+' : ''}${num(up)} LPA`} avg max salary (${num(r.sal)} vs ${num(b.sal)})</div></div>`;
  }).join('');

  el.innerHTML = `${unmatchedHtml}
    <h3>Skill alarm</h3>
    <table><thead><tr><th>Skill</th><th>Postings/month, last 12</th><th>Trend</th><th>Active demand vs supply</th><th>Ratio</th></tr></thead>
    <tbody>${alarm}</tbody></table>
    <p class="muted">Trend: last 6 months vs the 6 before (complete months only), ${profile.city ? esc(profile.city) : 'all India'}. Ratio = active jobs / candidates with the skill.</p>
    <h3>Next skill</h3>
    <p>You fit <b>${Number(b.n).toLocaleString()}</b> active jobs today (${where}), avg max salary <b>${num(b.sal)} LPA</b>.</p>
    <div class="cards">${nextCards || '<p class="muted">No single skill opens new jobs here.</p>'}</div>
    <p class="muted">"Fit" = active job, your experience inside its range${profile.city ? ', in your city' : ''}, and you hold at least 60% of its mandatory skills (and at least one). "+N" = jobs one skill short that this skill completes. Salary = avg disclosed max_salary_lpa.</p>`;
}
