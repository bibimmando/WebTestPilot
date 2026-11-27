"""_수정2 → _수정3: 사용자 피드백(11/16) 반영.
python edit_s3.py <수정2> <출력> <캡처 폴더> <헬퍼 폴더>"""
import copy, sys
from pptx import Presentation
from pptx.util import Pt
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from PIL import Image

SRC, OUT, CAP, HELP = sys.argv[1:5]
sys.path.insert(0, HELP)
import helpers
from helpers import box, notes, qn
helpers.FONT = "Noto Sans KR"
HERE = __file__.rsplit("\\", 1)[0] if "\\" in __file__ else "."

BLUE, NAVY, BODY, MUTED = "1D63ED", "0B1736", "33415C", "6B7A99"
CARD, BORDER, WHITE, AMBER = "EAF1FD", "D6E2F7", "FFFFFF", "F5A524"
GREEN, RED, CODEBG = "0E7A3E", "C2271D", "F3F6FB"
L, C = PP_ALIGN.LEFT, PP_ALIGN.CENTER
X0, W0 = 64, 832
MONO = "Consolas"

prs = Presentation(SRC)
S = list(prs.slides)  # 수정2 순서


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
    """머리(태그·제목·번호·장식, 위 160pt 안)만 남기고 본문 도형을 지운다."""
    for sh in list(s.shapes):
        if sh.top >= Pt(top):
            sh._element.getparent().remove(sh._element)


def code(s, x, y, w, h, rows, size=12, fill=CODEBG, pad=14, gap=1.35):
    """코드 블록: rows = [[(글, 색, 굵게), ...], ...]. 영문은 Consolas, 한글은 Noto Sans KR."""
    rbox(s, x, y, w, h, fill=fill, adj=0.03)
    tb = s.shapes.add_textbox(Pt(x + pad), Pt(y + pad - 4), Pt(w - 2 * pad), Pt(h - 2 * pad + 8))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
    for i, row in enumerate(rows):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.line_spacing = gap
        for t, col, bold in row or [(" ", BODY, False)]:
            r = p.add_run(); r.text = t
            f = r.font; f.size = Pt(size); f.bold = bold; f.color.rgb = RGBColor.from_string(col)
            rPr = r._r.get_or_add_rPr()
            for tag, face in (("a:latin", MONO), ("a:ea", "Noto Sans KR"), ("a:cs", MONO)):
                el = rPr.makeelement(qn(tag), {}); el.set("typeface", face); rPr.append(el)
    return tb


def fit(path, w, h):
    iw, ih = Image.open(path).size
    k = min(w / iw, h / ih)
    return iw * k, ih * k


def picture(s, path, x, y, w, h, frame=False):
    """(x,y,w,h) 안에 비율 유지, 가운데 위쪽 정렬."""
    pw, ph = fit(path, w, h)
    px = x + (w - pw) / 2
    p = s.shapes.add_picture(path, Pt(px), Pt(y), Pt(pw), Pt(ph))
    if frame:
        p.line.color.rgb = RGBColor.from_string(BORDER); p.line.width = Pt(0.75)
    return p, px, pw, ph


def set_run(s, sid, t):
    sh = next(x for x in s.shapes if x.shape_id == sid)
    p = sh.text_frame.paragraphs[0]
    p.runs[0].text = t
    for r in p.runs[1:]:
        r._r.getparent().remove(r._r)


def tag_text(s, old, new):
    for sh in s.shapes:
        if sh.has_text_frame and sh.text_frame.text == old:
            sh.text_frame.paragraphs[0].runs[0].text = new


def title(s, t):
    for sh in s.shapes:
        if sh.has_text_frame and sh.top < Pt(160) and sh.text_frame.paragraphs[0].runs \
                and sh.text_frame.paragraphs[0].runs[0].font.size and sh.text_frame.paragraphs[0].runs[0].font.size >= Pt(30):
            p = sh.text_frame.paragraphs[0]
            p.runs[0].text = t
            for r in p.runs[1:]:
                r._r.getparent().remove(r._r)
            return


img = lambda n: f"{CAP}\\{n}"
pres = lambda n: f"{HERE}\\{n}"

# ---------- 2 목차: 도구 오류 장을 뺐으므로 설명도 ----------
set_run(S[1], 19, "거부 시나리오 재제출, 탐색 비용")

