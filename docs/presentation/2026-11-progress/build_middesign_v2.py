"""수정4 내용을 10/28 중간발표 최종본 디자인으로 다시 만든다.
python mid_build.py <중간발표 최종본> <수정4> <새 보고서 캡처> <출력>"""
import copy, io, sys
sys.path.insert(0, __file__.rsplit("\\", 1)[0] if "\\" in __file__ else ".")
import helpers
from helpers import box, set_text, notes, qn, PP_ALIGN
from pptx import Presentation
from pptx.util import Pt
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR
from pptx.opc.constants import RELATIONSHIP_TYPE as RT

MID, V4, CROP, OUT, IMG_DIR = sys.argv[1:6]
helpers.FONT = "Noto Sans KR"
prs = Presentation(MID)
v4 = list(Presentation(V4).slides)
M = list(prs.slides)  # 중간발표 1..19

BLUE, NAVY, BODY, MUTED = "1D63ED", "0B1736", "33415C", "6B7A99"
CARD, TAGBG, BORDER, WHITE, AMBER = "EAF1FD", "DFEAFD", "D6E2F7", "FFFFFF", "F5A524"
GREEN, RED = "0E7A3E", "C2271D"
L, C = PP_ALIGN.LEFT, PP_ALIGN.CENTER
X0, W0 = 64, 832  # 본문 영역


# ---------- 기본 도형 ----------
def rbox(s, x, y, w, h, fill=WHITE, line=BORDER, lw=1, adj=0.08, **kw):
    b = box(s, x, y, w, h, fill=fill, line=line, lw=lw, shape=MSO_SHAPE.ROUNDED_RECTANGLE, **kw)
    b.adjustments[0] = adj
    return b


def text(s, x, y, w, h, t, size=14, color=BODY, bold=False, align=L, anchor=MSO_ANCHOR.MIDDLE):
    b = box(s, x, y, w, h, text=t, size=size, color=color, bold=bold, align=align)
    b.text_frame.vertical_anchor = anchor
    return b


def lines(s, x, y, w, rows, size=14, color=BODY, bold=False, gap=1.25):
    """여러 줄 글: 줄마다 상자 하나(줄간격을 일정하게)."""
    h = size * gap + 6
    for i, r in enumerate(rows):
        text(s, x, y + i * h, w, h, r, size=size, color=color, bold=bold)
    return y + len(rows) * h


def circle(s, x, y, d, label, fill=BLUE, color=WHITE, size=12):
    return box(s, x, y, d, d, fill=fill, text=label, size=size, color=color, shape=MSO_SHAPE.OVAL)


def hline(s, x, y, w, color=BORDER):
    return box(s, x, y, w, 1, fill=color)


def bar(s, y, rows, h=None):
    """중간발표 하단 안내 막대(흰 바탕·연한 테두리)."""
    h = h or 22 + 22 * len(rows)
    rbox(s, X0, y, W0, h, adj=0.25)
    circle(s, X0 + 18, y + (h - 18) / 2, 18, "i", size=10)
    for i, r in enumerate(rows):
        text(s, X0 + 48, y + 11 + i * 22, W0 - 64, 22, r, size=13, color=NAVY if i == 0 else BODY, bold=(i == 0))


# ---------- 슬라이드 복제(그림 관계 포함) ----------
def copy_bg(src, dst):
    bg = src._element.cSld.find(qn("p:bg"))
    if bg is not None:
        old = dst._element.cSld.find(qn("p:bg"))
        if old is not None:
            dst._element.cSld.remove(old)
        dst._element.cSld.insert(0, copy.deepcopy(bg))


def copy_el(src, dst, el):
    e = copy.deepcopy(el)
    for node in e.iter():
        for k, v in list(node.attrib.items()):
            if k in (qn("r:embed"), qn("r:link")):
                node.set(k, dst.part.relate_to(src.part.related_part(v), RT.IMAGE))
    dst.shapes._spTree.append(e)
    return e


HEAD = M[7]  # PIPELINE 장: 장식 그림·태그·선·점·제목
HEAD_IDS = (2, 3, 4, 5, 6)


def new_slide(tag, title, num=None):
    s = prs.slides.add_slide(HEAD.slide_layout)
    for ph in list(s.placeholders):
        ph._element.getparent().remove(ph._element)
    copy_bg(HEAD, s)
    for sh in HEAD.shapes:
        if sh.shape_id in HEAD_IDS:
            copy_el(HEAD, s, sh._element)
    set_head(s, tag, title, num=num)
    return s


def by_id(s, sid):
    return next(x for x in s.shapes if x.shape_id == sid)


