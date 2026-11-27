"""_수정5 → _수정6: 6장 표만·용어(재작성/보관), 13장 삭제, 스킬 장을 향후 계획으로 묶기, 계획 장 문구.
python edit_s6.py <수정5> <출력> <헬퍼 폴더>"""
import sys
from pptx import Presentation
from pptx.util import Pt
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN

SRC, OUT, HELP = sys.argv[1:4]
sys.path.insert(0, HELP)
import helpers
from helpers import box, notes, qn
helpers.FONT = "Noto Sans KR"
BLUE, NAVY, BODY, MUTED = "1D63ED", "0B1736", "33415C", "6B7A99"
CARD, BORDER, WHITE, GREEN = "EAF1FD", "D6E2F7", "FFFFFF", "0E7A3E"
L, C = PP_ALIGN.LEFT, PP_ALIGN.CENTER
X0, W0 = 64, 832

prs = Presentation(SRC)
S = list(prs.slides)


def rbox(s, x, y, w, h, fill=WHITE, line=BORDER, lw=1, adj=0.06, **kw):
    b = box(s, x, y, w, h, fill=fill, line=line, lw=lw, shape=MSO_SHAPE.ROUNDED_RECTANGLE, **kw)
    b.adjustments[0] = adj
    return b


def text(s, x, y, w, h, t, size=14, color=BODY, bold=False, align=L, anchor=MSO_ANCHOR.MIDDLE):
    b = box(s, x, y, w, h, text=t, size=size, color=color, bold=bold, align=align)
    b.text_frame.vertical_anchor = anchor
    return b


def circle(s, x, y, d, label, size=12):
    return box(s, x, y, d, d, fill=BLUE, text=label, size=size, color=WHITE, shape=MSO_SHAPE.OVAL)


def sid(s, i):
    return next(x for x in s.shapes if x.shape_id == i)


def settext(s, i, t, expect=None):
    sh = sid(s, i)
    if expect is not None:
        assert sh.text_frame.text == expect, (i, sh.text_frame.text)
    p = sh.text_frame.paragraphs[0]
    p.runs[0].text = t
    for r in p.runs[1:]:
        r._r.getparent().remove(r._r)


def drop(s, *ids):
    for i in ids:
        e = sid(s, i)._element
        e.getparent().remove(e)


# ---------- 5장: 이후 갈래를 '재작성 → 보관' 순서로 ----------
s = S[4]
a, b, c = sid(s, 31), sid(s, 32), sid(s, 33)
assert (a.text_frame.text, b.text_frame.text, c.text_frame.text) == ("S1 보관", "S3 보관", "S2만 재작성")
c.left, a.left, b.left = Pt(458), Pt(570), Pt(682)
settext(s, 34, "재작성 1개 · 보관 2개 — 보관한 S1·S3은 대화가 끝나도 계획에 남음",
        "1개만 다시 보냄 · 보관한 S1·S3은 대화가 끝나도 계획에 남음")
settext(s, 27, "고칠 필요 없는 S1·S3까지 다시 씀 → 재작성 3개", "고칠 필요 없는 S1·S3까지 다시 보냄 → 3개")

# ---------- 6장: 표만, 크게 ----------
s = S[5]
for sh in list(s.shapes):
    if sh.top >= Pt(160):
        sh._element.getparent().remove(sh._element)
cols = [(80, 126), (206, 214), (420, 22), (446, 236), (690, 200)]
hy, hh, rh = 170, 32, 64
rbox(s, X0, hy, W0, hh + rh * 5, adj=0.03)
box(s, X0 + 1, hy + 1, W0 - 2, hh - 1, fill=CARD)
for (x, w), t in zip(cols, ["항목", "기존", "", "개선", "결과"]):
    text(s, x, hy, w, hh, t, size=13, color=NAVY, bold=True)
rows = [("계획 거부", "거부되면 계획 전체를 다시 작성", "거부된 시나리오만 고쳐 재제출", "재작성 3개 · 보관 27개", "오류 난 시나리오만 다시 씀"),
        ("대화 종료", "제출 전에 끝나면 계획을 잃음", "보관한 시나리오로 계획을 살림", "대화 5개 계획 살림", "저장 실행 50개 기준"),
        ("공통 앞부분", "대화마다 약 1.2만 토큰 새로 씀", "캐시로 다음 대화가 재사용", "탐색 비용 −8%", "캐시+중복 생략, 같은 조건 비교"),
        ("이미 본 화면", "같은 메뉴·푸터를 매번 다시 보냄", "이미 본 영역은 '앞과 같음' 한 줄로", "화면 글자 −31%", "AI에게 보내는 화면 정보"),
        ("행동 횟수 상한", "모든 페이지 종류 25번", "단순 10 · 보통 25 · 복잡 30번", "합계는 거의 같음", "집터 466→약 452 · Maison 236→235")]