# ---------- 5 거부: 코드 기록 한 장 ----------
s = S[4]
clear(s)
text(s, X0, 166, W0, 24, "Maison 11/14 실행의 실제 계획 제출 기록 (줄임)", size=13, color=MUTED)
K, N, G, R, M = "0B1736", "1D63ED", GREEN, RED, "8A96AD"
code(s, X0, 200, W0, 270, [
    [("AI → ", N, True), ("submit_plan", K, True), ("   S201  S202  S203  S204  S205  S206", K, False)],
    [("검사 ← ", R, True), ("거부", R, True), ("   S202.C2: rule effect-shown-elsewhere checks every item; use read items", R, False)],
    [("        ", K, False), ("오류 없는 시나리오는 받아 두었습니다: S201, S203, S204, S205, S206", G, True)],
    [("        ", K, False), ("다음 제출에는 고친 시나리오만 보내세요.", G, False)],
    [("AI → ", N, True), ("submit_plan", K, True), ("   S202", K, False), ("      # 고친 1개만 다시 보냄", M, False)],
    None,
    [("# 기존: 거부되면 S201~S206 6개를 모두 다시 작성", M, False)],
    [("# 지금: 오류 없는 5개는 보관, 고친 1개만 재제출", M, False)],
    [("#       대화가 중간에 끝나도 보관한 시나리오로 계획을 살림", M, False)],
], size=15.5, gap=1.4)
notes(s, "근거: explore.ts submit_plan(오류가 가리키지 않는 시나리오는 받아 둔다, 2026-10-28)과 maison8081-full-2026-11-14 explore.json의 실제 응답 문구. "
         "기록은 줄였다(응답의 withdraw 안내 등 생략). 측정: Maison 11/14 저장 실행에서 거부 뒤 보관 27개·다시 보낸 시나리오 3개, "
         "대화가 끝났을 때 받아 둔 시나리오로 계획을 살린 대화 5개(저장 실행 50개). 거부 횟수 자체는 줄지 않았다(Maison 거부 있던 대화 8/11 → 7/11).")

# ---------- 6 탐색 비용 표 ----------
s = S[5]
clear(s)
cols = [(74, 110), (184, 228), (424, 14), (450, 244), (706, 188)]
hy, rh = 168, 34
rbox(s, X0, hy, W0, 26 + rh * 5, adj=0.03)
box(s, X0 + 1, hy + 1, W0 - 2, 25, fill=CARD)
for (x, w), t in zip(cols, ["항목", "기존", "", "개선", "결과"]):
    text(s, x, hy, w, 26, t, size=12, color=NAVY, bold=True)
rows = [("계획 거부", "거부되면 계획 전체를 다시 작성", "거부된 시나리오만 고쳐 재제출", "보관 27 · 다시 보냄 3"),
        ("대화 종료", "제출 전에 끝나면 계획을 잃음", "받아 둔 시나리오로 계획을 살림", "대화 5개 계획 살림"),
        ("공통 앞부분", "대화마다 약 1.2만 토큰 새로 씀", "캐시로 다음 대화가 재사용", "캐시+접기 탐색 −8%"),
        ("이미 본 화면", "같은 메뉴·푸터를 매번 다시 보냄", "이미 본 영역은 한 줄로 접기 ↓", "화면 글자 −31%"),
        ("행동 횟수 상한", "모든 페이지 종류 25번", "단순 10 · 보통 25 · 복잡 30번", "합계는 거의 같음 ↓")]
for r, row in enumerate(rows):
    y = hy + 26 + r * rh
    if r:
        box(s, X0 + 1, y, W0 - 2, 1, fill=BORDER)
    text(s, cols[0][0], y, cols[0][1], rh, row[0], size=13, color=NAVY, bold=True)
    text(s, cols[1][0], y, cols[1][1], rh, row[1], size=12.5, color=BODY)
    text(s, cols[2][0], y, cols[2][1], rh, "→", size=13, color=BLUE, bold=True, align=C)
    text(s, cols[3][0], y, cols[3][1], rh, row[2], size=13, color=BLUE, bold=True)
    text(s, cols[4][0], y, cols[4][1], rh, row[3], size=13, color=GREEN, bold=True)
