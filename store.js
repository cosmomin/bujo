'use strict';
/* 원본 엑셀을 가져와 보여 주고, 저장하면 원본 엑셀에 바로 적는다. PC와 폰이 함께 쓴다.

   가져오고 저장하는 길만 다르다.
   PC: 이 컴퓨터의 프로그램(app.py)이 OneDrive 폴더의 파일을 읽고 쓴다.
   폰: 폰에서 한 번 고른 OneDrive 파일을 브라우저가 직접 읽고 쓴다. PC는 필요 없다.

   read(version): 파일이 그대로면 null, 바뀌었으면 {bytes, version}
   write(bytes, version): 그 사이 바뀌지 않았으면 저장하고 새 version을 돌려준다 */

const CHANGED = '그 사이 원본 엑셀이 바뀌었습니다. 내용을 확인하고 다시 저장해 주세요.';

const pcFile = {
  async call(method, version, body) {
    let res;
    try {
      res = await fetch('/api/excel', {method, body, headers: {'X-App': 'bujo-ledger', 'X-Version': version || ''}, signal: AbortSignal.timeout(20000)});
    } catch {
      throw new Error("프로그램이 꺼져 있습니다. '부조금 기록' 아이콘으로 다시 열어 주세요.");
    }
    if (res.status === 409) throw new BadInput(CHANGED);
    if (!res.ok && res.status !== 304) throw new Error((await res.json()).error);
    return res;
  },
  async read(version) {
    const res = await this.call('GET', version);
    return res.status === 304 ? null : {bytes: new Uint8Array(await res.arrayBuffer()), version: res.headers.get('X-Version')};
  },
  async write(bytes, version) { return (await this.call('PUT', version, bytes)).headers.get('X-Version'); },
};

const phoneFile = {
  handle: null,   // 폰에서 고른 원본 엑셀
  lost: false,    // 고른 파일을 읽지 못해 다시 골라야 한다
  /** 고른 파일과 마지막으로 읽은 내용을 폰에 기억해 둔다 */
  async memory(key, value) {
    const db = await new Promise((ok, no) => {
      const req = indexedDB.open('ledger', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('memory');
      req.onsuccess = () => ok(req.result);
      req.onerror = () => no(req.error);
    });
    try {
      return await new Promise((ok, no) => {
        const store = db.transaction('memory', 'readwrite').objectStore('memory');
        const req = value === undefined ? store.get(key) : store.put(value, key);
        req.onsuccess = () => ok(req.result);
        req.onerror = () => no(req.error);
      });
    } finally { db.close(); }
  },
  /** 파일 고르는 창을 연다. 화면을 누른 순간에만 부를 수 있다 */
  async pick() {
    if (!window.showOpenFilePicker) throw new BadInput('이 브라우저에서는 원본 엑셀을 열 수 없습니다. 크롬에서 열어 주세요.');
    const [handle] = await showOpenFilePicker();
    this.lost = false;
    await this.memory('handle', this.handle = handle);
  },
  async allow(ask) {
    this.handle ||= await this.memory('handle');
    if (!this.handle) throw new Error('OneDrive에 있는 원본 엑셀을 골라 주세요.');
    const mode = {mode: 'readwrite'};
    if (await this.handle.queryPermission(mode) === 'granted') return;
    if (!ask || await this.handle.requestPermission(mode) !== 'granted') throw new Error('지난번에 읽은 내용입니다. 원본 엑셀을 열면 최신 내용이 보입니다.');
  },
  async load() {
    try {
      const bytes = new Uint8Array(await (await this.handle.getFile()).arrayBuffer());
      this.lost = false;
      return bytes;
    } catch (e) {
      this.lost = true;
      throw new Error(`OneDrive의 원본 엑셀을 읽지 못했습니다. 인터넷 연결을 확인하고 다시 열어 주세요. (${e.name})`);
    }
  },
  async digest(bytes) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].join(); },
  async read(version, ask) {
    await this.allow(ask);
    const bytes = await this.load(), now = await this.digest(bytes);
    return now === version ? null : {bytes, version: now};
  },
  async write(bytes, version) {
    await this.allow(true);
    if (await this.digest(await this.load()) !== version) throw new BadInput(CHANGED);
    try {
      const out = await this.handle.createWritable();
      await out.write(bytes);
      await out.close();
    } catch (e) {
      throw new Error(`OneDrive에 저장하지 못했습니다. 인터넷 연결을 확인하고 다시 저장해 주세요. (${e.name}: ${e.message})`);
    }
    const now = await this.digest(bytes);
    for (let n = 0; n < 4; n++) {  // OneDrive 앱이 저장을 마칠 때까지 조금 기다린다
      if (await this.digest(await this.load()) === now) return now;
      await new Promise(ok => setTimeout(ok, 700));
    }
    throw new Error('저장되었는지 확인하지 못했습니다. 원본을 다시 열어 확인해 주세요.');
  },
};

