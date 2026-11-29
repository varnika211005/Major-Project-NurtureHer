"""Build the fresh unified PyTorch-free knowledge corpus for NurtureHer AI.

Extracts clean passages from the verified WHO and MoHFW PDFs in
data/medical_corpus/ (filtering bibliography/reference lists) and adds curated
clinical & wellness references for PCOS, PPD, maternal fatigue/nutrition,
gynaecology/obstetrics protocols, and caregiver postpartum support.
Writes data/knowledge_corpus/chunks.json and manifest.json.
"""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path

from pypdf import PdfReader

SOURCE_DIR = Path("data/medical_corpus")
OUT_DIR = Path("data/knowledge_corpus")

PDF_CATALOG = [
    {
        "filename": "who_postnatal_care.pdf",
        "doc_id": "who-pnc-2022",
        "title": "WHO Recommendations on Maternal and Newborn Care for a Positive Postnatal Experience",
        "publisher": "World Health Organization (WHO, 2022)",
        "audience": "all",
    },
    {
        "filename": "who_perinatal_mental_health.pdf",
        "doc_id": "who-pmh-2022",
        "title": "Guide for Integration of Perinatal Mental Health in Maternal and Child Health Services",
        "publisher": "World Health Organization (WHO, 2022)",
        "audience": "all",
    },
    {
        "filename": "Standard Treatment Guidelines – Obstetrics and Gynaecology.pdf",
        "doc_id": "mohfw-stg-og",
        "title": "Standard Treatment Guidelines – Obstetrics and Gynaecology",
        "publisher": "MoHFW, Government of India",
        "audience": "doctor",
    },
    {
        "filename": "High-Risk-Conditions-in-preg-modified-Final.pdf",
        "doc_id": "mohfw-hrp",
        "title": "High Risk Factors of Pregnancy and Their Management at an ANC Clinic (PMSMA)",
        "publisher": "MoHFW, Government of India",
        "audience": "all",
    },
    {
        "filename": "Maternal Health – Guidance Booklet for CHOs (English).pdf",
        "doc_id": "mohfw-cho",
        "title": "Maternal Health Guidance Booklet for Community Health Officers",
        "publisher": "MoHFW, Government of India",
        "audience": "all",
    },
    {
        "filename": "Guidance Note on Optimizing Postnatal Care.pdf",
        "doc_id": "mohfw-pnc",
        "title": "Guidance Note on Optimizing Postnatal Care",
        "publisher": "MoHFW, Government of India",
        "audience": "all",
    },
]

CURATED_ENTRIES = [
    {
        "id": "curated-pcos-01",
        "doc_id": "nurtureher-pcos",
        "title": "Polycystic Ovary Syndrome (PCOS) Guidance & Rotterdam Evaluation",
        "publisher": "NurtureHer Clinical & Reproductive Reference",
        "page": 1,
        "section": "PCOS Symptoms, Lifestyle, and Clinical Workup",
        "audience": "all",
        "text": (
            "PCOS commonly involves irregular menstrual cycles (>35 days or <8 cycles/year), clinical or biochemical "
            "hyperandrogenism (acne, excess facial/body hair, scalp hair thinning), weight gain, insulin resistance, "
            "and dark velvety skin patches (acanthosis nigricans). For adults, clinical Rotterdam evaluation checks cycle "
            "history, hyperandrogenism, and pelvic ultrasound while ruling out thyroid dysfunction or hyperprolactinemia "
            "and screening glucose/HbA1c and lipids. Balanced high-fiber low-glycemic nutrition, regular movement, cycle "
            "tracking, and obstetrician/gynecologist review guide individualized care."
        ),
    },
    {
        "id": "curated-ppd-01",
        "doc_id": "nurtureher-ppd",
        "title": "Postpartum Depression (PPD), Baby Blues & EPDS Support",
        "publisher": "WHO Perinatal Mental Health & EPDS Reference",
        "page": 1,
        "section": "Recognizing PPD vs Baby Blues and Supporting Recovery",
        "audience": "all",
        "text": (
            "Transient baby blues typically appear 3–5 days after birth and settle within two weeks with rest and emotional "
            "reassurance. Postpartum depression (PPD) involves persistent low mood, crying, anxiety, overwhelm, sleep "
            "difficulty even when the baby rests, or guilt lasting beyond two weeks. An Edinburgh Postnatal Depression "
            "Scale (EPDS) score >=10 warrants closer monitoring, and >=13 or any self-harm thought requires prompt clinical "
            "mental-health evaluation. Caregivers help by protecting uninterrupted 3–4 hour sleep blocks, assisting with "
            "feeds/chores, listening without judgement, and arranging professional counseling or doctor review."
        ),
    },
    {
        "id": "curated-wellness-fatigue-01",
        "doc_id": "nurtureher-wellness",
        "title": "Postpartum & Maternal Fatigue, Sleep, Nutrition, and Hydration",
        "publisher": "NurtureHer Maternal Wellness Guide",
        "page": 1,
        "section": "Fatigue, Tiredness, Anemia & Postnatal Nutrition",
        "audience": "all",
        "text": (
            "Feeling tired or exhausted during pregnancy or postpartum is commonly linked to fragmented infant-care sleep, "
            "iron-deficiency anemia from delivery blood loss, dehydration during breastfeeding, thyroid shifts, vitamin D/B12 "
            "insufficiency, and emotional stress. Practical steps include 8–10 glasses of water daily, iron- and protein-rich "
            "meals (lentils/dal, leafy greens paired with vitamin C, eggs, nuts, milk/curd), continuing prescribed iron-folic "
            "acid/calcium tablets, sharing night infant duties, and requesting a CBC/ferritin/TSH check if tiredness persists "
            "or worsens with dizziness or breathlessness."
        ),
    },
    {
        "id": "curated-obgyn-emergencies-01",
        "doc_id": "nurtureher-clinical-obgyn",
        "title": "Obstetric Emergencies: PPH, Preeclampsia, Sepsis & Perinatal Psychiatry",
        "publisher": "Obstetrics & Gynecology Clinical Reference",
        "page": 1,
        "section": "Clinical Red Flags & Acute Gynecology Protocols",
        "audience": "doctor",
        "text": (
            "Primary postpartum hemorrhage (>=500 mL vaginal or >=1000 mL cesarean loss) follows the 4 Ts (Tone, Trauma, Tissue, "
            "Thrombin); manage first-line with uterine massage, IV crystalloids, oxytocin, and tranexamic acid 1 g IV within 3h. "
            "Postpartum preeclampsia (BP >=140/90 with proteinuria or severe features up to 6 weeks postpartum, or >=160/110) "
            "requires urgent antihypertensives (IV labetalol/hydralazine/oral nifedipine) and MgSO4 seizure prophylaxis. "
            "Puerperal fever (>=38 C) warrants evaluation for endometritis (clindamycin + gentamicin), wound sepsis, UTI, or mastitis. "
            "Moderate-to-severe PPD may benefit from CBT/IPT and lactation-compatible SSRI (e.g., sertraline); rule out postpartum psychosis."
        ),
    },
]

