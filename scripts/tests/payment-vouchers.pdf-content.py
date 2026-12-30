"""Check rendered voucher content and measured stationery positions.

Usage: python scripts/tests/payment-vouchers.pdf-content.py PDF_DIRECTORY [PYPDF_PATH]
Uses pypdf from the environment, or from the optional dependency directory.
"""
import os
import sys

if len(sys.argv) > 2:
    sys.path.insert(0, sys.argv[2])
from pypdf import PdfReader

folder = sys.argv[1]
scale = 595.28 / 838
blank = PdfReader(os.path.join(folder, "voucher-stationery.pdf"))
assert len(blank.pages) == 1
page = blank.pages[0]
positions = {}


def visitor(value, cm, tm, font, size):
    value = value.strip()
    if not value:
        return
    x = (tm[4] * cm[0] + tm[5] * cm[2] + cm[4]) / scale
    y = (float(page.mediabox.height) - (tm[4] * cm[1] + tm[5] * cm[3] + cm[5])) / scale
    positions.setdefault(value, []).append((x, y, str(font.get("/BaseFont")), size))


page.extract_text(visitor_text=visitor)
# Baselines and font choices measured against the supplied A4 reference.
reference = {
    "Central7 (Pvt) Ltd": (66, 150, "/Times-Bold"),
    "PAYMENT VOUCHER": (236.3, 266, "/Times-Bold"),
    "Voucher No": (77, 324, "/Helvetica-Bold"),
    "Payee and payment details": (66, 432, "/Times-Bold"),
    "Particulars": (66, 775, "/Times-Bold"),
    "Approvals": (66, 889, "/Times-Bold"),
    "Prepared by": (387.6, 944, "/Helvetica"),
}
for label, (expected_x, expected_y, expected_font) in reference.items():
    x, y, font, size = positions[label][0]
    assert abs(x - expected_x) < 0.3, (label, x)
    assert abs(y - expected_y) < 0.3, (label, y)
    assert font == expected_font, (label, font)

for name in ["voucher", "voucher-long"]:
    document = PdfReader(os.path.join(folder, name + ".pdf"))
    text = "\n".join(p.extract_text() for p in document.pages)
    for expected in ["PV-2026-000001", "Synthetic Test Payee", "0770000000", "TEST-001", "TRANSFER-123", "LKR 12,345.67", "Synthetic Admin", "30 Dec 2026", "info@central7.lk"]:
        assert expected in text, (name, expected)
    assert sum(len(p.images) for p in document.pages) == 1, "Saved signature must appear once"
    assert all(abs(float(p.mediabox.width) - 595.28) < 0.1 and abs(float(p.mediabox.height) - 841.89) < 0.1 for p in document.pages)
    if name == "voucher":
        assert len(document.pages) == 1
    else:
        assert len(document.pages) > 1
        assert text.count("information") >= 55, "Long particulars must remain complete"

print("Voucher PDF checks passed: reference baselines/fonts, A4 dimensions, payment fields/cents, signature, one-page standard voucher and complete long-note continuation.")
