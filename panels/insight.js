export const id = 'remote';
export const title = 'Remote Edge';
export const subtitle = "Remote shortlists for your stack, with and without the employer driving them.";
export const proves = "Even without the one company that inflates the figure.";

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n = x => Number(x || 0).toLocaleString('en-US');
const pct = (a, b) => (b > 0 ? (100 * a) / b : 0);

export async function render(el, ctx) {
  const { skills = [], exp = 0, city = '', ctc = 0 } = ctx.profile ?? {};
  const x = Number(exp) || 0;
  // Same experience slack as the hirist matcher: the job's range overlaps your years +/- 1.
  const expFit = `(j.min_experience_yrs IS NULL OR j.min_experience_yrs <= ${x + 1}) AND (j.max_experience_yrs IS NULL OR j.max_experience_yrs >= ${x - 1})`;
  const S = skills.map(ctx.lit).join(',');
  const skillFit = skills.length ? `AND j.id IN (SELECT job_id FROM job_skills WHERE skill IN (${S}))` : '';
  const where = `WHERE ${expFit} ${skillFit}`;

  const [modes, sal] = await Promise.all([
    ctx.sql(`SELECT j.work_mode m, COUNT(DISTINCT j.id) jobs, COUNT(*) apps, SUM(a.status='Shortlisted') sl,
        SUM(a.status<>'Applied') touched, COUNT(DISTINCT CASE WHEN a.status='Shortlisted' THEN j.company_id END) cos
      FROM jobs j JOIN applications a ON a.job_id=j.id ${where} GROUP BY j.work_mode`),
    // Salaries above 200 LPA are known entry errors in the source data.
    ctx.sql(`SELECT j.work_mode m, ROUND(AVG(j.max_salary_lpa),1) sal, COUNT(*) ns FROM jobs j
      ${where} AND j.salary_disclosed=1 AND j.max_salary_lpa BETWEEN 1 AND 200 GROUP BY j.work_mode`),
  ]);
  const by = Object.fromEntries(modes.map(r => [r.m, r]));
  const R = by.Remote, O = by.Office;
  if (!R || !O || !+R.apps || !+O.apps) {
    el.innerHTML = '<p class="muted">Not enough remote and office applications for this skill and experience mix to compare.</p>';
    return;
  }
  const rSl = pct(R.sl, R.apps), oSl = pct(O.sl, O.apps);
  const mult = oSl > 0 ? rSl / oSl : 0;
  const appsPerJob = r => (+r.jobs ? r.apps / r.jobs : 0);
  const salBy = Object.fromEntries(sal.map(r => [r.m, r]));

  const ov = skills.length ? `(SELECT COUNT(*) FROM job_skills s WHERE s.job_id=j.id AND s.skill IN (${S}))` : '0';
  const [open, top] = await Promise.all([
    ctx.sql(`SELECT j.id, j.title, c.name co, j.min_salary_lpa lo, j.max_salary_lpa hi, j.salary_disclosed sd, j.posted_at,
        ${ov} ov, (SELECT COUNT(*) FROM applications a WHERE a.job_id=j.id) apps
      FROM jobs j JOIN companies c ON c.id=j.company_id
      ${where} AND j.work_mode='Remote' AND j.status='active'
      ORDER BY ov DESC, j.posted_at DESC LIMIT 6`),
    ctx.sql(`SELECT c.name co, COUNT(*) apps, SUM(a.status='Shortlisted') sl
      FROM jobs j JOIN applications a ON a.job_id=j.id JOIN companies c ON c.id=j.company_id
      ${where} AND j.work_mode='Remote' GROUP BY c.id HAVING apps >= 20 ORDER BY sl DESC LIMIT 5`),
  ]);

  // One employer can shortlist almost everyone; show the gap without it too so the lead isn't one company.
  const t0 = top[0], exApps = t0 ? R.apps - t0.apps : 0;
  const rEx = t0 && exApps > 0 ? pct(R.sl - t0.sl, exApps) : rSl;
  const multEx = oSl > 0 ? rEx / oSl : 0;
  const stack = skills.length ? esc(skills.join(', ')) : 'any skills';
  // one employer holding most remote shortlists: say so first
  const driven = t0 && +R.sl > 0 && t0.sl / R.sl >= 0.5;
  const lead = driven
    ? `Remote shortlists in this data are driven by one employer: ${rSl.toFixed(1)}% with ${esc(t0.co)}, ${rEx.toFixed(1)}% without, against ${oSl.toFixed(1)}% for office jobs (${stack}, ${x} yrs).`
    : multEx >= 1.2
    ? `${t0 ? `One company inflates this: ${esc(t0.co)} shortlisted ${pct(t0.sl, t0.apps).toFixed(0)}% of its ${n(t0.apps)} remote applicants. Without it, ` : ''}remote jobs for ${stack} at ${x} yrs shortlisted ${rEx.toFixed(1)}% of applicants vs ${oSl.toFixed(1)}% for office jobs, a ${multEx.toFixed(1)}x higher shortlist rate (${mult.toFixed(1)}x with it)${city ? `, and they don't care that you're in ${esc(city)}` : ''}.`
    : `For ${stack} at ${x} yrs, remote jobs shortlist ${rSl.toFixed(1)}% vs ${oSl.toFixed(1)}% for office: no real remote edge for this mix.`;

  const salRow = m => salBy[m] && +salBy[m].ns >= 5 ? `${salBy[m].sal} LPA <span class="muted">(${n(salBy[m].ns)} jobs)</span>` : '–';
  const ctcNote = ctc > 0 && salBy.Remote && +salBy.Remote.ns >= 5
    ? `<p class="muted">Average posted max for matching remote jobs is ${salBy.Remote.sal} LPA against your ${Number(ctc) || 0} LPA ask.</p>` : '';
  const row = (label, r) => `<tr><td>${label}</td><td>${n(r.jobs)}</td><td>${n(r.apps)}</td><td>${appsPerJob(r).toFixed(1)}</td>
    <td>${pct(r.touched, r.apps).toFixed(1)}%</td><td><b>${pct(r.sl, r.apps).toFixed(1)}%</b></td><td>${n(r.cos)}</td><td>${salRow(r.m)}</td></tr>`;

  el.innerHTML = `
    <p class="lead">${lead}</p>
    <div class="cards">
      <div class="card"><div class="big">${rEx.toFixed(1)}%</div><div class="muted">remote shortlist rate without the top remote shortlister</div></div>
      <div class="card"><div class="big">${mult.toFixed(1)}x</div><div class="muted">remote vs office shortlist rate, top shortlister included</div></div>
      <div class="card"><div class="big">${n(open.length)}</div><div class="muted">open remote roles shown below</div></div>
    </div>
    <table><thead><tr><th>Mode</th><th>Jobs</th><th>Applications</th><th>Apps/job</th><th>Recruiter acted</th><th>Shortlisted${t0 ? ` (including ${esc(t0.co)})` : ''}</th><th>Companies that shortlisted</th><th>Avg max salary</th></tr></thead>
      <tbody>${row('Remote', R)}${row('Office', O)}</tbody></table>
    ${ctcNote}
    ${top.length ? `<h3>Remote employers that shortlist most for your mix</h3>
    <table><thead><tr><th>Company</th><th>Applications</th><th>Shortlisted</th></tr></thead><tbody>
      ${top.map(t => `<tr><td>${esc(t.co)}</td><td>${n(t.apps)}</td><td>${n(t.sl)} <span class="muted">(${pct(t.sl, t.apps).toFixed(1)}%)</span></td></tr>`).join('')}
    </tbody></table>` : ''}
    ${open.length ? `<h3>Open remote roles that fit</h3>
    <table><thead><tr><th>Job</th><th>Company</th><th>Your skills</th><th>Applicants</th><th>Salary</th></tr></thead><tbody>
      ${open.map(j => `<tr><td>${esc(j.title)}</td><td>${esc(j.co)}</td><td>${n(j.ov)}/${skills.length}</td><td>${n(j.apps)}</td>
        <td>${+j.sd && j.hi ? `${esc(j.lo)}–${esc(j.hi)} LPA` : '<span class="muted">undisclosed</span>'}</td></tr>`).join('')}
    </tbody></table>` : '<p class="muted">No open remote roles match right now.</p>'}
    <p class="muted">All applications in the data for jobs with your skills and experience range. A few remote employers drive much of the gap, so apply widely. Company names are fictional.</p>`;
}
