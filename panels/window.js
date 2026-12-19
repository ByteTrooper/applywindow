export const id = 'window';
export const title = 'Apply Window';
export const subtitle = "Apply early, to companies that actually reply.";
export const proves = "Five to send today and the ones to skip, each with the chance of any recruiter action at all and, separately, how often that company shortlists.";

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (x, d = 1) => `${(x * 100).toFixed(d)}%`;
const ANYWHERE = "'Anywhere in India/Multiple Locations','Any Location','Metros'";
const BUCKETS = ['0-2', '3-7', '8-30', '30+'];
const bucketOf = d => d <= 2 ? '0-2' : d <= 7 ? '3-7' : d <= 30 ? '8-30' : '30+';

let baseCache = null; // per page load

async function baseRates(sql) {
  if (baseCache) return baseCache;
  baseCache = (async () => {
    const [age, fit, today] = await Promise.all([
      sql(`SELECT CASE WHEN d<0 THEN 'repost' WHEN d<=2 THEN '0-2' WHEN d<=7 THEN '3-7' WHEN d<=30 THEN '8-30' ELSE '30+' END b,
             COUNT(*) n, AVG(status='Shortlisted') sl, AVG(status='Applied') untouched
           FROM (SELECT DATEDIFF(a.applied_on, j.posted_at) d, a.status FROM applications a JOIN jobs j ON j.id=a.job_id) t GROUP BY b`),
      // 10% sample keeps the 3-table join under the timeout
      sql(`SELECT CASE WHEN c.total_experience_yrs<j.min_experience_yrs THEN 'under' WHEN c.total_experience_yrs>j.max_experience_yrs THEN 'over' ELSE 'in' END f,
             COUNT(*) n, AVG(a.status='Shortlisted') sl
           FROM applications a JOIN jobs j ON j.id=a.job_id JOIN candidates c ON c.id=a.candidate_id
           WHERE a.id % 10 = 0 GROUP BY f`),
      sql(`SELECT MAX(applied_on) d FROM applications`),
    ]);
    const by = Object.fromEntries(age.map(r => [r.b, r]));
    const total = age.reduce((s, r) => s + +r.n, 0);
    const untouched = age.reduce((s, r) => s + r.n * r.untouched, 0) / total;
    const slAll = age.reduce((s, r) => s + r.n * r.sl, 0) / total;
    const fitAll = fit.reduce((s, r) => s + r.n * r.sl, 0) / fit.reduce((s, r) => s + +r.n, 0);
    return {
      age: by, total, untouched, slAll, respondAll: 1 - untouched,
      fit: Object.fromEntries(fit.map(r => [r.f, { sl: +r.sl, mult: r.sl / fitAll }])),
      today: String(today[0]?.d ?? '2026-12-15').slice(0, 10),
    };
  })();
  return baseCache.catch(e => { baseCache = null; throw e; });
}

function candidateSql(p, lit) {
  const skills = p.skills.map(lit).join(','), exp = Number(p.exp) || 0;
  const city = p.city ? `ci.name LIKE ${lit('%' + p.city + '%')} OR ci.region LIKE ${lit('%' + p.city + '%')} OR ` : '';
  return `SELECT j.id, j.title, co.name company, j.company_id, j.min_experience_yrs mn, j.max_experience_yrs mx,
      j.min_salary_lpa smin, j.max_salary_lpa smax, j.salary_disclosed sd, j.work_mode, DATE(j.posted_at) posted,
      j.applications_count apps, COUNT(DISTINCT js.skill) overlap, GROUP_CONCAT(DISTINCT js.skill) matched
    FROM jobs j JOIN companies co ON co.id=j.company_id
    JOIN job_skills js ON js.job_id=j.id AND js.skill IN (${skills})
    WHERE j.status='active' AND j.min_experience_yrs<=${exp + 2} AND j.max_experience_yrs>=${exp - 2}
      AND EXISTS (SELECT 1 FROM job_locations jl JOIN cities ci ON ci.id=jl.city_id
        WHERE jl.job_id=j.id AND (${city}ci.name IN (${ANYWHERE})))
    GROUP BY j.id ORDER BY overlap DESC, j.posted_at DESC LIMIT 80`;
}

