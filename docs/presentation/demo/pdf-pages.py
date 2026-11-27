# v4 보고서 PDF에서 영상에 쓰는 쪽(표지·요약, 버그 목록, S309.C1 상세)을 PNG로 바꾼다.
import pathlib
import pymupdf

HERE = pathlib.Path(__file__).parent
PDF = HERE / "../../../qa/runs/maison8081-v4-2026-11-19T06-36-39-709Z/report.pdf"
OUT = HERE / "assets/pdf"
OUT.mkdir(parents=True, exist_ok=True)
doc = pymupdf.open(PDF)
for page in (1, 2, 11):  # 1쪽 표지·요약, 2쪽 버그 목록, 11쪽 발견 6(S309.C1) 상세
    assert page != 11 or "abcd1234" in doc[page - 1].get_text(), "11쪽이 발견 6 상세가 아니다"
    doc[page - 1].get_pixmap(dpi=150).save(OUT / f"p{page:02d}.png")
print("ok", sorted(p.name for p in OUT.glob("*.png")))
