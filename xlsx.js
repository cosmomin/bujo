'use strict';
/* 엑셀 파일(.xlsx)을 브라우저에서 열어 칸을 읽고, 바뀌는 칸만 고쳐 다시 묶는다.

   xlsx는 XML 파일 여러 개를 압축한 것이다. 손대지 않은 시트와 줄은 원래 글자 그대로 두므로
   서식, 수식, 필터, 열 너비가 그대로 남는다. */

class BadInput extends Error {}

const colNum = name => [...name].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
const colName = n => n ? colName(Math.floor((n - 1) / 26)) + String.fromCharCode(65 + (n - 1) % 26) : '';
const attr = (tag, name) => tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1];
const plain = xml => xml.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) =>
  hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(+dec) : {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'"}[name] ?? all);
const xmlText = s => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
// 한자 읽기(rPh)는 빼고 글자만 모은다
const textOf = xml => plain([...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => m[1]).join(''));

// ---------- 압축 풀고 묶기 ----------
const through = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
const CRC = Uint32Array.from({length: 256}, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc32 = bytes => { let c = -1; for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };

function unzip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length), files = new Map();
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new BadInput('원본 엑셀을 열 수 없습니다. 파일이 온전한지 확인해 주세요.');
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n; n--) {
    const u16 = o => view.getUint16(at + o, true), u32 = o => view.getUint32(at + o, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + u16(28)));
    const local = u32(42), start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    files.set(name, {method: u16(10), stamp: u32(12), crc: u32(16), size: u32(24), packed: bytes.subarray(start, start + u32(20))});
    at += 46 + u16(28) + u16(30) + u16(32);
  }
  return files;
}

function zip(files) {
  const parts = [], index = [];
  let at = 0;
  for (const [name, f] of files) {
    const label = new TextEncoder().encode(name);
    const common = new Uint8Array(26), v = new DataView(common.buffer);
    v.setUint16(0, 20, true); v.setUint16(2, 0x800, true); v.setUint16(4, f.method, true); v.setUint32(6, f.stamp, true);
    v.setUint32(10, f.crc, true); v.setUint32(14, f.packed.length, true); v.setUint32(18, f.size, true); v.setUint16(22, label.length, true);
    const tail = new Uint8Array(14);
    new DataView(tail.buffer).setUint32(10, at, true);
    parts.push(Uint8Array.of(0x50, 0x4b, 3, 4), common, label, f.packed);
    index.push(Uint8Array.of(0x50, 0x4b, 1, 2, 20, 0), common, tail, label);
    at += 30 + label.length + f.packed.length;
  }
  const size = index.reduce((n, p) => n + p.length, 0), end = new Uint8Array(22), v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.size, true); v.setUint16(10, files.size, true); v.setUint32(12, size, true); v.setUint32(16, at, true);
  const all = [...parts, ...index, end], out = new Uint8Array(at + size + 22);
  let o = 0;
  for (const p of all) { out.set(p, o); o += p.length; }
  return out;
}

