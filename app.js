'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const DIR = {in: '받음', out: '보냄'};
const KINDS = ['부친상', '모친상', '빙부상', '빙모상', '자녀결혼', '본인결혼', '돌잔치'];
const QUICK = [5, 10, 15, 20, 30, 50, 100];
const won = n => n % 10000 ? `${n.toLocaleString()}원` : `${(n / 10000).toLocaleString()}만원`;
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
// 한글 입력 도중의 낱자(김ㅇ)는 빼고, 띄어쓰기는 무시하고 찾는다
const norm = s => s.replace(/\s/g, '').replace(/(?<=.)[ㄱ-ㅎㅏ-ㅣ]$/, '').toLowerCase();
const has = (q, ...fields) => fields.some(f => norm(f).includes(q));

let people = [], records = [], byId = new Map();
const ui = {q: '', grp: '', rel: 'all', sort: 'name', desc: false, sel: null, rq: '', rdir: '', rkind: '', ryear: '', rattend: ''};

// ---------- 저장소에서 가져와 그리기 ----------
function load() {
  records = Store.records;
  people = Store.people.map(p => ({...p, in: side(), out: side(), last: ''}));
  byId = new Map(people.map(p => [p.id, p]));
  for (const r of records) {
    const p = byId.get(r.person_id), s = p[r.dir];
    s.list.push(r); s.amount += r.amount; s.wreath += r.wreath;
    if ((r.date || '') > p.last) p.last = r.date;
  }
  if (!byId.has(ui.sel)) ui.sel = null;
  fillSelects();
  render();
}
const side = () => ({list: [], amount: 0, wreath: 0});