# 아래 왼쪽: 접기 예시(collapseSeen 실제 문구, Maison 11/16 v2 기록)
py = hy + 26 + rh * 5 + 12  # 376
ph = 520 - py
text(s, X0, py, 470, 20, "이미 본 화면 접기 — AI에게 보내는 화면 정보", size=12.5, color=NAVY, bold=True)
code(s, X0, py + 22, 470, ph - 22, [
    [("처음 볼 때: 머리말 메뉴 21줄을 그대로", M, False)],
    [("- banner [ref=e4]:", K, False)],
    [("  - navigation [ref=e5]:  - link \"Maison\" …  ", K, False), ("(21줄)", M, False)],
    [("같은 화면을 다시 볼 때: 한 줄로", M, False)],
    [("- banner [ref=e4] ", K, False), ("(이 대화에서 이미 본 것과 같은 21줄, ref 그대로 사용 가능. 펼치려면 snapshot ref=e4)", G, False)],
], size=10.5, pad=10, gap=1.15)
# 아래 오른쪽: 행동 횟수 전후 합계
rx, rw = X0 + 486, W0 - 486
text(s, rx, py, rw, 20, "행동 횟수 상한 전후 — 전체 합계", size=12.5, color=NAVY, bold=True)
rbox(s, rx, py + 22, rw, ph - 22, adj=0.04)
tc = [(rx + 12, 128), (rx + 140, 74), (rx + 214, 128)]
for (x, w), t in zip(tc, ["앱 (단순·보통·복잡)", "고정 25번", "차등 상한"]):
    text(s, x, py + 26, w, 20, t, size=10.5, color=MUTED, bold=True)
for i, (a, b, c) in enumerate([("집터 (5·5·11종)", "466번", "약 452번 (예상)"), ("Maison (1·10·0종)", "236번", "235번 (실측)")]):
    y = py + 48 + i * 26
    box(s, rx + 10, y - 1, rw - 20, 1, fill=BORDER)
    text(s, tc[0][0], y, tc[0][1], 26, a, size=11.5, color=NAVY, bold=True)
    text(s, tc[1][0], y, tc[1][1], 26, b, size=12, color=BODY)
    text(s, tc[2][0], y, tc[2][1], 26, c, size=12, color=BLUE, bold=True)
text(s, rx + 12, py + 102, rw - 24, 36, "단순 페이지에서 아낀 횟수를 복잡 페이지에 씀 → 합계는 비슷", size=10.5, color=BODY)
notes(s, "모두 코드에서 확인(qa/src). 계획 거부·대화 종료: explore.ts submit_plan 부분 수락과 held.partial·held.make(무료 측정: Maison 11/14 보관 27·다시 보냄 3, 저장 실행 50개 중 대화 5개 계획 살림). "
         "공통 앞부분: agent.ts system의 cache_control. 이미 본 화면: explore.ts collapseSeen이 이 대화에서 이미 보낸 것과 글자·ref까지 같은 영역(6줄 이상)을 "
         "'(이 대화에서 이미 본 것과 같은 N줄, ref 그대로 사용 가능. 펼치려면 snapshot ref=…)' 한 줄로 바꾼다. 예시는 Maison 11/16 v2 실행 기록의 머리말 영역. "
         "toolshop 같은 조건 유료 실행에서 캐시+접기로 탐색 $3.26→$3.00(−8%), 화면 글자 −31%는 무료 측정. "
         "행동 횟수 상한: explore.ts turnTier. 크롤 등급 집터 단순 5·보통 5·복잡 11, Maison 단순 1·보통 10. 집터 고정 466번 → 차등 약 452번(크롤 등급으로 계산한 예상), "
         "Maison 236 → 235번(11/14 → 11/16 v2 실제 실행, 등급으로 계산한 예상은 약 229). 예산 예약 줄은 사용자 요청으로 뺐다.")