// ---------- 시트 ----------
class Sheet {
  constructor(book, name, path, xml) {
    Object.assign(this, {book, name, path, touched: new Set()});
    xml = xml.replace(/<sheetData\s*\/>/, '<sheetData></sheetData>');
    const from = xml.indexOf('<sheetData>') + 11, to = xml.indexOf('</sheetData>');
    if (from < 11 || to < 0) throw new BadInput(`원본 엑셀의 '${name}' 시트를 읽을 수 없습니다.`);
    this.head = xml.slice(0, from);
    this.tail = xml.slice(to);
    this.rows = new Map();
    let r = 0;
    for (const m of xml.slice(from, to).matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      r = +attr(m[1], 'r') || r + 1;
      this.rows.set(r, {xml: m[0], attrs: m[1], inner: m[2] || ''});
    }
  }
  cells(r) {
    const row = this.rows.get(r);
    if (!row) return new Map();
    if (!row.cells) {
      row.cells = new Map();
      let c = 0;
      for (const m of row.inner.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        c = attr(m[1], 'r') ? colNum(attr(m[1], 'r').replace(/\d+/, '')) : c + 1;
        row.cells.set(c, {xml: m[0], attrs: m[1], inner: m[2] || ''});
      }
    }
    return row.cells;
  }
  /** 빈칸은 null, 날짜 칸은 Date, 나머지는 숫자나 글자 */
  value(r, c) {
    const cell = this.cells(r).get(c);
    if (!cell?.inner) return null;
    const type = attr(cell.attrs, 't');
    if (type === 'inlineStr') return textOf(cell.inner) || null;
    const v = cell.inner.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/)?.[1];
    if (v == null || type === 'e') return null;
    if (type === 's') return this.book.strings[+v] || null;
    if (type === 'str') return plain(v) || null;
    if (type === 'b') return v === '1' ? 'TRUE' : 'FALSE';
    return this.book.isDate(attr(cell.attrs, 's')) ? new Date(Math.round((+v - 25569) * 864e5)) : +v;
  }
  style(r, c) {
    const own = this.cells(r).get(c);
    if (own) return attr(own.attrs, 's') || '0';
    const col = [...this.head.matchAll(/<col\b([^>]*)\/>/g)].find(m => +attr(m[1], 'min') <= c && c <= +attr(m[1], 'max'));
    return col && attr(col[1], 'style') || '0';
  }
  lastRow() {
    return Math.max(1, ...[...this.rows.keys()].filter(r => [...this.cells(r).keys()].some(c => this.value(r, c) !== null)));
  }
  /** 칸 하나를 고친다. value: null(비움), 숫자, 글자, {date: 'YYYY-MM-DD'} */
  set(r, c, value, style = this.style(r, c)) {
    if (value === '') value = null;
    let type = '', inner = '';
    if (typeof value === 'number') inner = `<v>${value}</v>`;
    else if (value?.date) {
      style = this.book.dateStyle(style);
      inner = `<v>${Date.parse(value.date) / 864e5 + 25569}</v>`;
    } else if (value !== null) {
      type = ' t="inlineStr"';
      inner = `<is><t xml:space="preserve">${xmlText(value)}</t></is>`;
    }
    const attrs = ` r="${colName(c)}${r}" s="${style}"${type}`;
    this.put(r, c, {attrs, inner, xml: inner ? `<c${attrs}>${inner}</c>` : `<c${attrs}/>`});
  }
  put(r, c, cell) {
    if (!this.rows.has(r)) this.rows.set(r, {attrs: ` r="${r}"`, inner: ''});
    const cells = this.cells(r), old = cells.get(c);
    if (old?.inner.includes('<f')) this.book.dropCalcChain();
    cells.set(c, cell);
    this.rows.get(r).xml = null;
    this.touched.add(r);
  }
  toString() {
    const byKey = (a, b) => a[0] - b[0];
    return this.head + [...this.rows].sort(byKey).map(([r, row]) => row.xml
      ?? `<row${row.attrs.replace(/\s+spans="[^"]*"/, '')}>${[...this.cells(r)].sort(byKey).map(([, c]) => c.xml).join('')}</row>`).join('') + this.tail;
  }
}

