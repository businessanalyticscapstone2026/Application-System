import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { supabase } from "../supabase.js";
import { hashApplicationPin } from "../services/applicationService.js";

// Run only after OSCA staff has verified the applicant in person against
// their official records. This is intentionally an operator-only process.
const rl = readline.createInterface({ input: stdin, output: stdout });
async function readHiddenPin() {
    if (!stdin.isTTY || typeof stdin.setRawMode !== "function") throw new Error("Run this recovery command in an interactive terminal.");
    stdout.write("New 4–6 digit PIN (input hidden): ");
    stdin.setRawMode(true);
    stdin.resume();
    return await new Promise((resolve, reject) => {
        let value = "";
        const onData = (chunk) => {
            for (const char of chunk.toString("utf8")) {
                if (char === "\u0003") { cleanup(); reject(new Error("Enrollment cancelled.")); return; }
                if (char === "\r" || char === "\n") { cleanup(); stdout.write("\n"); resolve(value); return; }
                if (char === "\u0008" || char === "\u007f") value = value.slice(0, -1);
                else if (/\d/.test(char) && value.length < 6) value += char;
            }
        };
        const cleanup = () => { stdin.off("data", onData); stdin.setRawMode(false); };
        stdin.on("data", onData);
    });
}
try {
    const applicationId = (await rl.question("Verified Application ID: ")).trim();
    rl.close();
    const pin = await readHiddenPin();
    if (!applicationId || !/^\d{4,6}$/.test(pin)) throw new Error("A valid Application ID and 4–6 digit PIN are required.");

    const { data: application, error: lookupError } = await supabase.from("applications")
        .select("application_id").eq("application_id", applicationId).maybeSingle();
    if (lookupError) throw lookupError;
    if (!application) throw new Error("Application was not found.");

    const pin_hash = await hashApplicationPin(pin);
    const { error: insertError } = await supabase.from("application_security").upsert([{
        application_id: applicationId, pin_hash, failed_attempts: 0, locked_until: null
    }], { onConflict: "application_id" });
    if (insertError) throw insertError;
    console.log("PIN enrollment or recovery completed. The PIN was stored as a scrypt hash.");
} catch (error) {
    console.error(error.message || "PIN enrollment failed.");
    process.exitCode = 1;
} finally {
    rl.close();
}