function fillSelects() {
  const grps = [...new Set(people.map(p => p.grp).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko'));
  const kinds = [...new Set(records.map(r => r.kind))].sort((a, b) => a.localeCompare(b, 'ko'));
  const years = [...new Set(records.map(r => r.date?.slice(0, 4) || 'none'))].sort().reverse();
  const opts = (all, list, label = v => v) => `<option value="">${all}</option>` + list.map(v => `<option value="${esc(v)}">${esc(label(v))}</option>`).join('');
  $('grp').innerHTML = opts('모든 분류', grps);
  $('rkind').innerHTML = opts('모든 행사', kinds);
  $('ryear').innerHTML = opts('모든 연도', years, y => y === 'none' ? '날짜 없음' : y + '년');
  for (const id of ['grp', 'rkind', 'ryear']) { $(id).value = ui[id]; if ($(id).selectedIndex < 0) $(id).value = ui[id] = ''; }
  $('grpList').innerHTML = grps.map(g => `<option value="${esc(g)}">`).join('');
}

// ---------- 화면 그리기 ----------
function render() { renderPeople(); renderDetail(); renderRecords(); }

const RELS = {
  all: ['전체', () => true],
  in: ['받기만 함', p => p.in.list.length && !p.out.list.length],
  both: ['주고받음', p => p.in.list.length && p.out.list.length],
  out: ['보내기만 함', p => !p.in.list.length && p.out.list.length],
};
const SORTS = {
  name: ['이름', (a, b) => a.name.localeCompare(b.name, 'ko')],
  grp: ['분류', (a, b) => a.grp.localeCompare(b.grp, 'ko')],
  in: ['받음', (a, b) => a.in.amount - b.in.amount || a.in.wreath - b.in.wreath],
  out: ['보냄', (a, b) => a.out.amount - b.out.amount || a.out.wreath - b.out.wreath],
  last: ['최근', (a, b) => a.last < b.last ? -1 : a.last > b.last ? 1 : 0],
};
const wreathTag = (n, d) => n ? ` <span class="tag ${d}">화환${n > 1 ? ' ' + n : ''}</span>` : '';
// 참석 여부. 엑셀에 적혀 있지 않으면 '확인 필요'
const ATTEND = ['참석', '불참', '확인 필요'];
const attendOf = r => r.attend || '확인 필요';
const attendMark = t => `<span class="${t === '확인 필요' ? 'ask' : 'small'}">${t}</span>`;
const attendCount = list => ATTEND.map(t => [t, list.filter(r => attendOf(r) === t).length]).filter(([, n]) => n);
const attendSum = list => attendCount(list).map(([t, n]) => attendMark(t) + (list.length > 1 ? ` <span class="small">${n}</span>` : '')).join(' <span class="small">·</span> ');
const sumCell = (s, d) => s.list.length
  ? (s.amount ? `<span class="amt ${d}">${won(s.amount)}</span>` : '') + wreathTag(s.wreath, d) + `<div>${attendSum(s.list)}</div>`
  : '<span class="none">–</span>';

function renderPeople() {
  const q = norm(ui.q);
  const base = people.filter(p => (!ui.grp || p.grp === ui.grp) && has(q, p.name, p.org, p.grp, p.memo));
  $('rel').innerHTML = Object.entries(RELS).map(([k, [label, test]]) =>
    `<button data-v="${k}" aria-pressed="${ui.rel === k}">${label} <span>${base.filter(test).length}</span></button>`).join('');
  $('heads').innerHTML = Object.entries(SORTS).map(([k, [label]]) =>
    `<th${ui.sort === k ? ` aria-sort="${ui.desc ? 'descending' : 'ascending'}"` : ''}><button data-sort="${k}">${label}</button></th>`).join('');
  const cmp = SORTS[ui.sort][1];
  const rows = base.filter(RELS[ui.rel][1]).sort((a, b) => (ui.desc ? cmp(b, a) : cmp(a, b)) || SORTS.name[1](a, b));
  $('people').innerHTML = rows.map(p => `<tr data-id="${esc(p.id)}" aria-selected="${p.id === ui.sel}">
    <td><button class="name">${esc(p.name)}</button><div class="small">${esc(p.org)}</div></td>
    <td class="small">${esc(p.grp)}</td><td class="nowrap">${sumCell(p.in, 'in')}</td><td class="nowrap">${sumCell(p.out, 'out')}</td>
    <td class="small nowrap">${esc(p.last) || '–'}</td></tr>`).join('');
  $('noPeople').hidden = rows.length > 0;
  $('noPeople').textContent = people.length ? '찾는 분이 없습니다.' : Store.status.text || '기록을 불러오는 중입니다.';
}

const eventName = r => esc(r.kind) + (r.detail ? ` (${esc(r.detail)})` : '');
const what = r => [r.amount && won(r.amount), r.wreath && '화환'].filter(Boolean).join(' + ') || '금액 없음';

function renderDetail() {
  const p = byId.get(ui.sel);
  if (!p) {
    $('detail').innerHTML = `<p class="empty">왼쪽에서 이름을 누르면<br>그분과 주고받은 내역이 나옵니다.</p>`;
    return;
  }
  const col = d => {
    const s = p[d];
    return `<section class="side ${d}"><h3 class="t-${d}">${d === 'in' ? '받은 것' : '보낸 것'}</h3>
      <div class="total">${s.list.length ? [s.amount && won(s.amount), s.wreath && `화환 ${s.wreath}`].filter(Boolean).join(' + ') || '금액 없음' : '<span class="none">없음</span>'}</div>
      <button class="btn ${d}" data-new="${d}">${d === 'in' ? '받은 것' : '보낸 것'} 추가</button>
      ${s.list.map(r => `<button class="entry" data-edit="${esc(r.id)}">
        <span class="small">${esc(r.date) || '날짜 없음'}</span><b>${eventName(r)}</b><span>${what(r)}</span><span>${attendMark(attendOf(r))}</span>
        ${[r.wreath_note && `화환: ${r.wreath_note}`, r.method, r.memo].filter(Boolean).map(t => `<span class="small">${esc(t)}</span>`).join('')}
      </button>`).join('')}</section>`;
  };
  $('detail').innerHTML = `<button class="btn quiet" id="back">‹ 목록으로</button><div class="who"><div><h2>${esc(p.name)}</h2>
      <p class="small">${[p.org, p.grp].filter(Boolean).map(esc).join(' · ')}</p>${p.memo ? `<p>${esc(p.memo)}</p>` : ''}</div>
      <button class="btn" id="editPerson">정보 고치기</button></div>
    <div class="facing">${col('in')}${col('out')}</div>`;
}

function renderRecords() {
  const q = norm(ui.rq);
  const rows = records.filter(r => {
    const p = byId.get(r.person_id);
    return (!ui.rdir || r.dir === ui.rdir) && (!ui.rkind || r.kind === ui.rkind)
      && (!ui.rattend || attendOf(r) === ui.rattend)
      && (!ui.ryear || (r.date?.slice(0, 4) || 'none') === ui.ryear)
      && has(q, p.name, p.org, r.memo, r.detail, r.wreath_note);
  });
  $('sums').innerHTML = ['in', 'out'].filter(d => !ui.rdir || d === ui.rdir).map(d => {
    const l = rows.filter(r => r.dir === d);
    return `<div class="${d}">${DIR[d]} ${l.length}건 · <b>${won(l.reduce((s, r) => s + r.amount, 0))}</b> · 화환 ${l.reduce((s, r) => s + r.wreath, 0)}개<br>${attendCount(l).map(([t, n]) => `${attendMark(t)} ${n}`).join(' · ')}</div>`;
  }).join('');
  $('records').innerHTML = rows.map(r => {
    const p = byId.get(r.person_id);
    return `<tr data-edit="${esc(r.id)}"><td class="nowrap">${esc(r.date) || '<span class="none">날짜 없음</span>'}</td>
      <td><span class="tag ${r.dir}">${DIR[r.dir]}</span></td>
      <td><button class="name">${esc(p.name)}</button> <span class="small">${esc(p.org)}</span></td>
      <td>${eventName(r)}</td><td class="amt ${r.dir}">${r.amount ? won(r.amount) : ''}</td>
      <td>${r.wreath ? `화환${r.wreath_note ? `<div class="small">${esc(r.wreath_note)}</div>` : ''}` : ''}</td>
      <td class="nowrap">${ui.rattend === '확인 필요' ? ['참석', '불참'].map(t => `<button class="btn set" data-set="${t}">${t}</button>`).join(' ') : attendMark(attendOf(r))}</td><td class="small">${esc([r.method, r.memo].filter(Boolean).join(' · '))}</td></tr>`;
  }).join('');
  $('noRecords').hidden = rows.length > 0;
}

// ---------- 기록 입력 창 ----------
let editing = null;      // 고치는 중인 기록
let person = null;       // 고른 사람
let picked = false;      // 참석 여부를 직접 골랐다
let forceNew = false;    // 같은 이름이지만 다른 사람으로 등록

$('kinds').innerHTML = [...KINDS, '기타'].map(k => `<label class="chip"><input type="radio" name="kind" value="${k}"><span>${k}</span></label>`).join('');
$('quick').innerHTML = QUICK.map(n => `<button type="button" data-n="${n}">${n}만원</button>`).join('');
const form = $('recForm').elements;
// form.x.value = '' 로는 빈 값 라디오가 선택되지 않아 앞 기록의 선택이 남으므로 하나씩 맞춘다
const choose = (name, value) => { for (const el of form[name]) el.checked = el.value === value; };

function openRecord(rec, preset = {}) {
  editing = rec;
  forceNew = picked = false;
  const r = rec || {dir: 'out', kind: '', detail: '', date: today(), amount: 0, wreath: 0, wreath_note: '', attend: '', method: '', memo: '', ...preset};
  $('recTitle').textContent = rec ? '기록 고치기' : '기록하기';
  $('recDelete').hidden = !rec;
  $('recNext').hidden = !!rec;
  choose('dir', r.dir);
  choose('kind', !r.kind || KINDS.includes(r.kind) ? r.kind : '기타');
  $('fkind').value = r.kind && !KINDS.includes(r.kind) ? r.kind : '';
  $('fdate').value = r.date || '';
  $('fdetail').value = r.detail;
  $('famount').value = r.amount ? r.amount / 10000 : '';
  choose('wreath', r.wreath ? '1' : '');
  $('fwreath').value = r.wreath_note;
  choose('attend', r.attend);
  $('fmethod').value = r.method;
  $('fmemo').value = r.memo;
  $('forg').value = $('fgrp').value = '';
  setPerson(byId.get(r.person_id) || null);
  if (!person) $('fname').value = '';
  setPerson(person);
  fail('recErr');
  if (!rec) guessAttend();
  syncForm();
  if (!$('recDialog').open) $('recDialog').showModal();
  $('recForm').querySelector('.fbody').scrollTop = 0;
  if (!person) $('fname').focus();
}

function syncForm() {
  const isIn = form.dir.value === 'in';
  $('fkind').hidden = form.kind.value !== '기타';
  $('fwreath').hidden = !form.wreath.value;
  $('wreathYes').textContent = isIn ? '화환 받음' : '화환 보냄';
  $('attendAsk').hidden = !editing || !!editing.attend;  // 엑셀에 다른 말이 적혀 있던 기록만 그대로 둘 수 있다
  $('attendLabel').textContent = isIn ? '상대방 참석 여부' : '내 참석 여부';
}

// 직접 고르기 전에는 받은 것은 방법과 방명록에 따라, 보낸 것은 불참으로 골라 둔다
function guessAttend() { if (!picked) choose('attend', form.dir.value === 'in' ? usualAttend($('fmethod').value.trim(), editing?.signed) : '불참'); }

function sameName() { const n = norm($('fname').value); return n ? people.filter(p => norm(p.name) === n) : []; }

// 고른 사람이 있으면 지난 내역을 보여 주고, 없으면 새 사람 칸을 연다
function setPerson(p) {
  person = p;
  if (p) { $('fname').value = p.name; forceNew = false; }
  const typed = $('fname').value.trim();
  $('newPerson').hidden = !!p || !typed || (sameName().length > 0 && !forceNew);
  $('known').hidden = !p && !(sameName().length && !forceNew);
  if (p) {
    const list = [...p.in.list, ...p.out.list].filter(r => r.id !== editing?.id).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    $('known').innerHTML = `<span class="small">${esc([p.org, p.grp].filter(Boolean).join(' · ') || '등록된 분')}</span>
      ${editing ? '' : '<button type="button" class="link" data-other>동명이인으로 새로 등록</button>'}
      <ul>${list.map(r => `<li><b class="t-${r.dir}">${DIR[r.dir]}</b> ${esc(r.date) || '날짜 없음'} ${eventName(r)} <b>${what(r)}</b></li>`).join('') || `<li>${editing ? '다른' : '지난'} 기록이 없습니다.</li>`}</ul>`;
  } else {
    $('known').innerHTML = `이 이름으로 등록된 분이 있습니다. 목록에서 고르거나 <button type="button" class="link" data-other>다른 분으로 새로 등록</button>하세요.`;
  }
}

function showOptions() {
  const q = norm($('fname').value);
  const list = q ? people.filter(p => has(q, p.name, p.org)).sort((a, b) => !norm(a.name).startsWith(q) - !norm(b.name).startsWith(q) || a.name.localeCompare(b.name, 'ko')).slice(0, 12) : [];
  $('options').innerHTML = list.map(p => `<button type="button" tabindex="-1" data-id="${esc(p.id)}"><b>${esc(p.name)}</b> <span class="small">${esc([p.org, p.grp].filter(Boolean).join(' · '))}</span></button>`).join('');
  toggleOptions(list.length > 0);
}
function toggleOptions(open) { $('options').hidden = !open; $('fname').setAttribute('aria-expanded', open); }

$('fname').addEventListener('input', () => {
  forceNew = false;
  const same = sameName();
  setPerson(null);
  if (same.length === 1 && same[0].name === $('fname').value.trim()) setPerson(same[0]);
  showOptions();
});
$('fname').addEventListener('keydown', e => {
  if (e.isComposing || $('options').hidden) return;
  const items = [...$('options').children], at = items.findIndex(b => b.classList.contains('on'));
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const next = (at + (e.key === 'ArrowDown' ? 1 : at < 0 ? 0 : -1) + items.length) % items.length;
    items[at]?.classList.remove('on');
    items[next].classList.add('on');
    items[next].scrollIntoView({block: 'nearest'});
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (at >= 0) setPerson(byId.get(items[at].dataset.id));
    toggleOptions(false);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    toggleOptions(false);
  }
});
$('fname').addEventListener('blur', () => toggleOptions(false));
$('options').addEventListener('mousedown', e => {
  e.preventDefault();  // 고르기 전에 목록이 닫히지 않게
  const b = e.target.closest('button');
  if (b) { setPerson(byId.get(b.dataset.id)); toggleOptions(false); }
});
$('known').addEventListener('click', e => {
  if (!e.target.matches('[data-other]')) return;
  forceNew = true;
  setPerson(null);
  $('forg').focus();
});
$('recForm').addEventListener('change', e => {
  if (e.target.name === 'attend') picked = true;
  if (e.target.name === 'dir') guessAttend();
  syncForm();
});
$('fmethod').addEventListener('input', () => { if (form.dir.value === 'in') guessAttend(); });
$('quick').addEventListener('click', e => { if (e.target.dataset.n) $('famount').value = e.target.dataset.n; });

async function saveRecord(more) {
  const name = $('fname').value.trim();
  if (!name) return fail('recErr', '이름을 입력해 주세요.');
  if (!person && !forceNew && sameName().length) return fail('recErr', '같은 이름이 있습니다. 목록에서 고르거나 새로 등록해 주세요.');
  if (!$('famount').validity.valid) return fail('recErr', '금액은 숫자로 입력해 주세요.');
  if (!$('fdate').validity.valid) return fail('recErr', '날짜를 끝까지 입력해 주세요.');
  const kind = form.kind.value === '기타' ? $('fkind').value.trim() : form.kind.value;
  const body = {
    person_id: person?.id, person: person ? undefined : {name, org: $('forg').value, grp: $('fgrp').value},
    dir: form.dir.value, kind, detail: $('fdetail').value, date: $('fdate').value,
    amount: Math.round(($('famount').valueAsNumber || 0) * 10000),
    wreath: !!form.wreath.value, wreath_note: $('fwreath').value,
    attend: form.attend.value, method: $('fmethod').value, memo: $('fmemo').value,
  };
  await guard('recForm', 'recErr', async () => {
    ui.sel = await Store.saveRecord(body, editing);
    load();
    toast(`${name} 님 기록을 저장했습니다.`);
    // 같은 행사에서 여러 명을 이어서 적을 때 구분·행사·날짜·방법은 그대로 둔다
    if (more) openRecord(null, {dir: body.dir, kind, date: body.date, method: body.method});
    else { $('recDialog').close(); reveal(); }
  });
}
$('recForm').addEventListener('submit', e => { e.preventDefault(); saveRecord(false); });
$('recNext').addEventListener('click', () => saveRecord(true));
$('recDelete').addEventListener('click', () => guard('recForm', 'recErr', async () => {
  const done = await Store.deleteRecord(editing);
  load();
  $('recDialog').close();
  toast('기록을 지웠습니다.', async () => { await Store.undo(done); load(); toast('되돌렸습니다.'); });
}));

// ---------- 사람 정보 창 ----------
function openPerson() {
  const p = byId.get(ui.sel);
  for (const k of ['name', 'org', 'grp', 'memo']) $('p' + k).value = p[k];
  $('perDelete').hidden = p.in.list.length + p.out.list.length > 0;
  fail('perErr');
  $('perDialog').showModal();
}
$('perForm').addEventListener('submit', e => {
  e.preventDefault();
  guard('perForm', 'perErr', async () => {
    ui.sel = await Store.savePerson(ui.sel, {name: $('pname').value, org: $('porg').value, grp: $('pgrp').value, memo: $('pmemo').value});
    load();
    $('perDialog').close();
    toast('저장했습니다.');
  });
});
$('perDelete').addEventListener('click', () => guard('perForm', 'perErr', async () => {
  await Store.deletePerson(byId.get(ui.sel));
  closeDetail();
  load();
  $('perDialog').close();
  toast('명단에서 지웠습니다.');
}));

// ---------- 공통 ----------
function fail(id, msg = '') { $(id).textContent = msg; $(id).hidden = !msg; }
// 저장이 끝날 때까지 버튼을 잠가 두 번 저장되는 일을 막는다
async function guard(formId, errId, job) {
  const buttons = $(formId).querySelectorAll('.ffoot button');
  if (buttons[0].disabled) return;
  fail(errId);
  buttons.forEach(b => b.disabled = true);
  try { await job(); } catch (e) { fail(errId, e.message); if (records !== Store.records) load(); } finally { buttons.forEach(b => b.disabled = false); }
}
let toastTimer;
function toast(msg, undo) {
  const [span, btn] = $('toast').children;
  span.textContent = msg;
  btn.hidden = !undo;
  btn.onclick = undo && (() => undo().catch(e => toast(e.message)));
  if ($('toast').matches(':popover-open')) $('toast').hidePopover();  // 대화상자 위로 다시 올린다
  $('toast').showPopover();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').hidePopover(), undo ? 10000 : 3000);
}
// 폰에서 상세를 열면 뒤로 가기로 목록에 돌아올 수 있게 한다
const narrow = matchMedia('(max-width: 700px)');
function openDetail() {
  if (!narrow.matches || document.body.classList.contains('detail')) return;
  document.body.classList.add('detail');
  history.pushState({detail: true}, '');
  scrollTo(0, 0);
}
function closeDetail() { if (document.body.classList.contains('detail')) history.back(); }
addEventListener('popstate', () => document.body.classList.remove('detail'));
function reveal() { document.querySelector('#people tr[aria-selected="true"]')?.scrollIntoView({block: 'nearest'}); }
function press(group, value) { for (const b of group.children) b.setAttribute('aria-pressed', b.dataset.v === value); }

document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));
document.querySelector('nav').addEventListener('click', e => {
  const tab = e.target.dataset.tab;
  if (!tab) return;
  closeDetail();
  for (const b of e.currentTarget.children) b === e.target ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  $('peopleView').hidden = tab !== 'people';
  $('recordsView').hidden = tab !== 'records';
});
$('add').addEventListener('click', () => openRecord(null));
$('q').addEventListener('input', e => { ui.q = e.target.value; renderPeople(); });
$('grp').addEventListener('change', e => { ui.grp = e.target.value; renderPeople(); });
$('rel').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { ui.rel = b.dataset.v; renderPeople(); } });
$('heads').addEventListener('click', e => {
  const k = e.target.dataset.sort;
  if (!k) return;
  ui.desc = ui.sort === k ? !ui.desc : ['in', 'out', 'last'].includes(k);  // 금액·날짜는 큰 것부터
  ui.sort = k;
  renderPeople();
});
$('people').addEventListener('click', e => {
  const tr = e.target.closest('tr');
  ui.sel = tr.dataset.id;
  for (const row of $('people').children) row.setAttribute('aria-selected', row === tr);
  renderDetail();
  $('detail').scrollTop = 0;
  openDetail();
});
$('detail').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.id === 'back') history.back();
  else if (b.id === 'editPerson') openPerson();
  else if (b.dataset.new) openRecord(null, {dir: b.dataset.new, person_id: ui.sel});
  else openRecord(records.find(r => r.id === b.dataset.edit));
});
$('rq').addEventListener('input', e => { ui.rq = e.target.value; renderRecords(); });
$('rdir').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { ui.rdir = b.dataset.v; press($('rdir'), ui.rdir); renderRecords(); } });
$('rattend').innerHTML = '<option value="">참석 여부</option>' + ATTEND.map(t => `<option>${t}</option>`).join('');
for (const id of ['rkind', 'ryear', 'rattend']) $(id).addEventListener('change', e => { ui[id] = e.target.value; renderRecords(); });
$('records').addEventListener('click', async e => {
  const rec = records.find(r => r.id === e.target.closest('tr').dataset.edit), state = e.target.dataset.set;
  if (!state) return openRecord(rec);
  if ($('records').inert) return;
  $('records').inert = true;  // 저장하는 동안 다른 줄을 누르지 못하게
  try {
    const done = await Store.setAttend(rec, state);
    toast(`${byId.get(rec.person_id).name} 님 ${rec.kind}: ${state}`, async () => { await Store.undo(done); load(); toast('되돌렸습니다.'); });
  } catch (err) { toast(err.message); }
  $('records').inert = false;
  load();
});

