import { supabase } from "../supabase.js";
import {
    registerApplication as registerApplicationService,
    getApplicationById as getApplicationByIdService,
    updateApplication as updateApplicationService,
    submitIdRequest as submitIdRequestService,
    createDuplicateVerificationSession as createDuplicateVerificationSessionService,
    verifyDuplicateIdentity as verifyDuplicateIdentityService,
    getVerifiedDuplicateApplication as getVerifiedDuplicateApplicationService,
    updateVerifiedDuplicateApplication as updateVerifiedDuplicateApplicationService,
    recoverVerifiedApplicationId as recoverVerifiedApplicationIdService,
    updateDocumentAuthentication as updateDocumentAuthenticationService,
    authenticateApplicationPin,
    requestApplicationPinRecovery as requestApplicationPinRecoveryService,
    verifyApplicationPinRecoveryCode as verifyApplicationPinRecoveryCodeService,
    resetApplicationPinWithOtp as resetApplicationPinWithOtpService
} from "../services/applicationService.js";
import { sendApplicationIdSms } from "../services/smsService.js";
import { createUploadTicket, hydrateUploadedFiles } from "../services/storageService.js";

function readRequestPayload(req) {
    const raw = req.body?.payload;
    return typeof raw === "string" ? JSON.parse(raw) : (raw || {});
}

async function readRequestFiles(req) {
    if (req.files && Object.keys(req.files).length) return req.files;
    return await hydrateUploadedFiles(req.body?.files || {});
}


export async function createApplicationUploadTicket(req, res) {
    try {
        const ticket = await createUploadTicket({
            fileName: req.body?.fileName,
            contentType: req.body?.contentType,
            size: req.body?.size
        });
        return res.status(201).json({ success: true, ...ticket });
    } catch (error) {
        return res.status(error.status || 500).json({
            success: false,
            message: error.status ? error.message : "Unable to prepare secure file upload."
        });
    }
}

export async function testDatabase(req, res) {
    // Probe database connectivity without returning applicant records or PII.
    const { error } = await supabase
        .from("applications")
        .select("application_id")
        .limit(1);

    if (error) {
        console.error("[database-health] Supabase query failed:", error.message);
        return res.status(503).json({
            success: false,
            service: "database",
            message: "Database connection is unavailable."
        });
    }

    return res.status(200).json({
        success: true,
        service: "database",
        message: "Database connection is healthy."
    });
}

export async function requestApplicationPinRecovery(req, res) {
    const genericResponse = {
        success: true,
        message: "If the details match an enrolled application, a code will be sent. Wait one minute before asking again. If no code arrives or you cannot use your registered number, contact OSCA Bauan."
    };
    try {
        const applicationId = String(req.body?.applicationId || "").trim();
        const mobileNumber = String(req.body?.mobileNumber || "").trim();
        if (applicationId && mobileNumber) {
            await requestApplicationPinRecoveryService(applicationId, mobileNumber);
        }
        return res.status(200).json(genericResponse);
    } catch {
        console.error("PIN recovery request could not be processed.");
        return res.status(503).json({
            success: false,
            message: "We could not send a code right now. Please contact OSCA Bauan for help."
        });
    }
}

export async function resetApplicationPinWithOtp(req, res) {
    const { applicationId, otp, newPin, confirmPin } = req.body || {};
    if (!/^\d{6}$/.test(String(newPin || "")) || newPin !== confirmPin) {
        return res.status(400).json({ success: false, message: "Enter the same 6-digit PIN in both boxes." });
    }
    try {
        const reset = await resetApplicationPinWithOtpService({
            applicationId: String(applicationId || "").trim(),
            otp: String(otp || ""),
            newPin: String(newPin)
        });
        if (!reset) {
            return res.status(400).json({ success: false, message: "The code is incorrect or has expired. Request a new code or contact OSCA Bauan." });
        }
        return res.status(200).json({ success: true, message: "Your PIN has been successfully changed! You can now use your new PIN to track your application." });
    } catch {
        console.error("PIN recovery reset could not be completed.");
        return res.status(503).json({ success: false, message: "We could not change your PIN right now. Please contact OSCA Bauan for help." });
    }
}