# ---------- 9·10 입력 검증: 사진 위주 ----------
def photo_slide(s, path, head, marks, notes_):
    clear(s)
    pw, phh = 600, 337.5
    k = pw / 1280
    pic = s.shapes.add_picture(path, Pt(X0), Pt(170), Pt(pw), Pt(phh))
    pic.line.color.rgb = RGBColor.from_string(BORDER); pic.line.width = Pt(0.75)
    cx = X0 + pw + 20
    text(s, cx, 170, 896 - cx, 26, head, size=15, color=NAVY, bold=True)
    rbox(s, cx, 200, 64, 22, fill=CARD, line=None, adj=0.3, text="재현됨", size=11, color=BLUE)
    y = 238
    for i, (x1, y1, x2, y2, label, side) in enumerate(marks):
        b = box(s, X0 + x1 * k - 3, 170 + y1 * k - 3, (x2 - x1) * k + 6, (y2 - y1) * k + 6, line=RED, lw=2,
                shape=MSO_SHAPE.ROUNDED_RECTANGLE)
        b.adjustments[0] = 0.15
        if side == "l":
            circle(s, X0 + x1 * k - 26, 170 + (y1 + y2) / 2 * k - 9, 18, str(i + 1), fill=RED, size=10)
        else:
            circle(s, X0 + x2 * k - 6, 170 + y1 * k - 14, 18, str(i + 1), fill=RED, size=10)
        circle(s, cx, y + 2, 20, str(i + 1), fill=RED, size=10)
        text(s, cx + 28, y - 4, 896 - cx - 28, 46, label, size=12.5, color=BODY, anchor=MSO_ANCHOR.TOP)
        y += 62
    notes(s, notes_)


photo_slide(S[8], img("ms.png"), "Maison 회원가입", [
    (416, 664, 562, 688, "안내: '8자 이상 입력해 주세요'", "l"),
    (416, 613, 864, 661, "정확히 8자 abcd1234 입력", "tr"),
    (416, 318, 864, 372, "'8자 이상이어야 합니다' 오류로 가입 거부", "tr")],
    "사진: maison8081-full-2026-11-14 다시 실행(repro)의 S201 실패 화면. 쓰기 허용 + /_reset 시드 초기화로 실제 제출까지 검사(폼 시나리오 4→21, 잘못된 입력 검사 3→14). "
    "'8자 이상' 안내인데 정확히 8자를 거부, 다시 실행해 재현됨.")
photo_slide(S[9], img("ag.png"), "Agora 글쓰기", [
    (288, 165, 1256, 229, "제목 칸에 301자 입력", "tr"),
    (1203, 231, 1258, 249, "카운터 '301/300' — 300자 제한인데 받아들임", "l")],
    "사진: agora8001-2-2026-11-14 다시 실행(repro)의 S101.C2 검사 화면. 제목 300자 제한인데 301자를 받아들이고 카운터가 301/300, 다시 실행해 재현됨. "
    "UI 결함(고정 헤더가 제목을 가림 등) 화면 점검 7종 추가는 보고서 장에서 다룬다.")


# ---------- 12~14 보고서: 이전 ↔ 개선 비교 ----------
def compare(s, ttl, left, right, cap_l, cap_r, bottom, notes_):
    clear(s)
    title(s, ttl)
    cw, gap, cy, ch = 404, 24, 200, 288
    for i, (path, lab, col) in enumerate([(left, cap_l, MUTED), (right, cap_r, BLUE)]):
        x = X0 + i * (cw + gap)
        text(s, x + 4, 170, cw, 24, lab, size=13.5, color=col, bold=True)
        rbox(s, x, cy, cw, ch, line=BLUE if i else BORDER, lw=1.5 if i else 1, adj=0.03)
        picture(s, path, x + 10, cy + 10, cw - 20, ch - 20)
    text(s, X0, cy + ch + 8, W0, 26, bottom, size=13.5, color=NAVY, bold=True, align=C)
    notes(s, notes_)


compare(S[11], "발견 상세: 이전 → 개선", img("c-old-finding.png"), pres("ex-finding.png"),
        "이전 보고서 (11/14 생성기)", "개선 보고서 (11/16 생성기)",
        "같은 발견을 기대·실제 나란히 → 재현 순서 → 실패 화면 → 판단 근거 순으로",
        "두 그림 모두 같은 실행(Maison 11/14, maison8081-full)의 같은 발견(8자 비밀번호 거부). 왼쪽은 그 실행 당시 생성기가 만든 report.html, "
        "오른쪽은 11/16 생성기로 다시 만든 보고서(runs/preview-maison8081-full). 이전에는 실패한 검사마다 기대·실제 상자가 반복됐고, "
        "개선판은 발견 한 쪽에 요약(기대·실제)·재현 방법·검사 시점 화면·판단 기준을 순서대로 둔다.")
