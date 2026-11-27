"""_수정3의 16장(수정2의 18장)을 '스킬 파일 생성 및 적용'으로 바꾼다.
python edit_s3_skill.py <수정3> <출력> <헬퍼 폴더>"""
import sys
from pptx import Presentation
from pptx.util import Pt
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN

SRC, OUT, HELP = sys.argv[1:4]
sys.path.insert(0, HELP)
import helpers
from helpers import box, notes, qn
helpers.FONT = "Noto Sans KR"

BLUE, NAVY, BODY, MUTED = "1D63ED", "0B1736", "33415C", "6B7A99"
CARD, BORDER, WHITE, GREEN, CODEBG = "EAF1FD", "D6E2F7", "FFFFFF", "0E7A3E", "F3F6FB"
L, C = PP_ALIGN.LEFT, PP_ALIGN.CENTER
X0, W0 = 64, 832

prs = Presentation(SRC)
s = list(prs.slides)[15]
assert any(sh.has_text_frame and sh.text_frame.text == "탐색 개선의 다음 단계" for sh in s.shapes)


def rbox(x, y, w, h, fill=WHITE, line=BORDER, lw=1, adj=0.06, **kw):
    b = box(s, x, y, w, h, fill=fill, line=line, lw=lw, shape=MSO_SHAPE.ROUNDED_RECTANGLE, **kw)
    b.adjustments[0] = adj
    return b


def text(x, y, w, h, t, size=13, color=BODY, bold=False, align=L, anchor=MSO_ANCHOR.MIDDLE):
    b = box(s, x, y, w, h, text=t, size=size, color=color, bold=bold, align=align)
    b.text_frame.vertical_anchor = anchor
    return b


def circle(x, y, d, label):
    return box(s, x, y, d, d, fill=BLUE, text=label, size=11, color=WHITE, shape=MSO_SHAPE.OVAL)


def para_box(x, y, w, h, rows, size=11.5, mono=False, gap=1.3):
    """rows = [[(글, 색, 굵게), ...], ...]"""
    tb = s.shapes.add_textbox(Pt(x), Pt(y), Pt(w), Pt(h))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
    for i, row in enumerate(rows):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.line_spacing = gap
        for t, col, bold in row:
            r = p.add_run(); r.text = t
            f = r.font; f.size = Pt(size); f.bold = bold; f.color.rgb = RGBColor.from_string(col)
            rPr = r._r.get_or_add_rPr()
            for tag, face in (("a:latin", "Consolas" if mono else "Noto Sans KR"), ("a:ea", "Noto Sans KR"),
                              ("a:cs", "Consolas" if mono else "Noto Sans KR")):
                el = rPr.makeelement(qn(tag), {}); el.set("typeface", face); rPr.append(el)
    return tb


# 머리: 태그·제목만 바꾸고 본문은 지운다
for sh in list(s.shapes):
    if sh.top >= Pt(160):
        sh._element.getparent().remove(sh._element)
    elif sh.has_text_frame and sh.text_frame.text in ("NEXT STEPS", "탐색 개선의 다음 단계"):
        sh.text_frame.paragraphs[0].runs[0].text = {"NEXT STEPS": "SKILL FILE", "탐색 개선의 다음 단계": "스킬 파일 생성 및 적용"}[sh.text_frame.text]
text(X0, 160, W0, 22, "기능 유형별 점검 안내 qa/prompts/guides.md — 사이트별 내용 없음", size=12.5, color=MUTED)

# ① 생성: 공개 자료 2개 → 유형별 안내 6개
y1, h1 = 190, 96
circle(X0, y1 + 2, 22, "1")
text(X0 + 30, y1, 200, 26, "스킬 파일 생성", size=15, color=NAVY, bold=True)
rbox(X0, y1 + 32, 352, h1 - 32 + 20)
para_box(X0 + 14, y1 + 40, 330, 70, [
    [("공개 자료 2개 (Apache-2.0)", MUTED, True)],
    [("· agent-browser dogfood 스킬 — 결함 분류·탐색 체크리스트", BODY, False)],
    [("· Playwright Test Agents planner", BODY, False)],
], size=11)
box(s, X0 + 362, y1 + 60, 30, 26, text="→", size=18, color=BLUE, bold=True)
rbox(X0 + 400, y1 + 32, W0 - 400, h1 - 32 + 20, fill=CARD, line=None)
text(X0 + 414, y1 + 38, W0 - 428, 22, "우리 규칙·형식에 맞게 다시 쓴 유형별 안내 6개", size=11.5, color=NAVY, bold=True)
kinds = ["form", "list", "navigation", "dialog", "flow", "screen"]
cw = (W0 - 428 - 5 * 8) / 6
for i, k in enumerate(kinds):
    rbox(X0 + 414 + i * (cw + 8), y1 + 70, cw, 28, line=BLUE, adj=0.3, text=k, size=9.5, color=BLUE)

