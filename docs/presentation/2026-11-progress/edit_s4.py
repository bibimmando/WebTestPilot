"""_수정3 → _수정4: 사용자 피드백 반영(5·6·7·8·17·18장, '접기' 용어).
python edit_s4.py <수정3> <출력> <캡처 폴더> <헬퍼 폴더>"""
import re, sys
from pptx import Presentation
from pptx.util import Pt
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from PIL import Image

SRC, OUT, CAP, HELP = sys.argv[1:5]
sys.path.insert(0, HELP)
import helpers
from helpers import box, notes, qn, arrow_line
helpers.FONT = "Noto Sans KR"

BLUE, NAVY, BODY, MUTED = "1D63ED", "0B1736", "33415C", "6B7A99"
CARD, BORDER, WHITE, AMBER = "EAF1FD", "D6E2F7", "FFFFFF", "F5A524"
GREEN, RED, GRAYBG = "0E7A3E", "C2271D", "F1F3F7"
GFILL, GLINE, RFILL, RLINE, AFILL, ALINE = "E6F4EA", "2E9E5B", "FDECEC", "D64545", "FFF4DC", "D9A21B"
L, C = PP_ALIGN.LEFT, PP_ALIGN.CENTER
X0, W0 = 64, 832

prs = Presentation(SRC)
S = list(prs.slides)


def rbox(s, x, y, w, h, fill=WHITE, line=BORDER, lw=1, adj=0.08, **kw):
    b = box(s, x, y, w, h, fill=fill, line=line, lw=lw, shape=MSO_SHAPE.ROUNDED_RECTANGLE, **kw)
    b.adjustments[0] = adj
    return b


def text(s, x, y, w, h, t, size=14, color=BODY, bold=False, align=L, anchor=MSO_ANCHOR.MIDDLE):
    b = box(s, x, y, w, h, text=t, size=size, color=color, bold=bold, align=align)
    b.text_frame.vertical_anchor = anchor
    return b


def circle(s, x, y, d, label, fill=BLUE, color=WHITE, size=12):
    return box(s, x, y, d, d, fill=fill, text=label, size=size, color=color, shape=MSO_SHAPE.OVAL)


def clear(s, top=160):
    for sh in list(s.shapes):
        if sh.top >= Pt(top):
            sh._element.getparent().remove(sh._element)


def chip(s, x, y, w, t, kind, h=30, size=12):
    fill, line, col = {"g": (GFILL, GLINE, GREEN), "r": (RFILL, RLINE, RED), "a": (AFILL, ALINE, "8A5A00")}[kind]
    return rbox(s, x, y, w, h, fill=fill, line=line, lw=1.25, adj=0.25, text=t, size=size, color=col)


def put(s, path, x, y, w=None, h=None):
    iw, ih = Image.open(path).size
    if w and not h:
        h = w * ih / iw
    elif h and not w:
        w = h * iw / ih
    p = s.shapes.add_picture(path, Pt(x), Pt(y), Pt(w), Pt(h))
    return p, w, h


def by_text(s, t):
    return next(sh for sh in s.shapes if sh.has_text_frame and sh.text_frame.text == t)


def retext(s, old, new):
    p = by_text(s, old).text_frame.paragraphs[0]
    p.runs[0].text = new
    for r in p.runs[1:]:
        r._r.getparent().remove(r._r)


def renote(s, pairs):
    for p in s.notes_slide.notes_text_frame.paragraphs:
        for r in p.runs:
            for a, b in pairs:
                r.text = r.text.replace(a, b)


# ---------- 5장: 하나로 이어진 이전 → 이후 그림 ----------
s = S[4]
clear(s)
# 공통 시작: 계획 제출 → 자동 검사
cy = 330  # 두 갈래의 가운데
rbox(s, X0, cy - 58, 150, 116, adj=0.08)
text(s, X0, cy - 52, 150, 24, "AI 계획 제출", size=13, color=NAVY, bold=True, align=C)
for i, t in enumerate(["S1", "S2", "S3"]):
    rbox(s, X0 + 14 + i * 42, cy - 16, 36, 28, fill=CARD, line=None, adj=0.25, text=t, size=11.5, color=BLUE)
