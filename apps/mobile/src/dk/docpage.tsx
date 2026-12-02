/**
 * Страница документа Фина на экране — белый лист A4 (макет команды «Документ», Q-42). Та же разбивка на страницы,
 * что и в PDF (paginate). Все строки — из содержимого блока `document`, ничего не досчитывается.
 * `scale` уменьшает лист целиком (миниатюра в чате).
 */
import { View } from 'react-native';
import type { BlockOf, DocSection } from '@app/shared';
import { Tx } from './kit';

type Doc = BlockOf<'document'>;
const INK = '#0B1512';
const SEC = '#5B6B66';
const TER = '#8A9792';
const LINE = '#E3E9E7';
const TEAL = '#21A19A';

export const PAGE_W = 340;
export const PAGE_H = Math.round(PAGE_W * 1.414);

function Cap({ children, top = 14 }: { children: string; top?: number }) {
  return (
    <Tx size={8} w={500} ls={0.14} c={SEC} style={{ marginTop: top, textTransform: 'uppercase' }}>
      {children}
    </Tx>
  );
}

function Section({ s }: { s: DocSection }) {
  switch (s.type) {
    case 'headline': {
      const [w, f] = s.value.replace(/\s?BYN$/, '').split(',');
      return (
        <View>
          <Cap>{s.title}</Cap>
          <Tx size={28} w={500} ls={-0.04} lh={1.1} c={INK} style={{ marginTop: 2 }}>
            {w}
            {f ? (
              <Tx size={28} w={500} ls={-0.04} c={TER}>
                ,{f}
              </Tx>
            ) : null}
            <Tx size={12} c={SEC}> BYN</Tx>
          </Tx>
          {s.note ? (
            <Tx size={9} c={SEC}>
              {s.note}
            </Tx>
          ) : null}
        </View>
      );
    }
    case 'filters':
      return (
        <Tx size={9} c={SEC} style={{ marginTop: 6 }}>
          Отбор: {s.items.join('; ')}
        </Tx>
      );
    case 'bars':
      return (
        <View>
          <Cap>{s.title}</Cap>
          {s.rows.map((r, i) => (
            <View key={i} style={{ marginTop: 6 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Tx size={10} c={INK} lines={1} style={{ flex: 1 }}>
                  {r.name}
                </Tx>
                <Tx size={10} w={500} c={INK}>
                  {r.value}
                </Tx>
              </View>
              <View style={{ height: 5, borderRadius: 3, backgroundColor: '#EEF2F1', marginTop: 3 }}>
                <View style={{ width: `${r.share / 10}%`, height: 5, borderRadius: 3, backgroundColor: TEAL }} />
              </View>
            </View>
          ))}
        </View>
      );
    case 'table': {
      const flex = s.columns.map((c, i) => (s.align[i] === 'right' ? 1.3 : c === 'Назначение' ? 2.2 : c === 'Дата' || c === '№' ? 0.8 : 1.6));
      return (
        <View>
          <Cap>{s.title}</Cap>
          <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: LINE, paddingVertical: 3, marginTop: 4 }}>
            {s.columns.map((c, i) => (
              <Tx key={i} size={8} c={SEC} style={{ flex: flex[i], textAlign: s.align[i] }}>
                {c}
              </Tx>
            ))}
          </View>
          {[...s.rows, ...(s.total ? [s.total] : [])].map((r, j) => (
            <View key={j} style={{ flexDirection: 'row', borderBottomWidth: j < s.rows.length - 1 ? 1 : 0, borderBottomColor: '#F1F4F3', paddingVertical: 3, gap: 3 }}>
              {r.map((c, i) => (
                <Tx key={i} size={8.5} w={s.total && j === s.rows.length ? 600 : 400} c={INK} lines={2} style={{ flex: flex[i], textAlign: s.align[i] }}>
                  {c}
                </Tx>
              ))}
            </View>
          ))}
        </View>
      );
    }
    case 'chart':
      return (
        <View>
          <Cap>{s.title}</Cap>
          <View style={{ flexDirection: 'row', gap: 12, height: 110, alignItems: 'flex-end', marginTop: 6 }}>
            {s.points.map((p, i) => (
              <View key={i} style={{ flex: 1, height: '100%', justifyContent: 'flex-end', gap: 3 }}>
                <Tx size={8.5} w={500} c={INK} lines={1}>
                  {p.value}
                </Tx>
                <View style={{ height: `${Math.max(2, p.level / 10) * 0.7}%`, backgroundColor: TEAL, borderTopLeftRadius: 3, borderTopRightRadius: 3 }} />
                <Tx size={7.5} c={SEC} lines={2}>
                  {p.label}
                </Tx>
              </View>
            ))}
          </View>
        </View>
      );
    case 'gap':
      return (
        <View style={{ marginTop: 12, padding: 9, borderWidth: 1, borderStyle: 'dashed', borderColor: '#B9C4C0', borderRadius: 8 }}>
          <Tx size={8} w={500} ls={0.14} c={SEC} style={{ textTransform: 'uppercase' }}>
            {s.title} · пробел
          </Tx>
          <Tx size={9} lh={1.35} c={INK} style={{ marginTop: 3 }}>
            {s.text}
          </Tx>
        </View>
      );
    case 'note':
      return (
        <View>
          <Cap>{s.title}</Cap>
          {s.lines.map((l, i) => (
            <Tx key={i} size={8} lh={1.35} c={SEC} style={{ marginTop: 2 }}>
              {l}
            </Tx>
          ))}
        </View>
      );
  }
}

export function DocPage({ doc, sections, index, count, scale = 1 }: { doc: Doc; sections: DocSection[]; index: number; count: number; scale?: number }) {
  return (
    <View style={{ width: PAGE_W * scale, height: PAGE_H * scale, overflow: 'hidden', borderRadius: 10 * scale }}>
      <View
        style={{
          width: PAGE_W,
          height: PAGE_H,
          backgroundColor: '#fff',
          paddingHorizontal: 22,
          paddingTop: 24,
          transform: [{ scale }],
          transformOrigin: 'top left',
        }}
      >
        {index === 0 ? (
          <>
            <Tx size={17} w={600} ls={-0.02} c={INK}>
              {doc.content.title}
            </Tx>
            <Tx size={9} c={SEC} style={{ marginTop: 2 }}>
              {doc.content.client} · {doc.content.period}
            </Tx>
          </>
        ) : (
          <Tx size={8} c={TER}>
            {doc.content.title}
          </Tx>
        )}
        {sections.map((s, i) => (
          <Section key={i} s={s} />
        ))}
        <View style={{ position: 'absolute', left: 22, right: 22, bottom: 14, flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: LINE, paddingTop: 5 }}>
          <Tx size={7.5} c={SEC}>
            Отпечаток {doc.fingerprint} · не заменяет документы банка
          </Tx>
          <Tx size={7.5} c={SEC}>
            {index + 1} / {count}
          </Tx>
        </View>
      </View>
    </View>
  );
}
