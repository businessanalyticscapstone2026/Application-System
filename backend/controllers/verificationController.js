import { hydrateUploadedFiles } from "../services/storageService.js";
import { timingSafeEqual } from "node:crypto";

const SERVICE_URLS = {
    face: process.env.FACE_VERIFICATION_URL,
    document: process.env.DOCUMENT_VERIFICATION_URL,
    age: process.env.AGE_VERIFICATION_URL
};

export async function verificationHealth(req, res) {
    const names = ["face", "document", "age"];
    const checks = await Promise.all(names.map(async (name) => {
        const base = SERVICE_URLS[name];
        if (!base) return [name, { ok: false, error: "Service binding is missing." }];
        try {
            const url = new URL("health", base.replace(/\/+$/, "") + "/");
            const response = await fetch(url, {
                method: "GET",
                signal: AbortSignal.timeout(8000),
                headers: { "Accept": "application/json" }
            });
            const body = await response.json().catch(() => null);
            const configured = name === "face"
                ? Object.values(body?.models || {}).every(Boolean) && Object.keys(body?.models || {}).length === 3
                : body?.ocrConfigured === true;
            return [name, {
                ok: response.ok && body?.success === true && configured,
                status: response.status,
                configured,
                details: name === "face" ? body?.models || null : { ocrConfigured: body?.ocrConfigured === true }
            }];
        } catch (error) {
            return [name, { ok: false, error: error.name === "TimeoutError" ? "Health check timed out." : "Service is unreachable." }];
        }
    }));
    const services = Object.fromEntries(checks);
    const healthy = Object.values(services).every((item) => item.ok);
    return res.status(healthy ? 200 : 503).json({
        success: healthy,
        services
    });
}

async function forwardMultipart(service, endpoint, fields, files) {
    const base = SERVICE_URLS[service];
    if (!base) throw Object.assign(new Error(service + " verification service is not configured."), { status: 503 });
    const body = new FormData();
    for (const [key, value] of Object.entries(fields || {})) {
        if (value !== undefined && value !== null && value !== "") body.append(key, String(value));
    }
    for (const [field, file] of Object.entries(files || {})) {
        if (!file?.buffer) throw Object.assign(new Error("A required uploaded file is missing."), { status: 400 });
        body.append(field, new Blob([file.buffer], { type: file.mimetype || "application/octet-stream" }), file.originalname || "upload");
    }
    const url = new URL(endpoint, base.replace(/\/+$/, "") + "/");
    const response = await fetch(url, { method: "POST", body });
    const result = await response.json().catch(() => null);
    if (!result) throw new Error("Verification service returned an invalid response.");
    return { status: response.status, result };
}

async function getUploadedFiles(req) {
    return hydrateUploadedFiles(req.body?.files || {});
}

export async function verifyFace(req, res) {
    try {
        const files = await getUploadedFiles(req);
        const source = files.valid_id_front?.[0];
        const target = files.verification_photo?.[0];
        const latestPhoto = files.latest_photo?.[0];
        const faceFiles = {
            source_image: source,
            target_image: target
        };
        if (latestPhoto?.buffer) faceFiles.latest_photo_image = latestPhoto;
        const { status, result } = await forwardMultipart("face", "verify-face", {}, faceFiles);
        return res.status(status).json(result);
    } catch (error) {
        return res.status(error.status || 502).json({ success: false, verified: false, livenessPassed: false, message: error.message || "Face verification failed." });
    }
}

export async function verifyAge(req, res) {
    try {
        const files = await getUploadedFiles(req);
        const document = files.valid_id_front?.[0];
        const { status, result } = await forwardMultipart("age", "verify-age", {
            date_of_birth: req.body?.date_of_birth
        }, { document });
        return res.status(status).json(result);
    } catch (error) {
        return res.status(error.status || 502).json({ success: false, verified: false, message: error.message || "Age verification failed." });
    }
}

export async function screenDocument(req, res) {
    try {
        const files = await getUploadedFiles(req);
        const document = files.document?.[0];
        const fields = {
            document_type: req.body?.document_type,
            first_name: req.body?.first_name,
            middle_name: req.body?.middle_name,
            surname: req.body?.surname,
            date_of_birth: req.body?.date_of_birth,
            place_of_birth: req.body?.place_of_birth,
            address: req.body?.address
        };
        const { status, result } = await forwardMultipart("document", "screen-document", fields, { document });
        return res.status(status).json(result);
    } catch (error) {
        return res.status(error.status || 502).json({ success: false, passed: false, message: error.message || "Document screening failed." });
    }
}


// =====================================================
// TEMPORARY OCR EVALUATION ENDPOINT
// Remove this handler and its route after the 30-sample evaluation.
// Requires OCR_TEST_ACCESS_KEY in Vercel environment variables.
// =====================================================
export async function verifyAgeOcrTest(req, res) {
    const configuredKey = process.env.OCR_TEST_ACCESS_KEY;
    const suppliedKey = String(req.get("x-ocr-test-key") || "");
    const expected = Buffer.from(String(configuredKey || ""));
    const supplied = Buffer.from(suppliedKey);

    if (!configuredKey) {
        return res.status(503).json({
            success: false,
            message: "OCR testing is not enabled. Configure OCR_TEST_ACCESS_KEY in Vercel."
        });
    }

    if (
        expected.length !== supplied.length ||
        !timingSafeEqual(expected, supplied)
    ) {
        return res.status(401).json({
            success: false,
            message: "Invalid OCR testing access key."
        });
    }

    if (!req.file?.buffer) {
        return res.status(400).json({
            success: false,
            message: "Select a synthetic ID image to test."
        });
    }

    if (req.file.size > 4 * 1024 * 1024) {
        return res.status(413).json({
            success: false,
            message: "Test images must be 4 MB or smaller."
        });
    }

    const dateOfBirth = String(req.body?.date_of_birth || "").trim();
    if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(dateOfBirth)) {
        return res.status(400).json({
            success: false,
            message: "Enter the date of birth in YYYY-MM-DD format."
        });
    }

    try {
        const { status, result } = await forwardMultipart(
            "age",
            "verify-age",
            { date_of_birth: dateOfBirth },
            {
                document: {
                    buffer: req.file.buffer,
                    originalname: req.file.originalname || "synthetic-test-id",
                    mimetype: req.file.mimetype || "application/octet-stream"
                }
            }
        );

        res.set("Cache-Control", "no-store");
        return res.status(status).json(result);
    } catch (error) {
        console.error("[ocr-test] Verification request failed:", error?.message || error);
        return res.status(error.status || 502).json({
            success: false,
            verified: false,
            message: "The age-verification service could not process the test image."
        });
    }
}
