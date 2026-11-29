"""Pure-NumPy medical corpus retriever over data/knowledge_corpus/chunks.json.

Avoids PyTorch / C-extension tokenizers so Windows Smart App Control and
lightweight Linux containers run reliably with sub-50ms startup and lookup.
"""

from __future__ import annotations

import json
import math
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from app.core.config import get_settings

TOKEN_RE = re.compile(r"[a-z0-9]{2,}")

STOPWORDS = frozenset({
    "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
    "have", "has", "had", "not", "but", "what", "when", "where", "which", "who",
    "why", "how", "can", "could", "should", "would", "may", "might", "will",
    "about", "into", "your", "you", "she", "her", "his", "their", "they", "our",
    "been", "being", "than", "then", "also", "more", "most", "some", "such",
    "only", "very", "just", "today", "feel", "feeling", "does", "did", "doing",
})

SYNONYM_EXPANSIONS: dict[str, str] = {
    "tired": "fatigue exhaustion anemia iron ferritin hemoglobin thyroid sleep",
    "tiredness": "fatigue exhaustion anemia iron ferritin hemoglobin thyroid sleep",
    "fatigue": "tiredness exhaustion anemia iron ferritin thyroid sleep recovery",
    "exhausted": "fatigue tiredness anemia iron sleep postpartum",
    "weak": "fatigue anemia weakness nutrition iron recovery",
    "weakness": "fatigue anemia iron ferritin nutrition recovery",
    "sad": "postpartum depression mood anxiety mental health epds",
    "crying": "postpartum depression baby blues mood support mental",
    "depressed": "postpartum depression epds perinatal mental health therapy",
    "ppd": "postpartum depression perinatal mental health epds screening mood",
    "pppd": "postpartum depression perinatal mental health epds screening",
    "anxiety": "perinatal anxiety panic mental health stress relaxation",
    "pcos": "polycystic ovary insulin resistance androgen irregular cycle ovulation",
    "period": "menstrual cycle bleeding cramps ovulation endometrium",
    "periods": "menstrual cycle irregular bleeding cramps pcos",
    "irregular": "menstrual cycle pcos ovulation hormone",
    "bleeding": "hemorrhage lochia postpartum bleeding placenta",
    "headache": "preeclampsia hypertension blood pressure migraine",
    "swelling": "edema preeclampsia hypertension blood pressure",
    "fever": "infection puerperal sepsis mastitis postpartum fever",
    "breastfeeding": "lactation breast milk feeding nipple mastitis infant",
    "milk": "lactation breastfeeding nutrition infant feeding",
    "baby": "newborn infant postnatal breastfeeding bonding sleep",
    "sleep": "insomnia sleep deprivation fatigue postpartum rest",
    "diet": "nutrition iron folate calcium protein hydration",
    "food": "nutrition diet iron protein hydration meal",
    "pain": "pelvic abdominal cramps analgesia recovery perineal cesarean",
    "csection": "cesarean wound recovery incision scar pain",
    "cesarean": "cesarean wound recovery incision postnatal",
    "bp": "blood pressure hypertension preeclampsia eclampsia",
    "sugar": "gestational diabetes glucose insulin",
    "diabetes": "gestational diabetes glucose insulin",
}


@dataclass(frozen=True)
class RetrievedChunk:
    id: str
    doc_id: str
    title: str
    publisher: str
    page: int
    section: str
    audience: str
    text: str
    score: float

    def to_source_dict(self) -> dict[str, Any]:
        kind = "internal_knowledge" if self.doc_id.startswith("curated-") else "medical_corpus"
        excerpt = " ".join(self.text.split())[:240]
        return {
            "id": self.id,
            "title": self.title,
            "kind": kind,
            "page": str(self.page) if self.page else None,
            "section": self.section or None,
            "publisher": self.publisher or None,
            "publication_date": None,
            "source": excerpt,
        }


def _tokenize(text: str, *, expand_synonyms: bool = False) -> list[str]:
    tokens = [t for t in TOKEN_RE.findall(text.lower()) if t not in STOPWORDS]
    if not expand_synonyms:
        return tokens
    expanded = list(tokens)
    for tok in tokens:
        extra = SYNONYM_EXPANSIONS.get(tok)
        if extra:
            expanded.extend(extra.split())
    return expanded


