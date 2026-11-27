# '턴' → '행동 횟수' 용어 변경 (_수정1 → _수정2)
import re, sys, copy
from pptx import Presentation
from pptx.util import Pt
SRC, OUT = sys.argv[1], sys.argv[2]
prs = Presentation(SRC)
S = prs.slides
T = {  # (장, shape_id): 새 글
    (2, 14): "페이지 구조로 AI 행동 횟수 나누기",
    (3, 65): "→ 행동 횟수 상한의 근거",
    (3, 70): "캐시·차등 행동 횟수·도구 오류",
    (4, 6): "페이지 구조로 AI 행동 횟수 나누기",
    (4, 9): "첫 제출 시점 (상한 25번)",
    (4, 10): "21번째",
    (4, 11): "'남은 5번' 안내 직후에 제출",
    (4, 14): "행동 횟수 상한이 곧 탐색 깊이",
    (4, 22): "차등 상한: 단순 10번 · 보통 25번 · 복잡 30번",
    (4, 23): "집터 적용: 단순 8~9번, 복잡은 대부분 26~28번",
    (6, 46): "행동 횟수 상한",
    (6, 47): "모든 페이지 종류 25번",
    (6, 49): "단순 10번 · 보통 25번 · 복잡 30번",
    (6, 50): "단순 페이지 8~9번",
    (7, 9): "집터 탐색 행동 466번 중 도구 오류",
    (8, 43): "행동마다 붙인 화면 때문에 행동 1번당 비용 증가 → '바뀐 부분만 붙이기'로 수정 (테스트 통과, 비용 측정 전)",
}
def shp(n, sid):
    return next(s for s in S[n - 1].shapes if s.shape_id == sid)
for (n, sid), t in T.items():
    p = shp(n, sid).text_frame.paragraphs[0]
    p.runs[0].text = t
    for r in p.runs[1:]:
        r._r.getparent().remove(r._r)
shp(6, 46).text_frame.paragraphs[0].runs[0].font.size = Pt(12.5)

# 4장: 제목 아래 한 번만 뜻풀이
title = shp(4, 6)
cap = copy.deepcopy(shp(4, 15)._element)
S[3].shapes._spTree.append(cap)
c = S[3].shapes[-1]
c.left, c.top, c.width = title.left, title.top + title.height + 2 * 12700, title.width
c.top = title.top + title.height
p = c.text_frame.paragraphs[0]
p.runs[0].text = "행동 횟수 = AI가 화면을 보고 한 번 조작하는 단위"
for r in p.runs[1:]:
    r._r.getparent().remove(r._r)
c._element.nvSpPr.cNvPr.set("id", str(max(s.shape_id for s in S[3].shapes) + 1))

NOTE = [  # 발표자 노트
    (r"차등 턴이", "차등 행동 횟수가"),
    (r"차등 턴", "차등 행동 횟수"),
    (r"턴 상한", "행동 횟수 상한"),
    (r"대화별 턴 (\d+~\d+)", r"대화별 행동 \1번"),
    (r"\(턴·예산\)", "(행동 횟수·예산)"),
    (r"(\d+(?:~\d+)?)턴마다", r"행동 \1번마다"),
    (r"(\d+(?:~\d+)?)턴", r"행동 \1번"),
    (r"턴당", "행동 1번당"),
]
for i, s in enumerate(S, 1):
    if not s.has_notes_slide:
        continue
    for p in s.notes_slide.notes_text_frame.paragraphs:
        for r in p.runs:
            t = r.text
            for a, b in NOTE:
                t = re.sub(a, b, t)
            r.text = t
left = [(i, sh.shape_id) for i, s in enumerate(S, 1) for sh in s.shapes if sh.has_text_frame and "턴" in sh.text_frame.text]
left += [(i, "note") for i, s in enumerate(S, 1) if s.has_notes_slide and "턴" in s.notes_slide.notes_text_frame.text]
assert not left, left
prs.save(OUT)
print("saved", OUT)
