export const id = 'edge';
export const title = 'Your Edge';
export const subtitle = "Where you rank in this job’s real applicant pool.";
export const proves = "Ranked against the people who actually applied, and what makes you rare.";

const PROG = ['Shortlisted', 'Called', 'Downloaded'];
const cap1 = s => s[0].toUpperCase() + s.slice(1);
let cur = { el: null, ctx: null };
let lastJob = null;
let seq = 0; // newest analyse() wins; older ones drop their result

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);
const num = x => Number(x) || 0;
const noticeMonths = n => { if (n == null) return null; if (/^imm/i.test(n)) return 0; const v = parseInt(n, 10); return Number.isFinite(v) ? v : null; };
const NOTICE_SQL = "CASE WHEN c.notice_period LIKE 'Imm%' THEN 0 ELSE CAST(c.notice_period AS UNSIGNED) END";

function onJob(e) {
  lastJob = e.detail;
  if (cur.el) analyse(cur.el, cur.ctx, e.detail.jobId).catch(() => { cur.el.innerHTML = '<p class="muted">This job\'s applicant pool is not available right now.</p>'; });
}
if (typeof window !== 'undefined') window.addEventListener('aw:job', onJob);

export async function render(el, ctx) {
  cur = { el, ctx };
  if (lastJob) return analyse(el, ctx, lastJob.jobId);
  el.innerHTML = '<p class="muted">Pick a job card above to see how you stack up against its applicants.</p>';
}

function you(ctx) {
  const t = ctx.twin;
  const p = ctx.profile || {};
  return {
    skills: p.skills?.length ? p.skills : t?.skills || [],
    // typed 0 is a real answer (fresher / no CTC given); twin fills only missing fields
    exp: p.exp ?? num(t?.total_experience_yrs),
    ctc: p.ctc ?? num(t?.expected_ctc_lpa),
    notice: noticeMonths(t?.notice_period),
  };
}