const Store = {
  file: ['127.0.0.1', 'localhost'].includes(location.hostname) ? pcFile : phoneFile,
  people: [], records: [], ledger: null, bytes: null, version: '', status: {ok: true, text: ''},
  queue: Promise.resolve(),

  // 읽기와 저장이 겹치지 않게 하나씩 한다
  turn(job) { return this.queue = this.queue.catch(() => {}).then(job); },
  use(ledger, bytes, version) {
    Object.assign(this, {ledger, bytes, version, people: ledger.people, records: ledger.records});
    if (version) this.file.memory?.('last', bytes).catch(() => {});
  },
  async pull(ask) {
    const got = await this.file.read(this.version, ask);
    if (got) this.use(await Ledger.open(got.bytes), got.bytes, got.version);
    this.status = {ok: true, text: ''};
    return !!got;
  },
  /** 원본이 바뀌었으면 다시 읽는다. 달라진 것이 있으면 true */
  refresh(ask = false) {
    return this.turn(async () => {
      try {
        return await this.pull(ask);
      } catch (e) {
        if (e instanceof BadInput) this.file.lost = true;  // 다른 파일을 골랐다
        this.status = {ok: false, text: e.message};
        return false;
      }
    });
  },
  /** 폰: 원본을 열기 전에 지난번에 읽은 내용을 먼저 보여 준다 */
  async recall() {
    const last = await this.file.memory?.('last').catch(() => null);
    if (last) this.use(await Ledger.open(last), last, '');
    return !!last;
  },

  /** 최신 원본 위에 고치고, 다른 기록이 그대로인지 확인한 다음에만 저장한다 */
  change(job) {
    return this.turn(async () => {
      await this.pull(true);
      const draft = await Ledger.open(this.bytes);
      const {person, record} = job(draft);
      const bytes = await draft.book.bytes(), after = await Ledger.open(bytes);
      draft.verify(this.ledger, after, record);
      const before = this.bytes;
      this.use(after, bytes, await this.file.write(bytes, this.version));
      return {before, after: bytes, person_id: person && after.people.find(p => p.row === person.row)?.id};
    });
  },
  /** 화면에서 보던 기록이 원본에 그대로 있는지 찾는다 */
  find(draft, r) {
    const now = draft.records.find(x => x.id === r.id);
    if (!now || FIELDS.some(k => now[k] !== r[k])) throw new BadInput('원본 엑셀에서 이 기록이 바뀌었습니다. 창을 닫고 다시 확인해 주세요.');
    return now;
  },
  findPerson(draft, id) {
    const p = draft.people.find(p => p.id === id);
    if (!p) throw new BadInput('원본 엑셀에서 이분의 이름이나 소속이 바뀌었습니다. 창을 닫고 다시 확인해 주세요.');
    return p;
  },
  cleanPerson(data) {
    const p = {};
    for (const k of ['name', 'org', 'grp', 'memo']) p[k] = String(data[k] ?? '').trim();
    if (!p.name) throw new BadInput('이름을 입력해 주세요.');
    return p;
  },

  /** 기록을 새로 적거나(old 없음) 고친다. 그 사람의 id를 돌려준다 */
  async saveRecord(data, old) {
    const r = {dir: data.dir, date: data.date || null, amount: data.amount, wreath: data.wreath ? 1 : 0, attend: data.attend};
    for (const k of ['kind', 'detail', 'wreath_note', 'method', 'memo']) r[k] = String(data[k] ?? '').trim();
    if (!r.kind) throw new BadInput('어떤 행사인지 골라 주세요.');
    if (!Number.isSafeInteger(r.amount) || r.amount < 0) throw new BadInput('금액이 올바르지 않습니다.');
    if (!r.wreath) r.wreath_note = '';
    if (r.dir === 'in' && r.method === '봉투') r.attend ||= '참석';
    if (r.dir === 'out' && (!old || old.attend)) r.attend ||= '불참';
    if (!r.amount && !r.wreath && r.attend !== '참석') throw new BadInput('금액이나 화환 중 하나는 입력해 주세요.');
    const done = await this.change(draft => {
      let person = data.person_id ? this.findPerson(draft, data.person_id) : draft.putPerson(this.cleanPerson(data.person));
      if (!person.row) person = draft.putPerson(this.cleanPerson(person), person);  // '추가 기록' 시트에만 있던 분
      return {person, record: draft.putRecord(person, r, old && this.find(draft, old))};
    });
    return done.person_id;
  },
  setAttend(r, attend) {
    return this.change(draft => {
      const now = this.find(draft, r), person = this.findPerson(draft, now.person_id);
      return {person, record: draft.putRecord(person, {...now, attend}, now)};
    });
  },
  deleteRecord(r) {
    return this.change(draft => {
      const now = this.find(draft, r);
      draft.clear(now);
      return {record: {gone: now.at}};
    });
  },
  /** 방금 지운 것을 되돌린다. 그 뒤로 원본이 바뀌지 않았을 때만 지우기 전 파일로 돌린다 */
  undo({before, after}) {
    return this.turn(async () => {
      await this.pull(true);
      if (this.bytes.length !== after.length || this.bytes.some((b, i) => b !== after[i])) throw new BadInput('그 사이 원본 엑셀이 바뀌어 되돌릴 수 없습니다. 다시 적어 주세요.');
      this.use(await Ledger.open(before), before, await this.file.write(before, this.version));
    });
  },
  async savePerson(id, data) {
    const p = this.cleanPerson(data);
    return (await this.change(draft => ({person: draft.putPerson(p, this.findPerson(draft, id))}))).person_id;
  },
  async deletePerson(p) {
    if (this.records.some(r => r.person_id === p.id)) throw new BadInput('기록이 남아 있는 사람은 지울 수 없습니다.');
    await this.change(draft => (draft.dropPerson(this.findPerson(draft, p.id)), {}));
  },
  csv() {
    const names = new Map(this.people.map(p => [p.id, p]));
    const rows = [['구분', '날짜', '이름', '소속', '분류', '행사', '상세', '금액(원)', '화환', '화환 내용', '참석', '방법', '메모']];
    for (const r of [...this.records].reverse()) {
      const p = names.get(r.person_id);
      rows.push([r.dir === 'in' ? '받음' : '보냄', r.date, p.name, p.org, p.grp, r.kind, r.detail, r.amount, r.wreath ? '화환' : '', r.wreath_note, r.attend || '확인 필요', r.method, r.memo]);
    }
    const cell = v => /[",\r\n]/.test(v = String(v ?? '')) ? `"${v.replace(/"/g, '""')}"` : v;
    return '\ufeff' + rows.map(row => row.map(cell).join(',')).join('\r\n');  // 앞의 표시는 엑셀 한글 깨짐 방지
  },
};