compare(S[12], "버그와 화면 점검 결함 나누기", img("c-old-mixed.png"), pres("ex-audit.png"),
        "이전: 버그 8 · UI 결함 32를 한 화면에", "개선: 화면 점검 결함은 별도 장(5장)",
        "버그 = 시나리오로 검사해 찾은 것  ·  화면 점검 결함 = 크롤링 중 브라우저가 계산한 것",
        "이전 보고서(Maison 11/14)는 첫 쪽 타일에 버그 8과 UI 결함 32(화면 판정 2·점검 30·개선 제안 44)를 함께 두고, 주요 발견 목록에 시각 판정 UI 결함도 섞었다. "
        "11/16 생성기(HANDOFF 64)는 버그 수를 시나리오 검사 발견만 센다(Maison 19 → 7). 크롤 중 계산한 링크 가림·글자 대비·깨진 링크는 "
        "AI 판정·시나리오가 없으므로 '5 화면 점검 결함'에 따로 적고, 데스크톱·모바일의 같은 대상은 한 항목으로 합친다(12 → 7항목).")
compare(S[13], "판단 보류: 이전 → 개선", img("c-old-hold.png"), pres("ex-hold.png"),
        "이전: 보류 사유별 검사 목록만", "개선: 항목마다 기대·실제·보류 이유·재현",
        "사람이 확인할 때 필요한 기대·실제·재현 방법·화면을 항목마다",
        "같은 실행(Maison 11/14)의 판단 보류 7건. 이전 보고서는 사유별로 검사 이름과 페이지만 표로 보였다. "
        "11/16 생성기는 보류 항목마다 기대 동작·실제 동작·보류 이유·재현 방법·검사 시점 화면을 붙인다.")

# ---------- 15 집터: 최근 로그인 실행 보고서 + 사용자가 채울 칸 ----------
s = S[14]
clear(s)
title(s, "로그인이 필요한 부동산 앱 검사")
text(s, X0, 166, W0, 22, "집터 8003 전체 검사 · 11/16 · 테스트 계정 로그인 상태 (jipteo8003-full)  — 개발 앱 결과", size=12.5, color=MUTED)
rbox(s, X0, 194, 486, 300, adj=0.03)
picture(s, img("c-jip.png"), X0 + 10, 204, 466, 280)
rx = X0 + 506
rw = 896 - rx
for i, (lab, val, col) in enumerate([("버그", "9건", BLUE), ("화면 점검 결함", "6건", BLUE), ("검사 시간 · 비용", "44분 · $13.14", NAVY)]):
    y = 194 + i * 40
    text(s, rx, y, 150, 34, lab, size=13.5, color=BODY)
    text(s, rx + 150, y, rw - 150, 34, val, size=17, color=col, bold=True)
box(s, rx, 318, rw, 1, fill=BORDER)
text(s, rx, 324, rw, 22, "성능 (직접 채우기)", size=12.5, color=MUTED, bold=True)
for i, lab in enumerate(["발견율", "이전 실행 대비", "놓친 버그"]):
    y = 350 + i * 46
    text(s, rx, y, 150, 38, lab, size=13.5, color=BODY)
    rbox(s, rx + 150, y + 2, rw - 150, 34, fill=CARD, line=None, adj=0.2, text="(          )", size=14, color=MUTED)
notes(s, "보고서: qa/runs/jipteo8003-full-2026-11-16T04-00-42-839Z/report.html 첫 쪽(테스트 계정 로그인, 쓰기 허용, 페이지 종류 21개 모두 계획). "
         "그 뒤의 jipteo8003-v2 실행은 로그인 페이지 시간 초과로 비로그인이라 쓰지 않았다. 집터 8003은 이제 개발 앱이므로 일반화 성능으로 말하지 않는다. "
         "빈칸(발견율·이전 대비·놓친 버그)은 발표자가 채운다.")

# ---------- PLANNING 번호: 7·8장을 빼서 4장 → 2장 ----------
tag_text(S[4], "PLANNING · 1/4", "PLANNING · 1/2")
tag_text(S[5], "PLANNING · 2/4", "PLANNING · 2/2")

# ---------- 7·8장 삭제 ----------
sld = prs.slides._sldIdLst
for i in (7, 6):  # 0부터: 수정2의 7·8장
    el = list(sld)[i]
    prs.part.drop_rel(el.get(qn("r:id")))
    sld.remove(el)

prs.save(OUT)
print("saved", OUT, len(prs.slides))