export async function verifyApplicationPinRecoveryCode(req, res) {
    const applicationId = String(req.body?.applicationId || "").trim();
    const otp = String(req.body?.otp || "");
    try {
        const verified = applicationId && await verifyApplicationPinRecoveryCodeService(applicationId, otp);
        if (!verified) return res.status(400).json({ success: false, message: "The code is incorrect or has expired. Request a new code or contact OSCA Bauan." });
        return res.status(200).json({ success: true, message: "Code verified. Enter a new 6-digit PIN." });
    } catch {
        console.error("PIN recovery code could not be verified.");
        return res.status(503).json({ success: false, message: "We could not verify the code right now. Please contact OSCA Bauan for help." });
    }
}

export async function registerApplication(req, res) {

    try {

        const payload = readRequestPayload(req);
        if (!/^\d{6}$/.test(String(payload.personalPin || "")) || payload.personalPin !== payload.confirmPersonalPin) {
            return res.status(400).json({ success: false, message: "Enter and confirm a 6-digit PIN." });
        }
        const personalPin = payload.personalPin;
        delete payload.personalPin;
        delete payload.confirmPersonalPin;
        const result = await registerApplicationService(payload, await readRequestFiles(req), personalPin);
        if (result.duplicate) {
            return res.status(409).json({
                success: false,

                duplicate: true,

                verificationRequired: true,

                verificationSessions:
                    result.verificationSessions,

                expiresAt:
                    result.expiresAt,

                message:
                    "A similar application already exists."
            });
        }

        let smsNotification = {
            sent: false,
            message: "Your application was saved, but the SMS could not be sent. Please keep your Application ID."
        };

        try {
            if (result.contact_number && result.application_id) {
                const smsResult = await sendApplicationIdSms({
                    phone: result.contact_number,
                    applicationId: result.application_id
                });

                smsNotification = {
                    sent: true,
                    message: "The application ID SMS was accepted by the SMS provider.",
                    referenceId: smsResult?.message?.reference_id ?? null
                };
            } else {
                console.warn(
                    "Application ID SMS skipped: contact number or application ID is missing."
                );
            }
        } catch (smsError) {
            // Do not fail a saved registration just because SMS failed.
            console.error("Application ID SMS failed:", smsError.message);
        }

        return res.status(201).json({
            success: true,
            application: result,
            smsNotification
        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            success: false,
            message: error.message
        });

    }

}

export async function getApplicationById(req, res) {
    const applicationId = req.params.applicationId;

    if (!applicationId) {
        return res.status(400).json({
            success: false,
            message: "Application ID is required."
        });
    }

    try {
        const authorization = await authenticateApplicationPin(applicationId, req.get("x-application-pin"));
        if (!authorization.verified) return res.status(403).json({ success: false, message: "Application ID or PIN is incorrect." });
        const result = await getApplicationByIdService(applicationId);

        if (!result) {
            return res.status(404).json({
                success: false,
                message: "Application not found."
            });
        }

        return res.status(200).json({
            success: true,
            data: result
        });

    } catch (error) {
        console.error("Get application error:", error);

        return res.status(500).json({
            success: false,
            message:
                error.message ||
                "Unable to retrieve application."
        });
    }
}

export async function updateApplication(req, res) {

    const applicationId = req.params.applicationId;

    try {

        const authorization = await authenticateApplicationPin(applicationId, req.get("x-application-pin"));
        if (!authorization.verified) return res.status(403).json({ success: false, message: "Application ID or PIN is incorrect." });

        const payload = readRequestPayload(req);

        const result = await updateApplicationService(
            applicationId,
            payload,
            await readRequestFiles(req)
        );

        return res.status(200).json({
            success: true,
            application: result
        });

    } catch (error) {

        console.error("Update application:", error);

        return res.status(500).json({
            success: false,
            message:
                error.message ||
                "Unable to update application."
        });

    }

}

export async function submitIdRequest(req, res) {
    const applicationId =
        req.params.applicationId;

    try {
        const authorization = await authenticateApplicationPin(applicationId, req.get("x-application-pin"));
        if (!authorization.verified) return res.status(403).json({ success: false, message: "Application ID or PIN is incorrect." });
        const payload =
            readRequestPayload(req);

        const result =
            await submitIdRequestService(
                applicationId,
                payload,
                await readRequestFiles(req)
            );

        return res.status(201).json({
            success: true,
            data: result
        });

    } catch (error) {
        console.error(
            "Submit ID request error:",
            error
        );

        return res.status(500).json({
            success: false,
            message:
                error.message ||
                "Unable to submit ID request."
        });
    }
}

