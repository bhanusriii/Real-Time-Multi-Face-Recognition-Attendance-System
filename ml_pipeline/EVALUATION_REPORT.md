# Computer Vision & Machine Learning Evaluation Report
## Real-Time Multi-Face Recognition-Based Attendance System Using Computer Vision
**Institution:** Lakireddy Bali Reddy College of Engineering (LBRCE), Mylavaram, Andhra Pradesh, India  
**Privacy Notice:** In strict compliance with biometric data protection principles, **zero student photographs, zero raw 128-D facial embeddings, and zero personal student roll-number mappings** are published in this report or exposed through public APIs. Raw images (`dataset_raw/`), aligned crops (`dataset_processed/`), and enrolled biometric vectors (`ml_pipeline/artifacts/` and `*.db`) are excluded via `.gitignore` and stored with restricted `0600` file permissions.

---

## 1. Dataset Inspection Summary

The shared OneDrive folder (**`My Gallery Images`**) was programmatically inspected without modifying any source files (`dataset_raw/`):

| Inspection Dimension | Measured Value | Notes |
| :--- | :--- | :--- |
| **Total Files Retrieved** | `40` | `40` valid JPEG images (`.jpg`), `0` videos, `0` unsupported files |
| **Corrupted / Unreadable Images** | `0` | All `40` JPEGs passed header & pixel-buffer decoding |
| **Unique Student Identities** | `40` | Verified directly from filename roll-number labels (no names inferred from appearance) |
| **Cohort Breakdown** | `36` Regular + `4` Lateral | Branch Code `54` (AI & Data Science), College Code `76` (LBRCE) |
| **Images per Identity (Min / Mean / Max)** | `1 / 1.00 / 1` | Uniform **Single-Sample-Per-Person (SSPP)** enrollment dataset |
| **Exact File Duplicates (SHA-256)** | `0` | Every file has a distinct cryptographic digest |
| **Perceptual Near-Duplicates (64-bit dHash)** | `0` | Zero pairs with Hamming distance $\le 6$ |
| **Face Count Distribution** | `40` single-face, `0` multi-face, `0` zero-face | `100.0%` (`40/40`) single-face detection rate |
| **Image Resolution Distribution** | `345×229` to `716×940` px | File sizes range from `20.1 KB` to `495.8 KB` (mean `108.7 KB`) |
| **Image Sharpness (Laplacian Variance)** | Min `25.53`, Mean `340.44`, Max `876.82` | `2` lateral-entry images (`Subject_39`: `32.4`, `Subject_40`: `25.5`) flagged `< 35.0` |