def set_head(s, tag, title, ids=(3, 4, 5, 6), num=None):
    t, line, dot, ttl = (by_id(s, i) for i in ids)
    set_text(t, tag)
    w = 22 + 10.2 * len(tag)
    x = 64
    if num:
        circle(s, 64, t.top / 12700, t.height / 12700, str(num), fill=AMBER, color=NAVY, size=13)
        x = 64 + t.height / 12700 + 8
    t.left = Pt(x); t.width = Pt(w)
    line.left = Pt(x + w + 10); line.width = Pt(685 - (x + w + 10))
    set_text(ttl, title)


def pic_from(slide, src_pic, x, y, w=None, h=None):
    p = slide.shapes.add_picture(io.BytesIO(src_pic.image.blob), Pt(x), Pt(y),
                                 Pt(w) if w else None, Pt(h) if h else None)
    return p


def v4pic(i, sid):
    return next(x for x in v4[i - 1].shapes if x.shape_id == sid)


def v4notes(i):
    return v4[i - 1].notes_slide.notes_text_frame.text


def stat_items(s, head, big, small, items, big_size=48):
    """왼쪽 숫자 카드 + 오른쪽 번호 항목 3개."""
    rbox(s, X0, 178, 270, 290)
    text(s, X0 + 24, 198, 230, 24, head, size=14, color=BODY)
    text(s, X0 + 24, 236, 230, 80, big, size=big_size, color=BLUE, bold=True)
    lines(s, X0 + 24, 352, 230, small, size=14, color=BODY)
    x, w = 362, 896 - 362
    for k, (t, d) in enumerate(items):
        y = 182 + k * 98
        circle(s, x, y + 4, 28, f"{k+1}", size=12)
        text(s, x + 44, y, w - 44, 34, t, size=19, color=NAVY, bold=True)
        text(s, x + 44, y + 38, w - 44, 26, d, size=14, color=BODY)
        if k < len(items) - 1:
            hline(s, x, y + 84, w)


