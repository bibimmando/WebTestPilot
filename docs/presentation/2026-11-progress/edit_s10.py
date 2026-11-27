"""_수정9 → _수정10: 6장 '대화 종료' 줄만 빼기, 9장 보고서 사진을 10·11장 크기로.
python edit_s10.py <수정9> <출력> <헬퍼 폴더> <개선 보고서 표지 전체 캡처>"""
import sys
from pptx import Presentation
from pptx.util import Pt
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from PIL import Image

SRC, OUT, HELP, COVER = sys.argv[1:5]
sys.path.insert(0, HELP)
import helpers
from helpers import box
helpers.FONT = "Noto Sans KR"
BLUE, NAVY, BODY, MUTED, CARD, BORDER, WHITE, GREEN = "1D63ED", "0B1736", "33415C", "6B7A99", "EAF1FD", "D6E2F7", "FFFFFF", "0E7A3E"
X0, W0 = 64, 832
L, C = PP_ALIGN.LEFT, PP_ALIGN.CENTER

prs = Presentation(SRC)
S = list(prs.slides)


def text(s, x, y, w, h, t, size=14, color=BODY, bold=False, align=L, anchor=MSO_ANCHOR.MIDDLE):
    b = box(s, x, y, w, h, text=t, size=size, color=color, bold=bold, align=align)
    b.text_frame.vertical_anchor = anchor
    return b


def sid(s, i):
    return next(x for x in s.shapes if x.shape_id == i)


# ---------- 6장: '대화 종료' 줄만 빼고 나머지는 수정9 그대로 ----------
s = S[5]
for x in list(s.shapes):
    if x.top >= Pt(160):
        x._element.getparent().remove(x._element)
cols = [(80, 126), (206, 214), (420, 22), (446, 236), (690, 200)]
hy, hh, rh = 170, 32, 84
b = box(s, X0, hy, W0, hh + rh * 3, fill=WHITE, line=BORDER, lw=1, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
b.adjustments[0] = 0.03
box(s, X0 + 1, hy + 1, W0 - 2, hh - 1, fill=CARD)
for (x, w), t in zip(cols, ["항목", "기존", "", "개선", "결과"]):
    text(s, x, hy, w, hh, t, size=13, color=NAVY, bold=True)
rows = [("계획 거부", "거부되면 계획 전체를 다시 작성", "거부된 시나리오만 고쳐 재제출", "재작성 11개 · 보관 27개", "오류 난 시나리오만 다시 씀"),
        ("공통 앞부분", "대화마다 약 1.2만 토큰 새로 씀", "캐시로 다음 대화가 재사용", "탐색 비용 −8%", "캐시+중복 생략, 같은 조건 비교"),
        ("이미 본 화면", "같은 메뉴·푸터를 매번 다시 보냄", "이미 본 영역은 '앞과 같음' 한 줄로", "화면 글자 −31%", "AI에게 보내는 화면 정보")]
for r, (item, old, new, res, sub) in enumerate(rows):
    y = hy + hh + r * rh
    if r:
        box(s, X0 + 1, y, W0 - 2, 1, fill=BORDER)
    text(s, cols[0][0], y, cols[0][1], rh, item, size=15, color=NAVY, bold=True)
    text(s, cols[1][0], y, cols[1][1], rh, old, size=13.5, color=BODY)
    text(s, cols[2][0], y, cols[2][1], rh, "→", size=15, color=BLUE, bold=True, align=C)
    text(s, cols[3][0], y, cols[3][1], rh, new, size=14.5, color=BLUE, bold=True)
    text(s, cols[4][0], y + rh / 2 - 24, cols[4][1], 26, res, size=15, color=GREEN, bold=True)
    text(s, cols[4][0], y + rh / 2 + 2, cols[4][1], 20, sub, size=11, color=MUTED)
text(s, X0, hy + hh + rh * 3 + 10, W0, 22, "행동 횟수 차등 상한(단순 10 · 보통 25 · 복잡 30번)은 4장 참고", size=12, color=MUTED)
# 노트: 대화 종료 설명을 한 줄로
for p in s.notes_slide.notes_text_frame.paragraphs:
    for r in p.runs:
        t = r.text
        a = t.find("대화 종료: 한 페이지 종류를 맡은")
        if a >= 0:
            b_ = t.find("공통 앞부분:", a)
            r.text = t[:a] + "대화가 중간에 끊겨도 통과한 시나리오는 버리지 않음(보통은 AI가 직접 계획을 완성). " + t[b_:]
assert "대화가 중간에 끊겨도" in s.notes_slide.notes_text_frame.text

# ---------- 9장: 사진을 10·11장과 같은 틀(높이 288)로 키우기 ----------
s = S[8]
card_l, card_r, pic_l, pic_r, arrow, hl, chip = (sid(s, i) for i in (10, 12, 11, 13, 14, 15, 16))
cy, ch, cw = 204, 288, 400
for c, x in ((card_l, X0), (card_r, X0 + W0 - cw)):
    c.left, c.top, c.width, c.height = Pt(x), Pt(cy), Pt(cw), Pt(ch)
sid(s, 9).left = Pt(X0 + W0 - cw)
arrow.left, arrow.top, arrow.width, arrow.height = Pt(X0 + cw + 4), Pt(cy + ch / 2 - 15), Pt(24), Pt(30)
# 왼쪽: 그림 비율 그대로 칸 폭에 맞춰 세로 가운데
iw, ih = pic_l.image.size
w = cw - 20
h = min(ch - 20, w * ih / iw)
w = h * iw / ih
pic_l.left, pic_l.top, pic_l.width, pic_l.height = Pt(X0 + (cw - w) / 2), Pt(cy + (ch - h) / 2), Pt(w), Pt(h)
# 오른쪽: 같은 보고서 첫 쪽을 위에서부터 더 길게 캡처한 그림으로 바꿔 칸을 채운다
crop = COVER.replace(".png", "-top.png")
Image.open(COVER).crop((0, 0, 1536, 1080)).save(crop)
pic_r._element.getparent().remove(pic_r._element)
w = cw - 20
k = w / 1536
h = 1080 * k
rx, ry = X0 + W0 - cw + 10, cy + (ch - h) / 2
s.shapes.add_picture(crop, Pt(rx), Pt(ry), Pt(w), Pt(h))
# 강조 상자(2 버그 개수)와 설명 칩을 새 그림 위로 다시 올린다
for e in (hl, chip):
    s.shapes._spTree.remove(e._element); s.shapes._spTree.append(e._element)
hl.left, hl.top, hl.width, hl.height = Pt(rx - 3), Pt(ry + 555 * k), Pt(w + 6), Pt(350 * k)
chip.left, chip.top = Pt(rx + w - chip.width / 12700 - 4), Pt(ry + 905 * k + 4)

prs.save(OUT)
print("saved", OUT, len(prs.slides))