function companySql(ids, today) {
  return `SELECT j.company_id id, COUNT(*) n, AVG(a.status<>'Applied') resp, AVG(a.status='Shortlisted') sl
    FROM applications a JOIN jobs j ON j.id=a.job_id
    WHERE j.company_id IN (${ids.join(',')}) AND a.applied_on >= DATE_SUB('${today}', INTERVAL 12 MONTH)
    GROUP BY j.company_id`;
}

function score(job, p, base, comp, match) {
  const age = Math.max(0, Math.round((Date.parse(base.today) - Date.parse(job.posted)) / 864e5)) || 0;
  const bucket = bucketOf(age);
  // a bucket can be missing from the live rates; fall back to the overall shortlist rate
  const b = base.age[bucket], bSl = b ? +b.sl : base.slAll;
  const fitKey = p.exp < job.mn ? 'under' : p.exp > job.mx ? 'over' : 'in';
  const fitMult = base.fit[fitKey]?.mult ?? 1;
  // shrink small samples toward the market response rate
  const n = comp ? +comp.n : 0, resp = comp ? +comp.resp : base.respondAll;
  const shrunk = (resp * n + base.respondAll * 20) / (n + 20);
  const compMult = Math.min(3, Math.max(0.1, shrunk / base.respondAll));
  // ranking only; never shown as a rate
  const rank = bSl * fitMult * compMult;
  const touch = shrunk, sl = comp ? +comp.sl : null;
  const skillShare = job.overlap / Math.max(1, p.skills.length);
  const fitScore = match?.score != null ? match.score / 100 : skillShare;
  const ghost = n >= 30 && resp <= 0.03;
  const fu = base.fit.under?.sl, fi = base.fit.in?.sl;
  const underpays = p.ctc > 0 && job.sd == 1 && +job.smax > 0 && +job.smax < p.ctc;

  const skip = ghost ? `company left ${pct(1 - resp, 0)} of ${n} applications still marked Applied, no recruiter action recorded in 12 months`
    : underpays ? `pays at most ${job.smax} LPA vs your ${p.ctc} LPA`
    : fitKey === 'under' ? `needs ${job.mn}+ yrs, you have ${p.exp}${fu != null && fi != null ? ` (shortlist ${pct(fu)} vs ${pct(fi)} in range)` : ''}`
    : bucket === '30+' ? `posted ${age} days ago${b ? `; ${pct(+b.untouched, 0)} of late applications are still marked Applied, no recruiter action recorded` : ''}`
    : null;

  const reasons = [
    `${bucket} days old: base shortlist ${pct(bSl, 2)}${b ? '' : ' (all ages)'}`,
    `exp ${fitKey === 'in' ? 'in range' : fitKey} (x${fitMult.toFixed(2)})`,
    comp ? `company responds to ${pct(resp, 0)} of ${n} apps (x${compMult.toFixed(2)}${compMult === 3 ? ', capped' : ''})` : `no recent company history (x1.00)`,
  ];
  return { ...job, age, bucket, fitKey, touch, sl, ev: rank * (0.5 + fitScore), fitScore, skip, reasons, resp, n, match };
}

const salary = (j, ctc) => j.sd == 1
  ? `<span class="${ctc && +j.smax < ctc ? 'bad' : 'good'}">${esc(j.smin)}-${esc(j.smax)} LPA</span>`
  : '<span class="warn">salary hidden</span>';

function card(j, p, i) {
  return `<div class="card" data-job="${esc(j.id)}" data-title="${esc(j.title)}" data-company="${esc(j.company)}" style="cursor:pointer">
    <div class="muted">#${i + 1} &middot; ${esc(j.company)}</div>
    <strong>${esc(j.title)}</strong>
    <div class="big ${j.touch >= 0.5 ? 'good' : j.touch >= 0.2 ? 'warn' : 'bad'}">${pct(j.touch, 0)}</div>
    <div class="muted">chance of any recruiter action at all, a view or a download included (company's last 12 months${j.n ? `, ${esc(j.n)} applications` : ', market average'}, small samples pulled to the market)</div>
    <div>Shortlisted, the narrower step: <b>${j.sl == null ? 'no recent data' : pct(j.sl)}</b> <span class="muted">(this company, last 12 months, a different measure from the line above)</span></div>
    <div>${(j.matched || '').split(',').map(s => `<span class="pill">${esc(s)}</span>`).join(' ')}</div>
    <div>${salary(j, p.ctc)} &middot; ${esc(j.age)}d old &middot; ${esc(j.apps)} applicants &middot; ${esc(j.mn)}-${esc(j.mx)} yrs${j.match ? ` &middot; match ${esc(j.match.score)}/100` : ''}</div>
    <div class="muted">Ranked by</div><ul class="muted">${j.reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul>
  </div>`;
}

