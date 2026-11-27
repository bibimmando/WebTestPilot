import copy, sys
from pptx import Presentation
from pptx.util import Pt
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.oxml.ns import qn

SRC, OUT = sys.argv[1], sys.argv[2]
prs = Presentation(SRC)
S = list(prs.slides)  # 원래 순서 1..10
FONT = "IBM Plex Sans KR"
BLUE, DARK, GRAY, LIGHT = "0F62FE", "161616", "525252", "F4F4F4"


def sh(slide, sid):
    for s in slide.shapes:
        if s.shape_id == sid:
            return s
    raise KeyError(sid)


def delete(slide, *sids):
    for sid in sids:
        e = sh(slide, sid)._element
        e.getparent().remove(e)


def next_id(slide):
    return max([s.shape_id for s in slide.shapes] + [1]) + 1


def place(shape, x, y, w=None, h=None):
    shape.left, shape.top = Pt(x), Pt(y)
    if w is not None:
        shape.width = Pt(w)
    if h is not None:
        shape.height = Pt(h)


def style_run(r, size=None, color=None, bold=None):
    f = r.font
    if size:
        f.size = Pt(size)
    if color:
        f.color.rgb = RGBColor.from_string(color)
    if bold is not None:
        f.bold = bold
    rPr = r._r.get_or_add_rPr()
    for tag in ("a:latin", "a:ea", "a:cs"):
        el = rPr.find(qn(tag))
        if el is None:
            el = rPr.makeelement(qn(tag), {})
            rPr.append(el)
        el.set("typeface", FONT)


def set_text(shape, lines, size=None, color=None, bold=None):
    """첫 문단·첫 run 서식을 살려 줄마다 문단을 만든다."""
    if isinstance(lines, str):
        lines = [lines]
    tf = shape.text_frame
    ps = tf.paragraphs
    for p in ps[1:]:
        p._p.getparent().remove(p._p)
    p0 = ps[0]
    runs = p0.runs
    for r in runs[1:]:
        r._r.getparent().remove(r._r)
    if not runs:
        p0.add_run()
    p0.runs[0].text = lines[0]
    style_run(p0.runs[0], size, color, bold)
    for line in lines[1:]:
        np_ = copy.deepcopy(p0._p)
        tf._txBody.append(np_)
    for p, line in zip(tf.paragraphs, lines):
        p.runs[0].text = line


def clone(slide, src, x, y, w, h, text=None, **kw):
    e = copy.deepcopy(src._element)
    e.find(".//" + qn("p:cNvPr")).set("id", str(next_id(slide)))
    slide.shapes._spTree.append(e)
    new = slide.shapes[-1]
    place(new, x, y, w, h)
    if text is not None:
        set_text(new, text, **kw)
    return new


def box(slide, x, y, w, h, fill=None, line=None, text=None, size=12, color=DARK, bold=True,
        shape=MSO_SHAPE.RECTANGLE, lw=1.25, align=PP_ALIGN.CENTER):
    s = slide.shapes.add_shape(shape, Pt(x), Pt(y), Pt(w), Pt(h))
    st = s._element.find(qn("p:style"))
    if st is not None:
        s._element.remove(st)
    if fill:
        s.fill.solid(); s.fill.fore_color.rgb = RGBColor.from_string(fill)
    else:
        s.fill.background()
    if line:
        s.line.color.rgb = RGBColor.from_string(line); s.line.width = Pt(lw)
    else:
        s.line.fill.background()
    if text is not None:
        tf = s.text_frame
        tf.margin_left = tf.margin_right = Pt(2)
        tf.margin_top = tf.margin_bottom = Pt(0)
        tf.vertical_anchor = MSO_ANCHOR.MIDDLE
        tf.word_wrap = True
        p = tf.paragraphs[0]; p.alignment = align
        r = p.add_run(); r.text = text
        style_run(r, size, color, bold)
    return s


def arrow_line(slide, x1, y1, x2, y2, color=GRAY, w=1.5):
    c = slide.shapes.add_connector(1, Pt(x1), Pt(y1), Pt(x2), Pt(y2))
    st = c._element.find(qn("p:style"))
    if st is not None:
        c._element.remove(st)
    c.line.color.rgb = RGBColor.from_string(color); c.line.width = Pt(w)
    ln = c.line._get_or_add_ln()
    ln.append(ln.makeelement(qn("a:tailEnd"), {"type": "triangle", "w": "med", "len": "med"}))
    return c


def notes(slide, text):
    slide.notes_slide.notes_text_frame.text = text


# ---------- 1. 표지: 밝은 톤, 회색 부제·목차 카드 제거 ----------
s1 = S[0]
light = prs.slide_layouts.get_by_name("IBM_CONTENT")
for rel in s1.part.rels.values():
    if rel.reltype.endswith("/slideLayout"):
        rel._target = light.part