_REF_LINE_RE = re.compile(r"^\s*(\[\d+\]|\d+\.\s+[A-Z][a-z]+,\s+[A-Z]\.|doi:|https?://)", re.IGNORECASE)


def _is_bibliography_chunk(text: str) -> bool:
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    if not lines:
        return True
    ref_hits = sum(1 for ln in lines if _REF_LINE_RE.match(ln))
    if ref_hits >= 3 or (len(lines) >= 4 and ref_hits / len(lines) >= 0.45):
        return True
    lower = text.lower()
    if lower.count("et al.") >= 3 or lower.count("references") >= 2 and ref_hits >= 2:
        return True
    return False


def _clean_text(text: str) -> str:
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _window_text(text: str, max_chars: int = 1100, overlap: int = 160) -> list[str]:
    if len(text) <= max_chars:
        return [text]
    chunks: list[str] = []
    start = 0
    while start < len(text):
        end = min(len(text), start + max_chars)
        chunks.append(text[start:end].strip())
        if end >= len(text):
            break
        start = max(start + 1, end - overlap)
    return chunks


def build() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    all_chunks: list[dict] = list(CURATED_ENTRIES)
    doc_counts: list[dict] = []
    bib_dropped = 0

    for spec in PDF_CATALOG:
        pdf_path = SOURCE_DIR / spec["filename"]
        if not pdf_path.exists():
            print(f"Skipping missing PDF: {pdf_path}")
            continue
        reader = PdfReader(str(pdf_path))
        kept_for_doc = 0
        for pno, page in enumerate(reader.pages, start=1):
            raw = _clean_text(page.extract_text() or "")
            if len(raw) < 120:
                continue
            for c_idx, window in enumerate(_window_text(raw)):
                if len(window) < 100 or _is_bibliography_chunk(window):
                    bib_dropped += 1
                    continue
                all_chunks.append(
                    {
                        "id": f"{spec['doc_id']}-p{pno}c{c_idx}",
                        "doc_id": spec["doc_id"],
                        "title": spec["title"],
                        "publisher": spec["publisher"],
                        "page": pno,
                        "section": f"Page {pno}",
                        "audience": spec["audience"],
                        "text": window,
                    }
                )
                kept_for_doc += 1
        doc_counts.append({"doc_id": spec["doc_id"], "title": spec["title"], "chunks": kept_for_doc})

    (OUT_DIR / "chunks.json").write_text(json.dumps(all_chunks, ensure_ascii=False), encoding="utf-8")
    manifest = {
        "version": "nurtureher-unified-corpus-v1",
        "created_utc": datetime.now(timezone.utc).isoformat(),
        "total_chunks": len(all_chunks),
        "bibliography_dropped": bib_dropped,
        "curated_entries": len(CURATED_ENTRIES),
        "documents": doc_counts,
    }
    (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"Built unified knowledge corpus: {len(all_chunks)} chunks (dropped {bib_dropped} bibliography windows).")


if __name__ == "__main__":
    build()