text(s, X0, cy + 22, 150, 22, "시나리오 3개", size=11, color=MUTED, align=C)
arrow_line(s, X0 + 154, cy, X0 + 186, cy, color=BLUE, w=2)
rbox(s, X0 + 190, cy - 58, 140, 116, adj=0.08)
text(s, X0 + 190, cy - 52, 140, 24, "자동 검사", size=13, color=NAVY, bold=True, align=C)
chip(s, X0 + 210, cy - 16, 100, "S2 오류", "r")
text(s, X0 + 190, cy + 22, 140, 22, "형식이 틀린 1개", size=11, color=MUTED, align=C)
# 갈래 선
bx = X0 + 330
lane_x, lane_w = X0 + 380, W0 - 380
top_y, bot_y, lane_h = 182, 372, 128
arrow_line(s, bx + 4, cy - 20, lane_x - 4, top_y + lane_h / 2, color=MUTED, w=2)
arrow_line(s, bx + 4, cy + 20, lane_x - 4, bot_y + lane_h / 2, color=BLUE, w=2)
# 이전 갈래
rbox(s, lane_x, top_y, lane_w, lane_h, fill=GRAYBG, line=None, adj=0.08)
rbox(s, lane_x + 14, top_y + 12, 58, 24, fill=WHITE, line=MUTED, adj=0.4, text="이전", size=11.5, color=MUTED)
text(s, lane_x + 82, top_y + 12, lane_w - 96, 24, "거부되면 계획 전체를 다시 작성", size=13, color=NAVY, bold=True)
for i, t in enumerate(["S1 재작성", "S2 재작성", "S3 재작성"]):
    chip(s, lane_x + 14 + i * 112, top_y + 52, 102, t, "a")
text(s, lane_x + 14, top_y + 92, lane_w - 28, 24, "고칠 필요 없는 S1·S3까지 다시 보냄 → 3개", size=12, color=BODY)
# 이후 갈래
rbox(s, lane_x, bot_y, lane_w, lane_h, fill=CARD, line=BLUE, lw=1.5, adj=0.08)
rbox(s, lane_x + 14, bot_y + 12, 58, 24, fill=BLUE, line=None, adj=0.4, text="이후", size=11.5, color=WHITE)
text(s, lane_x + 82, bot_y + 12, lane_w - 96, 24, "거부된 시나리오만 고쳐 다시 제출", size=13, color=NAVY, bold=True)
chip(s, lane_x + 14, bot_y + 52, 102, "S1 보관", "g")
chip(s, lane_x + 126, bot_y + 52, 102, "S3 보관", "g")
chip(s, lane_x + 238, bot_y + 52, 102, "S2만 재작성", "a")
text(s, lane_x + 14, bot_y + 92, lane_w - 28, 24, "1개만 다시 보냄 · 보관한 S1·S3은 대화가 끝나도 계획에 남음", size=12, color=BLUE, bold=True)
notes(s, "그림은 explore.ts submit_plan의 동작을 단순화한 것(오류가 가리키지 않는 시나리오는 받아 두고, 다음 제출에는 고친 시나리오만 보낸다. 2026-10-28). "
         "실제 기록 예: Maison 11/14 실행에서 S201~S206 제출 → S202 거부 → '오류 없는 시나리오는 받아 두었습니다: S201, S203, S204, S205, S206' → S202만 다시 제출. "
         "무료 측정: Maison 11/14 저장 실행에서 거부 뒤 보관 27개·다시 보낸 시나리오 3개, 저장 실행 50개 중 대화 5개가 받아 둔 시나리오로 계획을 살림. "
         "거부 횟수 자체는 줄지 않았다(Maison 거부 있던 대화 8/11 → 7/11).")

# ---------- 6장: '접기' → '중복 생략' ----------
s = S[5]
retext(s, "캐시+접기 탐색 −8%", "캐시+중복 생략 탐색 −8%")
retext(s, "이미 본 영역은 한 줄로 접기 ↓", "이미 본 영역은 '앞과 같음' 한 줄로 ↓")
retext(s, "이미 본 화면 접기 — AI에게 보내는 화면 정보", "중복 생략 — 이미 본 화면은 '앞과 같음' 한 줄로")
for sh in s.shapes:
    if sh.has_text_frame:
        for p in sh.text_frame.paragraphs:
            for r in p.runs:
                if r.text == "같은 화면을 다시 볼 때: 한 줄로":
                    r.text = "같은 화면을 다시 볼 때: '앞과 같음' 한 줄로"
renote(s, [("이미 본 화면: explore.ts collapseSeen이", "이미 본 화면(중복 생략): explore.ts collapseSeen이"),
           ("캐시+접기로", "캐시+중복 생략으로")])