for r, (item, old, new, res, sub) in enumerate(rows):
    y = hy + hh + r * rh
    if r:
        box(s, X0 + 1, y, W0 - 2, 1, fill=BORDER)
    text(s, cols[0][0], y, cols[0][1], rh, item, size=15, color=NAVY, bold=True)
    text(s, cols[1][0], y, cols[1][1], rh, old, size=13.5, color=BODY)
    text(s, cols[2][0], y, cols[2][1], rh, "→", size=15, color=BLUE, bold=True, align=C)
    text(s, cols[3][0], y, cols[3][1], rh, new, size=14.5, color=BLUE, bold=True)
    text(s, cols[4][0], y + 10, cols[4][1], 26, res, size=15, color=GREEN, bold=True)
    text(s, cols[4][0], y + 34, cols[4][1], 20, sub, size=11, color=MUTED)
notes(s, "모두 코드에서 확인(qa/src). 계획 거부: explore.ts submit_plan 부분 수락. Maison 11/14 저장 실행에서 거부된 뒤 오류 난 시나리오만 다시 쓴 것(재작성) 3개, "
         "받아 둔 것(보관) 27개. 대화 종료: held.partial·held.make, 저장 실행 50개 중 대화 5개가 보관한 시나리오로 계획을 살림. "
         "공통 앞부분: agent.ts system의 cache_control. 이미 본 화면(중복 생략): explore.ts collapseSeen이 이 대화에서 이미 보낸 것과 글자·ref까지 같은 영역을 "
         "'(이 대화에서 이미 본 것과 같은 N줄, ref 그대로 사용 가능. 펼치려면 snapshot ref=…)' 한 줄로 바꾼다. "
         "toolshop 같은 조건 유료 실행에서 캐시+중복 생략으로 탐색 $3.26→$3.00(−8%), 화면 글자 −31%는 무료 측정. "
         "행동 횟수 상한: explore.ts turnTier. 크롤 등급 집터 단순 5·보통 5·복잡 11, Maison 단순 1·보통 10. 집터 고정 466번 → 차등 약 452번(예상), "
         "Maison 236 → 235번(11/14 → 11/16 v2 실제 실행).")

# ---------- 2장 목차: 새 사이트 검사 줄 빼고 계획 줄 이름 ----------
s = S[1]
settext(s, 31, "06", "06"); settext(s, 32, "멘토링·비용 평가", "새 사이트 검사"); settext(s, 33, "피드백과 다음 방향", "로그인이 필요한 부동산 앱")
settext(s, 35, "07", "07"); settext(s, 36, "향후 계획", "멘토링·비용 평가"); settext(s, 37, "점검 안내 스킬 보강, 기능명세서, 테스트 대상·보고서", "피드백과 다음 방향")
drop(s, 38, 39, 40, 41)

# ---------- 16장 스킬 → 향후 계획 1/3 ----------
s = S[15]
settext(s, 3, "PLAN · 1/3", "SKILL FILE")
settext(s, 6, "점검 안내 스킬: 적용 → 보강", "스킬 파일 생성 및 적용")
settext(s, 9, "스킬 파일 생성 (적용 완료)", "스킬 파일 생성")
settext(s, 22, "적용: 필요한 유형만 읽기 (적용 완료)", "적용: 필요한 유형만 읽기")
drop(s, 27, 28, 29, 30)
x3 = X0 + 424
circle(s, x3, 322, 22, "3", size=11)
text(s, x3 + 30, 320, 300, 26, "보강 계획", size=15, color=NAVY, bold=True)
rbox(s, x3, 352, W0 - 424, 170, fill=CARD, line=BLUE, lw=1.5, adj=0.04)
for k, (t, sub) in enumerate([
        ("테스트 페이지·상용 사이트 시험에서 놓친 점검을 유형별 안내에 보강", None),
        ("한 번도 읽히지 않은 안내 점검", "screen: 저장 실행 3개에서 0번"),
        ("안내를 바꿀 때마다 같은 조건으로 발견·비용 비교", None)]):
    y = 366 + k * 52
    text(s, x3 + 14, y, W0 - 424 - 28, 26, "· " + t, size=12.5, color=NAVY, bold=True, anchor=MSO_ANCHOR.TOP)
    if sub:
        text(s, x3 + 26, y + 24, W0 - 424 - 40, 20, sub, size=11, color=MUTED, anchor=MSO_ANCHOR.TOP)
