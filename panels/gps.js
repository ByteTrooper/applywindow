export const id = 'gps';
export const title = 'Career GPS';
export const subtitle = "Where people in your role actually went next.";
export const proves = "Real moves, how long they took, and what those people earn now.";

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s ?? '').trim().toLowerCase();
const cap = s => s.replace(/\b\w/g, c => c.toUpperCase());
const lpa = v => (v == null ? 'n/a' : `${Number(v).toFixed(1)} LPA`);

// Current role: twin's current job, else its headline, else the commonest current title for this skill/exp band.
async function currentRole({ profile, twin, sql, lit }) {
  const cur = twin?.work_history?.find(w => w.is_current) ?? twin?.work_history?.[0];
  if (cur?.designation || twin?.headline) return norm(cur?.designation || twin.headline);
  if (!profile.skills.length) return null;
  const rows = await sql(`
    SELECT LOWER(TRIM(ce.designation)) d, COUNT(DISTINCT ce.candidate_id) n
    FROM candidate_experience ce
    JOIN candidates c ON c.id = ce.candidate_id
    JOIN candidate_skills cs ON cs.candidate_id = c.id
    WHERE ce.is_current = 1 AND cs.skill IN (${profile.skills.map(lit).join(',')})
      AND c.total_experience_yrs BETWEEN ${profile.exp - 1.5} AND ${profile.exp + 1.5}
    GROUP BY d ORDER BY n DESC LIMIT 1`);
  return rows[0]?.d || null;
}

