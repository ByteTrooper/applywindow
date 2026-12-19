export const id = 'skills';
export const title = 'Skill Radar';
export const subtitle = "Whether your stack is rising, and what to add next.";
export const proves = "Demand trend for each skill, and the one skill that opens the most jobs.";

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (x, d = 1) => (x == null || isNaN(x) ? '–' : Number(x).toFixed(d));
const pct = x => `${x >= 0 ? '+' : ''}${num(x * 100, 0)}%`;
const MIN_SAL_N = 5; // fewer disclosed salaries than this and an average says nothing

function spark(vals, w = 120, h = 28) {
  const max = Math.max(...vals, 1), step = w / Math.max(vals.length - 1, 1);
  const pts = vals.map((v, i) => `${(i * step).toFixed(1)},${(h - 2 - (v / max) * (h - 4)).toFixed(1)}`).join(' ');
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
}

// The 12 complete months before the data's latest (partial) month, e.g. "2026-12" -> 2025-12..2026-11.
function window12(latest) {
  const [y, mo] = latest.split('-').map(Number);
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(y, mo - 13 + i, 1));
    return d.toISOString().slice(0, 7);
  });
}

// Trend = mean of last 6 months vs the 6 before, +/-10% band. Months with no postings count as 0.
function trend(monthly, months) {
  const by = new Map(monthly.map(x => [x.month, Number(x.jobs) || 0]));
  const m = months.map(k => by.get(k) ?? 0);
  const a = m.slice(0, 6).reduce((s, v) => s + v, 0), b = m.slice(6).reduce((s, v) => s + v, 0);
  const chg = a ? b / a - 1 : null;
  const flag = chg == null ? ['new', 'warn'] : chg > 0.1 ? ['rising', 'good'] : chg < -0.1 ? ['falling', 'bad'] : ['flat', 'warn'];
  return { m, chg, flag };
}

async function insight(ctx, skill, city) {
  try { return await ctx.tool('skill_market_insights', city ? { skill, city } : { skill }); }
  catch { try { return city ? await ctx.tool('skill_market_insights', { skill }) : null; } catch { return null; } }
}