renote(S[2], [("이미 본 화면 접기", "이미 본 화면 중복 생략")])
retext(S[14], "재제출·캐시·화면 접기 → 같은 조건 탐색 비용 −8%", "재제출·캐시·중복 화면 생략 → 같은 조건 탐색 비용 −8%")


# ---------- 7·8장: 보고서에서 검출한 발견 캡처 ----------
def crop(src, boxes):
    im = Image.open(src)
    out = []
    for i, b in enumerate(boxes):
        p = src.replace(".png", f"-c{i}.png")
        im.crop(b).save(p)
        out.append(p)
    return out


def report_slide(s, src, boxes, head, note):
    clear(s)
    a, judge, shot, *extra = crop(src, boxes)
    text(s, X0, 164, W0, 24, head, size=13.5, color=NAVY, bold=True)
    card = rbox(s, X0, 194, W0, 320, adj=0.03)
    lw = 500
    _, _, ha = put(s, a, X0 + 12, 206, w=lw)
    box(s, X0 + 12, 210 + ha, lw, 1, fill=BORDER)
    _, _, hj = put(s, judge, X0 + 12, 216 + ha, w=lw)
    bottom = 216 + ha + hj
    for e in extra:  # 대상별 기대와 실제
        _, _, he = put(s, e, X0 + 12, bottom + 6, w=lw)
        bottom += 6 + he
    rx = X0 + 12 + lw + 16
    rw = W0 - (rx - X0) - 12
    p, _, hs = put(s, shot, rx, 206, w=rw)
    p.line.color.rgb = RGBColor.from_string(BORDER); p.line.width = Pt(0.75)
    text(s, rx, 210 + hs, rw, 20, "보고서의 검사 시점 화면", size=11, color=MUTED)
    card.height = Pt(max(bottom, 230 + hs) + 14 - 194)
    notes(s, note)


report_slide(S[6], f"{CAP}\\f-maison.png", [(0, 0, 1536, 590), (0, 1222, 1536, 1395), (248, 605, 1172, 1127)],
             "보고서 발견 1 · Maison 회원가입 — 입력 검증 버그, 다시 실행해 재현됨",
             "캡처: Maison 11/14 실행(maison8081-full)을 11/16 생성기로 다시 만든 보고서(runs/preview-maison8081-full)의 발견 1. "
             "왼쪽은 발견 제목·유형·요약(기대·실제)·재현 방법과 판단 기준·판정, 오른쪽은 같은 발견에 붙은 검사 시점 화면. "
             "쓰기 허용 + /_reset 시드 초기화로 실제 제출까지 검사(폼 시나리오 4→21, 잘못된 입력 검사 3→14). 10장(발견 상세 비교)과 같은 발견이다.")
report_slide(S[7], f"{CAP}\\f-agora.png", [(0, 0, 1536, 400), (0, 1278, 1536, 1450), (248, 655, 1172, 1180), (0, 1490, 1536, 1682)],
             "보고서 발견 1 · Agora 글쓰기 — 입력 검증 버그, 다시 실행해 재현됨",
             "캡처: Agora 11/14 실행(agora8001-2)을 11/16 생성기로 다시 만든 보고서(runs/preview-agora8001-2)의 발견 1. "
             "재현 방법 2단계는 301자 입력 문자열이라 1단계까지만 잘랐다. 제목 300자 제한인데 301자를 받아들이고 카운터가 301/300, 다시 실행해 재현됨.")

# ---------- 17장: 사용자별 활용(개인·기업), 예시 사진 뺌 ----------
s = S[16]
clear(s)
retext(s, "기능명세서 입력 기능 도입 계획", "개인도 기업도 쓰는 QA 도구")
text(s, X0, 166, W0, 26, "여러 사람이 쓰도록 설계 — 기업용으로 기능명세서 입력 기능을 추가할 예정", size=14, color=BODY)
rows = [("개인", "바이브코딩으로 서비스를 만든 사람", "URL만 입력", "사이트를 탐색해 기대 동작을 정하고 검사", "지금 가능", False),
        ("기업", "기능명세서를 갖춘 개발 조직", "URL + 기능명세서", "명세의 기대 동작으로 더 정확하게 검사", "추가 예정", True)]
