"""_수정6 → _수정7: 계획 거부 수치(재작성 11·보관 27), 10·11장 순서, 17장 세 항목.
python edit_s7.py <수정6> <출력> <헬퍼 폴더>"""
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
BLUE, NAVY, BODY, MUTED, CARD, BORDER, WHITE = "1D63ED", "0B1736", "33415C", "6B7A99", "EAF1FD", "D6E2F7", "FFFFFF"
X0, W0 = 64, 832

prs = Presentation(SRC)
S = list(prs.slides)


def text(s, x, y, w, h, t, size=14, color=BODY, bold=False, anchor=MSO_ANCHOR.MIDDLE):
    b = box(s, x, y, w, h, text=t, size=size, color=color, bold=bold, align=PP_ALIGN.LEFT)
    b.text_frame.vertical_anchor = anchor
    return b


def renote(s, a, b):
    hit = False
    for p in s.notes_slide.notes_text_frame.paragraphs:
        for r in p.runs:
            if a in r.text:
                r.text = r.text.replace(a, b); hit = True
    assert hit, a


# ---------- 계획 거부 수치 ----------
sh = next(x for x in S[5].shapes if x.shape_id == 19)
assert sh.text_frame.text == "재작성 3개 · 보관 27개"
sh.text_frame.paragraphs[0].runs[0].text = "재작성 11개 · 보관 27개"
renote(S[5], "오류 난 시나리오만 다시 쓴 것(재작성) 3개, 받아 둔 것(보관) 27개",
       "거부된 대화 8개에서 처음 제출한 시나리오 38개 중 오류 난 시나리오만 다시 쓴 것(재작성) 11개, 받아 둔 것(보관) 27개, 보관분을 다시 보낸 경우 0")
renote(S[4], "거부 뒤 보관 27개·다시 보낸 시나리오 3개",
       "거부된 대화 8개에서 처음 제출한 시나리오 38개 중 보관 27개·재작성 11개(보관분을 다시 보낸 경우 0)")

# ---------- 17장: 세 항목 ----------
s = S[16]
for x in list(s.shapes):
    if x.top >= Pt(160):
        x._element.getparent().remove(x._element)
cards = [("1", "테스트 페이지 생성", "프로그램 개발은 거의 완료",
          ["여러 종류의 테스트 페이지로 검증", "비용이 적게 들도록 간단하게", "페이지마다 기능명세서도 작성"]),
         ("2", "상용 사이트 시험", "문제가 없는 상용 사이트 대상",
          ["쓰기·제출이 필요한 입력 검증은 제외", "읽기 전용으로 실제 서비스 시험"]),
         ("3", "보고서 가독성 개선", "사용자가 읽기 편하게 추가 개편",
          ["정리가 덜 된 후반부를 중점 개편", "테스트 스크립트를 담아 재사용"])]
cw, gap = 266, 17
for i, (n, ttl, lead, items) in enumerate(cards):
    x = X0 + i * (cw + gap)
    b = box(s, x, 172, cw, 246, fill=CARD if i == 2 else WHITE, line=None if i == 2 else BORDER, lw=1,
            shape=MSO_SHAPE.ROUNDED_RECTANGLE)
    b.adjustments[0] = 0.06
    box(s, x + 18, 190, 26, 26, fill=BLUE, text=n, size=12, color=WHITE, shape=MSO_SHAPE.OVAL)
    text(s, x + 52, 188, cw - 60, 30, ttl, size=17, color=NAVY, bold=True)
    text(s, x + 18, 228, cw - 30, 26, lead, size=13.5, color=BLUE, bold=True)
    y = 266
    for it in items:
        text(s, x + 18, y, cw - 30, 44, "· " + it, size=13, color=BODY, anchor=MSO_ANCHOR.TOP)
        y += 46
b = box(s, X0, 432, W0, 42, fill=WHITE, line=BORDER, lw=1, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
b.adjustments[0] = 0.25
box(s, X0 + 18, 444, 18, 18, fill=BLUE, text="i", size=10, color=WHITE, shape=MSO_SHAPE.OVAL)
text(s, X0 + 48, 432, W0 - 64, 42, "최종 계획: 비용·시간·탐지 결과를 함께 비교하고, 개선된 보고서로 제시", size=13, color=NAVY, bold=True)
notes(s, "① 테스트 페이지: 프로그램 개발은 거의 끝났고, 앞으로 여러 테스트 페이지를 비용이 적게 들도록 간단하게 만든다. "
         "② 상용 사이트: 문제가 없는 상용 사이트라도 쓰기·제출이 필요한 입력 검증만 빼면(읽기 전용) 검사해도 문제가 없으므로 시험해 볼 계획. "
         "③ 보고서: 결론 먼저·증거 바로 확인은 지금 보고서에 이미 있다. 정리가 덜 된 후반부(부록 등)를 중점 개편하고, "
         "실행한 테스트 스크립트를 보고서에 보여 주어 다음 실행에 다시 쓸 수 있게 한다(재사용은 프로젝트의 장점이지만 보고서에서는 아직 제대로 구현되지 않음).")

# ---------- 10·11장 순서 바꾸기: 9장 안내(화면 점검 결함 따로) 다음에 그 설명 ----------
sld = prs.slides._sldIdLst
ids = list(sld)
assert any(x.has_text_frame and x.text_frame.text == "버그와 화면 점검 결함 나누기" for x in S[10].shapes)
sld.remove(ids[10])
sld.insert(9, ids[10])

prs.save(OUT)
print("saved", OUT, len(prs.slides))
