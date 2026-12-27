import os
import json
import math
import base64

THRESHOLD_CONFIG_PATH = os.path.abspath(
    os.path.join(os.path.dirname(__file__), '..', 'ml_pipeline', 'configs', 'threshold_config.json')
)


def l2_normalize_list(vec: list) -> list:
    norm = math.sqrt(sum(float(x) * float(x) for x in vec))
    if norm == 0.0:
        return [float(x) for x in vec]
    return [float(x) / norm for x in vec]


def cosine_similarity(vec_a: list, vec_b: list) -> float:
    """
    Computes cosine similarity between two embedding vectors after L2 normalization.
    """
    if len(vec_a) != len(vec_b) or len(vec_a) == 0:
        return 0.0
    a = l2_normalize_list(vec_a)
    b = l2_normalize_list(vec_b)
    return sum(x * y for x, y in zip(a, b))


def euclidean_distance(vec_a: list, vec_b: list) -> float:
    if len(vec_a) != len(vec_b):
        return float('inf')
    a = l2_normalize_list(vec_a)
    b = l2_normalize_list(vec_b)
    return math.sqrt(sum((x - y) ** 2 for x, y in zip(a, b)))


def match_face(embedding: list, registered_faces: list, threshold: float = 0.960) -> dict:
    """
    Matches an L2-normalized face embedding vector against registered student embeddings.
    Returns student name and roll_number ONLY when similarity >= threshold.
    Returns 'Unknown' with null identifiers for rejected matches.
    """
    query_l2 = l2_normalize_list(embedding)
    best_match = None
    max_sim = -1.0
    min_dist = float('inf')

    for candidate in registered_faces:
        cand_emb = candidate.get('l2_embedding') or l2_normalize_list(candidate['embedding'])
        if len(query_l2) != len(cand_emb):
            continue
        sim = sum(x * y for x, y in zip(query_l2, cand_emb))
        dist = math.sqrt(sum((x - y) ** 2 for x, y in zip(query_l2, cand_emb)))

        if sim > max_sim:
            max_sim = sim
            min_dist = dist
            best_match = candidate

    is_recognized = max_sim >= threshold and best_match is not None

    if is_recognized:
        return {
            'student_id': best_match['student_id'],
            'name': best_match['name'],
            'roll_number': best_match['roll_number'],
            'department': best_match['department'],
            'section': best_match['section'],
            'similarity': round(max_sim, 4),
            'confidence': round(max_sim, 4),
            'euclidean_distance': round(min_dist, 4),
            'is_recognized': True,
            'decision': 'ACCEPT_MATCH',
        }

    return {
        'student_id': None,
        'name': 'Unknown',
        'roll_number': None,
        'department': None,
        'section': None,
        'similarity': round(max(0.0, max_sim), 4),
        'confidence': round(max(0.0, max_sim), 4),
        'euclidean_distance': round(min_dist, 4) if min_dist != float('inf') else None,
        'is_recognized': False,
        'decision': 'REJECT_UNKNOWN',
    }


def match_multiple_faces(detected_faces: list, registered_faces: list, threshold: float = 0.960) -> list:
    results = []
    for face in detected_faces:
        emb = face['embedding']
        match = match_face(emb, registered_faces, threshold)
        if 'box' in face and face['box'] is not None:
            match['box'] = face['box']
        results.append(match)
    return results


class FaceRecognitionGallerySingleton:
    """
    Loads the saved threshold artifact, optional Python MTCNN + FaceNet models,
    and SQLite L2-normalized student gallery once in memory without retraining on each request.
    """

    def __init__(self):
        self._gallery_cache = None
        self._calibrated_threshold = self._load_threshold_artifact()
        self._detector = None
        self._embedder = None
        self._cv_loaded = False

    def _load_threshold_artifact(self) -> float:
        if os.path.exists(THRESHOLD_CONFIG_PATH):
            try:
                with open(THRESHOLD_CONFIG_PATH, 'r', encoding='utf-8') as f:
                    cfg = json.load(f)
                    return float(cfg.get('selectedCosineThreshold', 0.960))
            except Exception:
                pass
        return 0.960

    def _ensure_cv_models(self):
        if self._cv_loaded:
            return
        try:
            from mtcnn import MTCNN
            from keras_facenet import FaceNet
            self._detector = MTCNN()
            self._embedder = FaceNet()
            self._cv_loaded = True
        except ImportError as exc:
            raise RuntimeError(
                f'Python MTCNN/FaceNet packages not installed ({exc}). '
                'Install backend/requirements.txt or use precomputed 128-D embeddings.'
            ) from exc

    def extract_faces_from_base64(self, b64_str: str) -> list:
        self._ensure_cv_models()
        import cv2
        import numpy as np

        if ',' in b64_str:
            b64_str = b64_str.split(',', 1)[1]
        raw_bytes = base64.b64decode(b64_str)
        arr = np.frombuffer(raw_bytes, dtype=np.uint8)
        bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if bgr is None:
            raise ValueError('Invalid or corrupted image file')
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        dets = self._detector.detect_faces(rgb)

        extracted = []
        for d in dets:
            x, y, w, h = [max(0, int(v)) for v in d['box']]
            crop = cv2.resize(rgb[y:y + h, x:x + w], (160, 160))
            emb = self._embedder.embeddings(np.expand_dims(crop, axis=0))[0].tolist()
            extracted.append({
                'box': {'x': x, 'y': y, 'width': w, 'height': h},
                'embedding': l2_normalize_list(emb),
                'score': round(float(d['confidence']), 4),
            })
        return extracted

    def invalidate_cache(self):
        self._gallery_cache = None

    def get_gallery(self, get_conn_fn) -> list:
        if self._gallery_cache is None:
            conn = get_conn_fn()
            rows = conn.execute("""
                SELECT s.student_id, s.name, s.roll_number, s.department, s.section, e.embedding_json
                FROM face_embeddings e
                JOIN students s ON e.student_id = s.student_id
            """).fetchall()
            conn.close()
            self._gallery_cache = [
                {
                    'student_id': r['student_id'],
                    'name': r['name'],
                    'roll_number': r['roll_number'],
                    'department': r['department'],
                    'section': r['section'],
                    'embedding': json.loads(r['embedding_json']),
                    'l2_embedding': l2_normalize_list(json.loads(r['embedding_json'])),
                }
                for r in rows
            ]
        return self._gallery_cache

    @property
    def default_threshold(self) -> float:
        return self._calibrated_threshold


gallery_singleton = FaceRecognitionGallerySingleton()