export async function render(el, ctx) {
  const { profile, twin, sql, lit } = ctx;
  const role = await currentRole(ctx);
  if (!role) {
    el.innerHTML = '<p class="muted">Add a few skills so we can find people with a profile like yours.</p>';
    return;
  }
  const D = lit(role);
  const exp = Number(profile.exp) || Number(twin?.total_experience_yrs) || 0;
  const lo = Math.max(0, exp - 1.5), hi = exp + 1.5;
  const myCtc = Number(profile.ctc || twin?.current_ctc_lpa) || null;
  const mySkills = new Set((profile.skills.length ? profile.skills : twin?.skills ?? []).map(norm));

  // Each person's role sequence; same-year rows have ambiguous order, so moves need a later start year.
  const seq = `e AS (
      SELECT candidate_id, LOWER(TRIM(designation)) d, start_year,
        LEAD(LOWER(TRIM(designation))) OVER w nd, LEAD(start_year) OVER w ns
      FROM candidate_experience
      WHERE candidate_id IN (SELECT candidate_id FROM candidate_experience WHERE LOWER(TRIM(designation)) = ${D})
      WINDOW w AS (PARTITION BY candidate_id ORDER BY start_year, id))`;

  const [moves, stay] = await Promise.all([
    sql(`WITH ${seq}
      SELECT e.nd, COUNT(DISTINCT e.candidate_id) n, AVG(e.ns - e.start_year) yrs, AVG(c.current_ctc_lpa) ctc,
        (SELECT COUNT(DISTINCT candidate_id) FROM e WHERE d = ${D}) total
      FROM e JOIN candidates c ON c.id = e.candidate_id
      WHERE e.d = ${D} AND e.nd IS NOT NULL AND e.ns > e.start_year AND e.nd <> e.d AND LOCATE(e.nd, e.d) = 0
      GROUP BY e.nd ORDER BY n DESC LIMIT 3`),
    sql(`SELECT COUNT(*) n, AVG(c.current_ctc_lpa) ctc
      FROM candidate_experience ce JOIN candidates c ON c.id = ce.candidate_id
      WHERE ce.is_current = 1 AND LOWER(TRIM(ce.designation)) = ${D}
        AND c.total_experience_yrs BETWEEN ${lo} AND ${hi}`),
  ]);

  const head = `<p>You now: <span class="pill">${esc(cap(role))}</span> <span class="pill">${exp} yrs</span>
    ${myCtc ? `<span class="pill">${profile.ctc ? 'expects ' : ''}${lpa(myCtc)}</span>` : ''}
    <span class="muted">Peers still in this role at ${lo.toFixed(1)}–${hi.toFixed(1)} yrs: ${stay[0]?.n ?? 0}, avg ${lpa(stay[0]?.ctc)}.</span></p>`;

  if (!moves.length) {
    el.innerHTML = head + `<p class="muted">Not enough people in the data held "${esc(role)}" and moved on to chart a path.</p>`;
    return;
  }

  // Skills over-represented among movers to each next role vs people still in the current role.
  const skills = await sql(`WITH ${seq},
    t AS (SELECT DISTINCT candidate_id, nd FROM e WHERE d = ${D} AND ns > start_year AND nd IN (${moves.map(m => lit(m.nd)).join(',')})),
    tt AS (SELECT nd, COUNT(*) tot FROM t GROUP BY nd),
    st AS (SELECT DISTINCT candidate_id FROM candidate_experience WHERE is_current = 1 AND LOWER(TRIM(designation)) = ${D}),
    base AS (SELECT cs.skill, COUNT(*) / (SELECT COUNT(*) FROM st) p FROM st JOIN candidate_skills cs USING (candidate_id) GROUP BY cs.skill),
    sk AS (SELECT t.nd, cs.skill, COUNT(*) n FROM t JOIN candidate_skills cs USING (candidate_id) GROUP BY t.nd, cs.skill),
    r AS (SELECT sk.nd, sk.skill, sk.n / tt.tot pm, COALESCE(base.p, 0) ps,
            ROW_NUMBER() OVER (PARTITION BY sk.nd ORDER BY sk.n / tt.tot - COALESCE(base.p, 0) DESC) rk
          FROM sk JOIN tt USING (nd) LEFT JOIN base USING (skill) WHERE sk.n >= 3)
    SELECT nd, skill, pm, ps FROM r WHERE rk <= 5 AND pm > ps ORDER BY nd, rk`);

  const stayCtc = Number(stay[0]?.ctc) || null;
  const pctOf = m => Math.round((100 * m.n) / m.total);
  const SMALL = 10; // below this, counts only: no percentage, no bar
  // One sentence, each clause only if the data has it.
  const top = moves[0];
  const lead = `<p class="lead">${top.n} of ${top.total} people who were ${esc(cap(role))} moved to ${esc(cap(top.nd))}`
    + (top.yrs != null ? ` within ~${Number(top.yrs).toFixed(1)} years` : '')
    + (top.ctc != null ? `, now earning ~${Number(top.ctc).toFixed(1)} LPA` : '') + '.</p>';
  const cards = moves.map(m => {
    const pct = pctOf(m);
    const gain = stayCtc && m.ctc ? Math.round((100 * (m.ctc - stayCtc)) / stayCtc) : null;
    const marks = skills.filter(s => s.nd === m.nd).map(s =>
      `<span class="pill ${mySkills.has(norm(s.skill)) ? 'good' : ''}" title="${Math.round(100 * s.pm)}% of movers vs ${Math.round(100 * s.ps)}% of those who stayed">${esc(s.skill)}</span>`).join('');
    return `<div class="card">
      <div class="muted">${m.n < SMALL ? 'next step' : '→ next step'}</div>
      <div class="big">${esc(cap(m.nd))}</div>
      <p><b>${m.n} of ${m.total}</b> ${m.total === 1 ? 'person' : 'people'} moved to ${esc(cap(m.nd))}${m.n < SMALL ? '' : ` <span class="muted">(${pct}%)</span>`}</p>
      ${m.n < SMALL ? '' : `<div class="bar"><i style="width:${pct}%" data-v="${pct}%"></i></div>`}
      ${m.yrs == null ? '' : `<p>Typical move after <b>${Number(m.yrs).toFixed(1)} yrs</b> in the role</p>`}
      <p>Movers from this role earn <b>${m.ctc == null ? 'n/a' : Number(m.ctc).toFixed(1)} LPA</b> today against ${stayCtc == null ? 'n/a' : stayCtc.toFixed(1)} for peers who stayed${gain == null || m.n < SMALL ? '' : ` <span class="${gain >= 0 ? 'good' : 'bad'}">(${gain >= 0 ? '+' : ''}${gain}%)</span>`}.</p>
      <p class="muted">That is who moved, not what moving pays.</p>
      <p class="muted">Skills that mark the jump${marks ? '' : ': none stand out'}</p>${marks}
    </div>`;
  }).join('');

  el.innerHTML = lead + head + `<div class="cards">${cards}</div>
    <p class="muted">Share = of ${moves[0].total} people who ever held "${esc(role)}", those whose next title (a later year, not a step-back) was this. Time = years from starting the role to starting the next. Pay = movers' current CTC. Green skills you already have. Names in the data are fictional.</p>`;
}
