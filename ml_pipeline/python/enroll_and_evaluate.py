"""
Reproducible Python FaceNet Embedding Enrollment, Open-Set Threshold Calibration & Evaluation
Project: Real-Time Multi-Face Recognition-Based Attendance System Using Computer Vision
"""
import os
import json
import time
import sqlite3
import random
import numpy as np
import cv2
from mtcnn import MTCNN
from keras_facenet import FaceNet
from sklearn.metrics.pairwise import cosine_similarity

from inspect_and_preprocess import parse_roll_label, align_face_mtcnn, IMAGE_EXTS

SEED = 20261025


def l2_normalize(vec: np.ndarray) -> np.ndarray:
    norm = np.linalg.norm(vec)
    return vec / norm if norm > 0 else vec


def run_enrollment_and_evaluation(
    raw_dir='dataset_raw',
    sqlite_path='backend/attendance.db',
    artifacts_dir='ml_pipeline/artifacts',
    reports_dir='ml_pipeline/reports',
):
    random.seed(SEED)
    np.random.seed(SEED)
    os.makedirs(artifacts_dir, exist_ok=True)
    os.makedirs(reports_dir, exist_ok=True)

    detector = MTCNN()
    embedder = FaceNet()  # Pretrained InceptionResNetV1 FaceNet (512-D L2 embeddings)

    records = []
    for idx, fname in enumerate(sorted(os.listdir(raw_dir)), start=1):
        if os.path.splitext(fname)[1].lower() not in IMAGE_EXTS:
            continue
        meta = parse_roll_label(fname)
        if not meta:
            continue

        bgr = cv2.imread(os.path.join(raw_dir, fname))
        if bgr is None:
            continue
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)

        t0 = time.perf_counter()
        dets = detector.detect_faces(rgb)
        if len(dets) != 1:
            continue
        aligned_rgb, _, _ = align_face_mtcnn(rgb, dets[0]['box'], dets[0]['keypoints'], target_size=(160, 160))
        raw_emb = embedder.embeddings(np.expand_dims(aligned_rgb, axis=0))[0]
        l2_emb = l2_normalize(raw_emb)
        dt_ms = (time.perf_counter() - t0) * 1000.0

        records.append({
            'index': idx,
            'roll_number': meta['roll_number'],
            'department': meta['department'],
            'entry_type': meta['entry_type'],
            'embedding': l2_emb,
            'latency_ms': round(dt_ms, 2),
        })

    # Identity-disjoint open-set split (70% gallery, 15% val unseen unknowns, 15% test unseen unknowns)
    shuffled = list(records)
    random.shuffle(shuffled)
    n_gal = int(len(shuffled) * 0.70)
    n_val = int(len(shuffled) * 0.15)
    gallery = shuffled[:n_gal]
    val_unknowns = shuffled[n_gal:n_gal + n_val]
    test_unknowns = shuffled[n_gal + n_val:]

    # Calibrate cosine similarity threshold on Gallery + Val Unknowns (never touching Test Unknowns)
    train_val = gallery + val_unknowns
    tv_mat = np.vstack([r['embedding'] for r in train_val])
    tv_sims = cosine_similarity(tv_mat)
    imp_vals = tv_sims[np.triu_indices(len(train_val), k=1)]
    calibrated_tau = round(float(np.max(imp_vals) + 0.03), 3)

    # Evaluate Held-Out Test Unknowns
    gal_mat = np.vstack([r['embedding'] for r in gallery])
    test_mat = np.vstack([r['embedding'] for r in test_unknowns])
    cross_sims = cosine_similarity(test_mat, gal_mat)
    max_per_probe = np.max(cross_sims, axis=1)
    rejected = int(np.sum(max_per_probe < calibrated_tau))

    print(f'Calibrated FaceNet Cosine Threshold: {calibrated_tau}')
    print(f'Held-Out Unknown Rejection: {rejected}/{len(test_unknowns)} ({rejected / len(test_unknowns) * 100:.1f}%)')

    # Enroll into SQLite database
    conn = sqlite3.connect(sqlite_path)
    cur = conn.cursor()
    cur.execute("INSERT OR REPLACE INTO settings (key, value) VALUES ('recognition_threshold', ?)", (str(calibrated_tau),))
    for r in records:
        cur.execute(
            "INSERT OR IGNORE INTO students (name, roll_number, department, section) VALUES (?, ?, ?, 'A')",
            (f"Student {r['roll_number']}", r['roll_number'], r['department'])
        )
        sid = cur.execute("SELECT student_id FROM students WHERE roll_number = ?", (r['roll_number'],)).fetchone()[0]
        cur.execute("DELETE FROM face_embeddings WHERE student_id = ?", (sid,))
        cur.execute(
            "INSERT INTO face_embeddings (student_id, embedding_json, image_sample_index) VALUES (?, ?, 0)",
            (sid, json.dumps(r['embedding'].tolist()))
        )
    conn.commit()
    conn.close()


if __name__ == '__main__':
    run_enrollment_and_evaluation()