delete(s1, 4, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 5, 6, 7, 8, 9, 10, 11, 24, 26, 27)
lab, ttl = sh(s1, 2), sh(s1, 3)
place(lab, 36, 150, 648, 19); set_text(lab, "팀 404 · 진도점검 (중간발표 이후)", color=BLUE)
place(ttl, 36, 172, 648, 70); set_text(ttl, "WebTestPilot", color=DARK)
box(s1, 36, 252, 64, 5, fill=BLUE)  # 제목 아래 짧은 포인트 블록

# ---------- 2. 목차 슬라이드 새로 만들기 (워크플로우 슬라이드의 서식 재사용) ----------
s2o = S[1]
toc = prs.slides.add_slide(light)
for ph in list(toc.placeholders):
    ph._element.getparent().remove(ph._element)
for sid in (2, 3, 48):  # 섹션 라벨·제목·쪽번호
    clone(toc, sh(s2o, sid), *[v / 12700 for v in (sh(s2o, sid).left, sh(s2o, sid).top, sh(s2o, sid).width, sh(s2o, sid).height)])
shapes = list(toc.shapes)
set_text(shapes[0], "목차")
set_text(shapes[1], "발표 순서")
items = ["에이전트 워크플로우", "입력 검증·UI 결함 탐지", "보고서 형식 개선",
         "탐색 비용 개선", "멘토링 진행·비용 평가", "기말까지 계획"]
