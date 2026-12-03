// "Challenge this" dialog: put your own pick next to the site's and see who the numbers favor.
// Opened from any [data-challenge="kind|siteId|altId"] button (Lineup, Waivers, Must-win). The
// comparison itself lives in ../challenge.js; this file is only the dialog and the log calls.
import { esc, n1 } from '../util.js';
import { playerName, callBadge } from '../ui.js';
import { challenge, suggestions, KINDS } from '../challenge.js';

let dlg = null;
let cur = null; // { M, kind, site, alt, post, onRecord }

// The button views put next to a recommendation.
export function challengeBtn(kind, site, alt = '', label = 'Challenge') {
  if (!site) return '';
  return `<button class="btn btn-ghost btn-xs ch-btn" data-challenge="${esc(`${kind}|${site}|${alt || ''}`)}" title="Disagree? Compare your own pick with the site's">${esc(label)}</button>`;
}

function ensure() {
  if (dlg) return dlg;
  dlg = document.createElement('dialog');
  dlg.className = 'ch-dlg';
  dlg.setAttribute('aria-labelledby', 'chTitle');
  document.body.appendChild(dlg);
  dlg.addEventListener('click', onClick);
  dlg.addEventListener('change', onChange);
  dlg.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.id === 'chAlt') {
      e.preventDefault();
      onChange({ target: e.target });
    }
  });
  // click on the backdrop closes
  dlg.addEventListener('mousedown', (e) => {
    if (e.target === dlg) dlg.close();
  });
  return dlg;
}

export function openChallenge(M, spec, { post, onRecord } = {}) {
  const [kind, site, alt] = String(spec).split('|');
  if (!KINDS[kind] || !site || !M.snap.players[site]) return;
  cur = { M, kind, site, alt: alt && M.snap.players[alt] ? alt : null, post, onRecord, status: '' };
  if (!cur.alt) cur.alt = null;
  const d = ensure();
  draw();
  if (!d.open) d.showModal();
  if (!cur.alt) d.querySelector('#chAlt')?.focus();
}

function pastFor(M, kind, site, alt) {
  const rec = M.snap.challengeRecord;
  return rec?.rows?.find((r) => r.week === M.W && r.kind === kind && r.site === site && r.alt === alt) || null;
}