class KnowledgeRetriever:
    """In-memory TF-IDF cosine retriever over unified corpus chunks."""

    def __init__(self, corpus_path: Path | None = None) -> None:
        settings = get_settings()
        configured = getattr(settings, "knowledge_corpus_path", None)
        default_path = Path(configured) if configured else (
            Path(__file__).resolve().parents[2] / "data" / "knowledge_corpus" / "chunks.json"
        )
        self.corpus_path = corpus_path or default_path
        self.chunks: list[dict[str, Any]] = []
        self._vocab: dict[str, int] = {}
        self._idf: np.ndarray | None = None
        self._matrix: np.ndarray | None = None
        self._audiences: list[str] = []
        self._load()

    def _load(self) -> None:
        if not self.corpus_path.exists():
            return
        raw = json.loads(self.corpus_path.read_text(encoding="utf-8"))
        if not isinstance(raw, list) or not raw:
            return
        self.chunks = raw
        self._audiences = [str(item.get("audience") or "all") for item in raw]

        doc_tokens: list[list[str]] = []
        df: dict[str, int] = {}
        for item in raw:
            combined = f"{item.get('title', '')} {item.get('section', '')} {item.get('text', '')}"
            toks = _tokenize(combined, expand_synonyms=False)
            doc_tokens.append(toks)
            for unique_tok in set(toks):
                df[unique_tok] = df.get(unique_tok, 0) + 1

        # Keep terms seen in >= 1 and <= 85% of chunks to strip generic boilerplate
        max_df = max(2, int(len(raw) * 0.85))
        vocab_terms = sorted(tok for tok, cnt in df.items() if cnt <= max_df)
        self._vocab = {term: idx for idx, term in enumerate(vocab_terms)}
        if not self._vocab:
            return

        n_docs = len(raw)
        n_terms = len(self._vocab)
        idf = np.array(
            [math.log((1.0 + n_docs) / (1.0 + df[term])) + 1.0 for term in vocab_terms],
            dtype=np.float32,
        )
        mat = np.zeros((n_docs, n_terms), dtype=np.float32)
        for row_idx, toks in enumerate(doc_tokens):
            if not toks:
                continue
            counts: dict[int, int] = {}
            for tok in toks:
                col_idx = self._vocab.get(tok)
                if col_idx is not None:
                    counts[col_idx] = counts.get(col_idx, 0) + 1
            if not counts:
                continue
            for col_idx, cnt in counts.items():
                mat[row_idx, col_idx] = (1.0 + math.log(cnt)) * idf[col_idx]
            norm = float(np.linalg.norm(mat[row_idx]))
            if norm > 0.0:
                mat[row_idx] /= norm

        self._idf = idf
        self._matrix = mat

    def retrieve(
        self,
        query: str,
        *,
        audience: str = "all",
        top_k: int = 4,
        min_score: float = 0.06,
    ) -> list[RetrievedChunk]:
        if not self.chunks or self._matrix is None or self._idf is None:
            return []
        q_tokens = _tokenize(query, expand_synonyms=True)
        if not q_tokens:
            return []

        q_vec = np.zeros(len(self._vocab), dtype=np.float32)
        counts: dict[int, int] = {}
        for tok in q_tokens:
            col_idx = self._vocab.get(tok)
            if col_idx is not None:
                counts[col_idx] = counts.get(col_idx, 0) + 1
        if not counts:
            return []

        for col_idx, cnt in counts.items():
            q_vec[col_idx] = (1.0 + math.log(cnt)) * self._idf[col_idx]
        q_norm = float(np.linalg.norm(q_vec))
        if q_norm == 0.0:
            return []
        q_vec /= q_norm

        scores = self._matrix @ q_vec

        # Mask audience access: doctors can see "all" + "doctor"; others only "all"
        if audience != "doctor":
            allowed_mask = np.array([aud == "all" for aud in self._audiences], dtype=bool)
            scores = np.where(allowed_mask, scores, -1.0)

        top_indices = np.argsort(scores)[::-1][: max(top_k * 2, top_k)]
        results: list[RetrievedChunk] = []
        for idx in top_indices:
            score = float(scores[int(idx)])
            if score < min_score:
                continue
            item = self.chunks[int(idx)]
            results.append(
                RetrievedChunk(
                    id=str(item.get("id", f"chunk-{idx}")),
                    doc_id=str(item.get("doc_id", "medical_corpus")),
                    title=str(item.get("title", "Medical Guidance")),
                    publisher=str(item.get("publisher", "NurtureHer Medical Library")),
                    page=int(item.get("page") or 0),
                    section=str(item.get("section") or ""),
                    audience=str(item.get("audience") or "all"),
                    text=str(item.get("text") or ""),
                    score=score,
                )
            )
            if len(results) >= top_k:
                break
        return results


_cached_retriever: KnowledgeRetriever | None = None
_cached_path: Path | None = None


def get_knowledge_retriever(corpus_path: Path | None = None) -> KnowledgeRetriever:
    global _cached_retriever, _cached_path
    configured = getattr(get_settings(), "knowledge_corpus_path", None)
    default_path = Path(configured) if configured else (
        Path(__file__).resolve().parents[2] / "data" / "knowledge_corpus" / "chunks.json"
    )
    resolved = corpus_path or default_path
    if _cached_retriever is None or _cached_path != resolved:
        _cached_retriever = KnowledgeRetriever(resolved)
        _cached_path = resolved
    return _cached_retriever