export async function render(el, ctx) {
  const { profile: p, twin, tool, sql, lit } = ctx;
  if (!p.skills.length) { el.innerHTML = '<p class="muted">Add at least one skill.</p>'; return; }
  const t0 = performance.now();
  const [base, jobs, matches] = await Promise.all([
    baseRates(sql),
    sql(candidateSql(p, lit)),
    twin?.id ? tool('match_jobs_to_candidate', { candidate_id: twin.id, limit: 50 }).then(r => r.results ?? []).catch(() => []) : [],
  ]);
  if (!jobs.length) { el.innerHTML = '<p class="muted">No active jobs match these skills, experience and city.</p>'; return; }
  const ids = [...new Set(jobs.map(j => +j.company_id))];
  const comps = Object.fromEntries((await sql(companySql(ids, base.today))).map(r => [r.id, r]));
  const byMatch = Object.fromEntries(matches.map(m => [m.id, m]));
  const scored = jobs.map(j => score(j, p, base, comps[j.company_id], byMatch[j.id]));
  const apply = scored.filter(j => !j.skip).sort((a, b) => b.ev - a.ev).slice(0, 5);
  const skipAll = scored.filter(j => j.skip), skip = skipAll.sort((a, b) => b.fitScore - a.fitScore || b.overlap - a.overlap).slice(0, 6);
  const ms = Math.round(performance.now() - t0);

  const early = base.age['0-2'], late = base.age['30+'];
  const ratio = early && late && +late.sl > 0 ? `
      <div class="stat"><div class="big good">${(early.sl / late.sl).toFixed(0)}x</div><div class="label">higher shortlist rate when you apply within 2 days of posting than after 30 (${pct(+early.sl, 2)} vs ${pct(+late.sl, 2)})</div></div>` : '';
  el.innerHTML = `
    <div class="stats"><div class="stat"><div class="big bad">${pct(base.untouched, 0)}</div><div class="label">of ${base.total.toLocaleString()} applications since 2014 are still marked Applied, no recruiter action recorded</div></div>${ratio}</div>
    <p class="muted">"Today" = ${esc(base.today)}, the last day in the data. Touch = this company's share of applications with any recruiter action (last 12 months), small samples pulled toward the market. Shortlist = that company's measured shortlist rate, same window. Order = posting age x experience fit x company response; it is not a model of hirist's decision.
      Shortlist = recruiter status "Shortlisted". Applications dated before the job's posted_at (reposts) are left out of the age rates.</p>
    <h3>Apply today</h3>
    ${apply.length ? `<div class="cards">${apply.map((j, i) => card(j, p, i)).join('')}</div>` : '<p class="muted">Nothing clears the bar today. See the skip list.</p>'}
    <h3>Skip (${skipAll.length} of ${jobs.length} matches; top ${skip.length} by skill fit)</h3>
    ${skip.length ? `<table><tr><th>Job</th><th>Company</th><th>Why skip</th></tr>
      ${skip.map(j => `<tr><td>${esc(j.title)}</td><td>${esc(j.company)}</td><td class="warn">${esc(j.skip)}</td></tr>`).join('')}</table>` : '<p class="muted">No obvious traps in your matches.</p>'}
    <p class="muted">${jobs.length} active matching jobs scored in ${ms} ms. Company and job names in the data are fictional${twin ? `, match scores from data twin #${esc(twin.id)}` : ''}.</p>`;

  const send = d => window.dispatchEvent(new CustomEvent('aw:job', { detail: d }));
  el.querySelectorAll('[data-job]').forEach(c => c.addEventListener('click', () =>
    send({ jobId: +c.dataset.job, title: c.dataset.title, company: c.dataset.company })));
  if (apply[0]) send({ jobId: +apply[0].id, title: apply[0].title, company: apply[0].company });
}
