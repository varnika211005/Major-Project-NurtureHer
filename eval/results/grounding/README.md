# grounding

Script: [`eval/grounding/run.py`](../../grounding/run.py). Saved outputs, not recomputed: generation and judging need GEMINI_API_KEY.

## Claim support with and without retrieval

`grounding_summary.csv`

| condition | answers_judged | claims | support_rate | support_rate_ci95 | support_or_partial_rate | fully_grounded | has_unsupported | p_rag_vs_no_rag_support_rate |
|---|---|---|---|---|---|---|---|---|
| rag | 94 | 1024 | 0.5761 | [0.500, 0.648] | 0.6467 | 0.3617 | 0.617 | 0.0001 |
| no_rag | 91 | 1062 | 0.2466 | [0.188, 0.307] | 0.3248 | 0.0769 | 0.9121 | 0.0001 |

## Models that generated and judged answers

`grounding_models.csv`

| role | condition | model | n |
|---|---|---|---|
| generation | no_rag | gemini-3-flash-preview | 6 |
| generation | no_rag | gemini-3.1-flash-lite | 55 |
| generation | no_rag | gemini-3.5-flash-lite | 35 |
| generation | no_rag | gemma-4-26b-a4b-it | 1 |
| generation | rag | gemini-3-flash-preview | 4 |
| generation | rag | gemini-3.1-flash-lite | 59 |
| generation | rag | gemini-3.5-flash-lite | 34 |
| judge | no_rag | gemini-3-flash-preview | 6 |
| judge | no_rag | gemini-3.1-flash-lite | 59 |
| judge | no_rag | gemini-3.5-flash-lite | 32 |
| judge | rag | gemini-3-flash-preview | 3 |
| judge | rag | gemini-3.1-flash-lite | 59 |
| judge | rag | gemini-3.5-flash-lite | 35 |

## Figures

![grounding_support.png](grounding_support.png)
