"""_수정7 → _수정8: 15장(PLAN 1/3 점검 안내 스킬)을 향후 계획답게 간단히.
python edit_s8.py <수정7> <출력> <헬퍼 폴더>"""
import sys
from pptx import Presentation
from pptx.util import Pt
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN

SRC, OUT, HELP = sys.argv[1:4]
sys.path.insert(0, HELP)
import helpers
from helpers import box, notes, arrow_line
helpers.FONT = "Noto Sans KR"
BLUE, NAVY, BODY, MUTED, CARD, BORDER, WHITE = "1D63ED", "0B1736", "33415C", "6B7A99", "EAF1FD", "D6E2F7", "FFFFFF"
GREEN, GFILL = "0E7A3E", "E6F4EA"
X0, W0 = 64, 832

prs = Presentation(SRC)
s = list(prs.slides)[14]
assert any(x.has_text_frame and x.text_frame.text == "점검 안내 스킬: 적용 → 보강" for x in s.shapes)


def text(x, y, w, h, t, size=14, color=BODY, bold=False, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.MIDDLE):
    b = box(s, x, y, w, h, text=t, size=size, color=color, bold=bold, align=align)
    b.text_frame.vertical_anchor = anchor
    return b


def rbox(x, y, w, h, fill=WHITE, line=BORDER, lw=1, adj=0.06, **kw):
    b = box(s, x, y, w, h, fill=fill, line=line, lw=lw, shape=MSO_SHAPE.ROUNDED_RECTANGLE, **kw)
    b.adjustments[0] = adj
    return b


for x in list(s.shapes):
    if x.top >= Pt(160):
        x._element.getparent().remove(x._element)
    elif x.has_text_frame and x.text_frame.text == "점검 안내 스킬: 적용 → 보강":
        x.text_frame.paragraphs[0].runs[0].text = "기능별 점검 스킬 문서 도입"
text(X0, 160, W0, 24, "성능은 높이고 비용은 줄이려고, 기능 유형별 점검 요령을 문서로 만들어 탐색에 넣는다", size=14, color=BODY)

cw, gap, cy, ch = 256, 32, 204, 214
cards = [("1", "스킬 문서 작성", "기능 유형별 점검 요령", None,
          "공개 QA 자료 참고\n(agent-browser, Playwright)"),
         ("2", "필요한 것만 읽기", "그 기능을 만났을 때\n해당 요령만 읽어 옴", "비용",
          "프롬프트가 길어지지 않음"),
         ("3", "기대 효과", "놓치기 쉬운 경계값 점검을\n빠짐없이 계획", "성능",
          "빈 값 · 형식 오류 · 너무 긴 값 등")]
for i, (n, ttl, body, tag, sub) in enumerate(cards):
    x = X0 + i * (cw + gap)
    rbox(x, cy, cw, ch, fill=CARD if i == 2 else WHITE, line=BLUE if i == 2 else BORDER, lw=1.5 if i == 2 else 1)
    box(s, x + 18, cy + 18, 28, 28, fill=BLUE, text=n, size=12, color=WHITE, shape=MSO_SHAPE.OVAL)
    text(x + 56, cy + 16, cw - 64, 32, ttl, size=17, color=NAVY, bold=True)
    if tag:
        rbox(x + cw - 64, cy + 20, 48, 24, fill=GFILL, line=None, adj=0.4, text=tag, size=11.5, color=GREEN)
    text(x + 18, cy + 60, cw - 32, 50, body, size=14, color=BLUE, bold=True, anchor=MSO_ANCHOR.TOP)
    if i == 0:  # 6가지 유형
        kinds = ["입력 폼", "목록", "이동", "메뉴", "흐름", "화면"]
        for k, kd in enumerate(kinds):
            kx = x + 18 + (k % 3) * 74
            ky = cy + 104 + (k // 3) * 32
            rbox(kx, ky, 68, 26, line=BLUE, adj=0.35, text=kd, size=11.5, color=BLUE)
        text(x + 18, cy + 172, cw - 32, 34, sub, size=11.5, color=MUTED, anchor=MSO_ANCHOR.TOP)
    else:
        text(x + 18, cy + 120, cw - 32, 40, sub, size=13, color=BODY, anchor=MSO_ANCHOR.TOP)
    if i < 2:
        arrow_line(s, x + cw + 4, cy + ch / 2, x + cw + gap - 4, cy + ch / 2, color=BLUE, w=2)

rbox(X0, 440, W0, 42, adj=0.25)
box(s, X0 + 18, 452, 18, 18, fill=BLUE, text="i", size=10, color=WHITE, shape=MSO_SHAPE.OVAL)
text(X0 + 48, 440, W0 - 64, 42, "현재 초안을 시험 적용 중 — 같은 조건 비교로 효과를 확인한 뒤 보강해 본격 도입", size=13, color=NAVY, bold=True)

notes(s, "발표 메시지: 성능을 높이고 비용을 줄이려고 기능 유형별 점검 스킬 문서를 만들어 탐색에 넣는다. 지금은 초안을 시험 적용 중이고, 효과는 아직 같은 조건으로 측정하지 않았다(수치 없음). "
         "질문 대비 사실: 초안은 qa/prompts/guides.md(기능 유형 6개: form 입력 폼, list 목록, navigation 이동, dialog 메뉴·모달, flow 여러 화면 흐름, screen 화면 상태; 사이트별 내용 없음)이고, "
         "탐색 모델이 그 유형의 기능을 처음 만났을 때 read_guide 도구로 해당 절만 읽는다(explore.ts GUIDES·read_guide, 커밋 cbb0ff9). 시스템 프롬프트에는 넣지 않는다(전체 약 2,500자, form 절 약 590자). "
         "출처는 공개 자료 두 개(Apache-2.0): vercel-labs/agent-browser dogfood 스킬의 Issue Taxonomy·Exploration Checklist, Playwright Test Agents planner. 우리 규칙 ID·형식에 맞게 다시 썼다. "
         "form 안내 예: 정상 흐름과 함께 빈 필수값·형식이 틀린 값·너무 긴 값·앞뒤 공백을 계획, 잘못된 입력은 받아들여지지 않고 안내가 나와야 함(required-input, invalid-input-feedback). "
         "저장 실행에서 센 호출 수: 집터 11/16 로그인 실행 19번(행동 466번 중; form 6·list 5·dialog 3·navigation 3·flow 2), Maison 11/14 12번, Agora 11/14 10번. "
         "screen 안내는 세 실행 모두 0번 읽힘 → 보강 대상. 보강 계획: 테스트 페이지·상용 사이트 시험에서 놓친 점검을 안내에 추가, 바꿀 때마다 같은 조건으로 발견·비용 비교.")
prs.save(OUT)
print("saved", OUT, len(prs.slides))
