'use strict';
/* 원본 엑셀의 어느 칸이 무슨 기록인지 알고, 기록을 그 칸에 읽고 쓴다.

   '… 총정리' 시트: 한 줄이 한 사람이다. 앞쪽 칸은 받은 것(부친상), 뒤쪽은 보낸 것이
   행사별로 [금액, 화환, 날짜, 참석] 네 칸, 결혼은 [누구, 축의금, 화환, 날짜, 참석] 다섯 칸이다.
   '추가 기록' 시트: 총정리에 맞는 칸이 없는 기록(새로 받은 것, 돌잔치, 세 번째 결혼 등)을
   한 줄에 하나씩 적는다. 처음 필요할 때 만든다. */

const EXTRA = '추가 기록';
const EXTRA_COLS = [['구분', 8], ['날짜', 12], ['성함', 14], ['회사명', 18], ['행사', 12], ['누구', 10], ['금액(만원)', 11], ['화환', 8], ['화환 내용', 24], ['참석', 8], ['방법', 12], ['메모', 40]];
const FIELDS = ['dir', 'kind', 'detail', 'date', 'amount', 'wreath', 'wreath_note', 'attend', 'method', 'memo'];

// ---------- 칸에 적힌 말 풀기 ----------
const text = v => v == null ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim();
/** 날짜 칸 → 'YYYY-MM-DD', 날짜가 아니면 null */
function day(v) {
  if (v instanceof Date) return text(v);
  const m = text(v).match(/^(20\d\d)[-./]?(\d\d?)[-./]?(\d\d?)\.?$/);
  if (!m) return null;
  const iso = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`, d = new Date(iso);
  return !isNaN(d) && text(d) === iso ? iso : null;
}
/** 만원 단위로 적은 칸 → [원, 덧붙인 말]. '10 (고인 이름)'처럼 적은 말은 메모로 보여 준다 */
function money(v) {
  const s = text(v);
  if (!s) return [0, ''];
  const m = s.match(/^([\d,]+(?:\.\d+)?)\s*(?:만원|만|원)?\s*(?:\((.+)\))?$/);
  if (!m) return [0, `금액 칸: ${s}`];
  const n = +m[1].replace(/,/g, '');
  return [Math.round(n >= 1000 ? n : n * 10000), m[2] || ''];  // 1000 이상이면 원 단위로 적은 것
}
const moneyCell = (won, note = '') => {
  const n = won / 10000 >= 1000 ? won : won / 10000;
  return note ? `${n || 0} (${note})` : n || null;
};
/** 화환 칸 → [보냈는지, 화환 내용, 메모] */
function wreath(v) {
  const s = text(v);
  if (!s || ['0', 'x', 'X', '없음', '안보냄'].includes(s)) return [0, '', ''];
  if (/거절|사양/.test(s)) return [0, '', `화환 ${s}`];
  if (['보냄', '화환', '화환보냄', '화환발송', '화환 보냄'].includes(s)) return [1, '', ''];
  return [1, day(v) ? `${day(v)} 보냄` : s, ''];
}
/** 참석·문상 칸 → [참석 여부, 메모]. 프로그램은 '참석 (메모)' 모양으로 적는다 */
function attend(v) {
  const s = text(v), m = s.match(/^(참석|불참)?\s*\(([\s\S]+)\)$/);
  if (m) return [m[1] || '', m[2]];
  if (['', '참석', '불참'].includes(s)) return [s, ''];
  if (day(v)) return ['참석', `${day(v)} 문상`];
  return [/불참|못/.test(s) ? '불참' : /참석/.test(s) ? '참석' : '', s];
}

/** 받은 기록: 봉투로 받았거나 방명록에 이름이 있으면(signed) 참석, 아니면 불참으로 본다 */
const usualAttend = (method, signed) => method === '봉투' || signed ? '참석' : '불참';
const STATES = ['참석', '불참'];

class Ledger {
  static async open(bytes) { return new Ledger(await Book.open(bytes)); }

  constructor(book) {
    this.book = book;
    this.main = this.sheet('총정리');
    if (!this.main) throw new BadInput("원본 엑셀에 '총정리' 시트가 없습니다.");
    this.findColumns();
    this.extra = this.sheet(EXTRA);
    if (this.extra && EXTRA_COLS.some(([name], i) => text(this.extra.value(1, i + 1)) !== name)) throw new BadInput(`원본 엑셀 '${EXTRA}' 시트의 첫 줄이 바뀌어 읽을 수 없습니다.`);
    this.read();
  }
  sheet(ending) { return this.book.sheets.find(s => s.name.trim().endsWith(ending)); }

  /** 첫 줄의 제목으로 칸을 찾는다. 칸을 끼워 넣거나 결혼 칸을 더 만들어도 알아본다 */
  findColumns() {
    const width = Math.max(...this.main.cells(1).keys());
    const head = Array.from({length: width + 6}, (_, c) => c ? text(this.main.value(1, c)) : '');
    this.blocks = [];
    for (let c = 1; c <= width; c++) {
      const kind = head[c].match(/^(.+?)\s*\(부조\)$/)?.[1];
      const block = kind ? {kind, amount: c, wreath: c + 1, date: c + 2, attend: c + 3}
        : head[c + 1] === '축의금' ? {kind: head[c], detail: c, amount: c + 1, wreath: c + 2, date: c + 3, attend: c + 4} : null;
      if (block && /화환/.test(head[block.wreath]) && /날짜/.test(head[block.date]) && /문상|참석/.test(head[block.attend])) this.blocks.push(block);
    }
    const first = Math.min(...this.blocks.map(b => b.detail || b.amount));
    const find = name => { const c = head.indexOf(name); return c > 0 && c < first ? c : 0; };
    this.col = {grp: find('분류'), org: find('회사명'), name: find('성함')};
    this.got = {kind: '부친상', amount: find('금액'), method: this.main.value(1, 5) && find(head[5]), attend: find('방명록'), wreath: find('화환')};
    if ([...Object.values(this.col), ...Object.values(this.got)].some(c => !c) || !this.blocks.length) throw new BadInput("원본 엑셀 '총정리' 시트의 첫 줄(칸 제목)이 바뀌어 읽을 수 없습니다.");
    this.end = width;
    this.col.memo = Math.max(0, head.indexOf('메모'));
  }

  read() {
    const {main, col, got} = this, all = (sheet, fn) => { if (sheet) for (const r of sheet.rows.keys()) if (r > 1) fn(c => sheet.value(r, c), r); };
    const rows = [];
    all(main, (v, r) => { if (text(v(col.name))) rows.push({v, r, name: text(v(col.name)), org: text(v(col.org))}); });

    // 다른 시트에서 받은 날짜, 방명록에 적은 분, 화환 리본을 찾아 붙인다
    const bank = new Map(), visitors = new Set(), ribbons = [];
    all(this.sheet('(기업은행)'), v => { if (text(v(6))) bank.set(text(v(6)).split('(')[0].trim(), text(v(2)).slice(0, 10)); });
    const guests = this.sheet('방명록'), funeral = guests ? day(guests.value(1, 1)) : null;
    all(guests, v => { visitors.add(text(v(1))).add(text(v(2))); });
    const owner = main.name.trim().replace(/총정리$/, '').trim();
    all(this.sheet('화환'), v => { if (text(v(1)) && text(v(2)) === owner) ribbons.push(text(v(1)).replace(/\s+/g, ' ')); });
    const ribbonOf = new Map(), bare = s => s.replace(/㈜|\(주\)|주식회사|\s/g, '');
    const rest = ribbons.filter(ribbon => {
      const hit = rows.filter(p => ribbon.includes(p.name.split(/[,( ]/)[0]));
      hit.forEach(p => ribbonOf.has(p.name) || ribbonOf.set(p.name, ribbon));
      return !hit.length;
    });
    for (const ribbon of rest) {  // 이름이 없는 리본은 회사 이름으로 찾는다
      const hit = rows.filter(p => bare(p.org).length > 1 && bare(ribbon).includes(bare(p.org)));
      if (hit.length === 1 && text(hit[0].v(got.wreath)) && !ribbonOf.has(hit[0].name)) ribbonOf.set(hit[0].name, ribbon);
    }

    this.people = [];
    this.records = [];
    const ids = new Set();
    const person = p => {
      p.id = `${p.name}|${p.org}`;
      while (ids.has(p.id)) p.id += '+';
      ids.add(p.id);
      this.people.push(p);
      return p;
    };
    for (const {v, r, name, org} of rows) {
      const p = person({name, org, grp: text(v(col.grp)), memo: col.memo ? text(v(col.memo)) : '', row: r});
      const [amount, note] = money(v(got.amount));
      if (amount || text(v(got.wreath)) || ribbonOf.has(name)) {
        const how = text(v(got.method)), sign = text(v(got.attend));
        const signed = sign === '일치' || name.split(',').some(n => visitors.has(n.trim()));
        this.records.push({
          id: `${p.id}/in`, person_id: p.id, dir: 'in', kind: got.kind, detail: '', date: how === '기업은행' && bank.get(name) || funeral,
          amount, wreath: text(v(got.wreath)) || ribbonOf.has(name) ? 1 : 0, wreath_note: ribbonOf.get(name) || '',
          attend: STATES.includes(sign) ? sign : usualAttend(how, signed), signed, method: how === '화환만' ? '' : how, memo: note, at: {row: r, block: 'in'}, notes: {amount: note},
        });
      }
      this.blocks.forEach((b, n) => {
        if (this.vacant(r, b)) return;
        const [won, m1] = money(v(b.amount)), [sent, what, m2] = wreath(v(b.wreath)), date = day(v(b.date)), [state, m4] = attend(v(b.attend));
        const notes = {amount: m1, wreath: m2, date: date || !text(v(b.date)) ? '' : `날짜 칸: ${text(v(b.date))}`, attend: m4};
        this.records.push({
          id: `${p.id}/${n}`, person_id: p.id, dir: 'out', kind: b.kind, detail: b.detail ? text(v(b.detail)) : '', date, amount: won, wreath: sent,
          wreath_note: what, attend: text(v(b.attend)) ? state : '불참', method: '',  // 내가 간 행사는 적어 두므로 빈칸은 불참이다
          memo: Object.values(notes).filter(Boolean).join(', '), at: {row: r, block: n}, notes,
        });
      });
    }
    all(this.extra, (v, r) => {
      const [dir, date, name, org, kind, detail, amount, sent, note, state, method, memo] = EXTRA_COLS.map((_, i) => v(i + 1));
      if (!text(name) || !text(kind)) return;
      const same = this.people.filter(p => p.name === text(name));
      const p = same.find(p => p.org === text(org)) || (same.length === 1 && same[0]) || person({name: text(name), org: text(org), grp: '', memo: '', row: 0});
      const [won, m1] = money(amount), got = text(dir) === '받음';
      this.records.push({
        id: `추가/${r}`, person_id: p.id, dir: got ? 'in' : 'out', kind: text(kind), detail: text(detail), date: day(date), amount: won,
        wreath: text(sent) || text(note) ? 1 : 0, wreath_note: text(note), attend: text(state) || (got ? usualAttend(text(method)) : '불참'), method: text(method), memo: [text(memo), m1].filter(Boolean).join(', '), at: {row: r, block: EXTRA},
      });
    });
    this.records.sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.id.localeCompare(b.id));
  }
  vacant(row, block) { return ['detail', 'amount', 'wreath', 'date', 'attend'].every(k => !block[k] || !text(this.main.value(row, block[k]))); }

  // ---------- 고치기 ----------
  /** 사람을 새로 적거나(old 없음) 고친다 */
  putPerson(data, old) {
    if (this.people.some(p => p !== old && p.name === data.name && p.org === data.org)) throw new BadInput('이름과 소속이 같은 분이 이미 있습니다. 소속을 다르게 적어 주세요.');
    const row = old?.row || this.main.lastRow() + 1;
    if (data.memo && !this.col.memo) this.main.set(1, this.col.memo = this.end + 1, '메모');
    for (const k of ['grp', 'org', 'name', 'memo']) if (this.col[k] && data[k] !== (old?.row ? old[k] : '')) this.main.set(row, this.col[k], data[k]);
    const person = {...data, row, id: `${data.name}|${data.org}`};
    for (const r of this.records) if (old && r.person_id === old.id && r.at.block === EXTRA) { this.extra.set(r.at.row, 3, data.name); this.extra.set(r.at.row, 4, data.org); }
    return person;
  }
  dropPerson(p) { for (const c of Object.values(this.col)) if (c && p.row) this.main.set(p.row, c, null); }

  /** 기록을 알맞은 칸에 적고, 다시 읽었을 때 나와야 하는 모습을 돌려준다 */
  putRecord(person, r, old) {
    const at = old?.at, block = this.blocks[at?.block];
    if (at?.block === EXTRA) return this.fillExtra(at.row, person, r);
    if (old?.person_id === person.id && old.dir === r.dir && old.kind === r.kind) return block ? this.fill(at, r, old) : this.fillGot(at, r, old);
    if (old) {
      this.clear(old);
      return {...this.putRecord(person, r), gone: at};
    }
    const n = r.dir === 'out' ? this.blocks.findIndex(b => b.kind === r.kind && this.vacant(person.row, b)) : -1;
    if (n >= 0) return this.fill({row: person.row, block: n}, r);
    if (!this.extra) {
      this.extra = this.book.addSheet(EXTRA, EXTRA_COLS.map(c => c[1]));
      EXTRA_COLS.forEach(([name], i) => this.extra.set(1, i + 1, name, this.main.style(1, 1)));
    }
    return this.fillExtra(this.extra.lastRow() + 1, person, r);
  }
  fill(at, r, old) {
    const b = this.blocks[at.block], notes = old?.notes || {}, set = (k, v) => b[k] && this.main.set(at.row, b[k], v);
    // 총정리에는 따로 적을 칸이 없는 내용은 메모에 붙인다
    r = {...r, detail: b.detail ? r.detail : '', method: '', memo: [!b.detail && r.detail, r.method, r.memo].filter(Boolean).join(', ')};
    const changed = {
      detail: !old || r.detail !== old.detail, amount: !old || r.amount !== old.amount, date: !old || r.date !== old.date,
      wreath: !old || r.wreath !== old.wreath || r.wreath_note !== old.wreath_note, attend: !old || r.attend !== old.attend,
    };
    // 바뀐 칸만 고친다. 메모가 바뀌었거나 메모가 든 칸을 고칠 때는 메모를 참석 칸에 모아 적는다
    const whole = !old || r.memo !== old.memo || Object.keys(changed).some(k => changed[k] && notes[k]);
    if ((whole || changed.attend) && !r.memo) r.attend ||= '불참';
    if (changed.detail) set('detail', r.detail);
    if (changed.amount || (whole && notes.amount)) set('amount', moneyCell(r.amount));
    if (changed.wreath || (whole && notes.wreath)) set('wreath', r.wreath ? r.wreath_note || '보냄' : null);
    if (changed.date || (whole && notes.date)) set('date', r.date && {date: r.date});
    if (changed.attend || whole) set('attend', whole && r.memo ? `${r.attend} (${r.memo})`.trim() : r.attend);
    return {...r, at};
  }
  fillGot(at, r, old) {
    const set = (k, v) => r[k] !== old[k] && this.main.set(at.row, this.got[k], v);
    set('amount', moneyCell(r.amount, old.notes.amount));
    set('method', r.method || (!r.amount && r.wreath ? '화환만' : null));
    // 방명록 칸에는 봉투와 방명록만 보고는 알 수 없을 때만 적는다
    const sign = text(this.main.value(at.row, this.got.attend));
    if (STATES.includes(sign) ? sign !== r.attend : r.attend !== usualAttend(r.method, old.signed)) this.main.set(at.row, this.got.attend, r.attend);
    set('wreath', r.wreath ? '화환' : null);
    this.book.recalculate();
    return {...r, at};
  }
  fillExtra(row, person, r) {
    r = {...r, attend: r.attend || (r.dir === 'out' ? '불참' : usualAttend(r.method))};
    const now = [r.dir === 'in' ? '받음' : '보냄', r.date && {date: r.date}, person.name, person.org, r.kind, r.detail, moneyCell(r.amount), r.wreath ? '화환' : null, r.wreath_note, r.attend, r.method, r.memo];
    const style = this.main.style(2, 1);
    now.forEach((v, i) => { if (text(this.extra.value(row, i + 1)) !== text(v?.date || v)) this.extra.set(row, i + 1, v, this.extra.cells(row).has(i + 1) ? undefined : style); });
    return {...r, at: {row, block: EXTRA}};
  }
  clear(r) {
    if (r.at.block === EXTRA) EXTRA_COLS.forEach((_, i) => this.extra.set(r.at.row, i + 1, null));
    else {
      const {kind, ...cols} = r.at.block === 'in' ? this.got : this.blocks[r.at.block];
      for (const c of Object.values(cols)) this.main.set(r.at.row, c, null);
      if (r.at.block === 'in') this.book.recalculate();
    }
  }

  // ---------- 저장 전 확인 ----------
  /** 줄마다 읽히는 내용. 고치지 않은 줄이 그대로인지 견주는 데 쓴다 */
  lines() {
    const lines = new Map(), byId = new Map(this.people.map(p => [p.id, p]));
    const add = (key, ...v) => lines.set(key, (lines.get(key) || '') + JSON.stringify(v));
    for (const p of this.people) if (p.row) add(`총정리 ${p.row}`, p.name, p.org, p.grp, p.memo);
    for (const r of this.records) add(`${r.at.block === EXTRA ? EXTRA : '총정리'} ${r.at.row}`, byId.get(r.person_id).name, ...FIELDS.map(k => r[k]));
    return lines;
  }
  /** 저장할 파일(after)이 원하는 대로만 바뀌었는지 본다 */
  verify(before, after, expected) {
    const old = before.lines(), now = after.lines();
    for (const key of new Set([...old.keys(), ...now.keys()])) {
      const [, sheet, row] = key.match(/^(.+) (\d+)$/);
      const touched = (sheet === EXTRA ? this.extra : this.main)?.touched.has(+row);
      if (!touched && old.get(key) !== now.get(key)) throw new Error('다른 기록이 함께 바뀔 수 있어 저장하지 않았습니다. 원본은 그대로입니다.');
    }
    if (!expected) return;
    const {at, gone} = expected, on = place => after.records.find(r => r.at.row === place.row && r.at.block === place.block), got = at && on(at);
    if ((gone && on(gone)) || (at && (!got || FIELDS.some(k => (got[k] || '') !== (expected[k] || ''))))) {
      throw new BadInput((gone || at).block === 'in'
        ? "저장하지 않았습니다. 이 내용은 엑셀의 '화환'이나 '부조금(기업은행)' 시트에서 온 것이라 엑셀에서 고쳐야 합니다."
        : '저장하지 않았습니다. 화환 내용이나 메모를 다른 말로 바꿔 주세요.');
    }
  }
}