export async function render(el, ctx) {
  const { profile, sql, lit } = ctx;
  const typed = profile.skills ?? [];
  if (!typed.length) { el.innerHTML = '<p class="muted">Add some skills.</p>'; return; }

  // Map free text to exact skill names, case-insensitive; typos get sound-alike suggestions.
  const rows = await sql(`SELECT DISTINCT skill FROM job_skills WHERE LOWER(skill) IN (${typed.map(s => lit(s.toLowerCase())).join(',')})`);
  const byLower = new Map(rows.map(r => [r.skill.toLowerCase(), r.skill]));
  const skills = [...new Set(typed.map(s => byLower.get(s.toLowerCase())).filter(Boolean))];
  const unmatched = typed.filter(s => !byLower.has(s.toLowerCase()));
  let unmatchedHtml = '';
  if (unmatched.length) {
    const sugg = await sql(`SELECT skill, COUNT(*) n FROM job_skills WHERE SOUNDEX(skill) IN (${unmatched.map(s => `SOUNDEX(${lit(s)})`).join(',')})
      GROUP BY skill ORDER BY n DESC LIMIT 5`).catch(() => []);
    unmatchedHtml = `<p class="warn">No exact match for: ${unmatched.map(s => `<span class="pill">${esc(s)}</span>`).join(' ')}.
      ${sugg.length ? `Did you mean ${sugg.map(r => `<span class="pill">${esc(r.skill)}</span>`).join(' ')}?` : 'Check spelling (e.g. "Kubernetes", "Node.js").'}</p>`;
  }
  if (!skills.length) { el.innerHTML = unmatchedHtml; return; }

  const S = skills.map(lit).join(',');
  const exp = Number(profile.exp) || 0;
  const cityLike = profile.city ? lit('%' + profile.city + '%') : null;
  const cityCond = cityLike
    ? `AND EXISTS (SELECT 1 FROM job_locations jl JOIN cities ci ON ci.id=jl.city_id WHERE jl.job_id=j.id AND ci.name LIKE ${cityLike})` : '';
  // Fit = active, experience in range, you hold >=60% of the job's mandatory skills (and at least one).
  const F = `WITH cand AS (SELECT DISTINCT job_id FROM job_skills WHERE is_mandatory=1 AND skill IN (${S})),
    f AS (SELECT j.id, CASE WHEN j.salary_disclosed=1 THEN j.max_salary_lpa END sal,
      SUM(s.is_mandatory) m, SUM(s.is_mandatory=1 AND s.skill IN (${S})) h
    FROM cand JOIN jobs j ON j.id=cand.job_id JOIN job_skills s ON s.job_id=j.id
    WHERE j.status='active' AND j.min_experience_yrs<=${exp} AND j.max_experience_yrs>=${exp} ${cityCond}
    GROUP BY j.id, sal)`;

  // Market baseline for the jobs-per-candidate ratio: all active jobs / all candidates, same city scope.
  const baseSql = cityLike
    ? `SELECT (SELECT COUNT(DISTINCT j.id) FROM jobs j JOIN job_locations jl ON jl.job_id=j.id JOIN cities ci ON ci.id=jl.city_id WHERE j.status='active' AND ci.name LIKE ${cityLike}) jobs,
        (SELECT COUNT(*) FROM candidates c JOIN cities ci ON ci.id=c.current_city_id WHERE ci.name LIKE ${cityLike}) cands`
    : `SELECT (SELECT COUNT(*) FROM jobs WHERE status='active') jobs, (SELECT COUNT(*) FROM candidates) cands`;

  const [ins, base, next, latestRow, mkt, natMkt] = await Promise.all([
    Promise.all(skills.map(s => insight(ctx, s, profile.city))),
    sql(`${F} SELECT COUNT(*) n, AVG(sal) sal, COUNT(sal) ns FROM f WHERE h>=CEIL(0.6*m)`),
    sql(`${F} SELECT s.skill, COUNT(*) n, AVG(f.sal) sal, COUNT(f.sal) ns FROM f
      JOIN job_skills s ON s.job_id=f.id AND s.is_mandatory=1 AND s.skill NOT IN (${S})
      WHERE f.h=CEIL(0.6*f.m)-1 GROUP BY s.skill ORDER BY n DESC LIMIT 5`),
    sql(`SELECT DATE_FORMAT(MAX(posted_at),'%Y-%m') m FROM jobs`),
    sql(baseSql),
    cityLike ? sql(`SELECT (SELECT COUNT(*) FROM jobs WHERE status='active') jobs, (SELECT COUNT(*) FROM candidates) cands`) : null,
  ]);
  const months = window12(latestRow[0].m);
  const [w0, wMid, wEnd] = [months[0], months[6], latestRow[0].m].map(m => lit(m + '-01'));
  const ratioOf = r => (Number(r?.cands) ? Number(r.jobs) / Number(r.cands) : null);
  const cityBase = ratioOf(mkt[0]), natBase = natMkt ? ratioOf(natMkt[0]) : cityBase;

  const rowsData = skills.map((s, i) => {
    const d = ins[i];
    if (!d) return { s, d };
    return { s, d, ...trend(d.demand?.monthly_postings ?? [], months) };
  });

  // Falling skill -> among its 20 most co-posted skills (same 12 months, all India), the most co-posted one whose own postings rose >10%.
  const adj = await Promise.all(rowsData.map(r => r.flag?.[0] !== 'falling' ? null : sql(`
    WITH co AS (SELECT s2.skill, COUNT(*) n FROM job_skills s1
      JOIN jobs j ON j.id=s1.job_id AND j.posted_at>=${w0} AND j.posted_at<${wEnd}
      JOIN job_skills s2 ON s2.job_id=s1.job_id AND s2.skill NOT IN (${S})
      WHERE s1.skill=${lit(r.s)} GROUP BY s2.skill ORDER BY n DESC LIMIT 20)
    SELECT co.skill, co.n, SUM(j.posted_at>=${wMid}) b, SUM(j.posted_at<${wMid}) a
    FROM co JOIN job_skills s ON s.skill=co.skill JOIN jobs j ON j.id=s.job_id AND j.posted_at>=${w0} AND j.posted_at<${wEnd}
    GROUP BY co.skill, co.n HAVING a>0 AND b>1.1*a ORDER BY co.n DESC LIMIT 1`).then(x => x[0] ?? null).catch(() => null)));

  const alarms = [];
  const alarm = rowsData.map((r, i) => {
    const { s, d } = r;
    if (!d) return `<tr><td>${esc(s)}</td><td colspan="4" class="muted">no data</td></tr>`;
    const active = Number(d.demand?.active_jobs) || 0, cands = Number(d.supply?.candidates) || 0;
    const ratio = cands ? active / cands : null;
    const b = d.city ? cityBase : natBase; // tool falls back to all India when the city is unknown
    const scope = d.city ? esc(d.city) : 'all India';
    if (r.flag[0] === 'falling') {
      const a = adj[i];
      alarms.push(`<p class="bad"><b>${esc(s)}</b> postings fell ${pct(r.chg)} (${scope}).${a
        ? ` Add <b>${esc(a.skill)}</b>: posted alongside it in ${Number(a.n).toLocaleString()} jobs, and its own postings are up ${pct(a.b / a.a - 1)} (all India).`
        : ' No co-posted skill is rising.'}</p>`);
    }
    return `<tr><td><b>${esc(s)}</b><div class="muted">${scope}</div></td><td>${spark(r.m)}</td>
      <td><span class="pill ${r.flag[1]}">${r.flag[0]}${r.chg == null ? '' : ` ${pct(r.chg)}`}</span></td>
      <td>${active.toLocaleString()} jobs / ${cands.toLocaleString()} people</td>
      <td class="${ratio == null || b == null ? 'muted' : ratio >= b ? 'good' : 'warn'}">${num(ratio, 2)} jobs per candidate<div class="muted">market ${num(b, 2)}</div></td></tr>`;
  }).join('');

  const b = base[0] ?? { n: 0, sal: null, ns: 0 };
  const bSal = Number(b.ns) >= MIN_SAL_N ? Number(b.sal) : null;
  const where = `${esc(profile.city || 'all cities')}, ${num(exp)} yrs`;
  const nextCards = next.map((r, i) => {
    const rSal = Number(r.ns) >= MIN_SAL_N ? Number(r.sal) : null;
    const up = bSal != null && rSal != null ? rSal - bSal : null;
    const salHtml = up == null
      ? `<div class="muted">salary n/a (${Number(r.ns) || 0} disclosed)</div>`
      : `<div class="${up >= 0 ? 'good' : 'bad'}">${up >= 0 ? '+' : ''}${num(up)} LPA: these jobs avg ${num(rSal)} max vs ${num(bSal)} for your fits (${Number(r.ns)} disclosed)</div>`;
    return `<div class="card"><div class="muted">${i === 0 ? 'Best next skill' : `#${i + 1}`}</div>
      <div class="big">+${Number(r.n).toLocaleString()}</div><div>jobs if you add <b>${esc(r.skill)}</b></div>${salHtml}</div>`;
  }).join('');

  el.innerHTML = `${unmatchedHtml}
    <h3>Skill alarm</h3>
    ${alarms.join('') || '<p class="good">None of your skills is losing postings.</p>'}
    <table><thead><tr><th>Skill</th><th>Postings/month, ${esc(months[0])} to ${esc(months[11])}</th><th>Trend</th><th>Active demand vs supply</th><th>Jobs per candidate</th></tr></thead>
    <tbody>${alarm}</tbody></table>
    <p class="muted">Trend: postings in the last 6 complete months vs the 6 before (${esc(latestRow[0].m)} is partial, left out); +/-10% counts as flat.
      Jobs per candidate = active jobs / candidates with the skill in this dataset; "market" = all active jobs / all candidates in the same scope. Above market = scarcer skill.</p>
    <h3>Next skill</h3>
    <p>You fit <b>${Number(b.n).toLocaleString()}</b> active jobs today (${where})${Number(b.n) ? `, avg max salary <b>${num(bSal)} LPA</b> (${Number(b.ns) || 0} disclosed)` : ''}.</p>
    <div class="cards">${nextCards || '<p class="muted">No single skill opens new jobs here.</p>'}</div>
    <p class="muted">"Fit" = active job, your experience inside its range${profile.city ? ', in your city' : ''}, and you hold at least 60% of its mandatory skills (and at least one). "+N" = jobs one skill short that this skill completes. Salary = avg disclosed max_salary_lpa, shown only with ${MIN_SAL_N}+ disclosed.</p>`;
}