notes(s, "현재 상태: 점검 안내 스킬 qa/prompts/guides.md(기능 유형 6개, 사이트별 내용 없음)와 explore.ts의 read_guide 도구는 이미 적용됐다(커밋 cbb0ff9). "
         "출처는 공개 자료 두 개(Apache-2.0): agent-browser dogfood 스킬의 Issue Taxonomy·Exploration Checklist, Playwright Test Agents planner. "
         "호출 수(저장 실행의 탐색 기록에서 무료로 셈): 집터 11/16 로그인 실행 19번(form 6·list 5·dialog 3·navigation 3·flow 2), "
         "Maison 11/14 12번, Agora 11/14 10번. screen은 세 실행 모두 0번. 보강 계획은 앞으로 할 일이며 효과는 아직 측정하지 않았다.")

# ---------- 17장 PLAN 2/3 ----------
settext(S[16], 3, "PLAN · 2/3", "PLAN · 1/2")

# ---------- 18장 PLAN 3/3 ----------
s = S[17]
settext(s, 3, "PLAN · 3/3", "PLAN · 2/2")
settext(s, 6, "테스트 대상 확대와 보고서 개편", "테스트 페이지 생성과 보고서 가독성 개선")
for sh in list(s.shapes):
    if sh.top >= Pt(160):
        sh._element.getparent().remove(sh._element)
cards = [("1", "테스트 페이지 생성", "프로그램 개발은 거의 완료",
          [("여러 종류의 테스트 페이지를 만들어 검증", None), ("비용이 적게 들도록 페이지를 간단하게", None),
           ("페이지마다 기능명세서도 함께 작성", None), ("상용 사이트도 읽기 전용으로 시험 예정", "쓰기·제출이 필요한 입력 검증만 빼고 검사")]),
         ("2", "보고서 가독성 개선", "사용자가 읽기 편하게 추가 개편",
          [("보고서 후반부(정리가 덜 된 부분)를 중점 개편", None),
           ("실행한 테스트 스크립트를 보고서에 담아 재사용", "재사용은 프로젝트의 장점이지만 보고서에는 아직 구현되지 않음")])]
for i, (n, ttl, lead, items) in enumerate(cards):
    x = X0 + i * 424
    rbox(s, x, 172, 408, 246, fill=CARD if i else WHITE, line=None if i else BORDER, adj=0.05)
    circle(s, x + 24, 190, 28, n)
    text(s, x + 62, 188, 330, 32, ttl, size=19, color=NAVY, bold=True)
    text(s, x + 24, 230, 370, 28, lead, size=15.5, color=BLUE, bold=True)
    y = 270
    for t, sub in items:
        tb = text(s, x + 24, y, 370, 48 if len(t) > 28 else 26, "· " + t, size=14, color=BODY, anchor=MSO_ANCHOR.TOP)
        y += 50 if len(t) > 28 else 32
        if sub:
            text(s, x + 36, y - 6, 358, 20, sub, size=11.5, color=MUTED, anchor=MSO_ANCHOR.TOP)
            y += 20
rbox(s, X0, 432, W0, 42, adj=0.25)
circle(s, X0 + 18, 444, 18, "i", size=10)
text(s, X0 + 48, 432, W0 - 64, 42, "최종 계획: 비용·시간·탐지 결과를 함께 비교하고, 개선된 보고서로 제시", size=13, color=NAVY, bold=True)
notes(s, "테스트 페이지: 프로그램 개발은 거의 끝났고, 앞으로 여러 테스트 페이지를 비용이 적게 들도록 간단하게 만든다. "
         "상용 사이트: 문제가 없는 상용 사이트라도 쓰기·제출이 필요한 입력 검증만 빼면(읽기 전용) 검사해도 문제가 없으므로 시험해 볼 계획. "
         "보고서: 결론 먼저·증거 바로 확인은 지금 보고서에 이미 있다. 정리가 덜 된 후반부(부록 등)를 중점 개편하고, "
         "실행한 테스트 스크립트를 보고서에 보여 주어 다음 실행에 다시 쓸 수 있게 한다(재사용은 프로젝트의 장점이지만 보고서에서는 아직 제대로 구현되지 않음).")

# ---------- 13장 삭제 ----------
sld = prs.slides._sldIdLst
el = list(sld)[12]
assert any(sh.has_text_frame and sh.text_frame.text == "로그인이 필요한 부동산 앱 검사" for sh in S[12].shapes)
prs.part.drop_rel(el.get(qn("r:id")))
sld.remove(el)

prs.save(OUT)
print("saved", OUT, len(prs.slides))
