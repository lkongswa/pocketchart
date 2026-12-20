/** Just enough XML for a clearinghouse's answers: elements, attributes and text. Null when it isn't well formed. */
export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, code: string) => {
    if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? all;
    const n = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
  });
}

export function parseXml(source: string): XmlNode | null {
  const xml = source.replace(/^\uFEFF/, '').replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>/gi, '').trim();
  const top: XmlNode = { name: '', attrs: {}, children: [], text: '' };
  const open = [top];
  let at = 0;
  while (at < xml.length) {
    const here = open[open.length - 1];
    if (xml.startsWith('<![CDATA[', at)) {
      const end = xml.indexOf(']]>', at);
      if (end < 0) return null;
      here.text += xml.slice(at + 9, end);
      at = end + 3;
    } else if (xml[at] === '<') {
      const tag = /^<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/.exec(xml.slice(at, at + 100_000));
      if (!tag) return null;
      at += tag[0].length;
      if (tag[1]) {
        if (open.length < 2 || here.name !== tag[2]) return null;
        open.pop();
        continue;
      }
      const node: XmlNode = { name: tag[2], attrs: {}, children: [], text: '' };
      for (const a of tag[3].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.attrs[a[1]] = decode(a[2] ?? a[3] ?? '');
      here.children.push(node);
      if (!tag[4]) open.push(node);
    } else {
      const next = xml.indexOf('<', at);
      const end = next < 0 ? xml.length : next;
      here.text += decode(xml.slice(at, end)).trim();
      at = end;
    }
  }
  return open.length === 1 && top.children.length === 1 && !top.text ? top.children[0] : null;
}