def table(s, y, cols, header, rows, row_h=30, styles=None):
    """흰 표: 머리 줄은 연한 파랑. cols = [(x, w)], styles(r, c) -> dict"""
    total = 26 + row_h * len(rows)
    rbox(s, X0, y, W0, total, adj=0.03)
    box(s, X0 + 1, y + 1, W0 - 2, 25, fill=CARD)
    for (x, w), t in zip(cols, header):
        text(s, x + 10, y, w - 12, 26, t, size=12, color=NAVY, bold=True)
    for r, row in enumerate(rows):
        yy = y + 26 + r * row_h
        if r:
            hline(s, X0 + 1, yy, W0 - 2)
        for c, ((x, w), t) in enumerate(zip(cols, row)):
            st = dict(size=13, color=BODY, bold=False)
            if styles:
                st.update(styles(r, c, t) or {})
            if st.pop("pill", False):
                box(s, x + 10, yy + 7, min(w - 16, 14 + 9.5 * len(t)), row_h - 14, fill="F1F4F9", text=t, size=10,
                    color=MUTED, bold=False, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
            else:
                text(s, x + 10, yy, w - 12, row_h, t, **st)
    return y + total


order = []
reg = {}

# ================= 1 표지 =================
cover = M[0]
set_text(by_id(cover, 21), "PROGRESS CHECK")
by_id(cover, 21).width = Pt(150)
set_text(by_id(cover, 23), ["중간발표 이후 진행 상황과", "기말까지의 계획"])
set_text(by_id(cover, 26), "팀 404 · 진도점검 · 2026. 11")
notes(cover, "진도점검 발표(중간발표 2026.10.28 이후). 디자인은 중간발표 최종본을 그대로 따른다.")
order.append(cover)

# ================= 2 목차 (세로 줄글) =================
toc = M[1]
for sh in list(toc.shapes):
    if sh.shape_id >= 7:
        sh._element.getparent().remove(sh._element)
items = [(None, "에이전트 워크플로우", "이번에 바뀐 단계 ①~④"),
         (1, "사이트 분류", "페이지 구조로 탐색 턴 상한 나누기"),
         (2, "탐색·계획", "거부 시나리오 재제출, 탐색 비용, 도구 오류"),
         (3, "고정 실행", "실제 제출까지 입력 검증"),
         (4, "보고서", "버그 유형을 먼저, 바뀐 양식 예시"),
         (None, "새 사이트 검사", "로그인이 필요한 부동산 앱"),
         (None, "멘토링·비용 평가", "피드백과 다음 방향"),
         (None, "기말까지 계획", "측정할 것과 남은 한계")]
for i, (num, name, desc) in enumerate(items):
    y = 168 + i * 40
    text(toc, X0, y, 50, 40, f"{i+1:02d}", size=22, color=BLUE, bold=True)
    nx = X0 + 64
    if num:
        circle(toc, nx, y + 9, 22, str(num), fill=AMBER, color=NAVY, size=11)
        nx += 32
    text(toc, nx, y, 330, 40, name, size=18, color=NAVY, bold=True)
    text(toc, X0 + 430, y, 400, 40, desc, size=14, color=BODY)
    if i < len(items) - 1:
        hline(toc, X0, y + 40, W0)
notes(toc, v4notes(2))
order.append(toc)

# ================= 3 워크플로우 (중간발표 그림 + 개선 표시) =================
wf = M[7]
set_text(by_id(wf, 6), "URL 하나에서 보고서까지")
set_text(by_id(wf, 3), "PIPELINE")
for sid in (55, 56, 57):
    by_id(wf, sid)._element.getparent().remove(by_id(wf, sid)._element)
cards = {7: 1, 14: 2, 21: 3, 49: 4}  # 개선한 단계
for sid, n in cards.items():
    c = by_id(wf, sid)
    c.line.color.rgb = RGBColor.from_string(BLUE); c.line.width = Pt(2.25)
    c.fill.solid(); c.fill.fore_color.rgb = RGBColor.from_string(WHITE)
    x, y = c.left / 12700, c.top / 12700
    circle(wf, x + c.width / 12700 - 18, y - 10, 26, str(n), fill=AMBER, color=NAVY, size=12)
circle(wf, 690, 146, 14, "", fill=AMBER)
text(wf, 710, 141, 186, 24, "중간발표 이후 바뀐 단계", size=12, color=BODY)
callouts = [("페이지 분류", ["입력칸·폼·표 구조 수집", "→ 페이지별 턴 상한의 근거"]),
            ("AI 계획", ["거부된 시나리오만 재제출", "캐시·차등 턴·도구 오류 수정"]),
            ("고정 실행", ["쓰기 허용 + 데이터 초기화", "→ 실제 제출까지 입력 검사"]),
            ("보고서", ["버그 유형별 개수를 먼저", "화면 점검 결함은 따로 분리"])]
cw = (W0 - 3 * 16) / 4
for k, (name, rows) in enumerate(callouts):
    x = X0 + k * (cw + 16)
    rbox(wf, x, 378, cw, 108, adj=0.1)
    circle(wf, x + 16, 392, 22, str(k + 1), fill=AMBER, color=NAVY, size=11)
    text(wf, x + 46, 390, cw - 56, 26, name, size=15, color=NAVY, bold=True)
    lines(wf, x + 16, 424, cw - 24, rows, size=12.5, color=BODY)
notes(wf, v4notes(3))
order.append(wf)

# ================= 4 입력 검증 (예시마다 한 장) =================
ins = []
for k, (sid, head, cap, stat) in enumerate([
        (27, "Maison 회원가입 — 재현됨", "‘8자 이상’ 안내인데 정확히 8자 비밀번호를 거부", True),
        (25, "Agora 글쓰기 — 재현됨", "제목 300자 제한인데 301자를 입력해도 받아들이고 카운터가 301/300", False)]):
    s = new_slide("INPUT VALIDATION", "실제 제출까지 검사해 찾은 입력 검증 버그", num=3)
    sp = v4pic(4, sid)
    y0 = 166
    if stat:
        for j, (a, b, lab) in enumerate([("4 → 21", "", "Maison 폼 시나리오"), ("3 → 14", "", "잘못된 입력 검사")]):
            x = X0 + j * 240
            rbox(s, x, y0, 228, 40, fill=CARD, line=None, adj=0.3)
            text(s, x + 16, y0, 110, 40, lab, size=12.5, color=BODY)
            text(s, x + 126, y0, 96, 40, a, size=18, color=BLUE, bold=True)
        text(s, X0 + 488, y0, 344, 40, "쓰기 허용 + 데이터 초기화로 폼을 끝까지 제출", size=12.5, color=BODY)
        y0 += 52
    iw = W0 - 32
    ih = iw * sp.image.size[1] / sp.image.size[0]
    ih = min(ih, 520 - y0 - 34 - 46 - (60 if not stat else 0))
    iw = ih * sp.image.size[0] / sp.image.size[1]
    ch = 34 + ih + 46
    rbox(s, X0, y0, W0, ch, adj=0.04)
    text(s, X0 + 16, y0 + 6, W0 - 32, 26, f"예시 {k+1}. {head}", size=15, color=NAVY, bold=True)
    pic_from(s, sp, X0 + (W0 - iw) / 2, y0 + 36, iw, ih)
    text(s, X0 + 16, y0 + 40 + ih, W0 - 32, 34, cap, size=15, color=BLUE, bold=True)
    if not stat:
        bar(s, y0 + ch + 14, ["UI 결함: 고정 헤더가 제목을 가림 등 화면 점검 7종을 추가"])
    notes(s, "근거: HANDOFF. 쓰기 허용 + /_reset 시드 초기화로 실제 제출까지 검사(Maison 폼 시나리오 4→21, 잘못된 입력 검사 3→14). "
             "버그 예: Maison 가입 8자 비밀번호 거부, Agora 제목 301/300(둘 다 다시 실행해 재현됨). 브라우저 검증 말풍선 읽기는 미구현.")
    ins.append(s)
reg["input"] = ins

# ================= 5 보고서 형식 =================
s = new_slide("REPORT", "검사 결과를 먼저 보여주는 보고서", num=4)
old = v4pic(5, 27)
text(s, X0, 172, 380, 26, "기존 보고서 도입부", size=16, color=BODY, bold=True)
text(s, 516, 172, 380, 26, "개선 보고서 도입부 (지금 생성기 결과)", size=16, color=BLUE, bold=True)
rbox(s, X0, 204, 380, 216)
ow = 360; oh = ow * old.image.size[1] / old.image.size[0]
pic_from(s, old, X0 + 10, 212, ow, min(oh, 200))
rbox(s, 516, 204, 380, 216)
newp = s.shapes.add_picture(CROP, Pt(526), Pt(222), Pt(360))
nh = newp.height / 12700
box(s, 454, 294, 52, 36, fill=BLUE, shape=MSO_SHAPE.RIGHT_ARROW)
hl = rbox(s, 522, 222 + nh * 0.34, 368, nh * 0.68, fill=None, line=AMBER, lw=2.5, adj=0.08)
box(s, 726, 222 + nh + 8, 160, 22, fill=AMBER, text="버그 7 · 화면 점검 결함은 따로", size=10.5, color=NAVY,
    shape=MSO_SHAPE.ROUNDED_RECTANGLE)
bar(s, 436, ["버그 수는 시나리오 검사 발견만 센다 (Maison 19 → 7)",
             "AI 판정이 아닌 화면 점검 결함은 따로 한 장에, 데스크톱·모바일 중복은 한 항목으로 (12 → 7항목)"])
notes(s, v4notes(5))
reports = [s]
for name, title, img, pts in [
        ("finding", "발견마다 한 쪽: 기대·실제·재현 방법", "ex-finding.png",
         [("요약", "기대 동작과 실제 동작을 나란히"), ("재현 방법", "누른 순서를 번호로, 검사 시점 화면 첨부"),
          ("판단 기준·판정", "어떤 안내 문구를 근거로 했는지, 다시 실행해 재현됐는지")]),
        ("audit", "화면 점검 결함은 버그와 따로", "ex-audit.png",
         [("AI 판정 없이 계산", "링크 가림·글자 대비 등 브라우저가 계산한 점검"), ("중복 합치기", "데스크톱·모바일의 같은 대상은 한 항목으로"),
          ("영향 범위", "나온 페이지 수와 목록, 공통 영역 표시")]),
        ("hold", "판단 보류: 사람이 확인할 항목", "ex-hold.png",
         [("결함인지 정하지 못한 것", "시스템이 판정하지 않고 따로 모음"), ("보류 이유", "왜 판단하지 못했는지 한 줄로"),
          ("재현 방법·화면", "사람이 바로 다시 해 볼 수 있게")])]:
    s = new_slide("REPORT", title, num=4)
    path = IMG_DIR + "/" + img
    from PIL import Image as _I
    w0, h0 = _I.open(path).size
    ih = 330; iw = ih * w0 / h0
    if iw > 520: iw = 520; ih = iw * h0 / w0
    rbox(s, X0, 166, iw + 24, ih + 24, adj=0.04)
    s.shapes.add_picture(path, Pt(X0 + 12), Pt(178), Pt(iw), Pt(ih))
    x = X0 + iw + 48; w = 896 - x
    for k, (t, d) in enumerate(pts):
        y = 170 + k * 104
        circle(s, x, y + 2, 26, str(k + 1), size=12)
        text(s, x + 38, y, w - 38, 30, t, size=17, color=NAVY, bold=True)
        lines(s, x + 38, y + 34, w - 38, [d], size=13.5) if len(d) < 26 else text(s, x + 38, y + 32, w - 38, 50, d, size=13.5, anchor=MSO_ANCHOR.TOP)
    notes(s, "Maison 11/14 실행을 11/16 보고서 생성기로 다시 만든 report.html(runs/preview-maison8081-full-…)의 실제 화면. "
             + {"finding": "발견 1(입력 검증, 8자 비밀번호) 쪽의 윗부분.", "audit": "5장 화면 점검 결함 7건(HANDOFF 64: 버그 수에서 빼고 따로, 데스크톱·모바일 합침).",
                "hold": "6장 판단 보류 7건(4개 항목). 같은 검사를 여러 페이지에서 했으면 한 번만 적음."}[name])
    reports.append(s)
reg["report"] = reports

# ================= 6 거부된 시나리오만 =================
s = new_slide("PLANNING · 1/4", "거부된 시나리오만 고쳐 다시 내기", num=2)
OK = ("E7F6EC", "2E9E5B", GREEN); NG = ("FDECEC", "D64545", RED); RE = ("FFF4DB", "D99A1E", "7A5200")


def chip(x, y, t, c):
    rbox(s, x, y, 92, 32, fill=c[0], line=c[1], lw=1.25, adj=0.3, text=t, size=12.5, color=c[2])


for base, right in ((X0, False), (488, True)):
    rbox(s, base, 178, 408, 236, fill=CARD if right else WHITE, line=None if right else BORDER)
    text(s, base + 22, 192, 360, 26, "개선: 거부된 시나리오만 재제출" if right else "기존: 계획 전체를 다시 작성",
         size=16, color=BLUE if right else BODY, bold=True)
    xs = [base + 34 + i * 120 for i in range(3)]
    for i, x in enumerate(xs):
        chip(x, 236, ["S1 통과", "S2 거부", "S3 통과"][i], NG if i == 1 else OK)
        redo = i == 1 or not right
        if redo:
            helpers.arrow_line(s, x + 46, 272, x + 46, 300, color=BODY, w=1.5)
        chip(x, 306, f"S{i+1} 재작성" if redo else f"S{i+1} 보관", RE if redo else OK)
    text(s, base + 22, 360, 360, 34, "1개만 다시 작성" if right else "3개 모두 다시 작성", size=18,
         color=BLUE if right else NAVY, bold=True)
bar(s, 430, ["거부 뒤 보관 27개 · 다시 보낸 시나리오 3개 (Maison 11/14 저장 실행) — 대화가 끝나도 받아 둔 시나리오로 계획을 살림",
             "거부 횟수 자체는 줄지 않음 — Maison 거부가 있던 대화 8/11 → 7/11"])
notes(s, "10/28 구현: 계획 제출 때 코드 검사에서 거부된 시나리오만 돌려주고 통과한 시나리오는 받아 둔다(explore.ts submit_plan, '오류 없는 시나리오는 받아 두었습니다'). "
         "대화가 계획 없이 끝나도(턴·예산) 받아 둔 시나리오로 계획을 만든다(explore.ts held.partial). "
         "효과: 재제출이 계획 전체가 아니라 거부된 시나리오만이라 다시 쓰는 양이 줄고, 대화가 끝나도 계획을 잃지 않는다. 단독 절감 폭은 같은 조건 비교 전. "
         "거부 자체는 줄지 않았다: runs/compare-runs.mts의 '제출 거부 있던 대화' Maison 11/14 8개 → 11/16 7개(대화 11개), 집터 11/16 13개 → v2 9개(대화 21·22개). "
         "그래서 '거부 문제 해결'이 아니라 '거부됐을 때 비용과 유실을 줄임'으로 말한다. "
         "무료 측정(저장된 explore.json, 대화마다 중복 없이): 거부 결과의 '받아 두었습니다' 목록에 든 시나리오 수와, 거부 뒤 제출에 다시 담긴 시나리오 수. "
         "Maison 11/14 보관 27·다시 보냄 3, 집터 11/16 보관 56·다시 보냄 12.")
reg["reject"] = s

# ================= 7 탐색 비용 기존→개선 =================
s = new_slide("PLANNING · 2/4", "탐색 비용: 기존 → 개선", num=2)
rows = [("계획 거부", "거부되면 계획 전체를 다시 작성", "거부된 시나리오만 고쳐 재제출", "보관 27 · 다시 보냄 3"),
        ("대화 종료", "제출 전에 끝나면 계획을 잃음", "받아 둔 시나리오로 계획을 살림", "대화 5개 계획 살림"),
        ("공통 앞부분", "대화마다 약 1.2만 토큰 새로 씀", "캐시로 다음 대화가 재사용", "캐시+접기 탐색 −8%"),
        ("이미 본 화면", "같은 영역을 매번 다시 보냄", "한 줄로 접기 (11/16 복구)", "화면 글자 −31%"),
        ("예산 예약", "바이트 기준, 실제의 2~3배", "앞 응답의 실제 토큰 기준", "같은 예산 11종 계획"),
        ("턴 상한", "모든 페이지 종류 25턴", "단순 10 · 보통 25 · 복잡 30", "단순 페이지 8~9턴")]
cols = [(X0, 110), (174, 240), (414, 26), (440, 256), (696, 200)]
RH = 40
box(s, 440, 172 + 26, 256, RH * len(rows), fill="F3F7FE")


def st7(r, c, t):
    if c == 0: return dict(color=NAVY, bold=True, size=14)
    if c == 1: return dict(size=13.5)
    if c == 2: return dict(color=BLUE, bold=True, align=C)
    if c == 3: return dict(color=BLUE, bold=True, size=14)
    if c == 4: return dict(color=GREEN, bold=True, size=14)


y = table(s, 172, cols, ["항목", "기존", "", "개선", "결과"], [(a, b, "→", c, d) for a, b, c, d in rows], row_h=RH, styles=st7)
bar(s, y + 14, ["측정 전이라 뺀 항목: 형식 안내·일시 오류 재시도(같은 조건 비교 없음), 바뀐 부분만 붙이기(유료 측정 필요)"])
notes(s, v4notes(7) + " [정정] 계획 거부 줄: 거부된 시나리오만 고쳐 다시 내도록 해(부분 수락) 재제출 비용을 줄이고, 대화가 끝나도 받아 둔 시나리오를 살려 계획 유실을 막았다. "
      "거부 횟수 자체는 줄지 않았다(compare-runs: Maison 거부가 있던 대화 8/11 → 7/11). "
      "11/17 무료 측정: 계획 거부 = Maison 11/14 explore.json에서 거부 뒤 보관 27·다시 보냄 3(집터 56·12). "
      "대화 종료 = 저장된 실행 50개의 summary.json에서 done이 아닌데 계획이 있는 대화 5개(budget 2, max_turns 3). 이전 판의 '측정 전' 항목 중 형식 안내·일시 오류는 같은 조건 비교가 없어 뺐다.")
reg["cost"] = s

# ================= 8 집터 =================
s = new_slide("NEW SITE · RESULT", "로그인이 필요한 부동산 앱 검사")
stat_items(s, "집터 전체 검사에서 찾은 버그", "9건", ["입력 검증 3 · 기능 2 · UI 4", "44분 · 페이지 종류 21개 모두 계획"],
           [("이메일 → 계속 → 비밀번호", "2단계 로그인 지원 추가 (앱 설정 login.next)"),
            ("대출 계산", "경기 규제지역인데 LTV 40%가 적용되지 않음"),
            ("금리 비교 → 대출 계산", "금액·기간이 다음 화면으로 넘어가지 않음")])
notes(s, v4notes(8) + " 메시지함 안 읽은 수가 바로 바뀌지 않는 버그도 찾음.")
reg["jipteo"] = s

# ================= 9 도구 오류 =================
s = new_slide("PLANNING · 3/4", "도구 오류의 원인은 구현 문제", num=2)
stat_items(s, "집터 탐색 466턴 중 도구 오류", "215", ["대상 고정 실패 122", "화면이 바뀐 뒤 옛 ref 68"],
           [("행동 결과가 '클릭함'뿐", "→ 행동 결과에 바뀐 화면을 함께 돌려줌"),
            ("목록·표·같은 글자 값 고정 실패", "→ 근처 제목·같은 열·라벨 영역으로 고정"),
            ("ref 모양 때문에 화면 접기 꺼짐", "→ 정규식 수정 (Maison 접힌 줄이 0이었음)")])
text(s, 362, 474, 534, 22, "사이트별 분기 없이 일반 규칙으로 수정 · 실패 안내도 실제로 되는 방법만 권함", size=12, color=MUTED)
notes(s, v4notes(9))
reg["tool"] = s

# ================= 10 턴 상한 =================
s = new_slide("SITE STRUCTURE", "페이지 구조로 탐색 턴 상한 나누기", num=1)
stat_items(s, "첫 제출 턴 (상한 25턴)", "21턴", ["'남은 5턴' 안내 직후에 제출", "집터 15/21 · Maison 10/11 대화"],
           [("턴 상한이 곧 탐색 깊이", "비용의 약 90%가 탐색 (Maison 88% · 집터 94%)"),
            ("사이트 분류에서 구조 수집", "페이지마다 입력칸·폼·표·조작 요소 수"),
            ("차등 턴: 단순 10 · 보통 25 · 복잡 30", "집터 적용: 단순 8~9턴, 복잡은 대부분 26~28턴")])
notes(s, v4notes(10) + " 요약 압축(5턴마다)은 캐시 읽기가 비용의 25%뿐이라 이득이 작고 ref·원문 인용을 잃어 채택하지 않음. 구조 수집: HANDOFF (61) 11/12 sitemap.ts structure.")
reg["turn"] = s

# ================= 11 수정 전후 비교 =================
s = new_slide("PLANNING · 4/4", "낭비는 줄고, 발견은 유지", num=2)
text(s, X0, 160, W0, 22, "개발 앱 2개(Maison·집터)를 같은 옵션으로 1회씩 실행한 결과", size=13, color=BODY)
rows = [("도구 오류", "87 → 78", "215 → 96"), ("대상 고정 실패", "38 → 41", "122 → 40"), ("옛 ref 사용", "32 → 20", "68 → 39"),
        ("행동 직후 화면 재요청", "50 → 24", "108 → 54"), ("접힌 화면 영역", "0 → 350", "16 → 1217"),
        ("발견", "기존 7종 모두 다시 찾음", "비교 불가 (로그인 실패)"), ("탐색 비용", "+14%", "+27%")]
cols = [(X0, 260), (324, 290), (614, 282)]
y = table(s, 188, cols, ["지표", "Maison", "집터"], rows, row_h=29,
          styles=lambda r, c, t: dict(color=NAVY, bold=True) if c == 0 else (dict(color=RED, bold=True) if r == 6 else None))
bar(s, y + 12, ["행동마다 붙인 화면 때문에 턴당 비용 증가 → '바뀐 부분만 붙이기'로 수정 (테스트 통과, 비용 측정 전)"])
notes(s, v4notes(11))
reg["compare"] = s

# ================= 12 멘토링 =================
s = new_slide("MENTORING", "멘토링 진행")
text(s, X0, 172, 440, 28, "멘토링 자료 준비와 주요 논의", size=17, color=NAVY, bold=True)
for k, t in enumerate(["에이전트 구조 정리", "테스트 사이트 기능·결함 명세 준비", "개선 보고서 검토", "비용·탐지·판정 개선 질문 정리"]):
    y = 214 + k * 58
    circle(s, X0, y + 13, 28, f"{k+1}", size=12)
    text(s, X0 + 44, y, 400, 54, t, size=16, color=BODY)
    if k < 3:
        hline(s, X0, y + 56, 440)
rbox(s, 540, 172, 356, 290, fill=CARD, line=None, adj=0.06)
text(s, 564, 188, 300, 28, "멘토링 피드백", size=17, color=BLUE, bold=True)
for k, (lab, val) in enumerate([("보고서", "양식 긍정 평가 · 가독성 보완"), ("비용", "테스트 비용은 합리적인 수준"),
                                ("명세 활용", "기능명세서 도입을 향후 검토")]):
    y = 232 + k * 74
    text(s, 564, y, 310, 22, lab, size=13, color=MUTED)
    text(s, 564, y + 24, 320, 30, val, size=17, color=NAVY, bold=True)
notes(s, v4notes(12))
reg["mentor"] = s

# ================= 13 비용 평가 =================
s = new_slide("COST REVIEW", "현재 비용 평가와 추가 절감 여지")
rbox(s, X0, 178, 270, 290)
text(s, X0 + 24, 198, 230, 24, "멘토링 평가", size=14, color=BODY)
text(s, X0 + 24, 236, 230, 80, "합리적", size=44, color=BLUE, bold=True)
lines(s, X0 + 24, 352, 230, ["현재 테스트 비용 수준", "추가 절감은 비율로 비교"], size=14)
for k, (t, d) in enumerate([("현재까지 개선", "재제출·캐시·화면 접기 → 같은 조건 탐색 비용 −8%"),
                            ("모델 조합 최적화", "단계별로 알맞은 모델 조합을 찾아 비용 효율 개선")]):
    y = 190 + k * 110
    circle(s, 362, y + 4, 28, f"{k+1}", size=12)
    text(s, 406, y, 490, 34, t, size=19, color=NAVY, bold=True)
    text(s, 406, y + 38, 490, 26, d, size=14, color=BODY)
    if k == 0:
        hline(s, 362, y + 90, 534)
notes(s, v4notes(13))
reg["review"] = s

# ================= 14 다음 단계 =================
s = new_slide("NEXT STEPS", "탐색 개선의 다음 단계")
text(s, X0, 160, W0, 22, "지금 결과는 개발 앱 2개에서 1회씩 — 미사용 앱으로 따로 확인", size=13, color=BODY)
for k, (t, tagt) in enumerate([("'바뀐 부분만 붙이기' 효과 측정", "구현 완료 · 측정 전"),
                               ("제출 시점 앞당기기: 완료 조건을 미리 안내", "계획"),
                               ("미사용 앱(집터 8002)으로 일반화 확인", "계획"),
                               ("남은 한계: 큰 표의 칸 하나 고정 등", "한계")]):
    y = 196 + k * 68
    rbox(s, X0, y, W0, 56, adj=0.2)
    text(s, X0 + 20, y, 50, 56, f"{k+1:02d}", size=22, color=BLUE, bold=True)
    text(s, X0 + 80, y, 560, 56, t, size=17, color=NAVY, bold=True)
    box(s, 896 - 20 - 130, y + 16, 130, 24, fill=TAGBG, text=tagt, size=11, color=BLUE,
        shape=MSO_SHAPE.ROUNDED_RECTANGLE)
notes(s, v4notes(14))
reg["next"] = s

# ================= 15 기능명세서 =================
s = new_slide("PLAN · 1/2", "기능명세서 입력 기능 도입 계획")
sp = v4pic(15, 24)
rbox(s, X0, 172, 400, 300)
iw = 368; ih = iw * sp.image.size[1] / sp.image.size[0]
pic_from(s, sp, X0 + 16, 186, iw, ih)
fr = box(s, X0 + 16 + iw * 0.025, 186 + ih * 0.18, iw * 0.354, ih * 0.79, line="E5484D", lw=2.25)
text(s, X0 + 16, 186 + ih + 10, iw, 24, "기능명세서 없이 판단하기 어려운 버그 예시", size=14, color=BLUE, bold=True)
text(s, X0 + 16, 186 + ih + 36, iw, 22, "현재 편지함·적용 라벨이 화면에 보이는가?", size=13, color=BODY)
for k, (t, rows) in enumerate([("기능명세서 입력", ["기능별 정상 동작과 표시 조건을", "에이전트에 전달하는 기능 추가"]),
                               ("검사 기준에 연결", ["입력한 기대 동작으로 검사 계획 생성", "실제 화면·동작과 비교하도록 확장"])]):
    y = 172 + k * 154
    rbox(s, 484, y, 412, 142, fill=CARD if k == 0 else WHITE, line=None if k == 0 else BORDER, adj=0.08)
    circle(s, 506, y + 22, 28, f"{k+1}", size=12)
    text(s, 546, y + 18, 330, 34, t, size=18, color=NAVY, bold=True)
    lines(s, 506, y + 64, 370, rows, size=14)
notes(s, v4notes(15))
reg["spec"] = s

# ================= 16 소형 사이트·가독성 =================
s = new_slide("PLAN · 2/2", "소형 테스트 사이트와 보고서 가독성 개선")
for k, (t, hl_, rows) in enumerate([("테스트 웹사이트 개발", "페이지 수가 적은 사이트 중심", ["핵심 기능 위주의 소형 사이트로 실험 비용 절감", "기능명세서 작성"]),
                                    ("보고서 가독성 개선", "결론을 빠르게 읽고 증거 확인", ["폰트·본문 크기·줄 간격 조정"])]):
    x = X0 + k * 424
    rbox(s, x, 172, 408, 236, fill=WHITE if k == 0 else CARD, line=BORDER if k == 0 else None, adj=0.06)
    circle(s, x + 24, 194, 28, f"{k+1}", size=12)
    text(s, x + 64, 190, 320, 34, t, size=19, color=NAVY, bold=True)
    text(s, x + 24, 244, 360, 30, hl_, size=17, color=BLUE, bold=True)
    lines(s, x + 24, 290, 370, rows, size=14)
bar(s, 426, ["최종 계획: 비용·시간·탐지 결과를 함께 비교하고, 개선된 보고서로 제시"])
notes(s, v4notes(16))
reg["small"] = s

# ================= 17 Q&A =================
qa = M[17]
order += [reg["turn"], reg["reject"], reg["cost"], reg["tool"], reg["compare"], *reg["input"], *reg["report"],
          reg["jipteo"], reg["mentor"], reg["review"], reg["next"], reg["spec"], reg["small"], qa]

# ---------- 순서 정리: order에 없는 중간발표 장은 삭제 ----------
lst = prs.slides._sldIdLst
keep = {id(s.part) for s in order}
rid_of = {}
for e in list(lst):
    rid = e.get(qn("r:id"))
    part = prs.part.related_part(rid)
    rid_of[id(part)] = e
    if id(part) not in keep:
        lst.remove(e)
        prs.part.drop_rel(rid)
for e in list(lst):
    lst.remove(e)
for s in order:
    lst.append(rid_of[id(s.part)])

prs.save(OUT)
print("saved", OUT, len(order))