// 뒤로 가기나 Esc를 잘못 눌러 적던 내용이 사라지지 않게 한 번 막는다
let typed = false;
$('recForm').addEventListener('input', () => { typed = true; });
$('recDialog').addEventListener('close', () => { typed = false; });
$('recDialog').addEventListener('cancel', e => {
  if (!typed) return;
  e.preventDefault();
  typed = false;
  fail('recErr', '저장하지 않았습니다. 그만두려면 한 번 더 누르세요.');
});

$('export').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([Store.csv()], {type: 'text/csv'}));
  a.download = `부조금기록_${today()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
});

// ---------- 원본 엑셀과 맞추기 ----------
const onPhone = Store.file === phoneFile;
function showStatus() {
  const s = Store.status;
  $('status').className = s.ok ? 'ok' : 'warn';
  $('status').textContent = s.text;
  $('status').hidden = !s.text;
  $('open').hidden = s.ok || !onPhone;
  $('opened').hidden = !phoneFile.handle;
  $('opened').querySelector('b').textContent = phoneFile.handle?.name || '';
  if (!people.length) renderPeople();
}
async function sync(ask) {
  await Store.refresh(ask);
  if (records !== Store.records) load();
  showStatus();
}
async function openFile(other) {
  try {
    if (other || !phoneFile.handle || phoneFile.lost) await phoneFile.pick();
    await sync(true);
  } catch (e) {
    if (e.name !== 'AbortError') toast(e.message);  // AbortError: 고르지 않고 닫음
  }
}
$('open').addEventListener('click', () => openFile(false));
$('other').addEventListener('click', () => openFile(true));
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
if (!onPhone) setInterval(() => { if (!document.hidden) sync(); }, 15000);

(async () => {
  if (await Store.recall().catch(() => false)) load(); else render();
  await sync();
})();
if (onPhone) {
  navigator.storage?.persist?.();
  navigator.serviceWorker?.register('sw.js').catch(() => {});  // 안 되면 인터넷이 될 때만 열린다
}
