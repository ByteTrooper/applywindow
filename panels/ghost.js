export const id = 'ghost';
export const title = 'Ghost Index';
export const subtitle = "Most applications are still marked Applied, no recruiter action recorded.";
export const proves = "At some big employers every application is still marked Applied; the window and the counts are spelled out below.";

const MIN_APPS = 300;
const ALL_SQL = "SELECT COUNT(*) n, ROUND(100*AVG(status='Applied'),1) u, YEAR(MIN(applied_on)) y FROM applications";
const MIN_APPS_STACK = 100;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n = x => Number(x).toLocaleString('en-US');
const cls = u => (u >= 95 ? 'bad' : u <= 50 ? 'good' : 'warn');

// Window is the 12 months before the latest application in the data, inlined as a literal so the scan stays fast.
const stats = (since, extraJoin = '') => `
  SELECT j.company_id cid, COUNT(*) apps,
    ROUND(100*AVG(a.status='Applied'),1) u, ROUND(100*AVG(a.status='Viewed'),1) v,
    ROUND(100*AVG(a.status='Shortlisted'),1) sl, ROUND(100*AVG(a.status='Rejected'),1) rj
  FROM applications a JOIN jobs j ON j.id = a.job_id ${extraJoin}
  WHERE a.applied_on > '${since}' GROUP BY j.company_id`;

const ranked = (since, order, extraJoin = '', min = MIN_APPS) => `
  WITH s AS (${stats(since, extraJoin)} HAVING apps >= ${min}),
  act AS (SELECT company_id cid, COUNT(*) active FROM jobs WHERE status='active' GROUP BY company_id)
  SELECT c.name, s.*, act.active FROM s JOIN companies c ON c.id = s.cid JOIN act ON act.cid = s.cid
  ORDER BY ${order} LIMIT 10`;

function table(rows) {
  if (!rows.length) return '<p class="muted">No companies at this volume.</p>';
  return `<table><tr><th>Company</th><th>Apps</th><th>Still Applied</th><th>Viewed</th><th>Shortlisted</th><th>Rejected</th><th>Active jobs</th></tr>
    ${rows.map(r => `<tr><td>${esc(r.name)}</td><td>${n(r.apps)}</td><td class="${cls(r.u)}">${r.u}%</td>
      <td>${r.v}%</td><td>${r.sl}%</td><td>${r.rj}%</td><td>${n(r.active)}</td></tr>`).join('')}</table>`;
}

// Top 5 by response rate with sample size, for the stack lists.
const short = rows => !rows.length ? '<p class="muted">No companies at this volume.</p>'
  : `<table><tr><th>Company</th><th>Response rate</th><th>Applications</th></tr>
    ${rows.slice(0, 5).map(r => `<tr><td>${esc(r.name)}</td><td class="${cls(r.u)}">${(100 - (Number(r.u) || 0)).toFixed(1)}%</td><td>${n(r.apps)}</td></tr>`).join('')}</table>`;

