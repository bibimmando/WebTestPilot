import copy, sys
sys.path.insert(0, __file__.rsplit("\\", 1)[0] if "\\" in __file__ else ".")
from helpers import *  # sh, delete, place, set_text, clone, box, arrow_line, notes, 색 상수
from pptx import Presentation
from pptx.util import Pt
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE

SRC, OUT, CROP = sys.argv[1], sys.argv[2], sys.argv[3]
prs = Presentation(SRC)
S = list(prs.slides)  # 수정2 순서 1..11
light = prs.slide_layouts.get_by_name("IBM_CONTENT")
YEL = "F1C21B"
SHAPE_TAGS = ("sp", "pic", "cxnSp", "grpSp")


def is_progress(e):
    c = e.find(".//" + qn("p:cNvPr"))
    return c is not None and c.get("name", "").startswith("progress-")


def new_from(src):
    """src 슬라이드의 도형(진행 막대 제외)을 그대로 옮긴 새 슬라이드."""
    s = prs.slides.add_slide(light)
    for ph in list(s.placeholders):
        ph._element.getparent().remove(ph._element)
    tree = s.shapes._spTree
    for e in src.shapes._spTree:
        if e.tag.split("}")[1] in SHAPE_TAGS and not is_progress(e):
            tree.append(copy.deepcopy(e))
    return s


def move(slide, pos):
    lst = prs.slides._sldIdLst
    for e in lst:
        if e.get(qn("r:id")) == prs.part.relate_to(slide.part, "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide"):
            lst.remove(e); lst.insert(pos, e); return


R = S[6]  # '다시 읽는 양' 슬라이드: 왼쪽 카드 + 오른쪽 3항목 틀


def card_slide(label, title, sub, head, big, small, items, note):
    s = new_from(R)
    set_text(sh(s, 2), label); set_text(sh(s, 3), title); set_text(sh(s, 4), sub)
    set_text(sh(s, 6), head); set_text(sh(s, 7), big); set_text(sh(s, 8), small)
    for (t_id, d_id), (t, d) in zip(((10, 11), (14, 15), (18, 19)), items):
        set_text(sh(s, t_id), t); set_text(sh(s, d_id), d)
    notes(s, note)
    return s


# ---------- 새 1: 집터 검사 ----------
n1 = card_slide(
    "05  새 사이트 검사", "로그인이 필요한 부동산 앱 검사",
    "집터(개발 앱): 이메일 → 계속 → 비밀번호의 2단계 로그인 지원 추가",
    "집터 전체 검사에서 찾은 버그", "9건", ["입력 검증 3 · 기능 2 · UI 4", "44분 · 페이지 종류 21개 모두 계획"],
    [("대출 계산", "경기 규제지역인데 LTV 40%가 적용되지 않음"),
     ("금리 비교 → 대출 계산", "금액·기간이 다음 화면으로 넘어가지 않음"),
     ("메시지함", "안 읽은 메시지 수가 바로 바뀌지 않음")],
    "근거: docs/HANDOFF.md (65), runs/jipteo8003-full-2026-11-16T04-00-42-839Z. 집터 8003은 사용자 요청으로 검사해 이제 개발 앱이다(미사용 평가 앱 아님). "
    "2단계 로그인은 앱 설정 login.next(아이디 뒤 누를 버튼)로 지원. 44분 $13.14, 페이지 종류 21개 모두 계획, 버그 9(입력 3·기능 2·UI 4), 화면 점검 결함 6, 미판정 22.")

# ---------- 새 2: 탐색 도구 오류 ----------
n2 = card_slide(
    "05  탐색 도구 오류 수정", "도구 오류의 원인은 구현 문제",
    "사이트별 분기 없이 일반 규칙으로 수정 · 실패 안내도 실제로 되는 방법만 권하도록",
    "집터 탐색 466턴 중 도구 오류", "215", ["대상 고정 실패 122", "화면이 바뀐 뒤 옛 ref 68"],
    [("행동 결과가 '클릭함'뿐", "→ 행동 결과에 바뀐 화면을 함께 돌려줌"),
     ("목록·표·같은 글자 값 고정 실패", "→ 근처 제목·같은 열·라벨 영역으로 고정"),
     ("ref 모양 때문에 화면 접기 꺼짐", "→ 정규식 수정 (Maison 접힌 줄이 0이었음)")],
    "근거: HANDOFF (65), runs/tool-errors.mts·compare-runs.mts. 원인 6가지: ① 클릭 결과가 '클릭함'뿐이라 옛 ref 사용 ② 이름 없는 목록이 머리말 메뉴 목록과 섞여 묶음 고정 실패 "
    "③ 표의 칸을 고정할 방법 없음 ④ 라벨 옆 같은 글자 값 구분 불가 ⑤ 실패 안내가 안 되는 방법(group:true)을 권함 ⑥ ref 모양(f1e12) 때문에 이미 본 화면 접기가 꺼져 있었음. "
    "옛 ref 수는 compare-runs 기준 68(tool-errors 분류로는 61).")