for i, name in enumerate(items):
    cx, cy = 36 + (i % 3) * 220, 130 + (i // 3) * 104
    clone(toc, sh(s2o, 11), cx, cy, 208, 92)  # 회색 패널
    clone(toc, sh(s2o, 12), cx + 16, cy + 16, 176, 18, f"{i+1:02d}", size=14, color=BLUE, bold=True)
    clone(toc, sh(s2o, 13), cx + 16, cy + 44, 182, 26, name, size=16, color=DARK, bold=True)
for k in range(1, 11):
    src = sh(s2o, [42, 43, 44, 45, 46, 47, 49, 50, 51, 52][k - 1])
    p = clone(toc, src, 240 + (k - 1) * 24.6, 378, 20, 3)
    p.fill.fore_color.rgb = RGBColor.from_string(BLUE if k == 1 else "E0E0E0")
notes(toc, "목차: 워크플로우 → 입력 검증·UI → 보고서 → 탐색 비용 → 멘토링·비용 평가 → 기말 계획 순서로 4분 안에 설명한다.")
# 목차를 2번째로 이동
lst = prs.slides._sldIdLst
ids = list(lst)
lst.remove(ids[-1]); lst.insert(1, ids[-1])

# ---------- 3. 워크플로우: 개선 지점을 흐름 안에 표시, 입력·산출물 줄 제거 ----------
s = S[1]
delete(s, 39, 40, 41)
YEL = "F1C21B"
for (px, py), label in {(202, 130): "비용 개선", (369, 130): "입력·UI 검사", (202, 241): "형식 개선"}.items():
    w = 74 if len(label) > 5 else 58
    box(s, px + 147 - w - 8, py + 8, w, 16, fill=YEL, text=label, size=9, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
box(s, 36, 266, 58, 16, fill=YEL, text="개선", size=9, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
clone(s, sh(s, 13), 100, 262, 100, 24, "이번 개선 지점", size=12, color=DARK, bold=True)

# ---------- 5. 보고서: 자잘한 글씨 제거, 화살표·강조 ----------
s = S[3]
delete(s, 16, 17, 22)
old_img, new_img = sh(s, 27), sh(s, 25)
place(old_img, 36, 150, 290, 290 * 172 / 324)
place(new_img, 394, 146, 290, 290 * 180 / 324)
place(sh(s, 14), 36, 124, 290, 20); place(sh(s, 15), 394, 124, 290, 20)
set_text(sh(s, 14), "기존 보고서 도입부"); set_text(sh(s, 15), "개선 보고서 도입부")
box(s, 336, 205, 48, 36, fill=BLUE, shape=MSO_SHAPE.RIGHT_ARROW)
# 개선본의 '02 버그 개수' 영역 강조 (이미지 높이 59%~96%)
ih = 290 * 180 / 324
hy = 146 + ih * 0.585
box(s, 390, hy, 298, ih * 0.425, line=YEL, lw=2.5, shape=MSO_SHAPE.ROUNDED_RECTANGLE)
box(s, 584, hy + ih * 0.425 + 6, 104, 18, fill=YEL, text="유형별 버그 수", size=10, shape=MSO_SHAPE.ROUNDED_RECTANGLE)

# ---------- 6. 거부된 시나리오만 다시 쓰기: 상자·화살표로 시각화 ----------
s = S[4]
delete(s, 18, 19, 20, 21, 22, 23, 24, 25)
sh(s, 14).height = Pt(206); sh(s, 15).height = Pt(206)
OK = ("DEFBE6", "24A148", "0E6027"); NG = ("FFF1F1", "DA1E28", "A2191F"); RE = ("FCF4D6", "B28600", "684E00")


def chip(x, y, txt, c):
    box(s, x, y, 72, 30, fill=c[0], line=c[1], text=txt, size=12, color=c[2], shape=MSO_SHAPE.ROUNDED_RECTANGLE)


for base, right in ((50, False), (382, True)):
    xs = [base + 6 + i * 92 for i in range(3)]
    for i, (x, t) in enumerate(zip(xs, ["S1 통과", "S2 거부", "S3 통과"])):
        chip(x, 176, t, NG if i == 1 else OK)
    for i, x in enumerate(xs):
        redo = (i == 1) or not right
        if redo:
            arrow_line(s, x + 36, 210, x + 36, 240, color=GRAY)
            chip(x, 244, f"S{i+1} 재작성", RE)
        else:
            chip(x, 244, f"S{i+1} 보관", OK)
    msg = "1개만 다시 작성" if right else "3개 모두 다시 작성"
    clone(s, sh(s, 16 if not right else 17), base, 296, 286, 24, msg, size=15,
          color=BLUE if right else DARK, bold=True)

# ---------- 7. 다시 읽는 양 줄이기: 금액 대신 비율 ----------
s = S[5]
delete(s, 20)
set_text(sh(s, 6), "같은 사이트·같은 조건 재실행")
set_text(sh(s, 8), ["캐시·화면 접기 적용 전후", "화면 정보 −31%"])
set_text(sh(s, 19), "예산의 60%만 쓰던 것 → 같은 예산으로 더 넓게 탐색")

# ---------- 8. 멘토링: 제목 간결, 검은 상자 → 밝은 상자, 내용 갱신 ----------
s = S[6]
set_text(sh(s, 3), "멘토링 진행")
panel = sh(s, 18); panel.fill.fore_color.rgb = RGBColor.from_string("EDF5FF")
set_text(sh(s, 19), "멘토링 피드백", color=BLUE)
groups = [("보고서", "양식 긍정 평가 · 가독성 보완"), ("비용", "테스트 비용은 합리적인 수준"), ("명세 활용", "기능명세서 도입을 향후 검토")]
lab_src, val_src = sh(s, 20), sh(s, 21)
for k, (lab_t, val_t) in enumerate(groups):
    y = 178 + k * 46
    clone(s, lab_src, 457, y, 209, 16, lab_t, color=GRAY)
    clone(s, val_src, 457, y + 18, 220, 22, val_t, size=14, color=DARK)
delete(s, 20, 21, 22, 23)
notes(s, "멘토링 피드백(사용자 전달): 보고서 양식이 좋고 특히 구현 절차를 기록한 점이 좋으나 가독성 수정이 조금 필요. "
         "테스트 비용은 합리적인 편. 기능명세서 유무에 따른 고객 구분은 향후 검토. 사용자 의도를 입력받는 기능은 넣지 않기로 함. "
         "모델별 최적 조합 찾기는 향후 계획 후보.")

# ---------- 9. 비용 평가: 금액·엔터프라이즈 API 제거, 문구 간결 ----------
s = S[7]
set_text(sh(s, 4), "멘토링: 현재 테스트 비용은 합리적인 수준, 추가 절감 방향 논의")
set_text(sh(s, 6), "멘토링 평가")
set_text(sh(s, 7), "합리적")
set_text(sh(s, 8), ["현재 테스트 비용 수준", "추가 절감은 비율로 비교"])
set_text(sh(s, 10), "현재까지 개선")
set_text(sh(s, 11), "재제출·캐시·화면 접기 → 같은 조건 탐색 비용 −8%")
set_text(sh(s, 14), "모델 조합 최적화")
set_text(sh(s, 15), "단계별로 알맞은 모델 조합을 찾아 비용 효율 개선")
delete(s, 16, 17, 18, 19, 20)
notes(s, "멘토링에서 현재 테스트 비용이 합리적인 편이라는 평가를 받았다(사용자 전달). 개선 효과는 금액이 아니라 같은 조건 대비 비율로 말한다: "
         "toolshop 같은 조건 재실행에서 탐색 비용 −8%, 화면 정보 −31%(2026.11.11). 모델 조합 최적화는 멘토링에서 나온 향후 방향이며 구현 전이다. "
         "모델을 비교할 때는 비용·시간뿐 아니라 탐지 결과와 오탐도 함께 본다. 엔터프라이즈 API 계약은 진도점검 범위가 아니라 제외했다.")

prs.save(OUT)
print("saved", OUT)
