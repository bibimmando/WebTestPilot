import sys
sys.path.insert(0, __file__.rsplit("\\", 1)[0] if "\\" in __file__ else ".")
from helpers import *
from pptx import Presentation
from pptx.util import Pt
from pptx.enum.shapes import MSO_SHAPE

SRC, OUT = sys.argv[1], sys.argv[2]
prs = Presentation(SRC)
S = list(prs.slides)  # 수정3 순서 1..16
YEL, LBLUE, MID = "F1C21B", "EDF5FF", "8D8D8D"
L = PP_ALIGN.LEFT


def clear(slide, keep_ids=(2, 3, 4)):
    """라벨·제목·부제(keep_ids)·쪽번호·진행 막대만 남긴다."""
    for s in list(slide.shapes):
        if s.name.startswith(("progress-", "Slide Number")) or s.shape_id in keep_ids:
            continue
        s._element.getparent().remove(s._element)


def text(slide, x, y, w, h, t, size=12, color=DARK, bold=False, align=L):
    return box(slide, x, y, w, h, text=t, size=size, color=color, bold=bold, align=align)


def hline(slide, x, y, w, color="E0E0E0"):
    return box(slide, x, y, w, 0.75, fill=color)


# ---------- 목차: 세로 줄글 ----------
toc = S[1]
clear(toc, keep_ids=(2, 3))
items = [("에이전트 워크플로우", "URL에서 보고서까지, 이번에 바뀐 단계"),
         ("입력 검증·UI 결함 탐지", "실제 제출까지 검사해 찾은 버그"),
         ("보고서 형식 개선", "버그 유형을 먼저, 화면 점검 결함은 따로"),
         ("탐색 비용 개선", "기존 → 개선, 코드 기준으로 정리"),
         ("새 사이트 검사와 탐색 오류 수정", "로그인이 필요한 앱, 도구 오류 원인"),
         ("멘토링·비용 평가", "피드백과 다음 방향"),
         ("기말까지 계획", "측정할 것과 남은 한계")]
y0, step = 116, 35
for i, (name, desc) in enumerate(items):
    y = y0 + i * step
    text(toc, 36, y, 40, step, f"{i+1:02d}", size=16, color=BLUE, bold=True)
    text(toc, 84, y, 280, step, name, size=17, bold=True)
    text(toc, 372, y, 312, step, desc, size=13, color=GRAY)
    if i < len(items) - 1:
        hline(toc, 36, y + step, 648)

# ---------- 워크플로우: 한 줄 흐름 + 개선 표시 ----------
wf = S[2]
clear(wf)
set_text(sh(wf, 4), "AI는 탐색·계획과 실패 분류, 코드는 실행·값 비교·재현 — 노란 번호가 중간발표 이후 바뀐 단계")
steps = [("코드", "사이트 분류", 1), ("AI + 코드", "탐색·계획", 2), ("코드", "고정 실행", 3), ("코드", "값 비교", None),
         ("AI + 코드", "실패 분류", None), ("코드", "재현 확인", None), ("코드", "보고서", 4)]
