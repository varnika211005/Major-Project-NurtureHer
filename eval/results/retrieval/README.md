# retrieval

Script: [`eval/retrieval/run.py`](../../retrieval/run.py). Recomputed; Gemini calls replayed from `eval/cache/gemini.jsonl`.

## Retrieval quality (questions with at least one relevant passage)

`retrieval_summary.csv`

| label | n_queries | hit@4 | recall@4 | precision@4 | mrr@10 | ndcg@4 |
|---|---|---|---|---|---|---|
| TF-IDF + synonyms (deployed) | 73 | 0.9041 | 0.734 | 0.4041 | 0.8483 | 0.6866 |
| TF-IDF, no synonyms | 73 | 0.8904 | 0.7169 | 0.3904 | 0.8366 | 0.6634 |
| BM25 + synonyms | 73 | 0.9315 | 0.774 | 0.4281 | 0.8102 | 0.7078 |
| BM25, no synonyms | 73 | 0.863 | 0.7158 | 0.4075 | 0.7681 | 0.6525 |

## Paired permutation tests

`retrieval_significance.csv`

| comparison | metric | mean_diff | p_value |
|---|---|---|---|
| tfidf_syn vs tfidf_nosyn | recall@4 | 0.0171 | 0.4335 |
| tfidf_syn vs tfidf_nosyn | mrr@10 | 0.0117 | 0.563 |
| tfidf_syn vs tfidf_nosyn | ndcg@4 | 0.0233 | 0.1969 |
| tfidf_syn vs bm25_syn | recall@4 | -0.04 | 0.2747 |
| tfidf_syn vs bm25_syn | mrr@10 | 0.0381 | 0.1566 |
| tfidf_syn vs bm25_syn | ndcg@4 | -0.0212 | 0.4799 |
| tfidf_syn vs bm25_nosyn | recall@4 | 0.0183 | 0.6551 |
| tfidf_syn vs bm25_nosyn | mrr@10 | 0.0802 | 0.0174 |
| tfidf_syn vs bm25_nosyn | ndcg@4 | 0.0341 | 0.3673 |
| tfidf_syn vs tfidf_nosyn (synonym ablation) | recall@4 | 0.0171 | 0.4335 |
| tfidf_syn vs tfidf_nosyn (synonym ablation) | mrr@10 | 0.0117 | 0.563 |
| bm25_syn vs bm25_nosyn (synonym ablation) | recall@4 | 0.0582 | 0.0604 |
| bm25_syn vs bm25_nosyn (synonym ablation) | mrr@10 | 0.0421 | 0.0962 |

## Figures

![retrieval_metrics.png](retrieval_metrics.png)
