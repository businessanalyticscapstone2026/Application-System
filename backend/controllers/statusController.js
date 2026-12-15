import { supabase } from "../supabase.js";
import { authenticateApplicationPin } from "../services/applicationService.js";

export async function getApplicationStatus(req, res) {
    const applicationId = req.params.applicationId;

    try {
        const authorization = await authenticateApplicationPin(applicationId, req.body?.pin);
        if (!authorization.verified) return res.status(403).json({ success: false, message: "Application ID or PIN is incorrect." });
    } catch (error) {
        console.error("Application verification error:", error.message);
        return res.status(503).json({ success: false, message: "Unable to verify application right now." });
    }

    if (!applicationId) {
        return res.status(400).json({
            success: false,
            message: "Application ID is required."
        });
    }

    try {
        // Get the applicant's basic information
        const {
            data: applicationRow,
            error: applicationError
        } = await supabase
            .from("applications")
            .select(
                "application_id, first_name, middle_name, surname"
            )
            .eq("application_id", applicationId)
            .maybeSingle();

        if (applicationError) {
            throw applicationError;
        }

        if (!applicationRow) {
            return res.status(404).json({
                success: false,
                message: "Application not found."
            });
        }

        // Get the latest status-history entry
        const {
            data: statusHistoryRows,
            error: statusHistoryError
        } = await supabase
            .from("application_status_history")
            .select("status, updated_at")
            .eq("application_id", applicationId)
            .order("updated_at", { ascending: false })
            .limit(1);

        if (statusHistoryError) {
            throw statusHistoryError;
        }

        const latestStatus =
            statusHistoryRows && statusHistoryRows.length > 0
                ? statusHistoryRows[0]
                : null;

        const statusText =
            latestStatus?.status ||
            "Pending";

        const {
            data: activeIdRequest,
            error: idRequestError
        } = await supabase
            .from("id_requests")
            .select("id, request_status, reason, other_reason, requested_at")
            .eq("application_id", applicationId)
            .in(
                "request_status",
                ["Pending", "Under Review", "In Process", "Ready for Release", "Completed"]
            )
            .maybeSingle();

        if (idRequestError) {
            throw idRequestError;
        }

        const applicantName = [
            applicationRow.first_name,
            applicationRow.middle_name,
            applicationRow.surname
        ]
            .filter(Boolean)
            .join(" ")
            .trim();

        return res.status(200).json({
            success: true,
            application_id: applicationRow.application_id,
            applicant: applicantName || "Applicant",
            status: statusText,
            status_updated_at: latestStatus?.updated_at || null,

            has_active_id_request: Boolean(activeIdRequest),

            id_request: activeIdRequest
                ? {
                    id: activeIdRequest.id,
                    status: activeIdRequest.request_status,
                    reason: activeIdRequest.reason,
                    other_reason: activeIdRequest.other_reason,
                    requested_at: activeIdRequest.requested_at
                }
                : null
        });

    } catch (error) {
        console.error("Status lookup error:", error);

        return res.status(500).json({
            success: false,
            message:
                error.message ||
                "Unable to fetch application status."
        });
    }
}