export async function analyse(el, ctx, jobId) {
  jobId = parseInt(jobId, 10);
  if (!jobId) throw new Error('No job id');
  const my = ++seq;
  el.innerHTML = '<p class="muted">Sizing up the applicant pool…</p>';
  const me = you(ctx);
  const mine = me.skills.length ? me.skills.map(ctx.lit).join(',') : "''";
  const prog = PROG.map(ctx.lit).join(',');

  const res = await Promise.all([
    ctx.tool('get_job', { job_id: jobId }),
    ctx.sql(`SELECT s.skill, COUNT(*) have, SUM(a.status IN (${prog})) have_prog, SUM(a.status='Rejected') have_rej
      FROM job_skills s JOIN applications a ON a.job_id=s.job_id
      JOIN candidate_skills cs ON cs.candidate_id=a.candidate_id AND cs.skill=s.skill
      WHERE s.job_id=${jobId} GROUP BY s.skill`),
    ctx.sql(`SELECT a.status, COUNT(*) n, AVG(c.total_experience_yrs) exp, AVG(c.expected_ctc_lpa) ectc, AVG(o.ov) ov,
      AVG(${NOTICE_SQL}) notice, MAX(m.ov) my_ov,
      SUM(o.ov < m.ov) ov_lt, SUM(o.ov = m.ov) ov_eq,
      SUM(c.total_experience_yrs < ${num(me.exp)}) exp_lt,
      SUM(c.expected_ctc_lpa > ${num(me.ctc)}) ctc_gt, SUM(c.expected_ctc_lpa IS NOT NULL) ctc_n,
      SUM(${NOTICE_SQL} > ${me.notice ?? 99}) notice_gt, SUM(c.notice_period IS NOT NULL) notice_n
      FROM applications a JOIN candidates c ON c.id=a.candidate_id
      JOIN (SELECT a2.candidate_id, COUNT(s.skill) ov FROM applications a2
            LEFT JOIN candidate_skills cs ON cs.candidate_id=a2.candidate_id
            LEFT JOIN job_skills s ON s.job_id=a2.job_id AND s.skill=cs.skill
            WHERE a2.job_id=${jobId} GROUP BY a2.candidate_id) o ON o.candidate_id=a.candidate_id
      CROSS JOIN (SELECT COUNT(*) ov FROM job_skills WHERE job_id=${jobId} AND skill IN (${mine})) m
      WHERE a.job_id=${jobId} GROUP BY a.status ORDER BY n DESC`),
    ctx.tool('match_candidates_to_job', { job_id: jobId, only_applicants: true, limit: 5 }).catch(() => null),
  ]).catch(e => { if (my === seq) throw e; });
  // a newer job click owns the panel; drop this result or error
  if (my !== seq) return;
  const [job, skillRows, poolRows, top] = res;

  const hidden = Number(job.salary_disclosed) !== 1; // get_job returns a band even when the employer hides it
  const N = poolRows.reduce((s, r) => s + num(r.n), 0);
  const head = `<p><b>${esc(job.title)}</b> at ${esc(job.company)} · ${hidden ? 'salary hidden' : `band ${esc(job.min_salary_lpa)}–${esc(job.max_salary_lpa)} LPA`} · ${esc(job.min_experience_yrs)}–${esc(job.max_experience_yrs)} yrs</p>`;
  if (!N) { el.innerHTML = head + '<p class="muted">No applicants in the data for this job yet: you would be first in line.</p>'; return; }

  const sum = k => poolRows.reduce((s, r) => s + num(r[k]), 0);
  const myOv = num(poolRows[0].my_ov);
  const lower = new Set(me.skills.map(s => s.toLowerCase()));
  const jobSkills = (job.skills || []).map(s => ({ name: s.replace(/ \(must-have\)$/, ''), must: / \(must-have\)$/.test(s) }));
  const have = Object.fromEntries(skillRows.map(r => [r.skill.toLowerCase(), r]));
  const sk = jobSkills.map(s => {
    const r = have[s.name.toLowerCase()] || { have: 0, have_prog: 0, have_rej: 0 };
    return { ...s, mine: lower.has(s.name.toLowerCase()), have: num(r.have), haveProg: num(r.have_prog), haveRej: num(r.have_rej), share: pct(num(r.have), N) };
  });
  const rare = sk.filter(s => s.mine).sort((a, b) => a.share - b.share);
  const gaps = sk.filter(s => !s.mine).sort((a, b) => b.share - a.share);

  // rank stats
  const ovBeat = pct(sum('ov_lt') + sum('ov_eq') / 2, N);
  const expBeat = pct(sum('exp_lt'), N);
  const ctcCheaper = pct(sum('ctc_gt'), sum('ctc_n'));
  const band = me.ctc > num(job.max_salary_lpa) ? ['bad', 'above band'] : me.ctc < num(job.min_salary_lpa) ? ['good', 'below band'] : ['good', 'inside band'];
  const avg = k => poolRows.reduce((s, r) => s + num(r[k]) * num(r.n), 0) / N;
  const cls = p => (p >= 60 ? 'good' : p >= 35 ? 'warn' : 'bad');
  const card = (label, big, p, note) => `<div class="card"><div class="big ${cls(p)}">${big}</div><div class="label">${label}</div><div class="bar"><i style="width:${p}%" data-v="${Math.round(p)}%"></i></div><div class="muted">${note}</div></div>`;
  const cards = [
    card('Skill overlap', `${myOv}/${jobSkills.length}`, ovBeat, `beats ~${ovBeat}% of applicants (avg ${avg('ov').toFixed(1)})`),
    card('Experience', `${esc(me.exp)} yrs`, expBeat, `more than ${expBeat}% (avg ${avg('exp').toFixed(1)} yrs)`),
  ];
  if (me.ctc > 0) cards.push(card('Expected CTC', `${esc(me.ctc)} LPA`, ctcCheaper, `${ctcCheaper}% ask more ${hidden ? '' : ` · <span class="${band[0]}">${band[1]}</span>`} · pool avg ${avg('ectc').toFixed(1)}`));
  if (me.notice != null) {
    const p = pct(sum('notice_gt'), sum('notice_n'));
    cards.push(card('Notice period', me.notice ? `${me.notice} mo` : 'Immediate', p, `${p}% have longer notice (avg ${avg('notice').toFixed(1)} mo)`));
  }

  const funnel = poolRows.map(r => `<span class="pill">${esc(r.status)} ${esc(r.n)} (${pct(num(r.n), N)}%)</span>`).join(' ');
  const skillTable = (list, empty) => list.length
    ? `<table><tr><th>Skill</th><th>% of pool has it</th></tr>${list.map(s => `<tr><td>${esc(s.name)}${s.must ? ' <span class="pill">must</span>' : ''}</td><td>${s.share}%</td></tr>`).join('')}</table>`
    : `<p class="muted">${empty}</p>`;

  // progressed (shortlisted/called/downloaded) vs the rest; falls back to not-rejected vs rejected
  let inA = r => PROG.includes(r.status), aKey = 'haveProg', labels = ['Progressed', 'Rest'];
  const cnt = f => poolRows.filter(f).reduce((s, r) => s + num(r.n), 0);
  if (cnt(inA) < 5) { inA = r => r.status !== 'Rejected'; aKey = null; labels = ['Not rejected', 'Rejected']; }
  const P = poolRows.filter(inA), R = poolRows.filter(r => !inA(r));
  const nP = cnt(inA), nR = N - nP;
  // name the recruiter actions actually present, e.g. 'downloaded', never 'progressed'
  if (aKey) labels[0] = `the ${nP} applicants a recruiter ${[...new Set(P.map(r => r.status.toLowerCase()))].join(' or ')}`;
  let lifts = [];
  let compare = '<p class="muted">Too few recruiter outcomes on this job to compare outcomes.</p>';
  if (nP >= 5 && nR >= 5) {
    const g = (rows, k, n) => rows.reduce((s, r) => s + num(r[k]) * num(r.n), 0) / n;
    lifts = sk.map(s => { const a = aKey ? s.haveProg : s.have - s.haveRej; return { ...s, p: pct(a, nP), r: pct(s.have - a, nR) }; }).filter(s => s.p - s.r >= 5).sort((a, b) => (b.p - b.r) - (a.p - a.r));
    compare = `<table><tr><th></th><th>${aKey ? cap1(labels[0]) : `${labels[0]} (${nP})`}</th><th>${labels[1]} (${nR})</th></tr>
      <tr><td>Job skills matched</td><td>${g(P, 'ov', nP).toFixed(1)}</td><td>${g(R, 'ov', nR).toFixed(1)}</td></tr>
      <tr><td>Experience (yrs)</td><td>${g(P, 'exp', nP).toFixed(1)}</td><td>${g(R, 'exp', nR).toFixed(1)}</td></tr>
      <tr><td>Expected CTC (LPA)</td><td>${g(P, 'ectc', nP).toFixed(1)}</td><td>${g(R, 'ectc', nR).toFixed(1)}</td></tr>
      <tr><td>Notice (months)</td><td>${g(P, 'notice', nP).toFixed(1)}</td><td>${g(R, 'notice', nR).toFixed(1)}</td></tr></table>
      ${lifts.length ? `<p>Skills more common among ${aKey ? labels[0] : labels[0].toLowerCase() + ' applicants'}: ${lifts.slice(0, 4).map(s => `<span class="pill">${esc(s.name)} ${s.p}% vs ${s.r}%</span>`).join(' ')}</p>` : ''}`;
  }

  const topRows = top?.results?.length
    ? `<table><tr><th>Score</th><th>Exp</th><th>CTC</th><th>Matched skills</th><th>Status</th></tr>${top.results.map(c => `<tr><td>${esc(c.score)}</td><td>${esc(c.total_experience_yrs)}</td><td>${esc(c.expected_ctc_lpa)}</td><td>${esc((c.matched_skills || []).join(', '))}</td><td>${esc(c.application_status)}</td></tr>`).join('')}</table>
       <p class="muted">You match ${myOv} job skills; the top-ranked applicant matches ${esc(top.results[0].matched_skills?.length ?? 0)}.</p>`
    : '';

  const lead = rare[0];
  const takeaway = lead && lead.share > 50
    ? `Your skills are table stakes here (${esc(lead.name)}: ${lead.share}% of ${N} applicants list it)${gaps[0] ? `; add ${esc(gaps[0].name)} if you have it, ${gaps[0].share}% of them list it and you don't` : ''}.`
    : lead
    ? `Lead with ${esc(lead.name)} on your CV: only ${lead.share}% of the ${N} applicants list it.`
    : gaps[0] ? `You list none of this job's skills; ${gaps[0].share}% of the ${N} applicants have ${esc(gaps[0].name)}, add it if you have it.` : `${N} applicants, none stand out on skills.`;

  // only claim a gap from real recruiter progress, not the thin not-rejected fallback
  const lack = aKey && lifts.find(s => !s.mine);
  el.innerHTML = `${head}
    <p class="lead">${takeaway}</p>
    ${lack ? `<p>What you lack: <b>${esc(lack.name)}</b>, on ${lack.p}% of ${labels[0]} vs ${lack.r}% of the rest, and not on your list.</p>` : ''}
    <p>${N} applicants: ${funnel}</p>
    <div class="cards">${cards.join('')}</div>
    <h3>What makes you rare</h3>${skillTable(rare, 'None of your skills are on this job’s list.')}
    <h3>What the pool has that you don't</h3>${skillTable(gaps.slice(0, 6), 'You cover every skill this job lists.')}
    <h3>${aKey ? cap1(labels[0]) + ' vs the rest' : 'Not rejected vs rejected'}</h3>${compare}
    ${topRows ? `<h3>Top-ranked applicants</h3>${topRows}` : ''}`;
}
