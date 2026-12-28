"""publications.json から、publications.html と e-publications.html の <main> の中を作る。

使い方：python3 publications.py

業績を足すときは、publications.json の当てはまる種類の先頭（新しいものが上）に 1 件書き、
このファイルを実行する。HTML の <main> の中は毎回作り直すので、直接は直さない。
"""
import html
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent

# 強調する名前
ME = {'塩田 拓海', 'Takumi Shiota'}

NOTE = {
    'ja': '（&#10059;二重下線が発表者）',
    'en': '&nbsp;&nbsp;（&#10059; Presenter: double underline）',
}

# 種類：JSON のキー、日本語の見出し、英語の見出し、発表者の注を付けるか、著者の最後のつなぎ方、日付のクラス
SECTIONS = [
    ('journal', '国際論文誌（査読付き）', 'Refereed International Journal Papers', False, ' and ', 'jdate'),
    ('conference_refereed', '国際会議（査読付き）', 'Refereed Conference Proceedings', True, ' and ', 'cdate'),
    ('conference_screened', '国際会議（スクリーニング）', 'Screened Conference Proceedings', True, ' and ', 'cdate'),
    ('preprint', 'Preprint', 'Preprint', False, ' and ', 'jdate'),
    ('domestic', '国内研究会等（査読なし）', 'Domestic Workshops (No peer review)', True, ', ', 'cdate'),
    ('article', '寄稿', 'Magazine &amp; Newsletter Contributions', False, ', ', 'jdate'),
    ('award', '受賞', 'Awards', False, ', and ', 'date'),
]

# 英語のページでの、リンクの名前
LABEL_EN = {
    '予稿': 'Paper',
    '講演論文': 'Paper',
    '研究報告': 'Technical Report',
    'スライド': 'Slide',
    'スライド (pptx)': 'Slide (pptx)',
    'スライド (pdf)': 'Slide (pdf)',
    'スライド(pptx)': 'Slide(pptx)',
    'スライド(pdf)': 'Slide(pdf)',
    '付録': 'Appendix',
}

# まだ置いていないファイルのリンク先（取り消し線を付ける）
COMING_SOON = 'contents/coming-soon.txt'


def pick(value, lang):
    """{"ja": ..., "en": ...} なら、その言語のほうを返す。"""
    return value[lang] if isinstance(value, dict) else value


def esc(text):
    return html.escape(text, quote=False)


def span(cls, inner):
    return f'        <span class="{cls}">{inner}</span>\n'


def people(names, presenter, last):
    """著者の並び。自分の名前を強調し、発表者に二重下線を付ける。"""
    if presenter and presenter not in names:
        sys.exit(f'発表者が著者の中にいません：{presenter} / {names}')
    out = []
    for name in names:
        s = esc(name)
        if name == presenter:
            s = f'<span class="dul">{s}</span>'
        if name in ME:
            s = f'<span class="emph">{s}</span>'
        out.append(s)
    return out[0] if len(out) == 1 else ', '.join(out[:-1]) + last + out[-1]


def icon(url):
    if url == COMING_SOON:
        return 'pdf'
    ext = url.rsplit('.', 1)[-1]
    return ext if not url.startswith('http') and ext in ('pdf', 'pptx', 'txt') else 'link'


def links(items, lang):
    out = []
    for label, url in items.items():
        if not url.startswith('http') and not (ROOT / url.split('#')[0]).exists():
            sys.exit(f'リンク先のファイルがありません：{url}')
        text = esc(LABEL_EN.get(label, label) if lang == 'en' else label)
        if url == COMING_SOON:
            text = f'<del>{text}</del>'
        out.append(
            '          <span class="wrapper">\n'
            f'            <img src="img/{icon(url)}.svg" class="icon" alt="link icon">\n'
            f'            <a href="{html.escape(url)}" target="_blank" class="text">\n'
            f'              {text}\n'
            '            </a>\n'
            '          </span>')
    return '        <span class="links">\n' + ',\n'.join(out) + '\n        </span>\n'


def entry(item, lang, last, date_class):
    s = ''
    if 'recipients' in item:
        s += span('recipient', people(pick(item['recipients'], lang), None, last))
    else:
        s += span('author', people(pick(item['authors'], lang), item.get('presenter'), last))
    for key in ('title', 'org', 'name', 'journal', 'conference', 'booktitle', 'vol', 'no', 'pages', 'date', 'place'):
        if key not in item:
            continue
        text = pick(item[key], lang)
        cls = {'date': date_class, 'pages': 'page' if text.isdigit() else 'pages'}.get(key, key)
        s += span(cls, esc(text))
    if 'links' in item:
        s += links(item['links'], lang)
    if 'award' in item:
        s += span('award', esc(pick(item['award'], lang)))
    return '      <li>\n' + s + '      </li>\n'


def main_part(data, lang):
    parts = []
    for key, ja, en, note, last, date_class in SECTIONS:
        head = ja if lang == 'ja' else en
        if note:
            head += f'\n      <span class="note">{NOTE[lang]}</span>\n    '
        cls = 'award-list' if key == 'award' else 'paper-list'
        body = ''.join(entry(item, lang, last, date_class) for item in data[key])
        parts.append(f'    <h2>{head}</h2>\n    <ol class="{cls}" reversed>\n{body}    </ol>\n')
    return '  <main>\n' + '\n'.join(parts) + '  </main>'


def main():
    data = json.loads((ROOT / 'publications.json').read_text(encoding='utf-8'))
    unknown = set(data) - {s[0] for s in SECTIONS}
    if unknown:
        sys.exit(f'知らない種類があります：{unknown}')
    pages = {}
    for name, lang in (('publications.html', 'ja'), ('e-publications.html', 'en')):
        old = (ROOT / name).read_text(encoding='utf-8')
        new, n = re.subn(r'(?ms)^  <main>$.*^  </main>$', lambda _: main_part(data, lang), old)
        if n != 1:
            sys.exit(f'{name} に <main> が見つかりません')
        pages[name] = new
    for name, text in pages.items():
        (ROOT / name).write_text(text, encoding='utf-8')
    print('、'.join(f'{s[1]} {len(data[s[0]])} 件' for s in SECTIONS))


if __name__ == '__main__':
    main()
