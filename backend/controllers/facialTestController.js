const FACE_VERIFICATION_URL = process.env.FACE_VERIFICATION_URL;

export async function evaluateFacePair(req, res) {
    try {
        const imageA = req.files?.image_a?.[0];
        const imageB = req.files?.image_b?.[0];
        if (!imageA || !imageB) {
            return res.status(400).json({ success: false, message: "Upload both Image A and Image B." });
        }
        if (imageA.size > 10 * 1024 * 1024 || imageB.size > 10 * 1024 * 1024) {
            return res.status(413).json({ success: false, message: "Each image must be 10 MB or smaller." });
        }
        if (!FACE_VERIFICATION_URL || !process.env.FACIAL_TEST_API_KEY) {
            return res.status(503).json({ success: false, message: "The temporary facial evaluation service is not configured." });
        }

        const body = new FormData();
        body.append("image_a", new Blob([imageA.buffer], { type: imageA.mimetype || "application/octet-stream" }), "image-a");
        body.append("image_b", new Blob([imageB.buffer], { type: imageB.mimetype || "application/octet-stream" }), "image-b");

        const faceServiceBase = FACE_VERIFICATION_URL.endsWith("/") ? FACE_VERIFICATION_URL : FACE_VERIFICATION_URL + "/";
        const endpoint = new URL("test-face-match", faceServiceBase);
        const response = await fetch(endpoint, {
            method: "POST",
            headers: { "x-facial-test-key": process.env.FACIAL_TEST_API_KEY },
            body,
            signal: AbortSignal.timeout(45000)
        });

        const contentType = response.headers.get("content-type") || "unknown";
        const responseText = await response.text();
        let result = null;
        try { result = responseText ? JSON.parse(responseText) : null; } catch {}

        if (!response.ok) {
            console.error("[facial-test] Face service returned", response.status, contentType, responseText.slice(0, 500));
            return res.status(response.status >= 500 ? 502 : response.status).json({
                success: false,
                message: result?.detail || result?.message || `Face verification service returned HTTP ${response.status}.`
            });
        }
        if (!result || typeof result !== "object") {
            console.error("[facial-test] Face service returned non-JSON:", contentType, responseText.slice(0, 500));
            return res.status(502).json({
                success: false,
                message: `Face verification service returned an unexpected response (${contentType}). Check the Vercel Face Verification deployment logs.`
            });
        }
        return res.status(200).json(result);
    } catch (error) {
        console.error("[facial-test] Evaluation request failed:", error?.message || error);
        return res.status(error?.name === "TimeoutError" ? 504 : 502).json({
            success: false,
            message: error?.name === "TimeoutError"
                ? "Facial comparison timed out. Please try again."
                : "Unable to reach the facial verification service. Check its Vercel deployment and logs."
        });
    }
}
