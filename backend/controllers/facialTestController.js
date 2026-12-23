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

        const endpoint = new URL("test-face-match", FACE_VERIFICATION_URL.replace(/\/+$/, "") + "/");
        const response = await fetch(endpoint, {
            method: "POST",
            headers: { "x-facial-test-key": process.env.FACIAL_TEST_API_KEY },
            body,
            signal: AbortSignal.timeout(45000)
        });
        const result = await response.json().catch(() => null);
        if (!result) return res.status(502).json({ success: false, message: "The facial evaluation service returned an invalid response." });
        return res.status(response.status).json(result);
    } catch (error) {
        console.error("[facial-test] Evaluation request failed:", error?.message || error);
        return res.status(error?.name === "TimeoutError" ? 504 : 502).json({
            success: false,
            message: error?.name === "TimeoutError"
                ? "Facial comparison timed out. Please try again."
                : "Unable to complete the facial comparison."
        });
    }
}