### Sufficiency for Supervised Evaluation
Because every student identity in the provided OneDrive folder has **exactly 1 studio/ID photograph ($n_i = 1$)**:
1. **Supported with 100% rigor:** Gallery enrollment (`40` identities), real cross-identity impostor distribution analysis ($\binom{40}{2} = 780$ real impostor pairs), identity-disjoint validation threshold calibration, and unseen open-set unknown-person rejection testing.
2. **Not supported without additional data collection:** Genuine *cross-session* verification (matching a second independent classroom/webcam photo of Student $i$ taken on a different day against Student $i$'s ID photo). Reporting closed-set cross-session Precision/Recall/F1/FRR from single images or synthetic copies as if they were real multi-day photos would be scientifically misleading; therefore cross-session genuine FRR is explicitly reported as **N/A (Requires $\ge 3$ independent photos/student)** alongside separate diagnostic perturbation stress tests.

---

## 2. Reproducible Preprocessing Pipeline

Implemented in `ml_pipeline/vision_utils.ts` and `ml_pipeline/run_pipeline.ts` (with standalone offline Python/PyTorch counterpart in `ml_pipeline/python/inspect_and_preprocess.py`):
1. ** Integrity & Format Validation:** Strict JPEG/PNG decoding and RGB channel verification.
2. **Multi-Face Detection & 68-Point Landmark Localization:** Neural face detection (`scoreThreshold = 0.45`) followed by 68-point facial landmark regression (`leftEye`: points `36..41`, `rightEye`: points `42..47`).
3. **Similarity / Affine Roll Alignment:** Computes eye-center roll angle $\theta = \text{atan2}(\Delta y, \Delta x)$, rotates around the inter-ocular midpoint with `28%` contextual margin, crops square facial ROI, and resizes via bilinear interpolation to **`160 × 160` RGB** (`dataset_processed/aligned/`).
4. **Photometric Normalization:** Standardizes input tensors using `(pixel - 127.5) / 128.0` prior to embedding extraction, followed by **unit $L_2$ normalization** ($\|\mathbf{e}\|_2 = 1.0000$).
5. **Audit Logging:** Saved in `ml_pipeline/reports/preprocessing_report.json` (`40/40` aligned, `0` rejected, `2` flagged for mild softness). Original `dataset_raw/` remains untouched.

---

## 3. Dataset Split Design (Zero Data Leakage)

To calibrate and test open-set rejection without touching held-out test subjects during threshold selection, the `40` real identities were partitioned deterministically (`seed = 20261025`) by **disjoint student identity**:

- **Enrolled Gallery Split (`28` identities):** Serves as the registered classroom database during evaluation.
- **Validation Unseen Split (`6` disjoint identities):** Used exclusively to inspect impostor similarity scores against the `28` gallery identities ($\binom{28}{2} + 28 \times 6 = 378 + 168 + \binom{6}{2} = 561$ validation impostor pairs) and select $\tau^*$.
- **Held-Out Test Unseen Split (`6` disjoint identities):** Never seen during enrollment or threshold calibration; used strictly once to measure Held-Out Unknown Rejection Rate and Held-Out Pairwise FAR ($6 \times 28 = 168$ test impostor comparisons).
- **Production Application Enrollment:** After evaluation completed and artifacts were frozen, all `40` verified student $L_2$ embeddings were enrolled into `attendance.db` and `backend/attendance.db`.

---

## 4. Pipeline Architecture: Training vs. Extraction vs. Enrollment vs. Calibration

| Stage | Performed? | Technical Explanation |
| :--- | :--- | :--- |
| **1. Training FaceNet from Scratch** | **No (Intentionally Avoided)** | Training a multi-million-parameter CNN from scratch or fine-tuning on `40` single-image subjects causes catastrophic overfitting and collapses open-set generalization. |
| **2. Separate Softmax Classifier** | **No (SSPP Constraint)** | With $n_i = 1$ sample per class and open-set classroom requirements (new students + unknown visitors), nearest-neighbor cosine matching in a metric space is strictly superior to a closed-set $K$-way linear head. |
| **3. Pretrained Embedding Extraction** | **Yes (Executed)** | Used pretrained ResNet-34 FaceNet-equivalent metric backbone (`128-D` descriptor) trained on millions of faces to extract discriminative embeddings. |
| **4. Biometric Gallery Enrollment** | **Yes (Executed)** | Extracted and $L_2$-normalized `40` student embeddings into SQLite (`face_embeddings`) and private `biometric_gallery.json`. |
| **5. Validation Threshold Calibration** | **Yes (Executed)** | Empirically calibrated cosine acceptance threshold $\tau^* = 0.960$ on the `561` validation impostor pairs. |

---

## 5. Threshold Calibration & Embedding Geometry Discovery

A critical empirical finding emerged when inspecting all **780 real cross-identity impostor pairs** across the LBRCE dataset (`ml_pipeline/reports/impostor_similarity_distribution.svg` and `far_vs_threshold_curve.svg`):
- Because the ResNet-34 128-D descriptor outputs non-zero-mean positive-cone activations ($\|\mathbf{v}\|_2 \approx 1.42$ prior to normalization), $L_2$-normalized cosine similarity between **two different students** spans **`[0.8484, 0.9604]`** with **`mean = 0.9155 ± 0.0195`**, **`95th percentile = 0.9437`**, and **`99th percentile = 0.9546`**.
- **Why naive thresholds fail:** Using an uncalibrated default cosine threshold of `0.60` or `0.85` produces **`99.7% – 100.0%` False Acceptance Rate (FAR)**—meaning every unknown visitor would be falsely marked present as a registered student!
- **Validation Calibration:** On the validation split (`561` pairs), the maximum impostor cosine similarity was `0.9562`. Adding a `+0.0038` safety margin yielded **$\tau^* = 0.960$** (equivalent to normalized Euclidean distance $d_{L_2} = \sqrt{2(1 - 0.960)} = \mathbf{0.2828}$).

| Cosine Threshold ($\tau$) | Equivalent $L_2$ Distance | False Accepts (out of 780 Real Pairs) | Empirical Impostor FAR (%) |
| :---: | :---: | :---: | :---: |
| `0.840` | `0.5657` | `780 / 780` | `100.00%` |
| `0.885` | `0.4796` | `720 / 780` | `92.31%` |
| `0.915` | `0.4123` | `426 / 780` | `54.62%` |
| `0.930` | `0.3742` | `190 / 780` | `24.36%` |
| `0.945` | `0.3317` | `32 / 780` | `4.10%` |
| **`0.960` ($\tau^*$)** | **`0.2828`** | **`1 / 780` (`0 / 168` Held-Out)** | **`0.13%` (`0.00%` Held-Out)** |
| `0.975` | `0.2236` | `0 / 780` | `0.00%` |

Visualizations saved in `ml_pipeline/reports/`:
- `ml_pipeline/reports/impostor_similarity_distribution.svg`
- `ml_pipeline/reports/far_vs_threshold_curve.svg`

---

## 6. Held-Out Unseen Test & Multi-Face Classroom Benchmarks

### 6.1 Held-Out Open-Set Unknown Rejection (`6` Unseen Students vs. `28` Enrolled Gallery)
All `6` held-out unseen student identities were tested against the `28`-student gallery at $\tau^* = 0.960$:
- `Unseen_Test_Subject_4`: max gallery cosine = `0.9579` < `0.960` $\rightarrow$ **`REJECTED_UNKNOWN`**
- `Unseen_Test_Subject_26`: max gallery cosine = `0.9562` < `0.960` $\rightarrow$ **`REJECTED_UNKNOWN`**
- `Unseen_Test_Subject_37`: max gallery cosine = `0.9562` < `0.960` $\rightarrow$ **`REJECTED_UNKNOWN`**
- `Unseen_Test_Subject_27`: max gallery cosine = `0.9360` < `0.960` $\rightarrow$ **`REJECTED_UNKNOWN`**
- `Unseen_Test_Subject_14`: max gallery cosine = `0.9593` < `0.960` $\rightarrow$ **`REJECTED_UNKNOWN`**
- `Unseen_Test_Subject_6`: max gallery cosine = `0.9425` < `0.960` $\rightarrow$ **`REJECTED_UNKNOWN`**
- **Result:** **`6 / 6` (`100.0%`) Unknown Rejection Rate**, **`0 / 168` (`0.00%`) Held-Out Pairwise FAR**.

### 6.2 Multi-Face & Edge-Case Verification Suite
1. **Single Registered Student Frame:** `1/1` face detected (`score = 0.9399`), matched to ground-truth identity (`cosine = 0.9986`).
2. **4 Registered Students Multi-Face Frame:** `4/4` faces simultaneously detected in `785.05 ms` (`196.26 ms/face`), **`4/4` (`100%`)** matched to their exact ground-truth identities (`cosine = 0.9636 – 0.9804`).
3. **Mixed Classroom Scene (`2` Registered + `2` Held-Out Unknown Students):** `4/4` faces detected; both registered students accepted (`cosine = 0.9666, 0.9646`) and both unseen unknown students rejected as `Unknown` (`cosine = 0.9508, 0.9463`) — **`4/4` (`100%`)** decision accuracy.
4. **Zero-Face / Empty Classroom Frame:** `0` faces detected (`0` false positives).
5. **Repeated Appearance of Same Student in One Frame:** `2` detections of the same student deduplicated to **`1` unique attendance record**.

### 6.3 Photometric & Geometric Perturbation Stress Test (`10` Subjects × `6` Regimes = `60` Trials)
*(Note: Evaluates detector + alignment robustness; not a substitute for multi-day classroom photos.)*

| Perturbation Regime | Detected | Correct Match | False Reject (`Unknown`) | Wrong Student ID | Mean Cosine Sim |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Low Lighting (`alpha=0.55, beta=-20`) | `10 / 10` | `10 / 10` | `0` | `0` | `0.9947` |
| Bright Over-lit (`alpha=1.25, beta=+25`) | `10 / 10` | `9 / 10` | `1` | `0` | `0.9849` |
| Head Roll Tilt (`+12°` in-plane rotation) | `10 / 10` | `10 / 10` | `0` | `0` | `0.9860` |
| Small / Distant Face (`96 px` width) | `10 / 10` | `8 / 10` | `2` | `0` | `0.9684` |
| Partial Lower-Face Occlusion (`32%` masked) | `10 / 10` | `7 / 10` | `3` | `0` | `0.9697` |
| Poor Quality / Motion Blur (`7×7` kernel) | `10 / 10` | `9 / 10` | `1` | `0` | `0.9735` |
| **Aggregate Stress Benchmark** | **`60 / 60` (`100%`)** | **`53 / 60` (`88.33%`)** | **`7 / 60` (`11.67%`)** | **`0 / 60` (`0.00%`)** | **`0.9795`** |

---

## 7. Saved Artifacts & Locations

- **Public Configuration & Anonymized Reports (Committed):**
  - `ml_pipeline/configs/model_config.json` — Backbone, input size (`160×160`), L2 descriptor spec.
  - `ml_pipeline/configs/preprocessing_config.json` — Detection threshold (`0.45`), 68-landmark eye alignment margin (`0.28`), normalization parameters.
  - `ml_pipeline/configs/threshold_config.json` — Validation-calibrated $\tau^* = 0.960$, $d_{L_2} = 0.2828$, and 780-pair FAR sweep table.
  - `ml_pipeline/reports/dataset_summary.json` — Dataset audit without personal identifiers.
  - `ml_pipeline/reports/preprocessing_report.json` — Alignment & Laplacian sharpness audit.
  - `ml_pipeline/reports/evaluation_metrics.json` — Unseen open-set, multi-face, perturbation, and latency metrics.
  - `ml_pipeline/reports/impostor_similarity_distribution.svg` & `far_vs_threshold_curve.svg` — Vector plots.
- **Private Protected Biometric Storage (Gitignored, `0600` Permissions):**
  - `ml_pipeline/artifacts/biometric_gallery.json` — Enrolled 128-D L2 vectors.
  - `ml_pipeline/artifacts/identity_mapping.json` — Verified roll-number index mapping.
  - `attendance.db` & `backend/attendance.db` — Relational SQLite tables (`students`, `face_embeddings`, `attendance`, `settings`).

---

## 8. Final Summary Table of Dataset Statistics & Model Performance

| Metric Category | Metric Name | Measured Value | Status / Interpretation |
| :--- | :--- | :--- | :--- |
| **Dataset** | Total Raw Images / Unique Identities | `40` JPEGs / `40` Students | `36` Regular (2024) + `4` Lateral (2025) AI&DS |
| **Dataset** | Corrupted / Duplicate Images | `0` Corrupted / `0` Duplicates | Verified via SHA-256 & 64-bit perceptual `dHash` |
| **Detection** | Raw Dataset Face Detection Rate | `100.0%` (`40 / 40`) | `160×160` 68-landmark affine crops saved |
| **Calibration** | Selected Cosine Threshold ($\tau^*$) | `0.960` ($d_{L_2} = 0.2828$) | Calibrated on `561` validation impostor pairs |
| **Open-Set Test** | Unknown-Person Rejection Rate | `100.0%` (`6 / 6` unseen subjects) | Zero unknown visitors misclassified as enrolled |
| **Open-Set Test** | Held-Out Pairwise False Acceptance Rate (FAR) | `0.00%` (`0 / 168` pairs) | Full-dataset 780-pair impostor FAR = `0.13%` (`1/780`) |
| **Cross-Session** | Genuine Cross-Session Precision / Recall / F1 / FRR | `N/A` (`0` genuine pairs in SSPP data) | Requires $\ge 3$ multi-day classroom photos per student |
| **Multi-Face** | 4-Student & Mixed Registered+Unknown Scenes | `100.0%` (`4/4` & `4/4` decisions) | In-frame & session duplicate attendance prevented |
| **Perturbations** | 6-Regime Stress Test (`60` trials) | `88.33%` Recall, `0.00%` Wrong ID | Fails safe to `Unknown` under heavy mask/blur |
| **Latency** | CPU WASM Inference Time | `591.52 ms`/img (`196.26 ms`/face) | Singleton model & cached gallery loaded once at startup |
| **Geofencing** | Campus Radius & Coordinate Policy | `100 m` radius, Admin Confirmation Required | Haversine check enforced on backend before every DB write |

---

## 9. Limitations, Security Audit & Recommendations

1. **Single-Sample-Per-Person (SSPP) Gallery Limitation:** Enrolling from a single studio ID photo makes $\tau^* = 0.960$ conservative—large appearance shifts (new spectacles, facial hair, steep classroom camera pitch, or motion blur) increase False Rejection (`Unknown`) rather than risking False Acceptance. **Recommendation:** Capture **3–5 consented classroom/webcam images per student** across frontal, $\pm 15^\circ$ yaw, and varied indoor lighting, and store their per-sample + centroid $L_2$ embeddings.
2. **Presentation Attack / Spoofing Vulnerability:** Standard 2D RGB cameras without depth or challenge-response liveness cannot distinguish a live student from a high-resolution photograph held up to a webcam. **Recommendation:** Add randomized eye-blink / head-turn challenge-response liveness using the 68 facial landmarks (Eye Aspect Ratio) before accepting self-service kiosk attendance.
3. **Browser Geolocation Spoofing:** Client-reported HTML5 GPS coordinates can be overridden via browser developer tools or mock-location drivers, even when Haversine math runs on the server. **Recommendation:** Pair classroom faculty-operated cameras with campus Wi-Fi subnet/BSSID verification or rotating classroom-projected TOTP codes.