export async function render(el, ctx) {
  const skills = ctx.profile?.skills ?? [];
  const skillJoin = skills.length
    ? `JOIN (SELECT DISTINCT job_id FROM job_skills WHERE skill IN (${skills.map(ctx.lit).join(',')})) k ON k.job_id = a.job_id`
    : '';
  const GHOST = 's.u DESC, s.apps DESC', RESP = 's.u ASC, s.sl DESC';
  const [win] = await ctx.sql('SELECT MAX(applied_on) - INTERVAL 12 MONTH since, MAX(applied_on) mx FROM applications');
  const since = /^\d{4}-\d{2}-\d{2}$/.test(win?.since) ? win.since : '1970-01-01';

  const [[head], [all], [cos], ghosts, resps, stack, stackResp, stackGhost] = await Promise.all([
    ctx.sql(`SELECT COUNT(*) n, ROUND(100*AVG(status='Applied'),1) u FROM applications WHERE applied_on > '${since}'`),
    ctx.sql(ALL_SQL),
    ctx.sql(`SELECT COUNT(*) n, SUM(u = 100) zero, SUM(apps >= 500) n5, SUM(apps >= 500 AND u = 100) zero5 FROM (${stats(since)} HAVING apps >= ${MIN_APPS}) t`),
    ctx.sql(ranked(since, GHOST)),
    ctx.sql(ranked(since, RESP)),
    skillJoin ? ctx.sql(`SELECT COUNT(*) n, SUM(u >= 95) ghost, SUM(u <= 50) resp, ROUND(SUM(apps*u)/SUM(apps),1) wu, SUM(apps) apps
      FROM (${stats(since, skillJoin)} HAVING apps >= ${MIN_APPS_STACK}) t`) : [],
    skillJoin ? ctx.sql(ranked(since, RESP, skillJoin, MIN_APPS_STACK)) : [],
    skillJoin ? ctx.sql(ranked(since, GHOST, skillJoin, MIN_APPS_STACK)) : [],
  ]);

  const st = stack[0];
  const stackHtml = !skillJoin ? '<p class="muted">Add skills to your profile to see how employers hiring for your stack behave.</p>'
    : !st?.n ? `<p class="muted">No employer had ${MIN_APPS_STACK}+ applications to ${esc(skills.join(', '))} jobs in the last 12 months.</p>`
    : `<div class="cards">
        <div class="card"><div class="big">${n(st.n)}</div><div class="muted">employers with ${MIN_APPS_STACK}+ applications to jobs needing ${esc(skills.join(', '))}</div></div>
        <div class="card"><div class="big good">${n(st.resp)}</div><div class="muted">respond (recruiter action on at least half of applications)</div></div>
        <div class="card"><div class="big bad">${n(st.ghost)}</div><div class="muted">ghost (95%+ still marked Applied)</div>
          <div class="bar"><i style="width:${(100 * st.ghost / st.n).toFixed(1)}%" data-v="${Math.round(100 * st.ghost / st.n)}%"></i></div></div>
        <div class="card"><div class="big ${cls(st.wu)}">${st.wu}%</div><div class="muted">of ${n(st.apps)} applications for your stack still marked Applied, no recruiter action recorded</div></div>
      </div>
      <h3>Companies that answer</h3>${short(stackResp)}
      <h3>Ghosts</h3>${short(stackGhost)}
      <p class="muted">Response rate = share of applications a recruiter acted on (any status other than "Applied"); ${MIN_APPS_STACK}+ applications to your-stack jobs. Company names are fictional.</p>`;

  el.innerHTML = `
    <div class="cards">
      <div class="card"><div class="big bad">${all.u}%</div><div class="muted">of all ${n(all.n)} applications since ${esc(all.y)} are still marked Applied, no recruiter action recorded; of the ${n(head.n)} in the last 12 months (to ${esc(win.mx)}) it is ${head.u}%.</div>
        <div class="bar"><i style="width:${all.u}%" data-v="${all.u}%"></i></div>
        <p class="muted"><code>${esc(ALL_SQL)}</code> run ${esc(ctx.ranAt ?? '')}</p></div>
      <div class="card"><div class="big bad">${n(cos.zero)}</div><div class="muted">${n(cos.zero)} of the ${n(cos.n)} companies that took ${MIN_APPS} or more applications in those 12 months left <b>every one</b> still marked Applied. At 500 or more it is ${n(cos.zero5)} of ${n(cos.n5)}. Counts can move by one or two at the window edge.</div></div>
    </div>
    <h3>For your stack</h3>${stackHtml}
    <h3>Ghosters</h3><p class="muted">Highest share still marked Applied; ${MIN_APPS}+ applications, still has active jobs.</p>${table(ghosts)}
    <h3>Responders</h3><p class="muted">Lowest share still marked Applied, then highest shortlist rate; ${MIN_APPS}+ applications, still has active jobs.</p>${table(resps)}
    <p class="muted">Company names are fictional in this dataset. Status is the recruiter's latest action on each application; "Still Applied" means no recruiter action is recorded. Window: after ${esc(since)} to ${esc(win?.mx)} (latest date in the data).</p>`;
}
