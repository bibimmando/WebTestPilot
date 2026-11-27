"""_수정8 → _수정9: 발표문 피드백(4·6·9·17장).
python edit_s9.py <수정8> <출력> <헬퍼 폴더>"""
import sys
from pptx import Presentation
from pptx.util import Pt
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN

SRC, OUT, HELP = sys.argv[1:4]
sys.path.insert(0, HELP)
import helpers
from helpers import box, notes
helpers.FONT = "Noto Sans KR"
BLUE, NAVY, BODY, MUTED, CARD, BORDER, WHITE, GREEN = "1D63ED", "0B1736", "33415C", "6B7A99", "EAF1FD", "D6E2F7", "FFFFFF", "0E7A3E"
X0, W0 = 64, 832
L, C = PP_ALIGN.LEFT, PP_ALIGN.CENTER

prs = Presentation(SRC)
S = list(prs.slides)


def sid(s, i):
    return next(x for x in s.shapes if x.shape_id == i)


def settext(s, i, t, expect, size=None):
    sh = sid(s, i)
    assert sh.text_frame.text == expect, (i, sh.text_frame.text)
    p = sh.text_frame.paragraphs[0]
    p.runs[0].text = t
    if size:
        p.runs[0].font.size = Pt(size)
    for r in p.runs[1:]:
        r._r.getparent().remove(r._r)
    return sh


def text(s, x, y, w, h, t, size=14, color=BODY, bold=False, align=L, anchor=MSO_ANCHOR.MIDDLE):
    b = box(s, x, y, w, h, text=t, size=size, color=color, bold=bold, align=align)
    b.text_frame.vertical_anchor = anchor
    return b


def renote(s, a, b):
    hit = False
    for p in s.notes_slide.notes_text_frame.paragraphs:
        for r in p.runs:
            if a in r.text:
                r.text = r.text.replace(a, b); hit = True
    assert hit, a


# ---------- 4장: '탐색 깊이' → 조작 횟수, '남은 5번' 풀어 쓰기 ----------
s = S[3]
settext(s, 14, "행동 횟수 상한 = 한 페이지 종류를 조작하는 횟수", "행동 횟수 상한이 곧 탐색 깊이")
settext(s, 11, "20번째에 '종료 5번 전' 안내", "'남은 5번' 안내 직후에 제출")
sh = settext(s, 12, "→ 안내 직후 제출 (거의 끝까지 조작)\n집터 15/21 · Maison 10/11 대화", "집터 15/21 · Maison 10/11 대화", size=13)
sh.height = Pt(52)
sh.text_frame.word_wrap = True
renote(s, "근거: HANDOFF (65)", "'행동 횟수 상한'은 페이지 깊이(depth)가 아니라 AI가 한 페이지 종류를 얼마나 오래 조작하는가다. "
       "예전 고정 상한 25번에서는 상한까지 5번 남았을 때(20번째쯤) '종료 5번 전'이라고 알려 줬고, AI는 그 안내를 받은 직후, 즉 거의 끝까지 조작한 뒤 계획을 제출했다"
       "(첫 제출이 21번째인 대화: 집터 15/21, Maison 10/11). 근거: HANDOFF (65)")

# ---------- 6장: 대화 종료 줄 풀어 쓰기, 행동 횟수 상한 줄은 4장으로 ----------
s = S[5]
for x in list(s.shapes):
    if x.top >= Pt(160):
        x._element.getparent().remove(x._element)
cols = [(80, 126), (206, 214), (420, 22), (446, 236), (690, 200)]
hy, hh, rh = 170, 32, 74
b = box(s, X0, hy, W0, hh + rh * 4, fill=WHITE, line=BORDER, lw=1, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
b.adjustments[0] = 0.03
box(s, X0 + 1, hy + 1, W0 - 2, hh - 1, fill=CARD)
for (x, w), t in zip(cols, ["항목", "기존", "", "개선", "결과"]):
    text(s, x, hy, w, hh, t, size=13, color=NAVY, bold=True)
rows = [("계획 거부", "거부되면 계획 전체를 다시 작성", "거부된 시나리오만 고쳐 재제출", "재작성 11개 · 보관 27개", "오류 난 시나리오만 다시 씀"),
        ("대화 종료", "행동 횟수를 다 쓰면 제출 전에 대화가 끝나 그 페이지 종류 계획이 사라짐",
         "통과한 시나리오를 그때그때 보관\n→ 대화가 끝나도 남음", "대화 5개 계획 살림", "저장 실행 50개 기준"),
        ("공통 앞부분", "대화마다 약 1.2만 토큰 새로 씀", "캐시로 다음 대화가 재사용", "탐색 비용 −8%", "캐시+중복 생략, 같은 조건 비교"),
        ("이미 본 화면", "같은 메뉴·푸터를 매번 다시 보냄", "이미 본 영역은 '앞과 같음' 한 줄로", "화면 글자 −31%", "AI에게 보내는 화면 정보")]
for r, (item, old, new, res, sub) in enumerate(rows):
    y = hy + hh + r * rh
    if r:
        box(s, X0 + 1, y, W0 - 2, 1, fill=BORDER)
    text(s, cols[0][0], y, cols[0][1], rh, item, size=15, color=NAVY, bold=True)
    text(s, cols[1][0], y, cols[1][1], rh, old, size=13 if len(old) > 20 else 13.5, color=BODY)
    text(s, cols[2][0], y, cols[2][1], rh, "→", size=15, color=BLUE, bold=True, align=C)
    text(s, cols[3][0], y, cols[3][1], rh, new, size=14 if len(new) > 20 else 14.5, color=BLUE, bold=True)
    text(s, cols[4][0], y + 14, cols[4][1], 26, res, size=15, color=GREEN, bold=True)
    text(s, cols[4][0], y + 40, cols[4][1], 20, sub, size=11, color=MUTED)
text(s, X0, hy + hh + rh * 4 + 10, W0, 22, "행동 횟수 차등 상한(단순 10 · 보통 25 · 복잡 30번)은 4장 참고", size=12, color=MUTED)
renote(s, "대화 종료: held.partial·held.make,",
       "대화 종료: 한 페이지 종류를 맡은 AI 대화가 행동 횟수를 다 쓰면 계획을 제출하기 전에 대화가 끝나, 예전에는 그 페이지 종류의 계획이 전부 사라졌다. "
       "지금은 검사를 통과한 시나리오를 그때그때 보관해 두므로 대화가 끝나도 남는다(held.partial·held.make).")

# ---------- 9장: 아래 안내 줄 삭제 ----------
s = S[8]
assert sid(s, 19).text_frame.text.startswith("버그 수는 시나리오 검사 발견만 센다")
for i in (17, 18, 19, 20):
    e = sid(s, i)._element
    e.getparent().remove(e)

# ---------- 17장: 보고서 개편 항목 분명히 ----------
s = S[16]
settext(s, 24, "· 판단 보류·판정 못 한 항목 등 후반부를 중점 개편", "· 정리가 덜 된 후반부를 중점 개편")
settext(s, 25, "· 실행한 테스트 스크립트 경로를 보고서에 남겨 그대로 다시 실행", "· 테스트 스크립트를 담아 재사용")
renote(s, "실행한 테스트 스크립트를 보고서에 보여 주어 다음 실행에 다시 쓸 수 있게 한다",
       "실행한 테스트 스크립트의 경로를 보고서에 남겨, 사용자가 나중에 그대로 다시 돌릴 수 있게 한다")

prs.save(OUT)
print("saved", OUT, len(prs.slides))