// ---------- 파일 전체 ----------
class Book {
  static async open(bytes) {
    const book = new Book();
    book.files = unzip(bytes);
    book.changed = new Map();
    const text = async path => {
      const f = book.files.get(path);
      if (!f) return '';
      return new TextDecoder().decode(f.method ? await through(f.packed, new DecompressionStream('deflate-raw')) : f.packed);
    };
    [book.workbook, book.rels, book.types, book.styles] = await Promise.all(['xl/workbook.xml', 'xl/_rels/workbook.xml.rels', '[Content_Types].xml', 'xl/styles.xml'].map(text));
    book.strings = [...(await text('xl/sharedStrings.xml')).matchAll(/<si\s*\/>|<si>([\s\S]*?)<\/si>/g)].map(m => textOf(m[1] || ''));
    const paths = new Map([...book.rels.matchAll(/<Relationship\b([^>]*)>/g)].map(m => [attr(m[1], 'Id'), attr(m[1], 'Target')]));
    book.sheets = await Promise.all([...book.workbook.matchAll(/<sheet\b([^>]*)>/g)].map(async ([, tag]) => {
      const target = paths.get(attr(tag, 'r:id')), path = target.startsWith('/') ? target.slice(1) : 'xl/' + target;
      return new Sheet(book, plain(attr(tag, 'name')), path, await text(path));
    }));
    const formats = new Map([...book.styles.matchAll(/<numFmt\b([^>]*)>/g)].map(m => [attr(m[1], 'numFmtId'), plain(attr(m[1], 'formatCode'))]));
    book.xfs = [...(book.styles.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1] || '').matchAll(/<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g)].map(m => m[0]);
    book.dates = book.xfs.map(xf => {
      const id = +attr(xf, 'numFmtId');
      return (id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 58 && id !== 48 && id !== 49)
        || /[ymdh]/i.test((formats.get(String(id)) || '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''));
    });
    return book;
  }
  isDate(style) { return !!this.dates[+style || 0]; }

  /** 테두리·색은 그대로 두고 표시 형식만 날짜인 서식을 찾거나 만든다 */
  dateStyle(style) {
    if (this.isDate(style)) return style;
    const xf = this.xfs[+style || 0].replace(/\snumFmtId="\d+"/, ' numFmtId="14"').replace(/\sapplyNumberFormat="\d"/, '').replace(/^<xf/, '<xf applyNumberFormat="1"');
    const bare = x => x.replace(/\sapplyNumberFormat="\d"/, '');
    let at = this.xfs.findIndex((x, i) => this.dates[i] && bare(x) === bare(xf));
    if (at < 0) {
      at = this.xfs.push(xf) - 1;
      this.dates.push(true);
      this.styles = this.styles.replace(/<cellXfs\b[^>]*>[\s\S]*?<\/cellXfs>/, () => `<cellXfs count="${this.xfs.length}">${this.xfs.join('')}</cellXfs>`);
      this.changed.set('xl/styles.xml', () => this.styles);
    }
    return String(at);
  }
  dropCalcChain() {  // 수식이 있던 칸을 바꾸면 계산 순서 목록이 어긋난다. 지워 두면 엑셀이 다시 만든다
    this.files.delete('xl/calcChain.xml');
    this.rels = this.rels.replace(/<Relationship\b[^>]*calcChain[^>]*>/, '');
    this.types = this.types.replace(/<Override\b[^>]*calcChain[^>]*>/, '');
    this.changed.set('xl/_rels/workbook.xml.rels', () => this.rels).set('[Content_Types].xml', () => this.types);
  }
  /** 합계 수식이 있는 표를 고쳤을 때, 엑셀이 열면서 다시 계산하게 한다 */
  recalculate() {
    if (/fullCalcOnLoad="1"/.test(this.workbook)) return;
    this.workbook = this.workbook.replace(/<calcPr\b/, '<calcPr fullCalcOnLoad="1"');
    this.changed.set('xl/workbook.xml', () => this.workbook);
  }
  addSheet(name, widths) {
    const next = (text, re) => 1 + Math.max(0, ...[...text.matchAll(re)].map(m => +m[1]));
    const file = `sheet${next([...this.files.keys()].join('\n'), /xl\/worksheets\/sheet(\d+)\.xml/g)}.xml`;
    const rid = 'rId' + next(this.rels, /Id="rId(\d+)"/g), id = next(this.workbook, /sheetId="(\d+)"/g);
    const main = 'http://schemas.openxmlformats.org/', kind = `${main}officeDocument/2006/relationships`;
    this.workbook = this.workbook.replace('</sheets>', `<sheet xmlns:r="${kind}" name="${xmlText(name)}" sheetId="${id}" r:id="${rid}"/></sheets>`);
    this.rels = this.rels.replace('</Relationships>', `<Relationship Id="${rid}" Type="${kind}/worksheet" Target="worksheets/${file}"/></Relationships>`);
    this.types = this.types.replace('</Types>', `<Override PartName="/xl/worksheets/${file}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`);
    this.changed.set('xl/workbook.xml', () => this.workbook).set('xl/_rels/workbook.xml.rels', () => this.rels).set('[Content_Types].xml', () => this.types);
    const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
    const sheet = new Sheet(this, name, 'xl/worksheets/' + file, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${main}spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="16.5"/><cols>${cols}</cols><sheetData></sheetData></worksheet>`);
    this.sheets.push(sheet);
    return sheet;
  }
  async bytes() {
    for (const s of this.sheets) if (s.touched.size) this.changed.set(s.path, () => s.toString());
    const files = new Map(this.files);
    for (const [path, make] of this.changed) {
      const raw = new TextEncoder().encode(make());
      files.set(path, {method: 8, stamp: files.get(path)?.stamp ?? 0x210000, crc: crc32(raw), size: raw.length, packed: await through(raw, new CompressionStream('deflate-raw'))});
    }
    return zip(files);
  }
}
