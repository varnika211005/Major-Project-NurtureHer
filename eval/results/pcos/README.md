# pcos

Script: [`eval/pcos/run.py`](../../pcos/run.py). Recomputed from the downloaded dataset (no Gemini).

## 5 x 5-fold CV: record-level (stratified) vs patient-grouped

`pcos_cv_summary.csv`

| scheme | model | accuracy_mean | accuracy_std | f1_mean | roc_auc_mean | roc_auc_std | brier_mean |
|---|---|---|---|---|---|---|---|
| grouped | Logistic Regression | 0.8226 | 0.0377 | 0.7283 | 0.8763 | 0.0373 | 0.1327 |
| grouped | Random Forest | 0.831 | 0.0299 | 0.7155 | 0.8721 | 0.0298 | 0.1261 |
| grouped | SVM (RBF) | 0.8235 | 0.0291 | 0.7061 | 0.8424 | 0.0419 | 0.136 |
| grouped | XGBoost | 0.8169 | 0.036 | 0.6877 | 0.857 | 0.0414 | 0.136 |
| stratified | Logistic Regression | 0.8309 | 0.012 | 0.7441 | 0.8861 | 0.012 | 0.1267 |
| stratified | Random Forest | 0.9755 | 0.0072 | 0.9588 | 0.9927 | 0.006 | 0.0238 |
| stratified | SVM (RBF) | 0.9004 | 0.0122 | 0.8304 | 0.9392 | 0.014 | 0.0777 |
| stratified | XGBoost | 0.9338 | 0.0123 | 0.8855 | 0.9685 | 0.0093 | 0.0549 |

## Random forest vs other models (corrected resampled t-test, ROC-AUC)

`pcos_significance.csv`

| scheme | comparison | mean_auc_diff | t | p_value | k_folds |
|---|---|---|---|---|---|
| stratified | Random Forest vs Logistic Regression | 0.1066 | 16.83 | 0 | 25 |
| stratified | Random Forest vs SVM (RBF) | 0.0534 | 7.237 | 0 | 25 |
| stratified | Random Forest vs XGBoost | 0.0241 | 6.173 | 0 | 25 |
| grouped | Random Forest vs Logistic Regression | -0.0042 | -0.398 | 0.6941 | 25 |
| grouped | Random Forest vs SVM (RBF) | 0.0297 | 2.272 | 0.0323 | 25 |
| grouped | Random Forest vs XGBoost | 0.0151 | 1.389 | 0.1776 | 25 |

## Risk bands (random forest, grouped out-of-fold)

`pcos_risk_bands.csv`

| band | range | n | share_of_records | observed_pcos_rate | mean_predicted |
|---|---|---|---|---|---|
| LOW | [0.00, 0.35) | 1284 | 0.643 | 0.1044 | 0.0792 |
| MODERATE | [0.35, 0.65) | 302 | 0.1512 | 0.5099 | 0.4953 |
| HIGH | [0.65, 1.00] | 411 | 0.2058 | 0.7713 | 0.8535 |

## Mean |SHAP| per feature (deployed model)

`pcos_shap_importance.csv`

| feature | mean_abs_shap |
|---|---|
| Skin darkening | 0.1194 |
| Hair growth | 0.1117 |
| Weight gain | 0.09183 |
| Cycle | 0.07093 |
| Pimples | 0.06569 |
| Age | 0.06508 |
| Period duration | 0.05609 |
| BMI | 0.04847 |
| Hair loss | 0.01732 |

## In-app SHAP explainer vs shap.TreeExplainer

`pcos_shap_validation.csv`

| samples_checked | max_abs_diff_vs_shap | mean_abs_diff_vs_shap | max_additivity_error |
|---|---|---|---|
| 100 | 1.61e-15 | 6.094e-16 | 2.22e-16 |

## Figures

![pcos_calibration.png](pcos_calibration.png)
![pcos_roc.png](pcos_roc.png)
![pcos_shap_bar.png](pcos_shap_bar.png)
![pcos_shap_beeswarm.png](pcos_shap_beeswarm.png)
