"""_수정4 → _수정5: 7·8장에 보고서 화면을 그대로(브라우저 창 캡처) 넣고 오른쪽에 짧은 설명.
python edit_s5.py <수정4> <출력> <캡처 폴더> <헬퍼 폴더>"""
import sys
from pptx import Presentation
from pptx.util import Pt
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from PIL import Image

SRC, OUT, CAP, HELP = sys.argv[1:5]
sys.path.insert(0, HELP)
import helpers
from helpers import box, notes
helpers.FONT = "Noto Sans KR"
BLUE, NAVY, BODY, MUTED, CARD, BORDER = "1D63ED", "0B1736", "33415C", "6B7A99", "EAF1FD", "D6E2F7"
X0, W0 = 64, 832

prs = Presentation(SRC)
S = list(prs.slides)


def text(s, x, y, w, h, t, size=14, color=BODY, bold=False):
    b = box(s, x, y, w, h, text=t, size=size, color=color, bold=bold, align=PP_ALIGN.LEFT)
    b.text_frame.vertical_anchor = MSO_ANCHOR.TOP
    return b


def slide(s, img, app, found, note):
    for sh in list(s.shapes):
        if sh.top >= Pt(160):
            sh._element.getparent().remove(sh._element)
    iw, ih = Image.open(img).size
    h = 350
    w = h * iw / ih
    p = s.shapes.add_picture(img, Pt(X0), Pt(170), Pt(w), Pt(h))
    p.line.color.rgb = RGBColor.from_string(BORDER); p.line.width = Pt(1)
    x = X0 + w + 22
    rw = X0 + W0 - x
    b = box(s, x, 176, 128, 26, fill=CARD, text="입력 검증 점검 추가", size=11.5, color=BLUE,
            shape=MSO_SHAPE.ROUNDED_RECTANGLE)
    b.adjustments[0] = 0.3
    text(s, x, 216, rw, 30, app, size=17, color=NAVY, bold=True)
    text(s, x, 254, rw, 70, "이전에는 찾지 못한 입력 검증 버그를 찾음", size=14, color=BLUE, bold=True)
    text(s, x, 316, rw, 90, found, size=13, color=BODY)
    text(s, x, 470, rw, 44, "보고서 발견 1 화면 그대로\n다시 실행해 재현됨", size=11, color=MUTED)
    notes(s, note)


slide(S[6], f"{CAP}\\v-maison.png", "Maison 회원가입", "'8자 이상' 안내인데\n정확히 8자 비밀번호를 거부",
      "그림: Maison 11/14 실행(maison8081-full)을 11/16 생성기로 다시 만든 보고서(runs/preview-maison8081-full/report.html)의 발견 1을 "
      "브라우저 창(1120×700) 그대로 캡처했다. 쓰기 허용 + /_reset 시드 초기화로 폼을 실제로 제출하게 되면서(폼 시나리오 4→21, 잘못된 입력 검사 3→14) 찾은 입력 검증 버그.")
slide(S[7], f"{CAP}\\v-agora.png", "Agora 글쓰기", "제목 300자 제한인데\n301자를 받아들이고 카운터가 301/300",
      "그림: Agora 11/14 실행(agora8001-2)을 11/16 생성기로 다시 만든 보고서(runs/preview-agora8001-2/report.html)의 발견 1을 "
      "브라우저 창(1120×700) 그대로 캡처했다. 다시 실행해 재현됨.")
prs.save(OUT)
print("saved", OUT, len(prs.slides))