# ② 적용: 필요한 유형만 도구로 읽음
y2 = 320
circle(X0, y2 + 2, 22, "2")
text(X0 + 30, y2, 300, 26, "적용: 필요한 유형만 읽기", size=15, color=NAVY, bold=True)
rbox(X0, y2 + 32, 408, 170, fill=CODEBG, adj=0.04)
K, N, G, M = NAVY, BLUE, GREEN, "8A96AD"
para_box(X0 + 14, y2 + 42, 382, 100, [
    [("# 입력 폼을 처음 만났을 때", M, False)],
    [("AI → ", N, True), ("read_guide", K, True), (" {\"kind\": \"form\"}", K, False)],
    [("     ← form 안내 약 590자만 대화에 추가", G, False)],
    [("# 6개 전체(약 2,500자)는 시스템 프롬프트에 넣지 않음", M, False)],
], size=11, mono=True, gap=1.35)
box(s, X0 + 14, y2 + 142, 380, 1, fill=BORDER)
para_box(X0 + 14, y2 + 150, 382, 48, [
    [("집터 11/16 실행: 행동 466번 중 19번 읽음", NAVY, True)],
    [("form 6 · list 5 · dialog 3 · navigation 3 · flow 2 · screen 0", BODY, False)],
], size=11, gap=1.25)

# ③ 예시: form 안내 일부(파일 원문)
x3 = X0 + 424
circle(x3, y2 + 2, 22, "3")
text(x3 + 30, y2, 300, 26, "예시: form 안내 일부", size=15, color=NAVY, bold=True)
rbox(x3, y2 + 32, W0 - 424, 170)
para_box(x3 + 14, y2 + 42, W0 - 424 - 28, 152, [
    [("- 정상 흐름 하나와 경계·오류 흐름을 함께 계획합니다: 빈 필수값, 형식이 틀린 값(이메일·숫자·날짜), 너무 긴 값, 앞뒤 공백.", BODY, False)],
    [("- 잘못된 입력은 받아들여지지 않고 안내가 나와야 합니다(", BODY, False), ("required-input, invalid-input-feedback", BLUE, False), (").", BODY, False)],
    [("- 브라우저가 띄우는 검증 말풍선은 화면 글자가 아닙니다. 제출 뒤 주소·목록·입력값이 그대로인지로 확인합니다.", BODY, False)],
], size=11, gap=1.3)

notes(s, "스킬 파일: qa/prompts/guides.md(기능 유형별 점검 안내, '## 유형' 절마다 하나, 사이트별 내용 없음). 출처는 공개 자료 두 개(Apache-2.0): "
         "vercel-labs/agent-browser dogfood 스킬의 Issue Taxonomy·Exploration Checklist, Playwright Test Agents planner. 내용을 옮겨 우리 규칙 ID·형식(rules.ts)에 맞게 다시 썼다. "
         "적용: explore.ts의 GUIDES와 read_guide 도구. 탐색 모델이 그 유형의 기능을 처음 만났을 때 필요한 유형만 한 번 읽는다(도입 커밋 cbb0ff9). "
         "글자 수: 안내 본문 전체 약 2,512자, form 절 589자. 호출 수(저장 실행의 탐색 기록에서 무료로 셈): 집터 8003 11/16 로그인 실행 19번(행동 466번, 대화 21개), "
         "Maison 11/14 12번(form 5·navigation 2·dialog 2·flow 2·list 1), Agora 11/14 10번(form 4·list 3·dialog 3). screen은 세 실행 모두 0번. "
         "효과(발견·비용 변화)는 같은 조건 비교가 없어 측정하지 않았다.")

prs.save(OUT)
print("saved", OUT)