export async function verifyDuplicateApplicant(
  req,
  res
) {
  try {
    const {
      sessionId,
      surname,
      firstName,
      dateOfBirth,
      barangayDistrict
    } = req.body;

    if (
      !sessionId ||
      !surname ||
      !firstName ||
      !dateOfBirth ||
      !barangayDistrict
    ) {
      return res.status(400).json({
        success: false,
        message: "Required verification information is missing."
      });
    }

    const result =
      await verifyDuplicateIdentityService(
        sessionId,
        surname,
        firstName,
        dateOfBirth,
        barangayDistrict
      );

    if (!result.verified) {
      let message =
        "Identity verification failed.";

      if (result.reason === "expired") {
        message =
          "Your verification session has expired. Please submit the form again.";
      }

      return res.status(403).json({
        success: false,
        verified: false,
        reason: result.reason,
        message
      });
    }

    return res.status(200).json({
      success: true,
      verified: true,
      purpose: result.purpose
    });

  } catch (error) {
    console.error(
      "Duplicate identity verification error:",
      error
    );

    return res.status(500).json({
      success: false,
      message:
        "Unable to verify your identity right now."
    });
  }
}

export async function getVerifiedDuplicateRecord(
    req,
    res
) {
    try {
        const sessionId =
            req.params.sessionId;

        if (!sessionId) {
            return res.status(400).json({
                success: false,
                message:
                    "Verification session is required."
            });
        }

        const data =
            await getVerifiedDuplicateApplicationService(
                sessionId
            );

        return res.status(200).json({
            success: true,
            data: data
        });

    } catch (error) {
        console.error(
            "Get verified duplicate record error:",
            error
        );

        return res.status(403).json({
            success: false,
            message:
                error.message ||
                "Unable to access the existing record."
        });
    }
}

export async function updateVerifiedDuplicateRecord(
    req,
    res
) {
    try {
        const sessionId =
            req.params.sessionId;

        if (!sessionId) {
            return res.status(400).json({
                success: false,
                message:
                    "Verification session is required."
            });
        }

        const payload =
            readRequestPayload(req);

        const result =
            await updateVerifiedDuplicateApplicationService(
                sessionId,
                payload,
                await readRequestFiles(req)
            );

        return res.status(200).json({
            success: true,

            application:
                result.application,

            applicationId:
                result.applicationId,

            idRequest:
                result.idRequest
        });

    } catch (error) {
        console.error(
            "Update verified duplicate record error:",
            error
        );

        return res.status(403).json({
            success: false,
            message:
                error.message ||
                "Unable to update the existing record."
        });
    }
}

export async function recoverApplicationId(
    req,
    res
) {
    try {
        const sessionId =
            req.params.sessionId;

        if (!sessionId) {
            return res.status(400).json({
                success: false,
                message:
                    "Verification session is required."
            });
        }

        const result =
            await recoverVerifiedApplicationIdService(
                sessionId
            );

        return res.status(200).json({
            success: true,
            applicationId:
                result.applicationId
        });

    } catch (error) {
        console.error(
            "Recover Application ID error:",
            error
        );

        return res.status(403).json({
            success: false,
            message:
                error.message ||
                "Unable to recover the Application ID."
        });
    }
}

// =====================================================
// UPDATE DOCUMENT AUTHENTICATION
// =====================================================

export async function updateDocumentAuthentication(
    req,
    res
) {

    try {

        const applicationId =
            req.params.applicationId;


        const {
            documentType,
            authenticationStatus,
            authenticationMethod,
            authenticationRemarks
        } = req.body;


        if (!applicationId) {

            return res.status(
                400
            ).json({
                success: false,
                message:
                    "Application ID is required."
            });
        }

        if (!documentType) {

            return res.status(
                400
            ).json({
                success: false,
                message:
                    "Document type is required."
            });
        }

        if (!authenticationStatus) {

            return res.status(
                400
            ).json({
                success: false,
                message:
                    "Authentication status is required."
            });
        }


        /*
         * We'll connect this to the logged-in
         * staff account later.
         *
         * For now, keep it null rather than
         * accepting an arbitrary user ID
         * from the browser.
         */
        const authenticatedBy =
            req.user?.id || null;


        const result =
            await updateDocumentAuthenticationService({

                applicationId,

                documentType,

                authenticationStatus,

                authenticationMethod:
                    authenticationMethod || null,

                authenticatedBy,

                authenticationRemarks:
                    authenticationRemarks || null
            });


        return res.status(
            200
        ).json({

            success: true,

            data:
                result,

            message:
                "Document authentication updated successfully."
        });


    } catch (error) {

        console.error(
            "Update document authentication error:",
            error
        );


        return res.status(
            500
        ).json({

            success: false,

            message:
                error.message ||
                "Unable to update document authentication."
        });
    }
}