# ---------- 새 3: 턴 상한과 차등 턴 ----------
n3 = card_slide(
    "05  탐색 비용 원인", "턴 상한이 곧 탐색 깊이",
    "비용의 약 90%가 탐색(Maison 88%, 집터 94%) — 모델은 턴 상한까지 쓰고 제출",
    "첫 제출 턴 (상한 25턴)", "21턴", ["'남은 5턴' 안내 직후에 제출", "집터 15/21 · Maison 10/11 대화"],
    [("요약 압축은 채택하지 않음", "캐시 읽기는 비용의 25%뿐, ref·원문 인용 손실"),
     ("차등 턴: 페이지 종류별 상한", "단순 10 · 보통 25 · 복잡 30 (크롤 정보로 판단)"),
     ("집터 적용 결과", "단순 8~9턴 · 복잡은 대부분 26~28턴 사용")],
    "근거: HANDOFF (65), runs/cost-detail.mts, compare-runs.mts. Opus 탐색 비용 비중: Maison 11/14 $4.99/$5.65, 집터 $12.40/$13.14. 차등 전 대화별 턴 20~24. "
    "단순 = 입력칸·조작 2개 이하·표·본문 링크·전용 GET 요청 모두 없음, 복잡 = 입력칸 5+ 또는 폼 2+ 또는 표+조작 3+. "
    "차등 적용 실행(집터 v2): 단순 8,9,8,9 / 보통 18~24 / 복잡 19~28(8개 중 7개가 26~28).")

# ---------- 새 4: 수정 전후 비교 (표) ----------
n4 = new_from(S[5])  # 라벨·제목·부제·쪽번호만 쓰고 나머지는 지움
keep = {2, 3, 4}
for e in list(n4.shapes._spTree):
    c = e.find(".//" + qn("p:cNvPr"))
    if e.tag.split("}")[1] in SHAPE_TAGS and c is not None and int(c.get("id")) not in keep and not c.get("name", "").startswith("Slide Number"):
        n4.shapes._spTree.remove(e)
set_text(sh(n4, 2), "05  수정 전후 비교")
set_text(sh(n4, 3), "낭비는 줄고, 발견은 유지")
set_text(sh(n4, 4), "개발 앱 2개(Maison·집터)를 같은 옵션으로 1회씩 실행한 결과")
rows = [("지표", "Maison", "집터"),
        ("도구 오류", "87 → 78", "215 → 96"),
        ("대상 고정 실패", "38 → 41", "122 → 40"),
        ("옛 ref 사용", "32 → 20", "68 → 39"),
        ("행동 직후 화면 재요청", "50 → 24", "108 → 54"),
        ("접힌 화면 영역", "0 → 350", "16 → 1217"),
        ("발견", "기존 7종 모두 다시 찾음", "비교 불가 (로그인 실패)"),
        ("탐색 비용", "+14%", "+27%")]
cols = [(36, 220), (262, 210), (478, 206)]
for r, row in enumerate(rows):
    y = 120 + r * 24
    if r == 0:
        box(n4, 36, y, 648, 24, fill="E0E0E0")
    elif r % 2 == 0:
        box(n4, 36, y, 648, 24, fill=LIGHT)
    for c, ((x, w), t) in enumerate(zip(cols, row)):
        col = DARK
        if r == len(rows) - 1 and c:
            col = "A2191F"
        box(n4, x + 10, y, w - 10, 24, text=t, size=12, color=col, bold=(r == 0 or c == 0),
            align=PP_ALIGN.LEFT)
box(n4, 36, 320, 648, 40, fill="EDF5FF")
box(n4, 50, 320, 630, 40, align=PP_ALIGN.LEFT, size=13, color=BLUE,
    text="행동마다 붙인 화면 때문에 턴당 비용 증가 → '바뀐 부분만 붙이기'로 수정 (테스트·비용 측정 전)")
notes(n4, "근거: runs/compare-runs.mts (Maison 11/14 → 11/16 v2, 집터 11/16 → 11/16 v2), HANDOFF (65). 같은 옵션 1회씩이라 우연 변동을 배제하지 못한다. "
          "Maison: 보류 7→3, 기존 버그 7종 모두 다시 찾음, 비용 $5.65→$6.46. 대상 고정 실패는 38→41로 줄지 않았고 원인 미확인. "
          "집터 v2는 동시 실행 중 로그인 페이지 시간 초과로 비로그인 상태였다 → 발견 수 비교 불가. 비용 $13.14→$16.70. "
          "바뀐 부분만 붙이기(+ 새로 생김 / ~ 바뀜 / - 사라짐)는 구현했지만 유료 재측정 전이다. 일반화 개선으로 주장하지 않는다.")

# ---------- 새 5: 다음 단계 (멘토링 왼쪽 목록 틀) ----------
n5 = new_from(S[7])
for sid in (18, 19) + tuple(s.shape_id for s in n5.shapes if s.shape_id > 23 and not s.name.startswith("Slide Number")):
    try:
        delete(n5, sid)
    except KeyError:
        pass
