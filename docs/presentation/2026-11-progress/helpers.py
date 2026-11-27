import copy, sys
from pptx import Presentation
from pptx.util import Pt
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.oxml.ns import qn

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