export async function listStaffApplications(req, res) {
    try {
        const { data: applications, error } = await supabase
            .from("applications")
            .select("*")
            .order("created_at", { ascending: false })
            .limit(1000);
        if (error) throw error;
        const ids = (applications || []).map(row => row.application_id).filter(Boolean);
        if (!ids.length) return res.status(200).json({ success: true, data: [] });

        const [{ data: history, error: historyError }, { data: auth, error: authError }] = await Promise.all([
            supabase.from("application_status_history").select("application_id, status, updated_at").in("application_id", ids).order("updated_at", { ascending: false }),
            supabase.from("document_authentications").select("application_id, authentication_status").in("application_id", ids)
        ]);
        if (historyError) throw historyError;
        if (authError) throw authError;

        const latestStatus = new Map();
        for (const row of history || []) if (!latestStatus.has(row.application_id)) latestStatus.set(row.application_id, row.status);
        const authSummary = new Map();
        for (const row of auth || []) {
            const current = authSummary.get(row.application_id) || { authenticated: 0 };
            if (String(row.authentication_status || "").toLowerCase() === "authenticated") current.authenticated += 1;
            authSummary.set(row.application_id, current);
        }
        const data = (applications || []).map(row => {
            const authenticated = (authSummary.get(row.application_id) || { authenticated: 0 }).authenticated;
            return { ...row, status: latestStatus.get(row.application_id) || row.application_status || "Pending", authenticated_documents: authenticated, required_documents: 3, pending_documents: Math.max(3 - authenticated, 0) };
        });
        return res.status(200).json({ success: true, data });
    } catch (error) {
        console.error("List staff applications error:", error);
        return res.status(500).json({ success: false, message: "Unable to list applications." });
    }
}

export async function getStaffApplicationDetail(req, res) {
    const applicationId = String(req.params.applicationId || "").trim();
    if (!applicationId) return res.status(400).json({ success: false, message: "Application ID is required." });
    try {
        const result = await getApplicationByIdService(applicationId);
        if (!result) return res.status(404).json({ success: false, message: "Application not found." });
        const [{ data: history, error: historyError }, { data: idRequests, error: idRequestError }] = await Promise.all([
            supabase.from("application_status_history").select("status, updated_at").eq("application_id", applicationId).order("updated_at", { ascending: false }),
            supabase.from("id_requests").select("*").eq("application_id", applicationId).order("requested_at", { ascending: false })
        ]);
        if (historyError) throw historyError;
        if (idRequestError) throw idRequestError;
        return res.status(200).json({ success: true, data: { ...result, statusHistory: history || [], idRequests: idRequests || [] } });
    } catch (error) {
        console.error("Get staff application detail error:", error);
        return res.status(500).json({ success: false, message: "Unable to retrieve application detail." });
    }
}

export async function updateStaffApplicationStatus(req, res) {
    const applicationId = String(req.params.applicationId || "").trim();
    const status = String(req.body?.status || "").trim();
    const allowedStatuses = ["Pending", "Under Review", "In Process", "Ready for Release", "Completed", "Rejected"];
    if (!applicationId) return res.status(400).json({ success: false, message: "Application ID is required." });
    if (!allowedStatuses.includes(status)) return res.status(400).json({ success: false, message: "Invalid application status." });
    try {
        const { data: application, error: applicationError } = await supabase.from("applications").select("application_id").eq("application_id", applicationId).maybeSingle();
        if (applicationError) throw applicationError;
        if (!application) return res.status(404).json({ success: false, message: "Application not found." });
        const { data: inserted, error: historyError } = await supabase.from("application_status_history")
            .insert([{ application_id: applicationId, status, updated_at: new Date().toISOString() }])
            .select().single();
        if (historyError) throw historyError;
        return res.status(200).json({ success: true, data: inserted, message: "Application status updated successfully." });
    } catch (error) {
        console.error("Update staff application status error:", error);
        return res.status(500).json({ success: false, message: "Unable to update application status. Check the status-history schema." });
    }
}