set_text(sh(n5, 2), "07  기말까지 계획")
set_text(sh(n5, 3), "탐색 개선의 다음 단계")
set_text(sh(n5, 4), "지금 결과는 개발 앱 2개에서 1회씩 — 미사용 앱으로 따로 확인")
set_text(sh(n5, 5), "다음 단계")
for sid in (5, 6, 9, 12, 15):
    sh(n5, sid).width = Pt(648)
for sid, t in zip((8, 11, 14, 17), ["'바뀐 부분만 붙이기' 효과 측정 (구현 완료, 측정 전)",
                                    "제출 시점 앞당기기: 완료 조건을 미리 안내",
                                    "미사용 앱(집터 8002)으로 일반화 확인",
                                    "남은 한계: 큰 표의 칸 하나 고정 등"]):
    sh(n5, sid).width = Pt(608); set_text(sh(n5, sid), t)
notes(n5, "다음 계획(HANDOFF 65): 바뀐 부분만 붙이기의 유료 재측정, 턴 상한은 유지하되 완료 조건을 미리 안내해 제출을 앞당기는 방향(외부 모델 의견 참고), "
          "집터 8002는 아직 보지 않은 앱이라 일반화 확인에 쓴다. 대출 결과처럼 큰 표의 칸 하나를 고정하는 것은 남은 한계.")

# ---------- 기존 슬라이드 고치기 ----------
# 보고서: 오른쪽을 지금 생성기 결과로 교체
s = S[4]
pic = sh(s, 25); x, y, w = pic.left, pic.top, pic.width
pic._element.getparent().remove(pic._element)
for e in [x_ for x_ in s.shapes if x_.shape_type == 1 and x_.auto_shape_type == MSO_SHAPE.ROUNDED_RECTANGLE]:
    e._element.getparent().remove(e._element)
newpic = s.shapes.add_picture(CROP, x, Pt(160), width=w)
ih = newpic.height / 12700
box(s, 390, 160 + ih * 0.36, 298, ih * 0.66, line=YEL, lw=2.5, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
box(s, 520, 160 + ih + 8, 168, 18, fill=YEL, text="버그 7 · 화면 점검 결함은 따로", size=10,
    shape=MSO_SHAPE.ROUNDED_RECTANGLE)
s.notes_slide.notes_text_frame.text += (" [11/16 갱신] 오른쪽은 11/16 보고서 형식(Maison 11/14 실행 재생성). AI 판정이 아닌 화면 점검 결함(링크 가림·글자 대비 등)은 "
                                        "버그 수에서 빼고 별도 5장에, 데스크톱·모바일 중복은 한 항목으로: 버그 19 → 7, 화면 점검 결함 12 → 7항목. 근거 HANDOFF (64).")

# 절 번호: 멘토링·비용 05→06, 계획 06→07
for sl in (S[7], S[8]):
    t = sh(sl, 2); set_text(t, t.text_frame.text.replace("05", "06", 1))
for sl in (S[9], S[10]):
    t = sh(sl, 2); set_text(t, t.text_frame.text.replace("06", "07", 1))

# 목차: 7개
toc = S[1]
for e in [x_ for x_ in toc.shapes if x_.shape_id > 3 and not x_.name.startswith(("progress-", "Slide Number"))]:
    e._element.getparent().remove(e._element)
items = ["에이전트 흐름", "입력 검증·UI 결함", "보고서 형식 개선", "탐색 비용 개선",
         "새 사이트·탐색 오류", "멘토링·비용 평가", "기말까지 계획"]
wf = S[2]
for i, name in enumerate(items):
    cx, cy = 36 + (i % 4) * 166, 130 + (i // 4) * 104
    clone(toc, sh(wf, 11), cx, cy, 150, 92)
    clone(toc, sh(wf, 12), cx + 14, cy + 14, 120, 18, f"{i+1:02d}", size=14, color=BLUE, bold=True)
    clone(toc, sh(wf, 13), cx + 14, cy + 38, 126, 46, name, size=14, color=DARK, bold=True)

# 순서: 7번(다시 읽는 양) 뒤에 n1~n4, 멘토링·비용 뒤에 n5
for k, sl in enumerate((n1, n2, n3, n4)):
    move(sl, 7 + k)
move(n5, 13)

# 진행 막대를 15칸으로 다시 그림 (표지 제외)
slides = list(prs.slides)
N = len(slides) - 1
for idx, sl in enumerate(slides[1:], start=1):
    for e in [x_ for x_ in sl.shapes if x_.name.startswith("progress-")]:
        e._element.getparent().remove(e._element)
    for k in range(1, N + 1):
        col = "8C8C8C" if k < idx else BLUE if k == idx else "E0E0E0"
        b = box(sl, 240 + (k - 1) * 16.4, 378, 13, 3, fill=col)
        b.name = f"progress-{k}"

prs.save(OUT)
print("saved", OUT, "slides", len(slides))
