"""
Reproducible Python Dataset Inspection & MTCNN Preprocessing Pipeline
Project: Real-Time Multi-Face Recognition-Based Attendance System Using Computer Vision
Institution: LBRCE, Mylavaram, Andhra Pradesh
"""
import os
import re
import cv2
import json
import hashlib
import numpy as np
from mtcnn import MTCNN

ROLL_REGEX = re.compile(r'^(?:P-)?([0-9]{2}76[15]A[0-9]{4})$', re.IGNORECASE)
IMAGE_EXTS = {'.jpg', '.jpeg', '.png', '.webp', '.bmp'}
VIDEO_EXTS = {'.mp4', '.avi', '.mov', '.mkv', '.webm'}


def parse_roll_label(filename: str):
    stem = os.path.splitext(os.path.basename(filename))[0]
    m = ROLL_REGEX.match(stem)
    if not m:
        return None
    roll = m.group(1).upper()
    entry_type = 'Lateral Entry' if roll[4:6] == '5A' else 'Regular Entry'
    branch_code = roll[6:8]
    branch_map = {
        '05': 'Computer Science and Engineering',
        '04': 'Electronics & Communication Engg',
        '54': 'Artificial Intelligence & Data Science',
        '12': 'Information Technology',
    }
    return {
        'roll_number': roll,
        'entry_type': entry_type,
        'department': branch_map.get(branch_code, f'Branch {branch_code}'),
    }


def compute_dhash64(bgr_img: np.ndarray) -> str:
    gray = cv2.cvtColor(bgr_img, cv2.COLOR_BGR2GRAY)
    resized = cv2.resize(gray, (9, 8), interpolation=cv2.INTER_AREA)
    diff = resized[:, 1:] > resized[:, :-1]
    return ''.join('1' if b else '0' for b in diff.flatten())


def align_face_mtcnn(rgb_img: np.ndarray, box: list, keypoints: dict, target_size=(160, 160), margin_ratio=0.18):
    left_eye = np.array(keypoints['left_eye'], dtype=np.float32)
    right_eye = np.array(keypoints['right_eye'], dtype=np.float32)
    d_eye = right_eye - left_eye
    angle_deg = float(np.degrees(np.arctan2(d_eye[1], d_eye[0])))
    eye_center = ((left_eye[0] + right_eye[0]) / 2.0, (left_eye[1] + right_eye[1]) / 2.0)

    rot_mat = cv2.getRotationMatrix2D(eye_center, angle_deg, 1.0)
    h, w = rgb_img.shape[:2]
    rotated = cv2.warpAffine(rgb_img, rot_mat, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)

    x, y, bw, bh = box
    cx, cy = x + bw / 2.0, y + bh / 2.0
    side = max(bw, bh) * (1.0 + 2.0 * margin_ratio)
    x1 = max(0, int(round(cx - side / 2.0)))
    y1 = max(0, int(round(cy - side / 2.0)))
    x2 = min(w, int(round(cx + side / 2.0)))
    y2 = min(h, int(round(cy + side / 2.0)))

    crop = rotated[y1:y2, x1:x2]
    aligned = cv2.resize(crop, target_size, interpolation=cv2.INTER_AREA)
    normalized = (aligned.astype(np.float32) - 127.5) / 128.0
    return aligned, normalized, round(angle_deg, 2)


def run_inspection_and_preprocessing(raw_dir='dataset_raw', out_aligned_dir='dataset_processed/aligned_py'):
    os.makedirs(out_aligned_dir, exist_ok=True)
    detector = MTCNN()
    entries = sorted(os.listdir(raw_dir))

    summary_logs = []
    for idx, fname in enumerate(entries, start=1):
        ext = os.path.splitext(fname)[1].lower()
        if ext not in IMAGE_EXTS:
            continue
        fpath = os.path.join(raw_dir, fname)
        with open(fpath, 'rb') as fp:
            raw_bytes = fp.read()
        sha256 = hashlib.sha256(raw_bytes).hexdigest()

        bgr = cv2.imread(fpath)
        if bgr is None:
            summary_logs.append({'file_index': idx, 'status': 'CORRUPTED'})
            continue

        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
        lap_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
        detections = detector.detect_faces(rgb)

        flags = []
        if lap_var < 35.0:
            flags.append('LOW_SHARPNESS_BLURRY')
        if len(detections) == 0:
            flags.append('NO_FACE_DETECTED')
        elif len(detections) > 1:
            flags.append('MULTIPLE_FACES_IN_ENROLLMENT_IMAGE')

        roll_meta = parse_roll_label(fname)
        if detections:
            primary = max(detections, key=lambda d: d['box'][2] * d['box'][3])
            aligned_rgb, _, roll_angle = align_face_mtcnn(rgb, primary['box'], primary['keypoints'])
            out_path = os.path.join(out_aligned_dir, f'aligned_{idx:02d}.jpg')
            cv2.imwrite(out_path, cv2.cvtColor(aligned_rgb, cv2.COLOR_RGB2BGR))
        else:
            roll_angle = 0.0

        summary_logs.append({
            'anon_id': f'Subject_{idx:02d}',
            'entry_type': roll_meta['entry_type'] if roll_meta else 'Unknown',
            'shape': list(rgb.shape),
            'sha256_prefix': sha256[:12],
            'dhash64': compute_dhash64(bgr),
            'laplacian_variance': round(lap_var, 2),
            'detected_faces': len(detections),
            'eye_roll_deg': roll_angle,
            'flags': flags,
        })

    return summary_logs


if __name__ == '__main__':
    logs = run_inspection_and_preprocessing()
    print(f'Processed {len(logs)} images via MTCNN alignment pipeline.')