for i, (who, desc, inp, out, state, plan) in enumerate(rows):
    y = 210 + i * 150
    fill, line = (CARD, BLUE) if plan else (WHITE, BORDER)
    rbox(s, X0, y, 230, 120, fill=fill, line=line, lw=1.5 if plan else 1, adj=0.08)
    text(s, X0 + 18, y + 16, 200, 30, who, size=20, color=BLUE if plan else NAVY, bold=True)
    text(s, X0 + 18, y + 54, 200, 48, desc, size=12.5, color=BODY, anchor=MSO_ANCHOR.TOP)
    arrow_line(s, X0 + 236, y + 60, X0 + 268, y + 60, color=BLUE, w=2)
    rbox(s, X0 + 274, y + 34, 190, 52, fill=BLUE if plan else WHITE, line=None if plan else BLUE, lw=1.5, adj=0.2,
         text=inp, size=15, color=WHITE if plan else BLUE)
    arrow_line(s, X0 + 470, y + 60, X0 + 502, y + 60, color=BLUE, w=2)
    rbox(s, X0 + 508, y, W0 - 508, 120, fill=fill, line=line, lw=1.5 if plan else 1, adj=0.08)
    text(s, X0 + 526, y + 22, W0 - 544, 48, out, size=14, color=NAVY, bold=True, anchor=MSO_ANCHOR.TOP)
    rbox(s, X0 + 526, y + 78, 84, 26, fill=AFILL if plan else GFILL, line=None, adj=0.3, text=state, size=11.5,
         color="8A5A00" if plan else GREEN)
notes(s, "사용자 의도: 이 프로그램은 여러 사람이 쓰도록 설계했다. 바이브코딩으로 서비스를 만드는 개인은 URL만으로 쓰고, "
         "개발 프로세스를 지켜 기능명세서 같은 문서가 있는 기업은 기능명세서를 넣어 더 정확한 테스트를 하도록 하는 기능을 추가할 예정이다. "
         "지금은 요구사항 없이 사이트를 탐색해 기대 동작을 정한다(보고서 '검사 범위' 문구). 기능명세서 입력은 아직 구현하지 않았다.")

# ---------- 18장: 테스트 페이지 생성·보고서 가독성 ----------
s = S[17]
clear(s)
retext(s, "소형 테스트 사이트와 보고서 가독성 개선", "테스트 페이지 생성과 보고서 가독성 개선")
cards = [("1", "테스트 페이지 생성", "프로그램 개발은 거의 완료",
          ["여러 종류의 테스트 페이지를 만들어 검증", "비용이 적게 들도록 페이지를 간단하게", "페이지마다 기능명세서도 함께 작성"]),
         ("2", "보고서 가독성 개선", "사용자가 읽기 편하게 추가 개편",
          ["결론을 먼저, 증거는 바로 확인", "폰트·본문 크기·줄 간격 조정", "읽는 사람의 피드백으로 계속 다듬기"])]
for i, (n, ttl, lead, items) in enumerate(cards):
    x = X0 + i * 424
    rbox(s, x, 176, 408, 252, fill=CARD if i else WHITE, line=None if i else BORDER, adj=0.06)
    circle(s, x + 24, 196, 28, n)
    text(s, x + 62, 194, 330, 32, ttl, size=19, color=NAVY, bold=True)
    text(s, x + 24, 240, 370, 30, lead, size=15.5, color=BLUE, bold=True)
    for k, it in enumerate(items):
        text(s, x + 24, 284 + k * 40, 370, 30, "· " + it, size=14, color=BODY)
rbox(s, X0, 446, W0, 44, adj=0.25)
circle(s, X0 + 18, 459, 18, "i", size=10)
text(s, X0 + 48, 446, W0 - 64, 44, "최종 계획: 비용·시간·탐지 결과를 함께 비교하고, 개선된 보고서로 제시", size=13, color=NAVY, bold=True)
notes(s, "테스트 페이지 생성: 프로그램 개발은 거의 끝났다. 앞으로 여러 가지 테스트 페이지를 만들 예정이고, 실험 비용이 적게 들도록 페이지를 간단하게 만든다. "
         "보고서 가독성: 멘토링에서 양식은 좋다는 평가와 가독성 보완 의견을 받았고, 사용자가 읽기 편하게 보고서를 추가로 개편할 예정이다.")

left = [(i, sh.text_frame.text) for i, s_ in enumerate(S, 1) for sh in s_.shapes if sh.has_text_frame and "접기" in sh.text_frame.text]
assert not left, left
prs.save(OUT)
print("saved", OUT, len(prs.slides))