function draw() {
  const { M, kind, site, alt } = cur;
  const K = KINDS[kind];
  const S = M.P(site);
  const sug = suggestions(M, kind, site).filter((id) => id !== alt);
  const names = Object.values(M.snap.players)
    .filter((p) => p.n && p.id !== site && (kind === 'add' ? p.own == null : kind === 'drop' ? p.own === M.me.id : true))
    .map((p) => `<option value="${esc(p.n)}">${esc(p.pos)} · ${esc(p.team || 'FA')}</option>`)
    .join('');
  const c = alt ? challenge(M, kind, site, alt) : null;
  const head = `<header class="ch-h"><div><h2 id="chTitle">Challenge: ${esc(K.verb)} ${esc(S.n)}</h2><p class="muted">What about someone else? Pick the player you would ${esc(K.alt)} and see the same numbers the site used, side by side.</p></div><button class="btn btn-ghost" data-ch="close" aria-label="Close">✕</button></header>`;
  const ask = `<div class="ch-ask"><label class="muted" for="chAlt">What about…</label><input id="chAlt" class="input" list="chNames" autocomplete="off" placeholder="Type a name" value="${alt ? esc(M.P(alt).n) : ''}" /><datalist id="chNames">${names}</datalist>
    ${sug.length ? `<div class="ch-sug">${sug.map((id) => `<button class="qchip" data-ch-alt="${esc(id)}">${esc(M.P(id).n)} <span class="dim">${esc(M.P(id).pos)} · ${n1(kind === 'drop' ? M.valueOf(id) : M.val(id))}</span></button>`).join('')}</div>` : ''}</div>`;
  let body = '';
  if (c) {
    const tone = c.verdict === 'site' ? '' : c.verdict === 'alt' ? 'good' : 'warn';
    const callName = { clear: 'Clear', lean: 'Lean', toss: 'Toss-up', hard: 'Fix' }[c.band] || c.band;
    const A = M.P(alt);
    const side = (p, v, who) => `<div class="side ${who === 'alt' ? 'r' : ''}"><span class="dim" style="font-size:11.5px;text-transform:uppercase;letter-spacing:.06em">${who === 'site' ? "Site's pick" : 'Your pick'}</span><span>${playerName(M, p.id)}</span><span class="big">${n1(v)}</span></div>`;
    const rows = c.rows.map((r) => `<tr><th scope="row">${esc(r.label)}${r.note ? `<div class="dim" style="font-size:11px;font-weight:400">${esc(r.note)}</div>` : ''}</th><td class="${r.edge === 'site' ? 'ch-edge' : ''}">${esc(r.site)}</td><td class="${r.edge === 'alt' ? 'ch-edge' : ''}">${esc(r.alt)}</td></tr>`).join('');
    const past = pastFor(M, kind, site, alt);
    body = `
      <div class="vs ch-vs">${side(S, c.metric.site, 'site')}<div class="mid">VS</div>${side(A, c.metric.alt, 'alt')}</div>
      <p class="dim" style="text-align:center;margin:4px 0 12px;font-size:12px">${esc(c.metric.label)}</p>
      <div class="callout ${tone}"><b>${esc(c.headline)} ${callBadge(callName, c.band === 'toss' ? 'toss' : c.band)}</b>${esc(c.cost.text)}${c.siteWhy?.length ? `<div class="dim" style="margin-top:4px">Site's reason: ${esc(c.siteWhy.join(' · '))}</div>` : ''}</div>
      <div class="tbl-wrap" style="margin-top:12px"><table class="tbl ch-tbl"><thead><tr><th></th><th>${esc(S.n)}</th><th>${esc(A.n)}</th></tr></thead><tbody>${rows}</tbody></table></div>
      <h3 class="ch-sub">What would change the answer</h3>
      <ul class="ch-flips">${c.flips.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
      <h3 class="ch-sub">Your call</h3>
      <textarea id="chReason" class="input" rows="2" maxlength="280" placeholder="Why? (optional: a hunch, news, the matchup…) Saved with your choice so you can look back.">${past?.reason ? esc(past.reason) : ''}</textarea>
      <div class="btn-row" style="margin-top:8px">
        <button class="btn ${past?.choice === 'mine' ? 'ch-on' : ''}" data-ch="mine">I'm going with ${esc(A.n.split(' ').slice(-1)[0])}</button>
        <button class="btn ${past?.choice === 'site' ? 'ch-on' : ''}" data-ch="site">The site convinced me: ${esc(S.n.split(' ').slice(-1)[0])}</button>
        ${past ? '<button class="btn btn-ghost" data-ch="undo">Clear my choice</button>' : ''}
        <button class="btn btn-ghost" data-copy="${esc(c.prompt)}" title="For questions the numbers cannot answer: copies a prompt for your Claude fantasy skills and connectors">Ask Claude about it</button>
      </div>
      <p class="dim ch-status" role="status" style="font-size:12px;margin:8px 0 0">${esc(cur.status || (past ? `Logged: you went with ${past.choice === 'mine' ? 'your pick' : "the site's"}. Scored on the Track record page once the games are played.` : 'Your choice is scored after the games (Track record page), so over the season you can see whether your overrides or the site did better.'))}</p>`;
  } else {
    body = `<p class="empty" style="margin-top:12px">Pick a player above${sug.length ? ', or tap one of the suggestions' : ''}.</p>`;
  }
  dlg.innerHTML = `<div class="ch-body">${head}${ask}${body}</div>`;
}

function setAlt(id) {
  if (!id || id === cur.site) return;
  cur.alt = id;
  cur.status = '';
  draw();
}

function onChange(e) {
  if (e.target.id !== 'chAlt') return;
  const q = e.target.value.trim().toLowerCase();
  if (!q) return;
  const ps = Object.values(cur.M.snap.players).filter((p) => p.n && p.id !== cur.site);
  const hit = ps.find((p) => p.n.toLowerCase() === q) || ps.find((p) => p.n.toLowerCase().includes(q));
  if (hit) setAlt(hit.id);
}

async function onClick(e) {
  const a = e.target.closest('[data-ch-alt]');
  if (a) return setAlt(a.dataset.chAlt);
  const b = e.target.closest('[data-ch]');
  if (!b) return;
  const act = b.dataset.ch;
  if (act === 'close') return dlg.close();
  const { M, kind, site, alt } = cur;
  if (!alt || !cur.post) return;
  const c = challenge(M, kind, site, alt);
  const body = act === 'undo'
    ? { remove: true, week: M.W, kind, site, alt }
    : { week: M.W, kind, site, alt, choice: act, reason: dlg.querySelector('#chReason')?.value || '', verdict: c?.verdict, siteNum: c?.metric.site, altNum: c?.metric.alt, unit: c?.metric.unit };
  b.disabled = true;
  try {
    const rec = await cur.post(body);
    if (rec) M.snap.challengeRecord = rec;
    cur.status = act === 'undo' ? 'Choice cleared.' : `Saved: you went with ${act === 'mine' ? M.P(alt).n : M.P(site).n}. It is scored after the games on the Track record page.`;
    cur.onRecord?.(rec);
  } catch (err) {
    cur.status = `Could not save (${err.message}). The comparison above still stands.`;
  }
  draw();
}

// Track record card: your challenges, and who turned out right.
export function challengeCard(M) {
  const r = M.snap.challengeRecord;
  const what = (x) => `${KINDS[x.kind]?.verb || x.kind} ${esc(M.P(x.alt).n)} <span class="dim">instead of</span> ${esc(M.P(x.site).n)}`;
  if (!r || !r.total) {
    return `<p style="margin:0">No challenges yet. Every call on the Lineup, Waivers and Must-win pages has a <b>Challenge</b> button: name the player you would rather use, see both side by side, and say which way you went. Once the games are played each choice is scored here, so you can see whether your overrides or the site's advice did better.</p>`;
  }
  const t = r.tally;
  const line = (g, who) => (g.n ? `${g.right} of ${g.n} right${g.even ? ` (${g.even} even)` : ''}, ${g.pts >= 0 ? '+' : ''}${n1(g.pts)} points vs the other option` : 'none scored yet');
  const res = (x) => (x.result === 'open' ? '<span class="dim">waiting on games</span>' : x.result === 'right' ? '<span class="pos-num">you were right</span>' : x.result === 'wrong' ? '<span class="neg-num">the other way was better</span>' : 'even');
  const rows = r.rows.slice(0, 15).map((x) => `<tr><td>Wk ${x.week}</td><td>${what(x)}${x.reason ? `<div class="dim" style="font-size:12px">“${esc(x.reason)}”</div>` : ''}</td><td>${x.choice === 'mine' ? 'Went with mine' : 'Went with the site'}</td><td class="num">${x.result === 'open' ? '–' : `${n1(x.altPts)} vs ${n1(x.sitePts)}`}</td><td>${res(x)}</td></tr>`);
  return `<p style="margin:0 0 8px"><b>When you overrode the site:</b> ${line(t.mine)}. <b>When you questioned it and kept its call:</b> ${line(t.site)}. ${r.open ? `${r.open} waiting on games.` : ''}</p>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Week</th><th>Your alternative</th><th>Choice</th><th class="r">Yours vs site's (pts)</th><th></th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
    <p class="dim" style="font-size:12px;margin:8px 0 0">Start calls are scored on that week's points; adds and drops on that week and the next. A drop is "yours right" when the player the site wanted to drop outscored the one you dropped instead.</p>`;
}
