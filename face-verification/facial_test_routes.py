"""Temporary, access-key-protected SFace evaluation endpoint.

Compares two uploaded images directly using the application's YuNet and SFace
implementation. MiniFASNetV2 liveness is intentionally excluded to isolate
facial matching. Uploaded images are processed in memory and are not stored.
"""
import hmac
import os

import cv2
from fastapi import APIRouter, File, Header, HTTPException, UploadFile

from main import (
    SFACE_COSINE_THRESHOLD,
    create_face_recognizer,
    decode_uploaded_image,
    detect_single_face,
)

router = APIRouter()


@router.post("/test-face-match")
async def test_face_match(
    image_a: UploadFile = File(...),
    image_b: UploadFile = File(...),
    x_facial_test_key: str = Header(default=""),
):
    expected_key = os.getenv("FACIAL_TEST_API_KEY", "")
    if not expected_key or not hmac.compare_digest(x_facial_test_key, expected_key):
        raise HTTPException(status_code=403, detail="Facial evaluation access is not authorized.")

    image_a_bytes = await image_a.read(10 * 1024 * 1024 + 1)
    image_b_bytes = await image_b.read(10 * 1024 * 1024 + 1)
    if len(image_a_bytes) > 10 * 1024 * 1024 or len(image_b_bytes) > 10 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Each image must be 10 MB or smaller.")

    image_a_decoded = decode_uploaded_image(image_a_bytes)
    image_b_decoded = decode_uploaded_image(image_b_bytes)
    del image_a_bytes, image_b_bytes
    if image_a_decoded is None or image_b_decoded is None:
        raise HTTPException(status_code=400, detail="One or both uploaded files are not valid images.")

    result_a, error_a = detect_single_face(image_a_decoded)
    result_b, error_b = detect_single_face(image_b_decoded)
    del image_a_decoded, image_b_decoded
    if error_a or result_a is None:
        raise HTTPException(status_code=422, detail=f"Image A: {error_a or 'face detection failed'}.")
    if error_b or result_b is None:
        raise HTTPException(status_code=422, detail=f"Image B: {error_b or 'face detection failed'}.")

    recognizer = create_face_recognizer()
    aligned_a = recognizer.alignCrop(result_a["image"], result_a["face"])
    aligned_b = recognizer.alignCrop(result_b["image"], result_b["face"])
    features_a = recognizer.feature(aligned_a)
    features_b = recognizer.feature(aligned_b)
    score = float(recognizer.match(features_a, features_b, cv2.FaceRecognizerSF_FR_COSINE))
    matched = score >= SFACE_COSINE_THRESHOLD

    return {
        "success": True,
        "method": "YuNet face detection + SFace cosine similarity",
        "similarity": round(score, 4),
        "threshold": SFACE_COSINE_THRESHOLD,
        "decision": "match" if matched else "nonmatch",
        "imageA": {"faceDetected": True, "detectionConfidence": round(float(result_a["confidence"]), 4)},
        "imageB": {"faceDetected": True, "detectionConfidence": round(float(result_b["confidence"]), 4)},
        "stored": False,
        "message": "Comparison completed. This result is for controlled evaluation only and is not an identity determination."
    }
}