cw, gap, cy, ch = 80, (648 - 7 * 80) / 6, 124, 92
for i, (tag, name, mark) in enumerate(steps):
    x = 36 + i * (cw + gap)
    ai = tag.startswith("AI")
    box(wf, x, cy, cw, ch, fill=LBLUE if mark else LIGHT, line=BLUE if mark else None, lw=2,
        shape=MSO_SHAPE.ROUNDED_RECTANGLE)
    box(wf, x + 12, cy + 14, cw - 24, 15, fill=BLUE if ai else "FFFFFF", line=None if ai else BLUE, lw=0.75,
        text=tag, size=8, color="FFFFFF" if ai else BLUE, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
    text(wf, x, cy + 40, cw, 22, f"{i+1:02d}", size=10, color=MID, bold=True, align=PP_ALIGN.CENTER)
    text(wf, x, cy + 58, cw, 22, name, size=13, bold=True, align=PP_ALIGN.CENTER)
    if mark:
        box(wf, x + cw - 14, cy - 8, 22, 22, fill=YEL, text=str(mark), size=11, shape=MSO_SHAPE.OVAL)
    if i < len(steps) - 1:
        arrow_line(wf, x + cw + 2, cy + ch / 2, x + cw + gap - 2, cy + ch / 2, color=BLUE, w=1.25)
notes_ = [("사이트 분류", ["입력칸·폼·표 구조 수집", "→ 턴 상한의 근거"]),
          ("탐색·계획", ["거부 시나리오만 재제출", "캐시·차등 턴·오류 수정"]),
          ("고정 실행", ["쓰기 허용 + 초기화", "→ 실제 제출까지 검사"]),
          ("보고서", ["버그 유형별 개수 먼저", "화면 점검 결함 분리"])]
bw, bgap, by = 150, (648 - 4 * 150) / 3, 240
for k, (name, lines) in enumerate(notes_):
    x = 36 + k * (bw + bgap)
    box(wf, x, by, bw, 104, fill="FFFFFF", line="E0E0E0", lw=1, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
    box(wf, x + 12, by + 12, 20, 20, fill=YEL, text=str(k + 1), size=10, shape=MSO_SHAPE.OVAL)
    text(wf, x + 38, by + 12, bw - 46, 20, name, size=13, bold=True)
    text(wf, x + 10, by + 42, bw - 14, 20, lines[0], size=10.5)
    text(wf, x + 10, by + 64, bw - 14, 20, lines[1], size=10.5)
notes(wf, "근거: HANDOFF. ① (61) 11/12 사이트 구조 전처리: 페이지마다 입력칸·폼·공통 영역을 모음, (65) 차등 턴이 이 정보를 씀. "
          "② (40) 거부 시나리오만 재제출, (43) 규칙 형식 안내, (56) 공통 앞부분 캐시·이미 본 화면 접기, (65) 차등 턴·도구 오류 수정. "
          "③ (57)~(58) 쓰기 허용 + /_reset 시드 초기화로 실제 제출, (47) 행동 뒤 화면 점검. ④ (62)~(64) 유형·도메인별 버그 수, 화면 점검 결함 별도 장.")

# ---------- 탐색 비용: 기존 → 개선 (코드 기준) ----------
cs = S[6]
clear(cs, keep_ids=(2, 3))
set_text(sh(cs, 3), "탐색 비용: 기존 → 개선")
rows = [("계획 거부", "계획 전체를 다시 작성", "거부된 시나리오만 재제출", "단독 효과 측정 전", False),
        ("거부 사유", "거부의 약 60%가 형식 오류", "규칙마다 필요한 형식 안내", "측정 전", False),
        ("공통 앞부분", "대화마다 약 1.2만 토큰 새로 씀", "캐시로 다음 대화가 재사용", "캐시+접기 탐색 −8%", True),
        ("이미 본 화면", "같은 영역을 매번 다시 보냄", "한 줄로 접기 (11/16 복구)", "화면 글자 −31%", True),
        ("예산 예약", "바이트 기준, 실제의 2~3배", "앞 응답의 실제 토큰 기준", "같은 예산 11종 계획", True),
        ("일시 오류", "몇 초 재시도 뒤 대화 종료", "5·20·60초 뒤 다시 보냄", "측정 전", False),
        ("턴 상한", "모든 페이지 종류 25턴", "단순 10 · 보통 25 · 복잡 30", "단순 페이지 8~9턴", True),
        ("행동 결과", "'클릭함'만 → 화면 재요청", "바뀐 부분만 (+ ~ −)", "테스트 통과·측정 전", False)]
cols = [(36, 92), (128, 186), (338, 200), (548, 136)]
hy, rh = 104, 29
box(cs, 36, hy, 648, 24, fill="E0E0E0")
for (x, w), t in zip(cols, ["항목", "기존", "개선", "결과"]):
    text(cs, x + 10, hy, w - 10, 24, t, size=11, bold=True)
box(cs, 338, hy + 24, 200, rh * len(rows), fill=LBLUE)
for r, (item, old, new, res, measured) in enumerate(rows):
    y = hy + 24 + r * rh
    text(cs, cols[0][0] + 10, y, cols[0][1] - 10, rh, item, size=12, bold=True)
    text(cs, cols[1][0] + 10, y, cols[1][1] - 10, rh, old, size=11, color=GRAY)
    text(cs, 318, y, 20, rh, "→", size=12, color=BLUE, bold=True, align=PP_ALIGN.CENTER)
    text(cs, cols[2][0] + 10, y, cols[2][1] - 10, rh, new, size=12, color=BLUE, bold=True)
    if measured:
        text(cs, cols[3][0] + 10, y, cols[3][1] - 10, rh, res, size=11, color="0E6027", bold=True)
    else:
        box(cs, cols[3][0] + 10, y + 6, min(cols[3][1] - 14, 10 + 10 * len(res)), rh - 12, fill=LIGHT,
            text=res, size=9, color=GRAY, bold=False, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
    if r < len(rows) - 1:
        hline(cs, 36, y + rh, 648)
notes(cs, "모두 코드에서 확인(qa/src). 계획 거부: explore.ts submit_plan이 오류 없는 시나리오를 받아 두고 거부된 것만 다시 받음(10/28, HANDOFF 40). "
          "거부 사유: 재제출이 탐색 비용의 21%, 거부 약 60%가 형식 오류 → 규칙마다 형식 안내(11/03, 43). "
          "공통 앞부분: agent.ts system에 cache_control, 이미 본 화면: explore.ts collapseSeen. 두 가지를 함께 넣은 toolshop 같은 조건 유료 실행에서 탐색 $3.26→$3.00(−8%), "
          "화면 글자 −31%는 무료 측정(56). 접기는 ref 모양 f1e12 때문에 꺼져 있었고(Maison 11/14 접힌 줄 0) 11/16 정규식 수정으로 복구(Maison 접힌 영역 0→350). "
          "예산 예약: agent.ts reserve, 둘째 호출부터 앞 응답의 실제 토큰 기준(11/13). 예전엔 $6 중 $3.6만 쓰고 남은 종류를 시작 못 함 → 같은 예산으로 Maison 11종 모두 계획. "
          "일시 오류: sendRetrying 5·20·60초(11/14 세 실행이 같은 3초 사이 끊긴 일 뒤), 효과 측정 전. "
          "턴 상한: explore.ts turnTier, 마감 안내는 상한의 20%를 3~5턴으로(agent.ts). 집터 v2 단순 8~9턴. "
          "행동 결과: explore.ts after + screenDiff(같은 주소면 바뀐 요소만, 아니면 전체를 접어서). 전체 화면을 붙인 판에서는 행동 직후 화면 재요청 Maison 50→24였지만 비용 +14%, "
          "바뀐 부분만 붙이는 판은 단위 테스트만 통과, 유료 측정 전. 탐색이 비용의 약 90%인 구조는 그대로다.")

prs.save(OUT)
print("saved", OUT)
